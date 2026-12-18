import {readFileSync} from 'node:fs';
import {eyePosition} from '../shared/aim.js';
import {retakeGate} from './private-map-navigation.js';

const flat=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const cell=(v)=>Math.floor(v/5);
const key=(team,site,x,z)=>team+'/'+site+'/'+x+'/'+z;
const indexByMap=new WeakMap();
let pack;
function catalogue(){
 if(pack!==undefined)return pack;
 try{pack=JSON.parse(readFileSync(new URL('./data/route-effects.json',import.meta.url),'utf8'));}
 catch(err){if(err.code!=='ENOENT')throw err;pack=null;}
 return pack;
}

export function indexEffects(map,library=catalogue()){
 const entry=library?.maps?.[map?.mapId];
 if(!map?.mapSignature||entry?.signature!==map.mapSignature||library?.version!==1||!Array.isArray(entry.rows))return null;
 const result=new Map();
 for(const row of entry.rows){
  if(!Array.isArray(row)||row.length!==8)continue;
  const [team,site,from,to,weapon,yaw,pitch,throwStrength]=row;
  const stand=map.graph.nodes.get(from),target=map.graph.nodes.get(to);
  if(!stand||!target||!map.graph.standAllowed(stand)||!map.graph.standAllowed(target)||
     !['T','CT'].includes(team)||!['A','B'].includes(site)||!['smokegrenade','flashbang'].includes(weapon)||
     !Number.isFinite(yaw)||!Number.isFinite(pitch)||Math.abs(pitch)>1.48||Math.abs(yaw)>3.142||
     ![1,.5].includes(throwStrength))continue;
  const k=key(team,site,cell(stand.x),cell(stand.z));
  if(!result.has(k))result.set(k,[]);
  result.get(k).push({id:'sim-'+team+site+'-'+weapon+'-'+from+'-'+to,simulated:true,weapon,stand,target,yaw,pitch,throwStrength});
 }
 return result;
}

export function routeEffects(map){
 if(!map?.mapSignature)return null;
 if(!indexByMap.has(map))indexByMap.set(map,indexEffects(map));
 return indexByMap.get(map);
}

// A simulation is a local candidate. It is not evidence that a teammate
// needs support. No instructions are issued from the recording clock.
export function nearbyEffects(index,p,site,path,world){
 if(!index||!path?.length)return [];
 const options=[],origin=eyePosition(p),cx=cell(p.x),cz=cell(p.z);
 const lookAhead=path.slice(0,8);
 for(let x=cx-1;x<=cx+1;x++)for(let z=cz-1;z<=cz+1;z++){
  for(const item of index.get(key(p.team,site,x,z))||[]){
   const {stand,target,weapon}=item;
   if(!p.inventory[weapon]?.ammo||Math.abs(stand.y-p.y)>.42)continue;
   const gap=flat(stand,p);
   if(gap>3.8||gap>.6&&!lookAhead.some(n=>n.id===stand.id))continue;
   if(gap>1&&((p.vx||0)*(stand.x-p.x)+(p.vz||0)*(stand.z-p.z))<-gap)continue;
   if(flat(p,target)<8||!world.clearSight(origin,{x:stand.x,y:stand.y+1.3,z:stand.z}))continue;
   options.push(item);
  }
 }
 return options.sort((a,b)=>flat(a.stand,p)-flat(b.stand,p)).slice(0,6);
}

// Locate the actual transition between a route and its objective. The
// compiled NAV nodes have no "approach" label. Multi-level routes can
// project onto the same overhead position, so keep the vertical check.
export function upcomingEntry(p,path,site){
 if(!site||!path?.length)return null;
 const gate=retakeGate(path,site);
 if(!gate||Math.abs(gate.y-p.y)>3||flat(gate,p)>22||flat(gate,p)<8)return null;
 return gate;
}

// Compare the likely arrival of the intended recipients at different
// eligible game effects. Rejecting stale intel remains utilityPurpose's job.
export function readiness(p,target,weapon,decision,ctx,stand){
 if(!decision.beneficiaries.length||!['smokegrenade','flashbang'].includes(weapon))return 0;
 let score=-.7;
 const lead=(stand?Math.min(.7,flat(stand,p)/4.7):0)+(weapon==='flashbang'?1.55:2);
 for(const q of ctx.friends){
  if(!decision.beneficiaries.includes(q.id))continue;
  const gap=flat(q,target);
  const toward=((q.vx||0)*(target.x-q.x)+(q.vz||0)*(target.z-q.z))/Math.max(.05,gap);
  const left=gap-Math.max(0,toward)*lead;
  const fit=1-Math.abs(left-(weapon==='flashbang'?7.5:3.5))*.16;
  score=Math.max(score,Math.min(1,fit));
 }
 return score;
}
