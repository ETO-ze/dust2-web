import {shareProvider} from '../shared/share-endpoints.js';
import {cosmeticObjectPath} from '../shared/cosmetic-objects.js';
import {validateDownloadConfig} from '../shared/download-config.js';
import {isPackagedAgentPath} from '../shared/packaged-agent-assets.js';
import {isPackagedSkinPath} from '../shared/packaged-skin-assets.js';
import {packagedMusicKitForPath} from '../shared/music-kits.js';

const DEFAULT_CONFIG=Object.freeze({schemaVersion:1,assetBaseURL:null,mapBaseURL:null,fallbackToGameServer:false});
const AVAILABILITY_STATUS=new Set([404,408,429,500,502,503,504]);
let downloadOrigin=null;
const defaultPageURL=()=>globalThis.document?.baseURI||globalThis.location?.href;
const check=signal=>{if(signal?.aborted)throw signal.reason||new DOMException('已取消','AbortError');};
const networkError=error=>error?.name!=='AbortError'&&(error instanceof TypeError||error?.name==='NetworkError');

export function getDownloadOrigin(){return downloadOrigin;}

/** Only the game's own endpoint may authorize another static download origin.
 * A missing endpoint preserves compatibility with older same-origin servers. */
export async function initDownloadOrigin({configURL,pageURL=defaultPageURL(),signal,fetcher=globalThis.fetch}={}){
 check(signal);
 const page=new URL(pageURL),url=new URL(configURL||'download-config.json',page);
 if(!['http:','https:'].includes(page.protocol)||url.origin!==page.origin||url.username||url.password||url.href.includes('?')||url.href.includes('#'))
  throw Error('Download configuration must come from the game origin');
 const response=await fetcher(url,{signal,cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error'});
 check(signal);
 if(response.url&&new URL(response.url).origin!==page.origin)throw Error('Download configuration redirected outside the game origin');
 if(response.type==='opaque'||response.type==='opaqueredirect')throw Error('Download configuration response is unreadable');
 const config=response.status===404?DEFAULT_CONFIG:
  response.ok?validateDownloadConfig(await response.json(),page):null;
 check(signal);
 if(!config)throw Error('Download configuration unavailable ('+response.status+')');
 downloadOrigin=config;
 return config;
}

/** Recognize assets relative to the source document, preserving their logical
 * URLs for hash checks and cache keys. No API, map or websocket route is moved. */
export function assetDownloadURL(value,{pageURL=defaultPageURL(),config=downloadOrigin||DEFAULT_CONFIG,sha256}={}){
 const page=new URL(pageURL),url=new URL(value,page),prefix=new URL('assets/',new URL('.',page));
 if((!config.assetBaseURL&&!config.cosmeticBaseURL)||url.origin!==page.origin||!url.pathname.startsWith(prefix.pathname)||url.username||url.password||url.hash)
  return url;
 const relative=url.pathname.slice(prefix.pathname.length);
 if(!relative||relative.split('/').some(part=>!part||part==='.'||part==='..')||/%(?:2e|2f|5c)/i.test(relative)||relative.includes('\\'))
  throw Error('Asset download path is outside the source assets directory');
 // A private map server may already carry newly verified skin models in its package.
 const map=globalThis.__DUST2_PRIVATE_MAP__;
 const assetPath='assets/'+relative;
 const object=config.cosmeticBaseURL&&cosmeticObjectPath(assetPath,sha256);
 if(object)return new URL(object,config.cosmeticBaseURL);
 if(!config.assetBaseURL)return url;
 if(map?.flatOnly||map?.graphicsMode==='quality'){
  if(isPackagedSkinPath(assetPath)&&Array.isArray(map.localSkinPaths)&&map.localSkinPaths.includes(assetPath))return url;
  if(isPackagedAgentPath(assetPath)&&Array.isArray(map.localAgentPaths)&&map.localAgentPaths.includes(assetPath))return url;
  const musicKit=packagedMusicKitForPath(assetPath);
  if(musicKit&&Array.isArray(map.localMusicKits)&&map.localMusicKits.includes(musicKit))return url;
 }
 const remote=new URL('./'+relative,config.assetBaseURL);
 remote.search=url.search;
 return remote;
}

// A stalled origin must not hold the entire queue one file at a time.
// Only the game's explicitly enabled fallback can replace a remote source.
// Misses for individual objects and access denials never open this circuit.
const outages=new WeakMap();
function objectTransfer(config,remote) {
 if(!config.fallbackToGameServer||!config.cosmeticBaseURL||
    !remote.href.startsWith(config.cosmeticBaseURL+'objects/'))return null;
 let state=outages.get(config);
 if(!state){state={errors:0,retryAt:0};outages.set(config,state);}
 return state;
}
function unavailable(state){
 if(state&&++state.errors>=2)state.retryAt=Date.now()+12000;
}

export async function fetchAssetDownload(value,options={}){
 const {pageURL=defaultPageURL(),config=downloadOrigin||DEFAULT_CONFIG,fetcher=globalThis.fetch,sha256,...request}=options;
 check(request.signal);
 const original=new URL(value,pageURL),remote=assetDownloadURL(original,{pageURL,config,sha256});
 const fetchOriginal=async()=>{check(request.signal);const response=await fetcher(original,request);check(request.signal);return response;};
 if(remote.href===original.href)return fetchOriginal();
 const state=objectTransfer(config,remote);
 if(state?.retryAt>Date.now())return fetchOriginal();
 let response,deadline,timer;
 // The visitor has already confirmed the temporary site in this browser.
 // Only requests to a mounted object on that same site need its session.
 // External static hosts must never receive those cookies.
 const localObject=remote.origin===new URL(pageURL).origin && shareProvider(remote.origin)==='pinggy' &&
  remote.pathname.startsWith('/perf/equipment/objects/') && request.credentials!=='omit';
 const upstream={...request,mode:'cors',credentials:localObject?'same-origin':'omit',...(localObject?{redirect:'error'}:{})};
 // Keep the caller's signal attached after the headers arrive. Consumers
 // still own the body and can cancel an in-progress stream.
 if(state&&typeof AbortSignal.any==='function'){
  deadline=new AbortController();
  upstream.signal=request.signal?AbortSignal.any([request.signal,deadline.signal]):deadline.signal;
  timer=setTimeout(()=>deadline.abort(new DOMException('资源服务连接超时','TimeoutError')),3800);
 }
 try{response=await fetcher(remote,upstream);}
 catch(error){
  check(request.signal);
  if(!config.fallbackToGameServer||(!deadline?.signal.aborted&&!networkError(error)))throw error;
  unavailable(state);
  return fetchOriginal();
 }finally{clearTimeout(timer);}
 check(request.signal);
 if(state&&response.ok){state.errors=0;state.retryAt=0;}
 if(config.fallbackToGameServer&&AVAILABILITY_STATUS.has(response.status)){
  if(response.status!==404)unavailable(state);
  await response.body?.cancel().catch(()=>{});
  check(request.signal);
  return fetchOriginal();
 }
 return response;
}
