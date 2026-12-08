import test from 'node:test';
import assert from 'node:assert/strict';
import {roomInvite} from '../client/room-invite.js';
import {shareStatus,validShareOrigin} from '../scripts/share-game.mjs';
import {heardLookTarget} from '../server/bot-hearing.js';
import {heardDelay,replayTrigger,confirmReplayShot} from '../server/replay-policy.js';
import {selectPrivateRoute} from '../server/private-map-navigation.js';
const model={turns:{step:{q:[250,500,750]}},bursts:{rifle:{q:[2,2,2]}},pauses:{rifle:{q:[450,450,450]}}};
test('a loopback invite navigates to the shared room and strips the private engine flag',async()=>{
 const host='https://one-two.trycloudflare.com',url=new URL(await roomInvite({page:'http://127.0.0.1:33557/perf/play/de_dust2/?engine=1',room:'JT2AB',mode:'deathmatch',loadStatus:async()=>Response.json({origin:host})}));
 assert.equal(url.origin,host);assert.equal(url.pathname,'/');assert.deepEqual(Object.fromEntries(url.searchParams),{map:'de_dust2',mode:'performance',room:'JT2AB',join:'1',matchMode:'deathmatch'});
 assert.equal(validShareOrigin(host+'.example'),false);
 await assert.rejects(roomInvite({page:'http://localhost:3000/perf/play/de_train/',room:'ROOM4',loadStatus:async()=>Response.json({origin:null})}));
 const direct=await roomInvite({page:host+'/perf/quality/play/de_mirage/',room:'ABC999',loadStatus:()=>assert.fail()});assert.equal(new URL(direct).origin,host);
 assert.equal(await shareStatus(new URL('file:///nonexistent').pathname,52621),null);
});
test('game-local acoustic cues preserve floor separation and enforce a response interval',()=>{
 const eye={x:0,y:1.62,z:0};assert.equal(heardLookTarget(eye,{x:8,y:2,z:2}).y,1.62);
 assert.equal(heardLookTarget(eye,{x:8,y:6,z:2}).y,6);assert.equal(heardLookTarget(eye,{x:8,y:-3,z:2}).y,-3);
 assert.equal(heardDelay(model,'footstep','normal',()=>.5),392);assert.equal(heardDelay(null,'footstep','normal'),230);
});
test('round inputs count actual accepted shots and never consume a second cartridge for a refused shot',()=>{
 const state={},weapon={id:'ak47',slot:1,automatic:true};
 assert(replayTrigger(model,state,weapon,'target',0));assert(replayTrigger(model,state,weapon,'target',60));assert.equal(state.burst.left,2);
 confirmReplayShot(state,weapon,70);assert.equal(state.burst.left,1);confirmReplayShot(state,{...weapon,id:'knife'},71);assert.equal(state.burst.left,1);
 confirmReplayShot(state,weapon,190);assert.equal(replayTrigger(model,state,weapon,'target',600),false);assert(replayTrigger(model,state,weapon,'target',640));
});
test('retaking allies split two independently traversable routes when an ingress is already assigned',()=>{
 const p=(id,x,z)=>({id,x,y:0,z}),s=p('s',0,0),g=p('g',20,0),a=p('a',10,4),b=p('b',10,-4);
 const left=[s,a,g],right=[s,b,g],graph={route:()=>left,alternatives:()=>[left,right]};
 const chosen=selectPrivateRoute(graph,s,g,{round:2,seat:0,alliedPaths:[left]});assert.deepEqual(chosen.path,right);
});
