import test from 'node:test';
import assert from 'node:assert/strict';
import {landingTurn,leaveSupport,localArrival,narrowLanding,queuedLandings} from '../server/nav-recovery.js';
import {relativeMovement} from '../server/nav-stride.js';
import {PrivateFlashCooperation} from '../server/private-bot-cooperation.js';
import {selectPrivateRoute} from '../server/private-map-navigation.js';
import {MapTacticalGraph} from '../server/map-tactical-graph.js';

const bot=(id,x=0,y=0,z=0)=>({id,team:'T',bot:true,alive:true,grounded:true,x,y,z,yaw:0});
const landing=(id,x,y,z=0)=>({id,x,y,z,corners:[[x-.24,y,z-.25],[x+.24,y,z+.26],[x-.42,y,z+.26]]});

test('nearby allied walking destinations may be shared without skipping a closed portal or another level',()=>{
 const p=bot(1),q=bot(2,1.04),goal=bot(0,1.15);
 assert.ok(localArrival(p,goal,[q],()=>true));
 assert.ok(!localArrival(p,goal,[q],()=>false));
 assert.ok(!localArrival(p,goal,[q],()=>true,{shared:false}));
 assert.ok(!localArrival(p,goal,[{...q,team:'CT'}],()=>true));
 assert.ok(!localArrival({...p,supportId:2},goal,[q],()=>true));
 assert.ok(!localArrival(p,{...goal,y:1.1},[q],()=>true));
 assert.ok(localArrival(p,{...goal,x:.14},[],()=>true,{shared:false}));
});

test('two adjacent polygons of a shared ledge admit one bot at a time and release on timeout or death',()=>{
 const claims=new Map(),p=bot('p'),q=bot('q'),other={...bot('r'),team:'CT'},team=[p,q,other];
 const left=landing(16,2,1),right=landing(20,3,1.1);
 assert.ok(narrowLanding(left));
 assert.ok(landingTurn(claims,p,team,left,0));
 assert.ok(!landingTurn(claims,q,team,right,230));
 assert.ok(landingTurn(claims,other,team,right,230));
 assert.ok(landingTurn(claims,q,team,right,1000));
 assert.ok(!landingTurn(claims,p,team,left,1001));
 q.alive=false;
 assert.ok(landingTurn(claims,p,team,left,1002));
 q.alive=true;q.x=2;q.y=1;
 assert.ok(!landingTurn(claims,p,team,left,1005));
});

test('a queued jump can divert a third runner without punishing its buddy or authorizing an invalid edge',()=>{
 const p=bot(1),q=bot(2),a=landing(1,0,0),b=landing(2,2,1),c=landing(3,4,1),d=landing(4,2,0,1.6);
 const path=[a,b,c],other=[a,d,c];
 const plans=new Map([['1>2',{mode:'jump'}],['2>3',{mode:'walk'}]]);
 const states=new Map([1,2].map(id=>[id,{index:0,path}]));
 assert.equal(queuedLandings([p],states,plans),null);
 const queueCost=queuedLandings([p,q],states,plans);
 assert.ok(queueCost(a,b)>0);
 assert.equal(queueCost(a,d),0);
 const nodes=[a,b,c,d].map((n,i)=>Object.assign(n,{hull:0,neighbors:[[2,4],[3],[],[3]][i]}));
 const graph=new MapTacticalGraph({sites:{}},nodes,{edgeAllowed:()=>true,standAllowed:()=>true});
 assert.deepEqual(selectPrivateRoute(graph,a,c,{preferred:path,role:'trade',queueCost}).path,other);
 graph.edgeAllowed=(_,to)=>to!==d;
 assert.deepEqual(selectPrivateRoute(graph,a,c,{preferred:path,role:'trade',queueCost}).path,path);
 assert.equal(queuedLandings([p,{...q,controllerId:'user'}],states,plans),null);
 assert.equal(queuedLandings([p,{...q,alive:false}],states,plans),null);
});

test('a step off a teammate is simulated on copies, refuses a second body and preserves live coordinates',()=>{
 const base=bot('base'),p={...bot('rider',0,1.8),supportId:base.id},goal=bot('g',0,0,-4);
 const before=structuredClone([p,base]);
 const blocked=(q)=>{q.supportId='third';};
 const walk=(q,input)=>{
  q.z-=.4;
  if(q.z<-.8){q.supportId=null;q.y=0;q.grounded=true;}
 };
 assert.equal(leaveSupport(p,base,[],goal,1/30,blocked,()=>true),null);
 assert.equal(leaveSupport(p,base,[],goal,1/30,walk,()=>false),null);
 assert.ok(leaveSupport(p,base,[],goal,1/30,walk,()=>true));
 assert.deepEqual([p,base],before);
});

test('looking away preserves both input components and never walks into a near effect',()=>{
 const world=(m)=>[-Math.sin(m.yaw)*m.forward+Math.cos(m.yaw)*m.right,
                   -Math.cos(m.yaw)*m.forward-Math.sin(m.yaw)*m.right];
 for(const yaw of [0,1.2,-.5,Math.PI,-4.5]){
  const move={forward:.72,right:-.45,yaw:2.1};
  const expected=world(move),actual=world({...relativeMovement(move,yaw),yaw});
  assert.ok(Math.hypot(...actual.map((v,i)=>v-expected[i]))<1e-10);
 }
 const owner=bot('a'),mate=bot('b',0,0,-3);
 const group=new PrivateFlashCooperation(()=>1000,{clearSight:()=>true});
 assert.ok(group.prepare(owner,{point:{x:0,y:1.4,z:-16},seconds:1.5},[owner,mate]));
 assert.ok(group.instruction(mate));
 assert.ok(group.canStride(mate,bot('next',0,0,-5)));
 mate.z=-9;
 assert.ok(!group.canStride(mate,bot('next',0,0,-10)));
 assert.ok(group.canStride(mate,bot('next',0,0,-7)));
 assert.ok(!group.canStride({...mate,ladderId:2},bot('next',0,0,-7)));
 group.released(owner,34);
 group.cancel(owner);group.effect(19);
 assert.ok(group.warning('T'));
 group.effect(34);
 assert.equal(group.warning('T'),undefined);
});

test('only a verified on-foot exit may replace a contested intermediate waypoint',async()=>{
 const {tryWalkExit}=await import('../server/nav-recovery.js');
 const p=bot('runner'),mate=bot('mate',.8,0,.2),enemy={...bot('other'),team:'CT'};
 const goal=landing(9,-1,-.8,-2);
 const control={mode:'walk',index:0,goals:[{x:.67,y:0,z:0},goal],stalled:12};
 let count=0;
 const attempt=(c,now,ok=true)=>tryWalkExit(c,p,[mate,enemy],now,.83,(start,end,options)=>{
  count++;
  assert.equal(end,goal);assert.equal(options.initialState,p);
  assert.equal(options.walkOnly,true);assert.equal(options.speedScale,.83);
  assert.deepEqual(options.bodies,[mate]);
  assert.deepEqual(options.goals,[{x:goal.x,y:goal.y,z:goal.z}]);
  assert.ok(options.maxTicks<=40);
  return {passed:ok};
 });
 const original=structuredClone(p);
 assert.equal(attempt({...control,mode:'jump'},10),false);
 assert.equal(attempt({...control,index:1},10),false);
 assert.equal(attempt(control,10,false),false);
 assert.equal(control.index,0);assert.equal(count,1);
 assert.equal(attempt(control,160),false);assert.equal(count,1);
 assert.equal(attempt(control,1600),true);
 assert.equal(control.index,1);assert.equal(control.stalled,0);assert.ok(control.traffic);
 assert.equal(attempt(control,1700),false);
 assert.deepEqual(p,original);assert.equal(count,2);
});

test('a yielding walk uses the normal movement budget and refuses drops, occupants and ladders',async()=>{
 const {makeSpace}=await import('../server/nav-recovery.js');
 const p=bot(1),copy=structuredClone(p),ally=bot(2,0,0,-.8),opponent={...bot(3),team:'CT'};
 const point={x:0,z:5};
 let calls=0;
 const step=(actor,input,dt,near)=>{
  assert.deepEqual(near,[ally]);assert.equal(input.speedScale,.93);
  assert.equal(input.crouch,p.crouch);
  assert.equal(dt,1/30);calls++;
  actor.x-=Math.sin(input.yaw)*input.forward*6*dt;
  actor.z-=Math.cos(input.yaw)*input.forward*6*dt;
 };
 const move=makeSpace(p,point,[p,ally,opponent],.93,step,()=>true);
 assert.ok(move&&Math.abs(move.yaw)>.1&&Math.cos(move.yaw)>0);
 assert.ok(calls<=54);assert.deepEqual(p,copy);
 for(const change of [{grounded:false},{ladderId:'a'},{supportId:2},{objectiveLocked:true}]){
  assert.equal(makeSpace({...p,...change},point,[],1,()=>assert.fail(),()=>true),null);
 }
 for(const result of [{grounded:false},{outOfWorld:true},{ladderId:'b'},{y:-.25},{supportId:2}]){
  assert.equal(makeSpace(p,point,[],1,actor=>Object.assign(actor,{z:-.68},result),()=>true),null);
 }
 assert.equal(makeSpace(p,point,[ally],.93,step,()=>false),null);
 assert.deepEqual(p,copy);
});

test('view elevation does not advance a walking controller being held by horizontal pacing',()=>{
 const group=new PrivateFlashCooperation(()=>1000,{clearSight:()=>true});
 const owner=bot('a'),mate=bot('b',0,0,-8.6);
 assert.ok(group.prepare(owner,{point:{x:0,y:3,z:-16},seconds:1.5},[owner,mate]));
 assert.ok(!group.canStride(mate,bot('next',0,0,-10)));
 assert.ok(group.canStride(mate,bot('back',0,0,-7)));
});

test('a grounded corner recovery returns to the same final waypoint, never retries indefinitely',async()=>{
 const {roundCorner}=await import('../server/nav-recovery.js');
 const p=bot('walking'),q=bot('mate',.8,0,-.9),enemy={...q,id:'enemy',team:'CT'};
 const wide={x:0,y:0,z:1.5,width:3},end={x:-3.2,y:0,z:2};
 const ctl=()=>({mode:'walk',goals:[wide,end],index:0,ticks:23,stalled:11,tracked:0,passage:{until:230}});
 let calls=0;
 const walk=(start,b,options)=>{
  calls++;
  assert.equal(options.initialState,p);assert.deepEqual(options.bodies,[q]);
  assert.equal(options.groundOnly,true);assert.equal(options.walkOnly,true);
  assert.equal(options.speedScale,.9);assert.equal(options.goals.length,2);
  assert.equal(options.goals[1],end);assert.equal(b,end);
  assert.notEqual(options.goals[0].x,wide.x);
  assert.equal(options.goals[0].z,wide.z);
  return {passed:calls===2,endState:{...p,...end}};
 };
 const run=(c,probe=walk)=>roundCorner(c,p,[p,q,enemy],.9,probe);
 const s=ctl();
 assert.equal(run(s),false);
 assert.deepEqual(s.goals,[wide,end]);
 assert.equal(run(s),true);
 assert.equal(calls,2);
 assert.equal(s.goals.at(-1),end);assert.equal(s.index,0);
 assert.equal(s.stalled,0);assert.equal(s.lastProgress,s.ticks);
 assert.equal(s.passage,null);
 assert.equal(run({...s,stalled:20}),false);
 const failed=ctl();
 for(let k=0;k<30;k++)assert.equal(run(failed),false);
 assert.equal(calls,4);
 for(const c of [{goals:[{...wide,width:.8},end]},{mode:'jump'},{stalled:4},{staged:true},{goals:[wide,{...end,y:1.1}]}])
  assert.equal(run({...ctl(),...c}),false);
 for(const [key,value] of [['ladderId',1],['grounded',false],['supportId',q.id],['objectiveLocked',true]]){
  const prior=p[key];p[key]=value;
  assert.equal(run(ctl()),false,key);p[key]=prior;
 }
 assert.equal(calls,4);
 assert.equal(run(ctl(),()=>({passed:true,endState:{supportId:q.id}})),false);
 assert.equal(run(ctl(),()=>({passed:true,endState:{ladderId:'test'}})),false);
 assert.deepEqual([p.x,p.y,p.z],[0,0,0]);
});

test('after giving way an NPC may retry a low lip with the current momentum and the other bodies',async()=>{
 const {crowdedExit}=await import('../server/nav-recovery.js');
 const p={...bot('p'),vx:-.3},q=bot('mate',1.7),enemy={...bot('other'),team:'CT'};
 const end={x:0,y:.19,z:.25};
 const s={mode:'walk',b:end,traffic:true,index:0,goals:[end],ticks:54,lastProgress:24,stalled:12};
 const before=structuredClone(p);
 let attempts=0;
 function probe(start,destination,opts){
  attempts++;
  assert.equal(destination,end);
  assert.equal(opts.initialState,p);assert.deepEqual(opts.bodies,[q]);
  assert.equal(opts.speedScale,.93);assert.equal(opts.unassisted,true);
  assert.ok(opts.maxTicks<=64);
  return {passed:true,mode:'crouch',endState:{grounded:true},goals:[end]};
 }
 const tryStep=(control=s,fn=probe)=>crowdedExit(control,p,[p,q,enemy],null,null,.93,fn);
 const retry=tryStep();
 assert.equal(retry.advance,0);assert.equal(retry.plan.mode,'crouch');
 assert.deepEqual(p,before);
 assert.equal(tryStep(),null);assert.equal(attempts,1);
 const fresh={...s,crowdTried:false};
 assert.equal(tryStep({...fresh},()=>({passed:false})),null);
 assert.equal(tryStep({...fresh},()=>({passed:true,mode:'walk'})),null);
 assert.equal(tryStep({...fresh},()=>({passed:true,mode:'jump',endState:{supportId:'mate'}})),null);
 for(const change of [{traffic:false},{mode:'crouch'},{triedStep:true},{staged:true},{index:0,goals:[{},end]},{ticks:26}])
  assert.equal(tryStep({...fresh,...change}),null);
 assert.equal(attempts,1);
});

test('crowded slopes require grounded access to the next portal and keep the rest of the route intact',async()=>{
 const {crowdedExit}=await import('../server/nav-recovery.js');
 const p=bot('p'),q=bot('mate',-.65),b={x:.7,y:.1,z:0},next={x:3,y:1.2,z:0};
 const pending=()=>({mode:'walk',b,traffic:true,index:0,goals:[b],ticks:38,lastProgress:19,stalled:0});
 const follow={mode:'walk',goals:[{x:1.2,y:.3,z:0},next]};
 let calls=0;
 function pass(start,to,opts){
  calls++;
  assert.equal(to,follow.goals[0]);
  assert.deepEqual(opts.goals,[follow.goals[0]]);
  assert.equal(opts.initialState,p);assert.deepEqual(opts.bodies,[q]);
  assert.ok(opts.walkOnly&&opts.groundOnly);
  return {passed:true,mode:'walk',endState:{grounded:true},goals:opts.goals};
 }
 const run=(s=pending(),plan=follow,fn=pass)=>crowdedExit(s,p,[q],plan,next,.9,fn);
 const ctl=pending(),ret=run(ctl);
 assert.equal(ret.advance,1);assert.equal(ret.plan.goals,follow.goals);
 assert.equal(run(ctl),null);
 for(const plan of [{...follow,link:{}},{...follow,mode:'jump'},{mode:'walk',goals:[]},{mode:'walk',goals:[{x:0,y:2,z:0},next]}])assert.equal(run(pending(),plan),null);
 for(const change of [{traffic:false},{mode:'jump'},{lastProgress:37},{staged:true}])
  assert.equal(run({...pending(),...change}),null);
 for(const [key,value] of [['grounded',false],['ladderId','ladder'],['supportId','base'],['objectiveLocked',true]]){
  const prev=p[key];p[key]=value;assert.equal(run(),null);p[key]=prev;
 }
 assert.equal(run(pending(),follow,()=>({passed:false})),null);
 assert.equal(run(pending(),follow,()=>({passed:true,mode:'walk',endState:{ladderId:'rope'}})),null);
 assert.equal(run(pending(),follow,()=>({passed:true,mode:'walk',endState:{grounded:false}})),null);
 assert.equal(calls,1);
});
