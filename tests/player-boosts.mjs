import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {BoxGeometry} from 'three';
import {initPhysics,createPlayerState,stepPlayer,STAND_HEIGHT,CROUCH_HEIGHT} from '../shared/physics.js';
import {startGameServer} from '../server/index.js';

const floor=[-15,0,-15,15,0,15,15,0,-15,-15,0,-15,-15,0,15,15,0,15];
const actor=(id,x=0,y=.001)=>({...createPlayerState({x,y}),id,alive:true,grounded:true});
function stack(reverse=false){
  const base=actor('base'),rider=actor('rider',.9);
  const tick=(low,high)=>{
    const steps=[[base,low],[rider,high]];
    for(const [p,input] of reverse?steps.reverse():steps)stepPlayer(p,input,1/60,[base,rider]);
  };
  for(let i=0;i<80;i++)tick({crouch:true},{jump:i===0,right:i>5&&i<16?-1:0});
  assert.equal(rider.supportId,base.id);
  assert.ok(Math.abs(rider.y-base.y-CROUCH_HEIGHT)<.01);
  return {base,rider,tick};
}
test('both tick orders support a jump onto a crouched partner, stand boost, escape and death',()=>{
  for(const reverse of [true,false]){
    initPhysics(floor);
    const {base,rider,tick}=stack(reverse);
    for(let i=0;i<10;i++)tick({},{});
    assert.ok(Math.abs(rider.y-base.y-STAND_HEIGHT)<.01);
    tick({},{jump:true});assert.ok(rider.vy>6);assert.equal(rider.supportId,null);
    for(let i=0;i<100;i++)tick({},{});
    assert.equal(rider.supportId,base.id);
    base.alive=false;
    for(let i=0;i<90;i++)stepPlayer(rider,{},1/60,[base]);
    assert.ok(rider.y<.005);assert.equal(rider.supportId,null);
  }
});
test('lateral contact and a low ceiling prevent walking through or raising another character into geometry',()=>{
  initPhysics(floor);
  const a=actor('a',-.9),b=actor('b');
  for(let i=0;i<90;i++)stepPlayer(a,{right:1},1/60,[a,b]);
  assert.ok(a.x<=-.599);
  const {base,rider,tick}=stack();
  const roof=new BoxGeometry(8,.25,8).toNonIndexed();roof.translate(0,3.12,0);
  initPhysics([...floor,...roof.attributes.position.array]);roof.dispose();
  for(let i=0;i<20;i++)tick({},{});
  assert.equal(base.crouch,true);assert.equal(rider.supportId,base.id);
  for(let i=0;i<70;i++)tick({crouch:true},{right:1});
  assert.equal(rider.supportId,null);assert.ok(rider.y<.01);
});
test('two WebSocket peers see the same authoritative rider and release after disconnect',{timeout:12000},async t=>{
  const app=await startGameServer({port:0,host:'127.0.0.1'}),peers=[];
  t.after(async()=>{for(const peer of peers)peer.ws.terminate();await app.close();});
  async function connect(team){
    const ws=new WebSocket('ws://127.0.0.1:'+app.port+'/ws'),messages=[];
    ws.on('message',data=>messages.push(JSON.parse(data)));await once(ws,'open');
    const peer={ws,messages,async get(predicate){
      for(let i=0;i<300;i++){const j=messages.findIndex(predicate);if(j>=0)return messages.splice(j,1)[0];await wait(10);}
      throw Error('Missing authoritative boost snapshot');
    }};peers.push(peer);
    ws.send(JSON.stringify({type:'join',team,name:team,room:'BOOSTQA',mode:'deathmatch',bots:0}));
    peer.id=(await peer.get(m=>m.type==='welcome')).id;return peer;
  }
  const base=await connect('T'),rider=await connect('CT'),room=app.rooms.get('BOOSTQA');
  initPhysics(floor);
  Object.assign(room.players.get(base.id),actor(base.id));
  Object.assign(room.players.get(rider.id),actor(rider.id,.04,STAND_HEIGHT+.025),{grounded:false});
  for(const peer of peers){
    const snap=await peer.get(m=>m.type==='snapshot'&&m.players.some(p=>p.id===rider.id&&p.supportId===base.id));
    assert.ok(Math.abs(snap.players.find(p=>p.id===rider.id).y-STAND_HEIGHT)<.013);
  }
  base.ws.close();
  await rider.get(m=>m.type==='snapshot'&&!m.players.some(p=>p.id===base.id)&&m.players.some(p=>p.id===rider.id&&p.y<.02&&!p.supportId));
});
