import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {trackWorker,locateRoom,locatorEndpoint} from '../server/room-locator.js';
import {resolveRoomTarget} from '../scripts/maps/mode-ui/room-target.js';

const ids=['de_dust2','de_mirage','de_cache'];
function fixture(){
 const workers=new Map(ids.map(id=>{
  const worker={connections:1,child:Object.assign(new EventEmitter(),{exitCode:null}),directoryRead:{}};
  worker.routes=trackWorker(worker);
  return [id,worker];
 }));
 function invite(id,code,open=true){
  workers.get(id).child.emit('message',{type:'roomRoute',code,mode:'defuse',name:'private',open});
 }
 const request=async(url,options)=>{
  assert.equal(url,'/perf/room-route');
  assert.equal(options.method,'POST');assert.equal(options.cache,'no-store');
  const {code}=JSON.parse(options.body);
  return Response.json({routes:locateRoom(workers,code)});
 };
 const opts={code:'A6EF0B',selected:ids[0],maps:ids.map(id=>({id})),request};
 return {workers,invite,opts};
}
test('a complete invitation goes straight to its map, without a competing route lookup',async()=>{
 const {opts}=fixture();
 const invitation=new URL('https://game.example/?map='+opts.selected+'&room='+opts.code+'&join=1&matchMode=deathmatch');
 const direct=(invitation,overrides={})=>resolveRoomTarget({...opts,invitation,request:()=>assert.fail('unexpected lookup'),...overrides});
 assert.deepEqual(await direct(invitation),{mapId:opts.selected,mode:'deathmatch'});
 for(const suffix of ['&room='+opts.code,'&map='+opts.selected,'&matchMode=defuse','&join=1']){
  assert.ok((await direct(new URL(invitation.href+suffix))).error);
 }
 assert.ok((await direct(invitation,{maps:[]})).error);
 assert.ok((await direct(invitation,{code:'TEST2'})).error);
 assert.ok((await direct(invitation,{selected:ids[1]})).error);
 await assert.rejects(direct(invitation,{signal:AbortSignal.abort()}),{name:'AbortError'});
});

test('exact code selects private map without disclosing owner or enumerating other rooms',async()=>{
 const {workers,invite,opts}=fixture();
 invite(ids[1],opts.code);
 assert.deepEqual(await resolveRoomTarget(opts),{mapId:ids[1],mode:'defuse'});
 assert.deepEqual(locateRoom(workers,opts.code),[{mapId:ids[1],mode:'defuse'}]);
 assert.deepEqual(locateRoom(workers,'A6EF'),[]);
 assert.ok((await resolveRoomTarget({...opts,strict:true})).error);
 invite(ids[1],opts.code,false);
 assert.ok((await resolveRoomTarget(opts)).error);
 assert.equal(workers.get(ids[1]).directoryRead,null);
});
test('same codes on multiple maps need the selected map and retire with each worker',async()=>{
 const {workers,invite,opts}=fixture();
 for(const id of ids.slice(1))invite(id,opts.code);
 assert.ok((await resolveRoomTarget(opts)).error);
 assert.equal((await resolveRoomTarget({...opts,selected:ids[2]})).mapId,ids[2]);
 workers.get(ids[2]).retiring=true;
 assert.equal((await resolveRoomTarget(opts)).mapId,ids[1]);
 workers.get(ids[1]).child.emit('exit');
 assert.deepEqual(locateRoom(workers,opts.code),[]);
});
test('v1 PC host fallback, invalid codes, user cancellation and rate limits',async()=>{
 const {opts}=fixture();
 const legacy=async url=>url.endsWith('route')?new Response(null,{status:405}):Response.json({rooms:[]});
 assert.equal((await resolveRoomTarget({...opts,request:legacy})).mapId,ids[0]);
 assert.ok((await resolveRoomTarget({...opts,code:'???'})).error);
 await assert.rejects(resolveRoomTarget({...opts,signal:AbortSignal.abort()}),{name:'AbortError'});
 assert.ok((await resolveRoomTarget({...opts,request:async()=>new Response(null,{status:429})})).error);
});
test('code lookup never reflects input and rejects invalid or cross-site posts',async()=>{
 let now=100;
 const {workers}=fixture(),handler=locatorEndpoint(workers,()=>now);
 async function post(data,extra={}){
  const req={method:'POST',headers:{'content-type':'application/json',...extra},socket:{remoteAddress:'127.0.0.1'},
   async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(data));}};
  let status;
  await handler(req,{writeHead:n=>status=n,end:s=>assert.deepEqual(JSON.parse(s),{routes:[]})});
  return status;
 }
 assert.equal(await post({code:'abc'}),400);
 assert.equal(await post({code:'ABCD'},{'sec-fetch-site':'cross-site'}),403);
 assert.equal(await post({code:'ABCD'},{'content-length':200}),413);
 assert.equal(await post({code:'ABCD'},{'content-type':'text/plain'}),415);
 for(let i=0;i<58;i++)assert.equal(await post({code:'ABCD'}),200);
 assert.equal(await post({code:'ABCD'}),429);
 now+=251;
 assert.equal(await post({code:'ABCD'}),200);
});
