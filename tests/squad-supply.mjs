import test from 'node:test';
import assert from 'node:assert/strict';
import {GameRoom} from '../server/game.js';
import {PrivateMapBots} from '../server/private-map-bots.js';
import {initPhysics} from '../shared/physics.js';
import {buyForTeam} from '../server/bot-economy.js';
import {grenadeCount} from '../shared/equipment.js';
import {MAP} from '../shared/map-data.js';

const y=MAP.spawns.T[0].y;
initPhysics([-200,y,-200,200,y,200,200,y,-200,-200,y,-200,-200,y,200,200,y,200]);
function group(){
 let now=100000;
 const room=new GameRoom('TRANSFER',{bots:0,clock:()=>now});
 const bots=[];
 for(let i=0;i<5;i++){
  const p=room.makePlayer('b_'+i,'Bot '+i,'T',true);
  room.players.set(p.id,p);
  p.teamId=room.teamForSide('T');p.seat=i;
  room.respawn(p);Object.assign(p,MAP.spawns.T[0],{x:MAP.spawns.T[0].x+i*1.16,money:16000,alive:true,grounded:true});
  bots.push(p);
 }
 room.round={number:2,phase:'freeze',phaseEndsAt:now+4000,buyEndsAt:now+22000};
 room.match.roundsPlayed=1;
 const world={clearSight:()=>true};
 const ai=room.privateBots=new PrivateMapBots(room,{graph:{},plans:new Map(),world});
 const advance=()=>{now+=1000/30;room.droppedWeapons.tick(1/30);for(const q of bots)room.pickupWeapon(q,true);};
 return {room,bots,ai,world,advance};
}
test('full NPC team hands the support one real spare while reserving the receiver’s fourth slot',()=>{
 const {room,bots,ai,advance}=group();
 buyForTeam(room);
 const gift=room.droppedWeapons.items.find(d=>d.weaponId==='flashbang'&&d.intendedFor);
 assert.ok(gift);
 const support=room.players.get(gift.intendedFor),donor=room.players.get(gift.ownerId);
 assert.ok(support.botAI.support);
 assert.equal(donor.inventory.flashbang,undefined);
 assert.equal(support.inventory.flashbang.ammo,1);assert.equal(grenadeCount(support.inventory),3);
 const stock=()=>bots.reduce((n,p)=>n+grenadeCount(p.inventory),0)+room.droppedWeapons.items.filter(d=>d.weaponId==='flashbang').length;
 const before=stock();
 for(let i=0;i<42;i++)advance();
 assert.equal(support.inventory.flashbang.ammo,2);
 assert.equal(grenadeCount(support.inventory),4);
 assert.equal(stock(),before);assert.equal(ai.stats.passes,1);assert.equal(ai.stats.catches,1);
 assert.equal(room.refundable(support).find(r=>r.weapon==='flashbang').count,1);
});
test('the second supply run uses a nearby free squadmate, never a controlled body or an opponent',()=>{
 const {room,bots,ai,advance}=group();
 const [owner,controlled,ally,enemy,blocked]=bots;
 for(const p of bots){
  p.inventory.smokegrenade={ammo:1,reserve:0};
  p.botAI.site='A';
 }
 controlled.controllerId='me';enemy.team='CT';blocked.botAI.engaging=true;
 room.round.phase='live';owner.botAI.support=true;
 ai.supply.afterUse(owner,'smokegrenade','cover-crossing');
 delete owner.inventory.smokegrenade;
 ai.supply.update();
 const d=room.droppedWeapons.items[0];
 assert.ok(d);assert.equal(d.ownerId,ally.id);assert.equal(d.intendedFor,owner.id);
 for(let i=0;i<40;i++){advance();ai.supply.update();}
 assert.equal(ai.stats.passes,1);assert.equal(ai.stats.catches,1);
 assert.equal(owner.inventory.smokegrenade.ammo,1);
 assert.equal(controlled.inventory.smokegrenade.ammo,1);
 assert.equal(ally.inventory.smokegrenade,undefined);
});
test('bad sight, a changed round, control changes and the objective cannot trigger a queued pass',()=>{
 for(const kind of ['blocked','takeover','objective','round','inactive']){
  const {room,bots,ai,world}=group(),[owner,donor]=bots;
  room.round.phase='live';owner.botAI.support=true;donor.inventory.smokegrenade={ammo:1,reserve:0};
  ai.supply.afterUse(owner,'smokegrenade','cover-crossing');
  if(kind==='blocked')world.clearSight=()=>false;
  if(kind==='takeover')owner.controlledBy='me';
  if(kind==='objective')owner.objectiveLocked=true;
  if(kind==='round')room.round={...room.round};
  if(kind==='inactive')room.round.phase='ended';
  ai.supply.update();
  assert.equal(room.droppedWeapons.items.length,0,kind);
  assert.equal(donor.inventory.smokegrenade.ammo,1);
 }
});

function confirmedRelease(group,p,weapon){
 const {room,advance,ai}=group;
 const command={slot:4,utilityId:weapon,yaw:0,pitch:0,fire:false,fire2:false};
 p.botAI.site='A';
 room.selectSlot(p,4,weapon);
 ai.utilityOwners.set(p.id,p.team);
 ai.states.set(p.id,{utility:{result:{seconds:1,point:{x:p.x,y:p.y,z:p.z-2}},purpose:'cover-crossing'}});
 room.captureGrenadeInput(p,command);
 room.captureGrenadeInput(p,{...command,fire:true});
 assert.ok(p.grenadeState);
 for(let i=0;i<45&&room.clock()<p.grenadeState.readyAt;i++)advance();
 p.inputAt=room.clock();
 room.captureGrenadeInput(p,command);
 room.stepGrenade(p);
 assert.equal(p.grenadeState,null);
}
test('a real release queues a refill after consumption, then a second use of the same kind is confirmed',()=>{
 const scene=group(),{room,ai,advance,bots}=scene;
 room.round.phase='live';
 const [support,near]=bots;
 support.botAI.support=true;
 for(const p of [support,near])p.inventory.smokegrenade={ammo:1,reserve:0};
 confirmedRelease(scene,support,'smokegrenade');
 assert.equal(support.inventory.smokegrenade,undefined);
 assert.equal(ai.supply.requests.size,1);
 for(let i=0;i<40;i++){advance();ai.supply.update();}
 assert.equal(ai.stats.catches,1);
 assert.equal(ai.stats.relayUses||0,0);
 assert.equal(support.inventory.smokegrenade.ammo,1);
 confirmedRelease(scene,support,'smokegrenade');
 assert.equal(room.grenades.projectiles.length,2);
 assert.equal(ai.stats.throws,2);
 assert.equal(ai.stats.relayUses,1);
 assert.equal(ai.stats.relayChains,1);
 assert.equal(ai.stats.multiThrows,1);
});
test('receiving a duplicate does not double-count a throw, a new life does not inherit the relay',()=>{
 const scene=group(),{room,ai,advance}=scene;
 buyForTeam(room);
 const gift=room.droppedWeapons.items.find(d=>d.weaponId==='flashbang'&&d.intendedFor);
 const support=room.players.get(gift.intendedFor);
 for(let i=0;i<42;i++)advance();
 room.round.phase='live';
 confirmedRelease(scene,support,'flashbang');
 assert.equal(ai.stats.relayUses,1);
 assert.equal(ai.stats.relayChains||0,0);
 confirmedRelease(scene,support,'flashbang');
 assert.equal(ai.stats.relayUses,1);
 assert.equal(ai.stats.relayChains,1);
 support.lifeId++;
 support.inventory.flashbang={ammo:1,reserve:0};
 confirmedRelease(scene,support,'flashbang');
 assert.equal(ai.stats.relayChains,1);
});

test('a nearby donor can equip after the support seat without losing the opening transfer',()=>{
 const {room,bots,ai,advance}=group();
 for(const [i,x] of [-4,-2.3,3.5,4.66,5.82].entries())bots[i].x=MAP.spawns.T[0].x+x;
 for(const p of bots)assert.ok(room.buyStatus(p).buyAllowed);
 buyForTeam(room);
 const recipient=bots.find(p=>p.botAI.support);
 assert.equal(recipient.seat,2);
 const gift=room.droppedWeapons.items.find(d=>d.intendedFor===recipient.id);
 assert.equal(gift?.ownerId,bots[3].id);
 for(let i=0;i<40;i++)advance();
 assert.equal(ai.stats.catches,1);
 assert.equal(recipient.inventory.flashbang.ammo,2);
});

test('only a completed catch can change the ranking of a supported inventory item',()=>{
 const scene=group(),{room,bots,ai,advance}=scene;
 buyForTeam(room);
 const receiver=bots.find(p=>p.botAI.support);
 assert.equal(ai.supply.priority(receiver,'flashbang'),0);
 for(let i=0;i<42;i++)advance();
 const first=ai.supply.priority(receiver,'flashbang');
 assert.ok(first>0);
 assert.equal(ai.supply.priority(receiver,'smokegrenade'),0);
 assert.equal(ai.supply.priority({...receiver,lifeId:receiver.lifeId+1},'flashbang'),0);
 assert.equal(ai.supply.priority({...receiver,controllerId:'borrowed'},'flashbang'),0);
 room.round.phase='live';
 confirmedRelease(scene,receiver,'flashbang');
 const second=ai.supply.priority(receiver,'flashbang');
 assert.ok(second>0&&second<first);
 confirmedRelease(scene,receiver,'flashbang');
 assert.equal(ai.supply.priority(receiver,'flashbang'),0);
});

function movingReception(){
 const scene=group(),{room,ai,bots}=scene,[runner,giver]=bots;
 room.round.phase='live';
 runner.botAI.support=true;
 giver.inventory.smokegrenade={ammo:1,reserve:0};
 ai.supply.afterUse(runner,'smokegrenade','cover-crossing');
 ai.supply.update();
 assert.equal(ai.stats.passes,1);
 return {...scene,runner,giver};
}
test('a receiving bot keeps walking until a real catch and immediately regains speed',async()=>{
 const {stepPlayer}=await import('../shared/physics.js');
 const {runner,giver,ai,advance,room}=movingReception();
 const {supply}=ai;
 const initial=runner.z;
 const stride={forward:1,right:0,yaw:0,pitch:0};
 assert.equal(supply.receiving(runner),true);
 assert.equal(supply.receiving(giver),false);
 for(let i=0;i<29&&!ai.stats.catches;i++){
   const input=supply.pace(runner,stride);
   assert.ok(input.forward>0&&input.forward<.4);
   assert.equal(input.right,0);
   stepPlayer(runner,input,1/30);
   advance();supply.update();
 }
 assert.ok(runner.z<initial-.05);
 assert.equal(ai.stats.catches,1);
 assert.equal(room.droppedWeapons.items.length,0);
 assert.equal(supply.receiving(runner),false);
 assert.equal(supply.pace(runner,stride),stride);
 assert.equal(stride.forward,1);
});
test('reception never takes the controls during an action or after a missed, expired or reassigned pass',()=>{
 const {runner:p,ai,advance,room}=movingReception(),{supply}=ai;
 const state=ai.state(p);
 const input={forward:.48,right:-.64};
 const paced=supply.pace(p,input);
 assert.ok(paced.forward>0&&paced.forward<input.forward);
 assert.ok(Math.abs(paced.forward/paced.right+.75)<1e-8);
 for(const key of ['fire','fire2','jump','interact']){
   const action={...input,[key]:true};
   assert.equal(supply.pace(p,action),action);
 }
 for(const [obj,key,val] of [[p,'lifeId',p.lifeId+1],[p,'team','CT'],[p,'hasBomb',true],[p,'objectiveLocked',true],
   [p,'controllerId','human'],[p,'bot',false],[p,'alive',false],[p,'ladderId','ladder'],[p,'supportId','other'],
   [p,'grounded',false],[p.botAI,'engaging',true],[p.botAI,'peek',{}],[state,'queue',{}],
   [state,'controller',{mode:'jump'}],[state,'jumpControl',{}],[state,'utility',{}],[state,'saving',true],
   [room,'round',{...room.round}],[room.droppedWeapons.items[0],'settled',true]]){
    const old=obj[key];obj[key]=val;assert.equal(supply.pace(p,input),input,key);obj[key]=old;
 }
 const pickup=room.droppedWeapons.items.pop();
 assert.equal(supply.pace(p,input),input);
 pickup.x+=100;room.droppedWeapons.items.push(pickup);
 for(let i=0;i<30;i++)advance();
 assert.equal(supply.pace(p,input),input);
 assert.equal(ai.stats.catches||0,0);
});

test('defer a spare while the recipient has a conflicting task, then retry the same request',()=>{
 for(const kind of ['utility','peek','jumpControl','queue','stepOff','saving','controller']){
  const {room,bots,ai,advance}=group(),[owner,donor]=bots;
  room.round.phase='live';owner.botAI.support=true;
  donor.inventory.flashbang={ammo:1,reserve:0};
  ai.supply.afterUse(owner,'flashbang','support-entry');
  const state=kind==='peek'?owner.botAI:ai.state(owner);
  const old=state[kind];
  state[kind]=kind==='controller'?{mode:'jumpCrouch'}:{phase:'approach'};
  for(let i=0;i<12;i++){ai.supply.update();advance();}
  assert.equal(room.droppedWeapons.items.length,0,kind);
  assert.equal(donor.inventory.flashbang.ammo,1);
  assert.equal(ai.supply.used.size,0);
  assert.ok(ai.supply.requests.has(owner.id));
  state[kind]=old;
  for(let i=0;i<45;i++){ai.supply.update();advance();}
  assert.equal(ai.stats.passes,1,kind);
  assert.equal(ai.stats.catches,1,kind);
  assert.equal(owner.inventory.flashbang.ammo,1);
  assert.equal(donor.inventory.flashbang,undefined);
 }
});

test('an expired request leaves the teammate’s inventory and remaining donation available',()=>{
 const {room,bots,ai,advance}=group(),[owner,donor]=bots;
 room.round.phase='live';owner.botAI.support=true;
 donor.inventory.flashbang={ammo:1,reserve:0};
 ai.supply.afterUse(owner,'flashbang','support-entry');
 const s=ai.state(owner);
 s.utility={phase:'approach'};
 for(let i=0;i<80;i++){ai.supply.update();advance();}
 s.utility=null;
 for(let i=0;i<15;i++){ai.supply.update();advance();}
 assert.equal(ai.supply.requests.size,0);
 assert.equal(ai.supply.used.size,0);
 assert.equal(ai.supply.inFlight.size,0);
 assert.equal(donor.inventory.flashbang.ammo,1);
 assert.equal(room.droppedWeapons.items.length,0);
});
