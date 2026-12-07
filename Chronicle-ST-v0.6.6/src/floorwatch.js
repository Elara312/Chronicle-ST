/**
 * Chronicle · 人物志 — 逐层巡哨
 * 每来一条 AI 回复，就把这一条单独交给副 API 抽取。
 * 输入只有一条回复（不是整段历史），所以成本是固定的，不随楼层增长。
 */

import { settings, save, protagonistNames } from './config.js';
import { listNpc, putNpc, createRecord } from './store.js';
import { extractFloor } from './ai.js';

let chain = Promise.resolve();
let bus = null;   // 供 UI 订阅进度

export function onProgress(fn) { bus = fn; }
function emit(payload) { try { bus?.(payload); } catch { /* ignore */ } }

function norm(s) {
    return String(s || '').replace(/[\s，。、；：""''（）()「」『』…—－,.!?？！]/g, '');
}

function findByName(records, name, skip) {
    const n = String(name || '').trim();
    if (!n) return null;
    return records.find(r => {
        if (skip.has(r.name)) return false;
        return r.name === n || (r.aliases || []).includes(n);
    }) || null;
}

/** 已有事实里是不是已经有这条了（换个说法也算重复的话，这里只做保守去重） */
function isDup(record, fact) {
    const target = norm(fact);
    if (!target) return true;
    const pool = [
        ...(record.front?.knownFacts || []),
        ...(record.back?.timeline || []).map(x => x.what || ''),
    ].map(norm);
    return pool.some(x => x === target || (x.length > 6 && target.length > 6 && (x.includes(target) || target.includes(x))));
}

async function applyExtraction(chatIdValue, data) {
    const s = settings();
    const skip = s.excludeProtagonist ? protagonistNames() : new Set();
    const records = await listNpc(chatIdValue);

    let touched = 0;
    let addedFacts = 0;
    let newCandidates = 0;

    for (const item of data.known || []) {
        const rec = findByName(records, item?.name, skip);
        if (!rec) continue;
        let changed = false;

        for (const f of (item.facts || []).slice(0, 3)) {
            const fact = String(f || '').trim();
            if (!fact || isDup(rec, fact)) continue;
            rec.front.knownFacts = [...(rec.front.knownFacts || []), fact].slice(-16);
            addedFacts++;
            changed = true;
        }

        const st = item.state || {};
        for (const k of ['where', 'doing']) {
            const v = String(st[k] || '').trim();
            if (v && rec.state[k] !== v) { rec.state[k] = v; changed = true; }
        }

        if (changed) { await putNpc(rec); touched++; }
    }

    for (const item of data.new || []) {
        const name = String(item?.name || '').trim();
        if (!name || name.length > 12) continue;
        if (skip.has(name)) continue;
        if (findByName(records, name, skip)) continue;

        const rec = createRecord({ chatId: chatIdValue, name, aliases: [], score: 4 });
        rec.isCandidate = true;
        rec.hits = 1;
        rec.candidateWhy = String(item?.why || '').slice(0, 60);
        await putNpc(rec);
        records.push(rec);
        newCandidates++;
    }

    if (touched || newCandidates) {
        s.watchCount = (Number(s.watchCount) || 0) + 1;
        s.watchFacts = (Number(s.watchFacts) || 0) + addedFacts;
        save();
    }

    return { touched, addedFacts, newCandidates };
}

/**
 * 处理一条新回复。串行排队，绝不并发打 API。
 * @returns {Promise<{skipped?:string, touched?:number, addedFacts?:number, newCandidates?:number}>}
 */
export function watchFloor(chatIdValue, text) {
    const s = settings();
    if (!s.enabled || !s.autoWatchFloor) return Promise.resolve({ skipped: 'off' });

    // 逐层都会打一次 API。没配副 API 就绝不能跑，否则每层都在烧主 API。
    if (s.apiMode !== 'st' && (!s.apiBaseUrl || !s.apiModel)) {
        return Promise.resolve({ skipped: 'no-api' });
    }

    const body = String(text || '').trim();
    if (body.length < (Number(s.watchMinLen) || 60)) return Promise.resolve({ skipped: 'short' });

    chain = chain.then(async () => {
        try {
            emit({ phase: 'start' });
            const skip = s.excludeProtagonist ? protagonistNames() : new Set();
            const records = await listNpc(chatIdValue);
            const known = records
                .filter(r => !r.isCandidate && !skip.has(r.name))
                .map(r => r.name);

            const data = await extractFloor({ text: body, known });
            const res = await applyExtraction(chatIdValue, data);
            emit({ phase: 'done', ...res });
            return res;
        } catch (e) {
            console.warn('[Chronicle] 逐层巡哨失败', e);
            emit({ phase: 'error', message: e.message });
            return { error: e.message };
        }
    }).catch(() => ({ error: 'chain' }));

    return chain;
}
