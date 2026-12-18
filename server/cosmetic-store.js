import {openAsBlob} from 'node:fs';
import {bundleCatalog,inflate} from '../shared/equipment-archive.js';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {open,readFile,realpath,stat} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {EQUIPMENT_MOUNT} from '../shared/download-config.js';
import path from 'node:path';

const mime={glb:'model/gltf-binary',webp:'image/webp',mp3:'audio/mpeg'};
const sha=data=>createHash('sha256').update(data).digest('hex');
const id=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/');
const expectedKey=/^objects\/([\da-f]{2})\/([\da-f]{64})\.(glb|webp|mp3)$/;

async function checkedPath(root,key){
  const logical=path.join(root,key),resolved=await realpath(logical);
  if(resolved!==logical)throw Error('Object store must not contain links: '+key);
  return logical;
}

async function verifyBytes(handle,entry,key,stamp){
  const hash=createHash('sha256');
  for await(const block of handle.createReadStream({start:0,autoClose:false,highWaterMark:1024*1024}))hash.update(block);
  if(hash.digest('hex')!==entry.sha256||id(await handle.stat({bigint:true}))!==stamp)
    throw Error('Object digest mismatch: '+key);
}

// At most two distinct uncached objects can hash concurrently. Requests for
// the same object share one promise even when they specify different ranges.
function digestQueue(){
  const lanes=[Promise.resolve(),Promise.resolve()];
  let index=0;
  return run=>{
    const lane=index++%lanes.length;
    const checking=lanes[lane].then(run);
    lanes[lane]=checking.catch(()=>{});
    return checking;
  };
}

export function readSnapshot(directory,pin,onVerified){
  return readCatalog(directory,pin,onVerified,false);
}

async function readCatalog(directory,pin,onVerified,firstUse){
  const root=await realpath(directory);
  const index=await checkedPath(root,'catalog.json');
  if((await stat(index)).size>16*1024*1024)throw Error('Oversize catalog');
  const {revision,...catalog}=JSON.parse(await readFile(index,'utf8'));
  if(catalog.version!==1||!catalog.objects||revision!==sha(JSON.stringify(catalog))||
     (pin!=null&&pin!==revision))throw Error('Catalog revision mismatch');
  const objects=Object.entries(catalog.objects);
  if(!objects.length)throw Error('Empty catalog');
  const verified=Array(objects.length);
  const enqueue=digestQueue();
  async function verify([key,entry]){
    const match=expectedKey.exec(key);
    if(!match||match[1]!==match[2].slice(0,2)||entry?.sha256!==match[2]||
       !Number.isSafeInteger(entry.bytes)||entry.bytes<=0)throw Error('Invalid object key or metadata');
    const file=await checkedPath(root,key);
    const handle=await open(file,'r');
    try{
      const info=await handle.stat({bigint:true});
      if(!info.isFile()||info.size!==BigInt(entry.bytes))throw Error('Object size mismatch: '+key);
      const item={file,stamp:id(info),mime:mime[match[3]],size:entry.bytes,etag:'"'+entry.sha256+'"'};
      if(firstUse){
        let check;
        item.verify=reader=>check??=enqueue(()=>verifyBytes(reader,entry,key,item.stamp));
      }else await verifyBytes(handle,entry,key,item.stamp);
      return ['/'+key,item];
    } finally {await handle.close();}
  }
  let cursor=0,done=0,error;
  async function worker(){
    while(!error&&cursor<objects.length){
      const i=cursor++;
      try{
        verified[i]=await verify(objects[i]);
        if(!error)onVerified?.(++done,objects.length);
      }catch(cause){
        error??=cause;
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(firstUse?4:1,objects.length)},worker));
  if(error)throw error;
  return finishSnapshot(new Map(verified),catalog,revision);
}

function finishSnapshot(files,catalog,revision){
  const data=Buffer.from(JSON.stringify({...catalog,revision})+'\n');
  files.set('/catalog.json',{data,mime:'application/json; charset=utf-8',size:data.length,etag:'"'+sha(data)+'"'});
  return {files,revision};
}

// A portable host can mount the same release that players import. Only read
// the central directory, the pinned catalog and the requested entries. Coalesce
// simultaneous range/HEAD requests and cap the decompressed LRU by byte count.
async function readArchive(source,pin,onVerified,firstUse){
  const file=await realpath(source);
  const info=await stat(file,{bigint:true});
  if(!info.isFile())throw Error('Equipment archive must be a file');
  const stamp=id(info),blob=await openAsBlob(file);
  const {entries,catalog,revision}=await bundleCatalog(blob);
  if(pin!=null&&pin!==revision)throw Error('Catalog revision mismatch');
  const enqueue=digestQueue(),cache=new Map(),pending=new Map(),files=new Map();
  const limit=48*1024*1024;
  let held=0;
  function load(key,entry){
    if(cache.has(key)){
      const bytes=cache.get(key);
      cache.delete(key);
      cache.set(key,bytes);
      return bytes;
    }
    if(pending.has(key))return pending.get(key);
    const task=enqueue(async()=>{
      const data=await inflate(blob,entry);
      if(data.length!==entry.size||sha(data)!==catalog.objects[key].sha256)
        throw Error('Object digest mismatch: '+key);
      if(data.length<=limit){
        while(held+data.length>limit){
          const first=cache.keys().next().value;
          held-=cache.get(first).length;
          cache.delete(first);
        }
        cache.set(key,data);
        held+=data.length;
      }
      return data;
    }).finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  }
  for(const [key,asset] of Object.entries(catalog.objects)){
    const entry=entries.get(key);
    const item={source:file,stamp,mime:entry.mime,size:entry.size,etag:'"'+asset.sha256+'"',load:()=>load(key,entry)};
    if(!firstUse)await item.load();
    files.set('/'+key,item);
    onVerified?.(files.size,entries.size-1);
  }
  if(id(await stat(file,{bigint:true}))!==stamp)throw Error('Equipment archive changed during startup');
  return finishSnapshot(files,catalog,revision);
}

// Single byte ranges suffice for the browser's audio player. Avoid allocating
// buffers proportional to either a model or a client-supplied range.
function bytes(header,size){
  if(!header)return {start:0,end:size-1,partial:false};
  const parsed=/^bytes=(\d*)-(\d*)$/.exec(header);
  if(!parsed||(!parsed[1]&&!parsed[2]))return null;
  const start=parsed[1]?Number(parsed[1]):Math.max(0,size-Number(parsed[2]));
  const end=parsed[1]&&parsed[2]?Math.min(size-1,Number(parsed[2])):size-1;
  return start<=end&&start<size?{start,end,partial:true}:null;
}

async function serve(req,res,files,pathname=req.url){
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Expose-Headers','ETag, Content-Length, Content-Range, Accept-Ranges');
  res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  const item=files.get(pathname);
  if(!item)return res.writeHead(404).end();
  if(req.method==='OPTIONS')return res.writeHead(204,{'Access-Control-Allow-Methods':'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers':'Range, If-None-Match, If-Range','Access-Control-Max-Age':'600'}).end();
  if(req.method!=='GET'&&req.method!=='HEAD')return res.writeHead(405,{Allow:'GET, HEAD, OPTIONS'}).end();
  let handle;
  try{
    let data=item.data;
    if(item.load){
      if(id(await stat(item.source,{bigint:true}))!==item.stamp)return res.writeHead(503).end();
      data=await item.load();
    }else if(item.file){
      handle=await open(item.file,'r');
      if(id(await handle.stat({bigint:true}))!==item.stamp)return res.writeHead(503).end();
      // No bytes, ETags, lengths or 304 responses before the digest passes.
      if(item.verify)await item.verify(handle);
    }
    const headers={'Content-Type':item.mime,ETag:item.etag,'Accept-Ranges':'bytes',
      'Cache-Control':item.data?'no-cache':'public, max-age=31536000, immutable'};
    if(req.headers['if-none-match']?.split(/\s*,\s*/).some(s=>s==='*'||s.replace(/^W\//,'')===item.etag)){
      return res.writeHead(304,headers).end();
    }
    const key=req.headers['if-range'];
    const range=bytes(req.method==='GET'&&(!key||key===item.etag)?req.headers.range:null,item.size);
    if(!range)return res.writeHead(416,{'Content-Range':'bytes */'+item.size}).end();
    const {start,end,partial}=range;
    if(partial)headers['Content-Range']=`bytes ${start}-${end}/${item.size}`;
    headers['Content-Length']=end-start+1;
    if(res.destroyed)return;
    res.writeHead(partial?206:200,headers);
    if(req.method==='HEAD')return res.end();
    if(data)return res.end(data.subarray(start,end+1));
    await pipeline(handle.createReadStream({start,end,autoClose:false}),res);
  } finally {await handle?.close();}
}

// Local command-line tools take either a deterministic bundle or a directory.
// Production mounts always require an independently configured revision.
export async function localEquipmentSource(source){
  const pathName=path.resolve(source);
  const info=await stat(pathName);
  if(info.isFile()){
    const {revision}=await bundleCatalog(await openAsBlob(pathName));
    return {archive:pathName,revision};
  }
  if(!info.isDirectory())throw Error('Expected an equipment directory or ZIP');
  const index=path.join(pathName,'catalog.json');
  if((await stat(index)).size>16*1024*1024)throw Error('Oversize catalog');
  return {directory:pathName,revision:JSON.parse(await readFile(index,'utf8')).revision};
}

export async function startCosmeticOrigin({directory,archive,revision,port=0,host='127.0.0.1'}={}){
  if(!!directory===!!archive||!Number.isInteger(port)||port<0||port>65535)throw Error('Expected one equipment source and port');
  const snapshot=archive?await readArchive(archive,revision):await readSnapshot(directory,revision);
  const server=createServer({requestTimeout:20000,headersTimeout:10000},(req,res)=>{
    serve(req,res,snapshot.files).catch(()=>{
      if(res.destroyed)return;
      if(res.headersSent)res.destroy();
      else res.writeHead(503,{'Cache-Control':'no-store'}).end();
    });
  });
  server.maxRequestsPerSocket=512;
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,host,()=>{server.off('error',reject);resolve();});
  });
  return {server,revision:snapshot.revision,count:snapshot.files.size-1};
}


// Opt-in. The gateway and standalone store use the same catalog verification,
// allowlist, object identity checks, cache headers and byte-range handling.
export async function mountEquipment(env,onVerified){
  const directory=env.DUSK_EQUIPMENT_DIRECTORY,revision=env.DUSK_EQUIPMENT_REVISION;
  const archive=env.DUSK_EQUIPMENT_ARCHIVE;
  if(!directory&&!archive&&!revision)return null;
  if(directory&&archive)throw Error('Choose one equipment source, directory or archive');
  if(!(directory||archive)||!/^[a-f0-9]{64}$/.test(revision||''))throw Error('Equipment source and revision are required together');
  if(env.DUST2_COSMETIC_BASE_URL)throw Error('Cannot use both a local equipment mount and another cosmetic origin');
  const mode=env.DUSK_EQUIPMENT_VERIFY||'full';
  if(!['full','first-use'].includes(mode))throw Error('Unknown equipment verification mode');
  const snapshot=await (archive?readArchive:readCatalog)(archive||directory,revision,onVerified,mode==='first-use');
  return {
    base:EQUIPMENT_MOUNT,revision:snapshot.revision,count:snapshot.files.size-1,
    async handle(req,res){
      if(!req.url.startsWith(EQUIPMENT_MOUNT))return false;
      const key=req.url.slice(EQUIPMENT_MOUNT.length-1);
      try{await serve(req,res,snapshot.files,key);}
      catch{
        if(!res.destroyed){
          if(res.headersSent)res.destroy();
          else res.writeHead(503,{'Cache-Control':'no-store'}).end();
        }
      }
      return true;
    }
  };
}
