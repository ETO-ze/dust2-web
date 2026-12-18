/** Emit a compact, build-time allowlist. Runtime never accepts filenames supplied by a room. */
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {isPristine} from '../shared/finish-policy.js';

export function compact(skins){
  const groups=new Map(),ids=new Set(),pairs=new Set();
  for(const s of skins){
    const family=s.animationFamily??null;
    if(s.collection!=='local'||!isPristine(s)||!/^weapon_[a-z0-9_]+$/.test(s.modelKey)||
       !/^[a-z0-9_]+$/.test(family||s.weapon)||s.id!==(family||s.weapon)+'-finish-'+s.paintkit||
       (s.weapon==='knife')!==!!family||s.model!=='assets/weapons/cs2-skins/local/'+s.id+'.glb'||
       s.preview!=='assets/weapons/cs2-skins/local/previews/'+s.id+'.webp'||ids.has(s.id))
      throw Error('Bad local material '+s.id);
    ids.add(s.id);
    for(const id of [s.paintkit,...s.otherPaintkits??[]]){
      const key=s.modelKey+'/'+id;
      if(pairs.has(key))throw Error('Duplicate material '+key);
      pairs.add(key);
    }
    let group=groups.get(s.modelKey);
    if(!group){
      group={weapon:s.weapon,modelKey:s.modelKey,family,maskSource:s.maskSource,paints:[]};
      groups.set(s.modelKey,group);
    }
    group.paints.push([s.paintkit,s.name,s.englishName,s.wear,s.bytes,s.sha256,s.previewBytes,s.previewSha256,
      ...(s.referenceSeed||s.otherPaintkits?[s.referenceSeed??null,s.otherPaintkits||[]]:[])]);
  }
  return [...groups.values()];
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const manifest=JSON.parse(await readFile(new URL('../public/assets/weapons/cs2-skins/local/manifest.json',import.meta.url)));
  const groups=compact(manifest.skins);
  await writeFile(new URL('../shared/local-finishes.json',import.meta.url),JSON.stringify(groups)+'\n');
  console.log('Registered',manifest.skins.length,'local finishes for',groups.length,'models');
}
