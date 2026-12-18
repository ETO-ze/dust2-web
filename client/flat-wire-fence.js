import * as THREE from 'three';

// Integral of a unit-period set of wire strips. Integrating across each pixel
// keeps a thin distant wire's average coverage without screen-door dithering.
const wireFunctions = `
  varying vec2 fenceGrid;
  const float wireFraction = 0.055;
  vec2 stripIntegral(vec2 x) {
    return floor(x) * wireFraction + min(fract(x), vec2(wireFraction));
  }
  vec2 diamondAxes(vec2 p) {
    return vec2(p.x + p.y, p.x - p.y) / 0.16;
  }
  float fenceCoverage() {
    vec2 p = diamondAxes(fenceGrid);
    vec2 stepX = dFdx(p), stepY = dFdy(p);
    vec2 span = clamp(abs(stepX) + abs(stepY), vec2(.001), vec2(1.));
    vec2 center = fract(p + .5 * wireFraction);
    vec2 lanes = clamp((stripIntegral(center + .5 * span) - stripIntegral(center - .5 * span)) / span, 0., 1.);
    return 1. - (1. - lanes.x) * (1. - lanes.y);
  }
`;

// A normal reconstructed from screen derivatives of large world coordinates
// oscillates at glancing angles. A tiny rotation multiplied by the distance
// to the world origin can move the wires by several cells. Compute each
// panel's orientation once in metres and interpolate only its grid coordinates.
// Meshes are static but may share geometry with opaque posts or other panels.
export function prepareWireFence(mesh) {
  const g=mesh.geometry;
  if(!g?.attributes.position || mesh.isInstancedMesh || mesh.isSkinnedMesh)return;
  const panel=g.index?g.toNonIndexed():g.clone();
  panel.setDrawRange(g.drawRange.start,g.drawRange.count);
  const pos=panel.attributes.position;
  const basis=new Float32Array(pos.count*3);
  const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
  mesh.updateWorldMatrix(true,false);
  const point=(v,i)=>v.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
  for(let i=0;i+2<pos.count;i+=3){
    point(a,i);
    const n=point(b,i+1).sub(a).cross(point(c,i+2).sub(a)).normalize();
    if(!n.lengthSq())n.set(0,0,1);
    for(let k=0;k<3;k++)n.toArray(basis,(i+k)*3);
  }
  panel.setAttribute('fenceNormal',new THREE.BufferAttribute(basis,3));
  mesh.geometry=panel;
}

export function createFlatWireFence(visible) {
  const material = new THREE.MeshBasicMaterial({
    name:'Performance chain-link mesh', color:0x52616a, visible,
    side:THREE.DoubleSide, transparent:true, depthWrite:false, forceSinglePass:true,
    // Signs and solid framing stay in front of any coplanar wire fragments.
    polygonOffset:true, polygonOffsetFactor:1, polygonOffsetUnits:2,
    toneMapped:false,
  });
  material.userData.performanceFence = true;
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 fenceNormal;\nvarying vec2 fenceGrid;')
      .replace('#include <worldpos_vertex>', `
        #include <worldpos_vertex>
        vec3 fenceWorld = (modelMatrix * vec4(transformed, 1.)).xyz;
        vec3 right = abs(fenceNormal.y)>.97 ? vec3(1.,0.,0.) : normalize(vec3(fenceNormal.z,0.,-fenceNormal.x));
        vec3 up = normalize(cross(fenceNormal,right));
        fenceGrid = vec2(dot(fenceWorld,right),dot(fenceWorld,up));
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + wireFunctions)
      .replace('#include <alphamap_fragment>', `
        #include <alphamap_fragment>
        diffuseColor.a *= fenceCoverage();
        if (diffuseColor.a < 0.002) discard;
      `);
  };
  return material;
}
