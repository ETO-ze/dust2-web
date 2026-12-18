import groups from './local-finishes.json' with {type:'json'};
import {exterior} from './finish-policy.js';

const prefix='assets/weapons/cs2-skins/local/';
export function localFinishes(base){
  const ids=new Set(base.map(s=>s.id));
  const all=[];
  for(const {weapon,modelKey,family,maskSource,paints} of groups){
    const source=base.find(s=>s.weapon===weapon&&(family?s.animationFamily===family:s.isDefault));
    if(!source)throw Error('Missing base model '+modelKey);
    for(const [paintkit,name,englishName,wear,bytes,sha256,previewBytes,previewSha256,referenceSeed,otherPaintkits] of paints){
      const id=(family||weapon)+'-finish-'+paintkit;
      if(ids.has(id))throw Error('Duplicate finish '+id);
      ids.add(id);
      all.push(Object.freeze({id,name,englishName,weapon,modelKey,maskSource,paintkit,wear,wearMin:wear,
        isDefault:false,downloadRequired:true,collection:'local',condition:exterior(wear),
        model:prefix+id+'.glb',preview:prefix+'previews/'+id+'.webp',bytes,sha256,previewBytes,previewSha256,
        ...(source.animation?{animation:source.animation}:{}),...(family?{animationFamily:family}:{}),
        ...(referenceSeed?{referenceSeed,projection:'local-blue'}:{}),
        ...(otherPaintkits?.length?{otherPaintkits:Object.freeze(otherPaintkits)}:{})}));
    }
  }
  return all;
}
