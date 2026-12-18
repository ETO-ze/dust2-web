const point=p=>({x:p.x,y:p.y,z:p.z});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const radius=.08,gravity=9.8;
const axes=['x','y','z'];
const accepting=()=>true;

// All inventory items use the same inert, colliding world representation.
// No active-effect simulation, fuse or damage callbacks are attached.
export class DroppedWeapons {
  constructor({clock=()=>Date.now(),raycastWorld=()=>null,maxItems=64,lifetimeSeconds=120}={}){
    Object.assign(this,{clock,raycastWorld,maxItems,lifetimeSeconds});
    this.items=[];this.serial=0;
  }
  clear(){this.items.length=0;}
  drop(player,item,recipient=null){
    const yaw=recipient?Math.atan2(player.x-recipient.x,player.z-recipient.z):player.yaw||0;
    const pitch=recipient?0:Math.min(1.2,Math.max(-1.2,player.pitch||0));
    const dir={x:-Math.sin(yaw),y:0,z:-Math.cos(yaw)};
    const origin={x:player.x,y:player.y+(player.crouch?.84:1.14),z:player.z};
    const hit=this.raycastWorld(origin,dir,.7);
    const offset=hit==null?.6:Math.min(.6,Math.max(0,hit-radius));
    const now=this.clock(),x=origin.x+dir.x*offset,z=origin.z+dir.z*offset;
    let power=4.65*Math.cos(pitch),lift=3.18+3.15*Math.sin(pitch);
    if(recipient){
      // Account for the short bounce after landing. If the receiver is
      // full, the spare should come to rest within their pickup volume.
      const gap=Math.hypot(recipient.x-x,recipient.z-z);
      const duration=Math.min(.98,.76+gap*.042);
      power=Math.min(7.6,gap/(duration+.135));
      lift=Math.min(5,Math.max(1.3,(recipient.y+radius-origin.y)/duration+gravity*duration*.5));
    }
    const dropped={id:`drop_${++this.serial}`,...item,ownerId:player.id,droppedAt:now,
      x,y:origin.y,z,yaw,vx:dir.x*power,vy:lift,vz:dir.z*power,
      expiresAt:now+this.lifetimeSeconds*1000,settled:false,
      ...(recipient?{intendedFor:recipient.id,recipientTeam:recipient.team,reservedUntil:now+1700}:{})};
    this.items.push(dropped);
    while(this.items.length>this.maxItems)this.items.shift();
    return dropped;
  }
  take(id){
    const index=this.items.findIndex(item=>item.id===id);
    return index<0?null:this.items.splice(index,1)[0];
  }
  candidate(player,allowed=accepting){
    const origin={x:player.x,y:player.y+(player.crouch?.95:1.6),z:player.z};
    const c=Math.cos(player.pitch||0),facing={x:-Math.sin(player.yaw||0)*c,y:Math.sin(player.pitch||0),z:-Math.cos(player.yaw||0)*c};
    return this.closest(origin,2.8,(item,d,dir)=>{
      if(Math.hypot(item.x-player.x,item.z-player.z)>.9&&dir.x*facing.x+dir.y*facing.y+dir.z*facing.z<.55)return false;
      return allowed(item);
    });
  }
  autoCandidate(player,hasSlot,slotOf,onlyId=null,allowed=accepting){
    const now=this.clock(),origin={x:player.x,y:player.y+.75,z:player.z};
    return this.closest(origin,1.25,item=>{
      if(onlyId&&item.id!==onlyId)return false;
      // Teammates walking through an agreed hand-off do not auto-collect it.
      // Deliberate interaction still works, as do loose drops and interceptions.
      if(now-item.droppedAt<350||item.ownerId===player.id&&now-item.droppedAt<1500)return false;
      const slot=slotOf(item.weaponId);
      if(item.intendedFor&&item.intendedFor!==player.id&&now<item.reservedUntil&&
        (player.bot||slot===4&&item.recipientTeam===player.team))return false;
      return Math.abs(item.y-player.y)<=1.5&&!hasSlot(slot)&&allowed(item);
    });
  }
  closest(origin,limit,eligible){
    const now=this.clock();
    let best=null;
    for(const item of this.items){
      if(item.expiresAt<=now)continue;
      const d=distance(origin,item);
      if(d>limit||best&&d===limit)continue;
      const n=Math.max(.001,d),dir={x:(item.x-origin.x)/n,y:(item.y-origin.y)/n,z:(item.z-origin.z)/n};
      if(!eligible(item,d,dir))continue;
      const hit=d<.001?null:this.raycastWorld(origin,dir,d);
      if(hit!=null&&hit<d-.12)continue;
      best=item;limit=d;
    }
    return best;
  }
  tick(dt){
    const now=this.clock();
    this.items=this.items.filter(item=>item.expiresAt>now&&Number.isFinite(item.x+item.y+item.z)&&item.y> -250);
    for(const item of this.items){
      if(item.settled){
        if(now<item.checkAt)continue;
        // A door or destructible surface underneath the pickup can disappear.
        item.checkAt=now+350;
        if(this.raycastWorld(item,{x:0,y:-1,z:0},radius+.016)!=null)continue;
        item.settled=false;
      }
      let remain=Math.max(0,Math.min(.25,dt));
      while(remain>1e-8&&!item.settled){
        const step=Math.min(remain,1/120);remain-=step;item.vy-=gravity*step;
        for(const axis of axes){
          const velocity='v'+axis,travel=item[velocity]*step;
          if(Math.abs(travel)<1e-8)continue;
          const direction={x:0,y:0,z:0};direction[axis]=Math.sign(travel);
          const hit=this.raycastWorld(item,direction,Math.abs(travel)+radius);
          if(hit==null||hit>Math.abs(travel)+radius){item[axis]+=travel;continue;}
          item[axis]+=Math.sign(travel)*Math.max(0,hit-radius);
          const down=axis==='y'&&travel<0;
          const bounce=Math.abs(item[velocity])>(down?1.35:.6);
          item[velocity]=bounce?-item[velocity]*(down?.24:.23):0;
          if(down){
            const drag=bounce?.52:.78;
            item.vx*=drag;item.vz*=drag;
            if(!bounce&&Math.hypot(item.vx,item.vz)<.09){
              item.vx=item.vz=0;item.settled=true;item.checkAt=now+350;
            }
          }
        }
      }
    }
  }
  snapshot(){
    const now=this.clock();
    return this.items.map(d=>({id:d.id,weaponId:d.weaponId,skinId:d.skinId,ammo:d.ammo,reserve:d.reserve,
      yaw:d.yaw,...point(d),remaining:Math.max(0,(d.expiresAt-now)/1000),
      ...(d.settled?{}:{vx:d.vx,vy:d.vy,vz:d.vz,age:Math.max(0,(now-d.droppedAt)/1000)})}));
  }
}
