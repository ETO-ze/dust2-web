import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TouchInput,normalizeTouchStyle,stickVisual,stickPosition} from '../shared/touch-input.js';
import {parseLayout} from '../shared/touch-layout.js';
import {deckMarkup,auxiliary} from '../client/touch-deck.js';

test('the second control displays only an action that exists in the current state',()=>{
 assert.equal(auxiliary({slot:2}),null);
 assert.equal((deckMarkup().match(/data-action="inspect"/g)||[]).length,1);
 assert.match(deckMarkup(),/class="touch-inspect".*aria-label="检视"/);
 const buttons={inspect:{x:.8,y:.32,opacity:.8,size:1.2},altFire:{x:.66,y:.55}};
 const layout=parseLayout(JSON.stringify({version:1,buttons})).buttons;
 assert.deepEqual(layout.inspect,buttons.inspect);
 assert.equal(layout.altFire.x,.66);
 assert.equal(parseLayout('{"version":1,"buttons":{}}').buttons.inspect,undefined);
 assert.equal(auxiliary({slot:1,zoomWeapon:true}).label,'开镜');
 assert.equal(auxiliary({slot:2,burstWeapon:true}).label,'切模式');
 assert.equal(auxiliary({slot:3}).action,'altFire');
 assert.equal(auxiliary({slot:3}).label,'重刀');
 for(const slot of [4,5])assert.equal(auxiliary({slot}),null);
 assert.equal(auxiliary({slot:4,spectator:true}).label,'上一位');
});

test('floating stick stays neutral at the edge and reverses after one travel',()=>{
 const p=new TouchInput();
 p.begin(1,'move',4,300,{radius:36,floating:true});
 assert.equal(p.axes.forward,0);
 p.move(1,4,55);
 assert.equal(p.axes.forward,1);
 assert.equal(p.stick.startY,91);
 p.move(1,4,99);
 assert(p.axes.forward<0);
 const same=JSON.stringify(p.stick);
 const v=stickVisual(p.stick,{left:32,top:172,width:100,height:100},700,345);
 assert.equal(v.x,35-82);
 assert.equal(JSON.stringify(p.stick),same);
 p.end(1);
 assert.equal(p.stick,null);
 assert.equal(p.axes.right,0);
});
test('fixed stick stays anchored and each finger owns its button',()=>{
 const look=[],events=[];
 const input=new TouchInput({onLook:(...v)=>look.push(v),onAction:(...v)=>events.push(v)});
 input.begin(1,'move',30,40,{radius:25,center:{x:30,y:80}});
 input.begin(2,'button',150,85,{actions:['fire']});
 input.begin(3,'look',555,90);
 input.move(1,30,10);input.move(2,240,98);input.move(3,515,110);
 input.end(2);
 assert.deepEqual(look,[[-40,20]]);
 assert.deepEqual(events,[['fire',true,2],['fire',false,2]]);
 assert.equal(input.axes.forward,1);assert.equal(input.stick.startY,80);
 input.end(3,true);
 assert.equal(input.pointers.size,0);
 assert.equal(input.stick,null);
});
test('stick contacts and corrupted preferences cannot exceed the analog envelope',()=>{
 for(const r of [0,-1,1,25,49,NaN,Infinity]){
  for(const v of [-1000,-10,0,22,1024]){
   const {axes}=stickPosition(v,v+1,100,100,r,true);
   assert(Math.hypot(axes.forward,axes.right)<=1.000001);
  }
 }
 assert.deepEqual(normalizeTouchStyle(null),{stick:'floating',travel:1,dragFire:true,sideFire:false,crouch:'toggle'});
 assert.equal(normalizeTouchStyle({travel:-1}).travel,.6);
 assert.equal(normalizeTouchStyle({travel:10}).travel,1.25);
 assert.equal(normalizeTouchStyle({sideFire:'true'}).sideFire,false);
});
test('left fire can be moved independently without replacing saved right fire',()=>{
 const v=parseLayout(JSON.stringify({version:1,buttons:{sideFire:{x:.1},fire:{x:.91}}}));
 assert.equal(v.buttons.fire.x,.91);assert.equal(v.buttons.sideFire.x,.1);
 assert.equal((deckMarkup().match(/data-action="fire"/g)||[]).length,2);
 assert.match(deckMarkup(),/data-layout-id="sideFire" data-touch-kind="button"/);
});
