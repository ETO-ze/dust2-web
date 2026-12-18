/** Offline renderer for the project's own normalized GLBs. The endpoint knows only
 * the published model ids. It never accepts input paths or serves source art. */
import {SKINS} from '../../shared/skins.js';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const repo=fileURLToPath(new URL('../../',import.meta.url));
const host='127.0.0.1:33582',out=path.resolve(process.argv[2]);
assert(path.basename(out).startsWith('wardrobe-'));
await mkdir(out,{recursive:true});
const library=new Map(SKINS.map(s=>[s.id,s]));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const page=`<!doctype html><meta charset=utf-8><title>DUSKRAIN / 装备图录</title>
<style>body{background:#111924;color:#e8edf3;font:16px 'Microsoft YaHei';max-width:920px;margin:auto;padding:3%}
span{font-size:13px;float:right;color:#ffc977}progress{width:100%;accent-color:#ffcc71}
canvas{width:100%;display:block;height:auto;background:radial-gradient(ellipse,#384a5e,#131c29);margin-top:24px}</style>
<script type=importmap>{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<h1>装备图录<span>STUDIO / 01</span></h1><p role=status>本地模型准备中</p><progress max=1></progress>
<canvas width=640 height=480></canvas><script type=module src="/camera.js"></script>`;
createServer(async(req,res)=>{
 const fail=(code=404)=>res.writeHead(code).end();
 if(req.headers.host!==host)return fail(403);
 const u=new URL(req.url,'http://'+host),p=u.pathname;
 const send=(type,data)=>res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'}).end(data);
 const match=/^\/(frame|model)\/([a-z0-9-]+)$/.exec(p),item=match&&library.get(match[2]);
 try{
  if(req.method==='POST'&&match?.[1]==='frame'&&item){
   if(req.headers.origin!=='http://'+host||req.headers['content-type']!=='image/webp')return fail(403);
   const chunks=[];let bytes=0;
   for await(const chunk of req){
    bytes+=chunk.byteLength;if(bytes>1048576)return fail(413);chunks.push(chunk);
   }
   const b=Buffer.concat(chunks);
   if(b.length<1024||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8)return fail(400);
   await writeFile(path.join(out,item.id+'.webp'),b,{flag:'wx'});
   return res.writeHead(201).end();
  }
  if(req.method!=='GET')return fail(405);
  if(p==='/')return send('text/html; charset=utf-8',page);
  if(p==='/camera.js')return send('text/javascript',await readFile(new URL('./wardrobe-camera.mjs',import.meta.url)));
  if(p==='/items.json'){
   const complete=new Set(await readdir(out));
   return send('application/json',JSON.stringify(SKINS.map(s=>({id:s.id,group:s.weapon,family:s.animationFamily,
     sha:s.sha256,done:complete.has(s.id+'.webp')}))));
  }
  if(/^\/three\/(?:examples\/jsm|build)\/[a-z0-9._/-]+\.js$/i.test(p)&&!p.includes('..'))
    return send('text/javascript',await readFile(path.join(repo,'node_modules',p)));
  if(match?.[1]==='model'&&item){
   const b=await readFile(path.join(repo,'public',item.model));
   assert.equal(digest(b),item.sha256);
   return send('model/gltf-binary',b);
  }
  fail();
 }catch(e){console.error(e.message);if(!res.headersSent)fail(e.code==='EEXIST'?409:500);}
}).listen(33582,'127.0.0.1',()=>console.log('Local wardrobe studio http://'+host+'/'));
