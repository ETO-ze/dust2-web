import {DirectionalLight,HemisphereLight,Vector3,Vector4} from 'three';
import {createActorShadows} from './actor-shadows.js';
import {buildGrounding} from './map-grounding.js';
import {actorReceiverCache} from './light-receivers.js';
import {createForegroundLight} from './foreground-light.js';

// Linear RGB intensities for the baked surfaces. Match the light to the sky
// without rotating the sun away from the direction used to bake the depth map.
const clear={sky:[.32,.435,.62],sun:[1.65,1.37,1.04],bounce:[.40,.282,.165],key:0xffecd0,intensity:4.1};
const hazy={sky:[.41,.49,.60],sun:[1.09,1.,.86],bounce:[.26,.236,.20],key:0xfff4e5,intensity:3.35};
const profiles={
  de_ancient:{...clear,sky:[.35,.46,.56],bounce:[.30,.305,.18],key:0xfff1d7},
  de_inferno:{...clear,sun:[1.54,1.27,.98],bounce:[.36,.25,.17]},
  de_nuke:{...clear,sky:[.415,.50,.625],sun:[1.38,1.27,1.11],bounce:[.28,.245,.22],key:0xfff6e9},
  de_vertigo:{...clear,sky:[.36,.465,.63],sun:[1.46,1.32,1.14],bounce:[.29,.24,.19],key:0xfff4e2},
  de_cache:hazy,de_train:hazy,
};
const uniforms=new WeakMap();

export function normalizeMapLighting(value) {
  return value==='classic'||value==='lite'?value:'daylight';
}

// Every material in this scene, including programs compiled after a context
// restore, shares the same controls. Different map loads stay independent.
export function mapLightingUniforms(pack) {
  if (!uniforms.has(pack)) {
    const {sky,sun,bounce}=profiles[pack.a.id]??clear;
    uniforms.set(pack,{
      atDaylight:{value:true},atEnhanced:{value:true},atExposure:{value:1},
      atActorFrame:{value:new Vector4(0,0,0,0)},atActors:{value:null},atSeconds:{value:0},
      atSkyTint:{value:new Vector3(...sky)},atSunTint:{value:new Vector3(...sun)},
      atBounceTint:{value:new Vector3(...bounce)},
      atLampTint:{value:pack.a.id==='de_nuke'?new Vector3(.84,.92,1):new Vector3(1.15,.65,.29)},
    });
  }
  return uniforms.get(pack);
}

export function createMapLighting(pack,scene=null) {
  const sun=new DirectionalLight(),hemisphere=new HemisphereLight();
  const controls=pack?mapLightingUniforms(pack):null;
  const grounding=pack&&scene?buildGrounding(pack,controls):null;
  if (grounding) {
    scene.add(grounding);
    pack.grounding=grounding;
  }
  if (pack) {
    sun.name='dust2-web-sun';
    hemisphere.name='dust2-web-sky';
  }
  function set(mode,brightness=100) {
    const chosen=normalizeMapLighting(mode);
    const daylight=!!pack && chosen!=='classic';
    if (grounding) grounding.visible=chosen==='daylight';
    pack?.trim?.set(chosen==='daylight');
    if (controls) {
      controls.atDaylight.value=daylight;
      controls.atEnhanced.value=chosen==='daylight';
      controls.atActorFrame.value.z=0;
      controls.atExposure.value=Math.max(.6,Math.min(1.6,(Number(brightness)||100)/100));
    }
    if (daylight) {
      const {id,slope}=pack.a;
      const profile=profiles[id]??clear;
      sun.position.set(slope[0],1,slope[1]).normalize().multiplyScalar(100);
      sun.color.setHex(profile.key);
      sun.intensity=profile.intensity;
      hemisphere.color.setHex(0xc7e0ff);
      hemisphere.groundColor.setHex(profile===hazy?0xa6a39d:0xb49a7a);
      hemisphere.intensity=1.82;
    } else {
      sun.position.set(-30,100,30);
      sun.color.setHex(0xffefd6);
      sun.intensity=3;
      hemisphere.color.setHex(0xe4edff);
      hemisphere.groundColor.setHex(0x8f846b);
      hemisphere.intensity=2;
    }
  }
  set('daylight');
  const shadows=pack&&scene?createActorShadows(pack,controls):null;
  if (shadows) {
    // Three has already updated bone transforms here, including crouch and
    // upper-body animations. No extra world-matrix traversal is necessary.
    const previous=scene.onBeforeRender;
    function prepare(renderer,world,camera,output) {
      previous.call(world,renderer,world,camera,output);
      pack.batches?.update(camera);
      pack.repair?.update(camera);
      if (grounding?.visible) grounding.updateCoverage(camera.position);
      shadows.render(renderer,camera,output);
    }
    scene.onBeforeRender=prepare;
    pack.releaseLighting=()=>{
      if (scene.onBeforeRender===prepare) scene.onBeforeRender=previous;
      shadows.dispose();
    };
  }
  function update(actors,player,position,yaw,now) {
    if (!controls||!controls.atEnhanced.value) return;
    controls.atSeconds.value=now%128000*.001;
    shadows?.update(actors,player,position,yaw);
  }
  const bindActor=pack?actorReceiverCache(pack,controls):null;
  const foreground=createForegroundLight(pack,controls);
  return {sun,hemisphere,set,shadows,grounding,update,bindActor,foreground,
    get enhanced(){return !!controls?.atEnhanced.value;}
  };
}
