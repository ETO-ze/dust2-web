// Input is a stream of independent original static parts. Never collapse
// across objects or move the ends of the surviving edges into free space.
import fs from 'node:fs';
import {MeshoptSimplifier as opt} from 'three/addons/libs/meshopt_simplifier.module.js';
await opt.ready;
const input=fs.readFileSync(0);
let at=0;
const output=[];
while(at<input.length) {
  const nv=input.readUInt32LE(at), nf=input.readUInt32LE(at+4);
  const tolerance=input.readFloatLE(at+8), fraction=input.readFloatLE(at+12);
  const options=input.readUInt32LE(at+16);
  at+=20;
  const uvMode=!!(options&4);
  const stride=uvMode?5:3;
  const pos=new Float32Array(input.buffer,input.byteOffset+at,stride*nv);
  at+=4*stride*nv;
  const faces=new Uint32Array(input.buffer,input.byteOffset+at,3*nf);
  at+=12*nf;
  const flags=uvMode?['ErrorAbsolute']:['Permissive','ErrorAbsolute'];
  if (options&1) flags.push('LockBorder');
  if (options&2) flags.push('Prune');
  const target=Math.max(12,Math.min(nf,Math.round(nf*fraction))*3);
  let indices=faces;
  if (nf>12 && fraction<1) {
    if(uvMode) {
      const tex=new Float32Array(2*nv);
      for(let j=0;j<nv;j++) {
        tex[j*2]=pos[j*5+3];
        tex[j*2+1]=pos[j*5+4];
      }
      const [lod]=opt.simplifyWithAttributes(faces,pos,5,tex,2,[.72,.72],null,target,tolerance,flags);
      if(lod.length) indices=lod;
    } else {
      const [lod]=opt.simplify(faces,pos,3,target,tolerance,flags);
      if(lod.length) indices=lod;
    }
  }
  const head=Buffer.alloc(4);
  head.writeUInt32LE(indices.length/3);
  output.push(head,Buffer.from(indices.buffer,indices.byteOffset,indices.byteLength));
}
if(at!==input.length) throw Error('Invalid geometry input');
process.stdout.write(Buffer.concat(output));
