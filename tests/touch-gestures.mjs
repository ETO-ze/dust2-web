import test from 'node:test';
import assert from 'node:assert/strict';
import {TouchInput} from '../shared/touch-input.js';
import * as deck from '../client/touch-deck.js';

test('a second drag can press fire without adding camera motion, then inherits the view at its current position',()=>{
 const turns=[],buttons=[];
 const input=new TouchInput({uniqueLook:true,onLook:(x,y)=>turns.push([x,y]),onAction:(...e)=>buttons.push(e)});
 input.begin(0,'move',66,160,{floating:true,radius:32});
 input.move(0,62,70);
 input.begin(1,'look',200,100);
 input.begin(2,'fire',410,210,{actions:['fire']});
 input.move(2,490,220);
 assert.deepEqual(turns,[]);
 input.move(1,212,99);
 assert.deepEqual(turns,[[12,-1]]);
 input.end(1);input.move(2,480,225);
 assert.deepEqual(turns,[[12,-1],[-10,5]]);
 input.end(2);
 assert.deepEqual(buttons,[['fire',true,2],['fire',false,2]]);
 assert.ok(input.axes.forward>.95);
 input.end(0);
 assert.equal(input.pointers.size,0);
});
test('fire starts immediately while its drag threshold only filters initial finger jitter',()=>{
 const turns=[],buttons=[];
 const input=new TouchInput({uniqueLook:true,fireSlop:3,onLook:(x,y)=>turns.push([x,y]),onAction:(...e)=>buttons.push(e)});
 input.begin(0,'fire',0,0,{actions:['fire']});
 assert.equal(buttons[0][1],true);
 input.move(0,1,1);input.move(0,2,0);
 assert.deepEqual(turns,[]);
 input.move(0,6,0);input.move(0,7,0);
 assert.deepEqual(turns,[[3,0],[1,0]]);
 input.end(0,true);input.begin(9,'look',0,0);input.move(9,1,0);
 assert.deepEqual(turns.at(-1),[1,0]);
});
test('only currently owned utility stacks appear and the current quantity stays visible',()=>{
 assert.deepEqual(deck.utilityChoices({flashbang:2,smokegrenade:1,bad:2,hegrenade:0,knife:1}),[
   {id:'flashbang',label:'闪光',count:2},{id:'smokegrenade',label:'烟雾',count:1}
 ]);
 assert.deepEqual(deck.utilityChoices(null),[]);
 const html=deck.deckMarkup();
 assert.ok(html.includes('touch-picker'));
 assert.ok(html.includes('data-touch-command="cancel"'));
 assert.match(html,/data-action="utility"/);
});
test('the slide selector fits both edges, ignores gaps and cancels a slide back to its origin',()=>{
 for(const view of [{width:568,height:320},{width:844,height:390},{width:360,height:740}]){
  for(const button of [{left:0,top:0,width:44,height:44},{left:view.width-45,top:view.height-45,width:45,height:45}]){
   const box=deck.pickerBounds(button,view,4);
   assert.ok(box.left>=0&&box.top>=0&&box.left+box.width<=view.width&&box.top+box.height<=view.height);
   assert.ok(box.width/4>=44&&box.height>=44);
   assert.equal(deck.pickerChoice(box,4,button.left+12,button.top+12),-1);
   assert.equal(deck.pickerChoice(box,4,box.left+box.width,box.top+4),-1);
   for(let i=0;i<4;i++)assert.equal(deck.pickerChoice(box,4,box.left+box.width*(i+.5)/4,box.top+10),i);
  }
 }
});
