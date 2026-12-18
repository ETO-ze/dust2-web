import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {getEventListeners} from 'node:events';
import {fetchRelayAsset} from '../client/relay-download.js';

const part=512*1024;
const data=Buffer.alloc(part*2+1457);
for(let i=0;i<data.length;i++)data[i]=(i*37+(i>>10))&255;
const sha=buf=>createHash('sha256').update(buf).digest('hex');
const sha256=sha(data),bytes=data.length;
const url='https://private-test.free.pinggy.net/perf/equipment/objects/aa/'+sha256+'.glb';
function range(request){
 const [start,end]=request.headers.get('Range').slice(6).split('-').map(Number);
 return [start,end];
}
function response(request,{body,extra={},status=206}={}){
 const [a,b]=range(request);
 return new Response(body??data.subarray(a,b+1),{status,headers:{
  'Content-Range':'bytes '+a+'-'+b+'/'+bytes,'Content-Length':String(b-a+1),
  'Content-Type':'model/gltf-binary','ETag':'"fixed"',...extra
 }});
}
const asset=(fetcher,signal)=>fetchRelayAsset(url,{signal},{bytes,sha256,fetcher});
test('only immutable, size-pinned relay objects qualify for a range request',async()=>{
 for(const [target,request,opts] of [
  [url.replace('free.pinggy.net','example.org'),{},{}],[url,{method:'HEAD'},{}],
  [url,{headers:{range:'bytes=2-5'}},{}],[url,{}, {bytes:part}],
  [url,{}, {bytes:32*1024*1024+1}],[url,{}, {sha256:sha256.slice(1)}],
  [url.replace('/equipment/objects/','/other/'),{},{}]
 ]){
  const sentinel=new Response('original');
  const answer=await fetchRelayAsset(target,request,{bytes,sha256,...opts,fetcher:(name,init)=>{
   assert.equal(name,target);assert.equal(init,request);return sentinel;
  }});
  assert.equal(answer,sentinel);
 }
});
test('a confirmed guest may keep same-origin credentials on every part but never include cross-site cookies',async()=>{
 for (const credentials of ['same-origin','omit','include',undefined]){
  let n=0;
  const result=await fetchRelayAsset(url,{credentials},{bytes,sha256,fetcher:async(target,options)=>{
    n++;assert.equal(options.credentials,credentials==='same-origin'?'same-origin':'omit');
    assert.equal(options.redirect,'error');
    return response(options);
  }});
  assert.equal(sha(Buffer.from(await result.arrayBuffer())),sha256);
  assert.equal(n,3);
 }
});

test('missing suffix after a dropped connection is resumed, counted and hashed once',async()=>{
 const calls=[],parent=new AbortController();
 const res=await asset(async(target,r)=>{
  assert.equal(target,url);assert.equal(r.credentials,'omit');assert.equal(r.redirect,'error');
  assert.equal(r.cache,'no-store');calls.push(range(r));
  if(calls.length===1)return response(r,{body:data.subarray(0,39999)});
  if(calls.length===3)return new Response('busy',{status:503});
  return response(r);
 },parent.signal);
 assert.equal(res.status,200);
 assert.equal(Number(res.headers.get('content-length')),bytes);
 assert.equal(res.headers.get('content-range'),null);
 assert.equal(sha(Buffer.from(await res.arrayBuffer())),sha256);
 assert.deepEqual(calls,[[0,part-1],[39999,part-1],[part,2*part-1],[part,2*part-1],[part*2,bytes-1]]);
 assert.equal(getEventListeners(parent.signal,'abort').length,0);
});
test('a full initial response is accepted, bounded and detached on completion',async()=>{
 const parent=new AbortController();
 const r=await asset(()=>new Response(data,{headers:{'content-length':String(bytes)}}),parent.signal);
 assert.equal(sha(Buffer.from(await r.arrayBuffer())),sha256);
 assert.equal(getEventListeners(parent.signal,'abort').length,0);
 await assert.rejects(asset(()=>new Response(data,{headers:{'content-length':'1'}})),/不一致/);
});
test('reject the wrong extent, changed digest tag, an HTML warning or a partial oversized object',async()=>{
 for(const extra of [{'content-range':'bytes 0-8/9'},{'content-length':String(part*2)},{'content-type':'text/html; charset=utf-8'}]){
  let calls=0;
  await assert.rejects(asset((_,r)=>{calls++;return response(r,{extra});}),/不一致/);
  assert.equal(calls,1);
 }
 const changed=await asset((_,r)=>response(r,{extra:{etag:range(r)[0]?'v2':'v1'}}));
 await assert.rejects(changed.arrayBuffer(),/不一致/);
 const tooBig=await asset((_,r)=>response(r,{body:data.subarray(0,part+1)}));
 await assert.rejects(tooBig.arrayBuffer(),/不一致/);
});
test('aborting before the first byte, during backoff and on stream cancellation releases listeners',async()=>{
 const controller=new AbortController();
 controller.abort();
 await assert.rejects(asset(()=>assert.fail('network used'),controller.signal),{name:'AbortError'});
 const p=new AbortController();let hits=0;
 const failed=asset(()=>{hits++;return new Response('',{status:503});},p.signal);
 setTimeout(()=>p.abort(),10);
 await assert.rejects(failed,{name:'AbortError'});
 assert.equal(hits,1);
 assert.equal(getEventListeners(p.signal,'abort').length,0);
 const b=new AbortController();
 let child;
 const aborted=await asset((_,r)=>{child=r.signal;return response(r);},b.signal);
 await aborted.body.cancel();
 assert.equal(getEventListeners(b.signal,'abort').length,0);
 assert(child.aborted);
});
