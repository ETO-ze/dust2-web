import {EQUIPMENT,canCarryUtility,teamUtilities} from '../shared/equipment.js';
import {say} from './team-social.js';

const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const atHand=p=>({x:p.x,y:p.y+(p.crouch?.84:1.14),z:p.z});
const free=p=>p.grounded&&!p.ladderId&&p.supportId==null&&!p.objectiveLocked&&
 !p.grenadeState&&!p.bombAction&&Math.hypot(p.vx,p.vz)<1.9;
const reject=message=>({ok:false,message});

// Players volunteer at the shop. Only an actual use can call for a spare.
// One request at a time, no forced human donations and no virtual inventory.
export class TeamRelay {
 constructor(room){
  this.room=room;
  this.assignments=new Map();
  this.used=new Set();
 }
 sync(){
  if(this.round!==this.room.round){
   this.round=this.room.round;
   this.assignments.clear();this.used.clear();
  }
 }
 active(team){
  this.sync();
  const a=this.assignments.get(team);
  if(!a)return null;
  const p=this.room.players.get(a.playerId);
  if(!p?.alive||p.bot||p.team!==team||p.lifeId!==a.lifeId||p.controlledBy||p.controllerId||
     this.room.match.status==='ended'||!['freeze','live'].includes(this.round.phase)){
   this.assignments.delete(team);
   return null;
  }
  return a;
 }
 select(id,{enabled,lifeId,round}={}){
  const room=this.room,p=room.players.get(id);
  if(typeof enabled!=='boolean'||!p?.alive||p.bot||p.controlledBy||p.controllerId||
     p.lifeId!==lifeId||room.round.number!==round||room.mode!=='defuse'||
     !['freeze','live'].includes(room.round.phase)||room.match.status==='ended')
   return reject('当前不能更改本回合的道具手。');
  const prev=this.active(p.team),now=room.clock();
  if(prev&&prev.playerId!==id)return reject('本队已有道具手。');
  if(enabled&&!prev){
   if(!room.buyStatus(p).buyAllowed)return reject('请在购买时间内回到己方购买区报名。');
   if(now<(p.relayAvailableAt||0))return reject('请稍后再报名。');
   p.relayAvailableAt=now+1400;
   this.assignments.set(p.team,{playerId:id,lifeId,request:null});
   say(room,id,'这回合我来接道具，需要时请把多余的道具递给我。','team',{system:true});
  }
  if(!enabled&&prev)this.assignments.delete(p.team);
  return {ok:true,relay:enabled};
 }
 afterUse(p,weapon){
  if(!this.assignments.size||p.bot||this.room.round.phase!=='live'||p.inventory[weapon]?.ammo)return;
  const a=this.active(p.team);
  if(a?.playerId!==p.id||!teamUtilities(p.team).includes(weapon)||!canCarryUtility(weapon,p.inventory))return;
  const now=this.room.clock();
  a.request={weapon,next:now+130,until:now+2450};
 }
 update(){
  if(!this.assignments.size)return;
  const room=this.room,now=room.clock();
  for(const team of this.assignments.keys()){
   const a=this.active(team),r=a?.request;
   if(!r||now<r.next)continue;
   const p=room.players.get(a.playerId),id=r.weapon;
   if(now>=r.until||p.inventory[id]?.ammo||!canCarryUtility(id,p.inventory)||room.round.phase!=='live'){
    a.request=null;continue;
   }
   r.next=now+180;
   if(!free(p))continue;
   const ai=room.privateBots,donors=[];
   for(const q of room.players.values()){
    if(!q.bot||!q.alive||q.team!==team||!q.inventory[id]?.ammo||!free(q)||q.hasBomb||
       q.controllerId||q.controlledBy||q.botAI?.utility||q.botAI?.engaging||q.botAI?.peek||
       ai?.states?.get(q.id)?.utility||this.used.has(q.id)||ai?.supply?.used.has(q.id)||
       gap(q,p)>5.4||Math.abs(q.y-p.y)>.95||!room.visibleToBot(atHand(q),atHand(p)))continue;
    donors.push(q);
   }
   donors.sort((a,b)=>gap(p,a)-gap(p,b));
   for(const donor of donors){
    const pass=room.dropUtility(donor,id,p);
    if(!pass.ok)continue;
    a.request=null;this.used.add(donor.id);ai?.supply?.used.add(donor.id);
    say(room,donor.id,`已递出${EQUIPMENT[id].name}，请接一下。`,'team',{system:true});
    break;
   }
  }
 }
 snapshot(){
  if(!this.assignments.size)return undefined;
  const out={};
  for(const side of this.assignments.keys()){
   const a=this.active(side);
   if(a)out[side]={playerId:a.playerId,name:this.room.players.get(a.playerId).name};
  }
  return out;
 }
}
