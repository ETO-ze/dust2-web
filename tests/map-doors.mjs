import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from 'three';
import {MapDoors,doorFraction} from '../shared/map-doors.js';
import {createPlayerState,hullFor,initPhysics,isHullClear,stepPlayer,raycastWorld,raycastWorldContact,raycastWorldHit,raycastGrenadeWorld,raycastWorldSurfaces} from '../shared/physics.js';
import {useMapDoor} from '../server/use-map-door.js';
import {GameRoom} from '../server/game.js';

const center={x:0,y:1.3,z:-1};
const definition={id:'door',kind:'rotate',material:'metal',durationMs:500,openAngle:Math.PI/2,bidirectional:true,
  hinge:{x:-.65,y:0,z:-1},closed:{center,half:{x:.65,y:1.3,z:.05},yaw:0}};
const eye={x:0,y:1.62,z:0},forward={x:0,y:0,z:-1};
function box(x,y,z,w,h,d){const geom=new BoxGeometry(w,h,d).toNonIndexed();geom.translate(x,y,z);const p=geom.attributes.position.array.slice();geom.dispose();return p;}
function fixture(extra=[],defs=[definition]){
  let now=10000,active=null;const clock=()=>now;
  const ctx={mapId:'fixture',config:{},createBots:()=>null,createDoors:()=>new MapDoors(defs,clock),activate(room){active=room.mapDoors;}};
  initPhysics(new Float32Array([...box(0,-.1,0,15,.2,15),...extra]),null,{mapPatches:false,doors:()=>active});
  const room=new GameRoom('DOORS',{clock,bots:0,mode:'deathmatch',privateMap:ctx});
  ctx.activate(room);
  return {ctx,room,clock,set(t){now=t;}};
}
test('use follows aim and reach, retains door frame collisions and is triggered only by a fresh E press',()=>{
  const {room,set}=fixture(),p=room.addHuman({},{team:'CT'});
  Object.assign(p,createPlayerState(),{alive:true});
  assert.equal(useMapDoor(room,p,{yaw:Math.PI,pitch:0},10000),false);
  const send=m=>assert(room.receiveInput(p.id,{forward:0,right:0,...m}));
  const use=()=>send({seq:(p.input.seq||0)+1,yaw:0,pitch:0,interact:true});
  use();room.tick();assert.equal(room.mapDoors.states.get('door').to,1);
  set(10600);use();room.tick();assert.equal(room.mapDoors.states.get('door').to,1);
  // Move to face the now-open panel so it can be closed.
  Object.assign(p,createPlayerState({x:.3,z:-1.68}));
  send({seq:4,interact:false,yaw:Math.PI/2,pitch:0});room.tick();
  send({seq:5,interact:true,yaw:Math.PI/2,pitch:0});room.tick();
  assert.equal(room.mapDoors.states.get('door').to,0);
  const wall=fixture(box(0,1.3,-.4,1.2,2.6,.05));
  assert.equal(useMapDoor(wall.room,{...p,x:0,z:0},{yaw:0,pitch:0},10000),false);
});
test('dynamic leaf intercepts movement, projectile contacts and both bullet crossings through the exact swing',()=>{
  const {room,set,clock}=fixture(),d=room.mapDoors;
  const before=raycastWorldHit(eye,forward,2);
  assert.equal(before.doorId,'door');assert(Math.abs(before.distance-.95)<1e-6);
  const crossings=raycastWorldSurfaces(eye,forward,2);
  assert.deepEqual(crossings.map(s=>[s.material,s.normal.z]),[[2,1],[2,-1]]);
  assert.equal(raycastGrenadeWorld(eye,forward,2),before.distance);
  assert.deepEqual(raycastWorldContact(eye,forward,2).normal,{x:0,y:0,z:1});
  assert.equal(isHullClear({...center,y:.001}),false);
  const p=createPlayerState();
  for(let i=0;i<20;i++)stepPlayer(p,{forward:1,yaw:0},1/30);
  assert(p.z>-.66&&p.z<-.5,'closed leaf should stop a walking player');
  assert(d.toggle('door',eye,clock()));
  set(10250);const half=d.pose('door');assert(Math.abs(half.yaw-Math.PI/4)<1e-6);
  set(10500);assert.equal(raycastWorld(eye,forward,2),null);assert.equal(raycastWorldContact(eye,forward,2),null);assert.deepEqual(raycastWorldSurfaces(eye,forward,2),[]);
  for(let i=0;i<24;i++)stepPlayer(p,{forward:1,yaw:0},1/30);
  assert(p.z<-2,'walk through the fully open doorway');
  assert.equal(isHullClear({x:-.65,y:.01,z:-1.68}),false,'the rotated leaf remains solid');
});
test('replication covers late join, separate rooms, reset, linked doors opening away and automatic door obstruction',()=>{
  const paired={...definition,id:'left',group:'pair',autoCloseMs:4000};
  const right={...paired,id:'right',closed:{...paired.closed,center:{...center,x:1.3}},hinge:{x:1.95,y:0,z:-1}};
  const {ctx,room:a,set,clock}=fixture([],[paired,right]),b=new GameRoom('OTHER',{clock,bots:0,privateMap:ctx});
  assert(a.mapDoors.toggle('left',eye,clock()));
  assert.deepEqual(a.mapDoors.snapshot().map(s=>s.to),[1,-1]);
  set(10250);
  const client=new MapDoors([paired,right],clock);
  client.applySnapshot(a.snapshot().doors);
  assert.deepEqual(client.pose('right'),a.mapDoors.pose('right'));assert.equal(doorFraction(client.states.get('left'),clock()),.5);
  set(10501);ctx.activate(a);assert.equal(raycastWorld(eye,forward,2),null);
  ctx.activate(b);assert(raycastWorld(eye,forward,2)<1);
  set(14501);a.mapDoors.advance(clock(),[],hullFor);assert.equal(a.mapDoors.states.get('left').to,0);
  set(15001);a.mapDoors.advance(clock(),[{...createPlayerState({...center,y:.001}),alive:true}],hullFor);
  assert.equal(a.mapDoors.states.get('left').to,1,'standing player reopens the pair');
  a.startRound();assert(a.snapshot().doors.every(s=>s.from===0&&s.to===0));
  client.applySnapshot(a.snapshot().doors);assert.equal(client.pose('left').fraction,0);
  const behind={...eye,z:-2};a.mapDoors.toggle('left',behind,clock());assert.equal(a.mapDoors.states.get('left').to,-1);
});
test('sliding, locked and bot-operated leaves use the same geometry and respect range',()=>{
  const slide={...definition,id:'slide',kind:'slide',translation:{x:1.5,y:0,z:0}};
  const {room,set}=fixture([],[slide]),p={x:0,y:0,z:0};
  assert.equal(useMapDoor(room,p,{yaw:2,pitch:0,forward:0},10000,true),false);
  assert.equal(useMapDoor(room,p,{yaw:0,pitch:0,forward:1},10000,true),true);
  set(10500);assert.equal(room.mapDoors.pose('slide').center.x,1.5);
  assert.equal(raycastWorld(eye,forward,2),null);
  const locked=new MapDoors([{...definition,locked:true}]);assert.equal(locked.toggle('door',eye),false);
});

