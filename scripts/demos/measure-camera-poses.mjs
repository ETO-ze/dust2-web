import fs from 'node:fs';
import path from 'node:path';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {captureBotCamera} from '../../server/bot-camera.js';
import {recognizeCameraView} from '../../server/bot-yolo-vision.js';
import {segmentIntersectsSmoke} from '../../server/grenades.js';
const [input,mapRoot,output]=process.argv.slice(2);
const data=JSON.parse(fs.readFileSync(input,'utf8')),map=loadPrivateMapRuntime(path.join(mapRoot,data.map));
const report={source:data.source,gameFrames:data.frames.length,visibleVictims:0,recognizedVictims:0};
for(const f of data.frames){
  const players=new Map(f.actors.map(p=>[p.id,p])),p=players.get(f.observer),v=players.get(f.victim);
  if(!p||!v||p.team===v.team)continue;
  const room={players,visibleToBot:(a,b)=>map.world.clearSight(a,b)&&!f.smokes.some(s=>segmentIntersectsSmoke(a,b,s))};
  const frame=captureBotCamera(room,p,f.actors.filter(q=>q.team!==p.team),{fovea:true});
  const views=[frame,frame.fovea].filter(Boolean);
  if(!views.some(view=>view.boxes.some(b=>b.body.id===v.id)))continue;
  report.visibleVictims++;
  const detections=await Promise.all(views.map(view=>recognizeCameraView(view,p.team)));
  if(detections.some(d=>d.has(v.id)))report.recognizedVictims++;
}
fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(report);
