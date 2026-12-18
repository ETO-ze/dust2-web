/** Local test peer for RoomGatewayTest. This never contacts a public server. */
import {WebSocket} from 'ws';
import {once} from 'node:events';
import {strict as assert} from 'node:assert';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {FEEL_REVISION} from '../shared/classic-feel.js';

const port=Number(process.argv[2]||33446);
assert.ok(Number.isInteger(port)&&port>=1024&&port<=65535);
const base='http://127.0.0.1:'+port+'/perf/play/';
const signal=AbortSignal.timeout(45000);
const clients=[];
const finish=()=>{for(const c of clients)c.close();};
for(const name of ['SIGINT','SIGTERM','disconnect'])process.once(name,finish);
const metrics={joins:0,up:0,down:0,spent:0,throws:0,settled:false,leaked:false};
const samples=new Set();
try{
 for(const [room,mode,map] of [['DUSK72','deathmatch','de_dust2'],['PASS72','defuse','de_mirage']]){
   const url=base+map+'/';
   const conf=await (await fetch(url+'private-map.json',{signal,redirect:'error'})).json();
   const ws=new WebSocket(url.replace('http:','ws:')+'ws');
   clients.push(ws);
   await once(ws,'open',{signal});
   const hello=once(ws,'message',{signal});
   ws.send(JSON.stringify({type:'join',mapId:conf.mapId,mapSignature:conf.mapSignature,physicsSha256:conf.physicsSha256,
     visibility:'private',bots:0,mode,clientBuild:CLIENT_BUILD,feelProtocol:1,feelRevision:FEEL_REVISION,cosmeticProtocol:2,
     room,classicFeel:true,name:'Studio Peer',team:'T',primary:'ak47',skins:{ak47:'ak47-finish-44',knife:'bayonet-finish-5'},
     gloves:{T:'glove-10048',CT:'glove-10066'},agents:{T:'t-enforcer'},musicKit:'pirapus_01'}));
   const welcome=JSON.parse((await hello)[0]);
   assert.equal(welcome.type,'welcome',welcome.message);
   assert.equal(welcome.relayProtocol,1);assert.equal(welcome.livePassProtocol,1);
   console.log(room,welcome.type,welcome.classicFeel,welcome.feelRevision);
   let prev,hasGuest=false;
   ws.on('message',msg=>{
     const data=JSON.parse(msg);
     if(data.type!=='snapshot')return;
     const peer=data.players.find(p=>p.id!==welcome.id&&!p.bot);
     const count=peer?.utilityCounts?.flashbang||0;
     const state=JSON.stringify(data.players.map(p=>[p.team,p.gloveId,p.agentId,p.alive,p.utilityCounts?.flashbang||0]));
     if(prev!==state){
       console.log(room,state,data.round.phase);
       if(peer&&!hasGuest&&mode==='deathmatch')metrics.joins++;
       hasGuest=!!peer;
       prev=state;
     }
     if(mode!=='defuse'||!peer)return;
     if(data.utilityRelay||data.weaponRequests?.length)metrics.leaked=true;
     if(count)metrics.spent=Math.max(metrics.spent,count);
     for(const e of data.events||[])if(e.type==='grenade_thrown')metrics.throws++;
     for(const f of data.droppedWeapons||[]){
       if(f.weaponId!=='flashbang')continue;
       samples.add(f.id);
       if(!Number.isFinite(f.vy)){
         if(!metrics.settled){
           metrics.settled=true;
           console.log('Settled',JSON.stringify({...metrics,id:f.id,x:f.x,y:f.y,z:f.z}));
         }
         continue;
       }
       if(f.vy>0)metrics.up++;
       if(f.vy<0)metrics.down++;
       if(samples.size===1&&metrics.up>0&&metrics.down===3&&!count){
         const result={...metrics,dropped:samples.size};
         console.log('PC observed the mobile arc',JSON.stringify(result));
       }
     }
   });
 }
 console.log('QA rooms ready');
 await Promise.all(clients.map(ws=>once(ws,'close')));
 console.log('Final receipt',JSON.stringify({...metrics,dropped:samples.size}));
 assert.ok(metrics.joins>=2&&metrics.up>0&&metrics.down>0&&metrics.spent===1&&metrics.settled);
 assert.equal(metrics.leaked,false);assert.equal(metrics.throws,0);assert.equal(samples.size,1);
}finally{finish();}
