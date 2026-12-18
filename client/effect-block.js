import {effectIndex,packInfo} from '../shared/effect-pack.js';

export function describeEffectPack(manifest,meta){
 const info=packInfo(meta?.content);
 if(!info)return null;
 const plan=effectIndex(manifest.files);
 if(!plan)return null;
 return {...info,...plan,installed:meta.hasAttribute('data-installed')};
}

// Only called by the gameplay reader. The small file transport stays valid for
// old clients, standalone offline saves and hosts with different asset versions.
export async function openEffectBlock({plan,cache,key,request,signal,digest,progress=()=>{}}){
 if(!plan)return null;
 const {bytes,fingerprint,sha256,path,installed,index}=plan;
 const check=()=>signal?.throwIfAborted();
 if(await digest(new TextEncoder().encode(fingerprint))!==plan.key)return null;
 check();
 const url=key(sha256);
 let response,stored=false;
 if(!installed&&cache){
  response=await cache.match(url).catch(()=>null);
  if(response){
   const blob=await response.blob().catch(()=>null);
   if(blob?.size===bytes&&await digest(await blob.arrayBuffer())===sha256){
    check();return {index,sha256,blob,stored:true};
   }
   await cache.delete(url).catch(()=>{});
  }else{
   // An upgrade must not download another block over a fully populated cache.
   const existing=await cache.keys().catch(()=>[]);
   if(existing.length>=index.size){
    const keys=new Set(existing.map(r=>r.url));
    let count=0;
    for(const id of index.keys())if(keys.has(key(id)))count++;
    if(count>=index.size*.9)return null;
   }
  }
 }
 check();
 const controller=new AbortController(),abort=()=>controller.abort(signal.reason);
 signal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>controller.abort(),15000);
 try{
  response=await request(path,{signal:controller.signal,cache:'force-cache',credentials:'same-origin',mode:'same-origin',redirect:'error'});
  if(response.status!==200||response.type==='opaque'||!response.body||/text\/html/.test(response.headers.get('content-type'))){
   await response.body?.cancel().catch(()=>{});return null;
  }
  const reader=response.body.getReader(),data=new Uint8Array(bytes);
  let seen=0,finished=false;
  try{
   for(;;){
    const {value,done}=await reader.read();
    if(done){finished=true;break;}
    controller.signal.throwIfAborted();
    if(value.byteLength+seen>bytes)return null;
    data.set(value,seen);seen+=value.byteLength;progress(seen/bytes);
   }
  }finally{if(!finished)await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(seen!==bytes||await digest(data)!==sha256)return null;
  check();
  const blob=new Blob([data],{type:'application/octet-stream'});
  if(cache&&!installed){
   try{
    await cache.put(url,new Response(blob,{headers:{'x-dust2-bytes':String(bytes),'x-dust2-sha256':sha256}}));
    stored=true;
   }catch{ /* Storage may be full. Keep the checked block for this room. */ }
  }
  return {index,blob,sha256,stored:stored||installed};
 }finally{
  clearTimeout(timer);
  signal?.removeEventListener('abort',abort);
 }
}
