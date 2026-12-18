import test from 'node:test';
import assert from 'node:assert/strict';
import {MeshBasicMaterial,ShaderLib,Vector3,RedFormat,RGFormat} from 'three';
import {createMapLighting,mapLightingUniforms,normalizeMapLighting} from '../client/map-lighting.js';
import {buildSunProbes} from '../client/daylight-probes.js';
import {attachAtelier} from '../client/atelier-materials.js';

function sample(compact=false) {
  const a={id:'de_dust2',lower:[-3,-3,-3],origin:[0,0,0],pitch:.5,slope:[-.56,.38],
    layers:[],resolution:64,extent:8,dimensions:[12,12,12]};
  return {a,sun:{},probes:{},compact};
}

function shaderFor(pack) {
  const material=new MeshBasicMaterial();
  attachAtelier(material,pack,false);
  function compile(){
    const shader={...ShaderLib.basic,uniforms:{}};
    material.onBeforeCompile(shader);
    return shader;
  }
  return {compile,key:()=>material.customProgramCacheKey()};
}

test('fixed daylight follows the world-space slope and leaves old maps alone',()=>{
  for (const mode of ['classic','daylight',undefined,'unknown']) {
    assert.equal(normalizeMapLighting(mode),mode==='classic'?'classic':'daylight');
  }
  const legacy=createMapLighting(null);
  assert.deepEqual(legacy.sun.position.toArray(),[-30,100,30]);
  assert.equal(legacy.sun.intensity,3);
  assert.equal(legacy.hemisphere.intensity,2);
  const pack=sample(),rig=createMapLighting(pack);
  assert.equal(rig.sun.name,'dust2-web-sun');
  assert.equal(rig.hemisphere.name,'dust2-web-sky');
  assert.equal(rig.sun.castShadow,false);
  const expected=new Vector3(-.56,1,.38).normalize();
  assert.ok(rig.sun.position.clone().normalize().distanceTo(expected)<1e-9);
  rig.set('classic',100);
  for (const obj of ['sun','hemisphere']) {
    assert.ok(rig[obj].color.equals(legacy[obj].color));
    assert.ok(rig[obj].position.equals(legacy[obj].position));
    assert.equal(rig[obj].intensity,legacy[obj].intensity);
  }
  rig.set('daylight');
  assert.ok(rig.sun.position.clone().normalize().distanceTo(expected)<1e-9);
});

test('each scene shares controls across batches, recompile and brightness changes',()=>{
  for (const compact of [false,true]) {
    const pack=sample(compact),material=shaderFor(pack);
    const first=material.compile(), key=material.key();
    const rig=createMapLighting(pack);
    assert.equal(first.uniforms.atDaylight.value,true);
    assert.equal(first.fragmentShader.includes('#define AT_COMPACT'),compact);
    assert.match(first.fragmentShader,/#define AT_SUN/);
    assert.match(first.fragmentShader,/#define AT_PROBES/);
    assert.equal(first.uniforms.atProbes.value,pack.probes);
    rig.set('classic',20);
    assert.equal(first.uniforms.atDaylight.value,false);
    assert.equal(first.uniforms.atExposure.value,.6);
    assert.equal(mapLightingUniforms(sample()).atDaylight.value,true);
    const next=shaderFor(pack).compile();
    assert.equal(next.uniforms.atDaylight,first.uniforms.atDaylight);
    assert.equal(material.compile().uniforms.atExposure,first.uniforms.atExposure);
    rig.set('daylight',250);
    assert.equal(next.uniforms.atExposure.value,1.6);
    assert.equal(next.uniforms.atDaylight.value,true);
    rig.set('daylight','invalid');
    assert.equal(next.uniforms.atExposure.value,1);
    assert.equal(key,material.key());
  }
  assert.notEqual(shaderFor(sample(true)).key(),shaderFor(sample(false)).key());
});

test('daylight probes shade enclosed rooms, preserve height ordering and fit their map',()=>{
  const {a}=sample();
  const depth=new Uint16Array(a.resolution**2).fill(32768);
  const probes=buildSunProbes(a,depth);
  const {data,width,height,depth:nz}=probes.image;
  assert.deepEqual([width,height,nz],[4,4,4]);
  assert.equal(probes.format,RedFormat);
  assert.equal(data.length,64);
  for (let i=0;i<data.length;i++) assert.equal(data[i],(i%16)<8?0:255);
  const industrial={...a,id:'de_nuke',lower:[7,-7,10]};
  const moved=buildSunProbes(industrial,depth,'new-layout');
  assert.equal(moved.format,RedFormat);
  const lit=buildSunProbes(industrial,depth,'c735572f522ec5316862cca209361da37b08c2ae947df6e1374624fe2903f659');
  assert.equal(lit.format,RGFormat);
  assert.ok(lit.image.data.some((v,i)=>i%2===1&&v>0));
  assert.deepEqual(lit.image.data.filter((v,i)=>i%2===0),moved.image.data);
});
