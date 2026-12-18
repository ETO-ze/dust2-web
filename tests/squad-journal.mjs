import test from 'node:test';
import assert from 'node:assert/strict';
import {observeUtility} from '../scripts/bots/squad-journal.mjs';

function observe(){
 let now=200;
 const giver={id:'sensitive-A',lifeId:1,team:'T',seat:1,bot:true};
 const receiver={id:'sensitive-B',lifeId:1,team:'T',seat:3,bot:true};
 const plan={purpose:'support-entry',beneficiaries:['secret']};
 const states=new Map([[receiver.id,{utility:plan}]]);
 const drop={id:'game-id',intendedFor:receiver.id};
 const bots={states,calls:0,onEvent(kind){
  this.calls++;
  if(kind==='grenade_thrown')this.states.get(receiver.id).utility=null;
 }};
 const room={round:{phase:'freeze',phaseEndsAt:1000},clock:()=>now,privateBots:bots,
  players:new Map([giver,receiver].map(p=>[p.id,p])),droppedWeapons:{items:[drop]}};
 const report=observeUtility(room);
 const send=(kind,p,mine={})=>bots.onEvent(kind,{utility:true,playerId:p.id,droppedId:drop.id,weaponId:'flashbang',...mine});
 return {room,bots,giver,receiver,send,report,advance:t=>{now=t;}};
}

test('an offline journal links actual world drops, receipts and release reasons without exposing IDs',()=>{
 const {room,bots,giver,receiver,send,report,advance}=observe();
 send('weapon_dropped',giver);
 send('weapon_dropped',giver,{utility:false});
 advance(720);
 room.droppedWeapons.items.length=0;
 send('weapon_picked_up',receiver);
 room.round.phase='live';room.round.liveStartedAt=1000;advance(2500);
 send('grenade_primed',receiver);
 send('grenade_thrown',receiver,{shooterId:receiver.id,weapon:'flashbang'});
 assert.equal(bots.calls,5);
 assert.deepEqual(report(),[
  {ms:-800,kind:'pass',actor:'T1',item:'flashbang',to:'T3',number:1},
  {ms:-280,kind:'catch',actor:'T3',item:'flashbang',number:1},
  {ms:1500,kind:'use',actor:'T3',item:'flashbang',reason:'support-entry'}
 ]);
 assert.doesNotMatch(JSON.stringify(report()),/sensitive|secret|game-id/);
});
test('wrong recipient, stale life, unrelated drop or different round cannot be credited',()=>{
 for(const change of ['wrong','life','round','id','weapon','late']){
  const {room,giver,receiver,send,report,advance}=observe();
  send('weapon_dropped',giver);
  if(change==='round')room.round={...room.round};
  if(change==='life')receiver.lifeId++;
  if(change==='late')advance(3500);
  send('weapon_picked_up',change==='wrong'?giver:receiver,
   change==='id'?{droppedId:'other'}:change==='weapon'?{weaponId:'smokegrenade'}:{});
  assert.deepEqual(report().map(e=>e.kind),change==='round'?[]:['pass'],change);
 }
});
