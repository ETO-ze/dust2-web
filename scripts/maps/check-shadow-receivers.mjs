// Exercise the shipping mask and receiver shader in WebGL, on horizontal
// planes with identical sun-space UVs but different receiver heights.
// Usage: node scripts/maps/check-shadow-receivers.mjs <maps-v1>
import assert from 'node:assert/strict';
import {withAtelier} from './atelier-review-session.mjs';

const source=process.argv[2];
assert.ok(source,'Pass the maps-v1 directory');
for (const compact of [false,true]) {
  await withAtelier(source,['de_dust2'],{width:640,compact},async page=>{
    const result=await page.evaluate(async()=>{
      const {scene,renderer,camera,lighting,atelier,THREE,gl}=window.mapReview;
      const {receiverShader,receiverUniforms}=await import('/client/light-receivers.js');
      const {mapLightingUniforms}=await import('/client/map-lighting.js');
      const controls=mapLightingUniforms(atelier);
      const uniforms={...receiverUniforms(atelier,controls),height:{value:0}};
      const size=192;
      const out=new THREE.WebGLRenderTarget(size,size,{depthBuffer:false});
      const scene2=new THREE.Scene(),cam2=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
      const material=new THREE.ShaderMaterial({
        uniforms,
        vertexShader:`varying vec2 sampleAt;
        void main(){sampleAt=position.xy*2.;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader:receiverShader+`
        uniform float height;
        varying vec2 sampleAt;
        void main(){
          vec2 pos=sampleAt+height*atSlope;
          vec2 shadow=atActorFrame.z>0.?actorShade(vec3(pos.x,height,pos.y),vec3(0.,1.,0.)):vec2(0.);
          gl_FragColor=vec4(shadow,0.,1.);
        }`,
      });
      const plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
      scene2.add(plane);
      const buf=new Uint8Array(size*size*4);
      const player={alive:true,crouch:false,stepDistance:0,grounded:true};
      const foot={x:0,y:0,z:0};
      camera.position.set(0,1.6,0);
      function frame() {
        lighting.update([],player,foot,0,500);
        renderer.render(scene,camera);
      }
      function measure(y) {
        uniforms.height.value=y;
        renderer.setRenderTarget(out);
        renderer.render(scene2,cam2);
        renderer.readRenderTargetPixels(out,0,0,size,size,buf);
        renderer.setRenderTarget(null);
        let body=0,contact=0,end=0;
        for (let i=0;i<buf.length;i+=4) {
          if (buf[i]>64) { body++;end=Math.max(end,(i/4)%size); }
          if (buf[i+1]>20) contact++;
        }
        return [body,contact,end];
      }
      try {
        frame();frame();
        const standing=measure(0),above=measure(3),below=measure(-5),steps=measure(-.16);
        player.crouch=true;
        frame();
        const crouch=measure(0);
        player.crouch=false;player.grounded=false;
        foot.y=.85;
        frame();
        const jumping=measure(0);
        player.alive=false;
        frame();
        const gone=measure(0);
        return {standing,above,below,steps,crouch,jumping,gone,stats:lighting.shadows.stats,
          error:gl.getError()};
      } finally {
        renderer.setRenderTarget(null);
        plane.geometry.dispose();material.dispose();out.dispose();
      }
    });
    console.log(compact?'compact':'desktop',JSON.stringify(result));
    assert.equal(result.error,0);
    assert.ok(result.standing[0]>200 && result.standing[1]>100);
    assert.ok(result.steps[0]>200);
    // Bent knees can widen a crouching shadow. Its head must move closer
    // along the light direction even if the total silhouette is larger.
    assert.ok(result.crouch[0]>100 && result.crouch[2]<result.standing[2]);
    assert.ok(result.jumping[0]>100 && result.jumping[1]===0);
    for (const name of ['above','below','gone']) assert.deepEqual(result[name],[0,0,0]);
    assert.equal(result.stats.reuses,1);
  });
}
