/** Build a private host from this checkout's verified media and compiled maps.
 * No dependency installer, CDN fetch, credentials or upload. Never overwrite an
 * existing release or duplicate the multi-GB equipment store inside the host.
 */
import {packagePinggy} from './pinggy-runtime.mjs';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile,readdir,realpath,stat} from 'node:fs/promises';
import {brotliCompressSync,gzipSync,constants,brotliDecompressSync,gunzipSync} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {localEquipmentSource} from '../server/cosmetic-store.js';

const repo=fileURLToPath(new URL('..',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=/^[a-f0-9]{64}$/;
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const save=async (dest,data)=>{
  await mkdir(path.dirname(dest),{recursive:true});
  await writeFile(dest,data,{flag:'wx'});
};
function requirePath(name){
  if(!name||!/^[@a-zA-Z0-9_.+/-]+$/.test(name)||name.split('/').some(p=>!p||p.startsWith('.')||p.endsWith('.')))
    throw Error('Unsafe release path '+name);
}
async function readSource(dir,name){
  requirePath(name);
  const file=path.resolve(dir,name);
  if(path.relative(file,await realpath(file))!=='')throw Error('Links are not allowed in a release: '+name);
  return readFile(file);
}
async function copy(dir,dest,name){
  await save(path.join(dest,name),await readSource(dir,name));
}

// Strip workstation paths only after checking the source bytes. Keep the
// archive name and credits. Recompute both clients' content-addressed lists.
function publicMedia(key,body){
  if(key!=='assets/audio/cs2/manifest.json')return body;
  const audio=JSON.parse(body);
  if(typeof audio.pak!=='string')return body;
  const filename=path.win32.basename(audio.pak);
  if(filename===audio.pak)return body;
  audio.pak=filename;
  return Buffer.from(JSON.stringify(audio,null,2)+'\n');
}

export async function copyMedia(root,dest){
  const lists=new Map(),files=new Map();
  let bytes=0;
  for(const name of ['assets/asset-manifest.json','assets/asset-manifest-mobile.json']){
    const body=await readSource(root,name);
    const manifest=JSON.parse(body),seen=new Set();
    let total=0;
    for(const entry of manifest.files){
      const {path:key,bytes:size,sha256}=entry;
      requirePath(key);
      if(!key.startsWith('assets/')||!digest.test(sha256)||!Number.isSafeInteger(size)||size<=0||seen.has(key))
        throw Error('Unsafe or duplicate manifest entry '+key);
      const old=files.get(key);
      if(old&&(size!==old.bytes||sha256!==old.sha256))throw Error('Manifest conflict '+key);
      total+=size;seen.add(key);
      files.set(key,entry);
    }
    if(!seen.size||total!==manifest.totalBytes)throw Error('Media byte count mismatch '+name);
    lists.set(name,{body,manifest});
  }
  for(const [name,entry] of files){
    const body=await readSource(root,name);
    if(body.length!==entry.bytes||sha(body)!==entry.sha256)throw Error('Media digest mismatch '+name);
    const output=publicMedia(name,body);
    if(output!==body){
      const sha256=sha(output);
      for(const list of lists.values()){
        const row=list.manifest.files.find(f=>f.path===name);
        if(!row)continue;
        list.manifest.totalBytes+=output.length-row.bytes;
        Object.assign(row,{bytes:output.length,sha256});
        list.manifest.version=sha(JSON.stringify(list.manifest.files)).slice(0,16);
        list.body=Buffer.from(JSON.stringify(list.manifest));
      }
    }
    await save(path.join(dest,name),output);bytes+=output.length;
  }
  for(const [name,{body}] of lists)await save(path.join(dest,name),body);
  return {objects:files.size,bytes};
}

export async function copyMapPayload(root,dest,key,expected,size){
  const raw=await readSource(root,key);
  if(!digest.test(expected)||sha(raw)!==expected||size!=null&&raw.length!==size)
    throw Error('Map digest mismatch '+key);
  await save(path.join(dest,key),raw);
  for(const [ext,decode] of [['.gz',gunzipSync],['.br',brotliDecompressSync]]){
    if(!existsSync(path.join(root,key+ext)))continue;
    const encoded=await readSource(root,key+ext);
    if(!raw.equals(decode(encoded,{maxOutputLength:raw.length})))throw Error('Transport digest mismatch '+key+ext);
    await save(path.join(dest,key+ext),encoded);
  }
}
async function copyMaps(root,dest){
  const catalog=await readSource(root,'catalog.json');
  const {schemaVersion,maps}=JSON.parse(catalog);
  if(schemaVersion!==1||maps.length!==PERFORMANCE_MAPS.length)throw Error('Unexpected map catalog');
  const keys=['map.json','nav.json','physics.f32','physics-mask.u8','physics-groups.json','entity-collision-policy.json'];
  for(const {id} of PERFORMANCE_MAPS){
    const index=maps.find(m=>m.id===id);
    if(!index)throw Error('Map missing '+id);
    const src=path.join(root,id),out=path.join(dest,id);
    const ready=await readSource(src,'READY.json'),render=await readSource(src,'render-manifest.json');
    const info=JSON.parse(ready),visual=JSON.parse(render);
    if(info.id!==id||visual.id!==id||visual.sourceSha256!==info.gameplaySha256||
        index.gameplaySha256!==info.gameplaySha256||index.renderSha256!==info.renderSha256)
      throw Error('Mixed map releases '+id);
    for(const k of keys){
      if(info.gameplayHashes[k]!==index.gameplayHashes[k])throw Error('Gameplay catalog mismatch '+id+'/'+k);
      await copyMapPayload(src,out,k.startsWith('entity-')?k:'compiled/'+k,info.gameplayHashes[k]);
    }
    if(!visual.files.some(f=>f.path==='map.gltf'&&f.sha256===info.renderSha256)||
        !visual.files.some(f=>f.path==='map.bin'))throw Error('Incomplete render pack '+id);
    for(const f of visual.files){
      if(!/^(?:map\.(?:bin|gltf)|prop-[a-f0-9]{16}\.webp)$/.test(f.path))throw Error('Unexpected map payload '+f.path);
      await copyMapPayload(src,out,'render/'+f.path,f.sha256,f.bytes);
    }
    await save(path.join(out,'READY.json'),ready);
    await save(path.join(out,'render-manifest.json'),render);
    for(const f of ['flat-breakables.json','navigation-audit.json'])
      if(existsSync(path.join(src,f)))await copy(src,out,f);
    await copy(root,dest,'radars/'+id+'.png');
  }
  await copy(root,dest,'radars/transforms.json');
  await save(path.join(dest,'catalog.json'),catalog);
  return maps.length;
}

async function copyTree(src,out,include,base='',write=copy){
  const files=await readdir(path.join(src,base),{withFileTypes:true});
  for(const item of files){
    if(item.name.startsWith('.')||item.name==='node_modules'||item.name==='__pycache__')continue;
    const key=base?base+'/'+item.name:item.name;
    if(item.isSymbolicLink())throw Error('Refusing a link in release '+key);
    if(item.isDirectory())await copyTree(src,out,include,key,write);
    else if(item.isFile()&&include.test(key))await write(src,out,key);
  }
}

// Ignore transport files supplied by a staging directory. A stale .br could
// silently give the browser a different client from the installed APK.
export async function copyBrowser(dist,dest){
  const report={files:0,bytes:0,gz:0,br:0};
  const include=/\.(?:js|mjs|html|css|json|glb|webp|svg|mp3|bin|png|otf|woff2|wasm|webmanifest)$/;
  await copyTree(dist,dest,include,'',async(src,out,key)=>{
    const raw=await readSource(src,key);
    const file=path.join(out,key);
    await save(file,raw);
    if(raw.length<1024||!(/\.(?:m?js|html|css|json|svg|webmanifest)$/.test(key)))return;
    const br=brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:7}});
    const gz=gzipSync(raw,{level:8});
    if(Math.max(br.length,gz.length)>=raw.length)return;
    const limits={maxOutputLength:raw.length};
    if(!raw.equals(brotliDecompressSync(br,limits))||!raw.equals(gunzipSync(gz,limits)))
      throw Error('Transport mismatch '+key);
    await save(file+'.br',br);
    await save(file+'.gz',gz);
    report.files++;report.bytes+=raw.length;report.br+=br.length;report.gz+=gz.length;
  });
  return report;
}

async function copyDependencies(dest){
  const lock=await json(path.join(repo,'package-lock.json'));
  let count=0;
  for(const [dir,meta] of Object.entries(lock.packages)){
    if(!dir||meta.dev)continue;
    requirePath(dir);
    if(!dir.startsWith('node_modules/')||meta.link)throw Error('Unexpected dependency '+dir);
    const installed=JSON.parse(await readSource(repo,dir+'/package.json'));
    if(installed.version!==meta.version)throw Error('Installed dependency differs from lockfile '+dir);
    await copyTree(path.join(repo,dir),path.join(dest,dir),/(?:\.(?:[cm]?js|json|wasm|proto|txt|md)|(?:^|\/)(?:license|notice|copying))$/i);
    count++;
  }
  return count;
}

async function installRuntime(target,dist){
  for(const name of ['LICENSE.md','THIRD-PARTY-NOTICES.md','package-lock.json','public/sw.js','public/manifest.webmanifest',
    'public/icons/icon-192.png','public/icons/icon-512.png','scripts/share-game.mjs','scripts/start-relay.mjs',
    'scripts/relay-ingress.mjs','scripts/pinggy-runtime.mjs','scripts/pinggy-forward.mjs',
    'scripts/preview-equipment.mjs','scripts/serve-cosmetic-store.mjs','scripts/qa-room-assets.mjs','scripts/qa-relay-host.mjs',
    'scripts/qa-mobile-peer.mjs','scripts/qa-relay-pass.mjs','scripts/bots/benchmark-room-pool.mjs',
    'scripts/bots/benchmark-motion.mjs','scripts/bots/benchmark-squad.mjs','scripts/bots/squad-journal.mjs',
    'scripts/bots/check-replays.mjs','docs/RELAY-REVIEW.md',
    'docs/RELAY-HOST.md','docs/EQUIPMENT-LIBRARY.md',
    'scripts/maps/navigation-movement.mjs','scripts/maps/load-private-physics.mjs','scripts/maps/transport-schema.mjs']){
    await copy(repo,target,name);
  }
  const pkg=await json(path.join(repo,'package.json'));
  if(pkg.version!==CLIENT_BUILD)throw Error('Release and server version differ');
  pkg.scripts={start:'node scripts/start-relay.mjs --public-rooms','start:local':'node scripts/start-relay.mjs --local',share:'node scripts/share-game.mjs','start:perf':'node server/performance-maps.js',
    'bots:rooms':pkg.scripts['bots:rooms'],'bots:motion':pkg.scripts['bots:motion'],'bots:bench':pkg.scripts['bots:bench'],
    'host:check':'node scripts/qa-relay-host.mjs','cosmetics:room-check':'node scripts/qa-room-assets.mjs','cosmetics:serve':'node scripts/serve-cosmetic-store.mjs'};
  await save(path.join(target,'package.json'),JSON.stringify(pkg,null,2)+'\n');
  for(const [name,include] of [
    ['server',/\.(?:js|json|onnx|md)$/],['shared',/\.(?:js|json)$/],['client',/\.(?:js|json)$/],
    ['scripts/maps/mode-ui',/\.(?:js|css|woff2|ttf|svg|png|webp|jpg|txt)$/],
    ['scripts/maps/mode-previews',/\.(?:json|webp|png|jpg|avif)$/]]){
    await copyTree(path.join(repo,name),path.join(target,name),include);
  }
  if(!existsSync(path.join(dist,'scripts/maps/mode-ui/index.html')))throw Error('Missing built lobby');
  const transport=await copyBrowser(dist,path.join(target,'dist'));
  return {transport,dependencies:await copyDependencies(target)};
}

export async function packageRelay(output,gameDist,mapRoot,store){
  const {createCatalog}=await import('./build-cosmetic-store.mjs');
  const music=await json(path.join(repo,'shared/base-music.json'));
  const {catalog}=createCatalog(music);
  const {revision}=await localEquipmentSource(store);
  if(revision!==catalog.revision)throw Error('Equipment store and built-in catalog differ');
  const dest=path.resolve(output),maps=await realpath(mapRoot),dist=await realpath(gameDist);
  for(const source of [repo,maps,dist]){
    const relative=path.relative(source,dest);
    if(!path.isAbsolute(relative)&&relative.split(path.sep)[0]!=='..')throw Error('Use a separate output directory');
  }
  await mkdir(dest); // reject any previous or partial release
  const {transport,dependencies}=await installRuntime(dest,dist);
  await packagePinggy(path.join(dest,'vendor/relay-pinggy'),process.env.DUSK_PINGGY_PATH||undefined);
  const media=await copyMedia(path.join(repo,'public'),path.join(dest,'public'));
  const mapCount=await copyMaps(maps,path.join(dest,'maps-v1'));
  const info={version:CLIENT_BUILD,revision,objects:Object.keys(catalog.objects).length,dependencies,transport,media,maps:mapCount};
  await save(path.join(dest,'relay-release.json'),JSON.stringify(info,null,2)+'\n');
  const launcher=['@echo off','setlocal','cd /d "%~dp0"','where node.exe >nul 2>&1','if errorlevel 1 (',
    '  echo Please install Node.js 22.12 or newer, then reopen this launcher.','  pause','  exit /b 1',')',
    'node.exe scripts\\start-relay.mjs --open --public-rooms %*','if errorlevel 1 (','  pause','  exit /b 1',')',''];
  await save(path.join(dest,'Start-Relay.cmd'),launcher.join('\r\n'));
  await save(path.join(dest,'Start-Local.cmd'),launcher.join('\r\n').replace('--public-rooms','--local'));
  return info;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);
  if(args.length!==4)throw Error('Expected <new-directory> <dist> <maps-v1> <equipment.zip|directory>');
  console.log(JSON.stringify(await packageRelay(...args)));
}
