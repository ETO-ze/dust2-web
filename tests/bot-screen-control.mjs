import test from 'node:test';
import assert from 'node:assert/strict';
import {getWeapon,weaponSpeedScale} from '../shared/weapons.js';
import {botSkill} from '../shared/bot-difficulty.js';
import {advanceChain} from '../shared/classic-feel.js';
import {focusVisible,botCameraGoal,stopInput,effectiveView} from '../server/bot-screen-control.js';
import {confirmReplayShot} from '../server/replay-policy.js';

const p={id:'bot',x:0,y:0,z:0,yaw:0,lifeId:2,weapon:'ak47',grounded:true,vx:2,vz:-1};
const a={id:'a',x:0,y:0,z:-9,lifeId:1},b={...a,x:2,id:'b'};
const skill=botSkill('normal'),weapon=getWeapon(p.weapon),r=()=>.5;
function track(others=[b]){
  const s={};
  focusVisible(s,p,[a,...others],100,skill,weapon,r);
  assert.equal(s.confirmedTarget,a.id);
  focusVisible(s,p,[a,...others],720,skill,weapon,r);
  s.burst={weapon:weapon.id,target:a.id,left:3,pause:400};
  confirmReplayShot(s,weapon,730);
  return s;
}
test('a recent second visible avatar preserves the accepted sequence, never skips a fresh turn',()=>{
  const state=track();
  const decision=focusVisible(state,p,[b],875,skill,weapon,r);
  assert(decision.transfer);
  assert(state.reactionAt>875&&state.reactionAt<875+skill.reactionMinMs);
  assert.equal(state.burst.left,2);
  assert.equal(state.burst.target,b.id);
  assert.equal(state.alignedFor,0);
  assert.equal(state.viewTrack,null);
});
test('new, obscured, far-off and respawned actors do not get a transfer discount',()=>{
  for(const [state,next,time] of [[track([]),b,875],[track(),{...b,lifeId:2},875],[track(),{...b,x:15},875],[track(),b,1500]]){
    assert(!focusVisible(state,p,[next],time,skill,weapon,r).transfer);
    assert(state.reactionAt>=time+skill.reactionMinMs);
  }
  const state=track();
  focusVisible(state,p,[],755,skill,weapon,r);
  assert(!focusVisible(state,p,[b],875,skill,weapon,r).transfer);
});
test('braking is a normal input, and no command overrides a ladder, a jump, an objective or another direction',()=>{
  const copy={...p},input={yaw:.73};
  assert.equal(stopInput(copy,input),true);
  assert.deepEqual(copy,p);
  const speed=6*weaponSpeedScale(p.weapon,0),s=Math.sin(input.yaw),c=Math.cos(input.yaw);
  const x=p.vx*.6+speed*.4*(-s*input.forward+c*input.right);
  const z=p.vz*.6+speed*.4*(-c*input.forward-s*input.right);
  assert(Math.hypot(x,z)<.002);
  for(const extra of [{jump:true},{interact:true},{right:1}])assert(!stopInput(copy,{...extra,yaw:0}));
  assert(!stopInput({...p,ladderId:4},{yaw:0}));
  assert(!stopInput({...p,grounded:false},{yaw:0}));
});
test('classic camera tracking is partial and previewed using the same room curve',()=>{
  let chain;
  for(let i=0;i<6;i++)chain=advanceChain(weapon,chain,100+i*100);
  const bot={...p,chain};
  const goal={yaw:.3,pitch:.1};
  const untouched=botCameraGoal(goal,weapon,bot,skill,640,false);
  assert.equal(untouched,goal);
  const tracked=botCameraGoal(goal,weapon,bot,skill,640,true);
  const effective=effectiveView(tracked,weapon,bot,640,true);
  assert(tracked.pitch<goal.pitch&&effective.pitch>goal.pitch);
  assert(Math.abs(effective.pitch-goal.pitch)<Math.abs(goal.pitch-tracked.pitch));
  assert.equal(effectiveView(goal,weapon,bot,640,false),goal);
});
