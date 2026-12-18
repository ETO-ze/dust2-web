/**
 * Deterministic ZIP32 bundle for a verified DUSKRAIN equipment origin.
 * Unzip directly into a directory for cosmetics:serve or import it in the game.
 * One asset at a time. Never stage the full library in RAM.
 */
import {createHash} from 'node:crypto';
import {open,readFile,link,unlink,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32,deflateRawSync} from 'node:zlib';
import {readSnapshot} from './serve-cosmetic-store.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const limit=0xffffffff;

export async function writeBundle(items,output){
  if(!items.length||items.length>=65535)throw Error('ZIP32 object limit exceeded');
  const temp=output+'.'+process.pid+'.part';
  await mkdir(dirname(resolve(output)),{recursive:true});
  const file=await open(temp,'wx');
  const hash=createHash('sha256');
  const directory=[];
  let offset=0;
  async function append(bytes){
    if(offset+bytes.length>=limit)throw Error('Bundle exceeds ZIP32 capacity, split the collection by category.');
    let start=0;
    while(start<bytes.length){
      const {bytesWritten}=await file.write(bytes,start,bytes.length-start);
      if(!bytesWritten)throw Error('Short write');
      start+=bytesWritten;
    }
    offset+=bytes.length;hash.update(bytes);
  }
  try{
    for(const [key,entry] of items){
      const raw=entry.data??await readFile(entry.file);
      if(raw.length!==entry.size||entry.etag!=='"'+sha(raw)+'"')throw Error('Unexpected change: '+key);
      const name=Buffer.from(key.slice(1),'ascii');
      const zipped=key.endsWith('.mp3')||key.endsWith('.webp')?raw:deflateRawSync(raw,{level:4});
      const block=zipped.length<raw.length?zipped:raw;
      const common=Buffer.alloc(26);
      common.writeUInt16LE(20,0);
      common.writeUInt16LE(block===raw?0:8,4);
      common.writeUInt16LE(33,8); // 1980-01-01
      common.writeUInt32LE(crc32(raw),10);
      common.writeUInt32LE(block.length,14);
      common.writeUInt32LE(raw.length,18);
      common.writeUInt16LE(name.length,22);
      const local=Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50);common.copy(local,4);
      const record=Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50);record.writeUInt16LE(20,4);common.copy(record,6);
      record.writeUInt32LE(offset,42);
      directory.push(record,name);
      await append(local);await append(name);await append(block);
    }
    const central=Buffer.concat(directory),end=Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);end.writeUInt16LE(items.length,8);end.writeUInt16LE(items.length,10);
    end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
    await append(central);await append(end);
    await file.sync();await file.close();
    await link(temp,output); // never overwrite an existing distribution
    return {bytes:offset,objects:items.length-1,sha256:hash.digest('hex')};
  }finally{
    await file.close();
    await unlink(temp).catch(()=>{});
  }
}

export async function packStore(root,output){
  const {files,revision}=await readSnapshot(root);
  const entries=Array.from(files);
  entries.sort(([a],[b])=>a<b?-1:a>b?1:0);
  const result=await writeBundle(entries,output);
  return {revision,...result};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [input,output]=process.argv.slice(2);
  if(!input||!output||!output.toLowerCase().endsWith('.zip'))throw Error('Expected: <verified-directory> <new-output.zip>');
  console.log(JSON.stringify(await packStore(input,output)));
}
