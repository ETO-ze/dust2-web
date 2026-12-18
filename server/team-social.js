import {getWeapon,WEAPONS,normalizeWeapon,canTeamUseWeapon} from '../shared/weapons.js';
import {EQUIPMENT,UTILITY_IDS,teamUtilities} from '../shared/equipment.js';
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const primary=p=>Object.keys(p.inventory).find(id=>getWeapon(id).slot===1);
const fail=message=>({ok:false,message});
export function say(room,id,raw,channel='all',{system=false}={}){
  const p=room.players.get(id);if(!p||!['all','team'].includes(channel)||typeof raw!=='string')return fail('无效的聊天消息。');
  const text=[...raw.normalize('NFC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim()].slice(0,160).join('');
  if(!text)return fail('消息不能为空。');
  const now=room.clock();
  if(!system){
    const state=p.chatRate||={at:now,tokens:3};state.tokens=Math.min(3,state.tokens+(now-state.at)/1800);state.at=now;
    if(state.tokens<1)return fail('消息过于频繁，请稍后再发。');state.tokens--;
  }
  room.emit('chat',{playerId:p.id,name:p.name,team:p.team,bot:p.bot,dead:!p.alive,channel,text,...(channel==='team'?{audienceTeam:p.team}:{})});return {ok:true};
}
const available=(room,p)=>room.mode==='defuse'&&room.match.status!=='ended'&&p?.alive&&
  !p.controlledBy&&!p.controllerId&&['freeze','live'].includes(room.round.phase);
const accepting=(room,r,p)=>r?.round===room.round.number&&r.status==='waiting'&&
  available(room,p)&&p.team===r.team&&r.lifeId===p.lifeId&&
  (UTILITY_IDS.includes(r.weapon)?room.clock()<r.expiresAt:room.buyStatus(p).buyAllowed);
const shoulder=p=>({x:p.x,y:p.y+(p.crouch?.84:1.14),z:p.z});

export function requestWeapon(room,id,raw){
  const p=room.players.get(id),weapon=normalizeWeapon(raw),gun=WEAPONS[weapon];
  const utility=p&&teamUtilities(p.team).includes(weapon);
  if(!p||!utility&&(!gun||![1,2].includes(gun.slot)||!canTeamUseWeapon(p.team,weapon)))return fail('请选择本阵营的装备。');
  if(!available(room,p))return fail('当前不能请求队伍补给。');
  const buying=room.buyStatus(p).buyAllowed;
  if(!buying&&(!utility||room.round.phase!=='live'))return fail('请在购买时间内、己方出生区请求枪械。');
  if(room.clock()-(p.requestAt??-Infinity)<4000)return fail('已经请求过，请等待队友回应。');
  const requests=room.weaponRequests||=new Map();const before=requests.get(id);
  if(before?.status==='dropped'&&room.droppedWeapons.items.some(d=>d.id===before.dropId))return fail('队友已送出装备，请先拾取。');
  p.requestAt=room.clock();
  requests.set(id,{playerId:id,lifeId:p.lifeId,name:p.name,team:p.team,weapon,round:room.round.number,
    at:p.requestAt,expiresAt:Math.max(p.requestAt+12000,buying?room.round.buyEndsAt:0),status:'waiting'});
  say(room,id,utility?`需要 ${EQUIPMENT[weapon].name}，请递给我一枚。`:`需要一把 ${gun.name}，谁能发枪？`,'team',{system:true});
  return {ok:true,weapon,utility:!!utility};
}
export function donateWeapon(room,donorId,recipientId,raw){
  const donor=room.players.get(donorId),receiver=room.players.get(recipientId),request=room.weaponRequests?.get(recipientId),weapon=normalizeWeapon(raw),gun=WEAPONS[weapon];
  const utility=UTILITY_IDS.includes(weapon);
  if(!donor||recipientId&&(!receiver||donor===receiver||donor.team!==receiver.team))return fail('只能给本队队友提供装备。');
  if(utility?!receiver||!teamUtilities(donor.team).includes(weapon):!gun||![1,2].includes(gun.slot)||!canTeamUseWeapon(donor.team,weapon))
    return fail('请选择本队请求的装备。');
  if(!available(room,donor))return fail('当前不能递送装备。');
  if((!utility||room.round.phase!=='live')&&(!room.buyStatus(donor).buyAllowed||receiver&&!room.buyStatus(receiver).buyAllowed))
    return fail('双方需要存活并在购买区内。');
  if(receiver&&(!accepting(room,request,receiver)||request.weapon!==weapon))return fail('这个请求已失效。');
  if(utility){
    if(near(donor,receiver)>5.8||!room.visibleToBot(shoulder(donor),shoulder(receiver)))
      return fail('请靠近看得见的队友再递送道具。');
    if(room.clock()-(donor.donateAt??-Infinity)<250)return fail('递送过于频繁。');
    const pass=room.dropUtility(donor,weapon,receiver);
    if(!pass.ok)return pass;
    donor.donateAt=room.clock();
    request.status='dropped';request.dropId=pass.id;
    say(room,donor.id,`${receiver.name}，请接收 ${EQUIPMENT[weapon].name}。`,'team',{system:true});
    return {ok:true,utility:true,weapon,money:donor.money,droppedId:pass.id};
  }
  if(donor.money<gun.price)return fail('余额不足。');
  if(receiver&&Math.hypot(donor.x-receiver.x,donor.z-receiver.z)>12)return fail('请靠近请求发枪的队友。');
  if(room.clock()-(donor.donateAt||-Infinity)<250)return fail('发枪过于频繁。');donor.donateAt=room.clock();donor.money-=gun.price;
  const drop=room.droppedWeapons.drop(donor,{weaponId:weapon,skinId:room.heldSkin(donor,weapon),ammo:gun.magazine,reserve:gun.reserve},receiver);
  if(receiver){
  drop.reservedUntil=room.clock()+7000;
  request.status='dropped';request.dropId=drop.id;receiver.botAI.donationDrop=drop.id;}
  room.emit('weapon_dropped',{playerId:donor.id,droppedId:drop.id,weaponId:weapon,skinId:drop.skinId,death:false});
  say(room,donorId,receiver?`${receiver.name}，给你 ${gun.name}，在地上。`:`给队友发了一把 ${gun.name}，在地上。`,'team',{system:true});
  return {ok:true,weapon,money:donor.money,droppedId:drop.id};
}
export function botSharing(room){
  if(room.mode!=='defuse'||!['freeze','live'].includes(room.round.phase)||room.clock()>room.round.buyEndsAt)return;
  for(const p of room.players.values()){
    if(!p.bot||p.controllerId||!p.alive||!room.buyStatus(p).buyAllowed)continue;
    const plan=room.teamBuys?.[p.team]?.kind;
    if(!primary(p)&&['full','force'].includes(plan)&&p.botAI.requestedRound!==room.round.number){p.botAI.requestedRound=room.round.number;requestWeapon(room,p.id,p.team==='T'?'ak47':'m4a1');}
  }
  for(const request of room.weaponRequests?.values()||[]){
    if(request.status!=='waiting'||request.round!==room.round.number)continue;
    const receiver=room.players.get(request.playerId),utility=UTILITY_IDS.includes(request.weapon);
    if(!accepting(room,request,receiver)||!utility&&receiver.bot&&primary(receiver)){request.status='cancelled';continue;}
    if(utility){
      // Outside the shop an explicit request is for human teammates. The
      // opt-in relay handles NPC offers after a real use with its own budget.
      if(!room.buyStatus(receiver).buyAllowed)continue;
      const donors=[...room.players.values()].filter(q=>q.bot&&!q.controllerId&&!q.controlledBy&&q.alive&&
        q.team===receiver.team&&q!==receiver&&q.inventory[request.weapon]?.ammo&&!q.grenadeState&&
        !q.botAI?.engaging&&!q.botAI?.utility&&!q.objectiveLocked&&room.buyStatus(q).buyAllowed&&near(q,receiver)<=5.8);
      donors.sort((a,b)=>near(a,receiver)-near(b,receiver));
      for(const q of donors)if(donateWeapon(room,q.id,receiver.id,request.weapon).ok)break;
      continue;
    }
    const donor=[...room.players.values()].filter(p=>p.bot&&!p.controllerId&&p.id!==request.playerId&&p.team===request.team&&p.alive&&primary(p)&&p.armor>=80&&p.money>=getWeapon(request.weapon).price+500).sort((a,b)=>b.money-a.money)[0];
    if(donor)donateWeapon(room,donor.id,request.playerId,request.weapon);
  }
}

export function privateRequests(room){
  return [...(room.weaponRequests?.values()||[])].filter(r=>accepting(room,r,room.players.get(r.playerId))).map(({playerId,name,team,weapon,status})=>({playerId,name,team,weapon,status}));
}
