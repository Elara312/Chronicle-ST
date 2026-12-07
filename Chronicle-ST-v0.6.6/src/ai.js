import {signal,guard,detail} from './tasks.js';
/**
 * Chronicle · 人物志 — 模型调用与提示词
 * 走酒馆当前连接（generateRaw / generateQuietPrompt），不需要另外填 key。
 */

import { settings } from './config.js';

function ctx() {
    return window.SillyTavern?.getContext?.();
}

function joinBase(base) {
    let b = String(base || '').trim().replace(/\/+$/, '');
    if (!b) return '';
    if (/\/chat\/completions$/i.test(b)) return b;
    if (/\/v\d+$/i.test(b)) return b + '/chat/completions';
    return b + '/v1/chat/completions';
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 副 API：OpenAI 兼容端点 */
async function askCustom(prompt, role) {
    const s = settings();
    const url = joinBase(s.apiBaseUrl);
    if (!url || !(s.apiModel || s.analysisModel || s.creationModel)) throw new Error('副 API 没填完整（地址或模型为空）');

    const body = {
        model: (role === "creation" ? s.creationModel : s.analysisModel) || s.apiModel,
        max_tokens: 3000,
        messages: [
            { role: 'system', content: '你是一个严谨的中文小说编辑，只输出要求的结构化内容。' },
            { role: 'user', content: prompt },
        ],
        temperature: Number(s.apiTemperature) || 0.7,
        stream: false,
    };

    const timeoutSeconds = Math.max(30, Math.min(900, Number(role === "creation" ? s.creationTimeout : s.analysisTimeout) || (role === "creation" ? 480 : 300)));
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            guard();detail(`${body.model} · ${prompt.length} 字符`);
            const res = await fetch(url, {
                method: 'POST',
                signal: signal() ? AbortSignal.any([signal(), AbortSignal.timeout(timeoutSeconds * 1000)]) : AbortSignal.timeout(timeoutSeconds * 1000),
                headers: {
                    'Content-Type': 'application/json',
                    ...(s.apiKey ? { Authorization: 'Bearer ' + s.apiKey } : {}),
                },
                body: JSON.stringify(body),
            });

            if (res.status === 429 || res.status === 503) {
                const wait = Number(res.headers.get('retry-after')) * 1000 || 1200 * (attempt + 1);
                lastErr = new Error(`限流（${res.status}），已重试 ${attempt + 1} 次`);
                await sleep(wait);
                continue;
            }

            if (!res.ok) {
                const txt = (await res.text()).slice(0, 200);
                throw new Error(`HTTP ${res.status}｜${txt}`);
            }

            const data = await res.json();
            const out = data?.choices?.[0]?.message?.content ?? '';
            if(data?.choices?.[0]?.finish_reason==='length')throw new Error('模型输出达到 token 上限，JSON 可能被截断');
            if (!String(out).trim()) throw new Error('副 API 返回了空内容');
            guard();return String(out);
        } catch (e) {
            guard();lastErr = e;
            if (e?.name === "TimeoutError" || /timed out|timeout/i.test(String(e))) {
                throw new Error(`${role === "creation" ? "创作" : "分析"}模型 ${body.model} 请求超时（${timeoutSeconds}秒，输入 ${prompt.length} 字符）；请检查接口响应速度或提高超时设置`);
            }
            if (attempt < 2 && /fetch|network|Failed/i.test(String(e))) {
                await sleep(800 * (attempt + 1));
                continue;
            }
            break;
        }
    }
    throw lastErr || new Error('副 API 调用失败');
}

/** 走酒馆当前连接（会占用主 API，容易撞限流） */
async function askViaSt(prompt) {
    const c = ctx();
    if (!c) throw new Error('拿不到酒馆上下文');

    if (typeof c.generateRaw === 'function') {
        try {
            const out = await c.generateRaw({ prompt, responseLength: 1200 });
            if (out && String(out).trim()) guard();return String(out);
        } catch (e) {
            console.warn('[Chronicle] generateRaw 失败，改用 quiet prompt', e);
        }
    }

    if (typeof c.generateQuietPrompt === 'function') {
        const out = await c.generateQuietPrompt({
            quietPrompt: prompt,
            quietToLoud: false,
            skipWIAN: true,
        });
        if (out && String(out).trim()) guard();return String(out);
    }

    throw new Error('酒馆没有可用的生成接口');
}

/** 统一入口：优先副 API，没配就走酒馆 */
export async function ask(prompt, role='analysis') { return askCustom(prompt,role); }

/** 从模型输出里抠出 JSON，容忍 ```json 围栏和前后废话 */
export function extractJson(text) {
    if (!text) return null;
    let s = String(text).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();

    const first = Math.min(
        ...[s.indexOf('['), s.indexOf('{')].filter(i => i >= 0),
    );
    if (!Number.isFinite(first)) return null;
    s = s.slice(first);

    const lastBracket = Math.max(s.lastIndexOf(']'), s.lastIndexOf('}'));
    if (lastBracket >= 0) s = s.slice(0, lastBracket + 1);

    try {
        return JSON.parse(s);
    } catch {
        // 去掉尾逗号再试一次
        try {
            return JSON.parse(s.replace(/,\s*([\]}])/g, '$1'));
        } catch {
            return null;
        }
    }
}

function clip(text, max = 9000) {
    if (!text) return '';
    const s = String(text);
    return s.length <= max ? s : s.slice(-max);
}

/** ① 扫描：从最近剧情里挑出可能要建档的人 */
export async function scanCandidates({ recentText, known }) {
    const knownLine = known?.length
        ? `已建档、不用重复列出：${known.join('、')}。`
        : '';
    const prompt = `你是小说编辑，正在替一部当前题材小说整理人物表。

读下面的对话，找出其中出现过的人物，给每个人打分。

评分规则（每项只在有明确证据时加）：
首次出场 +1；再次出现 +2；与主角有实质对话 +2；发生重要互动 +3；
被反复提及 +2；参与重要事件 +4；有独立行动或个人目标 +3；被明确称作重要人物 +5。

只输出 JSON 数组，不要解释，不要 markdown 围栏：
[{"name":"姓名","aliases":["别名或称谓"],"score":0,"reason":"一句话依据"}]

要求：
- 只收有姓名或有明确称谓的人（"那军士""一个老妇"这种不算）。
- 同一个人不要重复列出，把称谓放进 aliases。
- 已在剧情里死去的人也要列出来，但 reason 里注明"已故"。
- ${knownLine}

对话：
${clip(recentText)}`;

    const raw = await ask(prompt);
    const data = extractJson(raw);
    if (!Array.isArray(data)) throw new Error('模型没有返回可解析的 JSON 数组');
    return data
        .filter(x => x && x.name)
        .map(x => ({
            name: String(x.name).trim(),
            aliases: Array.isArray(x.aliases) ? x.aliases.map(String) : [],
            score: Number(x.score) || 0,
            reason: String(x.reason || ''),
        }));
}

/** ② 建档：给他写一份有里外两层的小传 */
export async function buildProfile({ name, aliases, recentText, worldHint }) {
    const prompt = `你在替一部当前题材小说补写次要人物的档案，供后续写作参考。人物名叫「${name}」${aliases?.length ? `，也被称作 ${aliases.join('、')}` : ''}。

请依据下面的剧情与世界观，为他写一份档案。规则：
- 剧情里明确写过的事实优先；没写过的部分，可以合理地补，但必须与已发生的事不冲突。
- 使用符合世界观时代的词汇。不要把他写成全能或纯粹的坏人。
- 补写的内容要"能被发现"，不要一上来就把底全部掀开。

只输出 JSON，不要解释，不要围栏：
{
  "front": {"identity":"明面上旁人能看出的身份","appearance":"两三笔外貌","manner":"说话与做派","relationToUser":"与主角的关系和态度","knownFacts":["已成事实的条目"]},
  "back": {"origin":"出身与早年底细","motive":"真正想要的","secret":"不会主动说的事","timeline":[{"when":"时间","what":"发生了什么"}]},
  "relations": [{"target":"另一个人的名字","label":"关系","note":"一句话"}]
}

${worldHint ? `世界观提示：${worldHint}\n` : ''}
剧情：
${clip(recentText)}`;

    const raw = await ask(prompt, "creation");
    const data = extractJson(raw);
    if (!data || typeof data !== 'object') throw new Error('模型没有返回可解析的档案 JSON');
    return data;
}

/** ④ 单层抽取：只读最新一条回复，输出极小 */
export async function extractFloor({ text, known }) {
    const knownLine = known?.length ? `已建档人物：${known.join('、')}` : '尚无已建档人物。';
    const prompt = `你在替一部小说做人物台账。只读下面这一段新剧情，不复述，不推测后续。

${knownLine}

只输出 JSON，不要解释，不要围栏：
{"known":[{"name":"","facts":["这层里新出现的、关于他的确定事实"],"state":{"where":"","doing":""}}],
 "new":[{"name":"","why":"一句话：为什么这个人值得记"}]}

规则：
- facts 只收确定发生过、或被明确说出来的事；含糊的一律不写。
- 每人最多 3 条 facts，每条不超过 25 字，写具体的事，不写评价。
- 同一件事换个说法也不要重复记。
- new 只收有名字或有明确称谓、且看起来还会再出现的人；路人、"一个军士"这类不算。
- 什么都没发生就返回 {"known":[],"new":[]}。

新剧情：
${clip(text, 4000)}`;

    const raw = await ask(prompt);
    const data = extractJson(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { known: [], new: [] };
    }
    return {
        known: Array.isArray(data.known) ? data.known : [],
        new: Array.isArray(data.new) ? data.new : [],
    };
}
export async function diffUpdate({ record, newText }) {
    const snapshot = {
        front: record.front,
        back: record.back,
        state: record.state,
    };
    const prompt = `以下是某人物已有的档案，以及新发生的一段剧情。请只找出**需要改动的地方**。

人物：${record.name}

已有档案：
${clip(JSON.stringify(snapshot, null, 2), 3000)}

新的剧情：
${clip(newText, 4000)}

只输出 JSON，没有变化就输出 {}：
{
  "state": {"where":"","health":"","mood":"","doing":""},
  "front": {"knownFacts":["这次新确认的事实"]},
  "back": {"timeline":[{"when":"","what":""}]},
  "relations": [{"target":"","label":"","note":""}],
  "rename": {"name":"","aliases":[""]}
}

规则：
- 只写变化的那几项，没写的项保持原样。
- 不要重复已经记过的事。
- 不允许推翻档案里已有的设定，除非新剧情明确推翻了它，这时在 timeline 里记一条。`;

    const raw = await ask(prompt);
    return extractJson(raw) || {};
}
