/** Runs normal GameRoom bot inputs against each installed map's collision and NAV. */
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {GameRoom} from '../../server/game.js';
import {loadPrivateMapRuntime} from '../../server/private-map-runtime.js';
import {createPlayerState,CROUCH_HEIGHT,STAND_HEIGHT} from '../../shared/physics.js';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';

const [mapRoot,output,mapId]=process.argv.slice(2);
if(!mapRoot||!output)throw Error('usage: node scripts/bots/verify-map-traversal.mjs map-root output.json');
if(!mapId){
 const catalog={version:1,maps:{}};
 for(const {id} of PERFORMANCE_MAPS){
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),mapRoot,output,id],{encoding:'utf8'});
  if(child.status!==0)throw Error(id+' '+child.stderr);
  catalog.maps[id]=JSON.parse(child.stdout.trim());
  const entry=catalog.maps[id];
  console.log(id,entry.points.map(p=>p.edge+' '+p.type+' ('+p.samples+')').join(', '));
 }
 fs.writeFileSync(output,JSON.stringify(catalog,null,2)+'\n');
 process.exit(0);
}

const mapDir=path.resolve(mapRoot,mapId);
let seed=92841;
Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
const runtime=loadPrivateMapRuntime(mapDir);
const book=JSON.parse(fs.readFileSync(new URL('../../server/data/team-rounds/'+mapId+'.json',import.meta.url)));
if(book.source!==runtime.identity.sourceSha256||book.nav!==runtime.identity.navigationSha256)throw Error('Demo map identity mismatch');
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const observed=new Map();
for(const round of book.rounds){
 for(const [player,track] of Object.entries(round.tracks)){
  for(let i=1;i<track.length;i++){
   const a=track[i-1],b=track[i],from=a[8],to=b[8];
   if(from===to||!a[6]||!b[6]||b[0]-a[0]>.55)continue;
   const start=runtime.graph.nodes.get(from),end=runtime.graph.nodes.get(to);
   if(!start||!end||dist(start,{x:a[1],y:a[2],z:a[3]})>4||dist(end,{x:b[1],y:b[2],z:b[3]})>4)continue;
   const key=from+'>'+to;
   const samples=observed.get(key)||new Map();
   samples.set(round.sha256+'/'+round.number+'/'+player,{demo:round.source,round:round.number,side:round.side,player,tick:round.firstTick+Math.round(b[0]*round.tickRate)});
   observed.set(key,samples);
  }
 }
}
const candidates=[];
for(const [edge,plan] of runtime.plans){
 const a=runtime.graph.nodes.get(plan.from),b=runtime.graph.nodes.get(plan.to);
 if(!a||!b||!runtime.graph.edgeAllowed(a,b)||plan.ticks>110)continue;
 const height=b.y-a.y,span=Math.hypot(a.x-b.x,a.z-b.z);
 if(span<.45||span>8)continue;
 const type=plan.mode==='crouch'?'crouch':plan.mode.startsWith('jump')&&plan.jumps>0?(height>.4?'ascent':'jump'):plan.mode==='walk'&&height<-.85?'drop':null;
 if(!type)continue;
 const samples=[...(observed.get(edge)?.values()||[])];
 candidates.push({edge,plan,a,b,type,samples});
}
candidates.sort((a,b)=>b.samples.length-a.samples.length||Math.abs(b.a.y-b.b.y)-Math.abs(a.a.y-a.b.y)||a.edge.localeCompare(b.edge));

let now=100000;
const room=new GameRoom('MOTION',{mode:'deathmatch',bots:1,privateMap:runtime,clock:()=>now});
const human=room.addHuman({},{team:'T',name:'Traversal observer'}),bot=[...room.players.values()].find(p=>p.bot),ai=room.privateBots;
human.protectionUntil=Infinity;
ai.refresh();ai.director.nextReview=Infinity;
function run({a,b,plan,type}){
 // Restore the test fixture only between traversals. The next tick takes the
 // normal authoritative input, view, weapon speed and movement pipeline.
 ai.states.delete(bot.id);
 Object.assign(bot,createPlayerState(a),{grounded:true,crouch:!!a.crouch,height:a.crouch?CROUCH_HEIGHT:STAND_HEIGHT});
 const order=ai.director.orders.get(bot.id),route=[a,b];
 Object.assign(order,{goal:b,route,role:'trade',state:'rotate',revision:999});
 Object.assign(ai.state(bot),{revision:999,goal:b,path:route,index:0});
 const baseline=ai.stats.routeFailures;
 let airborne=0,crouched=0,apex=bot.y;
 for(let tick=1;tick<=160;tick++){
  now+=1000/30;room.tick(1/30);room.events.length=0;
  if(ai.stats.routeFailures!==baseline)return null;
  if(!bot.grounded)airborne++;
  if(bot.crouch)crouched++;
  apex=Math.max(apex,bot.y);
  if(ai.state(bot).index<1||!bot.grounded||dist(bot,b)>.48)continue;
  if(type==='crouch'&&!crouched||type==='drop'&&(!airborne||a.y-bot.y<.8)||
     (type==='ascent'||type==='jump')&&(!airborne||apex-a.y<.55))return null;
  return {ticks:tick,airborne,crouched,rise:Number((apex-a.y).toFixed(2))};
 }
 return null;
}

const picked=[],attempted=new Set();
function choose(options){
 for(const c of options){
  if(attempted.has(c.edge)||picked.some(p=>dist(p.b,c.b)<4))continue;
  attempted.add(c.edge);
  const result=run(c);
  if(!result)continue;
  picked.push({...c,result});
  return true;
 }
 return false;
}
for(const type of ['ascent','drop','crouch','jump'])choose(candidates.filter(c=>c.type===type));
while(picked.length<8&&choose(candidates)){}
if(picked.length<4)throw Error('Too few verified movement options on '+mapId);
const identity=Object.fromEntries(['sourceSha256','physicsSha256','navigationSha256','auditSha256'].map(k=>[k,runtime.identity[k]]));
const points=picked.map(({edge,plan,type,samples,result})=>({edge,mode:plan.mode,type,samples:samples.length,...(samples.length?{examples:samples.slice(0,2)}:{}),result}));
console.log(JSON.stringify({identity,reviewedRounds:book.rounds.length,candidates:candidates.length,tested:attempted.size,points}));
