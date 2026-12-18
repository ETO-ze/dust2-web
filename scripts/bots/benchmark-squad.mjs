/** Same physics and tick rate as a hosted private game. Only the observer has
 * access to full state. Reports contain seat numbers, never connection IDs. */
import {writeFileSync,readFileSync,mkdirSync,mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {GameRoom,TICK_RATE} from '../../server/game.js';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';
import {observeUtility} from './squad-journal.mjs';
import {UTILITY_IDS} from '../../shared/equipment.js';

const [root,output,...maps]=process.argv.slice(2),HZ=TICK_RATE;
if(!root||!output||maps.some(id=>!PERFORMANCE_MAPS.some(m=>m.id===id)))
  throw Error('usage: node scripts/bots/benchmark-squad.mjs <maps-v1> <output.json> [map ...]');
const options={
  seconds:Math.max(20,Math.min(120,Number(process.env.SQUAD_SECONDS)||60)),
  difficulty:process.env.DUSTII_REHEARSAL_DIFFICULTY||'normal',
  classic:process.env.SQUAD_CLASSIC==='1',
  seeds:(process.env.SQUAD_SEEDS||'887,464').split(',').map(Number),
  cases:(process.env.SQUAD_CASES||'opening,full').split(','),
  hz:HZ,vision:'synchronous',players:'1 passive human, 9 bots'
};
if(!options.seeds.every(Number.isSafeInteger)||!options.cases.every(id=>['opening','full','deathmatch'].includes(id)))throw Error('Invalid scenario');
const add=(obj,key,by=1)=>{obj[key]=(obj[key]||0)+by;};
const round=x=>Math.round(x*1000)/1000;
const ratio=(num,den)=>den?round(num/den):null;
const q=(rows,k)=>rows.length?round(rows[Math.floor(k*(rows.length-1))]):null;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function play(privateMap,seed,scenario){
  const rng=Math.random;
  let random=seed,now=1000000;
  Math.random=()=>{random=(Math.imul(random,1664525)+1013904223)>>>0;return random/4294967296;};
  try{
    const room=new GameRoom('QA',{privateMap,mode:scenario==='deathmatch'?'deathmatch':'defuse',bots:9,botDifficulty:options.difficulty,classicFeel:options.classic,clock:()=>now,rules:{gridVision:false}});
    const journal=process.env.SQUAD_JOURNAL==='1'?observeUtility(room):null;
    room.addHuman({},{name:'Observer',team:seed%2?'CT':'T'});
    if(scenario==='full'){
      for(const p of room.players.values())p.money=16000;
      room.round.number=seed%2?2:3;
      room.startRound();
    }
    const seats=new Map(),opening={},steps=[],stops=[],failures={},roles={},stages={},stats={};
    const bots=room.privateBots,states=bots.states;
    let liveTicks=0,meters=0,stationary=0,low=0,walking=0,walkingFrames=0,held=0,travel=0,onTask=0,emptyPath=0,unplanned=0;
    for(const p of room.players.values())if(p.bot){
      seats.set(p.id,{x:p.x,z:p.z,stall:0,paused:0,life:p.lifeId});
      for(const key of UTILITY_IDS)add(opening,key,p.inventory[key]?.ammo||0);
    }
    const traceMoves=process.env.SQUAD_TRACE==='1';
    const incidents=[],pauses=new Map(),stopsByReason={};
    let lastFailure=0;
    const probes={},rollups=[],profile=process.env.SQUAD_PROFILE==='1';
    function measure(key){
      const orig=bots[key],bucket=probes[key]={ms:0,calls:0,peak:0};
      bots[key]=function(p,...args){
        const start=performance.now();
        const result=orig.call(this,p,...args);
        const elapsed=performance.now()-start;
        bucket.ms+=elapsed;bucket.calls++;bucket.peak=Math.max(bucket.peak,elapsed);
        if(elapsed>12&&rollups.length<80){
          if(!p){rollups.push({key,ms:round(elapsed),at:round(liveTicks/HZ)});return result;}
          const s=this.states.get(p.id);
          rollups.push({key,ms:round(elapsed),seat:p.seat,team:p.team,at:round(liveTicks/HZ),
            pos:[p.x,p.y,p.z].map(round),goal:s?.goal&&[s.goal.x,s.goal.y,s.goal.z].map(round),
            index:s?.index,length:s?.path?.length,action:p.botAI?.action});
        }
        return result;
      };
    }
    if(profile)for(const k of ['route','refresh','movement','retentionGoal','utility','objective'])measure(k);
    const oldInput=bots.input;
    bots.input=function(p,dt){
      const prior=states.get(p.id);
      const path=prior?.path,index=prior?.index;
      const ctrl=prior?.controller;
      const trace=process.env.SQUAD_TRACE==='1'?{
        support:p.supportId!=null,ground:p.grounded,ladder:!!p.ladderId,mode:ctrl?.mode,stalled:ctrl?.stalled,ticks:ctrl?.ticks,
        goal:prior?.goal&&[prior.goal.x,prior.goal.y,prior.goal.z].map(round),
        direction:ctrl?.goals?.[ctrl.index],stance:p.crouch,
        nearest:!path?.length?this.graph.nearest(p)?.id:null
      }:null;
      const input=oldInput.call(this,p,dt);
      if(this.stats.routeFailures>lastFailure){
        const edge=path?.[index]&&path[index+1]?String(path[index].id).replace(/^start-.*/,'start')+'>'+path[index+1].id:'connector';
        add(failures,edge,this.stats.routeFailures-lastFailure);
        if(process.env.SQUAD_TRACE==='1'&&incidents.length<100){
          const pos=q=>q?[q.x,q.y,q.z].map(round):null;
          incidents.push({...trace,edge,seat:p.seat,t:round(liveTicks/HZ),position:pos(p),next:pos(path?.[index+1]),
            action:p.botAI.action,team:p.team,
            nearby:[...room.players.values()].filter(q=>q.alive&&q!==p&&dist(p,q)<=2&&Math.abs(p.y-q.y)<2).map(q=>[q.team,q.seat,pos(q),q.botAI?.action])});
        }
        lastFailure=this.stats.routeFailures;
      }
      return input;
    };
    for(let tick=0;tick<(options.seconds+18)*HZ&&liveTicks<options.seconds*HZ;tick++){
      now+=1000/HZ;
      const start=performance.now();
      room.tick(1/HZ);
      const ms=performance.now()-start;
      for(const e of room.events){
        if(e.type==='grenade_thrown')add(stats,e.weapon);
        if(e.type==='grenade_primed')add(stats,'primed');
        if(e.type==='shot'&&e.weapon!=='knife')add(stats,'fired');
      }
      room.events.length=0;
      if(room.round.phase==='ended')break;
      if(room.round.phase!=='live')continue;
      liveTicks++;steps.push(ms);
      for(const p of room.players.values())if(p.bot&&p.alive){
        const past=seats.get(p.id),s=states.get(p.id),cmd=p.effectiveInput,order=bots.director.orders.get(p.id);
        if(past.life!==p.lifeId){
          // Exclude the displacement from death to the next spawn.
          Object.assign(past,{x:p.x,z:p.z,life:p.lifeId,stall:0,paused:0,plan:null});
          add(stats,'respawns');continue;
        }
        const motion=dist(p,past),speed=motion*HZ;
        if(!Number.isFinite(motion))throw Error('Non-finite movement');
        past.x=p.x;past.z=p.z;
        add(roles,order?.role||'none');
        onTask++;
        const u=s?.utility;
        if(u){
          add(stages,u.phase);
          if(speed<.3)stationary++;
          if(past.plan!==u){past.plan=u;past.paused=0;}
          if(speed<.3)past.paused++;
        }
        if(!u&&past.plan){stops.push(past.paused/HZ);past.plan=null;}
        if(!s||s.target||p.objectiveLocked||u||p.ladderId||cmd.interact||s.jumpControl){past.stall=0;continue;}
        if(!s.path?.length){if(s.goal&&dist(s.goal,p)>2)emptyPath++;continue;}
        if(s.index>=s.path.length-1||!s.goal||dist(s.goal,p)<2)continue;
        const amount=Math.hypot(cmd.forward,cmd.right);
        walkingFrames++;meters+=motion;
        if(cmd.walk)walking++;
        if(amount>=.88)held++;
        if(speed<.4)low++;
        if(amount<.025)unplanned++;
        if(speed<.4&&++past.stall>HZ*.6){
          travel++;
          if(traceMoves){
            const ctl=s.controller,goal=s.path[s.index+1],a=s.path[s.index];
            const reason=p.supportId!=null?'support':s.stepOff?'step-off':s.queue?.edge===a.id+'>'+goal.id?'landing':
              s.traffic?.until>now?'traffic':p.botAI.peek?'peek':amount<.025?'still':Math.abs(p.y-goal.y)>.4?'height':'obstacle';
            const key=[p.team,p.seat,a.id,goal.id,reason].join('/');
            add(stopsByReason,reason);
            let row=pauses.get(key);
            if(!row){
              const pos=q=>[q.x,q.y,q.z].map(round);
              row={seat:p.seat,team:p.team,t:round(liveTicks/HZ),seconds:0,reason,
                edge:String(a.id).replace(/^start-.*/,'start')+'>'+goal.id,mode:ctl?.mode,phase:p.botAI.action,
                aim:pos(goal),position:pos(p),goal:pos(s.goal),flag:!!p.hasBomb,
                allied:[...room.players.values()].filter(q=>q!==p&&q.alive&&q.team===p.team&&dist(q,p)<2.5&&Math.abs(q.y-p.y)<2.1)
                  .map(q=>[q.seat,pos(q),states.get(q.id)?.path[states.get(q.id)?.index+1]?.id,q.botAI?.action])};
              pauses.set(key,row);
            }
            row.seconds+=1/HZ;row.until=round(liveTicks/HZ);
          }
        }
        if(speed>=.4)past.stall=0;
      }
    }
    steps.sort((a,b)=>a-b);stops.sort((a,b)=>a-b);
    const timeline=journal?.();
    if(timeline){
      for(const [kind,key] of [['pass','passes'],['catch','catches'],['use','throws']]){
        const actual=timeline.filter(e=>e.kind===kind).length;
        if(actual!==(bots.stats[key]||0))throw Error('Mismatched observation of '+kind);
      }
    }
    return {seed,scenario,...(timeline?{timeline}:{}),...(traceMoves?{stopsByReason,pauses:[...pauses.values()].sort((a,b)=>b.seconds-a.seconds).slice(0,25)
        .map(p=>({...p,seconds:round(p.seconds)}))}:{}),...(profile?{probes,rollups}:{}),...(incidents.length?{incidents}:{}),opening,liveSeconds:round(liveTicks/HZ),roles,stages,stats,
      travel:{ticks:walkingFrames,meanSpeed:ratio(meters*HZ,walkingFrames),walk:ratio(walking,walkingFrames),fullInput:ratio(held,walkingFrames),zeroInput:ratio(unplanned,walkingFrames),nearStill:ratio(low,walkingFrames),stuck:ratio(travel,walkingFrames),noRoute:ratio(emptyPath,onTask)},
      stationaryForUtility:ratio(stationary,onTask),pauseP50:q(stops,.5),pauseP95:q(stops,.95),failures,
      cpuMs:{p50:q(steps,.5),p95:q(steps,.95),p99:q(steps,.99),peak:q(steps,1),overBudget:steps.filter(x=>x>1000/HZ).length},
      result:bots.stats};
  }finally{Math.random=rng;}
}
mkdirSync(dirname(output),{recursive:true});
if(process.env.SQUAD_CHILD==='1'&&maps.length===1){
  const id=maps[0],runtime=loadPrivateMapRuntime(join(root,id),{id});
  const rows=options.cases.flatMap(c=>options.seeds.map(seed=>play(runtime,seed,c)));
  writeFileSync(output,JSON.stringify({id,signature:runtime.mapSignature,rows}));
}else{
  const result={options,maps:[]};
  for(const id of maps.length?maps:PERFORMANCE_MAPS.map(m=>m.id)){
    const scratch=mkdtempSync(join(dirname(output),'.squad-'));
    const file=join(scratch,id+'.json');
    try{
      const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),root,file,id],{env:{...process.env,SQUAD_CHILD:'1'},stdio:'inherit'});
      if(child.status!==0)throw Error('Failed rehearsal for '+id);
      const data=JSON.parse(readFileSync(file,'utf8'));
      result.maps.push(data);
      writeFileSync(output,JSON.stringify(result,null,2)+'\n');
      console.log(id,data.rows.map(r=>[r.scenario,r.travel.meanSpeed,r.result.throws,r.result.routeFailures].join('/')).join(' '));
    }finally{
      try{unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}
      rmdirSync(scratch);
    }
  }
}
