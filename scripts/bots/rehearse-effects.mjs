/** Bake small hints into the game's own navigation graph. An entry means
 * a screen effect was possible under this map version. It is never a script
 * to execute. Room state and the current collision scene make the decision. */
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {gestures,controlsFor} from '../../server/utility-survey.js';
import {simulateThrow,usefulThrow} from '../../server/bot-trajectory.js';
import {lookAt} from '../../server/bot-perception.js';
import {eyePosition} from '../../shared/aim.js';

const [root,output,mapId]=process.argv.slice(2);
if(!root||!output)throw Error('usage: npm run bots:effects -- maps-v1 catalogue.json');
if(!mapId){
 const pack={version:1,maps:{}};
 for(const {id} of PERFORMANCE_MAPS){
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),root,output,id],
   {encoding:'utf8',maxBuffer:4<<20,windowsHide:true});
  if(child.status!==0)throw Error(id+' '+(child.error||child.stderr));
  const {brief,...record}=JSON.parse(child.stdout);
  if(!record.rows.length)throw Error('No rehearsed effects on '+id);
  pack.maps[id]=record;
  console.log(id,JSON.stringify(brief));
 }
 mkdirSync(dirname(resolve(output)),{recursive:true});
 writeFileSync(output,JSON.stringify(pack)+'\n');
}else{
 if(!PERFORMANCE_MAPS.some(m=>m.id===mapId))throw Error('Unknown map');
 const runtime=loadPrivateMapRuntime(resolve(root,mapId),{id:mapId});
 const {graph,meta,world}=runtime;
 const flat=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
 const round=n=>Math.round(n*10000)/10000;
 const rows=[],brief={attempts:0,choices:0,byRoute:{}};
 // Use the indoor game's existing two input modes. No real-world data.
  for(const team of ['T','CT'])for(const site of ['A','B']){
  const pool=new Map(),starts=new Set(),goal=meta.sites[site];
  for(const spawn of meta.spawns[team]){
   const from=graph.nearest(spawn);
   if(!from||starts.has(from.id))continue;
   starts.add(from.id);
   const lanes=graph.alternatives(from.id,goal,3);
   for(const path of lanes)for(let i=0;i<path.length-1;i++){
    const a=path[i],d=flat(a,goal);
    if(d<8||d>48||a.crouch||!graph.standAllowed(a))continue;
    const row=pool.get(a.id)||{a,visits:0,targets:new Map()};
    row.visits++;
    for(let j=i+1;j<path.length;j++){
     const b=path[j],gap=flat(a,b);
     if(gap>23||gap<8||Math.abs(a.y-b.y)>3.5||flat(b,goal)>d-6)continue;
     if(flat(b,goal)>25||!graph.standAllowed(b))continue;
     row.targets.set(b.id,b);
    }
    if(row.targets.size)pool.set(a.id,row);
   }
   if(starts.size===11)break;
  }
  const stands=[],sorted=[...pool.values()].sort((a,b)=>b.visits-a.visits||a.a.id-b.a.id);
  for(const row of sorted){
   if(stands.some(q=>Math.abs(q.a.y-row.a.y)<1.3&&flat(q.a,row.a)<1.05))continue;
   stands.push(row);
   if(stands.length===115)break;
  }
  const start=rows.length;
  for(const {a,targets}of stands){
   const options=[...targets.values()].sort((b,c)=>Math.abs(flat(a,b)-16)-Math.abs(flat(a,c)-16));
   const player={...a,id:'sample',team,yaw:0,pitch:0,grounded:true};
   for(const weapon of ['smokegrenade','flashbang']){
    const accepted=[];
    const tried=new Set();
    for(const b of options){
     const yaw=round(lookAt(eyePosition(player),b).yaw);
     if([...tried].some(t=>Math.cos(t-yaw)>.994))continue;
     tried.add(yaw);
     for(const {pitch,strength}of gestures){
      const cmd=controlsFor(player,b,{yaw,pitch,strength});
      const result=simulateThrow(world,player,weapon,cmd);
      brief.attempts++;
      if(!result?.point)continue;
      const choices=options.filter(q=>usefulThrow(result,{weapon,target:q},world));
      if(!choices.length)continue;
      choices.sort((x,y)=>flat(result.point,x)-flat(result.point,y));
      const target=choices[0],error=flat(result.point,target);
      const score=error+Math.min(1.5,.11*result.bounces)+.02*Math.abs(16-flat(target,a));
      accepted.push({score,record:[team,site,a.id,target.id,weapon,yaw,pitch,strength]});
      if(error<.55)break;
     }
     if(accepted.length>=3||tried.size>=5)break;
    }
    if(!accepted.length)continue;
    accepted.sort((x,y)=>x.score-y.score);
    const best=accepted[0].record;
    rows.push(best);
    // A different branch can become useful when the group splits or
    // a door closes. Keep one distinct alternative, never a timed script.
    const alternate=accepted.find(c=>flat(graph.nodes.get(c.record[3]),graph.nodes.get(best[3]))>=6);
    if(alternate)rows.push(alternate.record);
   }
  }
  brief.byRoute[team+'/'+site]=rows.length-start;
 }
 brief.choices=rows.length;
 console.log(JSON.stringify({signature:runtime.mapSignature,rows,brief}));
}
