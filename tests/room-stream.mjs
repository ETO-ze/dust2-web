import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {WebSocket} from 'ws';
import {startGameServer} from '../server/index.js';
import {createCatalog} from '../scripts/build-cosmetic-store.mjs';
import {DEFAULT_SKINS,getSkin,SKINS} from '../shared/skins.js';
import {AGENT_ARM_ASSETS} from '../shared/agent-arm-assets.js';
import {AGENT_ASSETS} from '../shared/agent-assets.js';
import {assetDownloadURL,fetchAssetDownload} from '../client/download-origin.js';
import {validateDownloadConfig} from '../shared/download-config.js';
import {gearFiles} from '../client/saved-gear.js';
import {RoomStream,arrivalPlan,selectBundles,warmWithFallback} from '../client/room-stream.js';
import {boundedRead} from '../client/io-timeout.js';
import {queryRoomAppearance,readRoomAppearance,preloadRoomSkins} from '../client/room-skin-preload.js';

const pageURL='https://game.test/perf/';
const alt=SKINS.find(s=>s.weapon==='awp'&&!s.isDefault);
const knife=getSkin('m9-vanilla');
const config=validateDownloadConfig({schemaVersion:1,cosmeticBaseURL:'https://cdn.test/releases',fallbackToGameServer:true},pageURL);
test('release catalog, loadout and browser agree on the immutable store, independent of map or API URLs',async()=>{
  const base=JSON.parse(await readFile(new URL('../public/assets/audio/music/manifest.json',import.meta.url)));
  const {catalog,paths}=createCatalog(base.kits);
  assert.equal(catalog.skins.length,SKINS.length);
  assert(Object.keys(catalog.objects).length<paths.size);
  assert.equal(catalog.music.length,24);
  assert.ok(catalog.music.every(kit=>kit.cues.startAction&&kit.cues.mvp));
  for(const [file,key] of paths){
    const sha256=catalog.objects[key].sha256;
    const url=assetDownloadURL(file,{pageURL,config,sha256});
    assert.equal(url.href,'https://cdn.test/releases/'+key);
  }
  for(const path of ['api/room','maps/door.bin','assets/characters-cs2/animations.glb','https://other.test/perf/'+alt.model]){
    assert.equal(assetDownloadURL(path,{pageURL,config,sha256:alt.sha256}).href,new URL(path,pageURL).href);
  }
  assert.throws(()=>validateDownloadConfig({schemaVersion:1,cosmeticBaseURL:'http://bad.test'},pageURL));
  const attempts=[];
  const result=await fetchAssetDownload(alt.model,{pageURL,config,sha256:alt.sha256,fetcher:async(url,init)=>{
    attempts.push([url.origin,init.credentials]);
    return new Response('',{status:attempts.length===1?503:200});
  }});
  assert.equal(result.status,200);
  assert.deepEqual(attempts,[['https://cdn.test','omit'],['https://game.test',undefined]]);
});

test('arrival places visible models before optional reserves and excludes other players’ arms',()=>{
  const appearance=readRoomAppearance({activeSkinIds:[alt.id,'../../file'],skinIds:[alt.id,knife.id],
    agentIds:['t-miami','bad'],reserveSkinIds:['not-skin',knife.id,DEFAULT_SKINS.pistol]});
  assert.deepEqual(appearance.reserveSkinIds,[knife.id]);
  const plan=arrivalPlan({appearance,ownAgents:['ct-sas'],ownActive:[DEFAULT_SKINS.usp],ownReserve:[knife.id],sides:['CT']});
  const hashes=plan.required.map(f=>f.sha256);
  assert.equal(new Set(hashes).size,hashes.length);
  assert.equal(hashes[0],getSkin(DEFAULT_SKINS.usp).sha256);
  assert(hashes.includes(alt.sha256));
  assert(hashes.includes(AGENT_ASSETS['t-miami'].sha256));
  assert(hashes.includes(AGENT_ARM_ASSETS['ct-sas'].sha256));
  assert(!hashes.includes(AGENT_ARM_ASSETS['t-miami'].sha256));
  assert.equal(selectBundles([knife.id],[],knife.bytes).items.length,0);
  assert.equal(selectBundles([knife.id],[knife.animation.sha256],knife.bytes).items.length,1);
  const own=gearFiles({agents:{T:'t-miami'},skins:{awp:alt.id}});
  assert(own.some(f=>f.sha256===AGENT_ARM_ASSETS['t-miami'].sha256));
  assert(own.some(f=>f.sha256===alt.sha256));assert(own.length<SKINS.length);
  assert.equal(new Set(own.map(f=>f.sha256)).size,own.length);
});

test('failed optional reader is bounded, queued work still completes and subsequent passes only retry missing hashes',async()=>{
  const calls=[],control=new AbortController();
  const options={pageURL,saved:async()=>false,timeout:20,remember:false,concurrency:1,fetchAsset:async(url,{signal,sha256,onProgress})=>{
    calls.push(sha256);
    if(calls.length===1)return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
    onProgress({cached:true});return new Response();
  }};
  const stream=new RoomStream({signal:control.signal,preload:(ids,opts)=>preloadRoomSkins(ids,{...opts,...options})});
  const plan={required:[alt,knife]};
  await stream.prepare(plan);
  assert.equal(stream.stats.failed,1);assert.equal(stream.ready.size,1);
  await stream.prepare(plan);
  assert.deepEqual(calls,[alt.sha256,knife.sha256,alt.sha256]);assert.equal(stream.stats.failed,0);
  await stream.reserves([alt.id,knife.id]);
  assert.equal(calls.filter(x=>x===knife.sha256).length,1);
  control.abort();await assert.rejects(stream.prepare(plan),{name:'AbortError'});
  await assert.rejects(boundedRead(null,8,s=>new Promise((_,reject)=>s.addEventListener('abort',()=>reject(s.reason)))),{name:'TimeoutError'});
  const warmed=[];
  await warmWithFallback(alt.id,new AbortController().signal,async id=>{warmed.push(id);if(id===alt.id)throw Error('unavailable');});
  assert.deepEqual(warmed,[alt.id,DEFAULT_SKINS.awp]);
});

test('an idle queue stops, warms only the healthy fallback and stays cancellable',async()=>{
  const controller=new AbortController();
  const plan={required:[alt,knife,AGENT_ASSETS['t-miami'],AGENT_ARM_ASSETS['t-miami']]};
  const stalled=(_ids,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
  const stream=new RoomStream({signal:controller.signal,idleMs:20,preload:stalled});
  await stream.prepare(plan);
  assert.equal(stream.stats.failed,4);
  assert.equal(stream.reserveRemaining,0);
  const seen=[],fallback=[];
  const load=async(id,{signal})=>{signal.throwIfAborted();seen.push(id);};
  const record=(id,active)=>fallback.push([id,active]);
  await stream.agent('t-miami',false,load,record);
  await stream.agent('t-miami',true,load,record);
  await warmWithFallback(alt.id,controller.signal,async id=>seen.push(id),record,stream.failed);
  assert.deepEqual(seen,['t-phoenix','t-phoenix',DEFAULT_SKINS.awp]);
  assert.equal(fallback.length,3);
  const next=stream.prepare(plan);
  controller.abort();
  await assert.rejects(next,{name:'AbortError'});
  await assert.rejects(stream.agent('t-miami',true,load,record),{name:'AbortError'});
});

test('v2 preflight refreshes changes before admission, then coalesces anonymous hints and keeps v1 working',async t=>{
  const server=await startGameServer({port:0,host:'127.0.0.1'});
  const url='ws://127.0.0.1:'+server.port+'/ws',clients=[];
  t.after(async()=>{for(const s of clients)s.terminate();await server.close();});
  const peer=async()=>{const s=new WebSocket(url);clients.push(s);await once(s,'open');return s;};
  const exchange=async(s,data)=>{const p=once(s,'message');s.send(JSON.stringify(data));return JSON.parse((await p)[0]);};
  const owner=await peer();
  const m=await exchange(owner,{type:'join',team:'T',bots:0,skins:{awp:alt.id}});
  const opts={Socket:WebSocket,cosmeticProtocol:2};
  const original=await queryRoomAppearance(url,m.room,opts);
  assert(original.reserveSkinIds.includes(alt.id));
  const app=server.rooms.get(m.room);
  app.equipSkin(m.id,'knife',knife.id);
  const client=await peer();
  const join={type:'join',team:'CT',room:m.room,existing:true,cosmeticProtocol:2};
  const changed=await exchange(client,{...join,appearanceRevision:original.revision});
  assert.equal(changed.type,'roomCosmeticsChanged');assert.equal(app.humanCount,1);
  assert.equal((await exchange(client,{...join,appearanceRevision:changed.revision})).type,'welcome');
  const hint=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Missing hint')),3000);
    client.on('message',raw=>{
      const m=JSON.parse(raw);
      if(m.type==='cosmeticHints'&&m.musicKitIds.includes('vicetone_01')){clearTimeout(timer);resolve(m);}
    });
  });
  owner.send(JSON.stringify({type:'equipMusic',kit:'vicetone_01'}));
  assert.deepEqual(Object.keys(await hint).sort(),['agentIds','gloveIds','musicKitIds','reserveSkinIds','type']);
});

test('one optional admission check catches an active swap without invalidating the download revision',async t=>{
 const server=await startGameServer({port:0,host:'127.0.0.1'});
 const url='ws://127.0.0.1:'+server.port+'/ws',clients=[];
 t.after(async()=>{for(const c of clients)c.terminate();await server.close();});
 const peer=async()=>{const c=new WebSocket(url);clients.push(c);await once(c,'open');return c;};
 const exchange=async(c,data)=>{const p=once(c,'message');c.send(JSON.stringify(data));return JSON.parse((await p)[0]);};
 const m=await exchange(await peer(),{type:'join',mode:'deathmatch',team:'T',bots:0,primary:'ak47'});
 const room=server.rooms.get(m.room),p=room.players.get(m.id);
 const opts={Socket:WebSocket,cosmeticProtocol:2};
 const before=await queryRoomAppearance(url,m.room,opts);
 room.selectSlot(p,3);p.input.slot=3;
 const after=await queryRoomAppearance(url,m.room,opts);
 assert.equal(after.revision,before.revision);
 assert.notDeepEqual(after.activeSkinIds,before.activeSkinIds);
 const join={type:'join',team:'CT',room:m.room,existing:true,cosmeticProtocol:2,appearanceRevision:before.revision};
 const guest=await peer();
 const changed=await exchange(guest,{...join,warmMask:'0'});
 assert.equal(changed.type,'roomCosmeticsChanged');assert.equal(room.humanCount,1);
 assert.equal(changed.activeRefresh,true);
 const {warmMask}=await import('../shared/room-cosmetics.js');
 const warmed=warmMask(before.skinIds,new Set([...before.activeSkinIds,...after.activeSkinIds]));
 assert.equal((await exchange(guest,{...join,warmMask:warmed})).type,'welcome');
});
test('warm masks are bounded, independent of order and cover the active set across nibble boundaries',async()=>{
 const {warmMask,needsActiveRefresh}=await import('../shared/room-cosmetics.js');
 const ids=Array.from({length:128},(_,i)=>'finish-'+String(i).padStart(3,'0'));
 const active=[ids[0],ids[4],ids[65],ids[127]];
 const mask=warmMask([...ids].reverse(),new Set(active));
 assert.equal(mask.length,32);
 const plan={skinIds:ids,activeSkinIds:active};
 assert.equal(needsActiveRefresh(plan,mask),false);
 assert.equal(needsActiveRefresh({...plan,activeSkinIds:[ids[64]]},mask),true);
 for(const bad of [undefined,'*','z'.repeat(32),'f'.repeat(60),[]])
   assert.equal(needsActiveRefresh(plan,bad),false);
 assert.equal(warmMask([...ids,'another'],new Set()),undefined);
});

test('all ten players can advertise fifteen custom slots plus a knife within a bounded reserve list',()=>{
  const ids=SKINS.filter(s=>!s.isDefault).slice(0,190).map(s=>s.id);
  assert.equal(ids.length,190);
  const view=readRoomAppearance({reserveSkinIds:ids,skinIds:ids,activeSkinIds:ids});
  assert.deepEqual(view.reserveSkinIds,ids.slice(0,160));
  assert.equal(view.skinIds.length,128);
  assert.equal(view.activeSkinIds.length,10);
});
test('a same-revision swap rechecks the visible model only and skips speculative transfers',()=>{
  const revision='abcdef123456abcdef123456';
  const appearance=readRoomAppearance({revision,activeRefresh:true,activeSkinIds:[alt.id],
    skinIds:[alt.id,knife.id],reserveSkinIds:[knife.id],agentIds:['t-miami']});
  const args={appearance,ownAgents:['ct-sas'],ownActive:[DEFAULT_SKINS.usp],ownReserve:[knife.id],sides:['CT']};
  const swap=arrivalPlan({...args,preparedRevision:revision});
  assert.equal(swap.swapOnly,true);
  assert.deepEqual(swap.active,[alt.id]);
  assert.equal(swap.required.length,1+Number(!!alt.animation));
  assert.deepEqual([...swap.agents,...swap.gloves,...swap.preferred],[]);
  for(const preparedRevision of [undefined,null,'changed']){
    const full=arrivalPlan({...args,preparedRevision});
    assert.equal(full.swapOnly,false);
    assert.ok(full.agents.includes('t-miami'));
    assert.ok(full.required.length>swap.required.length);
  }
  const noProof=arrivalPlan({...args,appearance:{...appearance,revision:null},preparedRevision:null});
  assert.equal(noProof.swapOnly,false);
});
test('live music updates fetch only new approved selections and retire with the room',async()=>{
  const seen=[],abort=new AbortController();
  const stream=new RoomStream({signal:abort.signal,prepareAudio:async(ids,bots,signal)=>{
    assert.equal(signal,abort.signal);seen.push([ids,bots]);
  }});
  await stream.music(['neckdeep_01'],true);
  await stream.hint({musicKitIds:['neckdeep_01','../native','none','neckdeep_01']});
  await stream.hint({musicKitIds:['neckdeep_01','valve_01','valve_01']});
  await stream.hint({musicKitIds:['valve_01','neckdeep_01']});
  abort.abort();
  await stream.hint({musicKitIds:['valve_02']});
  assert.deepEqual(seen,[[['neckdeep_01'],true],[['valve_01'],false]]);
});
