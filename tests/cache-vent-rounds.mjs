import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const folder=process.env.DUSTII_LAYOUT_MAP_ROOT && path.join(process.env.DUSTII_LAYOUT_MAP_ROOT,'de_cache');
test('both original Cache vent covers and all three collision channels in a map-local worker',{skip:!folder||!existsSync(path.join(folder,'flat-breakables.json'))},()=>{
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('private-map-breakables-real.mjs',import.meta.url))],{
    encoding:'utf8',env:{...process.env,NODE_TEST_CONTEXT:'',DUSTII_BREAKABLE_FIXTURE:folder}});
  assert.equal(result.status,0,result.stdout+result.stderr);
});
