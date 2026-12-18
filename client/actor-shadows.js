import {
  Color, CustomBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Float32BufferAttribute, LinearFilter, MaxEquation, Mesh, OneFactor, OrthographicCamera,
  Scene, ShaderMaterial, Vector2, WebGLRenderTarget,
} from 'three';

// A single sun-space target for the entire team and all opponents. RG stores
// silhouette coverage and weighted world height, BA stores foot contact and
// its height. Receivers in the map shader reject floors above/below the cast.
const vertexShader = /* glsl */ `
  attribute vec4 startPoint, endPoint;
  attribute float weight;
  uniform vec2 slope;
  uniform vec4 frame;
  uniform float texel;
  varying vec2 local;
  varying vec3 edge;
  varying vec4 ends;
  varying vec2 style;
  void main(){
    vec2 a=startPoint.xz-frame.xy-(startPoint.y-frame.w)*slope;
    vec2 b=endPoint.xz-frame.xy-(endPoint.y-frame.w)*slope;
    float contact=step(weight,0.);
    float feather=mix(max(texel,.038),.75*startPoint.w,contact);
    float margin=max(startPoint.w,endPoint.w)+feather;
    vec2 plane=mix(min(a,b)-margin,max(a,b)+margin,position.xy);
    local=plane-a;
    edge=vec3(b-a,1./max(dot(b-a,b-a),.00001));
    ends=vec4(startPoint.w,endPoint.w,(startPoint.y-frame.w)/16.+.5,(endPoint.y-frame.w)/16.+.5);
    style=vec2(weight,feather);
    gl_Position=vec4(plane*frame.z*2.,0.,1.);
  }
`;
const fragmentShader = /* glsl */ `
  varying vec2 local;
  varying vec3 edge;
  varying vec4 ends;
  varying vec2 style;
  void main(){
    float t=clamp(dot(local,edge.xy)*edge.z,0.,1.);
    float r=mix(ends.x,ends.y,t);
    float h=mix(ends.z,ends.w,t);
    float d=length(local-edge.xy*t);
    float alpha=(1.-smoothstep(r-style.y,r+style.y,d))*abs(style.x);
    vec2 field=vec2(alpha,alpha*h);
    gl_FragColor=style.x<0. ? vec4(0.,0.,field) : vec4(field,0.,0.);
  }
`;

// The first-person camera has no third-person model. Use an articulated
// proxy driven by the same step distance and crouch height as the player.
function proxy(batch,x,y,z,yaw,crouch,speed,stride,grounded) {
  const rightX=Math.cos(yaw),rightZ=-Math.sin(yaw),fwdX=rightZ,fwdZ=-rightX;
  const hips=crouch ? .57 : .92,shoulders=crouch ? .98 : 1.43;
  const lean=crouch ? .20 : .068;
  const hx=x+fwdX*lean,hz=z+fwdZ*lean;
  batch.line(x,y+hips,z,.198,hx,y+shoulders,hz,.225);
  batch.line(hx,y+shoulders+.07,hz,.125,hx,y+shoulders+.205,hz,.128);
  batch.contact(x,y,z,.31,.25);
  const swing=grounded?Math.sin(stride*2.55)*Math.min(.30,speed*.06):.19;
  for (let side=-1;side<=1;side+=2) {
    const dx=side*rightX,dz=side*rightZ;
    const reach=side*(swing+.08);
    const lift=grounded?Math.max(0,side*Math.cos(stride*2.55))*Math.min(.17,speed*.035):.12;
    const footX=x+dx*.137+fwdX*reach,footZ=z+dz*.137+fwdZ*reach;
    const knee=(crouch ? .31 : .057)+reach*.56+lift*.28;
    const kx=x+dx*.127+fwdX*knee,kz=z+dz*.127+fwdZ*knee,ky=y+hips*.52+lift;
    batch.line(x+dx*.092,y+hips,z+dz*.092,.117,kx,ky,kz,.103);
    batch.line(kx,ky,kz,.096,footX,y+.089+lift,footZ,.079);
    batch.line(footX,y+.085+lift,footZ,.086,footX+fwdX*.14,y+.073+lift,footZ+fwdZ*.14,.078);
    batch.contact(footX,y+lift,footZ,.145,.57);
    batch.line(hx+dx*.19,y+shoulders,hz+dz*.19,.096,hx+dx*.23+fwdX*.13,y+shoulders-.23,hz+dz*.23+fwdZ*.13,.085);
    batch.line(hx+dx*.23+fwdX*.13,y+shoulders-.23,hz+dz*.23+fwdZ*.13,.085,hx+fwdX*.42,y+shoulders-.08,hz+fwdZ*.42,.072);
  }
}

const joints=['pelvis','spine_3','neck_0','head_0','arm_upper_L','arm_lower_L','hand_L',
  'arm_upper_R','arm_lower_R','hand_R','leg_upper_L','leg_lower_L','ankle_L','leg_upper_R','leg_lower_R','ankle_R'];
const links=[
  [0,1,.205,.231],[1,2,.19,.125],[2,3,.11,.142],
  [4,7,.108,.108],[4,5,.107,.091],[5,6,.09,.074],[7,8,.107,.091],[8,9,.09,.074],
  [10,13,.116,.116],[10,11,.122,.103],[11,12,.10,.08],[13,14,.122,.103],[14,15,.10,.08],
];

function bindPose(model) {
  const bones=new Map();
  model?.traverse(obj=>{if (obj.isBone) bones.set(obj.name,obj);});
  const rig=joints.map(name=>bones.get(name)?.matrixWorld.elements);
  return rig.every(Boolean)?rig:null;
}

function skeleton(batch,rig,root,yaw,dead) {
  const head=rig[3];
  batch.line(head[12],head[13],head[14],.138,head[12],head[13]+.085,head[14],.122);
  for (let i=0;i<links.length;i++) {
    const link=links[i],a=rig[link[0]],b=rig[link[1]];
    batch.line(a[12],a[13],a[14],link[2],b[12],b[13],b[14],link[3]);
  }
  for (let i=12;i<=15;i+=3) {
    const foot=rig[i],x=foot[12],y=foot[13],z=foot[14];
    const toeX=x-.14*Math.sin(yaw),toeZ=z-.14*Math.cos(yaw);
    batch.line(x,y,z,.092,toeX,y-.024,toeZ,.081);
    batch.contact((x+toeX)*.5,Math.max(root.y,y-.105),(z+toeZ)*.5,.145,.58);
  }
  const hips=rig[0];
  batch.contact(hips[12],root.y,hips[14],.32,.245);
  if (dead) batch.contact(head[12],head[13]-.1,head[14],.29,.32);
}

export class ShadowBatch {
  constructor(count=256) {
    this.starts=new Float32Array(count*4);
    this.ends=new Float32Array(count*4);
    this.weights=new Float32Array(count);
    this.rigs=new WeakMap();
    this.count=0;
  }
  line(x,y,z,r,ex,ey,ez,er,weight=1) {
    if (this.count>=this.weights.length) return;
    const i=this.count*4, a=this.starts,b=this.ends;
    a[i]=x;a[i+1]=y;a[i+2]=z;a[i+3]=r;
    b[i]=ex;b[i+1]=ey;b[i+2]=ez;b[i+3]=er;
    this.weights[this.count++]=weight;
  }
  contact(x,y,z,r,amount) { this.line(x,y,z,r,x,y,z,r,-amount); }
  fill(actors,local,camera,range) {
    this.count=0;
    if (local?.alive) {
      const p=local.pose;
      proxy(this,local.x,local.y,local.z,local.yaw,p.crouch,Math.hypot(p.vx||0,p.vz||0),p.stepDistance||0,p.grounded!==false);
    }
    for (const actor of actors.values()) {
      if (actor.disposed||!actor.group?.parent) continue;
      const p=actor.group.position;
      if (Math.abs(p.y-camera.y)>6||Math.abs(p.x-camera.x)>range||Math.abs(p.z-camera.z)>range) continue;
      let rig=this.rigs.get(actor);
      if (rig===undefined) {
        rig=bindPose(actor.model);
        this.rigs.set(actor,rig);
      }
      if (rig) skeleton(this,rig,p,actor.group.rotation.y,actor.dead);
      else if (!actor.dead) proxy(this,p.x,p.y,p.z,actor.group.rotation.y,actor.crouched,0,0,true);
    }
  }
}


// Reuse the mask while every endpoint stays within a quarter of its texel.
// Comparing to the last *rendered* pose prevents drift from slow movement.
export function shadowChanged(batch,last,tolerance) {
  if (batch.count!==last.count) return true;
  for (let i=0;i<batch.count;i++) if(batch.weights[i]!==last.weights[i]) return true;
  for (let i=0;i<batch.count*4;i++) {
    if (Math.abs(batch.starts[i]-last.starts[i])>tolerance ||
        Math.abs(batch.ends[i]-last.ends[i])>tolerance) return true;
  }
  return false;
}

export function createActorShadows(pack,uniforms) {
  const size=pack.compact?384:768;
  const span=pack.compact?18:24;
  const target=new WebGLRenderTarget(size,size,{
    depthBuffer:false,stencilBuffer:false,minFilter:LinearFilter,magFilter:LinearFilter,generateMipmaps:false,
  });
  target.texture.name='Player silhouettes';
  const batch=new ShadowBatch(),last=new ShadowBatch();
  const shadowScene=new Scene(),shadowCamera=new OrthographicCamera(-1,1,1,-1,0,1);
  const shape=new InstancedBufferGeometry();
  shape.setIndex([0,1,2,2,1,3]);
  shape.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0],3));
  function attribute(name,array,n) {
    const a=new InstancedBufferAttribute(array,n);
    shape.setAttribute(name,a.setUsage(DynamicDrawUsage));
    return a;
  }
  const attrs=[attribute('startPoint',batch.starts,4),attribute('endPoint',batch.ends,4),attribute('weight',batch.weights,1)];
  const frame=uniforms.atActorFrame.value;
  const material=new ShaderMaterial({
    uniforms:{slope:{value:new Vector2(...pack.a.slope)},frame:uniforms.atActorFrame,texel:{value:span/size}},
    vertexShader,fragmentShader,toneMapped:false,transparent:true,
    blending:CustomBlending,blendSrc:OneFactor,blendDst:OneFactor,blendEquation:MaxEquation,
    depthTest:false,depthWrite:false,
  });
  const plane=new Mesh(shape,material);
  plane.frustumCulled=false;
  shadowScene.add(plane);
  const local={alive:false},clear=new Color();
  let actors=null,disposed=false;
  const stats={instances:0,passes:0,reuses:0,size};
  function render(renderer,camera,output) {
    if (disposed||!actors||!uniforms.atEnhanced.value) {
      frame.z=0;
      stats.instances=0;
      return;
    }
    const eye=camera.position;
    batch.fill(actors,local,eye,span*.5+4);
    stats.instances=batch.count;
    if (!batch.count) {frame.z=0;return;}
    const step=span/size;
    const y=Math.round(eye.y-1.35);
    if (frame.z>0 && Math.abs(frame.w-y)<1 && Math.abs(frame.x-eye.x)<.5 &&
        Math.abs(frame.y-eye.z)<.5 && !shadowChanged(batch,last,step*.25)) {
      stats.reuses++;
      return;
    }
    frame.set(Math.round(eye.x/step)*step,Math.round(eye.z/step)*step,1/span,y);
    shape.instanceCount=batch.count;
    for (const a of attrs) a.needsUpdate=true;
    const oldAlpha=renderer.getClearAlpha(),autoClear=renderer.autoClear;
    const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    renderer.getClearColor(clear);
    try {
      renderer.setRenderTarget(target);
      renderer.autoClear=true;
      renderer.setClearColor(0,0);
      renderer.render(shadowScene,shadowCamera);
      stats.passes++;
      uniforms.atActors.value=target.texture;
      last.count=batch.count;
      last.starts.set(batch.starts);last.ends.set(batch.ends);last.weights.set(batch.weights);
    } catch (error) {
      frame.z=0;
      throw error;
    } finally {
      renderer.setRenderTarget(output,face,level);
      renderer.setClearColor(clear,oldAlpha);
      renderer.autoClear=autoClear;
    }
  }
  return {
    stats,render,
    update(models,player,pos,yaw) {
      actors=models;
      local.alive=!!player?.alive;
      if (local.alive) {
        local.pose=player;
        local.x=pos.x;local.y=pos.y;local.z=pos.z;
        local.yaw=yaw;
      }
    },
    dispose(){
      if (disposed) return;
      disposed=true;
      frame.z=0;
      uniforms.atActors.value=null;
      actors=null;
      local.pose=null;
      target.dispose();
      shape.dispose();
      material.dispose();
      shadowScene.clear();
    },
  };
}
