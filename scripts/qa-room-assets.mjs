// Integration test of this project's installed release. Binds only to an
// ephemeral loopback port, starts no tunnel and changes no player profile.
import {strict as assert} from 'node:assert';
import {once} from 'node:events';
import {fork} from 'node:child_process';
import {WebSocket} from 'ws';
import {createHash} from 'node:crypto';
import {queryRoomAppearance} from '../client/room-skin-preload.js';
import {getGlove} from '../shared/gloves.js';
import {skinResources} from '../shared/room-cosmetics.js';
import {assetDownloadURL} from '../client/download-origin.js';

import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AGENT_ASSETS} from '../shared/agent-assets.js';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {musicInfo} from '../client/match-audio.js';
import {FEEL_REVISION} from '../shared/classic-feel.js';
const root=fileURLToPath(new URL('../',import.meta.url));
import {localEquipmentSource} from '../server/cosmetic-store.js';
const [store,gameDist,mapRoot,pin]=process.argv.slice(2);
if(!store||!gameDist||!mapRoot)throw Error('Expected <store> <game-dist> <map-root> [revision]');
const source=await localEquipmentSource(store);
const revision=pin||source.revision;
const started=performance.now();
import {validateDownloadConfig} from '../shared/download-config.js';
const env={...process.env,PORT:'0',DUSTII_GRID_VISION:'0',DUST2_COSMETIC_BASE_URL:'',
 PERF_GAME_DIST:path.resolve(gameDist),PERF_MAP_ROOT:path.resolve(mapRoot),PERF_ASSET_BASE_URL:'',
 DUSK_EQUIPMENT_DIRECTORY:source.directory||'',DUSK_EQUIPMENT_ARCHIVE:source.archive||'',DUSK_EQUIPMENT_REVISION:revision};
const launch=fork(path.join(root,'server/performance-maps.js'),[],{cwd:root,env,execArgv:[],silent:true,windowsHide:true});
launch.stderr.on('data',chunk=>console.error(String(chunk).slice(-700)));
const all=[],signal=AbortSignal.timeout(340000);
try{
 const base=await new Promise((ok,no)=>{
  launch.once('exit',()=>no(Error('launcher quit')));
  signal.addEventListener('abort',()=>no(Error('timeout')));
  launch.stdout.on('data',chunk=>{const url=String(chunk).match(/http:\/\/127.0.0.1:\d+\//)?.[0];if(url)ok(url);});
 });
 const config=validateDownloadConfig(await (await fetch(base+'perf/download-config.json',{signal})).json(),base);
 assert.equal(config.cosmeticBaseURL,base+'perf/equipment/');
 const catalog=await (await fetch(config.cosmeticBaseURL+'catalog.json',{signal})).json();
 assert.equal(catalog.revision,env.DUSK_EQUIPMENT_REVISION);
 console.log('startup ms',Math.round(performance.now()-started));
 console.log(env.DUSK_EQUIPMENT_VERIFY==='first-use'?'indexed':'verified',Object.keys(catalog.objects).length, 'assets on', config.cosmeticBaseURL);
 const play=base+'perf/play/de_dust2/',url=play.replace('http:','ws:')+'ws';
 const conf=await (await fetch(play+'private-map.json',{signal})).json();
 const join=async(extra)=>{
  const s=new WebSocket(url);all.push(s);
  await once(s,'open',{signal});
  const first=once(s,'message',{signal});
  s.send(JSON.stringify({type:'join',mapId:conf.mapId,mapSignature:conf.mapSignature,physicsSha256:conf.physicsSha256,visibility:'private',bots:0,mode:'deathmatch',clientBuild:CLIENT_BUILD,feelProtocol:1,feelRevision:FEEL_REVISION,cosmeticProtocol:2,...extra}));
  const welcome=JSON.parse((await first)[0].toString());
  assert.equal(welcome.type,'welcome',welcome.message??welcome.type);
  return welcome;
 };
 const skins={ak47:'ak47-finish-44',knife:'bayonet-finish-5'};
 const host=await join({name:'QA Owner',classicFeel:true,room:'LOCAL72',team:'T',primary:'ak47',skins,gloves:{T:'glove-10048',CT:'glove-10066'},agents:{T:'t-enforcer'},musicKit:'pirapus_01'});
 const pre=await queryRoomAppearance(url,host.room,{signal,Socket:WebSocket,cosmeticProtocol:2});
 const union=new Set([...pre.skinIds,...pre.reserveSkinIds]);
 for(const id of Object.values(skins))assert(union.has(id),id);
 assert(pre.agentIds.includes('t-enforcer'));
 assert(pre.musicKitIds.includes('pirapus_01'));
 assert.deepEqual(pre.gloveIds,['glove-10048']);
 const guest=await join({name:'QA Peer',room:host.room,existing:true,team:'CT',gloves:{CT:'glove-10033'},appearanceRevision:pre.revision});
 assert.equal(host.room,guest.room);
 assert.equal(guest.classicFeel,true);assert.equal(guest.feelRevision,FEEL_REVISION);
 const snap=(ws,filter)=>new Promise((resolve,reject)=>{
   const handler=msg=>{const o=JSON.parse(msg);if(filter(o)){ws.off('message',handler);resolve(o);}};
   signal.addEventListener('abort',()=>reject(Error('timeout')),{once:true});ws.on('message',handler);
 });
 const after=await queryRoomAppearance(url,host.room,{signal,Socket:WebSocket,cosmeticProtocol:2});
 assert.deepEqual(after.gloveIds,['glove-10033','glove-10048']);
 const see=snap(all[1],o=>o.type==='snapshot'&&o.players.some(p=>p.gloveId==='glove-10066'));
 const ack=snap(all[0],o=>o.type==='gloveEquipped');
 all[0].send(JSON.stringify({type:'equipGlove',team:'T',glove:'glove-10066'}));
 assert.equal((await ack).glove,'glove-10066');
 const snapshot=await see;
 const changed=await queryRoomAppearance(url,host.room,{signal,Socket:WebSocket,cosmeticProtocol:2});
 assert.notEqual(changed.revision,after.revision);
 assert.deepEqual(changed.gloveIds,['glove-10033','glove-10066']);
 console.log('glove appearance',pre.gloveIds,after.gloveIds,changed.gloveIds,'peer sees',snapshot.players.map(p=>p.gloveId));
 const files=[AGENT_ASSETS['t-enforcer'],...skinResources(Object.values(skins)),...[...new Set([...after.gloveIds,...changed.gloveIds])].map(getGlove)];
 const mvp=(await musicInfo('pirapus_01')).cues.mvp;
 files.push({...mvp,model:'assets/audio/music/optional/'+mvp.file});
 for(const item of files){
  const url=assetDownloadURL(item.model,{pageURL:base+'perf/',config,sha256:item.sha256});
  assert.equal(url.origin,new URL(config.cosmeticBaseURL).origin);
  const r=await fetch(url,{signal});
  assert.equal(r.status,200);
  assert.equal(+r.headers.get('content-length'),item.bytes);
  const b=Buffer.from(await r.arrayBuffer());
  assert.equal(createHash('sha256').update(b).digest('hex'),item.sha256);
 }
 console.log({client:CLIENT_BUILD,map:conf.mapId,clients:all.length,joined:true,custom:pre.reserveSkinIds,agents:pre.agentIds,kits:pre.musicKitIds,objects:files.length});
}finally{
 for(const client of all)client.terminate();
 if(launch.connected){launch.disconnect();await once(launch,'exit',{signal:AbortSignal.timeout(12000)});}
}
