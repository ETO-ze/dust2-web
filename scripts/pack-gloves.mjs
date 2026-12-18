import {writeBundle} from './pack-cosmetic-store.mjs';
import {equipmentFiles} from '../client/equipment-import.js';
import {importBundle} from '../client/equipment-zip.js';
import {gloveFiles} from '../shared/gloves.js';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {openAsBlob} from 'node:fs';
import {join} from 'node:path';
import {strict as assert} from 'node:assert';

const [root,output]=process.argv.slice(2);
if(!root||!output)throw Error('Usage: node scripts/pack-gloves.mjs STORE GLOVES.zip');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const entry=(key,data)=>['/'+key,{size:data.length,data,etag:'"'+hash(data)+'"'}];
const entries=[],catalog={version:1,objects:{}};
const known=equipmentFiles();
const pairs=new Set(gloveFiles().map(f=>f.path));
for(const [key,item] of known){
  if(!pairs.has(item.model))continue;
  const data=await readFile(join(root,key));
  assert.equal(hash(data),item.sha256);
  assert.equal(data.length,item.bytes);
  entries.push(entry(key,data));
  catalog.objects[key]={bytes:item.bytes,sha256:item.sha256};
}
assert.equal(entries.length,pairs.size);
const revision=hash(JSON.stringify(catalog));
entries.unshift(entry('catalog.json',Buffer.from(JSON.stringify({...catalog,revision})+'\n')));
const bundle=await writeBundle(entries,output);
const checked=await importBundle(await openAsBlob(output),known,{saved:async()=>false,save:async()=>{}});
assert.equal(checked.written,pairs.size);
assert.equal(checked.skipped,0);
console.log(JSON.stringify({revision,...bundle,checked}));
