import {fetchRelayAsset} from './relay-download.js';
import {preparedImage} from './image-asset-url.js';
import {describeEffectPack,openEffectBlock} from './effect-block.js';
import {effectResponse} from '../shared/effect-pack.js';
import {bundled,bundledEntry,bundledManifest,remoteAsset} from './bundled-assets.js';
import {cutoutImagePaths,flatMatchManifest} from './flat-map-materials.js';
import {assetManifestName} from './device-profile.js';
import { DefaultLoadingManager } from 'three';
import {clientAssetManifest} from './private-game-config.js';
import {fetchAssetDownload,getDownloadOrigin,initDownloadOrigin} from './download-origin.js';
import {cacheNames,hashKey,matches} from './asset-cache.js';
let effects=null,startingOrigin=null;
const soundMeta=()=>document.querySelector?.('meta[name="dusk-effects"]');
const blobs=new Map(),inflight=new Map();let manifestMemory=null,manifestChecked=false;
const base=()=>new URL('.',document.baseURI),absolute=value=>new URL(value,document.baseURI);
const canonical=value=>{const u=absolute(value);return u.origin+u.pathname;};
const privateMapCacheName=()=>globalThis.__DUST2_PRIVATE_MAP__?.renderUrl?'dust2-private-transport-v1:'+new URL('../../',globalThis.__DUST2_PRIVATE_MAP__.renderUrl).pathname:null;
const indexKey=url=>new URL(`__asset_cache__/url/${encodeURIComponent(absolute(url).href)}`,base()).href;
const manifestURL=()=>new URL('assets/'+assetManifestName(),base()).href;
const check=signal=>{if(signal?.aborted)throw signal.reason||new DOMException('已取消','AbortError');};
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
const changed=()=>{if(typeof window!=='undefined'&&typeof CustomEvent!=='undefined')window.dispatchEvent(new CustomEvent('dust2-cache-change'));};
async function ensureDownloadOrigin(signal){
  check(signal);const configured=getDownloadOrigin();if(configured)return configured;
  const render=globalThis.__DUST2_PRIVATE_MAP__?.renderUrl;
  const installed=bundled&&base().origin==='https://cs2.duskrain.cn'&&base().pathname.startsWith('/__installed__/');
  const configURL=render?new URL('../../../download-config.json',render):new URL(installed?'/download-config.json':'download-config.json',base());
  // Allow a cancelled preflight to release its own request and let a live
  // reader retry. Concurrent joins should not each fetch the same config.
  if(startingOrigin){
    try{return await pendingResult(startingOrigin,signal);}
    catch(error){check(signal);if(error.name!=='AbortError'&&error.name!=='TimeoutError')throw error;}
  }
  const task=startingOrigin=initDownloadOrigin({configURL,pageURL:document.baseURI,signal});
  try{return await task;}finally{if(startingOrigin===task)startingOrigin=null;}
}
async function stores(){try{if(!globalThis.caches)return null;const n=cacheNames();return{assets:await caches.open(n.assets),meta:await caches.open(n.meta)};}catch{return null;}}
export function assetURL(value){return blobs.get(canonical(value))||value;}
export function releaseDownloads(){for(const b of blobs.values())URL.revokeObjectURL(b);blobs.clear();}
export function useDownloadedAssets(manager=DefaultLoadingManager){manager.setURLModifier(assetURL);}
const verified=new Set(),bypass=new Set();
// The ZIP reader accepts only exact matches to the compiled release. Reuse the
// regular cache so imports, single downloads and room warm-up share every byte.
export async function saveImportedFile(item,data,mime,signal){
  const {sha256,bytes,model}=item;
  check(signal);
  const cache=await stores();
  if(!cache)throw Error('无法打开本地缓存，请检查存储权限');
  const url=absolute(model);
  url.searchParams.set('v',sha256.slice(0,12));
  const headers={'content-length':String(bytes),'content-type':mime,'x-dust2-sha256':sha256,
    'x-dust2-bytes':String(bytes),'x-dust2-asset-url':url.href};
  check(signal);
  try{
    await cache.assets.put(hashKey(sha256),new Response(data,{headers}));
  }catch(error){
    if(error.name==='QuotaExceededError')throw Error('本地空间不足，释放空间后可选取同一文件继续');
    throw Error('写入本地缓存失败，请检查可用空间和存储权限');
  }
  bypass.delete(sha256);
  verified.add(sha256);
}
export function notifyImport(){changed();}

export async function isAssetSaved(sha256,bytes){
  if(bundled&&(await bundledManifest()).files.some(f=>f.sha256===sha256&&f.bytes===bytes))return true;
  const cache=await stores();
  if(!cache||!sha256)return false;
  return matches(await cache.assets.match(hashKey(sha256)).catch(()=>null),sha256,bytes);
}

// Verify only the selected bundle during preparation. The catalog grid
// scans headers, never the entire collection. Each digest runs once per page.
export async function verifiedGearFile(sha256,bytes,signal){
  check(signal);
  if(verified.has(sha256))return isAssetSaved(sha256,bytes);
  if(bundled&&(await bundledManifest()).files.some(f=>f.sha256===sha256&&f.bytes===bytes))return true;
  const cache=await stores();
  if(!cache||!sha256)return false;
  const key=hashKey(sha256),hit=await cache.assets.match(key).catch(()=>null);
  if(!hit)return false;
  if(matches(hit,sha256,bytes)){
    const data=await hit.arrayBuffer().catch(()=>null);
    check(signal);
    if(data?.byteLength===bytes&&await digest(data)===sha256){
      verified.add(sha256);
      return true;
    }
  }
  check(signal);
  // Do not immediately re-use an independently cached bad HTTP response.
  bypass.add(sha256);
  await cache.assets.delete(key).catch(()=>{});
  return false;
}

// Inventory badges scan keys once. Open responses only for catalog hashes
// actually present, using the same byte-count check as individual equips.
export async function savedCatalogAssets(resources, signal){
  const expected=new Map(resources.map(item=>[item.sha256,item.bytes]));
  const saved=new Set();
  if(bundled){
    for(const file of (await bundledManifest()).files)
      if(expected.get(file.sha256)===file.bytes)saved.add(file.sha256);
  }
  if(!globalThis.caches||signal?.aborted)return saved;
  let cache,keys;
  try{
    cache=await caches.open(cacheNames().assets);
    keys=await cache.keys();
  }catch{return saved;}
  const prefix=hashKey('');
  const candidates=keys.filter(key=>{
    if(!key.url.startsWith(prefix))return false;
    const hash=key.url.slice(prefix.length);
    return expected.has(hash)&&!saved.has(hash);
  }).values();
  const checkNext=async()=>{
    for(const key of candidates){
      if(signal?.aborted)return;
      const hash=key.url.slice(prefix.length);
      const hit=await cache.match(key).catch(()=>null);
      if(matches(hit,hash,expected.get(hash)))saved.add(hash);
    }
  };
  await Promise.all(Array.from({length:4},checkNext));
  return saved;
}

/** SHA-keyed immutable assets. Without a supplied hash, the computed SHA is
 * indexed by URL; use sha256 or a versioned URL when optional content changes.
 * onProgress receives {loaded,total,fromCache,cached}, in decoded bytes. */
function pendingResult(promise,signal){
  if(!signal)return promise;
  return new Promise((resolve,reject)=>{const abort=()=>reject(signal.reason||new DOMException('已取消','AbortError'));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
}
export async function fetchCachedAsset(value,options={}){
  check(options.signal);const installed=await bundledEntry(value);
  if(installed&&(!options.sha256||options.sha256===installed.sha256)&&(!options.bytes||options.bytes===installed.bytes)){
    const response=await fetch(absolute(value),{signal:options.signal});if(!response.ok)throw Error('本地资源损坏，请重新安装客户端。');
    options.onProgress?.({loaded:installed.bytes,total:installed.bytes,fromCache:true,cached:true});return response;
  }
  const settings={...options};
  if(!settings.sha256){
    const manifest=manifestChecked?manifestMemory:await loadManifest({signal:settings.signal}).catch(error=>{check(settings.signal);return null;});
    const file=manifest?.files.find(f=>canonical(f.path)===canonical(value));
    if(file){settings.sha256=file.sha256;settings.bytes??=file.bytes;}
  }
  if(effects){
    const response=effectResponse(effects,settings.sha256,settings.bytes,absolute(value));
    if(response){
      check(settings.signal);
      settings.onProgress?.({loaded:settings.bytes,total:settings.bytes,fromCache:true,cached:effects.stored});
      return response;
    }
  }
  // One request per immutable object, including aliases in different categories.
  const key=typeof settings.sha256==='string'?settings.sha256.toLowerCase()+'@'+settings.bytes:canonical(value),existing=inflight.get(key);
  if(existing){
    try{const response=await pendingResult(existing,settings.signal);check(settings.signal);
      if((!settings.sha256||response.headers.get('x-dust2-sha256')===settings.sha256.toLowerCase())&&(!Number.isFinite(settings.bytes)||Number(response.headers.get('x-dust2-bytes'))===settings.bytes)){
        const n=Number(response.headers.get('x-dust2-bytes'));settings.onProgress?.({loaded:n,total:n,fromCache:true,cached:true});return response.clone();}}
    catch(error){check(settings.signal);}
  }
  const promise=readCachedAsset(value,settings);inflight.set(key,promise);
  try{return(await promise).clone();}finally{if(inflight.get(key)===promise)inflight.delete(key);}
}
async function readCachedAsset(value,{sha256,bytes,signal,onProgress}={}){
  check(signal);const url=absolute(value);url.hash='';
  if(sha256&&!/^[a-f\d]{64}$/i.test(sha256))throw new Error('无效的资源 SHA-256');
  sha256=sha256?.toLowerCase();if(sha256)url.searchParams.set('v',sha256.slice(0,12));
  const cache=await stores();let expected=sha256;
  if(!expected&&cache){const hit=await cache.meta.match(indexKey(url)).catch(()=>null);if(hit)expected=(await hit.json().catch(()=>null))?.sha256;}
  if(expected&&cache&&!bypass.has(expected)){const hit=await cache.assets.match(hashKey(expected)).catch(()=>null),length=Number(hit?.headers.get('x-dust2-bytes'));
    if(matches(hit,expected,bytes)){check(signal);onProgress?.({loaded:length,total:length,fromCache:true,cached:true});return hit;}}
  await ensureDownloadOrigin(signal);
  const response=await fetchAssetDownload(url,{pageURL:document.baseURI,sha256,signal,cache:!sha256?'default':bypass.has(sha256)?'reload':'force-cache',fetcher:(target,request)=>fetchRelayAsset(remoteAsset(target),request,{bytes,sha256})});
  if(!response.ok||response.type==='opaque')throw new Error(`资源下载失败 (${response.status})：${url.pathname.split('/').pop()}`);
  // If transfer, length or digest validation fails, retry over the
  // network on the next explicit request, never from a poisoned HTTP hit.
  if(sha256)bypass.add(sha256);
  if(response.headers.get('content-type')?.includes('text/html')&&!url.pathname.endsWith('.html'))throw new Error(`资源地址返回了网页：${url.pathname.split('/').pop()}`);
  // Models and clips have sizes from the compiled local catalog. Read into a
  // single bounded buffer so hashing does not require another full Blob copy.
  const exact=Number.isSafeInteger(bytes)&&bytes>0&&bytes<=32*1024*1024?new Uint8Array(bytes):null;
  const chunks=[];let received=0;const reader=response.body?.getReader();
  const accept=value=>{
    if(Number.isFinite(bytes)&&received+value.byteLength>bytes)throw Error('资源不完整，实际长度超过清单');
    if(exact)exact.set(value,received);else chunks.push(value);
    received+=value.byteLength;
    onProgress?.({loaded:received,total:bytes||received,fromCache:false,cached:false});
  };
  try{
    if(reader){while(true){check(signal);const {done,value}=await reader.read();if(done)break;accept(value);}}
    else accept(new Uint8Array(await response.arrayBuffer()));
  }
  catch(error){await reader?.cancel(error).catch(()=>{});throw error;}
  finally{reader?.releaseLock?.();}
  check(signal);if(Number.isFinite(bytes)&&received!==bytes)throw new Error(`资源不完整：${url.pathname.split('/').pop()}，请重试`);
  const body=exact||new Blob(chunks,{type:response.headers.get('content-type')||'application/octet-stream'});
  const actual=await digest(exact||await body.arrayBuffer());
  check(signal);if(sha256&&actual!==sha256)throw new Error(`资源校验失败：${url.pathname.split('/').pop()}，请重试`);
  bypass.delete(actual);
  verified.add(actual);
  const headers=new Headers(response.headers);headers.delete('content-encoding');headers.delete('transfer-encoding');headers.set('content-length',String(received));
  headers.set('x-dust2-sha256',actual);headers.set('x-dust2-bytes',String(received));headers.set('x-dust2-asset-url',url.href);
  const result=new Response(body,{status:200,headers});let cached=false;
  if(cache){try{await cache.assets.put(hashKey(actual),result.clone());await cache.meta.put(indexKey(url),new Response(JSON.stringify({sha256:actual,bytes:received}),{headers:{'content-type':'application/json'}}));cached=true;changed();}
    catch(error){console.warn('资源已加载，但浏览器未保存持久缓存：',error.name||error.message);}}
  // Reporting only. Regardless of source, the exact byte count and digest
  // above must match. Never accept a header as verification of the content.
  const fromCache=!!sha256&&actual===sha256&&headers.get('x-dusk-source')==='apk-data'&&
    /DustII(?:Android|Guest)\//.test(globalThis.navigator?.userAgent||'');
  check(signal);onProgress?.({loaded:received,total:bytes||received,fromCache,cached});return result;
}

async function loadManifest({signal,refresh=true}={}){
  check(signal);if(!refresh&&manifestMemory)return manifestMemory;const cache=await stores();
  if(!refresh&&cache){const hit=await cache.meta.match(manifestURL());if(hit){manifestMemory=clientAssetManifest(await hit.json(),!!globalThis.__DUST2_PRIVATE_MAP__);return manifestMemory;}}
  try{if(!bundled)await ensureDownloadOrigin(signal);
    const response=bundled?await fetch(manifestURL(),{cache:'no-cache',signal}):await fetchAssetDownload(manifestURL(),{pageURL:document.baseURI,cache:'no-cache',signal});if(!response.ok)throw new Error(`资源清单加载失败 (${response.status})`);
    const manifest=await response.clone().json();
    if(!Array.isArray(manifest.files)||!manifest.files.every(f=>typeof f.path==='string'&&Number.isSafeInteger(f.bytes)&&f.bytes>=0&&/^[a-f\d]{64}$/i.test(f.sha256)))throw new Error('资源清单格式错误');
    manifestMemory=clientAssetManifest(manifest,!!globalThis.__DUST2_PRIVATE_MAP__);manifestChecked=true;try{await cache?.meta.put(manifestURL(),response.clone());}catch{}return manifestMemory;
  }catch(error){check(signal);const hit=await cache?.meta.match(manifestURL());if(hit){manifestMemory=clientAssetManifest(await hit.json(),!!globalThis.__DUST2_PRIVATE_MAP__);manifestChecked=true;return manifestMemory;}throw error;}
}

async function matchManifest(manifest, flat, signal) {
  if (!flat) return manifest;
  const sceneFile = manifest.files.find(file => /\/dust2-(web|clear)\.gltf$/.test(file.path));
  if (!sceneFile) return flatMatchManifest(manifest);
  const response = await fetchCachedAsset(sceneFile.path, {...sceneFile, signal});
  return flatMatchManifest(manifest, cutoutImagePaths(await response.json(), sceneFile.path));
}

async function collectAssets({signal,onProgress,makeBlobs=false,flat=false,allowPack=false}={}){
  if(makeBlobs)releaseDownloads();const controller=new AbortController(),parent=signal,abort=()=>controller.abort(parent?.reason);
  parent?.addEventListener('abort',abort,{once:true});if(parent?.aborted)abort();signal=controller.signal;let workers=[];
  try{const manifest=await matchManifest(await loadManifest({signal}),flat,signal),total=manifest.files.reduce((n,f)=>n+f.bytes,0);
    let next=0,complete=0,bytes=0,lastBytes=0,lastTime=performance.now(),rate=0,cachedFiles=0;
    const tick=current=>{const now=performance.now(),elapsed=(now-lastTime)/1000;if(elapsed>.35){rate=(bytes-lastBytes)/elapsed;lastTime=now;lastBytes=bytes;}onProgress?.({bytes,total,complete,count:manifest.files.length,rate,current,cachedFiles});};tick('准备地图资源');
    const plan=allowPack?describeEffectPack(manifest,soundMeta()):null;
    if(allowPack&&effects?.sha256!==plan?.sha256)effects=null;
    const files=plan?manifest.files.filter(f=>f.group!=='audio'):manifest.files;
    const read=async file=>{
      check(signal);
      if(allowPack&&preparedImage(file)){
        bytes+=file.bytes;cachedFiles++;complete++;tick(file.group);return;
      }
      const url=absolute(file.path);url.searchParams.set('v',file.sha256.slice(0,12));let seen=0,fromCache=false;
      const response=await fetchCachedAsset(url,{sha256:file.sha256,bytes:file.bytes,signal,onProgress:p=>{bytes+=p.loaded-seen;seen=p.loaded;fromCache=p.fromCache;tick(file.group);}});
      if(makeBlobs)blobs.set(canonical(url),URL.createObjectURL(await response.blob()));if(fromCache)cachedFiles++;complete++;tick(file.group);
    };
    workers=Array.from({length:2},async()=>{while(next<files.length)await read(files[next++]);});
    if(plan)workers.push((async()=>{
      let credited=0;
      const progress=ratio=>{
        const loaded=Math.round(ratio*plan.logicalBytes);
        bytes+=loaded-credited;credited=loaded;tick('audio');
      };
      const pack=effects||await openEffectBlock({
        plan,signal,cache:(await stores())?.assets,key:hashKey,digest,progress,
        request:(url,options)=>fetch(absolute(url),options)
      }).catch(error=>{check(signal);console.warn('音效包不可用，逐个加载',error.name);return null;});
      check(signal);
      if(!pack){
        bytes-=credited;
        const items=manifest.files.filter(f=>f.group==='audio');
        for(const item of items)await read(item);
        return;
      }
      effects=pack;
      if(!credited||plan.installed)cachedFiles+=plan.count;
      complete+=plan.count;
      progress(1);
    })());
    await Promise.all(workers);
    if(makeBlobs)useDownloadedAssets();
    return manifest;
  }catch(error){controller.abort();await Promise.allSettled(workers);if(makeBlobs)releaseDownloads();throw error;}
  finally{parent?.removeEventListener('abort',abort);}
}
export async function downloadAssets(options={}){
  if(bundled){const manifest=await matchManifest(await loadManifest({signal:options.signal}),options.flat,options.signal);const installed=await bundledManifest();const files=new Map(installed.files.map(f=>[f.path,f]));if(!manifest.files.every(f=>files.get(f.path)?.sha256===f.sha256))throw Error('基础资源不完整，请下载完整客户端。');options.onProgress?.({bytes:manifest.totalBytes,total:manifest.totalBytes,complete:manifest.files.length,count:manifest.files.length,rate:0,current:'读取已安装资源'});return manifest;}
  // A worker serves verified asset entries only in its own document directory.
  // The root worker deliberately passes /play/ through; those map pages need
  // Blob URLs so GLTF/texture readers reuse the bytes just fetched from CDN.
  const worker=globalThis.navigator?.serviceWorker?.controller;
  const controlled=!globalThis.__DUST2_PRIVATE_MAP__&&!!worker?.scriptURL&&new URL('.',worker.scriptURL).href===base().href;
  return collectAssets({...options,makeBlobs:!controlled,allowPack:true});
}
export async function saveBaseAssets(options={}){
  if(!await stores())throw new Error('此浏览器无法使用离线缓存，请使用 HTTPS 或本机地址');await collectAssets({...options,makeBlobs:false});
  const stats=await getAssetCacheStats();if(!stats.complete)throw new Error('浏览器存储空间不足或缓存未能保存，请释放空间后重试');return stats;
}
export async function getAssetCacheStats(){
  const cache=await stores(),manifest=await loadManifest({refresh:false}).catch(()=>null);
  const stats={supported:!!cache,bytes:0,count:0,baseBytes:0,baseCount:0,totalBytes:manifest?.files.reduce((n,f)=>n+f.bytes,0)||0,totalCount:manifest?.files.length||0,complete:false,persisted:false,usage:null,quota:null};
  if(cache){
    // Read headers once per key. Reuse that index for all base manifest checks.
    const lengths=new Map(),keys=(await cache.assets.keys()).values();
    const scan=async()=>{
      for(const key of keys){
        const hit=await cache.assets.match(key);
        if(!hit)continue;
        const bytes=Number(hit.headers.get('x-dust2-bytes'))||0;
        lengths.set(key.url||String(key),bytes);
        stats.bytes+=bytes;stats.count++;
      }
    };
    await Promise.all(Array.from({length:4},scan));
    const plan=manifest&&describeEffectPack(manifest,soundMeta());
    const stored=plan&&(plan.installed||lengths.get(hashKey(plan.sha256))===plan.bytes);
    for(const file of manifest?.files||[]){
      if(stored&&file.group==='audio'){stats.baseCount++;stats.baseBytes+=file.bytes;continue;}
      if(lengths.get(hashKey(file.sha256.toLowerCase()))===file.bytes){stats.baseCount++;stats.baseBytes+=file.bytes;}}
    stats.complete=stats.totalCount>0&&stats.baseCount===stats.totalCount;}
  const privateName=privateMapCacheName();stats.privateMapBytes=0;
  if(privateName&&globalThis.caches){try{const maps=await caches.open(privateName);for(const key of await maps.keys()){const response=await maps.match(key),bytes=Number(response?.headers.get('Content-Length'))||0;stats.privateMapBytes+=bytes;stats.bytes+=bytes;stats.count++;}}catch{}}
  try{stats.persisted=await navigator.storage?.persisted?.()||false;const e=await navigator.storage?.estimate?.();stats.usage=e?.usage??null;stats.quota=e?.quota??null;}catch{}return stats;
}
export async function clearAssetCache(){verified.clear();bypass.clear();const n=cacheNames(),privateName=privateMapCacheName();if(globalThis.caches)await Promise.all([caches.delete(n.assets),caches.delete(n.meta),...(privateName?[caches.delete(privateName)]:[])]);effects=null;manifestMemory=null;manifestChecked=false;changed();return getAssetCacheStats();}
