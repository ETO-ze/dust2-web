import test from 'node:test';
import assert from 'node:assert/strict';
import {DuelRange,trainRangeTick,DRILLS} from '../shared/duel-range.js';
import {readEntry,lobbyURL} from '../scripts/maps/mode-ui/portal-state.js';
import {selectPrivateRoute} from '../server/private-map-navigation.js';
import {avoidTeamTraffic} from '../server/bot-traffic.js';
const random=()=>{let s=137;return ()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296);};
test('all four local drills exercise the eight sectors with live opposition and bounded turns',()=>{
 for(const mode of Object.keys(DRILLS)){
  const r=new DuelRange({mode,random:random()}),state={};
  for(let t=0;t<7400&&!r.done;t++){
   const previous=r.player.yaw;trainRangeTick(r,state,1/120);
   const turn=Math.atan2(Math.sin(r.player.yaw-previous),Math.cos(r.player.yaw-previous));
   assert.ok(Math.abs(turn)<=3.61/120);
  }
  assert.equal(r.done,true);assert.equal(r.stats.sectors.size,8);assert.ok(r.stats.kills>=8);
  assert.ok(r.stats.shots>=r.stats.kills);assert.equal(r.fire(),false);
 }
 const idle=new DuelRange({mode:'trade',random:random()});for(let i=0;i<3601;i++)idle.tick(1/60);
 assert.ok(idle.stats.deaths>0);assert.equal(idle.stats.shots,0);
});
test('cover occludes head and torso; a rifle shot outside its cooldown cannot hit twice',()=>{
 const r=new DuelRange({random:()=>0}),t={id:1,x:0,z:-12,start:0,hp:100,visibleSince:0};r.targets=[t];
 assert.equal(r.sight(t),false);assert.equal(r.fire(),false);assert.equal(t.hp,100);
 t.x=3.3;r.player.yaw=Math.atan2(-t.x,-t.z);assert.ok(r.sight(t));assert.equal(r.fire(),false);
 r.time=.12;assert.equal(r.fire(),true);assert.equal(r.stats.heads,1);assert.equal(r.stats.shots,2);
 const url=lobbyURL('http://localhost',{map:'de_cache',tab:'training'});
 assert.equal(readEntry(url).tab,'training');
});
test('demonstrated corridors win close calls, cannot override an urgent faster route',()=>{
 const start={id:1,x:0,y:0,z:0},end={id:4,x:10,y:0,z:0};
 const a=[start,{id:2,x:5,y:0,z:0},end],b=[start,{id:3,x:5,y:0,z:.45},end];
 const g={route:()=>a,alternatives:()=>[a,b]};
 assert.equal(selectPrivateRoute(g,start,end,{round:1,recordedVisits:{3:9}}).path,b);
 assert.equal(selectPrivateRoute(g,start,end,{urgent:true,recordedVisits:{3:9}}).path,a);
});
test('bots use an open side to pass, queue at a blocked doorway, and preserve ladder input',()=>{
 const p={id:'a',x:0,y:0,z:0,grounded:true,team:'T'},q={...p,id:'b',z:-.8,alive:true},move={yaw:0,forward:1};
 const open=avoidTeamTraffic(p,move,[q],{},50,()=>true);assert.ok(open.forward>0&&Math.abs(open.yaw)>.2);
 const narrow=avoidTeamTraffic(p,move,[q],{},50,()=>false);assert.equal(narrow.forward,0);
 assert.equal(avoidTeamTraffic({...p,ladderId:1},move,[q],{},50),move);
});
