import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {startGameServer} from '../server/index.js';
import {GameRoom} from '../server/game.js';
import {getWeapon,WEAPONS} from '../shared/weapons.js';
import {accuracyForShot} from '../shared/aim.js';
import {advanceChain,chainKick,predictChain,classicAccuracy} from '../shared/classic-feel.js';
import {initPhysics} from '../shared/physics.js';

test('camera predictions converge after acknowledgement and rejected predictions clear',()=>{
  const w=getWeapon('ak47');
  const player={alive:true,chain:1,lastShotTime:5000};
  const previous=advanceChain(w,null,5000);
  const current=advanceChain(w,previous,5100);
  const expected=chainKick(w,current,5120);
  assert.deepEqual(predictChain(w,player,5000,420,[{at:500,weapon:w.id}],520,40),expected);
  assert.deepEqual(predictChain(w,{...player,chain:2,lastShotTime:5100},5100,520,[],520,40),expected);
  assert.equal(predictChain(w,{...player,chain:0},5100,520,[],520).pitch,0);
  assert.equal(predictChain(w,{...player,alive:false},5100,520,[],520).pitch,0);
  assert.equal(advanceChain(w,previous,7000).count,1);
  assert.equal(advanceChain(getWeapon('pistol'),previous,5010).count,1);
  assert.ok(classicAccuracy({spread:.01,inaccuracy:.01,moving:1},expected).total>.02);
});
test('every catalog entry has finite bounded screen response with full recovery',()=>{
  for(const w of Object.values(WEAPONS)){
    let chain;
    for(let frame=0;frame<115;frame++){
      chain=advanceChain(w,chain,frame*60);
      const {pitch,yaw}=chainKick(w,chain,frame*60);
      assert.ok(pitch>=0&&pitch<.2&&Math.abs(yaw)<.07,w.id);
    }
    assert.equal(chainKick(w,chain,9000).pitch,0);
  }
});
test('accepted shots advance once, standard path is unchanged, switching and respawn clear the chain',async()=>{
  await initPhysics([-200,0,-200,200,0,200,200,0,-200,-200,0,-200,-200,0,200,200,0,200]);
  for(const classicFeel of [false,true]){
    let now=30000;
    const room=new GameRoom('SERIES',{mode:'deathmatch',classicFeel,bots:0,clock:()=>now,traceBullet:({origin})=>({end:origin,hits:[]})});
    const p=room.addHuman({},{name:'Fixture',team:'T',primary:'ak47',shotProtocol:1});
    now+=1000;
    const input={yaw:.14,pitch:.12,fire:true,seq:1,zoomLevel:0,chain:990};
    const base=accuracyForShot(getWeapon(p.weapon),p);
    room.fire(p,input);
    room.fire(p,input);
    let shots=room.events.filter(e=>e.type==='shot');
    assert.equal(shots.length,1);
    assert.equal(shots[0].aim.pitch,input.pitch);
    if(!classicFeel)assert.equal(shots[0].accuracy,base.total);
    now+=110;
    room.fire(p,input);
    shots=room.events.filter(e=>e.type==='shot');
    assert.equal(shots.length,2);
    assert.equal(shots[1].aim.pitch>input.pitch,classicFeel);
    assert.equal(room.snapshot().players[0].chain,classicFeel?2:undefined);
    room.selectSlot(p,2);
    assert.equal(p.chain,null);
    room.respawn(p,true);
    assert.equal(p.chain,null);
  }
});
test('only the creator sets the room switch, old clients can play standard rooms', {timeout:20000},async()=>{
  const app=await startGameServer({port:0,host:'127.0.0.1'}),clients=[];
  const join=async settings=>{
    const ws=new WebSocket('ws://127.0.0.1:'+app.port+'/ws');clients.push(ws);
    await once(ws,'open');
    const first=once(ws,'message',{signal:AbortSignal.timeout(4400)});
    ws.send(JSON.stringify({type:'join',bots:0,...settings}));
    return JSON.parse((await first)[0]);
  };
  try{
    assert.equal((await join({classicFeel:'yes'})).code,'BAD_JOIN');
    assert.equal((await join({room:'BASE'})).classicFeel,false);
    assert.equal((await join({room:'BASE',existing:true,classicFeel:true,feelProtocol:1})).classicFeel,false);
    assert.equal((await join({room:'TEST',classicFeel:true,feelProtocol:1})).classicFeel,true);
    assert.equal((await join({room:'TEST',existing:true})).code,'FEEL_VERSION');
    assert.equal((await join({room:'TEST',existing:true,classicFeel:false,feelProtocol:1})).classicFeel,true);
    assert.equal(app.rooms.get('TEST').snapshot().classicFeel,true);
    const updated={classicFeel:true,feelProtocol:1,feelRevision:2};
    assert.equal((await join({...updated,room:'TEST',existing:true})).feelRevision,1);
    const enhanced=await join({...updated,room:'NEW2'});
    assert.equal(enhanced.classicFeel,true);
    assert.equal(enhanced.feelRevision,2);
    assert.equal((await join({room:'NEW2',existing:true,feelProtocol:1})).code,'FEEL_VERSION');
    const peer=await join({...updated,room:'NEW2',existing:true,classicFeel:false});
    assert.equal(peer.feelRevision,2);
    assert.equal(peer.classicFeel,true);
    assert.equal((await join({room:'NORM',feelProtocol:1,feelRevision:2})).classicFeel,false);
  }finally{
    for(const ws of clients)ws.terminate();
    await app.close();
  }
});

test('enhanced response stays animated after the old count cap and recovers progressively',()=>{
 const w=Object.values(WEAPONS).find(w=>w.automatic&&w.magazine>=80);
 assert.ok(w);
 let enhanced,old;
 const long=new Set(),legacy=new Set();
 for(let i=0;i<120;i++){
  const now=i*75;
  enhanced=advanceChain(w,enhanced,now,2);old=advanceChain(w,old,now,1);
  if(i>60){
   long.add(chainKick(w,enhanced,now).yaw);
   legacy.add(chainKick(w,old,now).yaw);
  }
 }
 assert.ok(long.size>=24);
 assert.equal(legacy.size,1);
 const quick=advanceChain(w,enhanced,enhanced.at+100,2);
 const partial=advanceChain(w,enhanced,enhanced.at+340,2);
 assert.ok(partial.count>1&&partial.count<quick.count);
 assert.equal(advanceChain(w,enhanced,enhanced.at+1000,2).count,1);
 assert.equal(chainKick(w,enhanced,enhanced.at+1000).heat,0);
});

test('enhanced camera is deterministic for every catalog entry, frame rate and acknowledged prefix',()=>{
 for(const w of Object.values(WEAPONS)){
  if(w.slot>2)continue;
  let state;
  for(let i=0;i<60;i++)state=advanceChain(w,state,i*80,2);
  const player={alive:true,lastShotTime:state.at,chain:state.count};
  for(const elapsed of [0,16,55,122,309,601]){
   const view=predictChain(w,player,state.at,900,[],900+elapsed,0,2);
   assert.deepEqual(view,chainKick(w,state,state.at+elapsed),w.id);
   if(!elapsed)assert.notDeepEqual(view,chainKick(w,{...state,revision:1},state.at));
  }
 }
});
