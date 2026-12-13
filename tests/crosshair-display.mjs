import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_CROSSHAIR,LEGACY_DONK_CROSSHAIR,decodeCrosshairCode,normalizeViewmodel,savedCrosshair} from '../shared/cs2-settings.js';
import {crosshairGeometry} from '../client/crosshair.js';
import {gameDisplayOrigin,viewportSize} from '../shared/video-settings.js';

test('opposite reticle arms share the camera ray on odd-sized and stretched canvases',()=>{
  for(const display of ['bars','stretch'])for(const dpr of [1,1.25,1.75,2.625]){
    const view=viewportSize(1317,781,{aspect:'4:3',display});
    const at=gameDisplayOrigin(1317,781,view,.25,.375);
    assert.ok(Number.isInteger(at.left)&&Number.isInteger(at.top));
    const {rects:[up,down,left,right]}=crosshairGeometry(DEFAULT_CROSSHAIR,{alignToRay:true,
      viewportHeight:view.height*dpr,stretchX:view.displayWidth/view.width,stretchY:view.displayHeight/view.height});
    assert.equal(up.x+up.width/2,0);assert.equal(-up.y-up.height,down.y);
    assert.equal(left.y+left.height/2,0);assert.equal(-left.x-left.width,right.x);
  }
});

test('the December preset scales its full geometry with the logical image height before stretching',()=>{
  function geometry(height,width,aspect,display,dpr=1){
    const v=viewportSize(width,height,{aspect,display});
    return crosshairGeometry(DEFAULT_CROSSHAIR,{viewportHeight:v.height*dpr,stretchX:v.displayWidth/v.width,stretchY:v.displayHeight/v.height}).rects;
  }
  assert.deepEqual(geometry(960,1280,'4:3','bars'),[
    {x:-1,y:-3,width:2,height:2},{x:-1,y:1,width:2,height:2},{x:-3,y:-1,width:2,height:2},{x:1,y:-1,width:2,height:2}]);
  const base=geometry(960,1280,'4:3','bars');
  const larger=geometry(1920,2560,'4:3','bars');
  base.forEach((r,i)=>Object.keys(r).forEach(k=>assert.equal(larger[i][k],2*r[k])));
  assert.deepEqual(geometry(480,640,'4:3','bars',2),base);
  const stretched=geometry(1080,1920,'4:3','stretch');
  const covers=(rects,x,y)=>rects.some(r=>x>=r.x && x<r.x+r.width && y>=r.y && y<r.y+r.height);
  // Sample the native pixel grid at the centre of each stretched output pixel.
  for(let y=-5;y<=5;y++)for(let x=-7;x<=7;x++)
    assert.equal(covers(stretched,x,y),covers(base,Math.floor((x+.5)*.75),y));
  assert.equal(geometry(1080,1920,'4:3','bars')[0].width,2);
  assert.equal(geometry(1080,1920,'16:9','stretch')[0].width,2);
});

test('current CS static share codes retain their reference height and classic custom profiles survive upgrading',()=>{
  const imported=decodeCrosshairCode('CSPeABbuVERdtG3NiEBWwFrxBVmLfEzSraBLZ88JecFQOM');
  assert.deepEqual([imported.referenceHeight,imported.size,imported.thickness,imported.gap],[960,2,2,1]);
  assert.deepEqual([imported.red,imported.green,imported.blue],[46,235,14]);
  assert.deepEqual(savedCrosshair({...LEGACY_DONK_CROSSHAIR}),DEFAULT_CROSSHAIR);
  const custom={...LEGACY_DONK_CROSSHAIR,gap:-3.5};
  assert.deepEqual(savedCrosshair(custom),custom);
  assert.equal(savedCrosshair({...LEGACY_DONK_CROSSHAIR,units:'legacy'}).units,'legacy');
  assert.deepEqual(savedCrosshair(imported),imported);
  assert.deepEqual(normalizeViewmodel({fov:90,right:7,forward:-9,up:9}),{fov:68,right:2.5,forward:-2,up:2});
});
