/** Optional private APK payload. Serve only catalog-pinned bytes from this
 * release. No room state, remote HTML, transport cookies or arbitrary paths. */
import fs from 'node:fs/promises';
import {gzipSync,gunzipSync} from 'node:zlib';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {CLIENT_BUILD} from '../shared/online-build.js';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {SKINS} from '../shared/skins.js';
import {GLOVES} from '../shared/gloves.js';
import {cosmeticObjectPath} from '../shared/cosmetic-objects.js';
import {EQUIPMENT_MOUNT} from '../shared/download-config.js';
import {clientAssetManifest} from '../client/private-game-config.js';
const json=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const sha=buf=>createHash('sha256').update(buf).digest('hex');
const extensions=new Set(['bin','glb','gltf','json','svg','webp','f32','u8','ogg','mp3','png','jpg']);
const encode=relative=>relative.split('/').map(encodeURIComponent).join('/');
export async function stageMatchCache(root,host,stock){
 const local=await json(path.join(root,'bundle-manifest.json'));
 const release=await json(path.join(host,'relay-release.json'));
 const store=await json(path.join(stock,'catalog.json'));
 if(local.format!=='dusk-mobile-shell/1'||local.clientBuild!==CLIENT_BUILD||release.version!==CLIENT_BUILD||
    store.revision!==release.revision||path.basename(root)!=='installed-client')throw Error('Release does not match installed shell');
 const folder=path.join(root,'mobile-cache');
 await fs.mkdir(folder);
 const index=new Map(),seen=new Map();
 let bytes=0;
 async function put(dir,name,expected,urls,size){
  const ext=name.split('.').at(-1);
  if(!extensions.has(ext)||!/^[-a-zA-Z0-9_. /]+$/.test(name)||name.startsWith('/')||name.includes('..')||
       !/^[a-f0-9]{64}$/.test(expected))throw Error('Unrecognised cache input '+name);
  const compressed=['bin','glb','gltf','json','svg','f32','u8'].includes(ext);
  const file=expected+'.'+ext+(compressed?'.dpack':'');
  if(!seen.has(file)){
   const src=path.join(dir,name);
   const info=await fs.lstat(src);
   if(!info.isFile()||info.size>128*1024*1024||(size!=null&&size!==info.size))throw Error('Invalid cache input '+name);
   const data=await fs.readFile(src);
   if(sha(data)!==expected)throw Error('Bad cache input '+name);
   const body=compressed?gzipSync(data,{level:6}):data;
   await fs.writeFile(path.join(folder,file),body,{flag:'wx'});
   const local=await fs.readFile(path.join(folder,file));
   if(sha(compressed?gunzipSync(local):local)!==expected)throw Error('Cache write failed '+name);
   seen.set(file,data.length);bytes+=body.length;
  }
  for(const url of urls){
   if(!url.startsWith('/perf/')||/[\t\r\n#]/.test(url)||url.includes('..')||index.has(url)&&index.get(url)!==file)throw Error('Invalid alias '+url);
   index.set(url,file);
  }
 }
 // Gameplay metadata and model indices are always obtained from the selected
 // host. Requests without a pinned version will always go to that host.
 for(const {id} of PERFORMANCE_MAPS){
  const dir=path.join(host,'maps-v1',id);
  const ready=await json(path.join(dir,'READY.json'));
  const mesh=await json(path.join(dir,'render-manifest.json'));
  if(mesh.id!==id||ready.id!==id)throw Error('Map identity mismatch');
  const aliases=(name,hash)=>['/perf/maps/','/perf/play/'+id+'/maps/'].map(p=>p+id+'/'+name+'?v='+hash);
  for(const entry of ['map.json','nav.json','physics.f32','physics-mask.u8','physics-groups.json','entity-collision-policy.json']){
   const h=ready.gameplayHashes[entry];
   await put(dir,(entry==='entity-collision-policy.json'?'':'compiled/')+entry,h,aliases(entry,h));
  }
  for(const {path:file,bytes:size,sha256:h} of mesh.files){
   if(!/^(?:map\.(?:gltf|bin)|prop-[a-f0-9]{16}\.webp)$/.test(file))throw Error('Unexpected render path');
   await put(dir,'render/'+file,h,aliases('render/'+file,h),size);
  }
 }
 const pub=path.join(host,'public');
 const manifest=clientAssetManifest(await json(path.join(pub,'assets/asset-manifest-mobile.json')),true);
 for(const {path:name,bytes:size,sha256:h} of manifest.files){
  if(!/^assets\/(?:audio|ui-cs2|characters-cs2|viewmodel|weapons)\//.test(name))throw Error('Unexpected media path '+name);
  const object=cosmeticObjectPath(name,h);
  const aliases=['/perf/'+encode(name)+'?v='+h.slice(0,12)];
  if(object&&store.objects[object])aliases.push(EQUIPMENT_MOUNT+object);
  await put(pub,name,h,aliases,size);
 }
 // Only the standard kit belongs in the APK. The other finishes are genuinely
 // fetched according to the current room manifest and retained by CacheStorage.
 const starter=new Set();
 const defaults=new Set(SKINS.filter(s=>s.isDefault).map(s=>s.id));
 for(const skin of store.skins)if(defaults.has(skin.id)){
   starter.add(skin.model);if(skin.animation)starter.add(skin.animation);
 }
 for(const g of GLOVES)if(g.isDefault)starter.add(cosmeticObjectPath(g.model,g.sha256));
 for(const e of store.equipment)starter.add(e.model);
 for(const file of starter){
  const spec=store.objects[file];
  if(!spec||!/^objects\/[0-9a-f]{2}\/[0-9a-f]{64}\.glb$/.test(file)||!file.endsWith('/'+spec.sha256+'.glb'))throw Error('Starter equipment mismatch');
  await put(stock,file,spec.sha256,[EQUIPMENT_MOUNT+file],spec.bytes);
 }
 if(bytes>330*1024*1024)throw Error('Unexpected mobile cache size');
 const table=[...index].sort(([a],[b])=>a.localeCompare(b)).map(([url,file])=>[url,file,seen.get(file)].join('\t')).join('\n')+'\n';
 await fs.writeFile(path.join(folder,'routes.tsv'),table,{flag:'wx'});
 return {maps:PERFORMANCE_MAPS.length,objects:seen.size,urls:index.size,bytes,starter:starter.size,version:sha(table)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [host,stock]=process.argv.slice(2),target=process.env.DUSTII_INSTALLED_CLIENT;
 if(!target||!host||!stock)throw Error('Set DUSTII_INSTALLED_CLIENT, pass a verified host and its equipment directory.');
 console.log(JSON.stringify(await stageMatchCache(...[target,host,stock].map(v=>path.resolve(v)))));
}
