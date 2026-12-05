import {eyePosition} from '../shared/aim.js';
import {getWeapon} from '../shared/weapons.js';

// A low-cost local camera pass. These are the two cloth/vest palettes of the
// game's flat agent renderer. The neural network receives RGB pixels only.
export const CAMERA_WIDTH=128, CAMERA_HEIGHT=96;
export const CAMERA_PALETTE=[[64,67,68],[98,137,172],[52,75,98],[46,61,77],
  [202,157,108],[102,84,73],[85,65,52]];

export function rasterCamera(bodies) {
  const w=CAMERA_WIDTH,h=CAMERA_HEIGHT,pixels=new Uint8Array(w*h),owners=new Uint8Array(w*h);
  const sorted=bodies.slice().sort((a,b)=>b.depth-a.depth);
  for(const [index,b] of sorted.entries()){
    const left=Math.max(0,Math.floor(b.cx-b.width/2)),right=Math.min(w,Math.ceil(b.cx+b.width/2));
    const top=Math.max(0,Math.floor(b.cy-b.height/2)),bottom=Math.min(h,Math.ceil(b.cy+b.height/2));
    const color=b.team==='CT'?1:4;
    for(let y=top;y<bottom;y++){
      const v=(y+.5-b.cy)/b.height+.5;
      const part=v<.24?0:v<.68?1:2;
      if(v<0||v>=1||!b.parts[part])continue;
      for(let x=left;x<right;x++){
        const u=Math.abs((x+.5-b.cx)/b.width);
        if(u>(part===0?.29:part===1?.5:.32)||part===2&&u<.05&&b.width>4)continue;
        const i=y*w+x;
        pixels[i]=color+(part===2?1:part===0&&v>.10&&v<.18?2:v>.42&&v<.57&&u<.30?1:0);
        owners[i]=index+1;
      }
    }
  }
  // Bounds count only the pixels left visible after depth ordering. They are used
  // for training labels or associating detections with simulation entities.
  const bounds=sorted.map(body=>({body,x1:w,y1:h,x2:0,y2:0,count:0}));
  for(let i=0;i<owners.length;i++)if(owners[i]){
    const box=bounds[owners[i]-1],x=i%w,y=Math.floor(i/w);
    box.x1=Math.min(box.x1,x);box.x2=Math.max(box.x2,x+1);
    box.y1=Math.min(box.y1,y);box.y2=Math.max(box.y2,y+1);box.count++;
  }
  return {pixels,boxes:bounds.filter(b=>b.count>=2)};
}

export function captureBotCamera(room,observer,candidates,{fovea=false}={}){
  const eye=eyePosition(observer),yaw=observer.yaw||0,pitch=observer.pitch||0;
  const zoom=getWeapon(observer.weapon)?.zoomFovs?.[observer.zoomLevel||0]||90;
  const focal=CAMERA_WIDTH/(2*Math.tan(zoom*Math.PI/360));
  const candidatesById=new Set(candidates.map(p=>p.id));
  const participants=room.players?room.players.values():candidates;
  const bodies=[];
  for(const p of participants){
    if(p.id===observer.id||p.alive===false||p.team!==observer.team&&!candidatesById.has(p.id))continue;
    const dx=p.x-eye.x,dz=p.z-eye.z,height=p.crouch?1.1:1.8,dy=p.y+height/2-eye.y;
    const forward=-dx*Math.sin(yaw)-dz*Math.cos(yaw);
    const depth=forward*Math.cos(pitch)+dy*Math.sin(pitch);
    if(depth<.22||depth>110)continue;
    const scale=focal/depth;
    const body={id:p.id,life:p.lifeId,team:p.team,depth,cx:CAMERA_WIDTH/2+(dx*Math.cos(yaw)-dz*Math.sin(yaw))*scale,
      cy:CAMERA_HEIGHT/2-(dy*Math.cos(pitch)-forward*Math.sin(pitch))*scale,
      height:Math.max(2,height*scale),width:Math.max(1.65,.57*scale)};
    if(body.cx+body.width/2<0||body.cx-body.width/2>=CAMERA_WIDTH||
       body.cy+body.height/2<0||body.cy-body.height/2>=CAMERA_HEIGHT)continue;
    body.parts=[.89,.58,.25].map(f=>room.visibleToBot(eye,{x:p.x,y:p.y+height*f,z:p.z}));
    if(body.parts.some(Boolean))bodies.push(body);
  }
  const frame=rasterCamera(bodies);
  if(fovea){
    // Fixed forward high-acuity pass, independent of enemy IDs and mouse input.
    // Project the same visible surfaces again, preserving detail lost at 1–2 pixels.
    const factor=3.6,scaled=[];
    for(const b of bodies){
      const cx=CAMERA_WIDTH/2+(b.cx-CAMERA_WIDTH/2)*factor,cy=CAMERA_HEIGHT/2+(b.cy-CAMERA_HEIGHT/2)*factor;
      const height=b.height*factor,width=b.width*factor;
      if(cx+width/2<0||cx-width/2>=CAMERA_WIDTH||cy+height/2<0||cy-height/2>=CAMERA_HEIGHT)continue;
      scaled.push({...b,cx,cy,height,width});
    }
    if(scaled.length)frame.fovea=rasterCamera(scaled);
  }
  return frame;
}
