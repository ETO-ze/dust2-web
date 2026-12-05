import test from 'node:test';
import assert from 'node:assert/strict';
import {createRadarView,radarFloor,bombRadarMarker} from '../client/radar-view.js';
import {updateBombSpotting,isBombSpotted} from '../server/bomb-radar.js';
import {snapshotForSide} from '../server/snapshot-view.js';

test('all four camera headings project forward to twelve o’clock; texture pixels and markers coincide',()=>{
  const focus={x:24,y:0,z:-9},overview={scale:5,pos_x:-2314,pos_y:3100,size:1024},units=.0254;
  for(const yaw of [0,Math.PI/2,Math.PI,Math.PI*1.5,Math.PI-.001,-Math.PI+.001]){
    const view=createRadarView({focus,yaw,width:260,height:260,overview,units});
    const world={x:focus.x-Math.sin(yaw)*10,z:focus.z-Math.cos(yaw)*10},marker=view.point(world);
    assert(Math.abs(marker.x-130)<1e-7);assert(marker.y<130);
    let transform,draw;
    view.background({save(){},restore(){},translate(){},rotate(a){transform=a;},drawImage(...args){draw=args;}},{});
    const u=(world.x/units-overview.pos_x)/overview.scale/1024;
    const v=(overview.pos_y+world.z/units)/overview.scale/1024;
    const x=draw[1]+u*draw[3],y=draw[2]+v*draw[4];
    assert(Math.abs(marker.x-(130+x*Math.cos(transform)-y*Math.sin(transform)))<1e-7);
    assert(Math.abs(marker.y-(130+x*Math.sin(transform)+y*Math.cos(transform)))<1e-7);
    const far=view.edge({x:world.x*400,z:world.z*400});assert(far.atEdge);assert(Math.abs(Math.hypot(far.x-130,far.y-130)-114)<1e-7);
  }
});

test('original altitude boundaries pick the two Nuke floors and the correct shared boundary',()=>{
  const ov={verticalsections:{lower:{AltitudeMax:'-495'}}};
  assert.equal(radarFloor(ov,-19.47),'lower');assert.equal(radarFloor(ov,-10.33),'default');
  assert.equal(radarFloor(ov,-495*.0254),'default');assert.equal(radarFloor({},-25),'default');
});

test('team sharing and round transitions govern stationary C4, including smoked, flashed or turned defenders',()=>{
  const ct={team:'CT',alive:true,x:0,y:0,z:0,yaw:0,pitch:0,weapon:'ak47'};
  const b={state:'dropped',x:0,y:0,z:-8};
  let visible=false;
  const room={bomb:b,players:new Map([['one',ct]]),visibleToBot:()=>visible};
  updateBombSpotting(room,100);assert.equal(isBombSpotted(room),false);
  visible=true;ct.yaw=Math.PI;updateBombSpotting(room,300);assert.equal(isBombSpotted(room),false);
  ct.yaw=0;ct.flashBlindUntil=600;updateBombSpotting(room,500);assert.equal(isBombSpotted(room),false);
  updateBombSpotting(room,700);assert.equal(isBombSpotted(room),true);
  const raw={ctSpottedBomb:true,players:[],bomb:b,mode:'defuse'};
  const spotted=snapshotForSide(raw,'CT');
  assert.equal(bombRadarMarker(spotted,ct).kind,'dropped');assert.equal(spotted.ctSpottedBomb,undefined);
  assert.equal(bombRadarMarker({...spotted,bombSpotted:false},ct),null);
  assert.equal(bombRadarMarker(spotted,{team:'T'}).kind,'dropped');
  b.state='carried';updateBombSpotting(room,900);assert.equal(isBombSpotted(room),false);
  b.carrierId='mate';const mate={id:'mate',alive:true,team:'T',x:1,z:2};
  assert.deepEqual(bombRadarMarker({...raw,players:[mate]},{team:'T'}),{kind:'carried',point:mate});
  assert.equal(bombRadarMarker({...raw,players:[mate]},ct),null);
  b.state='planted';assert.equal(bombRadarMarker({...raw,bombSpotted:false},ct,{bombCamera:true}).kind,'planted');
  for(const state of ['none','defused','exploded'])assert.equal(bombRadarMarker({...raw,bomb:{state}},{team:'T'}),null);
});
