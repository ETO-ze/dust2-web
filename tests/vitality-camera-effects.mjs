import test from 'node:test';
import assert from 'node:assert/strict';
import {captureBotCamera,rasterCamera} from '../server/bot-camera.js';
import {inferBotFrame,recognizeOpponents} from '../server/bot-yolo-vision.js';
import {followBotView,angleDifference,BOT_AIM} from '../server/bot-aim.js';
import {flashOpacity,smokeRadius,ignitionDelay} from '../shared/utility-envelope.js';
import {GrenadeSimulation} from '../server/grenades.js';
import {nearbyDemoThrows,demoWatchPoint} from '../server/demo-plays.js';
import plays from '../server/data/vitality-plays.json' with {type:'json'};
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {snapshotForSide} from '../server/snapshot-view.js';

const observer={id:'o',team:'T',alive:true,bot:true,x:0,y:0,z:0,yaw:0,pitch:0,lifeId:4,weapon:'ak47'};
const target={...observer,id:'q',team:'CT',z:-12};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('lineup predictions remain in the server while ordinary throw events reach both sides',()=>{
  const snapshot={players:[],events:[{type:'bot_utility_validated',predicted:{x:2,y:1,z:3}},{type:'grenade_thrown'}]};
  for(const side of ['CT','T'])assert.deepEqual(snapshotForSide(snapshot,side).events,[{type:'grenade_thrown'}]);
});
test('shipped YOLO detects simulated rivals at eight ranges and ignores empty, covered and rear views',async()=>{
  const room={visibleToBot:()=>true};
  for(const d of [2,4,8,12,18,25,35,50]){
    const f=captureBotCamera(room,observer,[{...target,z:-d}],{fovea:true});
    const found=(await Promise.all([f,f.fovea].filter(Boolean).map(inferBotFrame))).flat();
    assert.ok(found.some(b=>b.team==='CT'),String(d));assert.ok(found.every(b=>b.team==='CT'));
  }
  for(const f of [rasterCamera([]),captureBotCamera({visibleToBot:()=>false},observer,[target]),captureBotCamera(room,observer,[{...target,z:12}])]){
    assert.deepEqual(await inferBotFrame(f),[]);
  }
});
test('only recently observed living opponents can be acquired by an unpossessed bot',async()=>{
  let now=300,clear=true;const p={...observer},q={...target};
  const room={clock:()=>now,visibleToBot:()=>clear,gridVision:true,round:{number:1},players:new Map([[p.id,p],[q.id,q]])};
  await inferBotFrame(rasterCamera([]));
  assert.deepEqual(recognizeOpponents(room,p,[q]),[]);
  for(let i=0;i<50&&!room.botVisionStats?.frames;i++)await pause(8);
  assert.deepEqual(recognizeOpponents(room,p,[q]),[q]);
  q.lifeId++;assert.deepEqual(recognizeOpponents(room,p,[q]),[]);
  p.flashBlindUntil=now+100;assert.deepEqual(recognizeOpponents(room,p,[q]),[]);
  p.flashBlindUntil=0;p.controllerId='human';assert.deepEqual(recognizeOpponents(room,p,[q]),[]);
  p.controllerId=null;clear=false;assert.deepEqual(recognizeOpponents(room,p,[]),[]);
  now+=900;assert.deepEqual(recognizeOpponents(room,p,[q]),[]);
});
test('ordinary aim changes velocity gradually and reaches a heading across the wrap boundary',()=>{
  const p={...observer,yaw:2.9};let previous=0;
  for(let i=0;i<100;i++){
    const a=followBotView(p,{yaw:-2.3,pitch:.15},1/30),speed=angleDifference(a.yaw,p.yaw)*30;
    assert.ok(Math.abs(speed)<=BOT_AIM.maxYawSpeed+1e-6);assert.ok(Math.abs(speed-previous)<=16/30+.001);
    previous=speed;Object.assign(p,a);
  }
  assert.ok(Math.abs(angleDifference(-2.3,p.yaw))<.001);
});
test('locally calibrated data has both point and source provenance on every map and refuses changed collision',()=>{
  for(const {id} of PERFORMANCE_MAPS){
    const m=plays.maps[id];assert.ok(m?.lineups.length>0&&m.watches.length>0,id);
    for(const l of m.lineups){assert.ok(l.error<=2.5&&l.tick>0&&m.sources[l.game]?.sha256.length===64);}
    const l=m.lineups[0],p={...observer,...l.stand,team:l.team,inventory:{[l.weapon]:{ammo:1}}},now=100000;
    const room={privateMap:{mapId:id,mapSignature:m.signature},clock:()=>now,round:{liveStartedAt:now-l.seconds*1000}};
    assert.ok(nearbyDemoThrows(room,p,l.site,.2).includes(l));room.privateMap.mapSignature='changed';assert.deepEqual(nearbyDemoThrows(room,p,l.site,.2),[]);
    const w=m.watches[0],actor={...p,...w.stand,team:w.team};
    room.privateMap.mapSignature=m.signature;room.visibleToBot=()=>true;
    assert.ok(demoWatchPoint(room,actor,Math.atan2(actor.x-w.target.x,actor.z-w.target.z)));
    room.visibleToBot=()=>false;assert.equal(demoWatchPoint(room,actor,actor.yaw),null);
  }
});
test('flash reaches full white for a front hit, a weak hit peaks lower, smoke and flame follow their shared envelope',()=>{
  assert.equal(flashOpacity(.65,2.8,3),1);assert.ok(flashOpacity(.18,1,1)<.4);assert.equal(flashOpacity(1,0,4),0);
  assert.ok(flashOpacity(.8,.18,3)<flashOpacity(.8,1,3));
  const world=new GrenadeSimulation({clock:()=>0});assert.equal(smokeRadius(4.5,1,10),4.5);
  assert.ok(world.smokeRadius({createdAt:0,expiresAt:18000,radius:4.5},10)<2);assert.ok(smokeRadius(4.5,17.9,.1)<.2);
  assert.equal(ignitionDelay({x:0,z:0},{x:.1,z:0}),0);assert.ok(ignitionDelay({x:0,z:0},{x:3,z:0})>.5);
});
