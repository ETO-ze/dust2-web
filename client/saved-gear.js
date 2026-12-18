import {getGlove,normalizeGloveLoadout} from '../shared/gloves.js';
import {AGENT_ASSETS} from '../shared/agent-assets.js';
import {AGENT_ARM_ASSETS} from '../shared/agent-arm-assets.js';
import {normalizeAgentLoadout} from '../shared/agents.js';
import {normalizeWeaponLoadout} from '../shared/weapon-loadout.js';
import {normalizeSkinLoadout} from '../shared/skins.js';
import {UTILITY_ASSETS} from '../shared/utility-assets.js';
import {skinResources,selectedSkinIds} from '../shared/room-cosmetics.js';
import {currentGear,normalizeGear} from './gear-profiles.js';
import {checkCatalog,musicFiles} from './catalog-install.js';
import {preloadRoomSkins} from './room-skin-preload.js';

// A saved set contains no map, no other players' assets, no UI thumbnails,
// and only clips for the current music selection.
export function gearFiles({skins,agents,gloves,loadout,clips=[]}={}){
  const weapons=new Set(['knife']);
  for(const side of Object.values(normalizeWeaponLoadout(loadout))){
    for(const group of Object.values(side))for(const id of group)weapons.add(id);
  }
  const skinIds=selectedSkinIds(normalizeSkinLoadout(skins),weapons);
  const bodies=Object.values(normalizeAgentLoadout(agents));
  const files=[...skinResources(skinIds),...Object.values(UTILITY_ASSETS),
    ...bodies.flatMap(id=>[AGENT_ASSETS[id],AGENT_ARM_ASSETS[id]]),
    ...Object.values(normalizeGloveLoadout(gloves)).map(getGlove),
    ...musicFiles({cues:clips})];
  return [...new Map(files.map(f=>[f.sha256,f])).values()];
}

export async function selectedGear(signal,value=currentGear()){
  const {musicInfo}=await import('./match-audio.js');
  const gear=normalizeGear(value);
  const info=await musicInfo(gear.music,signal);
  const files=gearFiles({...gear,clips:Object.values(info.cues)});
  signal?.throwIfAborted();
  return checkCatalog(files,signal);
}

export async function saveGear(plan,{signal,onProgress}={}){
  signal?.throwIfAborted();
  let bytes=0,snapshot={},last=0;
  const partial=new Map();
  const progress=()=>onProgress?.({...snapshot,bytes:bytes+[...partial.values()].reduce((a,b)=>a+b,0),totalBytes:plan.bytes});
  await preloadRoomSkins([],{
    signal,resources:plan.missing,remember:false,timeout:30000,
    completed:item=>{bytes+=item.bytes;partial.delete(item.sha256);},
    onFileProgress:(item,p)=>{
      partial.set(item.sha256,Math.min(item.bytes,p.loaded||0));
      const now=performance.now();
      if(now-last>=80){last=now;progress();}
    },
    onProgress:s=>{snapshot=s;progress();},
  });
  const saved=await checkCatalog(plan.files,signal);
  if(saved.bytes)throw Error('本机未能持久保存全部文件，请检查可用空间或浏览器权限');
  return saved.files.length;
}
