import {accuracyForShot, sampleShotDirection, STANDING_EYE_HEIGHT} from './aim.js';
import {getWeapon} from './weapons.js';
import {clampLookPitch} from './cs2-settings.js';
import {smoothBotAim,angleDifference} from '../server/bot-aim.js';

export const RANGE_SECONDS=60;
export const DRILLS={mixed:'混合对枪',strafe:'移动跟枪',peek:'掩体探身',trade:'连续补枪'};
export const SECTORS=['北','西北','西','西南','南','东南','东','东北'];
const TAU=Math.PI*2;
const rifle=getWeapon('ak47');
const unit=(a)=>({x:-Math.sin(a),z:-Math.cos(a)});
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const DEG=180/Math.PI;
const practiceSectors=arc=>arc===90?[0,7]:arc===180?[6,7,0,1]:[0,1,2,3,4,5,6,7];
const shuffled=(list,rng)=>{
  const result=[...list];
  for(let i=result.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[result[i],result[j]]=[result[j],result[i]];}
  return result;
};
// Match the actual drawn geometry. Cover is solid for incoming and outgoing shots.
function boxHit(o,d,center,half){
  let min=0,max=Infinity;
  for(const k of ['x','y','z']){
    const off=center[k]-o[k];
    if(Math.abs(d[k])<1e-9){if(Math.abs(off)>half[k])return Infinity;continue;}
    const a=(off-half[k])/d[k],b=(off+half[k])/d[k];
    min=Math.max(min,Math.min(a,b));max=Math.min(max,Math.max(a,b));
    if(max<min)return Infinity;
  }
  return min;
}
function sphereHit(o,d,c,r){
  const x=o.x-c.x,y=o.y-c.y,z=o.z-c.z,t=-(x*d.x+y*d.y+z*d.z);
  const q=t*t-(x*x+y*y+z*z-r*r);
  return t>=0&&q>=0?t-Math.sqrt(q):Infinity;
}
export const bodyHalf={x:.28,y:.67,z:.23},headRadius=.205,headY=1.62;
const center=(p,h)=>({x:p.x,y:h,z:p.z});
const direction=(from,to)=>{
  const x=to.x-from.x,y=to.y-from.y,z=to.z-from.z,d=Math.hypot(x,y,z);
  return {x:x/d,y:y/d,z:z/d};
};
export function rangeCovers(offset=0){
  return Array.from({length:8},(_,i)=>{
    const a=TAU*i/8+offset,dir=unit(a);
    return {x:dir.x*8,y:1.05,z:dir.z*8,yaw:a,half:{x:1.22,y:1.05,z:.43}};
  });
}
function wallDistance(o,d,covers){
  let nearest=Infinity;
  for(const c of covers){
    const cs=Math.cos(c.yaw),sn=Math.sin(c.yaw),x=o.x-c.x,z=o.z-c.z;
    const local={x:cs*x-sn*z,y:o.y-c.y,z:sn*x+cs*z};
    nearest=Math.min(nearest,boxHit(local,{x:cs*d.x-sn*d.z,y:d.y,z:sn*d.x+cs*d.z},{x:0,y:0,z:0},c.half));
  }
  return nearest;
}
function see(from,to,covers){
  const d=direction(from,to);
  return wallDistance(from,d,covers)>Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z)-.015;
}
export class DuelRange{
  constructor({mode='mixed',random=Math.random,arc=360,headOnly=false,stationary=false,opponent=null}={}){
    this.mode=Object.hasOwn(DRILLS,mode)?mode:'mixed';this.random=random;
    this.arc=[90,180,360].includes(arc)?arc:360;
    this.headOnly=headOnly;this.stationary=stationary;this.opponent=opponent;
    this.aspect=16/9;this.samples=[];
    this.player={x:0,y:0,z:0,yaw:0,pitch:0,vx:0,vz:0,grounded:true,crouch:false};
    this.coverRotation=this.arc<360?TAU/16:0;
    this.covers=rangeCovers(this.coverRotation);this.targets=[];this.time=0;this.nextWave=.3;this.cooldown=0;this.serial=0;
    this.bag=[];this.drills=[];this.health=100;this.recoverAt=0;this.lastHit=-5;this.lastHurt=-5;this.lastShot=-5;
    this.stats={shots:0,hits:0,kills:0,heads:0,deaths:0,reactions:[],sectors:new Set()};
    this.cue=null;this.done=false;
  }
  move(forward,side,dt){
    const p=this.player,k=Math.max(1,Math.hypot(forward,side)),c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    p.vx=(side*c-forward*s)*4.4/k;p.vz=(-forward*c-side*s)*4.4/k;
    p.x+=p.vx*dt;p.z+=p.vz*dt;
    const radius=Math.hypot(p.x,p.z);
    if(radius>4.5){p.x*=4.5/radius;p.z*=4.5/radius;}
  }
  spawn(){
    if(!this.bag.length)this.bag=shuffled(practiceSectors(this.arc),this.random);
    if(!this.drills.length)this.drills=shuffled(['strafe','peek','trade'],this.random);
    const sector=this.bag.pop(),kind=this.mode==='mixed'?this.drills.pop():this.mode;
    this.stats.sectors.add(sector);
    const angle=sector*TAU/8+this.coverRotation,dir=unit(angle),lat={x:Math.cos(angle),z:-Math.sin(angle)};
    this.cue={sector,yaw:angle,time:this.time};
    const count=kind==='trade'?2:1;
    for(let i=0;i<count;i++){
      const distance=kind==='peek'?11:11+this.random()*6,sign=(sector%2?1:-1)*(i?-1:1);
      const start=this.time+i*.55;
      this.targets.push({id:++this.serial,sector,dir,lat,distance,kind,sign,start,visibleSince:null,
        hp:100,x:dir.x*distance,z:dir.z*distance,nextAttack:start+2+this.random()*.55});
    }
  }
  sight(t,from=center(this.player,STANDING_EYE_HEIGHT)){
    return see(from,center(t,headY),this.covers)||see(from,center(t,.95),this.covers);
  }
  visibleAngle(t){
    if(this.time<t.start)return null;
    const p=this.player,o=center(p,STANDING_EYE_HEIGHT),sy=Math.sin(p.yaw),cy=Math.cos(p.yaw);
    const sp=Math.sin(p.pitch),cp=Math.cos(p.pitch);
    let best=null;
    for(const y of (this.headOnly?[headY]:[headY,1.02])){
      const target=center(t,y),d=direction(o,target),right=cy*d.x-sy*d.z,plane=-sy*d.x-cy*d.z;
      const up=cp*d.y-sp*plane,front=cp*plane+sp*d.y;
      // The main game's 90-degree reference FOV has a vertical half-tangent of 3/4.
      if(front<=0||Math.abs(right)>front*.75*this.aspect||Math.abs(up)>front*.75||!see(o,target,this.covers))continue;
      const delta={angle:Math.acos(clamp(front,-1,1))*DEG,
        yaw:angleDifference(p.yaw,Math.atan2(-d.x,-d.z))*DEG,pitch:(p.pitch-Math.asin(d.y))*DEG};
      if(!best||delta.angle<best.angle)best=delta;
    }
    return best;
  }
  observeExposure(t){
    const aim=this.visibleAngle(t);
    if(aim){
      if(!t.contact||(!t.measured&&this.time-t.contact.lastSeen>.20))
        t.contact={at:this.time,initialAngle:aim.angle,lastSeen:this.time,travel:0,onset:null,advancingSince:null,progress:0};
      t.contact.lastSeen=this.time;
      t.visibleSince??=this.time;
    }
    return aim;
  }
  look(delta){
    const p=this.player,oldPitch=p.pitch;
    const before=this.targets.map(t=>this.observeExposure(t));
    p.yaw+=delta.yaw;p.pitch=clampLookPitch(p.pitch+delta.pitch);
    const travel=Math.hypot(delta.yaw*Math.cos(oldPitch),p.pitch-oldPitch)*DEG;
    this.targets.forEach((t,i)=>{
      const after=this.observeExposure(t),c=t.contact;
      if(t.measured||!before[i]||!after||!c)return;
      if(c.onset===null){
        const progress=before[i].angle-after.angle;
        if(progress>0){
          c.advancingSince??=this.time;c.progress+=progress;
          if(c.progress>.025)c.onset=c.advancingSince;
        }else if(progress<0){c.advancingSince=null;c.progress=0;}
      }
      if(c.onset!==null)c.travel+=travel;
    });
  }
  measureShot(hit){
    const active=this.targets.map(t=>({t,aim:this.observeExposure(t)})).filter(v=>v.aim);
    const selected=active.find(v=>v.t===hit)||active.sort((a,b)=>a.aim.angle-b.aim.angle)[0];
    if(!selected||selected.t.measured)return;
    const {t,aim}=selected,c=t.contact;
    t.measured=true;
    const duration=this.time-(c.onset??this.time);
    this.samples.push({reactionMs:c.onset===null?null:1000*(c.onset-c.at),firstShotMs:1000*(this.time-c.at),
      initialAngle:c.initialAngle,errorDeg:aim.angle,aimBias:aim.yaw,pitchBias:aim.pitch,
      turnSpeed:duration>.012&&c.travel>.2?c.travel/duration:null,moveAtShot:Math.hypot(this.player.vx,this.player.vz)});
  }
  opponentShot(t,dt){
    const style=this.opponent,p=this.player;
    const aim=Math.atan2(t.x-p.x,t.z-p.z);
    if(!this.sight(t)){t.acquired=null;return false;}
    if(t.acquired==null){
      t.acquired=this.time;t.nextAttack=this.time+style.firstShot;
      t.aimYaw=aim+t.sign*.42;t.aimPitch=0;
    }
    if(this.time<t.acquired+style.delay)return false;
    const d=angleDifference(aim+style.yawBias,t.aimYaw);
    t.aimYaw+=clamp(d,-style.turn*dt,style.turn*dt);
    if(this.time<t.nextAttack)return false;
    t.nextAttack=this.time+.50;
    const yaw=t.aimYaw+(this.random()-.5)*2*style.spread;
    const pitch=style.pitchBias+(this.random()-.5)*2*style.spread;
    const dir={x:-Math.sin(yaw)*Math.cos(pitch),y:Math.sin(pitch),z:-Math.cos(yaw)*Math.cos(pitch)};
    const o=center(t,1.2),hit=boxHit(o,dir,center(p,1.04),{x:.28,y:.74,z:.28});
    t.firedAt=this.time;
    return Number.isFinite(hit)&&hit<wallDistance(o,dir,this.covers);
  }
  tick(dt,{forward=0,side=0}={}){
    if(this.done)return;
    dt=Math.max(0,Math.min(.05,dt));this.time=Math.min(RANGE_SECONDS,this.time+dt);
    if(this.time>=RANGE_SECONDS){this.done=true;return;}
    if(this.time<this.recoverAt)return;
    this.move(forward,side,dt);
    if(!this.targets.length&&this.time>=this.nextWave)this.spawn();
    for(const t of this.targets){
      const age=this.time-t.start;
      if(age<0)continue;
      const pace=this.opponent?clamp(this.opponent.moveAtShot/2.5,.25,1.5):1;
      const offset=this.stationary?3.75:t.kind==='peek'?clamp((age-.25)*3,0,3.4):
        3.7+.95*Math.sin(age*(t.kind==='strafe'?2.5:1.15)*pace);
      const x=t.dir.x*t.distance+t.lat.x*t.sign*offset,z=t.dir.z*t.distance+t.lat.z*t.sign*offset;
      t.vx=dt?clamp((x-t.x)/dt,-6,6):0;t.vz=dt?clamp((z-t.z)/dt,-6,6):0;t.x=x;t.z=z;
      this.observeExposure(t);
      const incoming=this.opponent?this.opponentShot(t,dt):this.time>=t.nextAttack&&this.sight(t);
      if(incoming){
        if(!this.opponent){t.nextAttack=this.time+.95;t.firedAt=this.time;}
        this.health-=19;this.lastHurt=this.time;
        if(this.health<=0){
          this.stats.deaths++;this.targets=[];this.health=100;
          this.recoverAt=this.time+.9;this.nextWave=this.recoverAt+.15;
          this.player.x=this.player.z=0;break;
        }
      }
    }
  }
  fire(deliberate=true){
    if(this.done||this.time<this.recoverAt||this.time<this.cooldown)return false;
    this.cooldown=this.time+rifle.fireInterval;
    this.stats.shots++;
    this.lastShot=this.time;
    const p=this.player,o=center(p,STANDING_EYE_HEIGHT),d=sampleShotDirection(p.yaw,p.pitch,accuracyForShot(rifle,p),this.random);
    let limit=wallDistance(o,d,this.covers),hit=null,head=false;
    for(const t of this.targets){
      if(t.start>this.time)continue;
      const h=sphereHit(o,d,center(t,headY),headRadius),b=boxHit(o,d,center(t,.78),bodyHalf);
      const first=Math.min(h,b);
      if(first<limit){limit=first;hit=t;head=h<b;}
    }
    if(deliberate)this.measureShot(hit);
    if(!hit||this.headOnly&&!head)return false;
    this.lastHit=this.time;this.stats.hits++;hit.hp-=head?100:36;
    if(hit.hp<=0){
      this.stats.kills++;if(head)this.stats.heads++;
      if(hit.visibleSince!=null)this.stats.reactions.push((this.time-hit.visibleSince)*1000);
      this.targets=this.targets.filter(t=>t!==hit);
      if(!this.targets.length)this.nextWave=this.time+.38;
    }
    return true;
  }
}

// The demonstrator sees only exposed targets inside its field of view. A new
// spawn supplies a coarse sector cue; it does not expose the actor's coordinates.
export function trainRangeTick(range,state,dt,burstProfile,personal=null){
  range.tick(dt);
  if(range.done||range.time<range.recoverAt)return;
  const p=range.player,o=center(p,STANDING_EYE_HEIGHT);
  let visible=null,desired=null,best=Infinity;
  for(const t of range.targets){
    if(t.start>range.time||!range.sight(t,o))continue;
    const dx=t.x-o.x,dz=t.z-o.z,yaw=Math.atan2(-dx,-dz),error=Math.abs(angleDifference(yaw,p.yaw));
    if(error>Math.PI*.32||error>=best)continue;
    best=error;visible=t;desired={yaw,pitch:Math.atan2(headY-o.y,Math.hypot(dx,dz))};
  }
  if(!desired&&range.cue)desired={yaw:range.cue.yaw,pitch:0};
  if(!desired)return;
  if(state.recognized!==visible?.id){
    state.recognized=visible?.id;state.ready=range.time+(personal?.delay??.18);state.left=0;state.pause=0;
    state.first=range.time+(personal?.firstShot??.18);
    state.offset=personal?{yaw:personal.yawBias+(range.random()-.5)*personal.spread,
      pitch:personal.pitchBias+(range.random()-.5)*personal.spread}:null;
  }
  if(visible&&range.time<state.ready)return;
  if(visible&&state.offset){desired.yaw+=state.offset.yaw;desired.pitch+=state.offset.pitch;}
  const smooth=smoothBotAim(p,desired,dt);
  if(personal){const cap=personal.turn*dt;
    p.yaw+=clamp(angleDifference(smooth.yaw,p.yaw),-cap,cap);p.pitch+=clamp(smooth.pitch-p.pitch,-cap,cap);
  }else Object.assign(p,smooth);
  if(!visible||range.time<state.first||Math.abs(angleDifference(desired.yaw,p.yaw))>.014||Math.abs(desired.pitch-p.pitch)>.022||range.time<state.pause||range.time<range.cooldown)return;
  if(!state.left)state.left=clamp(Math.round(burstProfile?.rifleBurst||3),1,10);
  range.fire();
  if(--state.left===0)state.pause=range.time+clamp((burstProfile?.pauseMs||350)/1000,.17,1.2);
}
