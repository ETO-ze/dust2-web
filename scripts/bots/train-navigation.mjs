/** Offline. Compare complete playfield routes, preserving momentum between
 * edges. Write only aggregate costs for verified links, never live commands. */
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';
import {GameRoom} from '../../server/game.js';
import {useMapDoor} from '../../server/use-map-door.js';
import {createPlayerState,stepPlayer,hullFor,CROUCH_HEIGHT,STAND_HEIGHT} from '../../shared/physics.js';
import {routeLength,selectPrivateRoute} from '../../server/private-map-navigation.js';
import {RouteMemory} from '../../server/route-memory.js';

const [root,dest,report,id]=process.argv.slice(2);
const passes=[.78,.9,1];
// A long route is censored at the round budget. Never teach a penalty for
// the last edge merely because the runner reached the time limit there.
const maxTicks=30*115,holdoutSpeeds=[.84,.95];
if(!root||!dest||!report||resolve(dest)===resolve(report))
  throw Error('usage: node scripts/bots/train-navigation.mjs maps-v1 costs.json report.json');
if(!id){
  const result={version:1,maps:{}},audit={passes,holdoutSpeeds,maxTicks,maps:{}};
  for(const {id} of PERFORMANCE_MAPS){
    const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),root,dest,report,id],
      {encoding:'utf8',maxBuffer:8<<20});
    if(child.status!==0)throw Error(id+' '+(child.error||child.stderr));
    const {policy,summary}=JSON.parse(child.stdout.trim());
    result.maps[id]=policy;
    audit.maps[id]=summary;
    console.log(id,summary.finished+'/'+summary.attempts,'uninterrupted',summary.variants,'variants',
      Object.keys(policy.edges).length,'costs',summary.validation.original,'->',summary.validation.trained,'/',summary.validation.pairs,'holdout');
  }
  for(const [file,data] of [[report,audit],[dest,result]]){
    mkdirSync(dirname(resolve(file)),{recursive:true});
    writeFileSync(file,JSON.stringify(data)+'\n');
  }
}else{
  if(!PERFORMANCE_MAPS.some(m=>m.id===id))throw Error('Unknown map');
  // Each map runs in a disposable process. Keep room choices reproducible.
  let seed=0x4e4156;
  Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const map=loadPrivateMapRuntime(resolve(root,id),{id});
  const {graph,meta}=map;
  let now=50000;
  const room={clock:()=>now,privateMap:map,round:{number:1},players:new Map(),
    bomb:{state:'carried'},mapBreakables:map.createBreakables(),grenades:{blocksSight:()=>false}};
  room.mapDoors=map.createDoors(()=>now);
  map.activate(room);
  const bots=map.createBots(room);
  // Stop an attempt at its first deviation. Do not attribute a different
  // route's success to the candidate that just failed.
  bots.route=(_p,state)=>{state.failed=true;};
  // Interactive shortcuts cannot be rehearsed by the movement solver alone.
  // Hand off the current hull to an ordinary room for the interaction. The
  // normal room decides if it succeeds, including occlusion and input timing.
  const motion=Object.keys(createPlayerState());
  function interact(current,path,index){
    const first=path[index],end=path[index+1];
    const key=map.plans.get(first.id+'>'+end.id)?.link?.requiresBroken;
    if(!key||!room.mapBreakables?.byId.has(key))return null;
    const game=new GameRoom('PRACTICE',{mode:'deathmatch',bots:1,privateMap:map,clock:()=>now});
    try{
      const observer=game.addHuman({},{name:'Observer',team:'CT'});
      observer.protectionUntil=Infinity;observer.alive=false;observer.respawnAt=0;
      const player=[...game.players.values()].find(q=>q.bot);
      const transfer=(source,target)=>{for(const k of motion)target[k]=source[k];};
      transfer(current,player);
      game.mapBreakables=room.mapBreakables;game.mapDoors=room.mapDoors;
      map.activate(game);
      const ai=game.privateBots;
      ai.refresh();ai.director.nextReview=Infinity;
      const route=[first,end];
      Object.assign(ai.director.orders.get(player.id),{goal:end,role:'trade',state:'rotate',route,revision:99});
      Object.assign(ai.state(player),{goal:end,path:route,index:0,revision:99});
      for(let ticks=1;ticks<=120;ticks++){
        now+=1000/30;game.tick(1/30);
        if(ai.stats.routeFailures||!player.alive)return null;
        if(!game.mapBreakables.broken.has(key))continue;
        transfer(player,current);
        return {key,ticks};
      }
      return null;
    }finally{map.activate(room);}
  }
  const counts=new Map(),attempts=[];
  let variants=0;
  function run(path,speedScale,train=true){
    bots.claims.clear();
    room.mapDoors?.reset();room.mapBreakables?.reset();
    const interactions=[];
    const a=path[0];
    const bot={...createPlayerState(a),grounded:true,alive:true,id:'runner',bot:true,team:'T',
      crouch:!!a.crouch,height:a.crouch?CROUCH_HEIGHT:STAND_HEIGHT};
    const state={index:0,path,blocked:new Set(),goal:path.at(-1),speedScale};
    let last=0, doorUses=0;
    const bodies=[bot];
    for(let t=0;t<maxTicks;t++){
      room.mapDoors?.advance(now,bodies,hullFor);
      const i=state.index,edge=path[i].id+'>'+path[i+1]?.id;
      const move=bots.movement(bot,state,1/30);
      const current=state.index;
      const currentEdge=path[current].id+'>'+path[current+1]?.id;
      if(move?.needsBreakable){
        const outcome=interact(bot,path,current);
        if(!outcome)return {blocked:currentEdge,t,doorUses};
        interactions.push(outcome);
        t+=outcome.ticks-1;
        continue;
      }
      if(state.failed||bot.outOfWorld){
        const first=counts.get(currentEdge)||{success:0,failed:0,delay:0};
        if(train){
          first.failed++;
          counts.set(currentEdge,first);
        }
        const target=path[current+1];
        const end=[bot.x,bot.y,bot.z].map(v=>+v.toFixed(3));
        const offset=target?+Math.hypot(bot.x-target.x,bot.y-target.y,bot.z-target.z).toFixed(3):null;
        return {failed:currentEdge,t,doorUses,end,offset};
      }
      if(train&&state.index>i){
        if(state.index===i+1){
          const sample=counts.get(edge)||{success:0,failed:0,delay:0};
          sample.success++;
          const plan=map.plans.get(edge);
          sample.delay+=Math.max(0,(t-last)*speedScale-(plan?.ticks||15));
          counts.set(edge,sample);
        }
        last=t;
      }
      if(state.index>=path.length-1)return {success:true,t,doorUses,...(interactions.length?{interactions}:{})};
      now+=1000/30;
      stepPlayer(bot,{...move,speedScale:move?.knife?1:speedScale},1/30);
      if(move&&useMapDoor(room,bot,move,now,true))doorUses++;
      if(!Number.isFinite(bot.x+bot.y+bot.z))throw Error('Non-finite state');
    }
    return {timeout:true,t:maxTicks,doorUses};
  }
  const positions=Object.fromEntries(['T','CT'].map(team=>{
    const unique=new Map();
    for(const point of meta.spawns[team]){
      const node=graph.nearest(point);
      if(node)unique.set(node.id,node);
    }
    return [team,[...unique.values()]];
  }));
  for(const team of ['T','CT'])for(const site of ['A','B']){
    for(const start of positions[team].slice(0,4)){
      const routes=graph.alternatives(start.id,meta.sites[site],3);
      for(const [variant,path] of routes.entries()){
        if(path.length<2)continue;
        variants++;
        for(const speed of passes){
          attempts.push({team,site,start:start.id,speed,variant,length:+routeLength(path).toFixed(2),...run(path,speed)});
        }
      }
    }
  }
  const edges={};
  for(const [key,c] of counts){
    const total=c.failed+c.success;
    if(total<2||!map.plans.has(key))continue;
    // Bounded prior. A locally successful traversal can override it in a room.
    const cost=Math.min(7,(c.failed*8+c.delay*.075)/(total+1));
    if(cost>.32)edges[key]=+cost.toFixed(2);
  }
  const finished=attempts.filter(t=>t.success).length;
  // The audit does not train. Compare choices on disjoint spawn polygons
  // using the same live selector, same tick rate and unseen speed scales.
  const memory=new RouteMemory(edges);
  const validation={original:0,trained:0,changed:0,pairs:0,wins:0,losses:0,log:[]};
  for(const team of ['T','CT'])for(const site of ['A','B']){
    for(const [i,start] of positions[team].slice(4,8).entries()){
      const opts={round:i+1,seat:i%5};
      const goal=meta.sites[site];
      const original=selectPrivateRoute(graph,start.id,goal,opts).path;
      const revised=selectPrivateRoute(graph,start.id,goal,{...opts,memory}).path;
      if(!original||!revised||original.length<2)continue;
      const changed=original.length!==revised.length||original.some((q,j)=>q.id!==revised[j]?.id);
      for(const speed of holdoutSpeeds){
        const before=run(original,speed,false);
        const after=changed?run(revised,speed,false):before;
        if(changed)validation.changed++;
        validation.pairs++;
        if(before.success)validation.original++;
        if(after.success)validation.trained++;
        if(!before.success&&after.success)validation.wins++;
        if(before.success&&!after.success)validation.losses++;
        validation.log.push({team,site,start:start.id,speed,changed,before,after});
      }
    }
  }
  if(!attempts.length||!counts.size)throw Error('No valid route evidence for '+id);
  console.log(JSON.stringify({policy:{signature:map.mapSignature,edges},
    summary:{attempts:attempts.length,finished,variants,observed:counts.size,attemptLog:attempts,validation}}));
}
