import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {readSnapshot,startCosmeticOrigin} from '../scripts/serve-cosmetic-store.mjs';
import {fetchAssetDownload} from '../client/download-origin.js';

const sha=data=>createHash('sha256').update(data).digest('hex');
const body=Buffer.from('synthetic sound bytes');
const hash=sha(body),key='objects/'+hash.slice(0,2)+'/'+hash+'.mp3';

async function fixture(t){
  const directory=await mkdtemp(path.join(tmpdir(),'cosmetic-origin-'));
  let origin;
  t.after(async()=>{
    if(origin){
      origin.server.closeAllConnections();
      await new Promise(resolve=>origin.server.close(resolve));
    }
    await rm(directory,{force:true,recursive:true});
  });
  async function index(name){
    const catalog={version:1,objects:{[name]:{sha256:hash,bytes:body.length}}};
    const revision=sha(JSON.stringify(catalog));
    await writeFile(path.join(directory,'catalog.json'),JSON.stringify({...catalog,revision}));
    return revision;
  }
  const file=path.join(directory,key);
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(file,body);
  await writeFile(path.join(directory,'other.txt'),'unlisted');
  const revision=await index(key);
  return {file,directory,revision,index,async start(){
    origin=await startCosmeticOrigin({directory,revision});
    return 'http://127.0.0.1:'+origin.server.address().port+'/';
  }};
}

test('cosmetic origin verifies a release before serving, exposes only registered public objects',async t=>{
  const f=await fixture(t);
  const root=await f.start(),get=(name=key,options)=>fetch(root+name,options);
  for(const name of ['','other.txt',key+'?redirect=no',key.replace(/mp3$/,'glb'),'objects/%2fother.txt']){
    assert.equal((await get(name)).status,404);
  }
  assert.equal((await get(key,{method:'PUT'})).status,405);
  assert.equal((await get(key,{method:'OPTIONS'})).status,204);
  const meta=await get('catalog.json');
  assert.equal(meta.headers.get('cache-control'),'no-cache');
  assert.equal((await meta.json()).revision,f.revision);
  const head=await get(key,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-type'),'audio/mpeg');
  assert.equal(head.headers.get('access-control-allow-origin'),'*');
  assert.match(head.headers.get('cache-control'),/immutable/);
  assert.equal(+head.headers.get('content-length'),body.length);
  assert.equal(await head.text(),'');
  const etag=head.headers.get('etag');
  assert.equal((await get(key,{headers:{'If-None-Match':etag}})).status,304);
  const audio=await fetchAssetDownload('assets/audio/music/optional/test/sample.mp3',{
    pageURL:'http://localhost/',config:{cosmeticBaseURL:root},sha256:hash});
  assert.equal(audio.status,200);
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()),body);
  for(const [range,match] of [['bytes=1-5',body.subarray(1,6)],['bytes=-2',body.subarray(-2)],['bytes=4-',body.subarray(4)]]){
    const r=await get(key,{headers:{Range:range,'If-Range':etag}});
    assert.equal(r.status,206);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),match);
  }
  for(const range of ['bytes=-','bytes=21-25','bytes=0-1,4-7','bytes=-0','bytes=7-4']){
    assert.equal((await get(key,{headers:{Range:range}})).status,416);
  }
  const full=await get(key,{headers:{Range:'bytes=9-','If-Range':'"old"'}});
  assert.equal(full.status,200);
  assert.equal(await full.text(),body.toString());
  await writeFile(f.file,'changed');
  const stale=await get();
  assert.equal(stale.status,503);
  assert.equal(stale.headers.get('cache-control'),'no-store');
});

test('an opted-in outage bypass is confined to unresponsive object stores and their own configuration',async()=>{
  const pageURL='https://game.test/',cosmeticBaseURL='https://gear.test/';
  const config={fallbackToGameServer:true,cosmeticBaseURL};
  const path='assets/audio/music/optional/test/sample.mp3';
  const history=[];
  let failure=404;
  const request=async(c=config)=>fetchAssetDownload(path,{pageURL,config:c,sha256:hash,fetcher:async(url,options)=>{
    history.push(url.hostname);
    if(url.hostname==='game.test')return new Response('ok');
    assert.equal(options.credentials,'omit');
    return new Response('offline',{status:failure});
  }});
  await request();await request();failure=403;
  assert.equal((await request()).status,403);
  assert.deepEqual(history.splice(0),['gear.test','game.test','gear.test','game.test','gear.test']);
  failure=503;
  await request();await request();await request();
  assert.deepEqual(history.splice(0),['gear.test','game.test','gear.test','game.test','game.test']);
  assert.equal((await request({...config,fallbackToGameServer:false})).status,503);
  assert.deepEqual(history,['gear.test']);
});

test('invalid content, wrong revision and path aliases cannot pass origin startup',async t=>{
  const {directory,file,index}=await fixture(t);
  await assert.rejects(readSnapshot(directory,'wrong'),/revision mismatch/);
  await writeFile(file,Buffer.alloc(body.length));
  await assert.rejects(readSnapshot(directory),/digest mismatch/);
  for(const name of ['../secret.txt',key.replace('objects/','objects/../'),key.replace('.mp3','.html')]){
    await index(name);
    await assert.rejects(readSnapshot(directory),/Invalid object/);
  }
});


test('the optional gateway mount follows the address opened by the phone and serves the pinned object on the same socket',async t=>{
  const {createServer}=await import('node:http');
  const {mountEquipment}=await import('../server/cosmetic-store.js');
  const {validateDownloadConfig}=await import('../shared/download-config.js');
  const {assetDownloadURL}=await import('../client/download-origin.js');
  const f=await fixture(t);
  assert.equal(await mountEquipment({}),null);
  const env={DUSK_EQUIPMENT_DIRECTORY:f.directory,DUSK_EQUIPMENT_REVISION:f.revision};
  await assert.rejects(mountEquipment({...env,DUSK_EQUIPMENT_REVISION:undefined}),/revision/i);
  await assert.rejects(mountEquipment({...env,DUSK_EQUIPMENT_REVISION:'a'.repeat(64)}),/revision/i);
  await assert.rejects(mountEquipment({...env,DUST2_COSMETIC_BASE_URL:'https://cdn.example/'}),/both/i);
  const mount=await mountEquipment(env);
  const config={schemaVersion:1,cosmeticBaseURL:mount.base};
  assert.equal(mount.base,'/perf/equipment/');
  const phone='https://friends.example:7443/perf/';
  const delivery=validateDownloadConfig(config,phone);
  const asset='assets/audio/music/optional/test/sample.mp3';
  assert.equal(assetDownloadURL(asset,{pageURL:phone,config:delivery,sha256:hash}).href,
    'https://friends.example:7443/perf/equipment/'+key);
  for(const path of ['//other.test/perf/equipment/','/perf/equipment/?go','/foo/','/perf/equipment/../']){
    assert.throws(()=>validateDownloadConfig({...config,cosmeticBaseURL:path},phone));
  }
  assert.throws(()=>validateDownloadConfig({schemaVersion:1,assetBaseURL:mount.base},phone));
  const server=createServer(async(req,res)=>{
    if(!await mount.handle(req,res))res.writeHead(418).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const host='http://127.0.0.1:'+server.address().port;
  const url=host+mount.base+key;
  assert.equal((await fetch(host+'/perf/share')).status,418);
  assert.equal((await fetch(host+mount.base+'other.txt')).status,404);
  assert.equal((await fetch(url+'?go')).status,404);
  assert.equal((await fetch(url,{method:'PUT'})).status,405);
  assert.equal((await fetch(url,{method:'HEAD'})).status,200);
  const part=await fetch(url,{headers:{Range:'bytes=2-5'}});
  assert.equal(part.status,206);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()),body.subarray(2,6));
  const full=await fetchAssetDownload(asset,{pageURL:host+'/perf/',config:validateDownloadConfig(config,host),sha256:hash});
  assert.deepEqual(Buffer.from(await full.arrayBuffer()),body);
  assert.equal((await (await fetch(host+mount.base+'catalog.json')).json()).revision,f.revision);
});

test('a blank external CDN setting can be used with a pinned same-origin directory',async()=>{
 const {serverDownloadConfig}=await import('../server/download-config.js');
 assert.equal(serverDownloadConfig({DUST2_COSMETIC_BASE_URL:''}).cosmeticBaseURL,undefined);
});

test('single-port preview starts a pinned gateway without a second listener and reuses its revision', {timeout:20000},async t=>{
  const {once}=await import('node:events'),{fork}=await import('node:child_process');
  const {createServer}=await import('node:net');
  const f=await fixture(t),root=path.join(f.directory,'local-qa');
  const ui=path.join(root,'scripts/maps/mode-ui');
  await mkdir(ui,{recursive:true});
  await writeFile(path.join(root,'catalog.json'),JSON.stringify({maps:[]}));
  await writeFile(path.join(ui,'index.html'),'<main>local lobby</main>');
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=String(socket.address().port),url='http://127.0.0.1:'+port+'/';
  await new Promise(resolve=>socket.close(resolve));
  const env={...process.env,DUSK_PREVIEW_PORT:port,DUSK_PREVIEW_STORE_PORT:port,
    DUSK_PREVIEW_REVISION:f.revision,DUST2_COSMETIC_BASE_URL:'https://ignore.example/'};
  function launch(){
    const child=fork('scripts/preview-equipment.mjs',[f.directory,root,root,'--lobby','--same-origin'],{env,silent:true,windowsHide:true,execArgv:[]});
    const closed=once(child,'exit');
    t.after(async()=>{if(child.connected)child.disconnect();await closed;});
    let out='',err='';
    child.stderr.on('data',b=>err+=b);
    const ready=new Promise((resolve,reject)=>{
      child.stdout.on('data',b=>{out+=b;if(out.includes(url))resolve();});
      closed.then(()=>reject(Error('startup: '+err+out)));
    });
    return {ready,closed};
  }
  const first=launch();await first.ready;
  const config=await (await fetch(url+'perf/download-config.json')).json();
  assert.equal(config.cosmeticBaseURL,'/perf/equipment/');
  assert.equal(config.fallbackToGameServer,false);
  const bytes=await (await fetch(new URL(config.cosmeticBaseURL+key,url))).arrayBuffer();
  assert.deepEqual(Buffer.from(bytes),body);
  assert.equal(await (await fetch(url)).text(),'<main>local lobby</main>');
  const second=launch();await second.ready;
  assert.equal((await second.closed)[0],0);
  assert.equal((await (await fetch(url+'perf/equipment/catalog.json')).json()).revision,f.revision);
});

test('verification reports completed files in order, preserves the index and fails closed on a corrupt file',async t=>{
  const {directory}=await fixture(t);
  const records=[];
  for(let i=0;i<13;i++){
    const data=Buffer.alloc(20000+i*(i%3+1),i);
    const hash=sha(data),name='objects/'+hash.slice(0,2)+'/'+hash+'.glb';
    records.push([name,{sha256:hash,bytes:data.length}]);
    await mkdir(path.dirname(path.join(directory,name)),{recursive:true});
    await writeFile(path.join(directory,name),data);
  }
  const catalog={version:1,objects:Object.fromEntries(records)};
  const revision=sha(JSON.stringify(catalog));
  await writeFile(path.join(directory,'catalog.json'),JSON.stringify({...catalog,revision}));
  const reports=[];
  const snapshot=await readSnapshot(directory,revision,(done,total)=>reports.push([done,total]));
  assert.deepEqual(reports,records.map((_,i)=>[i+1,records.length]));
  assert.deepEqual([...snapshot.files.keys()],[...records.map(([name])=>'/'+name),'/catalog.json']);
  const [bad,meta]=records[6];
  await writeFile(path.join(directory,bad),Buffer.alloc(meta.bytes,77));
  reports.length=0;
  await assert.rejects(readSnapshot(directory,revision,done=>reports.push(done)),/digest mismatch/);
  assert.ok(!reports.includes(records.length));
});

test('first-use verification with a pinned release checks bytes before HEAD, conditional or ranged responses',async t=>{
  const {createServer}=await import('node:http');
  const {mountEquipment}=await import('../server/cosmetic-store.js');
  const f=await fixture(t);
  const env={DUSK_EQUIPMENT_DIRECTORY:f.directory,DUSK_EQUIPMENT_REVISION:f.revision,
    DUSK_EQUIPMENT_VERIFY:'first-use'};
  await assert.rejects(mountEquipment({...env,DUSK_EQUIPMENT_VERIFY:'never'}),/verification/i);
  await assert.rejects(mountEquipment({...env,DUSK_EQUIPMENT_REVISION:''}),/revision/i);
  await writeFile(f.file,Buffer.alloc(body.length,37));
  let mount=await mountEquipment(env);
  const server=createServer((req,res)=>mount.handle(req,res));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const url='http://127.0.0.1:'+server.address().port+mount.base+key;
  const actions=[{}, {method:'HEAD'}, {headers:{'If-None-Match':'*'}}, {headers:{Range:'bytes=0-2'}}];
  const responses=await Promise.all(actions.map(options=>fetch(url,options)));
  for(const response of responses){
    assert.equal(response.status,503);
    assert.equal((await response.arrayBuffer()).byteLength,0);
    assert.equal(response.headers.get('cache-control'),'no-store');
  }
  await writeFile(f.file,body);
  mount=await mountEquipment(env);
  const good=await Promise.all(actions.map(options=>fetch(url,options)));
  assert.deepEqual(good.map(r=>r.status),[200,200,304,206]);
  assert.deepEqual(Buffer.from(await good[0].arrayBuffer()),body);
  assert.deepEqual(Buffer.from(await good[3].arrayBuffer()),body.subarray(0,3));
  await writeFile(f.file,Buffer.alloc(body.length,38));
  assert.equal((await fetch(url)).status,503);
  await writeFile(f.file,Buffer.alloc(1));
  await assert.rejects(mountEquipment(env),/size mismatch/);
});
