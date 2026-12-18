import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from 'three';
import {GameRoom} from '../server/game.js';
import {DroppedWeapons} from '../server/dropped-weapons.js';
import {initPhysics} from '../shared/physics.js';
import {UTILITY_IDS,grenadeCount} from '../shared/equipment.js';
import {quoteOrder,suggestedOrder} from '../shared/shop-quote.js';
import {unusedReceipts} from '../server/shop-ledger.js';

const floor=new BoxGeometry(400,1,400).toNonIndexed();
floor.translate(0,-.5,0);initPhysics(floor.attributes.position.array);floor.dispose();
function roomPair(){
 let now=120000;
 const room=new GameRoom('DROP',{bots:0,clock:()=>now});
 const donor=room.addHuman({}, {name:'One',team:'T'}),mate=room.addHuman({}, {name:'Two',team:'CT'});
 room.round.phase='freeze';room.round.buyEndsAt=now+20000;
 donor.money=mate.money=16000;
 const advance=ms=>{now+=ms;};
 return {room,donor,mate,advance};
}
const equip=(room,p,id,amount=1)=>{
 p.inventory[id]={ammo:amount,reserve:0};room.selectSlot(p,4,id);
};
const standBy=(p,item)=>Object.assign(p,{x:item.x,y:Math.max(0,item.y-.8),z:item.z,yaw:0,pitch:0});

test('dropping any held utility moves one inert item, never starts a live game effect',()=>{
 for(const id of UTILITY_IDS){
  const {room,donor,mate}=roomPair();
  equip(room,donor,id);Object.assign(donor,{x:0,y:0,z:0,yaw:0,pitch:0});
  const before=mate.weapon,money=mate.money;
  const ack=room.dropWeapon(donor.id);
  assert.equal(ack.ok,true,id);
  assert.equal(ack.weaponId,id);
  assert.equal(donor.inventory[id],undefined);
  assert.notEqual(donor.slot,4);
  const [d]=room.droppedWeapons.items;
  assert.equal(d.ammo,1);assert.equal(d.weaponId,id);
  assert.equal(room.grenades.projectiles.length,0);
  assert.ok(!room.events.some(e=>e.type==='grenade_thrown'||e.type==='grenade_primed'));
  standBy(mate,d);
  assert.ok(room.pickupWeapon(mate));
  assert.equal(mate.inventory[id].ammo,1);
  assert.equal(mate.money,money);assert.equal(mate.weapon,before);
  assert.ok(!room.pickupWeapon(donor));
  assert.equal(room.droppedWeapons.items.length,0);
  assert.equal(room.refund(mate.id,id).ok,false);
 }
});
test('one item from a pair retires exactly one receipt and never transfers refund rights',()=>{
 const {room,donor,mate}=roomPair();
 for(let n=0;n<2;n++)assert.ok(room.buy(donor.id,'flashbang').ok);
 const paid=donor.money;
 room.selectSlot(donor,4,'flashbang');
 assert.ok(room.dropWeapon(donor.id).ok);
 assert.equal(donor.inventory.flashbang.ammo,1);
 assert.equal(donor.weapon,'flashbang');
 assert.equal(unusedReceipts(donor,room.round.number).find(r=>r.weapon==='flashbang').count,1);
 assert.ok(room.refund(donor.id,'flashbang').ok);
 assert.equal(donor.money,paid+200);
 assert.equal(room.refund(donor.id,'flashbang').ok,false);
 standBy(mate,room.droppedWeapons.items[0]);
 assert.ok(room.pickupWeapon(mate));
 assert.equal(room.refund(mate.id,'flashbang').ok,false);
});
test('an occupied utility slot is not a swap, and the nearest eligible item wins',()=>{
 const {room,donor,mate,advance}=roomPair();
 Object.assign(donor,{x:0,y:0,z:0,yaw:0});
 equip(room,mate,'smokegrenade');equip(room,mate,'flashbang');
 const make=id=>room.droppedWeapons.drop(donor,{weaponId:id,ammo:1,reserve:0});
 const first=make('smokegrenade'),second=make('flashbang');second.z-=.12;
 standBy(mate,first);advance(400);
 assert.ok(room.pickupWeapon(mate,true));
 assert.equal(mate.inventory.flashbang.ammo,2);
 assert.equal(mate.inventory.smokegrenade.ammo,1);
 assert.deepEqual(room.droppedWeapons.items,[first]);
 assert.equal(room.pickupWeapon(mate),false);
 equip(room,mate,'decoy');make('hegrenade');
 assert.equal(grenadeCount(mate.inventory),4);
 assert.equal(room.pickupWeapon(mate),false);assert.equal(room.droppedWeapons.items.length,2);
});
test('a recovered fire item occupies the shared slot in pickup, shop and presets',()=>{
 const {room,donor,mate}=roomPair();
 equip(room,mate,'molotov');
 const item=room.droppedWeapons.drop(donor,{weaponId:'incgrenade',ammo:1,reserve:0});
 standBy(mate,item);
 assert.equal(room.pickupWeapon(mate),false);
 assert.equal(quoteOrder(mate,['incgrenade']).ok,false);
 assert.ok(!suggestedOrder({...mate,utilityCounts:{molotov:1}},'main').includes('incgrenade'));
});
test('a delayed command cannot drop the wrong equipment after a switch, life change, or primed action',()=>{
 const {room,donor}=roomPair();
 const req={slot:4,utilityId:'smokegrenade',bodyId:donor.id,lifeId:donor.lifeId};
 equip(room,donor,'smokegrenade');room.selectSlot(donor,2);
 const expected=structuredClone(donor.inventory);
 assert.equal(room.dropWeapon(donor.id,false,req).ok,false);
 room.selectSlot(donor,4,'smokegrenade');
 for(const change of [{utilityId:'decoy'},{bodyId:'stale'},{lifeId:donor.lifeId+1},{slot:2}]){
  assert.equal(room.dropWeapon(donor.id,false,{...req,...change}).ok,false);
 }
 donor.grenadeState={weapon:'smokegrenade',state:'primed'};
 assert.equal(room.dropWeapon(donor.id).ok,false);
 assert.deepEqual(donor.inventory,expected);
 assert.equal(room.droppedWeapons.items.length,0);
 donor.grenadeState=null;donor.objectiveLocked=true;
 assert.equal(room.dropWeapon(donor.id).ok,false);
});
test('a drop queued just after selecting an owned item cannot discard the previous slot',()=>{
 const {room,donor}=roomPair();
 equip(room,donor,'decoy');room.selectSlot(donor,2);
 const previous=donor.weapon;
 donor.input={...donor.input,slot:4,utilityId:'decoy'};donor.inputAt=room.clock();
 const result=room.dropWeapon(donor.id,false,{bodyId:donor.id,lifeId:donor.lifeId,slot:4,utilityId:'decoy'});
 assert.ok(result.ok);assert.equal(result.weaponId,'decoy');
 assert.ok(donor.inventory[previous]);assert.equal(donor.weapon,previous);
});
test('drops rise visibly, fall, bounce and settle identically at different tick rates without crossing a wall',()=>{
 for(const weaponId of ['ak47','smokegrenade']){
  const run=hz=>{
   let now=1000;
   const field=new DroppedWeapons({clock:()=>now,raycastWorld:(p,dir,d)=>{
    if(dir.y===-1&&p.y<=d)return p.y;
    if(dir.z===-1&&p.z+2<=d)return p.z+2;
    return null;
   }});
   const item=field.drop({id:'donor',x:0,y:0,z:0,yaw:0,pitch:0},{weaponId,ammo:1,reserve:0});
   const initial=item.y;let apex=item.y,descending=false,bounced=false;
   for(let i=0;i<hz*3;i++){
    now+=1000/hz;field.tick(1/hz);
    assert.ok(item.z>=-1.921&&item.y>=.079);
    apex=Math.max(apex,item.y);
    if(item.vy<-.2)descending=true;
    if(descending&&item.vy>.1)bounced=true;
    if(i===0)assert.ok(Number.isFinite(field.snapshot()[0].vy));
   }
   assert.ok(apex-initial>.3);assert.ok(bounced);assert.ok(item.settled);
   assert.equal(item.vy,0);assert.equal(item.vx,0);assert.equal(item.vz,0);
   return [item.x,item.y,item.z,apex];
  };
  const a=run(30),b=run(60);
  for(const [i,v]of a.entries())assert.ok(Math.abs(v-b[i])<.01);
 }
});
test('manual collection remains occlusion checked and the donor cannot auto-catch a new pass',()=>{
 const {room,donor,mate,advance}=roomPair();
 Object.assign(donor,{x:0,y:0,z:0,yaw:0});
 equip(room,donor,'hegrenade');assert.ok(room.dropWeapon(donor.id).ok);
 const d=room.droppedWeapons.items[0];
 standBy(mate,d);standBy(donor,d);advance(400);
 assert.equal(room.pickupWeapon(donor,true),false);
 room.droppedWeapons.raycastWorld=()=>.01;
 assert.equal(room.pickupWeapon(mate),false);
 room.droppedWeapons.raycastWorld=()=>null;
 assert.equal(room.pickupWeapon(mate,true),true);
 assert.equal(room.pickupWeapon(mate,true),false);
});
