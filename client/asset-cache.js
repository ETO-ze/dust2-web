import {bundled} from './bundled-assets.js';
import {publicPoolAssetCacheBase} from '../shared/public-map-paths.js';

const cacheBase=()=>publicPoolAssetCacheBase(document.baseURI,{installed:bundled||!!globalThis.__DUST2_PORTABLE__});
export const cacheNames=()=>({assets:`dust2-assets-v1:${cacheBase().pathname}`,meta:`dust2-meta-v1:${cacheBase().pathname}`});
export const hashKey=hash=>new URL(`__asset_cache__/sha256/${hash}`,cacheBase()).href;

export function matches(hit,hash,bytes){
  return !!hit&&hit.headers.get('x-dust2-sha256')===hash&&
    (!Number.isFinite(bytes)||Number(hit.headers.get('x-dust2-bytes'))===bytes);
}

export async function cachedPreview(sha256,bytes){
  if(!sha256||!globalThis.caches)return null;
  try{
    const cache=await caches.open(cacheNames().assets);
    const hit=await cache.match(hashKey(sha256));
    if(!matches(hit,sha256,bytes)||hit.headers.get('content-type')!=='image/webp')return null;
    const blob=await hit.blob();
    if(blob.size!==bytes)return null;
    const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')===sha256?blob:null;
  }catch{return null;}
}
