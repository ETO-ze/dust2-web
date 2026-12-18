const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export const TOUCH_STYLE_KEY='dust2.touch-style.v2';
export function normalizeTouchStyle(v){
 const value=v||{};
 const travel=Number(value.travel);
 return {
  stick:value.stick==='fixed'?'fixed':'floating',
  travel:Number.isFinite(travel)?clamp(travel,.6,1.25):1,
  dragFire:value.dragFire!==false,
  sideFire:value.sideFire===true,
  crouch:value.crouch==='hold'?'hold':'toggle'
 };
}
// A moving origin allows full speed and short reversals even after a long swipe.
// Never clamp the *input* to the screen. A thumb landing at the bezel is neutral.
export function stickPosition(x,y,startX,startY,radius,floating=false){
 const length=Math.hypot(x-startX,y-startY);
 const r=Number.isFinite(radius)?Math.max(1,radius):52;
 if(floating&&length>r){
  startX=x-(x-startX)*r/length;
  startY=y-(y-startY)*r/length;
 }
 return {startX,startY,axes:joystickVector(x-startX,y-startY,r)};
}
export function stickVisual(center,box,width,height){
 // Allow the rim to touch the bezel while keeping the active thumb visible.
 const x=clamp(center.startX,box.width*.35,Math.max(box.width*.35,width-box.width*.35));
 const y=clamp(center.startY,box.height*.35,Math.max(box.height*.35,height-box.height*.35));
 return {x:x-box.left-box.width*.5,y:y-box.top-box.height*.5};
}
// Embedded Android engines can report a fine pointer before their first touch.
export function touchModeEnabled(mode,coarse,userAgent=''){
 return mode==='on'||mode==='auto'&&(coarse||/\bDustII(?:Android|Guest)\//.test(userAgent));
}
export function joystickVector(dx,dy,radius=52,deadzone=.12){
 const length=Math.hypot(dx,dy),strength=clamp((length/radius-deadzone)/(1-deadzone),0,1);
 return length?{right:dx/length*strength,forward:-dy/length*strength}:{right:0,forward:0};
}
export function touchLookDelta(dx,dy,shortSide,sensitivity=1,fov=90){
 const scale=Math.PI*.8/Math.max(240,shortSide)*sensitivity*Math.max(.06,Math.min(1,fov/90));
 return {yaw:-dx*scale,pitch:-dy*scale};
}
/** Pointer identity, not one global touch: movement, aim and fire can coexist. */
export class TouchInput {
 constructor({onAction=()=>{},onLook=()=>{},onCancel=()=>{},uniqueLook=false,fireSlop=0}={}){
  Object.assign(this,{onAction,onLook,onCancel,uniqueLook,fireSlop:clamp(Number(fireSlop)||0,0,8)});
  this.pointers=new Map();this.axes={forward:0,right:0};}
 begin(id,kind,x,y,{actions=[],radius=52,center=null,floating=false}={}){
  if(this.pointers.has(id)||kind==='move'&&[...this.pointers.values()].some(p=>p.kind==='move'))return false;
  const pointer={kind,x,y,startX:center?.x??x,startY:center?.y??y,radius,actions,floating};
  if(kind==='look'||kind==='fire'){
   pointer.view=true;
   pointer.threshold=kind==='fire'?this.fireSlop:0;
   if(!this.view)this.view=pointer;
  }
  this.pointers.set(id,pointer);
  if(kind==='move')this.stick=pointer;
  for(const action of actions)this.onAction(action,true,id);
  if(kind==='move')this.move(id,x,y);
  return true;
 }
 move(id,x,y){const p=this.pointers.get(id);if(!p)return;
  if(p.kind==='move'){
   const next=stickPosition(x,y,p.startX,p.startY,p.radius,p.floating);
   p.startX=next.startX;p.startY=next.startY;this.axes=next.axes;
  }
  if(p.view&&(!this.uniqueLook||this.view===p)){
   if(p.threshold>0){
    const dx=x-p.startX,dy=y-p.startY,length=Math.hypot(dx,dy);
    if(length>p.threshold){
     const k=(length-p.threshold)/length;
     p.threshold=0;
     this.onLook(dx*k,dy*k);
    }
   }else this.onLook(x-p.x,y-p.y);
  }
  p.x=x;p.y=y;
 }
 end(id,cancelled=false){const p=this.pointers.get(id);if(!p)return;
  if(cancelled){this.clear();return;}
  this.pointers.delete(id);if(p.kind==='move'){this.stick=null;this.axes={forward:0,right:0};}
  if(this.view===p){
   // The next finger kept updating its position while another finger
   // owned the camera. Start here, never replay the ignored motion.
   this.view=[...this.pointers.values()].find(q=>q.view);
   if(this.view){this.view.startX=this.view.x;this.view.startY=this.view.y;}
  }
  for(const action of p.actions)this.onAction(action,false,id);
 }
 clear(){const had=this.pointers.size;this.pointers.clear();this.view=null;this.stick=null;this.axes={forward:0,right:0};if(had)this.onCancel();}
}
export function normalizeTouch(value={}){
 value??={};
 return {mode:['on','off'].includes(value.mode)?value.mode:'auto',sensitivity:clamp(Number(value.sensitivity)||1,.4,2.5),size:clamp(Number(value.size)||1,.85,1.15)};
}
