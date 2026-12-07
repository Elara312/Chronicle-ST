import {relatedGraph} from './src/graph.js';
import {mount,settings,DEFAULTS} from './src/panel.js';
import {listNpc,getNpc,putNpc,rankOf,loadJournal} from './src/store.js';
import {scope,context,reconcile,syncBaiBai} from './src/engine.js';
import {rankNpc} from './src/recall.js';
const run=()=>reconcile().catch(e=>console.warn('[Chronicle]',e));
import {buildInjection,recordInjection,estimateTokens} from './src/injection.js';
window.chronicleInterceptor=async function(chat){const c=context(),id=scope(),s=settings();try{c.setExtensionPrompt('chronicle_npc','',1,s.injectDepth,false,0);if(!id||!s.enabled||!s.autoInject)return;const records=await listNpc(id),j=await loadJournal(id);const picked=rankNpc(records,(chat||[]).slice(-12).map(m=>m.mes).join('\n')).slice(0,s.maxNpc);const world=j?.steps?.at(-1)?.world||j?.baseWorld;const result=buildInjection(picked,world,s);if(scope()!==id)return;c.setExtensionPrompt('chronicle_npc',result.text,1,s.injectDepth,false,0);const entry={...result,at:Date.now(),depth:s.injectDepth,chars:result.text.length,tokens:estimateTokens(result.text),tokenSource:'估算'};recordInjection(id,entry);window.dispatchEvent(new Event('chronicle:injection'));if(typeof c.getTokenCountAsync==='function'&&result.text){Promise.resolve().then(()=>c.getTokenCountAsync(result.text,0)).then(n=>{if(Number.isFinite(n)&&n>=0){entry.tokens=n;entry.tokenSource='ST tokenizer';window.dispatchEvent(new Event('chronicle:injection'));}}).catch(()=>{});}}catch(e){console.warn('[Chronicle]',e);}};

function init(){const c=context();if(!c)return;mount();for(const k of ['MESSAGE_RECEIVED','MESSAGE_SWIPED','MESSAGE_DELETED','MESSAGE_EDITED','CHAT_CHANGED'])if(c.eventTypes?.[k])c.eventSource?.on(c.eventTypes[k],run);window.addEventListener('st-baibai-book:changed',()=>syncBaiBai()?.then(run).catch(console.warn));window.addEventListener('st-baibai-book:ready',()=>syncBaiBai()?.then(run).catch(console.warn));}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
export {DEFAULTS,listNpc,getNpc,putNpc,rankOf};
