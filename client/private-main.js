import {laddersForMap,PRIVATE_MOVEMENT_MODEL} from '../shared/ladder-movement.js';
import {configurePrivateMap} from '../shared/private-map-context.js';
import {privateConfig} from './private-game-config.js';
import {requestMapConfig} from './map-startup.js';
import {MIRAGE_JUMP_LINKS} from '../shared/private-map-jump-links.js';
import {initDownloadOrigin} from './download-origin.js';
import {prepareHudImages} from './prepare-hud-images.js';
import {hydrateHomeImages} from './image-asset-url.js';
import {privateMapDownloads,privateMapFetcher} from './private-map-download.js';
import {mountPortalRoom,mapCover} from './portal-room.js';
import {mountGameRoomDirectory} from './game-room-directory.js';
import {consumeDirectoryJoin} from '../scripts/maps/mode-ui/room-directory.js';
import {embeddedMatch, acceptLaunch, notifyPortal} from './portal-bridge.js';
import './portal-controls.css';

// The directory stays usable if the selected map's worker is busy or still loading.
const directoryRoute=/^\/perf\/(quality\/)?play\/(de_[a-z0-9]+)\/$/.exec(location.pathname);
let gameRuntime;
if(embeddedMatch){
 document.body.classList.add('portal-match');
 const mapId=directoryRoute[2];
 document.documentElement.style.setProperty('--loading-map-cover','url("/perf/mode-previews/'+mapCover(mapId)+'")');
 for (const link of document.querySelectorAll('[data-map-library]')) {
   link.textContent='返回大厅';
   link.addEventListener('click',event=>{event.preventDefault();notifyPortal('return');});
 }
}else if(directoryRoute){
 mountPortalRoom(directoryRoute[2],directoryRoute[1]?'quality':'performance');
 const directory=mountGameRoomDirectory({id:directoryRoute[2],graphicsMode:directoryRoute[1]?'quality':'performance'},room=>{
  if(!gameRuntime)return false;
  gameRuntime.joinDirectoryRoom(room);
  return true;
 });
 window.addEventListener('pagehide',event=>{if(!event.persisted)directory.dispose();});
}

async function bootstrap(){
 const request=async url=>{const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('私有地图配置暂不可用 ('+r.status+')');return r.json();};
 const art=prepareHudImages();
 const originalConfig=privateConfig(await requestMapConfig(new URL('private-map.json',location.href),{
   onWait(seconds){
     if(embeddedMatch)notifyPortal('map-wait',{seconds});
     else {
       const status=document.getElementById('menu-status');
       if(status)status.textContent=seconds?'正在释放上一张地图的资源，约 '+seconds+' 秒后自动重试…':'正在准备对战菜单与装备库…';
     }
   }
 }),location.href);
 const delivery=await initDownloadOrigin({configURL:new URL('../../../download-config.json',originalConfig.renderUrl),pageURL:location.href});
 await art;
 hydrateHomeImages();
 const config=privateMapDownloads(originalConfig,delivery),mapFetch=privateMapFetcher(config);
 const jumpLinks=config.id==='de_mirage'?MIRAGE_JUMP_LINKS:[];
 const jumpDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(jumpLinks)))),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(config.jumpLinksSha256!==jumpDigest)throw Error('私有地图跳点与服务器版本不同');
 const verifiedJSON=async(url,expected,label)=>{const r=await mapFetch(url,{cache:'no-store'});if(!r.ok)throw Error(label+'暂不可用');const bytes=await r.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');if(hash!==expected)throw Error(label+'与服务器版本不同');return JSON.parse(new TextDecoder().decode(bytes));};
 const [meta,nav]=await Promise.all([verifiedJSON(config.metadataUrl,config.metadataSha256,'出生与包点信息'),verifiedJSON(config.navUrl,config.navigationSha256,'导航')]);
 if(meta.id!==config.id||meta.public!==false||meta.sourceSha256!==config.sourceSha256)throw Error('原始地图版本与服务器不一致');
 if(config.doorsSha256||config.doors?.length){
  if(!Array.isArray(config.doors))throw Error('互动门数据无效');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(config.doors)));
  const actual=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  if(actual!==config.doorsSha256)throw Error('互动门与服务器版本不一致，请刷新地图');
 }
 if(config.movementModel===PRIVATE_MOVEMENT_MODEL){
  const ladderBytes=new TextEncoder().encode(JSON.stringify(laddersForMap(meta)));
  const ladderHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',ladderBytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(ladderHash!==config.laddersSha256)throw Error('梯子数据与服务器版本不同');
 }
 const map=configurePrivateMap(meta,nav,config);
 const radarBase=new URL('../../../radars/',config.renderUrl),transforms=await request(new URL('transforms.json',radarBase));
 const radar=transforms[map.id];if(!radar||![radar.pos_x,radar.pos_y,radar.scale].every(Number.isFinite))throw Error('地图雷达标定缺失');
 map.overview={...radar,size:1024,image:new URL(map.id+'.png',radarBase).href};
 map.version='CS2 private '+meta.sourceBuild+' / '+config.mapSignature.slice(0,12);
 map.labels=[...Object.entries(map.sites).map(([text,p])=>({...p,text})),...['CT','T'].map(team=>({...map.spawns[team][0],text:team+' SPAWN'}))];
 globalThis.__DUST2_PRIVATE_MAP__=config;
 document.body.classList.add('private-game');document.title=map.name+(config.publicPool?' · DUSKRAIN 战术对战':' · 私有对战测试');
 for(const card of document.querySelectorAll('[data-map-id]')){const selected=card.dataset.mapId===map.id;card.classList.toggle('selected',selected);card.setAttribute('aria-pressed',String(selected));}
 for(const label of document.querySelectorAll('.selected-map-name'))label.textContent=map.name.toUpperCase();
 for(const el of document.querySelectorAll('.hero-copy h1,.loading-map-title h1'))el.textContent=map.name.toUpperCase();
 for(const el of document.querySelectorAll('.map-subtitle,.loading-location'))el.textContent=map.nameZh;
 const mapLabel=document.querySelector('.play-bar>span:nth-child(2)');if(mapLabel)mapLabel.textContent=map.name.toUpperCase()+' · '+map.nameZh;
 const region=document.querySelector('.match-heading .region');if(region)region.textContent=map.name.toUpperCase();
 const pauseHeading=document.querySelector('#pause-menu .eyebrow');if(pauseHeading)pauseHeading.textContent=map.name.toUpperCase()+' / IN MATCH';
 const boardHeading=document.querySelector('#scoreboard .board-heading h2');if(boardHeading){boardHeading.replaceChildren(document.createTextNode(map.name.toUpperCase()+' '));const label=document.createElement('small');label.textContent='战况';boardHeading.append(label);}
 for(const el of document.querySelectorAll('.map-emblem img,.loading-tactical img')){el.src=map.overview.image;el.alt=map.name+' 战术地图';}
 const banner=document.querySelector('.loading-map-title>p');if(banner)banner.textContent=config.publicPool?'A、B 双爆破点布局，中路连接多个攻防区域。':'私有原始地图联机测试。按图加载，规则仍由服务器计算。';
 const cover=new URL('../../../previews/'+map.id+'.png',config.renderUrl).href;
 if(!directoryRoute&&!config.publicPool)document.documentElement.style.setProperty('--loading-map-cover',`url(${JSON.stringify(cover)})`);
 if(!directoryRoute){const style=document.createElement('style');style.textContent=`body.private-game .loading-image,body.private-game .menu-photo{background-image:url(${JSON.stringify(cover)})}body.private-game .map-showcase{background-image:none}
 body.private-game .private-map-switch{display:inline-flex;gap:12px;align-items:center;justify-content:center;min-height:40px;padding:9px 16px;border:1px solid #8e7950;background:#26332d;color:#f3d995;text-decoration:none;font-size:12px;white-space:nowrap;font-weight:650}
 body.private-game .play-bar>.private-map-switch{margin-left:auto}body.private-game .private-map-switch:hover{background:#35443a}body.private-game .private-map-switch:focus-visible{outline:2px solid #f3d995;outline-offset:3px}body.private-game .private-map-switch span{font-size:10px;font-weight:400;color:#cbd2bd}
 body.private-game .pause-map-switch{width:100%;min-height:42px;margin-top:5px}body.private-game .pause-actions{flex-wrap:wrap}
 @media(max-width:760px){body.private-game .private-map-switch{min-height:36px;padding:7px 11px;font-size:11px}body.private-game .play-bar>.private-map-switch span{display:none}body.private-game .play-bar{gap:12px;flex-wrap:wrap}body.private-game .play-bar>span:nth-child(2){max-width:42vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
 `;document.head.append(style);}
 const modeLibrary=config.flatOnly||config.graphicsMode==='quality';
 if(!directoryRoute)for(const back of document.querySelectorAll('[data-map-library]'))back.href=modeLibrary?'/perf/':new URL('../../',location.href).href;
 if(modeLibrary){
  const modeName=config.flatOnly?'高帧率':'高画质';
  document.title=map.nameZh+' · '+modeName+' · DUSKRAIN';
  const cards=document.querySelector('.home-map-grid');
  if(cards){const link=document.createElement('a');link.className='private-map-switch';link.href='/perf/';link.textContent='更换地图';cards.replaceChildren(link);}
  if(banner)banner.textContent=map.nameZh+(config.flatOnly?' · 低多边形场景':' · 原版地图材质');
  const promo=document.querySelector('.menu-profile span');if(promo)promo.textContent=modeName;
 }
 return import('./main.js');
}
export const ready=bootstrap().then(module=>{
 gameRuntime=module;
 for(const button of document.querySelectorAll('[data-enable-after-map]'))button.disabled=false;
 const status=document.getElementById('menu-status');
 if(status?.textContent==='正在准备对战菜单与装备库…')status.textContent='创建房间并分享邀请链接，或输入房间码加入已有对局。';
 if(embeddedMatch){
  acceptLaunch(module);
 }else if(directoryRoute){
  const target=consumeDirectoryJoin(new URL(location.href),url=>history.replaceState(null,'',url));
  if(target)module.joinDirectoryRoom(target,true);
 }
 return module;
}).catch(error=>{console.error(error);const status=document.getElementById('menu-status');if(status)status.textContent='无法启动地图：'+error.message;for(const id of ['start-button','join-button']){const button=document.getElementById(id);if(button)button.disabled=true;}throw error;});
// Private HTML uses this module directly; keep its rejection handled as well.
ready.catch(error=>{if(embeddedMatch)notifyPortal('failure',{message:error.message});});
