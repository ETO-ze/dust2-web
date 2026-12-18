import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {mountEquipment} from '../server/cosmetic-store.js';
import {join} from 'node:path';
import {writeBundle} from '../scripts/pack-cosmetic-store.mjs';
import {createCatalog} from '../scripts/build-cosmetic-store.mjs';
import {directory,importBundle,inspectBundle} from '../client/equipment-zip.js';
import {equipmentFiles} from '../client/equipment-import.js';
import base from '../shared/base-music.json' with {type:'json'};
import {MUSIC_KITS} from '../shared/music-kits.js';

const digest=b=>createHash('sha256').update(b).digest('hex');
const pair=(key,data)=>['/'+key,{data,size:data.length,etag:'"'+digest(data)+'"'}];

test('offline allowlist matches every asset in the complete release including shared cues',async()=>{
  const disk=JSON.parse(await readFile(new URL('../public/assets/audio/music/manifest.json',import.meta.url)));
  assert.deepEqual(base,disk.kits);
  const {catalog}=createCatalog(base);
  const files=equipmentFiles();
  assert.equal(files.size,Object.keys(catalog.objects).length);
  assert.equal(catalog.music.length,Object.keys(MUSIC_KITS).length-1);
  for(const [path,info] of Object.entries(catalog.objects)){
    const match=files.get(path);
    assert.equal(match?.sha256,info.sha256,path);
    assert.equal(match.bytes,info.bytes);
  }
});

async function fixture(t){
  const work=await mkdtemp(join(tmpdir(),'equipment-bundle-'));
  t.after(()=>rm(work,{recursive:true,force:true}));
  const assets=[Buffer.from('ABC'.repeat(65536)),Buffer.from('preview'),Buffer.from('music')];
  const entries=[],known=new Map(),catalog={version:1,objects:{}};
  for(const [i,data] of assets.entries()){
    const sha256=digest(data),key='objects/'+sha256.slice(0,2)+'/'+sha256+['.glb','.webp','.mp3'][i];
    catalog.objects[key]={bytes:data.length,sha256};
    entries.push(pair(key,data));
    known.set(key,{model:'assets/file'+i,...catalog.objects[key]});
  }
  const meta={...catalog,revision:digest(JSON.stringify(catalog))};
  entries.unshift(pair('catalog.json',Buffer.from(JSON.stringify(meta)+'\n')));
  const dest=join(work,'gear.zip');
  const stats=await writeBundle(entries,dest);
  const bytes=await readFile(dest);
  assert.equal(digest(bytes),stats.sha256);
  assert.equal(stats.bytes,bytes.length);
  assert.ok(bytes.length<assets[0].length/10);
  await assert.rejects(writeBundle(entries,dest),{code:'EEXIST'});
  return {known,bytes,file:new Blob([bytes]),assets,dest,revision:meta.revision};
}

test('ZIP import uses stored and compressed files, cancellation resumes without duplicate writes',async t=>{
  const {known,file,assets}=await fixture(t);
  const installed=new Map();
  const aborter=new AbortController();
  const receive={saved:async f=>installed.has(f.sha256),save:async(f,b,mime)=>{
    assert.equal(digest(b),f.sha256);
    assert.equal(installed.has(f.sha256),false);
    installed.set(f.sha256,mime);
  }};
  await assert.rejects(importBundle(file,known,{...receive,signal:aborter.signal,
    onProgress:p=>{if(p.done===1)aborter.abort();}}),{name:'AbortError'});
  assert.equal(installed.size,1);
  const done=await importBundle(file,known,receive);
  assert.deepEqual(done,{written:2,reused:1,skipped:0,bytes:assets.reduce((n,a)=>n+a.length,0)});
  assert.deepEqual([...installed.values()],['model/gltf-binary','image/webp','audio/mpeg']);
  assert.equal((await importBundle(file,known,receive)).written,0);
  known.delete(known.keys().next().value);
  assert.equal((await importBundle(file,known,receive)).skipped,1);
});

test('ZIP rejects corruption, wrong offsets, inflated sizes and unexpected keys without caching them',async t=>{
  const {known,bytes,file}=await fixture(t);
  const entries=[...(await directory(file)).values()];
  await assert.rejects(inspectBundle(file.slice(0,file.size-2),known));
  await assert.rejects(inspectBundle(file,new Map()));
  for(const pos of [entries[0].start+30,entries[1].start+18,entries[1].data+10,entries[2].data,bytes.length-6]){
    const bad=Buffer.from(bytes);
    bad[pos]^=7;
    const saved=[];
    await assert.rejects(importBundle(new Blob([bad]),known,{saved:()=>false,save:f=>saved.push(f)}));
    assert.ok(saved.length<=(pos===entries[2].data?1:0));
  }
  const bad=Buffer.from(bytes);
  const key=entries[1].name;
  bad.write('../outside/',bad.lastIndexOf(key));
  await assert.rejects(directory(new Blob([bad])));
});

const zipEnv=f=>({DUSK_EQUIPMENT_ARCHIVE:f.dest,DUSK_EQUIPMENT_REVISION:f.revision});
async function serveZip(t,env){
  const indexed=[];
  const mount=await mountEquipment(env,(i,n)=>indexed.push([i,n]));
  assert.equal(mount.count,3);
  assert.deepEqual(indexed,[[1,3],[2,3],[3,3]]);
  const server=createServer(async(req,res)=>{
    if(!await mount.handle(req,res))res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  return 'http://127.0.0.1:'+server.address().port+mount.base;
}

test('mounted ZIP and directory stores expose the same pinned objects, ranges and cache policy',async t=>{
  const f=await fixture(t),env=zipEnv(f);
  await assert.rejects(mountEquipment({...env,DUSK_EQUIPMENT_DIRECTORY:'other'}),/one|both/i);
  await assert.rejects(mountEquipment({...env,DUSK_EQUIPMENT_REVISION:'1'.repeat(64)}),/revision/i);
  const url=await serveZip(t,env);
  const index=await fetch(url+'catalog.json');
  assert.equal(index.headers.get('cache-control'),'no-cache');
  assert.equal((await index.json()).revision,f.revision);
  for(const [i,key] of [...f.known.keys()].entries()){
    await Promise.all([0,1,2,3].map(async start=>{
      const res=await fetch(url+key,{headers:{Range:'bytes='+start+'-5'}});
      assert.equal(res.status,206);
      assert.match(res.headers.get('cache-control'),/immutable/);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()),f.assets[i].subarray(start,6));
    }));
    const tag='"'+f.known.get(key).sha256+'"';
    assert.equal((await fetch(url+key,{headers:{'If-None-Match':tag}})).status,304);
  }
  const key=f.known.keys().next().value;
  await writeFile(f.dest,Buffer.alloc(80));
  assert.equal((await fetch(url+key)).status,503);
});

test('on-demand ZIP verification rejects altered bytes before HEAD, 304 or partial responses',async t=>{
  const f=await fixture(t),env=zipEnv(f),key=[...f.known.keys()][2];
  const entry=(await directory(f.file)).get(key);
  f.bytes[entry.data]^=1;
  await writeFile(f.dest,f.bytes);
  await assert.rejects(mountEquipment(env),/digest/i);
  const url=await serveZip(t,{...env,DUSK_EQUIPMENT_VERIFY:'first-use'});
  for(const init of [{method:'HEAD'},{headers:{Range:'bytes=0-1'}},{headers:{'If-None-Match':'*'}}]){
    const res=await fetch(url+key,init);
    assert.equal(res.status,503);
    assert.equal(res.headers.get('etag'),null);
    assert.equal((await res.arrayBuffer()).byteLength,0);
  }
  const valid=await fetch(url+[...f.known.keys()][0]);
  assert.deepEqual(Buffer.from(await valid.arrayBuffer()),f.assets[0]);
});
