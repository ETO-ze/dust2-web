import {bundleCatalog,inflate} from '../shared/equipment-archive.js';
export {directory} from '../shared/equipment-archive.js';
const valid=(ok,message='装备包结构有误或文件不完整')=>{if(!ok)throw Error(message);};
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');

export async function inspectBundle(file,known,signal){
  const {entries,catalog,revision}=await bundleCatalog(file,signal);
  const files=[];
  for(const [key,info] of Object.entries(catalog.objects)){
    const entry=entries.get(key),wanted=known.get(key);
    if(wanted&&wanted.sha256===info.sha256&&wanted.bytes===info.bytes)files.push({entry,wanted});
  }
  valid(files.length,'此包中没有与当前游戏版本匹配的装备');
  return {files,skipped:entries.size-1-files.length,revision};
}

export async function importBundle(file,known,{signal,saved,save,onProgress}){
  const plan=await inspectBundle(file,known,signal);
  const count=plan.files.length;
  const total=plan.files.reduce((n,v)=>n+v.wanted.bytes,0);
  let written=0,done=0,bytes=0;
  const progress=()=>onProgress?.({written,done,bytes,total,count,skipped:plan.skipped});
  progress();
  for(const {entry,wanted} of plan.files){
    signal?.throwIfAborted();
    if(!await saved(wanted,signal)){
      const data=await inflate(file,entry,signal);
      valid(data.length===wanted.bytes&&await hash(data)===wanted.sha256,'文件校验未通过 · '+wanted.model.split('/').pop());
      signal?.throwIfAborted();
      await save(wanted,data,entry.mime,signal);
      written++;
    }
    bytes+=wanted.bytes;
    done++;progress();
  }
  return {written,reused:count-written,skipped:plan.skipped,bytes};
}
