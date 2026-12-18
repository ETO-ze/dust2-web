import {MapPerception,MapSquadDirector} from './map-ai.js';
import {RouteMemory,rehearsedCosts} from './route-memory.js';
import crossingPractice from './data/crossing-practice.json' with {type:'json'};
import {practiceFailures,takeoffHints,detourAroundFailures} from './crossing-practice.js';
import {strideInput,pacePartner,relativeMovement} from './nav-stride.js';
import {createEdgeController,probeNavEdge} from '../scripts/maps/navigation-movement.mjs';
import {recognizeOpponents} from './bot-yolo-vision.js';
import {smoothBotAim,followBotView,BOT_AIM,angleDifference} from './bot-aim.js';
import {nearbyDemoThrows,demoWatchPoint,demoSupportWindow} from './demo-plays.js';
import {routeEffects,nearbyEffects,upcomingEntry,readiness} from './route-effects.js';
import {SquadSupply} from './squad-supply.js';
import {SquadRhythm} from './squad-policy.js';
import {utilitySituation,utilityPurpose} from './utility-context.js';
import {teamRehearsal,tradePartner} from './team-rehearsal.js';
import {effectiveBotSkill} from './bot-adaptation.js';
import {beginAimDuel,visibleAimPoint,lookAt,trackVisibleAim} from './bot-perception.js';
import {combatSlot,carrierCanSupport} from './bot-utility.js';
import {approachInput,candidateGesture,prepareUtilityView,controlsFor,canSurvey,surveyFrame,effectFits} from './utility-survey.js';
import {createThrowProbe,teammateRisk} from './bot-trajectory.js';
import {eyePosition} from '../shared/aim.js';
import {getWeapon,weaponSpeedScale} from '../shared/weapons.js';
import {jumpLandingRisk,selectPrivateRoute,verifiedTraversalPoints} from './private-map-navigation.js';
import traversalPoints from './data/traversal-points.json' with {type:'json'};
import routeChoices from './data/pro-route-choices.json' with {type:'json'};
import {crowdedExit,roundCorner,freePost,provedPassage,blockingPost,nearGuard,makeSpace,beginWalkProbe,tryWalkExit,leaveSupport,localArrival,landingTurn,narrowLanding,queuedLandings,settleApproach,singleFile} from './nav-recovery.js';
import {avoidTeamTraffic} from './bot-traffic.js';
import {planRetake} from './private-retake.js';
import {saveGoal} from './bot-economy.js';
import {createJumpLinkController,jumpLinkInput} from '../shared/private-map-jump-links.js';
import {raycastWorldHit} from '../shared/physics.js';
import {challengeUtilityOrder} from './bot-challenge.js';
import {PrivateFlashCooperation} from './private-bot-cooperation.js';
import {hearingPoint, heardLookTarget} from './bot-hearing.js';
import {roomReplayPolicy, replayTrigger, confirmReplayShot, recordedDuelStyle} from './replay-policy.js';
import {botPeek} from './bot-peek.js';
import {botCameraGoal,effectiveView,focusVisible,stopInput} from './bot-screen-control.js';
import {combatMovement} from './bot-combat.js';
import {approachWatch,shotFacesVisiblePoint} from './bot-approaches.js';

const point=p=>({x:p.x,y:p.y,z:p.z}),distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const automated=p=>p.bot&&!p.controllerId&&!p.controlledBy&&p.alive;
const neutral=p=>({yaw:p.yaw||0,pitch:p.pitch||0,forward:0,right:0,fire:false,fire2:false,jump:false,crouch:p.crouch,interact:false,reload:false,slot:combatSlot(p),zoomLevel:0});

/** Adapter produces only ordinary GameRoom inputs. It never applies damage,
 * teleports a character, advances physics, grants equipment or ends a round. */
export class PrivateMapBots {
 constructor(room,{graph,plans,world}){
  Object.assign(this,{room,graph,plans,world});this.states=new Map();this.seats=new Map();this.roundKey=null;this.reviewAt=0;this.utilityOwners=new Map();this.rhythm=new SquadRhythm(room.privateMap?.identity);
  this.traversalLandings=new Map(verifiedTraversalPoints(traversalPoints,room.privateMap?.identity,plans,graph));
  for(const [key,plan] of plans)if(plan.link)this.traversalLandings.set(key,plan.link);
  this.effects=routeEffects(room.privateMap);
  this.uncertainCrossings=practiceFailures(room.privateMap,crossingPractice);
  this.takeoffs=takeoffHints(room.privateMap,crossingPractice,plans);
  this.costs=rehearsedCosts(room.privateMap);this.routesByPlayer=new Map();
  this.replayPolicy=room.replayPolicy||roomReplayPolicy();
  const identity=room.privateMap?.identity,recording=routeChoices.maps[identity?.mapId];
  this.recordedRoutes=recording&&identity&&recording.source===identity.sourceSha256&&recording.nav===identity.navigationSha256?recording.profiles:null;
  this.perception=new MapPerception({clock:room.clock,clearSight:world.clearSight,smokeBlocked:(a,b)=>room.grenades.blocksSight(a,b)});
  this.director=new MapSquadDirector(graph,{clock:room.clock,perception:this.perception});
  this.claims=new Map();
  this.supply=new SquadSupply(this);
  this.flashes=new PrivateFlashCooperation(room.clock,world);
  this.stats={shots:0,hits:0,kills:0,plants:0,defuses:0,throws:0,routeFailures:0,utilityRejected:0,alternateRoutes:0,jumpLinksStarted:0,jumpLinksCompleted:0};
 }
 onEvent(type,fields){
  if(type==='weapon_picked_up'&&fields.utility)this.supply.collected(fields);
  if(type==='grenade_thrown'){
   const owner=this.room.players.get(fields.shooterId),state=this.states.get(fields.shooterId);
   const item=this.room.botUtilityTimeline.items.get(fields.grenadeId);
   if(item&&state?.utility?.result&&owner&&this.utilityOwners.has(owner.id)){
    const purpose=state.utility.purpose;
    if(purpose){const counts=this.stats.contextThrows||={};counts[purpose]=(counts[purpose]||0)+1;}
    if(state.utility.learned){
     const metric=state.utility.learned.simulated?'rehearsedThrows':'demoThrows';
     this.stats[metric]=(this.stats[metric]||0)+1;
    }
    const prediction=state.utility.result;
    item.predictedEffectAt=this.room.clock()+prediction.seconds*1000;item.predictedOrigin=prediction.point;
    this.releaseThrower(owner);
    this.supply.afterUse(owner,fields.weapon,purpose);
    state.utility=null;state.utilityAfter=this.room.clock()+(owner.botAI.support?1550:9000);
   }
  }
  if(type==='grenade_thrown'&&fields.weapon==='flashbang'){const p=this.room.players.get(fields.shooterId);if(p)this.flashes.released(p,fields.grenadeId);}
  if(type==='flash')this.flashes.effect(fields.grenadeId);
  if(type==='shot'&&fields.weapon!=='knife'){
   this.stats.shots++;
   confirmReplayShot(this.states.get(fields.shooterId),getWeapon(fields.weapon),this.room.clock());
  }
  if(type==='kill'){
   const victim=this.room.players.get(fields.victimId);
   if(victim){
    this.flashes.cancel(victim);
    this.releaseThrower(victim);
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
  const room=this.room,now=room.clock();
  // Resolve the roster once before the first automatic input of this frame.
  // A respawn/control hand-off invalidates that seat, never everybody's work.
  if(room.botFrame!=null&&this.frame===room.botFrame&&room.round===this.roundKey&&this.difficulty===room.botDifficulty)return;
  this.frame=room.botFrame;
  const players=[...room.players.values()];
  const begin=room.round!==this.roundKey||this.roundNumber!==room.round.number||room.botDifficulty!==this.difficulty;
  if(begin){
   this.roundKey=room.round;this.roundNumber=room.round.number;this.difficulty=room.botDifficulty;
   this.rhythm.clear();this.seats.clear();this.states.clear();this.utilityOwners.clear();
   this.flashes.clear();this.claims.clear();this.perception.reports={T:[],CT:[]};
   this.retake=null;this.reviewAt=0;
   this.director.begin(players,{round:room.round.number||1,room});
  }
  for(const [id,prior] of this.seats){
   const q=room.players.get(id);
   if(q&&automated(q)&&prior.life===q.lifeId&&prior.team===q.team&&prior.player===q)continue;
   this.seats.delete(id);this.states.delete(id);this.utilityOwners.delete(id);
   this.flashes.cancel({id,team:prior.team});
   for(const [key,item] of this.claims)if(item.owner===id)this.claims.delete(key);
   if(this.director.orders.delete(id))this.director.events.push({kind:'control-released',playerId:id,t:now});
   if(!q?.alive||q.team!==prior.team||q.lifeId!==prior.life){
    for(const team of ['T','CT']){
     this.perception.reports[team]=this.perception.reports[team].filter(r=>r.enemyId!==id);
    }
   }
  }
  for(const q of players){
   if(!automated(q)||this.seats.has(q.id))continue;
   this.seats.set(q.id,{player:q,team:q.team,life:q.lifeId});
   if(!begin)this.director.resume(q,players);
  }
  if(this.director.events?.length>128)this.director.events.splice(0,this.director.events.length-128);
  this.rhythm.sample(players,now);
  this.supply.update();
  if(now<this.reviewAt)return;this.reviewAt=now+200;
  for(const [id,item] of this.claims)if(item.until<=now)this.claims.delete(id);
  for(const id of this.routesByPlayer.keys())if(!room.players.has(id))this.routesByPlayer.delete(id);
  for(const id of this.utilityOwners.keys())if(!automated(room.players.get(id)||{}))this.utilityOwners.delete(id);
  for(const observer of players.filter(p=>p.alive&&(!room.gridVision||!automated(p))))for(const enemy of players.filter(p=>p.alive&&p.team!==observer.team&&now>=(p.protectionUntil||0)))this.perception.observe(observer,enemy);
  this.director.update(players);
 }
 state(p){
  let s=this.states.get(p.id);if(!s){
   if(!this.routesByPlayer.has(p.id))this.routesByPlayer.set(p.id,new RouteMemory(this.costs));
   s={memory:this.routesByPlayer.get(p.id),revision:0,index:0,path:[],controller:null,blocked:new Set(),target:null,reactionAt:0,alignedFor:0,thinkAt:0,patrolAt:0,utilityAfter:this.room.clock()+3200+(p.seat||0)*230};this.states.set(p.id,s);}return s;
 }
 route(p,s,goal,preferred=null){
  const allies=[...this.room.players.values()].filter(q=>q.team===p.team&&q.id!==p.id&&q.alive);
  const speedScale=s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel);
  const reports=this.perception.snapshot(p.team),excluded=new Set(s.blocked);
  for(const [key,until] of s.temporaryBlocks||[]){
   if(until>this.room.clock())excluded.add(key);else s.temporaryBlocks.delete(key);
  }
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
  const queueCost=urgent||allies.length<2?null:queuedLandings(allies,this.states,this.plans);
  const choice=selectPrivateRoute(graph,p,goal,{preferred,queueCost,memory:s.memory,alliedPaths,teammates:allies,reports,round:this.room.round.number,seat:p.seat||0,role:retaking&&this.room.bomb.state==='planted'?(this.retake?.defuser===p.id?'defuser':'retake-cover'):order?.role,urgent,site:this.graph.map.sites[site],recordedVisits:profile,traversalLandings:this.traversalLandings,entryCounts:this.replayPolicy?.entries?.[this.room.privateMap?.mapId+'/'+site]?.counts});
  const path=detourAroundFailures(graph,choice.path,this.uncertainCrossings,urgent);
  if(path!==choice.path){
   this.stats.practiceDetours=(this.stats.practiceDetours||0)+1;
   choice.reason='rehearsed-detour';choice.gate=null;choice.recordedCoverage=0;
  }
  s.entryGate=choice.gate||null;s.routeVariant=choice.variant;s.routeReason=choice.reason;if(choice.variant>0)this.stats.alternateRoutes++;
  if(choice.recordedCoverage>0)this.stats.recordedRoutes=(this.stats.recordedRoutes||0)+1;
  s.queue=null;s.traffic=null;
  s.goal=point(goal);s.path=path||[];s.index=0;s.controller=null;s.connector=null;s.jumpControl=null;s.jumpExit=false;s.breakingSince=0;s.retryAt=this.room.clock()+900+(p.seat||0)*50;
  if(!path?.length){
   s.missed=(s.missed||0)+1;
   s.retryAt+=Math.min(3300,(s.missed-1)*750);
   // The nearest polygon can be on a ledge or a disconnected island.
   // A bot may reconnect only by proving a new walk from its current hull.
   if(!p.grounded||p.ladderId)return;
   const nearby=[...graph.nodes.values()].filter(n=>graph.standAllowed(n)&&distance(n,p)<3.8&&Math.abs(n.y-p.y)<.62)
     .sort((a,b)=>distance(a,p)-distance(b,p)).slice(1,5);
   for(const n of nearby){
    const start={...point(p),id:'start-'+p.id,crouch:p.crouch};
    const tail=graph.route(n.id,goal);
    if(!tail?.length)continue;
    const probe=probeNavEdge(start,n,{initialState:p,maxTicks:58,walkOnly:true,speedScale});
    if(!probe.passed)continue;
    s.connector={key:start.id+'>'+n.id,...probe};
    s.path=[start,...tail];this.stats.rejoins=(this.stats.rejoins||0)+1;
    return;
   }
   return;
  }
  s.missed=0;
  if(path.length===1&&localArrival(p,path[0],allies,(a,b)=>this.world.clearSight(a,b),{shared:false}))return;
  if(distance(p,path[0])>.22){
   const start={...point(p),id:`start-${p.id}`,crouch:p.crouch};
   const failed=s.failedConnector;
   const avoid=n=>failed&&n.id===failed.node&&distance(p,failed.origin)<1.4&&this.room.clock()<failed.until;
   let joined=0,probe=!avoid(path[0])&&probeNavEdge(start,path[0],{initialState:p,maxTicks:92,walkOnly:true,speedScale});
   let suffix=path;
   if(!probe?.passed){
    // A sidestep or landing can leave the pawn beyond an earlier portal.
    // Rejoin only if the shared player hull can walk the new connector.
    for(let i=1;i<Math.min(4,path.length);i++){
     const plan=this.plans.get(path[i-1].id+'>'+path[i].id);
     if(plan?.mode!=='walk')break;
     if(avoid(path[i])||distance(p,path[i])>4.2||Math.abs(p.y-path[i].y)>1.15)continue;
     const candidate=probeNavEdge(start,path[i],{initialState:p,maxTicks:65,walkOnly:true,speedScale});
     if(candidate.passed){joined=i;probe=candidate;break;}
    }
    if(!probe?.passed){
     // A nearby doorway may be on the other side of a railcar or wall.
     // Re-enter the NAV mesh through a different physically reachable polygon.
     const nearby=[...graph.nodes.values()].filter(n=>!avoid(n)&&graph.standAllowed(n)&&
      !path.slice(0,4).some(used=>used.id===n.id)&&Math.abs(n.y-p.y)<.75&&distance(p,n)<4.2);
     nearby.sort((a,b)=>distance(p,a)-distance(p,b));
     for(const n of nearby.slice(0,4)){
      const trial=probeNavEdge(start,n,{initialState:p,maxTicks:65,walkOnly:true,speedScale});
      if(!trial.passed)continue;
      const tail=graph.route(n.id,goal);
      if(tail?.length){suffix=tail;joined=0;probe=trial;break;}
     }
     // A failed connector can leave the player crouched against a lip.
     // Permit one tested exit per frame to an unoccupied walkable polygon.
     // Do not cross a scripted link, start in mid-air or change the hull.
     if(!probe?.passed&&failed&&avoid(path[0])&&p.grounded&&p.supportId==null&&!p.ladderId&&
        this.lastExitAt!==this.room.clock()){
      const exits=nearby.filter(n=>Math.abs(n.y-p.y)<.51&&distance(n,p)<3.6&&
        !allies.some(q=>distance(q,n)<.78));
      if(exits.length){
       this.lastExitAt=this.room.clock();
       const n=exits[(s.exitIndex||0)%exits.length];
       s.exitIndex=(s.exitIndex||0)+1;
       const trial=probeNavEdge(start,n,{initialState:p,maxTicks:75,jumpOnly:true});
       if(trial.passed){
        const tail=graph.route(n.id,goal);
        if(tail?.length){suffix=tail;joined=0;probe=trial;}
       }
      }
     }
    }
    if(!probe?.passed&&path[1]&&narrowLanding(path[0])&&Math.abs(path[0].y-p.y)<.4){
     // At the lip of a crowded ledge a u-turn to the centre can be
     // impossible. Replay the verified exit via its own portal instead.
     for(const id of [path[1].id,...path[0].neighbors.filter(k=>k!==path[1].id)]){
      const n=graph.nodes.get(id),plan=this.plans.get(path[0].id+'>'+id);
      if(!n||plan?.mode!=='walk'||!graph.edgeAllowed(path[0],n))continue;
      const tail=graph.route(id,goal);
      if(!tail?.length||tail[1]?.id===path[0].id)continue;
      const trial=probeNavEdge(start,n,{initialState:p,maxTicks:78,walkOnly:true,speedScale,goals:plan.goals});
      if(!trial.passed)continue;
      suffix=tail;joined=0;probe=trial;break;
     }
    }
    if(!probe?.passed&&!avoid(path[0]))probe=probeNavEdge(start,path[0],{initialState:p,maxTicks:86,speedScale});
    if(!probe?.passed){
     s.path=[];
     this.stats.routeFailures++;
     return;
    }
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
 movement(p,s,dt=1/30,limits=null){
  if(s.index>=s.path.length-1)return null;
  const a=s.path[s.index],b=s.path[s.index+1],key=`${a.id}>${b.id}`,plan=s.connector?.key===key?s.connector:this.plans.get(key);
  if(!plan){s.path=[];this.stats.routeFailures++;return null;}
  if(limits?.walkingOnly&&(s.controller?.mode?.startsWith('jump')||plan.mode!=='walk'||plan.link||!this.flashes.canStride(p,s.controller?.goals[s.controller.index]||b)))return null;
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
  if(plan.mode.startsWith('jump')&&p.grounded&&!s.controller?.jumps&&p.supportId==null&&
      distance(p,b)<3.6&&singleFile(a,b,plan)){
   const now=this.room.clock();
   if(!landingTurn(this.claims,p,[...this.room.players.values()],b,now)){
    if(s.queue?.edge!==key){
     this.stats.queues=(this.stats.queues||0)+1;
     s.queue={edge:key,until:now+1130+65*(p.seat||0)};
    }
    if(now<=s.queue.until)return {yaw:Math.atan2(p.x-b.x,p.z-b.z),forward:0,crouch:p.crouch,queue:true};
    s.queue=null;
    // Do not turn an occupied *only* crossing into a permanent wall.
    (s.temporaryBlocks||=new Map()).set(key,now+2100);
    this.route(p,s,s.goal);return null;
   }
   s.queue=null;
  }
  if(!s.controller){
   s.controller=createEdgeController(a,b,plan);
   if(!plan.link&&plan!==s.connector)s.controller.practice=this.takeoffs.get(key);
  }
  const settlement=settleApproach(s.controller,p);
  if(settlement)return settlement;
  const next=s.path[s.index+2];
  const continuation=next&&this.plans.get(`${b.id}>${next.id}`);
  const move=strideInput(s.controller,p,continuation,next);
  if(!move){
   if(s.controller.a.id===a.id&&!s.controller.traffic)s.memory?.record(key,true,s.controller.ticks,plan.ticks);
   s.index++;s.controller=null;s.jumpExit=false;return this.movement(p,s,dt,limits);
  }
  if(!s.controller.mode.startsWith('jump')&&p.grounded&&!p.ladderId){
   const mates=[...this.room.players.values()].filter(q=>q.team===p.team&&q.id!==p.id&&q.alive);
   const nearGoal=distance(p,b);
   const occupied=nearGoal<1.38&&mates.some(q=>distance(q,b)<.79);
   const drift=s.controller.ticks-(s.controller.lastProgress||0);
   const jammed=drift>14||s.controller.stalled>10||p.supportId!=null;
   if(plan.mode==='walk'&&!plan.link&&!limits?.walkingOnly&&nearGoal<4.4&&
      (jammed||s.traffic?.speed===0&&drift>=4)&&this.lastPortalProbe!==this.room.clock()&&
      tryWalkExit(s.controller,p,mates,this.room.clock(),s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel),
       (...args)=>{this.lastPortalProbe=this.room.clock();return probeNavEdge(...args);})){
    this.stats.walkExits=(this.stats.walkExits||0)+1;
    return this.movement(p,s,dt,limits);
   }
   if(!next&&plan.mode==='walk'&&nearGoal<1.6&&(jammed||occupied||nearGoal<.32)&&
      localArrival(p,b,mates,(a,b)=>this.world.clearSight(a,b),{shared:!p.hasBomb&&this.room.bomb.state!=='dropped'&&this.retake?.defuser!==p.id})){
    s.index++;s.controller=null;
    this.stats.groupArrivals=(this.stats.groupArrivals||0)+1;
    return null;
   }
   // A NAV polygon centre can be occupied even though its doorway remains passable.
   if((occupied||jammed)&&this.room.clock()>=(s.bypassAt||0)){
    s.bypassAt=this.room.clock()+320;
    // Clear an occupied centre or the rim of an obstacle with a validated
    // connector. Never skip authored jumps, doors or vertical links.
    if(p.supportId==null&&next&&plan.mode==='walk'&&continuation?.mode==='walk'){
     const start={...point(p),crouch:p.crouch};
     for(let i=jammed?4:2;i>=2;i--){
      const target=s.path[s.index+i];
      if(!target||distance(p,target)>4.5||Math.abs(p.y-target.y)>.58)continue;
      if(i>2&&s.path.slice(s.index+2,s.index+i).some((n,j)=>
        this.plans.get(n.id+'>'+s.path[s.index+j+3].id)?.mode!=='walk'))continue;
      if(!beginWalkProbe(s.controller,p,target.id,this.room.clock()))continue;
      const trial=probeNavEdge(start,target,{initialState:p,maxTicks:65,walkOnly:true,speedScale:s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel)});
      if(!trial.passed)continue;
      s.index+=i-1;s.controller=createEdgeController(start,target,trial);
      this.stats.bypasses=(this.stats.bypasses||0)+1;
      return this.movement(p,s,dt,limits);
     }
    }
   }
   if(!limits?.walkingOnly&&jammed&&plan.mode==='walk'&&!plan.link&&
      this.lastStepProbe!==this.room.clock()){
    const recovery=crowdedExit(s.controller,p,mates,continuation,next,
     s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel),
     (...args)=>{this.lastStepProbe=this.room.clock();return probeNavEdge(...args);});
    if(recovery){
     s.index+=recovery.advance;
     s.controller=createEdgeController(recovery.start,recovery.advance?next:b,recovery.plan);
     s.controller.staged=true;
     s.controller.triedStep=true;
     this.stats.crowdedExits=(this.stats.crowdedExits||0)+1;
     return this.movement(p,s,dt,limits);
    }
   }
   if(!limits?.walkingOnly&&jammed&&!occupied&&plan.mode==='walk'&&!plan.link&&
      this.lastPortalProbe!==this.room.clock()&&roundCorner(s.controller,p,mates,
       s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel),
       (...args)=>{this.lastPortalProbe=this.room.clock();return probeNavEdge(...args);})){
    this.stats.cornerExits=(this.stats.cornerExits||0)+1;
    return this.movement(p,s,dt,limits);
   }
   if(!limits?.walkingOnly&&jammed&&!occupied&&p.supportId==null&&!s.controller.triedStep&&
      nearGoal<4.6&&!s.controller.traffic&&this.lastStepProbe!==this.room.clock()){
    // An uneven doorstep or lip may require a jump after a different run-up.
    // Validate it from the live state once, without bypassing the target.
    this.lastStepProbe=this.room.clock();
    s.controller.triedStep=true;
    const start={...point(p),crouch:p.crouch};
    const trial=probeNavEdge(start,b,{initialState:p,maxTicks:64,speedScale:s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel)});
    if(trial.passed){
     s.controller=createEdgeController(start,b,trial);
     // A successful offline walk from this pose can still fail in a crowd.
     // Keep the one-attempt guard on its replacement controller.
     s.controller.triedStep=true;
     s.controller.staged=true;
     this.stats.recoveredSteps=(this.stats.recoveredSteps||0)+1;
     return this.movement(p,s,dt,limits);
    }
   }
   if(!limits?.walkingOnly&&plan.mode==='walk'&&!plan.link&&(jammed||s.controller.passage)&&drift<62&&
      provedPassage(s.controller,p,mates,this.room.clock(),s.speedScale||weaponSpeedScale(p.weapon,p.zoomLevel),
       this.lastPassProbe===this.room.clock()?null:(...args)=>{this.lastPassProbe=this.room.clock();return probeNavEdge(...args);})){
    this.stats.passageFrames=(this.stats.passageFrames||0)+1;
    return move;
   }
   const steered=avoidTeamTraffic(p,move,mates,s,this.room.clock());
   if(steered!==move||occupied)s.controller.traffic=true;
   if(steered!==move&&s.controller.stalled<52&&drift<68&&s.controller.ticks<330)return steered;
   if(drift>=68||s.controller.stalled>=52){
    if(occupied&&s.connector?.key!==key){
     (s.temporaryBlocks||=new Map()).set(key,this.room.clock()+1800);
    }
    s.controller.reroute=true;
   }
  }
  if(s.controller.reroute||s.controller.stalled>56||s.controller.ticks>360||p.y<Math.min(a.y,b.y)-1.8){
   if(s.connector?.key===key)s.failedConnector={node:b.id,origin:point(p),until:this.room.clock()+(s.controller.traffic?1700:3800)};
   else if(!s.temporaryBlocks?.has(key)){
    if(!s.controller.traffic)s.memory?.record(key,false);
    // A drifting approach is a temporary failure, never a permanent wall.
    (s.temporaryBlocks||=new Map()).set(key,this.room.clock()+(s.controller.traffic?1800:5800));
   }
   this.stats.routeFailures++;this.route(p,s,s.goal);return null;
  }
  return {...move,knife:s.controller.mode.startsWith('jump')};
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
  if(p.team==='T'&&bomb.state==='carried'&&room.round.phase==='live'){
   const s=this.state(p);
   const post=freePost(p,s,order,players,this.states,this.graph,room.clock(),(a,b)=>this.world.clearSight(a,b));
   if(post)return post;
  }
  return order.goal;
 }
 retentionGoal(p){
  const now=this.room.clock(),bomb=this.room.bomb,s=this.state(p),room=this.room;
  if(room.mode==='deathmatch'||!p.alive||room.round.phase!=='live'||bomb.action&&bomb.actorId)return null;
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
  this.rhythm.assess(p,context,this.room.botUtilityTimeline,this.room.clock());
  const cue=this.flashes.warning(p.team);
  if(cue?.ownerId===p.id){
   context.turningAway=s.utility?.beneficiaries;
   context.responding=cue.turning;
  }
  return context;
 }
 chooseContextThrow(p,s,order,report,available,path,support){
  const situation=this.situation(p,s,order,report);
  if(situation.critical)return null;
  const now=this.room.clock();
  const options=available.filter(q=>!s.declined?.some(d=>d.id===q.id&&now<d.until)).map(learned=>({weapon:learned.weapon,target:learned.target,learned}));
  const inRange=q=>q&&distance(p,q)>=8&&distance(p,q)<=22&&Math.abs(q.y-p.y)<4;
  const lanePoint=path.find(n=>distance(p,n)>12&&distance(p,n)<18)||path.find(inRange);
  const entrance=upcomingEntry(p,path,this.graph.map?.sites?.[order.site]);
  const points=[report?.point,support?.origin,entrance,lanePoint,order.goal].filter(inRange);
  const contact=situation.contacts.length>0;
  const crossing=situation.planted||contact||support||entrance||distance(p,order.goal)<24;
  if(!crossing&&!options.length)return null;
  for(const weapon of challengeUtilityOrder(this.room,p)){
   if(!p.inventory[weapon]?.ammo)continue;
   for(const target of points){
    if(!crossing&&target!==support?.origin)continue;
    if(target===support?.origin&&weapon!=='flashbang')continue;
    if(weapon==='flashbang'&&!contact&&!support&&p.inventory.smokegrenade?.ammo&&
      !situation.effects.some(e=>e.weapon==='smokegrenade'&&distance(e.point,target)<15))continue;
    options.push({weapon,target,learned:null});
   }
  }
  let best=null,bestScore=-Infinity;
  for(const candidate of options){
   const decision=utilityPurpose(p,candidate.weapon,candidate.target,situation);
   if(!decision)continue;
   const stand=candidate.learned?.stand;
   // The forward player keeps moving when a ready teammate can provide cover.
   if(!contact&&!support&&!p.botAI.support&&['entry','trade'].includes(order.role)&&
     situation.friends.some(q=>automated(q)&&!q.hasBomb&&distance(p,q)<15&&q.inventory?.[candidate.weapon]?.ammo&&
      !['entry','trade'].includes(this.director.orders.get(q.id)?.role)))continue;
   const score=decision.score+this.supply.priority(p,candidate.weapon)+(stand ? (candidate.learned.simulated?1.2:1.65)-distance(p,stand)*.19 : 0)+
    readiness(p,candidate.target,candidate.weapon,decision,situation,stand)+
    (support&&candidate.weapon==='flashbang'&&distance(candidate.target,support.origin)<14 ? .55:0);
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
   if(p.botAI.support&&engaging)s.utilityAfter=now+1400;
   s.utility=null;this.releaseThrower(p);this.flashes.cancel(p);input.cancelGrenade=true;return input;
  }
  if(!s.utility){
   if(engaging||p.botAI.peek||input.interact||input.jump||s.jumpControl||!p.grounded||p.ladderId||
     !carrierCanSupport(room,p)||room.round.phase!=='live'||now<(p.flashBlindUntil||0)||now<(s.reviewUtilityAt||0))return input;
   s.reviewUtilityAt=now+220;
   if(this.supply.receiving(p))return input;
   const busy=[...this.utilityOwners.values()].filter(team=>team===p.team).length;
   if(busy>=2)return input;
   const active=demoSupportWindow(room,p,order.site,{rehearsal:true});
   const support=active&&active.id!==s.lastSupport?active:null;
   if(now<s.utilityAfter&&!support)return input;
   const path=s.path.slice(s.index);
   const available=nearbyDemoThrows(room,p,order.site,5).filter(l=>
    (distance(p,l.stand)<=1.8||path.slice(0,6).some(n=>distance(n,l.stand)<2))&&
    this.world.clearSight(eyePosition(p),{...l.stand,y:l.stand.y+1.3}));
   available.push(...nearbyEffects(this.effects,p,order.site,path,this.world));
   const plan=this.chooseContextThrow(p,s,order,report,available,path,support);
   if(!plan){s.utilityAfter=now+(p.botAI.support?310:540);return input;}
   const {learned,target,weapon,purpose,beneficiaries}=plan;
   const follows=weapon==='flashbang'&&support&&distance(target,support.origin)<16;
   if(now<s.utilityAfter&&!follows)return input;
   // Let the bot travel while waiting for cover. Re-evaluate on arrival.
   if(follows&&support.due-now>2600)return input;
   if(learned&&distance(p,learned.stand)>.6){
    const proof=probeNavEdge({...point(p),crouch:p.crouch},learned.stand,{
     initialState:p,walkOnly:true,maxTicks:47,speedScale:weaponSpeedScale(p.weapon,p.zoomLevel)});
    if(!proof.passed){s.utilityAfter=now+360;return input;}
   }
   if(follows)s.lastSupport=support.id;
   s.utilityAfter=now+8000;
   s.utility={postPlant:room.bomb.state==='planted',target:point(target),weapon,learned,purpose,beneficiaries,
    phase:learned?'approach':canSurvey(p,input)?'survey':'settle',candidate:0,createdAt:now};
   this.utilityOwners.set(p.id,p.team);
  }
  const u=s.utility;
  const cancel=(cause='changed')=>{
   const totals=this.stats.utilityAborts||={};
   totals[cause]=(totals[cause]||0)+1;
   if(u.learned?.id&&(cause==='collision'||cause==='blocked')){
    (s.declined||=[]).push({id:u.learned.id,until:now+8500});
    if(s.declined.length>8)s.declined.shift();
   }
   // Failed forecasts consume no stop time. Revisit when another part of
   // the same lane comes into view. Real attempts retain a longer cooldown.
   s.utility=null;this.releaseThrower(p);this.flashes.cancel(p);
   s.utilityAfter=now+(u.phase==='survey'?620:p.botAI.support?920:1700);
   if(u.phase!=='survey'){
    input.cancelGrenade=true;input.slot=combatSlot(p);
    // Do not carry the cancelled action's held buttons into the next input.
    input.fire=false;input.fire2=false;input.utilityId=null;
   }
   return input;
  };
  if(now-u.createdAt>(u.learned?3600:2350)||!carrierCanSupport(room,p)||u.postPlant!==(room.bomb.state==='planted')||input.interact)return cancel();
  if(u.purpose&&u.phase!=='finish'&&(now>=(u.checkAt||0)||u.phase==='prime'||u.phase==='release')){
   const decision=utilityPurpose(p,u.weapon,u.target,this.situation(p,s,order,report));
   if(!decision){this.stats.contextCancelled=(this.stats.contextCancelled||0)+1;return cancel('context-'+u.phase);}
   u.checkAt=now+150;u.beneficiaries=decision.beneficiaries;u.purpose=decision.reason;
  }
  // Bound total collision work as other actors acquire or release a lease.
  const steps=Math.floor(36/Math.max(1,this.utilityOwners.size));
  if(u.phase==='survey'){
   if(!canSurvey(p,input)||now-u.createdAt>750)return cancel('moved-on');
   const choice=surveyFrame(this.world,p,u,order.goal,steps);
   this.stats.surveyFrames=(this.stats.surveyFrames||0)+1;
   if(choice==='pending')return input;
   if(choice==='reject')return cancel('no-effect');
   u.phase='settle';u.survey=null;u.screened=true;
  }
  input.forward=input.right=0;input.jump=false;input.crouch=p.crouch;input.fire=input.fire2=input.reload=false;input.zoomLevel=0;
  const preparation=prepareUtilityView(p,u,dt);
  if(preparation)Object.assign(input,preparation);
  if(u.phase==='approach'){
   const stand=u.learned.stand,d=Math.hypot(stand.x-p.x,stand.z-p.z);
   input.crouch=false;
   if(Math.abs(stand.y-p.y)>.45||!this.world.clearSight(eyePosition(p),{...stand,y:stand.y+1.3}))return cancel();
   if(u.bestDistance==null||d<u.bestDistance-.05){u.bestDistance=d;u.progressAt=now;}
   if(now-u.progressAt>410)return cancel('blocked');
   const move=approachInput(p,stand,input.yaw,dt,weaponSpeedScale(p.weapon,p.zoomLevel));
   if(move)return Object.assign(input,move);
   u.phase='settle';
  }
  if(Math.hypot(p.vx,p.vy,p.vz)>.06||!p.grounded)return input;
  if(u.phase==='settle'||u.phase==='probe'){
   const candidate=candidateGesture(u);
   if(!candidate){this.stats.utilityRejected++;return cancel('collision');}
   u.input=controlsFor(p,u.target,candidate);
   u.origin||={...point(p),crouch:p.crouch};
   u.probe||=createThrowProbe(this.world,p,u.weapon,u.input);u.phase='probe';
   const result=u.probe.step(steps);if(!result)return input;
   const useful=effectFits(this.world,result,u,order.goal);
   const safe=useful&&(u.weapon==='flashbang'?this.flashes.prepare(p,result,[...room.players.values()]):!teammateRisk(this.world,p,result,[...room.players.values()],u.weapon));
   if(!safe){
     const bucket=useful?'unsafe':!u.learned?'noFit':u.learned.simulated?'simMiss':'demoMiss';
     const misses=this.stats.probeMisses||={};
     misses[bucket]=(misses[bucket]||0)+1;
     // A fine correction can survive a short slide. Do not try a whole
     // sequence standing still when the live environment has changed.
     if(u.screened&&u.retried)return cancel('recheck');
     if((u.learned||!u.screened)&&u.candidate>=2)return cancel('collision');
     u.retried=true;u.candidate++;u.probe=null;return input;
    }
   u.probe=null;u.result=result;u.phase='aim';
  }
  if(distance(p,u.origin)>.06||p.crouch!==u.origin.crouch||u.weapon!=='flashbang'&&teammateRisk(this.world,p,u.result,[...room.players.values()],u.weapon))return cancel();
  const aim=smoothBotAim(p,u.input,dt);input.yaw=aim.yaw;input.pitch=aim.pitch;input.slot=4;input.utilityId=u.weapon;
  if(Math.hypot(angleDifference(aim.yaw,u.input.yaw),aim.pitch-u.input.pitch)>.003)return input;
  if(u.phase==='aim'){
   if(u.weapon==='flashbang'&&this.flashes.warning(p.team)?.ownerId!==p.id)return cancel();
   if(room.botUtilityTimeline.canPrime(p,u.weapon)===false)return input;
   if(u.weapon==='flashbang'&&!this.flashes.canRelease(p,[...room.players.values()]))return input;
   u.phase='prime';u.primeAt=now;
  }
  if(u.phase==='prime'){input.fire=true;input.fire2=u.input.throwStrength===.5;if(now-u.primeAt>450&&p.grenadeState&&now>=p.grenadeState.readyAt){if(u.weapon==='flashbang'&&!this.flashes.canRelease(p,[...room.players.values()]))return cancel();u.phase='release';}return input;}
  if(u.phase==='release'){
   if(u.weapon==='flashbang'&&!this.flashes.canRelease(p,[...room.players.values()]))return cancel('exposed');
   input.fire=input.fire2=false;u.phase='finish';u.finishAt=now;
   if(u.learned)room.emit('bot_utility_validated',{playerId:p.id,lineup:u.learned.id,target:point(u.target),predicted:u.result.point});
   return input;
  }
  if(now-u.finishAt>500){s.utility=null;this.releaseThrower(p);s.utilityAfter=now+12000;}
  return input;
 }
 input(p,dt){
  const room=this.room,now=room.clock(),input=neutral(p);if(!automated(p))return input;
  this.refresh();const s=this.state(p);let order=this.director.orders.get(p.id);if(!order||!p.grounded&&!s.stepOff&&s.path.length===0||room.round.phase==='freeze')return input;
  if(room.round.phase==='live'&&room.bomb.actorId===p.id&&room.bomb.action){input.interact=true;input.crouch=true;return input;}
  if(!s.jumpControl&&!p.objectiveLocked&&(p.supportId!=null||s.stepOff)){
   if(p.supportId!=null&&p.grounded&&(!s.stepOff||s.stepOff.base!==p.supportId||now>=s.stepOff.until)){
    const base=room.players.get(p.supportId);
    const move=leaveSupport(p,base,[...room.players.values()],s.path[s.index+2]||s.goal,dt);
    s.stepOff={base:p.supportId,move,until:now+(move?900:420)};
    if(move)this.stats.stepOffs=(this.stats.stepOffs||0)+1;
   }
   if(p.supportId==null&&p.grounded){
    s.stepOff=null;
    if(s.controller){s.controller.traffic=true;s.controller.lastProgress=s.controller.ticks;}
   }else if(s.stepOff?.move&&now<s.stepOff.until){
    if(s.utility){s.utility=null;this.releaseThrower(p);this.flashes.cancel(p);input.cancelGrenade=true;}
    const m=s.stepOff.move,angle=m.yaw-p.yaw,speed=p.supportId!=null?1:.18;
    p.botAI.action='recover-step';p.botAI.engaging=false;p.botAI.wantMove=true;
    return {...input,forward:speed*Math.cos(angle),right:-speed*Math.sin(angle),crouch:!!m.crouch};
   }
  }
  const flashTurn=this.flashes.instruction(p);
  if(flashTurn&&!p.objectiveLocked&&!s.jumpControl&&!p.ladderId&&!s.utility?.phase?.match(/^(aim|prime|release)$/)){
   const aim=smoothBotAim(p,flashTurn,dt);
   input.yaw=aim.yaw;input.pitch=aim.pitch;input.slot=combatSlot(p);p.botAI.action='avoid-team-flash';
   p.botAI.engaging=false;p.botAI.wantMove=false;p.botAI.peek=null;
   const a=s.path[s.index],b=s.path[s.index+1];
   const key=a&&b&&a.id+'>'+b.id,plan=s.connector?.key===key?s.connector:this.plans.get(key);
   const next=s.controller?.goals[s.controller.index]||b;
   if(!s.utility&&plan?.mode==='walk'&&this.flashes.canStride(p,next)){
    const move=this.flashes.pace(p,this.movement(p,s,dt,{walkingOnly:true}));
    if(move){
     Object.assign(input,relativeMovement(move,input.yaw),{crouch:!!move.crouch});
     p.botAI.wantMove=Math.hypot(input.forward,input.right)>.02;
     if(p.botAI.wantMove)this.stats.turnStrideFrames=(this.stats.turnStrideFrames||0)+1;
    }
   }
   const w=this.flashes.warning(p.team);
   if(w&&!s.utility&&w.ownerId!==p.id&&!p.ladderId&&p.grounded&&p.supportId==null&&(!plan||plan.mode==='walk'&&!plan.link)&&
      (s.space?.turn===w||!p.botAI.wantMove)&&!s.queue){
    if(s.space?.turn!==w&&this.lastSpaceProbe!==now){
     this.lastSpaceProbe=now;
     const move=makeSpace(p,w.result.point,[...room.players.values()],weaponSpeedScale(p.weapon,p.zoomLevel));
     s.space={turn:w,move,until:now+350};
    }
    const n=s.space?.turn===w&&s.space.move;
    if(n&&s.space.until>now&&Math.hypot(n.x-p.x,n.z-p.z)<.78){
     Object.assign(input,relativeMovement({yaw:n.yaw,forward:.42},input.yaw),{crouch:p.crouch});
     p.botAI.wantMove=true;
     this.stats.yieldFrames=(this.stats.yieldFrames||0)+1;
    }
   }

   return this.supply.pace(p,input);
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
  const prior=room.players.get(s.target);
  if(now>=s.thinkAt||s.target&&(!prior?.alive||prior.lifeId!==s.recognizedLife)){
   s.thinkAt=now+160+(p.seat||0)*3;
   const candidates=[...room.players.values()].filter(e=>e.alive&&e.team!==p.team&&now>=(e.protectionUntil||0));
   const visible=recognizeOpponents(room,p,now<(p.flashBlindUntil||0)?[]:
     candidates.filter(e=>this.perception.observe(p,e,{publish:false})));
   for(const seen of visible)this.perception.observe(p,seen);
   const {target,changed,transfer}=focusVisible(s,p,visible,now,skill,getWeapon(p.weapon));
   if(transfer)this.stats.viewTransfers=(this.stats.viewTransfers||0)+1;
   if(changed){
    beginAimDuel(room,p,target);
    const habit=recordedDuelStyle(s,getWeapon(p.weapon),distance(p,target),target.y-p.y)?.crouch;
    s.crouchOnStop=Number.isFinite(habit)&&Math.random()<habit;
   }
   s.target=target?.id??null;
  }
  const enemy=room.players.get(s.target),visible=enemy?.alive&&enemy.team!==p.team&&enemy.lifeId===s.recognizedLife&&now>=(p.flashBlindUntil||0)&&now>=(enemy.protectionUntil||0)&&this.perception.observe(p,enemy,{publish:false}),aimPoint=visible?visibleAimPoint(room,p,enemy):null;
  const report=this.perception.attention(p),engaging=!!aimPoint;
  if(!engaging&&!s.jumpControl){const breaking=this.prepareJumpBreakable(p,s,input,dt);if(breaking)return breaking;}
  p.botAI.site=order.site;p.botAI.lane=order.lane;
  const entryScale=!saving&&!engaging&&!objectiveNow&&!s.jumpControl&&!s.utility&&!p.ladderId&&p.grounded&&
    p.team==='T'?room.botUtilityTimeline.entrySpeed(p,distance(p,goal)):1;
  const entryHeld=entryScale===0;
  const mayPeek=!saving&&!objectiveNow&&!entryHeld&&!s.utility&&!s.jumpControl&&!p.ladderId&&
    (engaging||nearbyReport||s.index>=s.path.length-1&&s.path.length>0);
  if(!mayPeek)p.botAI.peek=null;
  let move=!entryHeld&&(s.jumpControl||!engaging&&(!s.utility||s.utility.phase==='survey')&&!p.botAI.peek)?this.movement(p,s,dt):null;
  if(entryScale>0&&entryScale<1&&move&&!move.jump&&!move.knife&&!move.scriptedJump&&!move.queue){
   move={...move,forward:move.forward*entryScale,right:(move.right||0)*entryScale};
  }
  if(move&&order.buddyId&&!liveReport&&!objectiveNow){
   move=pacePartner(p,move,room.players.get(order.buddyId),this.rhythm.profile?.spacing?.[p.team]);
  }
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
   const clearPassage=room.mode==='defuse'&&now<s.patrolAt&&now>(room.round.liveStartedAt||0)+12000&&
     room.bomb.state!=='planted'&&s.clearedPost!==order.revision&&!s.utility&&
     blockingPost(p,order,room.players.values(),this.states);
   if(clearPassage){s.clearedPost=order.revision;this.stats.postYields=(this.stats.postYields||0)+1;}
   if(now>=s.patrolAt||clearPassage){s.patrolAt=now+4500+(p.seat||0)*250;const options=[...this.graph.nodes.values()].filter(n=>distance(p,n)>6&&distance(p,n)<16&&Math.abs(n.y-p.y)<1.5&&this.world.clearSight(eyePosition(p),{...n,y:n.y+1.25}));s.watch=options[(room.round.number+(p.seat||0)+Math.floor(now/5000))%Math.max(1,options.length)];
    if(room.mode==='deathmatch')this.director.patrol(p,order);
    else if(order.role==='anchor'&&now>(room.round.liveStartedAt||0)+12000){const guards=this.graph.guards(order.site,room.round.number+Math.floor(now/16000),3),next=guards.find(n=>distance(p,n)>2&&distance(p,n)<8&&!nearGuard(p,n,room.players.values())&&this.graph.route(p,n));if(next){order.goal=point(next);order.revision++;}}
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
  if(aimPoint){
   desired=trackVisibleAim(s,p,eyePosition(p),aimPoint,now,dt,skill);
   if(now>=s.orientAt)desired=botCameraGoal(desired,getWeapon(p.weapon),p,skill,now,room.classicFeel);
  }
  const turn=s.filmStyle?.turn?.[2],yawLimit=engaging&&turn?Math.max(1.3,turn*Math.PI/180):BOT_AIM.maxYawSpeed;
  const aim=move?.scriptedJump?smoothBotAim(p,desired,dt):followBotView(p,desired,dt,yawLimit);input.yaw=aim.yaw;input.pitch=aim.pitch;
  if(move)Object.assign(input,relativeMovement(move,input.yaw));
  s.alignedFor=engaging&&aim.aligned?s.alignedFor+dt:0;
  const weapon=getWeapon(p.weapon),duelRange=engaging?distance(p,enemy):null,duelHeight=engaging?enemy.y-p.y:0;
  const recorded=recordedDuelStyle(s,weapon,duelRange,duelHeight);
  const settle=Math.max(.065,Math.min(.23,(recorded?.settle?.[1]??(1000*BOT_AIM.settleSeconds))/1000));
  if(engaging&&!move?.scriptedJump){input.crouch=false;input.fire=now>=s.reactionAt&&s.alignedFor>=settle&&replayTrigger(this.replayPolicy,s,weapon,s.target,now,Math.random,duelRange,duelHeight);if(weapon.zoomFovs.length>1)input.zoomLevel=1;if(weapon.slot===3)input.forward=1;}
  if(engaging&&!move?.scriptedJump)combatMovement(room,p,enemy,input,s.burst,Math.max(.18,Math.min(1.1,recorded?.moving?.[1]??.7)));
  if(engaging&&(film?.pose?.crouch===1||s.filmStyle&&s.crouchOnStop)&&p.grounded&&!move?.scriptedJump&&!input.forward&&!input.right)input.crouch=true;

  p.botAI.utility=s.utility;
  if(mayPeek&&!move?.knife&&!move?.jump&&!move?.scriptedJump){
   botPeek(room,p,input,aimPoint||s.watchLane||heard||s.watch&&{...s.watch,y:s.watch.y+1.25},engaging);
  }
  if(engaging&&weapon.slot<=2&&!move?.scriptedJump){
   if(!p.botAI.peek&&now>=s.orientAt&&stopInput(p,input,dt))this.stats.brakingFrames=(this.stats.brakingFrames||0)+1;
   if(input.fire&&!shotFacesVisiblePoint(p,effectiveView(input,weapon,p,now,room.classicFeel),aimPoint,weapon.zoomStyle==='scope'))input.fire=false;
  }
  const ammo=p.inventory[p.weapon];if(ammo&&weapon.slot<3&&ammo.ammo<3&&(!engaging||!ammo.ammo))input.reload=true;
  const assigned=retaking&&this.retake.defuser===p.id;
  // A floor above the objective can be within the radius. Only enter
  // interaction when the room would actually accept that input.
  const intent=!saving&&(p.hasBomb||assigned)?room.bombIntent(p,{interact:true}):null;
  const plant=intent==='plant',defuse=assigned&&intent==='defuse';
  if(assigned&&!defuse&&!move&&!engaging&&distance(p,room.bomb)<6&&Math.abs(p.y-room.bomb.y)<.8&&this.world.clearSight(eyePosition(p),{...room.bomb,y:room.bomb.y+.3})){
   const heading=lookAt(eyePosition(p),room.bomb).yaw-input.yaw;input.forward=Math.cos(heading);input.right=-Math.sin(heading);
  }
  if(room.mode==='defuse'&&room.round.phase==='live'&&(plant||defuse)&&(!engaging||room.bomb.actorId===p.id||(defuse?room.bomb.explodesAt-now<((p.defuseKit?room.rules.defuseKitSeconds:room.rules.defuseSeconds)+1)*1000:room.round.phaseEndsAt-now<6000))){
   input.forward=input.right=0;input.fire=input.fire2=input.jump=false;input.interact=true;input.crouch=true;return input;
  }
  if(p.team==='T'&&move&&!engaging&&!objectiveNow&&!move.jump&&!move.scriptedJump&&!move.knife&&!p.ladderId&&
    this.director.strategy?.tempo==='contact'&&!report&&room.round.phaseEndsAt-now>24000&&
    distance(p,goal)<11&&room.bomb.state!=='planted')input.walk=true;
  p.botAI.role=order.role;p.botAI.site=order.site;p.botAI.lane=order.lane;p.botAI.action=p.botAI.peek?'peek-'+p.botAI.peek.phase:engaging?'engage':heard?'check-'+p.botAI.heardKind:order.state;p.botAI.engaging=engaging;p.botAI.path=s.path.slice(s.index);p.botAI.goal=goal;p.botAI.aimPoint=aimPoint||heard||report?.point;p.botAI.wantMove=Math.hypot(input.forward,input.right)>.15;
  if(move?.scriptedJump||move?.queue){
   if(s.utility?.phase==='survey'){s.utility=null;this.releaseThrower(p);}
   return input;
  }
  return this.supply.pace(p,this.utility(p,s,input,order,report,engaging,dt));
 }
}
