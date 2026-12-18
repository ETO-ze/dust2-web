import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {GameRoom} from '../server/game.js';
import {startGameServer} from '../server/index.js';
import {DEFAULT_GLOVE,GLOVES,getGlove,gloveFiles,normalizeGloveLoadout} from '../shared/gloves.js';
import {roomGloveIds} from '../shared/room-cosmetics.js';
import {gearFiles} from '../client/saved-gear.js';
import {equipmentFiles} from '../client/equipment-import.js';
import {applyGear,currentGear,normalizeGear,readPresets,updatePreset} from '../client/gear-profiles.js';
import {createPreferenceStore} from '../client/persistence.js';
import {readRoomAppearance,queryRoomAppearance} from '../client/room-skin-preload.js';
import {arrivalPlan} from '../client/room-stream.js';
import {isPackagedAgentPath,packagedAgentAssets} from '../shared/packaged-agent-assets.js';
import {cosmeticObjectPath} from '../shared/cosmetic-objects.js';

const gloves={CT:'glove-10048',T:'glove-10033'};
const alt='glove-10066';
test('each complete glove pair is a distinct verified download, with one preview and a fallback',()=>{
  assert.equal(DEFAULT_GLOVE,'glove-10038');
  assert.ok(GLOVES.length>=4);
  const files=gloveFiles(),offline=equipmentFiles(),packaged=packagedAgentAssets();
  assert.equal(files.length,2*GLOVES.length);
  assert.equal(new Set(files.map(f=>f.path)).size,files.length);
  assert.ok(GLOVES.every(g=>g.wear===g.wearMin&&getGlove(g.id)===g));
  for(const f of files){
    assert.equal(offline.get(cosmeticObjectPath(f.path,f.sha256))?.model,f.path);
    assert.ok(isPackagedAgentPath(f.path));
    assert.deepEqual(packaged.find(x=>x.path===f.path),f);
  }
  assert.ok(!isPackagedAgentPath('assets/characters-cs2/gloves/glove-99999.glb'));
  for(const invalid of [null,'toString','../misc.glb',{id:alt},123,['glove-10038']]){
    assert.deepEqual(normalizeGloveLoadout({T:invalid,CT:alt}),{T:DEFAULT_GLOVE,CT:alt});
  }
});

test('older presets retain the embedded default, new presets restore both sides and deduplicate cached pairs',()=>{
  const data=new Map(),storage=createPreferenceStore({
    getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)
  });
  assert.deepEqual(normalizeGear({}).gloves,{CT:DEFAULT_GLOVE,T:DEFAULT_GLOVE});
  const gear=normalizeGear({gloves});
  updatePreset(0,{name:'日常',gear},storage);
  applyGear(readPresets(storage)[0].gear,storage);
  assert.deepEqual(currentGear(storage).gloves,gloves);
  const cached=pair=>gearFiles({gloves:pair}).filter(f=>f.model.includes('/gloves/')).map(f=>f.sha256);
  assert.deepEqual(cached(gloves),Object.values(gloves).map(id=>getGlove(id).sha256));
  assert.deepEqual(cached({T:alt,CT:alt}),[getGlove(alt).sha256]);
});

test('room preloads only catalog pairs used in this match and ignores injected file names',()=>{
  const appearance=readRoomAppearance({gloveIds:[alt,alt,'../../../url',null,'__proto__',gloves.CT]});
  assert.deepEqual(appearance.gloveIds,[alt,gloves.CT]);
  const plan=arrivalPlan({appearance,ownGloves:[gloves.CT],ownActive:[],ownReserve:[],ownAgents:[],
    sides:['CT'],deathmatch:true});
  assert.deepEqual(plan.gloves,[gloves.CT,alt]);
  assert.deepEqual(plan.required.map(r=>r.model),plan.gloves.map(id=>getGlove(id).model));
  assert.ok(!plan.gloves.includes(gloves.T));
});

test('a seat change and halftime use the correct pair without leaking the inactive choice',()=>{
  const room=new GameRoom('GLOVES',{bots:0});
  const player=room.addHuman(null,{name:'Wardrobe',team:'T',gloves});
  const snap=()=>room.snapshot({drainEvents:false}).players.find(p=>p.id===player.id);
  assert.equal(snap().gloveId,gloves.T);
  assert.equal(snap().gloves,undefined);
  assert.deepEqual(roomGloveIds(room),[gloves.T]);
  for(const [side,id] of [['CT','__proto__'],['auto',alt],['T',{id:alt}],['CT','https://invalid.example/pair.glb']]){
    assert.equal(room.equipGlove(player.id,side,id).ok,false);
  }
  assert.deepEqual(player.gloves,gloves);
  assert.ok(room.equipGlove(player.id,'CT',alt).ok);
  assert.equal(snap().gloveId,gloves.T);
  assert.ok(room.takeSeat(player.id,'CT',0).ok);
  assert.equal(snap().gloveId,alt);
  room.pendingTransition={swapSides:true,resetMoney:null};
  room.startRound();
  assert.equal(snap().team,'T');
  assert.equal(snap().gloveId,gloves.T);
});

test('two clients see live changes, approved identifiers and versioned preflight revisions',{timeout:15000},async t=>{
  const app=await startGameServer({port:0,host:'127.0.0.1'});
  const peers=[],room='GLOVEQA',url='ws://127.0.0.1:'+app.port+'/ws';
  t.after(async()=>{for(const s of peers)s.terminate();await app.close();});
  const receive=(socket,accept)=>new Promise((resolve,reject)=>{
    function clean(){clearTimeout(timer);socket.off('message',handle);}
    function handle(data){
      const msg=JSON.parse(data);
      if(accept(msg)){clean();resolve(msg);}
      else if(msg.type==='error'){clean();reject(Error(msg.code));}
    }
    const timer=setTimeout(()=>{clean();reject(Error('Timed out waiting for glove synchronization'));},6000);
    socket.on('message',handle);
  });
  async function join(team){
    const s=new WebSocket(url);peers.push(s);
    await once(s,'open',{signal:AbortSignal.timeout(4000)});
    const joined=receive(s,m=>m.type==='welcome');
    s.send(JSON.stringify({type:'join',name:team,room,team,bots:0,mode:'deathmatch',gloves,cosmeticProtocol:2}));
    return {s,id:(await joined).id};
  }
  const a=await join('T'),b=await join('CT');
  const lookup=cosmeticProtocol=>queryRoomAppearance(url,room,{cosmeticProtocol,Socket:WebSocket,signal:AbortSignal.timeout(4000)});
  const legacy=await lookup(1),before=await lookup(2);
  assert.equal(legacy.gloveIds,undefined);
  assert.deepEqual(before.gloveIds,[gloves.T,gloves.CT]);
  const invalid=receive(b.s,m=>m.type==='error');
  b.s.send(JSON.stringify({type:'equipGlove',team:'CT',glove:'../../model.glb'}));
  assert.equal((await invalid).code,'GLOVE_REJECTED');
  const ack=receive(a.s,m=>m.type==='gloveEquipped');
  const changed=receive(b.s,m=>m.type==='snapshot'&&m.players.some(p=>p.id===a.id&&p.gloveId===alt));
  const hint=receive(b.s,m=>m.type==='cosmeticHints'&&m.gloveIds?.includes(alt));
  a.s.send(JSON.stringify({type:'equipGlove',glove:alt,team:'T',playerId:b.id}));
  const [reply,snap,notice]=await Promise.all([ack,changed,hint]);
  assert.equal(reply.glove,alt);
  assert.equal(snap.players.find(p=>p.id===b.id).gloveId,gloves.CT);
  assert.deepEqual(notice.gloveIds,[gloves.CT,alt]);
  const after=await lookup(2);
  assert.deepEqual(after.gloveIds,notice.gloveIds);
  assert.notEqual(after.revision,before.revision);
  assert.equal((await lookup(1)).revision,legacy.revision);
});
