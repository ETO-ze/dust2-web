import {rankRelease} from './squad-policy.js';
import {readFileSync} from 'node:fs';

const flat = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const near = (a,b,r,h=3) => Math.abs(a.y-b.y)<=h && flat(a,b)<=r;
const bucket = n => n>=2?'2+':String(n);
const family = w => ['molotov','incgrenade'].includes(w)?'fire':w;
let contexts;

// The recording identity also protects multi-level maps with different transforms.
export function mapUtilityExamples(room){
  const id=room.privateMap?.identity;
  if(!id)return null;
  if(contexts===undefined){
    try{contexts=JSON.parse(readFileSync(new URL('./data/utility-context.json',import.meta.url),'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;contexts=null;}
  }
  const map=contexts?.version===1&&contexts.maps[id.mapId];
  return map?.source===id.sourceSha256&&map.nav===id.navigationSha256?map.groups:null;
}

// Positive releases and matched opportunities to hold are fitted offline.
// Small or unmatched buckets revert to the live decision with no score adjustment.
export function exampleAdjustment(group,features){
  if(!(group?.nThrow>=6&&group.nHold>=6))return 0;
  let sum=0;
  for(const [name,value] of Object.entries(features)){
    const counts=group.features?.[name]?.[value];
    if(!counts||counts[0]+counts[1]<3)continue;
    const bins=name==='planted'?2:3;
    const onThrow=(counts[0]+1)/(group.nThrow+bins),onHold=(counts[1]+1)/(group.nHold+bins);
    sum+=Math.max(-.45,Math.min(.45,Math.log(onThrow/onHold)));
  }
  return Math.max(-.30,Math.min(.30,.4*sum));
}

export function utilitySituation(room,p,order,report,activePlans=[]){
  const now=room.clock(),bomb=room.bomb||{},planted=bomb.state==='planted';
  const friends=[...room.players.values()].filter(q=>q.id!==p.id&&q.team===p.team&&q.alive);
  // A report is an expiring observation or a team call, including its uncertainty.
  const reports=Array.isArray(report)?report:[report];
  const contacts=reports.filter(r=>r?.point&&now<(r.expiresAt??-Infinity)&&r.confidence>=.18);
  const effects=[];
  for(const item of room.botUtilityTimeline?.items?.values()||[]){
    if(item.team!==p.team||item.expiresAt<=now)continue;
    const point=item.effectAt!=null?item.origin:item.predictedOrigin;
    if(point)effects.push({weapon:item.weapon,point});
  }
  const visibleArea=area=>area.team===p.team||near(p,area,22,5)&&
    room.grenades?.clearSight?.({...p,y:p.y+(p.crouch?.95:1.62)},{...area,y:area.y+.3});
  for(const area of room.grenades?.smokes||[])if(visibleArea(area))effects.push({weapon:'smokegrenade',point:area});
  for(const fire of room.grenades?.fires||[]){
    if(!visibleArea(fire))continue;
    for(const cell of fire.cells||[])effects.push({weapon:'molotov',point:cell});
  }
  for(const plan of activePlans)effects.push({weapon:plan.weapon,point:plan.target});
  return {friends,contacts,effects,planted,attack:planted?p.team==='CT':p.team==='T',
    critical:order.role==='defuser'||planted&&bomb.explodesAt-now<13500||bomb.state==='dropped'&&p.team==='T'&&near(p,bomb,6),
    site:order.site,groups:mapUtilityExamples(room)};
}

function approaching(q,target){
  const dx=target.x-q.x,dz=target.z-q.z,len=Math.max(.01,Math.hypot(dx,dz));
  if(((q.vx||0)*dx+(q.vz||0)*dz)/len>.38)return true;
  // A stopped player can be holding the entry for a flash; count one looking into it.
  return len<9&&(-Math.sin(q.yaw||0)*dx-Math.cos(q.yaw||0)*dz)/len>.5;
}

// A teammate already moving with a warning can turn and strafe past the
// thrower. Require a live response and a previous benefit. Retreating players,
// new arrivals and human-controlled pawns do not count as a response.
function responding(q,target,ctx){
  if(!ctx.turningAway?.includes(q.id)||!q.bot||q.controllerId||q.controlledBy)return false;
  const speed=Math.hypot(q.vx||0,q.vz||0);
  if(speed<.5)return true;
  if(!ctx.responding?.has(q.id)||q.botAI?.action!=='avoid-team-flash')return false;
  const closing=(q.vx||0)*(target.x-q.x)+(q.vz||0)*(target.z-q.z);
  return closing>=-.35*speed*flat(q,target);
}

export function utilityPurpose(p,weapon,target,ctx){
  if(ctx.critical||!target)return null;
  const kind=family(weapon),d=flat(p,target);
  if(ctx.effects.some(e=>family(e.weapon)===kind&&near(e.point,target,kind==='smokegrenade'?6:4,3)))return null;
  const nearby=ctx.friends.filter(q=>near(q,p,12));
  const forward=ctx.friends.filter(q=>near(q,target,18,4)&&flat(q,target)+2<=d);
  const followers=ctx.friends.filter(q=>near(q,target,18,4)&&flat(q,target)<=d+3&&
    (approaching(q,target)||kind==='flashbang'&&responding(q,target,ctx)));
  const local=ctx.contacts.filter(r=>near(r.point,target,Math.min(9,5+(r.uncertainty||0)),3));
  const seen=local.filter(r=>r.kind==='visual'&&r.confidence>=.3);
  const sight=seen.length>0;
  const pressure=sight||local.some(r=>r.kind==='sound'&&r.confidence>=.28);
  const casualties=local.some(r=>r.kind==='casualty');
  const entry=followers.length>0&&(nearby.length>0||forward.length>0);
  const smoke=ctx.effects.some(e=>e.weapon==='smokegrenade'&&near(e.point,target,15,3));
  let reason,base;
  if(kind==='hegrenade'){
    if(!sight)return null;
    reason='confirmed-contact';base=6;
  }else if(kind==='fire'){
    if(!pressure||ctx.friends.some(q=>near(q,target,4,2)))return null;
    reason=ctx.attack?'clear-reported-angle':'deny-push';base=sight?5.8:4.5;
  }else if(kind==='flashbang'){
    if(!entry||!ctx.attack&&!pressure&&!casualties)return null;
    reason=smoke?'follow-squad-cover':ctx.attack?'support-entry':'support-teammate';base=smoke?6.6:5.2;
  }else if(kind==='smokegrenade'){
    if(ctx.attack){
      if(!entry||d<5)return null;
      reason=ctx.planted?'cover-retake':'cover-crossing';base=pressure?5.8:4.7;
    }else{
      if(!pressure&&!casualties)return null;
      const outnumbered=seen.length>nearby.length+1;
      reason=outnumbered?'delay-reinforced-push':nearby.length?'relieve-pressure':'isolate-anchor';
      base=outnumbered?6.8:nearby.length?5:6.3;
    }
  }else return null;
  const moving=ctx.friends.filter(q=>{
    if(!near(q,target,24,4))return false;
    const dx=target.x-q.x,dz=target.z-q.z;
    return (dx*(q.vx||0)+dz*(q.vz||0))/Math.max(.01,flat(q,target))>=1;
  });
  const features={near:bucket(nearby.length),ahead:bucket(forward.length),moving:bucket(moving.length),planted:ctx.planted?'1':'0'};
  const prior=exampleAdjustment(ctx.groups?.[p.team+'/'+weapon],features);
  const rhythm = rankRelease(ctx.models?.[kind],ctx.rhythm);
  return {reason,score:base+prior+rhythm,features,prior,rhythm,beneficiaries:followers.map(q=>q.id)};
}
