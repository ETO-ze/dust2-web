// Measure the deployed room-camera ONNX using its real WASM inference and NMS.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {inflateSync} from 'node:zlib';
const folder=process.argv[2],results=process.argv[3];
const model=await fs.readFile(new URL('../../server/data/bot-camera.onnx',import.meta.url));
const meta=JSON.parse(await fs.readFile(path.join(folder,'camera.json')));
const thresholds=[.06,.09,.12,.15,.17,.20,.24,.28,.34,.4];
const worker=new Worker(new URL('../../server/bot-yolo-worker.js',import.meta.url),{workerData:{calibration:true}});
let waiting,serial=0;
worker.on('message',m=>{if(waiting){const done=waiting;waiting=null;if(m.error)done.reject(Error(m.error));else done.resolve(m);}});
worker.on('error',e=>waiting?.reject(e));
function next(){return new Promise((resolve,reject)=>{waiting={resolve,reject};});}
function overlap(a,b){
 const area=Math.max(0,Math.min(a.x2,b[3])-Math.max(a.x1,b[1]))*Math.max(0,Math.min(a.y2,b[4])-Math.max(a.y1,b[2]));
 return area/Math.max(1,(a.x2-a.x1)*(a.y2-a.y1)+(b[3]-b[1])*(b[4]-b[2])-area);
}
async function measure(split,levels){
 const labels=JSON.parse(await fs.readFile(path.join(folder,split+'.json')));
 const pixels=inflateSync(await fs.readFile(path.join(folder,split+'.deflate'))),stride=meta.width*meta.height;
 if(pixels.length!==labels.length*stride)throw Error('Incomplete camera split');
 const rows=levels.map(threshold=>({threshold,frames:labels.length,tp:0,fp:0,fn:0,emptyFalse:0}));
 for(const [i,truth] of labels.entries()){
  const input=new Uint8Array(pixels.subarray(i*stride,(i+1)*stride)),pending=next();
  worker.postMessage({id:++serial,pixels:input},[input.buffer]);const {boxes}=await pending;
  for(const row of rows){
   const matched=new Set();
   for(const b of boxes.filter(b=>b.score>=row.threshold)){
    let best=-1,score=.5;
    for(const [j,t] of truth.entries()){
     if(matched.has(j)||b.team!==(t[0]===0?'CT':'T'))continue;
     const iou=overlap(b,t);if(iou>=score){score=iou;best=j;}
    }
    if(best<0)row.fp++;else{matched.add(best);row.tp++;}
   }
   row.fn+=truth.length-matched.size;
   if(!truth.length&&boxes.some(b=>b.score>=row.threshold))row.emptyFalse++;
  }
 }
 for(const r of rows){
  r.precision=r.tp/Math.max(1,r.tp+r.fp);r.recall=r.tp/Math.max(1,r.tp+r.fn);
  r.f1=2*r.tp/Math.max(1,2*r.tp+r.fp+r.fn);
 }
 return rows;
}
try{
 await next();
 const val=await measure('val',thresholds),baseline=val.find(r=>r.threshold===.17);
 const eligible=val.filter(r=>r.precision>=baseline.precision-.015&&r.emptyFalse<=baseline.emptyFalse+1);
 const best=eligible.sort((a,b)=>b.f1-a.f1||Math.abs(a.threshold-.17)-Math.abs(b.threshold-.17))[0];
 const pick=best.f1>=baseline.f1+.015?best.threshold:.17;
 const test=await measure('test',[...new Set([.17,pick])]),original=test[0],candidate=test.at(-1);
 const accepted=pick!==.17&&original.frames>=100&&candidate.f1>=original.f1+.01&&candidate.recall>original.recall&&
  candidate.precision>=original.precision-.015&&candidate.emptyFalse<=original.emptyFalse+1;
 const data={schema:1,modelSha256:createHash('sha256').update(model).digest('hex'),threshold:accepted?pick:.17,
  validationPick:pick,accepted,validation:val,test,split:meta.split};
 await fs.writeFile(results,JSON.stringify(data,null,2));console.log(JSON.stringify({pick,accepted,test}));
}finally{await worker.terminate();}

