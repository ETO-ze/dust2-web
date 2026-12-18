import {getGlove,DEFAULT_GLOVE} from './gloves.js';
import {teamWeaponLoadout} from './weapon-loadout.js';
import {getAgent} from './agents.js';
import { DEFAULT_SKINS, getSkin } from './skins.js';

// A room advertises approved cosmetic IDs only. No owners, teams, positions
// or arbitrary download addresses are part of the preparation protocol.
export function selectedSkinIds(skins, weapons) {
  const ids = new Set();
  for (const weapon of weapons) {
    const skin = getSkin(skins?.[weapon] || DEFAULT_SKINS[weapon]);
    if (skin?.weapon === weapon) ids.add(skin.id);
  }
  return ids;
}

export function roomAgentIds(room) {
  const ids=new Set();
  for (const player of room.players.values()) {
    const id=player.agentId;
    if(getAgent(id))ids.add(id);
  }
  return [...ids].sort();
}

export function roomGloveIds(room){
  const ids=new Set();
  for(const p of room.players.values())ids.add(getGlove(p.gloves?.[p.team])?.id||DEFAULT_GLOVE);
  return [...ids].sort();
}

export function roomSkinPlan(room) {
  const active = new Set(), carried = new Set();
  for (const player of room.players.values()) {
    for (const weapon of Object.keys(player.inventory)) {
      const skin = getSkin(room.heldSkin(player,weapon));
      if (skin?.weapon !== weapon) continue;
      if (player.alive && weapon === player.weapon) active.add(skin.id);
      carried.add(skin.id);
    }
  }
  const carriedSkinIds=[...carried];
  for (const item of room.droppedWeapons.items) {
    const skin = getSkin(item.skinId);
    if (skin?.weapon === item.weaponId) carried.add(skin.id);
  }
  return {activeSkinIds:[...active],carriedSkinIds,skinIds:[...new Set([...active,...carried])]};
}

// Optional V2 hints only announce customized appearances from playable slots.
// No player IDs, slot order, purchase history, weapon ownership or URLs.
export function customSlotSkins(skins,loadout,teams) {
  const weapons=new Set(['knife']);
  for(const side of teams){
    for(const group of Object.values(teamWeaponLoadout(loadout,side)))for(const id of group)weapons.add(id);
  }
  return [...selectedSkinIds(skins,weapons)].filter(id=>!getSkin(id).isDefault);
}
export function roomReserveSkins(room) {
  const ids=new Set();
  for(const p of room.players.values()){
    if(p.bot)continue;
    for(const id of customSlotSkins(p.skins,p.weaponLoadout,[p.team]))ids.add(id);
  }
  return [...ids].sort();
}

export function roomSkinIds(room) { return roomSkinPlan(room).skinIds; }

export function skinResources(ids) {
  const resources = new Map();
  for (const id of ids) {
    const skin = getSkin(id);
    if (!skin) continue;
    for (const item of [skin,skin.animation].filter(Boolean)) resources.set(item.sha256,item);
  }
  return [...resources.values()];
}

// Optional warm-up hint scoped to one known file revision. Sorting the same
// set on both ends avoids sending owner lists or bloating the join packet.
export function warmMask(ids,prepared) {
  if(!ids.length||ids.length>128)return undefined;
  const bits=new Uint8Array(Math.ceil(ids.length/4));
  [...ids].sort().forEach((id,i)=>{if(prepared.has(id))bits[i>>2]|=1<<(i&3);});
  return Array.from(bits,n=>n.toString(16)).join('');
}

export function needsActiveRefresh({skinIds,activeSkinIds},mask) {
  if(typeof mask!=='string'||mask.length!==Math.ceil(skinIds.length/4)||!/^[a-f0-9]{1,32}$/.test(mask))
    return false;
  const sorted=[...skinIds].sort();
  return activeSkinIds.some(id=>{
    const i=sorted.indexOf(id);
    return i>=0&&(parseInt(mask[i>>2],16)&(1<<(i&3)))===0;
  });
}
