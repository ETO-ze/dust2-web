import {floorHeight,isHullClear,supportHeight,CROUCH_HEIGHT,STAND_HEIGHT,PLAYER_RADIUS} from '../shared/physics.js';

const clearance=PLAYER_RADIUS*2+.08;
const horiz=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
function safeGround(p,x,z){
  const floor=floorHeight(x,z,p.y+.48,1.03);
  if(floor===null||Math.abs(floor-p.y)>=.43)return false;
  const height=p.crouch?CROUCH_HEIGHT:STAND_HEIGHT;
  if(isHullClear({x,y:floor+.022,z},height))return true;
  const ledge=supportHeight(x,z,p.y+.45,.9,height);
  return ledge!==null&&Math.abs(ledge-p.y)<.43&&Math.abs(ledge-floor)<.24;
}
export function avoidTeamTraffic(p,move,team,state,now,canStand=safeGround){
  if(!move||move.jump||move.knife||move.scriptedJump||!p.grounded||p.ladderId||p.supportId!=null)return move;
  const dx=-Math.sin(move.yaw),dz=-Math.cos(move.yaw);
  const nearby=team.filter(q=>{
    if(q.id===p.id||!q.alive||q.team!==p.team)return false;
    const d=horiz(p,q);
    if(d>=2.35)return false;
    if(Math.abs(q.y-p.y)<.83)return true;
    // At the lip of a drop the lower actor's shoulders can still overlap
    // the runner, even though the two floor heights are different.
    const lower=q.y<p.y?q:p;
    return d<.94&&Math.abs(q.y-p.y)<(lower.height??(lower.crouch?CROUCH_HEIGHT:STAND_HEIGHT))-.02;
  });
  const blocker=nearby.find(q=>{
    const x=q.x-p.x,z=q.z-p.z,along=dx*x+dz*z;
    return along>-.05&&along<1.56&&Math.abs(dx*z-dz*x)<clearance;
  });
  if(!blocker){state.traffic=null;return move;}
  // Hold a passing side briefly so both runners do not oscillate in a doorway.
  if(state.traffic?.blocker===blocker.id&&state.traffic.until>now)
    return {...move,yaw:state.traffic.yaw,forward:state.traffic.speed};
  let best=null;
  const previous=state.traffic?.side;
  for(const side of [previous||-1,-(previous||-1)])for(const angle of [.63,1.04,1.52,1.94]){
    const yaw=move.yaw+side*angle,x=-Math.sin(yaw),z=-Math.cos(yaw);
    const reachable=[.32,.79].every(k=>canStand(p,p.x+x*k,p.z+z*k));
    if(!reachable)continue;
    let min=2;
    for(const q of nearby){
      // Check the passing segment, including the ally's current direction.
      for(const t of [.25,.55,.85]){
        const gap=Math.hypot(p.x+x*t-(q.x+(q.vx||0)*t*.11),p.z+z*t-(q.z+(q.vz||0)*t*.11));
        min=Math.min(min,gap);
      }
    }
    const score=Math.min(1.05,min)*2.8+Math.cos(angle)*.55+(side===previous?.13:0);
    if(min>.48&&(!best||score>best.score))best={yaw,score,side,speed:Math.min(1,Math.max(.72,move.forward||0))};
  }
  state.traffic={blocker:blocker.id,yaw:best?.yaw??move.yaw,side:best?.side,speed:best?.speed??0,until:now+175};
  return {...move,yaw:state.traffic.yaw,forward:state.traffic.speed};
}
