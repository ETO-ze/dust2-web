import {routeLength} from './private-map-navigation.js';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const automatic=p=>p.alive&&p.bot&&!p.controllerId&&!p.controlledBy;

// Only friendly state and the planted objective enter this assignment.
// Cache for the plant. Death, takeover, kit changes or a human beginning a
// defuse invalidate the assignment, without moving a human or cancelling an interaction.
export function planRetake(room,graph,prior,isSaving=null){
  const bomb=room.bomb;
  const defenders=[...room.players.values()].filter(p=>p.team==='CT'&&p.alive);
  const bots=defenders.filter(p=>automatic(p)&&!isSaving?.(p));
  const active=defenders.find(p=>p.id===bomb.actorId&&bomb.action==='defuse');
  const plant=[room.round.number,bomb.plantedAt,bomb.site,bomb.x,bomb.y,bomb.z].join('/');
  const roster=[active?.id||'',...bots.map(p=>p.id+':'+p.lifeId+':'+Number(!!p.defuseKit))].join(',');
  if(prior?.plant===plant&&prior.roster===roster)return prior;
  const continuing=prior?.plant===plant;
  const cover=continuing?prior.cover:graph.guards(bomb.site,room.round.number,12).filter(n=>distance(n,bomb)>3.3);
  let defuser=active?.id||null;
  if(!defuser){
    const previous=continuing&&bots.find(p=>p.id===prior.defuser);
    if(previous)defuser=previous.id;
    else{
      let least=Infinity;
      for(const p of bots){
        const path=graph.route(p,bomb);if(!path?.length)continue;
        const travel=distance(p,path[0])+routeLength(path)+distance(path.at(-1),bomb);
        const seconds=travel/4.4+(p.defuseKit?room.rules.defuseKitSeconds:room.rules.defuseSeconds);
        if(seconds<least){least=seconds;defuser=p.id;}
      }
    }
  }
  const goals=new Map(),used=[];
  for(const p of bots.filter(p=>p.id!==defuser)){
    const candidates=cover.filter(n=>!used.includes(n));
    // Do not all pick the nearest post. Prefer a reachable sector separated
    // from assigned allies, with a smaller cost for the distance to get there.
    const score=n=>Math.min(12,...used.map(q=>distance(q,n)))-distance(p,n)*.23;
    candidates.sort((a,b)=>score(b)-score(a));
    const n=candidates.find(n=>graph.route(p,n));
    if(n){used.push(n);goals.set(p.id,n);}
  }
  return {plant,roster,cover,defuser,goals};
}
