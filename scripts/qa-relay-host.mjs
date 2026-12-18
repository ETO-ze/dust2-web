/** Exercise a packaged gateway over loopback. One fresh gateway per map keeps
 * this independent of slot limits and live player connections. */
import {strict as assert} from 'node:assert';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {WebSocket} from 'ws';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {localEquipmentSource} from '../server/cosmetic-store.js';

const [store,target]=process.argv.slice(2);
if(!store)throw Error('Expected <equipment.zip|directory> [installed-host]');
const host=target?path.resolve(target):fileURLToPath(new URL('../',import.meta.url));
const source=await localEquipmentSource(store);
const release=JSON.parse(await readFile(path.join(host,'relay-release.json')));
assert.equal(release.version,CLIENT_BUILD);
assert.equal(source.revision,release.revision);
const totals={maps:0,websockets:0,media:0,files:0,bytes:0};
async function checkMap(id){
  const signal=AbortSignal.timeout(150000);
  const child=fork(path.join(host,'server/performance-maps.js'),[],{
    cwd:host,windowsHide:true,execArgv:[],silent:true,
    env:{...process.env,PORT:'0',HOST:'127.0.0.1',PERF_GAME_DIST:path.join(host,'dist'),
      PERF_MAP_ROOT:path.join(host,'maps-v1'),PERF_PUBLIC_DIR:path.join(host,'public'),
      DUSK_ROOMS_PER_MAP:'2',PERF_QUALITY_MAP_LIBRARY:'',PERF_QUALITY_TRANSPORT:'',PERF_ASSET_BASE_URL:'',DUST2_COSMETIC_BASE_URL:'',
      DUSK_EQUIPMENT_DIRECTORY:source.directory||'',DUSK_EQUIPMENT_ARCHIVE:source.archive||'',
      DUSK_EQUIPMENT_REVISION:release.revision,DUSK_EQUIPMENT_VERIFY:'first-use'}
  });
  let stderr='',ws;
  child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-2000);});
  const exit=once(child,'exit');
  try{
    const start=await Promise.race([once(child.stdout,'data',{signal}),exit.then(()=>{throw Error('Gateway quit early '+stderr);})]);
    const base=String(start[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    assert.ok(base);
    const get=async (name,headers={})=>{
      const url=new URL(name,base);
      assert.equal(url.origin,new URL(base).origin);
      const res=await fetch(url,{headers,signal,redirect:'error'});
      assert.equal(res.status,200,name);
      return res;
    };
    const json=async key=>(await get(key)).json();
    async function check(name,sha256,bytes){
      const res=await get(name,{'Accept-Encoding':'br, gzip'});
      let size=0;
      const hash=createHash('sha256');
      for await(const block of res.body){size+=block.length;hash.update(block);}
      if(bytes!==undefined)assert.equal(size,bytes,name);
      assert.equal(hash.digest('hex'),sha256,name);
      totals.bytes+=size;totals.files++;
    }
    if(!totals.maps){
      const html=await (await get('/')).text();
      const bundle=[...html.matchAll(/(?:src|href)="(\/perf\/assets\/[^"]+)"/g)];
      assert.ok(bundle.length,'Lobby bundle missing');
      const shell={files:0,identity:0,br:0,gzip:0};
      for(const name of ['/',...bundle.map(m=>m[1])]){
        const raw=await readFile(path.join(host,'dist',name==='/'?'scripts/maps/mode-ui/index.html':name.slice(6)));
        shell.files++;
        const validators=new Set();
        for(const coding of ['br','gzip','identity']){
          const res=await get(name,{'Accept-Encoding':coding});
          const encoding=res.headers.get('content-encoding')||'identity';
          assert.ok([coding,'identity'].includes(encoding));
          assert.deepEqual(Buffer.from(await res.arrayBuffer()),raw,name);
          assert.ok(Number(res.headers.get('content-length'))>0);
          shell[coding]+=Number(res.headers.get('content-length'));
          if(encoding===coding)validators.add(res.headers.get('etag'));
        }
        if(name==='/'&&release.transport)assert.equal(validators.size,3);
      }
      if(release.transport)assert.ok(shell.br<shell.identity&&shell.gzip<shell.identity);
      totals.shell=shell;
      for(const name of ['sw.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png'])await (await get(name)).arrayBuffer();
      const media=new Map();
      for(const suffix of ['','-mobile']){
        const list=await json('perf/assets/asset-manifest'+suffix+'.json');
        for(const f of list.files)media.set(f.path,f);
      }
      assert.equal(media.size,release.media.objects);
      const entries=[...media.values()];
      let cursor=0;
      const worker=async()=>{
        while(cursor<entries.length){
          const f=entries[cursor++];
          await check('perf/'+f.path,f.sha256,f.bytes);
          totals.media++;
        }
      };
      await Promise.all(Array.from({length:5},worker));
      assert.equal(totals.bytes,release.media.bytes);
      console.log('Media verified',totals.media,totals.bytes);
    }
    const play='perf/play/'+id+'/';
    assert.match(await (await get(play+'?engine=1')).text(),/<base href="\/perf\/">/);
    const config=await json(play+'private-map.json');
    assert.equal(config.mapId,id);
    const maps=(await json('perf/catalog.json')).maps;
    const record=maps.find(m=>m.id===id);
    assert.equal(record.gameplayHashes['physics.f32'],config.physicsSha256);
    for(const key of ['metadataUrl','navUrl','physicsUrl','maskUrl','groupsUrl','policyUrl']){
      const name=config[key],item=path.posix.basename(new URL(name,base).pathname);
      assert.ok(record.gameplayHashes[item],key);
      await check(name,record.gameplayHashes[item]);
    }
    const dir='perf/maps/'+id+'/';
    const render=await json(dir+'render-manifest.json');
    for(const f of render.files)await check(dir+'render/'+f.path+'?v='+f.sha256,f.sha256,f.bytes);
    await (await get('perf/radars/'+id+'.png')).arrayBuffer();
    ws=new WebSocket(base.replace('http:','ws:')+play+'ws');
    await once(ws,'open',{signal});
    const reply=once(ws,'message',{signal});
    ws.send(JSON.stringify({type:'join',name:'QA',room:'QA9MAP',visibility:'private',bots:0,mode:'defuse',
      team:'CT',clientBuild:CLIENT_BUILD,mapId:id,mapSignature:config.mapSignature,physicsSha256:config.physicsSha256}));
    const welcome=JSON.parse((await reply)[0].toString());
    assert.equal(welcome.type,'welcome',welcome.message);
    assert.equal(welcome.classicFeel,false);
    assert.equal(welcome.relayProtocol,1);
    assert.equal(welcome.livePassProtocol,1);
    assert.equal(welcome.mapId,id);
    const health=await json(play+'health');
    assert.equal(health.rooms,1);
    assert.equal(health.maxRooms,2);
    assert.equal(health.humans,1);
    totals.maps++;totals.websockets++;
    console.log(id,render.files.length,'render files, WebSocket OK');
  }catch(e){
    console.error(id,stderr);
    throw e;
  }finally{
    ws?.terminate();
    if(child.connected)child.disconnect();
    await exit;
  }
}
for(const {id} of PERFORMANCE_MAPS)await checkMap(id);
assert.equal(totals.maps,release.maps);
console.log(JSON.stringify(totals));
