// Diagnostic for real, unshaded gaps in the shipped renderer, including
// alpha tests, culling and quantisation. Never use this as a game sky.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {withAtelier} from '../atelier-review-session.mjs';
import {checkStances} from './stances.mjs';
import {eyePosition} from '../../../shared/aim.js';

// An MSAA sample pattern can miss a subpixel railing even when the ray
// through the pixel centre intersects it. Keep the normal gameplay pass
// and a second single-sample comparison, with the driver sample count.
const antialias=!process.argv.includes('--single-sample');
const upper=process.argv.includes('--upper');
// A separate horizon inspection checks what is actually visible behind
// fences and doors. Keep exterior scenery out of the structural survey.
const surroundings=process.argv.includes('--surroundings');
const playable=process.argv.includes('--playable');
const tracks=process.argv.find(s=>s.startsWith('--tracks='))?.slice('--tracks='.length);
const [maps,dest,requested='all',mode='after',resolution='192',cap]=process.argv.slice(2).filter(s=>!s.startsWith('--'));
const read=p=>JSON.parse(readFileSync(p));
const known=read(join(maps,'catalog.json')).maps.map(m=>m.id);
const mapsToRun=requested==='all'?known:requested.split(',');
const side=Number(resolution), repairs=mode!=='before';
assert.ok(Number.isInteger(side)&&side%2===0&&side>=96&&side<=384);
assert.ok(mapsToRun.length&&mapsToRun.every(id=>known.includes(id)));
assert.ok(['before','after','control'].includes(mode));
mkdirSync(dest,{recursive:true});
await withAtelier(maps,mapsToRun,{width:768,repairs,allCells:mode==='control',antialias},async(page,id)=>{
  const audit=read(join(maps,id,'navigation-audit.json'));
  assert.equal(audit.map,id);
  const sha=createHash('sha256').update(readFileSync(join(maps,id,'render/map.bin'))).digest('hex');
  const track=tracks?read(join(tracks,id+'.json')):null;
  if(track)assert.ok(track.id===id&&track.rev===sha&&track.routes.every(r=>r.ok));
  assert.ok(!track||!playable);
  const stances=playable?checkStances(maps,id):null;
  if(stances)assert.deepEqual(stances.blocked,[]);
  const all=track?.poses||(stances?audit.standPoints.map(p=>{
    const s={...p,...stances.adjustments[p.id]};
    return {...s,eyeY:eyePosition(s).y};
  }):audit.standPoints);
  const points=cap?all.slice(0,Number(cap)):all;
  const start=performance.now();
  const stats=await page.evaluate(({side,surroundings})=>{
    const {THREE,renderer,camera,scene,atelier}=window.mapReview;
    scene.getObjectByName('Map sky panorama').visible=false;
    scene.background=new THREE.Color(0xff00ff);
    // A tinted window must never pass for an opaque wall in this audit.
    scene.traverse(o=>{
      if(o.name.startsWith('static_refit_')&&o.material?.transparent)o.material.visible=false;
      if(!surroundings){
        if(o.name==='distant_city')o.material.visible=false;
        if(o.userData.exterior)o.layers.disableAll();
      }
    });
    renderer.setSize(side*5,side);
    renderer.setScissorTest(true);
    camera.fov=90;
    camera.aspect=1;
    camera.updateProjectionMatrix();
    return atelier.repair?.stats||null;
  },{side,surroundings});
  if(repairs)assert.ok(stats?.triangles,'Missing level edits');
  const samples=await page.evaluate(()=>{
    const gl=window.mapReview.gl;
    return gl.getParameter(gl.SAMPLES);
  });
  if(!antialias)assert.ok(samples<=1,'Driver forced multisampling');
  const results=[];
  let count=0,runs=0;
  const batch=18;
  for(let at=0;at<points.length;at+=batch) {
    const list=points.slice(at,at+batch);
    const rows=await page.evaluate(({list,side,upper})=>{
      const {scene,camera,renderer,gl}=window.mapReview;
      const faces=[[0,0,-1],[1,0,0],[0,0,1],[-1,0,0],[0,upper?1:-1,0]];
      const width=side*5;
      const rgba=new Uint8Array(4*width*side);
      const rows=[];
      for(const p of list) {
        const y=p.eyeY??(p.y+(p.crouch?.95:1.615));
        camera.position.set(p.x,y,p.z);
        for(let i=0;i<faces.length;i++){
          const [dx,dy,dz]=faces[i];
          camera.up.set(0,i===4?0:1,-dy);
          camera.lookAt(p.x+dx,y+dy,p.z+dz);
          renderer.setViewport(side*i,0,side,side);
          renderer.setScissor(side*i,0,side,side);
          renderer.render(scene,camera);
          if(!renderer.info.render.triangles)throw Error('Missing geometry '+p.id);
        }
        gl.readPixels(0,0,width,side,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        const runs=[];
        // Bottom-up GL coordinates. Store only fully uncovered pixels.
        for(let face=0;face<5;face++){
          const height=face===4?side:side/2;
          for(let j=upper?side-height:0;j<(upper?side:height);j++){
            let k=4*(width*j+face*side),a=-1;
            for(let i=0;i<=side;i++,k+=4){
              if(i<side && rgba[k]===255 && rgba[k+1]===0 && rgba[k+2]===255) {
                if(a<0)a=i;
              } else if(a>=0) {
                runs.push((((face*side+j)*side+a)<<9)|(i-a));
                a=-1;
              }
            }
          }
        }
        rows.push([p.id,runs]);
      }
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('Bad WebGL capture');
      return rows;
    },{list,side,upper});
    assert.equal(rows.length,list.length);
    for(const [point,spans] of rows){
      for(const n of spans)count+=n&511;
      runs+=spans.length;
      results.push([point,spans]);
    }
    if(at%(batch*50)===0)console.log(id,at+list.length,'/',points.length);
  }
  const measured={id,side,sha,mode,stats,samples,upper,playable,surroundings,points:results.length,runs,count,pixels:3*side*side*results.length};
  const moving=track?points.map(p=>[p.x,p.eyeY,p.z]):undefined;
  const stationary=playable?points.map(p=>[p.x,p.eyeY,p.z]):undefined;
  const output=gzipSync(Buffer.from(JSON.stringify({...measured,results,moving,stationary})));
  writeFileSync(join(dest,id+'.json.gz'),output);
  writeFileSync(join(dest,id+'-stats.json'),JSON.stringify(measured));
  console.log(id,mode,results.length,'points',count,'sky pixels of',measured.pixels,Math.round((performance.now()-start)/1000)+'s');
});
