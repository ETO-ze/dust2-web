import test from 'node:test';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,mkdir,writeFile,readFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {brotliCompressSync,gzipSync} from 'node:zlib';
import {copyMedia,copyMapPayload} from '../scripts/package-relay.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');
async function stage(t){
  const dir=await mkdtemp(join(tmpdir(),'relay-release-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const src=join(dir,'src'),dest=join(dir,'dest');
  await mkdir(join(src,'assets/media'),{recursive:true});
  return {src,dest};
}
const item=(path,data)=>({path,bytes:data.length,sha256:sha(data)});
async function writeList(src,tag,files){
  const totalBytes=files.reduce((n,i)=>n+i.bytes,0);
  await writeFile(join(src,'assets/asset-manifest'+tag+'.json'),JSON.stringify({files,totalBytes}));
}

test('portable host copies the verified union of mobile and desktop media only',async t=>{
  const {src,dest}=await stage(t);
  const a='assets/media/desktop.mp3',b='assets/media/shared.glb';
  await writeFile(join(src,a),'one');await writeFile(join(src,b),'two');
  await writeFile(join(src,'assets/media/private.json'),'do not copy');
  await writeList(src,'',[item(a,'one'),item(b,'two')]);
  await writeList(src,'-mobile',[item(b,'two')]);
  assert.deepEqual(await copyMedia(src,dest),{objects:2,bytes:6});
  assert.equal(await readFile(join(dest,b),'utf8'),'two');
  await assert.rejects(access(join(dest,'assets/media/private.json')));
  await assert.rejects(copyMedia(src,dest),{code:'EEXIST'});
});

test('portable host fails closed on wrong SHA, conflicting releases and path aliases',async t=>{
  const {src,dest}=await stage(t);
  const a='assets/media/sound.mp3';
  await writeFile(join(src,a),'abc');
  await writeList(src,'',[item(a,'abc')]);
  for(const [i,bad] of [item(a,'xxx'),item('assets/../media/a','a'),item('assets/x\\secret','a'),item('file:///b','a')].entries()){
    await writeList(src,'-mobile',[bad]);
    await assert.rejects(copyMedia(src,dest+i),/conflict|unsafe/i);
  }
  await writeList(src,'-mobile',[item(a,'abc')]);
  await writeFile(join(src,a),'xyz');
  await assert.rejects(copyMedia(src,dest),/digest/i);
});

test('the uncompressed, gzip and Brotli map payloads must agree with the indexed digest',async t=>{
  const {src,dest}=await stage(t);
  const name='map.json',a='map v1';
  await writeFile(join(src,name),a);
  await writeFile(join(src,name+'.gz'),gzipSync(a));
  await writeFile(join(src,name+'.br'),brotliCompressSync(a));
  await copyMapPayload(src,dest,name,sha(a));
  assert.equal(await readFile(join(dest,name),'utf8'),a);
  await access(join(dest,name+'.br'));
  await writeFile(join(src,name+'.br'),brotliCompressSync('map v2'));
  await assert.rejects(copyMapPayload(src,dest+'2',name,sha(a)),/digest/i);
});

test('browser text is compressed from the verified bytes, never sourced from stale transport files',async t=>{
  const {copyBrowser}=await import('../scripts/package-relay.mjs');
  const {gunzipSync,brotliDecompressSync}=await import('node:zlib');
  const {src,dest}=await stage(t);
  const key='assets/media/ui-L00pback.js';
  const source=Buffer.from('const caption="准备好，再进房";\n'.repeat(210));
  await writeFile(join(src,key),source);
  await writeFile(join(src,key+'.br'),brotliCompressSync('stale'));
  await writeFile(join(src,key+'.gz'),gzipSync('stale'));
  await writeFile(join(src,'app.json'),'{}');
  await writeFile(join(src,'art.webp'),source);
  await writeFile(join(src,'debug.map'),source);
  const report=await copyBrowser(src,dest);
  assert.equal(report.files,1);
  assert.equal(report.bytes,source.length);
  assert.ok(report.br<report.bytes&&report.gz<report.bytes);
  assert.deepEqual(await readFile(join(dest,key)),source);
  assert.deepEqual(brotliDecompressSync(await readFile(join(dest,key+'.br'))),source);
  assert.deepEqual(gunzipSync(await readFile(join(dest,key+'.gz'))),source);
  for(const name of ['debug.map','art.webp.br','app.json.gz'])await assert.rejects(access(join(dest,name)));
});

test('a portable audio inventory omits the local install folder and both manifests describe the verified copy',async t=>{
  const {src,dest}=await stage(t);
  const key='assets/audio/cs2/manifest.json';
  const meta={source:'Project library',pak:'E:\\local user\\archive\\pak01_dir.vpk',files:['voice.mp3']};
  const raw=JSON.stringify(meta);
  await mkdir(join(src,'assets/audio/cs2'),{recursive:true});
  await writeFile(join(src,key),raw);
  for(const tag of ['','-mobile'])await writeList(src,tag,[item(key,raw)]);
  const stats=await copyMedia(src,dest);
  const saved=await readFile(join(dest,key));
  assert.deepEqual(JSON.parse(saved),{...meta,pak:'pak01_dir.vpk'});
  assert.equal(stats.bytes,saved.length);
  assert.equal(await readFile(join(src,key),'utf8'),raw);
  for(const tag of ['','-mobile']){
    const m=JSON.parse(await readFile(join(dest,'assets/asset-manifest'+tag+'.json')));
    assert.equal(m.totalBytes,saved.length);
    assert.equal(m.files[0].sha256,sha(saved));
    assert.equal(m.files[0].bytes,saved.length);
    assert.equal(m.version,sha(JSON.stringify(m.files)).slice(0,16));
  }
  await writeFile(join(src,key),raw.replace('user','USER'));
  await assert.rejects(copyMedia(src,dest+'2'),/digest/i);
});
