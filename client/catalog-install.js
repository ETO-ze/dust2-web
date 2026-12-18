import {fetchCachedAsset,savedCatalogAssets} from './loading.js';
import {boundedRead} from './io-timeout.js';

// All input comes from a built-in catalog. A selection contains IDs only.
// Lobby installs check integrity and persist bytes without parsing a GLB or
// starting a renderer. The live client can inject its own pre-equipment loader.
export function catalogPlan(files,hashes=new Set()){
  const unique=[...new Map(files.filter(Boolean).map(item=>[item.sha256,item])).values()];
  const missing=unique.filter(item=>!hashes.has(item.sha256));
  const size=items=>items.reduce((bytes,item)=>bytes+item.bytes,0);
  return {files:unique,missing,bytes:size(missing),totalBytes:size(unique)};
}

export function musicFiles(kit){
  return Object.values(kit.cues).filter(Boolean).map(({file,sha256,bytes})=>({
    model:'assets/audio/music/optional/'+file,sha256,bytes
  }));
}

export async function checkCatalog(files,signal){
  signal?.throwIfAborted();
  const hashes=files.length?await savedCatalogAssets(files,signal):new Set();
  signal?.throwIfAborted();
  return catalogPlan(files,hashes);
}

// Read one file at a time for a single card. A cancelled transfer leaves the
// previous selection intact and the next attempt resumes from completed files.
export async function installCatalog(files,{signal,onProgress}={}){
  const plan=await checkCatalog(files,signal);
  let offset=0;
  for(const item of plan.missing){
    await boundedRead(signal,30000,async scope=>{
      const response=await fetchCachedAsset(new URL(item.model,document.baseURI),{
        sha256:item.sha256,bytes:item.bytes,signal:scope,
        onProgress:p=>onProgress?.({loaded:offset+p.loaded,total:plan.bytes})
      });
      if(!response.ok)throw Error('文件读取失败');
    });
    offset+=item.bytes;
  }
  if(plan.missing.length&&(await checkCatalog(plan.files,signal)).bytes)
    throw Error('文件未能写入本机，请检查可用空间和浏览器权限');
  return plan;
}
