import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {recordedDuelStyle,replayTrigger} from '../server/replay-policy.js';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';

const gun={id:'ak47',slot:1,automatic:true};
const quant=value=>[value,value,value];
const cell=(v,n=30)=>({bursts:quant(v),moving:quant(v*.1),counts:{bursts:n,moving:n},n});
const baseline={samples:60,bursts:quant(3),pauses:quant(240),moving:quant(.6)};
function state(){
 const gunplay={team:{'rifle/near':cell(8),'rifle/far':cell(1),'rifle/near/up':cell(2)},players:{},validation:{}};
 return {filmStyle:{weapons:{rifle:baseline}},film:{name:'ropz',book:{gunplay}}};
}

test('the same bot and gun choose different bursts by its visible opponents range and height',()=>{
 const s=state();
 const near=recordedDuelStyle(s,gun,5,0),far=recordedDuelStyle(s,gun,26,0),up=recordedDuelStyle(s,gun,5,3);
 assert.ok(near.bursts[1]>5&&far.bursts[1]<2);
 assert.ok(up.bursts[1]<near.bursts[1]&&up.moving[1]<near.moving[1]);
 assert.deepEqual(up.pauses,baseline.pauses);
 assert.equal(recordedDuelStyle(s,gun,6,4),up);
 assert.equal(recordedDuelStyle(s,gun,null,0),baseline);
 assert.equal(recordedDuelStyle(s,{id:'nova',slot:1},4,0),null);
 const policy={bursts:{rifle:{q:quant(3)}}};
 for(const [distance,expected] of [[5,6],[30,2]]){
  const bot=state();assert.equal(replayTrigger(policy,bot,gun,'visible-in-game',100,()=>.5,distance,0),true);
  assert.equal(bot.burst.left,expected);
 }
});

test('low counts and an adverse validation result fall back without removing independent movement evidence',()=>{
 const s=state();s.film.book.gunplay.team['rifle/near']=cell(8,4);
 assert.deepEqual(recordedDuelStyle(s,gun,6).bursts,baseline.bursts);
 const other=state();other.film.book.gunplay.validation={rifle:{n:16,conditionedMae:2.4,baselineMae:1.8}};
 const fitted=recordedDuelStyle(other,gun,6);
 assert.deepEqual(fitted.bursts,baseline.bursts);assert.ok(fitted.moving[1]>.6);
 const fallback={bursts:{rifle:{q:quant(3)}},burstRanges:{'rifle/near':{q:quant(7),samples:100}}};
 assert(replayTrigger(fallback,other,gun,44,0,()=>.5,6));assert.equal(other.burst.left,6);
});

test('nine map books retain source-linked gunfight samples and only in-round tracks',()=>{
 for(const {id} of PERFORMANCE_MAPS){
  const b=JSON.parse(readFileSync(new URL('../server/data/team-rounds/'+id+'.json',import.meta.url)));
  assert.ok(b.gunplay.train>0&&b.gunplay.holdout>0);
  assert.equal(Object.values(b.gunplay.sources).reduce((n,r)=>n+r.train,0),b.gunplay.train);
  for(const c of b.rounds){
   assert.ok(c.number%5&&c.url.startsWith('https://'));
   for(const track of Object.values(c.tracks)){
    assert.ok(track[0][0]>=0&&track.at(-1)[0]<=c.duration);
   }
  }
 }
});
