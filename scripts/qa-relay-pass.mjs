/** Offline hand-off rehearsal against a normal, unmodified map worker.
 * All actions go through six loopback clients with the default economy. */
import {fork} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {WebSocket} from 'ws';
import {CLIENT_BUILD} from '../shared/online-build.js';

const mapId='de_dust2',weapon='flashbang',room='PASS03';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const gateway=fork('server/performance-maps.js',[],{cwd,execArgv:[],silent:true,windowsHide:true,
 env:{...process.env,PORT:'0',HOST:'127.0.0.1'}});
const closed=once(gateway,'exit'),signal=AbortSignal.timeout(87000);
let log='';
gateway.stderr.on('data',v=>{log=(log+v).slice(-1800);});
const clients=[];
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const snapshot=m=>m.type==='snapshot';
const item=(m,id)=>m.droppedWeapons?.find(d=>d.id===id);
const receipt=(m,id)=>m.events?.find(e=>e.type==='weapon_picked_up'&&e.droppedId===id);
const read=(m,peer)=>m.players?.find(p=>p.id===peer.id);
const count=(m,peer)=>read(m,peer)?.utilityCounts?.[weapon];
async function join(play,conf,team){
 const ws=new WebSocket(play.replace('http:','ws:')+'ws'),messages=[];
 const peer={ws,messages,send:m=>ws.send(JSON.stringify(m)),async wait(test,from=0,limit=7000){
  const end=Date.now()+limit;
  let index=from;
  while(Date.now()<end){
   while(index<messages.length){
    const m=messages[index++];
    if(m.type==='error')throw Error(m.code+' '+m.message);
    if(test(m))return m;
   }
   await delay(8,undefined,{signal});
  }
  throw Error('No response to '+test);
 }};
 clients.push(peer);
 ws.on('message',buf=>messages.push(JSON.parse(buf)));
 await once(ws,'open',{signal});
 peer.send({type:'join',name:'Guest '+clients.length,team,room,visibility:'private',mode:'defuse',
   bots:0,mapId,clientBuild:CLIENT_BUILD,mapSignature:conf.mapSignature,physicsSha256:conf.physicsSha256});
 const ok=await peer.wait(m=>m.type==='welcome');
 assert.equal(ok.livePassProtocol,1);
 peer.id=ok.id;
 return peer;
}

try{
 const data=await Promise.race([once(gateway.stdout,'data',{signal}),closed.then(()=>{throw Error('Gateway closed');})]);
 const base=String(data[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
 assert.ok(base);
 const play=base+'perf/play/'+mapId+'/';
 const conf=await (await fetch(play+'private-map.json',{signal,redirect:'error'})).json();
 for(let seat=0;seat<5;seat++)await join(play,conf,'T');
 const opponent=await join(play,conf,'CT');
 const side=clients.slice(0,5);
 const start=await side[0].wait(m=>snapshot(m)&&m.players.length===6&&m.round.phase==='freeze'&&m.players.every(p=>p.grounded));
 const player=peer=>read(start,peer);
 const pair=side.map(p=>({receiver:p,donors:side.filter(q=>q!==p&&gap(player(q),player(p))>1.7)
   .sort((a,b)=>gap(player(p),player(a))-gap(player(p),player(b)))})).filter(row=>row.donors.length>=2&&gap(player(row.donors[0]),player(row.receiver))<5.65)
   .sort((x,y)=>gap(player(x.receiver),player(x.donors[1]))-gap(player(y.receiver),player(y.donors[1])))[0];
 assert.ok(pair,'Need two nearby donors, distances '+JSON.stringify(side.map(p=>side.map(q=>gap(player(p),player(q)).toFixed(1)))));
 const {receiver,donors:[a,b]}=pair;
 const me=player(receiver);
 receiver.send({type:'setUtilityRelay',enabled:true,lifeId:me.lifeId,round:start.round.number});
 await receiver.wait(m=>m.type==='teamGear'&&m.relay);
 for(const peer of [receiver,a,b]){
   peer.send({type:'buy',weapon});
   const bought=await peer.wait(m=>m.type==='purchase');
   assert.equal(bought.money,600);
 }
 async function pass(giver){
   const i=giver.messages.length;
   receiver.send({type:'requestWeapon',weapon});
   await giver.wait(m=>m.weaponRequests?.some(r=>r.playerId===receiver.id&&r.weapon===weapon),i);
   giver.send({type:'donateWeapon',weapon,playerId:receiver.id});
   const packet=await giver.wait(m=>m.type==='teamGear'&&m.droppedId,i);
   assert.equal(packet.money,600);
   return packet.droppedId;
 }
 const first=await pass(a);
 const got=await receiver.wait(m=>receipt(m,first));
 assert.equal(receipt(got,first).playerId,receiver.id);
 assert.equal(count(got,receiver),2);assert.equal(count(got,a),0);
 // Walk the second teammate into reach with client inputs. No teleport,
 // server-side seat override or edited purchase timers.
 let seq=0;
 const begin=await b.wait(m=>snapshot(m)&&m.round.phase==='live');
 let pos=read(begin,b);
 while(gap(me,pos)>3.8&&seq<45){
   const i=b.messages.length;
   b.send({type:'input',bodyId:b.id,lifeId:pos.lifeId,seq:++seq,forward:1,right:0,yaw:Math.atan2(pos.x-me.x,pos.z-me.z),pitch:0});
   pos=read(await b.wait(snapshot,i),b);
 }
 b.send({type:'input',bodyId:b.id,lifeId:pos.lifeId,seq:++seq,forward:0,right:0,yaw:pos.yaw,pitch:0});
 assert.ok(gap(me,pos)<5.6,'Second donor could not walk into range');
 const expired=await receiver.wait(m=>snapshot(m)&&m.round.phase==='live'&&m.time>m.round.buyEndsAt+100,0,42000);
 const spare=await pass(b);
 const resting=await receiver.wait(m=>receipt(m,spare)||item(m,spare)&&item(m,spare).vy==null);
 assert.ok(item(resting,spare),'The extra item was picked up before capacity became available');
 assert.equal(count(resting,receiver),2);assert.equal(count(resting,b),0);
 const selection={bodyId:me.id,lifeId:me.lifeId,slot:4,utilityId:weapon};
 receiver.send({type:'input',...selection,forward:0,right:0,yaw:me.yaw,pitch:0,seq:1});
 receiver.send({type:'dropWeapon',...selection});
 const tossed=await receiver.wait(m=>m.type==='weaponDropped');
 assert.equal(tossed.remaining,1);
 const filled=await receiver.wait(m=>receipt(m,spare));
 assert.equal(receipt(filled,spare).playerId,receiver.id);
 assert.equal(count(filled,receiver),2);
 const last=await receiver.wait(m=>receipt(m,tossed.id)||item(m,tossed.id)&&item(m,tossed.id).vy==null);
 await opponent.wait(m=>snapshot(m)&&m.time>=last.time);
 assert.equal(opponent.messages.some(m=>m.weaponRequests?.length||m.utilityRelay||m.events?.some(e=>e.type==='chat'&&e.channel==='team')),false);
 assert.equal(receiver.messages.some(m=>m.events?.some(e=>e.type==='grenade_thrown')),false);
 assert.equal(last.players.reduce((sum,p)=>sum+p.utilityCounts[weapon],0)+last.droppedWeapons.filter(d=>d.weaponId===weapon).length,3);
 const traces=[first,spare,tossed.id].map(id=>{
   const track=peer=>peer.messages.map(m=>item(m,id)).filter(Boolean);
   const path=track(receiver);
   assert.deepEqual(path,track(opponent));
   assert.ok(path.some(d=>d.vy>0)&&path.some(d=>d.vy<0));
   return path.map(d=>[Math.round((d.age??0)*1000),+Math.hypot(d.x-path[0].x,d.z-path[0].z).toFixed(3),+(d.y-me.y).toFixed(3),d.vy==null?'rest':d.vy>0?'up':'down']);
 });
 console.log(JSON.stringify({mapId,clients:clients.length,volunteers:1,purchases:3,passes:2,received:2,fullThenRecovered:true,
   afterBuy:expired.time>expired.round.buyEndsAt,activeEffects:0,requestLeaked:false,identicalPaths:true,traces}));
}catch(err){
 if(log)console.error(log);
 throw err;
}finally{
 for(const {ws} of clients)ws.terminate();
 if(gateway.connected)gateway.disconnect();
 await closed;
}
