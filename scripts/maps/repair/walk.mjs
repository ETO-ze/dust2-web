// Record an entire sphere at the player eye of each validated navigation node.
// This is a static map QA pass. It intentionally excludes HUD, animation and bots.
import {readFileSync,writeFileSync,mkdirSync,statSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {withAtelier} from '../atelier-review-session.mjs';
import {eyePosition} from '../../../shared/aim.js';
import {checkStances} from './stances.mjs';
const [maps,out,requested,mode='after',pixels='192',maxPoints]=process.argv.slice(2);
const read=file=>JSON.parse(readFileSync(file));
const names=read(join(maps,'catalog.json')).maps.map(map=>map.id);
const ids=requested==='all'?names:requested.split(',');
const side=Number(pixels);
const repairs=mode!=='before';
const compare=mode==='control';
assert.ok(['before','after','control','sample'].includes(mode));
assert.ok(ids.every(id=>names.includes(id))&&side>=64&&side<=512&&Number.isInteger(side));
const batch=12;
await withAtelier(maps,ids,{width:768,repairs,allCells:compare,markings:true},async(page,id)=>{
  const audit=read(join(maps,id,'navigation-audit.json'));
  assert.equal(audit.map,id);
  assert.equal(audit.standPoints.length,audit.standable);
  const poses=checkStances(maps,id);
  assert.deepEqual(poses.blocked,[],id+' has unsettled camera positions');
  const points=audit.standPoints.slice(0,maxPoints?Number(maxPoints):undefined).map(item=>{
    const point={...item,...poses.adjustments[item.id]};
    return {...point,eyeY:eyePosition(point).y};
  });
  assert.equal(new Set(points.map(p=>p.id)).size,points.length);
  const src=join(maps,id,'render/map.bin');
  const rev=createHash('sha256').update(readFileSync(src)).digest('hex');
  const target=join(out,mode,id);
  mkdirSync(target,{recursive:true});
  const file=p=>join(target,p.id+'.jpg');
  const start=performance.now();
  const stats=await page.evaluate(side=>{
    const {renderer,camera,atelier}=window.mapReview;
    renderer.setSize(side*6,side);
    renderer.setScissorTest(true);
    camera.fov=90;
    camera.aspect=1;
    camera.updateProjectionMatrix();
    return atelier.repair?.stats||null;
  },side);
  if(repairs) assert.ok(stats?.triangles,'Missing repairs for '+id);
  let bytes=0,faces=0;
  const differing=[];
  for(let at=0;at<points.length;at+=batch){
    const list=points.slice(at,at+batch);
    const result=await page.evaluate(({list,side})=>{
      const {renderer,camera,scene}=window.mapReview;
      const gl=renderer.getContext();
      const views=[[0,0,-1],[1,0,0],[0,0,1],[-1,0,0],[0,1,0],[0,-1,0]];
      const output=[];
      for (const p of list){
        const y=p.eyeY;
        camera.position.set(p.x,y,p.z);
        for(let i=0;i<6;i++){
          const [dx,dy,dz]=views[i];
          camera.up.set(0,i<4?1:0,-dy);
          camera.lookAt(p.x+dx,y+dy,p.z+dz);
          renderer.setViewport(i*side,0,side,side);
          renderer.setScissor(i*side,0,side,side);
          renderer.render(scene,camera);
          if(!renderer.info.render.calls || !renderer.info.render.triangles)throw Error('Empty face '+i+' at '+p.id);
        }
        output.push(renderer.domElement.toDataURL('image/jpeg',.835).split(',')[1]);
      }
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR) throw Error('Panorama GL error');
      return output;
    },{list,side});
    assert.equal(result.length,list.length);
    for (const [i,p] of list.entries()){
      const jpeg=Buffer.from(result[i],'base64');
      assert.ok(jpeg[0]===255&&jpeg[1]===216&&jpeg.length>500);
      if(compare){
        const targetBytes=readFileSync(join(out,'after',id,p.id+'.jpg'));
        if(!targetBytes.equals(jpeg)){
          differing.push(p.id);
          writeFileSync(file(p),jpeg);
        }
      }else writeFileSync(file(p),jpeg);
      faces+=6;
      bytes+=jpeg.length;
    }
    if(at%(batch*48)===0)console.log(id,at+list.length,'/',points.length,Math.round((performance.now()-start)*.001)+'s');
  }
  await page.evaluate(()=>{window.mapReview.renderer.setScissorTest(false);});
  const record={id,mode,rev,side,stats,markings:true,adjusted:poses.changed,count:points.length,faces,bytes,seconds:(performance.now()-start)*.001,
    points:points.map(({id,x,y,z,crouch})=>[id,x,y,z,!!crouch])};
  if(compare)record.differing=differing;
  else assert.ok(points.every(p=>existsSync(file(p))&&statSync(file(p)).size>500));
  writeFileSync(join(target,'walk.json'),JSON.stringify(record));
  console.log(id,mode,'complete',faces,'faces',Math.round(bytes/1e6)+'MB',Math.round(record.seconds)+'s',compare?'differences '+differing.length:'');
});
