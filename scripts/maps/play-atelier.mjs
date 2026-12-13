// Entry smoke test for a DUSTII_REVIEW_BUILD hosted by server/performance-maps.js.
// FPS is one readiness sample, not a benchmark.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {launchBrowser,selectMaps} from './review-atelier.mjs';

const [port,output,selected='all',extra] = process.argv.slice(2);
assert.ok(/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535 && output && extra === undefined,
  'Usage: play-atelier.mjs <local-port> <output-dir> [all|de_dust2,...]');
const base = 'http://127.0.0.1:'+port;
const localGet = path => fetch(base+path,{signal:AbortSignal.timeout(45000),redirect:'error'});
const catalog = await localGet('/perf/catalog.json');
assert.equal(catalog.status,200,'Local catalog unavailable');
const {maps} = await catalog.json();
const ids = selectMaps(maps.map(map=>map.id),selected);
await mkdir(output,{recursive:true});

// The gateway keeps a short idle grace period between heavy maps. Retry only
// the explicit busy response, never a bad configuration or a failed asset load.
async function prepare(id) {
  for (let retry=0; retry<24; retry++) {
    const config = await localGet('/perf/play/'+id+'/private-map.json');
    const body = await config.json();
    if (config.ok) return;
    if (config.status !== 503 || !/已满|正在释放/.test(body.error || '')) {
      throw Error('Map setup failed ('+config.status+') '+body.error);
    }
    await delay(850);
  }
  throw Error('Worker did not become available');
}

async function enter(page,map) {
  await prepare(map.id);
  await page.goto(base+'/?mode=performance&map='+map.id,{waitUntil:'domcontentloaded'});
  await page.locator('button').filter({hasText:'创建并进入'}).first().click({timeout:12000});
  await page.frameLocator('iframe').locator('#room-menu').waitFor({state:'visible',timeout:65000});
  const engine = page.frames().find(frame=>frame.url().startsWith(base+'/perf/play/'+map.id+'/'));
  assert.ok(engine,'Game iframe should use the selected map');
  await engine.locator('.room-play').click({timeout:8500});
  await engine.waitForFunction(()=>window.__dust2?.getStatus().players.length===10,null,{timeout:12000});
  await engine.waitForFunction(()=>{
    const status = window.__dust2.getStatus();
    return status.fps>24 && !status.contextLost;
  },null,{timeout:28000});
  await delay(4500);
  const state = await engine.evaluate(()=>{
    const s = window.__dust2.getStatus();
    return {
      contextLost:s.contextLost, connected:s.connected, humans:s.players.filter(x=>!x.bot).length,
      bots:s.players.filter(x=>x.bot).length, triangles:s.mapRenderStats?.triangles,
      layers:s.mapRenderStats?.atelierLayers, bytes:s.mapRenderStats?.atelierBytes,
      fps:s.fps, sky:s.sky?.source,
    };
  });
  assert.equal(state.connected,true);
  assert.equal(state.contextLost,false);
  assert.ok(state.fps>24,'Rendering did not settle');
  assert.equal(state.triangles,map.triangles);
  assert.ok(state.layers>0 && state.bytes>0,'Atelier did not load');
  assert.equal(state.humans,1);
  assert.equal(state.bots,9);
  assert.equal(state.sky,'map-panorama');
  return state;
}

const result = [];
const browser = await launchBrowser();
try {
  const context = await browser.newContext({viewport:{width:1280,height:720}});
  for (const id of ids) {
    const page = await context.newPage();
    const errors = [];
    const scenes = [];
    page.on('pageerror',error=>errors.push(String(error)));
    page.on('console',msg=>{
      if (msg.type()==='error' && !msg.location().url?.endsWith('/favicon.ico')) {
        errors.push(msg.text().slice(0,480));
      }
    });
    page.on('response',res=>{
      const path = new URL(res.url()).pathname;
      if (path.endsWith('/'+id+'/render/map.gltf') && res.ok()) {
        scenes.push(res.body().then(data=>createHash('sha256').update(data).digest('hex'))
          .catch(error=>{ errors.push(error.message); }));
      }
      if (res.status()>=400 && path!=='/favicon.ico') errors.push(res.status()+' '+path);
    });
    try {
      const state = await enter(page,maps.find(map=>map.id===id));
      const hashes = await Promise.all(scenes);
      assert.ok(hashes.length && hashes.every(hash=>hash===maps.find(map=>map.id===id).renderSha256),
        'The browser must receive the exact catalog scene for '+id);
      state.renderSha = hashes[0];
      assert.deepEqual(errors,[]);
      result.push({map:id,...state});
      console.log(id,JSON.stringify(state));
    } catch (error) {
      process.exitCode = 1;
      result.push({map:id,error:String(error),errors});
      console.error(id,error.message.slice(0,350),errors);
      await page.screenshot({path:join(output,'engine-error-'+id+'.png'),timeout:5000})
        .catch(e=>console.error('Could not capture failure',e.message));
    } finally {
      await page.close();
    }
  }
} finally {
  try {
    await writeFile(join(output,'game-qa-'+port+'.json'),JSON.stringify(result,null,2));
  } finally {
    await browser.close();
  }
}
