import {getWeapon} from '../shared/weapons.js';
import {EQUIPMENT,equipmentPrice} from '../shared/equipment.js';
import {MAP} from '../shared/map-data.js';
import {attackRoles} from './squad-routing.js';
import {challengeUtilityOrder} from './bot-challenge.js';
import evidence from './data/match-economy.json' with {type:'json'};

export const BUY_LABELS=Object.freeze({pistol:'手枪局',full:'全起',force:'强起',half:'半起',eco:'ECO'});
const primary=p=>Object.keys(p.inventory||{}).find(id=>getWeapon(id).slot===1);
export const fullTarget=team=>team==='T'?4500:4800;
const retainedValue=p=>(primary(p)?Math.min(2900,getWeapon(primary(p)).price):0)+(p.armor>=80?650:0)+(p.helmet?350:0);
export const lossIncome=(room,team)=>1400+500*Math.min(4,Math.max(0,room.lossLevels?.[room.teamForSide(team)]??1));
export function lastInvestmentRound(room,team){
  const played=room.match.roundsPlayed||0,opponent=team==='T'?'CT':'T';
  return room.scores[opponent]>=(room.match.winTarget||13)-1||(played<24?(played+1)%12===0:(played-24+1)%3===0);
}
export function planTeamBuy(room,team){
  const players=[...room.players.values()].filter(p=>p.team===team),target=fullTarget(team),income=lossIncome(room,team);
  const affordable=players.filter(p=>p.money+retainedValue(p)>=target).length;
  const armed=players.filter(p=>primary(p)).length;
  const reserves=players.map(p=>Math.max(0,target-retainedValue(p)-income));
  const nextBudgets=players.map((p,i)=>Math.max(0,Math.min(p.money*.55,p.money-reserves[i],1400)));
  const teamSize=players.length;
  const cash=players.reduce((sum,p)=>sum+p.money,0)/Math.max(teamSize,1);
  const bracket=[1550,2400,3300,4200].filter(amount=>cash>=amount).length;
  const saved=players.filter(p=>retainedValue(p)>=2150).length;
  const nextFull=players.filter(p=>p.money+retainedValue(p)+income>=target).length>=Math.ceil(teamSize*.8);
  const counts=evidence.buy[[team,bracket,Math.min(saved,2),Number(nextFull)].join('/')]||[0,0];
  const samples=counts[0]+counts[1];
  const proForce=teamSize===5&&samples>=8&&(counts[1]+1)/(samples+2)>=.65;
  const hasBuy=affordable>=Math.ceil(teamSize*.8);
  const canEquip=players.filter(p=>primary(p)||p.money>=(team==='CT'?1900:1700)).length>=Math.ceil(teamSize*.8);
  const previous=room.teamBuys?.[team];
  const rebuilding=previous?.round===room.round.number-1&&['eco','force'].includes(previous.kind);
  const protectNext=nextFull&&armed===0&&(rebuilding||income>=2900&&cash<3600);
  let kind,reason;
  if(hasBuy){kind='full';reason='full-loadout';}
  else if(lastInvestmentRound(room,team)){kind='force';reason='last-investment';}
  else if(armed>=Math.ceil(teamSize*.6)){kind='force';reason='retained-primaries';}
  else if(proForce&&canEquip&&!protectNext){kind='force';reason='similar-pro-buys';}
  else{kind=nextBudgets.reduce((a,b)=>a+b,0)/Math.max(1,teamSize)>=350?'half':'eco';reason='protect-next-buy';}
  if(room.match.period!=='overtime'&&[1,13].includes(room.round.number)){kind='pistol';reason='pistol-round';}
  const budgets=Object.fromEntries(players.map((p,i)=>[p.id,Math.floor(['full','force','pistol'].includes(kind)?p.money:kind==='half'?nextBudgets[i]:Math.min(200,nextBudgets[i]))]));
  return {kind,label:BUY_LABELS[kind],round:room.round.number,income,budgets,reason};
}
export function buyForTeam(room){
  if(room.mode!=='defuse'){room.teamBuys={};return;}
  room.teamBuys??={};
  for(const team of ['CT','T']){
    const plan=planTeamBuy(room,team);room.teamBuys[team]=plan;
    const bots=[...room.players.values()].filter(p=>p.bot&&!p.controllerId&&!p.controlledBy&&p.team===team).sort((a,b)=>a.seat-b.seat);
    const existingSniper=[...room.players.values()].some(p=>p.team===team&&primary(p)&&getWeapon(primary(p)).zoomStyle==='scope');const sniper=existingSniper?null:bots.find(p=>p.challengeProfile?.role==='sniper')||[...bots].sort((a,b)=>b.money-a.money||b.seat-a.seat)[0];
    // A seat number is not a role. A human carrier or a short roster
    // changes which NPC will be in position to provide the opening support.
    const roles=team==='T'?attackRoles(bots):null;
    const escort=roles&&bots.find(p=>roles.get(p.id)==='trade');
    const specialist=roles&&bots.find(p=>roles.get(p.id)==='utility');
    // A lone support kit travels with the entry pair instead of the
    // detached group. With a full team buy the specialist handles extras.
    const helper=roles?(['pistol','eco'].includes(plan.kind)?escort:specialist)||
      escort||specialist||bots.find(p=>!p.hasBomb):bots[1];
    for(const p of bots)p.botAI.support=p===helper;
    // Gather the other players’ actual purchases before reserving the last
    // slot for a pass. A support player can be earlier in seat order.
    const buyers=team==='T'&&plan.kind==='full'&&helper?[...bots.filter(p=>p!==helper),helper]:bots;
    for(const p of buyers){
      const floor=p.money-plan.budgets[p.id];p.botAI.buyPlan=plan.kind;
      const buy=id=>{
        const price=EQUIPMENT[id]?equipmentPrice(id,p):getWeapon(id).price;
        return p.money-price>=floor&&room.buy(p.id,id).ok;
      };
      if(plan.kind==='pistol'){
        if(p===helper){if(team==='CT')buy('defusekit');else buy('smokegrenade');buy('flashbang');}else buy('armor');
      }else if(plan.kind==='eco'){
        if(p===helper)buy('flashbang');
      }else{
        if(plan.kind==='full'&&p===sniper&&p.money-floor>=6050)buy('awp');
        if(!primary(p)){
          const allowance=p.money-floor-(p.armor>=80?0:650)-(plan.kind==='full'?500:0);
          const choices=plan.kind==='half'?(team==='T'?['tec9','p250']:['fiveseven','p250']):team==='T'?['ak47','galilar','mac10','tec9','p250']:['m4a1','mp9','fiveseven','p250'];
          if(!primary(p))for(const id of choices)if(getWeapon(id).price<=allowance&&buy(id))break;
        }
        if(p.armor<80)buy('armor');
        if(plan.kind==='full'||plan.kind==='force')buy('helmet');
        if(team==='CT'&&plan.kind!=='half'&&[...room.players.values()].filter(q=>q.team==='CT'&&q.defuseKit).length<2)buy('defusekit');
        for(const id of (p.challengeProfile?challengeUtilityOrder(room,p):['smokegrenade','flashbang',team==='T'?'molotov':'incgrenade','hegrenade'])){
          if(id==='hegrenade'&&p===helper&&plan.kind==='full'&&room.privateBots?.supply?.opening(p))continue;
          buy(id);
        }
      }
      room.selectSlot(p,primary(p)?1:2);p.input.slot=p.slot;
    }
  }
}
export function settleEconomy(room,winner,reason){
  room.lossLevels||={A:1,B:1};
  const objective=['exploded','defused'].includes(room.bomb.state),win=objective?3500:3250;
  for(const p of room.players.values()){
    const lost=p.team!==winner,timeout=lost&&p.team==='T'&&p.alive&&reason==='回合时间耗尽';
    const income=!lost?win:timeout?0:lossIncome(room,p.team)+(p.team==='T'&&room.bomb.plantedAt?800:0);
    p.money=Math.min(16000,p.money+income);p.roundIncome=income;
  }
  for(const [id,side]of Object.entries(room.teamSides))room.lossLevels[id]=Math.max(0,Math.min(4,room.lossLevels[id]+(side===winner?-1:1)));
}
const metres=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
function walkDistance(room,p,to){
  const graph=room.privateMap?.graph;
  if(!graph)return metres(p,to);
  const cache=room.saveDistances??=new Map();
  const key=[p.lifeId,p.id,...[p.x,p.y,p.z,to.x,to.y,to.z].map(v=>Math.floor(v/2))].join('/');
  if(cache.has(key))return cache.get(key);
  const path=graph.route(p,to);
  let d=Infinity;
  if(path?.length){
    d=metres(p,path[0])+metres(path.at(-1),to);
    for(let i=1;i<path.length;i++)d+=metres(path[i-1],path[i]);
  }
  if(cache.size>=2048)cache.clear();
  cache.set(key,d);return d;
}
export function saveGoal(room,p){
  const bomb=room.bomb,ct=p.team==='CT',now=room.clock(),gun=primary(p);
  if(room.mode!=='defuse'||room.round.phase!=='live'||!p.alive||!gun||getWeapon(gun).price<1700||
    lastInvestmentRound(room,p.team)||bomb.actorId&&bomb.action||ct!==(bomb.state==='planted'))return null;
  const remaining=((ct?bomb.explodesAt:room.round.phaseEndsAt)-now)/1000;
  if(!Number.isFinite(remaining)||remaining<=0||remaining>(ct?40:28))return null;
  const living=[...room.players.values()].filter(q=>q.alive),allies=living.filter(q=>q.team===p.team);
  const opponents=living.length-allies.length;
  if(!opponents)return null;
  const map=room.privateMap?.meta||MAP,sites=Object.values(map.sites);
  let danger;
  if(ct){
    const teamNear=allies.some(q=>metres(q,bomb)<8&&walkDistance(room,q,bomb)/5+(q.defuseKit?room.rules.defuseKitSeconds:room.rules.defuseSeconds)+.35<remaining);
    if(teamNear)return null;
    const noTime=allies.every(q=>Math.max(0,walkDistance(room,q,bomb)-1.5)/6.35+(q.defuseKit?room.rules.defuseKitSeconds:room.rules.defuseSeconds)+.35>remaining);
    const unfavourable=allies.length<=2&&opponents-allies.length>=2&&remaining<=25&&walkDistance(room,p,bomb)>=16;
    if(!noTime&&!unfavourable)return null;
    danger=[bomb];
  }else{
    // T survivors receive no loss income on timeout. Saving must preserve enough
    // equipment to justify that cost, and a teammate with a viable plant takes priority.
    if(getWeapon(gun).price+(p.armor>=80?650:0)+(p.helmet?350:0)<=lossIncome(room,'T'))return null;
    const carrier=allies.find(q=>q.hasBomb);
    const dropped=bomb.state==='dropped';
    if(!carrier&&!dropped)return null;
    const from=carrier||bomb;
    const d=room.siteAt?.(from)?0:Math.min(...sites.map(site=>Math.max(0,walkDistance(room,from,site)-(site.radius||3))));
    const pickup=carrier?0:Math.min(...allies.map(q=>walkDistance(room,q,bomb)));
    const slack=remaining-(d+pickup)/5.5-room.rules.plantSeconds;
    if(slack>=0&&!(allies.length===1&&opponents>=3&&d+pickup>=16&&slack<4))return null;
    danger=sites;
  }
  const reports=room.privateBots?.perception?.eligibleReports?.(p)||[];
  const sightings=[...(room.teamSightings?.[p.team]?.values()||[]),...reports.map(r=>({...r.point,at:r.at}))].filter(s=>now-s.at<6000);
  const safe=q=>danger.every(t=>metres(q,t)>(ct?35:15))&&!sightings.some(s=>metres(q,s)<12);
  if(p.botAI.saveGoal&&safe(p.botAI.saveGoal))return p.botAI.saveGoal;
  const candidates=[...(map.spawns[p.team]||[]),...(map.spawns[ct?'T':'CT']||[])].filter(safe)
    .sort((a,b)=>metres(p,a)-metres(p,b));
  for(const q of candidates){
    if(!Number.isFinite(walkDistance(room,p,q)))continue;
    return p.botAI.saveGoal={x:q.x,y:q.y,z:q.z};
  }
  return null;
}
