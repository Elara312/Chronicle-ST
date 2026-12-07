/**
 * Chronicle · 人物志 — 柏宝书联动
 * 走柏宝书官方公开接口（API v1），不碰它的内部存储。
 * 文档：https://github.com/baibai-git/ST-BaiBai-Book/blob/main/PUBLIC_API.md
 */

const READY_EVENT = 'st-baibai-book:ready';

export function baiBaiApi() {
    const api = globalThis.STBaiBaiBook;
    if (!api || typeof api.getSnapshot !== 'function') return null;
    return api;
}

export function waitBaiBai(timeoutMs = 8000) {
    const now = baiBaiApi();
    if (now) return Promise.resolve(now);
    return new Promise(resolve => {
        let done = false;
        const finish = v => { if (!done) { done = true; resolve(v); } };
        window.addEventListener(READY_EVENT, () => finish(baiBaiApi()), { once: true });
        setTimeout(() => finish(baiBaiApi()), timeoutMs);
    });
}

function pick(obj, keys) {
    for (const k of keys) {
        const v = obj?.[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
}

/** 柏宝书里的一条人物 → Chronicle 的字段 */
function normalizeNpc(raw) {
    const name = pick(raw, ['name', 'displayName', '姓名', '名字', 'title']);
    if (!name) return null;
    return {
        name,
        identity: pick(raw, ['identity', '身份', 'role', 'title']),
        appearance: pick(raw, ['appearance', '外貌', 'look', 'outfit', '穿着']),
        manner: pick(raw, ['personality', '性格', 'manner', 'style']),
        condition: pick(raw, ['condition', '状态', 'health']),
        place: pick(raw, ['location', '地点', 'where']),
        note: pick(raw, ['affinityNote', '备注', 'note']),
        affinityInner: typeof raw?.affinityInner === 'number' ? raw.affinityInner : null,
        affinityOuter: typeof raw?.affinityOuter === 'number' ? raw.affinityOuter : null,
    };
}

const AFFINITY_LABEL = {
    '-2': '强烈反感', '-1': '不喜欢', '0': '无明显好恶', '1': '有好感', '2': '感情深厚',
};

/** 把柏宝书里的 NPC 拉出来 */
export async function pullBaiBaiNpcs() {
    const api = await waitBaiBai();
    if (!api) return { ok: false, reason: '没检测到柏宝书（它可能没装，或总开关关着）', npcs: [] };
    try {
        const snap = api.getSnapshot();
        const list = Array.isArray(snap?.npcs) ? snap.npcs : [];
        const npcs = list.map(normalizeNpc).filter(Boolean);
        return { ok: true, npcs, coverage: snap?.coverage || null, revision: snap?.revision };
    } catch (e) {
        return { ok: false, reason: '读取快照失败：' + e.message, npcs: [] };
    }
}

/** 柏宝书里关于某个人的生活小档案 */
export async function pullLifeDetails(name) {
    const api = await waitBaiBai();
    if (!api) return [];
    try {
        const snap = api.getSnapshot();
        const arr = Array.isArray(snap?.lifeDetails) ? snap.lifeDetails : [];
        return arr.filter(x => x?.subject === name).map(x => String(x.text || '')).filter(Boolean);
    } catch {
        return [];
    }
}

export { AFFINITY_LABEL };
