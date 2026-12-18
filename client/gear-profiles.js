import {normalizeGloveLoadout} from '../shared/gloves.js';
import {normalizeAgentLoadout} from '../shared/agents.js';
import {normalizeWeaponLoadout} from '../shared/weapon-loadout.js';
import {normalizeSkinLoadout} from '../shared/skins.js';
import {isMusicKit} from '../shared/music-kits.js';
import {preferences} from './persistence.js';

export const PRESET_KEY='dust2.gear-presets.v1';
export const GEAR_KEYS=Object.freeze({
  agents:'dust2.agents.v1',gloves:'dust2.gloves.v1',skins:'dust2.skins.v1',loadout:'dust2.weapon-loadout.v1',music:'dust2.music-kit'
});
export const SLOTS=3;

// Presets are identifiers only. A backup can never inject a URL, model,
// extra slot, external audio clip or cross-team agent.
export function normalizeGear(value){
  return {
    agents:normalizeAgentLoadout(value?.agents),gloves:normalizeGloveLoadout(value?.gloves),
    skins:normalizeSkinLoadout(value?.skins),
    loadout:normalizeWeaponLoadout(value?.loadout),
    music:isMusicKit(value?.music)?value.music:'neckdeep_01'
  };
}

export function currentGear(store=preferences){
  return normalizeGear({
    agents:store.readJSON(GEAR_KEYS.agents),gloves:store.readJSON(GEAR_KEYS.gloves),skins:store.readJSON(GEAR_KEYS.skins),
    loadout:store.readJSON(GEAR_KEYS.loadout),music:store.getItem(GEAR_KEYS.music)
  });
}

export function applyGear(value,store=preferences){
  const gear=normalizeGear(value);
  const pairs=Object.entries(GEAR_KEYS).map(([part,key])=>[key,
    part==='music'?gear.music:JSON.stringify(gear[part])]);
  if(!store.commit(pairs))throw Error('本机存储不可用，原来的装备已保留');
  return gear;
}

function nameOf(value,index){
  const name=typeof value==='string'?value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,'').trim():'';
  return Array.from(name).slice(0,18).join('')||'方案 '+(index+1);
}
export function readPresets(store=preferences){
  const raw=store.readJSON(PRESET_KEY);
  return Array.from({length:SLOTS},(_,i)=>{
    const v=raw?.[i];
    if(!v?.gear||typeof v.gear!=='object'||Array.isArray(v.gear))return null;
    return {name:nameOf(v.name,i),gear:normalizeGear(v.gear)};
  });
}

export function updatePreset(index,value,store=preferences){
  if(!Number.isInteger(index)||index<0||index>=SLOTS)throw RangeError('无效的方案位置');
  const items=readPresets(store);
  items[index]=value?{name:nameOf(value.name,index),gear:normalizeGear(value.gear)}:null;
  // Plain JSON object to match the preferences backup format.
  const text=JSON.stringify({...items});
  if(text.length>=32768||!store.commit([[PRESET_KEY,text]]))throw Error('本机空间不足，无法保存方案');
  return items;
}
