import {
  Box3,BufferAttribute,BufferGeometry,DynamicDrawUsage,Frustum,Matrix3,Matrix4,Mesh,Vector2,Vector3,
} from 'three';
import {registerSiteSurface} from './wall-site-signs.js';

// Only the exporter's immutable painted tile leaves are eligible. In
// particular, never combine doors, breakables, overlays or movable props.
// The tile convention bakes colour and uses a per-node position transform
// and a per-texture UV transform, even for dozens of uses of the same image.
function candidate(o,root) {
  const {geometry:g,material:m}=o;
  if (!o.isMesh || !o.visible || o.children.length || o.isSkinnedMesh || o.isInstancedMesh ||
      !o.name.startsWith('tile_review_') || !m?.isMeshBasicMaterial || !m.visible ||
      m.transparent || !m.userData.batchSurface || !g.index || g.groups.length ||
      g.drawRange.start || g.drawRange.count!==Infinity || o.layers.mask!==1 ||
      o.matrixWorld.determinant()<=0) return false;
  const {position:p,uv,color}=g.attributes;
  if (Object.keys(g.attributes).length!==3 || !p || p.itemSize!==3 || p.count>4200 ||
      uv?.itemSize!==2 || uv.count!==p.count || color?.itemSize!==4 || color.count!==p.count ||
      !color.normalized || !(color.array instanceof Uint8Array) || color.isInterleavedBufferAttribute ||
      !m.map || m.map.channel!==0) return false;
  for (let parent=o.parent;parent&&parent!==root;parent=parent.parent) {
    if (!parent.visible || parent.renderOrder) return false;
  }
  if (m.map.matrixAutoUpdate) m.map.updateMatrix();
  return Math.abs(m.map.matrix.determinant())>1e-10;
}

function signature({material:m,renderOrder}) {
  const t=m.map;
  return [t.source.uuid,t.wrapS,t.wrapT,t.magFilter,t.minFilter,t.flipY,t.colorSpace,t.anisotropy,
    m.userData.batchSurface,m.side,m.alphaTest,m.color.r,m.color.g,m.color.b,m.opacity,m.vertexColors,
    m.depthWrite,m.polygonOffsetFactor,m.polygonOffsetUnits,renderOrder].join('/');
}

function merge(tiles,root,inverse) {
  const material=tiles[0].material,reference=material.map.matrix.clone().invert();
  const vertices=tiles.reduce((n,o)=>n+o.geometry.attributes.position.count,0);
  const indices=tiles.reduce((n,o)=>n+o.geometry.index.count,0);
  const position=new Float32Array(vertices*3),uvs=new Float32Array(vertices*2);
  const color=new Uint8Array(vertices*4),all=new Uint16Array(indices);
  const parts=[];
  const xyz=new Vector3(),st=new Vector2(),local=new Matrix4(),texture=new Matrix3();
  let offset=0,first=0;
  for (const o of tiles) {
    const g=o.geometry,attributes=g.attributes;
    local.multiplyMatrices(inverse,o.matrixWorld);
    texture.multiplyMatrices(reference,o.material.map.matrix);
    for (let i=0;i<attributes.position.count;i++) {
      xyz.fromBufferAttribute(attributes.position,i).applyMatrix4(local).toArray(position,3*(offset+i));
      st.fromBufferAttribute(attributes.uv,i).applyMatrix3(texture).toArray(uvs,2*(offset+i));
    }
    color.set(attributes.color.array,offset*4);
    for (let i=0;i<g.index.count;i++) all[first+i]=offset+g.index.array[i];
    if (!g.boundingBox) g.computeBoundingBox();
    const bounds=new Box3().copy(g.boundingBox).applyMatrix4(o.matrixWorld).expandByScalar(.025);
    parts.push({bounds,index:all.subarray(first,first+g.index.count),visible:true});
    offset+=attributes.position.count;
    first+=g.index.count;
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(position,3));
  g.setAttribute('uv',new BufferAttribute(uvs,2));
  g.setAttribute('color',new BufferAttribute(color,4,true));
  const index=new BufferAttribute(all.slice(),1).setUsage(DynamicDrawUsage);
  g.setIndex(index);
  const mesh=new Mesh(g,material);
  mesh.name='Static tile batch';
  if(!material.alphaTest)registerSiteSurface(mesh,parts.map(p=>p.bounds));
  mesh.matrixAutoUpdate=false;
  mesh.renderOrder=tiles[0].renderOrder;
  mesh.frustumCulled=false;
  mesh.raycast=()=>{};
  // Keep the original hierarchy and shared materials for the scene's
  // existing lifetime / disposal code. Only the new mesh reaches the GPU.
  for (const o of tiles) o.visible=false;
  root.add(mesh);
  mesh.updateMatrixWorld(true);
  return {
    bytes:position.byteLength+uvs.byteLength+color.byteLength+all.byteLength,
    update(frustum) {
      let dirty=false;
      for (let i=0;i<parts.length;i++) {
        const part=parts[i],visible=frustum.intersectsBox(part.bounds);
        if (visible!==part.visible) {dirty=true;part.visible=visible;}
      }
      if (!dirty) return;
      let count=0;
      for (const part of parts) {
        if (!part.visible) continue;
        index.array.set(part.index,count);
        count+=part.index.length;
      }
      mesh.visible=count>0;
      g.setDrawRange(0,count);
      index.clearUpdateRanges();
      if (count) {
        index.addUpdateRange(0,count);
        index.needsUpdate=true;
      }
    },
  };
}

export function batchStaticTiles(root) {
  const groups=new Map(),batches=[];
  root.updateWorldMatrix(true,true);
  root.traverse(o=>{
    if (!candidate(o,root)) return;
    const key=signature(o);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(o);
  });
  const inverse=root.matrixWorld.clone().invert();
  let sources=0,bytes=0;
  function add(tiles) {
    if (tiles.length<2) return;
    const batch=merge(tiles,root,inverse);
    sources+=tiles.length;
    bytes+=batch.bytes;
    batches.push(batch);
  }
  for (const matching of groups.values()) {
    let tiles=[],vertices=0;
    for (const o of matching) {
      const n=o.geometry.attributes.position.count;
      if (vertices+n>65535) {add(tiles);tiles=[];vertices=0;}
      tiles.push(o);
      vertices+=n;
    }
    add(tiles);
  }
  if (!batches.length) return null;
  const pv=new Matrix4(),last=new Matrix4(),frustum=new Frustum();
  return {sources,count:batches.length,bytes,update(camera) {
    pv.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if (pv.equals(last)) return;
    last.copy(pv);
    frustum.setFromProjectionMatrix(pv,camera.coordinateSystem,camera.reversedDepth);
    for (let i=0;i<batches.length;i++) batches[i].update(frustum);
  }};
}
