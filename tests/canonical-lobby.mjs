import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

test('one lobby serves the root, preserves old room invitations and embeds the match and equipment',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'dust2-lobby-'));
  const ui=path.join(root,'scripts/maps/mode-ui');
  await mkdir(ui,{recursive:true});
  await Promise.all([
    writeFile(path.join(root,'catalog.json'),JSON.stringify({maps:[{id:'de_train'}]})),
    writeFile(path.join(ui,'index.html'),'<main>Lobby</main>'),
    writeFile(path.join(root,'private.html'),'<head></head><main>Match</main>'),
    writeFile(path.join(root,'portal-tools.html'),'<main>Settings</main>'),
    writeFile(path.join(root,'sw.js'),'/* updated worker */'),
  ]);
  const server=spawn(process.execPath,['server/performance-maps.js'],{env:{...process.env,PORT:'0',PERF_MAP_ROOT:root,PERF_GAME_DIST:root,PERF_PUBLIC_DIR:root},stdio:['ignore','pipe','inherit','ipc']});
  const closed=once(server,'exit');
  t.after(async()=>{if(server.connected)server.disconnect();await closed;await rm(root,{recursive:true,force:true});});
  const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(10000)});
  const origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const get=(p,headers={})=>fetch(new URL(p,origin),{redirect:'manual',headers});
  assert.equal(await (await get('/')).text(),'<main>Lobby</main>');
  assert.equal(await (await get('/sw.js')).text(),'/* updated worker */');
  for(const entry of ['/perf','/perf/','/index.html','/play/de_train/','/play/de_train/index.html','/perf/play/de_train/']){
    const res=await get(entry+'?room=ROOM42&join=1&matchMode=deathmatch');
    assert.equal(res.status,308);
    const target=new URL(res.headers.get('location'),origin);
    assert.equal(target.pathname,'/');assert.equal(target.searchParams.get('room'),'ROOM42');
    assert.equal(target.searchParams.get('join'),'1');assert.equal(target.searchParams.get('matchMode'),'deathmatch');
    if(entry.includes('de_train'))assert.equal(target.searchParams.get('map'),'de_train');
  }
  const engine='/perf/play/de_train/?engine=1',tools='/perf/tools/?embedded=1&panel=settings';
  for(const url of [engine,tools])assert.equal((await get(url,{'Sec-Fetch-Dest':'document'})).status,308);
  assert.match(await(await get(engine,{'Sec-Fetch-Dest':'iframe'})).text(),/Match/);
  assert.match(await(await get(tools,{'Sec-Fetch-Dest':'iframe'})).text(),/Settings/);
});
