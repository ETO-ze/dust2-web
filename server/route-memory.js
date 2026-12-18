import rehearsal from './data/route-costs.json' with {type:'json'};

export function rehearsedCosts(map,pack=rehearsal) {
  const entry=pack?.maps?.[map?.mapId];
  if(pack?.version!==1 || !map?.mapSignature || map.mapSignature!==entry?.signature)return null;
  return entry.edges;
}

// Keep each pawn's own movement record independent. A temporary body block
// never changes the map. The learned cost cannot make an invalid edge legal.
export class RouteMemory {
  constructor(prior=null){
    this.prior=prior;
    this.edges=new Map();
  }
  record(key,passed,ticks=0,expected=0){
    if(!/^\d+>\d+$/.test(key))return;
    const last=this.edges.get(key)??(this.prior?.[key]||0);
    const delay=expected>0?Math.max(0,ticks-expected*1.34-3):0;
    if(passed&&!last&&delay<6)return;
    const value=passed ? .56*last+Math.min(2,.06*delay) : Math.min(10,4+last);
    this.edges.delete(key);
    this.edges.set(key,value<.1?0:value);
    if(this.edges.size>160)this.edges.delete(this.edges.keys().next().value);
  }
  cost(a,b){
    const key=a.id+'>'+b.id;
    const cost=this.edges.get(key)??this.prior?.[key]??0;
    return Number.isFinite(cost)?Math.max(0,Math.min(10,cost)):0;
  }
  sum(path){
    let total=0;
    for(let i=1;i<path.length;i++)total+=this.cost(path[i-1],path[i]);
    return total;
  }
}
