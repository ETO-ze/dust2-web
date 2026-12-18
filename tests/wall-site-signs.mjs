import test from 'node:test';
import assert from 'node:assert/strict';
import {Box3,BoxGeometry,Group,Mesh,MeshBasicMaterial,Texture,Vector3} from 'three';
import sites from '../client/flat-site-markings-data.json' with {type:'json'};
import signs from '../client/wall-site-signs.json' with {type:'json'};
import {paintSiteWalls,registerSiteSurface} from '../client/wall-site-signs.js';

test('all eighteen objectives have an upright print, originals retained at their source positions',()=>{
  for(const [id,record] of Object.entries(sites)){
    const print=signs[id];assert.equal(print.source,record.source,id);
    for(const letter of ['A','B']){
      if(record[letter].wall){assert.equal(print[letter],undefined);continue;}
      const sign=print[letter];assert.ok(sign.size>=1.2 && sign.size<=3);
      assert.ok(Math.abs(Math.hypot(...sign.normal)-1)<.0001 && Math.abs(sign.normal[1])<.07);
      assert.ok(Math.hypot(...sign.center.map((x,i)=>x-record[letter].anchor[i]))<21);
      assert.ok((sign.depth??.032)<=.112);
    }
  }
});

test('a wall print changes only affected static materials and preserves geometry and game shader',()=>{
  const root=new Group();
  const source=new MeshBasicMaterial();let previous=0;
  source.onBeforeCompile=()=>previous++;
  source.customProgramCacheKey=()=>'baked';
  const g=new BoxGeometry(4,4,4),triangleCount=g.index.count;
  const config={id:'de_dust2',sourceSha256:signs.de_dust2.source};
  const [x,y,z]=signs.de_dust2.A.center;
  const tile=new Mesh(g,source);tile.name='tile_0_1';tile.position.set(-z,y,x);
  const door=tile.clone();door.name='active-door';
  const far=tile.clone();far.name='tile_8_8';far.position.set(300,7,500);
  root.add(tile,door,far);
  const unpaint=paintSiteWalls(root,config,new Texture());
  assert.equal(tile.geometry,g);assert.equal(g.index.count,triangleCount);
  assert.equal(far.material,source);assert.equal(door.material,source);
  assert.notEqual(tile.material,source);assert.match(tile.material.customProgramCacheKey(),/^baked-site-wall/);
  const shader={uniforms:{},vertexShader:'#include <common>\n#include <project_vertex>',fragmentShader:'#include <common>\n#include <opaque_fragment>'};
  tile.material.onBeforeCompile(shader,null);assert.equal(previous,1);
  assert.match(shader.fragmentShader,/applySitePaint\(outgoingLight\)/);
  assert.equal(shader.uniforms.sitePaintCenter.value.length,2);
  unpaint();assert.equal(tile.material,source);
  paintSiteWalls(root,{...config,sourceSha256:'another revision'},new Texture());
  assert.equal(tile.material,source);
});

function assembled(id) {
  const root=new Group(),tiles=new Group();
  root.add(tiles);
  const source=new MeshBasicMaterial(),g=new BoxGeometry(1,1,1);
  const near=sign=>new Box3().setFromCenterAndSize(new Vector3(...sign.center),new Vector3(2,2,2));
  function surface(bounds,refit) {
    const mesh=new Mesh(g,source);
    registerSiteSurface(mesh,bounds,refit);
    root.add(mesh);
    return mesh;
  }
  const a=near(signs[id].A),b=near(signs[id].B);
  const apart=surface([a.clone().translate(new Vector3(200,0,0))],true);
  const left=surface([a],true),right=surface([b],true);
  const both=surface([a,b],false);
  const old=new Mesh(g,source);
  old.name='tile_review_base_0';
  old.visible=false;
  const [x,y,z]=signs[id].B.center;
  old.position.set(-z,y,x);
  tiles.add(old);
  const remove=paintSiteWalls(root,{id,sourceSha256:signs[id].source},new Texture());
  assert.equal(apart.material,source);
  assert.equal(old.material,source);
  return {left,right,both,source,remove};
}

test('a restored B plaque suppresses the duplicate on both original and repaired Dust surfaces',()=>{
  const {left,right,both,source,remove}=assembled('de_dust2');
  assert.notEqual(left.material,source);
  assert.equal(right.material,source);
  assert.equal(both.material,left.material);
  const s={uniforms:{},vertexShader:'#include <common>',fragmentShader:'#include <common>'};
  left.material.onBeforeCompile(s,null);
  assert.ok(s.uniforms.sitePaintDims.value[0].y>0);
  assert.ok(s.uniforms.sitePaintDims.value[1].y<0);
  remove();
  assert.equal(both.material,source);
  assert.equal(left.material,source);
});

test('preserve the restored letters and cover both halves of a split Train backing',()=>{
  for(const id of ['de_anubis','de_mirage','de_ancient']){
    const {left,right,both,source,remove}=assembled(id);
    for(const item of [left,right,both])assert.equal(item.material,source,id);
    remove();
  }
  const train=assembled('de_train');
  assert.notEqual(train.right.material,train.source);
  assert.equal(train.right.material,train.both.material);
  const s={uniforms:{},vertexShader:'#include <common>',fragmentShader:'#include <common>'};
  train.right.material.onBeforeCompile(s,null);
  const {z}=s.uniforms.sitePaintCenter.value[1],depth=s.uniforms.sitePaintDims.value[1].y;
  for(const observed of [19.799,19.824])assert.ok(Math.abs(z-observed)<depth);
  train.remove();
  assert.equal(train.right.material,train.source);
});
