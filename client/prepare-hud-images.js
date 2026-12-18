import {shareProvider} from '../shared/share-endpoints.js';
import {hudPlan} from '../shared/hud-assets.js';
import {packInfo} from '../shared/effect-pack.js';
import {publicPoolAssetCacheBase} from '../shared/public-map-paths.js';
import {installArt} from './image-asset-url.js';
import {openEffectBlock} from './effect-block.js';

async function digest(bytes){
 const id=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(id),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function prepareHudImages(){
 const meta=document.querySelector('meta[name="dusk-ui"]'),info=packInfo(meta?.content);
 if(!info||!meta.dataset.index||meta.dataset.index.length>64000)return;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),shareProvider(globalThis.location?.origin)?24000:4000);
 try{
  const layout=hudPlan(JSON.parse(atob(meta.dataset.index)));
  if(!layout)return;
  const plan={...layout,...info,path:info.path.replace('dusk-fx','dusk-ui'),installed:meta.hasAttribute('data-installed')};
  const base=publicPoolAssetCacheBase(document.baseURI,{installed:false});
  const key=id=>new URL('__asset_cache__/sha256/'+id,base).href;
  const cache=plan.installed?null:await globalThis.caches?.open('dust2-assets-v1:'+base.pathname).catch(()=>null);
  const pack=await openEffectBlock({plan,cache,key,signal:controller.signal,digest,request:(file,opts)=>fetch(new URL(file,document.baseURI),opts)});
  if(pack&&!controller.signal.aborted)installArt(plan,pack);
 }catch{ /* Older gateways can always use the per-image resolver. */ }
 finally{clearTimeout(timer);}
}
