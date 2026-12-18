import test from 'node:test';
import assert from 'node:assert/strict';
import {canSurvey,surveyFrame,effectFits,gestures} from '../server/utility-survey.js';

const world={clearSight:()=>true};
const p={x:0,y:0,z:0,vx:4,vz:1,vy:0,grounded:true};
const ordinary={forward:.84,right:.3};
const make=()=>({target:{x:8,y:0,z:0},weapon:'flashbang',candidate:0});
test('only an unobstructed, normal in-game stride can run a speculative effect',()=>{
  assert.equal(canSurvey(p,ordinary),true);
  for(const key of ['jump','interact','reload','crouch'])
    assert.equal(canSurvey(p,{...ordinary,[key]:true}),false);
  for(const extra of [{grounded:false},{ladderId:'a'},{supportId:0}])
    assert.equal(canSurvey({...p,...extra},ordinary),false);
  assert.equal(canSurvey(p,{forward:0,right:0}),false);
});
test('screening uses a private simulation, slices the work, and cannot authorize an actual release',()=>{
  let count=0;
  const u=make();
  const create=(_world,pose)=>{
    assert.equal(pose.vx,0);assert.equal(p.vx,4);
    return {step(n){assert.equal(n,9);return ++count===2?{point:u.target,kind:'flash'}:null;}};
  };
  assert.equal(surveyFrame(world,p,u,null,9,create),'pending');
  assert.equal(surveyFrame(world,{...p,x:.4},u,null,9,create),'possible');
  assert.equal(u.survey,null);assert.equal(u.result,undefined);
  assert.equal(effectFits({clearSight:()=>false},{point:u.target,kind:'flash'},u,null),false);
  assert.equal(effectFits(world,{kind:'failed'},u,null),false);
});
test('a changed floor or a full cycle of failed probes abandons the suggestion',()=>{
  const u=make();
  const pending=()=>({step:()=>null});
  assert.equal(surveyFrame(world,p,u,null,2,pending),'pending');
  assert.equal(surveyFrame(world,{...p,y:1},u,null,2,pending),'reject');
  const rejected=()=>({step:()=>({kind:'failed'})});
  const bad=make();
  for(let i=0;i<gestures.length;i++)
    assert.equal(surveyFrame(world,p,bad,null,2,rejected),i===gestures.length-1?'reject':'pending');
});


test('a confirmed candidate can turn the camera during approach without granting fire, a slot or any movement',async()=>{
 const {prepareUtilityView}=await import('../server/utility-survey.js');
 const actor={...p,yaw:0,pitch:0};
 const u={...make(),phase:'approach',learned:{yaw:-1,pitch:.25,throwStrength:.5}};
 const view=prepareUtilityView(actor,u,1/30);
 assert.ok(view.yaw<0&&view.yaw>=-.120001);
 assert.ok(view.pitch>0&&view.pitch<=.087);
 assert.deepEqual(Object.keys(view).sort(),['pitch','yaw']);
 assert.equal(prepareUtilityView(actor,{...u,phase:'survey'},1/30),null);
 assert.equal(prepareUtilityView(actor,{...u,phase:'prime'},1/30),null);
 assert.equal(prepareUtilityView(actor,{...u,phase:'probe',candidate:100},1/30),null);
 assert.equal(actor.yaw,0);
});

test('an approach uses normal movement to brake and turn across frame rates without oscillating',async()=>{
 const {approachInput}=await import('../server/utility-survey.js');
 const {createPlayerState,stepPlayer,initPhysics}=await import('../shared/physics.js');
 initPhysics([-30,0,-30,30,0,30,30,0,-30,-30,0,-30,-30,0,30,30,0,30]);
 for(const hz of [20,30,60,120])for(const speedScale of [.72,1])for(const vx of [-3,0,5]){
  const actor={...createPlayerState(),grounded:true,vx,vz:1.8};
  const goal={x:1.6,z:-.7};let frames=0,settled=false;
  for(;frames<hz;frames++){
   const yaw=frames*3/hz,prior={...actor};
   const input=approachInput(actor,goal,yaw,1/hz,speedScale);
   assert.deepEqual(actor,prior);
   if(!input){settled=true;break;}
   assert.deepEqual(Object.keys(input).sort(),['forward','right','walk']);
   assert.ok(Math.hypot(input.forward,input.right)<=1.000001);
   stepPlayer(actor,{...input,yaw,speedScale},1/hz);
  }
  assert.ok(settled&&frames/hz<.76,JSON.stringify({hz,speedScale,vx,frames}));
  for(let j=0;j<hz/2;j++)stepPlayer(actor,{speedScale},1/hz);
  assert.ok(Math.hypot(actor.x-goal.x,actor.z-goal.z)<.10);
 }
 assert.equal(approachInput(p,p,0,0,1),null);
 const brake=approachInput(p,p,0,1/30,1);
 assert.ok(brake.right<0&&Number.isFinite(brake.forward));
});
