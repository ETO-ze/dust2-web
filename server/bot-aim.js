export const BOT_AIM=Object.freeze({maxYawSpeed:3.6,maxPitchSpeed:2.6,damping:9,alignedRadians:.035,settleSeconds:.12});
// Baseline aim limits are identical for both teams. Streak adaptation adjusts
// reaction/error in bot-adaptation.js and never raises these angular limits.
import {botSkill} from '../shared/bot-difficulty.js';
export const BOT_SKILL=botSkill('normal');
export const angleDifference=(target,current)=>Math.atan2(Math.sin(target-current),Math.cos(target-current));
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));

/** Damped shortest-arc aiming with explicit angular-velocity bounds. */
export function smoothBotAim(current,target,dt){
  const step=clamp(Number.isFinite(dt)?dt:0,0,.1),blend=1-Math.exp(-BOT_AIM.damping*step);
  const yawDelta=angleDifference(target.yaw,current.yaw),pitchDelta=target.pitch-current.pitch;
  const yaw=current.yaw+clamp(yawDelta*blend,-BOT_AIM.maxYawSpeed*step,BOT_AIM.maxYawSpeed*step);
  const pitch=clamp(current.pitch+clamp(pitchDelta*blend,-BOT_AIM.maxPitchSpeed*step,BOT_AIM.maxPitchSpeed*step),-1.48,1.48);
  return {yaw:Math.atan2(Math.sin(yaw),Math.cos(yaw)),pitch,
    aligned:Math.hypot(angleDifference(target.yaw,yaw),target.pitch-pitch)<=BOT_AIM.alignedRadians};
}

const motion=new WeakMap();
/** Continuous angular velocity for ordinary looking and tracking, reset on a new life or view discontinuity. */
export function followBotView(p,target,dt,yawLimit=BOT_AIM.maxYawSpeed){
  const step=clamp(dt||0,0,.1),yaw=p.yaw||0,pitch=p.pitch||0;
  let v=motion.get(p);
  if(!v||v.life!==p.lifeId||Math.abs(angleDifference(yaw,v.yaw))>.08||Math.abs(pitch-v.pitch)>.08){
    v={life:p.lifeId,yawSpeed:0,pitchSpeed:0};motion.set(p,v);
  }
  function advance(delta,field,max,accel){
    // Reserve enough angle to brake before the target, including this tick.
    const brake=accel*step;
    const speedLimit=Math.min(max,Math.sqrt(brake*brake+2*accel*Math.abs(delta))-brake);
    const wanted=clamp(delta*BOT_AIM.damping,-speedLimit,speedLimit);
    v[field]+=clamp(wanted-v[field],-accel*step,accel*step);
    const change=v[field]*step;
    if(delta*change>=0&&Math.abs(change)>=Math.abs(delta)){v[field]=0;return delta;}
    return change;
  }
  const y=yaw+advance(angleDifference(target.yaw,yaw),'yawSpeed',clamp(yawLimit,.55,BOT_AIM.maxYawSpeed),16);
  v.yaw=Math.atan2(Math.sin(y),Math.cos(y));
  v.pitch=clamp(pitch+advance(target.pitch-pitch,'pitchSpeed',BOT_AIM.maxPitchSpeed,12),-1.48,1.48);
  return {yaw:v.yaw,pitch:v.pitch,aligned:Math.hypot(angleDifference(target.yaw,v.yaw),target.pitch-v.pitch)<=BOT_AIM.alignedRadians};
}
