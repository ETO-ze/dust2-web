import {buildEffectPack} from '../scripts/effect-pack.mjs';
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {SKINS} from '../shared/skins.js';
import artwork from '../shared/wardrobe-art.json' with {type:'json'};
import {withWardrobeArt} from '../shared/wardrobe-art.js';
import {cosmeticObjectPath} from '../shared/cosmetic-objects.js';
import {hudPlan} from '../shared/hud-assets.js';

test('the real HUD pack includes all four glove previews and the default artwork',async()=>{
 const pack=await buildEffectPack('public',true);
 assert(pack);
 const rows=JSON.parse(Buffer.from(pack.entries,'base64'));
 assert.equal(rows.filter(r=>r[0].includes('/gloves/previews/')).length,4);
 assert.equal(rows.filter(r=>r[0].includes('/wardrobe-r1/')).length,SKINS.filter(s=>s.isDefault).length);
 assert.equal(hudPlan(rows).bytes,pack.source.length);
 assert.equal(hudPlan([['assets/characters-cs2/gloves/previews/custom.webp','a'.repeat(64),112]]),null);
});
test('wardrobe art is keyed to the exact model, not just the item name',()=>{
 const skin=SKINS[0];
 for(const value of [{...skin,id:'nonexistent'},{...skin,sha256:'a'.repeat(64)}]){
   value.preview='fallback';
   assert.equal(withWardrobeArt(value),value);
   assert.equal(value.preview,'fallback');
 }
 assert.equal(cosmeticObjectPath('assets/weapons/wardrobe-r1/invalid.glb',skin.sha256),null);
 assert.equal(cosmeticObjectPath('assets/weapons/wardrobe-r1/extra/id.webp',skin.sha256),null);
});
test('every edition uses the same 640 × 480 transparent stage without adding optional finishes to the HUD',async()=>{
 const base=JSON.parse(await readFile('public/assets/asset-manifest-mobile.json','utf8'));
 const included=new Set(base.files.filter(f=>f.path.startsWith(artwork.directory+'/')).map(f=>f.path));
 assert.equal(Object.keys(artwork.frames).length,SKINS.length);
 for(const item of SKINS){
  assert.equal(item.preview,artwork.directory+'/'+item.id+'.webp');
  assert.equal(included.has(item.preview),!!item.isDefault,item.id);
  assert(cosmeticObjectPath(item.preview,item.previewSha256));
  const img=await readFile('public/'+item.preview);
  assert.equal(img.byteLength,item.previewBytes);
  assert.equal(createHash('sha256').update(img).digest('hex'),item.previewSha256);
  assert.equal(img.toString('ascii',8,16),'WEBPVP8X');
  assert(img[20]&16,'missing alpha '+item.id);
  assert.equal(img.readUIntLE(24,3)+1,640);
  assert.equal(img.readUIntLE(27,3)+1,480);
 }
 assert(hudPlan(SKINS.filter(a=>a.isDefault).map(s=>[s.preview,s.previewSha256,s.previewBytes])));
});
