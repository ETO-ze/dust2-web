import {edgeMovementInput} from '../scripts/maps/navigation-movement.mjs';

const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const level=(a,b)=>Math.abs(a.y-b.y)<.30;
function aligned(p,goal,next) {
  if(!goal||!next||!level(p,goal)||!level(goal,next))return false;
  const x=goal.x-p.x,z=goal.z-p.z,dx=next.x-goal.x,dz=next.z-goal.z;
  const len=Math.hypot(x,z)*Math.hypot(dx,dz);
  return len>1e-5&&(x*dx+z*dz)>.73*len;
}
function continuation(state,plan,next) {
  const i=state.index;
  const future=state.goals[i+1];
  if(future&&gap(state.goals[i],future)>.12)return future;
  if(plan?.mode!=='walk'||!next||next.crouch)return null;
  const portal=plan.goals?.[0];
  return portal&&gap(state.goals[i],portal)>.15?portal:next;
}

// Keep moving through consecutive level portals. Every segment still passes
// through the game's hull solver. Tight turns, crouches, landings and final
// destinations use the conservative, individually validated edge controller.
export function strideInput(control,p,plan,next) {
  const move=edgeMovementInput(control,p);
  if(!move)return null;
  const goal=control.goals[control.index];
  const remaining=gap(p,goal);
  // A difficult obstacle may need a running jump before the controller
  // senses a stall. No movement override, second impulse or midair jump.
  if(control.practice&&control.mode.startsWith('jump')&&!p.ladderId&&p.supportId==null){
    const {at,turn}=control.practice;
    if(control.jumps===0&&p.grounded&&remaining<=at){
      move.jump=true;
      control.jumps++;
      control.lastJumpTick=control.ticks;
    }
    if(turn&&(!control.jumps||(control.jumps===1&&control.ticks-control.lastJumpTick<6)))move.yaw+=turn;
  }
  if(control.tracked!==control.index||remaining+.045<(control.best??Infinity)){
    control.tracked=control.index;
    control.best=remaining;
    control.lastProgress=control.ticks;
  }
  if(control.mode!=='walk'||!p.grounded||p.ladderId||move.crouch||move.jump||remaining>.6)return move;
  const ahead=continuation(control,plan,next);
  if(!aligned(p,goal,ahead))return move;
  move.forward=1;
  if(remaining<.37){
    // Smooth the heading, without skipping a portal or steering off a ledge.
    const f=Math.min(.35,.14/Math.max(.01,gap(goal,ahead)));
    const x=goal.x+f*(ahead.x-goal.x),z=goal.z+f*(ahead.z-goal.z);
    move.yaw=Math.atan2(p.x-x,p.z-z);
  }
  return move;
}

// Express the same movement in a different camera basis. A turn of the
// camera must not throw away the world-space walking vector.
export function relativeMovement(move,yaw){
  const d=move.yaw-yaw,cos=Math.cos(d),sin=Math.sin(d);
  const f=move.forward||0,r=move.right||0;
  return {forward:f*cos+r*sin,right:r*cos-f*sin};
}

// Ease the second player's advance only when actively catching a slower
// partner ahead in a corridor. Never change a committed traversal.
export function pacePartner(p,move,mate,spacing) {
  if(!mate?.alive||mate.team!==p.team||!move||move.crouch||move.jump||move.knife||
    move.scriptedJump||!p.grounded||p.ladderId||!mate.grounded||Math.abs(p.y-mate.y)>.8)return move;
  const dx=mate.x-p.x,dz=mate.z-p.z;
  const x=-Math.sin(move.yaw),z=-Math.cos(move.yaw);
  const along=dx*x+dz*z,side=Math.abs(dx*z-dz*x);
  const ahead=(mate.vx||0)*x+(mate.vz||0)*z;
  const space=Math.max(2,Math.min(3.75,(spacing||4)*.72));
  if(ahead<1.8||side>1.05||along<.9||along>=space)return move;
  const limit=Math.max(.64,Math.min(1,ahead/6-.075+(along-1.2)*.14));
  return limit<move.forward?{...move,forward:limit}:move;
}
