import test from 'node:test';
import assert from 'node:assert/strict';
import {MapTacticalGraph} from '../server/map-tactical-graph.js';
import {practiceFailures,detourAroundFailures} from '../server/crossing-practice.js';

const map={mapId:'de_demo',mapSignature:'case'};
const proof={version:1,maps:{de_demo:{signature:'case',attempts:4,failed:['2>3']}}};
test('repeated failed crossings only apply to the matching map and collision build',()=>{
 assert.deepEqual([...practiceFailures(map,proof)],['2>3']);
 assert.equal(practiceFailures({...map,mapSignature:'stale'},proof).size,0);
 assert.equal(practiceFailures(map,{...proof,version:2}).size,0);
 assert.equal(practiceFailures(map,{version:1,maps:{de_demo:{...proof.maps.de_demo,attempts:1}}}).size,0);
});
test('navigation avoids a repeatedly failed link only with a verified, reasonably short alternative',()=>{
 const graph=new MapTacticalGraph({sites:{}}, [1,2,3,4,5].map((id,i)=>({
   id,hull:0,x:id===5?2:i,y:0,z:id===5?2:0,neighbors:[[2],[3,5],[4],[],[3]][i]
 })),{standAllowed:()=>true,edgeAllowed:()=>true,staticTopology:true});
 const first=graph.route(1,4),blocked=practiceFailures(map,proof);
 const route=()=>detourAroundFailures(graph,first,blocked,false);
 assert.deepEqual(route().map(n=>n.id),[1,2,5,3,4]);
 assert.equal(detourAroundFailures(graph,first,new Set(),false),first);
 assert.equal(detourAroundFailures(graph,first,new Set(['1>2']),false),first);
 graph.nodes.get(5).z=60;
 assert.equal(route(),first);
 assert.deepEqual(graph.route(1,4),first);
});

test('takeoff hints are bound to a tested directed jump, its map and a full rehearsal set',async()=>{
 const {takeoffHints}=await import('../server/crossing-practice.js');
 const plans=new Map([['1>2',{mode:'jump'}],['2>3',{mode:'jump'}],['4>5',{mode:'walk'}],['5>6',{mode:'jump',link:{}}],['7>8',{mode:'jump'}],['8>9',{mode:'jump'}]]);
 const policy=structuredClone(proof);
 policy.maps.de_demo.takeoff={'1>2':{at:3.4},'2>3':{at:2.4},'4>5':{at:4},'5>6':{at:4},'7>8':{at:400},'8>9':{at:'3.4'},'6>7':{at:3.4}};
 assert.deepEqual([...takeoffHints(map,policy,plans)],[['1>2',{at:3.4,turn:0}]]);
 assert.equal(takeoffHints({...map,mapSignature:'stale'},policy,plans).size,0);
 policy.maps.de_demo.attempts=1;
 assert.equal(takeoffHints(map,policy,plans).size,0);
});
test('the learned stride only advances the first jump of an ordinary link',async()=>{
 const {createEdgeController}=await import('../scripts/maps/navigation-movement.mjs');
 const {strideInput}=await import('../server/nav-stride.js');
 const a={x:0,y:0,z:0},b={x:5,y:0,z:0},p={...a,grounded:true};
 const ctrl=createEdgeController(a,b,{mode:'jump'});
 ctrl.practice={at:3.5};
 assert.equal(strideInput(ctrl,p).jump,false);
 p.x=1.65;
 assert.equal(strideInput(ctrl,{...p,grounded:false}).jump,false);
 assert.equal(strideInput(ctrl,p).jump,true);
 assert.equal(ctrl.jumps,1);
 for(let i=0;i<28;i++){
  p.x+=.012;
  assert.equal(strideInput(ctrl,p).jump,false);
 }
 const walk=createEdgeController(a,b);
 walk.practice={at:4};
 assert.equal(strideInput(walk,p).jump,false);
 const normal=createEdgeController(a,b,{mode:'jump'});
 assert.equal(strideInput(normal,p).jump,false);
});

test('rehearsals prefer reliable inputs to a single fast run and keep ties on the usual stride',async()=>{
 const {chooseTakeoff}=await import('../scripts/bots/crossing-trials.mjs');
 const trials=[
  {at:3,ticks:[28,27,31,null]},
  {at:4,ticks:[45,46,47,40]},
  {at:5,ticks:[42,40,42,42]},
 ];
 assert.equal(chooseTakeoff([null,null,null,null],trials),trials[2]);
 assert.equal(chooseTakeoff([80,74,85,83],trials),trials[2]);
 assert.equal(chooseTakeoff([46,43,43,44],trials),null);
 assert.equal(chooseTakeoff([null,51,52,50],[trials[0]]),null);
 assert.equal(chooseTakeoff([null,51,52,50],[{at:4,ticks:[44]}]),null);
});

test('a rehearsed turn starts on the run-up and ends six frames into the first jump',async()=>{
 const {createEdgeController}=await import('../scripts/maps/navigation-movement.mjs');
 const {strideInput}=await import('../server/nav-stride.js');
 const {takeoffHints}=await import('../server/crossing-practice.js');
 const policy=structuredClone(proof);
 policy.maps.de_demo.takeoff={'1>2':{at:3.2,turn:-.26},'3>4':{at:3.2,turn:1.9}};
 const hints=takeoffHints(map,policy,new Map([['1>2',{mode:'jump'}],['3>4',{mode:'jump'}]]));
 assert.equal(hints.has('3>4'),false);
 const a={x:0,y:0,z:0},b={x:0,y:0,z:-5},p={...a,grounded:true};
 const ctrl=createEdgeController(a,b,{mode:'jump'});
 ctrl.practice=hints.get('1>2');
 assert.equal(strideInput(ctrl,p).yaw,-.26);
 p.z=-1.9;
 assert.equal(strideInput(ctrl,p).jump,true);
 p.grounded=false;
 for(let i=1;i<6;i++)assert.equal(strideInput(ctrl,p).yaw,-.26);
 assert.ok(Math.abs(strideInput(ctrl,p).yaw)<1e-7);
});
