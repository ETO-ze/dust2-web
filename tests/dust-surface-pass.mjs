import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSurface} from '../scripts/maps/dust-boundary-check.mjs';
import {flattenMapDocument} from '../client/flat-map-materials.js';
import {applyFlatMaterials} from '../client/flat-map-renderer.js';
import {Scene, Mesh, MeshBasicMaterial, BoxGeometry} from 'three';

test('surface check catches removal of a raised detail without mutating the source',()=>{
  const xyz=new Float32Array([0,0,0,1,0,0,1,1,0,0,1,0,.5,.5,.012]);
  const before=new Uint32Array([0,1,4,1,2,4,2,3,4,3,0,4]);
  const copy=before.slice();
  const after=new Uint32Array([0,1,2,2,3,0]);
  const locks=new Uint8Array(5);
  assert.ok(checkSurface(xyz,before,after,.005,locks)>.005);
  assert.equal(locks[4],1);
  assert.deepEqual(before,copy);
  assert.equal(checkSurface(xyz,before,new Uint32Array(),.005),Infinity);
  assert.ok(checkSurface(xyz,before,before,.005)<1e-6);
});
test('only opted-in opaque geometry carries the new surface class',()=>{
  const mat={extensions:{KHR_materials_unlit:{}},extras:{sandstoneStudy:true}};
  const raw={materials:[mat,{...mat,alphaMode:'MASK'},{...mat,extras:{}}],meshes:[]};
  const flat=flattenMapDocument(structuredClone(raw),{authoredColors:true});
  assert.deepEqual(flat.materials.map(m=>!!m.extras.sandstoneStudy),[true,false,false]);
  assert.ok(flattenMapDocument(raw).materials.every(m=>!m.extras.sandstoneStudy));
});
test('untagged materials and the other eight maps keep their own shader',()=>{
  for (const [id,tag,active] of [['de_dust2',true,true],['de_dust2',false,false],['de_cache',true,false]]){
    const root=new Scene(),input=new MeshBasicMaterial({vertexColors:true});
    input.userData={bakedSurface:true,sandstoneStudy:tag};
    const mesh=new Mesh(new BoxGeometry(),input);
    root.add(mesh);
    applyFlatMaterials(root,null,id);
    assert.equal(mesh.material.customProgramCacheKey()==='sandstone-wall-v2',active);
    mesh.geometry.dispose();mesh.material.dispose();
  }
});
