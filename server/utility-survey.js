// Only a scheduling hint for our discrete game simulator. Test a virtual
// action as the character continues down its NAV path. A passing probe is
// never used to release an effect; the actor's actual pose is checked again.
import {createThrowProbe,usefulThrow} from './bot-trajectory.js';
import {smoothBotAim} from './bot-aim.js';
import {lookAt} from './bot-perception.js';
import {groundResponse,RUN_SPEED} from '../shared/physics.js';
import {eyePosition} from '../shared/aim.js';

export const gestures=Object.freeze([
  [.15,.5],[-.16,1],[.4,.5],[.15,1],[.64,.5],[-.24,.5]
].map(([pitch,strength])=>Object.freeze({pitch,strength})));

export function controlsFor(p,target,gesture){
  return {
    yaw:gesture.yaw??lookAt(eyePosition(p),target).yaw,pitch:gesture.pitch,
    throwStrength:gesture.strength,throwMode:gesture.strength===.5?'lob':'full'
  };
}
export function candidateGesture(u){
  return u.learned&&u.candidate===0
    ? {yaw:u.learned.yaw,pitch:u.learned.pitch,strength:u.learned.throwStrength}
    : gestures[u.candidate-Number(!!u.learned)];
}

// Aim preparation overlaps the approach and sliced checks. There is no
// selection, release or change to the predicted origin in this function.
export function prepareUtilityView(p,u,dt){
  if(!['approach','settle','probe'].includes(u.phase))return null;
  const gesture=candidateGesture(u);
  if(!gesture)return null;
  const {yaw,pitch}=smoothBotAim(p,controlsFor(p,u.target,gesture),dt);
  return {yaw,pitch};
}
// Solve for the next ordinary ground input, allowing the view to turn
// independently. Clamp at running speed even when crossing the goal.
export function approachInput(p,stand,yaw,dt,speedScale=1){
  if(!(dt>0)||!(speedScale>0))return null;
  const dx=stand.x-p.x,dz=stand.z-p.z,d=Math.hypot(dx,dz);
  if(d<=.043&&Math.hypot(p.vx,p.vz)<=1.25)return null;
  const t=groundResponse(dt),speed=RUN_SPEED*speedScale;
  const k=d?Math.min(speed/d,1/dt,16):0;
  const x=dx*k-p.vx*(1-t),z=dz*k-p.vz*(1-t);
  const scale=Math.max(Math.hypot(x,z),speed*t,.01);
  const sin=Math.sin(yaw),cos=Math.cos(yaw);
  return {walk:false,forward:(-sin*x-cos*z)/scale,right:(cos*x-sin*z)/scale};
}

export function effectFits(world,result,plan,goal){
  const sight=plan.weapon==='smokegrenade'&&!plan.learned&&goal?
    [{...goal,y:goal.y+1.4},{...plan.target,y:plan.target.y+1.4}]:null;
  return usefulThrow(result,{weapon:plan.weapon,target:plan.target,sight,areaSmoke:!!sight},world);
}
export function canSurvey(p,input){
  return p.grounded&&!input.interact&&!input.jump&&!input.reload&&!p.ladderId&&p.supportId==null&&
    !input.crouch&&Math.hypot(input.forward,input.right)>.24;
}
export function surveyFrame(world,p,u,goal,budget,create=createThrowProbe){
  // Two planners can share a lane, but never a probe's simulation state.
  const gesture=gestures[u.candidate];
  if(!gesture)return 'reject';
  if(!u.survey){
    const pose={...p,vx:0,vy:0,vz:0};
    u.survey={pose,probe:create(world,pose,u.weapon,controlsFor(p,u.target,gesture))};
  }
  const {pose,probe}=u.survey;
  if(Math.abs(p.y-pose.y)>.32||Math.hypot(p.x-pose.x,p.z-pose.z)>1.4)return 'reject';
  const effect=probe.step(budget);
  if(!effect)return 'pending';
  u.survey=null;
  if(effectFits(world,effect,u,goal))return 'possible';
  u.candidate++;
  return u.candidate<gestures.length?'pending':'reject';
}
