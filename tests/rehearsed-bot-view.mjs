import assert from 'node:assert/strict';
import test from 'node:test';
import {approachWatch,shotFacesVisiblePoint} from '../server/bot-approaches.js';
import {lookAt} from '../server/bot-perception.js';
import {eyePosition} from '../shared/aim.js';

test('an NPC can follow a visible navigation opening and loses it when sight is blocked',()=>{
  const p={x:0,y:0,z:0,team:'T',seat:1},entrance={x:0,y:0,z:-9};
  let clear=true;
  const room={privateMap:{mapId:'fixture'},clock:()=>2400,visibleToBot:()=>clear,
    get players(){throw new Error('No live enemy data allowed for navigation pre-aim');}};
  const s={index:0,path:[p,entrance]};
  const mark=approachWatch(room,p,s,0);
  assert.deepEqual(mark,{...entrance,y:1.48});
  clear=false;
  assert.equal(approachWatch(room,p,s,0,entrance),null);
});

test('bot trigger accounts for both pitch and yaw on the actual visible point',()=>{
  const p={x:0,y:0,z:0},eye=eyePosition(p);
  const point={x:0,y:eye.y,z:-22},target=lookAt(eye,point);
  assert.equal(shotFacesVisiblePoint(p,target,point,false),true);
  assert.equal(shotFacesVisiblePoint(p,{...target,yaw:target.yaw+.045},point,false),false);
  assert.equal(shotFacesVisiblePoint(p,{...target,pitch:target.pitch+.045},point,false),false);
  const edge={...target,yaw:target.yaw+.013};
  assert.equal(shotFacesVisiblePoint(p,edge,point,false),true);
  assert.equal(shotFacesVisiblePoint(p,edge,point,true),false);
});
