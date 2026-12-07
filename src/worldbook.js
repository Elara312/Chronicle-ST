// Read only books bound to the current chat, character, persona or global selection.
const namesOf=v=>Array.isArray(v)?v.flatMap(namesOf):typeof v==='string'&&v.trim()?[v.trim()]:[];
export function selectEntries(books,subjects,budget=12000){
 const terms=[...new Set(subjects.flatMap(r=>[r.name,...(r.aliases||[])]).filter(x=>typeof x==='string'&&x.trim().length>=2).map(x=>x.trim().toLowerCase()))];
 const hits=[];for(const {name,data} of books){for(const e of Object.values(data?.entries||{})){
 if(!e||e.disable||e.disabled||typeof e.content!=='string'||!e.content.trim())continue;
 const keys=[...namesOf(e.key),...namesOf(e.keysecondary)].map(x=>x.toLowerCase());const title=String(e.comment||e.name||'');const body=e.content.toLowerCase();
 const exact=terms.some(t=>keys.includes(t));const titled=terms.some(t=>title.toLowerCase().includes(t));const mentioned=terms.some(t=>body.includes(t)||keys.some(k=>k.includes(t)));
 if(!exact&&!titled&&!mentioned&&!e.constant)continue;
 hits.push({book:name,uid:e.uid,title,content:e.content,score:exact?100:titled?80:mentioned?50:10});}}
 hits.sort((a,b)=>b.score-a.score);let text='';const sources=[];for(const h of hits){const header=`\n[${h.book} / ${h.title||h.uid||'条目'}]\n`;const left=budget-text.length-header.length;if(left<100)break;const content=h.content.slice(0,Math.min(left,6000));text+=header+content;sources.push({book:h.book,title:h.title,uid:h.uid,truncated:content.length<h.content.length});}return {text,sources};
}
export async function readBoundBooks(c){
 // ST exports these bindings from its world-info module; avoid running the normal activation pipeline (sticky/cooldown side effects).
 const mod=await import('/scripts/world-info.js');
 const ch=c?.characters?.[c.characterId];const avatar=ch?.avatar;const wi=mod.world_info||{};
 const extra=(wi.charLore||[]).filter(x=>x.name===avatar||x.name===avatar?.replace(/\.png$/i,'')).flatMap(x=>namesOf(x.extraBooks));
 const selected=[...new Set([...namesOf(mod.selected_world_info),...namesOf(wi.globalSelect),...namesOf(ch?.data?.extensions?.world),...namesOf(c?.chatMetadata?.world_info),...namesOf(c?.powerUserSettings?.persona_description_lorebook),...extra])];
 const books=[];const errors=[];for(const name of selected){try{let data;if(typeof mod.loadWorldInfo==='function')data=await mod.loadWorldInfo(name);else{const res=await fetch('/api/worldinfo/get',{method:'POST',headers:c.getRequestHeaders?.()||{'Content-Type':'application/json'},body:JSON.stringify({name})});if(!res.ok)throw Error(String(res.status));data=await res.json();}if(!data?.entries)throw Error('无条目');books.push({name,data});}catch(e){errors.push(name+': '+e.message);}}
 if(errors.length)throw Error('世界书读取失败：'+errors.join('；'));return books;
}
