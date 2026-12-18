import {teammateRisk} from './bot-trajectory.js';
import {eyePosition} from '../shared/aim.js';
const automated=p=>p.bot&&!p.controllerId&&!p.controlledBy&&p.alive;
// The gate and pace calculation share the same horizontal radius. A small
// margin avoids counting a deliberately braked frame as a blocked waypoint.
const holdRadius=7.36;
const turn=(p,target)=>({yaw:Math.atan2(target.x-p.x,target.z-p.z),pitch:0});

/** Team-only flash warning. It can request normal bot turn inputs, never
 * rotate a human/taken-over body or waive the actual release safety check. */
export class PrivateFlashCooperation {
 constructor(clock,world){this.clock=clock;this.world=world;this.warnings=new Map();}
 clear(){this.warnings.clear();}
 cancel(p){
  const active=this.warnings.get(p.team);
  if(active?.ownerId===p.id&&!active.released)this.warnings.delete(p.team);
 }
 effect(id){
  if(id==null)return;
  for(const [team,w] of this.warnings){
   if(w.released&&w.grenadeId===id)this.warnings.delete(team);
  }
 }
 prepare(p,result,players){
  const active=this.warning(p.team);
  if(active&&(active.ownerId!==p.id||active.released))return false;
  const projected=players.map(q=>q.team===p.team&&automated(q)?{...q,...turn(q,result.point)}:q);
  if(teammateRisk(this.world,p,result,projected,'flashbang'))return false;
  const now=this.clock();
  this.warnings.set(p.team,{ownerId:p.id,result,until:now+4000,released:false,turning:new Set(),
   effectAt:now+750+result.seconds*1000});return true;
 }
 warning(team){const w=this.warnings.get(team);if(w&&w.until<=this.clock()){this.warnings.delete(team);return null;}return w;}
 canRelease(p,players){const w=this.warning(p.team);return w?.ownerId===p.id&&!teammateRisk(this.world,p,w.result,players.filter(q=>q!==p),'flashbang');}
 released(p,id){
  const w=this.warning(p.team);
  if(w?.ownerId===p.id){
   w.released=true;w.grenadeId=id;w.effectAt=this.clock()+w.result.seconds*1000;w.until=w.effectAt+250;
  }
 }
 // Protect the in-game effect's near zone while an ally is turning.
 // Avoid feeding jumps, ladders or scripted inputs into a camera turn.
 canStride(p,next){
  const w=this.warning(p.team);
  if(!w||!next||!p.grounded||p.ladderId||p.supportId!=null)return false;
  const g=w.result.point;
  const gap=Math.hypot(p.x-g.x,p.z-g.z);
  const ahead=Math.hypot(next.x-g.x,next.z-g.z);
  return gap>holdRadius+.1||ahead>=gap+.1;
 }
 // Approach the edge of the protected area as the in-game timer expires.
 // Only scale an existing walking command. Keep its heading, the camera and
 // every live visibility/teammate check independent of the forecast.
 pace(p,move){
  if(!move||!automated(p)||!p.grounded||p.ladderId||p.supportId!=null||
     move.jump||move.scriptedJump||move.knife||move.queue)return move;
  const w=this.warning(p.team);
  if(!w||!w.released&&w.ownerId===p.id)return move;
  const g=w.result.point,x=g.x-p.x,z=g.z-p.z,d=Math.hypot(x,z);
  const f=move.forward||0,r=move.right||0,c=Math.cos(move.yaw),s=Math.sin(move.yaw);
  const closing=(x*(r*c-f*s)-z*(f*c+r*s))/Math.max(.01,d);
  if(!(closing>.06))return move;
  const delay=Math.max(.12,(w.effectAt-this.clock())/1000);
  const room=Math.max(0,d-holdRadius);
  const speed=move.crouch?2.15:6;
  const ratio=room/(delay*speed*closing);
  return ratio<1?{...move,forward:f*ratio,right:r*ratio}:move;
 }
 instruction(p){
  if(!automated(p))return null;
  const w=this.warning(p.team);if(!w||w.ownerId===p.id&&!w.released)return null;
  if(!w.turning.has(p.id)){
   if(!teammateRisk(this.world,p,w.result,[p],'flashbang'))return null;
   w.turning.add(p.id);
  }else{
   // Once the pawn has turned it is safe precisely because it is looking away.
   // Keep that facing until the flash goes off, unless it moves behind cover.
   const eye=eyePosition(p),target=w.result.point;
   if(Math.hypot(eye.x-target.x,eye.y-target.y,eye.z-target.z)>24||!this.world.clearSight(eye,target)){
    w.turning.delete(p.id);return null;
   }
  }
  return turn(p,w.result.point);
 }
}
