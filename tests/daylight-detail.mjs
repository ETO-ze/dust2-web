import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
  Bone, Group, Mesh, MeshBasicMaterial, Texture, PerspectiveCamera, MeshLambertMaterial, MeshStandardMaterial, Scene, ShaderLib, SkinnedMesh, Vector3, Color,
  BufferAttribute, BufferGeometry, Float32BufferAttribute, Uint16BufferAttribute, RGBAFormat, SRGBColorSpace,
} from 'three';
import {ShadowBatch,shadowChanged} from '../client/actor-shadows.js';
import {attachAtelier} from '../client/atelier-materials.js';
import {createMapLighting,mapLightingUniforms} from '../client/map-lighting.js';
import {batchStaticTiles} from '../client/static-map-batches.js';
import {installMapTrim,trimGlassTag} from '../client/map-trim.js';
import {attachReceiver} from '../client/light-receivers.js';
import {nearbyDetails,parseSupports,readSupports,buildGrounding} from '../client/map-grounding.js';
import {buildSunProbes} from '../client/daylight-probes.js';
import {makeReflections,readReflections,reliefSlopes,responseFor,weatherTile} from '../client/map-reflections.js';

const revision='7d2d041f4192f19c3939179faf941f7d0c5c54c917f2c752ee8ddcf6c20e3449';
const eye=new Vector3(0,1.6,0);
function pack(compact=false){
  return {a:{id:'de_dust2',slope:[-.6,.37],origin:[0,0,0],extent:130,resolution:16},
    compact,sun:{image:{data:new Uint16Array(16*16)}}};
}
function actor(withRig=false) {
  const group=new Group(),model=new Group();
  new Scene().add(group);
  group.add(model);
  if (withRig) {
    const names=['pelvis','spine_3','neck_0','head_0'];
    for (const suffix of ['L','R']) {
      for (const name of ['arm_upper','arm_lower','hand','leg_upper','leg_lower','ankle']) names.push(name+'_'+suffix);
    }
    for (const name of names) {
      const joint=new Bone();
      joint.name=name;
      joint.position.y=name.includes('head')?1.52:.35;
      model.add(joint);
    }
    group.updateMatrixWorld(true);
  }
  return {group,model};
}

test('a shadow follows the current bone matrices without refreshing the rig or drawing a body twice',()=>{
  const batch=new ShadowBatch(),runner=actor(true),actors=[runner];
  batch.fill(actors,null,eye,14);
  assert.equal(batch.count,19);
  assert.equal(batch.weights.slice(0,19).filter(w=>w<0).length,3);
  const before=batch.starts[1];
  const head=runner.model.getObjectByName('head_0');
  head.position.y+=.35;
  runner.group.updateMatrixWorld(true);
  batch.fill(actors,null,eye,14);
  assert.ok(Math.abs(batch.starts[1]-before-.35)<.00001);
  runner.dead=true;
  batch.fill(actors,null,eye,14);
  assert.equal(batch.count,20);
  runner.group.position.y=10;
  batch.fill(actors,null,eye,14);
  assert.equal(batch.count,0);
  runner.group.position.set(30,0,0);
  batch.fill(actors,null,eye,14);
  assert.equal(batch.count,0);
  runner.group.removeFromParent();
  runner.group.position.set(0,0,0);
  batch.fill(actors,null,eye,14);
  assert.equal(batch.count,0);
});

test('first-person pose responds to yaw, travel, crouch and death and fits a ten-player room',()=>{
  const local={alive:true,x:0,y:0,z:0,yaw:0,pose:{vx:3,vz:2,stepDistance:0}};
  const a=new ShadowBatch(),b=new ShadowBatch();
  a.fill([],local,eye,12);
  b.fill([],local,eye,12);
  assert.ok(!shadowChanged(a,b,.007));
  local.x=.002;
  b.fill([],local,eye,12);
  assert.ok(!shadowChanged(a,b,.007));
  local.x=.009;
  b.fill([],local,eye,12);
  assert.ok(shadowChanged(a,b,.007));
  local.x=0;
  local.pose.crouch=true;
  b.fill([],local,eye,12);
  assert.ok(a.ends[5]>b.ends[5]);
  local.pose.crouch=false;
  local.pose.stepDistance=.7;
  b.fill([],local,eye,12);
  assert.ok(shadowChanged(a,b,.007));
  local.pose.stepDistance=0;
  local.yaw=Math.PI/2;
  b.fill([],local,eye,12);
  assert.ok(shadowChanged(a,b,.007));
  b.fill(Array.from({length:9},()=>actor(true)),local,eye,12);
  assert.equal(b.count,a.count+9*19);
  assert.ok(b.count<b.weights.length);
  local.alive=false;
  b.fill([],local,eye,12);
  assert.equal(b.count,0);
});

function mockRenderer() {
  return {
    autoClear:false,alpha:.28,color:new Color(0x123456),output:null,
    getClearAlpha(){return this.alpha;},getClearColor(c){return c.copy(this.color);},
    setClearColor(c,a){this.color.set(c);this.alpha=a;},
    getActiveCubeFace(){return 3;},getActiveMipmapLevel(){return 1;},
    setRenderTarget(t,face,level){this.output=t;this.face=face;this.level=level;},
    render(s){assert.equal(s.children.length,1);assert.equal(s.children[0].geometry.instanceCount,19);},
  };
}

test('one actor target is reused while still, restored after errors, and inactive in lite and classic',()=>{
  for (const compact of [false,true]) {
    const data=pack(compact),scene=new Scene(),before=scene.onBeforeRender;
    const rig=createMapLighting(data,scene),controls=mapLightingUniforms(data);
    const renderer=mockRenderer(),output={},view={position:eye},model=actor(true);
    const prepare=()=>scene.onBeforeRender(renderer,scene,view,output);
    const stats=rig.shadows.stats;
    rig.update([model],null,null,0,129000);
    assert.equal(controls.atSeconds.value,1);
    prepare();prepare();
    assert.deepEqual([stats.passes,stats.reuses,stats.size],[1,1,compact?384:768]);
    assert.ok(controls.atActors.value.isRenderTargetTexture);
    assert.equal(renderer.output,output);
    assert.equal(renderer.autoClear,false);
    assert.equal(renderer.alpha,.28);
    assert.equal(renderer.color.getHex(),0x123456);
    assert.deepEqual([renderer.face,renderer.level],[3,1]);
    for (const mode of ['lite','classic']) {
      rig.set(mode);
      prepare();
      assert.equal(stats.instances,0);
      assert.equal(stats.passes,1);
      assert.equal(controls.atDaylight.value,mode==='lite');
      assert.equal(controls.atActorFrame.value.z,0);
    }
    rig.set('daylight');
    prepare();
    assert.equal(stats.passes,2);
    rig.update([],null,null,0,500);
    prepare();
    assert.equal(controls.atActorFrame.value.z,0);
    rig.update([model],null,null,0,600);
    renderer.render=()=>{throw Error('failed pass');};
    assert.throws(prepare,/failed pass/);
    assert.equal(controls.atActorFrame.value.z,0);
    renderer.render=mockRenderer().render;
    prepare();
    assert.equal(stats.passes,3);
    assert.equal(renderer.output,output);
    assert.equal(renderer.autoClear,false);
    assert.equal(renderer.alpha,.28);
    data.releaseLighting();
    data.releaseLighting();
    assert.equal(scene.onBeforeRender,before);
    assert.equal(controls.atActors.value,null);
  }
});

test('body sunlight uses private, ref-counted materials and leaves inventory previews unmodified',()=>{
  const data=pack(),lighting=createMapLighting(data),source=new MeshStandardMaterial();
  const a=new SkinnedMesh(undefined,source),b=new SkinnedMesh(undefined,source);
  const resourcesA=new Set(),resourcesB=new Set();
  lighting.bindActor(a,resourcesA);
  lighting.bindActor(b,resourcesB);
  assert.notEqual(source,a.material);
  assert.equal(a.material,b.material);
  const shader={...ShaderLib.standard,uniforms:{}};
  a.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/reflectedLight.directSpecular\*=mix/);
  assert.equal(shader.uniforms.atShadow.value,data.sun);
  let removed=0;
  a.material.addEventListener('dispose',()=>removed++);
  resourcesA.forEach(s=>s.dispose());
  assert.equal(removed,0);
  resourcesB.forEach(s=>s.dispose());
  assert.equal(removed,1);
  assert.equal(source.onBeforeCompile,MeshStandardMaterial.prototype.onBeforeCompile);
  const prop=new MeshLambertMaterial();
  data.reflections={size:128,textures:[{}]};
  attachReceiver(prop,data,mapLightingUniforms(data),'metal');
  const rendered={...ShaderLib.lambert,uniforms:{}};
  prop.onBeforeCompile(rendered);
  assert.equal(rendered.uniforms.atRadiance.value,data.reflections.textures[0]);
  assert.match(rendered.fragmentShader,/#include <alphatest_fragment>/);
  assert.match(rendered.fragmentShader,/actorShade\(atWorld,atNormal\)/);
});

test('relief normals wrap within each layer, preserving both original bytes',()=>{
  const pixels=Uint8Array.from([10,4,20,5,35,6, 40,7,50,8,60,9, 80,1,90,3,100,2,
    ...Array.from({length:18},(_,i)=>i%2?1:233)]);
  const d=reliefSlopes(pixels,3,2);
  for(let i=0;i<pixels.length;i+=2)assert.deepEqual(d.slice(i*2,i*2+2),pixels.slice(i,i+2));
  assert.equal(d[2],128+3*(35-20));
  assert.equal(d[3],128+3*(80-40));
  assert.equal(d[38],128);
  assert.equal(d[39],128);
  assert.ok(responseFor('brushed').y>responseFor('cast').y);
  assert.equal(responseFor('lagoon').w,1);
  assert.equal(responseFor('sand').w,0);
  const tile=weatherTile(),next=weatherTile();
  assert.deepEqual(tile.image.data,next.image.data);
  assert.equal(tile.image.data.length,128*128*4);
  tile.dispose();next.dispose();
});

test('painted metal reads the surface response while keeping the source colour and alpha test',()=>{
  const data=pack();
  const material=new MeshBasicMaterial({map:new Texture(),alphaTest:.48});
  Object.assign(data.a,{lower:[0,0,0],dimensions:[4,4,4],pitch:.4,layers:[
    {tags:[96],kind:'zinc',chip:'ccddee',stain:'334455',period:[3,4],mix:.5,worn:.1},
  ]});
  attachAtelier(material,data,false,0,false,true);
  const shader={...ShaderLib.basic,uniforms:{}};
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/#define AT_RAW_FINISH/);
  assert.match(shader.fragmentShader,/if\(atEnhanced\) diffuseColor.rgb=atFinish/);
  assert.doesNotMatch(shader.vertexShader,/vColor.a=1\.;/);
  assert.ok(shader.uniforms.atResponse.value[0].equals(responseFor('zinc')));
  assert.equal(material.alphaTest,.48);
});

test('two reflection cubes use the correct colour space and optional assets tolerate old layouts',async()=>{
  const size=64,bytes=24000;
  const source={size,bytes,groups:[0,1].map(()=>Array.from({length:6},()=>new Uint8Array(size*size*4)))};
  const env=makeReflections('de_dust2',source);
  assert.equal(env.bytes,bytes);
  assert.equal(env.textures.length,2);
  assert.equal(env.gpuBytes,12*4*(size*size*4-1)/3);
  for (const cube of env.textures) {
    assert.equal(cube.image.length,6);
    assert.equal(cube.colorSpace,SRGBColorSpace);
    assert.equal(cube.flipY,false);
    assert.ok(cube.generateMipmaps);
    cube.dispose();
  }
  assert.equal(makeReflections('de_dust2',null),null);
  assert.equal(await readReflections('de_dust2','changed',false),null);
  assert.equal(await readSupports('../unknown',revision),null);
  assert.equal(await readSupports('de_dust2','old'),null);
  const cancelled=AbortSignal.abort();
  await assert.rejects(readReflections('de_dust2',revision,true,cancelled),{name:'AbortError'});
  await assert.rejects(readSupports('de_dust2',revision,cancelled),{name:'AbortError'});
});

test('directional indoor probes preserve the irradiance field and only activate on the matching revision',()=>{
  const a={id:'de_nuke',lower:[7,-7,10],origin:[0,0,0],pitch:.5,slope:[-.56,.38],
    resolution:64,extent:32,dimensions:[12,12,12]};
  const depth=new Uint16Array(64*64).fill(32768);
  const hash='c735572f522ec5316862cca209361da37b08c2ae947df6e1374624fe2903f659';
  const light=buildSunProbes(a,depth,hash),dir=buildSunProbes(a,depth,hash,true);
  assert.equal(dir.format,RGBAFormat);
  assert.deepEqual(dir.image.data.filter((v,i)=>i%4<2),light.image.data);
  assert.ok(dir.image.data.some((v,i)=>i%4===2&&v>128));
  assert.ok(dir.image.data.some((v,i)=>i%4===3&&v<128));
  assert.notEqual(buildSunProbes(a,depth,'other',true).format,RGBAFormat);
});

test('map contacts reject truncated or stale data and generate deterministic non-interactive geometry',async()=>{
  const bytes=await readFile(new URL('../client/map-grounding/de_dust2.bin',import.meta.url));
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  assert.equal(parseSupports(buffer,'different'),null);
  assert.equal(parseSupports(buffer.slice(0,-1),revision),null);
  assert.equal(parseSupports(new ArrayBuffer(2),revision),null);
  const data=pack();
  data.supports=parseSupports(buffer,revision);
  assert.ok(data.supports);
  const controls=mapLightingUniforms(data);
  const full=buildGrounding(data,controls),compact=buildGrounding({...data,compact:true},controls);
  assert.ok(full.userData.triangles>compact.userData.triangles);
  assert.ok(full.geometry.attributes.position.count<65536);
  assert.ok(full.material.forceSinglePass);
  assert.equal(full.material.depthWrite,false);
  assert.equal(full.raycast(),undefined);
  const rig=createMapLighting(data,new Scene());
  assert.deepEqual(full.geometry.index.array,rig.grounding.geometry.index.array);
  rig.set('lite');
  assert.equal(rig.grounding.visible,false);
  rig.set('daylight');
  assert.equal(rig.grounding.visible,true);
  data.releaseLighting();
  for(const m of [full,compact,rig.grounding]) {m.geometry.dispose();m.material.dispose();}
});

test('the detail index updates after moving beyond the guard band without losing triangles',()=>{
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,1,0,1,60,0,0,61,0,0,61,0,1],3));
  g.setIndex(new Uint16BufferAttribute([0,1,2,3,4,5],1));
  const update=nearbyDetails(g,20);
  update(new Vector3(0,0,0));
  assert.equal(g.drawRange.count,3);
  const v=g.index.version;
  update(new Vector3(1.99,0,0));
  assert.equal(g.index.version,v);
  update(new Vector3(60,0,0));
  assert.deepEqual([...g.index.array.slice(0,3)],[3,4,5]);
  update(new Vector3(30,0,0));
  assert.equal(g.drawRange.count,0);
  update(new Vector3(0,0,0));
  assert.deepEqual([...g.index.array.slice(0,3)],[0,1,2]);
  g.dispose();
});


test('static tiles share one draw with correct UV transforms and independent visibility',()=>{
  const root=new Group(),texture=new Texture();
  const paint=new MeshBasicMaterial({map:texture,vertexColors:true});
  paint.userData.batchSurface='paint';
  const tile=(name,x,scale=1,offset=0)=>{
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,1,1,0],3));
    geometry.setAttribute('uv',new Float32BufferAttribute([0,0,1,0,1,1],2));
    geometry.setAttribute('color',new BufferAttribute(new Uint8Array([21,33,66,90,49,75,42,12,75,11,55,33]),4,true));
    geometry.setIndex([0,1,2]);
    const material=paint.clone();
    material.map=texture.clone();
    material.map.repeat.x=scale;
    material.map.offset.x=offset;
    const mesh=new Mesh(geometry,material);
    mesh.name=name;mesh.position.set(x,0,-4);
    root.add(mesh);
    return mesh;
  };
  const a=tile('tile_review_left',-1,2,-3),b=tile('tile_review_right',30,4,2);
  const door=tile('dynamic_door',0),hidden=tile('tile_review_hidden',5),cutout=tile('tile_review_alpha',4);
  hidden.visible=false;
  cutout.material.alphaTest=.42;
  const batches=batchStaticTiles(root),merged=root.children.at(-1);
  assert.deepEqual([batches.sources,batches.count],[2,1]);
  assert.equal(a.visible||b.visible,false);
  assert.equal(door.visible&&cutout.visible,true);
  assert.equal(hidden.visible,false);
  const g=merged.geometry;
  assert.equal(g.attributes.position.getX(3),30);
  const uv=g.attributes.uv;
  for (const i of [0,1,2]) {
    assert.equal(uv.getX(i+3)*a.material.map.repeat.x+a.material.map.offset.x,
      b.geometry.attributes.uv.getX(i)*4+2);
    assert.equal(g.attributes.color.array[4*(i+3)+3],b.geometry.attributes.color.array[4*i+3]);
  }
  const camera=new PerspectiveCamera(65,1,.1,100);
  camera.updateMatrixWorld();
  batches.update(camera);
  assert.equal(g.drawRange.count,3);
  assert.deepEqual(Array.from(g.index.array.slice(0,3)),[0,1,2]);
  const version=g.index.version;
  batches.update(camera);
  assert.equal(g.index.version,version);
  camera.position.x=30;
  camera.updateMatrixWorld();
  batches.update(camera);
  assert.deepEqual(Array.from(g.index.array.slice(0,3)),[3,4,5]);
  camera.position.x=80;
  camera.updateMatrixWorld();
  batches.update(camera);
  assert.equal(merged.visible,false);
});


test('the foreground follows local sunlight with a smoothed transition and restores the original fill',()=>{
  const data=pack();
  data.a={...data.a,slope:[0,0],extent:16,dimensions:[16,16,16],pitch:1,lower:[-8,-8,-8]};
  for (let i=0;i<256;i++) data.sun.image.data[i]=(i%16)<8?37000:32768;
  const samples=new Uint8Array(4**3*4);
  for (let i=0;i<64;i++) {
    samples[4*i]=i%4>1?255:0;
    samples[4*i+1]=i%4>1?0:220;
  }
  data.probes={image:{data:samples,width:4,height:4,depth:4}};
  const rig=createMapLighting(data),stage={environmentIntensity:.45};
  const copy={sun:rig.sun.clone(),sky:rig.hemisphere.clone()};
  const level=(x,dt)=>{
    copy.sun.copy(rig.sun);
    copy.sky.copy(rig.hemisphere);
    rig.foreground(copy,stage,{x,y:1.3,z:0},dt);
    return copy.sun.intensity/rig.sun.intensity;
  };
  const daylight=level(2,.016);
  assert.equal(daylight,1);
  const halfway=level(-.4,.016);
  assert.ok(halfway<1&&halfway>.7);
  const shade=level(-5,.016);
  assert.ok(Math.abs(shade-.1)<.001);
  assert.notEqual(copy.sky.color.getHex(),rig.hemisphere.color.getHex());
  assert.ok(stage.environmentIntensity<.45);
  rig.set('lite');
  assert.equal(level(-5,.016),1);
  assert.equal(stage.environmentIntensity,.45);
  rig.set('daylight');
  assert.ok(Math.abs(level(-5,.016)-.1)<.001);
  assert.equal(rig.sun.intensity,4.1);
  assert.equal(createMapLighting(null).foreground,null);
});

test('map details use only the verified static tile, share its draw and preserve the original index range',()=>{
  const layouts={
    de_inferno:'50443c7652275ece36a13bcf4c8086819531500a1eeaa1802c1a5d9f5a572182',
    de_nuke:'c735572f522ec5316862cca209361da37b08c2ae947df6e1374624fe2903f659',
    de_train:'013f1b4d3e7c1cbba0f16a5d9fa9ec4f1d86c96be90fa93c35b6444c2f30e0f1',
  };
  for (const [id,layout] of Object.entries(layouts)) {
    const root=new Group(),g=new BufferGeometry();
    const coordinates=[0,1,65535,508,76,876,146,23,445];
    const rgba=[18,34,55,98,12,73,86,99,11,17,19,255];
    g.setAttribute('position',new Uint16BufferAttribute(coordinates,3,true));
    g.setAttribute('color',new BufferAttribute(new Uint8Array(rgba),4,true));
    g.setIndex([0,1,2]);
    const tile=new Mesh(g,new MeshBasicMaterial());
    tile.name=id==='de_nuke'?'tile_review_base_-1_-2':'tile_review_base_0_-2';
    root.add(tile);
    assert.equal(installMapTrim(root,id,layout),null,'out-of-bounds detail');
    tile.position.set(-80,-80,-80);
    tile.scale.setScalar(160);
    root.updateMatrixWorld(true);
    assert.equal(installMapTrim(root,id,revision),null,'different layout');
    assert.equal(g.index.count,3);
    const detail=installMapTrim(root,id,layout);
    assert.ok(detail.triangles>100 && detail.triangles<1100 && detail.bytes<20000);
    assert.equal(root.children.length,1);
    assert.equal(g.index.count,3+3*detail.triangles);
    assert.deepEqual(Array.from(g.attributes.position.array.slice(0,9)),coordinates);
    assert.deepEqual(Array.from(g.attributes.color.array.slice(0,12)),rgba);
    assert.deepEqual([...g.index.array.slice(0,3)],[0,1,2]);
    assert.ok(g.index.array.slice(3).every(i=>i>=3 && i<g.attributes.position.count));
    const tagged=g.attributes.color.array.some((v,i)=>i%4===3 && v===trimGlassTag);
    assert.equal(tagged,id==='de_train');
    detail.set(false);
    assert.equal(g.drawRange.count,3);
    detail.set(true);
    assert.equal(g.drawRange.count,g.index.count);
    assert.equal(installMapTrim(root,id,layout),null,'cannot install twice');
    g.dispose();
    tile.material.dispose();
  }
});
