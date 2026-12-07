/**
 * Chronicle · 人物志 — 设置（单独成文件，避免 ai.js 和 panel.js 互相 import 成环）
 */

const MODULE = 'chronicle';

export const DEFAULTS = {
    enabled: true,
    uiFont: 16, uiContrast: 95, uiTheme: "auto", graphFont: 16, graphSpacing: 85,
    autoInject: true,
    autoUpdate: true,
    analysisStrategy: "balanced", analysisModel: "", creationModel: "", worldSimulation: true, baiBaiSync: true,
    injectDepth: 4,
    maxNpc: 6,
    scanDepth: 40,
    showBackstage: false,

    // 副 API：留空就走酒馆当前连接
    apiMode: 'custom',            // 'custom' | 'st'
    apiBaseUrl: '',
    apiKey: '',
    apiModel: '',
    apiTemperature: 0.7,
    analysisTimeout: 300,
    creationTimeout: 480,

    // 召回
    recallTopK: 5,
    recallMinScore: 1.2,

    // 排除主角（{{char}}）与玩家本人，别把他们也建档
    excludeProtagonist: true,

    // 逐层巡哨（每来一条回复就跑一次，输入只有那一条）
    autoWatchFloor: true,
    summaryBatchSize: 5, backfillSummaries: false, autoBuildProfiles: true, injectBudget: 6000, injectMode: "balanced",
    watchMinLen: 60,      // 太短的回复直接跳过，省钱
    watchCount: 0,        // 本次会话已处理楼层
    watchFacts: 0,        // 累计写入的事实条数
};

/** 主角与玩家的名字，用来排除 */
export function protagonistNames() {
    const c = window.SillyTavern?.getContext?.();
    const out = new Set();
    const push = v => {
        const s = String(v || '').trim();
        if (s) out.add(s);
    };
    push(c?.name1);
    push(c?.name2);
    const ch = c?.characters?.[c?.characterId];
    push(ch?.name);
    return out;
}

export function settings() {
    const c = window.SillyTavern?.getContext?.();
    if (!c) return { ...DEFAULTS };
    c.extensionSettings[MODULE] ??= structuredClone(DEFAULTS);
    for (const k of Object.keys(DEFAULTS)) {
        if (c.extensionSettings[MODULE][k] === undefined) {
            c.extensionSettings[MODULE][k] = DEFAULTS[k];
        }
    }
    return c.extensionSettings[MODULE];
}

export function save() {
    window.SillyTavern?.getContext?.().saveSettingsDebounced?.();
}

export function applyAppearance(el){const s=settings();el.dataset.chrTheme=s.uiTheme||'auto';el.style.setProperty('--chr-font',`${s.uiFont||16}px`);el.style.setProperty('--chr-contrast',String((s.uiContrast||95)/100));}
