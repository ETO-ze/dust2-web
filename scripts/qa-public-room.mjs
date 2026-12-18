/** End-to-end room test. The creator uses the game gateway directly, the guest
 * must resolve and connect via the supplied public HTTPS/WSS host.
 * Deliberately no credentials, tunnels, state dumps or game input emulation. */
import {strict as assert} from 'node:assert';
import {WebSocket} from 'ws';
import {once} from 'node:events';
import {randomBytes,createHash} from 'node:crypto';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {FEEL_REVISION} from '../shared/classic-feel.js';
import {validateDownloadConfig} from '../shared/download-config.js';
import {fetchRelayAsset} from '../client/relay-download.js';
import {assetDownloadURL} from '../client/download-origin.js';
import {readRoomAppearance,preloadRoomSkins} from '../client/room-skin-preload.js';
import {getGlove} from '../shared/gloves.js';
import {skinResources} from '../shared/room-cosmetics.js';

const port=Number(process.argv[2]),remote=process.env.DUSK_QA_ORIGIN;
assert(Number.isInteger(port)&&port>=1024&&port<=65535);
assert(remote&&new URL(remote).origin===remote&&remote.startsWith('https://'));
const local='http://127.0.0.1:'+port;
const map='de_dust2',path='/perf/play/'+map+'/',room=randomBytes(5).toString('hex').toUpperCase();
const all=[],skins={ak47:'ak47-finish-44',knife:'bayonet-finish-5'},glove='glove-10048';
const now=()=>Math.round(performance.now());
const log=(step,...info)=>console.log(now(),step,...info);
async function get(origin,route){
 const r=await fetch(origin+route,{redirect:'error',signal:AbortSignal.timeout(48000)});
 assert.equal(r.status,200,route+' HTTP status '+r.status);
 assert.match(r.headers.get('content-type')||'',/application\/json/);
 return r.json();
}
const read=(s,match,deadline=45000)=>new Promise((resolve,reject)=>{
 const abort=setTimeout(()=>done(Error('Timeout reading room event')),deadline);
 const closed=(code)=>done(Error('Socket closed '+code));
 function done(error,data){clearTimeout(abort);s.off('close',closed);s.off('message',handle);error?reject(error):resolve(data);}
 function handle(bytes){
  const o=JSON.parse(bytes);
  if(o.type==='error')return done(Error(o.code+' '+o.message));
  if(match(o))done(null,o);
 }
 s.on('message',handle);s.once('close',closed);
});
async function connect(origin){
 const url=origin.replace(/^http/,'ws')+path+'ws';
 const ws=new WebSocket(url,{origin,handshakeTimeout:40000,followRedirects:false,perMessageDeflate:false});
 all.push(ws);ws.on('error',e=>log('socket error',e.code||e.message));
 const start=now();
 await once(ws,'open',{signal:AbortSignal.timeout(45000)});
 log(origin===local?'local ws':'internet wss',now()-start,'ms');
 return ws;
}
async function join(ws,config,extra){
 const first=read(ws,msg=>msg.type==='welcome'||msg.type==='roomCosmeticsChanged');
 ws.send(JSON.stringify({type:'join',mapId:config.mapId,mapSignature:config.mapSignature,physicsSha256:config.physicsSha256,
   visibility:'private',bots:0,mode:'deathmatch',room,clientBuild:CLIENT_BUILD,feelProtocol:1,feelRevision:FEEL_REVISION,
   cosmeticProtocol:2,...extra}));
 const welcome=await first;assert.equal(welcome.type,'welcome');assert.equal(welcome.room,room);return welcome;
}
async function appearance(){
 const ws=await connect(remote);
 const pending=read(ws,m=>m.type==='roomCosmetics'&&m.room===room);
 ws.send(JSON.stringify({type:'roomCosmetics',room,cosmeticProtocol:2}));
 const info=readRoomAppearance(await pending);ws.close();
 return info;
}
async function warmTwice(prepared,policy){
 const known=new Map(),ids=Object.values(skins);
 const resources=[...skinResources(ids),getGlove(glove)];
 assert(prepared.gloveIds.includes(glove));assert(resources.length>=3);
 for(let turn=0;turn<2;turn++){
  const result=await preloadRoomSkins([],{
   resources,remember:false,pageURL:remote+'/perf/',concurrency:2,timeout:45000,
   saved:async(hash,length)=>known.get(hash)?.byteLength===length,
   fetchAsset:async(url,{sha256,bytes,signal,onProgress})=>{
    assert.equal(turn,0);
    const target=assetDownloadURL(url.pathname.slice('/perf/'.length),{pageURL:remote+'/perf/',config:policy,sha256});
    assert.equal(target.origin,remote);
    const result=await fetchRelayAsset(target,{signal,redirect:'error'},{sha256,bytes,fetcher:(t,r)=>{
      if(r.headers?.has('range'))log('range',sha256.slice(0,8),r.headers.get('range'));
      return fetch(t,r);
    }});
    assert.equal(result.status,200);
    let len=0;const chunks=[];
    for await(const block of result.body){chunks.push(block);len+=block.length;onProgress({loaded:len});}
    const data=Buffer.concat(chunks);
    assert.equal(len,bytes);assert.equal(createHash('sha256').update(data).digest('hex'),sha256);
    known.set(sha256,data);onProgress({loaded:len,cached:true,fromCache:false});log('verified',sha256.slice(0,9),bytes);
    return new Response(data);
   }
  });
  log(turn?'warm':'cold',JSON.stringify(result));
  assert.equal(result.cached,turn?resources.length:0);
  if(turn)assert.equal(result.downloadBytes,0);
 }
}
try {
 const conf=await get(local,path+'private-map.json');
 const host=await connect(local);
 const A=await join(host,conf,{name:'Room Owner',team:'T',primary:'ak47',skins,gloves:{T:glove}});
 log('owner joined',conf.mapId);
 const [pre,remoteConf,delivery,health]=await Promise.all([appearance(),get(remote,path+'private-map.json'),get(remote,'/perf/download-config.json'),get(remote,'/perf/health')]);
 assert.equal(conf.mapSignature,remoteConf.mapSignature);assert.equal(health.ok,true);
 const union=new Set([...pre.skinIds,...pre.reserveSkinIds]);
 for(const id of Object.values(skins))assert(union.has(id),id);
 assert(pre.gloveIds.includes(glove));
 log('public room appearance',pre.gloveIds,pre.activeSkinIds, 'revision',pre.revision?.slice(0,6));
 if(!process.argv.includes('--handshake-only'))await warmTwice(pre,validateDownloadConfig(delivery,remote+'/'));
 const guest=await connect(remote);
 const B=await join(guest,remoteConf,{name:'Remote Guest',existing:true,team:'CT',gloves:{CT:'glove-10033'},appearanceRevision:pre.revision});
 assert.notEqual(A.id,B.id);
 const together=m=>m.type==='snapshot'&&[A.id,B.id].every(id=>m.players.some(p=>p.id===id));
 const pair=await Promise.all([read(host,together),read(guest,together)]);
 for(const snap of pair){
  assert(snap.players.some(p=>p.gloveId===glove));
  assert(snap.players.some(p=>p.gloveId==='glove-10033'));
 }
 log('both seats saw both players via local WS + internet WSS');
 const goal=read(guest,m=>together(m)&&m.players.some(p=>p.id===A.id&&p.gloveId==='glove-10066'));
 const ack=read(host,m=>m.type==='gloveEquipped');
 host.send(JSON.stringify({type:'equipGlove',team:'T',glove:'glove-10066'}));
 await Promise.all([ack,goal]);log('live glove update synchronized');
 const approach=await fetch(remote+'/perf/share.json',{redirect:'error',signal:AbortSignal.timeout(25000)});
 assert.equal(approach.status,404);log('public controls not exposed');
 log('PASSED',CLIENT_BUILD);
}finally{for(const s of all)s.terminate();}
