import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {hudPlan} from '../shared/hud-assets.js';
import {effectIndex,packInfo} from '../shared/effect-pack.js';

const hash=data=>createHash('sha256').update(data).digest('hex');
export async function buildEffectPack(publicRoot,art=false){
 const manifest=JSON.parse(await readFile(path.join(publicRoot,'assets/asset-manifest-mobile.json'),'utf8'));
 const files=manifest.files.filter(f=>f.group==='interface'||['weapons','characters'].includes(f.group)&&f.path.endsWith('.webp'));
 const plan=art?hudPlan(files.map(f=>[f.path,f.sha256,f.bytes])):effectIndex(manifest.files);
 if(!plan)return null;
 const source=Buffer.alloc(plan.bytes);
 for(const file of plan.index.values()){
  const bytes=await readFile(path.join(publicRoot,file.path));
  if(bytes.length!==file.bytes||hash(bytes)!==file.sha256)throw Error('Stale effect '+file.path);
  bytes.copy(source,file.offset);
 }
 const content=['fx1',hash(plan.fingerprint),hash(source)].join(':');
 return {fileName:packInfo(content).path.replace('dusk-fx',art?'dusk-ui':'dusk-fx'),source,content,
  ...(art?{entries:Buffer.from(plan.fingerprint).toString('base64')}:{})};
}
export function effectPackPlugin(){
 let root,pack,art;
 return {
  name:'dusk:effects',apply:'build',
  configResolved(config){root=config.publicDir;},
  async buildStart(){
   if(!root)return;
   try{pack=await buildEffectPack(root);art=await buildEffectPack(root,true);}
   catch(error){
    // Source-only distributions may omit the optional local media.
    if(error.code!=='ENOENT')throw error;
    pack=art=null;
   }
   for(const block of [pack,art])if(block)this.emitFile({type:'asset',fileName:block.fileName,source:block.source});
  },
  transformIndexHtml(_html,ctx){
   const tags=[];
   if(art&&ctx.path==='/private.html')tags.push({tag:'meta',attrs:{name:'dusk-ui',content:art.content,'data-index':art.entries},injectTo:'head'});
   if(pack&&['/index.html','/private.html'].includes(ctx.path))
    tags.push({tag:'meta',attrs:{name:'dusk-effects',content:pack.content},injectTo:'head'});
   return tags;
  }
 };
}
