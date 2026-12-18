import {routeLength} from './private-map-navigation.js';

function rehearsal(map,policy){
  const row=policy?.maps?.[map?.mapId];
  if(!map?.mapSignature||policy?.version!==1||row?.signature!==map.mapSignature||
    !Number.isInteger(row.attempts)||row.attempts<4||!Array.isArray(row.failed))return null;
  return row;
}
export function practiceFailures(map,policy){
  const row=rehearsal(map,policy);
  if(!row)return new Set();
  return new Set(row.failed.filter(key=>typeof key==='string'&&/^\d+>\d+$/.test(key)));
}

export function takeoffHints(map,policy,plans){
  const row=rehearsal(map,policy),hints=new Map();
  if(!row?.takeoff)return hints;
  for(const [key,hint] of Object.entries(row.takeoff)){
    const {at,turn=0}=hint||{};
    const plan=plans.get(key);
    if(!plan?.mode?.startsWith('jump')||plan.link||row.failed.includes(key)||
       !Number.isFinite(at)||at<=0||at>8||!Number.isFinite(turn)||Math.abs(turn)>.58)continue;
    hints.set(key,{at,turn});
  }
  return hints;
}

// A failed rehearsal is a preference, never a map edit. A mandatory link
// remains usable and time-critical objectives tolerate only short detours.
export function detourAroundFailures(graph,path,failed,urgent=false){
  if(!failed?.size||!path?.length)return path;
  const blocked=(a,b)=>failed.has(a.id+'>'+b.id);
  if(!path.some((node,i)=>i&&blocked(path[i-1],node)))return path;
  const trial=Object.assign(Object.create(graph),{
    edgeAllowed:(a,b)=>!blocked(a,b)&&graph.edgeAllowed(a,b)
  });
  const candidate=trial.route(path[0].id,path.at(-1).id);
  if(!candidate?.length)return path;
  const length=routeLength(path);
  return routeLength(candidate)<=length+(urgent?Math.min(4,length*.22):Math.min(28,length*.75+8))?candidate:path;
}
