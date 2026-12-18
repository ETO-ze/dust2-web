import test from 'node:test';
import assert from 'node:assert/strict';
import {GameRoom} from '../server/game.js';
import {snapshotForSide} from '../server/snapshot-view.js';
import {MAP} from '../shared/map-data.js';

function fixture(){
 let time=40000;
 const room=new GameRoom('PASSIT',{mode:'defuse',bots:9,clock:()=>time});
 const player=room.addHuman({},{name:'Pat',team:'T'});
 const allies=[...room.players.values()].filter(p=>p.bot&&p.team===player.team);
 Object.assign(room.round,{phase:'freeze',phaseEndsAt:time+5000,buyEndsAt:time+15000});
 Object.assign(player,MAP.spawns.T[0],{grounded:true,vx:0,vz:0,hasBomb:false});
 const [donor]=allies;
 for(const [i,q] of allies.entries()){
  Object.assign(q,{x:player.x+3+i*.3,y:player.y,z:player.z,hasBomb:false,grounded:true,vx:0,vz:0,inventory:{knife:{}}});
  Object.assign(q.botAI,{engaging:false,utility:null,peek:null});
 }
 donor.inventory.flashbang={ammo:1,reserve:0};
 room.visibleToBot=()=>true;
 const toggle=(enabled=true,p=player)=>room.teamRelay.select(p.id,{enabled,lifeId:p.lifeId,round:room.round.number});
 const advance=ms=>{time+=ms;room.teamRelay.update();};
 return {room,player,donor,allies,toggle,advance,clock:()=>time};
}

test('human opts in for a single round and life, only the correct side sees the role',()=>{
 const {room,player,donor,toggle,advance}=fixture();
 assert.equal(toggle('yes').ok,false);
 assert.equal(toggle(true,donor).ok,false);
 assert.equal(toggle().ok,true);
 const frame=room.snapshot({drainEvents:false});
 assert.equal(snapshotForSide(frame,'T').utilityRelay.playerId,player.id);
 const other=snapshotForSide(frame,'CT');
 assert.equal(other.relayBySide,undefined);
 assert.notEqual(other.utilityRelay?.playerId,player.id);
 assert.ok(!other.events.some(e=>e.type==='chat'&&e.playerId===player.id));
 advance(900);assert.equal(toggle(false).ok,true);
 assert.equal(room.teamRelay.active('T'),null);
 advance(900);assert.ok(toggle().ok);
 player.lifeId++;
 assert.equal(room.teamRelay.active('T'),null);
 advance(1500);assert.ok(toggle().ok);
 room.round={...room.round,number:room.round.number+1};
 assert.equal(room.teamRelay.active('T'),null);
});

test('an actual final release requests a real spare, while G, a partial stack and stale requests do not',()=>{
 const {room,player,donor,toggle,advance,clock}=fixture();
 assert.ok(toggle().ok);
 room.round.phase='live';
 const give=n=>{player.inventory.flashbang={ammo:n,reserve:0};player.weapon='flashbang';player.slot=4;};
 const release=()=>{
  player.inputAt=clock();player.nextShotAt=0;
  player.grenadeState={weapon:'flashbang',readyAt:0,mode:'full',releaseInput:{yaw:0,pitch:0}};
  room.stepGrenade(player);
 };
 give(1);const manual=room.dropUtility(player,'flashbang');assert.ok(manual.ok);
 advance(350);assert.equal(donor.inventory.flashbang.ammo,1);
 assert.ok(room.droppedWeapons.take(manual.id));
 give(2);release();advance(500);
 assert.equal(player.inventory.flashbang.ammo,1);
 assert.equal(donor.inventory.flashbang.ammo,1);
 give(1);release();advance(500);
 const drop=room.droppedWeapons.items.find(i=>i.intendedFor===player.id);
 assert.equal(drop?.ownerId,donor.id);
 assert.equal(donor.inventory.flashbang,undefined);
 assert.equal(player.inventory.flashbang,undefined);
 assert.ok(drop.vy>0);
 for(let i=0;i<55&&!player.inventory.flashbang;i++){
  advance(1000/60);room.droppedWeapons.tick(1/60);room.pickupWeapon(player,true);
 }
 assert.equal(player.inventory.flashbang.ammo,1);
 assert.ok(!room.droppedWeapons.items.some(d=>d.id===drop.id));
 donor.inventory.flashbang={ammo:1};give(1);release();advance(500);
 assert.equal(donor.inventory.flashbang.ammo,1);
});

test('the role never takes from other people, occupied bots, stock behind walls or expired lives',()=>{
 for(const reason of ['controller','engaging','obstructed','full','cancelled','expired','changed-team','human','ladder','objective','other-utility']){
  const {room,player,donor,toggle,advance}=fixture();
  assert.ok(toggle().ok);
  room.round.phase='live';
  room.teamRelay.afterUse(player,'flashbang');
  if(reason==='controller')donor.controllerId='taking over';
  if(reason==='engaging')donor.botAI.engaging=true;
  if(reason==='obstructed')room.visibleToBot=()=>false;
  if(reason==='full')player.inventory.flashbang={ammo:2};
  if(reason==='cancelled')player.alive=false;
  if(reason==='changed-team')player.team='CT';
  if(reason==='human')donor.bot=false;
  if(reason==='ladder')donor.ladderId=44;
  if(reason==='objective')donor.objectiveLocked=true;
  if(reason==='other-utility')donor.botAI.utility={phase:'approach'};
  advance(reason==='expired'?4500:500);
  assert.equal(donor.inventory.flashbang.ammo,1,reason);
 }
});

test('the shop offers a private opt-in only on compatible rooms and never on takeover',async()=>{
 const {relayButton}=await import('../client/shop-relay.js');
 const state={player:{id:'p',lifeId:13,alive:true,buyAllowed:true},mode:'defuse',round:{number:2}};
 assert.equal(relayButton(state,false),null);
 assert.equal(relayButton({...state,mode:'deathmatch'},true),null);
 assert.equal(relayButton({...state,player:{...state.player,bot:true}},true),null);
 assert.deepEqual(relayButton(state,true).message,{type:'setUtilityRelay',lifeId:13,round:2,enabled:true});
 const closed={...state,player:{...state.player,buyAllowed:false}};
 assert.equal(relayButton(closed,true).message,null);
 assert.equal(relayButton({...closed,relay:{playerId:'p'}},true).message.enabled,false);
 const taken=relayButton({...state,relay:{playerId:'q',name:'Ally'}},true);
 assert.equal(taken.message,null);assert.match(taken.hint,/Ally/);
});
