import test from 'node:test';
import assert from 'node:assert/strict';
import {GameRoom} from '../server/game.js';
import {MAP} from '../shared/map-data.js';
import {initPhysics} from '../shared/physics.js';
import {botSharing} from '../server/team-social.js';
import {snapshotForSide} from '../server/snapshot-view.js';
import {grenadeCount} from '../shared/equipment.js';

const y=MAP.spawns.T[0].y;
initPhysics([-200,y,-200,200,y,200,200,y,-200,-200,y,-200,-200,y,200,200,y,200]);
function setup(){
 let now=100000;
 const room=new GameRoom('RELAY',{bots:0,clock:()=>now});
 const a=room.addHuman({}, {name:'Recipient',team:'T'}),b=room.makePlayer('helper','Helper','T',true);
 const c=room.makePlayer('other','Other','T',true),enemy=room.makePlayer('rival','Rival','CT',true);
 for(const q of [b,c,enemy])room.players.set(q.id,q);
 room.startRound();
 for(const [i,p] of [a,b,c].entries()){
  Object.assign(p,MAP.spawns.T[0],{x:MAP.spawns.T[0].x+[0,3,1.5][i],money:800,alive:true,grounded:true});
  for(const key of ['flashbang','smokegrenade','decoy'])delete p.inventory[key];
 }
 room.droppedWeapons.clear();
 const give=(p,id)=>{p.inventory[id]={ammo:1,reserve:0};};
 const tick=()=>{now+=1000/30;room.droppedWeapons.tick(1/30);};
 return {room,a,b,c,enemy,give,tick};
}
test('a requested utility travels through the room and keeps both players’ money and current slots intact',()=>{
 const {room,a,b,c,give,tick}=setup();
 give(b,'smokegrenade');
 assert.ok(room.requestWeapon(a.id,'smokegrenade').ok);
 assert.equal(snapshotForSide(room.snapshot({drainEvents:false}),'CT').weaponRequests.length,0);
 const before=[a.money,b.money,a.weapon,b.weapon];
 assert.equal(room.donateWeapon(c.id,a.id,'smokegrenade').ok,false);
 const pass=room.donateWeapon(b.id,a.id,'smokegrenade');
 assert.ok(pass.ok);assert.equal(b.inventory.smokegrenade,undefined);
 assert.equal(a.inventory.smokegrenade,undefined);
 assert.equal(room.droppedWeapons.items.length,1);
 assert.equal(room.donateWeapon(b.id,a.id,'smokegrenade').ok,false);
 for(let i=0;i<40;i++){
  tick();assert.equal(room.pickupWeapon(c,true),false);
  if(room.pickupWeapon(a,true))break;
 }
 assert.equal(room.droppedWeapons.items.length,0);
 assert.equal(a.inventory.smokegrenade.ammo,1);
 assert.deepEqual([a.money,b.money,a.weapon,b.weapon],before);
 assert.equal(room.refund(a.id,'smokegrenade').ok,false);
});
test('the responder must belong to the team and own an unprimed item',()=>{
 const {room,a,b,enemy,give}=setup();
 give(enemy,'flashbang');give(b,'flashbang');
 assert.ok(room.requestWeapon(a.id,'flashbang').ok);
 assert.equal(room.donateWeapon(enemy.id,a.id,'flashbang').ok,false);
 b.grenadeState={state:'primed',weapon:'flashbang'};
 assert.equal(room.donateWeapon(b.id,a.id,'flashbang').ok,false);
 assert.equal(room.droppedWeapons.items.length,0);
 b.grenadeState=null;b.controllerId='player';
 botSharing(room);assert.equal(room.droppedWeapons.items.length,0);
 delete b.controllerId;botSharing(room);
 assert.equal(room.droppedWeapons.items.length,1);
 assert.equal(room.droppedWeapons.items[0].intendedFor,a.id);
});
test('another player may stage a spare, never bypassing a one-item limit or duplicating a stack',()=>{
 const {room,a,b,give,tick}=setup();give(a,'smokegrenade');give(b,'smokegrenade');
 assert.ok(room.requestWeapon(a.id,'smokegrenade').ok);
 assert.ok(room.donateWeapon(b.id,a.id,'smokegrenade').ok);
 for(let i=0;i<60;i++){tick();assert.equal(room.pickupWeapon(a,true),false);}
 assert.equal(grenadeCount(a.inventory),1);
 assert.equal(room.droppedWeapons.items.length,1);
 delete a.inventory.smokegrenade;
 assert.ok(room.pickupWeapon(a,true));
 assert.equal(grenadeCount(a.inventory),1);assert.equal(room.droppedWeapons.items.length,0);
});
test('only nearby teammates can relay inventory and a rejected pass leaves it intact',()=>{
 const {room,a,b,give}=setup();give(b,'decoy');
 assert.ok(room.requestWeapon(a.id,'decoy').ok);b.x+=20;
 assert.equal(room.donateWeapon(b.id,a.id,'decoy').ok,false);
 assert.equal(b.inventory.decoy.ammo,1);
 assert.equal(room.droppedWeapons.items.length,0);
});

test('live squad requests outlast shopping but spend only an existing nearby teammate item',()=>{
 const {room,a,b,c,give}=setup();
 room.round.phase='live';room.round.buyEndsAt=room.clock()-100;
 b.bot=false;
 give(b,'flashbang');
 assert.equal(room.requestWeapon(a.id,'ak47').ok,false);
 assert.equal(room.donateWeapon(b.id,null,'ak47').ok,false);
 assert.ok(room.requestWeapon(a.id,'flashbang').ok);
 assert.equal(snapshotForSide(room.snapshot(),'T').weaponRequests.length,1);
 assert.equal(snapshotForSide(room.snapshot(),'CT').weaponRequests.length,0);
 const start=b.x,before=b.money;
 b.x+=20;
 assert.equal(room.donateWeapon(b.id,a.id,'flashbang').ok,false);
 b.x=start;
 room.visibleToBot=()=>false;
 assert.equal(room.donateWeapon(b.id,a.id,'flashbang').ok,false);
 room.visibleToBot=()=>true;
 assert.equal(room.donateWeapon(c.id,a.id,'flashbang').ok,false);
 assert.ok(room.donateWeapon(b.id,a.id,'flashbang').ok);
 assert.equal(b.money,before);assert.ok(!b.inventory.flashbang);
 assert.equal(room.droppedWeapons.items.length,1);
 assert.equal(room.droppedWeapons.items[0].intendedFor,a.id);
 assert.equal(room.grenades.projectiles.length,0);
 assert.equal(snapshotForSide(room.snapshot(),'T').weaponRequests.length,0);
});

test('expired live requests and stale bodies never take an item from the responder',()=>{
 for(const reason of ['expired','life','dead','round','ended','opposing']){
  const {room,a,b,give,tick}=setup();
  room.round.phase='live';room.round.buyEndsAt=0;b.bot=false;
  give(b,'smokegrenade');
  assert.ok(room.requestWeapon(a.id,'smokegrenade').ok);
  if(reason==='expired')for(let i=0;i<385;i++)tick();
  if(reason==='life')a.lifeId++;
  if(reason==='dead')a.alive=false;
  if(reason==='round')room.round.number++;
  if(reason==='ended')room.round.phase='ended';
  if(reason==='opposing')a.team='CT';
  assert.equal(snapshotForSide(room.snapshot(),'T').weaponRequests.length,0,reason);
  assert.equal(room.donateWeapon(b.id,a.id,'smokegrenade').ok,false,reason);
  assert.equal(b.inventory.smokegrenade.ammo,1);assert.equal(room.droppedWeapons.items.length,0);
 }
});

test('the shop keeps live handoffs available only with a supporting gateway and a live body',async()=>{
 const {handoffWindow}=await import('../client/shop-relay.js');
 const player={alive:true,buyAllowed:false};
 const state={player,mode:'defuse',round:{phase:'live'}};
 assert.ok(handoffWindow(state,true));
 assert.ok(!handoffWindow(state,false));
 assert.ok(!handoffWindow({...state,player:{...player,alive:false}},true));
 assert.ok(!handoffWindow({...state,mode:'deathmatch'},true));
 assert.ok(!handoffWindow({...state,round:{phase:'ended'}},true));
 assert.ok(handoffWindow({...state,player:{...player,buyAllowed:true},round:{phase:'freeze'}},false));
});

test('a nearby human teammate cannot accidentally vacuum a directed pass before the receiver',()=>{
 const {room,a,b,c,give,tick}=setup();
 c.bot=false;
 give(b,'flashbang');
 assert.ok(room.requestWeapon(a.id,'flashbang').ok);
 assert.ok(room.donateWeapon(b.id,a.id,'flashbang').ok);
 for(let i=0;i<45;i++){
   tick();
   assert.equal(room.pickupWeapon(c,true),false);
   if(room.pickupWeapon(a,true))break;
 }
 assert.equal(a.inventory.flashbang.ammo,1);
 assert.equal(c.inventory.flashbang,undefined);
});
test('short teammate priority leaves explicit pickup, opposing players and ordinary drops alone',()=>{
 for(const kind of ['explicit','opposing','expired','loose']){
  const {room,a,b,c,give,tick}=setup();
  c.bot=false;
  give(b,'flashbang');
  if(kind==='opposing')c.team='CT';
  const r=room.dropUtility(b,'flashbang',kind==='loose'?null:a);
  assert.ok(r.ok);
  for(let i=0;i<(kind==='expired'?55:16);i++)tick();
  const d=room.droppedWeapons.items[0];
  Object.assign(c,{x:d.x,z:d.z,y:d.y-.74});
  assert.equal(room.pickupWeapon(c,kind!=='explicit'),true,kind);
  assert.equal(c.inventory.flashbang.ammo,1);
 }
});
