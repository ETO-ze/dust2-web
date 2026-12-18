import test from 'node:test';
import assert from 'node:assert/strict';
import {SKINS,DEFAULT_SKINS,getSkin,normalizeSkinLoadout} from '../shared/skins.js';
import {isPristine,PREFERRED_BLUE} from '../shared/finish-policy.js';
import {filterSkins,knifeFamily,knifeTypes,skinCount} from '../client/skin-library.js';

const local=filterSkins({availability:'local'});
test('every local finish has a unique selectable ID, model, preview and correct animation family',()=>{
  assert.ok(local.length>=1098);
  assert.equal(new Set(SKINS.map(s=>s.id)).size,SKINS.length);
  assert.equal(new Set(local.map(s=>s.modelKey)).size,54);
  assert.equal(new Set(local.map(s=>s.model)).size,local.length);
  assert.equal(new Set(local.map(s=>s.preview)).size,local.length);
  assert.deepEqual(new Set(local.map(s=>s.weapon)),new Set(Object.keys(DEFAULT_SKINS)));
  for(const s of local){
    assert.ok(isPristine(s),s.id);
    assert.equal(getSkin(s.id),s);
    assert.equal(normalizeSkinLoadout({[s.weapon]:s.id})[s.weapon],s.id);
    assert.ok(s.downloadRequired&&!s.isDefault);
    assert.ok(s.bytes>0&&s.previewBytes>0);
    assert.match(s.sha256,/^[a-f0-9]{64}$/);
    assert.match(s.previewSha256,/^[a-f0-9]{64}$/);
    if(s.weapon==='knife'){
      const original=SKINS.find(row=>row.condition==='Vanilla'&&row.animationFamily===s.animationFamily);
      assert.ok(original?.animation&&knifeTypes.has(s.animationFamily),s.id);
      assert.equal(s.animation,original.animation);
    }else assert.equal(s.animation,getSkin(DEFAULT_SKINS[s.weapon]).animation,s.id);
  }
  for(const [weapon,count] of Object.entries(skinCount))assert.equal(filterSkins({weapon}).length,count);
});

test('quality filters are disjoint and the minimum condition is always derived from the allowed wear',()=>{
  const groups=['pristine','minimum','vanilla'].map(availability=>filterSkins({availability}));
  assert.equal(groups.flat().length,SKINS.length);
  assert.equal(new Set(groups.flat()).size,SKINS.length);
  assert.ok(groups[1].length>=43);
  for(const s of groups[1])assert.ok(s.wearMin===s.wear&&s.wear>=.07);
  assert.ok(groups[2].every(s=>!s.paintkit));
});

test('searching by model and alternate number returns one selectable copy',()=>{
  const paired=local.filter(s=>s.otherPaintkits?.length);
  assert.ok(paired.length>=80);
  for(const s of paired)for(const number of s.otherPaintkits){
    const opts={family:knifeFamily(s),weapon:s.weapon,query:'#'+number};
    assert.deepEqual(filterSkins(opts),[s]);
    assert.ok(filterSkins({...opts,query:'#'+s.paintkit}).includes(s));
  }
  assert.equal(knifeTypes.size,22);
  assert.ok(filterSkins({family:'karambit',query:'Sapphire'}).some(s=>s.id==='karambit-sapphire'));
  assert.equal(filterSkins({category:'melee'}).length,skinCount.knife);
  assert.deepEqual(filterSkins({query:'黄金锦鲤 #185'}).map(s=>s.id),['deagle-finish-185']);
  const item=local[0];
  assert.deepEqual(filterSkins({availability:'saved',downloaded:new Set([item.id])}),[item]);
  assert.deepEqual(filterSkins({availability:'equipped',loadout:{[item.weapon]:item.id}}),[item]);
});

test('blue projections are searchable by reference number without claiming a verified seed',()=>{
  const blue=filterSkins({availability:'blue'}).filter(s=>s.projection==='local-blue');
  assert.equal(blue.length,23);
  assert.equal(new Set(blue.map(s=>s.modelKey)).size,blue.length);
  for(const s of blue){
    assert.equal(s.referenceSeed,PREFERRED_BLUE[s.modelKey]);
    assert.equal(s.patternSeed,undefined);
    assert.ok(filterSkins({query:'#'+s.referenceSeed}).includes(s));
    assert.ok(!isPristine({...s,referenceSeed:0}));
    assert.ok(!isPristine({...s,patternSeed:s.referenceSeed}));
  }
});
