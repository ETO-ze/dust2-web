const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export const routeLength=path=>path.slice(1).reduce((sum,p,i)=>sum+distance(path[i],p),0);
const signature=path=>path.map(n=>n.id).join(',');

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
export function selectPrivateRoute(graph,start,goal,{preferred=null,alliedPaths=[],teammates=[],reports=[],round=1,seat=0,role='',urgent=false,site=null,entryCounts=null}={}){
 const shortest=graph.route(start,goal);if(!shortest)return {path:null,variant:-1,reason:'no-verified-route'};
 if(!alliedPaths.length&&preferred?.length&&['entry','trade','carrier','utility'].includes(role))return {path:preferred,variant:0,reason:'squad-lane'};
 const minimum=routeLength(shortest),limit=minimum*(urgent?1.15:1.4)+(urgent?2:6),candidates=graph.alternatives(start,goal,3).filter(p=>routeLength(p)<=limit);
 if(!candidates.length)candidates.push(shortest);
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
  const score=length+entranceCost+overlap*(urgent?1:Math.min(14,minimum*.33))+exposure*(urgent?.5:2.5)+traffic*1.3-(variant===targetVariant&&!urgent?Math.min(8,minimum*.18):0);
  return {path,variant,length,score,gate,outerGate,signature:signature(path),reason:evidence.length?'known-contact-and-allied-spacing':'round-and-allied-spacing'};
 });
 choices.sort((a,b)=>a.score-b.score||a.variant-b.variant);return choices[0];
}
