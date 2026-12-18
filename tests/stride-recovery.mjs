import test from 'node:test';
import assert from 'node:assert/strict';
import {avoidTeamTraffic} from '../server/bot-traffic.js';
import * as recovery from '../server/nav-recovery.js';
import {attackRoles} from '../server/squad-routing.js';
import {strideInput} from '../server/nav-stride.js';
import {createEdgeController} from '../scripts/maps/navigation-movement.mjs';

const p={id:1,team:'T',alive:true,grounded:true,x:0,y:1.245,z:0,vx:0,vz:0};
const move={forward:1,yaw:0};
test('a standing teammate against the bottom of a drop is a blocker only while the two hulls overlap',()=>{
 const below={...p,id:2,z:-.6,y:0};
 const tryPass=q=>avoidTeamTraffic(p,move,[q],{},10,()=>true);
 assert.ok(Math.abs(tryPass(below).yaw)>.25);
 assert.equal(tryPass({...below,crouch:true}),move);
 assert.equal(tryPass({...below,y:-1}),move);
 assert.equal(tryPass({...below,team:'CT'}),move);
 assert.equal(tryPass({...below,z:-1.5}),move);
});
test('a failed walk probe is not repeated in place or after only one tick of drift',()=>{
 const c={};
 const allowed=(q,now,target=5)=>recovery.beginWalkProbe(c,q,target,now);
 assert.ok(allowed(p,10));
 assert.equal(allowed(p,380),false);
 assert.equal(allowed({...p,x:.02},800),false);
 assert.ok(allowed(p,810,6));
 assert.ok(allowed({...p,x:.4},820));
 assert.ok(allowed({...p,x:.4,vx:3},830));
 assert.ok(allowed(p,3500));
});
test('straight links carry momentum, while bends, ledges and destinations still brake',()=>{
 const a={x:-1,y:0,z:0},b={x:.27,y:0,z:0},c={x:.9,y:0,z:.85};
 const run=(next,mode='walk')=>strideInput(createEdgeController(a,b,{goals:[b]}),{...p,y:0},{mode},next);
 assert.equal(run({...c,z:.25}).forward,1);
 assert.ok(run(c).forward<.7);
 assert.ok(run({...c,y:1}).forward<.7);
 assert.ok(run({...c,x:0}).forward<.7);
 assert.ok(run(null).forward<.7);
 assert.ok(run(c,'jump').forward<.7);
});
test('support and escort assignments are stable after the roster reconnects in a different order',()=>{
 const roster=[0,1,2,3,4].map(seat=>({id:'b'+seat,seat,hasBomb:seat===0}));
 assert.deepEqual(attackRoles(roster),attackRoles([...roster].reverse()));
});
