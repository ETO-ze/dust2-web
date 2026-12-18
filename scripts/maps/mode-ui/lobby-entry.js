import {readHostInvite} from '../../../shared/host-invite.js';
import {nativeHost} from '../../../client/native-host.js';
import {boundedRead} from '../../../client/io-timeout.js';
import {isMap} from './portal-state.js';

export async function openHostInvite(value,{
  origin=location.origin,native=nativeHost,navigate=url=>location.assign(url),
  confirmHost=host=>window.confirm('即将进入 '+host+' 的独立服务器。请仅打开可信房主发来的链接。')
}={}){
  const target=readHostInvite(value,origin);
  if(!target.sameOrigin){
    if(native.installed){
      // The Android host shows the real domain before switching to an
      // isolated guest WebView. Do not fall through on a failed bridge.
      await native.request('openRoomHost',{url:target.url});
      return;
    }
    if(!confirmHost(target.host))return;
  }
  navigate(target.url);
}

export async function loadArenaIndex(parent,{
  fetcher=globalThis.fetch,timeout=20000,previewTimeout=12500
}={}){
  parent.throwIfAborted();
  const scope=new AbortController();
  const cancel=()=>scope.abort(parent.reason);
  parent.addEventListener('abort',cancel,{once:true});
  const json=async(path,signal)=>{
    const res=await fetcher(path,{cache:'no-cache',signal});
    if(!res.ok)throw Error('目录请求失败 '+res.status);
    return res.json();
  };
  const pictures=boundedRead(scope.signal,previewTimeout,signal=>
    json('/perf/mode-previews/previews.json',signal)).then(data=>data?.maps||{},()=>({}));
  const required=Promise.all(['/perf/catalog.json','/perf/graphics.json']
    .map(path=>boundedRead(scope.signal,timeout,signal=>json(path,signal))));
  Promise.allSettled([pictures,required]).then(()=>parent.removeEventListener('abort',cancel));
  try{
    const [pool,graphics]=await required;
    const routes=new Map(graphics.maps.map(item=>[item.id,item]));
    const maps=pool.maps.filter(m=>isMap(m.id)&&routes.get(m.id)?.performanceURL)
      .map(m=>({...m,...routes.get(m.id)}));
    if(!maps.length)throw Error('没有可用地图');
    return {maps,pictures};
  }catch(error){
    scope.abort();
    parent.throwIfAborted();
    throw error;
  }
}
