import {stepPlayer,isHullClear,PLAYER_RADIUS} from '../shared/physics.js';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const diameter=PLAYER_RADIUS*2;

// A held post can sit on the only walking connection. Advance an existing
// patrol when a live teammate needs the passage, once per current post.
export function blockingPost(p,order,players,states){
 if(!p.alive||order.role!=='anchor'||order.state!=='advance'||p.team!=='CT'||p.objectiveLocked||
    !p.grounded||p.ladderId||p.supportId!=null||!p.bot||p.controllerId||p.controlledBy||
    p.botAI?.peek||p.botAI?.engaging||p.botAI?.utility)return false;
 for(const q of players){
  if(q===p||q.team!==p.team||!q.bot||!q.alive||q.controllerId||q.controlledBy||!q.grounded||
     q.ladderId||q.supportId!=null||q.objectiveLocked||q.botAI?.engaging||q.botAI?.peek||
     Math.abs(q.y-p.y)>.72||distance(q,p)>2.3)continue;
  const s=states.get(q.id);
  if(!s?.controller?.traffic||s.utility||s.jumpControl||s.index>=s.path.length-2)continue;
  const onPath=n=>n&&distance(p,n)<.78&&Math.abs(p.y-n.y)<.64;
  if(onPath(s.path[s.index])||onPath(s.path[s.index+1]))return true;
 }
 return false;
}

export function nearGuard(p,post,players){
 for(const q of players){
  if(q!==p&&q.team===p.team&&q.alive&&Math.abs(q.y-post.y)<.85&&distance(q,post)<1.7)return true;
 }
 return false;
}

// An actor that has reached the buffer must yield space for the rest
// of the group. Validate a short step with the same bodies and terrain.
// Each warning gets one attempt. No invented speed or position changes.
export function makeSpace(p,point,allies,speedScale,step=stepPlayer,clear=isHullClear){
 const heading=Math.atan2(point.x-p.x,point.z-p.z);
 const start=Math.hypot(p.x-point.x,p.z-point.z);
 if(!Number.isFinite(start)||start>7.85||!p.grounded||p.ladderId||p.supportId!=null||p.objectiveLocked)return null;
 const near=allies.filter(q=>q.team===p.team&&q.alive&&q.id!==p.id&&Math.hypot(p.x-q.x,p.z-q.z)<3);
 if(near.some(q=>q.supportId===p.id))return null;
 let best=null;
 for(const angle of [0,.95,-.95]){
  const yaw=heading+angle,x=-Math.sin(yaw),z=-Math.cos(yaw);
  const actor={...p},input={forward:.42,yaw,crouch:p.crouch,speedScale};
  let safe=true;
  for(let i=0;i<18;i++){
   if(i>=11)input.forward=0;
   step(actor,input,1/30,near);
   if(!actor.grounded||actor.outOfWorld||actor.supportId!=null||actor.ladderId||Math.abs(actor.y-p.y)>.24||Math.hypot(actor.x-point.x,actor.z-point.z)<start-.16){
    safe=false;break;
   }
  }
  const along=(actor.x-p.x)*x+(actor.z-p.z)*z;
  if(!safe||along<.55||!clear({...actor,y:actor.y+.005},actor.height))continue;
  const gain=Math.hypot(actor.x-point.x,actor.z-point.z)-start;
  const room=near.reduce((r,q)=>Math.min(r,Math.hypot(actor.x-q.x,actor.z-q.z)),1.8);
  if(gain<.28||room<.73)continue;
  const score=gain+.47*room;
  if(!best||score>best.score)best={yaw,score,x:p.x,z:p.z};
 }
 return best;
}

// A collision-only test does not observe the teammate blocking a portal.
// Repeating it in place is expensive and can reset the stall timer forever.
export function beginWalkProbe(control,p,target,now){
 const cache=control.probes||=new Map(),last=cache.get(target);
 const vx=p.vx||0,vz=p.vz||0;
 if(last&&now<last.until&&last.crouch===p.crouch&&distance(p,last)<.28&&
    Math.abs(p.y-last.y)<.14&&Math.hypot(vx-last.vx,vz-last.vz)<1.8)return false;
 cache.set(target,{x:p.x,y:p.y,z:p.z,crouch:p.crouch,vx,vz,until:now+1450});
 return true;
}

// At a narrow corner two actors can each be waiting for the other's
// intermediate waypoint. Advance only the waypoint cursor when an ordinary
// walk from the live pose reaches this very same edge's exit. No shortcut
// through a wall, an ally, a ladder or a scripted traversal.
export function tryWalkExit(control,p,mates,now,speedScale,probe){
 if(control.mode!=='walk'||control.index!==control.goals.length-2||
    !p.grounded||p.ladderId||p.supportId!=null||p.objectiveLocked)return false;
 const end=control.goals.at(-1);
 if(!end||!beginWalkProbe(control,p,'direct',now))return false;
 const bodies=mates.filter(q=>q.team===p.team&&q.alive&&q.id!==p.id);
 const trial=probe({x:p.x,y:p.y,z:p.z,crouch:p.crouch},end,{
  initialState:p,walkOnly:true,goals:[{x:end.x,y:end.y,z:end.z}],
  speedScale,maxTicks:40,bodies
 });
 if(!trial.passed||trial.endState?.ladderId||trial.endState?.supportId!=null)return false;
 control.index++;
 control.stalled=0;
 control.traffic=true;
 return true;
}


// Near the rim of a prop, re-enter the same edge slightly to one side.
// One candidate per call. The walk must return to the original endpoint
// without leaving the ground, including when the approach has momentum.
export function roundCorner(control,p,mates,speedScale,probe){
 const mid=control.goals[control.index],end=control.goals.at(-1);
 if(control.mode!=='walk'||!mid||!end||control.rounded||control.stalled<10||
    !p.grounded||p.ladderId||p.supportId!=null||p.objectiveLocked||control.staged||
    control.index<control.goals.length-2||Math.abs(p.y-mid.y)>.38||
    Math.abs(p.y-end.y)>.38||distance(p,mid)<.58||distance(p,mid)>2.8||distance(p,end)>7.25||
    mid!==end&&!(mid.width>1.75))return false;
 const attempt=control.cornerAttempts||0;
 if(attempt>=2)return false;
 const axis=Math.abs(mid.x-p.x)>Math.abs(mid.z-p.z)?'z':'x';
 const turn={x:mid.x,y:mid.y,z:mid.z};
 turn[axis]+=attempt===0?-.6:.6;
 control.cornerAttempts=attempt+1;
 const bodies=mates.filter(q=>q.team===p.team&&q.id!==p.id&&q.alive);
 const trial=probe({x:p.x,y:p.y,z:p.z,crouch:p.crouch},end,{
   initialState:p,walkOnly:true,groundOnly:true,goals:[turn,end],bodies,speedScale,maxTicks:78
 });
 if(!trial.passed||trial.endState?.supportId!=null||trial.endState?.ladderId)return false;
 control.goals=[...control.goals.slice(0,control.index),turn,end];
 control.rounded=true;
 control.stalled=0;
 control.tracked=null;
 control.passage=null;
 control.lastProgress=control.ticks;
 return true;
}

// Avoid oscillation around a stopped teammate at the final walking waypoint.
// Check the full walk with the same bodies, then keep ordinary directional
// inputs only while those bodies stay put. Never skip the following link.
export function provedPassage(control,p,mates,now,speedScale,probe){
 const end=control.goals.at(-1);
 const permit=control.passage;
 if(permit)control.passage=null;
 if(control.mode!=='walk'||control.index!==control.goals.length-1||!control.traffic||!end||
    !p.grounded||p.ladderId||p.supportId!=null||p.objectiveLocked||distance(p,end)>2.5||
    Math.abs(p.y-end.y)>.41)return false;
 const nearby=mates.filter(q=>q.team===p.team&&q.alive&&q.id!==p.id&&
   Math.abs(q.y-p.y)<1.5&&(distance(q,p)<2||distance(q,end)<1.2));
 if(!nearby.length||nearby.some(q=>Math.hypot(q.vx||0,q.vz||0)>.8||!q.grounded||q.supportId!=null))return false;
 if(permit&&now<permit.until&&permit.bodies.length===nearby.length&&
   nearby.every((q,i)=>q.id===permit.bodies[i].id&&distance(q,permit.bodies[i])<.1&&
     Math.abs(q.y-permit.bodies[i].y)<.12)){
  control.passage=permit;
  return true;
 }
 if(!probe||!beginWalkProbe(control,p,'pass',now))return false;
 const trial=probe({x:p.x,y:p.y,z:p.z,crouch:p.crouch},end,{
   initialState:p,walkOnly:true,groundOnly:true,bodies:nearby,goals:[{x:end.x,y:end.y,z:end.z}],
   speedScale,maxTicks:34
 });
 if(!trial.passed||trial.endState?.supportId!=null||trial.endState?.ladderId)return false;
 control.passage={until:now+Math.min(1120,trial.ticks*1000/30+120),
   bodies:nearby.map(q=>({x:q.x,y:q.y,z:q.z,id:q.id}))};
 return true;
}
// Once a teammate has diverted a runner, the previous straight-line approach
// may no longer fit. Try one physical replay from the actual pose. A small
// lip keeps its destination. A crowded slope must retain every next portal.
export function crowdedExit(control,p,mates,following,next,speedScale,probe){
 const {b,goals,index}=control;
 if(!b||control.mode!=='walk'||!control.traffic||control.crowdTried||control.staged||
    control.triedStep||index!==goals.length-1||control.ticks-(control.lastProgress||0)<15||
    !p.grounded||p.ladderId||p.supportId!=null||p.objectiveLocked)return null;
 const gap=distance(p,b),rise=b.y-p.y;
 if(gap>1.28||Math.abs(rise)>.39)return null;
 const bodies=mates.filter(q=>q.id!==p.id&&q.team===p.team&&q.alive);
 const lip=gap<.48&&rise>.08;
 if(!lip){
  if(!next||following?.mode!=='walk'||following.link||!following.goals?.length||
     Math.abs(next.y-p.y)<.58||Math.abs(next.y-p.y)>1.65||distance(p,next)>6.5||
     !bodies.some(q=>Math.abs(q.y-b.y)<.62&&distance(q,b)<1.45))return null;
 }
 const start={x:p.x,y:p.y,z:p.z,crouch:p.crouch};
 // Only the join to the original portal is new. The existing continuation
 // can include a normal descending step, so keep its entire controller.
 const portal=lip?b:following.goals[0];
 if(!lip&&(Math.abs(portal.y-p.y)>.47||distance(p,portal)>2.7))return null;
 control.crowdTried=true;
 const plan=probe(start,portal,{
  initialState:p,bodies,speedScale,maxTicks:40,unassisted:true,
  walkOnly:!lip,groundOnly:!lip,goals:lip?undefined:[portal]
 });
 if(!plan.passed||!plan.endState?.grounded||plan.endState.ladderId||plan.endState.supportId!=null||
    (lip?plan.mode==='walk':plan.mode!=='walk'))return null;
 return {advance:lip?0:1,start,plan:lip?plan:following};
}

// Before the carrier arrives, the other bots can share a destination
// without all walking to its centre. Keep each reservation for that order.
export function freePost(p,s,order,players,states,graph,now,clear){
 const site=graph.map.sites[order.site],goal=order.goal;
 if(!site||!goal||p.hasBomb||p.objectiveLocked||p.controlledBy||p.controllerId||!p.bot||!p.alive||
    p.team!=='T'||order.state!=='advance'||distance(goal,site)>1.8||Math.abs(goal.y-site.y)>1)return;
 const last=s.waitPost;
 if(last){
  if(last.site===order.site&&last.revision===order.revision&&distance(p,site)<8)return last.node;
  s.waitPost=null;
 }
 // Do not redirect an unobstructed approach or claim a separate post
 // for an actor already standing comfortably at the same level.
 if(!s.controller||s.controller.mode!=='walk'||(s.controller.stalled||0)<8)return;
 if(s.utility||s.target||p.botAI?.engaging||p.botAI?.peek||s.jumpControl||p.ladderId||!p.grounded||p.supportId!=null||
    distance(p,goal)>4.35||Math.abs(p.y-goal.y)>1.75||now<(s.waitCheck||0))return;
 s.waitCheck=now+450;
 const mates=players.filter(q=>q!==p&&q.alive&&q.team===p.team);
 if(!mates.some(q=>Math.abs(q.y-goal.y)<.82&&distance(q,goal)<1.16))return;
 const used=mates.map(q=>states.get(q.id)?.waitPost).filter(r=>r?.site===order.site);
 const options=[...graph.nodes.values()].filter(n=>distance(n,goal)>2&&distance(n,goal)<5&&
  distance(p,n)<4.6&&Math.abs(n.y-p.y)<.56&&graph.standAllowed(n)&&
  !nearGuard(p,n,mates)&&used.every(r=>distance(r.node,n)>1.6))
  .sort((a,b)=>distance(a,p)-distance(b,p));
 for(const n of options.slice(0,5)){
  if(!clear({x:p.x,y:p.y+.8,z:p.z},{x:n.x,y:n.y+.8,z:n.z}))continue;
  const path=graph.route(p,n);
  if(path?.length&&path.length<10){
   s.waitPost={site:order.site,revision:order.revision,node:n};
   return n;
  }
 }
}

// A player-sized destination is an area. Only the LAST walking edge may
// terminate early. Portals, vertical links and objectives keep their checks.
export function localArrival(p,goal,team,clear,{shared=true}={}){
 if(!p.grounded||p.ladderId||p.supportId!=null||!goal)return false;
 const d=distance(p,goal),dy=Math.abs(p.y-goal.y);
 if(d>1.52||dy>.46)return false;
 const within=d<.34&&dy<.27;
 if(!within&&(!shared||!team.some(q=>q.alive&&q.team===p.team&&q.id!==p.id&&
    Math.abs(q.y-goal.y)<.48&&distance(q,goal)<.71)))return false;
 const origin={x:p.x,y:p.y+.8,z:p.z},target={x:goal.x,y:goal.y+.8,z:goal.z};
 return d<.04||clear(origin,target);
}

// A narrow landing is single-file. A claim expires when its owner
// changes goals, dies or gives up the approach.
export function landingTurn(claims,p,team,goal,now){
 const key=p.team+'/'+goal.id;
 for(const [id,claim] of claims){
  if(claim.until<=now||!team.some(q=>q.id===claim.owner&&q.alive&&q.team===claim.team)){
   claims.delete(id);
   continue;
  }
  if(claim.team!==p.team||claim.owner===p.id)continue;
  // Adjacent polygons often describe the same one-player-wide ledge.
  if(id===key||Math.abs(goal.y-claim.goal.y)<.53&&distance(goal,claim.goal)<1.37)return false;
 }
 if(team.some(q=>q.id!==p.id&&q.alive&&q.team===p.team&&
       Math.abs(q.y-goal.y)<1.2&&distance(q,goal)<1.16))return false;
 for(const [id,claim] of claims)if(claim.owner===p.id)claims.delete(id);
 claims.set(key,{owner:p.id,team:p.team,until:now+850,goal});
 return true;
}

export function narrowLanding(n){
 if(!n?.corners?.length)return false;
 const x=n.corners.map(p=>p[0]),z=n.corners.map(p=>p[2]);
 return Math.min(Math.max(...x)-Math.min(...x),Math.max(...z)-Math.min(...z))<1.35;
}

// Some level crossings go over an obstacle even though the two floors
// have the same height. Long rehearsals indicate a climb or a tight turn.
export function singleFile(a,b,plan){
 return plan?.mode?.startsWith('jump')&&narrowLanding(b)&&
   (Math.abs(a.y-b.y)>=.36||plan.ticks>=60);
}

// Count a pair of teammates once even if they cross several triangles of
// one ledge. A second lane is worth considering only behind that pair.
export function queuedLandings(mates,states,plans) {
 const landings=[];
 for(const ally of mates){
  if(!ally.alive||!ally.bot||ally.controllerId||ally.controlledBy)continue;
  const state=states.get(ally.id);
  if(!state?.path.length)continue;
  const {path,index}=state;
  for(let i=index+1;i<path.length;i++){
   const a=path[i-1],b=path[i];
   if(!singleFile(a,b,plans.get(a.id+'>'+b.id)))continue;
   const same=landings.find(q=>Math.abs(q.goal.y-b.y)<.53&&distance(q.goal,b)<1.37);
   if(same)same.owners.add(ally.id);
   else landings.push({goal:b,owners:new Set([ally.id])});
  }
 }
 const queued=landings.filter(q=>q.owners.size>=2);
 if(!queued.length)return null;
 return (a,b)=>{
  if(!singleFile(a,b,plans.get(a.id+'>'+b.id)))return 0;
  const ledge=queued.find(q=>Math.abs(q.goal.y-b.y)<.53&&distance(q.goal,b)<1.37);
  return ledge?Math.min(18,6*(ledge.owners.size-1)+5):0;
 };
}

// When a verified jump follows a sharp turn, the inherited lateral speed
// can carry the player over the edge. Centre the approach with ordinary axis
// inputs, bounded to a few ticks. Open run-ups remain uninterrupted.
export function settleApproach(control,p){
 const {a,b}=control;
 if(control.staged||control.ticks||!control.mode?.startsWith('jump')||
    !p.grounded||p.ladderId||p.supportId!=null)return null;
 const speed=Math.hypot(p.vx||0,p.vz||0),d=distance(p,a);
 if(control.preparing==null){
  const len=Math.max(.01,distance(a,b));
  const side=Math.abs((b.x-a.x)*(p.vz||0)-(b.z-a.z)*(p.vx||0))/len;
  const along=((b.x-a.x)*(p.vx||0)+(b.z-a.z)*(p.vz||0))/len;
  control.preparing=(Math.abs(b.y-a.y)>.32||narrowLanding(b))&&
    (side>.65||along<-.2||along>1.4||p.lastJump)?0:10;
 }
 const precise=control.preparing<10&&b.y-a.y>1.12&&narrowLanding(a);
 if(d>.38||Math.abs(a.y-p.y)>.37||control.preparing++>=10||
    d<=(precise?.017:.038)&&speed<(precise?.069:.18)&&!p.lastJump){
  control.staged=true;
  return null;
 }
 // Approximate the next ground step, resisting side drift on the run-up.
 const x=a.x-p.x-(p.vx||0)*.035,z=a.z-p.z-(p.vz||0)*.035;
 return {yaw:Math.atan2(-x,-z),forward:d<(precise?.011:.028)?0:Math.min(.62,Math.hypot(x,z)*3.6),crouch:!!a.crouch,knife:true,staging:true};
}

// A drop onto another player is NOT a failed navigation edge. Rehearse a
// short step off using a clone of the real hull and nearby allied bodies.
// There is no warp, impulse, position write or change to human boost physics.
export function leaveSupport(p,base,allies,goal,dt,step=stepPlayer,canLand=isHullClear){
 if(p.supportId==null||p.supportId!==base?.id||!p.grounded||p.ladderId||p.objectiveLocked)return null;
 const bodies=[base,...allies.filter(q=>q!==base&&q!==p&&q.team===p.team&&q.alive&&distance(p,q)<3.5)];
 const yaw=goal&&distance(p,goal)>.42?Math.atan2(p.x-goal.x,p.z-goal.z):p.yaw;
 const ticks=Math.min(46,Math.ceil(.68/Math.max(.015,dt)));
 for(const angle of [0,1.04,-1.04,1.9,-1.9,Math.PI]){
  const next={...p},command={forward:1,right:0,yaw:yaw+angle,pitch:p.pitch,crouch:p.crouch};
  let lifted=false;
  for(let i=0;i<ticks;i++){
   step(next,command,dt,bodies);
   if(next.outOfWorld||next.ladderId||next.y<base.y-.7)break;
   if(next.supportId!=null&&next.supportId!==base.id)break;
   if(next.supportId==null){
    if(!lifted){lifted=true;command.forward=.18;}
    if(next.grounded){
     if(distance(next,base)>diameter&&canLand({...next,y:next.y+.004},next.height))
      return {yaw:command.yaw,forward:1,right:0,crouch:p.crouch,lead:Math.max(3,i)};
     break;
    }
   }else if(i>ticks*.56)break;
  }
 }
 return null;
}
