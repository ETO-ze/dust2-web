/** Headless authoritative rounds. Observer measurements never feed back into AI. */
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {GameRoom} from '../../server/game.js';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {lookAt} from '../../server/bot-perception.js';
import {angleDifference} from '../../server/bot-aim.js';
import {eyePosition} from '../../shared/aim.js';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';
import plays from '../../server/data/vitality-plays.json' with {type:'json'};

const [root,output,...selected]=process.argv.slice(2);
const difficulty=process.env.DUSTII_REHEARSAL_DIFFICULTY==='vitality'?'vitality':'normal';
if(!root||!output) throw Error('usage: node scripts/bots/rehearse-map-pool.mjs maps-directory report.json [map ...]');
if(selected.length!==1){
 const scratch=fs.mkdtempSync(path.join(tmpdir(),'dust2-rehearsal-'));
 let summary;
 try{
  for(const map of selected.length?selected:PERFORMANCE_MAPS.map(m=>m.id)){
   const file=path.join(scratch,map+'.json');
   const child=spawnSync(process.execPath,[process.argv[1],root,file,map],{stdio:'inherit'});
   if(child.status!==0) throw Error('Map rehearsal failed: '+map);
   const result=JSON.parse(fs.readFileSync(file));summary??={config:result.config,maps:[]};
   summary.maps.push(...result.maps);fs.unlinkSync(file);
   fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(summary,null,2)+'\n');
  }
 }finally{if(!fs.readdirSync(scratch).length)fs.rmdirSync(scratch);}
 process.exit(0);
}
const quantile=(arr,q)=>arr.length?Number([...arr].sort((a,b)=>a-b)[Math.floor((arr.length-1)*q)].toFixed(2)):null;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const sourceRandom=Math.random;
function rehearse(runtime,seed){
 let rand=seed,now=1000000;
 Math.random=()=>{rand=(Math.imul(rand,1664525)+1013904223)>>>0;return rand/4294967296;};
 const room=new GameRoom('REHEARSE',{bots:9,botDifficulty:difficulty,mode:'defuse',privateMap:runtime,clock:()=>now,rules:{gridVision:false}});
 room.addHuman({},{name:'Observer',team:seed%2?'CT':'T'});
 for(const p of room.players.values())p.money=16000;
 room.round.number=seed%2?2:3;
 room.startRound();
 const start=room.round.number,starts=new Map(),travel=new Map(),visited=new Set(),duels=new Map(),first=[],seen=new Map(),opening=[],timings=[];
 const effects={},pairs=[],smokes=[],peek=new Set(),challengeFirst=[];
 let ticks=0,refreshes=0;
 for(;ticks<30*110;ticks++){
  now+=1000/30;const time=performance.now();room.tick(1/30);timings.push(performance.now()-time);
  if(room.round.number!==start)break;
  for(const e of room.events){
   const p=room.players.get(e.shooterId),s=p&&room.privateBots.states.get(p.id);
   if(e.type==='shot'&&s?.target&&e.aim&&e.weapon!=='knife'){
    const enemy=room.players.get(s.target);
    if(enemy&&duels.get(p.id)!==enemy.id){
     const angle=lookAt(e.origin,{...enemy,y:enemy.y+(enemy.crouch?.76:1.34)});
     const miss=180/Math.PI*Math.hypot(angleDifference(e.aim.yaw,angle.yaw),e.aim.pitch-angle.pitch);
     first.push(miss);if(p.challengeProfile)challengeFirst.push(miss);
     duels.set(p.id,enemy.id);
    }
   }
   if(['smoke','flash','fire_started','explosion'].includes(e.type)){
    effects[e.type]=(effects[e.type]||0)+1;
    const effect=room.botUtilityTimeline.items.get(e.grenadeId);
    if(effect&&e.type==='smoke')smokes.push({...effect});
    if(effect&&e.type==='flash'&&smokes.some(q=>q.team===effect.team&&q.ownerId!==effect.ownerId&&q.site===effect.site&&now-q.effectAt<=5500&&dist(q.origin,effect.origin)<22))pairs.push(e.grenadeId);
   }
  }
  room.events.length=0;
  if(ticks%6)continue;
  for(const p of room.players.values())if(p.bot&&p.alive){
   if(!starts.has(p.id))starts.set(p.id,{...p});
   travel.set(p.id,(travel.get(p.id)||0)+dist(starts.get(p.id),p));starts.set(p.id,{x:p.x,y:p.y,z:p.z});
   const s=room.privateBots.states.get(p.id);
   if(p.botAI.peek)peek.add(p.id);
   if(s?.path[s.index])visited.add(s.path[s.index].id);
   if(!s?.target){duels.delete(p.id);seen.delete(p.id);}
   if(s?.target&&seen.get(p.id)!==s.target){
    const other=room.players.get(s.target);
    if(other){const a=lookAt(eyePosition(p),eyePosition(other));opening.push(Math.abs(angleDifference(a.yaw,p.yaw))*180/Math.PI);}
    seen.set(p.id,s.target);
   }
   if(s?.watchLane)refreshes++;
  }
  if(room.round.phase==='ended'||room.round.phase==='end')break;
 }
 const stats=room.privateBots.stats;
 return {seed,ticks,visitedNav:visited.size,medianTravelM:quantile([...travel.values()],.5),
  acquisitions:opening.length,openingYawMedian:quantile(opening,.5),duelsMeasured:first.length,firstShotErrorMedian:quantile(first,.5),firstShotErrorP90:quantile(first,.9),
  challengeDuels:challengeFirst.length,challengeFirstShotMedian:quantile(challengeFirst,.5),
  botsPeeking:peek.size,laneSamples:refreshes,effects,smokeFlashPairs:pairs.length,...stats,tickP95Ms:quantile(timings,.95)};
}
const result={config:{tickHz:30,players:'1 passive human + 9 bots',difficulty,seeds:[247,718],vision:'synchronous game visibility'},maps:[]};
for(const id of selected.length?selected:PERFORMANCE_MAPS.map(m=>m.id)){
 const runtime=loadPrivateMapRuntime(path.join(root,id),{id});
 const ref=plays.maps[id],row={id,loadedDemoSignature:ref?.signature===runtime.mapSignature,navHash:runtime.identity.navigationSha256,
    liveSignature:runtime.mapSignature,runs:result.config.seeds.map(seed=>rehearse(runtime,seed))};
 result.maps.push(row);Math.random=sourceRandom;
 fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log(id,JSON.stringify(row.runs.map(r=>[r.shots,r.throws,r.visitedNav,r.routeFailures,r.tickP95Ms])));
 global.gc?.();
}
