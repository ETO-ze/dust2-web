const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export const routeLength=path=>path.slice(1).reduce((sum,p,i)=>sum+distance(path[i],p),0);
const signature=path=>path.map(n=>n.id).join(',');

// A jump commits the pawn to a narrow landing. Evaluate only friendly bodies
// and information the team has already perceived, including while lining up.
export function jumpLandingRisk(link, allies, reports) {
 const {landing,to}=link;
 for(const mate of allies) {
  if(mate.alive===false)continue;
  if(Math.abs(mate.y-landing.y)<.65 && mate.x>=landing.minX-.32 && mate.x<=landing.maxX+.32 &&
     mate.z>=landing.minZ-.32 && mate.z<=landing.maxZ+.32 && Math.hypot(mate.x-to.x,mate.z-to.z)<1.4)return 'occupied-landing';
 }
 for(const report of reports) {
  if(!report.point)continue;
  const sighting=report.kind==='visual'&&report.confidence>=.5;
  const casualty=report.kind==='casualty'&&report.confidence>=.4;
  if((sighting||casualty)&&Math.abs(report.point.y-to.y)<2.7&&Math.hypot(report.point.x-to.x,report.point.z-to.z)<4.5)return 'contested-landing';
 }
 return null;
}

// A successful movement replay is specific to the map, NAV and collision audit.
export function verifiedTraversalPoints(catalog,identity,plans,graph) {
 const entry=catalog?.maps?.[identity?.mapId];
 if(!entry||['sourceSha256','navigationSha256','physicsSha256','auditSha256'].some(k=>!entry.identity?.[k]||entry.identity[k]!==identity[k]))return [];
 return entry.points.flatMap(point=>{
  const plan=plans.get(point.edge),to=graph.nodes.get(plan?.to);
  if(plan?.mode!==point.mode||!to)return [];
  const landing={minX:to.x-.45,maxX:to.x+.45,minZ:to.z-.45,maxZ:to.z+.45,y:to.y};
  return [[point.edge,{to,landing,samples:point.samples||0}]];
 });
}

export function retakeGate(path,site,radius=11){
 if(!site||!path?.length)return null;
 // Last entry into an objective ring. Different NAV polygons along
 // the same doorway must count as one approach, including on stacked maps.
 for(let i=path.length-2;i>=0;i--){
  const a=path[i],b=path[i+1],da=distance(a,site),db=distance(b,site);
  if(da<radius||db>=radius)continue;
  const t=(da-radius)/(da-db);
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t};
 }
 return null;
}
function entranceSector(gate,site){
 return (Math.floor((Math.atan2(gate.z-site.z,gate.x-site.x)+Math.PI/8)/(Math.PI/4))+8)%8;
}
/** Three bounded, collision-audited choices. The caller supplies only allied
 * positions and expiring perception reports, never unobserved enemy state. */
export function selectPrivateRoute(graph,start,goal,{preferred=null,alliedPaths=[],teammates=[],reports=[],round=1,seat=0,role='',urgent=false,site=null,entryCounts=null,recordedVisits=null,traversalLandings=null,memory=null,queueCost=null}={}){
 const shortest=graph.route(start,goal);if(!shortest)return {path:null,variant:-1,reason:'no-verified-route'};
 const squadLane=!alliedPaths.length&&preferred?.length&&['entry','trade','carrier','utility'].includes(role)&&
  preferred.every((node,i)=>graph.standAllowed(node)&&(!i||preferred[i-1].neighbors.includes(node.id)&&graph.edgeAllowed(preferred[i-1],node)));
 const delay=path=>{
  if(!queueCost||urgent)return 0;
  let delays=0;
  for(let i=1;i<path.length&&delays<18;i++)delays+=queueCost(path[i-1],path[i]);
  return Math.min(delays,18);
 };
 const laneCost=squadLane?(memory?.sum(preferred)||0)+delay(preferred):0;
 if(squadLane&&laneCost<3&&(!recordedVisits||role!=='entry'))return {path:preferred,variant:0,reason:'squad-lane'};
 const minimum=routeLength(shortest),limit=minimum*(urgent?1.15:1.4)+(urgent?2:6),candidates=graph.alternatives(start,goal,3).filter(p=>routeLength(p)<=limit);
 if(!candidates.length)candidates.push(shortest);
 if((memory?.sum(shortest)||0)+delay(shortest)>=1.5){
  const trained=graph.route(start,goal,{edgeCost:(a,b)=>(memory?.cost(a,b)||0)+(urgent?0:queueCost?.(a,b)||0)});
  if(trained&&routeLength(trained)<=limit&&!candidates.some(p=>signature(p)===signature(trained)))candidates.push(trained);
 }
 if(squadLane&&routeLength(preferred)<=limit&&!candidates.some(p=>signature(p)===signature(preferred)))candidates.push(preferred);
 const allies=teammates.filter(p=>p.alive!==false),evidence=reports.filter(r=>r.point&&r.confidence>.12);
 const targetVariant=(round+seat)%candidates.length;
 const occupied=new Map();
 for(const route of alliedPaths)for(const id of new Set(route.slice(1,-1).map(n=>n.id)))occupied.set(id,(occupied.get(id)||0)+1);
 const alliedGates=site?alliedPaths.map(path=>retakeGate(path,site)).filter(Boolean):[];
 const outerGates=site?alliedPaths.map(path=>retakeGate(path,site,16)).filter(Boolean):[];
 const approaches=[...alliedGates,...outerGates];
 if(site&&!urgent&&approaches.length){
  const penalties=new Map();
  for(const route of alliedPaths)for(const node of route){
   if(approaches.some(g=>distance(node,g)<5))penalties.set(node.id,18);
  }
  if(penalties.size){
   const extra=graph.route(start,goal,{penalties});
   if(extra&&routeLength(extra)<=limit&&!candidates.some(p=>signature(p)===signature(extra)))candidates.push(extra);
  }
 }
 const choices=candidates.map((path,variant)=>{
  const length=routeLength(path),samples=path.slice(1,-1).filter((_,i)=>i%3===0);
  let exposure=0,traffic=0;
  for(const n of samples){
   for(const report of evidence){const radius=Math.max(3,report.uncertainty||0)+2,near=Math.max(0,1-distance(n,report.point)/radius);exposure+=near*report.confidence*(report.kind==='visual'?3:report.kind==='casualty'?2:.65);}
   for(const ally of allies)traffic+=Math.max(0,1-distance(n,ally)/3);
  }
  const interior=path.slice(1,-1),overlap=interior.reduce((sum,n)=>sum+Math.min(2,occupied.get(n.id)||0),0)/Math.max(1,interior.length);
  const gate=retakeGate(path,site);
  const outerGate=retakeGate(path,site,16);
  const occupiedGates=(point,gates)=>point?gates.reduce((sum,g)=>sum+Math.max(0,1-distance(g,point)/7),0):0;
  const crowd=Math.max(occupiedGates(gate,alliedGates),occupiedGates(outerGate,outerGates));
  const trained=gate&&entryCounts?.length===8?Math.min(2,entryCounts[entranceSector(gate,site)]||0):0;
  const entranceCost=urgent?0:crowd*Math.min(20,minimum*.48)-trained*.65;
  // A single popular waypoint cannot outweigh an obstructed or overlong route.
  const density=!urgent&&recordedVisits&&interior.length?interior.reduce((sum,n)=>sum+Math.min(1,(recordedVisits[n.id]||0)/3),0)/interior.length:0;
  let observedCrossings=0;
  if(!urgent&&traversalLandings?.size)for(let i=1;i<path.length;i++){
   const edge=traversalLandings.get(`${path[i-1].id}>${path[i].id}`);
   if(edge?.samples>=2)observedCrossings+=Math.min(1.5,edge.samples*.25);
  }
  const rehearsal=memory?Math.min(16,memory.sum(path)):0;
  const formation=squadLane&&signature(path)===signature(preferred)?Math.min(5,minimum*.15):0;
  const score=length+entranceCost+rehearsal+delay(path)-formation+overlap*(urgent?1:Math.min(14,minimum*.33))+exposure*(urgent?.5:2.5)+traffic*1.3-(variant===targetVariant&&!urgent?Math.min(8,minimum*.18):0)-density*Math.min(6,minimum*.12)-Math.min(2,observedCrossings);
  return {path,variant,length,score,gate,outerGate,rehearsal,recordedCoverage:density,signature:signature(path),reason:evidence.length?'known-contact-and-allied-spacing':'round-and-allied-spacing'};
 });
 choices.sort((a,b)=>a.score-b.score||a.variant-b.variant);return choices[0];
}
