import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import intervals from './data/squad-transitions.json' with {type:'json'};
import evidence from './data/vitality-plays.json' with {type:'json'};
import {eyePosition} from '../shared/aim.js';
import {angleDifference} from './bot-aim.js';

const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
let classicSignature;
export function prepareClassicPlays(geometry){
  classicSignature=createHash('sha256').update(geometry).digest('hex');
}
function plays(room){
  const key=room.privateMap?.mapId||'classic_de_dust2',data=evidence.maps[key];
  if(!data)return null;
  if(!room.privateMap&&classicSignature===undefined){
    try{prepareClassicPlays(readFileSync(new URL('../public/assets/map/collision.json',import.meta.url)));}
    catch{classicSignature=null;}
  }
  return data.signature===(room.privateMap?.mapSignature||classicSignature)?data:null;
}
export function nearbyDemoThrows(room,p,site,range){
  const data=plays(room);if(!data)return [];
  const own=p.challengeProfile?.id;
  return data.lineups.filter(s=>s.team===p.team&&(!site||s.site===site)&&p.inventory[s.weapon]?.ammo&&
    Math.abs(s.stand.y-p.y)<.8&&gap(p,s.stand)<=range)
    .sort((a,b)=>Number(b.player===own)-Number(a.player===own)||gap(p,a.stand)-gap(p,b.stand));
}
const scans=new WeakMap(),replayWatches=new WeakMap();
function learnedWatches(room){
  const map=room.privateMap;
  if(!map)return [];
  if(replayWatches.has(room))return replayWatches.get(room);
  const pack=(room.replayPolicy||room.privateBots?.replayPolicy)?.watches?.[map.mapId];
  const xyz=a=>({x:a[0],y:a[1],z:a[2]});
  const rows=pack&&pack.geometry===map.meta?.sourceSha256?pack.points.map(([team,s,t])=>({team,stand:xyz(s),target:xyz(t),replay:true})):[];
  replayWatches.set(room,rows);return rows;
}
// A second player's actual smoke is the trigger. The delay comes from distinct
// rounds in this map's replays, never from an unseen opponent or a round timer.
export function demoSupportWindow(room,p,site,{rehearsal=false}={}){
  if(!p.inventory?.flashbang?.ammo||room.round.phase!=='live'||room.bomb?.state==='planted'&&(p.team!=='CT'||room.bomb.site!==site||room.bomb.explodesAt-room.clock()<16000))return null;
  const data=plays(room),key=p.team+'/'+site;
  const timing=(room.replayPolicy||room.privateBots?.replayPolicy)?.throwPairs?.[(room.privateMap?.mapId||'de_dust2')+'/'+key];
  const learned=timing?.rounds>=3&&Number.isFinite(timing.q?.[1])?{delayMs:Math.min(6500,Math.max(350,timing.q[1]))}:null;
  const model=learned||data?.support?.[key]||(rehearsal&&room.privateMap?{delayMs:2600}:null),timeline=room.botUtilityTimeline;
  if(!model||!timeline)return null;
  const now=room.clock();
  let latest=null;
  for(const [id,item] of timeline.items){
    const effect=item.effectAt??(rehearsal?item.predictedEffectAt:null);
    const origin=item.effectAt==null?item.predictedOrigin:item.origin;
    if(item.weapon!=='smokegrenade'||item.ownerId===p.id||effect==null||item.expiresAt<=now||
      item.team!==p.team||item.site!==site||!origin||gap(p,origin)>28)continue;
    const adjacent=rehearsal&&gap(p,origin)<20&&Math.abs(p.y-origin.y)<3;
    if(!timeline.related(p,item)&&!adjacent)continue;
    // Local game cues are effect-relative. The portable prior was fitted
    // from nearby teammates' *release* events, never from detonation times.
    const samples=intervals[p.team]||intervals.support;
    const useInterval=rehearsal&&room.privateMap&&!learned&&!data?.support?.[key]&&
      Number.isFinite(item.at)&&item.from&&gap(p,item.from)<=15;
    const due=useInterval?Math.max(effect,item.at+samples.qMs[1]):effect+model.delayMs;
    if(now>due+1800||latest&&latest.due>=due)continue;
    latest={id,due,origin};
  }
  return latest;
}
export function demoWatchPoint(room,p,heading){
  const data=plays(room),learned=learnedWatches(room);if(!data&&!learned.length)return null;
  const now=room.clock(),eye=eyePosition(p);
  const deviation=w=>Math.abs(angleDifference(Math.atan2(eye.x-w.target.x,eye.z-w.target.z),heading));
  const good=w=>w&&(w.node!=null||w.replay)&&gap(eye,w.target)>3&&Math.abs(w.stand.y-p.y)<.9&&gap(p,w.stand)<4.5&&deviation(w)<.97&&room.visibleToBot(eye,w.target);
  const old=scans.get(p);
  if(old&&old.room===room&&old.team===p.team&&old.life===p.lifeId&&now<old.until){
    if(old.watch&&good(old.watch))return old.watch.target;
    if(now<old.retry&&Math.abs(angleDifference(heading,old.heading))<.3&&gap(p,old.stand)<.8)return null;
  }
  const choices=[...learned,...(data?.watches||[])].filter(w=>w.team===p.team&&(w.node!=null||w.replay)&&Math.abs(w.stand.y-p.y)<.9&&gap(p,w.stand)<4.5);
  const score=w=>deviation(w)*2.5+gap(p,w.stand)*.32-(w.player===p.challengeProfile?.id ? .12 : 0);
  const found=choices.sort((a,b)=>score(a)-score(b)).find(good);
  scans.set(p,{room,team:p.team,life:p.lifeId,heading,stand:{x:p.x,y:p.y,z:p.z},watch:found,until:now+1150+(p.seat||0)*21,retry:now+(found?190:590)});
  return found?.target||null;
}
