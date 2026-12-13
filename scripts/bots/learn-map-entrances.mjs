/** Compile likely approach lanes offline from local recordings and physically audited NAV routes. */
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {navigationPortal} from '../../server/map-tactical-graph.js';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';
const [root,observations,out,id]=process.argv.slice(2);
if(!out)throw Error('usage: node scripts/bots/learn-map-entrances.mjs mapRoot observations output [map]');
if(!id){
 for(const map of PERFORMANCE_MAPS){
  const child=spawnSync(process.execPath,[process.argv[1],root,observations,out,map.id],{stdio:'inherit'});
  if(child.status!==0)process.exit(child.status??1);
 }
 process.exit(0);
}
const {graph,meta,identity}=loadPrivateMapRuntime(path.join(root,id),{id});
const inputs=fs.readdirSync(observations).filter(n=>n.endsWith('.json')).map(n=>JSON.parse(fs.readFileSync(path.join(observations,n)))).filter(d=>d.map===id);
const dist=(a,b)=>Math.hypot(a.x-b.x,1.8*(a.y-b.y),a.z-b.z);
const round=x=>Math.round(x*100)/100;
const teams={};
let routes=0;
for(const team of ['CT','T']){
 const cells=new Map();
 function visit(p,value,demo=false){
  const k=[Math.floor(p.x/2.75),Math.floor(p.y/1.55),Math.floor(p.z/2.75)].join('/');
  const cell=cells.get(k)||{value:0,samples:0,point:p};cell.value+=value;cell.samples+=Number(demo);cells.set(k,cell);
 }
 const spawns=meta.spawns[team];
 const anchors=[spawns[0],spawns[Math.floor(spawns.length/2)],meta.sites.A,meta.sites.B];
 for(const stand of anchors)for(const dest of Object.values(meta.sites)){
  if(dist(stand,dest)<4)continue;
  for(const route of graph.alternatives(stand,dest,3)){
   routes++;
   for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],portal=navigationPortal(a,b);
    if(portal&&Math.abs(portal.y-b.y)<1.1)visit(portal,portal.width<3.4?2:1);
    else visit(b,1);
   }
  }
 }
 for(const rec of inputs)for(const obs of rec.watches||[]){
  if(obs.team!==team||!obs.stand)continue;
  const [x,y,z]=obs.stand,p={x:x*.0254,y:z*.0254,z:-y*.0254},spot=graph.nearest(p);
  if(spot&&dist(spot,p)<3)visit(spot,3,true);
 }
 teams[team]=[...cells.values()].sort((a,b)=>b.value-a.value).map(c=>[round(c.point.x),round(c.point.y),round(c.point.z),Math.min(12,c.value),Math.min(8,c.samples)]);
}
const file=fs.existsSync(out)?JSON.parse(fs.readFileSync(out)):{version:1,maps:{}};
file.maps[id]={source:meta.sourceSha256,nav:identity.navigationSha256,routes,recordings:inputs.map(d=>d.sha256),teams};
const next=out+'.tmp';fs.writeFileSync(next,JSON.stringify(file)+'\n');fs.renameSync(next,out);
console.log(id,routes,'routes',teams.CT.length,teams.T.length,'approach samples');
