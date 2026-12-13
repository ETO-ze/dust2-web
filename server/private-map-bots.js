import {MapPerception,MapSquadDirector} from './map-ai.js';
import {createEdgeController,edgeMovementInput,probeNavEdge} from '../scripts/maps/navigation-movement.mjs';
import {recognizeOpponents} from './bot-yolo-vision.js';
import {smoothBotAim,followBotView,BOT_AIM,angleDifference} from './bot-aim.js';
import {nearbyDemoThrows,demoWatchPoint,demoSupportWindow} from './demo-plays.js';
import {utilitySituation,utilityPurpose} from './utility-context.js';
import {teamRehearsal,tradePartner} from './team-rehearsal.js';
import {effectiveBotSkill} from './bot-adaptation.js';
import {beginAimDuel,visibleAimPoint,lookAt,trackVisibleAim} from './bot-perception.js';
import {combatSlot,carrierCanSupport} from './bot-utility.js';
import {createThrowProbe,usefulThrow,teammateRisk} from './bot-trajectory.js';
import {eyePosition} from '../shared/aim.js';
import {getWeapon} from '../shared/weapons.js';
import {jumpLandingRisk,selectPrivateRoute,verifiedTraversalPoints} from './private-map-navigation.js';
import traversalPoints from './data/traversal-points.json' with {type:'json'};
import routeChoices from './data/pro-route-choices.json' with {type:'json'};
import {avoidTeamTraffic} from './bot-traffic.js';
import {planRetake} from './private-retake.js';
import {saveGoal} from './bot-economy.js';
import {createJumpLinkController,jumpLinkInput} from '../shared/private-map-jump-links.js';
import {raycastWorldHit} from '../shared/physics.js';
import {challengeUtilityOrder} from './bot-challenge.js';
import {PrivateFlashCooperation} from './private-bot-cooperation.js';
import {hearingPoint, heardLookTarget} from './bot-hearing.js';
import {roomReplayPolicy, replayTrigger, confirmReplayShot, recognizeDuel, recordedDuelStyle} from './replay-policy.js';
import {botPeek} from './bot-peek.js';
import {combatMovement} from './bot-combat.js';
import {approachWatch,shotFacesVisiblePoint} from './bot-approaches.js';

const point=p=>({x:p.x,y:p.y,z:p.z}),distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const automated=p=>p.bot&&!p.controllerId&&!p.controlledBy&&p.alive;
const neutral=p=>({yaw:p.yaw||0,pitch:p.pitch||0,forward:0,right:0,fire:false,fire2:false,jump:false,crouch:p.crouch,interact:false,reload:false,slot:combatSlot(p),zoomLevel:0});

/** Adapter produces only ordinary GameRoom inputs. It never applies damage,
 * teleports a character, advances physics, grants equipment or ends a round. */
export class PrivateMapBots {
 constructor(room,{graph,plans,world}){
  Object.assign(this,{room,graph,plans,world});this.states=new Map();this.roundKey=null;this.reviewAt=0;this.utilityOwners=new Map();this.probeAt=null;
  this.traversalLandings=new Map(verifiedTraversalPoints(traversalPoints,room.privateMap?.identity,plans,graph));
  for(const [key,plan] of plans)if(plan.link)this.traversalLandings.set(key,plan.link);
  this.replayPolicy=room.replayPolicy||roomReplayPolicy();
  const identity=room.privateMap?.identity,recording=routeChoices.maps[identity?.mapId];
  this.recordedRoutes=recording&&identity&&recording.source===identity.sourceSha256&&recording.nav===identity.navigationSha256?recording.profiles:null;
  this.perception=new MapPerception({clock:room.clock,clearSight:world.clearSight,smokeBlocked:(a,b)=>room.grenades.blocksSight(a,b)});
  this.director=new MapSquadDirector(graph,{clock:room.clock,perception:this.perception});
  this.flashes=new PrivateFlashCooperation(room.clock,world);
  this.stats={shots:0,hits:0,kills:0,plants:0,defuses:0,throws:0,routeFailures:0,utilityRejected:0,alternateRoutes:0,jumpLinksStarted:0,jumpLinksCompleted:0};
 }
 onEvent(type,fields){
  if(type==='grenade_thrown'){
   const owner=this.room.players.get(fields.shooterId),state=this.states.get(fields.shooterId);
   const item=this.room.botUtilityTimeline.items.get(fields.grenadeId);
   if(item&&state?.utility?.result&&owner&&this.utilityOwners.has(owner.id)){
    const purpose=state.utility.purpose;
    if(purpose){const counts=this.stats.contextThrows||={};counts[purpose]=(counts[purpose]||0)+1;}
    const prediction=state.utility.result;
    item.predictedEffectAt=this.room.clock()+prediction.seconds*1000;item.predictedOrigin=prediction.point;
    this.releaseThrower(owner);
    state.utility=null;state.utilityAfter=this.room.clock()+9000;
   }
  }
  if(type==='grenade_thrown'&&fields.weapon==='flashbang'){const p=this.room.players.get(fields.shooterId);if(p)this.flashes.released(p);}
  if(type==='shot'&&fields.weapon!=='knife'){
   this.stats.shots++;
   confirmReplayShot(this.states.get(fields.shooterId),getWeapon(fields.weapon),this.room.clock());
  }
  if(type==='kill'){
   const victim=this.room.players.get(fields.victimId);
   if(victim){
    this.perception.casualty(victim);
    const partner=tradePartner(this.room,victim);
    if(partner){
     const now=this.room.clock(),state=this.state(partner.mate);
     state.trade={point:point(victim),at:now+Math.min(750,partner.delay*280),until:now+Math.min(4800,1500+partner.delay*1000)};
    }
   }
   this.stats.kills++;
  }
  for(const [event,key]of [['hit','hits'],['bomb_planted','plants'],['bomb_defused','defuses'],['grenade_thrown','throws']])if(type===event)this.stats[key]++;
 }
 refresh(){
  const room=this.room,now=room.clock(),players=[...room.players.values()];
  const key=room.round.number+':'+room.botDifficulty+':'+players.filter(p=>p.bot).map(p=>`${p.id}:${p.team}:${p.lifeId}:${p.controllerId||''}`).join(',');
  if(key!==this.roundKey){this.roundKey=key;this.states.clear();this.utilityOwners.clear();this.flashes.clear();this.perception.reports={T:[],CT:[]};this.director.begin(players,{round:room.round.number||1,room});}
  if(now<this.reviewAt)return;this.reviewAt=now+200;
  for(const id of this.utilityOwners.keys())if(!automated(room.players.get(id)||{}))this.utilityOwners.delete(id);
  for(const observer of players.filter(p=>p.alive&&(!room.gridVision||!automated(p))))for(const enemy of players.filter(p=>p.alive&&p.team!==observer.team&&now>=(p.protectionUntil||0)))this.perception.observe(observer,enemy);
  this.director.update(players);
 }
 state(p){
  let s=this.states.get(p.id);if(!s){s={revision:0,index:0,path:[],controller:null,blocked:new Set(),target:null,reactionAt:0,alignedFor:0,thinkAt:0,patrolAt:0,utilityAfter:this.room.clock()+3200+(p.seat||0)*230};this.states.set(p.id,s);}return s;
 }
 route(p,s,goal,preferred=null){
  const allies=[...this.room.players.values()].filter(q=>q.team===p.team&&q.id!==p.id&&q.alive);
  const reports=this.perception.snapshot(p.team),excluded=new Set(s.blocked);
  for(const [key,landing] of this.traversalLandings){
   if(jumpLandingRisk(landing,allies,reports))excluded.add(key);
  }
  const graph=excluded.size?Object.assign(Object.create(this.graph),{
   edgeAllowed:(a,b)=>this.graph.edgeAllowed(a,b)&&!excluded.has(`${a.id}>${b.id}`)
  }):this.graph;
  const order=this.director.orders.get(p.id),urgent=this.room.bomb.state==='planted'&&this.room.bomb.explodesAt-this.room.clock()<15000;
  const alliedPaths=[];
  const retaking=p.team==='CT'&&(this.room.bomb.state==='planted'||order?.state==='rotate');
  const site=retaking?(this.room.bomb.state==='planted'?this.room.bomb.site:order.site):null;
  if(retaking)for(const mate of this.room.players.values()){
   const state=this.states.get(mate.id);
   if(mate.id!==p.id&&mate.team===p.team&&automated(mate)&&state?.path.length)alliedPaths.push(state.path.slice(state.index));
  }
  const destination=site||order?.site;
  const phase=this.room.bomb.state==='planted'?'retake':'opening';
  const profile=this.recordedRoutes?.[[p.team,phase,destination].join('/')];
  const choice=selectPrivateRoute(graph,p,goal,{preferred,alliedPaths,teammates:allies,reports,round:this.room.round.number,seat:p.seat||0,role:retaking&&this.room.bomb.state==='planted'?(this.retake?.defuser===p.id?'defuser':'retake-cover'):order?.role,urgent,site:this.graph.map.sites[site],recordedVisits:profile,traversalLandings:this.traversalLandings,entryCounts:this.replayPolicy?.entries?.[this.room.privateMap?.mapId+'/'+site]?.counts}),path=choice.path;
  s.entryGate=choice.gate||null;s.routeVariant=choice.variant;s.routeReason=choice.reason;if(choice.variant>0)this.stats.alternateRoutes++;
  if(choice.recordedCoverage>0)this.stats.recordedRoutes=(this.stats.recordedRoutes||0)+1;
  s.goal=point(goal);s.path=path||[];s.index=0;s.controller=null;s.connector=null;s.jumpControl=null;s.jumpExit=false;s.breakingSince=0;s.retryAt=this.room.clock()+2500;
  if(!path?.length)return;
  if(distance(p,path[0])>.22){
   const start={...point(p),id:`start-${p.id}`,crouch:p.crouch};
   const failed=s.failedConnector;
   const avoid=n=>failed&&n.id===failed.node&&distance(p,failed.origin)<1.4&&this.room.clock()<failed.until;
   let joined=0,probe=!avoid(path[0])&&probeNavEdge(start,path[0],{initialState:p,maxTicks:150});
   let suffix=path;
   if(!probe?.passed){
    // A sidestep or landing can leave the pawn beyond an earlier portal.
    // Rejoin only if the shared player hull can walk the new connector.
    for(let i=1;i<Math.min(4,path.length);i++){
     if(avoid(path[i])||distance(p,path[i])>3.8||Math.abs(p.y-path[i].y)>.7)continue;
     const candidate=probeNavEdge(start,path[i],{initialState:p,maxTicks:120});
     if(candidate.passed){joined=i;probe=candidate;break;}
    }
    if(!probe?.passed){
     // A nearby doorway may be on the other side of a railcar or wall.
     // Re-enter the NAV mesh through a different physically reachable polygon.
     const nearby=[...graph.nodes.values()].filter(n=>!avoid(n)&&graph.standAllowed(n)&&
      !path.slice(0,4).some(used=>used.id===n.id)&&Math.abs(n.y-p.y)<.75&&distance(p,n)<4.2);
     nearby.sort((a,b)=>distance(p,a)-distance(p,b));
     for(const n of nearby.slice(0,4)){
      const trial=probeNavEdge(start,n,{initialState:p,maxTicks:120});
      if(!trial.passed)continue;
      const tail=graph.route(n.id,goal);
      if(tail?.length){suffix=tail;joined=0;probe=trial;break;}
     }
    }
    if(!probe?.passed){s.path=[];this.stats.routeFailures++;return;}
   }
   s.connector={key:`${start.id}>${suffix[joined].id}`,...probe};s.path=[start,...suffix.slice(joined)];
  }
 }
 reconsiderJump(p,s,link){
  if(!p.grounded||s.jumpExit||s.jumpControl&&!['align','run'].includes(s.jumpControl.phase))return false;
  const allies=[...this.room.players.values()].filter(q=>q.id!==p.id&&q.team===p.team&&q.alive);
  const reason=jumpLandingRisk(link,allies,this.perception.snapshot(p.team));
  if(!reason)return false;
  this.route(p,s,s.goal);
  s.lastJumpDecision=reason;
  this.stats.jumpLinksAvoided=(this.stats.jumpLinksAvoided||0)+1;
  return true;
 }
 movement(p,s,dt=1/30){
  if(s.index>=s.path.length-1)return null;
  const a=s.path[s.index],b=s.path[s.index+1],key=`${a.id}>${b.id}`,plan=s.connector?.key===key?s.connector:this.plans.get(key);
  if(!plan){s.path=[];this.stats.routeFailures++;return null;}
  const landing=this.traversalLandings.get(key);
  if(landing&&this.reconsiderJump(p,s,landing))return null;
  if(plan.link?.requiresBroken&&!this.room.mapBreakables?.broken.has(plan.link.requiresBroken))return {needsBreakable:true};
  if(plan.mode==='scripted-jump'&&!s.jumpExit){
   if(!s.jumpControl){s.jumpControl=createJumpLinkController(plan.link);this.stats.jumpLinksStarted++;}
   const move=jumpLinkInput(s.jumpControl,p,dt,{broken:id=>this.room.mapBreakables?.broken.has(id),controlled:!automated(p)});
   if(s.jumpControl.failed){s.blocked.add(key);this.stats.routeFailures++;this.route(p,s,s.goal);return null;}
   if(!s.jumpControl.done)return {...move,knife:true,scriptedJump:true};
   this.stats.jumpLinksCompleted++;s.jumpControl=null;s.jumpExit=true;
   // The validated landing is an area, not one exact coordinate. Probe the
   // remaining NAV connector from the actual state, preserving all momentum.
   const probe=probeNavEdge({...point(p),crouch:p.crouch},b,{initialState:p,maxTicks:150});
   if(!probe.passed){s.blocked.add(key);this.stats.routeFailures++;this.route(p,s,s.goal);return null;}
   s.controller=createEdgeController({...point(p),crouch:p.crouch},b,probe);
  }
  s.controller||=createEdgeController(a,b,plan);
  const move=edgeMovementInput(s.controller,p);
  if(!move){s.index++;s.controller=null;s.jumpExit=false;return this.movement(p,s,dt);}
  if(!plan.mode.startsWith('jump')&&p.grounded&&!p.ladderId){
   const mates=[...this.room.players.values()].filter(q=>q.team===p.team&&q.id!==p.id&&q.alive);
   const occupied=distance(p,b)<1.38&&mates.some(q=>distance(q,b)<.76);
   // A NAV polygon centre can be occupied even though its doorway remains passable.
   if(occupied&&this.room.clock()>=(s.bypassAt||0)){
    s.bypassAt=this.room.clock()+320;
    const next=s.path[s.index+2];
    if(!next){s.index++;s.controller=null;return null;}
    if(distance(p,next)<4&&Math.abs(p.y-next.y)<.6){
     const start={...point(p),crouch:p.crouch};
     const trial=probeNavEdge(start,next,{initialState:p,maxTicks:110});
     if(trial.passed){s.index++;s.controller=createEdgeController(start,next,trial);return this.movement(p,s,dt);}
    }
   }
   const steered=avoidTeamTraffic(p,move,mates,s,this.room.clock());
   if(steered!==move&&s.controller.stalled<80&&s.controller.ticks<400)return steered;
  }
  if(s.controller.stalled>55||s.controller.ticks>420||p.y<Math.min(a.y,b.y)-1.8){
   if(s.connector?.key===key)s.failedConnector={node:b.id,origin:point(p),until:this.room.clock()+18000};
   else s.blocked.add(key);
   this.stats.routeFailures++;this.route(p,s,s.goal);return null;
  }
  return {...move,knife:plan.mode.startsWith('jump')};
 }
 prepareJumpBreakable(p,s,input,dt){
  const a=s.path[s.index],b=s.path[s.index+1],plan=a&&b&&this.plans.get(`${a.id}>${b.id}`),id=plan?.link?.requiresBroken;
  if(!id||this.room.mapBreakables?.broken.has(id))return null;
  if(this.reconsiderJump(p,s,plan.link))return input;
  const object=this.room.mapBreakables?.byId.get(id);if(!object)return null;
  s.breakingSince||=this.room.clock();
  if(this.room.clock()-s.breakingSince>4000){s.blocked.add(`${a.id}>${b.id}`);this.stats.routeFailures++;this.route(p,s,s.goal);return input;}
  const target=Object.fromEntries(['x','y','z'].map(axis=>[axis,(object.bounds.min[axis]+object.bounds.max[axis])/2])),origin=eyePosition(p),aim=smoothBotAim(p,lookAt(origin,target),dt);
  input.yaw=aim.yaw;input.pitch=aim.pitch;input.slot=combatSlot(p);input.forward=input.right=0;input.jump=false;
  const d=distance(origin,target),direction={x:(target.x-origin.x)/d,y:(target.y-origin.y)/d,z:(target.z-origin.z)/d},hit=raycastWorldHit(origin,direction,d+.1);
  const weapon=getWeapon(p.weapon),ammo=p.inventory[p.weapon];
  if(ammo&&weapon.magazine&&ammo.ammo===0)input.reload=true;
  input.fire=aim.aligned&&this.room.mapBreakables.atTriangle(2,hit?.triangle)?.id===id&&(weapon.slot!==3||d<1.15);
  return input;
 }
 objective(p,order){
  const room=this.room,bomb=room.bomb,players=[...room.players.values()];
  if(room.mode!=='defuse')return order.goal;
  if(p.team==='CT'&&bomb.state==='planted'){
   this.retake=planRetake(room,this.graph,this.retake,q=>this.retentionGoal(q));
   return this.retake.defuser===p.id?bomb:this.retake.goals.get(p.id)||order.goal;
  }
  if(p.team==='T'&&bomb.state==='dropped'){
   const nearest=players.filter(q=>automated(q)&&q.team==='T').sort((a,b)=>distance(a,bomb)-distance(b,bomb))[0];
   if(nearest?.id===p.id)return bomb;
  }
  if(p.hasBomb)return order.stageUntil>room.clock()?order.goal:this.graph.map.sites[order.site]||this.graph.map.sites.A;
  if(p.team==='T'&&bomb.state==='planted'){
   // Spread post-plant cover across validated nearby NAV instead of stacking
   // all attackers on the planter's coordinates.
   const guards=this.postPlantGuards?.site===bomb.site&&this.postPlantGuards.round===room.round.number?this.postPlantGuards.nodes:this.graph.guards(bomb.site,this.room.round.number,5);
   this.postPlantGuards={site:bomb.site,round:room.round.number,nodes:guards};return guards[(p.seat||0)%Math.max(1,guards.length)]||order.goal;
  }
  return order.goal;
 }
 retentionGoal(p){
  const now=this.room.clock(),bomb=this.room.bomb,s=this.state(p),room=this.room;
  if(!p.alive||room.round.phase!=='live'||bomb.action&&bomb.actorId)return null;
  if((bomb.state==='planted')!==(p.team==='CT')||p.team==='T'&&room.round.phaseEndsAt-now>28000)return null;
  const stamp=[room.round.number,bomb.state,bomb.carrierId,bomb.actorId,p.lifeId,p.hasBomb,
    ...Array.from(room.players.values(),q=>Number(q.alive)+2*Number(q.team===p.team&&q.defuseKit))].join('/');
  if(s.retentionStamp!==stamp||now>=(s.retentionNext||0)){
    s.retentionStamp=stamp;s.retentionNext=now+450;s.retention=saveGoal(room,p);
  }
  return s.retention;
 }
 releaseThrower(p){
  this.utilityOwners.delete(p.id);
 }
 situation(p,s,order,report){
  const plans=[];
  for(const [id,team] of this.utilityOwners){
   const plan=this.states.get(id)?.utility;
   if(id!==p.id&&team===p.team&&plan)plans.push(plan);
  }
  const reports=this.perception.eligibleReports(p);
  if(report&&!reports.some(r=>r.id===report.id))reports.push(report);
  const context=utilitySituation(this.room,p,order,reports,plans);
  if(this.flashes.warning(p.team)?.ownerId===p.id)context.turningAway=s.utility?.beneficiaries;
  return context;
 }
 chooseContextThrow(p,s,order,report,available,path){
  const situation=this.situation(p,s,order,report);
  if(situation.critical)return null;
  const options=available.map(learned=>({weapon:learned.weapon,target:learned.target,learned}));
  const lanePoint=path.find(n=>distance(p,n)>9&&distance(p,n)<16);
  const inRange=q=>q&&distance(p,q)>=8&&distance(p,q)<=22;
  const points=[report?.point,lanePoint,order.goal].filter(inRange);
  for(const weapon of challengeUtilityOrder(this.room,p)){
   if(p.inventory[weapon]?.ammo)for(const target of points)options.push({weapon,target,learned:null});
  }
  let best=null,bestScore=-Infinity;
  for(const candidate of options){
   const decision=utilityPurpose(p,candidate.weapon,candidate.target,situation);
   if(!decision)continue;
   const stand=candidate.learned?.stand;
   const score=decision.score+(stand ? .6-distance(p,stand)*.16 : 0);
   if(score>bestScore){bestScore=score;best={...candidate,purpose:decision.reason,beneficiaries:decision.beneficiaries};}
  }
  return best;
 }
 utility(p,s,input,order,report,engaging,dt){
  const room=this.room,now=room.clock();
  if(order.role==='save'||order.state==='save'){
   if(s.utility){s.utility=null;this.releaseThrower(p);this.flashes.cancel(p);input.cancelGrenade=true;input.slot=combatSlot(p);}
   return input;
  }
  if(s.utility&&(!automated(p)||room.round.phase!=='live'||engaging||now<(p.flashBlindUntil||0))){
   s.utility=null;this.releaseThrower(p);this.flashes.cancel(p);input.cancelGrenade=true;return input;
  }
  if(!s.utility){
   const contextual=!!p.challengeProfile;
   if(!contextual&&room.bomb.state==='planted'&&(order.role!=='retake-cover'||room.bomb.explodesAt-now<16000||!report&&!demoSupportWindow(room,p,order.site)))return input;
   if(engaging||input.interact||!p.grounded||p.ladderId||!carrierCanSupport(room,p)||room.round.phase!=='live'||now<(p.flashBlindUntil||0))return input;
   const busy=[...this.utilityOwners.values()].filter(team=>team===p.team).length;
   if(busy>=(contextual?2:1))return input;
   const support=!contextual&&demoSupportWindow(room,p,order.site,{rehearsal:true});
   const followUp=support&&support.id!==s.lastSupport;
   if(now<s.utilityAfter&&!followUp)return input;
   const path=s.path.slice(s.index);
   const available=nearbyDemoThrows(room,p,order.site,6).filter(l=>distance(p,l.stand)<=2.25||
    path.slice(0,6).some(n=>distance(n,l.stand)<2.5)&&this.world.clearSight(eyePosition(p),{...l.stand,y:l.stand.y+1.3}));
   if(!contextual&&!available.length&&!followUp&&['entry','trade'].includes(order.role)){
    const support=[...room.players.values()].some(q=>q.id!==p.id&&q.team===p.team&&automated(q)&&!q.hasBomb&&
     !['entry','trade'].includes(this.director.orders.get(q.id)?.role)&&q.inventory?.smokegrenade?.ammo&&distance(p,q)<16);
    if(support)return input;
   }
   const flash=followUp&&available.find(l=>l.weapon==='flashbang'&&distance(l.target,support.origin)<20);
   const supportPoint=followUp&&(flash?.target||[s.watchLane,...path.slice(1),order.goal,support.origin].find(q=>
     q&&distance(p,q)>8&&distance(p,q)<22&&distance(q,support.origin)<12));
   if(now<s.utilityAfter&&!supportPoint)return input;
   let learned,target,weapon,purpose,beneficiaries;
   if(contextual){
    const plan=this.chooseContextThrow(p,s,order,report,available,path);
    if(plan)({learned,target,weapon,purpose,beneficiaries}=plan);
   }else{
    learned=flash||(!supportPoint&&available.find(l=>l.weapon!=='hegrenade'||report&&distance(report.point,l.target)<6));
    target=supportPoint||learned?.target||report?.point||path.find(n=>distance(p,n)>9&&distance(p,n)<16);
    weapon=supportPoint?'flashbang':learned?.weapon||(report&&p.inventory.hegrenade?.ammo?'hegrenade':p.inventory.smokegrenade?.ammo?'smokegrenade':null);
   }
   if(!target||!weapon||!learned&&(distance(p,target)<8||distance(p,target)>22)){
    s.utilityAfter=now+850;return input;
   }
   s.utilityAfter=now+10000;
   s.utility={postPlant:room.bomb.state==='planted',target:point(target),weapon,learned,purpose,beneficiaries,
    flashAt:supportPoint?support.due:null,supportId:supportPoint?support.id:null,phase:learned?'approach':'settle',candidate:0,createdAt:now};
   this.utilityOwners.set(p.id,p.team);
  }
  const u=s.utility;input.forward=input.right=0;input.jump=false;input.crouch=p.crouch;input.fire=input.fire2=false;input.zoomLevel=0;
  const cancel=()=>{s.utility=null;this.releaseThrower(p);this.flashes.cancel(p);s.utilityAfter=now+(u.purpose?1300:10000);input.cancelGrenade=true;input.slot=combatSlot(p);return input;};
  if(now-u.createdAt>(u.learned?9000:6500)||!carrierCanSupport(room,p)||u.postPlant!==(room.bomb.state==='planted')||!u.purpose&&u.postPlant&&(order.role!=='retake-cover'||room.bomb.explodesAt-now<13000)||input.interact)return cancel();
  if(u.purpose&&u.phase!=='finish'&&(now>=(u.checkAt||0)||u.phase==='prime'||u.phase==='release')){
   const decision=utilityPurpose(p,u.weapon,u.target,this.situation(p,s,order,report));
   if(!decision){this.stats.contextCancelled=(this.stats.contextCancelled||0)+1;return cancel();}
   u.checkAt=now+180;
  }
  if(u.phase==='approach'){
   const stand=u.learned.stand,dx=stand.x-p.x,dz=stand.z-p.z,d=Math.hypot(dx,dz);
   input.crouch=false;
   if(Math.abs(stand.y-p.y)>.45||!this.world.clearSight(eyePosition(p),{...stand,y:stand.y+1.3}))return cancel();
   if(d>.09){const k=Math.min(1,2*d)/d;input.walk=true;input.forward=(-Math.sin(input.yaw)*dx-Math.cos(input.yaw)*dz)*k;input.right=(Math.cos(input.yaw)*dx-Math.sin(input.yaw)*dz)*k;return input;}
   u.phase='settle';
  }
  if(Math.hypot(p.vx,p.vy,p.vz)>.06||!p.grounded)return input;
  const candidates=[{pitch:.15,strength:.5},{pitch:-.16,strength:1},{pitch:.4,strength:.5},{pitch:.15,strength:1},{pitch:.64,strength:.5},{pitch:-.24,strength:.5}];
  if(u.learned)candidates.unshift({yaw:u.learned.yaw,pitch:u.learned.pitch,strength:u.learned.throwStrength});
  if(u.phase==='settle'||u.phase==='probe'){
   const candidate=candidates[u.candidate];if(!candidate){this.stats.utilityRejected++;return cancel();}
   u.input={yaw:candidate.yaw??lookAt(eyePosition(p),u.target).yaw,pitch:candidate.pitch,throwStrength:candidate.strength,throwMode:candidate.strength===.5?'lob':'full'};
   u.origin||={...point(p),crouch:p.crouch};
   u.probe||=createThrowProbe(this.world,p,u.weapon,u.input);u.phase='probe';
   // Teams plan independently; probe work is still capped at four steps per room tick.
   if(this.probeAt===now)return input;this.probeAt=now;
   const result=u.probe.step(4);if(!result)return input;
   const sight=u.weapon==='smokegrenade'&&!u.learned?[{...order.goal,y:order.goal.y+1.4},{...u.target,y:u.target.y+1.4}]:null;
   const useful=usefulThrow(result,{weapon:u.weapon,target:u.target,sight,areaSmoke:!!sight},this.world);
   const safe=useful&&(u.weapon==='flashbang'?this.flashes.prepare(p,result,[...room.players.values()]):!teammateRisk(this.world,p,result,[...room.players.values()],u.weapon));
   if(!safe){u.candidate++;u.probe=null;return input;}
   u.result=result;u.phase='aim';
  }
  if(distance(p,u.origin)>.06||p.crouch!==u.origin.crouch||u.weapon!=='flashbang'&&teammateRisk(this.world,p,u.result,[...room.players.values()],u.weapon))return cancel();
  const aim=smoothBotAim(p,u.input,dt);input.yaw=aim.yaw;input.pitch=aim.pitch;input.slot=4;input.utilityId=u.weapon;
  if(Math.hypot(angleDifference(aim.yaw,u.input.yaw),aim.pitch-u.input.pitch)>.003)return input;
  if(u.phase==='aim'){
   if(u.flashAt!=null){
    const predicted=now+450+u.result.seconds*1000;
   if(predicted>u.flashAt+2500)return cancel();
    if(predicted<u.flashAt)return input;
   }
   if(room.botUtilityTimeline.canPrime(p,u.weapon)===false)return input;
   if(u.weapon==='flashbang'&&!this.flashes.canRelease(p,[...room.players.values()]))return input;
   if(u.supportId)s.lastSupport=u.supportId;
   u.phase='prime';u.primeAt=now;
  }
  if(u.phase==='prime'){input.fire=true;input.fire2=u.input.throwStrength===.5;if(now-u.primeAt>450&&p.grenadeState&&now>=p.grenadeState.readyAt){if(u.weapon==='flashbang'&&!this.flashes.canRelease(p,[...room.players.values()]))return cancel();u.phase='release';}return input;}
  if(u.phase==='release'){input.fire=input.fire2=false;u.phase='finish';u.finishAt=now;if(u.learned){this.stats.demoThrows=(this.stats.demoThrows||0)+1;room.emit('bot_utility_validated',{playerId:p.id,lineup:u.learned.id,target:u.target,predicted:u.result.point});}return input;}
  if(now-u.finishAt>500){s.utility=null;this.releaseThrower(p);s.utilityAfter=now+12000;}
  return input;
 }
 input(p,dt){
  const room=this.room,now=room.clock(),input=neutral(p);if(!automated(p))return input;
  this.refresh();const s=this.state(p);let order=this.director.orders.get(p.id);if(!order||!p.grounded&&s.path.length===0||room.round.phase==='freeze')return input;
  if(room.round.phase==='live'&&room.bomb.actorId===p.id&&room.bomb.action){input.interact=true;input.crouch=true;return input;}
  const flashTurn=this.flashes.instruction(p);
  if(flashTurn&&!p.objectiveLocked&&!s.utility?.phase?.match(/^(aim|prime|release)$/)){
   const aim=smoothBotAim(p,flashTurn,dt);input.yaw=aim.yaw;input.pitch=aim.pitch;input.slot=combatSlot(p);p.botAI.action='avoid-team-flash';return input;
  }
  const skill=effectiveBotSkill(room,p);
  const liveReport=this.perception.attention(p);
  const nearbyReport=liveReport&&distance(p,liveReport.point)<12;
  const saving=this.retentionGoal(p);
  const objective=saving||this.objective(p,order);
  let goal=objective;
  const retaking=!saving&&p.team==='CT'&&room.bomb.state==='planted';
  if(saving){
   order={...order,goal,role:'save',state:'save'};
   if(!s.saving)this.stats.weaponSaveDecisions=(this.stats.weaponSaveDecisions||0)+1;
  }else if(retaking)order={...order,site:room.bomb.site,goal,role:this.retake.defuser===p.id?'defuser':'retake-cover',state:'retake'};
  s.saving=!!saving;
  const objectiveNow=saving||retaking&&this.retake.defuser===p.id||p.hasBomb&&(room.siteAt(p)||room.round.phaseEndsAt-now<23000);
  const film=teamRehearsal(room,p,s,this.graph,{active:!nearbyReport&&!s.target&&!p.ladderId&&!s.jumpControl&&!s.utility,order,objectiveNow});
  s.filmStyle=film?.style??s.film?.book.styles[s.film.name];
  if(film?.goal)goal=film.goal;
  if(s.trade&&now>=s.trade.at&&now<=s.trade.until&&!objectiveNow&&!s.target&&!s.utility&&!p.ladderId&&!s.jumpControl&&room.bomb.state!=='dropped'){
   const node=s.trade.node??=this.graph.nearest(s.trade.point);
   if(node&&Math.abs(node.y-p.y)<2){
    goal=node;
    if(!s.trade.used){this.stats.teamTradeResponses=(this.stats.teamTradeResponses||0)+1;s.trade.used=true;}
   }
  }
  if(!s.jumpControl&&(s.revision!==order.revision||!s.goal||distance(s.goal,goal)>.75||!s.path.length&&now>=s.retryAt)){
   s.revision=order.revision;this.route(p,s,goal,s.goal||goal!==objective?null:order.route);
   if(goal!==objective){
    if(s.path.length){if(goal===film?.goal)this.stats.teamRouteGoals=(this.stats.teamRouteGoals||0)+1;}
    else{if(goal===film?.goal)s.filmProgress.abandoned=true;goal=objective;this.route(p,s,goal);}
   }
  }
  const candidates=[...room.players.values()].filter(e=>e.alive&&e.team!==p.team&&now>=(e.protectionUntil||0));
  if(now>=s.thinkAt){s.thinkAt=now+180;const visible=recognizeOpponents(room,p,candidates.filter(e=>this.perception.observe(p,e,{publish:false}))).sort((a,b)=>distance(p,a)-distance(p,b));for(const seen of visible)this.perception.observe(p,seen);const target=visible.find(e=>e.id===s.target)||visible[0];
   if(recognizeDuel(s,target,now,skill)){
    beginAimDuel(room,p,target);
    const habit=recordedDuelStyle(s,getWeapon(p.weapon),distance(p,target),target.y-p.y)?.crouch;
    s.crouchOnStop=Number.isFinite(habit)&&Math.random()<habit;
   }
   s.target=target?.id??null;
  }
  const enemy=room.players.get(s.target),visible=enemy&&now>=(p.flashBlindUntil||0)&&now>=(enemy.protectionUntil||0)&&this.perception.observe(p,enemy,{publish:false}),aimPoint=visible?visibleAimPoint(room,p,enemy):null;
  const report=this.perception.attention(p),engaging=!!aimPoint;
  if(!engaging&&!s.jumpControl){const breaking=this.prepareJumpBreakable(p,s,input,dt);if(breaking)return breaking;}
  p.botAI.site=order.site;p.botAI.lane=order.lane;
  const entryHeld=!saving&&!engaging&&!s.jumpControl&&p.team==='T'&&distance(p,goal)<8&&room.botUtilityTimeline.entryHold(p);
  let move=!entryHeld&&(s.jumpControl||!engaging&&!s.utility)?this.movement(p,s,dt):null;
  // A pending squad grenade holds only the last few metres of entry, bounded
  // by the timeline expiry. Jump links and objective interaction take priority.
  p.botAI.site=order.site;p.botAI.lane=order.lane;
  if(move?.needsBreakable)return this.prepareJumpBreakable(p,s,input,dt)||input;
  let desired={yaw:p.yaw,pitch:0};
  if(move){desired.yaw=move.yaw;input.crouch=move.crouch;input.jump=move.jump;if(move.knife)input.slot=3;}
  const heard=hearingPoint(room,p);p.botAI.phase=order.state;
  if(!engaging&&heard&&!s.jumpControl)desired=lookAt(eyePosition(p),heardLookTarget(eyePosition(p),heard));
  else if(!move&&report)desired=lookAt(eyePosition(p),report.point);
  else if(s.path.length&&s.index>=s.path.length-1){
   // Watch reachable entry angles at head height, never a random world origin.
   if(now>=s.patrolAt){s.patrolAt=now+4500+(p.seat||0)*250;const options=[...this.graph.nodes.values()].filter(n=>distance(p,n)>6&&distance(p,n)<16&&Math.abs(n.y-p.y)<1.5&&this.world.clearSight(eyePosition(p),{...n,y:n.y+1.25}));s.watch=options[(room.round.number+(p.seat||0)+Math.floor(now/5000))%Math.max(1,options.length)];
    if(order.role==='anchor'&&now>(room.round.liveStartedAt||0)+12000){const guards=this.graph.guards(order.site,room.round.number+Math.floor(now/16000),3),next=guards.find(n=>distance(p,n)>2&&distance(p,n)<8);if(next){order.goal=point(next);order.revision++;}}
   }if(s.watch)desired=lookAt(eyePosition(p),{...s.watch,y:s.watch.y+1.25});
  }
  if(!engaging&&!move?.scriptedJump&&!move?.jump&&!p.ladderId){
   const eye=eyePosition(p),evidence=heard||report?.point;
   const replay=!evidence&&demoWatchPoint(room,p,desired.yaw);
   const seenEvidence=evidence&&room.visibleToBot(eye,evidence);
   const watch=replay||(!seenEvidence&&approachWatch(room,p,s,move?.yaw??desired.yaw,evidence));
   if(watch)desired=lookAt(eye,watch);
   if(film?.pose&&!evidence){
    const pose=film.pose,flat=Math.cos(pose.pitch);
    const ahead={x:eye.x-2.8*Math.sin(pose.yaw)*flat,y:eye.y+2.8*Math.sin(pose.pitch),z:eye.z-2.8*Math.cos(pose.yaw)*flat};
    if(Math.abs(pose.pitch)<.75&&room.visibleToBot(eye,ahead))desired={yaw:pose.yaw,pitch:pose.pitch};
   }
  }
  if(aimPoint)desired=trackVisibleAim(s,p,eyePosition(p),aimPoint,now,dt,skill);
  const turn=s.filmStyle?.turn?.[2],yawLimit=engaging&&turn?Math.max(1.3,turn*Math.PI/180):BOT_AIM.maxYawSpeed;
  const aim=move?.scriptedJump?smoothBotAim(p,desired,dt):followBotView(p,desired,dt,yawLimit);input.yaw=aim.yaw;input.pitch=aim.pitch;
  if(move){const difference=move.yaw-input.yaw,f=move.forward||0,r=move.right||0;input.forward=f*Math.cos(difference)+r*Math.sin(difference);input.right=-f*Math.sin(difference)+r*Math.cos(difference);}
  s.alignedFor=engaging&&aim.aligned?s.alignedFor+dt:0;
  const weapon=getWeapon(p.weapon),duelRange=engaging?distance(p,enemy):null,duelHeight=engaging?enemy.y-p.y:0;
  const recorded=recordedDuelStyle(s,weapon,duelRange,duelHeight);
  const settle=Math.max(.065,Math.min(.23,(recorded?.settle?.[1]??(1000*BOT_AIM.settleSeconds))/1000));
  if(engaging&&!move?.scriptedJump){input.crouch=false;input.fire=now>=s.reactionAt&&s.alignedFor>=settle&&replayTrigger(this.replayPolicy,s,weapon,s.target,now,Math.random,duelRange,duelHeight);if(weapon.zoomFovs.length>1)input.zoomLevel=1;if(weapon.slot===3)input.forward=1;}
  if(engaging&&!move?.scriptedJump)combatMovement(room,p,enemy,input,s.burst,Math.max(.18,Math.min(1.1,recorded?.moving?.[1]??.7)));
  if(engaging&&(film?.pose?.crouch===1||s.filmStyle&&s.crouchOnStop)&&p.grounded&&!move?.scriptedJump&&!input.forward&&!input.right)input.crouch=true;
  if(engaging&&input.fire&&weapon.slot<=2&&!shotFacesVisiblePoint(p,input,aimPoint,weapon.zoomStyle==='scope'))input.fire=false;
  p.botAI.utility=s.utility;
  if(!saving&&!move?.knife&&!move?.scriptedJump&&!entryHeld&&!s.utility&&(engaging||!move||heard||s.watchLane)){
   botPeek(room,p,input,aimPoint||s.watchLane||heard||s.watch&&{...s.watch,y:s.watch.y+1.25},engaging);
  }
  const ammo=p.inventory[p.weapon];if(ammo&&weapon.slot<3&&ammo.ammo<3)input.reload=true;
  const plant=!saving&&p.hasBomb&&room.siteAt(p),assigned=retaking&&this.retake.defuser===p.id,defuse=assigned&&distance(p,room.bomb)<2.65;
  if(assigned&&!defuse&&!move&&!engaging&&distance(p,room.bomb)<6&&Math.abs(p.y-room.bomb.y)<.8&&this.world.clearSight(eyePosition(p),{...room.bomb,y:room.bomb.y+.3})){
   const heading=lookAt(eyePosition(p),room.bomb).yaw-input.yaw;input.forward=Math.cos(heading);input.right=-Math.sin(heading);
  }
  if(room.mode==='defuse'&&room.round.phase==='live'&&(plant||defuse)&&(!engaging||room.bomb.actorId===p.id||(defuse?room.bomb.explodesAt-now<((p.defuseKit?room.rules.defuseKitSeconds:room.rules.defuseSeconds)+1)*1000:room.round.phaseEndsAt-now<6000))){
   input.forward=input.right=0;input.fire=input.fire2=input.jump=false;input.interact=true;input.crouch=true;return input;
  }
  if(!engaging&&!move?.scriptedJump&&!move?.knife&&!p.ladderId&&this.director.strategy?.tempo==='contact')input.walk=true;
  p.botAI.role=order.role;p.botAI.site=order.site;p.botAI.lane=order.lane;p.botAI.action=p.botAI.peek?'peek-'+p.botAI.peek.phase:engaging?'engage':heard?'check-'+p.botAI.heardKind:order.state;p.botAI.engaging=engaging;p.botAI.path=s.path.slice(s.index);p.botAI.goal=goal;p.botAI.aimPoint=aimPoint||heard||report?.point;p.botAI.wantMove=Math.hypot(input.forward,input.right)>.15;
  return move?.scriptedJump?input:this.utility(p,s,input,order,report,engaging,dt);
 }
}
