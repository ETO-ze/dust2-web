// Re-run the shipped route plans continuously under the current movement
// controller. Record real player eye heights. This data is for QA only.
// node scripts/maps/repair/traverse.mjs <maps-v1> <output> [maps]
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createPlayerState,initPhysics,stepPlayer,isHullClear} from '../../../shared/physics.js';
import {privateEntities} from '../../../shared/private-map-entities.js';
import {PrivateMapBreakables} from '../../../shared/private-map-breakables.js';
import {eyePosition} from '../../../shared/aim.js';
import {loadPrivatePhysics} from '../load-private-physics.mjs';
import {createEdgeController,edgeMovementInput,probeNavEdge} from '../navigation-movement.mjs';

const [maps,dest,requested='all']=process.argv.slice(2);
const read=file=>JSON.parse(readFileSync(file));
const catalog=read(join(maps,'catalog.json')).maps.map(x=>x.id);
const ids=requested==='all'?catalog:requested.split(',');
const dt=1/30;
assert.ok(ids.every(id=>catalog.includes(id)));
mkdirSync(dest,{recursive:true});

function follow(map,stands,route,poses) {
  const {team,site,nodes}=route;
  const name=team+'-'+site;
  const index=poses.length;
  const state=createPlayerState(map.spawns[team][0]);
  for(let i=0;i<60;i++)stepPlayer(state,{},dt);
  const start={...state};
  let last=null,ticks=0,distance=0,jumps=0,changed=0;
  function add(node,force=false){
    const eye=eyePosition(state);
    if(!force&&last&&Math.hypot(eye.x-last.x,eye.y-last.eyeY,eye.z-last.z)<.43&&last.crouch===state.crouch)return;
    if(last?.tick===ticks)return;
    last={id:poses.length+1,route:name,node,tick:ticks,x:eye.x,y:state.y,z:eye.z,
      eyeY:eye.y,crouch:state.crouch,grounded:state.grounded,yaw:state.yaw};
    poses.push(last);
  }
  add(nodes[0]);
  const plans=[route.initial,...route.edgePlans];
  assert.equal(nodes.length,plans.length);
  for(let i=0;i<nodes.length;i++){
    const a=i?stands.get(nodes[i-1]):start,b=stands.get(nodes[i]);
    let plan=plans[i];
    assert.ok(a&&b&&plan.passed);
    const check=probeNavEdge(a,b,{initialState:state,goals:plan.goals});
    if(!check.passed||check.mode!==plan.mode){
      const alternative=probeNavEdge(a,b,{initialState:state});
      if(!alternative.passed)return {name,ok:false,from:a.id,to:b.id,ticks,distance,blocked:alternative};
      changed++;
      plan=alternative;
    }
    const controller=createEdgeController(a,b,plan);
    for(let j=0;;j++){
      const input=edgeMovementInput(controller,state);
      if(!input)break;
      assert.ok(j<240,name+' stalled at '+b.id);
      const {x,y,z}=state;
      stepPlayer(state,{...input,speedScale:1},dt);
      assert.ok(!state.outOfWorld&&Number.isFinite(state.x+state.y+state.z));
      distance+=Math.hypot(x-state.x,y-state.y,z-state.z);
      ticks++;add(b.id);
    }
    jumps+=controller.jumps;
    add(b.id,true);
    assert.ok(isHullClear({...state,y:state.y+.004},state.height));
  }
  return {name,ok:true,ticks,distance,jumps,changed,nodes,index,count:poses.length-index};
}

for(const id of ids){
  const dir=join(maps,id),map=read(join(dir,'compiled/map.json'));
  const audit=read(join(dir,'navigation-audit.json'));
  assert.ok(audit.map===id&&audit.routes.length===4&&audit.spawnSiteRoutesPassed);
  const {positions,sourceTriangles}=loadPrivatePhysics(dir);
  const props=new PrivateMapBreakables(privateEntities(id)?.objects||[],{1:sourceTriangles});
  initPhysics(positions,null,{map,mapPatches:false,airMovement:'source',copyPositions:false,
      triangleEnabled:(channel,k)=>props.triangleEnabled(channel,k),collisionKey:()=>props.collisionKey()});
  const stands=new Map(audit.standPoints.map(p=>[p.id,p]));
  const poses=[];
  const routes=audit.routes.map(route=>follow(map,stands,route,poses));
  const rev=createHash('sha256').update(readFileSync(join(dir,'render/map.bin'))).digest('hex');
  const failed=routes.filter(r=>!r.ok);
  if(failed.length)process.exitCode=1;
  writeFileSync(join(dest,id+'.json'),JSON.stringify({id,rev,hz:30,routes,poses}));
  console.log(id,poses.length,'eyes',routes.map(r=>r.name+' '+(r.ok?Math.round(r.distance)+'m':'blocked '+r.from+'>'+r.to)).join(', '));
}
