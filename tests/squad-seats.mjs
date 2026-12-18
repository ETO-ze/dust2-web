import assert from 'node:assert/strict';
import test from 'node:test';
import {PrivateMapBots} from '../server/private-map-bots.js';
import {MapTacticalGraph} from '../server/map-tactical-graph.js';

function fixture(){
 const nodes=Array.from({length:12},(_,id)=>({id,hull:0,x:Math.cos(id*Math.PI/6)*12,z:Math.sin(id*Math.PI/6)*12,
   y:0,neighbors:[(id+1)%12,(id+11)%12]}));
 const graph=new MapTacticalGraph({sites:{A:nodes[3],B:nodes[8]}},nodes,{edgeAllowed:()=>true,standAllowed:()=>true});
 const [a,b]=[0,1].map(i=>({id:'p'+i,x:nodes[i].x,y:0,z:nodes[i].z,team:'T',alive:true,seat:i,
   bot:true,lifeId:1,grounded:true}));
 let now=100;
 const room={mode:'deathmatch',round:{number:0,phase:'live'},clock:()=>now,botFrame:0,
   players:new Map([[a.id,a],[b.id,b]]),grenades:{blocksSight:()=>false},botDifficulty:'normal'};
 const ai=new PrivateMapBots(room,{graph,plans:new Map(),world:{clearSight:()=>true}});
 const tick=()=>{room.botFrame++;now+=300;ai.refresh();};
 tick();return {ai,room,a,b,tick};
}
test('deathmatch respawn keeps the path, claims, history and role of every other live slot',()=>{
 const {ai,room,a,b,tick}=fixture();
 const before=ai.director.orders.get(a.id),old=ai.state(a),peer=ai.state(b),order=ai.director.orders.get(b.id);
 ai.claims.set('left',{owner:a.id,until:10000});ai.claims.set('right',{owner:b.id,until:10000});
 ai.utilityOwners.set(b.id,b.team);ai.utilityOwners.set(a.id,a.team);
 ai.perception.reports.CT.push({enemyId:a.id,expiresAt:2000},{enemyId:b.id,expiresAt:2000});
 a.alive=false;tick();
 assert.equal(ai.director.orders.has(a.id),false);
 assert.ok(!ai.states.has(a.id)&&ai.states.get(b.id)===peer);
 assert.deepEqual([...ai.claims.keys()],['right']);
 assert.deepEqual([...ai.utilityOwners.keys()],[b.id]);
 assert.deepEqual(ai.perception.reports.CT.map(e=>e.enemyId),[b.id]);
 a.lifeId++;a.alive=true;tick();
 const next=ai.director.orders.get(a.id);
 assert.notEqual(before,next);assert.equal(next.state,'patrol');assert.ok(next.route.length>1);
 assert.notEqual(ai.state(a),old);assert.equal(ai.state(a).memory,old.memory);
 assert.equal(ai.state(b),peer);assert.equal(ai.director.orders.get(b.id),order);
 room.round={...room.round};tick();
 assert.notEqual(ai.state(b),peer);assert.equal(ai.claims.size,0);
});

test('human takeover suspends one seat, releasing it restores patrol without unbounded history',()=>{
 const {ai,a,b,tick}=fixture(),peer=ai.state(b);
 a.controllerId='player';tick();
 assert.ok(!ai.director.orders.has(a.id));
 delete a.controllerId;tick();const order=ai.director.orders.get(a.id);
 for(let i=0;i<9;i++){
  Object.assign(a,order.goal);
  assert.ok(ai.director.patrol(a,order));
  assert.ok(Math.hypot(a.x-order.goal.x,a.z-order.goal.z)>=9);
 }
 assert.equal(order.recent.length,4);assert.equal(ai.state(b),peer);
 const revision=order.revision;ai.refresh();assert.equal(order.revision,revision);
});
