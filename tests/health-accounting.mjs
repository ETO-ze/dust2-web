import test from 'node:test';
import assert from 'node:assert/strict';
import {GameRoom, applyArmorDamage} from '../server/game.js';
import {initPhysics} from '../shared/physics.js';
import {equipmentPrice, getEquipment} from '../shared/equipment.js';

initPhysics([-200,0,-200,200,0,200,200,0,-200,-200,0,-200,-200,0,200,200,0,200]);

function fixture(mode='deathmatch'){
  const room=new GameRoom('HEALTH',{mode,bots:0,clock:()=>100000});
  const a=room.addHuman({}, {name:'A',team:'CT'});
  const b=room.addHuman({}, {name:'B',team:'T'});
  for(const p of [a,b])Object.assign(p,{grounded:true,protectionUntil:0,nextShotAt:0});
  const events=type=>room.events.filter(e=>e.type===type);
  const state=()=>room.snapshot({drainEvents:false}).players.find(p=>p.id===b.id);
  function sample(next){
    let index=0;
    room.traceBullet=()=>({end:{x:0,y:1,z:-3},hits:[{playerId:b.id,distance:0,...next(index++)}]});
    room.fire(a,{fire:true,yaw:0,pitch:0});
  }
  return {room,a,b,events,state,sample};
}

test('health credit, snapshot and HUD agree at death, with legacy event damage preserved',()=>{
  const {room,a,b,events,state}=fixture();
  Object.assign(b,{health:7,armor:0,helmet:false});
  room.damagePlayer(b,a,40,'fixture');
  room.damagePlayer(b,a,40,'fixture');
  assert.equal(state().health,0);
  assert.equal(events('kill').length,1);
  assert.deepEqual(events('hit').map(e=>[e.damage,e.healthDamage]),[[40,7]]);
  assert.equal(b.damageContributions.get(a.id).damage,7);
  room.respawn(b);
  assert.deepEqual([state().health,state().armor,state().helmet],[100,100,true]);
  assert.equal(b.damageContributions.size,0);
});

test('exact and excess armor depletion remove the helmet, and vest-only replenishment does not restore it',()=>{
  for(const raw of [4,10]){
    const {room,a,b,state}=fixture();
    b.armor=1;
    room.damagePlayer(b,a,raw,'fixture');
    assert.deepEqual([state().armor,state().helmet],[0,false]);
    assert.equal(equipmentPrice('helmet',b),getEquipment('helmet').price);
    assert.equal(room.buy(b.id,'armor').ok,true);
    assert.deepEqual([state().armor,state().helmet],[100,false]);
    assert.equal(room.buy(b.id,'helmet').ok,true);
    assert.deepEqual([state().armor,state().helmet],[100,true]);
  }
});

test('an intact helmet survives partial wear, while exhausted armor stays empty after a round change',()=>{
  const {room,a,b,state}=fixture('defuse');
  Object.assign(b,{armor:4,helmet:true});
  room.damagePlayer(b,a,4,'fixture');
  room.respawn(b,true);
  assert.deepEqual([state().health,state().armor,state().helmet],[100,3,true]);
  room.damagePlayer(b,a,12,'fixture');
  room.respawn(b,true);
  assert.deepEqual([state().health,state().armor,state().helmet],[100,0,false]);
});

test('zero, invalid and rounded-away amounts cannot consume armor, signal hurt or award credit',()=>{
  const {room,a,b,events,sample}=fixture();
  const bot=room.makePlayer('zero-bot','Zero','T',true);
  room.players.set(bot.id,bot);
  const hurtAt=bot.botAI.hurtAt;
  for(const raw of [0,-10,NaN,Infinity,.1]){
    room.damagePlayer(bot,a,raw,'fixture',true);
    assert.deepEqual(applyArmorDamage(raw,b),{damage:0,armor:false});
  }
  sample(()=>({damageScale:0,headshot:true}));
  for(const target of [bot,b]){
    assert.deepEqual([target.health,target.armor,target.helmet],[100,100,true]);
    assert.equal(target.damageContributions?.size??0,0);
  }
  assert.equal(bot.botAI.hurtAt,hurtAt);
  assert.equal(events('hit').length,0);
  assert.equal(events('kill').length,0);
  assert.equal(events('shot').length,1);
  assert.equal(events('shot')[0].hitId,null);
});

test('temporary armor depletion commits the same helmet state as a direct health update',()=>{
  const {b,events,state,sample}=fixture();
  b.armor=.1;
  sample(()=>({}));
  assert.deepEqual([state().armor,state().helmet],[0,false]);
  assert.equal(events('hit')[0].healthDamage,100-state().health);
});

test('a lethal first sample freezes the same target’s armor and attribution, even if more samples arrive',()=>{
  function outcome(late){
    const {room,a,b,events,sample}=fixture();
    assert.equal(room.buy(a.id,'nova').ok,true);
    a.nextShotAt=0;
    b.health=1;
    sample(i=>i===0?{}:{damageScale:late?1:0,headshot:true,wallbang:true,penetrations:1});
    assert.equal(events('hit').length,1);
    assert.equal(events('kill').length,1);
    assert.equal(events('hit')[0].healthDamage,1);
    assert.equal(events('kill')[0].headshot,false);
    assert.equal(events('kill')[0].penetrated,false);
    assert.equal(a.headshots,0);
    return [b.armor,b.helmet,events('hit')[0].damage];
  }
  assert.deepEqual(outcome(true),outcome(false));
});

test('melee health loss is also bounded by remaining HP',()=>{
  const {room,a,b,events}=fixture();
  room.selectSlot(a,3);
  Object.assign(a,{x:0,y:0,z:0,yaw:0,pitch:0,nextShotAt:0});
  Object.assign(b,{x:0,y:0,z:-.8,health:1});
  room.fire(a,{fire:true,yaw:0,pitch:0});
  assert.equal(events('hit')[0].healthDamage,1);
  assert.equal(b.health,0);
  assert.equal(b.damageContributions.get(a.id).damage,1);
});
