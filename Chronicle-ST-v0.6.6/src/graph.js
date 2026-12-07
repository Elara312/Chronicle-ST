// Shared facts live in journal snapshots, never in player-facing fields.
export function graphOf(world){return world.graph??={edges:[],facts:[],groups:[],initialized:false};}
const clean=v=>typeof v==='string'?v.trim().slice(0,2000):'';
export const internalId=v=>/^npc_[a-z0-9]+_[a-z0-9]+$/i.test(String(v||''));
export const validName=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=80&&!internalId(v.trim())&&!/\{\{|\}\}|[\uFFFD\u0000-\u001f]/.test(v)&&!/^(未知|某人|unknown|npc[_ -]?\d+|PLAYER)$/i.test(v.trim());
const array=v=>Array.isArray(v)?v:[];
export function mergeGraph(world,data,records,turn,update=false){const g=graphOf(world), ids=new Set(records.map(r=>r.id));
 const know=v=>array(v).filter(x=>ids.has(x)||x==='PLAYER');
 for(const e of array(data.edges).slice(0,80)){if(!ids.has(e.a)||!ids.has(e.b)||e.a===e.b||!clean(e.type)||!clean(e.truth))continue;const key=JSON.stringify([[e.a,e.b].sort(),clean(e.type)]);const old=g.edges.find(x=>x.key===key);const next={key,a:e.a,b:e.b,type:clean(e.type),truth:clean(e.truth),public:clean(e.public),knowers:know(e.knowers),attitudeA:clean(e.attitudeA),attitudeB:clean(e.attitudeB),origin:clean(e.origin),turn};if(!old)g.edges.push(next);else if(update){old.history??=[];if(old.truth!==next.truth||old.attitudeA!==next.attitudeA||old.attitudeB!==next.attitudeB)old.history.push({...old,history:undefined});for(const k of ["truth","public","attitudeA","attitudeB","origin"])if(next[k])old[k]=next[k];old.knowers=[...new Set([...old.knowers,...next.knowers])];old.turn=turn;}else if(old.truth!==next.truth){old.conflicts??=[];if(!old.conflicts.some(x=>x.truth===next.truth))old.conflicts.push(next);}}
 for(const f of array(data.facts).slice(0,60)){const text=clean(f.text),participants=array(f.participants).filter(x=>ids.has(x));if(text&&participants.length&&!g.facts.some(x=>x.text===text))g.facts.push({text,participants,knowers:know(f.knowers),source:clean(f.source),turn});}
 for(const o of array(data.groups).slice(0,20)){const name=clean(o.name);if(!name)continue;const members=array(o.members).filter(x=>ids.has(x));const old=g.groups.find(x=>x.name===name);if(old)old.members=[...new Set([...old.members,...members])];else g.groups.push({name,members,goal:clean(o.goal),resources:clean(o.resources),conflict:clean(o.conflict),turn});}g.initialized=true;return g;}
export function relatedGraph(world,ids){const g=graphOf(world),set=new Set(ids);return {edges:g.edges.filter(e=>set.has(e.a)||set.has(e.b)).slice(-30),facts:g.facts.filter(f=>f.participants.some(x=>set.has(x))).slice(-30),groups:g.groups.filter(o=>o.members.some(x=>set.has(x))).slice(-10)};}
export const graphSchema='输出 JSON {edges:[{a,b,type,truth,public,knowers:[],attitudeA,attitudeB,origin}],facts:[{text,participants:[],knowers:[],source}],groups:[{name,members:[],goal,resources,conflict}]}。所有人物引用必须使用给定 id；PLAYER 仅在剧情确实揭露时加入 knowers。未揭露的关系 public 留空。区分正文事实与自主补全，source 标注来源；不推翻旧事实，不强行给每个人建立关系。';

// Legacy biographies are private by default. Resolve only unambiguous names.
export function indexProfiles(world,records,turn,create,skip=new Set()){
 const g=graphOf(world);let added=0;
 for(const r of [...records].filter(x=>validName(x.name))) for(const rel of array(r.relations)){
  const raw=clean(rel.target),byId=records.find(x=>x.id===raw&&validName(x.name));const name=byId?.name||raw,type=clean(rel.label);if(!validName(name))continue; if(byId)rel.target=name;if(!name||!type||skip.has(name)||name===r.name||r.aliases?.includes(name))continue;
  const hits=byId?[byId]:records.filter(x=>validName(x.name)&&(x.name===name||x.aliases?.includes(name)));if(hits.length>1)continue;
  let target=hits[0];if(!target&&create){target=create(name);target.profileMentionOnly=true;records.push(target);added++;}if(!target||target.id===r.id)continue;
  if(g.edges.some(e=>((e.a===r.id&&e.b===target.id)||(e.b===r.id&&e.a===target.id))&&e.type===type))continue;
  mergeGraph(world,{edges:[{a:r.id,b:target.id,type,truth:clean(rel.note)||`${r.name} 对 ${target.name}：${type}`,public:'',knowers:[],origin:'人物小传（后台，待核对）'}]},records,turn);
 }return added;
}
export function profileContext(world,records,r){const graph=relatedGraph(world,[r.id]);const ids=new Set(graph.edges.flatMap(e=>[e.a,e.b]));return records.filter(x=>x.id!==r.id&&ids.has(x.id)).slice(0,8).map(x=>({id:x.id,name:x.name,identity:x.front?.identity||x.external?.identity,back:Object.fromEntries(Object.entries(x.back||{}).filter(([k])=>['origin','biography','secret','motive'].includes(k)).map(([k,v])=>[k,clean(v).slice(0,450)]))}));}

// Repair only unmistakable internal-ID names; preserve unresolved records in backup.
export function repairIds(records,world){const bad=records.filter(r=>internalId(r.name)), good=records.filter(r=>!internalId(r.name)), map=new Map(bad.map(r=>[r.id,good.find(x=>x.id===r.name)?.id]));const ids=new Map(good.map(r=>[r.id,r.name]));const ref=x=>map.has(x)?map.get(x):x;for(const r of good){r.relations=array(r.relations).flatMap(e=>{const t=ref(e.target);if(!t||internalId(t)&&!ids.has(t))return [];return [{...e,target:ids.get(t)||t}];});}if(world?.graph){const g=world.graph;g.edges=array(g.edges).flatMap(e=>{const a=ref(e.a),b=ref(e.b);if(!a||!b||a===b)return [];return [{...e,a,b,key:JSON.stringify([[a,b].sort(),e.type]),knowers:array(e.knowers).map(ref).filter(Boolean)}];});const seen=new Set();g.edges=g.edges.filter(e=>!seen.has(e.key)&&seen.add(e.key));for(const f of array(g.facts)){f.participants=[...new Set(array(f.participants).map(ref).filter(Boolean))];f.knowers=array(f.knowers).map(ref).filter(Boolean);}for(const o of array(g.groups))o.members=[...new Set(array(o.members).map(ref).filter(Boolean))];}return good;}
