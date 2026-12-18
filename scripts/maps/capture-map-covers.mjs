// Usage: node scripts/maps/capture-map-covers.mjs <maps-v1> <fresh output directory>
// Capture from the production desktop material path, before HUD compositing.
// The comparator reuses the camera, pixel buffer, geometry and exposure.
import {mkdir, writeFile, readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {withAtelier} from './atelier-review-session.mjs';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';

const [source,out]=process.argv.slice(2);
if(!source||!out)throw Error('Expected maps-v1 and an unused output directory');
const cameras={
  de_dust2:[37.273, 9.372, -56.566, 27.924, 7.862, -64.594, 55],
  de_mirage:[-7.794, -0.25, 40.742, -11.785, -0.42, 53.695, 51],
  de_inferno:[10.975, 7.747, -71.727, 18.699, 7.685, -68.586, 51],
  de_ancient:[31.87, 7.948, 6.839, 22.747, 7.528, -1.652, 56],
  de_anubis:[-5, 3, -64, 4, 2, -68.28, 59],
  de_nuke:[9.508, -4.779, 8.788, 18.155, -7.399, 18.929, 51],
  de_train:[15.778, -1.959, 30.382, 1.244, -4.329, 33.306, 50],
  de_cache:[-11.093, 46.945, 23.751, -1.409, 44.805, 32.616, 55],
  de_vertigo:[-19.919, 305.517, 18.412, -7.275, 302.497, 14.745, 56],
};
const master=join(out,'4K'),web=join(out,'web');
await mkdir(out);await mkdir(master);await mkdir(web);
const maps=JSON.parse(await readFile(new URL('./mode-previews/previews.json',import.meta.url),'utf8')).maps;
const report={};
await withAtelier(source,PERFORMANCE_MAPS.map(m=>m.id),{
  width:3840,compact:false,repairs:true,markings:true,antialias:true,
},async(page,id)=>{
  const pose=cameras[id];
  const stats=await page.evaluate(([x,y,z,a,b,c,fov])=>{
    const {scene,lighting,renderer,camera,atelier,gl}=window.mapReview;
    if(!atelier.repair?.stats?.triangles||!lighting.enhanced||!gl.getContextAttributes().antialias)
      throw Error('The cover requires scene repairs, high lighting and antialiasing');
    camera.fov=fov;camera.aspect=16/9;camera.updateProjectionMatrix();
    camera.position.set(x,y,z);camera.lookAt(a,b,c);
    renderer.setPixelRatio(1);renderer.setSize(3840,2160,false);
    const render=(mode)=>{
      lighting.set(mode,100);
      renderer.render(scene,camera);
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR||renderer.info.render.triangles<100||
        gl.drawingBufferWidth!==3840||gl.drawingBufferHeight!==2160)throw Error('Render failed');
    };
    render('daylight');
    window.coverImage=(width,quality,classic)=>{
      if(classic)render('classic');
      const src=renderer.domElement;
      if(!width)return src.toDataURL('image/png').split(',')[1];
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=width*9/16;
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.imageSmoothingQuality='high';ctx.drawImage(src,0,0,width,canvas.height);
      return canvas.toDataURL('image/webp',quality).split(',')[1];
    };
    return {triangles:renderer.info.render.triangles,repairs:atelier.repair.stats.triangles};
  },pose);
  const row=report[id]={...stats,files:{}};
  for(const [key,width,q] of [['master',0,1],['cover',1920,.91],['small',960,.88],['tile',480,.85],['classic',1280,.86]]){
    const body=Buffer.from(await page.evaluate(([w,q,c])=>window.coverImage(w,q,c),[width,q,key==='classic']),'base64');
    if(width&&body.toString('ascii',8,12)!=='WEBP')throw Error('Missing WebP encoder');
    const digest=createHash('sha256').update(body).digest('hex');
    const filename=width?id+'-'+digest.slice(0,12)+'-'+key+'.webp':id+'.png';
    if(width)maps[id][key]=filename;
    await writeFile(join(width?web:master,filename),body,{flag:'wx'});
    row.files[key]={filename,sha256:digest,bytes:body.length};
  }
  console.log(id,stats.triangles,stats.repairs,row.files.cover.bytes);
});
await writeFile(join(web,'previews.json'),JSON.stringify({maps},null,2)+'\n');
await writeFile(join(out,'capture.json'),JSON.stringify(report,null,2)+'\n');
