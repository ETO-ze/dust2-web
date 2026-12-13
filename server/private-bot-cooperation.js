import {teammateRisk} from './bot-trajectory.js';
import {eyePosition} from '../shared/aim.js';
const automated=p=>p.bot&&!p.controllerId&&!p.controlledBy&&p.alive;
const turn=(p,target)=>({yaw:Math.atan2(target.x-p.x,target.z-p.z),pitch:0});

/** Team-only flash warning. It can request normal bot turn inputs, never
 * rotate a human/taken-over body or waive the actual release safety check. */
export class PrivateFlashCooperation {
 constructor(clock,world){this.clock=clock;this.world=world;this.warnings=new Map();}
 clear(){this.warnings.clear();}
 cancel(p){if(this.warnings.get(p.team)?.ownerId===p.id)this.warnings.delete(p.team);}
 prepare(p,result,players){
  const active=this.warning(p.team);
  if(active&&active.ownerId!==p.id)return false;
  const projected=players.map(q=>q.team===p.team&&automated(q)?{...q,...turn(q,result.point)}:q);
  if(teammateRisk(this.world,p,result,projected,'flashbang'))return false;
  this.warnings.set(p.team,{ownerId:p.id,result,until:this.clock()+4000,released:false,turning:new Set()});return true;
 }
 warning(team){const w=this.warnings.get(team);if(w&&w.until<=this.clock()){this.warnings.delete(team);return null;}return w;}
 canRelease(p,players){const w=this.warning(p.team);return w?.ownerId===p.id&&!teammateRisk(this.world,p,w.result,players.filter(q=>q!==p),'flashbang');}
 released(p){const w=this.warning(p.team);if(w?.ownerId===p.id){w.released=true;w.until=this.clock()+w.result.seconds*1000+250;}}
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
