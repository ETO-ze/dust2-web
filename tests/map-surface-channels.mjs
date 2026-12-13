import test from 'node:test';
import assert from 'node:assert/strict';
import {mapSurfaceClasses} from '../scripts/maps/load-private-physics.mjs';
import {initPhysics,raycastWorldSurfaces} from '../shared/physics.js';

test('channel filtering preserves source group identity and unknowns stay default',()=>{
  const group=(firstTriangle,triangles,SurfaceProperty)=>({firstTriangle,triangles,extras:{SurfaceProperty}});
  const groups=[group(0,2,'stone'),group(2,3,'wood_panel'),group(5,3,'metal'),group(8,1,'glass'),group(9,3,'unclassified')];
  assert.deepEqual([...mapSurfaceClasses(groups,[1,3,6,8,10],12)],[0,1,2,3,0]);
  assert.throws(()=>mapSurfaceClasses([group(4,3,'wood')],[],5),/range/);
});
test('separate collision buffers read the material belonging to their own triangle',()=>{
  const tri=z=>[-1,-1,z,0,1,z,1,-1,z];
  const options={mapPatches:false,bulletPositions:[...tri(4),...tri(2)],bulletMaterials:new Uint8Array([3,1])};
  initPhysics(tri(1),new Uint8Array([2]),options);
  const hits=raycastWorldSurfaces({x:0,y:0,z:0},{x:0,y:0,z:1},10);
  assert.deepEqual(hits.map(h=>[h.distance,h.material]),[[2,1],[4,3]]);
  assert.throws(()=>initPhysics(tri(1),null,{...options,bulletMaterials:new Uint8Array(1)}),/count mismatch/);
});
