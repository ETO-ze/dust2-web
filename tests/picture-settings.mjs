import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeResolution,recommendedQuality,savedResolution,sceneResolution} from '../shared/render-quality.js';

const panel={displayWidth:1920,displayHeight:1080};
test('profiles prefer low on touch, low-memory or few-core devices',()=>{
  assert.equal(recommendedQuality({mobile:true,cores:8,memory:12}),'low');
  assert.equal(recommendedQuality({cores:4}),'low');
  assert.equal(recommendedQuality({cores:8,memory:4}),'low');
  assert.equal(recommendedQuality({cores:6,memory:8}),'high');
  assert.equal(recommendedQuality({}),'high');
});
test('legacy scaling survives migration without overriding the chosen mode',()=>{
  for(const value of [[720],null,{},true,0,'smaller','480p',Infinity])assert.equal(normalizeResolution(value),'auto');
  assert.equal(normalizeResolution(720),'720');
  assert.equal(savedResolution({flatRenderScale:.75}),'scale');
  assert.equal(savedResolution({flatRenderScale:1}),'auto');
  assert.equal(savedResolution({flatRenderScale:.75,resolution:'1080'}),'1080');
  assert.deepEqual(sceneResolution(panel,{resolution:'scale',scale:.75}),{width:1440,height:810});
});
test('a fixed resolution is independent of lighting, CSS size and density',()=>{
  for(const quality of ['low','high'])for(const flat of [false,true])for(const resolution of [360,480,540,720,900,1080,1440]){
    const result=sceneResolution(panel,{resolution,quality,flat,dpr:1.25});
    assert.equal(result.height,resolution);
    assert.equal(result.width,Math.floor(resolution*16/9));
  }
  assert.deepEqual(sceneResolution({width:414,height:896},{mobile:true,resolution:'720'}),{width:720,height:1558});
  assert.deepEqual(sceneResolution({width:800,height:600},{resolution:'native',dpr:1.5}),{width:1200,height:900});
  assert.deepEqual(panel,{displayWidth:1920,displayHeight:1080});
});
test('low auto limits ultrawide work and respects the WebGL texture ceiling',()=>{
  for(const mobile of [false,true]){
    const short=mobile?540:720,area=mobile?518400:921600;
    const auto=sceneResolution(panel,{mobile,dpr:3,quality:'low'});
    assert.equal(auto.height,short);
    const wide=sceneResolution({width:5120,height:1440},{mobile,dpr:3,quality:'low'});
    assert(wide.width*wide.height<=area);
    const native=sceneResolution(panel,{mobile,resolution:'native',dpr:4,maxDimension:1536});
    assert.equal(native.width,1536);assert.equal(native.height,864);
    const small=sceneResolution({width:480,height:270},{mobile,quality:'low'});
    assert.deepEqual(small,{width:480,height:270});
  }
})
