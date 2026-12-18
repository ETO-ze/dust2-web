import assert from 'node:assert/strict';
import test from 'node:test';
import {indexEffects,nearbyEffects,upcomingEntry,readiness} from '../server/route-effects.js';
import {settleApproach,singleFile} from '../server/nav-recovery.js';

const stand={id:1,x:-.8,y:0,z:0},target={id:2,x:17,y:0,z:0};
const map={mapId:'area',mapSignature:'fixture',graph:{
  nodes:new Map([[1,stand],[2,target]]),standAllowed:()=>true}};
const spot=['T','A',1,2,'flashbang',.27,-.5,1];
const data={version:1,maps:{area:{signature:'fixture',rows:[spot,['CT',...spot.slice(1)],['T','B',...spot.slice(2)],
 ['T','A',99,...spot.slice(3)],[...spot.slice(0,5),null,0,1],[...spot.slice(0,6),-10,1],[...spot.slice(0,7),2]]}}};
const player={...stand,x:1.4,team:'T',alive:true,id:9,inventory:{flashbang:{ammo:1}}};

test('candidate lookup validates map, navigation and input, respects team, site, inventory and floor',()=>{
  assert.equal(indexEffects({...map,mapSignature:'different'},data),null);
  assert.equal(indexEffects(map,{...data,version:0}),null);
  const index=indexEffects(map,data),path=[stand,target];
  assert.equal([...index.values()].flat().length,3);
  const nearby=(p={},route=path,clear=true)=>nearbyEffects(index,{...player,...p},'A',route,{clearSight:()=>clear});
  const matches=nearby();
  assert.equal(matches.length,1);
  assert.equal(matches[0].simulated,true);
  assert.equal(matches[0].target,target);
  for(const change of [{inventory:{}},{y:1},{x:5},{vx:4}])assert.deepEqual(nearby(change),[]);
  assert.deepEqual(nearby({},[target]),[]);
  assert.deepEqual(nearby({},path,false),[]);
  const closed={...map,graph:{...map.graph,standAllowed:p=>p.id!==1}};
  assert.equal(indexEffects(closed,data).size,0);
});

test('an entry requires a real transition on the route, and timing uses allied progress',()=>{
  const end={x:26,y:0,z:0};
  assert.ok(Math.abs(upcomingEntry(player,[stand,target,end],end).x-15)<1e-8);
  assert.equal(upcomingEntry({...player,y:5},[stand,target,end],end),null);
  assert.equal(upcomingEntry(player,[stand],end),null);
  const score=(vx,candidates=[2])=>readiness(player,target,'flashbang',{beneficiaries:candidates},
    {friends:[{id:2,x:3,y:0,z:0,vx}]});
  assert.ok(score(4)>score(-4));
  assert.equal(score(4,[]),0);
});

test('a long same-level crossing also queues, while the takeoff correction stays bounded',()=>{
  const ledge={...target,x:1.2,y:0,corners:[[1,0,0],[1,0,.5],[1.5,0,0]]};
  assert.ok(singleFile(stand,ledge,{mode:'jump',ticks:82}));
  assert.ok(!singleFile(stand,ledge,{mode:'walk',ticks:82}));
  const control={a:stand,b:{...ledge,y:1.2},mode:'jump',ticks:0};
  const live={...stand,grounded:true,vx:0,vz:3};
  assert.equal(settleApproach(control,{...live,grounded:false}),null);
  assert.ok(settleApproach(control,live).staging);
  for(let i=0;i<10;i++)settleApproach(control,live);
  assert.equal(settleApproach(control,live),null);
  assert.equal(live.vz,3);
});
