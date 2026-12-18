import {groundResponse,RUN_SPEED} from '../shared/physics.js';
import {aimPitch} from '../shared/aim.js';
import {chainKick} from '../shared/classic-feel.js';
import {weaponSpeedScale} from '../shared/weapons.js';
import {angleDifference} from './bot-aim.js';
import timing from './data/squad-transitions.json' with {type:'json'};
import {recognizeDuel} from './replay-policy.js';

// This input receives only avatars already recognized by the room's vision
// system. It cannot resolve an arbitrary actor from a player ID.
export function focusVisible(state,p,visible,now,skill,weapon,random=Math.random) {
  const range=q=>Math.hypot(q.x-p.x,q.y-p.y,q.z-p.z);
  const heading=q=>Math.atan2(p.x-q.x,p.z-q.z);
  let selected=visible.find(q=>q.id===state.confirmedTarget);
  if(!selected){
    let best=Infinity;
    for(const q of visible){
      const angle=Math.abs(angleDifference(heading(q),p.yaw||0));
      const cost=angle*9+.29*range(q);
      if(cost<best){best=cost;selected=q;}
    }
  }
  const last=state.recognizedId;
  const remembered=state.previousVisibility?.get(selected?.id);
  const chain=state.burst;
  const distinct=last!=null&&selected!=null&&last!==selected.id;
  const elapsed=now-chain?.confirmedAt;
  const transfer=distinct&&remembered&&remembered.life===selected.lifeId&&
    remembered.self===p.lifeId&&now-remembered.at<375&&
    chain?.target===last&&chain.weapon===weapon.id&&weapon.automatic&&chain.left>0&&
    elapsed>=0&&elapsed<Math.min(375,timing.transfer.qMs[2])&&
    Math.abs(angleDifference(heading(selected),p.yaw||0))<.70;
  const changed=recognizeDuel(state,selected,now,skill,random);
  if(changed){
    state.transfer=false;
    if(chain?.weapon===weapon.id&&chain.left===0&&chain.next>now){
      // A new target never short-circuits the previous sequence's pause.
      state.burst={...chain,target:selected.id};
    }
    if(transfer){
      // The second avatar must have appeared in the preceding observation.
      // Never start firing at an unseen target, skip alignment, or restore
      // a completed burst's ammunition or cooldown.
      const delay=state.reactionAt-now;
      // These are intervals between registered avatar hits, not human
      // reaction times. Keep the normal skill, turn, sight and settle gates.
      const remaining=Math.max(120,timing.transfer.qMs[1]-elapsed);
      state.reactionAt=now+Math.max(120,delay*.36,Math.min(remaining,delay*.58));
      state.orientAt=now+Math.min(95,Math.max(55,delay*.17));
      state.burst={...chain,target:selected.id};
      state.transfer=true;
    }
  }else if(!selected)state.transfer=false;
  state.previousVisibility=new Map(visible.map(q=>[q.id,{life:q.lifeId,self:p.lifeId,at:now}]));
  return {target:selected,changed,transfer:!!(changed&&transfer)};
}

export function botCameraGoal(goal,weapon,p,skill,now,enabled) {
  if(!enabled||weapon.slot>2||!p.chain)return goal;
  const kick=chainKick(weapon,p.chain,now);
  const control=Math.max(.62,Math.min(.96,1.10-.22*skill.aimErrorScale));
  return {yaw:goal.yaw-control*kick.yaw,pitch:aimPitch(goal.pitch,-control*kick.pitch)};
}

export function effectiveView(input,weapon,p,now,enabled) {
  if(!enabled||!p.chain)return input;
  const kick=chainKick(weapon,p.chain,now);
  return {yaw:input.yaw+kick.yaw,pitch:aimPitch(input.pitch,kick.pitch)};
}

// Invert one ordinary game movement step, limited to a single input frame.
// Never modify velocity, origin, airborne motion or a teammate's movement.
export function stopInput(p,input,dt=1/30) {
  if(!p.grounded||p.ladderId||p.objectiveLocked||input.interact||input.jump||
    input.forward||input.right||input.walk||input.crouch||p.crouch||p.supportId!=null)return false;
  const v=Math.hypot(p.vx||0,p.vz||0);
  const t=groundResponse(dt);
  if(v<.75||t<=0||t>=1)return false;
  const speed=RUN_SPEED*weaponSpeedScale(p.weapon,p.zoomLevel);
  const power=Math.min(1,v*(1-t)/(speed*t))/v;
  const s=Math.sin(input.yaw),c=Math.cos(input.yaw);
  input.forward=(s*p.vx+c*p.vz)*power;
  input.right=(-c*p.vx+s*p.vz)*power;
  input.fire=false;
  return true;
}
