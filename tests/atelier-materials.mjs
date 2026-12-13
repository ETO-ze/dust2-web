import {strict as assert} from 'node:assert';
import test from 'node:test';
import * as THREE from 'three';
import {verifyAtelier, loadAtelier} from '../client/atelier-materials.js';
import {flattenMapDocument} from '../client/flat-map-materials.js';
import {applyFlatMaterials} from '../client/flat-map-renderer.js';

const id='de_train';
function sample() {
  const layer={kind:'clinker',tags:[91],chip:'be8456',stain:'b9b4ab',period:[1.6,2.1],mix:.34,worn:.29};
  return {
    buffers:[{byteLength:256}],
    bufferViews:[0,64,128,192].map(byteOffset=>({buffer:0,byteOffset,byteLength:64})),
    extras:{atelier:{id,version:1,side:384,resolution:1024,dimensions:[201,42,211],
      origin:[2,0,-1],lower:[-46,-6,-45],slope:[.53,-.48],pitch:.41,extent:90,
      layers:[layer],tileView:1,sunView:2,ambientView:3}}
  };
}

test('verified appearance travels with one scene and refuses mismatched or malformed metadata',()=>{
  const doc=sample();
  assert.equal(verifyAtelier(doc,id),doc.extras.atelier);
  assert.throws(()=>verifyAtelier(doc,'de_dust2'));
  for (const change of [
    (a,d)=>{d.buffers[0].byteLength--;},
    (a,d)=>{d.bufferViews[0].byteLength=128;},
    (a,d)=>{d.bufferViews[2].byteOffset=68;},
    a=>{a.tileView=a.ambientView;},
    a=>{a.slope[0]=NaN;},
    a=>{a.dimensions.fill(256);},
    a=>{a.layers.push(a.layers[0]);},
    a=>{a.layers[0].tags.push(254);},
    a=>{a.layers[0].period[1]=0;},
    a=>{a.layers[0].chip='zzzzzz';},
  ]) {
    const bad=sample();
    change(bad.extras.atelier,bad);
    assert.throws(()=>verifyAtelier(bad,id),/版本/);
  }
});

test('legacy scenes, aborted loads and truncated buffers never allocate a texture',async()=>{
  const parser={json:{}};
  assert.equal(await loadAtelier({parser},id),null);
  parser.json=sample();
  parser.getDependency=()=>new ArrayBuffer(21);
  await assert.rejects(loadAtelier({parser},id),/长度/);
  await assert.rejects(loadAtelier({parser},id,{signal:AbortSignal.abort()}),{name:'AbortError'});
});

test('opaque finish variants retain reserved depth offsets, rail cutouts and prop profiles',()=>{
  const scene=sample();
  scene.materials=[
    {extras:{architecturalFinish:1,flatSurfaceDepth:1,projectedDepthFinish:99}},
    {extras:{architecturalFinish:1,drumProfile:true}},
    {extras:{architecturalFinish:1},alphaMode:'MASK',alphaCutoff:.4},
  ];
  scene.meshes=[{primitives:[{attributes:{POSITION:0,COLOR_0:1,_ATPROFILE:2},material:1}]}];
  flattenMapDocument(scene,{authoredColors:true});
  assert.equal(scene.materials[0].extras.projectedDepthFinish,99);
  assert.ok(scene.materials[1].extras.drumProfile);
  assert.equal(scene.meshes[0].primitives[0].attributes._ATPROFILE,2);
  assert.equal(scene.materials[2].extras.architecturalFinish,undefined);
  assert.equal(scene.materials[2].alphaCutoff,.4);
});

test('two batches share one bake, dispose it once and compile different compact and desktop shaders',()=>{
  for (const compact of [false,true]) {
    const scene=new THREE.Group();
    const original=profile=>{
      const mat=new THREE.MeshBasicMaterial();
      mat.userData={architecturalFinish:1,bakedSurface:true,drumProfile:profile,flatSurfaceDepth:1};
      return mat;
    };
    const a=original(false),b=original(true);
    for(const m of [a,a,b])scene.add(new THREE.Mesh(new THREE.BufferGeometry(),m));
    let released=0;
    applyFlatMaterials(scene,null,id,{a:sample().extras.atelier,sun:compact?null:{},dispose(){released++;}});
    const [base,twin,prop]=scene.children.map(m=>m.material);
    assert.equal(base,twin);
    assert.notEqual(base.customProgramCacheKey(),prop.customProgramCacheKey());
    const shader={...THREE.ShaderLib.basic,uniforms:{}};
    prop.onBeforeCompile(shader);
    assert.match(shader.vertexShader,/_atprofile/);
    assert.match(shader.vertexShader,/surfaceLayer/);
    assert.equal(shader.fragmentShader.includes('#define AT_SUN'),!compact);
    assert.match(shader.fragmentShader,/textureGrad/);
    base.dispose();
    twin.dispose();
    assert.equal(released,0);
    prop.dispose();
    prop.dispose();
    assert.equal(released,1);
  }
});
