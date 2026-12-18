// Bake local radiance once from the shipped, already lit and colour-graded
// static maps. No extra scene renders are needed during gameplay.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {withAtelier} from './atelier-review-session.mjs';
import {selectMaps} from './review-atelier.mjs';
import {riverProbes} from '../../client/map-reflections.js';

const [source,dest,selected='all']=process.argv.slice(2);
assert.ok(source&&dest,'Usage: bake-reflections.mjs <maps-v1> <output-folder> [all|de_dust2,...]');
const cameras=JSON.parse(await readFile(path.join(import.meta.dirname,'atelier-cameras.json'),'utf8'));
// The two captures in each strip belong to daylight and enclosed spaces.
// For water put the outside capture just above the surface, keeping the
// opposite bank and the bridge in the correct part of the hemisphere.
const origins={
  de_dust2:['wall','detail'],de_mirage:['street','detail'],de_inferno:['street','room'],
  de_nuke:['street',[13.6,-17.69,18.4]],de_train:['sitea','room'],de_cache:['street','siteb'],
  de_vertigo:['sitea','room'],de_ancient:[riverProbes.de_ancient.position,'detail'],
  de_anubis:[riverProbes.de_anubis.position,'siteb'],
};
await mkdir(dest,{recursive:true});
const ids=selectMaps(Object.keys(origins),selected);
await withAtelier(source,ids,{width:512,baking:true},async(page,id)=>{
  const points=origins[id].map(p=>Array.isArray(p)?p:cameras[id].find(a=>a.tag.startsWith(p+'-')).eye);
  const result=await page.evaluate((positions)=>{
    const {renderer,scene,THREE,lighting,gl}=window.mapReview;
    lighting.set('lite',100);
    const width=128;
    const target=new THREE.WebGLCubeRenderTarget(width,{colorSpace:THREE.SRGBColorSpace,generateMipmaps:false});
    const cam=new THREE.CubeCamera(.08,400,target);
    const sheet=document.createElement('canvas');
    sheet.width=width*6;sheet.height=width*positions.length;
    const g=sheet.getContext('2d',{alpha:false});
    const pixels=new Uint8Array(width*width*4);
    const faceData=new ImageData(new Uint8ClampedArray(pixels.buffer),width,width);
    const ranges=[];
    try {
      for(let j=0;j<positions.length;j++){
        cam.position.fromArray(positions[j]);
        cam.update(renderer,scene);
        let lo=255,hi=0;
        for(let i=0;i<6;i++){
          renderer.readRenderTargetPixels(target,0,0,width,width,pixels,i);
          // Store in GL row order. CubeTexture uploads these with flipY off.
          g.putImageData(faceData,i*width,j*width);
          for(let k=0;k<pixels.length;k+=4) {
            lo=Math.min(lo,pixels[k+1]);
            hi=Math.max(hi,pixels[k+1]);
          }
        }
        ranges.push(hi-lo);
      }
      if (gl.getError()!==gl.NO_ERROR) throw Error('Cannot capture environment');
      return {webp:sheet.toDataURL('image/webp',.87),ranges};
    } finally {target.dispose();}
  },points);
  assert.ok(result.ranges.every(c=>c>50),'Empty probe on '+id);
  assert.ok(result.webp.startsWith('data:image/webp;base64,'));
  const data=Buffer.from(result.webp.split(',')[1],'base64');
  assert.ok(data.length<180000);
  await writeFile(path.join(dest,id+'.webp'),data);
  console.log(id,data.length,'bytes');
});
