import {Worker} from 'node:worker_threads';
import {captureBotCamera} from './bot-camera.js';
import {recognizeOpponents as legacyVision} from './grid-vision.js';
import {angleDifference} from './bot-aim.js';

const queue=new Map(),states=new WeakMap();
let worker=null,ready=false,serial=0,retryAt=0;
function start(){
  if(worker||performance.now()<retryAt)return;
  const instance=new Worker(new URL('./bot-yolo-worker.js',import.meta.url),{execArgv:[]});
  worker=instance;
  function fail(error){
    if(worker!==instance)return;
    worker=null;ready=false;retryAt=performance.now()+30000;
    for(const item of queue.values())item.reject(error);queue.clear();
    console.warn('Bot camera worker unavailable:',error.message);
  }
  instance.on('error',fail);
  instance.on('exit',code=>fail(Error('Camera worker exited ('+code+')')));
  instance.on('message',message=>{
    if(message.ready){ready=true;if(!queue.size)instance.unref();return;}
    const item=queue.get(message.id);if(!item)return;
    queue.delete(message.id);
    if(message.error)item.reject(Error(message.error));else item.resolve(message.boxes);
    if(!queue.size)instance.unref();
  });
  instance.unref();
}
export function inferBotFrame(frame){
  start();
  if(!worker||queue.size>=16)return Promise.reject(Error('Bot camera busy'));
  const id=++serial;
  return new Promise((resolve,reject)=>{
    queue.set(id,{resolve,reject});worker.ref();
    worker.postMessage({id,pixels:frame.pixels},[frame.pixels.buffer]);
  });
}
function matchDetections(detections,frame,team){
  const found=new Map();
  for(const d of detections){
    if(d.team===team)continue;
    let best=null,bestScore=.18;
    for(const b of frame.boxes){
      if(b.body.team!==d.team||found.has(b.body.id))continue;
      const area=Math.max(0,Math.min(b.x2,d.x2)-Math.max(b.x1,d.x1))*Math.max(0,Math.min(b.y2,d.y2)-Math.max(b.y1,d.y1));
      const iou=area/Math.max(1,(b.x2-b.x1)*(b.y2-b.y1)+(d.x2-d.x1)*(d.y2-d.y1)-area);
      if(iou>bestScore){best=b;bestScore=iou;}
    }
    if(best)found.set(best.body.id,best.body.life);
  }
  return found;
}
export async function recognizeCameraView(view,team){
  return matchDetections(await inferBotFrame(view),view,team);
}
export function recognizeOpponents(room,p,candidates){
  if(!room.gridVision)return candidates;
  const now=room.clock();
  if(p.alive===false||p.controllerId||p.controlledBy||now<(p.flashBlindUntil||0)||!candidates.length){states.delete(p);return [];}
  start();if(!ready)return legacyVision(room,p,candidates);
  let s=states.get(p);
  if(!s||s.life!==p.lifeId||s.round!==room.round?.number||s.team!==p.team){
    s={life:p.lifeId,round:room.round?.number,team:p.team,pending:false};states.set(p,s);
  }
  if(!s.pending&&queue.size<=14){
    const frame=captureBotCamera(room,p,candidates,{fovea:true});
    const views=frame.fovea?[frame,frame.fovea]:[frame];
    const yaw=p.yaw||0,pitch=p.pitch||0;s.pending=true;
    Promise.all(views.map(view=>recognizeCameraView(view,p.team))).then(results=>{
      if(states.get(p)!==s)return;
      s.result={at:now,yaw,pitch,found:new Map(results.flatMap(found=>[...found]))};
      const stats=room.botVisionStats||={frames:0,detections:0};
      stats.frames++;stats.detections+=s.result.found.size;
    }).catch(()=>{s.result=null;}).finally(()=>{s.pending=false;});
  }
  const r=s.result;
  if(!r||now-r.at>530||Math.abs(angleDifference(p.yaw||0,r.yaw))>.65||Math.abs((p.pitch||0)-r.pitch)>.4)return [];
  return candidates.filter(q=>r.found.has(q.id)&&r.found.get(q.id)===q.lifeId);
}
