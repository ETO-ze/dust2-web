import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from 'three';
import {GameRoom} from '../server/game.js';
import {initPhysics} from '../shared/physics.js';
import {quoteOrder,suggestedOrder} from '../shared/shop-quote.js';
import {snapshotForSide} from '../server/snapshot-view.js';
import {useUtilityReceipt} from '../server/shop-ledger.js';

function fixture(){
  const floor=new BoxGeometry(400,1,400).toNonIndexed();
  floor.translate(0,-.5,0);initPhysics(floor.attributes.position.array);floor.dispose();
  const room=new GameRoom('ORDERS',{bots:0,clock:()=>123400});
  const t=room.addHuman({}, {name:'One',team:'T'}),ct=room.addHuman({}, {name:'Two',team:'CT'});
  room.round.phase='freeze';room.round.buyEndsAt=125000;
  ct.money=t.money=16000;
  return {room,t,ct};
}
test('order quote and eventual debit agree for both teams, surviving primaries are never replaced by a preset',()=>{
  const {room,ct,t}=fixture();
  for(const p of [ct,t]){
    const snapshot=room.snapshot({drainEvents:false}).players.find(q=>q.id===p.id);
    const order=suggestedOrder(snapshot,'main'),quote=quoteOrder(snapshot,order);
    assert.equal(quote.ok,true);
    const result=room.buyOrder(p.id,order);
    assert.equal(result.ok,true);
    assert.deepEqual(result.items,quote.items);
    assert.equal(result.money,quote.balance);
    assert.equal(p.slot,1);
    assert.equal(p.defuseKit,p===ct);
    assert.equal(p.armor,100);
    assert.equal(suggestedOrder(room.snapshot().players.find(q=>q.id===p.id),'main').length,0);
    const enemy=snapshotForSide(room.snapshot(),p===ct?'T':'CT').players.find(q=>q.id===p.id);
    assert(!('refundable' in enemy));
  }
});
test('failed multi-item orders are atomic, even if the last item is illegal or unaffordable',()=>{
  const {room,t}=fixture();t.money=800;
  for(const request of [[],null,['armor','smokegrenade'],['armor','defusekit'],['armor','constructor'],['armor',null],
    ['flashbang','flashbang','flashbang'],['ak47','awp'],['knife'],['armor','c4'],Array(9).fill('decoy')]){
    const before=JSON.stringify([t.inventory,t.money,t.armor,t.purchases,room.droppedWeapons.items,room.events]);
    assert.equal(room.buyOrder(t.id,request).ok,false);
    assert.equal(JSON.stringify([t.inventory,t.money,t.armor,t.purchases,room.droppedWeapons.items,room.events]),before);
  }
  room.round.buyEndsAt=1000;
  assert.equal(room.buyOrder(t.id,['armor']).ok,false);
});
test('armor upgrades undo only in reverse order, restoring the actual price and state',()=>{
  const {room,ct}=fixture();ct.armor=27;
  const answer=room.buyOrder(ct.id,['armor','helmet','defusekit']);
  assert.deepEqual(answer.items.map(i=>i.price),[650,350,400]);
  assert.equal(room.refund(ct.id,'armor').ok,false);
  assert.equal(room.refund(ct.id,'helmet').ok,true);
  assert.deepEqual([ct.armor,ct.helmet],[100,false]);
  assert.equal(room.refund(ct.id,'armor').ok,true);
  assert.equal(ct.armor,27);
  assert.equal(room.refund(ct.id,'defusekit').ok,true);
  assert(!ct.defuseKit);assert.equal(ct.money,16000);
  assert(!room.refund(ct.id,'defusekit').ok);
  room.buy(ct.id,'helmet');ct.armor=99;
  assert(!room.refund(ct.id,'helmet').ok);
});
test('utility receipts cannot mint credit by throwing, priming, dying, or carrying stock into the next round',()=>{
  const {room,t}=fixture();
  room.buyOrder(t.id,['flashbang','flashbang']);assert.equal(room.refundable(t)[0].count,2);
  t.grenadeState={weapon:'flashbang'};
  assert(!room.refund(t.id,'flashbang').ok);
  t.grenadeState=null;useUtilityReceipt(t,'flashbang');t.inventory.flashbang.ammo--;
  assert(room.refund(t.id,'flashbang').ok);
  assert(!room.refund(t.id,'flashbang').ok);
  assert.equal(t.money,15800);assert(!t.inventory.flashbang);
  room.buy(t.id,'smokegrenade');t.lifeId++;
  assert(!room.refund(t.id,'smokegrenade').ok);
  room.buy(t.id,'hegrenade');room.round.number++;
  assert(!room.refund(t.id,'hegrenade').ok);
});
