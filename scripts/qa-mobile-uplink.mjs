/** Partner for the opt-in Android public-room test. This client uses loopback.
 * The debug Android app joins via the public domain twice, without adb reverse. */
import { WebSocket } from 'ws';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { CLIENT_BUILD } from '../shared/online-build.js';
import { FEEL_REVISION } from '../shared/classic-feel.js';
const port=Number(process.argv[2]);
assert(Number.isInteger(port)&&port>=1024&&port<=65535);
const base='http://127.0.0.1:'+port+'/perf/play/de_dust2/';
const config=await (await fetch(base+'private-map.json',{signal:AbortSignal.timeout(38000),redirect:'error'})).json();
const socket=new WebSocket(base.replace('http:','ws:')+'ws');
const ownerGlove='glove-10048';
const first=AbortSignal.timeout(45000);
const deadline=setTimeout(()=>socket.terminate(),20*60*1000);
let runs=0, together=0, maxPair=0, phase=false, observed=0;
try {
 await once(socket,'open',{signal:first});
 const hello=once(socket,'message',{signal:first});
 socket.send(JSON.stringify({
  type:'join',room:'DUSK72',mapId:config.mapId,mapSignature:config.mapSignature,physicsSha256:config.physicsSha256,
  visibility:'private',bots:0,mode:'deathmatch',clientBuild:CLIENT_BUILD,feelProtocol:1,feelRevision:FEEL_REVISION,
  cosmeticProtocol:2,team:'T',name:'Computer',primary:'ak47',skins:{ak47:'ak47-finish-44',knife:'bayonet-finish-5'},
  gloves:{T:ownerGlove},agents:{T:'t-enforcer'}
 }));
 const owner=JSON.parse((await hello)[0]);
 assert.equal(owner.type,'welcome');assert.equal(owner.room,'DUSK72');
 console.log('PC owner ready',new Date().toISOString());
 socket.on('message',bytes=>{
   const info=JSON.parse(bytes);
   if(info.type!=='snapshot')return;
   const peer=info.players.find(p=>p.id!==owner.id&&!p.bot);
   const pc=info.players.find(p=>p.id===owner.id);
   if(!peer||!pc){
     if(phase){
       console.log('Guest left',runs,together,new Date().toISOString());
       if(observed>=2)socket.close();
     }
     phase=false;together=0;return;
   }
   assert.equal(pc.gloveId,ownerGlove);
   if(!phase){
     runs++;phase=true;
     console.log('PC and mobile in one room',runs,new Date().toISOString(),pc.gloveId,peer.gloveId);
   }
   maxPair=Math.max(++together,maxPair);
   if(together===12){observed++;console.log('Shared snapshots',runs,together);}
   if(runs>=2&&together>=50)socket.close();
 });
 await once(socket,'close');
 assert(observed>=2 && maxPair>=12,'Need a genuine cold + warm pair');
 console.log(JSON.stringify({runs,maxPair,room:owner.room,verified:true}));
} finally { clearTimeout(deadline);socket.terminate(); }
