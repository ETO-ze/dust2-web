import pairs from './glove-assets.json' with {type:'json'};
import {isPristine} from './finish-policy.js';

export const GLOVES=Object.freeze(pairs.map(item=>Object.freeze(item)));
const byId=new Map(GLOVES.map(item=>[item.id,item]));
if(byId.size!==GLOVES.length||GLOVES.filter(g=>g.isDefault).length!==1||
  !GLOVES.every(g=>isPristine(g)&&g.id==='glove-'+g.paintkit&&g.model==='assets/characters-cs2/gloves/'+g.id+'.glb'&&
    g.preview==='assets/characters-cs2/gloves/previews/'+g.id+'.webp'&&g.bytes>0&&g.previewBytes>0&&
    /^[a-f0-9]{64}$/.test(g.sha256)&&/^[a-f0-9]{64}$/.test(g.previewSha256)))throw Error('Invalid glove collection');

export const DEFAULT_GLOVE=GLOVES.find(g=>g.isDefault).id;
export const getGlove=id=>byId.get(id);
export function normalizeGloveLoadout(input){
  return Object.fromEntries(['CT','T'].map(team=>[team,getGlove(input?.[team])?.id||DEFAULT_GLOVE]));
}
export function gloveFiles(){
  return GLOVES.flatMap(g=>[{path:g.model,bytes:g.bytes,sha256:g.sha256},
    {path:g.preview,bytes:g.previewBytes,sha256:g.previewSha256}]);
}
