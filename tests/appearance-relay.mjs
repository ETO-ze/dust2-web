import test from 'node:test';
import assert from 'node:assert/strict';
import {queryRoomAppearance} from '../client/room-skin-preload.js';
import {clientAssetManifest} from '../client/private-game-config.js';
import {RoomStream} from '../client/room-stream.js';

test('private matches request glove models through their room manifest but keep the four icons',()=>{
 const f=path=>({group:'characters',path:'assets/characters-cs2/'+path,bytes:20});
 const m={files:[f('gloves/glove-10033.glb'),f('gloves/previews/glove-10033.webp'),f('animations.glb')]};
 assert.equal(clientAssetManifest(m),m);
 const selected=clientAssetManifest(m,true);
 assert.equal(selected.totalBytes,40);assert.deepEqual(selected.files,m.files.slice(1));
});
function harness(...script){
 let attempts=0,closed=0;
 return {
  Socket:class extends EventTarget{
   constructor(){super();attempts++;queueMicrotask(()=>this.dispatchEvent(new Event('open')));}
   send(body){
    const request=JSON.parse(body);
    assert.equal(request.room,'TEST72');
    const reply=script.shift();
    if(reply==='error')return this.dispatchEvent(new Event('error'));
    this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(reply)}));
   }
   close(){closed++;this.dispatchEvent(new Event('close'));}
  },
  state:()=>[attempts,closed]
 };
}
const remote='wss://host.free.pinggy.net/perf/play/de_cache/ws';
test('a stalled temporary link retries the appearance lookup once and still needs the correct room',async()=>{
 const peer=harness('error',{type:'roomCosmetics',room:'TEST72',skinIds:[],gloveIds:['glove-10048']});
 let retries=0;
 const r=await queryRoomAppearance(remote,'TEST72',{...peer,onRetry:()=>retries++});
 assert.equal(retries,1);
 assert.deepEqual(peer.state(),[2,2]);
 assert.deepEqual(r.gloveIds,['glove-10048']);
});
test('unavailable rooms, other sites and cancellation never trigger hidden retries',async()=>{
 for(const [url,reply,n] of [[remote,{type:'error',message:'expired'},1],['wss://lobby.example/ws','error',1],[remote,'error',2]]){
  const peer=harness(reply,'error');
  await assert.rejects(queryRoomAppearance(url,'TEST72',peer));
  assert.deepEqual(peer.state(),[n,n]);
 }
 const p=harness('error'),controller=new AbortController();
 await assert.rejects(queryRoomAppearance(remote,'TEST72',{...p,signal:controller.signal,onRetry:()=>controller.abort()}),{name:'AbortError'});
 assert.deepEqual(p.state(),[1,1]);
});
test('long first-read budget is confined to the temporary share',async()=>{
 for(const relay of [true,false]){
  let received;
  const r=new RoomStream({signal:new AbortController().signal,relay,preload:async(_,opts)=>{
   received=opts.timeout;return {done:0,cached:0,downloadBytes:0};
  }});
  await r.prepare({required:[{sha256:'a'.repeat(64)}]});
  assert.equal(received,relay?45000:15000);
 }
});
