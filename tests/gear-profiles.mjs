import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPreferenceStore} from '../client/persistence.js';
import {catalogPlan,musicFiles,installCatalog} from '../client/catalog-install.js';
import {readPresets,updatePreset,currentGear,applyGear,normalizeGear,PRESET_KEY,GEAR_KEYS} from '../client/gear-profiles.js';
import {gearFiles} from '../client/saved-gear.js';
import {musicInfo} from '../client/match-audio.js';
import {SKINS} from '../shared/skins.js';
import {AGENT_CATALOG} from '../shared/agents.js';

function fixture(){
  const data=new Map();
  const storage={
    getItem:key=>data.get(key)??null,
    setItem(key,value){if(this.full===key)throw Error('quota');data.set(key,value);},
    removeItem:key=>data.delete(key),
  };
  return {data,storage,store:createPreferenceStore(storage)};
}
test('three local slots round trip both teams and remove a slot without changing the active look',()=>{
  const {storage,store}=fixture();
  const base=currentGear(store);
  const {weapon,id}=SKINS.find(s=>s.weapon==='awp'&&s.id!==base.skins.awp);
  const ct=AGENT_CATALOG.find(a=>a.team==='CT'&&a.id!==base.agents.CT);
  const gear=normalizeGear({agents:{CT:ct.id},music:'none',skins:{[weapon]:id}});
  assert.equal(gear.skins.awp,id);
  assert.equal(gear.agents.CT,ct.id);
  assert.equal(gear.music,'none');
  for(let i=0;i<3;i++)updatePreset(i,{name:'  周末\u0000 '+i,gear},store);
  const slots=readPresets(createPreferenceStore(storage));
  assert.equal(slots.length,3);
  assert.deepEqual(slots[0],{name:'周末 0',gear});
  assert.deepEqual(currentGear(store),base);
  applyGear(slots[2].gear,store);
  updatePreset(2,null,store);
  assert.deepEqual(currentGear(createPreferenceStore(storage)),gear);
  assert.equal(readPresets(store)[2],null);
  assert.throws(()=>updatePreset(3,null,store),RangeError);
});
test('unknown items, URLs, bad teams and extra slots in a restored backup cannot enter the catalog',()=>{
  const {store}=fixture();
  const bad='https://untrusted.invalid/f.glb';
  const gear={music:bad,skins:{knife:bad},agents:{CT:AGENT_CATALOG.find(a=>a.team==='T').id},loadout:{T:{rifles:[bad]}}};
  store.setItem(PRESET_KEY,JSON.stringify({0:{name:'\u202e'.repeat(8)+'🙂'.repeat(24),gear},3:{gear}}));
  const [safe,...rest]=readPresets(store);
  assert.deepEqual(rest,[null,null]);
  assert.equal(Array.from(safe.name).length,18);
  assert.deepEqual(safe.gear,normalizeGear(null));
  assert.equal(JSON.stringify(gearFiles(safe.gear)).includes('untrusted'),false);
});
test('a failed multi-key change restores both copies including absent keys, and retains the previous memory value',()=>{
  const {store,data,storage}=fixture();
  store.setItem(GEAR_KEYS.music,'none');
  store.setItem(GEAR_KEYS.agents,'{}');
  const prior=new Map(data),before=currentGear(store);
  storage.full=GEAR_KEYS.loadout;
  assert.throws(()=>applyGear({music:'vicetone_01'},store),/存储/);
  assert.deepEqual(data,prior);
  assert.deepEqual(currentGear(store),before);
  assert.equal(createPreferenceStore(undefined).setItem('a','b'),false);
  storage.full=null;
  storage.setItem(GEAR_KEYS.music,'vicetone_01');
  store.invalidate(GEAR_KEYS.music);
  assert.equal(currentGear(store).music,'vicetone_01');
});
test('files shared by both teams or multiple cues use one hash, and no music needs no audio files',async()=>{
  const none=await musicInfo('none');
  assert.deepEqual(musicFiles(none),[]);
  const base=gearFiles();
  assert.ok(base.length>0);
  const kit=await musicInfo('vicetone_01');
  const clips=musicFiles(kit);
  assert.ok(clips.some(f=>f.sha256===kit.cues.startAction.sha256));
  const list=gearFiles({clips:[...Object.values(kit.cues),kit.cues.mvp]});
  const seen=new Set(base.map(f=>f.sha256));
  const plan=catalogPlan([...list,...list],seen);
  assert.equal(plan.files.length,list.length);
  assert.equal(plan.missing.length,new Set(clips.map(f=>f.sha256)).size);
  assert.ok(plan.totalBytes>plan.bytes&&plan.bytes>0);
  assert.equal((await installCatalog([])).bytes,0);
  const op=new AbortController();op.abort();
  await assert.rejects(installCatalog(list,{signal:op.signal}),{name:'AbortError'});
});
