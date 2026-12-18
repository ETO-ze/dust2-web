/** Wall-clock test of the actual private worker, including its camera thread,
 * timers, WebSocket encoding and forwarding. Does not open a public port. */
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {strict as assert} from 'node:assert';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {WebSocket} from 'ws';
import {CLIENT_BUILD} from '../../shared/online-build.js';
import {FEEL_REVISION} from '../../shared/classic-feel.js';
import {isPerformanceMap} from '../../shared/performance-map-pool.js';

const [mapId='de_dust2',countArg='2',secondsArg='60']=process.argv.slice(2);
const paired=process.env.POOL_BOTH_DEFUSE==='1';
const count=Number(countArg),seconds=Number(secondsArg);
assert.ok(isPerformanceMap(mapId)&&[1,2].includes(count)&&Number.isInteger(seconds)&&seconds>=10&&seconds<=600);
const cwd=fileURLToPath(new URL('../../',import.meta.url));
const worker=fork('server/performance-maps.js',[],{cwd,execArgv:[],silent:true,windowsHide:true,
 env:{...process.env,PORT:'0',HOST:'127.0.0.1',DUSK_ROOMS_PER_MAP:String(count)}});
const closed=once(worker,'exit');
const signal=AbortSignal.timeout(60000+1000*seconds);
let log='';
worker.stderr.on('data',v=>{log=(log+v).slice(-4096);});
const sockets=[],stats=[];
try{
 const first=await Promise.race([once(worker.stdout,'data',{signal}),closed.then(()=>{throw Error('Gateway quit '+log);})]);
 const base=String(first[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
 assert.ok(base);
 const json=async(path,options={})=>{
   const res=await fetch(base+path,{signal,redirect:'error',...options});
   if(!res.ok)throw Error(path+' '+res.status+' '+await res.text());
   return res.json();
 };
 const prefix='perf/play/'+mapId+'/';
 const conf=await json(prefix+'private-map.json');
 for(let i=0;i<count;i++){
   const code='POOL0'+i,mode=i&&!paired?'deathmatch':'defuse';
   const ws=new WebSocket((base+prefix+'ws').replace('http:','ws:'));
   sockets.push(ws);
   const row={mode,code,frames:0,intervals:[],maxPlayers:0,foreign:0,throws:0,events:0,wrongFeel:0,rounds:{},droppedUtility:0,caughtUtility:0};
   stats.push(row);
   let previous=0;
   ws.on('message',data=>{
     const m=JSON.parse(data);
     if(m.type!=='snapshot')return;
     const now=performance.now();
     row.maxPlayers=Math.max(row.maxPlayers,m.players.length);
     if(previous)row.intervals.push(now-previous);
     previous=now;row.frames++;
     if(m.room!==code||m.mode!==mode)row.foreign++;
     if(!!m.classicFeel!==!!i)row.wrongFeel++;
     const round=row.rounds[m.round.number]??={stock:0,throws:0};
     const reserve=m.players.filter(p=>p.bot).reduce((sum,p)=>sum+Object.values(p.utilityCounts||{}).reduce((s,n)=>s+n,0),0);
     round.stock=Math.max(round.stock,reserve);
     round.throws+=m.events.filter(e=>e.type==='grenade_thrown').length;
     row.droppedUtility+=m.events.filter(e=>e.type==='weapon_dropped'&&e.utility).length;
     row.caughtUtility+=m.events.filter(e=>e.type==='weapon_picked_up'&&e.utility).length;
     row.events+=m.events.length;
     row.throws+=m.events.filter(e=>e.type==='grenade_thrown').length;
   });
   await once(ws,'open',{signal});
   const hello=once(ws,'message',{signal});
   ws.send(JSON.stringify({type:'join',name:'Load '+i,team:i?'CT':'T',room:code,visibility:i?'private':'public',
     bots:9,mode,classicFeel:!!i,feelProtocol:1,feelRevision:FEEL_REVISION,clientBuild:CLIENT_BUILD,
     mapId,mapSignature:conf.mapSignature,physicsSha256:conf.physicsSha256}));
   const msg=JSON.parse((await hello)[0]);
   assert.equal(msg.type,'welcome',msg.message);
   assert.equal(msg.room,code);
   const route=await json('perf/room-route',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});
   assert.deepEqual(route.routes,[{mapId,mode}]);
 }
 const before=await json(prefix+'health');
 assert.equal(before.rooms,count);assert.equal(before.maxRooms,count);
 const directory=await json('perf/rooms.json');
 assert.deepEqual(directory.rooms.map(r=>r.code),['POOL00']);
 const at=performance.now();
 await delay(seconds*1000,undefined,{signal});
 const health=await json(prefix+'health');
 const elapsed=performance.now()-at;
 assert.equal(health.rooms,count);assert.equal(health.humans,count);
 for(const row of stats){
   assert.equal(row.maxPlayers,10);
   assert.equal(row.foreign+row.wrongFeel,0);
   assert.ok(row.frames>=seconds*5);
   const {intervals}=row;intervals.sort((a,b)=>a-b);
   row.snapshotP95Ms=+intervals[Math.floor(intervals.length*.95)].toFixed(2);
   row.snapshotMaxMs=+intervals.at(-1).toFixed(2);
   delete row.intervals;
 }
 const ticks=health.performance.totalTicks-before.performance.totalTicks;
 const result={mapId,seconds,count,rssMiB:health.memory.rssMiB,performance:health.performance,
   hz:+(ticks*1000/elapsed).toFixed(2),stats};
 console.log(JSON.stringify(result));
 assert.doesNotMatch(log,/camera worker unavailable|Unhandled|Exception|Error:/i);
}catch(error){
 console.error(log);
 throw error;
}finally{
 for(const s of sockets)s.terminate();
 if(worker.connected)worker.disconnect();
 await closed;
}
