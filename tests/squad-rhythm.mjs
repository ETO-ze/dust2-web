import test from 'node:test';
import assert from 'node:assert/strict';
import {SquadRhythm,rankRelease,squadProfile,releaseFeatures} from '../server/squad-policy.js';
import training from '../server/data/squad-rhythm.json' with {type:'json'};
import {BotUtilityTimeline} from '../server/bot-utility-timeline.js';
import {utilitySituation,utilityPurpose} from '../server/utility-context.js';
import {RouteMemory,rehearsedCosts} from '../server/route-memory.js';
import {attackRoles,laneNumber,joinLane,regroup,shouldCommit} from '../server/squad-routing.js';
import {MapTacticalGraph} from '../server/map-tactical-graph.js';
import {createEdgeController} from '../scripts/maps/navigation-movement.mjs';
import {strideInput,pacePartner} from '../server/nav-stride.js';

const id='de_nuke',entry=training.maps[id];
const identity={mapId:id,sourceSha256:entry.source,navigationSha256:entry.nav};
const unit=(id,x=0,z=0)=>({id,x,y:0,z,team:'T',bot:true,lifeId:1,grounded:true,alive:true});
test('graduated profiles require a matching geometry, graph and feature order',()=>{
  assert.equal(Object.keys(training.maps).length,9);
  assert.equal(squadProfile(identity).spacing.T,entry.spacing.T);
  assert.equal(squadProfile({...identity,navigationSha256:'wrong'}),null);
  assert.equal(squadProfile(identity,{...training,fields:[]}),null);
  assert.equal(rankRelease(training.models.smokegrenade,[0,0,0,0,1,1,1,0,0]),0);
  assert.equal(rankRelease({w:Array(9).fill(2),center:0},Array(9).fill(1)),.4);
  assert.equal(rankRelease({w:[NaN]},[1]),0);
});
test('offline feature order matches the visible live history, excluding enemy and stale events',()=>{
  let now=100;
  const p=unit('thrower'),q=unit('mate',2),up={...unit('up'),y:5};
  const foe={...unit('other'),team:'CT'};
  const roster=new Map([p,q,up,foe].map(o=>[o.id,o]));
  const timeline=new BotUtilityTimeline(()=>now);
  const rhythm=new SquadRhythm(identity);
  const ctx={friends:[q,up],planted:true};
  rhythm.sample(roster.values(),now);
  for(const [shooterId,weapon] of [[p.id,'flashbang'],[foe.id,'hegrenade'],[q.id,'smokegrenade']]){
    timeline.observe('grenade_thrown',{shooterId,weapon},roster);
  }
  timeline.observe('kill',{victimId:up.id},roster);
  q.x=4;
  now+=375;
  rhythm.assess(p,ctx,timeline,now);
  assert.deepEqual(ctx.rhythm,[.25,.25,.25,.25,1,0,1,.5,1]);
  now+=4000;
  assert.deepEqual(releaseFeatures(p,ctx.friends,timeline.history,now,false,null),[.25,.25,0,0,0,0,0,.5,0]);
  timeline.clear();assert.equal(timeline.history.length,0);
  rhythm.clear();assert.equal(rhythm.frames.length,0);
});
test('a ranking preference cannot override the absence of a live reason or a retreat',()=>{
  const p=unit('p'),q=unit('f',0,-4);
  const room={players:new Map([[p.id,p],[q.id,q]]),clock:()=>30000,bomb:{state:'carried'}};
  const decide=()=>{
    const ctx=utilitySituation(room,p,{site:'A'},[]);
    ctx.models={flashbang:{w:Array(9).fill(50),center:-10}};
    ctx.rhythm=Array(9).fill(1);
    return utilityPurpose(p,'flashbang',{x:0,y:0,z:-12},ctx);
  };
  q.vz=-3;
  assert.equal(decide().reason,'support-entry');
  q.z=8;q.vz=3;
  assert.equal(decide(),null);
});
test('the carrier leaves an entry and partner, plans group or split accordingly, takeover reassigns the pair',()=>{
  const bots=[0,1,2,3,4].map(i=>unit('p'+i));
  bots[0].hasBomb=true;
  const roles=attackRoles(bots);
  assert.deepEqual(bots.map(p=>roles.get(p.id)),['carrier','entry','trade','utility','flank']);
  const lanes=role=>laneNumber({id:'a-split'},role,3,3);
  assert.equal(lanes('entry'),lanes('trade'));
  assert.notEqual(lanes('entry'),lanes('utility'));
  const orders=new Map(bots.map(o=>[o.id,{playerId:o.id,team:o.team,role:roles.get(o.id)}]));
  regroup(orders,new Set(['p0','p2','p3','p4']));
  assert.equal(orders.get('p2').role,'entry');
  assert.equal(orders.get('p3').buddyId,'p2');
  assert.equal(orders.get('p0').role,'carrier');
});
test('early regroup requires actual progress and contact, not just being in a round',()=>{
  const players=[unit('a'),unit('b')];
  const orders=players.map(p=>({playerId:p.id,stageUntil:10000,goal:unit('goal')}));
  const plans={tempo:'default'},observation=[{kind:'visual',confidence:.6,point:unit('point')}];
  assert.equal(shouldCommit(plans,orders,players,[],6000),false);
  assert.equal(shouldCommit(plans,orders,players,observation,6000),true);
  players[1].x=12;
  assert.equal(shouldCommit(plans,orders,players,observation,6000),false);
});
test('full stride continues across a straight level portal but obeys stopping and traversal flags',()=>{
  const a=unit('a'),b=unit('b',1),c=unit('c',2),p=unit('p',.7);
  const next={mode:'walk',goals:[c]};
  const run=(q={},plan=next)=>strideInput(createEdgeController(a,b,{goals:[b]}),{...p,...q},plan,c);
  assert.equal(run().forward,1);
  assert(run({},null).forward<1);
  assert(run({ladderId:7}).forward<1);
  assert(run({grounded:false}).forward<1);
  assert(run({},{mode:'jump',goals:[c]}).forward<1);
  const mate={...unit('m',2),vx:3};
  const move={yaw:-Math.PI/2,forward:1};
  assert(pacePartner(p,move,mate,5).forward<1);
  assert.equal(pacePartner(p,{...move,jump:true},mate,5).forward,1);
  assert.equal(pacePartner(p,move,{...mate,x:-2},5),move);
});
test('ranked graph handles height, disconnected edges and run-time stand filters deterministically',()=>{
  const nodes=[{...unit(0),neighbors:[1,2]}, {...unit(1,1,1),neighbors:[3]},
    {...unit(2,1,-1),neighbors:[3]}, {...unit(3,2),neighbors:[]},{...unit(4),y:1.5,neighbors:[]}].map(n=>({...n,hull:0}));
  const locked=new Set();
  const graph=new MapTacticalGraph({},nodes,{edgeAllowed:()=>true,standAllowed:n=>!locked.has(n.id)});
  assert.equal(graph.nearest({...unit('query'),y:.5}),nodes[0]);
  assert.equal(graph.route(0,3)[1],nodes[1]);
  assert.equal(graph.route(0,3,{edgeCost:(a,b)=>b.id===1?4:0})[1],nodes[2]);
  assert.equal(graph.route(0,3,{maxVisited:2}),null);
  locked.add(0);assert.equal(graph.nearest(unit('here')),nodes[1]);
  locked.clear();const lane=graph.route(0,3);
  assert.equal(joinLane(graph,nodes[1],lane,lane.slice(1))[0],nodes[1]);
});
test('each bot learns only soft edge costs bounded by map signature and lifetime',()=>{
  const pack={version:1,maps:{example:{signature:'v2',edges:{'1>2':5}}}};
  const a={id:1},b={id:2};
  assert.equal(rehearsedCosts({mapId:'example',mapSignature:'v1'},pack),null);
  const prior=rehearsedCosts({mapId:'example',mapSignature:'v2'},pack);
  const own=new RouteMemory(prior),mate=new RouteMemory(prior);
  own.record('1>2',true,8,9);
  assert(own.cost(a,b)<5);assert.equal(mate.cost(a,b),5);
  own.record('1>2',false);
  assert(own.cost(a,b)>5);
  for(let i=0;i<400;i++)own.record(i+'>'+String(i+1),false);
  assert.equal(own.edges.size,160);
});

test('a one-way dead end is not a guard, and restricted views never borrow a cached path',()=>{
  const nodes=[0,1,2].map(i=>({...unit(i,i*5),hull:0,neighbors:[[1],[0],[1]][i]}));
  const graph=new MapTacticalGraph({sites:{A:nodes[0]}},nodes,{staticTopology:true,standAllowed:()=>true,edgeAllowed:()=>true});
  const path=graph.route(0,1);path.length=0;
  assert.equal(graph.route(0,1).length,2);
  assert.equal(graph.route(0,2),null);
  assert.equal(graph.route(2,0).length,3);
  assert(!graph.guards('A').some(n=>n.id===2));
  const blocked=Object.assign(Object.create(graph),{edgeAllowed:()=>false});
  assert.equal(blocked.route(0,1),null);
});
