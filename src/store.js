/**
 * Chronicle · 人物志 — 本地存储
 * 每个 NPC 一份档案，前台（玩家可见）与后台（世界真相）分开存。
 */

const DB_NAME = 'chronicle_npc';
const DB_VERSION = 3;
const STORE = 'npcs';

/** 评级：walking 路人 / watched 观察 / normal 普通 / major 重要 */
export const RANK_LABEL = {
    walking: '路人',
    watched: '观察',
    normal: '普通',
    major: '重要',
};

let dbPromise = null;

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('repairBackups')) db.createObjectStore('repairBackups',{keyPath:'chatId'});
            if (!db.objectStoreNames.contains('journals')) db.createObjectStore('journals',{keyPath:'chatId'});
            if (!db.objectStoreNames.contains(STORE)) {
                const s = db.createObjectStore(STORE, { keyPath: 'id' });
                s.createIndex('chatId', 'chatId', { unique: false });
            }
        };
        req.onsuccess = () => { req.result.onversionchange=()=>{req.result.close();dbPromise=null;}; resolve(req.result); };
        req.onblocked=()=>{dbPromise=null;reject(Error("数据库升级被其他酒馆页面阻塞，请关闭其他页面后刷新"));};
        req.onerror = () => reject(req.error);
    });
    return dbPromise;
}

function tx(mode) {
    return openDb().then(db => db.transaction(STORE, mode).objectStore(STORE));
}

export async function listNpc(chatId) {
    const store = await tx('readonly');
    return new Promise((resolve, reject) => {
        const req = store.index('chatId').getAll(chatId);
        req.onsuccess = () => resolve((req.result || []).sort((a, b) => b.score - a.score));
        req.onerror = () => reject(req.error);
    });
}

export async function getAllNpc() {
    const store = await tx('readonly');
    return new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
}

export async function getNpc(id) {
    const store = await tx('readonly');
    return new Promise((resolve, reject) => {
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
    });
}

export async function putNpc(record) {
    record.updatedAt = Date.now();
    const store = await tx('readwrite');
    return new Promise((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve(record);
        req.onerror = () => reject(req.error);
    });
}

export async function deleteNpc(id) {
    const store = await tx('readwrite');
    return new Promise((resolve, reject) => {
        const req = store.delete(id);
        req.onsuccess = () => resolve(true);
        req.onerror = () => reject(req.error);
    });
}

export function newId() {
    return 'npc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

/**
 * 空档案骨架。
 * front = 女主有机会知道的；back = 世界的真实（AI 可写，但不主动展示）
 */
export function createRecord({ chatId, name, aliases = [], score = 0 }) {
    const now = Date.now();
    return {
        id: newId(),
        chatId,
        name,
        aliases,
        score,
        rank: rankOf(score),
        pinned: false,

        front: {
            identity: '',
            appearance: '',
            manner: '',
            relationToUser: '',
            knownFacts: [],
        },

        back: {
            origin: '',
            motive: '',
            secret: '',
            timeline: [],
        },

        state: {
            where: '',
            health: '',
            mood: '',
            doing: '',
        },

        relations: [],

        createdTurn: 0,
        updatedTurn: 0,
        createdAt: now,
        updatedAt: now,
    };
}

export function rankOf(score) {
    if (score >= 13) return 'major';
    if (score >= 8) return 'normal';
    if (score >= 4) return 'watched';
    return 'walking';
}

/** 前台文本：注入时只用这个 */
export function frontText(r) {
    const parts = [];
    if (r.front.identity) parts.push(`身份：${r.front.identity}`);
    if (r.front.appearance) parts.push(`外貌：${r.front.appearance}`);
    if (r.front.manner) parts.push(`说话与做派：${r.front.manner}`);
    if (r.front.relationToUser) parts.push(`与{{user}}：${r.front.relationToUser}`);
    if (r.front.knownFacts?.length) parts.push(`已知：${r.front.knownFacts.join('；')}`);
    const st = r.state || {};
    const dyn = [st.where, st.health, st.mood, st.doing].filter(Boolean);
    if (dyn.length) parts.push(`当前：${dyn.join('；')}`);
    if (r.relations?.length) {
        parts.push('关系：' + r.relations.map(x => `${x.target}（${x.label}）`).join('、'));
    }
    return parts.join('\n');
}

export async function loadJournal(chatId){const db=await openDb();return new Promise((resolve,reject)=>{const q=db.transaction('journals').objectStore('journals').get(chatId);q.onsuccess=()=>resolve(q.result?.journal||null);q.onerror=()=>reject(q.error);});}
export async function replaceChat(chatId,records,journal){const db=await openDb();return new Promise((resolve,reject)=>{const t=db.transaction([STORE,'journals'],'readwrite'),s=t.objectStore(STORE);const q=s.index('chatId').openKeyCursor(IDBKeyRange.only(chatId));q.onsuccess=()=>{const c=q.result;if(c){s.delete(c.primaryKey);c.continue();}else{for(const r of records)s.put({...r,chatId});t.objectStore('journals').put({chatId,journal});}};t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});}

export async function saveRepairBackup(chatId,records,journal){const db=await openDb();return new Promise((resolve,reject)=>{const t=db.transaction("repairBackups","readwrite");t.objectStore("repairBackups").put({chatId,records,journal,createdAt:Date.now()});t.oncomplete=resolve;t.onabort=t.onerror=()=>reject(t.error||Error("备份失败，未执行修复"));});}
export async function loadRepairBackup(chatId){const db=await openDb();return new Promise((resolve,reject)=>{const q=db.transaction("repairBackups").objectStore("repairBackups").get(chatId);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
