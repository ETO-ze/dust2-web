import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {loadPrivateMapRuntime} from '../server/private-map-runtime.js';
import {createPlayerState,raycastWorldHit,raycastGrenadeWorld,isHullClear,CROUCH_HEIGHT} from '../shared/physics.js';
import {STANDING_EYE_HEIGHT} from '../shared/aim.js';
import {lookAt} from '../server/bot-perception.js';

const mapDir=process.env.DUSTII_BREAKABLE_FIXTURE || process.env.DUSTII_PRIVATE_MAP_DIRECTORY;
const id=mapDir&&fs.existsSync(mapDir+'/compiled/map.json')&&JSON.parse(fs.readFileSync(mapDir+'/compiled/map.json')).id;
const expected=id==='de_cache'?['cache-vent-123804','cache-vent-123807']:['mirage-ladder-vent','mirage-market-shutter','mirage-window-vent'];
test('original breakable panels accept gun and knife, isolate collision, and reset: '+expected[0],{skip:!['de_mirage','de_cache'].includes(id)},async()=>{
 const context=loadPrivateMapRuntime(mapDir),{GameRoom}=await import('../server/game.js');let now=10000;
 const room=new GameRoom('PANELS',{bots:0,privateMap:context,clock:()=>now}),p=room.addHuman({},{name:'Breakable QA',team:'CT'});
 const panels=context.config.breakables.filter(object=>object.material!=='glass');
 assert.deepEqual(panels.map(object=>object.id).sort(),expected);const results=[];
 const random=Math.random;Math.random=()=>0;
 try{for(const object of panels){
  const center=Object.fromEntries(['x','y','z'].map(a=>[a,(object.bounds.min[a]+object.bounds.max[a])/2]));let found;
  for(const axis of ['x','z'])for(const sign of [-1,1]){
   if(found)break;const origin={...center,[axis]:object.bounds[sign>0?'max':'min'][axis]+sign*.45},direction={x:0,y:0,z:0,[axis]:-sign},hit=raycastWorldHit(origin,direction,1);
   if(hit&&room.mapBreakables.atTriangle(2,hit.triangle)?.id===object.id)found={origin,direction,hit};
  }
  assert.ok(found,object.id+' must have a real unobstructed face');
  const {origin,direction,hit}=found,aim=lookAt(origin,center);
  const ventBody={...center,y:center.y-CROUCH_HEIGHT*.5,crouch:true};
  if(id==='de_cache')assert.equal(isHullClear(ventBody,CROUCH_HEIGHT),false,'intact grille blocks a player');
  Object.assign(p,createPlayerState({...origin,y:origin.y-STANDING_EYE_HEIGHT}),{alive:true,nextShotAt:0,reloadEndsAt:0,weapon:'ak47',triggerWasDown:false});room.giveWeapon(p,'ak47');p.weapon='ak47';room.fire(p,{fire:true,...aim});
  assert.equal(room.mapBreakables.broken.has(object.id),true);assert.ok(!room.mapBreakables.atTriangle(2,raycastWorldHit(origin,direction,1)?.triangle));
  assert.ok(raycastGrenadeWorld(origin,direction,hit.distance+.02)===null,'grenades must pass former panel');
  if(id==='de_cache')assert.equal(isHullClear(ventBody,CROUCH_HEIGHT),true,'broken grille clears a player-sized opening');
  const afterGun=room.snapshot({drainEvents:false}).mapBreakables.find(s=>s.id===object.id);assert.equal(afterGun.broken,true);
  assert.deepEqual([...room.mapBreakables.broken],[object.id]);
  room.startRound();assert.equal(room.mapBreakables.broken.size,0);assert.equal(room.mapBreakables.atTriangle(2,raycastWorldHit(origin,direction,1).triangle).id,object.id);
  now+=1000;Object.assign(p,createPlayerState({...origin,y:origin.y-STANDING_EYE_HEIGHT}),{alive:true,nextShotAt:0,reloadEndsAt:0,weapon:'knife'});room.giveWeapon(p,'knife');p.weapon='knife';room.swingKnife(p,{fire2:true,...aim});assert.equal(room.mapBreakables.broken.has(object.id),true);
  results.push({id:object.id,gun:true,knife:true,grenadePass:true,reset:true,exactTriangles:object.triangles});room.startRound();
 }}finally{Math.random=random;}
 console.log('private-map-breakables',JSON.stringify({map:context.mapId,objects:results,breakablesSha256:context.config.breakablesSha256}));
});
