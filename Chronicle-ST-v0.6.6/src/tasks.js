let active=null, pending=[], history=[], paused=false, seq=0;
export const taskState=()=>({active,pending:[...pending],history:[...history],paused});
export const signal=()=>active?.controller.signal;
export function guard(){signal()?.throwIfAborted();}
export function detail(value){if(active)active.detail=value;}
export function enqueueTask(fn,meta={}){if(meta.auto&&paused)return Promise.resolve(null);return new Promise((resolve,reject)=>{pending.push({id:++seq,fn,meta,resolve,reject,queued:Date.now(),status:'waiting',controller:new AbortController()});pump();});}
function finish(t,status,error){t.status=status;t.error=error;t.ended=Date.now();history.unshift(t);history=history.slice(0,40);}
async function pump(){if(active||!pending.length)return;const i=pending.findIndex(t=>!t.meta.auto);const t=pending.splice(i<0?0:i,1)[0];active=t;t.status='running';t.started=Date.now();try{const result=await t.fn();guard();finish(t,'done');t.resolve(result);}catch(e){finish(t,t.controller.signal.aborted?'cancelled':'failed',String(e.message||e));t.reject(e);}finally{active=null;pump();}}
export function cancelTask(id){if(active?.id===id){active.controller.abort(new Error('任务已取消'));active.status='cancelling';return;}const i=pending.findIndex(t=>t.id===id);if(i>=0){const t=pending.splice(i,1)[0];t.controller.abort();finish(t,'cancelled');t.reject(Error('任务已取消'));}}
export function cancelWaiting(){for(const t of [...pending])cancelTask(t.id);}
export function pauseAuto(v){paused=v;if(v)for(const t of [...pending])if(t.meta.auto)cancelTask(t.id);}
export function retryTask(id){const t=history.find(x=>x.id===id);if(t&&['failed','cancelled'].includes(t.status))return enqueueTask(t.fn,t.meta);}
