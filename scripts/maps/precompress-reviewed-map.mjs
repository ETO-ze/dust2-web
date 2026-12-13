import fs from 'node:fs';
import {brotliCompressSync,brotliDecompressSync,constants} from 'node:zlib';

let total=0;
for(const path of process.argv.slice(2)){
  const raw=fs.readFileSync(path);
  const packed=brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:8}});
  if(!brotliDecompressSync(packed).equals(raw))throw Error('Invalid Brotli sidecar: '+path);
  fs.writeFileSync(path+'.br.part',packed);
  fs.renameSync(path+'.br.part',path+'.br');
  total+=packed.byteLength;
}
console.log(total);
