import {readFileSync} from 'node:fs';
import {isPerformanceMap} from '../shared/performance-map-pool.js';
import {challengeMember} from './bot-challenge.js';

const books=new Map();
function bookFor(map){
  if(!isPerformanceMap(map))return null;
  if(!books.has(map)){
    try{books.set(map,JSON.parse(readFileSync(new URL('./data/team-rounds/'+map+'.json',import.meta.url),'utf8')));}
    catch{return null;}
  }
  return books.get(map);
}
export function roundRecording(room,p){
  if(!challengeMember(room,p)||room.mode!=='defuse')return null;
  const id=room.privateMap?.identity,book=bookFor(id?.mapId);
  if(!book||book.nav!==id.navigationSha256||book.source!==id.sourceSha256)return null;
  const side=book.rounds.filter(r=>r.side===p.team);
  const buy=room.teamBuys?.[p.team]?.kind||([1,13].includes(room.round.number)?'pistol':'full');
  const matching=side.filter(r=>r.buy===buy||['half','force','eco'].includes(buy)&&['half','force','eco'].includes(r.buy));
  const fallback=side.filter(r=>r.buy!=='pistol');
  const options=matching.length?matching:fallback.length?fallback:side;
  const round=options[(Math.max(1,room.round.number)-1)%options.length];
  const name=p.challengeProfile?.id;
  if(!round?.tracks[name])return null;
  return {book,round,name};
}
const routeCache=new WeakMap();
const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z,1.5*(a.y-b.y));

// Each player keeps a distinct sequence of observed, standable NAV nodes. The
// demo timestamp is used only to separate the two objective phases at import.
function recordedLanes(graph,round,name){
  let cache=routeCache.get(graph);
  if(!cache){cache=new WeakMap();routeCache.set(graph,cache);}
  const track=round.tracks[name];
  if(cache.has(track))return cache.get(track);
  const lanes={opening:[],planted:[]},plant=round.events.find(e=>e[1]==='plant')?.[0]??Infinity;
  for(const row of track){
    const node=graph.nodes.get(row[8]);
    if(!node||row[6]<=0||!graph.standAllowed(node))continue;
    const lane=row[0]<plant?lanes.opening:lanes.planted,last=lane.at(-1);
    if(last&&(last.node.id===node.id||gap(last.node,node)<3.4))continue;
    const pose={x:row[1],y:row[2],z:row[3],yaw:row[4]*Math.PI/180,pitch:row[5]*Math.PI/180,crouch:row[7]};
    lane.push({node,pose});
  }
  cache.set(track,lanes);return lanes;
}

function resumeNode(lane,from,p){
  let best=-1,bestDistance=Infinity;
  for(let i=from;i<Math.min(from+6,lane.length);i++){
    const d=gap(p,lane[i].node);
    if(Math.abs(p.y-lane[i].node.y)<1.8&&d<bestDistance){best=i;bestDistance=d;}
  }
  return bestDistance<=12?best:-1;
}

// Only reaching a physical node advances a live player. A significant diversion
// may rejoin a nearby forward node, never jump a body across a gap or a floor.
export function liveLaneStep(lane,progress,p,now,active){
  if(progress.abandoned||!lane.length)return null;
  if(!active){progress.pausePoint??={x:p.x,y:p.y,z:p.z};return null;}
  if(progress.index==null||progress.pausePoint){
    if(progress.index==null||gap(p,progress.pausePoint)>2.5)progress.index=resumeNode(lane,progress.index??0,p);
    progress.pausePoint=null;progress.closest=Infinity;progress.progressAt=now;
    if(progress.index<0){progress.abandoned=true;return null;}
  }
  let item=lane[progress.index];
  while(item&&Math.abs(item.node.y-p.y)<1.05&&gap(item.node,p)<2.15){
    progress.index++;progress.closest=Infinity;progress.progressAt=now;
    item=lane[progress.index];
  }
  if(!item){progress.abandoned=true;return null;}
  const distance=gap(item.node,p);
  if(distance<progress.closest-.35){
    progress.closest=distance;progress.progressAt=now;
  }else if(now-progress.progressAt>6500){
    progress.abandoned=true;return null;
  }
  return item;
}

function conflictsWithObjective(room,p,order,node,carry,sites){
  if(!order?.site)return false;
  if(p.team==='T'&&carry&&carry!==p&&gap(p,carry)<17&&
    !['flank','split'].includes(order.role)&&gap(node,carry)>gap(p,carry)+4&&room.siteAt?.(carry))return true;
  if(!sites?.A||!sites.B)return false;
  const assigned=sites[order.site],other=sites[order.site==='A'?'B':'A'];
  // A split or flank can use another lane. Preserve an actual site stack,
  // anchor assignment or committed carrier when the incompatible point is close.
  return !!assigned&&gap(node,other)<15&&gap(node,assigned)>24&&
    (p.hasBomb||order.role==='anchor'||order.state==='feint'||order.state==='retake');
}

export function teamRehearsal(room,p,state,graph,{active,order,objectiveNow}){
  if(!challengeMember(room,p)||room.round.phase!=='live'||p.controllerId||p.controlledBy)return null;
  const key=room.round.number+'/'+p.team+'/'+p.challengeProfile?.id;
  if(state.filmKey!==key){
    state.film=roundRecording(room,p);state.filmKey=key;state.filmPhase=null;
  }
  const ref=state.film;if(!ref)return null;
  const {round,name}=ref,bomb=room.bomb,phase=bomb.state==='planted'?'planted':'opening';
  if(phase!==state.filmPhase){state.filmPhase=phase;state.filmProgress={};}
  const progress=state.filmProgress;
  const compatible=active&&!objectiveNow&&order.state!=='rotate'&&bomb.state!=='dropped'&&
    (phase==='opening'||round.site===bomb.site&&bomb.explodesAt-room.clock()>14500);
  const lane=recordedLanes(graph,round,name)[phase];
  const item=liveLaneStep(lane,progress,p,room.clock(),compatible);
  if(!item)return null;
  let carrier;
  if(p.team==='T'&&!p.hasBomb)for(const q of room.players.values())if(q.alive&&q.team===p.team&&q.hasBomb){carrier=q;break;}
  if(conflictsWithObjective(room,p,order,item.node,carrier,graph.map.sites)){progress.pausePoint??={x:p.x,y:p.y,z:p.z};return null;}
  const buddy=order.buddyId&&room.players.get(order.buddyId);
  if(buddy?.alive&&buddy.team===p.team&&buddy!==p&&gap(p,buddy)>12&&gap(item.node,buddy)>gap(p,buddy)+2){
    progress.pausePoint??={x:p.x,y:p.y,z:p.z};return null;
  }
  return {goal:item.node,pose:gap(p,item.pose)<3.8?item.pose:null,style:ref.book.styles[name],sourceRound:round.number};
}

export function tradePartner(room,victim){
  if(!challengeMember(room,victim)||room.round.phase!=='live')return null;
  let best=null,score=-Infinity;
  for(const mate of room.players.values()){
    if(mate===victim||mate.team!==victim.team||!mate.alive||!mate.grounded||mate.controllerId||mate.controlledBy)continue;
    const ref=roundRecording(room,mate);
    const pair=ref?.book.trades?.[[mate.team,victim.challengeProfile.id,ref.name].join('/')];
    if(!pair)continue;
    const d=Math.hypot(mate.x-victim.x,mate.z-victim.z);
    if(d>13||Math.abs(mate.y-victim.y)>2)continue;
    const rank=Math.log1p(pair.count)-d*.12;
    if(rank>score){best={mate,delay:pair.delay};score=rank;}
  }
  return best;
}
