import {Color} from 'three';

// The first-person layer has its own camera and image-based fill light.
// Sample the existing CPU copies of the sun depth and irradiance atlas.
// Keep this independent of the view direction and of animated hand offsets.
function daylight(pack,x,y,z) {
  const {origin,extent,slope,resolution:n}=pack.a;
  const h=y-origin[1],depth=pack.sun.image.data;
  const u=((x-origin[0]-h*slope[0])/extent+.5)*n-.5;
  const v=((z-origin[2]-h*slope[1])/extent+.5)*n-.5;
  const ix=Math.floor(u),iy=Math.floor(v);
  if (ix<1||iy<1||ix>=n-2||iy>=n-2) return 1;
  let sum=0;
  const a=u-ix,b=v-iy;
  // Continuous box filter, interpolating neighbouring 3x3 footprints.
  for (let row=-1;row<=2;row++) {
    const weightY=row===-1?1-b:row===2?b:1;
    const base=(iy+row)*n+ix;
    for (let col=-1;col<=2;col++) {
      if (depth[base+col]<=32768+(h+.065)*1000) {
        sum+=weightY*(col===-1?1-a:col===2?a:1);
      }
    }
  }
  return sum/9;
}

function surroundings(pack,x,y,z,out) {
  const {width:w,height:h,depth:d,data}=pack.probes.image;
  const {dimensions,lower,pitch}=pack.a;
  const step=data.length/(w*h*d);
  const u=(x-lower[0])*w/(dimensions[0]*pitch)-.5;
  const v=(y-lower[1])*h/(dimensions[1]*pitch)-.5;
  const t=(z-lower[2])*d/(dimensions[2]*pitch)-.5;
  const i=Math.floor(u),j=Math.floor(v),k=Math.floor(t);
  if (i<0||j<0||k<0||i>=w-1||j>=h-1||k>=d-1) {
    out.sky=out.sun;
    out.lamps=0;
    return;
  }
  const a=u-i,b=v-j,c=t-k;
  let sky=0,lamps=0;
  for (let s=0;s<8;s++) {
    const index=(((k+(s>>2))*h+j+((s>>1)&1))*w+i+(s&1))*step;
    const weight=(s&1?a:1-a)*(s&2?b:1-b)*(s&4?c:1-c);
    sky+=data[index]*weight;
    if (step>1) lamps+=data[index+1]*weight;
  }
  out.sky=sky/255;
  out.lamps=lamps/255;
}

export function createForegroundLight(pack,controls) {
  if (!pack?.sun?.image || !pack?.probes?.image) return null;
  const target={sun:1,sky:1,lamps:0};
  const lamp=new Color(pack.a.id==='de_nuke'?0xe4efff:0xffbe81);
  let lastX=Infinity,lastY=0,lastZ=0,baseIntensity=0,active=false;
  let sun=1,sky=1,lamps=0;
  // The rig is first reset from the map lights by the normal viewmodel
  // update. Only modulate its copies; never change a shared map light.
  return (rig,stage,eye,dt)=>{
    if (!controls.atEnhanced.value) {
      if (active) stage.environmentIntensity=baseIntensity;
      active=false;
      return;
    }
    if (!active) baseIntensity=stage.environmentIntensity;
    const x=eye.x,y=eye.y-.30,z=eye.z;
    const travel=(x-lastX)**2+(y-lastY)**2+(z-lastZ)**2;
    if (!active || travel>.0004) {
      target.sun=daylight(pack,x,y,z);
      surroundings(pack,x,y,z,target);
      lastX=x;lastY=y;lastZ=z;
    }
    // Snap on a spawn or spectator cut. Ease through small changes while
    // walking, without a new GPU light, render target or readback.
    const mix=!active||travel>9?1:1-Math.exp(-16*Math.max(0,dt));
    active=true;
    sun+=(target.sun-sun)*mix;
    sky+=(target.sky-sky)*mix;
    lamps+=(target.lamps-lamps)*mix;
    rig.sun.intensity*=.10+.90*sun;
    rig.sky.intensity*=.86+.14*sky+.23*lamps;
    if (lamps>.004) {
      rig.sky.color.lerp(lamp,.37*lamps);
      rig.sky.groundColor.lerp(lamp,.29*lamps);
    }
    stage.environmentIntensity=baseIntensity*(.72+.28*sky+.21*lamps);
  };
}
