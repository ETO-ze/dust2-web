/** Register a complete set after visual validation. Leave historical exports in place.
 * No stale thumbnail can match an updated model. Files are immutable by edition.
 */
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import {SKINS} from '../../shared/skins.js';

const source=path.resolve(process.argv[2]);
const repo=fileURLToPath(new URL('../../',import.meta.url));
const directory='assets/weapons/wardrobe-r1';
const target=path.join(repo,'public',directory);
const list=await readdir(source);
const sha=b=>createHash('sha256').update(b).digest('hex');
const frames={};
assert.equal(list.filter(name=>name.endsWith('.webp')).length,SKINS.length,'Incomplete wardrobe');
for(const skin of SKINS){
 assert.match(skin.id,/^[a-z0-9-]+$/);
 const b=await readFile(path.join(source,skin.id+'.webp'));
 assert.ok(b.length>1024&&b.toString('ascii',0,4)==='RIFF'&&b.readUInt32LE(4)===b.length-8);
 assert.equal(b.toString('ascii',8,16),'WEBPVP8X');
 assert.equal(b.readUIntLE(24,3)+1,640);
 assert.equal(b.readUIntLE(27,3)+1,480);
 assert(b[20]&0x10,'Expected transparency');
 frames[skin.id]=[skin.sha256,b.length,sha(b)];
}
await mkdir(target,{recursive:true});
for(const [id,[,bytes,expected]] of Object.entries(frames)){
 const name=id+'.webp';
 const b=await readFile(path.join(source,name));
 assert(b.length===bytes&&sha(b)===expected);
 const out=path.join(target,name);
 try{await writeFile(out,b,{flag:'wx'});}
 catch(e){if(e.code!=='EEXIST'||sha(await readFile(out))!==expected)throw e;}
}
const catalog={version:1,directory,frames};
const file=path.join(repo,'shared','wardrobe-art.json');
await writeFile(file,JSON.stringify(catalog,null,1)+'\n');
console.log(Object.keys(frames).length+' verified frames, '+Object.values(frames).reduce((n,row)=>n+row[1],0)+' bytes');
