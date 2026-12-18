import {WEAPONS,getWeapon,normalizeWeapon,canTeamUseWeapon,defaultPrimaryForTeam} from './weapons.js';
import {getEquipment,canTeamBuyEquipment,equipmentPrice,canCarryUtility,UTILITY_IDS} from './equipment.js';
import {teamWeaponLoadout} from './weapon-loadout.js';

const reject=message=>({ok:false,message});
const invalid=()=>reject('无效的购买物品。');
export const MAX_ORDER=8;

// Compute a complete immutable quote on either a client snapshot or a
// server player. Only the server checks the live buy window and commits.
export function quoteOrder(player,requested,{free=false}={}){
  if(!player?.alive)return reject('存活时才可以购买。');
  if(!Array.isArray(requested)||!requested.length||requested.length>MAX_ORDER)return invalid();
  const state={armor:player.armor,helmet:player.helmet,defuseKit:player.defuseKit};
  const counts=Object.fromEntries(UTILITY_IDS.map(id=>[id,player.utilityCounts?.[id]??player.inventory?.[id]?.ammo??0]));
  let total=0;
  const slots=new Set(),items=[];
  let allowed;
  for(const raw of requested){
    if(typeof raw!=='string')return invalid();
    const weapon=normalizeWeapon(raw);
    if(typeof weapon!=='string')return invalid();
    const equipment=getEquipment(weapon);
    const gun=Object.hasOwn(WEAPONS,weapon)?WEAPONS[weapon]:null;
    if(!equipment&&(!gun||![1,2].includes(gun.slot)))return invalid();
    if(equipment?!canTeamBuyEquipment(player.team,weapon):!canTeamUseWeapon(player.team,weapon))
      return reject('该装备不在当前阵营的购买清单中。');
    if(gun){
      if(slots.has(gun.slot))return reject('每个枪械槽位只能选择一件。');
      slots.add(gun.slot);
      if(player.weaponLoadout){
        allowed??=new Set(Object.values(teamWeaponLoadout(player.weaponLoadout,player.team)).flat());
        if(!allowed.has(weapon))return reject('该枪械未加入你的装备携带配置。');
      }
    }
    const price=free?0:equipment?equipmentPrice(weapon,state):gun.price;
    if(equipment?.slot===4){
      if(!canCarryUtility(weapon,counts))
        return reject('投掷物携带数量已达上限（闪光2枚，燃烧类共1枚，其余各1枚，总计4枚）。');
      counts[weapon]++;
    }else if(weapon==='defusekit'){
      if(state.defuseKit)return reject('已持有拆弹工具。');
      state.defuseKit=true;
    }else if(weapon==='armor'){
      if(state.armor>=100)return reject('防弹背心已完好。');
      state.armor=100;
    }else if(weapon==='helmet'){
      if(state.armor>=100&&state.helmet)return reject('防弹背心和头盔已完好。');
      state.armor=100;state.helmet=true;
    }
    total+=price;
    items.push({weapon,price,slot:gun?.slot??equipment.slot});
  }
  const balance=player.money-total;
  return {ok:balance>=0,items,total,balance,message:balance<0?'余额不足。':''};
}

export const SHOP_SETS=Object.freeze({light:'轻装',main:'全装',supply:'补道具'});
export function suggestedOrder(player,preset){
  if(!Object.hasOwn(SHOP_SETS,preset)||!player)return [];
  const ids=[],ct=player.team==='CT';
  if(preset==='light'&&player.armor<100)ids.push('armor');
  if(preset==='main'){
    if(!player.helmet||player.armor<100)ids.push('helmet');
    if(ct&&!player.defuseKit)ids.push('defusekit');
  }
  const counts=Object.fromEntries(UTILITY_IDS.map(id=>[id,player.utilityCounts?.[id]??player.inventory?.[id]?.ammo??0]));
  for(const key of preset==='light'?['flashbang']:['smokegrenade','flashbang',ct?'incgrenade':'molotov','hegrenade']){
    if(!counts[key]&&canCarryUtility(key,counts)){ids.push(key);counts[key]++;}
  }
  // Never discard a carried primary to satisfy a preset.
  const held=Array.isArray(player.inventory)?player.inventory:Object.keys(player.inventory||{});
  if(preset==='main'&&!held.some(id=>getWeapon(id).slot===1)){
    const {rifles}=teamWeaponLoadout(player.weaponLoadout,player.team);
    const primary=defaultPrimaryForTeam(player.team);
    ids.push(rifles.includes(primary)?primary:rifles.reduce((a,b)=>WEAPONS[a].price<WEAPONS[b].price?a:b));
  }
  return ids;
}
