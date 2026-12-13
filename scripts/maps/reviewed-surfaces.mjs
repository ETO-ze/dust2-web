// Export a single reviewed map. Source UV islands and material boundaries are
// retained; gapped boards, masked leaves and stair risers are separate surfaces.
import fs from 'node:fs';
import path from 'node:path';
import {Vector3, Matrix3} from 'three';
import {MeshoptSimplifier as opt} from 'three/addons/libs/meshopt_simplifier.module.js';

const colorByte = value => Math.max(0, Math.min(255, Math.round(value * 255)));
const linear = value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
const bounds = function(points, stride) {
  const low = Array(stride).fill(Infinity), high = Array(stride).fill(-Infinity);
  for (let i=0; i<points.length; i++) {
    const axis=i%stride; low[axis]=Math.min(low[axis],points[i]); high[axis]=Math.max(high[axis],points[i]);
  }
  return [low,high];
};

export class ReviewedSurfaces {
  constructor(plan, output, accessor) {
    this.plan=plan; this.output=output; this.accessor=accessor;
    this.batches=new Map(); this.counts=new Map();
    this.noStatic=new Set(plan.excludeNodes);
    this.norm=new Vector3(); this.normalMatrix=new Matrix3();
    this.pos=new Vector3();
  }

  add(primitive, source, matrix, index, samples, side) {
    if (!source || this.noStatic.has(index) || primitive.mode && primitive.mode!==4) return;
    const spec=this.plan.materials[primitive.material];
    if (!spec || spec.skip || source.fence) return;
    const get=this.accessor, attrs=primitive.attributes, raw=get(attrs.POSITION);
    const original=primitive.indices==null ? Uint32Array.from({length:raw.length/3},(_,i)=>i) : get(primitive.indices);
    // VRF shares entire model vertex streams across mesh fragments. Work in
    // the fragment's actual referenced vertices (also keeps simplification local).
    const indices=Uint32Array.from(original);
    const [remap, count]=opt.compactMesh(indices);
    const xyz=new Float32Array(count*3), uv=new Float32Array(count*2), rgb=new Uint8Array(count*3);
    const nrm=attrs.NORMAL==null?null:get(attrs.NORMAL);
    const texCoords=attrs.TEXCOORD_0==null?null:get(attrs.TEXCOORD_0);
    const normal=this.norm, pos=this.pos;
    this.normalMatrix.getNormalMatrix(matrix);
    const nativeUv=Boolean(spec.image && texCoords);
    const wrap=t=>Math.min(side-1,Math.floor((t-Math.floor(t))*side));
    for (let i=0; i<remap.length; i++) {
      const j=remap[i]; if(j===0xffffffff)continue;
      pos.fromArray(raw,i*3).applyMatrix4(matrix); pos.toArray(xyz,j*3);
      if(texCoords){uv[j*2]=texCoords[i*2];uv[j*2+1]=texCoords[i*2+1];}
      if(nrm)normal.fromArray(nrm,i*3).applyNormalMatrix(this.normalMatrix);else normal.set(0,1,0);
      // Gentle sky fill keeps surfaces legible without facet-colouring every triangle.
      const light=.80+.14*Math.max(0,normal.y)+.09*Math.max(0,.46*normal.z+.78*normal.y+.42*normal.x);
      const pixel=texCoords && source.offset>=0 ? source.offset+4*(wrap(uv[j*2+1])*side+wrap(uv[j*2])) : -1;
      for(let k=0;k<3;k++){
        const local=pixel>=0 && samples[pixel+3]>=95 ? .58*samples[pixel+k]+.42*spec.color[k] : spec.color[k];
        const channel=nativeUv ? 1 : linear(local/255);
        rgb[j*3+k]=colorByte(channel*light*spec.tint[k]);
      }
    }
    const [lo,hi]=bounds(xyz,3),extent=Math.max(...hi.map((v,k)=>v-lo[k]));
    let simplified=indices;
    if(indices.length>24 && extent>.002){
      const target=Math.max(12,3*Math.floor(indices.length/3*spec.ratio));
      // In metres. Never use the disconnected-triangle/sloppy fallback. Preserve
      // original UV seams and apertures on the marked architectural pieces.
      const options=['ErrorAbsolute','Permissive'];
      if(spec.relief)options.push('Prune');
      simplified=opt.simplify(indices,xyz,3,target,spec.error,options)[0];
      if(!simplified.length)simplified=indices;
    }
    const [used,n]=opt.compactMesh(simplified);
    const cx=(lo[0]+hi[0])*.5,cz=(lo[2]+hi[2])*.5;
    const sector=Math.floor(cx/32)+'_'+Math.floor(cz/32);
    const key=(nativeUv?'paint_'+spec.image+'_'+spec.mask:'base')+'_'+sector;
    let batch=this.batches.get(key);
    if(!batch){batch={key,material:nativeUv?spec:null,xyz:[],rgb:[],uv:[],index:[],sourceIds:[],vertices:0};this.batches.set(key,batch);}
    const base=batch.vertices;batch.vertices+=n;
    const outPos=new Float32Array(n*3),outRgb=new Uint8Array(n*4),outUv=nativeUv?new Float32Array(n*2):null;
    for(let v=0;v<used.length;v++){
      const dest=used[v];if(dest===0xffffffff)continue;
      for(let k=0;k<3;k++){outPos[dest*3+k]=xyz[v*3+k];outRgb[dest*4+k]=rgb[v*3+k];}
      outRgb[dest*4+3]=255;
      if(outUv){outUv[dest*2]=uv[v*2];outUv[dest*2+1]=uv[v*2+1];}
    }
    batch.xyz.push(outPos);batch.rgb.push(outRgb);if(outUv)batch.uv.push(outUv);
    batch.sourceIds.push(new Uint16Array(n).fill(primitive.material));
    const mirrored=matrix.determinant()<0;
    for(let k=0;k<simplified.length;k+=3){
      if(mirrored){const tmp=simplified[k+1];simplified[k+1]=simplified[k+2];simplified[k+2]=tmp;}
      simplified[k]+=base;simplified[k+1]+=base;simplified[k+2]+=base;
    }
    batch.index.push(simplified);
    const group=this.counts.get(spec.role)||{source:0,triangles:0,fragments:0};
    group.source+=original.length/3; group.triangles+=simplified.length/3;group.fragments++;
    this.counts.set(spec.role,group);
  }

  write() {
    const old=JSON.parse(fs.readFileSync(path.join(this.plan.base,'map.gltf'))),oldBin=fs.readFileSync(path.join(this.plan.base,'map.bin'));
    const doc={asset:{version:'2.0',generator:'Dust II map studio / reviewed Source surfaces'},extensionsUsed:['KHR_mesh_quantization','KHR_materials_unlit'],extensionsRequired:['KHR_mesh_quantization'],
      scene:0,scenes:[{nodes:[]}],nodes:old.nodes.map(n=>({name:n.name})),meshes:[],materials:structuredClone(old.materials),
      buffers:[{uri:'map.bin',byteLength:0}],bufferViews:[],accessors:[],textures:[],images:[],
      extras:{source:'visible-gltf',reviewedSource:this.plan.hash,reviewedSurfaces:Object.fromEntries(this.counts),visibleTriangles:0,outputTriangles:0}};
    const chunks=[];let offset=0;
    function view(bytes, attrs) {
      const pad=(4-offset%4)%4;if(pad){chunks.push(Buffer.alloc(pad));offset+=pad;}
      const src=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      const id=doc.bufferViews.push({...attrs,buffer:0,byteOffset:offset,byteLength:src.length})-1;
      chunks.push(src);offset+=src.length;return id;
    }
    function emit(bytes, attrs, target, stride) {
      const layout={target};if(stride)layout.byteStride=stride;
      return doc.accessors.push({...attrs,bufferView:view(bytes,layout)})-1;
    }
    const accessors=new Map();
    const copyAccessor=id=>{
      if(accessors.has(id))return accessors.get(id);
      const a=old.accessors[id],v=old.bufferViews[a.bufferView],off=v.byteOffset||0;
      const next=doc.accessors.push({...a,bufferView:view(oldBin.subarray(off,off+v.byteLength),v)})-1;
      accessors.set(id,next);return next;
    };
    // Keep original indices for network-synchronised breakables and moving doors.
    // Wire fences also keep their validated cutout material and geometry.
    old.nodes.forEach((n,i)=>{
      if(n.name.startsWith('tile_') || n.mesh==null)return;
      const mesh=structuredClone(old.meshes[n.mesh]);
      for(const p of mesh.primitives){p.indices=copyAccessor(p.indices);for(const key in p.attributes)p.attributes[key]=copyAccessor(p.attributes[key]);}
      doc.nodes[i]={...n,mesh:doc.meshes.push(mesh)-1};doc.scenes[0].nodes.push(i);
    });
    const matCache=new Map(),imageCache=new Map();
    function material(spec,sector){
      // Quantised UV transforms belong to the batch; texture bytes are shared.
      const key=spec?sector:'base';
      if(matCache.has(key))return matCache.get(key);
      const mat={name:spec?spec.role:'Source architectural colour',doubleSided:true,extensions:{KHR_materials_unlit:{}},
        pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:1}};
      if(spec){
        if(!imageCache.has(spec.image)){
          const img=doc.images.push({uri:spec.image})-1;imageCache.set(spec.image,doc.textures.push({source:img})-1);
        }
        mat.pbrMetallicRoughness.baseColorTexture={index:imageCache.get(spec.image)};
        mat.extras={sourcePropAlbedo:true};
        if(spec.mask){mat.alphaMode='MASK';mat.alphaCutoff=spec.mask;}
      }
      const id=doc.materials.push(mat)-1;matCache.set(key,id);return id;
    }
    function join(parts,Type){
      const all=new Type(parts.reduce((a,b)=>a+b.length,0));let at=0;
      for(const part of parts){all.set(part,at);at+=part.length;}return all;
    }
    const trace=this.plan.tracePigments?{}:null;
    for(const b of this.batches.values()){
      const parts=fuseSurface(b,join, this.plan);
      if(trace&&parts.pigments)trace[b.key]=Array.from(parts.pigments);
      const {xyz,rgba,uv,indices}=parts,n=xyz.length/3,[low,high]=bounds(xyz,3);
      const size=high.map((v,i)=>Math.max(.00001,v-low[i])),q=new Uint16Array(n*4);
      for(let i=0;i<n;i++)for(let k=0;k<3;k++)q[4*i+k]=Math.round((xyz[3*i+k]-low[k])/size[k]*65535);
      const attr={POSITION:emit(q,{type:'VEC3',count:n,componentType:5123,normalized:true,min:[0,0,0],max:size.map((s,k)=>Math.round((high[k]-low[k])/s*65535))},34962,8),
        COLOR_0:emit(rgba,{type:'VEC4',count:n,componentType:5121,normalized:true},34962)};
      const matIndex=material(b.material,b.key);
      if(b.material){
        const [umin,umax]=bounds(uv,2),span=umax.map((v,k)=>Math.max(1e-7,v-umin[k]));
        // Keep quantisation below half a texel at the maximum published size.
        if(Math.max(...span)<=120){
          const quv=Uint16Array.from(uv,(v,k)=>Math.round((v-umin[k%2])/span[k%2]*65535));
          attr.TEXCOORD_0=emit(quv,{type:'VEC2',count:n,componentType:5123,normalized:true},34962);
          if(!doc.extensionsUsed.includes('KHR_texture_transform'))doc.extensionsUsed.push('KHR_texture_transform');
          doc.materials[matIndex].pbrMetallicRoughness.baseColorTexture.extensions={KHR_texture_transform:{offset:umin,scale:span}};
        }else attr.TEXCOORD_0=emit(uv,{type:'VEC2',count:n,componentType:5126},34962);
      }
      const short=n<=65535,ix=short?Uint16Array.from(indices):indices;
      const name='tile_review_'+b.key,prim={attributes:attr,material:matIndex,
        indices:emit(ix,{type:'SCALAR',count:ix.length,componentType:short?5123:5125},34963)};
      const mesh=doc.meshes.push({name,primitives:[prim]})-1;
      doc.scenes[0].nodes.push(doc.nodes.push({name,mesh,translation:low,scale:size})-1);
    }
    for(const card of this.counts.values())doc.extras.visibleTriangles+=card.source;
    for(const m of doc.meshes)for(const p of m.primitives)doc.extras.outputTriangles+=doc.accessors[p.indices].count/3;
    doc.extras.baseColorImages=doc.images.length;
    doc.buffers[0].byteLength=offset;
    fs.mkdirSync(this.output,{recursive:true});
    if(trace)fs.writeFileSync(path.join(this.output,'source-pigments.json'),JSON.stringify(trace));
    fs.writeFileSync(path.join(this.output,'map.bin'),Buffer.concat(chunks));
    fs.writeFileSync(path.join(this.output,'map.gltf'),JSON.stringify(doc));
    console.log(JSON.stringify({triangles:doc.extras.outputTriangles,images:doc.images.length,batches:doc.meshes.length,bytes:offset,roles:[...this.counts.keys()]}));
  }
}

// Join source fragments on a shared surface, then collapse interior edges.
// A texture seam has two UVs at the same position and remains split. A tread
// and its riser share a hard edge; that edge remains pinned while their flat
// interiors can become broad faces. Opposite sides of thin planks stay apart.
function fuseSurface(b,join,plan) {
  const source=join(b.xyz,Float32Array),colors=join(b.rgb,Uint8Array);
  const tex=b.material?join(b.uv,Float32Array):null,ix=join(b.index,Uint32Array);
  const sourceIds=join(b.sourceIds,Uint16Array);
  const pigments=plan.tracePigments&&(!tex||plan.traceTexturedPigments)?[]:null;
  const remap=new Uint32Array(source.length/3),unique=new Map(),points=[],rgba=[],coords=[];
  for(let i=0;i<remap.length;i++){
    const p=i*3,c=i*4,u=i*2;
    let key=sourceIds[i]+'/'+Math.round(source[p]*2000)+','+Math.round(source[p+1]*2000)+','+Math.round(source[p+2]*2000);
    key+=tex?'/'+Math.round(tex[u]*2048)+','+Math.round(tex[u+1]*2048):
      '';
    let id=unique.get(key);
    if(id===undefined){
      id=points.length/3;unique.set(key,id);points.push(source[p],source[p+1],source[p+2]);
      if(pigments)pigments.push(sourceIds[i]);
      rgba.push(colors[c],colors[c+1],colors[c+2],255);
      if(tex)coords.push(tex[u],tex[u+1]);
    }
    remap[i]=id;
  }
  for(let k=0;k<ix.length;k++)ix[k]=remap[ix[k]];
  const xyz=Float32Array.from(points),count=xyz.length/3;
  let locked=null;
  if(b.material?.step && !b.material.relief){
    const sides=new Uint8Array(count);
    for(let i=0;i<ix.length;i+=3){
      const a=ix[i]*3,d=ix[i+1]*3,e=ix[i+2]*3;
      const ux=xyz[d]-xyz[a],uy=xyz[d+1]-xyz[a+1],uz=xyz[d+2]-xyz[a+2];
      const vx=xyz[e]-xyz[a],vy=xyz[e+1]-xyz[a+1],vz=xyz[e+2]-xyz[a+2];
      const ny=uz*vx-ux*vz,l=Math.hypot(uy*vz-uz*vy,ny,ux*vy-uy*vx);
      const kind=ny>.94*l?1:Math.abs(ny)<.18*l?2:0;
      for(let j=0;j<3;j++)sides[ix[i+j]]|=kind;
    }
    locked=Uint8Array.from(sides,k=>k===3?1:0);
  }
  const uv=Float32Array.from(coords);
  const attrs=tex?uv:Float32Array.from({length:count*3},(_,i)=>rgba[Math.floor(i/3)*4+i%3]/255);
  const target=Math.max(3,Math.floor(ix.length/3*(tex ? .26 : .16))*3);
  const error=b.material?b.material.error:plan.error;
  const weights=tex?[.001,.001]:[.08,.1,.08];
  let reduced;
  if(!tex||b.material?.relief||b.material?.step){
    const flags=['ErrorAbsolute','Permissive'];
    if(!b.material?.step||b.material?.relief)flags.push('Prune');
    const [length]=opt.simplifyWithUpdate(ix,xyz,3,attrs,tex?2:3,weights,locked,target,error,flags);
    reduced=ix.subarray(0,length);
  }else{
    [reduced]=opt.simplifyWithAttributes(ix,xyz,3,attrs,tex?2:3,weights,locked,target,error,['ErrorAbsolute','Permissive']);
  }
  const next=reduced.length?reduced:ix,[used,n]=opt.compactMesh(next);
  const result={xyz:new Float32Array(n*3),rgba:new Uint8Array(n*4),uv:new Float32Array(tex?n*2:0),indices:next};
  if(pigments)result.pigments=new Uint16Array(n);
  for(let i=0;i<used.length;i++){
    const j=used[i];if(j===0xffffffff)continue;
    if(pigments)result.pigments[j]=pigments[i];
    for(let k=0;k<3;k++)result.xyz[j*3+k]=xyz[i*3+k];
    for(let k=0;k<3;k++)result.rgba[j*4+k]=tex?rgba[i*4+k]:colorByte(attrs[i*3+k]);
    result.rgba[j*4+3]=255;
    if(tex){result.uv[j*2]=uv[i*2];result.uv[j*2+1]=uv[i*2+1];}
  }
  return result;
}
