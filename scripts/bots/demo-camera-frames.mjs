// Rasterize recorded game poses through the same map collision and camera as the local bots.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {gunzipSync,deflateSync} from 'node:zlib';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {captureBotCamera,CAMERA_WIDTH,CAMERA_HEIGHT,CAMERA_PALETTE} from '../../server/bot-camera.js';
import {segmentIntersectsSmoke} from '../../server/grenades.js';
const [lab,maps,out,onlySplit,onlyMap]=process.argv.slice(2);
if(!out)throw Error('Usage: node scripts/bots/demo-camera-frames.mjs <bot-lab> <maps-v1> <output>');
const catalog=JSON.parse(fs.readFileSync(path.join(lab,'catalog.json'))),dst=path.resolve(out);
fs.mkdirSync(dst,{recursive:true});
const groups=new Map();
for(const row of catalog){
 if(!row.source.endsWith('.dem'))continue;
 const series=row.source.toLowerCase().replace(/-m[1-9]-.+$/,'');
 if(!groups.has(series))groups.set(series,[]);
 groups.get(series).push(row);
}
const series=[...groups.keys()].sort();
if(series.length<3)throw Error('Camera fine-tuning needs three independent native demo series.');
const assignments={train:series.slice(1,-1),val:[series.at(-1)],test:[series[0]]};
const max={train:820,val:240,test:240},stats={};
for(const [split,selections] of Object.entries(assignments)){
 if(onlySplit&&split!==onlySplit)continue;
 const samples=[],labels=[],roundKeys=new Set(),perMap={};let blanks=0;
 const rows=selections.flatMap(key=>groups.get(key)),byMap=Map.groupBy(rows,r=>r.map);
 for(const [map,rounds] of byMap){
  if(onlyMap&&map!==onlyMap)continue;
  if(!onlyMap){
   const encoded=execFileSync(process.execPath,[fileURLToPath(import.meta.url),lab,maps,out,split,map],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','inherit']});
   const part=JSON.parse(encoded);samples.push(Buffer.from(part.data,'base64'));labels.push(...part.labels);blanks+=part.blanks;perMap[map]=part.labels.length;for(const k of part.keys)roundKeys.add(k);continue;
  }
  const runtime=loadPrivateMapRuntime(path.join(maps,map));const quota=Math.floor(max[split]/byMap.size);let count=0;
  for(const row of rounds){
   const r=JSON.parse(gunzipSync(fs.readFileSync(path.join(lab,'rounds',row.key+'.json.gz')))),ids=Object.keys(r.players);
   const clouds=r.events.filter(e=>e[1]==='effect'&&e[3].includes('smoke')&&Array.isArray(e[4]));
   const record=(i,who)=>{
    const tick=r.first+i*r.step,actors=[];
    for(const id of ids){
     const f=r.players[id].frames[i];if(!f||f[5]<=0)continue;
     actors.push({id,lifeId:1,team:r.players[id].side,alive:true,crouch:(f[6]||0)>=.5,weapon:f[7],zoomLevel:f[8]||0,x:f[0],y:f[1],z:f[2],yaw:(f[3]-90)*Math.PI/180,pitch:-f[4]*Math.PI/180});
    }
    const p=actors.find(a=>a.id===who);if(!p)return;
    const smoke=clouds.filter(e=>e[0]<=tick&&tick-e[0]<18*r.rate).map(e=>({pos:{x:e[4][0],y:e[4][1]+1.3,z:e[4][2]},radius:4.5}));
    const room={players:new Map(actors.map(a=>[a.id,a])),visibleToBot:(a,b)=>runtime.world.clearSight(a,b)&&!smoke.some(s=>segmentIntersectsSmoke(a,b,s))};
    const frame=captureBotCamera(room,p,actors.filter(a=>a.team!==p.team),{fovea:true});
    for(const view of [frame,frame.fovea].filter(Boolean)){
     if(count>=quota||samples.length>=max[split])return;
     if(!view.boxes.length){if(blanks>=Math.max(2,samples.length*.15))continue;blanks++;}
     samples.push(Buffer.from(view.pixels));labels.push(view.boxes.map(b=>[b.body.team==='CT'?0:1,b.x1,b.y1,b.x2,b.y2]));
     roundKeys.add(row.key);count++;
    }
   };
   // Spread observations across rounds, including quiet periods and the approach to recorded contact.
   const quotaRound=Math.max(3,Math.ceil(quota/rounds.length)),before=count;
   const moments=r.events.filter(e=>e[1]==='shot'||e[1]==='kill');
   if(moments.length){
    const stride=Math.max(1,Math.floor(moments.length/(quotaRound+1)));
    for(let j=row.number%stride;j<moments.length&&count-before<quotaRound;j+=stride){
     const e=moments[j],i=Math.max(0,Math.floor((e[0]-r.first-r.rate*.25)/r.step));record(i,String(e[2]));
    }
   }
   if(count<quota)record(Math.floor((r.last-r.first)/r.step/2),ids[row.number%ids.length]);
  }
  perMap[map]=count;
 }
 if(onlyMap){process.stdout.write(JSON.stringify({data:Buffer.concat(samples).toString('base64'),labels,blanks,keys:[...roundKeys]}));process.exit(0);}
 if(labels.length<60||labels.filter(x=>x.length).length<30)throw Error('Too few visible samples for '+split);
 fs.writeFileSync(path.join(dst,split+'.deflate'),deflateSync(Buffer.concat(samples)));
 fs.writeFileSync(path.join(dst,split+'.json'),JSON.stringify(labels));
 stats[split]={series:selections,maps:perMap,rounds:roundKeys.size,frames:labels.length,empty:blanks};console.log(split,JSON.stringify(stats[split]));
}
fs.writeFileSync(path.join(dst,'camera.json'),JSON.stringify({frameSchema:2,width:CAMERA_WIDTH,height:CAMERA_HEIGHT,palette:CAMERA_PALETTE,split:stats}));
