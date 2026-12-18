// JPEG encoders can amplify a one-level change into an entire visible block.
// Revisit *only* the mismatches reported by walk.mjs control and compare the
// actual pre-encode RGBA8 renderings with and without the visibility sets.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {eyePosition} from '../../../shared/aim.js';
import {withAtelier} from '../atelier-review-session.mjs';

const [maps,out,names='all']=process.argv.slice(2);
assert.ok(maps&&out,'Usage: check-render-deltas.mjs <maps-v1> <panoramas> [maps]');
const read=file=>JSON.parse(readFileSync(file));
const pool=read(join(maps,'catalog.json')).maps.map(m=>m.id);
const ids=names==='all'?pool:names.split(',');
assert.ok(ids.every(m=>pool.includes(m)));
const views=[[0,0,-1],[1,0,0],[0,0,1],[-1,0,0],[0,1,0],[0,-1,0]];
const stored=new Map();
const targets={};
for(const id of ids){
  const test=read(join(out,'control',id,'walk.json'));
  const actual=read(join(out,'after',id,'walk.json'));
  assert.equal(test.id,id);assert.equal(test.mode,'control');
  assert.equal(test.rev,actual.rev);assert.equal(test.side,actual.side);
  assert.equal(test.markings,actual.markings);
  assert.deepEqual(test.points,actual.points);
  const keys=new Set(test.differing);
  const points=test.points.filter(p=>keys.has(p[0])).map(([key,x,y,z,crouch])=>
    ({key,...eyePosition({x,y,z,crouch})}));
  assert.equal(points.length,test.differing.length);
  targets[id]={points,side:test.side,markings:!!test.markings};
}

function measure(normal,all,side,key){
  const width=side*6;
  assert.equal(normal.length,side*width*4);
  assert.equal(all.length,normal.length);
  const stats={key,pixels:0,over8:0,over24:0,blocks:0,max:0};
  if(normal.equals(all))return stats;
  const previous=new Uint8Array(width);
  let left=0,aboveLeft=0;
  for(let k=0;k<normal.length;k+=4){
    const diff=Math.max(Math.abs(normal[k]-all[k]),Math.abs(normal[k+1]-all[k+1]),
                        Math.abs(normal[k+2]-all[k+2]));
    const at=k>>>2,x=at%width;
    if(diff>stats.max){
      stats.max=diff;
      stats.where=[Math.floor(x/side),x%side,side-1-Math.floor(at/width)];
    }
    if(diff)stats.pixels++;
    if(diff>8)stats.over8++;
    if(diff>24)stats.over24++;
    const active=diff>8?1:0;
    if(active&&x%side&&previous[x]&&left&&aboveLeft)stats.blocks++;
    aboveLeft=previous[x];previous[x]=active;left=active;
  }
  return stats;
}

const active=ids.filter(id=>targets[id].points.length);
const markings=active.length>0 && targets[active[0]].markings;
assert.ok(active.every(id=>targets[id].markings===markings));
if(active.length)for(const allCells of [false,true]){
  await withAtelier(maps,active,{width:768,repairs:true,allCells,markings},async(page,id)=>{
    const {points,side}=targets[id],records=[];
    await page.evaluate(side=>{
      const {renderer,camera}=window.mapReview;
      renderer.setSize(side*6,side);
      renderer.setScissorTest(true);
      camera.fov=90;camera.aspect=1;camera.updateProjectionMatrix();
    },side);
    for(let i=0;i<points.length;i+=4){
      const batch=points.slice(i,i+4);
      const data=await page.evaluate(({batch,side,views})=>{
        const {renderer,camera,scene}=window.mapReview;
        const gl=renderer.getContext();
        const pixels=new Uint8Array(side*side*6*4);
        const output=[];
        for(const {x,y,z} of batch){
          camera.position.set(x,y,z);
          for(const [index,[dx,dy,dz]] of views.entries()){
            camera.up.set(0,index<4?1:0,-dy);
            camera.lookAt(x+dx,y+dy,z+dz);
            renderer.setViewport(index*side,0,side,side);
            renderer.setScissor(index*side,0,side,side);
            renderer.render(scene,camera);
            if(!renderer.info.render.triangles)throw Error('Empty render');
          }
          gl.readPixels(0,0,side*6,side,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
          const chunks=[];
          for(let j=0;j<pixels.length;j+=16384)
            chunks.push(String.fromCharCode(...pixels.subarray(j,j+16384)));
          output.push(btoa(chunks.join('')));
        }
        if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failure');
        return output;
      },{batch,side,views});
      assert.equal(data.length,batch.length);
      for(const [j,raw] of data.entries()){
        const key=batch[j].key,name=id+'/'+key;
        const bytes=Buffer.from(raw,'base64');
        if(!allCells)stored.set(name,deflateRawSync(bytes,{level:1}));
        else{
          records.push(measure(inflateRawSync(stored.get(name)),bytes,side,key));
          stored.delete(name);
        }
      }
    }
    await page.evaluate(()=>window.mapReview.renderer.setScissorTest(false));
    if(allCells){
      const sum=k=>records.reduce((a,r)=>a+r[k],0);
      const result={id,side,points:records.length,pixels:sum('pixels'),over8:sum('over8'),
        over24:sum('over24'),blocks:sum('blocks'),max:Math.max(0,...records.map(r=>r.max))};
      console.log(JSON.stringify(result));
      writeFileSync(join(out,'control',id,'pixels.json'),JSON.stringify({...result,records}));
    }
  });
}
assert.equal(stored.size,0);
