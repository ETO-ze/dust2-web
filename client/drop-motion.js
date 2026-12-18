// Display a pair of authoritative in-game samples. Never predict beyond the
// last collision. Old rooms without velocity fields simply use linear motion.
const clamp=n=>Math.max(0,Math.min(1,n));
function axis(a,b,key,t,seconds){
  const u=a['v'+key],v=b['v'+key],linear=a[key]+(b[key]-a[key])*t;
  if(!Number.isFinite(u+v)||Math.abs(u-v)>2)return linear;
  // Hermite interpolation preserves the arc near the apex. Constrain large
  // changes of direction to the last swept segment at a bounce.
  return linear+t*(1-t)*((1-2*t)*(a[key]-b[key])+seconds*((1-t)*u-t*v));
}
const roll=d=>Number.isFinite(d.age)?Math.min(1,d.age/1.1)*Math.PI*2:0;
export class DropMotion {
  constructor(){this.frames=new Map();}
  clear(){this.frames.clear();}
  sync(drops,time,now=performance.now()){
    const next=new Map();
    for(const d of drops){
      const prior=this.frames.get(d.id),dt=time-prior?.time;
      const valid=prior&&prior.b.weaponId===d.weaponId&&dt>0&&dt<=180;
      next.set(d.id,{a:valid?prior.b:d,b:d,time,start:now,dt:valid?dt:0});
    }
    this.frames=next;
  }
  pose(item,now=performance.now()){
    const f=this.frames.get(item.id);
    if(!f||!f.dt||now>=f.start+f.dt)return {x:item.x,y:item.y,z:item.z,roll:roll(item)};
    const {a,b,start,dt}=f,t=clamp((now-start)/dt);
    const r=roll(a),offset=roll(b)-r;
    return {x:axis(a,b,'x',t,dt/1000),y:axis(a,b,'y',t,dt/1000),z:axis(a,b,'z',t,dt/1000),
      roll:r+Math.atan2(Math.sin(offset),Math.cos(offset))*t};
  }
}
