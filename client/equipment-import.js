import {SKINS} from '../shared/skins.js';
import {GLOVES} from '../shared/gloves.js';
import {AGENT_ASSETS} from '../shared/agent-assets.js';
import {AGENT_ARM_ASSETS} from '../shared/agent-arm-assets.js';
import {UTILITY_ASSETS} from '../shared/utility-assets.js';
import {musicReleaseClips} from '../shared/packaged-music-assets.js';
import {cosmeticObjectPath} from '../shared/cosmetic-objects.js';
import base from '../shared/base-music.json' with {type:'json'};
import {importBundle} from './equipment-zip.js';
import {verifiedGearFile,saveImportedFile,notifyImport} from './loading.js';

export function equipmentFiles(){
  const files=new Map();
  function add(model,{bytes,sha256}){
    const key=cosmeticObjectPath(model,sha256);
    if(!key||!Number.isSafeInteger(bytes)||bytes<=0)throw Error('装备清单格式错误');
    files.set(key,{model,bytes,sha256});
  }
  for(const skin of [...SKINS,...GLOVES]){
    add(skin.model,skin);
    add(skin.preview,{bytes:skin.previewBytes,sha256:skin.previewSha256});
    if(skin.animation)add(skin.animation.model,skin.animation);
  }
  for(const item of Object.values(UTILITY_ASSETS))add(item.model,item);
  for(const [id,body] of Object.entries(AGENT_ASSETS)){
    add(body.model,body);add(body.preview.file,body.preview);
    const arms=AGENT_ARM_ASSETS[id];
    add(arms.model,arms);
  }
  for(const cue of musicReleaseClips(base))add('assets/audio/music/optional/'+cue.file,cue);
  return files;
}

export async function importEquipment(file,{signal,onProgress}={}){
  if(!globalThis.caches||!globalThis.crypto?.subtle)throw Error('请在本机地址或 HTTPS 页面导入');
  try{
    return await importBundle(file,equipmentFiles(),{signal,onProgress,
      saved:(item,scope)=>verifiedGearFile(item.sha256,item.bytes,scope),
      save:saveImportedFile});
  }finally{notifyImport();}
}
