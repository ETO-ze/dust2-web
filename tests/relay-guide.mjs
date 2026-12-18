import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildGuide,checkSnapshot,publishGuide} from '../scripts/render-relay-guide.mjs';

test('the offline guide embeds inert data, binary icon and one verified template',()=>{
  const value='</script><strong>$&</strong>';
  const template='<i>@FAV@</i><script type="application/json">@DATA@</script>';
  const html=buildGuide(template,{value},Buffer.from('demo'));
  assert.ok(html.includes('<i>ZGVtbw==</i>'));
  assert.equal(html.includes('<strong>'),false);
  assert.equal(JSON.parse(html.split('application/json">')[1].split('</script>')[0]).value,value);
  assert.throws(()=>buildGuide(template+template,{},Buffer.from('x')),/template/);
});

test('a missing release sample or partial portable rerun cannot be marked as verified',()=>{
  const base={build:{maps:1},mapSignatures:{de_test:'d'.repeat(64)},panels:[{
    ship:true,rows:1,group:'standard',options:{cases:['opening'],seeds:[44],seconds:60}
  }],replays:[{map:'de_test',seed:44,mode:'opening',panel:'standard',seconds:57,routeFailures:0,events:[]}]};
  assert.doesNotThrow(()=>checkSnapshot(base));
  for(const mutate of [
    d=>d.panels[0].ship=false,d=>d.panels[0].rows=2,d=>d.replays[0].seed=45,
    d=>d.replays.push(d.replays[0]),d=>d.replays[0].seconds=100,
    d=>d.replays[0].map='unknown',d=>d.replays[0].events.push({kind:'catch',actor:'T1',number:1,ms:150})
  ]){
    const d=structuredClone(base);mutate(d);
    assert.throws(()=>checkSnapshot(d));
  }
});

const outputs=new Map([['relay-validation.json','{}\n'],['使用说明.html','手套与道具\n']]);
async function fixture(t){
  const folder=await mkdtemp(join(tmpdir(),'relay-handbook-'));
  t.after(async()=>{
    for(const f of outputs.keys())await unlink(join(folder,f)).catch(e=>{if(e.code!=='ENOENT')throw e;});
    await rmdir(folder);
  });
  return folder;
}

test('offline guide checks free allocation blocks before creating any output',async t=>{
  const folder=await fixture(t);
  // 3 + 16 bytes need 3 blocks on an 8-byte test volume.
  await assert.rejects(publishGuide(folder,outputs,{space:async()=>({bsize:8,bavail:2})}),{code:'ENOSPC'});
  assert.deepEqual(await readdir(folder),[]);
  await publishGuide(folder,outputs,{space:async()=>({bsize:8,bavail:3})});
  for(const [name,body] of outputs)assert.equal(await readFile(join(folder,name),'utf8'),body);
});

test('a mid-write error rolls back both new outputs and a retry can complete',async t=>{
  const folder=await fixture(t);
  let writes=0;
  await assert.rejects(publishGuide(folder,outputs,{write:async(file,body)=>{
    if(++writes===1)return file.writeFile(body);
    await file.writeFile('partial');
    throw Object.assign(Error('No room left'),{code:'ENOSPC'});
  }}),{code:'ENOSPC'});
  assert.equal(writes,2);
  assert.deepEqual(await readdir(folder),[]);
  await publishGuide(folder,outputs);
  assert.equal((await readdir(folder)).length,2);
});

test('offline publication refuses to replace a file created after preflight',async t=>{
  const folder=await fixture(t),saved=join(folder,'使用说明.html');
  await assert.rejects(publishGuide(folder,outputs,{write:async(file,body)=>{
    await file.writeFile(body);
    await writeFile(saved,'existing guide',{flag:'wx'});
  }}),{code:'EEXIST'});
  assert.deepEqual(await readdir(folder),['使用说明.html']);
  assert.equal(await readFile(saved,'utf8'),'existing guide');
  await assert.rejects(publishGuide(folder,outputs),/Already exists/);
  assert.deepEqual(await readdir(folder),['使用说明.html']);
});

test('rollback leaves an intervening replacement owned by someone else untouched',async t=>{
  const folder=await fixture(t),saved=join(folder,'relay-validation.json');
  let n=0;
  await assert.rejects(publishGuide(folder,outputs,{write:async(file,body)=>{
    if(++n===1)return file.writeFile(body);
    await unlink(saved);
    await writeFile(saved,'replacement',{flag:'wx'});
    throw Error('interrupted');
  }}),/interrupted/);
  assert.deepEqual(await readdir(folder),['relay-validation.json']);
  assert.equal(await readFile(saved,'utf8'),'replacement');
});
