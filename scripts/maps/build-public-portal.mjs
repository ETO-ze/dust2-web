// Build the standalone public lobby without replacing running game workers or their assets.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import vue from '@vitejs/plugin-vue';
const root=fileURLToPath(new URL('../../',import.meta.url));
const output=process.argv[2];
if(!output)throw Error('Specify a new output directory for the public lobby');
const outDir=path.resolve(output);
await fs.mkdir(outDir,{recursive:true});
if((await fs.readdir(outDir)).length)throw Error('The public lobby output directory must be empty');
await build({root,configFile:false,publicDir:false,base:'/portal-client/',plugins:[vue()],build:{
 outDir,emptyOutDir:false,target:'es2022',rolldownOptions:{input:path.join(root,'scripts/maps/mode-ui/index.html')}
}});
await fs.rename(path.join(outDir,'scripts/maps/mode-ui/index.html'),path.join(outDir,'index.html'));
await fs.copyFile(path.join(root,'public/sw.js'),path.join(outDir,'sw.js'));
