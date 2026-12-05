import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {MapTacticalGraph,planMapRound,verifiedUtility,navigationPortal} from '../server/map-tactical-graph.js';
const areas=[{id:1,x:0,y:0,z:0,hull:0,neighbors:[2,4]},{id:2,x:4,y:0,z:0,hull:0,neighbors:[1,3]},{id:3,x:8,y:0,z:0,hull:0,neighbors:[2,4]},{id:4,x:4,y:0,z:4,hull:0,neighbors:[1,3]},{id:5,x:0,y:-9,z:0,hull:0,neighbors:[]}];
const map={id:'test-map',sites:{A:areas[2],B:areas[3]}};
test('new maps are private and explicit downloads; current public default remains Dust II',()=>{
 const c=JSON.parse(fs.readFileSync(new URL('../config/map-library.json',import.meta.url)));
 assert.equal(c.publicEnabled,false);assert.equal(c.defaultMap,'de_dust2');assert.equal(c.maps.length,7);
 assert(c.maps.every(m=>m.public===false));assert.equal(c.downloadPolicy,'explicit-per-map');
});
test('unverified navigation fails closed; blocked edges never fall back to a straight line',()=>{
 const g=new MapTacticalGraph(map,areas);assert.equal(g.route(1,3),null);
 const valid=new MapTacticalGraph(map,areas,{standAllowed:()=>true,edgeAllowed:(a,b)=>![a.id,b.id].includes(2)});
 assert.deepEqual(valid.route(1,3).map(n=>n.id),[1,4,3]);assert.equal(valid.route(1,5),null);
});
test('Nuke nearest point respects height, and alternatives diversify legal routes',()=>{
 const g=new MapTacticalGraph(map,areas,{standAllowed:()=>true,edgeAllowed:()=>true});
 assert.equal(g.nearest({x:.1,y:-9,z:.1}).id,5);assert.equal(g.alternatives(1,3).length,2);
});
test('tactical orders exclude humans and controlled bots and keep utility unverified',()=>{
 const g=new MapTacticalGraph(map,areas,{standAllowed:()=>true,edgeAllowed:()=>true});
 const players=[{...areas[0],id:'human',team:'T',bot:false},{...areas[0],id:'taken',team:'T',bot:true,controlledBy:'human'},
  {...areas[0],id:'bot',team:'T',bot:true},{...areas[1],id:'ct',team:'CT',bot:true}];
 const plan=planMapRound(g,{players,round:2,previousSite:'A',eco:true});
 assert.equal(plan.site,'B');assert.equal(plan.tempo,'contact');assert.deepEqual(plan.orders.map(o=>o.playerId),['bot','ct']);
 assert(plan.orders.every(o=>o.utility.length===0));
});
test('lineups are pinned to both the source map and physics hash',()=>{
 const p={release:{x:1},target:{x:2},validation:{passed:true,sourceSha256:'s',physicsSha256:'p'}};
 assert.equal(verifiedUtility({lineups:[p]},{sourceSha256:'s',physicsSha256:'p'}).length,1);
 assert.equal(verifiedUtility({lineups:[p]},{sourceSha256:'s2',physicsSha256:'p'}).length,0);
});
test('navigation uses overlapping portals to avoid corner-cutting',()=>{
 const a={id:1,portals:[{to:2,a:[0,0,0],b:[10,0,0]}]},b={id:2,portals:[{to:1,a:[7,0,0],b:[9,0,0]}]};
 const portal=navigationPortal(a,b);assert.equal(portal.x,8);assert.equal(portal.y,0);assert.equal(portal.z,0);assert(Math.abs(portal.width-2)<1e-8);
 assert.equal(navigationPortal(a,{id:3}),null);
});
