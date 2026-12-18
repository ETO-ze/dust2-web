import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {
  Box3, BufferAttribute, BufferGeometry, Frustum, Group, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Texture,
} from 'three';
import {installRepairs,loadRepairs,parseRepairs,renderChecksum} from '../client/map-repairs.js';
import {matchesLayout} from '../client/map-reflections.js';
import {distantCity} from '../client/distant-city.js';

const layout='7d2d041f4192f19c3939179faf941f7d0c5c54c917f2c752ee8ddcf6c20e3449';
const id='de_dust2';
const bytes=new TextEncoder().encode('123456789');
const baseName='tile_review_base_-2_1_3';
const surfaceName='tile_review_paint_prop-8b945ba6b65908be.webp_1_1';
const doc={
  extras:{reviewedSource:layout},
  nodes:[{name:baseName,mesh:0},{name:surfaceName,mesh:1}],
  meshes:[0,1].map(()=>({primitives:[{indices:0,attributes:{POSITION:1,COLOR_0:2,TEXCOORD_0:3}}]})),
  accessors:[6,4,4,4].map(count=>({count})),
};
const cell=[0,-125,0,-2700,1,3,1];
const a=new Uint16Array([0,0,0, 250,0,0, 125,200,0]);
const b=new Uint8Array(12).fill(154);
const indices=new Uint16Array([0,1,2]);
const tint=new Uint8Array(16).fill(96);
const uv=new Float32Array([0,0, 1,0, .5,1]);
const positions=new Int32Array([-125,0,-3200, 125,0,-3200, 0,200,-3200]);
const blocks=[new Uint16Array([1]),tint,positions,uv,b,indices,a,b,indices,new Uint8Array([0,1])];
function record(overrides={},parts=blocks) {
  const header={id,layout,length:bytes.length,crc:0xcbf43926,edits:[[0,4,2,1,1]],
    paint:[[1,4,2,3,1]],cells:[cell],zones:[0,-1048576],zoneStep:2,...overrides};
  const meta=new TextEncoder().encode(JSON.stringify(header));
  const offset=4+((meta.length+3)&~3);
  const content=new Uint8Array(offset+parts.reduce((n,q)=>n+q.byteLength,0));
  new DataView(content.buffer).setUint32(0,meta.length,true);
  content.set(meta,4);
  let cursor=offset;
  for(const q of parts) {
    content.set(new Uint8Array(q.buffer,q.byteOffset,q.byteLength),cursor);
    cursor+=q.byteLength;
  }
  return content;
}
const parse=raw=>parseRepairs(raw,doc,bytes.buffer,id);

function setup(){
  const root=new Group();
  const makeMesh=map=>{
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(new Float32Array(12),3));
    g.setAttribute('color',new BufferAttribute(new Uint8Array(16),4,true));
    if(map)g.setAttribute('uv',new BufferAttribute(new Float32Array(8),2));
    g.setIndex([0,1,2,0,2,3]);
    const mesh=new Mesh(g,new MeshBasicMaterial({map,vertexColors:true}));
    mesh.name=map?surfaceName.replace('.',''):baseName;
    root.add(mesh);
    return mesh;
  };
  const base=makeMesh(null),paint=makeMesh(new Texture());
  root.position.x=2;
  root.updateMatrixWorld();
  return {root,base,paint};
}

test('map repairs verify export, lengths, indices, finite UVs and observer cell size before installation',()=>{
  assert.equal(renderChecksum(bytes.buffer),0xcbf43926);
  const raw=record();
  const aligned=new Uint8Array(raw.length+1);
  aligned.set(raw,1);
  assert.deepEqual(parse(aligned.subarray(1)).cells[0].index,indices);
  assert.deepEqual(parse(raw).surfaces[0].uv,uv);
  const changed=(i,q)=>blocks.map((v,j)=>j===i?q:v);
  for(const bad of [
    {id:'de_train'},{layout:'unknown'},{crc:0},{length:7},
    {zones:[0,0]},{zoneStep:4},{cells:[[0,-125,0,10,0,3,1]]},
    {edits:[[0,4,2,1,1],[0,4,2,1,1]]},{paint:[[0,4,2,3,1]]},
  ])assert.throws(()=>parse(record(bad)));
  for(const bad of [
    raw.subarray(0,3),raw.subarray(0,-1),new Uint8Array([...raw,0]),
    record({},changed(0,new Uint16Array([2]))),
    record({},changed(3,new Float32Array([NaN,0,0,0,0,0]))),
    record({},changed(5,new Uint16Array([0,1,3]))),
    record({},changed(8,new Uint16Array([1,2,3]))),
  ])assert.throws(()=>parse(bad));
  assert.throws(()=>parseRepairs(raw,doc,new Uint8Array(9).buffer,id));
});

test('one incompatible tile prevents all deletions and colour edits',()=>{
  const {root,base,paint}=setup();
  const g=base.geometry;
  const attributes=[g.index,g.attributes.color];
  paint.material.transparent=true;
  assert.equal(installRepairs(root,parse(record())),null);
  assert.equal(root.children.length,2);
  assert.equal(g.index,attributes[0]);
  assert.equal(g.attributes.color,attributes[1]);
  assert.equal(g.index.count,6);
  assert.equal(installRepairs(root,null),null);
});

test('installation preserves UV textures, uses world metres, and has a frustum-only fallback outside certified zones',()=>{
  const {root,base,paint}=setup(),texture=paint.material.map;
  const result=installRepairs(root,parse(record()));
  assert.ok(result);
  assert.equal(result.stats.removed,3);
  assert.equal(result.stats.textured,1);
  assert.deepEqual(Array.from(base.geometry.index.array),[0,1,2]);
  assert.deepEqual(base.geometry.attributes.color.array,tint);
  assert.deepEqual(paint.geometry.attributes.uv.array,uv);
  assert.equal(paint.geometry.attributes.position.getX(0),-2.125);
  assert.equal(paint.material.map,texture);
  const camera=new PerspectiveCamera(90,2,.05,100);
  const added=root.children[2];
  const check=(x,y,z,visible)=>{
    camera.position.set(x,y,z);
    camera.updateMatrixWorld();
    result.update(camera);
    assert.equal(added.visible,visible);
  };
  check(.1,.2,.1,false);
  check(-.01,.2,.1,true);
  check(1.98,.2,.1,false);
  check(2.01,.2,.1,true);
  check(2.01,.2,-4.9,false);
  check(-.2,.2,.1,true);
  assert.deepEqual(Array.from(added.geometry.index.array),[0,1,2]);
  assert.equal(added.geometry.drawRange.count,3);
});

test('small turns retain every visible part and index updates match GL after skipped draws',()=>{
  const {root}=setup(),patch=parse(record());
  const boxes=[];
  patch.zones=null;
  // A ring of fixtures at several depths, including near and far clipping.
  patch.cells=Array.from({length:256},(_,i)=>{
    const angle=i*2.39996323,r=.45+(i%37)*1.15;
    const x=r*Math.cos(angle),y=(i%11-5)*.73,z=r*Math.sin(angle);
    const pos=new Float32Array([x,y,z,x+.17,y,z+.01,x,y+.4,z+.09]);
    boxes.push(new Box3().setFromArray(pos));
    return {...patch.cells[0],step:0,slot:i,pos};
  });
  const result=installRepairs(root,patch);
  const {geometry:g}=root.children[2],idx=g.index;
  const uploaded=idx.array.slice();
  const camera=new PerspectiveCamera(60,1.7,.05,34);
  const clip=new Frustum(),pv=new Matrix4();
  let saved=0,partial=0;
  for(let i=0;i<512;i++) {
    const v=idx.version;
    camera.position.set(Math.sin(i*.021)*1.9,i<290?1.15:-2,i<440?-.04*i:12.);
    camera.rotation.set(.3*Math.sin(i*.04),i*.006+(i>210?2:0),.01*i);
    camera.zoom=i>320&&i<410?2.5:1;
    camera.aspect=i<165?1.7:.86;
    camera.far=34+Math.cos(i*.06)*4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    clip.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    result.update(camera);
    if(idx.version===v)saved++;
    const count=g.drawRange.count;
    const present=new Set(idx.array.subarray(0,count));
    assert.equal(present.size,count);
    for(let k=0;k<boxes.length;k++){
      if(clip.intersectsBox(boxes[k]))assert.ok(present.has(3*k),'visible cell '+k+' omitted at frame '+i);
    }
    if(i%4===2)continue;
    for(const {start,count:size} of idx.updateRanges){
      if(start>0)partial++;
      uploaded.set(idx.array.subarray(start,start+size),start);
    }
    idx.clearUpdateRanges();
    assert.deepEqual(uploaded.subarray(0,count),idx.array.subarray(0,count));
  }
  assert.ok(saved>0 && partial>0);
});

test('missing, corrupt and cancelled optional assets do not substitute a different layout',async t=>{
  let calls=0;
  const abort=new AbortController();
  let response;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return response;});
  assert.equal(await loadRepairs('unregistered',doc,bytes.buffer,null),null);
  assert.equal(calls,0);
  response=new Response('',{status:404});
  assert.equal(await loadRepairs(id,doc,bytes.buffer,null),null);
  response=new Response(new Uint8Array(28));
  assert.equal(await loadRepairs(id,doc,bytes.buffer,null),null);
  abort.abort();
  await assert.rejects(loadRepairs(id,doc,bytes.buffer,null,abort.signal),{name:'AbortError'});
  assert.equal(calls,2);
});

test('streamed map repairs tolerate a slow transfer, but cap inactivity and advertised bytes',async t=>{
  const raw=record();
  const data=new Uint8Array([77,82,70,49,0,0,0,0,31,139,8,0,1]);
  new DataView(data.buffer).setUint32(4,raw.length,true);
  const inflate=async(z,n)=>{assert.deepEqual(z,data.subarray(8));assert.equal(n,raw.length);return raw};
  t.mock.timers.enable({apis:['setTimeout']});
  let latency=10000,advertised=5,released,seen,reads;
  t.mock.method(globalThis,'fetch',async(_url,{signal})=>{
    seen=signal;released=false;reads=0;
    return {ok:true,headers:new Headers({'Content-Length':String(advertised)}),
      body:{getReader:()=>({
        read:async()=>{
          t.mock.timers.tick(latency);
          signal.throwIfAborted();
          const i=reads++;
          return i===0?{value:data.subarray(0,4)}:i===1?{value:data.subarray(4)}:{done:true};
        },
        releaseLock(){released=true},
      })}};
  });
  const slow=await loadRepairs(id,doc,bytes.buffer,inflate);
  assert.equal(slow.bytes,data.byteLength);
  assert.ok(released&&!seen.aborted);
  t.mock.timers.tick(120000);
  assert.ok(!seen.aborted,'must release both timers after completion');
  latency=16000;
  assert.equal(await loadRepairs(id,doc,bytes.buffer,inflate),null);
  assert.ok(released&&seen.aborted);
  advertised=16*1024*1024+1;
  assert.equal(await loadRepairs(id,doc,bytes.buffer,inflate),null);
  assert.equal(reads,0);
  assert.ok(seen.aborted);
});

test('only backing geometry may retain source precision across a submillimetre seam',()=>{
  const positions=new Float32Array([.12477,0,-2.7,.12518,0,-2.7,.125,.2,-2.7]);
  const make=(v,options={})=>record({cells:[[1,0,0,0,0,3,1]],...options},
    [...blocks.slice(0,6),v,...blocks.slice(7)]);
  const patch=parse(make(positions));
  assert.deepEqual(patch.cells[0].pos,positions);
  for(const options of [{cells:[[0,0,0,0,0,3,1]]},{cells:[[1,10,0,0,0,3,1]]}])
    assert.throws(()=>parse(make(positions,options)));
  for(const invalid of [NaN,Infinity,1050])assert.throws(()=>parse(make(positions.slice().fill(invalid))));
  const {root}=setup();
  assert.ok(installRepairs(root,patch));
  const attr=root.children[2].geometry.attributes.position;
  assert.ok(Math.abs((attr.getX(1)-attr.getX(0))-.00041)<1e-6);
});

test('glazing, seam backing and exterior scenery remain separate from opaque fixtures',()=>{
  const kinds=[0,1,2,3];
  const header={zones:null,cells:kinds.map(k=>[k,...cell.slice(1)])};
  const patch=parse(record(header,[...blocks.slice(0,6),...kinds.flatMap(()=>[a,b,indices])]));
  const {root,base}=setup();
  const result=installRepairs(root,patch);
  assert.equal(result.stats.batches,4);
  const [solid,backing,glass,yard]=root.children.slice(2);
  assert.equal(solid.material,base.material);
  assert.notEqual(backing.material,base.material);
  assert.equal(backing.material.depthWrite,true);
  const shader={vertexShader:'#include <project_vertex>'};
  backing.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/gl_Position\.z/);
  assert.equal(glass.material.transparent,true);
  assert.equal(glass.material.depthWrite,false);
  assert.ok(glass.material.opacity>0 && glass.material.opacity<1);
  assert.equal(base.material.transparent,false);
  assert.equal(yard.userData.exterior,true);
  assert.ok(yard.renderOrder>solid.renderOrder);
});

test('prop images require one valid, consistent layer per face, a matching checksum and decoded pixels',()=>{
  const image=new Uint8Array(24).fill(179);
  const sheetRecord=(coords=[0,0,1,4096,0,1,0,4096,1],options={})=>record({
    cells:[[4,...cell.slice(1)]],sheets:[384,2,image.length,renderChecksum(image)],...options,
  },[...blocks.slice(0,9),new Uint16Array(coords),blocks[9],image]);
  for (const bad of [
    sheetRecord([0,0,0,4096,0,1,0,4096,1]),
    sheetRecord([0,0,2,4096,0,2,0,4096,2]),
    sheetRecord(undefined,{sheets:[384,2,image.length,1]}),
    sheetRecord(undefined,{sheets:[512,17,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:[448,21,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:[384,29,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:[336,38,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:[320,41,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:[368,31,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:[416,25,image.length,renderChecksum(image)]}),
    sheetRecord(undefined,{sheets:null}),
  ])assert.throws(()=>parse(bad));
  assert.equal(parse(sheetRecord(undefined,{sheets:[448,18,image.length,renderChecksum(image)]})).sheets.layers,18);
  for(const [size,count] of [[320,40],[336,36],[368,30],[416,24],[384,21],[384,27],[384,28],[448,20],[512,16]]){
    assert.equal(parse(sheetRecord(undefined,{sheets:[size,count,image.length,renderChecksum(image)]})).sheets.layers,count);
  }
  const patch=parse(sheetRecord());
  const {root,base}=setup();
  assert.equal(installRepairs(root,patch),null);
  assert.equal(root.children.length,2);
  assert.equal(base.geometry.index.count,6);
  const size=192,layers=2;
  patch.sheets={size,layers,pixels:new Uint8Array(size*size*4*layers)};
  const result=installRepairs(root,patch);
  assert.equal(result.stats.albedoSize,192);
  assert.equal(result.stats.albedoLayers,2);
  const mesh=root.children[2];
  assert.equal(mesh.geometry.attributes.repairUV.getY(2),4096);
  const shader={uniforms:{},vertexShader:'#include <common>\n#include <begin_vertex>',
    fragmentShader:'#include <common>\n#include <map_fragment>'};
  mesh.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/sampler2DArray propAlbedo/);
  const texture=shader.uniforms.propAlbedo.value;
  assert.equal(texture.isDataArrayTexture,true);
  assert.equal(texture.image.depth,2);
  assert.equal(texture.generateMipmaps,true);
  let released=0;
  texture.addEventListener('dispose',()=>released++);
  mesh.material.dispose();
  assert.equal(released,1);
});

test('static signs share the prop texture but their cutouts never write into the depth buffer',()=>{
  const image=new Uint8Array(24).fill(179);
  const withLayers=kinds=>record({
    cells:kinds.map(k=>[k,...cell.slice(1)]),zones:null,
    sheets:[384,2,image.length,renderChecksum(image)],
  },[...blocks.slice(0,6),...kinds.flatMap((k,i)=>[
    a,b,indices,new Uint16Array([0,0,i,4096,0,i,0,4096,i]),
  ]),image]);
  assert.throws(()=>parse(withLayers([5])));
  assert.throws(()=>parse(withLayers([4,6])));
  const patch=parse(withLayers([4,5]));
  const size=192;
  patch.sheets={size,layers:2,pixels:new Uint8Array(size*size*8)};
  const {root}=setup();
  assert.equal(installRepairs(root,patch).stats.batches,2);
  const [opaque,sign]=root.children.slice(2);
  assert.equal(opaque.material.depthWrite,true);
  assert.equal(sign.material.depthWrite,false);
  assert.equal(sign.material.transparent,true);
  assert.equal(sign.material.forceSinglePass,true);
  assert.equal(sign.material.polygonOffset,true);
  assert.equal(sign.geometry.getAttribute('repairUV').getZ(0),1);
  const run=mesh=>{
    const shader={uniforms:{},vertexShader:'#include <common>\n#include <begin_vertex>',
      fragmentShader:'#include <common>\n#include <map_fragment>'};
    mesh.material.onBeforeCompile(shader);
    return shader;
  };
  const aShader=run(opaque),bShader=run(sign);
  assert.match(bShader.fragmentShader,/diffuseColor\.a\*=propSample\.a/);
  assert.doesNotMatch(aShader.fragmentShader,/diffuseColor\.a\*=propSample\.a/);
  const texture=aShader.uniforms.propAlbedo.value;
  assert.equal(texture,bShader.uniforms.propAlbedo.value);
  let released=0;
  texture.addEventListener('dispose',()=>released++);
  sign.material.dispose();
  assert.equal(released,0);
  opaque.material.dispose();
  assert.equal(released,1);
});

test('the construction skyline is deterministic and uses a single indexed draw',()=>{
  const inverse=new Matrix4().makeTranslation(-7,3,0);
  const city=distantCity(inverse),other=distantCity(inverse);
  assert.ok(city.isMesh && !city.children.length && city.matrix.equals(inverse));
  assert.equal(city.matrixAutoUpdate,false);
  assert.ok(city.geometry.index.count>0 && !city.geometry.groups.length);
  assert.deepEqual(city.geometry.attributes.position.array,other.geometry.attributes.position.array);
  for(const mesh of [city,other]){
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

const repairDir=new URL('../client/map-repairs/',import.meta.url);
const maps=['de_ancient','de_anubis','de_cache','de_dust2','de_inferno','de_mirage','de_nuke','de_train','de_vertigo'];
test('all nine level edits are independently gzip-decodable and within runtime size limits',()=>{
  assert.deepEqual(readdirSync(repairDir).filter(k=>k.endsWith('.bin')).sort(),maps.map(id=>id+'.bin'));
  for(const id of maps) {
    const buf=readFileSync(new URL(id+'.bin',repairDir));
    assert.equal(buf.subarray(0,4).toString(),'MRF1');
    assert.ok(buf.length<=16*1024*1024,id);
    const raw=gunzipSync(buf.subarray(8),{maxOutputLength:36*1024*1024});
    assert.equal(buf.readUInt32LE(4),raw.length);
    const meta=JSON.parse(raw.subarray(4,raw.readUInt32LE(0)+4));
    assert.equal(meta.id,id);
    assert.ok(matchesLayout(id,meta.layout));
    assert.match(meta.sha,/^[a-f0-9]{64}$/);
    if(meta.zones)assert.equal(meta.zoneStep,2);
    assert.ok(meta.cells.length>0&&meta.cells.length<=12000,id);
  }
});
const source=process.env.PERF_MAP_ROOT||'artifacts/performance-maps/maps-v1';
test('check every supplied render buffer and reject legacy maps without a matching layout',
  {skip:!existsSync(join(source,'catalog.json'))},async()=>{
    for(const id of maps){
      const data=readFileSync(join(source,id,'render/map.bin'));
      const gltf=JSON.parse(readFileSync(join(source,id,'render/map.gltf')));
      const packed=readFileSync(new URL(id+'.bin',repairDir));
      const raw=gunzipSync(packed.subarray(8));
      const meta=JSON.parse(raw.subarray(4,raw.readUInt32LE(0)+4));
      // A source checkout can include the early export without any surface
      // revision. An explicitly selected release must still pass every hash.
      if(!process.env.PERF_MAP_ROOT && !gltf.extras?.reviewedSource){
        assert.throws(()=>parseRepairs(raw,gltf,data,id),/地图修补数据/);
        assert.equal(await loadRepairs(id,gltf,data,()=>assert.fail('inflated a legacy map')),null);
        continue;
      }
      assert.equal(createHash('sha256').update(data).digest('hex'),meta.sha,id);
      const repair=parseRepairs(raw,gltf,data,id);
      assert.equal(repair.cells.length,meta.cells.length);
      assert.ok(repair.edits.length>0);
    }
  });
