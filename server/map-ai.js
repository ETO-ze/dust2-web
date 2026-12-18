/** Private server-side map rehearsal. Observation is evidence, never a live enemy feed. */
import {MapTacticalGraph} from './map-tactical-graph.js';
import {GrenadeSimulation} from './grenades.js';
import {usefulThrow,teammateRisk} from './bot-trajectory.js';
import {smoothBotAim} from './bot-aim.js';
import {stepPlayer} from '../shared/physics.js';
import {challengeOpeningPost} from './bot-challenge.js';
import {attackPlan,defensePlan} from './bot-strategies.js';
import {attackRoles,laneNumber,joinLane,defensiveSite,shouldCommit,regroup,patrolDestination} from './squad-routing.js';

const pos=p=>({x:p.x,y:p.y,z:p.z});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const automated=p=>p.bot&&!p.controllerId&&!p.controlledBy&&p.alive!==false;
const angle=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
const eye=p=>({x:p.x,y:p.y+(p.crouch?.95:1.62),z:p.z});
const facing=(a,b)=>Math.atan2(-(b.x-a.x),-(b.z-a.z));
const releaseState=p=>({...pos(p),vx:p.vx||0,vy:p.vy||0,vz:p.vz||0,crouch:!!p.crouch,grounded:!!p.grounded,height:p.height||(p.crouch?1.1:1.8)});
function sameReleaseState(p,trial){
 const before=trial.releaseState;if(!before||distance(p,before)>.12||before.crouch!==!!p.crouch||before.grounded!==!!p.grounded||Math.abs(before.height-(p.height||(p.crouch?1.1:1.8)))>.02)return false;
 return Math.hypot((p.vx||0)-before.vx,(p.vy||0)-before.vy,(p.vz||0)-before.vz)<=.08;
}
function releaseAligned(p,trial){return Math.hypot(angle(p.yaw||0,trial.input.yaw),(p.pitch||0)-trial.input.pitch)<.003;}

export function visibleFireSolution(observer,enemy,perception){
 const report=perception.observe(observer,enemy);if(!report)return null;
 const from=eye(observer),point=report.point,desired={yaw:facing(from,point),pitch:Math.atan2(point.y-from.y,Math.hypot(point.x-from.x,point.z-from.z))};
 if(Math.hypot(angle(desired.yaw,observer.yaw||0),desired.pitch-(observer.pitch||0))>.035)return null;
 return {point:{...point},enemyId:enemy.id,yaw:observer.yaw,pitch:observer.pitch};
}

export class MapPerception {
 constructor({clock,clearSight=()=>false,smokeBlocked=()=>false,horizontalFov=Math.PI*.8,verticalFov=Math.PI*.6}={}){Object.assign(this,{clock,clearSight,smokeBlocked,horizontalFov,verticalFov});this.reports={T:[],CT:[]};this.serial=0;}
 publish(team,report){if(!this.reports[team])return;const now=this.clock();this.prune();const items=this.reports[team];
  const prior=items.find(r=>r.kind===report.kind&&r.sound===report.sound&&(report.enemyId?r.enemyId===report.enemyId:distance(r.point,report.point)<4));
  if(prior){Object.assign(prior,report,{at:now,expiresAt:now+report.ttl});return prior;}
  const result={id:++this.serial,...report,firstAt:now,at:now,expiresAt:now+report.ttl};items.push(result);if(items.length>48)items.shift();return result;
 }
 prune(){const now=this.clock();for(const team of ['T','CT'])this.reports[team]=this.reports[team].filter(r=>r.expiresAt>now);}
 gunshot(shooter,players,{suppressed=false}={}){
  const origin=eye(shooter),range=suppressed?22:48,now=this.clock(),heard=[];
  for(const p of players){if(p.alive===false||p.team===shooter.team||!this.reports[p.team])continue;
   const d=distance(eye(p),origin),blocked=!this.clearSight(eye(p),origin),effective=range*(blocked?.58:1);
   if(d>=effective)continue;const strength=Math.max(0,1-d/effective);if(strength<.12)continue;
   // The frozen quantized location conveys an uncertain noise, no target identity.
   const cell=blocked?6:3,point={x:Math.round(origin.x/cell)*cell,y:Math.round(origin.y/2)*2,z:Math.round(origin.z/cell)*cell};
   this.publish(p.team,{kind:'sound',point,confidence:Math.min(.72,.3+strength*.45),uncertainty:cell,listenerId:p.id,ttl:3500,enemyId:null});heard.push(p.id);
  }return {kind:'gunshot',at:now,heardBy:heard};
 }
 observe(observer,enemy,{publish=true}={}){
  if(observer.alive===false||enemy.alive===false||observer.team===enemy.team||this.clock()<(observer.flashBlindUntil||0))return null;
  const from=eye(observer),range=Math.hypot(enemy.x-from.x,enemy.z-from.z);
  if(range>70||Math.abs(angle(facing(from,enemy),observer.yaw||0))>this.horizontalFov/2)return null;
  let target=null;
  for(const height of enemy.crouch?[.72,.95]:[1.2,1.62]){
   const part={x:enemy.x,y:enemy.y+height,z:enemy.z};
   const pitch=Math.atan2(part.y-from.y,range);
   if(distance(from,part)<=70&&Math.abs(pitch-(observer.pitch||0))<=this.verticalFov/2&&this.clearSight(from,part)&&!this.smokeBlocked(from,part)){target=part;break;}
  }
  if(!target)return null;
  const sighting={kind:'visual',point:pos(target),lifeId:enemy.lifeId,enemyId:enemy.id,confidence:1,uncertainty:.3,listenerId:observer.id,ttl:2200};
  return publish?this.publish(observer.team,sighting):sighting;
 }
 casualty(player){if(this.reports[player.team])this.publish(player.team,{kind:'casualty',point:pos(player),confidence:.6,uncertainty:3,listenerId:player.id,ttl:6000});}
 eligibleReports(player){
  const now=this.clock();if(now<(player.flashBlindUntil||0))return [];
  // Individual hearing has its own onset. Teammate calls arrive later and
  // carry a frozen estimate. A repeated sound must not restart the call.
  return this.snapshot(player.team).filter(r=>{
   if(r.kind==='sound'){
    if(now-r.firstAt<650)return false;
    const ai=player.botAI;
    if(ai?.heardPoint&&distance(ai.heardPoint,r.point)<5&&now<ai.heardReadyAt)return false;
   }
   return true;
  });
 }
 attention(player){
  let best=null,score=0;
  for(const r of this.eligibleReports(player)){
   const weight=r.confidence*(r.kind==='visual'?1.3:r.kind==='casualty'?.9:.8);
   if(weight>score&&weight>.16){best=r;score=weight;}
  }
  return best;
 }
 snapshot(team){this.prune();return(this.reports[team]||[]).map(({ttl,listenerId,...r})=>({...r,point:{...r.point},confidence:r.confidence*Math.max(0,(r.expiresAt-this.clock())/(r.expiresAt-r.at))}));}
}

/** Role ownership excludes real players and taken-over bots. Weak noise rotates
 * one available support player, while the far site's anchor remains assigned. */
export class MapSquadDirector {
 constructor(graph,{clock=()=>0,perception}={}){Object.assign(this,{graph,clock,perception});this.orders=new Map();this.nextReview=0;this.events=[];}
 begin(players,{round=1,site=round%2?'A':'B',room=null}={}){
  this.orders.clear();this.site=site;this.round=round;this.room=room;
  const strategy=room&&room.mode!=='deathmatch'?attackPlan(room):null;
  if(strategy)site=strategy.committedSite||site;
  this.strategy=strategy;
  const defense=room&&room.mode!=='deathmatch'&&players.some(p=>p.team==='CT'&&automated(p))?defensePlan(room):null;
  this.defense=defense;
  this.nextReview=0;this.events.length=0;
  for(const team of ['T','CT']){
   const bots=players.filter(p=>automated(p)&&p.team===team);
   const roles=team==='T'?attackRoles(bots):null;
   const lead=bots.find(q=>roles?.get(q.id)==='entry');
   const lanes=team==='T'&&bots.length?this.graph.alternatives(lead||bots[0],this.graph.map.sites[site],3):[];
   const guards=team==='CT'&&bots.length?{A:this.graph.guards('A',round,5),B:this.graph.guards('B',round,5)}:null;
   const position={A:0,B:0};
   bots.forEach((p,i)=>{
    let hold=team==='T'?site:defensiveSite(defense,i);
    let role=team==='T'?roles.get(p.id):i<2?'anchor':'rotator';
    if(team==='CT'&&p.challengeProfile)role=['mezii','flameZ'].includes(p.challengeProfile.id)?'anchor':'rotator';
    const guard=team==='CT'?guards[hold][position[hold]++]:null;
    let goal=guard||this.graph.map.sites[hold],route=this.graph.route(p,goal),lane=0;
    if(team==='CT'&&!route&&guard){
     goal=this.graph.map.sites[hold];route=this.graph.route(p,goal);
    }
    if(team==='T'&&lanes.length){
     lane=laneNumber(strategy,role,lanes.length,round);
     route=joinLane(this.graph,p,lanes[lane],route);
    }
    const opening=room&&challengeOpeningPost(room,p,this.graph);
    const executeGoal=pos(goal),executeRoute=route;
    let stage=null;
    if(team==='T'&&strategy&&['default','fake'].includes(strategy.tempo)){
     const diversion=strategy.tempo==='fake'&&['flank','utility','sniper'].includes(role);
     const probeSite=diversion?(site==='A'?'B':'A'):strategy.tempo==='default'?(['flank','utility','sniper'].includes(role)?'B':'A'):site;
     const probe=this.graph.route(p,this.graph.map.sites[probeSite]);
     const stageNode=probe?.[Math.max(0,Math.min(probe.length-1,Math.floor(probe.length*(diversion?.78:.55))))];
     if(stageNode){goal=stageNode;route=this.graph.route(p,goal);hold=probeSite;stage={stageUntil:strategy.tempo==='fake'?strategy.fakeUntil:strategy.decisionAt,executeSite:site,diversion,stageKind:diversion?'feint':strategy.tempo==='default'?'default':'gather'};}
    }
    if(opening&&!stage){goal=opening.node;route=opening.route;if(team==='CT')hold=distance(goal,this.graph.map.sites.A)<distance(goal,this.graph.map.sites.B)?'A':'B';}
    this.orders.set(p.id,{playerId:p.id,team,role,site:hold,home:hold,lane,goal:pos(goal),route:route||[],revision:1,state:route?'advance':'await-valid-route',buddyId:role==='trade'?lead?.id||null:null,
     ...(stage?{...stage,state:stage.stageKind}:{}),...(opening&&!stage?{openingPlace:opening.place,...(team==='T'?{openingUntil:(room.round.phase==='freeze'?room.round.phaseEndsAt:this.clock())+10000,executeGoal,executeRoute}: {})}: {})});
   });
  }
  if(room?.mode==='deathmatch')for(const p of players)if(automated(p))this.patrol(p,this.orders.get(p.id));
  return this.orders;
 }
 resume(p,players){
  if(!automated(p)||this.orders.has(p.id))return;
  const allies=players.filter(q=>q.team===p.team&&automated(q));
  const rank=Math.max(0,allies.indexOf(p)),dm=this.room?.mode==='deathmatch';
  const site=p.team==='CT'?defensiveSite(this.defense,rank):
    (this.strategy?.committedSite||this.site||'A');
  const taken=new Set([...this.orders.values()].filter(o=>o.team===p.team).map(o=>o.role));
  const role=p.team==='CT'?(rank<2?'anchor':'rotator'):p.hasBomb?'carrier':
    ['entry','trade','utility','flank','sniper'].find(r=>!taken.has(r))||'flank';
  const order={playerId:p.id,team:p.team,role,site,home:site,lane:0,
    goal:pos(this.graph.map.sites[site]),route:[],revision:1,state:'advance'};
  this.orders.set(p.id,order);
  if(dm&&this.patrol(p,order))return;
  if(p.team==='CT'){
   const guards=this.graph.guards(site,this.round,5);
   const next=guards.find(n=>![...this.orders.values()].some(o=>o!==order&&o.team===p.team&&distance(n,o.goal)<2.5)&&this.graph.route(p,n));
   if(next)order.goal=pos(next);
  }
  order.route=this.graph.route(p,order.goal)||[];
  if(!order.route.length)order.state='await-valid-route';
 }
 patrol(p,order){
  if(this.room?.mode!=='deathmatch'||!automated(p))return false;
  const next=patrolDestination(this.graph,p,order,this.orders);
  if(!next)return false;
  order.recent=[...(order.recent||[]),pos(p)].slice(-4);
  Object.assign(order,{site:next.site||order.site,route:next.route,goal:pos(next.goal),revision:order.revision+1,state:'patrol'});
  return true;
 }
 update(players){
  for(const [id,o]of this.orders){const p=players.find(p=>p.id===id);if(!p||!automated(p)){this.orders.delete(id);this.events.push({kind:'control-released',playerId:id,t:this.clock()});}}
  if(this.clock()<this.nextReview)return;this.nextReview=this.clock()+900;
  if(this.room?.mode==='deathmatch')return;
  regroup(this.orders,new Set(players.filter(automated).map(p=>p.id)));
  const early=shouldCommit(this.strategy,[...this.orders.values()],players,this.perception.snapshot('T'),this.clock());
  for(const o of this.orders.values())if(o.stageUntil&&(this.clock()>=o.stageUntil||early&&o.state!=='await-valid-route')){
   if(this.strategy?.tempo==='default'&&!this.strategy.committedSite){
    const reports=this.perception.snapshot('T').filter(r=>r.kind==='visual');
    const counts={A:0,B:0};for(const r of reports)counts[distance(r.point,this.graph.map.sites.A)<distance(r.point,this.graph.map.sites.B)?'A':'B']++;
    this.strategy.committedSite=counts.A>counts.B?'B':counts.B>counts.A?'A':o.executeSite;
   }
   const site=this.strategy?.committedSite||o.executeSite,goal=this.graph.map.sites[site],p=players.find(p=>p.id===o.playerId),route=p&&this.graph.route(p,goal);
   if(route)Object.assign(o,{stageUntil:0,diversion:false,site,goal:pos(goal),route,revision:o.revision+1,state:'advance'});
   else{o.stageUntil=this.clock()+2500;o.state='await-valid-route';}
  }
  for(const o of this.orders.values())if(o.openingUntil&&this.clock()>=o.openingUntil){
   const p=players.find(p=>p.id===o.playerId),route=p&&this.graph.route(p,o.executeGoal);
   if(route)Object.assign(o,{openingUntil:0,goal:o.executeGoal,route,revision:o.revision+1,state:'advance'});
   else{o.openingUntil=this.clock()+2500;o.state='await-valid-route';}
  }
  const reports=this.perception.snapshot('CT'),bySite={A:[],B:[]};
  for(const r of reports){const a=distance(r.point,this.graph.map.sites.A),b=distance(r.point,this.graph.map.sites.B);if(Math.min(a,b)<28)bySite[a<b?'A':'B'].push(r);}
  const threat=Object.entries(bySite).map(([site,items])=>({site,items,score:items.reduce((s,r)=>s+r.confidence*(r.kind==='visual'?3:1),0)})).sort((a,b)=>b.score-a.score)[0];
  if(!threat?.items.length)return;
  const soundOnly=threat.items.every(r=>r.kind==='sound');
  if(soundOnly&&threat.items.every(r=>this.clock()-r.firstAt<(r.sound==='footstep'?780:r.sound==='landing'?900:1800)))return;
  const strong=threat.items.filter(r=>r.kind==='visual').length>=2;
  const living=players.filter(p=>p.alive!==false&&p.team==='CT');
  // Actual human positions count as support, never as a fabricated A assignment.
  const near=living.filter(p=>distance(p,this.graph.map.sites[threat.site])<22).length;
  const budget=Math.max(0,(strong?4:3)-near);
  const candidates=living.filter(automated).map(p=>({p,o:this.orders.get(p.id)})).filter(v=>v.o&&v.o.site!==threat.site&&v.o.role==='rotator'&&!(v.o.commitUntil>this.clock()));
  candidates.sort((a,b)=>distance(a.p,this.graph.map.sites[threat.site])-distance(b.p,this.graph.map.sites[threat.site]));
  for(const {p,o}of candidates.slice(0,Math.min(strong?2:1,budget))){const route=this.graph.route(p,this.graph.map.sites[threat.site]);if(!route)continue;Object.assign(o,{site:threat.site,goal:pos(this.graph.map.sites[threat.site]),route,revision:o.revision+1,state:'rotate',commitUntil:this.clock()+7000});this.events.push({kind:'rotation',playerId:p.id,site:threat.site,evidence:soundOnly?(threat.items.some(r=>r.sound==='footstep'||r.sound==='landing')?'heard-movement':'heard-gunfire'):'team-contact',t:this.clock()});}
 }
}

/** Move controllers consume exactly the same edge plans validated by the map
 * movement probe. They cannot teleport over a missing or failed connection. */
export class MapRouteFollower {
 constructor(graph,{clock=()=>0,createMovement,stepMovement,stepIdle=(p,dt)=>stepPlayer(p,{yaw:p.yaw,pitch:p.pitch,crouch:p.crouch},dt),edgePlans=new Map()}={}){Object.assign(this,{graph,clock,createMovement,stepMovement,stepIdle,edgePlans});this.states=new Map();this.failures=[];}
 routeAround(p,goal,blocked){const graph=new MapTacticalGraph(this.graph.map,[...this.graph.nodes.values()],{standAllowed:this.graph.standAllowed,edgeAllowed:(a,b)=>this.graph.edgeAllowed(a,b)&&!blocked.has(`${a.id}>${b.id}`)});return graph.route(p,goal);}
 tick(p,order,dt,{hold=false,lookAt=null}={}){
  if(!automated(p)||!order)return null;let s=this.states.get(p.id);
  if(!s||s.revision!==order.revision){s={revision:order.revision,path:order.route,index:0,controller:null,blocked:new Set(),state:order.state,replans:0};this.states.set(p.id,s);}
  const aimAt=target=>{if(!target)return;const from=eye(p);Object.assign(p,smoothBotAim(p,{yaw:facing(from,target),pitch:Math.atan2(target.y-from.y,Math.hypot(target.x-from.x,target.z-from.z))},dt));};
  const idle=state=>{s.state=state;this.stepIdle(p,dt);aimAt(lookAt);return s;};
  if(!s.path.length)return idle('await-valid-route');
  if(hold)return idle('trade-spacing');
  if(s.index>=s.path.length-1)return idle('holding');
  const a=s.path[s.index],b=s.path[s.index+1],key=`${a.id}>${b.id}`,plan=this.edgePlans.get(key);
  if(!s.controller){if(!plan)return idle('await-edge-validation');s.controller=this.createMovement(a,b,plan,p);}
  const result=this.stepMovement(p,s.controller,dt);
  s.state=order.state==='rotate'?'rotating':plan.mode==='walk'?'advancing':'jump-link';
  if(result.done){s.index++;s.controller=null;}
  if(result.failed){s.blocked.add(key);s.replans++;s.path=this.routeAround(p,order.goal,s.blocked)||[];this.failures.push({playerId:p.id,key,at:this.clock(),reason:result.reason||'blocked',replanned:s.path.length>0,replacementNodes:s.path.length});s.index=0;s.controller=null;s.state=s.path.length?'replan':'await-valid-route';}
  const goal=lookAt||s.path[Math.min(s.index+1,s.path.length-1)];if(goal){const from=eye(p),target=lookAt||{...goal,y:goal.y+1.2};const aim=smoothBotAim(p,{yaw:facing(from,target),pitch:Math.atan2(target.y-from.y,Math.hypot(target.x-from.x,target.z-from.z))},dt);p.yaw=aim.yaw;p.pitch=aim.pitch;}
  return s;
 }
}

/** Validate from the real release state with the production throw/bounce/fuse
 * implementation. A source guide alone can never produce a passed result. */
export function validateMapThrow({world,player,weapon,input,target,sourceSha256,physicsSha256,players=[],sight=null}){
 let now=0,result=null;const trajectory=[],events=[];
 const finish=(g,kind)=>{result={kind,point:pos(g),seconds:now/1000,cells:sim.fires[0]?.cells||[]};};
 const sim=new GrenadeSimulation({clock:()=>now,raycastWorld:world.raycastWorld,raycastContact:world.raycastContact,onFlash:g=>finish(g,'flash'),onExplosion:g=>finish(g,'he'),emit:(kind,e)=>{events.push({kind,at:now});if(kind==='smoke')finish(e.origin,'smoke');if(kind==='fire_started')finish(e.origin,'fire');if(kind==='fire_failed')finish(e.origin,'failed');}});
 if(!sourceSha256||!physicsSha256||!sim.throwGrenade(player,weapon,input))return{weapon,passed:false,reason:'missing-source-or-invalid-throw',trajectory};
 for(let tick=1;tick<=360&&!result;tick++){now=tick*1000/30;sim.tick(1/30);if(sim.projectiles[0]&&tick%2===0)trajectory.push(pos(sim.projectiles[0]));}
 const spec={weapon,target,sight},useful=usefulThrow(result,spec,world);
 const projected=players.map(p=>({...p,x:p.x+(p.vx||0)*.5,z:p.z+(p.vz||0)*.5}));
 const risk=useful&&(teammateRisk(world,player,result,players,weapon)||teammateRisk(world,player,result,projected,weapon));
 return{weapon,trajectoryPassed:!!useful,passed:!!useful&&!risk,reason:!useful?'trajectory-missed-or-unresolved':risk?'friendly-risk':'physics-validated',release:pos(player),releaseState:releaseState(player),playerId:player.id,team:player.team,input:{...input},target:pos(target),sight:sight?.map(pos)||null,impact:result?.point||null,result,trajectory,events,validation:{sourceSha256,physicsSha256,passed:!!useful&&!risk,scope:'same-physics-private-probe',releaseTolerance:.12,velocityTolerance:.08}};
}

export class MapUtilityCoordinator {
 constructor({clock=()=>0,world,sourceSha256,physicsSha256}={}){Object.assign(this,{clock,world,sourceSha256,physicsSha256});this.claims=new Map();this.events=[];this.flashPlans=new Map();}
 canPrepareFlash(p,trial,players){
  if(!trial.trajectoryPassed||trial.weapon!=='flashbang')return false;
  const predicted=players.filter(q=>q.team===p.team&&q.alive!==false).map(q=>({...q}));
  for(let i=0;i<Math.ceil(trial.result.seconds*30);i++)for(const q of predicted){if(!automated(q))continue;const target={yaw:facing(eye(q),trial.impact)+Math.PI,pitch:0};Object.assign(q,smoothBotAim(q,target,1/30));stepPlayer(q,{yaw:q.yaw,pitch:q.pitch,crouch:q.crouch},1/30);}
  // This is only a proposed maneuver. It does not mark a trial safe or permit
  // release; actual teammates must turn before flashSafe passes at release.
  return !teammateRisk(this.world,p,trial.result,predicted,'flashbang');
 }
 prepareFlash(p,trial,players){
  if(!automated(p)||trial.weapon!=='flashbang'||!trial.trajectoryPassed||trial.validation?.sourceSha256!==this.sourceSha256||trial.validation?.physicsSha256!==this.physicsSha256||!this.canPrepareFlash(p,trial,players))return null;
  const friends=players.filter(q=>q.team===p.team&&q.alive!==false);
  // No scripted instruction can control a human or a taken-over bot. Such a
  // teammate must already be safe, and is still checked just before release.
  if(teammateRisk(this.world,p,trial.result,friends.filter(q=>!automated(q)),trial.weapon))return null;
  const plan={ownerId:p.id,team:p.team,trial,createdAt:this.clock(),until:this.clock()+5000,releasedAt:null,turns:new Map(friends.filter(automated).map(q=>[q.id,{yaw:facing(eye(q),trial.impact)+Math.PI,pitch:0}]))};
  this.flashPlans.set(p.team,plan);this.events.push({kind:'flash-turn-away-warning',playerId:p.id,at:this.clock()});return plan;
 }
 turnInstruction(p){const plan=this.flashPlans.get(p.team);if(!automated(p)||!plan||plan.until<this.clock()||!plan.turns.has(p.id)||plan.ownerId===p.id&&plan.releasedAt===null)return null;return plan.turns.get(p.id);}
 flashSafe(p,trial,players){
  const plan=this.flashPlans.get(p.team);if(!plan||plan.ownerId!==p.id||plan.trial!==trial||plan.until<this.clock())return false;
  const friends=players.filter(q=>q.team===p.team&&q.alive!==false);
  if(teammateRisk(this.world,p,trial.result,friends.filter(q=>q.id!==p.id),'flashbang'))return false;
  // Rehearse bounded turning plus real neutral movement for the fuse time.
  // The same commands are required by turnInstruction after the real release.
  const predicted=friends.map(q=>({...q}));
  for(let i=0;i<Math.ceil(trial.result.seconds*30);i++)for(const q of predicted){const turn=automated(q)&&plan.turns.get(q.id);if(!turn)continue;Object.assign(q,smoothBotAim(q,turn,1/30));stepPlayer(q,{yaw:q.yaw,pitch:q.pitch,crouch:q.crouch},1/30);}
  return !teammateRisk(this.world,p,trial.result,predicted,'flashbang');
 }
 reserve(p,trial,{players,site,secondsLeft=60}={}){
  const safeFlash=trial.weapon==='flashbang'&&trial.trajectoryPassed&&this.flashSafe(p,trial,players);
  if(!automated(p)||trial.playerId!==p.id||trial.team!==p.team||!trial.passed&&!safeFlash||trial.validation?.sourceSha256!==this.sourceSha256||trial.validation?.physicsSha256!==this.physicsSha256||!sameReleaseState(p,trial)||!releaseAligned(p,trial))return{accepted:false,reason:'invalid-evidence-or-release'};
  if(trial.weapon==='smokegrenade'&&!trial.sight)return{accepted:false,reason:'unvalidated-cover-lane'};
  if(p.hasBomb&&(secondsLeft<35||!players.some(q=>q.id!==p.id&&q.team===p.team&&q.alive!==false&&distance(p,q)<10)))return{accepted:false,reason:'carrier-priority'};
  const key=`${p.team}:${site}:${trial.weapon}`,prior=this.claims.get(key);if(prior&&prior.until>this.clock())return{accepted:false,reason:'already-claimed'};
  if(!safeFlash&&teammateRisk(this.world,p,trial.result,players,trial.weapon))return{accepted:false,reason:'friendly-risk'};
  const cover=this.claims.get(`${p.team}:${site}:smokegrenade`);
  if(trial.weapon==='flashbang'&&(!cover?.releasedAt||this.clock()<cover.readyAt))return{accepted:false,reason:'wait-for-cover'};
  const claim={key,playerId:p.id,team:p.team,site,weapon:trial.weapon,trial,until:this.clock()+6000};this.claims.set(key,claim);return{accepted:true,claim};
 }
 release(p,claim,players,grenades){
  const safeFlash=claim.weapon==='flashbang'&&this.flashSafe(p,claim.trial,players);
  if(this.claims.get(claim.key)!==claim||claim.playerId!==p.id||claim.team!==p.team||claim.until<=this.clock()||!automated(p)||!sameReleaseState(p,claim.trial)||!releaseAligned(p,claim.trial)||!safeFlash&&teammateRisk(this.world,p,claim.trial.result,players,claim.weapon))return false;
  if(!grenades.throwGrenade(p,claim.weapon,claim.trial.input))return false;
  claim.releasedAt=this.clock()||.001;claim.readyAt=this.clock()+claim.trial.result.seconds*1000;claim.until=claim.readyAt+8000;
  if(safeFlash){const plan=this.flashPlans.get(p.team);plan.releasedAt=this.clock();plan.until=claim.readyAt+300;}
  this.events.push({kind:'coordinated-utility',playerId:p.id,weapon:claim.weapon,site:claim.site,at:this.clock(),readyAt:claim.readyAt});return true;
 }
 entryReady(team,site){const items=[...this.claims.values()].filter(c=>c.team===team&&c.site===site&&c.releasedAt&&c.until>this.clock());return items.some(c=>c.weapon==='smokegrenade'&&c.readyAt<=this.clock())&&items.some(c=>c.weapon==='flashbang'&&c.readyAt<=this.clock());}
}
