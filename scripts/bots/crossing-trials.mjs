// Rank only successful runs. Penalise the worst approach and keep the
// ordinary controller unless a new start saves at least six server frames.
function cost(ticks,n){
  if(ticks.length!==n||ticks.some(t=>!Number.isFinite(t)||t<=0))return Infinity;
  return (Math.max(...ticks)+ticks.reduce((sum,t)=>sum+t,0)/n)*.5;
}
export function chooseTakeoff(baseline,trials){
  const n=baseline.length;
  let limit=cost(baseline,n)-6,choice=null;
  for(const trial of trials){
    const value=cost(trial.ticks,n);
    if(value<limit){choice=trial;limit=value;}
  }
  return choice;
}
export function takeoffCandidates(a,b){
  const d=Math.hypot(a.x-b.x,a.z-b.z);
  return [...new Set([d+.3,d-.1,d-.45,d-.8,d-1.2,d-1.65,4.7,4.2,3.7,3.2,2.7,2.2,1.75]
    .filter(t=>t>1.34&&t<=Math.min(8,d+.32)).map(t=>Math.round(t*100)/100))];
}
