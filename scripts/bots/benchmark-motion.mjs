/** Exercise fixed movement inputs across the mounted maps. The digest covers
 * every resulting player state, including jumps, moving supports and ladders.
 * Run this before and after a physics optimization to compare exact results. */
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createPlayerState,stepPlayer} from '../../shared/physics.js';
import {PERFORMANCE_MAPS,isPerformanceMap} from '../../shared/performance-map-pool.js';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';

const [root,id]=process.argv.slice(2);
if(!root||id&&!isPerformanceMap(id))throw Error('Expected <maps-v1> [map]');
if(!id){
  const results=PERFORMANCE_MAPS.map(({id})=>{
    const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),root,id],{encoding:'utf8'});
    if(r.status!==0)throw Error(id+' '+(r.error||r.stderr));
    return JSON.parse(r.stdout);
  });
  console.log(JSON.stringify(results));
}else{
  const {graph}=loadPrivateMapRuntime(path.join(root,id));
  const nodes=Array.from(graph.nodes.values());
  const digest=createHash('sha256');
  let seed=854331,ms=0,steps=0;
  const rng=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  for(let n=0;n<150;n++){
    const start=nodes[Math.floor(rng()*nodes.length)];
    const p=Object.assign(createPlayerState(start),{id:1,alive:true});
    const neighbor={...p,x:p.x+.76,z:p.z+.19,id:2,crouch:!!(n%3)};
    const crowd=n%4?null:[neighbor];
    let yaw=rng()*Math.PI*2,dt=1/[30,60,90][n%3];
    for(let k=0;k<150;k++){
      yaw+=.03*Math.sin(k*.07);
      if(crowd)neighbor.x+=.002;
      const cmd={yaw,forward:k>134?-1:1,right:Math.sin(k*.051),
        crouch:k>=63&&k<89,walk:n%5===1,jump:k===30||k===112};
      const t=performance.now();
      stepPlayer(p,cmd,dt,crowd);
      ms+=performance.now()-t;
      digest.update(JSON.stringify(p));
      steps++;
    }
  }
  console.log(JSON.stringify({id,ms:+ms.toFixed(2),steps,digest:digest.digest('hex')}));
}
