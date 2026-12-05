import {Vector3} from 'three';

const EPSILON=1e-7;
const finiteVector=p=>p&&['x','y','z'].every(axis=>Number.isFinite(p[axis]));
const lerp=(a,b,t)=>a+(b-a)*t;
export function doorFraction(state,now) {
  if(!state.duration || state.from===state.to || now>=state.startedAt+state.duration)return state.to;
  return lerp(state.from,state.to,Math.max(0,Math.min(1,(now-state.startedAt)/state.duration)));
}

/** Y-up world transform of the original closed leaf. Positive yaw matches THREE.Rotation.y. */
export function doorPose(def,fraction) {
  const closed=def.closed, c=closed.center;
  if(def.kind==='slide')return {center:{x:c.x+fraction*def.translation.x,y:c.y+fraction*def.translation.y,z:c.z+fraction*def.translation.z},yaw:closed.yaw,fraction};
  const angle=fraction*def.openAngle, cs=Math.cos(angle),sn=Math.sin(angle);
  const x=c.x-def.hinge.x,z=c.z-def.hinge.z;
  return {center:{x:def.hinge.x+x*cs+z*sn,y:c.y,z:def.hinge.z-x*sn+z*cs},yaw:closed.yaw+angle,fraction};
}

function validate(def) {
  if(typeof def.id!=='string'||!def.id||!finiteVector(def.closed?.center)||!finiteVector(def.closed?.half)||
    Object.values(def.closed.half).some(h=>h<=0)||!Number.isFinite(def.closed.yaw)||!(def.durationMs>0&&Number.isFinite(def.durationMs)))return false;
  return def.kind==='rotate'?finiteVector(def.hinge)&&Number.isFinite(def.openAngle)&&Math.abs(def.openAngle)>EPSILON:def.kind==='slide'&&finiteVector(def.translation);
}
function openingSide(def,point) {
  if(!def.bidirectional||!point||def.kind!=='rotate')return 1;
  const c=def.closed.center,dx=c.x-def.hinge.x,dz=c.z-def.hinge.z;
  // The first degrees of positive motion should carry the leaf away from the user.
  return def.openAngle*(dz*(point.x-c.x)-dx*(point.z-c.z))>0?-1:1;
}
function solid(def,pose) {
  const c=pose.center,h=def.closed.half,cs=Math.cos(pose.yaw),sn=Math.sin(pose.yaw);
  const bx=Math.abs(cs)*h.x+Math.abs(sn)*h.z,bz=Math.abs(sn)*h.x+Math.abs(cs)*h.z;
  return {def,c,h,cs,sn,bx,bz,radius2:h.x*h.x+h.y*h.y+h.z*h.z};
}
function horizontalContact(s,mx,mz,hx,hz) {
  const dx=mx-s.c.x,dz=mz-s.c.z,{cs,sn,h}=s;
  if(Math.abs(dx)>=s.bx+hx||Math.abs(dz)>=s.bz+hz)return null;
  // SAT between an axis-aligned player hull and a yaw-rotated door.
  let best=Infinity,nx=0,nz=0;
  for(const [x,z,limit] of [[1,0,s.bx+hx],[0,1,s.bz+hz],[cs,-sn,h.x+Math.abs(cs)*hx+Math.abs(sn)*hz],[sn,cs,h.z+Math.abs(sn)*hx+Math.abs(cs)*hz]]) {
    const signed=x*dx+z*dz,depth=limit-Math.abs(signed);
    if(depth<=EPSILON)return null;
    if(depth<best){best=depth;const side=signed<0?-1:1;nx=x*side;nz=z*side;}
  }
  return {depth:best,normal:new Vector3(nx,0,nz),walkable:false};
}
function hullContact(s,box) {
  const my=(box.min.y+box.max.y)*.5,dy=my-s.c.y;
  const yOverlap=(box.max.y-box.min.y)*.5+s.h.y-Math.abs(dy);
  if(yOverlap<=EPSILON)return null;
  const hit=horizontalContact(s,(box.min.x+box.max.x)*.5,(box.min.z+box.max.z)*.5,(box.max.x-box.min.x)*.5,(box.max.z-box.min.z)*.5);
  if(!hit)return null;
  if(yOverlap<hit.depth){hit.depth=yOverlap;hit.normal.set(0,dy>=0?1:-1,0);hit.walkable=dy>=0;}
  hit.surface=hit.normal;
  return hit;
}
function rayCrossings(s,o,d,limit) {
  const {cs,sn,c,h}=s,dx=o.x-c.x,dz=o.z-c.z;
  const p=[cs*dx-sn*dz,o.y-c.y,sn*dx+cs*dz],v=[cs*d.x-sn*d.z,d.y,sn*d.x+cs*d.z],half=[h.x,h.y,h.z];
  let lo=-Infinity,hi=Infinity,entry,exit;
  for(let axis=0;axis<3;axis++){
    if(Math.abs(v[axis])<EPSILON){if(Math.abs(p[axis])>half[axis])return [];continue;}
    const first=(-half[axis]-p[axis])/v[axis],second=(half[axis]-p[axis])/v[axis],sign=v[axis]>0?1:-1;
    if(Math.min(first,second)>lo){lo=Math.min(first,second);entry=[axis,-sign];}
    if(Math.max(first,second)<hi){hi=Math.max(first,second);exit=[axis,sign];}
    if(hi<lo||hi<0||lo>limit)return [];
  }
  const result=[];
  for(const [distance,face] of [[lo,entry],[hi,exit]]){
    if(!face||distance<0||distance>limit)continue;
    const [axis,sign]=face,normal=axis===0?{x:cs*sign,y:0,z:-sn*sign}:axis===1?{x:0,y:sign,z:0}:{x:sn*sign,y:0,z:cs*sign};
    result.push({distance,normal,point:{x:o.x+d.x*distance,y:o.y+d.y*distance,z:o.z+d.z*distance},doorId:s.def.id,triangle:-1,material:({wood:1,metal:2,glass:3})[s.def.material]||0});
  }
  return result;
}

function defaultPosition(def){return def.initialOpen===-1?-1:def.initialOpen?1:0;}
/** Shared by the game prompt and the authoritative E press.
 * castWorld returns the distance to the first collision, or null. */
export function usableDoor(doors,origin,direction,castWorld){
  if(!doors?.definitions.length)return null;
  const first=doors.rayHits(origin,direction,64*.0254)[0];
  if(!first||doors.byId.get(first.doorId)?.locked||castWorld(origin,direction,Math.max(0,first.distance-.015))!==null)return null;
  return first.doorId;
}
export class MapDoors {
  constructor(definitions=[],clock=Date.now) {
    this.definitions=definitions;this.clock=clock;this.byId=new Map();this.states=new Map();
    for(const def of definitions){if(!validate(def)||this.byId.has(def.id))throw Error('Invalid map door '+def.id);this.byId.set(def.id,def);}
    this.reset();
  }
  reset() {
    this.states.clear();this.cachedAt=-Infinity;this.cached=[];this.still=false;this.closeAt=new Map();this.lastAdvance=this.clock();
    for(const def of this.definitions){const to=defaultPosition(def);this.states.set(def.id,{id:def.id,from:to,to,startedAt:0,duration:0});}
  }
  group(def){return def.group?this.definitions.filter(d=>d.group===def.group):[def];}
  move(def,to,now) {
    const from=doorFraction(this.states.get(def.id),now);
    const duration=Math.round(def.durationMs*Math.abs(to-from));
    this.states.set(def.id,{id:def.id,from,to,startedAt:now,duration});
    if(to!==0&&def.autoCloseMs>0)this.closeAt.set(def.id,now+duration+def.autoCloseMs);
    else this.closeAt.delete(def.id);
    this.still=false;this.cachedAt=-Infinity;
  }
  toggle(id,point,now=this.clock(),openOnly=false) {
    const def=this.byId.get(id),state=this.states.get(id);
    if(!def||def.locked||Math.abs(doorFraction(state,now)-state.to)>EPSILON||(openOnly&&state.to!==0))return false;
    const group=this.group(def);
    for(const leaf of group)this.move(leaf,state.to===0?openingSide(leaf,point):0,now);
    return true;
  }
  /** Hold/reopen a closing door when a player's hull occupies its sweep. The server
   * publishes the new transition so late clients do not predict a different stop. */
  advance(now,players,hullFor){
    if(!this.definitions.length)return;
    const previous=this.lastAdvance;this.lastAdvance=now;
    let occupied;
    for(const def of this.definitions){
      if(now>=(this.closeAt.get(def.id)??Infinity))for(const other of this.group(def))this.move(other,0,now);
      const state=this.states.get(def.id);
      if(state.to!==0||state.from===0||previous>=state.startedAt+state.duration)continue;
      const a=doorFraction(state,previous),b=doorFraction(state,now),steps=Math.max(1,Math.ceil(Math.abs(b-a)*12));
      occupied??=[...players].filter(p=>p.alive);
      let blocked=false;
      for(let i=1;i<=steps&&!blocked;i++){
        const next=solid(def,doorPose(def,lerp(a,b,i/steps)));
        blocked=occupied.some(p=>hullContact(next,hullFor(p)));
      }
      if(blocked)for(const other of this.group(def)){const was=this.states.get(other.id);this.move(other,Math.sign(was.from)||1,now);}
    }
  }
  pose(id,now=this.clock()) {
    const def=this.byId.get(id);return def?doorPose(def,doorFraction(this.states.get(id),now)):null;
  }
  snapshot(){
    const now=this.clock(),result=[];
    for(const [id,state] of this.states){
      if(doorFraction(state,now)!==state.to)result.push({...state});
      else if(state.to!==defaultPosition(this.byId.get(id)))result.push({id,to:state.to});
    }
    return result;
  }
  applySnapshot(states) {
    if(!Array.isArray(states))return;
    const received=new Map(states.map(state=>[state?.id,state]));
    for(const [id,def] of this.byId){
      const incoming=received.get(id)||{to:defaultPosition(def)},prev=this.states.get(id);
      const v={id,from:incoming.from??incoming.to,to:incoming.to,startedAt:incoming.startedAt??0,duration:incoming.duration??0};
      if(![v.from,v.to,v.startedAt,v.duration].every(Number.isFinite)||Math.abs(v.from)>1||![0,1,-1].includes(v.to)||v.duration<0)continue;
      if(prev.startedAt===v.startedAt&&prev.to===v.to&&prev.from===v.from&&prev.duration===v.duration)continue;
      this.states.set(v.id,{id:v.id,from:v.from,to:v.to,startedAt:v.startedAt,duration:v.duration});
      this.cachedAt=-Infinity;this.still=false;
    }
  }
  solids(now=this.clock()) {
    if(this.still||now===this.cachedAt)return this.cached;
    this.cachedAt=now;this.still=true;
    this.cached=this.definitions.map(def=>{
      const state=this.states.get(def.id),f=doorFraction(state,now);
      if(f!==state.to)this.still=false;
      return solid(def,doorPose(def,f));
    });
    return this.cached;
  }
  rayHits(origin,direction,distance) {
    const hits=[];
    for(const s of this.solids()){
      const x=s.c.x-origin.x,y=s.c.y-origin.y,z=s.c.z-origin.z;
      const t=Math.max(0,Math.min(distance,x*direction.x+y*direction.y+z*direction.z));
      const dx=x-t*direction.x,dy=y-t*direction.y,dz=z-t*direction.z;
      if(dx*dx+dy*dy+dz*dz<=s.radius2+EPSILON)hits.push(...rayCrossings(s,origin,direction,distance));
    }
    return hits.sort((a,b)=>a.distance-b.distance);
  }
  hullIntersect(box) {
    let deepest=null;
    for(const s of this.solids()){const hit=hullContact(s,box);if(hit&&(!deepest||hit.depth>deepest.depth))deepest=hit;}
    return deepest?{...deepest,contacts:[deepest]}:null;
  }
  sweepDown(box,maxDrop) {
    let best=Infinity;
    for(const s of this.solids()){
      const gap=box.min.y-s.c.y-s.h.y;
      if(gap<-.0002||gap>maxDrop||gap>=best)continue;
      if(horizontalContact(s,(box.min.x+box.max.x)*.5,(box.min.z+box.max.z)*.5,(box.max.x-box.min.x)*.5,(box.max.z-box.min.z)*.5))best=Math.max(0,gap);
    }
    return Number.isFinite(best)?best:null;
  }
}

