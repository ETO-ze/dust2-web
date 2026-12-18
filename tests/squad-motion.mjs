import test from 'node:test';
import assert from 'node:assert/strict';
import {PrivateFlashCooperation} from '../server/private-bot-cooperation.js';
import {relativeMovement} from '../server/nav-stride.js';
import {createPlayerState} from '../shared/physics.js';

const player=(id,z)=>({...createPlayerState({x:0,y:0,z}),id,team:'T',bot:true,alive:true,grounded:true,yaw:0});
function formation() {
  let t=1000;
  const signal=new PrivateFlashCooperation(()=>t,{clearSight:()=>true});
  const owner=player('helper',0),mate=player('entry',-4);
  const result={point:{x:0,y:1.54,z:-16},seconds:1.5};
  assert.ok(signal.prepare(owner,result,[owner,mate]));
  return {signal,owner,mate,result,advance:ms=>{t+=ms;}};
}
test('a teammate keeps advancing during the warning without reaching the effect too early',()=>{
  const {signal,mate,owner,result,advance}=formation();
  const straight={forward:1,right:0,yaw:0};
  let moving=0,initial=mate.z;
  for(let tick=0;tick<64;tick++){
    const turn=signal.instruction(mate);
    if(tick===18)signal.released(owner,7);
    const move=signal.pace(mate,straight);
    const yaw=turn?.yaw??0;
    const input=relativeMovement(move,yaw);
    const speed=Math.hypot(input.forward,input.right);
    assert.ok(speed<=1&&speed>=0);
    // Isolate the planar ground step (the main physics tests use loaded maps).
    mate.yaw=yaw;
    mate.vz+=(-Math.cos(yaw)*input.forward*6-mate.vz)*.4;
    mate.z+=mate.vz/30;
    assert.ok(mate.z-result.point.z>=6);
    if(-mate.vz>.4)moving++;
    advance(1000/30);
  }
  assert.ok(moving>=58);
  assert.ok(initial-mate.z>4);
  signal.effect(7);
  assert.equal(signal.pace(mate,straight),straight);
  assert.deepEqual(straight,{forward:1,right:0,yaw:0});
});
test('team pacing is directional, respects slower inputs and leaves other controllers alone',()=>{
  const {signal,owner,mate}=formation();
  const approach={forward:.95,right:0,yaw:0,crouch:false};
  const reduced=signal.pace(mate,approach);
  assert.ok(reduced.forward<approach.forward&&reduced.forward>0);
  const strafe={forward:0,right:1,yaw:0},away={forward:-1,yaw:0},slow={forward:.1,yaw:0};
  for(const m of [strafe,away,slow,{...approach,jump:true},{...approach,scriptedJump:true}])assert.equal(signal.pace(mate,m),m);
  for(const p of [owner,{...mate,bot:false},{...mate,controlledBy:'player'},{...mate,team:'CT'},{...mate,ladderId:2}])assert.equal(signal.pace(p,approach),approach);
  signal.cancel(owner);
  assert.equal(signal.pace(mate,approach),approach);
});

test('a free anchor recognizes a teammate obstructed on a passing route, never an occupied or remote post',async()=>{
  const {blockingPost}=await import('../server/nav-recovery.js');
  const anchor={...player('held',0),team:'CT'},mate={...player('passing',1.6),team:'CT'};
  const order={role:'anchor',state:'advance'};
  const s={index:0,path:[{x:0,y:0,z:1},{x:0,y:0,z:.2},{x:0,y:0,z:-1.8}],controller:{traffic:true}};
  const decide=()=>blockingPost(anchor,order,[anchor,mate],new Map([[mate.id,s]]));
  assert.equal(decide(),true);
  for(const [object,key,value] of [
   [mate,'controllerId','peer'],[mate,'controlledBy','peer'],[mate,'alive',false],[mate,'team','T'],
   [mate,'x',4],[mate,'y',3],[anchor,'ladderId',1],[anchor,'supportId',mate.id],
   [anchor,'objectiveLocked',true],[anchor,'botAI',{engaging:true}],[order,'state','rotate'],
   [s.controller,'traffic',false],[s,'index',1],[s,'jumpControl',{}],[s,'utility',{}],
   [s.path[1],'y',3]
  ]){
    const previous=object[key];object[key]=value;
    assert.equal(decide(),false,key);
    object[key]=previous;
  }
});

test('patrol considers occupied friendly posts on the same floor only',async()=>{
  const {nearGuard}=await import('../server/nav-recovery.js');
  const q=player('held',0),goal=player('other',4);
  assert.equal(nearGuard(q,goal,[q,goal]),true);
  for(const other of [{...goal,y:3},{...goal,team:'CT'},{...goal,alive:false},{...goal,z:7}])
    assert.equal(nearGuard(q,goal,[q,other]),false);
});

test('a proved walking passage survives only while the same stationary teammate remains there',async()=>{
 const {provedPassage}=await import('../server/nav-recovery.js');
 const self=player('runner',0),mate={...player('holder',-.75),bot:false};
 const end={x:-.8,y:0,z:-1.6};
 const control={mode:'walk',goals:[end],index:0,traffic:true};
 let calls=0;
 function probe(a,b,{bodies,initialState,walkOnly,groundOnly,maxTicks,speedScale}){
   calls++;
   assert.equal(b,end);assert.equal(initialState,self);assert.equal(walkOnly,true);assert.equal(groundOnly,true);
   assert.deepEqual(bodies,[mate]);assert.ok(maxTicks<40);assert.equal(speedScale,.9);
   return {passed:true,endState:{...self,...end},ticks:20};
 }
 const allowed=(now=10,tryIt=probe)=>provedPassage(control,self,[mate],now,.9,tryIt);
 assert.equal(allowed(),true);
 assert.equal(allowed(330,null),true);
 assert.equal(calls,1);
 mate.x+=.4;assert.equal(allowed(410,null),false);mate.x=0;
 mate.vx=4;assert.equal(allowed(415,null),false);
 mate.vx=0;mate.alive=false;assert.equal(allowed(430,null),false);mate.alive=true;
 assert.equal(allowed(1450,null),false);
 control.mode='jump';assert.equal(allowed(2400),false);assert.equal(calls,1);
 control.mode='walk';control.traffic=false;assert.equal(allowed(2400),false);
 control.traffic=true;
 assert.equal(allowed(3100,()=>({passed:false})),false);
 assert.equal(allowed(3200),false);assert.equal(calls,1);
 self.supportId=mate.id;assert.equal(allowed(5200),false);
});

test('an intervening move invalidates a walking permit even if the teammate returns',async()=>{
 const {provedPassage}=await import('../server/nav-recovery.js');
 const p=player('walker',0),mate=player('holder',.6),end={x:.5,y:0,z:1.6};
 const control={mode:'walk',goals:[end],index:0,traffic:true};
 const check=(time,probe=null)=>provedPassage(control,p,[mate],time,1,probe);
 assert.ok(check(10,()=>({passed:true,ticks:22,endState:{}})));
 mate.vx=3;
 assert.equal(check(150),false);
 mate.vx=0;
 assert.equal(check(180),false);
});

test('a waiting squad uses distinct, reachable nearby posts when the shared last goal is occupied',async()=>{
 const {freePost}=await import('../server/nav-recovery.js');
 const p=player('runner',-2),owner=player('owner',0),other=player('moving',-5);
 const site={x:0,y:0,z:0},order={site:'A',goal:site,state:'advance',revision:4};
 const node=(id,x,y,z)=>({id,x,y,z});
 const reserved=node(1,0,0,-2.3),free=node(2,2,0,-2),blocked=node(3,-1,0,-2.2);
 const nodes=[reserved,node(4,.4,1.4,-2.1),node(5,-1.5,0,-2.3),blocked,free];
 const states=new Map([[other.id,{waitPost:{site:'A',node:reserved}}]]);
 const graph={map:{sites:{A:site}},nodes,standAllowed:n=>n.id!==5,route:(p,n)=>n===blocked?null:[p,n]};
 const ready=()=>({controller:{mode:'walk',stalled:9}});
 const decide=(s=ready(),t=500,clear=()=>true)=>freePost(p,s,order,[p,owner,other],states,graph,t,clear);
 const s=ready();
 assert.equal(decide({}),undefined);
 assert.equal(decide({controller:{mode:'walk',stalled:0}}),undefined);
 assert.equal(decide({controller:{mode:'jump',stalled:15}}),undefined);
 assert.equal(decide(s),free);
 assert.equal(decide(s,525),free);
 owner.x=10;
 assert.equal(decide(s,900),free);
 order.revision++;
 assert.equal(decide(s,1450),undefined);
 owner.x=0;
 assert.equal(decide(ready(),1600,()=>false),undefined);
 for(const [obj,key,v] of [[p,'hasBomb',true],[p,'controllerId',1],[p,'supportId',owner.id],
  [owner,'team','CT'],[owner,'alive',false],[owner,'y',2],[p,'ladderId',2],[p,'grounded',false],
  [order,'state','save'],[order,'goal',{...site,x:4}],[p,'objectiveLocked',true],[p,'z',-8]]){
   const old=obj[key];obj[key]=v;assert.equal(decide(),undefined,key);obj[key]=old;
 }
 for(const state of [{utility:{}},{jumpControl:{}},{target:'enemy'}])assert.equal(decide({...ready(),...state}),undefined);
 assert.deepEqual([p.x,p.y,p.z],[0,0,-2]);
});
