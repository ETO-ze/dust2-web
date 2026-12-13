import {BOT_LINEUPS} from './bot-lineups.js';
import {nearbyDemoThrows,demoSupportWindow} from './demo-plays.js';
import {createThrowProbe,usefulThrow,teammateRisk} from './bot-trajectory.js';
import {smoothBotAim,angleDifference} from './bot-aim.js';
import {getWeapon} from '../shared/weapons.js';
import {utilitySituation,utilityPurpose} from './utility-context.js';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function combatSlot(p){return [1,2,3].find(slot=>Object.keys(p.inventory).some(id=>getWeapon(id).slot===slot&&(slot===3||p.inventory[id].ammo+p.inventory[id].reserve>0)))||3;}
export function carrierCanSupport(room,p){
 if(!p.hasBomb)return true;
 if(room.round.phaseEndsAt-room.clock()<35000||room.siteAt?.(p))return false;
 return [...room.players.values()].some(q=>q!==p&&q.alive&&q.team===p.team&&distance(q,p)<10&&Math.abs(q.y-p.y)<2&&
  Object.keys(q.inventory||{}).some(id=>getWeapon(id).slot<=2&&q.inventory[id].ammo>0));
}
export function utilityApproach(room,p,stand){
 const gap=distance(p,stand);if(gap>(p.hasBomb?7:14))return null;
 if(gap<.15)return [stand];
 const path=room.planPath(p,stand);if(!path.length||distance(path.at(-1),stand)>.5)return null;
 const length=path.reduce((sum,n,i)=>sum+distance(i?path[i-1]:p,n),0);
 return length<=Math.min(p.hasBomb?9:20,gap*1.6+2)?path:null;
}
function cancel(room,p,input,reason){
 const u=p.botAI.utility;if(u){room.botUtilityStats||={};room.botUtilityStats[reason]=(room.botUtilityStats[reason]||0)+1;if(!u.released)room.utilityClaims?.delete(u.key);
  const failures=p.botAI.utilityFailures||=new Map();failures.set(u.id,room.clock()+(['timeout','bad-trajectory','moved'].includes(reason)?120000:8000));
 }
 p.botAI.utility=null;p.botAI.utilityAfter=room.clock()+2500;p.botAI.goal=null;p.botAI.path=[];
 room.cancelGrenade(p,'bot-'+reason);input.cancelGrenade=true;input.slot=combatSlot(p);input.fire=false;input.fire2=false;
 return input;
}
function classicSituation(room,p){
 const ai=p.botAI,now=room.clock();
 const reports=[...(room.teamSightings?.[p.team]?.values()||[])].map(r=>({kind:'visual',point:r,expiresAt:r.at+2400,confidence:1,uncertainty:.3}));
 if(ai.lastKnown)reports.push({kind:'visual',point:ai.lastKnown,expiresAt:ai.lastSeenAt+2200,confidence:.85,uncertainty:.3});
 if(ai.heardPoint&&now>=ai.heardReadyAt)reports.push({kind:'sound',point:ai.heardPoint,expiresAt:ai.heardUntil,confidence:ai.heardConfidence,uncertainty:ai.heardUncertainty});
 const plans=[...room.players.values()].filter(q=>q!==p&&q.alive&&q.team===p.team&&!q.controllerId&&!q.controlledBy).map(q=>q.botAI?.utility).filter(u=>u&&!u.released);
 return utilitySituation(room,p,ai,reports,plans);
}
function choose(room,p){
 const ai=p.botAI,now=room.clock();room.utilityClaims||=new Map();
 if(['contact','probe'].includes(ai.phase)||room.attackPlan?.tempo==='fake'&&ai.site==='B'&&now<room.attackPlan.fakeUntil)return null;
 if(room.bomb?.state==='planted'||room.round.phaseEndsAt-now<12000)return null;
 const authored=BOT_LINEUPS.filter(s=>s.team===p.team&&(s.site==='*'||s.site===ai.site)&&(p.team==='CT'?s.lane===ai.role:s.lane===ai.lane||ai.lane==='short'&&s.lane==='mid'));
 const choices=[...nearbyDemoThrows(room,p,ai.site,p.hasBomb?4:9),...authored].filter(s=>p.inventory[s.weapon]?.ammo&&distance(p,s.stand)<(p.hasBomb?7:14)&&!room.utilityClaims.has(p.team+':'+s.id)&&(ai.utilityFailures?.get(s.id)||0)<=now);
 // Cover sightlines first, clear a close angle with fire, flash just before
 // entry. Claims distribute different throws among the available teammates.
 const order={smokegrenade:0,molotov:1,incgrenade:1,flashbang:2,hegrenade:3};choices.sort((a,b)=>order[a.weapon]-order[b.weapon]||Number(b.player===p.challengeProfile?.id&&!!b.player)-Number(a.player===p.challengeProfile?.id&&!!a.player)||distance(p,a.stand)-distance(p,b.stand));
 const context=p.challengeProfile&&classicSituation(room,p);
 const purposes=new Map();
 if(context){
  for(const candidate of choices){
   const decision=utilityPurpose(p,candidate.weapon,candidate.target,context);
   if(decision)purposes.set(candidate,decision);
  }
  choices.sort((a,b)=>(purposes.get(b)?.score??-Infinity)-(purposes.get(a)?.score??-Infinity));
 }
 const support=!context&&demoSupportWindow(room,p,ai.site);
 const follows=s=>Boolean(support&&s.weapon==='flashbang'&&distance(s.target,support.origin)<20);
 if(support)choices.sort((a,b)=>Number(follows(b))-Number(follows(a)));
 for(const s of choices){
  if(context&&!purposes.has(s))continue;
  if(!context&&s.weapon==='hegrenade'&&(!ai.lastKnown||now-ai.lastSeenAt>3000||distance(ai.lastKnown,s.target)>5))continue;
  if(s.weapon==='smokegrenade'&&room.grenades.smokes.some(c=>distance(c,s.target)<5))continue;
  if(s.weapon!=='flashbang'&&teammateRisk(room.grenades,p,s.expected,[...room.players.values()],s.weapon))continue;
  const path=utilityApproach(room,p,s.stand);if(!path)continue;
  const key=p.team+':'+s.id;room.utilityClaims.set(key,p.id);return {...s,key,purpose:purposes.get(s)?.reason,flashAt:follows(s)?support.due:null,expiresAt:now+10000,phase:'approach',plannedAt:now};
 }
 return null;
}
export function botUtility(room,p,input,dt){
 const ai=p.botAI,now=room.clock();
 const interrupted=room.mode!=='defuse'||room.round.phase!=='live'||ai.role==='save'||ai.engaging||input.interact||p.objectiveLocked||now<(p.flashBlindUntil||0)||now-(ai.hurtAt||-Infinity)<1000||!carrierCanSupport(room,p);
 if(interrupted)return ai.utility?cancel(room,p,input,'interrupted'):input;
 const safeDelay=['hard','vitality'].includes(room.botDifficulty)?900:room.botDifficulty==='easy'?1800:1200;
 if(!ai.utility&&now>=(ai.utilityAfter||0)&&now>=(ai.escapeUntil||0)&&now-(ai.lastSeenAt||0)>safeDelay){
  ai.utilityAfter=now+1500+(p.seat||0)*75;ai.utility=choose(room,p);ai.utilityFollowupUntil=0;
  if(ai.utility){ai.goal=ai.utility.stand;ai.path=room.planPath(p,ai.goal);}
 }
 const u=ai.utility;if(!u)return input;
 ai.action='utility-'+u.phase;
 if(!p.inventory[u.weapon]?.ammo){
  const followup=room.attackPlan?.coordinated&&p.team==='T'&&room.bomb?.state!=='planted'&&p.inventory.flashbang?.ammo;
  ai.utility=null;ai.utilityAfter=now+(followup?350:10000);ai.utilityFollowupUntil=followup?now+1200:0;ai.goal=null;ai.path=[];input.slot=combatSlot(p);return input;
 }
 if(now>u.expiresAt)return cancel(room,p,input,'timeout');
 if(u.purpose&&!u.released&&(now>=(u.checkAt||0)||u.phase==='prime')){
  if(!utilityPurpose(p,u.weapon,u.target,classicSituation(room,p)))return cancel(room,p,input,'changed-situation');
  u.checkAt=now+180;
 }
 const gap=distance(p,u.stand);
 if(u.phase==='approach'&&gap>.10){
  // Keep route navigation around walls; the last metre uses a slow position
  // controller, not a teleport, so the authored stand point is actually reached.
  if(gap<1.2){const dx=u.stand.x-p.x,dz=u.stand.z-p.z,k=Math.min(1,gap*2)/Math.max(.01,gap);input.forward=(-Math.sin(input.yaw)*dx-Math.cos(input.yaw)*dz)*k;input.right=(Math.cos(input.yaw)*dx-Math.sin(input.yaw)*dz)*k;input.walk=true;}
  input.fire=false;input.reload=false;return input;
 }
 input.forward=input.right=0;input.jump=input.crouch=input.reload=false;
 const aim=smoothBotAim({yaw:p.yaw,pitch:p.pitch},u,dt);input.yaw=aim.yaw;input.pitch=aim.pitch;
 input.slot=4;input.utilityId=u.weapon;input.fire=input.fire2=false;
 const still=!p.crouch&&p.grounded&&Math.hypot(p.vx||0,p.vy||0,p.vz||0)<.08;
 if(!still){if(u.phase==='prime')return cancel(room,p,input,'moved');u.stillAt=0;return input;}
 u.stillAt||=now;
 if(u.phase==='approach'&&now-u.stillAt>150){
  u.phase='validate';u.origin={x:p.x,y:p.y,z:p.z};u.probe=createThrowProbe(room.grenades,p,u.weapon,u);u.startedAt=now;
 }
 if(u.origin&&(distance(p,u.origin)>.12||Math.abs(p.y-u.origin.y)>.12))return cancel(room,p,input,'moved');
 if(u.phase==='validate'){
  // At most four probe ticks per ROOM tick, shared across all bot planners.
  if(room.botProbeAt!==now){room.botProbeAt=now;const result=u.probe.step(4);if(result){
   if(!usefulThrow(result,u,room.grenades))return cancel(room,p,input,'bad-trajectory');
   u.result=result;u.phase='ready';u.probe=null;
  }}
  return input;
 }
 const aligned=Math.hypot(angleDifference(u.yaw,aim.yaw),u.pitch-aim.pitch)<.003;
 u.alignedSince=aligned?(u.alignedSince||now):0;
 if(u.phase==='ready'){
  if(!aligned||now-u.alignedSince<180||now<p.nextShotAt)return input;
  // Let the squad's released smoke BLOOM before the entry flash is primed.
  // Failed/missing smoke effects expire; ordinary throw validation still applies.
  if(room.botUtilityTimeline?.canPrime(p,u.weapon)===false)return input;
  if(u.flashAt!=null){
   const predicted=now+350+u.result.seconds*1000;
   if(predicted>u.flashAt+2000)return cancel(room,p,input,'missed-support');
   if(predicted<u.flashAt)return input;
  }
  const teammates=[...room.players.values()].filter(q=>u.weapon!=='flashbang'||q!==p);
  if(teammateRisk(room.grenades,p,u.result,teammates,u.weapon)){
   u.teamWaitAt||=now;if(now-u.teamWaitAt<1200)return input;return cancel(room,p,input,'team-risk');
  }
  u.phase='prime';u.primedAt=now;
 }
 if(u.phase==='prime'){
  const chord=u.throwMode==='lob',under=u.throwMode==='drop';input.fire=!under;input.fire2=under||chord;
  if(!aligned)return cancel(room,p,input,'aim-drift');
  if(p.grenadeState&&now-u.primedAt>=350&&now>=p.grenadeState.readyAt){
   if(teammateRisk(room.grenades,p,u.result,[...room.players.values()].filter(q=>u.weapon!=='flashbang'||q!==p),u.weapon))return cancel(room,p,input,'team-risk');
   input.fire=input.fire2=false;u.released=true;u.releasedAt=now;u.phase='released';
   if(u.weapon==='flashbang'){room.botFlashes=(room.botFlashes||[]).filter(f=>f.until>now);room.botFlashes.push({team:p.team,lane:ai.lane,stand:u.stand,target:u.target,until:now+(u.expected?.seconds||1.5)*1000+300});}
   room.botUtilityStats||={};room.botUtilityStats.validated=(room.botUtilityStats.validated||0)+1;
   room.emit('bot_utility_validated',{playerId:p.id,lineup:u.id,target:u.target,predicted:u.result.point,angleError:Math.hypot(angleDifference(u.yaw,aim.yaw),u.pitch-aim.pitch)});
  }
 }
 return input;
}
