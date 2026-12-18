import assert from 'node:assert/strict';
import test from 'node:test';
import {GameRoom} from '../server/game.js';
import {buyForTeam} from '../server/bot-economy.js';
import {attackRoles} from '../server/squad-routing.js';
import {initPhysics} from '../shared/physics.js';
import {MAP} from '../shared/map-data.js';
import {demoSupportWindow} from '../server/demo-plays.js';
import {focusVisible} from '../server/bot-screen-control.js';
import {getWeapon} from '../shared/weapons.js';
import {botSkill} from '../shared/bot-difficulty.js';
import {BotUtilityTimeline} from '../server/bot-utility-timeline.js';

initPhysics(MAP);
test('the opening support buyer is the assigned NPC, including when the objective and seats change',()=>{
 for(const carrierIndex of [0,1,3,-1]){
  const room=new GameRoom('SUPPORT',{bots:0,clock:()=>100000});
  const bots=[];
  for(let i=0;i<5;i++){
   const p=room.makePlayer('b_'+i,'Bot '+i,'T',true);
   p.seat=i;p.teamId=room.teamForSide('T');room.players.set(p.id,p);room.respawn(p);
   p.money=800;p.hasBomb=i===carrierIndex;
   bots.push(p);
  }
  room.round={number:1,phase:'freeze',buyEndsAt:120000};
  const roles=attackRoles(bots);
  buyForTeam(room);
  const helpers=bots.filter(p=>p.inventory.smokegrenade?.ammo);
  assert.equal(helpers.length,1);
  assert.ok(helpers[0].botAI.support);
  assert.equal(roles.get(helpers[0].id),'trade');
  assert.equal(helpers[0].inventory.flashbang.ammo,1);
  assert.ok(!helpers[0].hasBomb);
  assert.equal(bots.filter(p=>p.armor===100).length,4);
 }
});
test('team cues are anchored to the recorded release time, and predicted timings never open the live gate',()=>{
 let now=4000;
 const cue=new BotUtilityTimeline(()=>now);
 const p={id:'lead',team:'T',bot:true,alive:true,x:0,y:0,z:0,inventory:{flashbang:{ammo:1}},botAI:{site:'B',lane:1}};
 const mate={...p,id:'other',x:1};
 const room={round:{phase:'live'},bomb:{state:'carried'},clock:()=>now,botUtilityTimeline:cue,privateMap:{mapId:'unknown'}};
 const ids=new Map([[p.id,p],[mate.id,mate]]);
 cue.observe('grenade_thrown',{grenadeId:1,shooterId:mate.id,weapon:'smokegrenade',origin:{x:1,y:1,z:0}},ids);
 const item=cue.items.get(1),target={x:13,y:0,z:0};
 item.predictedEffectAt=6000;item.predictedOrigin=target;
 const before=demoSupportWindow(room,p,'B',{rehearsal:true});
 assert.ok(before.due>=6000&&before.due<8000);
 assert.equal(cue.canPrime(p,'flashbang'),false);
 now=6200;
 cue.observe('smoke',{grenadeId:1,origin:target},ids);
 assert.equal(cue.canPrime(p,'flashbang'),true);
 assert.equal(demoSupportWindow(room,p,'B',{rehearsal:true}).due,before.due);
 assert.equal(demoSupportWindow(room,mate,'B',{rehearsal:true}),null);
});
test('a transfer respects the existing shot pause and does not inherit a sequence with no shots left',()=>{
 const p={id:'self',lifeId:1,x:0,y:0,z:0,yaw:0};
 const first={id:'a',lifeId:1,x:0,y:0,z:-8},other={...first,id:'b',x:1};
 const s={}, w=getWeapon('ak47');
 const choose=(visible,now)=>focusVisible(s,p,visible,now,botSkill('normal'),w,()=>.5);
 choose([first,other],100);
 s.burst={target:first.id,weapon:w.id,left:0,confirmedAt:460,next:1000};
 assert.equal(choose([other],500).transfer,false);
 assert.ok(s.burst?.next>=1000);
});
test('a moving NPC can finish a transfer only for avatars in two consecutive observations of the same life',()=>{
 const w=getWeapon('ak47'),skill=botSkill('normal');
 const p={id:'self',lifeId:3,x:0,y:0,z:0,yaw:0};
 const a={id:'a',lifeId:1,x:0,y:0,z:-12},b={...a,id:'b',x:2};
 const s={};
 focusVisible(s,p,[a,b],200,skill,w,()=>.5);
 s.burst={target:a.id,weapon:w.id,left:2,confirmedAt:265,next:0};
 assert.ok(focusVisible(s,p,[b],355,skill,w,()=>.5).transfer);
 assert.ok(s.reactionAt>=355+120&&s.reactionAt<355+250);
 assert.equal(s.burst.left,2);
 assert.equal(focusVisible(s,p,[],380,skill,w).target,undefined);
 assert.equal(focusVisible(s,p,[a],395,skill,w).transfer,false);
});
