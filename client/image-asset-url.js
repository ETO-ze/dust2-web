import {assetDownloadURL,getDownloadOrigin,initDownloadOrigin} from './download-origin.js';
import {bundled} from './bundled-assets.js';

// Blobs live as long as the gameplay frame. Late HUD updates reuse the same
// URL per icon. No data for a custom skin or another origin is substituted.
let artwork=null;
export function installArt(plan,pack,base=document.baseURI){
 if(artwork)for(const entry of artwork.values())if(entry.url)URL.revokeObjectURL(entry.url);
 artwork=new Map();
 const assets=new Map();
 for(const [file,item] of plan.paths){
  if(!assets.has(item.sha256))assets.set(item.sha256,{...item,blob:pack.blob,url:null});
  artwork.set(new URL(file,base).href,assets.get(item.sha256));
 }
}
export function preparedImage(file){
 const item=artwork?.get(new URL(file.path,document.baseURI).href);
 return !!item&&item.sha256===file.sha256&&file.bytes===item.bytes;
}
/** Shared UI art follows the verified delivery config; installed art stays local.
 * Radar/preview URLs outside this document's assets directory stay unchanged. */
export function imageAssetURL(value,pageURL=document.baseURI,sha256){
 if(bundled)return value;
 const original=new URL(value,pageURL);
 const item=artwork?.get(original.href);
 if(item&&(!sha256||item.sha256===sha256)){
  item.url??=URL.createObjectURL(item.blob.slice(item.offset,item.offset+item.bytes,item.type));
  return item.url;
 }
 const mapped=assetDownloadURL(original,{pageURL,sha256});
 return mapped.href===original.href?value:mapped.href;
}
export function hydrateHomeImages(root=document){
 for(const image of root.querySelectorAll('img[data-game-src]'))image.src=imageAssetURL(image.dataset.gameSrc);
}
export async function initHomeImages(){
 if(!bundled&&!getDownloadOrigin())await initDownloadOrigin({pageURL:document.baseURI});
 hydrateHomeImages();
}
// Hidden <img> still download. Assign map art only after Start/Join, never on
// card selection. Mirage's verified bootstrap supplies its own radar/cover.
export function prepareHomeMapImages(mapId,root=document){
 root.documentElement.style.setProperty('--loading-map-cover','none');
 for(const image of root.querySelectorAll('img[data-map-image]')){
  if(image.dataset.mapImage===mapId)image.src=imageAssetURL(image.dataset.mapSrc);
  else image.removeAttribute('src');
 }
 if(mapId==='de_dust2')root.documentElement.style.setProperty('--loading-map-cover',`url(${JSON.stringify(new URL(imageAssetURL('assets/valve-dust2/de_dust2_1_png.png'),document.baseURI).href)})`);
 else if(globalThis.__DUST2_PRIVATE_MAP__?.mapId===mapId){
  const render=globalThis.__DUST2_PRIVATE_MAP__.renderUrl;
  const radar=new URL('../../../radars/'+mapId+'.png',render).href,cover=new URL('../../../previews/'+mapId+'.png',render).href;
  for(const image of root.querySelectorAll('.loading-tactical img,.map-emblem img')){image.src=radar;image.alt=mapId+' 战术地图';}
  root.documentElement.style.setProperty('--loading-map-cover',`url(${JSON.stringify(cover)})`);
 }
}
