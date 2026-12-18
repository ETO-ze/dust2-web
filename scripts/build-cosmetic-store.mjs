/**
 * Offline-only content-addressed origin. No game server credentials or
 * deployment side effects. An immutable object is published before its index.
 */
import {auditLibrary} from './audit-cosmetics.mjs';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readFile, rename, stat, copyFile, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SKINS} from '../shared/skins.js';
import {GLOVES} from '../shared/gloves.js';
import {UTILITY_ASSETS} from '../shared/utility-assets.js';
import {WEAPONS} from '../shared/weapons.js';
import {AGENT_CATALOG} from '../shared/agents.js';
import {AGENT_ASSETS} from '../shared/agent-assets.js';
import {AGENT_ARM_ASSETS} from '../shared/agent-arm-assets.js';
import {MUSIC_KITS} from '../shared/music-kits.js';
import {cosmeticObjectPath} from '../shared/cosmetic-objects.js';
import legacy from '../shared/legacy-optional-music.json' with {type:'json'};
import extra from '../shared/monstercat-music.json' with {type:'json'};
import actions from '../shared/music-action-cues.json' with {type:'json'};

const project=fileURLToPath(new URL('../',import.meta.url));
const digest=data=>createHash('sha256').update(data).digest('hex');
export function createCatalog(base) {
  const objects=new Map(), paths=new Map();
  function ref(logical,file) {
    const {sha256,bytes}=file;
    const key=cosmeticObjectPath(logical,sha256);
    if(!key||!Number.isSafeInteger(bytes)||bytes<1)throw Error('Invalid resource '+logical);
    if(paths.has(logical)&&paths.get(logical)!==key)throw Error('Conflicting versions for '+logical);
    paths.set(logical,key);
    if(objects.has(key)&&objects.get(key).bytes!==bytes)throw Error('Size conflict '+logical);
    objects.set(key,{sha256,bytes});
    return key;
  }
  const skins=SKINS.map(s=>({
    id:s.id,name:s.name,weapon:s.weapon,model:ref(s.model,s),condition:s.condition,
    ...(s.paintkit?{paintkit:s.paintkit,wear:s.wear,wearMin:s.wearMin}:{}),
    ...(s.modelKey?{modelKey:s.modelKey}:{}),...(s.patternSeed!=null?{patternSeed:s.patternSeed}:{}),
    ...(s.collection==='local'?{collection:s.collection,maskSource:s.maskSource}:{}),
    ...(s.otherPaintkits?{otherPaintkits:s.otherPaintkits}:{}),
    ...(s.referenceSeed?{referenceSeed:s.referenceSeed,projection:s.projection}:{}),
    preview:ref(s.preview,{sha256:s.previewSha256,bytes:s.previewBytes}),
    ...(s.animation?{animation:ref(s.animation.model,s.animation)}:{}),
  }));
  const agents=AGENT_CATALOG.map(({id,team,name})=>{
    const body=AGENT_ASSETS[id],arms=AGENT_ARM_ASSETS[id];
    return {id,name,team,body:ref(body.model,body),arms:ref(arms.model,arms),
      preview:ref(body.preview.file,body.preview)};
  });
  const gloves=GLOVES.map(g=>({id:g.id,name:g.name,family:g.family,definition:g.definition,paintkit:g.paintkit,
    wear:g.wear,wearMin:g.wearMin,condition:g.condition,model:ref(g.model,g),
    preview:ref(g.preview,{sha256:g.previewSha256,bytes:g.previewBytes})}));
  const kits={...base,...legacy,...extra};
  const music=Object.keys(MUSIC_KITS).filter(k=>k!=='none').map(id=>{
    const cues={...kits[id].cues,startAction:actions[id]};
    if(!cues.mvp||!cues.startAction)throw Error('Missing music events '+id);
    return {id,name:MUSIC_KITS[id],cues:Object.fromEntries(Object.entries(cues).map(([cue,c])=>
      [cue,ref('assets/audio/music/optional/'+c.file,c)]))};
  });
  const weapons=Object.keys(WEAPONS);
  if(weapons.some(id=>!skins.some(s=>s.weapon===id)))throw Error('Missing weapon model');
  const equipment=Object.values(UTILITY_ASSETS).map(file=>({id:file.id,model:ref(file.model,file)}));
  const catalog={version:1,weapons,skins,agents,gloves,music,equipment,objects:Object.fromEntries(objects)};
  return {catalog:{...catalog,revision:digest(JSON.stringify(catalog))},paths};
}

async function verify(file,expected) {
  const info=await stat(file);
  if(!info.isFile()||info.size!==expected.bytes)throw Error('Size mismatch '+file);
  const hash=createHash('sha256');
  for await(const block of createReadStream(file,{highWaterMark:1024*1024}))hash.update(block);
  if(hash.digest('hex')!==expected.sha256)throw Error('SHA-256 mismatch '+file);
}
async function atomicWrite(file,produce) {
  const tmp=file+'.'+process.pid+'.part';
  await mkdir(path.dirname(file),{recursive:true});
  try { await produce(tmp);await rename(tmp,file); }
  finally { await rm(tmp,{force:true}); }
}

export async function buildStore({root=path.join(project,'public'),output,verifyOnly=false}={}) {
  if(verifyOnly&&!output)throw Error('Missing object directory');
  const base=JSON.parse(await readFile(path.join(root,'assets/audio/music/manifest.json'),'utf8'));
  const {catalog,paths}=createCatalog(base.kits);
  const seen=new Set();
  for(const [name,key] of paths){
    const source=path.join(root,name),expected=catalog.objects[key];
    if(!verifyOnly)await verify(source,expected);
    if(!output||seen.has(key))continue;
    seen.add(key);
    const target=path.join(output,key);
    const exists=await stat(target).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
    if(verifyOnly||exists)await verify(target,expected);
    else await atomicWrite(target,async tmp=>{await copyFile(source,tmp);await verify(tmp,expected);});
  }
  const sourceFiles=new Map([...paths].map(([logical,key])=>[key,logical]));
  const coverage=await auditLibrary(catalog,key=>output?path.join(output,key):path.join(root,sourceFiles.get(key)));
  if(output){
    const index=path.join(output,'catalog.json'),json=JSON.stringify(catalog)+'\n';
    if(!verifyOnly)await atomicWrite(index,tmp=>writeFile(tmp,json));
    if((await readFile(index,'utf8'))!==json)throw Error('Store index does not match this release');
  }
  return {revision:catalog.revision,coverage,weapons:catalog.weapons.length,skins:catalog.skins.length,gloves:catalog.gloves.length,
    equipment:catalog.equipment.length,agents:catalog.agents.length,kits:catalog.music.length,files:paths.size,objects:Object.keys(catalog.objects).length,
    bytes:Object.values(catalog.objects).reduce((n,f)=>n+f.bytes,0)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [action,output]=process.argv.slice(2);
  if(!['--check','--build','--verify'].includes(action)||((action!=='--check')!==!!output))
    throw Error('Use --check, --build <directory> or --verify <directory>');
  console.log(JSON.stringify(await buildStore({output,verifyOnly:action==='--verify'})));
}
