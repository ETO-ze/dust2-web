import test from 'node:test';
import assert from 'node:assert/strict';
import {MapPerception} from '../server/map-ai.js';
import {hearNoise,hearingPoint} from '../server/bot-hearing.js';
import {recognizeDuel} from '../server/replay-policy.js';
import {trackVisibleAim} from '../server/bot-perception.js';
import {demoSupportWindow,demoWatchPoint} from '../server/demo-plays.js';
import {BotUtilityTimeline} from '../server/bot-utility-timeline.js';
import {planRetake} from '../server/private-retake.js';
import {retakeGate,selectPrivateRoute} from '../server/private-map-navigation.js';

const pt=(id,x,z,y=0)=>({id,x,y,z});
test('direct sound has an onset, teammate calls have latency, old gunfire yields to nearby footsteps',()=>{
 let now=1000;
 const ct={...pt('ct',0,0),bot:true,team:'CT',alive:true,botAI:{}},t={...pt('t',10,0),team:'T',alive:true};
 const perception=new MapPerception({clock:()=>now,clearSight:()=>true});
 const room={clock:()=>now,mode:'deathmatch',botDifficulty:'normal',players:new Map([[ct.id,ct],[t.id,t]]),privateBots:{world:{clearSight:()=>true},perception}};
 hearNoise(room,t);const ready=ct.botAI.heardReadyAt;
 now+=100;t.x=16;hearNoise(room,t);assert.equal(ct.botAI.heardReadyAt,ready);
 assert.equal(hearingPoint(room,ct),null);assert.equal(perception.attention(ct),null);
 now=ready+1;assert.equal(hearingPoint(room,ct).x,16);assert.equal(perception.attention(ct),null);
 now+=700;t.x=-3;hearNoise(room,t,'footstep');
 assert.equal(ct.botAI.heardKind,'footstep');assert.equal(hearingPoint(room,ct),null);
 now=ct.botAI.heardReadyAt;assert(hearingPoint(room,ct).x<0);
 ct.flashBlindUntil=now+1000;assert.equal(perception.attention(ct),null);
});
test('brief recognition dropout cannot finish the first reaction early or track across lives',()=>{
 const s={},target={id:'a',lifeId:3},skill={reactionMinMs:300,reactionRangeMs:0,aimErrorScale:1};
 assert(recognizeDuel(s,target,1000,skill,()=>.5));
 assert.deepEqual(trackVisibleAim(s,{yaw:1,pitch:.2},pt('',0,0),pt('',8,1),1010,1/30,skill),{yaw:1,pitch:.2});
 recognizeDuel(s,null,1050,skill);assert.equal(s.confirmedTarget,null);assert.equal(s.viewTrack,null);
 recognizeDuel(s,target,1100,skill,()=>.5);assert(s.reactionAt>=1300);
 recognizeDuel(s,null,1500,skill);recognizeDuel(s,target,1550,skill,()=>.5);assert.equal(s.reactionAt,1670);
 recognizeDuel(s,{...target,lifeId:4},1600,skill,()=>.5);assert.equal(s.reactionAt,1900);
});
test('retake recognizes a human already defusing, selects one reachable defuser and spaces cover',()=>{
 const pos=(id,x,z,extra={})=>({...pt(id,x,z),team:'CT',alive:true,bot:true,...extra});
 const bots=[pos('a',-6,0),pos('b',-7,1,{defuseKit:true}),pos('c',12,0),pos('d',15,2,{controllerId:'human'}),pos('h',0,0,{bot:false})];
 const bomb={...pt('bomb',0,0),plantedAt:10000,site:'B'};
 const room={bomb,players:new Map(bots.map(b=>[b.id,b])),round:{number:3},rules:{defuseSeconds:10,defuseKitSeconds:5}};
 const graph={guards:()=>[pt(1,-5,8),pt(2,5,8),pt(3,5,-8),pt(4,-5,-8)],route:(a,b)=>[a,b]};
 const first=planRetake(room,graph,null);assert.equal(first.defuser,'b');
 assert.equal(new Set(first.goals.values()).size,2);assert(!first.goals.has('d'));assert(!first.goals.has('h'));
 assert.equal(planRetake(room,graph,first),first);
 bots[1].alive=false;const next=planRetake(room,graph,first);assert.equal(next.defuser,'a');
 Object.assign(bomb,{action:'defuse',actorId:'h'});const human=planRetake(room,graph,next);assert.equal(human.defuser,'h');assert.equal(human.goals.size,2);
});
test('two distinct polygon sequences can lead through the same entrance',()=>{
 const g=pt(0,0,0),s=pt(1,23,0),a=pt(2,12,0),b=pt(3,11.8,.4),far=pt(4,8,9),inside=pt(5,5,0);
 const first=[s,a,inside,g],same=[s,b,inside,g],different=[s,far,g];
 const graph={route:()=>first,alternatives:()=>[first,same,different]};
 assert(Math.hypot(retakeGate(first,g).x-retakeGate(same,g).x,retakeGate(first,g).z-retakeGate(same,g).z)<1);
 assert.deepEqual(selectPrivateRoute(graph,s,g,{site:g,alliedPaths:[first],round:1}).path,different);
});
test('a player-controlled teammate smoke is assigned to its actual bloom site',()=>{
 const human={id:'mate',team:'CT',bot:true,controllerId:'human',botAI:{site:'A',lane:'stale'}};
 const ally={team:'CT',botAI:{site:'B',lane:'support'}},enemy={team:'T',botAI:{site:'B'}};
 const timeline=new BotUtilityTimeline(()=>1000,q=>q.z>5?'B':null),players=new Map([[human.id,human]]);
 timeline.observe('grenade_thrown',{grenadeId:'g',shooterId:'mate',weapon:'smokegrenade',origin:pt('',0,0)},players);
 assert.equal(timeline.related(ally,timeline.items.get('g')),false);
 timeline.observe('smoke',{grenadeId:'g',origin:pt('',0,10)},players);
 assert.equal(timeline.related(ally,timeline.items.get('g')),true);assert.equal(timeline.related(enemy,timeline.items.get('g')),false);
});
test('learned watch uses only the matching game map and a currently clear angle',()=>{
 const pack={geometry:'authored',points:[['CT',[0,0,0],[0,1.3,-12],4]]};
 const make=(source,clearSight)=>({privateMap:{mapId:'training',meta:{sourceSha256:source}},replayPolicy:{watches:{training:pack}},clock:()=>5000,visibleToBot:()=>clearSight});
 const p={...pt('b',0,0),team:'CT',lifeId:1};
 assert.deepEqual(demoWatchPoint(make('authored',true),p,0),{x:0,y:1.3,z:-12});
 assert.equal(demoWatchPoint(make('authored',false),p,0),null);
 assert.equal(demoWatchPoint(make('other',true),p,0),null);
});
test('a learned smoke/flash delay applies on retake only after a teammate smoke and with time left',()=>{
 let now=10000;const bomb={state:'planted',site:'B',explodesAt:50000};
 const p={...pt('a',0,0),team:'CT',inventory:{flashbang:{ammo:1}}};
 const item={weapon:'smokegrenade',team:'CT',site:'B',ownerId:'b',effectAt:9900,expiresAt:29900,origin:pt('',8,0)};
 const room={clock:()=>now,round:{phase:'live'},bomb,privateMap:{mapId:'de_nuke'},botUtilityTimeline:{items:new Map([['g',item]]),related:()=>true},
 replayPolicy:{throwPairs:{'de_nuke/CT/B':{q:[1000,1400,1800],rounds:4}}}};
 assert.equal(demoSupportWindow(room,p,'B').due,11300);now=40000;assert.equal(demoSupportWindow(room,p,'B'),null);
});
