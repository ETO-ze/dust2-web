import {canCarryUtility,grenadeCount} from '../shared/equipment.js';

const automated=p=>p?.alive&&p.bot&&!p.controllerId&&!p.controlledBy;
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const committed=p=>p.objectiveLocked||p.hasBomb||p.ladderId||p.supportId!=null;
const held=p=>p.grenadeState||committed(p);
const shoulder=p=>({x:p.x,y:p.y+(p.crouch?.84:1.14),z:p.z});

// Requests from NPCs consume normal inventory, never grant extra items or
// change the recipient's route. A missed pass remains an ordinary pickup.
export class SquadSupply {
  constructor(ai){
    this.ai=ai;
    this.room=ai.room;
    this.reset();
  }
  reset(){
    this.round=this.room.round;
    this.requests=new Map();
    this.inFlight=new Map();
    this.used=new Set();
    this.throws=new Map();
    this.nextCheck=0;
  }
  startRound(){
    if(this.round!==this.room.round)this.reset();
  }
  opening(p){
    this.startRound();
    if(this.room.round.phase!=='freeze'||!p.botAI.support||p.team!=='T'||
       p.inventory.flashbang?.ammo!==1||grenadeCount(p.inventory)!==3)return false;
    return this.offer(p,'flashbang',true);
  }
  record(p,weapon){
    let actor=this.throws.get(p.id);
    if(!actor||actor.life!==p.lifeId||actor.team!==p.team){
      actor={life:p.lifeId,team:p.team,count:0,types:new Map()};
      this.throws.set(p.id,actor);
    }
    if(!actor.types.has(weapon))actor.types.set(weapon,{used:0,pending:0,followed:false,chain:false});
    return {actor,item:actor.types.get(weapon)};
  }
  // A relay can break ties between already useful effects. Never authorise a
  // throw without the same team, availability, context and trajectory checks.
  priority(p,weapon){
    const actor=this.throws.get(p.id),item=actor?.types.get(weapon);
    if(!automated(p)||this.round!==this.room.round||!p.botAI.support||!p.inventory[weapon]?.ammo||!item||actor.life!==p.lifeId||actor.team!==p.team)return 0;
    return item.pending>0?1.55:item.followed&&item.used===1?.85:0;
  }
  afterUse(p,weapon,reason){
    this.startRound();
    if(!automated(p))return;
    const {actor,item}=this.record(p,weapon),count=actor.count++;
    item.used++;
    // Identical items stack. Count a use of the same kind after a catch,
    // never assume which unit was consumed or credit a catch twice.
    if(item.pending>0){
      item.pending--;item.followed=true;
      this.ai.stats.relayUses=(this.ai.stats.relayUses||0)+1;
    }
    if(item.used>=2&&item.followed&&!item.chain){
      item.chain=true;
      this.ai.stats.relayChains=(this.ai.stats.relayChains||0)+1;
    }
    if(count===1)this.ai.stats.multiThrows=(this.ai.stats.multiThrows||0)+1;
    // The release event fires just before GameRoom consumes the stack.
    // Queue intent here and re-check the resulting inventory on update.
    if(!p.botAI.support||!reason||committed(p)||
       !['smokegrenade','flashbang'].includes(weapon)||count>=3)return;
    const now=this.room.clock();
    this.requests.set(p.id,{weapon,life:p.lifeId,team:p.team,until:now+2400});
  }
  // A slow step can be the start of another action. Keep the request pending
  // until the receiver can actually pace a handoff, or let it expire.
  canReceive(p){
    if(!automated(p)||held(p)||!p.grounded||p.botAI.engaging||p.botAI.peek)return false;
    const s=this.ai.states.get(p.id);
    return !(s?.jumpControl||s?.queue||s?.stepOff||s?.utility||s?.saving||s?.controller?.mode?.startsWith('jump'));
  }
  offer(p,weapon,opening=false){
    const room=this.room,now=room.clock();
    if(opening){
      if(!automated(p)||held(p))return false;
    }else if(!this.canReceive(p)||Math.hypot(p.vx,p.vz)>1.8)return false;
    if(!canCarryUtility(weapon,p.inventory))return false;
    const eligible=[];
    for(const q of room.players.values()){
      if(q===p||q.team!==p.team||!automated(q)||held(q)||!q.inventory[weapon]?.ammo||
         this.used.has(q.id)||q.botAI.support||q.botAI.engaging||q.botAI.utility||
         q.botAI.site&&p.botAI.site&&q.botAI.site!==p.botAI.site||
         !opening&&(!q.grounded||q.botAI.peek||this.ai.states.get(q.id)?.utility))continue;
      const distance=gap(p,q);
      if(distance>5.4||Math.abs(p.y-q.y)>.95||
         !this.ai.world.clearSight(shoulder(q),shoulder(p)))continue;
      eligible.push({q,distance});
    }
    eligible.sort((a,b)=>a.distance-b.distance);
    for(const {q} of eligible){
      const pass=room.dropUtility(q,weapon,p);
      if(!pass.ok)continue;
      this.used.add(q.id);
      this.inFlight.set(pass.id,{id:p.id,life:p.lifeId,team:p.team,weapon,until:now+2800,paceUntil:opening?0:now+950});
      this.ai.stats.passes=(this.ai.stats.passes||0)+1;
      return true;
    }
    return false;
  }
  // Keep the same heading on a short moving reception. The body must
  // still collect the physical item. No steering or delayed human input.
  receiving(p){
    if(!this.inFlight.size||this.round!==this.room.round||this.round.phase!=='live'||!this.canReceive(p))return false;
    const now=this.room.clock();
    for(const [id,r] of this.inFlight){
      if(p.id!==r.id||p.lifeId!==r.life||p.team!==r.team||now>=r.paceUntil||!canCarryUtility(r.weapon,p.inventory))continue;
      const item=this.room.droppedWeapons.items.find(d=>d.id===id);
      if(item&&!item.settled&&item.intendedFor===p.id)return true;
    }
    return false;
  }
  pace(p,input){
    if(!this.inFlight.size||input.fire||input.fire2||input.interact||input.jump||!this.receiving(p))return input;
    const len=Math.hypot(input.forward,input.right);
    const cap=.13;
    if(len<=cap)return input;
    return {...input,forward:input.forward*cap/len,right:input.right*cap/len};
  }
  collected(event){
    const cue=this.inFlight.get(event.droppedId);
    if(!cue)return;
    this.inFlight.delete(event.droppedId);
    const p=this.room.players.get(event.playerId);
    if(this.round!==this.room.round||!automated(p)||p.id!==cue.id||p.lifeId!==cue.life||
       p.team!==cue.team||event.weaponId!==cue.weapon||this.room.clock()>cue.until)return;
    this.record(p,cue.weapon).item.pending++;
    this.ai.stats.catches=(this.ai.stats.catches||0)+1;
    const state=this.ai.states.get(p.id);
    if(state&&!state.utility&&this.room.round.phase==='live')
      state.utilityAfter=Math.min(state.utilityAfter,this.room.clock()+380);
  }
  update(){
    this.startRound();
    const room=this.room,now=room.clock();
    if(this.nextCheck>now)return;
    this.nextCheck=now+150;
    for(const [id,record] of this.inFlight)if(now>record.until)this.inFlight.delete(id);
    if(!this.requests.size)return;
    if(room.round.phase!=='live'||room.mode!=='defuse'||room.bomb.state==='dropped'){
      this.requests.clear();return;
    }
    for(const [id,request] of this.requests){
      const p=room.players.get(id);
      if(!automated(p)||p.team!==request.team||p.lifeId!==request.life||held(p)||
         now>=request.until||p.inventory[request.weapon]?.ammo||this.offer(p,request.weapon)){
        this.requests.delete(id);
      }
    }
  }
}
