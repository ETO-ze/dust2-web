import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {applyPrivateCollisionExclusions} from '../../shared/private-map-collision.js';
const sha=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');

// Use the archive's collision groups, never the visible mesh or its palette.
// The per-channel index is different after exclusions, even on the same map.
export function mapSurfaceClasses(groups,sourceTriangles,triangleCount) {
 const original=new Uint8Array(triangleCount);
 for(const {firstTriangle:start,triangles:count,extras} of groups){
   const end=start+count, name=extras?.SurfaceProperty||'';
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(count)||start<0||count<0||end>triangleCount)
     throw Error('Invalid collision material group range');
   const id=/^wood(?:_|$)/.test(name)?1:/^(?:metal|solidmetal|chainlink)/.test(name)?2:name==='glass'?3:0;
   if(id) original.fill(id,start,end);
 }
 const classes=new Uint8Array(sourceTriangles.length);
 for(let i=0;i<classes.length;i++)classes[i]=original[sourceTriangles[i]];
 return classes;
}

/** Only the hash-bound source entity policy may remove collision groups.
 * A stale/missing policy is an error, so a replay cannot silently use different
 * geometry than the navigation audit. Original archives are never rewritten. */
export function loadPrivatePhysics(directory,channel=1) {
 if(![1,2,4].includes(channel))throw new Error('Private physics channel must be player, bullet, or grenade');
 const compiled=path.join(directory,'compiled'),bytes=fs.readFileSync(path.join(compiled,'physics.f32'));
 const originalMask=fs.readFileSync(path.join(compiled,'physics-mask.u8'));
 const policyBytes=fs.readFileSync(path.join(directory,'entity-collision-policy.json'));
 const policy=JSON.parse(policyBytes);
 const map=JSON.parse(fs.readFileSync(path.join(compiled,'map.json')));
 const groupsBytes=fs.readFileSync(path.join(compiled,'physics-groups.json')),groups=JSON.parse(groupsBytes);
 const physicsSha256=sha(bytes),maskSha256=sha(originalMask);
 if(policy.map!==map.id||policy.sourceSha256!==map.sourceSha256||policy.physicsSha256!==physicsSha256||policy.maskSha256!==maskSha256||policy.groupsSha256!==sha(groupsBytes))throw new Error('Private collision policy does not match immutable map geometry');
 const mask=Buffer.from(originalMask);
 applyPrivateCollisionExclusions(mask,groups,policy);
 const all=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
 if(all.length!==mask.length*9)throw new Error('Collision mask length does not match geometry');
 const positions=new Float32Array(mask.filter(m=>m&channel).length*9);
 const sourceTriangles=new Uint32Array(positions.length/9);
 for(let i=0,j=0;i<mask.length;i++)if(mask[i]&channel){positions.set(all.subarray(i*9,i*9+9),j);sourceTriangles[j/9]=i;j+=9;}
 const surfaceMaterials=channel===2?mapSurfaceClasses(groups,sourceTriangles,mask.length):null;
 return {positions,sourceTriangles,surfaceMaterials,physicsSha256,maskSha256,policySha256:sha(policyBytes),excludedTriangles:policy.excludedTriangles};
}
