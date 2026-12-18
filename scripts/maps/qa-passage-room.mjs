// Seam regression under normal WebSocket movement acknowledgements. Starts
// at the selected team's actual spawn and never edits the room or the player.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {MovementPrediction} from '../../client/movement-prediction.js';
import {movementState,MOVEMENT_HZ} from '../../shared/movement-commands.js';
import {CLIENT_BUILD,RULES_VERSION,ASSET_VERSION} from '../../shared/online-build.js';

const walks={
 de_inferno:{team:'CT',approach:[[60.8,-57.5],[60.1,-52.4],[60.45,-47.8],[58.53,-46.5],[59.35,-43.9]],
   courses:[{id:'wine-shop',x:59.35,z:-41.9,inside:-36.4},
    {id:'archway',x:46.2,z:-41.9,inside:-33.75,via:[[59.35,-43.2],[56.9,-43.27],[52.3,-43.28],[49.7,-43],[46.2,-42.9]]}]},
 de_train:{team:'T',approach:[[-46.6,-30.8],[-47.15,-31.85],[-46.03,-34.56],[-42.5,-34.4],[-39.5,-36.05],[-37.5,-36],[-34.82,-34.05],[-34.68,-32.8],[-32.4,-33.7],[-29.9,-34.15],[-24.9,-34.12],[-21.28,-34.5],[-20.01,-32.6],[-20.02,-22.96],[-18.9,-21.72],[-18.2,-20.5],[-18.84,-19.5],[-19.66,-18.5],[-21.36,-14.65],[-20.75,-13.13],[-20,-12.6],[-18.43,-11.44],[-16.42,-13.08],[-14.63,-11.92],[-12,-11.8],[-11.95,-14.01]],
   // The old weed volume could nudge a player past its eastern edge,
   // stop them near its centre, or steer them into the real boxcar.
   courses:[{id:'freight',x:-10.83,z:-13.8,inside:-1.4},
    {id:'freight-centre',x:-11.4,z:-13.8,inside:-1.4},
    {id:'freight-side',x:-12.0,z:-13.8,inside:-1.4}]}
};

const format=s=>[s.x,s.y,s.z].map(v=>Number(v.toFixed(4)));
function* commands(walk,p,report,trace){
  const control=(forward,yaw)=>({forward,right:0,yaw,pitch:0,jump:false,jumpId:0,walk:false,crouch:false,speedScale:.75});
  for(let i=0;i<50;i++)yield control(0,p.yaw);
  function* go(x,z) {
    let ticks=0;
    const distance=()=>Math.hypot(x-p.x,z-p.z);
    const limit=distance()*40+95;
    const start=format(p);
    while(distance()>.14){
      assert.ok(ticks++<limit,'stalled at '+format(p)+' approaching '+[x,z]+' from '+start);
      yield control(Math.min(1,distance()/.6),Math.atan2(p.x-x,p.z-z));
    }
  }
  function* stop(){
    for(let i=0;i<24;i++)yield control(0,p.yaw);
  }
  for(const [x,z] of walk.approach)yield* go(x,z);
  for(const {x,z,inside,via=[],id} of walk.courses){
    for(const [a,b] of via)yield* go(a,b);
    yield* go(x,z);
    yield* stop();
    const start=format(p);
    const entry=trace?.frames.length;
    yield* go(x,inside);
    yield* stop();
    const finish=format(p);
    const turn=trace?.frames.length;
    yield* go(x,z);
    yield* stop();
    const back=format(p);
    assert.ok(Math.abs(p.z-z)<.27&&Math.abs(finish[2]-inside)<.27);
    report.push({id,start,finish,back});
    if(trace)trace.courses.push({id,entry,turn,end:trace.frames.length});
  }
}

const [root,mapId,output]=process.argv.slice(2);
assert.ok(root&&Object.hasOwn(walks,mapId)&&process.argv.length<=5,
  'Usage: qa-passage-room.mjs <maps-v1> de_train|de_inferno [new-trace.json]');
// The optional local QA recording contains movement only. It is written
// after final acknowledgement and never replaces an existing file.
const trace=output?{hz:MOVEMENT_HZ,frames:[],courses:[],snapshots:[]}:null;
const walk=walks[mapId];
const runtime=loadPrivateMapRuntime(resolve(root,mapId),{id:mapId});
const {startGameServer}=await import('../../server/index.js');
const app=await startGameServer({host:'127.0.0.1',port:0,privateMap:runtime});
const socket=new WebSocket('ws://127.0.0.1:'+app.port+'/ws');
try{
  await once(socket,'open');
  let welcome,peer,predicted,error,seq=0,maxError=0;
  const prediction=new MovementPrediction();
  const history=new Map();
  socket.on('message',data=>{
    const msg=JSON.parse(data);
    if(msg.type==='error')error=new Error(msg.message);
    if(msg.type==='welcome')welcome=msg;
    if(!welcome||msg.type!=='snapshot')return;
    peer=msg.players.find(row=>row.id===welcome.id);
    if(!predicted||!peer?.movementState)return;
    const expected=history.get(peer.movementAck);
    if(expected){
      const {x,y,z}=peer.movementState;
      if(trace)trace.snapshots.push({ack:peer.movementAck,x,y,z});
      maxError=Math.max(maxError,Math.hypot(x-expected.x,y-expected.y,z-expected.z));
      prediction.reconcile(predicted,peer);
      for(const id of history.keys())if(id<=peer.movementAck)history.delete(id);
    }
  });
  socket.send(JSON.stringify({type:'join',name:'Passage QA',clientBuild:CLIENT_BUILD,
    rulesVersion:RULES_VERSION,assetVersion:ASSET_VERSION,mapId,mapSignature:runtime.mapSignature,
    physicsSha256:runtime.config.physicsSha256,visibility:'private',team:walk.team,
    mode:'deathmatch',bots:0,movementProtocol:1}));
  async function until(test,label){
    for(let i=0;i<300;i++){
      if(error)throw error;
      if(test())return;
      await delay(20);
    }
    throw Error(label);
  }
  await until(()=>peer?.movementState,'Did not receive a movement snapshot');
  assert.equal(welcome.mapSignature,runtime.mapSignature);
  assert.equal(peer.team,walk.team);
  predicted={...peer.movementState,lifeId:peer.lifeId};
  prediction.reset(predicted);
  const spawn=format(predicted);
  const routes=[];
  const task=commands(walk,predicted,routes,trace);
  let done=false;
  while(!done){
    let last=null;
    for(let n=0;n<3;n++){
      const item=task.next();
      if(item.done){done=true;break;}
      last=item.value;
      prediction.step(predicted,last);
      const state=movementState(predicted);
      history.set(prediction.nextId,state);
      if(trace)trace.frames.push({move:last,state});
    }
    if(!last)break;
    socket.send(JSON.stringify({type:'input',seq:++seq,...last,moves:prediction.packet()}));
    await delay(50);
    if(error)throw error;
    assert.equal(peer.lifeId,predicted.lifeId);
    assert.ok(history.size<=32,'Server stopped acknowledging movement');
  }
  await until(()=>prediction.ack===prediction.nextId,'Final movement not acknowledged');
  const record={mapId,spawn,routes,ack:prediction.ack,maxError,corrections:prediction.corrections};
  console.log(JSON.stringify(record));
  assert.equal(routes.length,walk.courses.length);
  assert.ok(maxError<.002,'Client prediction disagrees with the room');
  assert.equal(prediction.corrections,0);
  if(trace){
    assert.equal(trace.frames.length,record.ack);
    assert.equal(trace.snapshots.at(-1)?.ack,record.ack);
    writeFileSync(output,JSON.stringify({...record,...trace}),{flag:'wx'});
  }
} finally {
  socket.terminate();
  await app.close();
}
