import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {launchBrowser} from './review-atelier.mjs';
const [baseline,work,qa,...extra] = process.argv.slice(2);
assert.ok(baseline && work && qa && !extra.length,'Expected <baseline pool> <build dir> <review dir>');
const source=path.resolve(baseline)+path.sep;
const base=path.resolve(work)+path.sep;
process.chdir(qa);
const relative=path.relative(process.cwd(),base);
const releaseURL=path.isAbsolute(relative) ? pathToFileURL(base).href : relative.split(path.sep).map(encodeURIComponent).join('/')+'/';
const date = new Date().toLocaleDateString('sv-SE').replaceAll('-','.');
const get=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const report=get(base+'verification.json');
const routes=get('routes/route-summary.json'),depth=get('routes/depth-regression.json');
const info={
 de_dust2:['炙热沙城 II','Dust II','砂岩砌块 · 雪松板 · 孔雀蓝饰带','wall'],
 de_mirage:['荒漠迷城','Mirage','石灰抹灰 · 釉砖腰线 · 庭院铺地','wall'],
 de_inferno:['炼狱小镇','Inferno','赭色旧墙 · 路缘石 · 陶瓦与花箱','siteb'],
 de_nuke:['核子危机','Nuke','镀锌板 · 环氧地面 · 分段卷帘门','sitea'],
 de_ancient:['远古遗迹','Ancient','苔痕石墙 · 浮雕檐带 · 浅水','street'],
 de_anubis:['阿努比斯','Anubis','洞石 · 晒制土砖 · 水岸铺石','street'],
 de_cache:['死城之谜','Cache','釉面砖 · 钢窗格 · 帆布与油桶','street'],
 de_train:['列车停放站','Train','旧红砖 · 车间搪瓷牌 · 卷边油桶','detail'],
 de_vertigo:['殒命大厦','Vertigo','混凝土模板 · 脚手架 · 黄色围挡','sitea']
};
const labels={street:'街区',room:'通道',sitea:'A 区',siteb:'B 区',wall:'墙面',detail:'近景',
 '8a84a0c8':'门板','c3a414bd':'走廊白缝','b55cae9f':'窗下墙角','7350039f':'花台与台阶','e494010f':'铁窗与门楣'};
const maps=report.rows.map(r=>{
 const id=r.map, [name,en,notes,hero]=info[id];
 const scene=get(base+'scenes/'+id+'.json');
 assert.equal(scene.gltf,r.renderSha);
 assert.equal(scene.triangles,r.triangles[1]);
 assert.equal(scene.binary,hash(base+'maps-v1/'+id+'/render/map.bin'));
 assert.equal(scene.cameras,6);
 assert.ok(fs.statSync(base+'scenes/'+id+'.blend').size===scene.bytes);
 const old=hash(source+id+'/render/map.bin');
 const shots=[];
 const check=(group,previous,count)=>{
  const a=get(group+'/'+id+'.json');
  assert.equal(a.hash,previous?old:scene.binary);
  assert.equal(a.triangles,r.triangles[previous?0:1]);
  if(!previous)assert.equal(a.bytes,group==='compact'?r.compactBytes:r.desktopBytes);
  assert.equal(a.shots.length,count);
  for(const s of a.shots)assert.ok(/^[a-z0-9_-]+[.]png$/.test(s.filename) && fs.statSync(group+'/'+s.filename).size>5000);
  return a.shots;
 };
 function pair(cur,prev,count,feedback=false){
  const old=check(prev,true,count);
  const compact=feedback?[]:check('compact',false,count);
  for(const shot of check(cur,false,count)){
   const file=shot.filename;
   assert.ok(/^[a-z0-9_-]+[.]png$/.test(file) && file.startsWith(id+'-'));
   for(const alt of [old,compact].filter(a=>a.length)){
     const hit=alt.find(s=>s.filename===file);
     for(const k of ['eye','target','fov','aspect'])assert.deepEqual(hit[k],shot[k]);
   }
   const key=shot.tag.split('-')[0];assert.ok(Object.hasOwn(labels,key));
   shots.push({file,prev:prev+'/'+file,cur:cur+'/'+file,compact:feedback?'':'compact/'+file,key,name:labels[key],feedback});
  }
 }
 pair('desktop','legacy',6);
 if(id==='de_mirage')pair('feedback','legacyUser',5,true);
 return {...r,id,name,en,notes,hero,shots,faces:scene.triangles,cameras:scene.cameras,mesh:scene.meshes,route:routes.rows.find(v=>v.id===id),scan:depth.results[id]};
});
const audit=get(base+'audit.json');
assert.equal(audit.viewCount,113);
assert.equal(maps.length,9);
for (const r of maps) {
 const checked=audit.maps.find(m=>m.id===r.id);
 assert.equal(checked.scene,r.renderSha);
 assert.equal(checked.usedLayers,r.layers.length);
 assert.equal(checked.directions,r.scan.raysPerVersion);
 assert.equal(checked.sourceConfirmedSky,r.scan.newMiss);
 assert.equal(checked.faces,r.faces);
 assert.equal(r.scan.binary,checked.binary);
 assert.equal(r.scan.scene,checked.scene);
}
const css=`
:root{color-scheme:dark;--ink:#f4f1e7;--accent:#e7c392;--hair:#364046;--muted:#a3afae}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:#101619;color:var(--ink);font:15px/1.5 "Microsoft YaHei UI",sans-serif}
main{max-width:1320px;margin:auto;padding:26px 34px}
header,.line,.opts,footer,.stats,.top{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header,footer,.line{justify-content:space-between}
header{padding:0 0 18px;border-bottom:1px solid var(--hair)}
h1,h2,p{margin:0} h1{font-weight:600;font-size:22px;letter-spacing:.04em}
.id{font:600 11px/1.5 Consolas,monospace;letter-spacing:.18em;color:var(--accent)}
small,footer{font-size:13px;color:var(--muted)}
button,a{font:inherit;cursor:pointer;text-decoration:none;color:inherit}
button{border:1px solid transparent;border-radius:4px;padding:6px 11px;background:transparent;color:#b8c2c4;white-space:nowrap}
button:hover,a:hover{color:white;background:#222e31}button[aria-pressed=true]{background:#334145;color:#ffe0b3}
nav{display:flex;gap:4px;overflow-x:auto;padding:13px 0}
.line{margin:6px 0 14px}
h2{font-size:25px;font-weight:600;margin-right:12px}
.line button{border-color:var(--hair);font-size:13px}
.frame{--cut:48%;position:relative;aspect-ratio:16/9;max-height:64vh;margin:auto;background:#151b1e;overflow:hidden;border-radius:5px;touch-action:pan-y}
.frame img,.frame input{width:100%;height:100%;position:absolute;top:0;left:0;display:block;user-select:none}
#old{clip-path:inset(0 calc(100% - var(--cut)) 0 0)}
.frame input{opacity:0;cursor:ew-resize;margin:0}
.frame:focus-within{outline:2px solid var(--accent)}
#bar{position:absolute;height:100%;border-left:2px solid white;left:var(--cut);pointer-events:none}
#bar:after{content:"‹  ›";display:grid;place-content:center;position:absolute;top:50%;left:0;transform:translate(-52%,-50%);background:white;color:#182124;font:700 23px Arial;border-radius:30px;width:44px;height:44px}
.tag{position:absolute;top:16px;padding:4px 10px;border-radius:3px;background:#0c151bce;font-size:13px}
#tl{left:16px}#tr{right:16px}
#shots{display:flex;gap:6px;flex-wrap:wrap;justify-content:center;padding:15px 0}
#shots button{font-size:13px;padding:5px 12px}
#shots button.flag{border:1px solid #8d734d;color:#eac69c}
.stats{padding:18px 0;border-top:1px solid var(--hair);justify-content:space-between}
.stats b{display:block;font:600 18px/1.5 Consolas,monospace}
footer{font-size:12px;padding:12px 0;line-height:1.8}
a{color:var(--accent)} .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:13px;padding:16px 0 4px}
article{position:relative;aspect-ratio:16/9;border-radius:3px;overflow:hidden}
article img{display:block;width:100%}article section{position:absolute;bottom:0;width:100%;padding:38px 18px 13px;background:linear-gradient(transparent,#111b20e8);display:flex;align-items:baseline;gap:14px}
article strong{font-size:20px;font-weight:600}article span{font:14px Consolas;letter-spacing:.12em;color:#e3ded2}
@media(max-width:780px){main{padding:14px}.frame{max-height:none;width:100%}.line{margin-top:0}button{font-size:13px}.tag{top:5px;font-size:11px}#bar:after{width:31px;height:31px}.stats div{width:46%}h2{font-size:21px}}
`;
const start='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>九图场景复核</title><style>'+css+'</style>';
const head='<header><div class="top"><span class="id">ATELIER  /  09</span><h1>九图场景复核</h1></div><small>本地构建　·　'+date+'　 /　 WebGL 实景</small></header>';
const html=start+'<body><main>'+head+`
<nav aria-label="地图" id="maps"></nav>
<div class="line"><div class="top"><h2 id="title"></h2><small id="notes"></small></div>
<div class="opts"><button id="compare">新旧对照</button><button id="lite">低内存对照</button><button id="only">新版全图</button></div></div>
<div class="frame" id="frame"><img id="recent" alt="新版桌面画面"><img id="old" alt="对照画面"><span class="tag" id="tl"></span><span class="tag" id="tr">新版 · 桌面</span><input type="range" min="0" max="100" value="48" id="slider" aria-label="左右拖动比较"><div id="bar"></div></div>
<div id="shots"></div><section class="stats" id="stats"></section>
<footer><div id="help"></div><div class="opts"><a id="open" target="_blank">查看原尺寸 ↗</a><a id="blend">Blender 工程 ↗</a><a href="${releaseURL}verification.json">构建数据 ↗</a></div></footer>
<small>左侧基准为本地旧版，右侧为新版。低内存画面用桌面浏览器模拟，宽度为 640 像素。显存仅计本次新增的材质和光照。金色边框为五处反馈机位。</small>
</main><script>
const data=`+JSON.stringify(maps).replaceAll('<', '\\u003c')+`;
const el=id=>document.getElementById(id);
let chosen=1,index=0,mode='compare';
function button(where,label,active,job,flag){
 const b=document.createElement('button'); b.textContent=label;
 b.setAttribute('aria-pressed',active);if(flag)b.className='flag'; b.onclick=job; el(where).append(b);
}
function split(){
 const cut=mode==='only'?0:Number(el('slider').value);
 el('frame').style.setProperty('--cut',cut+'%');
 el('tl').hidden=cut<10;el('tr').hidden=cut>90;el('bar').hidden=mode==='only';el('slider').hidden=mode==='only';
}
el('slider').oninput=split;
function select(i,k){
 chosen=i;
 const m=data[i];
 index=k??m.shots.findIndex(s=>s.key===m.hero);
 const v=m.shots[index];
 if(v.feedback&&mode==='lite')mode='compare';
 el('maps').replaceChildren();el('shots').replaceChildren();
 data.forEach((r,j)=>button('maps',r.name,j===i,()=>select(j)));
 m.shots.forEach((s,n)=>button('shots',s.name,n===index,()=>select(i,n),s.feedback));
 el('title').textContent=m.name;
 el('notes').textContent=m.notes;
 el('old').src=mode==='lite'?v.compact:v.prev; el('recent').src=v.cur;
 el('open').href=v.cur;el('blend').href='${releaseURL}scenes/'+m.id+'.blend';
 el('tl').textContent=mode==='lite'?'低内存 · 640 px':'上一版';
 el('help').textContent=(mode==='only'?'新版全图':'拖动画面分隔线')+'　 /　'+(index+1)+' ⁄ '+m.shots.length+'　 ·　'+v.name+'　 ·　'+m.route.routes+' 条主路线通过';
 for(const type of ['only','compare','lite']){
   const b=el(type);b.setAttribute('aria-pressed',type===mode);b.onclick=()=>{mode=type;select(i,index)};
 }
 el('lite').hidden=v.feedback;
 const mb=n=>(n/1048576).toFixed(2);
 const pairs=[['使用材质层',m.layers.length],['三角面数',m.triangles.map(n=>n.toLocaleString('en')).join(' → ')],['静态绘制批次',m.drawBatches.join(' → ')],['压缩包大小 · MiB',m.brotliBytes.map(mb).join(' → ')],['新增显存 · 桌面 / 低内存 · MiB',mb(m.desktopBytes)+' / '+mb(m.compactBytes)],['静态视线 · 每版',m.scan.raysPerVersion.toLocaleString('en')]];
 el('stats').innerHTML=pairs.map(([name,value])=>'<div><small>'+name+'</small><b>'+value+'</b></div>').join('');
 split();
}
document.addEventListener('keydown',e=>{
 if(e.target===el('slider')) return;
 const count=data[chosen].shots.length;
 if(e.key==='ArrowLeft'||e.key==='ArrowRight')select(chosen,(index+(e.key==='ArrowRight'?1:-1)+count)%count);
});
select(1,7);
</script></body></html>`;
fs.writeFileSync('review.html',html);
const grid=start+'<body><main style="max-width:none;padding:26px 32px">'+head+'<div class="grid">'+maps.map((m,i)=>{
 const s=m.shots.find(s=>s.key===m.hero);
 return '<article><img src="'+s.cur+'"><section><strong>'+m.name+'</strong><span>'+m.en.toUpperCase()+'</span></section></article>';
}).join('')+'</div></main></body></html>';
fs.writeFileSync('board.html',grid);
const browser=await launchBrowser();
try{
 const page=await browser.newPage({viewport:{width:1512,height:460}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('requestfailed',r=>{if(!r.failure().errorText.endsWith('ERR_ABORTED'))errors.push(r.url())});
 const visit=async file=>page.goto(pathToFileURL(path.resolve(file)).href);
 const loaded=async()=>page.evaluate(()=>Promise.all(Array.from(document.images,i=>i.decode())));
 await visit('board.html');await loaded();
 await page.screenshot({path:'nine.jpg',type:'jpeg',quality:95,fullPage:true});
 await page.setViewportSize({width:1280,height:936});
 await visit('review.html');await loaded();
 await page.screenshot({path:'review-preview.jpg',quality:90,fullPage:true});
 for(let i=0;i<9;i++){
   await page.locator('#maps button').nth(i).click();await loaded();
   const n=await page.locator('#shots button').count();assert.equal(n,maps[i].shots.length);
   for(let j=0;j<n;j++){
     await page.locator('#shots button').nth(j).click();await loaded();
     assert.equal(await page.locator('#recent').getAttribute('src'),maps[i].shots[j].cur);
     if(j<6){
       await page.locator('#lite').click();await loaded();
       assert.equal(await page.locator('#old').getAttribute('src'),maps[i].shots[j].compact);
       await page.locator('#compare').click();await loaded();
     }
   }
 }
 await page.locator('#slider').focus();await page.keyboard.press('End');assert.equal(await page.locator('#slider').inputValue(),'100');await page.locator('#only').click();assert.equal(await page.locator('#slider').isVisible(),false);
 await page.setViewportSize({width:390,height:812});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 assert.deepEqual(errors,[]);
 console.log('Nine scene hashes, baseline and compact cameras, static depth witnesses and 59 comparisons passed.');
}finally{await browser.close()}
