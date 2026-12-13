// Compare visibility in two sealed builds at the same player-eye positions.
// Reuse navigation only when its source, collision and navigation hashes agree.
import * as T from 'three';
import {MeshBVH} from 'three-mesh-bvh';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const [base,candidate,output]=process.argv.slice(2);
assert.ok(base&&candidate&&output,'Expected <baseline> <candidate> <report-directory>');
const q=path.resolve(output);
fs.mkdirSync(q,{recursive:true});
const read=p=>JSON.parse(fs.readFileSync(p));
const write=(name,obj)=>fs.writeFileSync(path.join(q,name+'.json'),JSON.stringify(obj,null,2));
const catalog=dir=>read(path.join(dir,'catalog.json')).maps;
const old=catalog(base), next=catalog(candidate);
assert.equal(next.length,9);
assert.deepEqual(next.map(m=>m.id),old.map(m=>m.id));
const rows=old.map(({id,gameplayHashes},i)=>{
  assert.match(id,/^de_[a-z0-9]+$/);
  assert.deepEqual(next[i].gameplayHashes,gameplayHashes);
  const directory=path.resolve(base,id);
  return {id,directory,sourceSha256:read(path.join(directory,'compiled/map.json')).sourceSha256};
});
write('exports',rows);

function navigation(row){
  const directory=path.join(q,'route-audit');
  const file=path.join(directory,row.id,'navigation-audit.json');
  const hashes=old.find(m=>m.id===row.id).gameplayHashes;
  const current=a=>a.map===row.id && a.airMovement==='source' && a.sourceSha256===row.sourceSha256
    && a.physicsSha256===hashes['physics.f32'] && a.navigationSha256===hashes['nav.json']
    && a.policySha256===hashes['entity-collision-policy.json'] && a.maskSha256===hashes['physics-mask.u8'];
  if(!fs.existsSync(file)||!current(read(file))){
    execFileSync(process.execPath,['--max-old-space-size=445',path.join(import.meta.dirname,'validate-navigation.mjs'),
      '--all-edges','--source-air','--output='+directory,row.id],
      {env:{...process.env,DUSTII_MAP_LIBRARY:q},stdio:'inherit'});
  }
  const audit=read(file);
  assert.ok(current(audit)&&audit.spawnSiteRoutesPassed&&audit.routes.length===4&&audit.routes.every(r=>r.passed));
  return audit;
}

function index({directory}){
 const doc=read(path.join(directory,'render/map.gltf'));
 const data=fs.readFileSync(path.join(directory,'render/map.bin'));
 const get=i=>{
    const a=doc.accessors[i],b=doc.bufferViews[a.bufferView];
    const ctor=({5126:Float32Array,5123:Uint16Array,5121:Uint8Array})[a.componentType];
    const step=b.byteStride/ctor.BYTES_PER_ELEMENT || ({VEC3:3,VEC4:4,SCALAR:1})[a.type];
    const vec=new ctor(data.buffer,data.byteOffset+(b.byteOffset??0)+(a.byteOffset??0),step*a.count);
    const k=a.normalized ? (a.componentType===5123 ? 1/65535 : 1/255):1;
    return {vec,step,k};
 };
 const triangles=doc.scenes[doc.scene??0].nodes.reduce((s,i)=>s+(doc.meshes[doc.nodes[i].mesh]?.primitives??[]).reduce((n,p)=>n+((p.mode??4)===4?doc.accessors[p.indices].count/3:0),0),0); const xyz=new Float32Array(triangles*9);
 let n=0;
 function visit(i){
   const node=doc.nodes[i];
   assert.ok(!node.matrix && !node.rotation && !node.children?.length,'Expected baked, axis-aligned tiles');
   const {mesh,translation:t=[0,0,0],scale:s=[1,1,1]}=node;
   if(mesh==null)return;
   for(const prim of doc.meshes[mesh].primitives){
     if((prim.mode??4)!==4)continue;
     const {vec:p,step,k}=get(prim.attributes.POSITION);
     const {vec:idx}=get(prim.indices);
     for(let j=0;j<idx.length;j+=3){
       for(let r=0;r<3;r++){
         const off=idx[j+r]*step,b=n*9+3*r;
         xyz[b]=p[off+2]*k*s[2]+t[2];xyz[b+1]=p[off+1]*k*s[1]+t[1];xyz[b+2]=-p[off]*k*s[0]-t[0];
       }
       n++;
     }
   }
 }
 for (const i of doc.scenes[doc.scene??0].nodes)visit(i);
 if(n!==triangles)throw Error('Unexpected triangles');
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.BufferAttribute(xyz,3));
 const tree=new MeshBVH(geo,{maxDepth:50});
 return {tree,triangles};
}

const bins=256;
const rays=Array.from({length:bins},(_,i)=>{
  const y=2*(i+.5)/bins-1,a=Math.PI*(3-Math.sqrt(5))*i,s=Math.sqrt(1-y*y);
  return new T.Vector3(s*Math.sin(a),y,s*Math.cos(a));
});
const results={},views={};
const cache=path.join(q,'depth-baseline');
fs.mkdirSync(cache,{recursive:true});
const fingerprint=(directory,stands)=>crypto.createHash('sha256')
 .update(fs.readFileSync(path.join(directory,'render/map.gltf')))
 .update(fs.readFileSync(path.join(directory,'render/map.bin')))
 .update(JSON.stringify({stands,bins})).digest('hex');
function distances(row,stands,hash){
 const {tree,triangles}=index(row);
 const data=new Float32Array(stands.length*bins);
 const ray=new T.Ray();
 let k=0;
 for(const p of stands){
    ray.origin.set(p.x,p.y+(p.crouch ? .95 : 1.615),p.z);
    for(const dir of rays){
      ray.direction.copy(dir);
      const hit=tree.raycastFirst(ray,T.DoubleSide,.045,320);
      data[k++]=hit?.distance??Infinity;
    }
 }
 return {data,triangles,hash};
}
function baseline(row,stands){
 const hash=fingerprint(row.directory,stands);
 const file=path.join(cache,row.id+'.f32');
 if(fs.existsSync(file+'.json')&&fs.existsSync(file)){
    const meta=read(file+'.json');
    const bytes=fs.readFileSync(file);
    if(hash===meta.hash&&bytes.byteLength===stands.length*bins*4){
      const data=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
      return {data,...meta};
    }
 }
 const {data,...meta}=distances(row,stands,hash);
 fs.writeFileSync(file,Buffer.from(data.buffer));
 fs.writeFileSync(file+'.json',JSON.stringify(meta));
 return {data,...meta};
}
function compare(a,b,stands){
 const summary={sourceTriangles:a.triangles,targetTriangles:b.triangles,sourceHash:a.hash,targetHash:b.hash,standPoints:stands.length,raysPerVersion:a.data.length,changedOver1cm:0,deeperOver50cm:0,closerOver50cm:0,newMiss:0,newHit:0};
 const witnesses=[],sky=[];
 for(let i=0;i<stands.length;++i){
   const s=stands[i],eye=[s.x,s.y+(s.crouch ? .95 : 1.615),s.z];
   let changed=0,misses=0,maxLoss=0,best=-1;
   for (let j=0;j<bins;j++){
     const k=i*bins+j,prev=a.data[k],next=b.data[k];
     if(prev===next)continue;
     const delta=next-prev;
     if(Math.abs(delta)>.01)summary.changedOver1cm++;
     if(delta>.5){
       summary.deeperOver50cm++;changed++;
       if(next===Infinity){summary.newMiss++;misses++;sky.push({area:s.id,bin:j,eye,dir:rays[j].toArray(),prev});}
       const loss=(Math.min(80,next)-prev)/Math.max(.2,prev);
       if(loss>maxLoss){maxLoss=loss;best=j;}
     }
     if(delta<-.5){
       summary.closerOver50cm++;
       if(prev===Infinity)summary.newHit++;
     }
   }
   if(best>=0){
     const k=i*bins+best;
     const target=new T.Vector3().fromArray(eye).addScaledVector(rays[best],a.data[k]).toArray();
     witnesses.push({area:s.id,eye,target,changed,misses,maxLoss,oldDistance:a.data[k],newDistance:Number.isFinite(b.data[k])?b.data[k]:'sky',tag:'gap-'+s.id,fov:58,withoutDepth:true});
   }
 }
 witnesses.sort((a,b)=>b.misses-a.misses||b.changed-a.changed||b.maxLoss-a.maxLoss);
 summary.pointsWithDeeperHits=witnesses.length;
 summary.worstOriginMisses=witnesses[0]?.misses??0;
 return {summary,witnesses,sky};
}

const routes=[];
for(const row of rows){
  const {id}=row;
  const audit=navigation(row);
  const stands=audit.standPoints;
  assert.ok(stands.length);
  routes.push({id,areas:audit.areas,stands:stands.length,accepted:audit.acceptedEdges.length,
    rejected:audit.rejectedEdges.length,routes:audit.routes.length,
    ticks:audit.routes.reduce((s,r)=>s+r.ticks,0),retries:audit.routes.reduce((s,r)=>s+r.attempts-1,0),
    coveredNavIds:new Set(audit.routes.flatMap(r=>r.nodes)).size,
    physicsSha256:audit.physicsSha256,navigationSha256:audit.navigationSha256});
  const a=baseline(row,stands);
  global.gc?.();
  const directory=path.resolve(candidate,id);
  const b=distances({directory},stands,fingerprint(directory,stands));
  const {summary,witnesses,sky}=compare(a,b,stands);
  const hashAsset=name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,'render',name))).digest('hex');
  results[id]={...summary,binary:hashAsset('map.bin'),scene:hashAsset('map.gltf')};
  views[id]=witnesses.slice(0,6);
  write(id+'-witnesses',witnesses);
  write(id+'-sky',sky);
  console.log(id,summary.raysPerVersion,'rays per build,',summary.newMiss,'new sky rays to review');
  global.gc?.();
}
const totals={};
for(const row of routes)for(const [name,n] of Object.entries(row)){
  if(typeof n==='number')totals[name]=(totals[name]??0)+n;
}
write('route-summary',{scope:'30 Hz physics, T and CT to A and B, no live entities. Rejected links are recorded separately.',totals,rows:routes});
write('depth-regression',{candidate,scope:'Static double-sided triangle hits. No alpha or live entity transforms. Check each new sky ray against the source mesh.',results});
write('witness-cameras',views);
