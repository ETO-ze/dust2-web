import {MapTacticalGraph} from './map-tactical-graph.js';

// Consume the same verified edges, standing points and traversal plans in both builds.
export function mapRouteTable(meta,nav,audit,jumpLinks){
 const stands=new Map(audit.standPoints.map(n=>[n.id,n])),accepted=new Set(audit.acceptedEdges),nodes=nav.map(n=>({...n,...stands.get(n.id)}));
 const jumpEdges=new Set(jumpLinks.map(link=>`${link.navFrom}>${link.navTo}`));
 for(const link of jumpLinks){const from=nodes.find(n=>n.id===link.navFrom),to=nodes.find(n=>n.id===link.navTo);if(!from||!to||!stands.has(from.id)||!stands.has(to.id))throw Error('Jump link has no validated navigation anchor');if(!from.neighbors.includes(to.id))from.neighbors=[...from.neighbors,to.id];}
 const graph=new MapTacticalGraph(meta,nodes,{staticTopology:true,standAllowed:n=>stands.has(n.id),edgeAllowed:(a,b)=>accepted.has(`${a.id}>${b.id}`)||jumpEdges.has(`${a.id}>${b.id}`)});
 const plans=new Map(audit.edgePlans.map(p=>[p.key,p]));
 for(const link of jumpLinks)plans.set(`${link.navFrom}>${link.navTo}`,{mode:'scripted-jump',link});
 return {graph,plans};
}
