import {Box3, Matrix4, Vector2, Vector3, Vector4} from 'three';
import placements from './wall-site-signs.json' with {type:'json'};

// Rebuilt geometry and merged tiles are siblings of the original glTF.
// Reuse their game-space cell bounds at setup, before frustum culling
// changes the draw ranges. Do not retain a released map.
const supports=new WeakMap();
export function registerSiteSurface(mesh,boxes,refit=false) {
  supports.set(mesh,{boxes,refit});
}

// A restored original sign or spray takes priority over a second print.
// The remaining centres follow the finished surface, not an earlier proxy.
const restored={
  de_ancient:{A:null,B:null},
  de_anubis:{A:null,B:null},
  de_cache:{B:{center:[-1.65,45.01,39.5163],size:1.32}},
  de_dust2:{A:{center:[23.25,5.39831,-70.7137],size:1.56},B:null},
  de_inferno:{A:{center:[46.85608,7.257,-4.3946],size:1.56,depth:.052}},
  de_mirage:{A:null,B:null},
  de_train:{B:{center:[-8.3116,-5.0156,19.812]}},
};

const position = 'varying vec3 sitePaintWorld;';
const fragment = `
  varying vec3 sitePaintWorld;
  uniform sampler2D sitePaintInk;
  uniform vec4 sitePaintCenter[2];
  uniform vec3 sitePaintNormal[2];
  uniform vec2 sitePaintDims[2];
  void applySitePaint(inout vec3 rgb) {
    vec3 dx=dFdx(sitePaintWorld),dy=dFdy(sitePaintWorld);
    for (int i=0; i<2; i++) {
      vec3 delta=sitePaintWorld-sitePaintCenter[i].xyz;
      vec3 n=sitePaintNormal[i];
      if (abs(dot(delta,n))>sitePaintDims[i].y || dot(cameraPosition-sitePaintCenter[i].xyz,n)<=0.) continue;
      vec3 right=normalize(cross(vec3(0.,1.,0.),n));
      vec3 up=cross(n,right);
      vec2 density=vec2(sitePaintCenter[i].w,sitePaintDims[i].x);
      vec2 local=vec2(dot(delta,right),dot(delta,up))*density+.5;
      if (any(lessThan(local,vec2(0.))) || any(greaterThan(local,vec2(1.)))) continue;

      vec3 hitNormal=cross(dx,dy);
      if (abs(dot(hitNormal,n))<.96*length(hitNormal)) continue;
      const float tile=512.;
      vec2 uv=(vec2(float(i),0.)+(local*(tile-1.)+.5)/tile)*.5;
      vec2 scale=.5*density*(tile-1.)/tile;
      vec4 ink=textureGrad(sitePaintInk,uv,vec2(dot(dx,right),dot(dx,up))*scale,vec2(dot(dy,right),dot(dy,up))*scale);
      rgb=mix(rgb,ink.rgb,ink.a);
    }
  }
`;

function boundsInGame(mesh,root) {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const matrix=new Matrix4();
  for(let node=mesh;node!==root;node=node.parent) {
    if(node.matrixAutoUpdate)node.updateMatrix();
    matrix.premultiply(node.matrix);
  }
  matrix.premultiply(new Matrix4().makeRotationY(Math.PI/2));
  return mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
}

// Clip each print into an existing opaque architectural surface. Only nearby static
// draw batches get the sign variant. Actors, moving doors, glass and the floor decal
// do not participate. The buffers and draw count are unchanged.
export function paintSiteWalls(root,map,atlas) {
  const record=placements[map.id];
  if(record?.source!==map.sourceSha256 || !record.A || !record.B)return ()=>{};
  const fit=root.children.some(m=>supports.get(m)?.refit) && restored[map.id];
  const signs=['A','B'].map(key=>({...record[key],...fit?.[key],hidden:fit?.[key]===null}));
  if(signs.every(s=>s.hidden))return ()=>{};
  const centers=signs.map(s=>new Vector4(...s.center,1/s.size));
  const normals=signs.map(s=>new Vector3(...s.normal).normalize());
  const nearby=signs.filter(s=>!s.hidden).map(s=>new Box3().setFromCenterAndSize(new Vector3(...s.center),new Vector3().setScalar(Math.max(s.size,s.height || s.size)*1.5)));
  const variants=new Map(), originals=new Map();
  const variant=m=>{
    if(variants.has(m))return variants.get(m);
    const v=m.clone(), compile=m.onBeforeCompile, key=m.customProgramCacheKey();
    v.customProgramCacheKey=()=>key+'-site-wall-print-v1';
    v.onBeforeCompile=(shader,renderer)=>{
      compile.call(m,shader,renderer);
      shader.uniforms.sitePaintInk={value:atlas};
      shader.uniforms.sitePaintCenter={value:centers};
      shader.uniforms.sitePaintNormal={value:normals};
      shader.uniforms.sitePaintDims={value:signs.map(s=>new Vector2(1/(s.height || s.size),s.hidden ? -1 : s.depth ?? .032))};
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\n'+position)
        .replace('#include <project_vertex>','#include <project_vertex>\nsitePaintWorld=(modelMatrix * vec4(transformed,1.)).xyz;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\n'+fragment)
        .replace('#include <opaque_fragment>','applySitePaint(outgoingLight);\n#include <opaque_fragment>');
    };
    variants.set(m,v);return v;
  };
  root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const batch=supports.get(mesh);
    if(batch){
      if(!batch.boxes.some(bounds=>nearby.some(b=>b.intersectsBox(bounds))))return;
    }else{
      if(!mesh.visible || !mesh.name.startsWith('tile_'))return;
      const bounds=boundsInGame(mesh,root);
      if(!nearby.some(b=>b.intersectsBox(bounds)))return;
    }
    originals.set(mesh,mesh.material);
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(variant):variant(mesh.material);
  });
  return ()=>{for(const [mesh,material] of originals)mesh.material=material;for(const m of variants.values())m.dispose();};
}
