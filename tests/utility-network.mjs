import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {startGameServer} from '../server/index.js';
import {MAP} from '../shared/map-data.js';

async function seat(app,team,clients){
 const socket=new WebSocket(`ws://127.0.0.1:${app.port}/ws`),messages=[];
 clients.push(socket);
 socket.on('message',raw=>messages.push(JSON.parse(raw)));
 await once(socket,'open');
 const send=packet=>socket.send(JSON.stringify(packet));
 async function wait(match,from=0){
  const end=Date.now()+5500;
  while(Date.now()<end){
   const found=messages.slice(from).find(match);
   if(found)return found;
   await delay(15);
  }
  assert.fail('No room packet for '+match+' errors '+JSON.stringify(messages.filter(m=>m.type==='error')));
 }
 send({type:'join',name:'Relay '+clients.length,mode:'defuse',bots:0,room:'PASSQA',team});
 const {id}=await wait(m=>m.type==='welcome');
 return {id,messages,send,wait};
}

test('web and handheld peers see identical inert arcs, an actual catch and one debit across the socket boundary',{timeout:25000},async t=>{
 const app=await startGameServer({port:0,host:'127.0.0.1'}),clients=[];
 t.after(async()=>{for(const socket of clients)socket.terminate();await app.close();});
 const donor=await seat(app,'T',clients),mate=await seat(app,'T',clients),other=await seat(app,'CT',clients);
 const room=app.rooms.get('PASSQA'),a=room.players.get(donor.id),b=room.players.get(mate.id);
 Object.assign(room.round,{phase:'freeze',phaseEndsAt:Date.now()+18000,buyEndsAt:Date.now()+22000});
 Object.assign(a,MAP.spawns.T[0],{money:6000});
 Object.assign(b,MAP.spawns.T[0],{x:a.x+3,money:100});
 donor.send({type:'buy',weapon:'flashbang'});
 assert.equal((await donor.wait(m=>m.type==='purchase')).money,5800);
 mate.send({type:'requestWeapon',weapon:'flashbang'});
 await donor.wait(m=>m.weaponRequests?.some(r=>r.playerId===b.id));
 donor.send({type:'donateWeapon',playerId:b.id,weapon:'flashbang'});
 const sent=await donor.wait(m=>m.type==='teamGear'&&m.droppedId);
 const frame=m=>m.droppedWeapons?.find(d=>d.id===sent.droppedId);
 const got=await mate.wait(m=>m.events?.some(e=>e.type==='weapon_picked_up'&&e.droppedId===sent.droppedId));
 await donor.wait(m=>m.time>=got.time);
 const before=donor.messages.filter(frame),after=mate.messages.filter(frame);
 assert.ok(before.length>=3);
 assert.deepEqual(before.map(frame),after.map(frame));
 assert.ok(before.some(m=>frame(m).vy>0)&&before.some(m=>frame(m).vy<0));
 assert.equal(got.players.find(q=>q.id===b.id).utilityCounts.flashbang,1);
 assert.equal(got.players.find(q=>q.id===a.id).utilityCounts.flashbang,0);
 assert.equal(a.money,5800);assert.equal(b.money,100);
 assert.ok(!other.messages.some(m=>m.weaponRequests?.some(r=>r.playerId===b.id)));
 assert.ok(!mate.messages.some(m=>m.events?.some(e=>e.type==='grenade_thrown')));
 const prior=mate.messages.length;
 mate.send({type:'input',bodyId:b.id,lifeId:b.lifeId,seq:1,forward:0,right:0,yaw:0,pitch:0,slot:4,utilityId:'flashbang'});
 mate.send({type:'dropWeapon',bodyId:b.id,lifeId:b.lifeId,slot:4,utilityId:'flashbang'});
 const dropped=await mate.wait(m=>m.type==='weaponDropped',prior);
 assert.equal(dropped.weaponId,'flashbang');assert.equal(dropped.remaining,0);
 await donor.wait(m=>m.droppedWeapons?.some(d=>d.id===dropped.id));
 assert.ok(b.inventory.pistol);assert.ok(!b.inventory.flashbang);
 assert.equal(room.grenades.projectiles.length,0);
});

test('only one volunteer per side, joining and cancelling stay private over WebSocket',{timeout:18000},async t=>{
 const app=await startGameServer({port:0,host:'127.0.0.1'}),clients=[];
 t.after(async()=>{for(const socket of clients)socket.terminate();await app.close();});
 const a=await seat(app,'T',clients),b=await seat(app,'T',clients),enemy=await seat(app,'CT',clients);
 const room=app.rooms.get('PASSQA');
 const me=room.players.get(a.id),mate=room.players.get(b.id);
 Object.assign(room.round,{phase:'freeze',phaseEndsAt:Date.now()+17000,buyEndsAt:Date.now()+21000});
 Object.assign(me,MAP.spawns.T[0]);Object.assign(mate,MAP.spawns.T[1]);
 const role=(p,enabled=true)=>({type:'setUtilityRelay',enabled,lifeId:p.lifeId,round:room.round.number});
 const welcome=a.messages.find(m=>m.type==='welcome');
 assert.equal(welcome.relayProtocol,1);
 a.send(role(me));
 await a.wait(m=>m.type==='teamGear'&&m.relay===true);
 const frame=await b.wait(m=>m.utilityRelay?.playerId===a.id);
 assert.equal(frame.relayBySide,undefined);
 b.send(role(mate));
 await b.wait(m=>m.type==='error'&&m.code==='TEAM_GEAR_REJECTED');
 const at=b.messages.length;
 a.send(role(me,false));
 await a.wait(m=>m.type==='teamGear'&&m.relay===false);
 await b.wait(m=>m.type==='snapshot'&&!m.utilityRelay,at);
 assert.ok(!enemy.messages.some(m=>m.relayBySide||m.utilityRelay||m.events?.some(e=>e.type==='chat'&&e.playerId===a.id)));
 const mark=a.messages.length;
 a.send({...role(me),round:room.round.number-1});
 await a.wait(m=>m.code==='TEAM_GEAR_REJECTED',mark);
});
