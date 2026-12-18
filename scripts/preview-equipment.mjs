/** Launch a loopback-only equipment preview, reusing the same revision if it's already open. */
import {access} from 'node:fs/promises';
import {fork,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {once} from 'node:events';
import {EQUIPMENT_MOUNT} from '../shared/download-config.js';
import {startCosmeticOrigin,localEquipmentSource} from '../server/cosmetic-store.js';

const repo=fileURLToPath(new URL('../',import.meta.url));
const [source,gameDist,mapRoot,...flags]=process.argv.slice(2);
if(!source||!gameDist||!mapRoot)throw Error('Expected <store-directory|store.zip> <game-dist> <map-root> [--gloves|--lobby] [--same-origin] [--fast-start] [--open]');
const port=(value,fallback)=>{
  const n=Number(value||fallback);
  if(!Number.isInteger(n)||n<1||n>65535)throw Error('Invalid preview port');
  return n;
};
const integrated=flags.includes('--same-origin');
const fast=flags.includes('--fast-start');
if(fast&&(!integrated||!process.env.DUSK_PREVIEW_REVISION))throw Error('--fast-start requires --same-origin and DUSK_PREVIEW_REVISION');
const storePort=integrated?null:port(process.env.DUSK_PREVIEW_STORE_PORT,8098);
const uiPort=port(process.env.DUSK_PREVIEW_PORT,33442);
if(storePort===uiPort)throw Error('Use separate ports for the game and the store');
const game='http://127.0.0.1:'+uiPort+'/';
const base=integrated?EQUIPMENT_MOUNT:'http://127.0.0.1:'+storePort+'/';
const store=new URL(base,game).href;
const target=flags.includes('--lobby')?game:game+'?tab=equipment&panel='+(flags.includes('--gloves')?'gloves':'skins');
const {directory,archive,revision}=await localEquipmentSource(source);
if(!/^[a-f0-9]{64}$/.test(revision)||process.env.DUSK_PREVIEW_REVISION&&process.env.DUSK_PREVIEW_REVISION!==revision)
  throw Error('Unexpected equipment catalog revision');
await Promise.all([access(path.join(mapRoot,'catalog.json')),access(path.join(gameDist,'scripts/maps/mode-ui/index.html'))]);

async function probe(url){
  let response;
  try{response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(6000)});}
  catch(e){if(e.cause?.code==='ECONNREFUSED')return null;throw e;}
  if(!response.ok)throw Error('Unexpected service on '+url);
  return response.json();
}
let origin,child;
const stop=()=>{
  if(child?.connected)child.disconnect();
  origin?.close();
};
try{
  const delivery=await probe(game+'perf/download-config.json');
  if(delivery&&(delivery.cosmeticBaseURL!==base||delivery.fallbackToGameServer!==false))
    throw Error('A different game is using '+game);
  if(delivery&&integrated&&process.env.DUSK_LAUNCH_MODE){
    const existing=await probe(game+'perf/share.json'),wantsAuto=process.env.DUSK_LAUNCH_MODE==='public-rooms';
    if(existing?.canManage!==true || existing.autoShare!==wantsAuto ||
       (!wantsAuto&&!['off','error'].includes(existing.phase)))
      throw Error('此端口上的主机使用了不同的分享设置，请改用空闲的 DUSK_PREVIEW_PORT。');
  }
  const live=integrated&&!delivery?null:await probe(store+'catalog.json');
  if(live&&live.revision!==revision)throw Error('A different catalog is using '+store);
  if(!live)console.log(fast?'正在检查装备目录，各文件首次使用前会校验完整内容。':'正在核验完整装备库，请保留此窗口。');
  if(!integrated&&!live){
    const started=await startCosmeticOrigin({directory,archive,revision,port:storePort});
    origin=started.server;
    console.log('Verified',started.count,'objects');
  }
  if(!delivery){
    child=fork(path.join(repo,'server/performance-maps.js'),[],{
      cwd:repo,windowsHide:true,stdio:['ignore','pipe','inherit','ipc'],
      env:{...process.env,HOST:'127.0.0.1',PORT:String(uiPort),PERF_MAP_ROOT:path.resolve(mapRoot),
        PERF_GAME_DIST:path.resolve(gameDist),PERF_PUBLIC_DIR:path.join(repo,'public'),PERF_ASSET_BASE_URL:'',
        DUSK_EQUIPMENT_VERIFY:fast?'first-use':'full',
        DUSK_EQUIPMENT_DIRECTORY:integrated&&directory||'',DUSK_EQUIPMENT_ARCHIVE:integrated&&archive||'',
        DUSK_EQUIPMENT_REVISION:integrated?revision:'',
        DUST2_COSMETIC_BASE_URL:integrated?'':store,DUST2_DOWNLOAD_FALLBACK:'false',DUSTII_GRID_VISION:'0'}
    });
    child.once('exit',code=>{origin?.close();if(code)process.exitCode=code;});
    const signals={signal:AbortSignal.timeout(integrated?300000:45000)};
    await Promise.race([once(child.stdout,'data',signals),once(child,'exit',signals).then(()=>{throw Error('Gateway stopped during startup');})]);
    child.stdout.resume();
    if((await probe(game+'perf/download-config.json'))?.cosmeticBaseURL!==base)
      throw Error('Equipment routing failed');
    if(integrated&&(await probe(store+'catalog.json'))?.revision!==revision)
      throw Error('Mounted a different equipment catalog');
  }
  if(origin||child)for(const sig of ['SIGINT','SIGTERM','disconnect'])process.once(sig,stop);
  console.log(target);
  if(flags.includes('--open')&&process.platform==='win32')
    spawn('explorer.exe',[target],{windowsHide:true,stdio:'ignore'}).unref();
}catch(error){stop();throw error;}
