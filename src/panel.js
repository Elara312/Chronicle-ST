import {injectionHistory} from './injection.js';
import {taskState,cancelTask,cancelWaiting,pauseAuto,retryTask} from './tasks.js';
import {removeProfiles,ignoredNames,restoreName,repairGhosts,exportRepairBackup} from './engine.js';
import {showGraph} from './graphview.js';
import {scope, reconcile, syncBaiBai, manageProfile, initializeGraph, rebuildProfiles} from './engine.js';
import {loadJournal,replaceChat} from './store.js';
/**
 * Chronicle · 人物志 — 面板
 * 默认只显示"前台"（女主有机会知道的）；后台真相要手动点开。
 */

import {
    listNpc, getNpc, putNpc, deleteNpc, createRecord, rankOf, RANK_LABEL, frontText,
} from './store.js';
import { scanCandidates, buildProfile } from './ai.js';
import { DEFAULTS, settings, save, protagonistNames, applyAppearance } from './config.js';
import { pullBaiBaiNpcs, pullLifeDetails, AFFINITY_LABEL } from './baibai.js';

export { DEFAULTS, settings, save };

function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
}

function chatId(){return scope();}

function recentText(limit) {
    const c = window.SillyTavern?.getContext?.();
    const chat = c?.chat || [];
    return chat.slice(-limit)
        .map(m => `${m.is_user ? c.name1 : (m.name || c.name2 || '旁白')}：${m.mes || ''}`)
        .join('\n');
}

let panelEl = null;
let currentTab = 'list';
let openedId = null;

function buildShell() {
    const panel = el('section', 'chr-panel');
    panel.id = 'chr-panel';

    const head = el('header', 'chr-head');
    const title = el('div', 'chr-title');
    title.append(el('strong', '', 'Chronicle'), el('small', '', ' 人物志'));
    const close = el('button', 'chr-x', '×');
    close.addEventListener('click', () => {panel.classList.remove('is-open');panel.querySelector('#chr-body').replaceChildren();});
    head.append(title, close);

    const tabs = el('nav', 'chr-tabs');
    for (const [key, label] of [['list', '人物'], ['settings', '设置'], ['tasks','后台任务'], ['injection','注入监控']]) {
        const b = el('button', 'chr-tab', label);
        b.dataset.tab = key;
        b.addEventListener('click', () => { currentTab = key; openedId = null; render(); });
        tabs.append(b);
    }

    const body = el('div', 'chr-body');
    body.id = 'chr-body';

    panel.append(head, tabs, body);
    document.body.append(panel);
    return panel;
}

async function render() {
    if (!panelEl) return;
    applyAppearance(panelEl);
    panelEl.querySelectorAll('.chr-tab').forEach(t => {
        t.classList.toggle('is-active', t.dataset.tab === currentTab);
    });
    const body = panelEl.querySelector('#chr-body');
    body.replaceChildren();

    if(currentTab==='injection')return renderInjection(body);
    if(currentTab==='tasks')return renderTasks(body);
    if (currentTab === 'settings') return renderSettings(body);
    if (openedId) return renderDetail(body);
    return renderList(body);
}

async function renderList(body) {
    const s = settings();
    const skip = s.excludeProtagonist ? protagonistNames() : new Set();
    const items = (await listNpc(chatId())).filter(r => !r.isProtagonist && !r.profileMentionOnly && !skip.has(r.name));
    const bar = el('div', 'chr-bar');

    const scan = el('button', 'chr-btn chr-btn-main', '立即增量分析');
    scan.addEventListener('click', () => reconcile({manual:true}).then(render).catch(e=>alert(e.message)));
    const sync = el('button', 'chr-btn', '柏宝书导入');
    sync.addEventListener('click', async () => {
        sync.disabled=true; sync.textContent='导入中…';
        try {const r=await syncBaiBai({manual:true});alert(r.total?`导入完成：新增 ${r.added} 人，更新 ${r.merged} 人，跳过 ${r.skipped} 人。`:'柏宝书当前聊天没有人物记录。');await render();}
        catch(e){alert('导入失败：'+e.message);}
        finally{sync.disabled=false;sync.textContent='柏宝书导入';}
    });
    const graph=el('button','chr-btn','初始化 / 补全关系网');graph.onclick=async()=>{if(manageBusy)return;manageBusy=true;graph.disabled=true;taskNotice('正在分析关系网…');try{const g=await initializeGraph((i,n,label)=>taskNotice(`关系网 ${i}/${n} · ${label}`));taskNotice(`关系网完成：${g.edges.length} 条关系，${g.facts.length} 条事实，${g.groups.length} 个组织`,'success');await render();}catch(e){taskNotice('关系网失败：'+e.message,'error');}finally{manageBusy=false;graph.disabled=false;}};
    const rebuild=el('button','chr-btn','从小传重建图谱');
    const refreshRebuild=()=>{rebuild.disabled=!!rebuildTask;rebuild.textContent=rebuildTask?`${rebuildTask.stage} · ${Math.floor((Date.now()-rebuildTask.start)/1000)}秒`:'从小传重建图谱';};
    refreshRebuild();
    rebuild.onclick=async()=>{
        if(rebuildTask)return;
        const task={start:Date.now(),stage:'等待后台队列（不调用 API）'};rebuildTask=task;
        const update=()=>{refreshRebuild();taskNotice(`重建图谱：${task.stage} · 已等待 ${Math.floor((Date.now()-task.start)/1000)} 秒`);};
        update();const timer=setInterval(update,1000);
        try{const g=await rebuildProfiles(stage=>{task.stage=stage;update();});clearInterval(timer);taskNotice(`图谱已更新：${g.edges.length} 条关系`+(g.edges.length?'。如未见连线，请开启偷看隐藏关系。':'。未提取到关系，请检查小传的真实关系字段。'),g.edges.length?'success':'warning');}
        catch(e){clearInterval(timer);taskNotice('重建图谱失败：'+(e?.message||String(e)),'error');}
        finally{clearInterval(timer);rebuildTask=null;refreshRebuild();if(panelEl?.classList.contains('is-open'))await render();}
    };
    const view=el('button','chr-btn','众生图谱');view.onclick=async()=>{const id=scope(),j=await loadJournal(id),all=await listNpc(id);if(scope()!==id)return;showGraph(all,(j?.steps?.at(-1)?.world||j?.baseWorld)?.graph,n=>{openedId=n;render();},n=>runManage(view,[n],'build'));};const repair=el("button","chr-btn","修复编号人物");repair.onclick=async()=>{const all=await listNpc(scope());const bad=all.filter(r=>/^npc_[a-z0-9]+_[a-z0-9]+$/i.test(r.name));if(!confirm(`发现 ${bad.length} 个编号人物。备份后迁移可匹配关系，清除无法匹配节点？`))return;try{taskNotice("正在排队修复…");const n=await repairGhosts();taskNotice(`已清理 ${n} 个编号人物`,"success");render();}catch(e){taskNotice(e.message,"error");}};const backupBtn=el("button","chr-btn","导出修复备份");backupBtn.onclick=async()=>{try{const b=await exportRepairBackup();const url=URL.createObjectURL(new Blob([JSON.stringify(b)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="chronicle-repair-backup.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){taskNotice(e.message,"error");}};bar.append(scan,sync,rebuild,view,graph,repair,backupBtn);
    body.append(bar);

    if (!items.length) {
        const empty = el('div', 'chr-empty');
        empty.append(
            el('p', '', '这个存档里还没有人物档案。'),
            el('p', 'chr-dim', '点「扫描最近剧情」，让模型从已发生的对话里挑人。'),
        );
        body.append(empty);
        return;
    }

    const stat = el('div', 'chr-stat');
    const major = items.filter(x => x.rank === 'major' || x.rank === 'normal').length;
    stat.append(el('span', '', `共 ${items.length} 人`), el('span', '', `主要 ${major}`));
    body.append(stat);

    const list = el('div', 'chr-list');
    const selected=new Set();const batch=el('button','chr-btn','批量建档（0）');batch.disabled=true;bar.append(batch);const del=el('button','chr-btn','批量删除');del.onclick=()=>doRemove([...selected],'delete');bar.append(del);const ignore=el('button','chr-btn','忽略名单');ignore.onclick=()=>{const names=[...ignoredNames()];const box=el('div','chr-sec');for(const name of names){const b=el('button','chr-btn','恢复 '+name);b.onclick=()=>{restoreName(name);b.remove();};box.append(b);}if(!names.length)box.textContent='暂无忽略人物';body.prepend(box);};bar.append(ignore);
    batch.onclick=()=>runManage(batch,[...selected],'build');

    for (const r of items) {
        const row = el('button', 'chr-row');
        row.append(r.isCandidate
            ? el('span', 'chr-badge chr-candidate', '候选')
            : el('span', 'chr-badge chr-' + r.rank, RANK_LABEL[r.rank] || r.rank));
        const mid = el('span', 'chr-row-mid');
        mid.append(el('b', '', r.name));
        const raw = r.isCandidate
            ? ( '还只是个名字，没建档')
            : (r.front?.identity || '（还没写）');
        const snip = String(raw);
        mid.append(el('small', '', snip.length > 26 ? snip.slice(0, 26) + '…' : snip));
        row.append(mid, el('span', 'chr-score', r.score));
        row.addEventListener('click', () => { openedId = r.id; render(); });
        const line=el('div','chr-select-row');const cb=el('input');cb.type='checkbox';cb.disabled=false;cb.setAttribute('aria-label','选择 '+r.name);cb.onchange=()=>{if(cb.checked)selected.add(r.id);else selected.delete(r.id);batch.disabled=!selected.size;batch.textContent=`批量建档（${selected.size}）`;};line.append(cb,row);list.append(line);
    }
    body.append(list);
}

async function renderDetail(body) {
    const r = await getNpc(openedId);
    if (!r || r.chatId !== scope()) { openedId = null; return render(body); }

    const back = el('button', 'chr-btn', '返回');
    back.addEventListener('click', () => { openedId = null; render(); });

    const head = el('div', 'chr-detail-head');
    head.append(el('h3', '', r.name), el('span', 'chr-badge chr-' + r.rank, RANK_LABEL[r.rank] || r.rank));
    body.append(back, head);

    const sec = (t, rows) => {
        const box = el('div', 'chr-sec');
        box.append(el('h4', '', t));
        for (const [k, v] of rows) {
            if (!v) continue;
            const line = el('div', 'chr-line');
            line.append(el('span', '', k), el('span', '', v));
            box.append(line);
        }
        return box;
    };

    body.append(sec('前台 · 她有机会知道的', [
        ['身份', r.front.identity || r.external?.identity],
        ['外貌', r.front.appearance || r.external?.appearance],
        ['做派', r.front.manner],
        ['与女主', r.front.relationToUser],
        ['已知', (r.front.knownFacts || []).join('；')],

    ]));

    const tools=el('div','chr-tools');
    for(const [label,mode,disabled] of [[r.profileBuilt?'深化人物小传':'立即生成人物小传',r.profileBuilt?'deepen':'build',r.profileLocked],['标记为重要人物','major',r.rank==='major'],[r.profileLocked?'解除小传锁定':'锁定小传生成','lock',false]]){const b=el('button','chr-btn',label);b.disabled=!!disabled;b.onclick=()=>runManage(b,[r.id],mode);tools.append(b);}for(const [label,mode] of [['清除小传','clear'],['忽略人物','ignore'],['删除人物','delete']]){const b=el('button','chr-btn',label);b.onclick=()=>doRemove([r.id],mode);tools.append(b);}const regen=el('button','chr-btn','重新生成小传');regen.disabled=!!r.profileLocked;regen.onclick=()=>{if(confirm('重新生成背景，保留关系？'))runManage(regen,[r.id],'regenerate');};tools.append(regen);body.append(tools);
    if(r.worldbookSources)body.append(el('p','chr-dim','建档世界书来源：'+(r.worldbookSources.map(x=>x.book+' / '+(x.title||x.uid)+(x.truncated?'（截断）':'')).join('；')||'未匹配条目')));
    body.append(el('p','chr-dim',r.profileBuilt?'已建档 · 深化只补充空字段':'尚未建档 · 手动建档无需达到评分门槛'));
    const privateBox=el('div','chr-sec');privateBox.append(el('h4','','后台真实档案（剧透）'));
    const fields=[['真实身世',r.back?.origin],['人生小传',r.back?.biography],['性格',r.back?.personality],['价值观',r.back?.values],['优点',r.back?.strengths],['缺点',r.back?.weaknesses],['语言特征',r.back?.speech],['欲望',r.back?.desires],['恐惧',r.back?.fears],['心理矛盾',r.back?.conflicts],['真实动机',r.back?.motive],['隐藏秘密',r.back?.secret],['独立目标',r.goals],['幕后计划',r.agenda],['真实关系',r.relations],['角色认知',r.knowledge],['人物编年史',r.events],['后台状态',r.state]];
    for(const [label,value] of fields){const d=el('details','chr-secret');d.append(el('summary','',label+' · 点击偷看'));d.addEventListener('toggle',()=>{if(d.open){if(!d.querySelector('pre'))d.append(el('pre','',typeof value==='string'?value||'暂无记录':value?JSON.stringify(value,null,2):'暂无记录'));}else d.querySelector('pre')?.remove();});privateBox.append(d);}body.append(privateBox);


}

let manageBusy = false;
let rebuildTask = null;
function taskNotice(message, kind='pending') {
    let node=document.getElementById('chr-task-notice');
    if(!node){node=el('div','chr-task-notice');node.id='chr-task-notice';node.setAttribute('role','status');node.setAttribute('aria-live','polite');document.body.append(node);}
    node.dataset.kind=kind;node.replaceChildren(el('strong','','Chronicle · 人物志'),el('div','',message));
    if(kind!=='pending'){const close=el('button','chr-btn','关闭');close.onclick=()=>node.remove();node.append(close);}
}
async function runManage(btn,ids,mode){
    if(manageBusy)return;
    manageBusy=true;const label=btn.textContent;btn.disabled=true;
    const action=({build:'生成人物小传',deepen:'深化人物小传',major:'标记重要人物',lock:'切换档案锁定'})[mode]||'处理档案';
    const start=Date.now();let stage=`${action}：等待后台队列（${ids.length} 人）`;
    const update=()=>{const msg=`${stage} · 已等待 ${Math.floor((Date.now()-start)/1000)} 秒`;taskNotice(msg);btn.textContent=msg;};
    update();const timer=setInterval(update,1000);
    try{
        const result=await manageProfile(ids,mode,(i,n,name)=>{stage=`${action}：${i}/${n} ${name||''}（${mode==='build'||mode==='deepen'?'请求模型并保存':'更新档案'}）`;update();});
        clearInterval(timer);
        const skipped=result.skipped||[];const details=[...result.errors,...skipped];
        taskNotice(`${action}结束：成功 ${result.done} 人，失败 ${result.errors.length} 人，跳过 ${skipped.length} 人。`+(details.length?'\n'+details.join('\n'):''),result.errors.length?'error':result.done?'success':'warning');
        if(panelEl?.classList.contains('is-open'))try{await render();}catch(e){console.warn('[Chronicle] refresh failed',e);}
    }catch(e){clearInterval(timer);taskNotice(`${action}失败：${e?.message||String(e)}`,'error');console.warn('[Chronicle] manual task failed',e);}
    finally{clearInterval(timer);manageBusy=false;btn.disabled=false;btn.textContent=label;}
}
function renderSettings(body) {
    const s = settings();
    const wrap = el('div', 'chr-settings');

    const toggle = (key, label, hint) => {
        const row = el('label', 'chr-toggle');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = !!s[key];
        cb.addEventListener('change', () => { s[key] = cb.checked; save(); });
        row.append(cb, el('span', '', label));
        if (hint) {
            const d = el('div', 'chr-dim chr-hint', hint);
            const box = el('div', 'chr-field');
            box.append(row, d);
            return box;
        }
        return row;
    };

    const num = (key, label, hint, min = 1, max = 60) => {
        const box = el('div', 'chr-field');
        box.append(el('label', '', label));
        const inp = el('input', 'chr-input');
        inp.type = 'number';
        inp.min = String(min);
        inp.max = String(max);
        inp.value = String(s[key]);
        inp.addEventListener('change', () => {
            s[key] = Math.max(min, Math.min(max, Number(inp.value) || min));
            inp.value = String(s[key]);
            save(); applyAppearance(panelEl);
        });
        box.append(inp);
        if (hint) box.append(el('div', 'chr-dim chr-hint', hint));
        return box;
    };

    const text = (key, label, placeholder, hint, type = 'text') => {
        const box = el('div', 'chr-field');
        box.append(el('label', '', label));
        const inp = el('input', 'chr-input chr-input-wide');
        inp.type = type;
        inp.placeholder = placeholder || '';
        inp.value = s[key] ?? '';
        inp.addEventListener('change', () => { s[key] = inp.value.trim(); save(); });
        box.append(inp);
        if (hint) box.append(el('div', 'chr-dim chr-hint', hint));
        return box;
    };

    const divider = t => {
        const d = el('div', 'chr-divider');
        d.append(el('span', '', t));
        return d;
    };

    const theme=el('select','chr-input');for(const [v,t] of [['auto','跟随酒馆'],['light','浅色'],['dark','深色']]){const o=el('option','',t);o.value=v;theme.append(o);}theme.value=s.uiTheme;theme.onchange=()=>{s.uiTheme=theme.value;save();applyAppearance(panelEl);};
    const launcher=document.getElementById('chr-launcher');
    const reset=el('button','chr-btn','重置悬浮按钮位置');reset.onclick=()=>{launcher?.chronicleReset?.();render();};
    const hide=el('button','chr-btn',launcher?.hidden?'显示悬浮按钮':'隐藏悬浮按钮');hide.disabled=!document.getElementById('chr-menu-entry');hide.onclick=()=>{launcher?.chronicleHide?.(!launcher.hidden);render();};
    wrap.append(divider('悬浮按钮'),el('p','chr-dim','长按或直接拖动按钮；位置仅保存在当前浏览器。隐藏后可从酒馆扩展菜单打开。'),reset,hide);
    wrap.append(divider('外观'),theme,num('uiFont','正文字号','像素',12,22),num('uiContrast','文字对比度','百分比',70,100),num('graphFont','图谱字号','像素',12,24),num('graphSpacing','图谱节点间距','像素',60,150));
    wrap.append(
        toggle('enabled', '启用插件'),
        toggle('autoInject', '自动注入人物记忆', '只注入「底细」（出身、动机、秘密、关系、履历）。当下的身份、外貌、处境交给柏宝书，不重复。'),
        toggle('autoWatchFloor', '自动增量分析', '每积累指定数量的有效新摘要分析一次；独立模式按新回复计数。'),
        num('summaryBatchSize','摘要分析间隔','每 N 条新摘要调用一次分析模型',1,30),
        toggle('backfillSummaries','首次迁移补扫历史','默认关闭；仅首次初始化增量日志时生效。'),
        toggle('autoBuildProfiles','自动建档','重要人物单独排队建档。'),
        num('injectBudget','注入字符预算','限制完整 Chronicle 注入文本（含提示词与关系）',2000,30000),

        toggle('excludeProtagonist', '排除主角与玩家', '主角不建档也不注入——他的设定在角色卡里。'),
        num('injectDepth', '注入深度', '越小越靠近最新消息，1-4 都合适。', 0, 20),
        num('maxNpc', '单轮最多注入几个人', '和下面的召回条数取较小值。', 1, 20),
        num('scanDepth', '扫描楼层数', '点「扫描最近剧情」时读多少条消息。', 5, 200),
    );

    const mode=el('select','chr-input');for(const [v,t,b] of [['compact','精简',3000],['balanced','均衡',6000],['full','完整',12000]]){const o=el('option','',t);o.value=v;mode.append(o);}mode.value=s.injectMode;mode.onchange=()=>{s.injectMode=mode.value;s.injectBudget=({compact:3000,balanced:6000,full:12000})[mode.value];save();render();};wrap.append(divider('注入模式'),mode);
    wrap.append(divider('副 API（强烈建议填）'));
    wrap.append(
        el('p', 'chr-dim chr-hint', '未配置则不调用主 API。'),
        text('apiBaseUrl', '接口地址', 'https://api.deepseek.com 或 https://api.siliconflow.cn/v1',
            '填到 /v1 或根地址都可以，插件自己补 /chat/completions。'),
        text('apiKey', 'API Key', 'sk-...', '', 'password'),
        text('analysisModel', '分析模型', 'zai-org/GLM-5.3-Flash', ''),
        text('creationModel', '创作模型', 'deepseek-ai/DeepSeek-V4.1-Flash', ''),
        text('analysisStrategy','分析策略（balanced / deep）','balanced','balanced 优先摘要；deep 同时参考原文。'), toggle('worldSimulation','幕后推演'), toggle('baiBaiSync','柏宝书自动同步'),
        text('apiModel', '备用模型名', 'deepseek-chat / Qwen/Qwen2.5-7B-Instruct', ''),
        num('analysisTimeout', '分析模型超时（秒）', '默认300秒；慢速模型可提高。', 30, 900),
        num('creationTimeout', '创作模型超时（秒）', '默认480秒。', 30, 900),
        num('apiTemperature', '温度', '人物建档要稍微发散一点，0.7 左右。', 0, 2),
    );

    wrap.append(divider('召回'));
    wrap.append(
        num('recallTopK', '每轮最多召回几人', '按本地打分排序，不花 token。', 1, 12),
        el('p', 'chr-dim chr-hint', '召回用字符二元组打分（中文不需要分词），完全是本地计算。'),
    );

    wrap.append(el('p', 'chr-dim', '提示：档案存在本机浏览器（IndexedDB），换设备不会跟着走。'));
    wrap.append(el('p', 'chr-dim',
        `增量分析间隔：${s.summaryBatchSize} 条摘要`));
    const backup=el('button','chr-btn','导出当前存档（含秘密，请勿打开阅读）');backup.onclick=async()=>{const id=scope();if(!id)return;const data={version:3,records:await listNpc(id),journal:await loadJournal(id)};const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='chronicle-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};wrap.append(backup);
    body.append(wrap);
}

/** 从柏宝书拉人：有就合并，没有就新建 */
async function runSync(btn) {
    btn.disabled = true;
    btn.textContent = '同步中…';
    try {
        const res = await pullBaiBaiNpcs();
        if (!res.ok) { alert('柏宝书不可用：' + res.reason); return; }
        if (!res.npcs.length) { alert('柏宝书里这个存档还没有人物记录。'); return; }

        const existing = await listNpc(chatId());
        const s = settings();
        const skip = s.excludeProtagonist ? protagonistNames() : new Set();

        // 之前误导入的主角/玩家，顺手清掉
        let removed = 0;
        for (const r of existing) {
            if (skip.has(r.name) || r.isProtagonist) {
                await deleteNpc(r.id);
                removed++;
            }
        }

        let added = 0, merged = 0;

        for (const n of res.npcs) {
            if (skip.has(n.name)) continue;
            const life = await pullLifeDetails(n.name);
            const hit = existing.find(x => x.name === n.name && !skip.has(x.name));

            if (hit) {
                if (n.identity && !hit.front.identity) hit.front.identity = n.identity;
                if (n.appearance && !hit.front.appearance) hit.front.appearance = n.appearance;
                if (n.manner && !hit.front.manner) hit.front.manner = n.manner;
                if (n.place) hit.state.where = n.place;
                if (n.condition) hit.state.health = n.condition;
                const set = new Set(hit.front.knownFacts || []);
                for (const f of [n.note, ...life]) if (f) set.add(f);
                hit.front.knownFacts = [...set].slice(-14);
                if (n.affinityInner !== null || n.affinityOuter !== null) {
                    hit.affinity = {
                        inner: n.affinityInner,
                        outer: n.affinityOuter,
                        label: `${AFFINITY_LABEL[String(n.affinityInner)] || '？'}／${AFFINITY_LABEL[String(n.affinityOuter)] || '？'}`,
                    };
                }
                await putNpc(hit);
                merged++;
            } else {
                const rec = createRecord({ chatId: chatId(), name: n.name, aliases: [], score: 8 });
                rec.front.identity = n.identity;
                rec.front.appearance = n.appearance;
                rec.front.manner = n.manner;
                rec.state.where = n.place;
                rec.state.health = n.condition;
                rec.front.knownFacts = [n.note, ...life].filter(Boolean).slice(-10);
                if (n.affinityInner !== null || n.affinityOuter !== null) {
                    rec.affinity = {
                        inner: n.affinityInner,
                        outer: n.affinityOuter,
                        label: `${AFFINITY_LABEL[String(n.affinityInner)] || '？'}／${AFFINITY_LABEL[String(n.affinityOuter)] || '？'}`,
                    };
                }
                await putNpc(rec);
                added++;
            }
        }
        alert(`同步完成：新增 ${added} 人，更新 ${merged} 人${removed ? `，清掉主角误档 ${removed} 条` : ''}。\n（这里只收「底细」；当下的身份、外貌、处境仍以柏宝书注入为准，不重复。）`);
        render();
    } catch (e) {
        alert('同步失败：' + e.message);
    } finally {
        btn.disabled = false;
        btn.textContent = '柏宝书导入';
    }
}

/** 把巡哨攒下的候选一次性建成档案 */
async function runBuildCandidates(btn, list) {
    btn.disabled = true;
    const ctxText = recentText(30);
    for (let i = 0; i < list.length; i++) {
        btn.textContent = `建档 ${i + 1}/${list.length}…`;
        const rec = list[i];
        try {
            const p = await buildProfile({
                name: rec.name,
                aliases: rec.aliases,
                recentText: ctxText,
            });
            if (p.front) rec.front = { ...rec.front, ...p.front };
            if (p.back) rec.back = { ...rec.back, ...p.back };
            if (Array.isArray(p.relations)) rec.relations = p.relations;
            rec.isCandidate = false;
            rec.score = Math.max(Number(rec.score) || 0, 8);
        } catch (e) {
            console.warn('[Chronicle] 候选建档失败', rec.name, e);
            alert(`「${rec.name}」建档失败：${e.message}\n（已跳过，可以稍后单独重试）`);
        }
        await putNpc(rec);
    }
    btn.disabled = false;
    render();
}

async function runScan(btn) {
    const s = settings();
    btn.disabled = true;
    btn.textContent = '扫描中…';
    try {
        const known = (await listNpc(chatId())).map(x => x.name);
        const found = await scanCandidates({ recentText: recentText(s.scanDepth), known });
        if (!found.length) { alert('没找到可建档的人。'); return; }
        showPicker(found);
    } catch (e) {
        alert('扫描失败：' + e.message);
    } finally {
        btn.disabled = false;
        btn.textContent = '立即增量分析';
    }
}

function showPicker(found) {
    const mask = el('div', 'chr-mask');
    const box = el('div', 'chr-picker');
    box.append(el('h3', '', '发现这些人物'));
    box.append(el('p', 'chr-dim', '勾选要建档的。分数只是参考，你可以凭印象挑。'));

    const rows = found.map(f => {
        const row = el('label', 'chr-pick-row');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = f.score >= 8;
        cb.dataset.name = f.name;
        const info = el('div', 'chr-pick-info');
        info.append(el('b', '', `${f.name}　${f.score} 分  ${RANK_LABEL[rankOf(f.score)]}`));
        info.append(el('small', '', f.reason || ''));
        row.append(cb, info);
        return { row, cb, f };
    });
    rows.forEach(x => box.append(x.row));

    const actions = el('div', 'chr-tools');
    const go = el('button', 'chr-btn chr-btn-main', '建档');
    const cancel = el('button', 'chr-btn', '取消');
    cancel.addEventListener('click', () => mask.remove());
    go.addEventListener('click', async () => {
        const picked = rows.filter(x => x.cb.checked).map(x => x.f);
        if (!picked.length) return mask.remove();
        go.disabled = true;
        const ctxText = recentText(30);
        for (let i = 0; i < picked.length; i++) {
            go.textContent = `建档 ${i + 1}/${picked.length}…`;
            const f = picked[i];
            const rec = createRecord({ chatId: chatId(), name: f.name, aliases: f.aliases, score: f.score });
            try {
                const p = await buildProfile({
                    name: f.name, aliases: f.aliases, recentText: ctxText,
                });
                if (p.front) rec.front = { ...rec.front, ...p.front };
                if (p.back) rec.back = { ...rec.back, ...p.back };
                if (Array.isArray(p.relations)) rec.relations = p.relations;
            } catch (e) {
                rec.front.knownFacts = ['（建档时模型调用失败，可稍后点「重新生成档案」）'];
                console.warn('[Chronicle] build failed', e);
            }
            await putNpc(rec);
        }
        mask.remove();
        render();
    });
    actions.append(go, cancel);
    box.append(actions);

    mask.append(box);
    document.body.append(mask);
}

// Device-local launcher preferences; never written to ST account settings.
const launcherKey='chronicle.launcher.v1';
function launcherPrefs(){try{return JSON.parse(localStorage.getItem(launcherKey)||'{}')||{};}catch{return {};}}
function saveLauncher(p){try{localStorage.setItem(launcherKey,JSON.stringify(p));}catch{}}
function setupLauncher(b){
 let prefs=launcherPrefs(), drag=null, suppress=false;
 const bounds=()=>({x:Math.max(0,window.innerWidth-b.offsetWidth-8),y:Math.max(0,window.innerHeight-b.offsetHeight-8)});
 const place=(x,y)=>{const m=bounds();b.style.left=Math.max(0,Math.min(m.x,x))+'px';b.style.top=Math.max(0,Math.min(m.y,y))+'px';b.style.bottom='auto';};
 const restore=()=>{if(b.hidden)return;const m=bounds();place(Number.isFinite(prefs.x)?prefs.x*m.x:m.x,Number.isFinite(prefs.y)?prefs.y*m.y:Math.min(80,m.y));};
 const remember=()=>{const m=bounds(),r=b.getBoundingClientRect();prefs={...prefs,x:m.x?r.left/m.x:0,y:m.y?r.top/m.y:0};saveLauncher(prefs);};
 b.hidden=!!prefs.hidden;restore();
 b.addEventListener('pointerdown',e=>{if(!e.isPrimary||e.button!==0)return;suppress=false;const r=b.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,l:r.left,t:r.top,moved:false};b.setPointerCapture(e.pointerId);});
 b.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(!drag.moved&&Math.hypot(dx,dy)<7)return;drag.moved=true;place(drag.l+dx,drag.t+dy);});
 const finish=e=>{if(!drag||drag.id!==e.pointerId)return;if(drag.moved){suppress=true;remember();}drag=null;};
 b.addEventListener('pointerup',finish);b.addEventListener('pointercancel',finish);b.addEventListener('lostpointercapture',finish);
 b.addEventListener('click',e=>{if(suppress&&e.detail!==0){e.stopImmediatePropagation();e.preventDefault();suppress=false;}},true);
 window.addEventListener('resize',()=>{if(!drag)restore();});
 b.chronicleReset=()=>{prefs={};saveLauncher(prefs);b.hidden=false;restore();};
 b.chronicleHide=hidden=>{prefs={...prefs,hidden};saveLauncher(prefs);b.hidden=hidden;restore();};
}

export function mount() {
    if (document.getElementById('chr-launcher')) return;
    panelEl = buildShell();

    const launcher = el('button', 'chr-launcher', '人物志');
    launcher.id = 'chr-launcher';
    launcher.type = 'button';
    launcher.addEventListener('click', () => {
        panelEl.classList.toggle('is-open');
        if (panelEl.classList.contains('is-open')) render();else panelEl.querySelector('#chr-body').replaceChildren();
    });
    document.body.append(launcher);
    setupLauncher(launcher);
    const menu=document.querySelector('#extensionsMenu');
    if(menu){const entry=el('div','list-group-item flex-container flexGap5','Chronicle · 人物志');entry.id='chr-menu-entry';entry.setAttribute('role','button');entry.tabIndex=0;const open=()=>{panelEl.classList.add('is-open');render();};entry.onclick=open;entry.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}};menu.append(entry);}

    render();
}

export { chatId, recentText, frontText };

async function doRemove(ids,mode){if(!ids.length)return;if(!confirm(`确认处理 ${ids.length} 人？删除可能被后续剧情重新发现；忽略会阻止再次导入。`))return;try{await removeProfiles(ids,mode);openedId=null;await render();taskNotice('人物管理完成','success');}catch(e){taskNotice(e.message,'error');}}
function renderTasks(body){const draw=()=>{if(!body.isConnected||currentTab!=='tasks'||!panelEl.classList.contains('is-open'))return;body.replaceChildren();const s=taskState();const controls=el('div','chr-tools');const button=(label,fn)=>{const b=el('button','chr-btn',label);b.onclick=fn;return b;};controls.append(button(s.paused?'恢复自动任务':'暂停自动任务',()=>{pauseAuto(!s.paused);draw();}),button('清空等待队列',()=>{cancelWaiting();draw();}),button('停止全部',()=>{cancelWaiting();if(s.active)cancelTask(s.active.id);draw();}));body.append(controls);for(const t of [s.active,...s.pending,...s.history].filter(Boolean)){const row=el('div','chr-sec');row.append(el('strong','',t.meta.label||'后台任务'),el('p','chr-dim',`${t.status} · ${Math.floor(((t.ended||Date.now())-(t.started||t.queued))/1000)} 秒 · ${t.detail||''} ${t.error||''}`));if(['running','waiting'].includes(t.status))row.append(button('取消',()=>{cancelTask(t.id);draw();}));if(['failed','cancelled'].includes(t.status)&&t.meta.scope===scope())row.append(button('重试',()=>{retryTask(t.id)?.catch(e=>taskNotice(e.message,'error'));draw();}));body.append(row);}};draw();}
setInterval(()=>{if(!panelEl)return;const s=taskState();const title=panelEl.querySelector('.chr-title small');if(title)title.textContent=` 人物志 · ${s.active?1:0} 执行 / ${s.pending.length} 等待`;if(currentTab==='tasks'&&panelEl.classList.contains('is-open'))renderTasks(panelEl.querySelector('#chr-body'));},1000);

function renderInjection(body){
 const entries=injectionHistory(chatId());body.append(el('h3','','注入监控'),el('p','chr-dim','仅统计 Chronicle 提交给 ST 的文本，不代表最终主 API 请求。最近20次，本页会话内保存。'));
 const refresh=el('button','chr-btn','刷新');refresh.onclick=()=>render();body.append(refresh);
 if(!entries.length){body.append(el('p','','尚无注入记录，请先生成一次剧情。'));return;}
 for(const [i,e] of entries.entries()){const d=el('details','chr-injection-entry');d.open=i===0;d.append(el('summary','',`${new Date(e.at).toLocaleTimeString()} · ${e.chars.toLocaleString()} 字符 / ${e.tokens.toLocaleString()} token (${e.tokenSource})`));d.append(el('p','',`预算 ${e.budget} · 深度 ${e.depth} · 模式 ${e.mode} · 实际人物 ${e.people.length}/${e.selected} · 关系图 ${e.graphChars} 字符`));const bar=el('progress');bar.max=e.budget;bar.value=e.chars;d.append(bar);for(const p of e.people)d.append(el('p','',`${p.name}：${p.chars} 字符`));const raw=el('details');raw.append(el('summary','','查看注入原文（含后台秘密）'),el('pre','chr-injection-raw',e.text||'无注入'));d.append(raw);body.append(d);}
}
window.addEventListener('chronicle:injection',()=>{if(currentTab==='injection'&&panelEl?.classList.contains('is-open'))render();});
