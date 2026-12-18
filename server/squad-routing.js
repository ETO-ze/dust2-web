import {routeLength} from './private-map-navigation.js';

const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
// Respawning games have no round objective. Keep exploring verified lanes
// without consulting enemy positions, and remember only four prior stops.
export function patrolDestination(graph,p,order,orders){
  const occupied=[];
  for(const q of orders.values())if(q!==order&&q.team===p.team&&q.goal)occupied.push(q.goal);
  // Distant spawn clusters should converge on the *public* landmarks
  // before local exploration. Alternate a cross-map leg and a nearby stop.
  const sites=graph.map?.sites;
  if(sites?.A&&sites?.B){
    const dA=distance(p,sites.A),dB=distance(p,sites.B);
    const rank=(p.seat||0)+(p.lifeId||0);
    const first=!order.recent?.length;
    const a=first&&Math.min(dA,dB)>16?rank%2===0:dA>dB;
    const leg=a?'A':'B';
    if((first||order.revision%2===1||Math.min(dA,dB)>34)&&Math.max(dA,dB)>28){
      const posts=graph.guards(leg,rank+order.revision,5);
      const offset=rank%Math.max(1,posts.length);
      const byRole=posts.slice(offset).concat(posts.slice(0,offset));
      for(const node of [...byRole,sites[leg]]){
        if(distance(p,node)<10||node!==sites[leg]&&occupied.some(q=>distance(q,node)<4))continue;
        const route=graph.route(p,node);
        if(route?.length>1)return {goal:node,route,site:leg};
      }
    }
  }
  const phase=(p.seat||0)*1.7+(p.lifeId||0)*2.1+order.revision*2.4;
  const dx=Math.cos(phase),dz=Math.sin(phase);
  const choices=[];
  for(const node of graph.nodes.values()){
    const gap=distance(p,node);
    if(gap<9||gap>32||Math.abs(node.y-p.y)>5||!graph.standAllowed(node))continue;
    const score=(dx*(node.x-p.x)+dz*(node.z-p.z))/gap*5-Math.abs(gap-21)*.31-
      (occupied.some(q=>distance(q,node)<6)?7:0)-(order.recent?.some(q=>distance(q,node)<8)?10:0);
    if(choices.length===6&&choices.at(-1).score>=score)continue;
    choices.push({node,score});choices.sort((a,b)=>b.score-a.score);
    if(choices.length>6)choices.pop();
  }
  for(const {node} of choices){
    const route=graph.route(p,node);
    if(route?.length>1&&routeLength(route)<48)return {goal:node,route};
  }
  return null;
}

const priorities=['entry','trade','utility','flank','sniper'];

// A carrier must not consume the first non-carrier's role. Challenge slots
// remain preferences when players die, take over, or pick up the objective.
export function attackRoles(bots) {
  // Joins and takeovers can change insertion order between buying and play.
  bots=[...bots].sort((a,b)=>(a.seat??0)-(b.seat??0));
  const remaining=new Set(bots.filter(p=>!p.hasBomb));
  const roles=new Map(bots.filter(p=>p.hasBomb).map(p=>[p.id,'carrier']));
  for(const role of priorities){
    if(!remaining.size)break;
    const players=[...remaining];
    const candidate=players.find(p=>p.challengeProfile?.role===role)||
      players.find(p=>!p.challengeProfile)||players.at(-1);
    remaining.delete(candidate);
    roles.set(candidate.id,role);
  }
  for(const p of remaining)roles.set(p.id,'flank');
  return roles;
}

export function laneNumber(strategy,role,count,round) {
  if(count<2)return 0;
  const main=(round-1+(strategy?.offset||0))%count;
  if(strategy?.tempo==='fast'||strategy?.economy==='eco')return main;
  const split=strategy?.id?.endsWith('-split');
  const detached=role==='flank'||role==='sniper'||split&&role==='utility';
  return detached?(main+1)%count:main;
}

// Join an assigned lane partway along the route. Never run back toward a
// teammate's spawn just to touch the first polygon of their path.
export function joinLane(graph,p,lane,own) {
  if(!lane?.length||!own?.length)return own;
  const maxDistance=routeLength(own)*1.32+4;
  const offset=Math.min(lane.length-1,Math.max(1,Math.floor(lane.length*.26)));
  let index=-1;
  const shared=own.findIndex(n=>{
    index=lane.findIndex(q=>q.id===n.id);
    return index>=offset;
  });
  const prefix=shared>=0&&index<=offset+2 ? own.slice(0,shared+1) : graph.route(p,lane[offset].id);
  if(!prefix?.length)return own;
  const i=lane.findIndex(n=>n.id===prefix.at(-1).id);
  if(i<0)return own;
  const joined=[...prefix,...lane.slice(i+1)];
  if(new Set(joined.map(n=>n.id)).size!==joined.length||routeLength(joined)>maxDistance)return own;
  return joined;
}

export function defensiveSite(plan,rank) {
  if(rank<2)return rank?'B':'A';
  if(plan?.id==='b-lean')return rank===3?'A':'B';
  if(plan?.id==='long-control')return rank===4?'B':'A';
  return (rank+(plan?.holdOffset||0))%2?'B':'A';
}

// Early regroup depends on reports and actual progress. A deadline still
// ends a fruitless reconnaissance when nobody makes contact.
export function shouldCommit(strategy,orders,players,reports,now) {
  if(!strategy||!['default','fake'].includes(strategy.tempo))return false;
  const active=orders.filter(o=>o.stageUntil>now&&o.state!=='await-valid-route');
  if(active.length<2)return false;
  const reached=active.filter(o=>{
    const p=players.find(q=>q.id===o.playerId);
    return p?.alive!==false&&p&&distance(p,o.goal)<3.1;
  });
  if(!reached.length)return false;
  const located=reports.filter(r=>r.kind==='visual'&&r.confidence>.3);
  if(strategy.tempo==='fake'){
    return reached.some(o=>o.diversion&&located.some(r=>distance(r.point,o.goal)<18))&&
      reached.some(o=>!o.diversion);
  }
  return reached.length>=Math.ceil(active.length*.6)&&located.length>0;
}

// Disengage the second player if they cannot reach their original partner.
export function regroup(orders,living) {
  const active=[...orders.values()].filter(o=>o.team==='T'&&living.has(o.playerId));
  if(!active.length)return;
  let lead=active.find(o=>o.role==='entry');
  if(!lead){
    lead=active.find(o=>o.role==='trade')||active.find(o=>o.role!=='carrier');
    if(lead){lead.role='entry';lead.buddyId=null;}
  }
  if(!lead)return;
  let trade=active.find(o=>o.role==='trade');
  if(!trade&&active.length>1){
    trade=active.find(o=>o!==lead&&o.role!=='carrier'&&!o.diversion);
    if(trade)trade.role='trade';
  }
  if(trade)trade.buddyId=lead.playerId;
}
