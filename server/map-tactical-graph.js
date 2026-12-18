/** Private map AI adapter. Uses the map's own NAV, never Dust II coordinates.
 * Collision-validated edges are supplied by the preview validator. No known
 * valid path means no move order, rather than a direct line through a wall.
 */
// Each queued revision has a stable insertion rank, matching the old Set
// tie break. A cheaper route replaces its ticket. Stale tickets do not
// consume the search budget or trigger a second movement probe.
function before(a,b) {
  return a.f<b.f || (a.f===b.f && a.order<b.order);
}
function enqueue(queue,item) {
  let i=queue.length;
  while(i>0) {
    const parent=(i-1)>>1;
    if(!before(item,queue[parent])) break;
    queue[i]=queue[parent]; i=parent;
  }
  queue[i]=item;
}
function dequeue(queue) {
  const head=queue[0], tail=queue.pop();
  if(queue.length) {
    let i=0;
    while(2*i+1<queue.length) {
      let k=2*i+1;
      if(k+1<queue.length && before(queue[k+1],queue[k])) k++;
      if(!before(queue[k],tail)) break;
      queue[i]=queue[k]; i=k;
    }
    queue[i]=tail;
  }
  return head;
}

function spatialIndex(entries,depth=0) {
  if(!entries.length) return null;
  const axis=['x','z','y'][depth%3];
  entries.sort((a,b)=>a.node[axis]-b.node[axis]);
  const half=entries.length>>1;
  return {...entries[half],axis,left:spatialIndex(entries.slice(0,half),depth+1),
    right:spatialIndex(entries.slice(half+1),depth+1)};
}

// Only the immutable, collision-audited map uses this index. Reachability
// is directional. Filters on a derived graph may remove further edges.
function indexLinks(graph) {
  const links=new Map(),reverse=new Map();
  for(const a of graph.nodes.values()){
    if(!graph.standAllowed(a))continue;
    links.set(a.id,[]);reverse.set(a.id,[]);
  }
  for(const [id,edges] of links){
    const a=graph.nodes.get(id);
    for(const to of a.neighbors){
      const b=graph.nodes.get(to);
      if(!links.has(to)||!graph.edgeAllowed(a,b))continue;
      edges.push({id:to,node:b,length:Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)});
      reverse.get(to).push({id});
    }
  }
  const flood=(network,start)=>{
    const reached=new Set([start]);
    for(const key of reached)for(const e of network.get(key))reached.add(e.id);
    return reached;
  };
  const sites=[];
  for(const point of Object.values(graph.map?.sites||{})){
    const site=graph.nearest(point);
    if(site)sites.push({out:flood(links,site.id),into:flood(reverse,site.id)});
  }
  return {links,sites,edge:graph.edgeAllowed,stand:graph.standAllowed,paths:new Map()};
}

export class MapTacticalGraph {
  constructor(map, areas, {edgeAllowed=()=>false, standAllowed=()=>false, staticTopology=false}={}) {
    this.map=map;
    this.nodes=new Map(areas.filter(a=>a.hull===0).map(a=>[a.id,a]));
    this.tree=spatialIndex(Array.from(this.nodes.values(),(node,index)=>({node,index})));
    this.edgeAllowed=edgeAllowed;
    this.standAllowed=standAllowed;
    if(staticTopology)this.index=indexLinks(this);
  }
  nearest(point) {
    // Double the vertical distance on multi-level maps. Run the actual
    // standing test at query time so temporary route restrictions still apply.
    let best=null, bestSq=Infinity, bestIndex=Infinity;
    const visit=branch=>{
      if(!branch)return;
      const {node,index,axis,left,right}=branch;
      const delta=(point[axis]-node[axis])*(axis==='y'?2:1);
      const dx=point.x-node.x, dy=2*(point.y-node.y), dz=point.z-node.z;
      const sq=dx*dx+dy*dy+dz*dz;
      if((sq<bestSq||sq===bestSq&&index<bestIndex)&&this.standAllowed(node)) {
        best=node;bestSq=sq;bestIndex=index;
      }
      visit(delta<0?left:right);
      if(delta*delta<=bestSq)visit(delta<0?right:left);
    };
    visit(this.tree);
    return best;
  }
  route(start, end, {penalties=null, edgeCost=null, maxVisited=12000}={}) {
    const from=typeof start==='number'?this.nodes.get(start):this.nearest(start);
    const to=typeof end==='number'?this.nodes.get(end):this.nearest(end);
    if(!from||!to||!this.standAllowed(from)||!this.standAllowed(to))return null;
    const index=this.index;
    const stable=index&&this.edgeAllowed===index.edge&&this.standAllowed===index.stand;
    if(index&&index.sites.some(({out,into})=>out.has(from.id)&&!out.has(to.id)||
      into.has(to.id)&&!into.has(from.id)))return null;
    const cacheKey=stable&&!penalties?.size&&!edgeCost&&maxVisited===12000?from.id+'>'+to.id:null;
    if(cacheKey&&index.paths.has(cacheKey))return index.paths.get(cacheKey).slice();
    const scores=new Map([[from.id,0]]),parent=new Map(),open=new Map();
    const queue=[];
    let visited=0,counter=0;
    const offer=(node,g)=>{
      const order=open.get(node.id)?.order??counter++;
      const ticket={id:node.id,f:g+Math.hypot(node.x-to.x,node.y-to.y,node.z-to.z),order};
      open.set(node.id,ticket);enqueue(queue,ticket);
    };
    offer(from,0);
    while(queue.length&&visited<maxVisited) {
      const ticket=dequeue(queue),current=ticket.id;
      if(ticket!==open.get(current)) continue;
      visited++;
      if(current===to.id){
        const path=[];
        for(let id=current;id!==undefined;id=parent.get(id))path.push(this.nodes.get(id));
        path.reverse();
        if(cacheKey){
          if(index.paths.size>=384)index.paths.delete(index.paths.keys().next().value);
          index.paths.set(cacheKey,path.slice());
        }
        return path;
      }
      open.delete(current);
      const a=this.nodes.get(current);
      const currentCost=scores.get(current);
      for(const edge of index?index.links.get(a.id):a.neighbors) {
        const id=index?edge.id:edge;
        const b=index?edge.node:this.nodes.get(id);
        if(!stable&&(!b||!this.standAllowed(b)||!this.edgeAllowed(a,b)))continue;
        const length=index?edge.length:Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
        const cost=currentCost+length+(penalties?.get(id)||0)+(edgeCost?edgeCost(a,b):0);
        if(cost>=(scores.get(id)??Infinity))continue;
        scores.set(id,cost);parent.set(id,current);offer(b,cost);
      }
    }
    return null;
  }
  alternatives(start,end,count=3) {
    const paths=[],penalties=new Map();
    for(let i=0;i<count+2&&paths.length<count;i++){
      const p=this.route(start,end,{penalties});
      if(!p)break;
      const duplicate=paths.some(old=>old.length===p.length&&old.every((n,j)=>n.id===p[j].id));
      if(!duplicate)paths.push(p);
      if(p.length<=2)break;
      for(const a of p.slice(1,-1))penalties.set(a.id,(penalties.get(a.id)||0)+8);
    }
    return paths;
  }
  guards(site, round=0, count=5) {
    const target=this.map.sites[site];
    if(!target)return [];
    const candidates=[...this.nodes.values()].filter(a=>this.standAllowed(a)&&Math.abs(a.y-target.y)<2.2&&Math.hypot(a.x-target.x,a.z-target.z)<15);
    candidates.sort((a,b)=>((a.id*31+round*79)%997)-((b.id*31+round*79)%997));
    const chosen=[];
    for(const p of candidates){if(chosen.every(a=>Math.hypot(a.x-p.x,a.z-p.z)>2.5)&&this.route(target,p)&&this.route(p,target))chosen.push(p);if(chosen.length===count)break;}
    return chosen;
  }
}

export function planMapRound(graph,{players,round=1,previousSite=null,eco=false}={}) {
  const bots=players.filter(p=>p.bot&&!p.controlledBy&&!p.controllerId&&p.alive!==false);
  const site=previousSite==='A'?'B':previousSite==='B'?'A':round%2?'A':'B';
  const attacks=bots.filter(p=>p.team==='T'),defenders=bots.filter(p=>p.team==='CT');
  const orders=[];
  const alternatives=attacks.length?graph.alternatives(attacks[0],graph.map.sites[site]):[];
  for(let i=0;i<attacks.length;i++){
    const p=attacks[i],preferred=alternatives[eco?0:i%Math.max(1,alternatives.length)];
    const path=preferred&&graph.route(p,preferred[0]);
    orders.push({playerId:p.id,site,role:i===0?'entry':i===1?'trade':i===2?'carrier':'support',
      path:path?[...path,...preferred.slice(1)]:[],state:path?'advance':'await-valid-route',
      // Tactical intent is separate from a verified lineup. No blind throws.
      utility:[],minTradeGap:1.5,maxTradeGap:4});
  }
  for(let i=0;i<defenders.length;i++){
    const p=defenders[i],hold=i%2?'B':'A',positions=graph.guards(hold,round,defenders.length),goal=positions[Math.floor(i/2)]||null;
    const path=goal&&graph.route(p,goal);
    orders.push({playerId:p.id,site:hold,role:i<2?'anchor':'rotator',path:path||[],state:path?'defend':'await-valid-route',utility:[]});
  }
  return {map:graph.map.id,round,site,tempo:eco?'contact':'split',orders};
}

export function verifiedUtility(profile, {sourceSha256,physicsSha256}={}) {
  // A strategy description or an old CS:GO lineup is not trajectory evidence.
  return (profile?.lineups||[]).filter(p=>p.validation?.passed===true&&p.validation.sourceSha256===sourceSha256&&p.validation.physicsSha256===physicsSha256&&p.release&&p.target);
}

/** Route through the actual shared NAV edge, not the centre-to-centre chord
 * which can cut the corner of two convex navigation polygons. */
export function navigationPortal(a,b) {
  const edge=a.portals?.find(p=>p.to===b.id);
  if(!edge)return null;
  const p=edge.a,q=edge.b,dx=q[0]-p[0],dz=q[2]-p[2],length2=dx*dx+dz*dz;
  if(length2<1e-8)return null;
  const reverse=b.portals?.find(p=>p.to===a.id);
  let lo=0,hi=1;
  if(reverse){
    const along=v=>((v[0]-p[0])*dx+(v[2]-p[2])*dz)/length2;
    const side=v=>Math.abs((v[0]-p[0])*dz-(v[2]-p[2])*dx)/Math.sqrt(length2);
    if(side(reverse.a)<.06&&side(reverse.b)<.06){lo=Math.max(0,Math.min(along(reverse.a),along(reverse.b)));hi=Math.min(1,Math.max(along(reverse.a),along(reverse.b)));}
  }
  if(hi<lo)return null;
  const t=(lo+hi)/2;
  return{x:p[0]+dx*t,y:p[1]+(q[1]-p[1])*t,z:p[2]+dz*t,width:Math.sqrt(length2)*(hi-lo)};
}
