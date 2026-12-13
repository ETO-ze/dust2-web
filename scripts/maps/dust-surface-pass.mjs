// Local grey-model authoring. Only simplify the named, opaque static details.
// Work in per-fragment streams first, then compact the surviving vertices
// across every fragment sharing the same position and normal accessors.
import fs from 'node:fs';
import {MeshoptSimplifier as opt} from 'three/addons/libs/meshopt_simplifier.module.js';
import {createHash} from 'node:crypto';
import {checkSurface} from './dust-boundary-check.mjs';

const classes=[
  ['cornice',/^hr_dust_roof_trim001_color$/, .003, .32],
  ['coping',/^hr_dust_wall_trim001_color$/, .0025, .35],
  ['inlay',/^dust_shipping_crate_0[12]_(?:painted|wood)_(?:color|decals)$/, .0025, .37],
  ['stone',/^dust_mudbrick_tower_0[123]_edges$/, .003, .45],
];
const protectedNames=/door|arch|window|shutter|grill|breeze|stairs?|steps?|ledge|curb|ladder|rail|fence|chainlink|wire|grate|balcon|plank|platform|glass|frame|handhold|gate/i;
const bytesOf=x=>Buffer.from(x.buffer,x.byteOffset,x.byteLength);

function simplify(src,xyz,norm,matrix,rule,quality) {
  // Use source positions only. Never prune disconnected components or move a vertex.
  if (src.length<36) return src;
  const columns=[0,4,8].map(i=>matrix.slice(i,i+3));
  // Row-sum bound of M^T M also covers non-uniform and sheared instances.
  const scale=Math.sqrt(Math.max(...columns.map(a=>columns.reduce((sum,b)=>
    sum+Math.abs(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]),0))));
  if (!Number.isFinite(scale)||scale<=0) return src;
  const limit=rule[2]/scale;
  const index=src.slice(),[map,count]=opt.compactMesh(index);
  const input=new Float32Array(count*3), shading=new Float32Array(count*3), original=new Uint32Array(count);
  for(let i=0;i<map.length;i++) {
    const j=map[i]; if(j===0xffffffff)continue;
    original[j]=i;
    for(let k=0;k<3;k++){input[j*3+k]=xyz[i*3+k];shading[j*3+k]=norm[i*3+k];}
  }
  const locks=new Uint8Array(count);
  for(const cost of [limit,limit,limit,.001/scale]) {
    const [out,error]=opt.simplifyWithAttributes(index,input,3,shading,3,[.001,.001,.001],locks,
      Math.max(12,3*Math.floor(src.length/3*rule[3])),cost,['LockBorder','ErrorAbsolute']);
    if(!out.length||out.length>=src.length||!(error<=cost))continue;
    const deviation=checkSurface(input,index,out,.005/scale,locks)*scale;
    if(!(deviation<=.005))continue;
    quality.worstMm=Math.max(quality.worstMm,deviation*1000);
    quality.changed++;
    return Uint32Array.from(out,i=>original[i]);
  }
  quality.kept++;
  return src;
}

export async function dustSurfacePass(raw,g) {
  await opt.ready;
  const bin=fs.readFileSync(raw.bin);
  const read=(key,Type)=>{
    const r=raw.records[key];
    return new Type(bin.buffer,bin.byteOffset+r.position,r.length/4);
  };
  const before=raw.meta.parts;
  const untouched=new Set();
  const quality={worstMm:0,changed:0,kept:0};
  const records=raw.records.map(r=>({...r}));
  const parts=before.map(p=>p.slice()), groups=new Map(), byClass={};
  const frozen=createHash('sha256'), unchanged=createHash('sha256');
  const uses=new Map(), indexUses=new Map();
  let fixed=0, protectedCount=0, total=0, original=0;
  for (const [pos,norm,idx] of before) {
    for(const key of [pos,norm])uses.set(key,(uses.get(key)||0)+1);
    indexUses.set(idx,(indexUses.get(idx)||0)+1);
  }
  function set(key,data){records[key]={key,data:bytesOf(data),length:data.byteLength};}
  for(const [i,[pos,norm,idx,uv,mat,matrix]] of before.entries()) {
    const name=g.materials[mat]?.name||'',m=raw.meta.materials[mat];
    const rule=classes.find(r=>r[1].test(name));
    const source=read(idx,Uint32Array);
    const protect=protectedNames.test(name)||uv!=null||m.mask!=null||['glass','rail','step','leaf'].includes(m.role);
    const editable=!!rule && !protect && indexUses.get(idx)===1;
    const next=editable?simplify(source,read(pos,Float32Array),read(norm,Float32Array),matrix,rule,quality):source;
    original+=source.length/3;total+=next.length/3;
    if (protect)protectedCount+=source.length/3;
    if(!editable) {
      fixed+=source.length/3;untouched.add(idx);
      frozen.update(bytesOf(source));
      continue;
    }
    const s=byClass[rule[0]]??={before:0,after:0};
    s.before+=source.length/3;s.after+=next.length/3;
    if(next!==source)set(idx,next);
    const key=pos+'/'+norm;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({pos,norm,idx,next,index:i});
  }
  for(const list of groups.values()){
    const {pos,norm}=list[0];
    if(uses.get(pos)!==list.length||uses.get(norm)!==list.length)continue;
    const xyz=read(pos,Float32Array), nrm=read(norm,Float32Array);
    const remap=new Uint32Array(xyz.length/3).fill(0xffffffff);
    let k=0;
    for(const {next} of list)for(const v of next)if(remap[v]===0xffffffff)remap[v]=k++;
    if(k>=xyz.length/3)continue;
    const x=new Float32Array(3*k),n=new Float32Array(3*k);
    for(let i=0;i<remap.length;i++){
      const j=remap[i];if(j===0xffffffff)continue;
      for(let d=0;d<3;d++){x[3*j+d]=xyz[3*i+d];n[3*j+d]=nrm[3*i+d];}
    }
    set(pos,x);set(norm,n);
    for(const {idx,next} of list) set(idx,Uint32Array.from(next,v=>remap[v]));
  }
  let bytes=0;
  for(const record of records){record.offset=bytes;bytes+=record.length;}
  for(const [pos,norm,idx,uv] of parts){
    if(untouched.has(idx)) {
      if(records[idx].data||records[pos].data||records[norm].data) throw Error('Untouched fragment shares a repacked attribute');
      unchanged.update(bytesOf(read(idx,Uint32Array)));
    }
    if(records[idx].data) {
      if(uv!=null||records[pos].length!==records[norm].length)throw Error('Unexpected cutout or attribute size');
      const buf=records[idx].data;
      for(const v of new Uint32Array(buf.buffer,buf.byteOffset,buf.length/4)){
        if(v>=records[pos].length/12)throw Error('Invalid compacted index');
      }
    }
  }
  const saved=original-total;
  if(saved<=0||bytes>=raw.meta.bytes)throw Error('No measured reduction');
  // Same attribute stream implies the same culling sphere in Three.js.
  // Coalesce compatible draws without welding a single railing or seam.
  const buckets=new Map(), draws=[];
  for(const part of parts){
    const [pos,norm,idx,uv,mat,matrix]=part;
    const style=raw.meta.materials[mat];
    if(style.role==='glass'||indexUses.get(idx)>1){draws.push(part);continue;}
    const key=JSON.stringify([pos,norm,uv,style,matrix]);
    if(!buckets.has(key)){buckets.set(key,[]);draws.push(part);}
    buckets.get(key).push(idx);
  }
  const streams=records.map(r=>[r.offset,r.length]);
  for(const list of buckets.values()) {
    if(list.length<2)continue;
    const blobs=list.map(idx=>records[idx].data??bytesOf(read(idx,Uint32Array)));
    const combined=Buffer.concat(blobs);
    set(list[0],combined);
    for(let n=1;n<list.length;n++)set(list[n],Buffer.alloc(0));
  }
  let packed=0;
  for(const r of records){r.offset=packed;streams[r.key]=[packed,r.length];packed+=r.length;}
  if(packed!==bytes||draws.reduce((n,p)=>n+streams[p[2]][1]/12,0)!==total)throw Error('Draw grouping changed count');
  const meta={...raw.meta,parts:draws,streams,bytes};
  const protectedHash=frozen.digest('hex');
  if(protectedHash!==unchanged.digest('hex'))throw Error('Protected index mismatch');
  return {...raw,meta,records,report:{original,total,saved,fixed,protectedCount,byClass,bytes,
    inputBytes:raw.meta.bytes,sourceParts:parts.length,draws:draws.length,protectedHash,quality}};
}
