// Render static inspection views with the production shaders. The separate
// play-atelier.mjs test exercises the actual game and its interactive entities.
// Append --classic to capture the same views under the original lighting in
// a separate output directory, or --benchmark for paired timings without PNGs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const project = path.resolve(import.meta.dirname, '../..');
const readJSON = async file => JSON.parse(await readFile(file, 'utf8'));
const modes = new Map([['desktop',1024], ['compact',640], ['feedback',1280], ['legacy',1024], ['legacyUser',1280]]);

export function selectMaps(ids, selected) {
  const subset = selected === 'all' ? ids : selected.split(',');
  assert.ok(subset.length && new Set(subset).size === subset.length, 'Expected distinct maps');
  for (const id of subset) {
    assert.ok(/^de_[a-z0-9]+$/.test(id) && ids.includes(id), 'Unavailable map ' + id);
  }
  return subset;
}

export async function launchBrowser() {
  const file = process.env.PLAYWRIGHT_MODULE;
  const {chromium} = await import(file ? pathToFileURL(file).href : 'playwright');
  return chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
    headless: true,
    args: ['--mute-audio','--enable-webgl','--ignore-gpu-blocklist',
      ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
  });
}

export function staticServer(root, ids, {actors=false}={}) {
  const roots = new Map([
    ['three',path.join(project,'node_modules/three')],
    ['client',path.join(project,'client')],
    ['shared',path.join(project,'shared')],
    ['maps',root],
  ]);
  if (actors) roots.set('actors',path.join(project,'public/assets/characters-cs2'));
  const mime = new Map(Object.entries({
    '.js':'text/javascript', '.json':'application/json', '.gltf':'model/gltf+json',
    '.bin':'application/octet-stream', '.webp':'image/webp', '.jpg':'image/jpeg', '.png':'image/png', '.glb':'model/gltf-binary',
  }));
  return createServer(async (req,res) => {
    const reject = status => res.writeHead(status).end();
    try {
      if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:'+req.socket.localPort) return reject(403);
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/') {
        res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'"});
        res.end(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
          <script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><body>`);
        return;
      }
      const [,kind,...parts] = url.pathname.split('/');
      const base = roots.get(kind);
      if (!base || parts.some(p => !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(p))) return reject(403);
      if (kind === 'maps' && (!ids.includes(parts[0]) || parts[1] !== 'render')) return reject(403);
      if (kind === 'actors' && (parts.length!==1 || !['animations.glb','ct-sas.glb','t-phoenix.glb'].includes(parts[0]))) return reject(403);
      if (kind === 'shared' && url.pathname !== '/shared/performance-skies.json') return reject(403);
      const file = path.join(base,...parts);
      const type = mime.get(path.extname(file));
      if (!type) return reject(403);
      const data = await readFile(file);
      res.writeHead(200,{'Content-Type':type});
      res.end(data);
    } catch (error) {
      if (!res.headersSent) reject(error.code === 'ENOENT' ? 404 : 500);
      else res.destroy();
    }
  });
}

// This function is serialized into the browser. One renderer is shared across
// maps to exercise resource release; only one image is read back at a time.
export async function initialize({width,compact,legacy,classic,benchmark,inspect=false,lite=false,baking=false,repairs=true,allCells=false,antialias=true}) {
  const THREE = await import('three');
  const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
  const {flattenMapDocument} = await import('/client/flat-map-materials.js');
  const {applyFlatMaterials} = await import('/client/flat-map-renderer.js');
  const {prepareFlatSky} = await import('/client/flat-sky.js');
  const {loadFlatSurfaceDetail} = await import('/client/flat-surface-detail.js');
  const {loadAtelier} = await import('/client/atelier-materials.js');
  const {createMapLighting} = await import('/client/map-lighting.js');
  const renderer = new THREE.WebGLRenderer({antialias,preserveDrawingBuffer:true});
  const height = width*9/16;
  renderer.setSize(width,height);
  document.body.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(66,16/9,.045,400);
  const gl = renderer.getContext();
  let scene, sky, atelier, atlas, lighting;
  function release() {
    sky?.dispose();
    // Also cover a failure between decode and attachment to the materials.
    // Detach the managed ground layer before walking the ordinary meshes.
    atelier?.dispose();
    const textures = new Set(), materials = new Set(), geometries = new Set();
    scene?.traverse(obj => {
      if (obj.geometry) geometries.add(obj.geometry);
      for (const m of [].concat(obj.material || [])) materials.add(m);
    });
    for (const m of materials) {
      for (const value of Object.values(m)) if (value?.isTexture) textures.add(value);
      m.dispose();
    }
    for (const t of textures) { t.dispose(); t.image?.close?.(); }
    for (const g of geometries) g.dispose();
    atlas?.dispose();
    scene?.clear();
    scene = sky = atelier = atlas = lighting = null;
    renderer.renderLists.dispose();
  }
  window.closePreview = () => { release(); renderer.dispose(); };
  window.loadPreview = async id => {
    release();
    const folder = location.origin + '/maps/' + id + '/render/';
    const doc = await (await fetch(folder+'map.gltf')).json();
    if (Boolean(doc.extras?.atelier) === legacy) throw Error('Wrong map revision for this review mode: '+id);
    if (doc.extras.mirageDetailRevision >= 3) {
      await (await import('/client/mirage-finish-atlas.js')).prepareMirageFinish();
    }
    flattenMapDocument(doc,{authoredColors:true});
    const gltf = await new GLTFLoader().parseAsync(doc,folder);
    scene = new THREE.Scene();
    const group = new THREE.Group();
    group.rotation.y = Math.PI*.5;
    group.add(gltf.scene);
    group.updateMatrixWorld(true);
    scene.add(group);
    atelier = await loadAtelier(gltf,id,{compact,baking,repairs});
    if(inspect && allCells && atelier?.refit) atelier.refit.zones=null;
    sky = await prepareFlatSky(id,{compact});
    sky.mount(scene);
    if (scene.userData.sky.source !== 'map-panorama') throw Error(JSON.stringify(scene.userData.sky));
    if (doc.extras.surfaceMaterialVersion === 1) atlas = await loadFlatSurfaceDetail(id,{compact});
    let triangles = 0;
    group.traverse(obj => {
      if (obj.isLight) obj.visible = false;
      if (!obj.isMesh) return;
      triangles += (obj.geometry.index?.count || obj.geometry.attributes.position.count)/3;
      for (const m of [].concat(obj.material)) if (m.map) m.map.anisotropy = 4;
    });
    applyFlatMaterials(group,atlas,id,atelier);
    // Control captures keep every original batch index. Compare these
    // with normal gameplay to test both zone masks and camera pruning.
    if(inspect && allCells && atelier?.repair)atelier.repair.update=()=>{};
    lighting = createMapLighting(atelier,scene);
    lighting.set(classic ? 'classic' : lite ? 'lite' : 'daylight',100);
    scene.add(lighting.sun,lighting.hemisphere);
    if (inspect) window.mapReview={scene,group,lighting,camera,renderer,atelier,gl,THREE,GLTFLoader};
    return {triangles,styles:atelier?.a.layers.length ?? 0,bytes:atelier?.gpuBytes ?? 0,
      batchedTiles:atelier?.batches?.sources||0,tileBatches:atelier?.batches?.count||0,
      batchBytes:atelier?.batches?.bytes||0,detailAtlas:Boolean(atlas),sky:scene.userData.sky};
  };
  function renderStats() {
    const {calls,triangles} = renderer.info.render;
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || !calls || !triangles) {
      throw Error('WebGL failed to render an inspection view');
    }
    const mesh=lighting.grounding;
    const groundTriangles=mesh?.visible ? mesh.geometry.drawRange.count/3 : 0;
    const trim=atelier?.trim;
    let trimTriangles=0;
    if (trim?.tile.visible && trim.tile.geometry.drawRange.count===trim.tile.geometry.index.count) {
      const pv=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      if (new THREE.Frustum().setFromProjectionMatrix(pv).intersectsObject(trim.tile)) trimTriangles=trim.triangles;
    }
    return {calls,triangles,width,height,groundTriangles,trimTriangles};
  }
  // Compare completed static frame batches, including one synchronous pixel
  // read per batch. This is wall time, not a GPU-only timer or in-game FPS.
  async function measure() {
    const framesPerBatch = 8;
    const pixel = new Uint8Array(4);
    const sync = () => gl.readPixels(width>>1,height>>1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    const baseline=lite?'lite':'classic';
    const samples = {[baseline]:[],daylight:[]};
    const order = [baseline,'daylight'];
    let stats, enhanced;
    for (let pair=0; pair<6; pair++) {
      for (const mode of order) {
        await new Promise(requestAnimationFrame);
        lighting.set(mode,100);
        // Compile both variants, upload textures and drain previous work
        // outside the timer. Repeat a warm-up frame after each switch.
        for (let i=0; i<(pair===0 ? 4 : 1); i++) renderer.render(scene,camera);
        sync();
        const start = performance.now();
        for (let i=0; i<framesPerBatch; i++) renderer.render(scene,camera);
        sync();
        const ms = (performance.now()-start)/framesPerBatch;
        const current = renderStats();
        stats ??= current;
        const extraCalls=current.groundTriangles>0 ? 1 : 0;
        if (mode==='daylight') enhanced=current;
        if (!(ms>0) || current.calls!==stats.calls+extraCalls ||
            current.triangles!==stats.triangles+current.groundTriangles+current.trimTriangles) {
          throw Error('Invalid timing or mismatched geometry in lighting comparison');
        }
        samples[mode].push(ms);
      }
      order.reverse(); // Balance which mode runs first in each pair.
    }
    const median = values => {
      const sorted = [...values].sort((a,b)=>a-b);
      return (sorted[(sorted.length-1)>>1] + sorted[sorted.length>>1])/2;
    };
    const baselineMs = median(samples[baseline]), daylightMs = median(samples.daylight);
    return {...enhanced,framesPerBatch,batchMsPerFrame:samples,[baseline+'Ms']:baselineMs,daylightMs,
      deltaPercent:100*(daylightMs/baselineMs-1)};
  }
  window.viewPreview = ({eye,target,fov=66,aspect=16/9}) => {
    camera.fov = fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.position.set(...eye);
    camera.lookAt(...target);
    if (benchmark) return measure();
    renderer.render(scene,camera);
    const stats = renderStats();
    const png = renderer.domElement.toDataURL('image/png').split(',')[1];
    return {png,...stats};
  };
}

async function review(args) {
  const benchmark = ['--benchmark','--benchmark-lite'].includes(args.at(-1)), classic = args.at(-1)==='--classic';
  const lite=['--lite','--benchmark-lite'].includes(args.at(-1));
  if (benchmark || classic || lite) args = args.slice(0,-1);
  const [source,output,mode='desktop',selected='all',size=modes.get(mode)] = args;
  const width = Number(size);
  assert.ok(source && output && args.length <= 5 && modes.has(mode),
    'Usage: review-atelier.mjs <maps-v1> <output-dir> [desktop|compact|feedback|legacy|legacyUser] [all|de_dust2,...] [width] [--classic|--lite|--benchmark|--benchmark-lite]');
  assert.ok(Number.isInteger(width) && width >= 320 && width <= 4096 && !(width%16),
    'Width must be 320–4096 pixels in multiples of 16');
  const legacy = mode === 'legacy' || mode === 'legacyUser';
  assert.ok(!benchmark || !legacy,'Lighting comparisons require a map with Atelier data');
  const feedback = mode === 'feedback' || mode === 'legacyUser';
  const root = path.resolve(source);
  const dest = path.resolve(output,mode);
  const {maps} = await readJSON(path.join(root,'catalog.json'));
  const cameras = await readJSON(path.join(import.meta.dirname,
    feedback ? 'atelier-feedback-cameras.json' : 'atelier-cameras.json'));
  const ids = selectMaps(Object.keys(cameras),selected);
  await mkdir(dest,{recursive:true});
  const server = staticServer(root,ids);
  const browser = await launchBrowser();
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    page.on('console',msg => { if (msg.type()==='error') errors.push(msg.text().slice(0,480)); });
    page.on('response',res => { if (res.status() >= 400) errors.push(res.status()+' '+res.url()); });
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(initialize,{width,compact:mode==='compact',legacy,classic,benchmark,lite});
    try {
      for (const id of ids) {
        const stats = await page.evaluate(id => window.loadPreview(id),id);
        assert.equal(stats.triangles,maps.find(m=>m.id===id)?.triangles,id+' triangle count');
        if (!legacy) assert.ok(stats.styles && stats.bytes, id+' missing material layers');
        const hash = createHash('sha256').update(await readFile(path.join(root,id,'render/map.bin'))).digest('hex');
        const shots = [];
        for (const pose of cameras[id]) {
          assert.match(pose.tag,/^[a-zA-Z0-9_-]+$/);
          const {png,...metrics} = await page.evaluate(view => window.viewPreview(view),pose);
          assert.deepEqual(errors,[]);
          if (benchmark) {
            shots.push({...pose,...metrics});
            console.log(id,mode,pose.tag,lite?'lite':'classic',(metrics.liteMs??metrics.classicMs).toFixed(3),'daylight',
              metrics.daylightMs.toFixed(3),'ms/frame',metrics.deltaPercent.toFixed(1)+'%');
            continue;
          }
          const filename = id+'-'+pose.tag+'.png';
          await writeFile(path.join(dest,filename),Buffer.from(png,'base64'));
          shots.push({...pose,filename,...metrics});
        }
        assert.equal(shots.length,feedback ? 5 : 6);
        const report = {id,hash,mode,...stats,shots};
        if (benchmark) report.benchmark = {browser:browser.version(),brightness:100,baseline:lite?'lite':'classic',
          timing:'Median ms/frame across paired batches including one readPixels per batch',order:'AB, BA alternating from baseline'};
        await writeFile(path.join(dest,id+(benchmark ? '.benchmark.json' : '.json')),JSON.stringify(report,null,2));
        console.log(id,stats.triangles,shots.length,mode,'views');
      }
    } finally {
      await page.evaluate(() => window.closePreview());
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await browser.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await review(process.argv.slice(2));
}
