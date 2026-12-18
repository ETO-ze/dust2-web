/** Offline NPC movement practice. A map change invalidates every previous row.
 * Reports retain the counts, not geometry, commands or player data. */
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {createPlayerState,stepPlayer,CROUCH_HEIGHT,STAND_HEIGHT} from '../../shared/physics.js';
import {createEdgeController} from '../maps/navigation-movement.mjs';
import {settleApproach} from '../../server/nav-recovery.js';
import {strideInput} from '../../server/nav-stride.js';
import {chooseTakeoff,takeoffCandidates} from './crossing-trials.mjs';

const [root,dest,report,id]=process.argv.slice(2);
const starts=[[0,0],[2,0],[4.6,-.9],[5.5,.9]];
const checkStarts=[[5,0,.14],[5,0,-.14],[1,.55],[3.8,-.4],[4.1,-1.6,.07],[5.3,1.7,-.05],
  [.5,-.6,-.04],[2.6,.87,.08],[3.2,-1.24,.1],[5.8,.85,-.1]];
const validation=[[.85,.18,.01],[2.3,-1,.04],[3.6,1.3,-.08],[5.6,-.35,.06]];
if(!root||!dest||!report||resolve(dest)===resolve(report))throw Error('usage: train-crossings.mjs maps-v1 policy.json report.json');
if(!id){
  const audit={starts,checkStarts,validation,maps:{}},pack={version:1,maps:{}};
  for(const map of PERFORMANCE_MAPS){
    const run=spawnSync(process.execPath,[fileURLToPath(import.meta.url),root,dest,report,map.id],{encoding:'utf8'});
    if(run.status!==0)throw Error(run.error||run.stderr);
    const row=JSON.parse(run.stdout);
    pack.maps[map.id]=row.policy;
    audit.maps[map.id]=row.audit;
    console.log(map.id,row.audit.checked,'crossings',row.policy.failed.length,'failed every rehearsal',row.audit.recovered.length,'recovered in validation',row.audit.chosen.length,'new takeoffs',row.audit.validAfter-row.audit.validBefore,'additional validation clears');
  }
  writeFileSync(dest,JSON.stringify(pack)+'\n');
  writeFileSync(report,JSON.stringify(audit)+'\n');
}else{
  if(!PERFORMANCE_MAPS.some(m=>m.id===id))throw Error('unknown map');
  const map=loadPrivateMapRuntime(resolve(root,id),{id});
  const room={clock:()=>50000,privateMap:map,round:{number:1},players:new Map(),mapBreakables:map.createBreakables()};
  room.mapDoors=map.createDoors(room.clock);
  map.activate(room);
  const audit={checked:0,completed:0,partial:0,recovered:[],heldOut:0,chosen:[],initialFailures:0,validBefore:0,validAfter:0,practiceRuns:0};
  const policy={signature:map.mapSignature,attempts:starts.length,trainingStarts:starts.length+checkStarts.length,failed:[],takeoff:{}};
  function attempt(a,b,plan,[forward,side,drift=0],practice=null){
    const p={...createPlayerState(a),grounded:true,crouch:!!a.crouch,height:a.crouch?CROUCH_HEIGHT:STAND_HEIGHT};
    const len=Math.max(.01,Math.hypot(b.x-a.x,b.z-a.z)),dx=(b.x-a.x)/len,dz=(b.z-a.z)/len;
    p.vx=forward*dx-side*dz;p.vz=forward*dz+side*dx;
    p.x+=dz*drift;p.z-=dx*drift;
    const controller=createEdgeController(a,b,plan);
    controller.practice=practice;
    for(let tick=0;tick<210;tick++){
      const move=settleApproach(controller,p)||strideInput(controller,p,null,null);
      if(!move)return p.grounded&&Math.hypot(p.x-b.x,p.y-b.y,p.z-b.z)<.48?tick+1:null;
      stepPlayer(p,move,1/30);
      if(p.outOfWorld||controller.stalled>56||p.y<Math.min(a.y,b.y)-1.8)return null;
    }
    return null;
  }
  for(const [edge,plan] of map.plans){
    if(!plan.mode.startsWith('jump')||plan.link)continue;
    const a=map.graph.nodes.get(plan.from),b=map.graph.nodes.get(plan.to);
    if(!a||!b||!map.graph.edgeAllowed(a,b))continue;
    audit.checked++;
    const measure=(practice,start)=>attempt(a,b,plan,start,practice);
    const base=starts.map(start=>measure(null,start)),n=base.filter(Boolean).length;
    audit.completed+=n;
    const old=validation.map(start=>measure(null,start));
    const clears=old.filter(Boolean).length;
    audit.heldOut+=validation.length;
    audit.validBefore+=clears;
    audit.validAfter+=clears;
    if(n===starts.length&&Math.max(...base)<70)continue;
    if(n===0)audit.initialFailures++;
    else if(n<starts.length)audit.partial++;
    const inputs=[...starts,...checkStarts];
    const before=[...base,...checkStarts.map(start=>measure(null,start))];
    const trials=[];
    const turns=before.every(Boolean)?[0]:[0,-.26,.26,-.4,.4,-.56,.56];
    for(const turn of turns)for(const at of takeoffCandidates(a,b)){
      const ticks=[],hint={at,turn};
      for(const start of inputs){
        audit.practiceRuns++;
        const count=measure(hint,start);
        if(count==null)break;
        ticks.push(count);
      }
      if(ticks.length===inputs.length)trials.push({hint,ticks});
    }
    const best=chooseTakeoff(before,trials);
    const learned=best?.hint;
    if(learned!=null)policy.takeoff[edge]=learned;
    else if(!n)policy.failed.push(edge);
    if(!n&&clears)audit.recovered.push(edge);
    if(learned==null)continue;
    // Score all edges, including unchanged ones. Validation is never used
    // for candidate selection or to grant a bot a new navigation edge.
    const revised=validation.map(start=>measure(learned,start));
    audit.validAfter+=revised.filter(Boolean).length-clears;
    audit.chosen.push({edge,learned,before,after:best.ticks,old,revised});
  }
  if(!audit.checked)throw Error('Empty traversal audit');
  console.log(JSON.stringify({audit,policy}));
}
