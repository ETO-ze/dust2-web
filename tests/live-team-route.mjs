import test from 'node:test';
import assert from 'node:assert/strict';
import {liveLaneStep,teamRehearsal} from '../server/team-rehearsal.js';
const point=(x,y=0,z=0)=>({x,y,z});
const lane=[0,6,12,18].map((x,id)=>({node:{...point(x),id}}));
test('recorded routes advance on arriving at the next NAV node and pause for a fight',()=>{
 const actor=point(0),progress={};
 assert.equal(liveLaneStep(lane,progress,actor,1000,true).node.id,1);
 assert.equal(liveLaneStep(lane,progress,actor,5000,true).node.id,1);
 assert.equal(liveLaneStep(lane,progress,actor,10000,false),null);
 assert.equal(liveLaneStep(lane,progress,actor,80000,true).node.id,1);
 actor.x=6;assert.equal(liveLaneStep(lane,progress,actor,80100,true).node.id,2);
});
test('unreachable, stalled and wrong-floor routes pass control back to the live director',()=>{
 const progress={};assert.equal(liveLaneStep(lane,progress,point(0),1000,true).node.id,1);
 assert.equal(liveLaneStep(lane,progress,point(0),7600,true),null);assert(progress.abandoned);
 assert.equal(liveLaneStep(lane,progress,point(6),8000,true),null);
 const upstairs={};assert.equal(liveLaneStep(lane,upstairs,point(0,6),1500,true),null);assert(upstairs.abandoned);
 const diversion={};liveLaneStep(lane,diversion,point(0),1000,true);liveLaneStep(lane,diversion,point(1),2000,false);
 assert.equal(liveLaneStep(lane,diversion,point(12),3000,true).node.id,3);
});
test('actual bomb, roles, rotation and a separated trade buddy override a recorded opening',()=>{
 const p={...point(0),alive:true,bot:true,id:'test',teamId:'A',team:'T',challengeProfile:{id:'apEX'}};
 const buddy={...point(-15),alive:true,team:'T',id:'ally'},room={round:{number:2,phase:'live'},bomb:{state:'carried'},mode:'defuse',botDifficulty:'vitality',challengeTeamId:'A',clock:()=>80000,players:new Map([['test',p],['ally',buddy]])};
 const graph={nodes:new Map(lane.map(q=>[q.node.id,q.node])),map:{sites:{A:point(40),B:point(-40)}},standAllowed:()=>true};
 const rows=lane.map(({node},i)=>[i*30,node.x,0,0,0,0,100,0,node.id]);
 const film={name:'apEX',round:{number:3,site:'A',events:[[90,'plant']],tracks:{apEX:rows}},book:{styles:{apEX:{}}}};
 const state={filmKey:'2/T/apEX',film},context={active:true,order:{site:'A',role:'entry',state:'advance'},objectiveNow:false};
 assert.equal(teamRehearsal(room,p,state,graph,context).goal.id,1);
 assert.equal(teamRehearsal(room,p,state,graph,{...context,objectiveNow:true}),null);
 assert.equal(teamRehearsal(room,p,state,graph,{...context,order:{...context.order,state:'rotate'}}),null);
 assert.equal(teamRehearsal(room,p,state,graph,{...context,order:{...context.order,buddyId:'ally'}}),null);
 assert.equal(teamRehearsal(room,p,state,graph,context).goal.id,1);
 room.bomb={state:'planted',site:'B',explodesAt:90000};
 assert.equal(teamRehearsal(room,p,state,graph,context),null);
 p.controllerId='human';assert.equal(teamRehearsal(room,p,state,graph,context),null);
});
