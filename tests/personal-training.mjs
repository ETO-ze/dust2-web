import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';

import {DuelRange} from '../shared/duel-range.js';
import {matchMouseDelta} from '../shared/cs2-settings.js';
import {sampleTeamTrack} from '../shared/team-timeline.js';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {createPreferenceStore} from '../client/persistence.js';
import {
  imitationProfile, MAX_TRAINING_SESSIONS, readTrainingHistory,
  saveTrainingSession, summarizeTraining, TRAINING_HISTORY_KEY
} from '../shared/training-history.js';
import {teamReviewAssets} from '../scripts/bots/team-review-assets.mjs';

const degree = Math.PI/180;
const close = (a,b,tolerance=1e-8) => assert.ok(Math.abs(a-b)<tolerance, `${a} does not match ${b}`);
const read = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
const targetAt = (x,z) => ({id:1,x,z,start:0,hp:100});
function singleTarget(x,z) {
  const range = new DuelRange({random:()=>0});
  range.covers=[];
  range.targets=[targetAt(x,z)];
  return range;
}
function sampleSession(id,ended,samples) {
  return {id,ended,mode:'mixed',arc:90,seconds:25,shots:3,hits:1,kills:1,heads:1,deaths:0,samples};
}

test('a fixed mouse displacement turns the range by the match angle at every refresh rate',()=>{
  for(const sensitivity of [.2,1,2.35]) {
    for(const hz of [30,60,144]) {
      const range=new DuelRange();
      for(let i=0;i<hz;i++) range.look(matchMouseDelta(150/hz,-20/hz,sensitivity));
      close(range.player.yaw,-150*.022*degree*sensitivity);
      close(range.player.pitch,20*.022*degree*sensitivity);
    }
    const scoped=matchMouseDelta(100,-50,sensitivity,40,.8);
    close(scoped.yaw,-100*.022*degree*sensitivity*40/90*.8);
    close(scoped.pitch,50*.022*degree*sensitivity*40/90*.8);
  }
});

test('peek starts in physical cover and later emerges on both sides of the 90° drill',()=>{
  const range=new DuelRange({arc:90,mode:'peek',random:()=>.25});
  const sectors=new Set();
  for(let wave=0;wave<2;wave++) {
    range.targets=[];
    range.spawn();
    const target=range.targets[0];
    sectors.add(target.sector);
    range.player.yaw=range.cue.yaw;
    range.tick(.01);
    assert.equal(range.sight(target),false);
    assert.equal(range.visibleAngle(target),null);
    assert.equal(range.fire(),false);
    assert.equal(range.samples.length,0);
    for(let step=0;step<28;step++)range.tick(.05);
    assert.ok(range.sight(target));
    assert.ok(range.visibleAngle(target));
    const yaw=Math.atan2(-target.x,-target.z);
    assert.ok(Math.abs(yaw)<=45*degree);
  }
  assert.equal(sectors.size,2);
});

test('contact, first corrective movement, missed first shot and kill use separate game times',()=>{
  const range=singleTarget(2,-12), t=range.targets[0];
  range.time=1;
  range.observeExposure(t);
  const angle=Math.atan2(2,12)/degree;
  close(t.contact.initialAngle,angle);
  range.time=1.18;range.observeExposure(t);
  // Three small forward corrections cross the threshold cumulatively.
  for(const [time,counts] of [[1.19,.6],[1.20,.6],[1.21,.6]]) {
    range.time=time;range.look(matchMouseDelta(counts,0,1));
  }
  range.time=1.28;range.look(matchMouseDelta(100,0,1));
  range.player.vx=2;range.player.vz=1;
  range.time=1.32;
  assert.equal(range.fire(),false);
  assert.equal(range.samples.length,1);
  const s=range.samples[0];
  close(s.firstShotMs,320);close(s.reactionMs,190);close(s.initialAngle,angle);
  close(s.moveAtShot,Math.sqrt(5));
  assert.ok(s.errorDeg>6 && s.errorDeg<angle);
  assert.ok(s.turnSpeed>10);
  assert.equal(range.stats.reactions.length,0);
  range.time=1.5;range.player.yaw=-angle*degree;range.player.vx=range.player.vz=0;
  assert.equal(range.fire(),true);
  assert.equal(range.stats.kills,1);
  close(range.stats.reactions[0],500);
  assert.equal(range.samples.length,1);
});

test('offscreen, hidden and automatic-fire frames do not manufacture human reactions',()=>{
  const r=singleTarget(0,10), target=r.targets[0];
  r.time=2; r.observeExposure(target);r.fire();
  assert.equal(r.samples.length,0);
  target.z=-10;target.x=3;
  r.time=2.2;r.observeExposure(target);
  r.time=2.35;r.fire(false);
  assert.equal(r.samples.length,0);
  r.time=2.4;r.observeExposure(target);
  r.time=2.5;r.fire();
  assert.equal(r.samples.length,1);
  assert.equal(r.samples[0].reactionMs,null);
  assert.equal(r.samples[0].turnSpeed,null);
  close(r.samples[0].firstShotMs,300);
});

test('history deduplicates sessions across reopen, uses genuine movement and retains bounded samples',()=>{
  const cached=new Map();
  const storage={getItem:key=>cached.get(key)??null,setItem:(key,value)=>cached.set(key,value)};
  const open=()=>createPreferenceStore(storage);
  const shot={firstShotMs:390,reactionMs:205,initialAngle:12,errorDeg:3,turnSpeed:99,moveAtShot:3.1,aimBias:.2,pitchBias:-.15};
  const add=(id,ended,samples)=>saveTrainingSession(open(),sampleSession(id,ended,samples));
  add('a',1,[shot,shot]);add('a',3,[shot]);
  let sessions=readTrainingHistory(open());
  assert.equal(sessions.length,1);
  assert.equal(imitationProfile(summarizeTraining(sessions)),null);
  add('b',2,[{...shot,reactionMs:235}]);
  sessions=readTrainingHistory(open());
  const summary=summarizeTraining(sessions),profile=imitationProfile(summary);
  assert.equal(summary.encounters,3);close(profile.delay,.205);close(profile.firstShot,.390);
  close(profile.turn,99*degree);close(profile.yawBias,.2*degree);close(profile.moveAtShot,3.1);
  const onlyShots=[sampleSession('x',1,Array.from({length:5},()=>({firstShotMs:200})))];
  assert.equal(imitationProfile(summarizeTraining(onlyShots)),null);
  for(let i=0;i<MAX_TRAINING_SESSIONS;i++)add('extra'+i,100+i,[]);
  add('latest',1000,[...Array(100).fill(shot),{firstShotMs:Infinity}]);
  sessions=readTrainingHistory(open());
  assert.equal(sessions.length,MAX_TRAINING_SESSIONS);
  assert.equal(sessions.at(-1).samples.length,80);
  assert.equal(sessions.some(s=>s.id==='a'),false);
  cached.set(TRAINING_HISTORY_KEY,'bad JSON');
  assert.deepEqual(readTrainingHistory(open()),sessions);
});

test('five-player replay takes the short turn through 180°, holds only fresh samples and ends at death',()=>{
  const track=[[.5,0,5,0,179,2,100,0,20],[.75,2,5,0,-179,4,70,1,22],[2,12,3,1,90,0,70,1,31]];
  assert.equal(sampleTeamTrack(track,.49),null);
  const mid=sampleTeamTrack(track,.625);
  close(mid.yaw/degree,180);close(mid.pitch/degree,3);close(mid.x,1);
  assert.equal(sampleTeamTrack(track,.82).x,2);
  assert.equal(sampleTeamTrack(track,1.25),null);
  assert.equal(sampleTeamTrack(track,2).node,31);
  assert.equal(sampleTeamTrack(track,2.28),null);
});

test('each registered map has eight complete five-player rounds from its own recorded match and tick grid',()=>{
  const evidence=read('../server/data/vitality-plays.json').maps;
  for(const {id} of PERFORMANCE_MAPS) {
    const book=read('../server/data/team-rounds/'+id+'.json');
    assert.equal(book.map,id);assert.ok(book.eligible>=8);
    assert.match(book.nav,/^[a-f0-9]{64}$/);assert.match(book.source,/^[a-f0-9]{64}$/);
    const rosters=['ZywOo','apEX','flameZ','mezii',id==='de_vertigo'?'Spinx':'ropz'].sort();
    const seen=new Set();
    for(const side of ['CT','T'])assert.equal(book.rounds.filter(r=>r.side===side).length,4);
    for(const r of book.rounds) {
      assert.ok(evidence[id].sources.some(s=>s.sha256===r.sha256 && s.source===r.source));
      assert.ok(!seen.has(r.sha256+':'+r.number));seen.add(r.sha256+':'+r.number);
      assert.notEqual(r.number%5,0);
      assert.deepEqual(Object.keys(r.tracks).sort(),rosters);
      for(const t of Object.values(r.tracks)) {
        assert.ok(t.length>=2);
        for(let i=0;i<t.length;i++) {
          const f=t[i];
          assert.ok(f[0]>=0 && f[0]<=r.duration+.01,`${id} ${r.source} round ${r.number} past round end`);
          assert.ok(!i || f[0]>t[i-1][0]);
          assert.ok(f.slice(0,7).every(Number.isFinite));
          assert.ok(f[6]>0);
        }
      }
      for(const [i,e] of r.events.entries()) {
        assert.ok(e[0]>=0 && e[0]<=r.duration+.01);
        assert.ok(!i || e[0]>=r.events[i-1][0]);
        if(e[1]!=='plant')assert.ok(rosters.includes(e[2]));
        const tick=e[0]*r.tickRate;
        assert.ok(Math.abs(Math.round(tick)-tick)<.033);
      }
    }
  }
});

test('web review ships only historical frames and the Brotli variant contains identical rounds',()=>{
  const files = new Map();
  teamReviewAssets().generateBundle.call({emitFile:({fileName,source})=>files.set(fileName,source)});
  for(const {id} of PERFORMANCE_MAPS) {
    const path='assets/training-rounds/'+id+'.json', raw=files.get(path);
    assert.equal(brotliDecompressSync(files.get(path+'.br')).toString(),raw);
    const data=JSON.parse(raw);
    assert.equal(data.map,id);assert.equal(data.rounds.length,8);
    for(const round of data.rounds) {
      for(const key of ['nav','styles','lineups','trades'])assert.equal(Object.hasOwn(round,key),false);
      const tracks=Object.values(round.tracks);
      assert.equal(tracks.length,5);
      for(const t of tracks)assert.ok(t.every(f=>f.length===8));
    }
  }
});
