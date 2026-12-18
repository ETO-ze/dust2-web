import test from 'node:test';
import assert from 'node:assert/strict';
import {GameRoom} from '../server/game.js';
import {getWeapon} from '../shared/weapons.js';

function fixture(){
 let now=100000;
 const room=new GameRoom('CYCLE1',{mode:'deathmatch',bots:1,clock:()=>now});
 const owner=room.addHuman({},{name:'owner',team:'CT'});
 const bot=[...room.players.values()].find(p=>p.bot);
 const press=(p,slot)=>({yaw:0,pitch:1.1,forward:0,right:0,slot,fire:true,fire2:false});
 const step=(ms=1000/30)=>{now+=ms;room.tick(ms/1000);};
 return {room,owner,bot,press,step,now:()=>now};
}

test('a held bot decision during an unavailable frame recovers without bypassing a cooldown',()=>{
 const {room,bot,press,step,now}=fixture();
 room.selectSlot(bot,2);
 const w=getWeapon(bot.weapon),slot=bot.inventory[bot.weapon];
 assert.equal(w.automatic,false);
 bot.botAI.burst={weapon:w.id,left:6,pause:270,next:0};
 room.botInput=p=>press(p,2);
 const initial=slot.ammo;
 bot.nextShotAt=now()+310;
 for(let i=0;i<9;i++)step();
 assert.equal(slot.ammo,initial);
 assert.equal(bot.botAI.burst.left,6);
 for(let i=0;i<32;i++)step();
 assert.ok(initial-slot.ammo>=2,'lost input must recover while the same game decision is still active');
 const shots=room.events.filter(e=>e.type==='shot'&&e.shooterId===bot.id);
 assert.equal(shots.length,initial-slot.ammo);
 assert.equal(bot.botAI.burst.left,Math.max(0,6-shots.length));
 for(let i=1;i<shots.length;i++)assert.ok(shots[i].time-shots[i-1].time>=w.fireInterval*1000-.001);
});

test('held automatic actions and human press edges remain unchanged',()=>{
 const {room,bot,owner,step,press,now}=fixture();
 room.selectSlot(owner,2);
 const item=owner.inventory[owner.weapon],before=item.ammo;
 assert.equal(getWeapon(owner.weapon).automatic,false);
 room.botInput=p=>press(p,1);
 const auto=bot.inventory[bot.weapon],initial=auto.ammo;
 assert.equal(getWeapon(bot.weapon).automatic,true);
 owner.nextShotAt=now();
 for(let i=0;i<30;i++){
  owner.input=press(owner,2);owner.inputAt=now();step();
  assert.equal(bot.effectiveInput.fire,true);
 }
 assert.equal(item.ammo,before-1);
 assert.ok(auto.ammo<initial-1);
});
