import {openAsBlob,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {equipmentFiles} from '../client/equipment-import.js';
import {importBundle} from '../client/equipment-zip.js';

export async function verifyPack(path,expectedDigest){
  const stream=createReadStream(path,{highWaterMark:1024*1024});
  const digest=createHash('sha256');
  for await(const chunk of stream)digest.update(chunk);
  const sha256=digest.digest('hex');
  if(expectedDigest&&expectedDigest.toLowerCase()!==sha256)throw Error('Archive checksum mismatch');
  const file=await openAsBlob(path),known=equipmentFiles();
  const types={};
  const stats=await importBundle(file,known,{
    saved:async()=>false,
    save:async(item,data,mime)=>{
      if(data.byteLength!==item.bytes)throw Error('Truncated data for '+item.model);
      types[mime]=(types[mime]||0)+1;
    }
  });
  if(stats.skipped||stats.written!==known.size)throw Error('The bundle does not exactly match this build');
  return {sha256,archiveBytes:file.size,objects:stats.written,uncompressed:stats.bytes,types};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [file,expected]=process.argv.slice(2);
  if(!file)throw Error('Expected: <equipment.zip> [expected sha256]');
  console.log(JSON.stringify(await verifyPack(file,expected)));
}
