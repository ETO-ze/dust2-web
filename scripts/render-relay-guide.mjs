/** Attach this release's offline manual to the matching private host.
 * This command never starts a server, fetches resources or replaces reports. */
import {readFile,open,lstat,stat,statfs,unlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

export function buildGuide(template,data,icon){
  if(template.split('@DATA@').length!==2||!template.includes('@FAV@'))throw Error('Unexpected guide template');
  const json=JSON.stringify(data).replaceAll('<','\\u003c');
  return template.replaceAll('@FAV@',icon.toString('base64')).replace('@DATA@',()=>json);
}

export function checkSnapshot(data){
  const mapKeys=Object.keys(data.mapSignatures);
  assert.equal(mapKeys.length,data.build.maps);
  const key=(group,map,mode,seed)=>JSON.stringify([group,map,mode,seed]);
  const pending=new Map();
  for(const {group,options,rows,ship} of data.panels){
    assert.equal(ship,true,'Portable rerun incomplete');
    assert.equal(rows,options.cases.length*options.seeds.length*mapKeys.length);
    for(const map of mapKeys)for(const mode of options.cases)for(const seed of options.seeds){
      const id=key(group,map,mode,seed);
      assert(!pending.has(id),'Duplicate simulation');
      pending.set(id,options.seconds);
    }
  }
  assert(pending.size>0);
  for(const r of data.replays){
    const id=key(r.panel,r.map,r.mode,r.seed);
    assert(r.seconds>=0&&r.seconds<=pending.get(id),'Missing or invalid simulation '+id);
    pending.delete(id);
    let last=-Infinity;
    const offered=new Map();
    for(const e of r.events){
      assert(Number.isInteger(e.ms)&&e.ms>=last,'Unordered timeline');
      last=e.ms;
      if(e.kind==='pass'){
        assert(!offered.has(e.number));
        offered.set(e.number,e);
      }else if(e.kind==='catch'){
        const prior=offered.get(e.number);
        assert(prior&&prior.item===e.item&&prior.to===e.actor&&e.ms-prior.ms<=2800,'Unmatched catch');
        offered.delete(e.number);
      }else assert.equal(e.kind,'use');
    }
  }
  assert.equal(pending.size,0,'Incomplete replay data');
}

// A full disk can leave a zero-byte marker at an exclusive output path.
// Check space in allocation blocks. If a write later fails, remove only the
// regular files that this invocation actually created and still owns.
export async function publishGuide(root,files,{space=statfs,write=(f,v)=>f.writeFile(v)}={}){
  const {bsize,bavail}=await space(root);
  let required=0;
  for(const [name,value] of files){
    assert(name==='relay-validation.json'||name==='使用说明.html','Unknown guide file');
    assert(!existsSync(join(root,name)),'Already exists '+name);
    if(bsize>0)required+=Math.ceil(Buffer.byteLength(value)/bsize);
  }
  if(required>bavail)throw Object.assign(Error('Not enough free disk space for the offline guide'),{code:'ENOSPC'});
  const added=[];
  try{
    for(const [name,value] of files){
      const path=join(root,name);
      const handle=await open(path,'wx');
      try{
        const {ino,birthtimeNs}=await handle.stat({bigint:true});
        // On Windows lstat can expose zero as the volume ID, while fstat
        // reports the serial number. Compare path metadata to path metadata.
        const created=await lstat(path,{bigint:true});
        assert(created.isFile()&&created.ino===ino&&created.birthtimeNs===birthtimeNs,'Output replaced');
        added.push({path,ino,birthtimeNs,dev:created.dev});
        await write(handle,value);
        await handle.sync();
      }finally{
        await handle.close();
      }
    }
  }catch(error){
    const issues=[];
    for(const {path,ino,birthtimeNs,dev} of added.reverse()){
      try{
        const current=await lstat(path,{bigint:true});
        if(ino!==0n&&current.isFile()&&current.dev===dev&&current.ino===ino&&current.birthtimeNs===birthtimeNs)await unlink(path);
      }catch(e){if(e.code!=='ENOENT')issues.push(e);}
    }
    if(issues.length)throw new AggregateError([error,...issues],'Failed to write and roll back offline guide',{cause:error});
    throw error;
  }
}

async function attach(root,verify){
  const read=name=>readFile(join(root,name));
  const text=async url=>(await readFile(url,'utf8')).replaceAll('\r\n','\n');
  const report=await text(new URL('../docs/validation/relay-20261215.json',import.meta.url));
  const data=JSON.parse(report);
  checkSnapshot(data);
  assert.deepEqual(JSON.parse(await read('relay-release.json')),data.build,'Host build mismatch');
  const digest=async name=>createHash('sha256').update(await read(name)).digest('hex');
  for(const [name,hash] of Object.entries(data.components))assert.equal(await digest(name),hash,name);
  for(const [name,version] of Object.entries(data.publicInventory))assert.equal(JSON.parse(await read(name)).version,version,name);
  assert.equal(await digest('DUSKRAIN-mobile-preview.apk'),data.apk.sha256,'Android preview mismatch');
  const template=await text(new URL('./relay-guide.html',import.meta.url));
  const guide=buildGuide(template,data,await read('public/icons/icon-192.png'));
  const files=new Map([['relay-validation.json',report],['使用说明.html',guide]]);
  for(const [,link] of template.matchAll(/href="\.\/([^"]+)"/g)){
    if(!files.has(link))assert((await stat(join(root,link))).isFile(),link);
  }
  if(!verify)await publishGuide(root,files);
  for(const [name,value] of files)assert((await read(name)).equals(Buffer.from(value)),'Mismatched '+name);
  console.log('Verified offline guide and '+data.replays.length+' timelines');
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [root,mode,...args]=process.argv.slice(2);
  if(!root||args.length||mode&&mode!=='--verify')throw Error('usage: node scripts/render-relay-guide.mjs <host> [--verify]');
  await attach(resolve(root),mode==='--verify');
}
