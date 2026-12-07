/**
 * Chronicle · 人物志 — 召回（本地打分，不花 token）
 * 中文没有词边界，用「字符二元组」做近似向量，够用且零成本。
 */

import { settings } from './config.js';

const STOP = new Set(['的了', '一个', '什么', '这个', '那个', '没有', '就是', '因为', '所以', '自己', '他们', '我们']);

function grams(text) {
    const t = String(text || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '');
    const out = new Set();
    for (let i = 0; i < t.length - 1; i++) {
        const g = t.slice(i, i + 2);
        if (!STOP.has(g)) out.add(g);
    }
    return out;
}

function hitRatio(needle, hay) {
    if (!needle.size) return 0;
    let hit = 0;
    for (const g of needle) if (hay.has(g)) hit++;
    return hit / needle.size;
}

/** 把一份档案摊平成可检索文本 */
function recordText(r) {
    const parts = [
        r.name, ...(r.aliases || []),
        r.front?.identity, r.front?.appearance, r.front?.manner,
        r.front?.relationToUser, ...(r.front?.knownFacts || []),
        r.state?.where, r.state?.health, r.state?.mood, r.state?.doing,
        ...(r.relations || []).map(x => `${x.target} ${x.label}`),
    ];
    return parts.filter(Boolean).join(' ');
}

export function scoreRecord(record, queryGrams, rawQuery) {
    let score = 0;

    // ① 名字 / 别名直接命中，权重最高
    const names = [record.name, ...(record.aliases || [])].filter(Boolean);
    for (const n of names) {
        if (n.length < 2) continue;
        if (rawQuery.includes(n)) {
            score += n === record.name ? 5 : 3;
            break;
        }
    }

    // ② 档案文本与当前上下文的二元组重合度
    const rGrams = grams(recordText(record));
    score += hitRatio(rGrams, queryGrams) * 4;

    // ③ 状态线索（在场、地点）额外加权
    const st = record.state || {};
    for (const v of [st.where, st.doing]) {
        if (v && v.length >= 2 && rawQuery.includes(v)) score += 1.5;
    }

    // ④ 重要人物保底
    if (record.rank === 'major') score += 0.8;
    if (record.pinned) score += 3;

    return score;
}

/** 从全部档案里挑出这一轮最该注入的几个 */
export function rankNpc(records, contextText) {
    const s = settings();
    const raw = String(contextText || '');
    if (!raw) return [];
    const qGrams = grams(raw);

    const scored = records
        .map(r => ({ record: r, score: scoreRecord(r, qGrams, raw) }))
        .filter(x => x.score >= s.recallMinScore)
        .sort((a, b) => b.score - a.score);

    return scored.slice(0, s.recallTopK).map(x => x.record);
}
