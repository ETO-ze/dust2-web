/** Lightweight, first-party nine-map Android shell. Uses a separate, empty
 * output directory. Never reads signing keys, server files or the map depot. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {CLIENT_BUILD,ASSET_VERSION} from '../shared/online-build.js';

const repo=fileURLToPath(new URL('../',import.meta.url));
const root=path.resolve(process.env.DUSTII_WEB_DIST||'artifacts/performance-maps/client-dist');
const out=path.resolve(process.env.DUSTII_INSTALLED_CLIENT||'artifacts/mobile/installed-client');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const mobile=path.join(out,'mobile');
const files=[];
if(path.basename(out)!=='installed-client'||out===root)throw Error('Choose a dedicated installed-client directory.');
await fs.mkdir(out,{recursive:true});
if((await fs.readdir(out)).length)throw Error('Choose a fresh, empty installed-client directory for this build.');
async function add(name,source,edit=x=>x){
 const bytes=edit(await fs.readFile(source));
 const target=path.join(mobile,name);
 await fs.mkdir(path.dirname(target),{recursive:true});
 await fs.writeFile(target,bytes,{flag:'wx'});
 const id=digest(bytes);
 if(digest(await fs.readFile(target))!==id)throw Error('Staging mismatch '+name);
 files.push({path:'mobile/'+name,bytes:bytes.length,sha256:id});
}
function page(input){
 let html=input.toString().replace('<!-- MAP_LIBRARY_BASE -->','<base href="/perf/">');
 if(!html.includes('<base href="/perf/">')||!html.includes('type="module"'))throw Error('Expected a compiled nine-map client');
 return Buffer.from(html.replace(/name="dusk-(?:effects|ui)"/g,'$& data-installed'));
}
await add('lobby.html',path.join(root,'scripts/maps/mode-ui/index.html'),page);
await add('play.html',path.join(root,'private.html'),page);
await add('tools.html',path.join(root,'portal-tools.html'),page);
await add('ui/icon.png',path.join(repo,'scripts/maps/mode-ui/icon.png'));
// Only include a binary map block if it matches the checked-in revision.
// Arbitrary .bin files, including physics and unreviewed assets, stay out.
const mapBlocks=new Map();
for(const {id} of PERFORMANCE_MAPS){
 for(const [kind,extension] of [['map-grounding','bin'],['map-repairs','bin'],['map-reflections','webp']]){
  const file=id+'.'+extension;
  const hash=digest(await fs.readFile(path.join(repo,'client',kind,file)));
  mapBlocks.set(hash,{id,kind,extension});
 }
}
const source=path.join(root,'assets');
for(const f of (await fs.readdir(source,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
 if(!f.isFile())continue;
 if(/^de_[a-z0-9]+-[a-zA-Z0-9_-]{8}\.(bin|webp)$/.test(f.name)){
  const data=await fs.readFile(path.join(source,f.name));
  const hash=digest(data),block=mapBlocks.get(hash);
  if(!block&&f.name.endsWith('.webp')){
   await add('assets/'+f.name,path.join(source,f.name));
   continue;
  }
  if(!block||!f.name.startsWith(block.id+'-')||!f.name.endsWith('.'+block.extension))throw Error('Unverified map detail '+f.name);
  await add('assets/'+f.name,path.join(source,f.name));
  mapBlocks.delete(hash);
  continue;
 }
 if(!/^dusk-(?:fx|ui)-[0-9a-f]{8}\.bin$/.test(f.name)&&!/^[-\w.]+-[a-zA-Z0-9_-]{8}\.(?:js|css|otf|woff2|png|svg|webp|mp3|glb)$/.test(f.name))continue;
 await add('assets/'+f.name,path.join(source,f.name));
}
if(mapBlocks.size)throw Error('Missing map detail blocks: '+[...mapBlocks.values()].map(b=>b.id+'/'+b.kind).join(','));
const previews=path.join(repo,'scripts/maps/mode-previews');
const previewNames=new Set(['previews.json']);
const pictures=JSON.parse(await fs.readFile(path.join(previews,'previews.json'),'utf8')).maps;
for(const {id} of PERFORMANCE_MAPS){
 for(const value of Object.values(pictures[id]))if(typeof value==='string'&&value.startsWith(id+'-'))previewNames.add(value);
}
for(const f of await fs.readdir(previews,{withFileTypes:true})){
 if(f.isFile()&&previewNames.has(f.name)&&/^(?:previews\.json|de_[-a-z0-9_]+\.webp)$/.test(f.name))
  await add('mode-previews/'+f.name,path.join(previews,f.name));
}
const paths=new Set(files.map(f=>f.path));
for(const entry of ['lobby','play','tools']){
 const html=await fs.readFile(path.join(mobile,entry+'.html'),'utf8');
 for(const [,id] of html.matchAll(/content="fx1:[a-f0-9]{64}:([a-f0-9]{64})"/g)){
  if(!files.some(f=>f.path.endsWith('-'+id.slice(0,8)+'.bin')&&f.sha256===id))throw Error('Missing or mismatched client block');
 }
 for(const [,name] of html.matchAll(/(?:href|src)="(?:\.\/|\/perf\/)(assets\/[-\w.]+\.(?:js|css))"/g)){
  if(!paths.has('mobile/'+name))throw Error('Missing shell entry '+name);
 }
}
const bytes=files.reduce((n,f)=>n+f.bytes,0);
const detailBytes=files.filter(f=>/^mobile\/assets\/de_[a-z0-9]+-[a-zA-Z0-9_-]{8}\.bin$/.test(f.path)).reduce((n,f)=>n+f.bytes,0);
if(detailBytes>112*1024*1024)throw Error('Map details exceed the approved mobile payload');
const previewBytes=files.filter(f=>f.path.startsWith('mobile/mode-previews/')).reduce((n,f)=>n+f.bytes,0);
if(previewBytes>9*1024*1024)throw Error('Mobile map previews over budget');
if(bytes-detailBytes-previewBytes>21*1024*1024)throw Error('Mobile shell over budget. Check for accidentally bundled models.');
for(const name of previewNames)if(!paths.has('mobile/mode-previews/'+name))throw Error('Missing preview '+name);
const manifest={format:'dusk-mobile-shell/1',clientBuild:CLIENT_BUILD,assetVersion:ASSET_VERSION,files};
await fs.writeFile(path.join(out,'bundle-manifest.json'),JSON.stringify(manifest),{flag:'wx'});
console.log(JSON.stringify({directory:out,files:files.length,bytes,detailBytes,clientBuild:CLIENT_BUILD}));
