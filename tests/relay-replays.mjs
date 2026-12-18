import assert from 'node:assert/strict';
import test from 'node:test';
import {checkReplays} from '../scripts/bots/check-replays.mjs';

function fixture(){
  const options={seconds:60,difficulty:'normal',classic:false,hz:30,vision:'synchronous',
    players:'1 passive human, 9 bots',seeds:[9,11],cases:['full']};
  const id='de_test',signature='7'.repeat(64);
  const events=[
    {ms:-6000,actor:'T1',item:'flashbang',kind:'pass',to:'T2',number:1},
    {ms:-5200,actor:'T2',item:'flashbang',kind:'catch',number:1},
    {ms:5000,actor:'T2',item:'flashbang',kind:'use',reason:'support-entry'}
  ];
  const rows=options.seeds.map(seed=>({seed,scenario:'full',timeline:structuredClone(events),
    liveSeconds:51,result:{throws:1,passes:1,catches:1,routeFailures:2}}));
  const replays=rows.map(row=>({map:id,mode:row.scenario,panel:'standard',seed:row.seed,
    seconds:row.liveSeconds,events:structuredClone(row.timeline),routeFailures:2}));
  const report={mapSignatures:{[id]:signature},panels:[{id:'base',group:'standard',options,rows:2}],replays};
  return {report,run:{options:structuredClone(options),maps:[{id,signature,rows}]}};
}

test('a replay check accepts a complete panel and an explicitly requested subset',()=>{
  const {report,run}=fixture();
  assert.deepEqual(checkReplays(report,[run],true),{checked:2,available:2,passes:2,catches:2,uses:2,routeFailures:4});
  run.maps[0].rows.pop();run.options.seeds.pop();
  assert.equal(checkReplays(report,[run]).checked,1);
  assert.throws(()=>checkReplays(report,[run],true),/incomplete/i);
  assert.throws(()=>checkReplays(report,[run,run]),/duplicate/i);
});

test('unknown combinations, changed rules, stale maps and missing rows are rejected',()=>{
  for(const edit of [
    r=>r.options.classic=true,r=>r.options.hz=20,r=>r.options.seconds=45,
    r=>r.options.difficulty='easy',r=>r.maps[0].signature='1'.repeat(64),
    r=>r.maps[0].rows.pop(),r=>r.options.seeds.push(42),
    r=>r.maps[0].rows[0].scenario='opening',r=>r.maps=[],
    r=>r.maps[0].rows[1].seed=9,r=>r.options.seeds=[9,9]
  ]){
    const {report,run}=fixture();
    edit(run);
    assert.throws(()=>checkReplays(report,[run]));
  }
});

test('a mismatch reports the affected seat timeline, not CPU timing or machine speed',()=>{
  for(const edit of [
    row=>row.timeline[2].ms++,row=>row.timeline[0].to='T4',row=>row.timeline[2].reason='unknown',
    row=>row.result.catches++,row=>row.result.routeFailures--,row=>row.liveSeconds++,
    row=>delete row.timeline
  ]){
    const {report,run}=fixture();
    edit(run.maps[0].rows[0]);
    assert.throws(()=>checkReplays(report,[run]),/de_test.*9.*full/);
  }
  const {report,run}=fixture();
  run.maps[0].rows[0].cpuMs={p95:500};
  assert.equal(checkReplays(report,[run]).checked,2);
});
