import test from 'node:test';
import assert from 'node:assert/strict';
import {utilitySituation,utilityPurpose,exampleAdjustment,mapUtilityExamples} from '../server/utility-context.js';
import {nearbyDemoThrows} from '../server/demo-plays.js';
import {PrivateMapBots} from '../server/private-map-bots.js';
import {MapPerception} from '../server/map-ai.js';
import plays from '../server/data/vitality-plays.json' with {type:'json'};
import groups from '../server/data/utility-context.json' with {type:'json'};

const spot={x:0,y:0,z:-13};
function fixture(side='T'){
  const p={id:'thrower',bot:true,challengeProfile:{id:'apEX'},alive:true,grounded:true,team:side,x:0,y:0,z:0,yaw:0,vx:0,vy:0,vz:0,botAI:{},inventory:{glock:{ammo:20,reserve:0},smokegrenade:{ammo:1},flashbang:{ammo:1}}};
  const friend={...p,id:'entry',bot:false,z:-8,vz:-2};
  const room={clock:()=>50000,round:{number:1,phase:'live',liveStartedAt:0,phaseEndsAt:100000},mode:'defuse',players:new Map([[p.id,p],[friend.id,friend]]),
    grenades:{smokes:[],fires:[],clearSight:()=>false,blocksSight:()=>false},botUtilityTimeline:{items:new Map()},bomb:{state:'carried'}};
  const order={role:'utility',site:'A',goal:spot};
  return {p,friend,room,order};
}
function observed(kind,overrides={}){
  return {id:1,kind,point:spot,confidence:.8,uncertainty:kind==='sound'?4:.3,expiresAt:52000,...overrides};
}

test('the same team entry unlocks a flash at different round times, but dispersing at the same time cancels it',()=>{
  const {room,p,friend,order}=fixture();
  const decide=()=>utilityPurpose(p,'flashbang',spot,utilitySituation(room,p,order));
  assert.equal(decide().reason,'support-entry');
  room.round.liveStartedAt=49000;assert.equal(decide().reason,'support-entry');
  friend.z=10;friend.vz=2;assert.equal(decide(),null);
  friend.z=-8;friend.vz=-2;friend.y=8;assert.equal(decide(),null);
});
test('a lone CT distinguishes visual pressure, uncertain footsteps and no fresh information',()=>{
  const {room,p,friend,order}=fixture('CT');friend.alive=false;
  const decide=(weapon,reports)=>utilityPurpose(p,weapon,spot,utilitySituation(room,p,order,reports));
  assert.equal(decide('smokegrenade',null),null);
  assert.equal(decide('smokegrenade',[observed('sound')]).reason,'isolate-anchor');
  assert.equal(decide('hegrenade',[observed('sound')]),null);
  assert.equal(decide('hegrenade',[observed('visual')]).reason,'confirmed-contact');
  assert.equal(decide('smokegrenade',[observed('visual'),observed('visual',{id:2})]).reason,'delay-reinforced-push');
  assert.equal(decide('smokegrenade',[observed('visual',{expiresAt:49000})]),null);
  const hidden={team:'T',alive:true,id:'hidden',get x(){throw Error('read unobserved opponent');}};
  room.players.set(hidden.id,hidden);assert.equal(decide('smokegrenade',null),null);
});
test('friendly pending smoke prevents duplication and supports a live flash on this floor; unseen effects confer no intel',()=>{
  const {room,p,order}=fixture();
  const plan={weapon:'smokegrenade',target:spot};
  const near=utilitySituation(room,p,order,null,[plan]);
  assert.equal(utilityPurpose(p,'smokegrenade',spot,near),null);
  assert.equal(utilityPurpose(p,'flashbang',spot,near).reason,'follow-squad-cover');
  const upstairs=utilitySituation(room,p,order,null,[{...plan,target:{...spot,y:10}}]);
  assert.equal(utilityPurpose(p,'flashbang',spot,upstairs).reason,'support-entry');
  room.grenades.smokes.push({...spot,team:'CT'});
  assert.equal(utilityPurpose(p,'smokegrenade',spot,utilitySituation(room,p,order)).reason,'cover-crossing');
});
test('postplant uses actual side, defuser assignment and remaining objective budget',()=>{
  const {p,room,order}=fixture('CT');room.bomb={state:'planted',site:'A',explodesAt:78000};
  const decide=()=>utilityPurpose(p,'smokegrenade',spot,utilitySituation(room,p,order,null));
  assert.equal(decide().reason,'cover-retake');
  order.role='defuser';assert.equal(decide(),null);
  order.role='retake-cover';room.bomb.explodesAt=58500;assert.equal(decide(),null);
});
test('all maps use geometry-matched examples with a bounded contribution; unknown situations still hold',()=>{
  assert.equal(Object.keys(groups.maps).length,9);
  for(const [mapId,pack] of Object.entries(groups.maps)){
    const id={mapId,sourceSha256:pack.source,navigationSha256:pack.nav};
    assert(Object.keys(mapUtilityExamples({privateMap:{identity:id}})).length>0);
    assert.equal(mapUtilityExamples({privateMap:{identity:{...id,navigationSha256:'wrong'}}}),null);
  }
  const bias={nThrow:20,nHold:20,features:{near:{'1':[20,0]},ahead:{'1':[20,0]},moving:{'1':[20,0]}}};
  assert.equal(exampleAdjustment(bias,{near:'1',ahead:'1',moving:'1'}),.30);
  assert.equal(exampleAdjustment({...bias,nThrow:2},{near:'1'}),0);
  const {room,p,friend,order}=fixture();friend.alive=false;
  const ctx=utilitySituation(room,p,order,null);ctx.groups={'T/flashbang':bias};
  assert.equal(utilityPurpose(p,'flashbang',spot,ctx),null);
});
test('a calibrated throw near a bot is available independently of original player and elapsed demo time',()=>{
  const map=plays.maps.de_mirage,record=map.lineups[0];
  const p={...record.stand,team:record.team,challengeProfile:{id:'someone else'},inventory:{[record.weapon]:{ammo:1}}};
  const room={privateMap:{mapId:'de_mirage',mapSignature:map.signature},clock:()=>123000,round:{liveStartedAt:1000}};
  assert(nearbyDemoThrows(room,p,record.site,2).includes(record));
});
test('after a live teammate retreats, the private room aborts a primed grenade and returns the weapon',()=>{
  const {p,friend,room,order}=fixture();
  const world={clearSight:()=>true},adapter=new PrivateMapBots(room,{graph:{},plans:new Map(),world});
  const s=adapter.state(p);
  s.utility={weapon:'flashbang',target:spot,purpose:'support-entry',phase:'prime',createdAt:49500,postPlant:false,beneficiaries:[friend.id]};
  adapter.utilityOwners.set(p.id,p.team);
  friend.z=8;friend.vz=3;
  const input=adapter.utility(p,s,{fire:true,utilityId:'flashbang',slot:4},order,null,false,1/30);
  assert.equal(input.cancelGrenade,true);assert.equal(input.fire,false);assert.equal(input.slot,2);
  assert.equal(input.fire2,false);assert.equal(input.utilityId,null);
  assert.equal(s.utility,null);assert.equal(adapter.utilityOwners.size,0);
});
test('a sound call only becomes tactical evidence after the hearing delay and expires',()=>{
  let now=3000;
  const perception=new MapPerception({clock:()=>now}),{p}=fixture();
  perception.publish('T',{kind:'sound',point:spot,confidence:.65,uncertainty:3,ttl:1800});
  assert.equal(perception.eligibleReports(p).length,0);
  now+=680;assert.equal(perception.eligibleReports(p).length,1);
  now+=1900;assert.equal(perception.eligibleReports(p).length,0);
});

test('sideways motion while responding to a live teammate cue preserves a prior benefit only for that actor',()=>{
  const {p,friend,room,order}=fixture();
  const adapter=new PrivateMapBots(room,{graph:{},plans:new Map(),world:{clearSight:()=>true}});
  Object.assign(friend,{bot:true,z:-.3,vx:5.8,vz:.1,yaw:Math.PI,botAI:{action:'avoid-team-flash'}});
  const s=adapter.state(p);
  s.utility={weapon:'flashbang',phase:'prime',beneficiaries:[friend.id]};
  const cue={ownerId:p.id,until:50500,turning:new Set([friend.id])};
  adapter.flashes.warnings.set(p.team,cue);
  const benefit=()=>utilityPurpose(p,'flashbang',spot,adapter.situation(p,s,order,null));
  assert.deepEqual(benefit()?.beneficiaries,[friend.id]);
  friend.controllerId='local';
  assert.equal(benefit(),null);
  delete friend.controllerId;
  friend.botAI.action='advance';
  assert.equal(benefit(),null);
  friend.botAI.action='avoid-team-flash';
  friend.vx=0;friend.vz=5.5;
  assert.equal(benefit(),null);
  friend.vx=5.5;friend.vz=0;
  cue.turning.clear();assert.equal(benefit(),null);
  cue.turning.add(friend.id);s.utility.beneficiaries=[];assert.equal(benefit(),null);
  s.utility.beneficiaries=[friend.id];cue.until=49999;assert.equal(benefit(),null);
});
