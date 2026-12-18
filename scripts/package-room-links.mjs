/** Publish only the room-invite adapter, never the full private game directory. */
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {mkdir,readFile,writeFile,lstat} from 'node:fs/promises';

const root=fileURLToPath(new URL('../',import.meta.url));
const sourceFiles=[
 'LICENSE.md','scripts/share-game.mjs','scripts/relay-ingress.mjs',
 'scripts/pinggy-runtime.mjs','scripts/pinggy-forward.mjs',
 'server/local-share.js','shared/host-invite.js','shared/share-endpoints.js','shared/performance-map-pool.js',
 'client/local-share-control.js','client/local-share-control.css','client/room-invite.js','client/room-qr.js',
 'client/relay-download.js','tests/room-links.mjs','tests/local-share.mjs','tests/relay-download.mjs',
];
export async function buildInviteKit(out){
 if(!out)throw Error('Pass a new output directory');
 const dest=path.resolve(out);
 await mkdir(dest);
 let count=0;
 const save=async (key,data)=>{
   const name=path.join(dest,key);
   await mkdir(path.dirname(name),{recursive:true});
   await writeFile(name,data,{flag:'wx'});count++;
 };
 const source=async key=>{
   const name=path.join(root,key),info=await lstat(name);
   if(!info.isFile()||info.size>160000)throw Error('Unexpected source '+key);
   return readFile(name);
 };
 for(const file of sourceFiles)await save(file,await source(file));
 await save('README.md',await source('docs/ROOM-LINKS.md'));
 await save('.gitignore','node_modules/\n.runtime/\nvendor/\n.env*\n*.log\n');
 const lock=JSON.parse(await readFile(path.join(root,'package-lock.json'),'utf8'));
 const base={name:'duskrain-room-links',version:'1.0.2',license:'MIT',dependencies:{},engines:{node:'>=22.12'}};
 const packages={'':base};
 for(const pkg of ['qrcode-generator','ws']){
   const name='node_modules/'+pkg,record=lock.packages[name];
   if(!record||!record.integrity?.startsWith('sha512-')||!record.resolved?.startsWith('https://registry.npmjs.org/'+pkg+'/')||
      record.hasInstallScript||record.dev||Object.keys(record.dependencies||{}).length)throw Error('Unexpected dependency '+pkg);
   base.dependencies[pkg]=record.version;
   packages[name]=record;
 }
 const stringify=data=>JSON.stringify(data,null,2)+'\n';
 await save('package.json',stringify({...base,type:'module',description:'Local room invitations and temporary HTTPS gateway for a DUSKRAIN host',
   exports:{'.':'./server/local-share.js','./control':'./client/local-share-control.js','./style.css':'./client/local-share-control.css',
    './links':'./client/room-invite.js','./qr':'./client/room-qr.js','./assets':'./client/relay-download.js','./invite':'./shared/host-invite.js'},
   scripts:{test:'node --test tests/local-share.mjs tests/room-links.mjs tests/relay-download.mjs',share:'node scripts/share-game.mjs','setup:pinggy':'node scripts/pinggy-runtime.mjs'},
   files:['scripts/*.mjs','client/*.js','client/*.css','server/*.js','shared/*.js','tests/*.mjs','LICENSE.md','README.md']}));
 await save('package-lock.json',stringify({name:base.name,version:base.version,lockfileVersion:3,requires:true,packages}));
 return {name:base.name,version:base.version,entries:count};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 console.log(JSON.stringify(await buildInviteKit(process.argv[2])));
}
