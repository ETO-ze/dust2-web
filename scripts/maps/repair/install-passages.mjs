// Create a NEW pool. The server, client and bots must all consume the new
// policy, navigation audit and URL hashes as a unit. Don't patch physics.f32.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {gzipSync,brotliCompressSync,constants} from 'node:zlib';
import {applyPrivateCollisionExclusions} from '../../../shared/private-map-collision.js';

export const revisedMaps=['de_train','de_inferno','de_vertigo','de_mirage','de_anubis'];
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fileHash=file=>sha(fs.readFileSync(file));
const policyName='entity-collision-policy.json';
const auditName='navigation-audit.json';
const check=(condition,message)=>{if(!condition)throw Error(message);};
const save=(file,doc)=>fs.writeFileSync(file,JSON.stringify(doc));

export function verifyRevision(id,old,next) {
  check(revisedMaps.includes(id) && next.map===id && old.map===id && old.schemaVersion===1 &&
    next.schemaVersion===1, 'Unknown collision revision for '+id);
  for (const field of ['sourceSha256','physicsSha256','groupsSha256','maskSha256','entitiesSha256']){
    check(/^[a-f0-9]{64}$/.test(next[field]) && old[field]===next[field],id+' has a different '+field);
  }
  // Do not re-enable a single previously disabled solid, or drop a native
  // exclusion that was supplied with a newer revision of the pool.
  for (const row of old.excludedGroups){
    check(next.excludedGroups.some(entry=>isDeepStrictEqual(row,entry)),id+' would discard an existing exclusion');
  }
  if(old.nativePlayerExclusions){
    check(isDeepStrictEqual(old.nativePlayerExclusions,next.nativePlayerExclusions),id+' native proof changed');
  }
  check(next.excludedGroups.reduce((n,e)=>n+e.triangles,0)===next.excludedTriangles &&
    new Set(next.excludedGroups.map(e=>e.firstTriangle)).size===next.excludedGroups.length,
    'Inconsistent group totals for '+id);
}

function verifyAudit(dir,ready) {
  const audit=read(join(dir,auditName)),policy=read(join(dir,policyName)),id=ready.id;
  const keys={'map.json':'metadata','physics.f32':'physics','nav.json':'navigation',
    'physics-mask.u8':'mask','physics-groups.json':'groups'};
  for(const [file,type] of Object.entries(keys)){
    const hash=fileHash(join(dir,'compiled',file));
    check(hash===ready.gameplayHashes[file],id+' mismatched '+file);
    if(type!=='metadata' && type!=='groups')check(hash===audit[type+'Sha256'],id+' stale '+type+' audit');
    if(type!=='metadata' && type!=='navigation')check(hash===policy[type+'Sha256'],id+' stale '+type+' policy');
  }
  const meta=read(join(dir,'compiled/map.json'));
  check(id===meta.id && policy.map===id && audit.map===id && meta.sourceSha256===ready.gameplaySha256 &&
    audit.sourceSha256===policy.sourceSha256 && policy.sourceSha256===meta.sourceSha256,id+' mismatched map identity');
  check(audit.schemaVersion===2 && audit.policySha256===fileHash(join(dir,policyName)) &&
    audit.policySha256===ready.gameplayHashes[policyName] && audit.spawnSiteRoutesPassed &&
    audit.routes.length===4 && audit.routes.every(r=>r.passed) && audit.standaloneEdgesTested>0,
    id+' missing current navigation checks');
  return audit;
}

function replacePolicy(dir,ready,bytes) {
  const name=join(dir,policyName);
  for(const [file,amount,buffer] of [[name,'rawBytes',bytes],
    [name+'.gz','gzipBytes',gzipSync(bytes,{level:3})],
    [name+'.br','brotliBytes',brotliCompressSync(bytes,{params:{[constants.BROTLI_PARAM_QUALITY]:8}})]]){
    if(file!==name && !fs.existsSync(file))continue;
    if(Number.isSafeInteger(ready[amount]))ready[amount]+=buffer.length-fs.statSync(file).size;
    fs.writeFileSync(file,buffer);
  }
  ready.gameplayHashes[policyName]=sha(bytes);
  save(join(dir,'READY.json'),ready);
}

function auditAll(reports) {
  const temp=fs.mkdtempSync(join(tmpdir(),'map-passage-'));
  const file=join(temp,'exports.json');
  try {
    save(file,reports);
    execFileSync(process.execPath,[resolve(import.meta.dirname,'../validate-navigation.mjs'),
      '--source-air','--all-edges'],{windowsHide:true,stdio:'inherit',env:{...process.env,DUSTII_MAP_LIBRARY:temp}});
  } finally {
    if(fs.existsSync(file))fs.unlinkSync(file);
    fs.rmdirSync(temp);
  }
}

export function buildPool(source,destination){
  const src=fs.realpathSync(source);
  const output=resolve(destination);
  const dst=join(fs.realpathSync(dirname(output)),basename(output));
  check(!fs.existsSync(dst),'Select a new output directory');
  const tail=relative(src,dst);
  check(isAbsolute(tail)||tail==='..'||tail.startsWith('..'+sep),'Output must be outside the original pool');
  const catalog=read(join(src,'catalog.json'));
  check(Array.isArray(catalog.maps) && new Set(catalog.maps.map(m=>m.id)).size===catalog.maps.length &&
    catalog.maps.every(m=>/^de_[a-z0-9]+$/.test(m.id)),'Invalid map IDs');
  const changes=[];
  for (const id of revisedMaps){
    const original=join(src,id);
    const record=catalog.maps.find(e=>e.id===id);
    const ready=read(join(original,'READY.json'));
    check(record && ready.id===id && isDeepStrictEqual(ready.gameplayHashes,record.gameplayHashes),id+' inconsistent catalog');
    verifyAudit(original,ready);
    const bytes=fs.readFileSync(join(import.meta.dirname,'policies',id+'.json'));
    const policy=JSON.parse(bytes);
    verifyRevision(id,read(join(original,policyName)),policy);
    const groups=read(join(original,'compiled/physics-groups.json'));
    applyPrivateCollisionExclusions(fs.readFileSync(join(original,'compiled/physics-mask.u8')),groups,policy);
    if(sha(bytes)!==ready.gameplayHashes[policyName])changes.push({id,record,ready,bytes});
  }
  // Dereference any read-only directory links from a developer pool. The
  // result must also work independently on a different machine.
  fs.mkdirSync(dst);
  fs.cpSync(src,dst,{recursive:true,dereference:true,force:false,errorOnExist:true,
    filter:file=>!['catalog.json','catalog.json.br','catalog.json.gz','exports.json'].includes(relative(src,file))});
  for(const {id,record,ready,bytes} of changes){
    const dir=join(dst,id);
    replacePolicy(dir,ready,bytes);
    Object.assign(record,ready);
  }
  // The shared sole contact also changed. Recheck movement on unchanged
  // maps so that a running client and a bot plan use the same controller.
  auditAll(catalog.maps.map(({id,gameplaySha256})=>({id,directory:join(dst,id),sourceSha256:gameplaySha256})));
  for(const {id} of catalog.maps){
    const dir=join(dst,id);
    const audit=verifyAudit(dir,read(join(dir,'READY.json')));
    // The complete audit is part of the room signature. Timing is useful
    // in the build log, but must not invalidate a second identical build.
    delete audit.elapsedSeconds;
    save(join(dir,auditName),audit);
    console.log(id,audit.standable,'positions',audit.acceptedEdges.length,'validated edges');
  }
  // Write the catalog last. An incomplete pool can never masquerade as ready.
  save(join(dst,'catalog.json'),catalog);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.length!==4)throw Error('Usage: node scripts/maps/repair/install-passages.mjs <maps-v1> <new-maps-v1>');
  buildPool(process.argv[2],process.argv[3]);
}
