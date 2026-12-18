/** Integration test against an already running test owner. Refuse remote
 * destinations that do not match the live, locally verified share. */
import {once} from 'node:events';
import {strict as assert} from 'node:assert';
import {WebSocket} from 'ws';
import {shareProvider} from '../shared/share-endpoints.js';
import {readHostInvite} from '../shared/host-invite.js';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {FEEL_REVISION} from '../shared/classic-feel.js';
import {roomInvite} from '../client/room-invite.js';
import {queryRoomAppearance} from '../client/room-skin-preload.js';

const port=Number(process.argv[2]);
assert(Number.isInteger(port)&&port>=1024&&port<=65535);
const local='http://127.0.0.1:'+port;
const log=(...v)=>console.log(Math.round(performance.now()),...v);
async function json(origin,route){
 const r=await fetch(origin+route,{signal:AbortSignal.timeout(50000),redirect:'error'});
 assert(r.ok&&r.headers.get('content-type')?.includes('application/json'),'JSON response required');
 return r.json();
}
async function test(){
 const [state,dir]=await Promise.all(['/perf/share.json','/perf/rooms.json'].map(p=>json(local,p)));
 assert(state.canManage&&state.phase==='ready'&&shareProvider(state.origin),'no local share');
 const owner=dir.rooms.filter(r=>r.players?.includes('StudioHost'));
 assert.equal(owner.length,1,'start one public StudioHost test room');
 const {mapId,code,mode}=owner[0];
 const path='/perf/play/'+mapId+'/';
 const url=await roomInvite({page:local+path,room:code,mode,loadStatus:async()=>Response.json({origin:state.origin})});
 const check=readHostInvite(url,local);
 assert(check.code===code&&check.map===mapId&&check.match===mode);
 const wsURL=state.origin.replace(/^http/,'ws')+path+'ws';
 class Visitor extends WebSocket{
  constructor(url){
   super(url,{origin:state.origin,handshakeTimeout:45000,followRedirects:false});
   this.on('open',()=>log('public websocket ready'));
   this.on('error',e=>log('guest socket',e.code||e.name));
  }
 }
 log('invitation validated',mapId,mode);
 const [conf,remote,appearance]=await Promise.all([json(local,path+'private-map.json'),json(state.origin,path+'private-map.json'),
   queryRoomAppearance(wsURL,code,{Socket:Visitor,cosmeticProtocol:2}).then(v=>{log('appearance received',v.skinIds.length,v.gloveIds?.length||0);return v;})]);
 assert.equal(conf.mapSignature,remote.mapSignature);
 const ws=new Visitor(wsURL);
 const signal=AbortSignal.timeout(50000);
 try{
  await once(ws,'open',{signal});
  const complete=new Promise((resolve,reject)=>{
   let id,frames=0;
   const timeout=()=>reject(Error('missing snapshot'));
   signal.addEventListener('abort',timeout,{once:true});
   ws.once('close',()=>reject(Error('premature disconnect')));
   ws.on('message',buf=>{
    const o=JSON.parse(buf);
    if(o.type==='error')return reject(Error('refused '+o.code));
    if(o.type==='welcome'&&code===o.room)id=o.id;
    if(o.type==='snapshot'&&id&&o.players.some(p=>p.id===id)&&o.players.some(p=>p.name==='StudioHost')&&++frames>=3){
      signal.removeEventListener('abort',timeout);resolve();
    }
   });
  });
  ws.send(JSON.stringify({type:'join',mapId:remote.mapId,mapSignature:remote.mapSignature,physicsSha256:remote.physicsSha256,
    existing:true,mode,room:code,name:'GuestQA',team:'CT',clientBuild:CLIENT_BUILD,feelProtocol:1,feelRevision:FEEL_REVISION,cosmeticProtocol:2,
    appearanceRevision:appearance.revision}));
  await complete;
  const round=(await json(local,'/perf/rooms.json')).rooms.find(r=>r.code===code&&r.mapId===mapId);
  assert(['StudioHost','GuestQA'].every(n=>round?.players?.includes(n)));
  log('PASS browser owner + public guest, three shared snapshots, both in directory');
 }finally{ws.close();}
}
test().catch(e=>{log('FAIL',e.name,e.message.replace(/https?:\/\/[^ /]+/g,'[host]'));process.exitCode=1;});
