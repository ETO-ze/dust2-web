// Verify the exact sealed map files, not just the counters in Blender.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {brotliDecompressSync,gunzipSync} from 'node:zlib';
import {verifyAtelier} from '../../client/atelier-materials.js';

const [previous, staged, report] = process.argv.slice(2);
const json = async path => JSON.parse(await readFile(path,'utf8'));
const hash = data => createHash('sha256').update(data).digest('hex');
const base = await json(join(previous,'catalog.json'));
const next = await json(join(staged,'catalog.json'));
assert.equal(base.schemaVersion,next.schemaVersion);
assert.equal(new Set(next.maps.map(m=>m.id)).size,9);
assert.deepEqual(base.maps.map(map=>map.id),next.maps.map(map=>map.id));
const summary={gameplayFiles:0,renderFiles:0,rows:[]};
for (const [i, updated] of next.maps.entries()) {
  const old=base.maps[i], id=updated.id, folder=join(staged,id);
  assert.deepEqual(updated.gameplayHashes,old.gameplayHashes);
  assert.equal(updated.gameplaySha256,old.gameplaySha256);
  assert.notEqual(updated.renderSha256,old.renderSha256);
  assert.deepEqual(await json(join(folder,'READY.json')),updated);
  for (const [file,digest] of Object.entries(updated.gameplayHashes)) {
    const path=file==='entity-collision-policy.json'?join(folder,file):join(folder,'compiled',file);
    assert.equal(hash(await readFile(path)),digest,id+'/'+file);
    summary.gameplayFiles++;
  }
  const sealed=await json(join(folder,'render-manifest.json'));
  assert.equal(sealed.files.find(file=>file.path==='map.gltf').sha256,updated.renderSha256);
  for (const f of sealed.files) {
    const p=join(folder,'render',f.path);
    const data=await readFile(p);
    assert.equal(hash(data),f.sha256);
    assert.equal(data.length,f.bytes);
    if (f.path==='map.gltf'||f.path==='map.bin') {
      assert.equal(hash(brotliDecompressSync(await readFile(p+'.br'))),f.sha256);
      assert.equal(hash(gunzipSync(await readFile(p+'.gz'))),f.sha256);
    }
    summary.renderFiles++;
  }
  const doc=await json(join(folder,'render/map.gltf'));
  assert.equal(doc.extras.outputTriangles,updated.triangles);
  const a=verifyAtelier(doc,id);
  assert.ok(a);
  const bin=await readFile(join(folder,'render/map.bin'));
  const view=index=>{
    const v=doc.bufferViews[index];
    return bin.subarray(v.byteOffset,v.byteOffset+v.byteLength);
  };
  assert.equal(view(a.tileView).toString('ascii',8,12),'WEBP');
  const ambientBytes=a.dimensions.reduce((m,x)=>x*m);
  const depthBytes=a.resolution**2*2;
  for (const [index,bytes] of [[a.ambientView,ambientBytes],[a.sunView,depthBytes]]) {
    assert.equal(gunzipSync(view(index),{maxOutputLength:bytes}).length,bytes);
  }
  const coating=a.layers.length*a.side**2*2;
  summary.rows.push({map:id,triangles:[old.triangles,updated.triangles],
    drawBatches:[old.drawBatches,updated.drawBatches],brotliBytes:[old.brotliBytes,updated.brotliBytes],
    layers:a.layers.map(l=>l.kind),desktopBytes:Math.ceil(coating*4/3)+depthBytes+ambientBytes,
    compactBytes:Math.ceil(coating/3)+ambientBytes,renderSha:updated.renderSha256});
}
assert.equal(summary.gameplayFiles,54);
await writeFile(report,JSON.stringify(summary,null,2));
console.log('Verified',summary.rows.length,'maps,',summary.gameplayFiles,'gameplay files,',summary.renderFiles,'render files.');
