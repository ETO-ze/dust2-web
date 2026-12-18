// Offline rig check. Run separately from the asset-free protocol tests.
// Pixel decoding is checked independently when validating the release.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Vector3,Box3} from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {AGENT_ASSETS as bodies} from '../../shared/agent-assets.js';
import {AGENT_ARM_ASSETS as arms} from '../../shared/agent-arm-assets.js';
import {GLOVES,DEFAULT_GLOVE} from '../../shared/gloves.js';
import {gameGLTFLoader} from '../../client/gltf-loader.js';
import {preloadRoomSkins} from '../../client/room-skin-preload.js';
import {loadGlove,syncGloves} from '../../client/glove-assets.js';

const root=new URL('../../public/',import.meta.url);
globalThis.document={baseURI:root.href};
globalThis.self=globalThis;
globalThis.createImageBitmap=async blob=>{
  assert.ok(blob.size>0);
  return {width:2,height:2,close(){}};
};
const loader=gameGLTFLoader();
async function verified(url,sha){
  const raw=await readFile(url);
  assert.equal(createHash('sha256').update(raw).digest('hex'),sha,url.href);
  return new Response(raw);
}
function meshes(root){
  const all=[];
  root.traverse(o=>{if(o.isSkinnedMesh)all.push(o);});
  return all;
}
function extents(list){
  const box=new Box3(),v=new Vector3();
  for(const mesh of list){
    mesh.skeleton.update();
    for(let i=0;i<mesh.geometry.attributes.position.count;i++)
      box.expandByPoint(mesh.localToWorld(mesh.getVertexPosition(i,v)));
  }
  return box;
}
const difference=(a,b)=>a.distanceTo(b);
const extent=box=>box.getSize(new Vector3());
const center=box=>box.getCenter(new Vector3());
for(const g of GLOVES){
  await preloadRoomSkins([],{resources:[g],saved:async()=>false,fetchAsset:(url,f)=>verified(url,f.sha256)});
  const asset=await loadGlove(g.id);
  for(const pair of Object.values(asset)){
    assert.deepEqual(pair.map(hand=>hand.material.userData.side).sort(),['left','right']);
    for(const hand of pair)assert.equal(hand.skeleton.bones.length,52);
  }
}
let combinations=0;
for(const [mode,items] of Object.entries({view:arms,world:bodies})){
  for(const [actor,item] of Object.entries(items)){
    const data=await verified(new URL(item.model,root),item.sha256);
    const scene=clone((await loader.parseAsync(await data.arrayBuffer(),'')).scene);
    const originals=meshes(scene);
    const base=originals.filter(o=>mode==='world'?/^glove_/.test(o.material.name):o.material.userData.paintkit===10038);
    assert.equal(base.length,mode==='world'?1:2,actor);
    const joints=new Set(base[0].skeleton.bones);
    scene.updateMatrixWorld(true);
    const rest=extents(base);
    for(const g of GLOVES){
      const context=actor+' '+mode+' '+g.id;
      syncGloves(scene,mode,g.id);
      const before=meshes(scene);
      syncGloves(scene,mode,g.id);
      const current=meshes(scene);
      assert.ok(current.length===before.length&&current.every((o,i)=>o===before[i]),'unstable bind '+context);
      const changed=mode==='world'||g.id!==DEFAULT_GLOVE;
      assert.ok(base.every(o=>o.visible!==changed),context);
      const pair=current.filter(o=>o.visible&&o.material.userData.paintkit===g.paintkit);
      assert.equal(pair.length,2,context);
      assert.equal(current.length,originals.length+(changed?2:0),context);
      assert.ok(pair.every(h=>h.skeleton.bones.every(b=>joints.has(b))),context);
      scene.updateMatrixWorld(true);
      const bounds=extents(pair);
      const scale=extent(rest).length();
      assert.ok(difference(center(bounds),center(rest))<scale*.06,context);
      assert.ok(difference(extent(bounds),extent(rest))<scale*.12,context);
      combinations++;
    }
    syncGloves(scene,mode,'missing');
    const visible=meshes(scene).filter(o=>o.visible&&o.material.userData.paintkit===10038);
    assert.equal(visible.length,2);
    if(mode==='view')assert.equal(meshes(scene).length,originals.length);
  }
}
console.log(JSON.stringify({models:GLOVES.length,actors:Object.keys(bodies).length,combinations}));
