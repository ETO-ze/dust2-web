import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {BoxGeometry} from 'three';
import {WalkClock,walkMemoryReason,privatePlayerPositions} from '../scripts/maps/walkthrough.js';
import {initPhysics,createPlayerState,stepPlayer} from '../shared/physics.js';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

test('private walking uses the same distance, jump and landing at 30/60/90/120 rendered frames',()=>{
 const box=new BoxGeometry(100,1,100).toNonIndexed();box.translate(0,-.5,0);
 initPhysics(box.attributes.position.array,null,{mapPatches:false});box.dispose();
 const results=[30,60,90,120].map(fps=>{
  const clock=new WalkClock(),p=createPlayerState();let ticks=0,maxHeight=0;
  stepPlayer(p,{},1/30);
  for(let i=0;i<=fps*3;i++)clock.advance(i*1000/fps,dt=>{
   stepPlayer(p,{forward:1,jump:ticks===10,jumpId:ticks>=10?1:0},dt);
   maxHeight=Math.max(maxHeight,p.y);ticks++;
  });
  return{p,ticks,maxHeight};
 });
 for(const result of results){
  assert.equal(result.ticks,90);assert.deepEqual(result.p,results[0].p);
  assert(result.maxHeight>1.2);assert(result.p.grounded);assert(result.p.z< -15);
 }
});

test('focus reset does not simulate background time and a slow frame has bounded physical work',()=>{
 const clock=new WalkClock();let count=0;
 clock.advance(0,()=>count++);clock.advance(1000,()=>count++);assert(count<=4);
 clock.reset();count=0;clock.advance(300000,()=>count++);assert.equal(count,0);
 clock.advance(300000+1000/30,()=>count++);assert.equal(count,1);
});

test('large maps fail with a clear memory reason rather than unbounded browser allocation',()=>{
 assert.equal(walkMemoryReason(10*1024*1024,{deviceMemory:4,remainingHeap:1e9}),null);
 assert.match(walkMemoryReason(98*1024*1024,{deviceMemory:4}),/内存/);
 assert.match(walkMemoryReason(60*1024*1024,{remainingHeap:1e8}),/内存/);
 assert.match(walkMemoryReason(129*1024*1024),/大小/);
});

test('browser physics keeps player geometry and applies only hash-bound declared brush state',async()=>{
 const values=new Float32Array([0,0,0,1,0,0,0,0,1, 1,0,0,2,0,0,1,0,1, 2,0,0,3,0,0,2,0,1]);
 const bytes=values.buffer,maskBytes=new Uint8Array([7,7,6]).buffer;
 const groupsText=JSON.stringify([{name:'func_brush',source:'map_physics.gltf',firstTriangle:1,triangles:1}]);
 const map={id:'de_dust2',sourceSha256:'source',physics:{triangles:3}};
 const policy={map:map.id,sourceSha256:map.sourceSha256,physicsSha256:sha(new Uint8Array(bytes)),maskSha256:sha(new Uint8Array(maskBytes)),groupsSha256:sha(groupsText),excludedGroups:[{firstTriangle:1,triangles:1,solid:false,resolved:true,reason:'initially-disabled',sourceEntities:[{solidity:0,startdisabled:true}]}]};
 const run=()=>privatePlayerPositions({bytes,maskBytes,groupsText,policyText:JSON.stringify(policy),map});
 assert.deepEqual(await run(),values.slice(0,9));assert.deepEqual([...new Uint8Array(maskBytes)],[7,7,6]);
 policy.physicsSha256='stale';await assert.rejects(run,/不一致/);
 policy.physicsSha256=sha(new Uint8Array(bytes));policy.excludedGroups[0].firstTriangle=0;await assert.rejects(run,/未匹配/);
 policy.excludedGroups[0].firstTriangle=1;policy.excludedGroups[0].sourceEntities[0].startdisabled=false;await assert.rejects(run,/实体状态/);
});
