import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {localShareRoutes} from '../server/local-share.js';
import {isLocalSharePage} from '../client/local-share-control.js';

async function fixture(t) {
  let state = {phase:'off', origin:null}, starts = 0, fail;
  const testOrigin = 'https://test-room.trycloudflare.com';
  const routes = localShareRoutes('.', {
    inspect:async()=>state,
    run:async(_root,port,signal)=>{
      assert.equal(port,server.address().port); starts++;
      await new Promise((resolve,reject)=>{
        fail=()=>reject(Error('公网验证超时'));
        if(signal.aborted) resolve();
        else signal.addEventListener('abort',()=>{state={phase:'off',origin:null}; resolve();},{once:true});
      });
    },
  });
  const server = http.createServer((req,res)=>routes.handle(req,res,req.url,server.address().port));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{routes.shutdown();server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const base='http://127.0.0.1:'+server.address().port;
  const status=(headers={})=>new Promise((resolve,reject)=>{
    http.get(base+'/perf/share.json',{headers},res=>{
      let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk;});res.on('end',()=>resolve(JSON.parse(body)));
    }).on('error',reject);
  });
  const {key}=await status();
  const post=(action,headers={})=>fetch(base+'/perf/share/'+action,{method:'POST',headers:{Origin:base,'X-Dust2-Share':key,...headers}});
  return {base,status,post,ready(){state={phase:'ready',origin:testOrigin};},starts:()=>starts,fail:()=>fail(),testOrigin};
}
test('one click shares the listening port, coalesces duplicate starts and stops cleanly',async t=>{
  const f=await fixture(t);
  assert.equal((await f.status()).phase,'off');
  for(const r of await Promise.all([f.post('start'),f.post('start')])) assert.equal((await r.json()).phase,'starting');
  assert.equal(f.starts(),1);f.ready();
  assert.equal((await f.status()).origin,f.testOrigin);
  await f.post('start');assert.equal(f.starts(),1);
  await f.post('stop');assert.equal((await f.status()).phase,'off');
  await f.post('start');assert.equal(f.starts(),2);await f.post('stop');
});
test('cancel during startup and retry after connector failure',async t=>{
  const f=await fixture(t);await f.post('start');await f.post('stop');assert.equal((await f.status()).phase,'off');
  await f.post('start');f.fail();assert.equal((await f.status()).phase,'error');
  await f.post('start');assert.equal((await f.status()).phase,'starting');
});
test('only the gateway browser may manage sharing and the public status exposes no controls',async t=>{
  const f=await fixture(t);
  for(const headers of [{Origin:'https://example.org'},{'X-Dust2-Share':'invalid'},{'Sec-Fetch-Site':'cross-site'},{'X-Forwarded-For':'192.0.2.1'},{Origin:''}])
    assert.equal((await f.post('start',headers)).status,403);
  assert.deepEqual(await f.status({Host:'dust.example'}),{origin:null});
  assert.deepEqual(await f.status({'CF-Connecting-IP':'192.0.2.1'}),{origin:null});
  assert.equal(f.starts(),0);
});
test('controls are limited to local nine-map pages',()=>{
  for(const host of ['localhost','127.0.0.1','[::1]'])assert(isLocalSharePage('http://'+host+':33562/perf/play/de_mirage/'));
  for(const url of ['https://cs2.duskrain.cn/perf/','http://localhost:33440/other/','http://127.0.0.1.example/perf/'])
    assert.equal(isLocalSharePage(url),false);
});

