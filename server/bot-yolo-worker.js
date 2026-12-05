import {parentPort,workerData} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import * as ort from 'onnxruntime-web/wasm';
import {CAMERA_WIDTH as W,CAMERA_HEIGHT as H,CAMERA_PALETTE} from './bot-camera.js';

ort.env.wasm.numThreads=1;
const model=await readFile(new URL('./data/bot-camera.onnx',import.meta.url));
let threshold=.17;
if(workerData?.calibration===true)threshold=.06;
else{
 try{
  const tuning=JSON.parse(await readFile(new URL('../artifacts/bot-lab/camera-thresholds.json',import.meta.url),'utf8'));
  if(tuning.schema===1&&tuning.modelSha256===createHash('sha256').update(model).digest('hex')&&
     Number.isFinite(tuning.threshold)&&tuning.threshold>=.06&&tuning.threshold<=.45)threshold=tuning.threshold;
 }catch{}
}
const session=await ort.InferenceSession.create(model,{executionProviders:['wasm']});
const rgb=new Float32Array(3*W*H);
const palette=CAMERA_PALETTE.map(color=>color.map(byte=>byte/255));
const input=new ort.Tensor('float32',rgb,[1,3,H,W]);

function overlap(a,b){
  const intersection=Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1))*Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
  return intersection/Math.max(.001,(a.x2-a.x1)*(a.y2-a.y1)+(b.x2-b.x1)*(b.y2-b.y1)-intersection);
}
async function detect(pixels){
  for(let i=0;i<pixels.length;i++){
    const color=palette[pixels[i]];
    rgb[i]=color[0];rgb[i+W*H]=color[1];rgb[i+2*W*H]=color[2];
  }
  const outputs=await session.run({[session.inputNames[0]]:input});
  const tensor=outputs[session.outputNames[0]],n=tensor.dims[2],d=tensor.data,boxes=[];
  for(let i=0;i<n;i++){
    const ct=d[4*n+i],t=d[5*n+i],score=Math.max(ct,t);
    if(score<threshold)continue;
    const x=d[i],y=d[n+i],halfW=d[2*n+i]/2,halfH=d[3*n+i]/2;
    boxes.push({team:ct>=t?'CT':'T',score,x1:x-halfW,y1:y-halfH,x2:x+halfW,y2:y+halfH});
  }
  const keep=[];
  for(const box of boxes.sort((a,b)=>b.score-a.score)){
    if(!keep.some(k=>k.team===box.team&&overlap(k,box)>.45))keep.push(box);
    if(keep.length>=16)break;
  }
  tensor.dispose();
  return keep;
}
// WASM uses a shared input tensor. Serialize runs even when several rooms request frames.
let next=Promise.resolve();
parentPort.on('message',({id,pixels})=>{
  next=next.then(async()=>parentPort.postMessage({id,boxes:await detect(pixels)}))
    .catch(error=>parentPort.postMessage({id,error:String(error.message)}));
});
parentPort.postMessage({ready:true});
