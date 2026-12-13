import test from 'node:test';
import assert from 'node:assert/strict';
import {BUY_LABELS,planTeamBuy,saveGoal} from '../server/bot-economy.js';
import {planRetake} from '../server/private-retake.js';
import {PrivateMapBots} from '../server/private-map-bots.js';
import {snapshotForSide} from '../server/snapshot-view.js';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import model from '../server/data/match-economy.json' with {type:'json'};

const at=(x,z=0)=>({x,y:0,z});
test('new mid-round retention status and buy calls reach only teammates',()=>{
  const snap={players:[{id:'b',team:'T',savingWeapon:true,botBuy:'强起'}]};
  assert.equal(snapshotForSide(snap,'T').players[0].savingWeapon,true);
  assert.deepEqual(snapshotForSide(snap,'CT').players[0],{id:'b',team:'T'});
});
function fixture(){
  const map={spawns:{CT:[at(65)],T:[at(-65)]},sites:{A:at(0),B:at(4,4)}};
  const graph={map,route:(a,b)=>[a,b],guards:()=>[at(12)]};
  const room={mode:'defuse',clock:()=>1e5,privateMap:{meta:map,graph},rules:{plantSeconds:3,defuseKitSeconds:5,defuseSeconds:10},
    bomb:{...at(0),state:'planted',site:'A',explodesAt:120000},round:{phase:'live',phaseEndsAt:105000,number:5},
    players:new Map(),scores:{T:2,CT:2},match:{period:'regulation',roundsPlayed:4,winTarget:13},teamForSide:t=>t,lossLevels:{T:1,CT:1},
    siteAt:p=>Math.abs(p.x)<2?'A':null};
  for(const team of ['CT','T'])for(let i=0;i<5;i++){
    const p={...at(team==='CT'?32:-32),id:team+i,team,lifeId:1,bot:true,alive:true,inventory:{},armor:0,money:2000,botAI:{}};
    room.players.set(p.id,p);
  }
  return room;
}
test('nine-map archive includes observed constrained buys and held-out whole matches',()=>{
  assert.deepEqual(new Set(model.sources.map(f=>f.map)),new Set(PERFORMANCE_MAPS.map(m=>m.id)));
  assert.ok(new Set(model.sources.map(f=>f.match)).size>=10);
  assert.ok(model.validation.buy.correct>model.validation.buy.majorityCorrect);
  assert.ok(model.sources.every(s=>s.rounds>0&&/^https:/.test(s.source)&&/^[a-f0-9]{64}$/.test(s.sha256)));
});
test('two five-player sides with the same cash can make different investments; a rebuild protects next round',()=>{
  const r=fixture();
  assert.equal(planTeamBuy(r,'CT').kind,'force');
  assert.equal(planTeamBuy(r,'T').kind,'eco');
  for(const a of r.players.values()){a.money=3700;}
  assert.equal(planTeamBuy(r,'T').kind,'force');
  r.teamBuys={T:{kind:'eco',round:4}};
  assert.equal(planTeamBuy(r,'T').kind,'half');
  r.scores.CT=12;
  assert.equal(planTeamBuy(r,'T').reason,'last-investment');
  assert.ok(BUY_LABELS.force);
});
test('a disadvantaged CT leaves with a rifle, immediately reconsiders for an arriving kit, refuses to save at match point',()=>{
  const room=fixture(),p=room.players.get('CT0');
  p.inventory.m4a1={ammo:12};
  for(let i=1;i<5;i++)room.players.get('CT'+i).alive=false;
  assert.deepEqual(saveGoal(room,p),at(65));
  const mate=room.players.get('CT1');Object.assign(mate,at(2),{alive:true,defuseKit:true});
  assert.equal(saveGoal(room,p),null);
  mate.alive=false;room.scores.T=12;
  assert.equal(saveGoal(room,p),null);
});
test('T compares timeout income with carried kit and uses the actual carrier and map sites',()=>{
  const room=fixture(),p=room.players.get('T0');
  Object.assign(p,{inventory:{awp:{}},armor:100});
  room.bomb.state='carried';p.hasBomb=true;
  assert.ok(saveGoal(room,p));
  room.round.phaseEndsAt=135000;assert.equal(saveGoal(room,p),null);
  room.round.phaseEndsAt=105000;p.inventory={ssg08:{}};p.armor=0;assert.equal(saveGoal(room,p),null);
  p.inventory={awp:{}};p.hasBomb=false;
  const carrier=room.players.get('T3');Object.assign(carrier,at(.2),{hasBomb:true});
  assert.equal(saveGoal(room,p),null);
});
test('the nine-map controller excludes saving teammates from the retake voice order and respects an active defuse',()=>{
  const room=fixture(),p=room.players.get('CT0');
  p.inventory.ak47={};for(let i=1;i<5;i++)room.players.get('CT'+i).alive=false;
  let state={};const controller={room,state:()=>state};
  assert.ok(PrivateMapBots.prototype.retentionGoal.call(controller,p));
  const assignment=planRetake(room,room.privateMap.graph,null,q=>q===p);
  assert.equal(assignment.defuser,null);
  room.bomb.action='defuse';room.bomb.actorId='CT0';
  assert.equal(PrivateMapBots.prototype.retentionGoal.call(controller,p),null);
});
