import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry} from 'three';
import {GameRoom} from '../server/game.js';
import {PrivateMapBots} from '../server/private-map-bots.js';
import {initPhysics,createPlayerState} from '../shared/physics.js';

function blocked(){
 const base=new BoxGeometry(160,1,160).toNonIndexed();base.translate(0,-.5,0);
 const wall=new BoxGeometry(2,4,.2).toNonIndexed();wall.translate(0,2,-1);
 initPhysics([...base.attributes.position.array,...wall.attributes.position.array]);base.dispose();wall.dispose();
 const room=new GameRoom('OCCLUDED',{bots:0,mode:'defuse',clock:()=>50000});
 const p=room.makePlayer('b','Objective','CT',true);
 room.players.set(p.id,p);
 Object.assign(p,createPlayerState({x:0,y:0,z:0}),{alive:true,health:100,team:'CT',lifeId:1,grounded:true});
 p.botAI={role:'defuser'};
 room.round={number:2,phase:'live',phaseEndsAt:100000,liveStartedAt:1000};
 room.bomb={state:'planted',site:'A',x:0,y:0,z:-2,explodesAt:84000,actorId:null};
 const start={id:10,x:0,y:0,z:0},corner={id:11,x:2.5,y:0,z:0};
 const graph={map:{sites:{A:room.bomb}},nodes:new Map(),nearest:()=>start};
 const ai=new PrivateMapBots(room,{graph,plans:new Map([['10>11',{mode:'walk',ticks:20}]]),world:{clearSight:()=>false}});
 room.privateBots=ai;
 ai.refresh=()=>{};
 ai.retentionGoal=()=>null;ai.objective=()=>room.bomb;ai.retake={defuser:p.id};
 const s=ai.state(p);
 Object.assign(s,{goal:{...room.bomb},path:[start,corner],index:0,revision:1,thinkAt:Infinity});
 ai.director.orders.set(p.id,{role:'rotator',site:'A',lane:1,goal:room.bomb,revision:1,state:'rotate'});
 return {p,room,ai};
}
test('a nearby objective behind solid geometry cannot consume a navigation input',()=>{
 const {p,room,ai}=blocked();
 assert.equal(room.bombIntent(p,{interact:true}),null);
 const input=ai.input(p,1/30);
 assert.equal(input.interact,false);
 assert.ok(Math.hypot(input.forward,input.right)>.85);
});
test('the assigned bot begins interaction as soon as the same room permits it',()=>{
 const {p,room,ai}=blocked();
 p.z=-1.7;assert.equal(room.bombIntent(p,{interact:true}),'defuse');
 const input=ai.input(p,1/30);
 assert.equal(input.interact,true);assert.equal(input.forward,0);assert.equal(input.jump,false);
});
