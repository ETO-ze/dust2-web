import {
  Box3, BufferAttribute, BufferGeometry, DataArrayTexture, DynamicDrawUsage, Frustum, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, Mesh, PropertyBinding, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';
import {matchesLayout} from './map-reflections.js';
import {distantCity} from './distant-city.js';
import {registerSiteSurface} from './wall-site-signs.js';

// The downloadable map remains authoritative for collisions and navigation.
// These arrays belong to one exact static render export. Parse and prepare
// the whole operation before changing any geometry already in the scene.
const limit=36*1024*1024;
const observerStep=2;
const check=value=>{if(!value)throw Error('地图修补数据与当前版本不符');};
const integer=(v,lo,hi)=>Number.isSafeInteger(v)&&v>=lo&&v<=hi;
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let b=0;b<8;b++) n=n&1 ? (n>>>1)^0xedb88320 : n>>>1;
  return n;
});

export function renderChecksum(buffer) {
  let crc=-1;
  const bytes=new Uint8Array(buffer);
  for(let i=0;i<bytes.length;i++) crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
  return (crc^-1)>>>0;
}

export function parseRepairs(raw,doc,buffer,id) {
  check(raw instanceof Uint8Array && raw.length>=4 && raw.length<=limit);
  const n=new DataView(raw.buffer,raw.byteOffset).getUint32(0,true);
  check(n>0 && n<3000000 && n+4<=raw.length);
  const header=JSON.parse(new TextDecoder().decode(raw.subarray(4,4+n)));
  check(header.id===id && matchesLayout(id,header.layout) && header.layout===doc.extras?.reviewedSource &&
    header.length===buffer.byteLength && header.crc===renderChecksum(buffer));
  check(Array.isArray(header.edits)&&Array.isArray(header.cells)&&header.cells.length<=12000);
  const seen=new Set();
  let at=4+((n+3)&~3);
  function take(Type,len) {
    const bytes=Type.BYTES_PER_ELEMENT*len;
    check(at+bytes<=raw.length);
    const offset=raw.byteOffset+at;
    const result=offset%Type.BYTES_PER_ELEMENT===0 ? new Type(raw.buffer,offset,len) :
      new Type(Uint8Array.from(raw.subarray(at,at+bytes)).buffer);
    at+=bytes;
    return result;
  }
  const edits=header.edits.map(([i,nv,nf,deleted,paint])=>{
    const node=doc.nodes[i];
    const courtyard=id==='de_inferno' && node?.name==='de_inferno-refitted-props';
    check(integer(i,0,doc.nodes.length-1) && !seen.has(i) && (courtyard || /^tile_review_base_-?\d+_-?\d+(?:_\d+)?$/.test(node?.name)) &&
      integer(nv,1,65535) && integer(nf,1,65535) && integer(deleted,0,nf) && integer(paint,0,1));
    seen.add(i);
    const mesh=doc.meshes[node.mesh];
    const p=mesh?.primitives?.[0];
    check(mesh?.primitives.length===1 && (p.mode??4)===4 && doc.accessors[p.indices]?.count===3*nf &&
      doc.accessors[p.attributes.POSITION]?.count===nv && doc.accessors[p.attributes.COLOR_0]?.count===nv);
    const drop=take(Uint16Array,deleted);
    for(let j=0;j<deleted;j++)check(drop[j]<nf && (!j||drop[j-1]<drop[j]));
    return {name:node.name,nv,nf,drop,paint:paint?take(Uint8Array,4*nv):null};
  });
  let vertices=0,triangles=0;
  const surfaces=(header.paint??[]).map(([i,nv,nf,count,faces])=>{
    const node=doc.nodes[i],mesh=doc.meshes[node?.mesh],p=mesh?.primitives?.[0];
    check(integer(i,0,doc.nodes.length-1) && !seen.has(i) && /^tile_review_paint_prop-[a-f0-9]{16}\.webp_/.test(node?.name) &&
      integer(nv,1,65535) && integer(nf,1,65535) && integer(count,3,65534) && integer(faces,1,160000) &&
      mesh?.primitives.length===1 && (p.mode??4)===4 && doc.accessors[p.indices]?.count===3*nf &&
      ['POSITION','COLOR_0','TEXCOORD_0'].every(a=>doc.accessors[p.attributes[a]]?.count===nv));
    seen.add(i);
    const pos=take(Int32Array,count*3),uv=take(Float32Array,count*2);
    const color=take(Uint8Array,count*4),index=take(Uint16Array,faces*3);
    check(pos.every(v=>Math.abs(v)<1000000) && uv.every(v=>Math.abs(v)<8192) && index.every(v=>v<count));
    vertices+=count;
    triangles+=faces;
    return {name:PropertyBinding.sanitizeNodeName(node.name),nv,nf,pos,uv,color,index};
  });
  const [side=0,layers=0,imageBytes=0,imageCRC]=header.sheets??[];
  check(!header.sheets || ([288,320,336,352,368,384,416,448,512].includes(side) && integer(layers,1,Math.floor(2048**2/side**2)) &&
    integer(imageBytes,16,4*1024*1024) && integer(imageCRC,0,0xffffffff)));
  const cells=header.cells.map(([kind,x,y,z,step,nv,nf],slot)=>{
    const precise=kind===1 && step===0 && x===0 && y===0 && z===0;
    check(integer(kind,0,layers?5:3) && [x,y,z].every(v=>integer(v,-1000000,1000000)) &&
      (precise||integer(step,1,32))&&integer(nv,3,65534)&&integer(nf,1,45000));
    const pos=take(precise?Float32Array:Uint16Array,nv*3),rgba=take(Uint8Array,nv*4),index=take(Uint16Array,nf*3);
    if(precise) check(pos.every(v=>Math.abs(v)<1000));
    for(let j=0;j<index.length;j++) check(index[j]<nv);
    vertices+=nv;
    triangles+=nf;
    const uv=kind>=4?take(Uint16Array,nv*3):null;
    if(uv) {
      for(let k=2;k<uv.length;k+=3) check(uv[k]<layers);
      for(let k=0;k<index.length;k+=3) {
        const sheet=uv[3*index[k]+2];
        check(sheet===uv[3*index[k+1]+2] && sheet===uv[3*index[k+2]+2]);
      }
    }
    return {kind,x,y,z,step,nv,nf,pos,rgba,index,slot,uv};
  });
  let zones=null;
  if(header.zones) {
    check(header.zoneStep===observerStep && Array.isArray(header.zones) && header.zones.length<=12000);
    zones=new Map();
    const stride=(cells.length+7)>>3;
    for(const key of header.zones) {
      check(integer(key,-536870912,536870912) && !zones.has(key));
      zones.set(key,take(Uint8Array,stride).slice());
    }
  }
  const sheets=layers?{side,layers,bytes:take(Uint8Array,imageBytes)}:null;
  if(sheets)check(cells.some(c=>c.kind===4) && renderChecksum(sheets.bytes)===imageCRC);
  check(at===raw.length && cells.length && vertices<=1600000 && triangles<=1600000);
  return {id,edits,surfaces,cells,vertices,triangles,zones,zoneStep:header.zoneStep,sheets};
}

// One bounded texture array shared by all the newly coloured fixtures.
// Decode before editing the scene so a malformed image leaves the old map
// complete. Resample each layer separately to keep the mip chains isolated.
async function decodeSheets({side,layers,bytes},compact,signal) {
  const size=compact?side/2:side;
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/webp'}),{colorSpaceConversion:'none'});
  const canvas=document.createElement('canvas');
  try {
    signal.throwIfAborted();
    // A single-column strip can exceed mobile canvas height. Larger sets
    // are stored in row-major pairs without increasing the array budget.
    const columns=side*layers>8192?2:1;
    check(bitmap.width===side*columns && bitmap.height===side*Math.ceil(layers/columns));
    canvas.width=canvas.height=size;
    const g=canvas.getContext('2d',{willReadFrequently:true});
    const pixels=new Uint8Array(layers*size*size*4);
    for(let i=0;i<layers;i++) {
      // Transparent sign cutouts must not inherit pixels from the last layer.
      g.clearRect(0,0,size,size);
      g.drawImage(bitmap,i%columns*side,Math.floor(i/columns)*side,side,side,0,0,size,size);
      pixels.set(g.getImageData(0,0,size,size).data,i*size*size*4);
    }
    return {pixels,size,layers};
  } finally {
    bitmap.close();
    canvas.width=canvas.height=0;
  }
}

// A steady download on a phone can take longer than the no-progress
// timeout. Bound both the byte count and the total time, and restart
// the shorter timeout only when the response makes forward progress.
const packedLimit=16*1024*1024;
async function readPatch(res,signal,progress) {
  const expected=Number(res.headers?.get('Content-Length')||0);
  check(integer(expected,0,packedLimit));
  if(!res.body?.getReader)return new Uint8Array(await res.arrayBuffer());
  const reader=res.body.getReader();
  try {
    let data=new Uint8Array(expected||65536),n=0;
    while(true) {
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done)break;
      if(!value.length)continue;
      const end=n+value.length;
      check(end<=packedLimit);
      if(end>data.length){
        const larger=new Uint8Array(Math.min(packedLimit,Math.max(end,data.length*2)));
        larger.set(data);
        data=larger;
      }
      data.set(value,n);
      n=end;
      progress();
    }
    return data.subarray(0,n);
  } finally {
    reader.releaseLock();
  }
}

export async function loadRepairs(id,doc,buffer,inflate,signal,compact=false) {
  if(!matchesLayout(id,doc.extras?.reviewedSource))return null;
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  let idle;
  const progress=()=>{
    clearTimeout(idle);
    idle=setTimeout(cancel,15000);
  };
  const timer=setTimeout(cancel,90000);
  progress();
  signal?.addEventListener('abort',cancel,{once:true});
  try {
    signal?.throwIfAborted();
    const url=new URL(`./map-repairs/${id}.bin`,import.meta.url);
    const res=await fetch(url,{signal:controller.signal,cache:'force-cache'});
    if (!res.ok) return null;
    const bytes=await readPatch(res,controller.signal,progress);
    check(bytes.length>=9 && bytes.length<=packedLimit && String.fromCharCode(...bytes.subarray(0,4))==='MRF1');
    const count=new DataView(bytes.buffer).getUint32(4,true);
    check(count>=4 && count<=limit);
    const raw=await inflate(bytes.subarray(8),count,controller.signal);
    const patch=parseRepairs(raw,doc,buffer,id);
    if(patch.sheets)patch.sheets=await decodeSheets(patch.sheets,compact,controller.signal);
    controller.signal.throwIfAborted();
    return {...patch,bytes:bytes.byteLength};
  } catch {
    cancel();
    signal?.throwIfAborted();
    return null;
  } finally {
    clearTimeout(idle);
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}

// Freeze a conservative visibility set while the view moves slightly.
// For a plane at the last eye, the change in signed distance at any point
// is bounded by the offset change there plus |delta normal| * distance.
// Use the farthest box corner for that distance, including near/far planes.
// No frame interval assumptions: a teleport, FOV or zone change is safe.
const normalSlack=.042,offsetSlack=.114;
function insideGuard(box,planes,eye) {
  const a=box.min,b=box.max;
  const x=Math.max(b.x-eye.x,eye.x-a.x);
  const y=Math.max(b.y-eye.y,eye.y-a.y);
  const z=Math.max(b.z-eye.z,eye.z-a.z);
  const margin=offsetSlack+normalSlack*Math.sqrt(x*x+y*y+z*z)+.0001;
  for(const p of planes){
    const n=p.normal;
    if(n.x*(n.x<0?a.x:b.x)+n.y*(n.y<0?a.y:b.y)+n.z*(n.z<0?a.z:b.z)+p.constant < -margin)return false;
  }
  return true;
}

function withinGuard(frustum,guard,eye) {
  for(let i=0;i<6;i++) {
    const current=frustum.planes[i],saved=guard.planes[i];
    if(current.normal.distanceToSquared(saved.normal)>normalSlack*normalSlack ||
       Math.abs(current.distanceToPoint(eye)-saved.distanceToPoint(eye))>offsetSlack)return false;
  }
  return true;
}

// One indexed draw per batch. Separate bounding boxes let the renderer
// reject entire groups of small parts without issuing a draw for each prop.
function buildBatch(cells,material,inverse,ordinal) {
  const nv=cells.reduce((n,c)=>n+c.nv,0),nf=cells.reduce((n,c)=>n+c.nf,0);
  const xyz=new Float32Array(3*nv),color=new Uint8Array(4*nv);
  const all=new Uint16Array(nf*3);
  const coords=cells[0].kind>=4?new Uint16Array(3*nv):null;
  const parts=[];
  const v=new Vector3();
  let start=0,first=0;
  for(const c of cells) {
    const box=new Box3();
    for(let j=0;j<c.nv;j++) {
      const k=j*3;
      if(c.step===0)v.fromArray(c.pos,k);
      else v.set((c.x+c.step*c.pos[k])*.001,(c.y+c.step*c.pos[k+1])*.001,(c.z+c.step*c.pos[k+2])*.001);
      box.expandByPoint(v);
      v.applyMatrix4(inverse).toArray(xyz,(start+j)*3);
    }
    color.set(c.rgba,4*start);
    if(coords)coords.set(c.uv,3*start);
    for(let k=0;k<c.index.length;k++)all[first+k]=start+c.index[k];
    parts.push({box:box.expandByScalar(.03),source:all.subarray(first,first+c.index.length),
      active:true,byte:c.slot>>3,bit:1<<(c.slot&7)});
    first+=c.index.length;
    start+=c.nv;
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(xyz,3));
  if(coords)g.setAttribute('repairUV',new BufferAttribute(coords,3));
  g.setAttribute('color',new BufferAttribute(color,4,true));
  const idx=new BufferAttribute(all.slice(),1).setUsage(DynamicDrawUsage);
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mesh=new Mesh(g,material);
  mesh.name='static_refit_'+ordinal;
  if([0,1,4].includes(cells[0].kind))registerSiteSurface(mesh,parts.map(p=>p.box),true);
  if(cells[0].kind===3) {
    mesh.renderOrder=810;
    mesh.userData.exterior=true;
  }
  mesh.frustumCulled=false;
  function update(frustum,zone,eye) {
    // Cells before the first visibility change keep exactly the same offset.
    // Dropping only trailing cells needs a new draw count and no GL transfer.
    let dirty=-1,cursor=0;
    for(const p of parts) {
      const active=(!zone || (zone[p.byte]&p.bit)!==0) && insideGuard(p.box,frustum.planes,eye);
      if(active!==p.active){
        p.active=active;
        if(dirty<0)dirty=cursor;
      }
      if(active){
        if(dirty>=0)idx.array.set(p.source,cursor);
        cursor+=p.source.length;
      }
    }
    if(dirty<0)return;
    g.setDrawRange(0,cursor);
    mesh.visible=cursor!==0;
    if(cursor>dirty) {
      // A second camera update can arrive before the renderer flushes this one.
      const offset=Math.min(dirty,idx.updateRanges[0]?.start??dirty);
      idx.clearUpdateRanges();
      idx.addUpdateRange(offset,cursor-offset);
      idx.needsUpdate=true;
    }
  }
  return {mesh,update};
}

function prepareEdit(root,{name,nv,nf,drop,paint}) {
  const mesh=root.getObjectByName(name),g=mesh?.geometry;
  check(mesh?.isMesh && !mesh.children.length && !mesh.isSkinnedMesh && !mesh.isInstancedMesh &&
    g?.index?.count===nf*3 && g.attributes.position?.count===nv && g.attributes.color?.count===nv &&
    !g.groups.length && !g.drawRange.start && g.drawRange.count===Infinity && !mesh.material.map);
  const original=g.index.array;
  let next=null;
  if(drop.length){
    const kept=new original.constructor(original.length-drop.length*3);
    let dest=0,src=0;
    for(const face of drop) {
      const stop=face*3;
      kept.set(original.subarray(src,stop),dest);
      dest+=stop-src;
      src=stop+3;
    }
    kept.set(original.subarray(src),dest);
    next=new BufferAttribute(kept,1);
  }
  const c=paint?new BufferAttribute(paint.slice(),4,true):null;
  return ()=>{
    if(next) g.setIndex(next);
    if(c) g.setAttribute('color',c);
  };
}

// Keep the original texture, KHR transform, alpha test and baked colour space.
// Positions are in map metres. Transform them back to this particular tile.
function prepareSurface(root,{name,nv,nf,pos,uv,color,index}) {
  const mesh=root.getObjectByName(name),g=mesh?.geometry;
  check(mesh?.isMesh && !mesh.children.length && !mesh.isSkinnedMesh && !mesh.isInstancedMesh &&
    g?.index?.count===nf*3 && g.attributes.position?.count===nv && g.attributes.color?.count===nv &&
    g.attributes.uv?.count===nv && !g.groups.length && !g.drawRange.start &&
    g.drawRange.count===Infinity && mesh.material.map && !mesh.material.transparent);
  const points=new Float32Array(pos.length);
  const v=new Vector3(),inverse=mesh.matrixWorld.clone().invert();
  for(let i=0;i<pos.length;i+=3) {
    v.fromArray(pos,i).multiplyScalar(.001).applyMatrix4(inverse).toArray(points,i);
  }
  const attr=new BufferAttribute(points,3),tex=new BufferAttribute(uv.slice(),2);
  const tint=new BufferAttribute(color.slice(),4,true),faces=new BufferAttribute(index.slice(),1);
  return ()=>{
    g.setAttribute('position',attr);
    g.setAttribute('uv',tex);
    g.setAttribute('color',tint);
    g.setIndex(faces);
    g.computeBoundingSphere();
    g.computeBoundingBox();
  };
}

// A backing comes from the solid source silhouette, including jambs and
// risers. Bias only its depth, never its projected edges. A neighbouring
// finished surface always wins where both overlap, including at grazing angles.
function behindFinish(base) {
  const backing=base.clone();
  const decorate=base.onBeforeCompile;
  backing.customProgramCacheKey=()=>base.customProgramCacheKey()+'/seam';
  backing.onBeforeCompile=(shader,renderer)=>{
    decorate.call(backing,shader,renderer);
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
      #include <project_vertex>
      gl_Position.z -= projectionMatrix[3][2] * .026;
    `);
  };
  return backing;
}

// These are the original, static window panes. Keep views through a
// transom, broken areas in the pane, and all playable openings intact.
function glazing(base) {
  const glass=base.clone();
  glass.onBeforeCompile=base.onBeforeCompile;
  glass.customProgramCacheKey=()=>base.customProgramCacheKey()+'/glazing';
  glass.transparent=true;
  glass.forceSinglePass=true;
  glass.opacity=.29;
  glass.alphaTest=0;
  glass.depthWrite=false;
  return glass;
}

function propTexture({pixels,size,layers}) {
  check(pixels?.length===4*size*size*layers);
  const texture=new DataArrayTexture(pixels,size,size,layers);
  texture.name='Static prop albedo';
  texture.colorSpace=SRGBColorSpace;
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.magFilter=LinearFilter;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.generateMipmaps=true;
  texture.needsUpdate=true;
  return texture;
}

function propMaterial(base,texture,overlay=false) {
  const paint=base.clone(),decorate=base.onBeforeCompile;
  if(overlay){
    paint.transparent=true;
    paint.depthWrite=false;
    paint.polygonOffset=true;
    paint.polygonOffsetFactor=-1;
    paint.polygonOffsetUnits=-1;
    paint.forceSinglePass=true;
  }
  paint.customProgramCacheKey=()=>base.customProgramCacheKey()+(overlay?'/sign-colour':'/prop-colour');
  paint.onBeforeCompile=(shader,renderer)=>{
    decorate.call(paint,shader,renderer);
    shader.uniforms.propAlbedo={value:texture};
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`
      #include <common>
      attribute vec3 repairUV;
      varying vec3 propCoord;
    `).replace('#include <begin_vertex>',`
      #include <begin_vertex>
      propCoord=vec3(repairUV.xy*(1./4096.),repairUV.z);
    `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`
      #include <common>
      uniform highp sampler2DArray propAlbedo;
      varying vec3 propCoord;
    `).replace('#include <map_fragment>',`
      #include <map_fragment>
      vec4 propSample=texture(propAlbedo,propCoord);
      diffuseColor.rgb*=propSample.rgb;
      ${overlay?'diffuseColor.a*=propSample.a;':''}
    `);
  };
  // The opaque batch owns the shared array. A valid patch always has one.
  if(!overlay)paint.addEventListener('dispose',()=>texture.dispose());
  return paint;
}

export function installRepairs(root,patch) {
  if(!patch)return null;
  const batches=[];
  let backing,glass,city,paint,signs,texture;
  try {
    const edits=patch.edits.map(e=>prepareEdit(root,e));
    for(const surface of patch.surfaces)edits.push(prepareSurface(root,surface));
    let base;
    root.traverse(o=>{
      if(!base && o.name.startsWith('tile_review_base_') && o.isMesh && !o.material.map &&
         o.material.isMeshBasicMaterial && o.material.visible && o.material.vertexColors)base=o.material;
    });
    check(base);
    const inverse=root.matrixWorld.clone().invert();
    let group=[],vertices=0;
    function flush(){
      if(group.length){
        let material=base;
        if(group[0].kind===1)material=backing??=behindFinish(base);
        if(group[0].kind===2)material=glass??=glazing(base);
        if(group[0].kind>=4)texture??=propTexture(patch.sheets);
        if(group[0].kind===4)material=paint??=propMaterial(base,texture);
        if(group[0].kind===5)material=signs??=propMaterial(base,texture,true);
        batches.push(buildBatch(group,material,inverse,batches.length));
      }
      group=[]; vertices=0;
    }
    for(const c of patch.cells) {
      if(vertices+c.nv>=65535 || (group.length&&group[0].kind!==c.kind))flush();
      group.push(c);
      vertices+=c.nv;
    }
    flush();
    for(const {mesh} of batches){
      root.add(mesh);
      mesh.updateWorldMatrix(true,false);
    }
    if(patch.id==='de_vertigo'){
      city=distantCity(inverse);
      root.add(city);
      city.updateWorldMatrix(true,false);
    }
    for(const commit of edits)commit();
  } catch {
    for(const {mesh} of batches) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    backing?.dispose();
    glass?.dispose();
    signs?.dispose();
    if(paint)paint.dispose();
    else texture?.dispose();
    if(city) {
      city.removeFromParent();
      city.geometry.dispose();
      city.material.dispose();
    }
    return null;
  }
  const pv=new Matrix4(),last=new Matrix4(),frustum=new Frustum();
  const {zones,zoneStep:step}=patch;
  const guard=new Frustum(),eye=new Vector3();
  let initialized=false,savedZone;
  return {
    stats:{bytes:patch.bytes,vertices:patch.vertices,triangles:patch.triangles,
      removed:patch.edits.reduce((n,e)=>n+e.drop.length,0)+patch.surfaces.reduce((n,e)=>n+e.nf,0),
      skyline:city?city.geometry.index.count/3:0,
      textured:patch.surfaces.length,cells:patch.cells.length,batches:batches.length,zones:zones?.size||0,
      albedoLayers:patch.sheets?.layers||0,albedoSize:patch.sheets?.size||0},
    update(camera) {
      pv.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      if(pv.equals(last))return;
      last.copy(pv);
      frustum.setFromProjectionMatrix(pv,camera.coordinateSystem,camera.reversedDepth);
      const t=camera.matrixWorld.elements;
      const zone=zones?.get(Math.floor(t[12]/step)*1048576+Math.floor(t[13]/step)*1024+Math.floor(t[14]/step));
      // Outside a checked play area (flythroughs, free cameras), draw all
      // detail within the frustum so a missing row can never hide geometry.
      if(initialized&&zone===savedZone&&withinGuard(frustum,guard,eye))return;
      guard.copy(frustum);
      savedZone=zone;
      initialized=true;
      eye.setFromMatrixPosition(camera.matrixWorld);
      for(const batch of batches)batch.update(frustum,zone,eye);
    }
  };
}
