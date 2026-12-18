import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync,brotliDecompressSync} from 'node:zlib';
import {loadPrivatePhysics} from '../scripts/maps/load-private-physics.mjs';
import {verifyRevision,revisedMaps} from '../scripts/maps/repair/install-passages.mjs';
import {decodePrivateMapCollision} from '../shared/private-map-collision.js';
import {createPlayerState,initPhysics,stepPlayer,isHullClear} from '../shared/physics.js';
import {PrivateMapBreakables} from '../shared/private-map-breakables.js';
import {privateEntities} from '../shared/private-map-entities.js';

const read=p=>JSON.parse(fs.readFileSync(p));
const sha=buf=>createHash('sha256').update(buf).digest('hex');
const revision=id=>read(new URL('../scripts/maps/repair/policies/'+id+'.json',import.meta.url));
const root=process.env.DUSTII_PASSAGE_MAPS;
test('collision revisions keep existing exclusions and are tied to original geometry and entities',()=>{
  for(const id of revisedMaps){
    const current=revision(id);
    verifyRevision(id,current,current);
    const old={...current,excludedGroups:[],nativePlayerExclusions:undefined};
    verifyRevision(id,old,current);
    for(const key of ['map','physicsSha256','sourceSha256','maskSha256','groupsSha256','entitiesSha256']){
      assert.throws(()=>verifyRevision(id,{...old,[key]:'changed'},current));
    }
    assert.throws(()=>verifyRevision(id,{...old,excludedGroups:[{firstTriangle:-1}]},current));
    assert.throws(()=>verifyRevision(id,old,{...current,excludedTriangles:0}));
  }
  const train=revision('de_train');
  const leaves=train.nativePlayerExclusions.groups.find(g=>g.surfaceProperty==='foliage');
  assert.ok(leaves.interactExclude.includes('player')&&leaves.firstTriangle===0&&leaves.triangles>20110);
  assert.throws(()=>verifyRevision('de_train',train,{...train,nativePlayerExclusions:undefined}));
  const rows=revision('de_inferno').excludedGroups;
  for(const [id,reason] of [['13779','inactive-layout-prop'],['13780','non-solid-prop'],
    ['13781','non-solid-prop'],['13782','non-solid-prop']]){
    assert.ok(rows.some(p=>p.reason===reason&&p.sourceEntities.some(e=>e.id===id)));
  }
});

// Only starts and movement commands are prescribed. No snapping, step
// exemptions, teleporting, jumping, broken props or free-flight cameras.
const courses={
  de_train:{
    y:-5.37,
    lanes:[[-13.8,-1.32,[-12.1,-11.78,-11.45,-11.1,-10.8,-10.4,-10,-9.8]]],
    walls:[[-12.61,-9,-6.44],[-5.1,-12,-7.5]]
  },
  de_inferno:{
    y:4.16,
    lanes:[[-41.96,-36.3,[58.95,59.1,59.35,59.56,59.75]],[-41.96,-33.7,[45.45,45.78,46.18,46.52,46.94]]],
    walls:[[58.35,-42,-40.38],[60.31,-42,-40.38],[44.64,-42,-40.32],[47.65,-42,-40.38]]
  }
};
function traverse(x,y,z,target,hz,mode){
  const dt=1/hz,forward=Math.sign(target-z);
  const p=createPlayerState({x,y,z,yaw:forward>0?Math.PI:0});
  const input={yaw:p.yaw,walk:mode==='walk',crouch:mode==='crouch'};
  for(let i=0;i<hz;i++)stepPlayer(p,input,dt);
  assert.ok(p.grounded && Math.abs(p.y-y)<.24 && Math.abs(p.x-x)<.02 && Math.abs(p.z-z)<.02,
    'bad starting point '+JSON.stringify({x,y,z,p}));
  const speed=input.crouch?2.15:input.walk?2.7:6;
  const limit=hz*(Math.abs(target-z)/speed+.55);
  for(let tick=0;tick<limit && forward*(target-p.z)>.03;tick++){
    stepPlayer(p,{...input,forward:1},dt);
    assert.ok(!p.outOfWorld && !p.ladderId && Math.abs(p.y-y)<.35);
  }
  return p;
}

for(const id of revisedMaps)test('sealed '+id+' policy, client prediction and live player lanes',
  {skip:!root,timeout:120000},async t=>{
    const dir=join(root,id),cp=join(dir,'compiled');
    const audit=read(join(dir,'navigation-audit.json'));
    const ready=read(join(dir,'READY.json'));
    const cat=read(join(root,'catalog.json')).maps.find(m=>m.id===id);
    const file=join(dir,'entity-collision-policy.json');
    const data=fs.readFileSync(file);
    assert.deepEqual(JSON.parse(data),revision(id));
    assert.equal(sha(data),audit.policySha256);
    assert.equal(ready.gameplayHashes['entity-collision-policy.json'],audit.policySha256);
    assert.deepEqual(ready.gameplayHashes,cat.gameplayHashes);
    assert.ok(audit.standaloneEdgesTested>0 && audit.spawnSiteRoutesPassed && audit.routes.every(r=>r.passed));
    for(const [suffix,decode] of [['.gz',gunzipSync],['.br',brotliDecompressSync]]){
      if(fs.existsSync(file+suffix))assert.deepEqual(decode(fs.readFileSync(file+suffix)),data);
    }
    if(!courses[id])return;
    const map=read(join(cp,'map.json'));
    const server=loadPrivatePhysics(dir);
    const client=await decodePrivateMapCollision({bytes:fs.readFileSync(join(cp,'physics.f32')),
      maskBytes:fs.readFileSync(join(cp,'physics-mask.u8')),map,expected:audit,
      groupsText:fs.readFileSync(join(cp,'physics-groups.json'),'utf8'),policyText:data.toString('utf8')});
    assert.ok(Buffer.from(server.positions.buffer).equals(Buffer.from(client.positionsByChannel[1].buffer)));
    assert.ok(Buffer.from(server.sourceTriangles.buffer).equals(Buffer.from(client.sourceTrianglesByChannel[1].buffer)));
    const objects=new PrivateMapBreakables(privateEntities(id)?.objects||[],{1:server.sourceTriangles});
    initPhysics(server.positions,null,{mapPatches:false,map,copyPositions:false,airMovement:'source',
      triangleEnabled:(channel,index)=>objects.triangleEnabled(channel,index),collisionKey:()=>objects.collisionKey()});
    const {y,lanes,walls}=courses[id];
    let paths=0;
    for(const hz of [30,60,128])for(const mode of ['run','walk','crouch']){
      for(const [a,b,points] of lanes)for(const x of points)for(const [z,end] of [[a,b],[b,a]]){
        const p=traverse(x,y,z,end,hz,mode);
        assert.ok(Math.abs(p.z-end)<.22 && Math.abs(p.x-x)<.09 && isHullClear({...p,y:p.y+.004},p.height),
          JSON.stringify({x,z,end,hz,mode,p}));
        paths++;
      }
    }
    for(const [x,z,stop] of walls){
      const p=traverse(x,y,z,stop+1,30,'run');
      assert.ok(p.z<=stop,'Passed through solid cover '+JSON.stringify({x,z,stop,p}));
    }
    t.diagnostic(paths+' lane traversals and '+walls.length+' adjacent cover checks');
});
