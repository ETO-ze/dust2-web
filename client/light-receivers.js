import {Vector2,Vector3} from 'three';

// Ground, props and characters use the same receiver plane and light space.
// A skinned actor only receives the static sun, never its own projected mask.
export const receiverShader=/* glsl */ `
  varying vec3 atWorld;
  uniform vec2 atSlope;
  uniform bool atDaylight, atEnhanced;
  uniform sampler2D atActors;
  uniform vec4 atActorFrame;
  #ifdef AT_SUN
    uniform highp usampler2D atShadow;
    uniform vec3 atCenter;
    uniform float atWidth;
    float atLit(vec3 p, vec3 normal) {
      vec3 spot=p-atCenter+normal*(atDaylight ? .012 : atWidth*.00095);
      vec2 uv=(spot.xz-spot.y*atSlope)/atWidth+.5;
      float radius=max(abs(uv.x-.5),abs(uv.y-.5));
      if (radius>=.499) return .65;
      vec2 pixel=uv*vec2(textureSize(atShadow,0))-.5;
      ivec2 i=ivec2(floor(pixel));
      vec4 z=vec4(texelFetch(atShadow,i,0).r,texelFetch(atShadow,i+ivec2(1,0),0).r,
                  texelFetch(atShadow,i+ivec2(0,1),0).r,texelFetch(atShadow,i+ivec2(1,1),0).r);
      vec2 f=fract(pixel);
      vec4 gap=vec4(spot.y)-(z-32768.)*.001;
      if (atDaylight) {
        // Compare against the receiver plane at each sample, avoiding
        // a large normal offset that detaches shadows from wall bases.
        float slope=max(.18,normal.y+dot(normal.xz,atSlope));
        vec2 stepY=-normal.xz*(atWidth/float(textureSize(atShadow,0).x))/slope;
        gap+=vec4(0.,stepY.x,stepY.y,stepY.x+stepY.y)-dot(stepY,f);
      }
      vec4 lit=atDaylight?smoothstep(vec4(-.048),vec4(.006),gap)
                         :smoothstep(vec4(-.08),vec4(.025),gap);
      float v=mix(mix(lit.x,lit.y,f.x),mix(lit.z,lit.w,f.x),f.y);
      return mix(v,.65,smoothstep(.45,.499,radius));
    }
  #endif
  vec2 actorShade(vec3 p,vec3 normal) {
    float y=p.y-atActorFrame.w;
    vec2 uv=(p.xz-atActorFrame.xy-y*atSlope)*atActorFrame.z;
    float border=max(abs(uv.x),abs(uv.y));
    if (border>=.5) return vec2(0.);
    vec4 mask=texture(atActors,uv+.5);
    vec2 height=(mask.ga/max(mask.rb,vec2(.003))-.5)*16.-y;
    float silhouette=mask.r*smoothstep(-.14,.04,height.x)*(1.-smoothstep(2.8,4.3,height.x));
    float contact=mask.b*(1.-smoothstep(.09,.38,abs(height.y)))*max(normal.y,0.);
    return vec2(silhouette,contact)*(1.-smoothstep(.42,.5,border));
  }
`;

export function receiverUniforms(pack,controls) {
  const {a,sun}=pack;
  return {...controls,atSlope:{value:new Vector2(...a.slope)},atCenter:{value:new Vector3(...a.origin)},
    atWidth:{value:a.extent},atShadow:{value:sun}};
}

// Leave the source alpha test, diffuse texture, skinning, tone mapping and
// normal maps in Three's own shader. Only attenuate the direct lighting.
export function attachReceiver(material,pack,controls,kind='matte') {
  if (!pack?.sun) return;
  const character=kind==='actor';
  const gloss=kind==='metal' || kind==='window' || kind==='ceramic';
  const env=gloss&&pack.reflections;
  const previous=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>[key,'receiver',kind,!!env].join('/');
  material.onBeforeCompile=(shader,renderer)=>{
    previous.call(material,shader,renderer);
    Object.assign(shader.uniforms,receiverUniforms(pack,controls));
    if (env) {
      shader.uniforms.atRadiance={value:env.textures[0]};
      shader.uniforms.atRoughness={value:Math.log2(env.size)*(kind==='metal'?.39:kind==='window'?.22:.55)};
    }
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 atWorld;')
      .replace('#include <project_vertex>',`#include <project_vertex>
        atWorld=(modelMatrix*vec4(transformed,1.)).xyz;`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\n#define AT_SUN\n'+receiverShader+
        (env?'uniform samplerCube atRadiance; uniform float atRoughness;\n':''))
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        if (atEnhanced) {
          vec3 atNormal=transformNormalByInverseViewMatrix(normal,viewMatrix);
          float lit=atLit(atWorld,atNormal);
          ${character?`
          reflectedLight.directDiffuse*=mix(.22,1.,lit);
          reflectedLight.directSpecular*=mix(.09,1.,lit);
          reflectedLight.indirectDiffuse*=1.+.12*(1.-lit);`:`
          vec2 people=atActorFrame.z>0.?actorShade(atWorld,atNormal):vec2(0.);
          lit*=1.-.97*people.x;
          reflectedLight.directDiffuse*=mix(.04,1.,lit);
          reflectedLight.indirectDiffuse*=(.76+.19*lit)*(1.-people.y);`}
          ${env?`
          vec3 eye=normalize(cameraPosition-atWorld);
          float rim=1.-max(0.,dot(atNormal,eye));
          float sheen=${kind==='window'?'.19':kind==='metal'?'.117':'.047'}*(1.+2.*rim*rim*rim);
          reflectedLight.indirectDiffuse+=textureLod(atRadiance,reflect(-eye,atNormal),atRoughness).rgb*
            sheen*(.29+.71*lit);
`:''}
        }`);
  };
}

// Clone only rendered body materials, sharing each clone between actors.
// Inventory previews and other scenes keep their original materials.
export function actorReceiverCache(pack,controls) {
  const cache=new WeakMap();
  return (model,owned)=>{
    if (!model || !owned || !pack?.sun) return;
    const used=new Set();
    function bind(original) {
      if (!original?.isMeshStandardMaterial && !original?.isMeshLambertMaterial) return original;
      let entry=cache.get(original);
      if (!entry) {
        const material=original.clone();
        material.onBeforeCompile=original.onBeforeCompile;
        material.customProgramCacheKey=original.customProgramCacheKey;
        attachReceiver(material,pack,controls,'actor');
        entry={material,users:0,original};
        cache.set(original,entry);
      }
      if (!used.has(entry)) {used.add(entry);entry.users++;}
      return entry.material;
    }
    model.traverse(mesh=>{
      if (!mesh.isSkinnedMesh) return;
      mesh.material=Array.isArray(mesh.material)?mesh.material.map(bind):bind(mesh.material);
    });
    if (used.size) owned.add({dispose(){
      for (const entry of used) if (!--entry.users) {
        cache.delete(entry.original);
        entry.material.dispose();
      }
      used.clear();
    }});
  };
}
