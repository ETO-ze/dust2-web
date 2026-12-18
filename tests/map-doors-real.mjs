import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {setTimeout as delay} from 'node:timers/promises';
import {startGameServer} from '../server/index.js';
import {GameRoom} from '../server/game.js';
import {createPlayerState,raycastWorld,raycastWorldContact,raycastWorldHit,isHullClear,floorHeight,stepPlayer} from '../shared/physics.js';
import {useMapDoor} from '../server/use-map-door.js';
import {MapDoors} from '../shared/map-doors.js';
import {STANDING_EYE_HEIGHT} from '../shared/aim.js';

const mapDirectory=process.env.DUSTII_DOOR_MAP_DIRECTORY;
const expected={de_inferno:1,de_cache:1,de_nuke:4,de_vertigo:2};
function approach(door,pose=door.closed){
  const c=pose.center,h=door.closed.half,yaw=pose.yaw,cs=Math.cos(yaw),sn=Math.sin(yaw);
  const normal=h.x<h.z?{x:cs,z:-sn}:{x:sn,z:cs};
  const tangent={x:-normal.z,z:normal.x};
  for(const sign of [1,-1])for(const shift of [0,.17,-.17]){
    const x=c.x+sign*normal.x*.75+tangent.x*shift,z=c.z+sign*normal.z*.75+tangent.z*shift;
    const floor=floorHeight(x,z,c.y+.10,3);
    if(floor===null)continue;
    const p={x,y:floor+.006,z,crouch:false};
    if(!isHullClear(p))continue;
    const eye={x,y:p.y+STANDING_EYE_HEIGHT,z},d={x:-normal.x*sign,y:0,z:-normal.z*sign};
    const hit=raycastWorldHit(eye,d,1.5);
    if(hit?.doorId===door.id)return {p,eye,d,hit,aim:{yaw:Math.atan2(-d.x,-d.z),pitch:0}};
  }
  throw Error('No clear full-size player hull on either side of '+door.id);
}
test('actual Valve map leaves use source hinges; closed/static channels and network late joins agree', {skip:!mapDirectory,timeout:40000},async t=>{
  const {loadPrivateMapRuntime}=await import('../server/private-map-runtime.js');
  const ctx=loadPrivateMapRuntime(mapDirectory);assert.equal(ctx.config.doors.length,expected[ctx.mapId]);
  let now=10000;const room=new GameRoom('DIRECT',{clock:()=>now,bots:0,mode:'deathmatch',privateMap:ctx});ctx.activate(room);
  const results=[];
  for(const def of ctx.config.doors){
    room.mapDoors.reset();const a=approach(def),body={...createPlayerState(a.p),alive:true};
    assert(useMapDoor(room,body,a.aim,now));now+=Math.round(def.durationMs/2);
    assert(Math.abs(room.mapDoors.pose(def.id).fraction)>.4);now+=def.durationMs;
    const after=raycastWorld(a.eye,a.d,a.hit.distance+.18);
    assert.equal(after,null,def.id+' has stale static bullet collision at the closed leaf');
    assert.equal(raycastWorldContact(a.eye,a.d,a.hit.distance+.18),null,def.id+' has stale static grenade collision');
    const doorway={x:a.eye.x+.75*a.d.x,y:a.p.y,z:a.eye.z+.75*a.d.z};
    doorway.y=floorHeight(doorway.x,doorway.z,def.closed.center.y,3)+.025;
    assert(isHullClear(doorway),def.id+' has stale static player collision');
    const walker=createPlayerState(a.p);
    for(let tick=0;tick<28;tick++)stepPlayer(walker,{...a.aim,forward:1},1/60);
    const advanced=(walker.x-a.p.x)*a.d.x+(walker.z-a.p.z)*a.d.z;
    assert(advanced>.90,def.id+' failed to traverse the threshold: '+advanced);
    results.push({id:def.id,x:a.p.x,y:a.p.y,z:a.p.z,durationMs:def.durationMs,swing:room.mapDoors.pose(def.id).yaw-def.closed.yaw});
  }
  const app=await startGameServer({port:0,host:'127.0.0.1',privateMap:ctx}),peers=[];
  t.after(async()=>{for(const p of peers)p.ws.terminate();await app.close();});
  async function peer(team){
    const ws=new WebSocket('ws://127.0.0.1:'+app.port+'/ws'),messages=[],p={ws,messages};peers.push(p);
    ws.on('message',v=>messages.push(JSON.parse(v)));
    await once(ws,'open');
    p.send=value=>ws.send(JSON.stringify(value));
    p.wait=async(predicate,mark=0)=>{for(let i=0;i<200;i++){const found=messages.slice(mark).find(predicate);if(found)return found;await delay(20);}throw Error('Timed out waiting for door snapshot; '+messages.at(-1)?.type);};
    p.send({type:'join',room:'DOORQA',team,name:'Door QA',mode:'deathmatch',bots:0,mapId:ctx.mapId,mapSignature:ctx.mapSignature,physicsSha256:ctx.config.physicsSha256});
    p.welcome=await p.wait(m=>m.type==='welcome');return p;
  }
  const actor=await peer('CT'),watcher=await peer('T'),live=app.rooms.get('DOORQA');ctx.activate(live);
  const door=ctx.config.doors[0],a=approach(door),player=live.players.get(actor.welcome.id);
  Object.assign(player,createPlayerState(a.p),{alive:true});
  actor.send({type:'input',seq:1,forward:0,right:0,interact:true,...a.aim,bodyId:player.id,lifeId:player.lifeId});
  const transitioning=await actor.wait(m=>m.type==='snapshot'&&m.doors?.some(d=>d.id===door.id&&d.duration>0));
  await watcher.wait(m=>m.type==='snapshot'&&m.doors?.some(d=>d.id===door.id&&d.duration>0));
  const observer=await peer('T');
  const seen=await observer.wait(m=>m.type==='snapshot'&&m.doors?.some(d=>d.id===door.id&&d.to!==0));
  const prediction=new MapDoors(ctx.config.doors,()=>seen.time);prediction.applySnapshot(seen.doors);
  assert.deepEqual(prediction.pose(door.id),live.mapDoors.pose(door.id,seen.time));
  const settled=await observer.wait(m=>m.type==='snapshot'&&m.doors?.some(d=>d.id===door.id&&d.duration===undefined));
  // The second peer now uses the original panel from its fully open pose.
  const closeFace=approach(door,live.mapDoors.pose(door.id)),secondPlayer=live.players.get(watcher.welcome.id);
  Object.assign(secondPlayer,createPlayerState(closeFace.p),{alive:true});
  const closeMark=observer.messages.length;
  watcher.send({type:'input',seq:1,forward:0,right:0,interact:true,...closeFace.aim,bodyId:secondPlayer.id,lifeId:secondPlayer.lifeId});
  const closing=await observer.wait(m=>m.type==='snapshot'&&m.doors?.some(d=>d.id===door.id&&d.to===0&&d.duration>0),closeMark);
  // Remove the QA body from the moving leaf's swept volume before the next 30 Hz step.
  Object.assign(secondPlayer,createPlayerState(ctx.meta.spawns.T[0]));
  const closed=await observer.wait(m=>m.type==='snapshot'&&m.time>=closing.time&&!m.doors?.some(d=>d.id===door.id),closeMark);
  Object.assign(player,createPlayerState(a.p));
  actor.send({type:'input',seq:2,forward:0,right:0,interact:false,...a.aim});
  await delay(55);
  const nextMark=watcher.messages.length;
  actor.send({type:'input',seq:3,forward:0,right:0,interact:true,...a.aim});
  await watcher.wait(m=>m.type==='snapshot'&&m.doors?.some(d=>d.id===door.id&&d.to!==0),nextMark);
  const resetMark=observer.messages.length;live.startRound();
  const reset=await observer.wait(m=>m.type==='snapshot'&&m.doors?.length===0,resetMark);
  prediction.applySnapshot(reset.doors);assert.equal(prediction.pose(door.id).fraction,0);
  console.log(JSON.stringify({map:ctx.mapId,doors:results,localWebSocketClients:peers.length,first:transitioning.time,lateJoin:seen.time,settled:settled.time,closed:closed.time,reset:reset.time}));
});


test('two opted-in rooms on the same map keep doors, inventory, commands and snapshots separate',{skip:!mapDirectory,timeout:45000},async t=>{
 const {loadPrivateMapRuntime}=await import('../server/private-map-runtime.js');
 const ctx=loadPrivateMapRuntime(mapDirectory),peers=[];
 const config={port:0,host:'127.0.0.1',privateMap:ctx,roomsPerMap:2};
 const app=await startGameServer(config);
 t.after(async()=>{for(const {ws} of peers)ws.terminate();await app.close();});
 async function join(code){
  const ws=new WebSocket('ws://127.0.0.1:'+app.port+'/ws'),messages=[],p={ws,messages};
  peers.push(p);
  const signal=AbortSignal.timeout(6500);
  await once(ws,'open',{signal});
  const answer=once(ws,'message',{signal});
  ws.on('message',raw=>messages.push(JSON.parse(raw)));
  ws.send(JSON.stringify({type:'join',room:code,team:'CT',name:'Lobby '+code,mode:'deathmatch',bots:0,
    mapId:ctx.mapId,mapSignature:ctx.mapSignature,physicsSha256:ctx.config.physicsSha256}));
  p.welcome=JSON.parse((await answer)[0]);
  return p;
 }
 const a=await join('ROOM1'),b=await join('ROOM2');
 assert.equal(a.welcome.type,'welcome');
 assert.equal(b.welcome.type,'welcome');
 assert.equal((await join('ROOM3')).welcome.code,'SERVER_FULL');
 const first=app.rooms.get('ROOM1'),second=app.rooms.get('ROOM2');
 assert.notEqual(first.mapBreakables,second.mapBreakables);
 assert.notEqual(first.mapDoors,second.mapDoors);
 assert.notEqual(first.privateBots,second.privateBots);
 assert.notEqual(first.teamRelay,second.teamRelay);
 ctx.activate(first);
 const door=ctx.config.doors[0],at=approach(door);
 first.mapDoors.move(door,1,first.clock()-door.durationMs-30);
 const firstPlayer=first.players.get(a.welcome.id);
 firstPlayer.inventory.flashbang={ammo:1,reserve:0};
 const pass=first.dropUtility(firstPlayer,'flashbang');assert.ok(pass.ok);
 ctx.activate(second);
 assert.notEqual(raycastWorld(at.eye,at.d,at.hit.distance+.18),null);
 const reads=[];
 for(const [peer,room] of [[a,first],[b,second]]){
   const original=room.chat.bind(room);
   room.chat=(...args)=>{
     reads.push([room.code,raycastWorld(at.eye,at.d,at.hit.distance+.18)==null]);
     return original(...args);
   };
   peer.ws.send(JSON.stringify({type:'chat',channel:'team',text:'hello '+room.code}));
 }
 for(let i=0;i<100&&(!a.messages.some(m=>m.droppedWeapons?.length)||reads.length<2);i++)await delay(24);
 assert.deepEqual(reads.sort(),[['ROOM1',true],['ROOM2',false]]);
 assert.ok(a.messages.some(m=>m.doors?.some(d=>d.id===door.id&&d.to===1)));
 assert.ok(a.messages.some(m=>m.droppedWeapons?.some(d=>d.id===pass.id)));
 assert.ok(b.messages.some(m=>m.type==='snapshot'));
 assert.ok(!b.messages.some(m=>m.doors?.length||m.droppedWeapons?.length||m.events?.some(e=>e.text==='hello ROOM1')));
 for(const [p,code] of [[a,'ROOM1'],[b,'ROOM2']])assert.ok(p.messages.filter(m=>m.type==='snapshot').every(m=>m.room===code));
 a.ws.close();await once(a.ws,'close');
 for(let i=0;i<70&&app.rooms.size===2;i++)await delay(24);
 assert.equal(app.rooms.size,1);
 assert.equal((await join('ROOM3')).welcome.type,'welcome');
 assert.equal(app.rooms.get('ROOM2'),second);
});
