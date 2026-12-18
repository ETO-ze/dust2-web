import {shareProvider} from '../shared/share-endpoints.js';

const PART=512*1024,MAX_BYTES=32*1024*1024;
function pause(ms,signal){
 return new Promise((resolve,reject)=>{
  const stop=()=>{clearTimeout(timer);reject(signal.reason);};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
  if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});
 });
}
const temporary=new Set([408,429,500,502,503,504]);
const ensureOpen=signal=>{if(signal.aborted)throw signal.reason||new DOMException('已取消','AbortError');};
const invalid=()=>Object.assign(Error('外观分段与清单不一致'),{invalid:true});

// Bound each response on slower relays. Only immutable, size-pinned objects
// qualify. The caller still validates the SHA-256 of the entire assembled body.
export async function fetchRelayAsset(value,request,{bytes,sha256,fetcher=globalThis.fetch}={}){
 const target=new URL(value);
 if(shareProvider(target.origin)!=='pinggy'||!Number.isSafeInteger(bytes)||bytes<=PART||bytes>MAX_BYTES||
    !/^[0-9a-f]{64}$/.test(sha256)||!target.pathname.includes('/equipment/objects/')||(request?.method||'GET').toUpperCase()!=='GET'||
    !target.pathname.split('/').at(-1).startsWith(sha256+'.')||new Headers(request?.headers).has('range'))
  return fetcher(value,request);
 const controller=new AbortController(),signal=controller.signal;
 const stop=()=>controller.abort(request.signal.reason);
 const detach=()=>request?.signal?.removeEventListener('abort',stop);
 if(request?.signal?.aborted)stop();else request?.signal?.addEventListener('abort',stop,{once:true});
 let at=0,until=0,reader,etag='',failures=0;
 const dispose=async()=>{
  const current=reader;
  reader=null;
  if(current){await current.cancel().catch(()=>{});current.releaseLock?.();}
 };
 async function retry(error){
  ensureOpen(signal);
  if(error.invalid||++failures>2)throw error;
  await pause(250*failures,signal);
  ensureOpen(signal);
 }
 async function open(first=false){
  ensureOpen(signal);
  if(at===until){until=Math.min(at+PART,bytes);failures=0;}
  const headers=new Headers(request?.headers);
  headers.set('Range','bytes='+at+'-'+(until-1));
  const res=await fetcher(value,{...request,headers,signal,cache:'no-store',credentials:request?.credentials==='same-origin'?'same-origin':'omit',redirect:'error'});
  if(temporary.has(res.status)){
   await res.body?.cancel().catch(()=>{});
   throw Error('外观分段请求失败 ('+res.status+')');
  }
  if(first&&!res.ok)return res;
  // A gateway may return the entire object on the first request. Pass this
  // through the same cancellation and length checks as a partial response.
  const whole=first&&res.status===200;
  if(whole)until=bytes;
  const tag=res.headers.get('etag'),length=res.headers.get('content-length');
  if(!res.body||(!whole&&(res.status!==206||res.headers.get('content-range')!=='bytes '+at+'-'+(until-1)+'/'+bytes))||
     (length!==null&&Number(length)!==until-at)||(etag&&tag!==etag)||/text\/html/i.test(res.headers.get('content-type')||'')){
   await res.body?.cancel().catch(()=>{});
   throw invalid();
  }
  if(tag)etag=tag;
  reader=res.body.getReader();
  return res;
 }
 let initial;
 try{
  while(!initial){try{initial=await open(true);}catch(error){await retry(error);}}
 }catch(error){detach();throw error;}
 if(!initial.ok){detach();return initial;}
 const headers=new Headers(initial.headers);
 headers.delete('content-range');headers.delete('content-encoding');
 headers.set('content-length',String(bytes));headers.set('cache-control','no-store');
 const stream=new ReadableStream({
  async pull(sink){
   try{
    for(;;){
     ensureOpen(signal);
     if(at===bytes){detach();sink.close();return;}
     try{
      if(!reader)await open();
      if(!reader)throw invalid();
      const {done,value}=await reader.read();
      ensureOpen(signal);
      if(done)throw Error('外观分段传输中断');
      if(!value?.byteLength||at+value.byteLength>until)throw invalid();
      at+=value.byteLength;
      sink.enqueue(value);
      if(at===until)await dispose();
      if(at===bytes){detach();sink.close();}
      return;
     }catch(error){await dispose();await retry(error);}
    }
   }catch(error){detach();await dispose();sink.error(error);}
  },
  async cancel(reason){detach();controller.abort(reason);await dispose();}
 });
 return new Response(stream,{status:200,headers});
}
