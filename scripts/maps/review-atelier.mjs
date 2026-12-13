// Render static inspection views with the production shaders. The separate
// play-atelier.mjs test exercises the actual game and its interactive entities.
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

function staticServer(root, ids) {
  const roots = new Map([
    ['three',path.join(project,'node_modules/three')],
    ['client',path.join(project,'client')],
    ['shared',path.join(project,'shared')],
    ['maps',root],
  ]);
  const mime = new Map(Object.entries({
    '.js':'text/javascript', '.json':'application/json', '.gltf':'model/gltf+json',
    '.bin':'application/octet-stream', '.webp':'image/webp', '.jpg':'image/jpeg', '.png':'image/png',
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
async function initialize({width,compact,legacy}) {
  const THREE = await import('three');
  const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
  const {flattenMapDocument} = await import('/client/flat-map-materials.js');
  const {applyFlatMaterials} = await import('/client/flat-map-renderer.js');
  const {prepareFlatSky} = await import('/client/flat-sky.js');
  const {loadFlatSurfaceDetail} = await import('/client/flat-surface-detail.js');
  const {loadAtelier} = await import('/client/atelier-materials.js');
  const renderer = new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  const height = width*9/16;
  renderer.setSize(width,height);
  document.body.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(66,16/9,.045,400);
  const gl = renderer.getContext();
  let scene, sky, atelier, atlas;
  function release() {
    sky?.dispose();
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
    // Also cover a failure between decode and attachment to the materials.
    atelier?.dispose();
    atlas?.dispose();
    scene?.clear();
    scene = sky = atelier = atlas = null;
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
    atelier = await loadAtelier(gltf,id,{compact});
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
    const sun = new THREE.DirectionalLight(0xffefd6,3);
    sun.position.set(-30,100,30);
    scene.add(sun,new THREE.HemisphereLight(0xe4edff,0x8f846b,2));
    return {triangles,styles:atelier?.a.layers.length ?? 0,bytes:atelier?.gpuBytes ?? 0,
      detailAtlas:Boolean(atlas),sky:scene.userData.sky};
  };
  window.viewPreview = ({eye,target,fov=66,aspect=16/9}) => {
    camera.fov = fov;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.position.set(...eye);
    camera.lookAt(...target);
    renderer.render(scene,camera);
    const {calls,triangles} = renderer.info.render;
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || !calls || !triangles) {
      throw Error('WebGL failed to render an inspection view');
    }
    const png = renderer.domElement.toDataURL('image/png').split(',')[1];
    return {png,calls,triangles,width,height};
  };
}

async function review(args) {
  const [source,output,mode='desktop',selected='all',size=modes.get(mode)] = args;
  const width = Number(size);
  assert.ok(source && output && args.length <= 5 && modes.has(mode),
    'Usage: review-atelier.mjs <maps-v1> <output-dir> [desktop|compact|feedback|legacy|legacyUser] [all|de_dust2,...] [width]');
  assert.ok(Number.isInteger(width) && width >= 320 && width <= 4096 && !(width%16),
    'Width must be 320–4096 pixels in multiples of 16');
  const legacy = mode === 'legacy' || mode === 'legacyUser';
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
    await page.evaluate(initialize,{width,compact:mode==='compact',legacy});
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
          const filename = id+'-'+pose.tag+'.png';
          await writeFile(path.join(dest,filename),Buffer.from(png,'base64'));
          shots.push({...pose,filename,...metrics});
        }
        assert.equal(shots.length,feedback ? 5 : 6);
        await writeFile(path.join(dest,id+'.json'),JSON.stringify({id,hash,mode,...stats,shots},null,2));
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
