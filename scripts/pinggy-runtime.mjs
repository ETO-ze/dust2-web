/**
 * Optional, pinned Windows fallback for the standalone host only.
 * It is never installed by npm install or by a normal website startup.
 */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,mkdtemp,mkdir,copyFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';

const run=promisify(execFile);
const defaultDir=fileURLToPath(new URL('../vendor/relay-pinggy',import.meta.url));
const files={
 'dist/index.js':'d920e4c78363e8eaa181591a95b2b82e67d2084694bb77c87fe4eec58e202115',
 'dist/worker/tunnel-worker.cjs':'f7d6bc0b329e2c9ec573709f508474d14fd5f474547c457a4ca2a0791e4f69f2',
 'dist/chunk-VCVULQ4C.js':'1b3348743ee81e33ac2b24182833fd3eaa85f69a12d0a5394e0c2cd8fe7c89e2',
 'package.json':'755b018c5276249c67b3233adda396cbfa2e249a691cff14c7aebfd6affdce31',
 'LICENSE':'8334f5158ad77d177a76585dc29483ef3a4b1376c89b4632e48971dc6c52ac69',
 'lib/pinggy.dll':'62910e8b2b94d969cbe19eb1cc29f32742834b4f72e6c5fa5eee7506de5e8bd2',
 'lib/addon.node':'7f011c54f1ba4a9723dd8dd71bf6d827400b17f17639bf0aa849ceefe2f0774b'
};
const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
export async function verifyPinggy(dir=defaultDir) {
 for(const [name,hash] of Object.entries(files)){
  if(await digest(path.join(dir,name))!==hash)throw Error('备用连接器文件校验失败 '+name);
 }
 return pathToFileURL(path.join(dir,'dist/index.js')).href;
}
export function compatiblePinggy(){
 return process.platform==='win32'&&process.arch==='x64'&&process.versions.modules==='127';
}
export async function packagePinggy(dest,from=defaultDir){
 await verifyPinggy(from);
 for(const name of Object.keys(files)){
  const target=path.join(dest,name);
  await mkdir(path.dirname(target),{recursive:true});
  await copyFile(path.join(from,name),target,1);
 }
 await verifyPinggy(dest);
}
async function install() {
 if(!compatiblePinggy())throw Error('这个备用连接器适用于 Windows x64 和 Node 22。');
 const scratch=await mkdtemp(path.join(os.tmpdir(),'duskrain-connector-'));
 try{
  const cwd={cwd:scratch,windowsHide:true,timeout:120000};
  for(const [filename,url,checksum] of [
   ['sdk.tgz','https://registry.npmjs.org/@pinggy/pinggy/-/pinggy-0.5.4.tgz','XUonM2mrCq1KsG8oz2v9I0fKngeW5BSczzd3SyJ6MfRmG/UfhDi02de65mqLepNg2E0LeGkkv02Jn+bGJ3Xf6w=='],
   ['native.tgz','https://api.github.com/repos/Pinggy-io/sdk-nodejs/releases/assets/714747323','574b90ebd2b3010719297d27b01ff51d561e82a420caabb9528e9bcca649b46a']
  ]){
   await run('curl.exe',['-fsSL','--max-time','90','--proto','=https','-H','Accept: application/octet-stream','-o',filename,url],cwd);
   const file=path.join(scratch,filename);
   const sdk=filename==='sdk.tgz';
   if((sdk?createHash('sha512').update(await readFile(file)).digest('base64'):await digest(file))!==checksum)throw Error('连接器下载校验失败');
   const list=Object.keys(files).filter(name=>name.startsWith('lib/')!==sdk);
   await run('tar.exe',['-xzf',filename,...(sdk?['--strip-components','1']:[]),...list.map(name=>sdk?'package/'+name:name)],cwd);
  }
  await packagePinggy(defaultDir,scratch);
  console.log('备用连接器已校验。');
 }finally{
  for(const name of [...Object.keys(files),'native.tgz','sdk.tgz'])await rm(path.join(scratch,name),{force:true});
  const {rmdir}=await import('node:fs/promises');
  for(const name of ['dist/worker','dist','lib','.'])await rmdir(path.join(scratch,name)).catch(()=>{});
 }
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 await install();
}
