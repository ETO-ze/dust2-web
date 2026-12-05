import * as THREE from 'three';
import fireSheet from './assets/effects/fire-sheet.png?url';

const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>x*x*(3-2*x);
function hash(x,y){
  let v=Math.imul(x+79,374761393)+Math.imul(y+159,668265263);
  v=Math.imul(v^(v>>>13),1274126177);return ((v^(v>>>16))>>>0)/4294967295;
}
function field(x,y){
  const i=Math.floor(x),j=Math.floor(y),a=smooth(x-i),b=smooth(y-j);
  return (hash(i,j)*(1-a)+hash(i+1,j)*a)*(1-b)+(hash(i,j+1)*(1-a)+hash(i+1,j+1)*a)*b;
}
const fractal=(x,y)=>field(x,y)*.56+field(x*2.12+4,y*2.12-3)*.29+field(x*4.26-3,y*4.26+1)*.15;
function texture(width,height,paint){
  const data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const color=paint((x+.5)/width,(y+.5)/height);
    for(let c=0;c<4;c++)data[(y*width+x)*4+c]=Math.round(clamp(color[c])*255);
  }
  const map=new THREE.DataTexture(data,width,height,THREE.RGBAFormat);
  map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;return map;
}
export function smokeBillow(){
  return texture(128,128,(u,v)=>{
    const x=2*u-1,y=2*v-1,n=fractal(u*5.3,v*4.7),fine=field(u*20,v*20);
    const r=Math.hypot(x,y),density=smooth(clamp((.81-r+(n-.5)*.48)/.24));
    const light=.50+.16*y-.09*x+.19*n+.05*fine;
    return [light*1.035,light*1.016,light*.99,density*(.84+.16*n)];
  });
}
export function flameTongues(){
  const map=new THREE.TextureLoader().load(fireSheet);
  map.colorSpace=THREE.SRGBColorSpace;map.minFilter=THREE.LinearFilter;map.generateMipmaps=false;return map;
}
export function animateFlames(mesh){
  const clock={value:0};
  mesh.material.onBeforeCompile=shader=>{
    shader.uniforms.uFireTime=clock;
    shader.vertexShader='varying float vFireSeed;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vFireSeed=fract(sin(float(gl_InstanceID+1)*12.9898)*43758.5453);');
    shader.fragmentShader='uniform float uFireTime; varying float vFireSeed;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
      float age=uFireTime*(8.0+vFireSeed*3.0)+vFireSeed*31.0;
      float tile=floor(age), row=floor(vFireSeed*4.0);
      vec2 local=clamp(vMapUv,vec2(.009,.006),vec2(.991,.994));
      vec2 tileSize=vec2(8.0,4.0);
      vec4 a=texture2D(map,(local+vec2(mod(tile,8.0),row))/tileSize);
      vec4 b=texture2D(map,(local+vec2(mod(tile+1.0,8.0),row))/tileSize);
      diffuseColor*=mix(a,b,fract(age));`);
  };
  return clock;
}
export function burningGround(){
  return texture(64,64,(u,v)=>{
    const r=Math.hypot(2*u-1,2*v-1),n=fractal(u*6+3,v*6);
    return [.55+.24*n,.12+.25*n,.022,smooth(clamp((1-r+(n-.5)*.36)*2))*(.11+.34*n)];
  });
}
export function wickGlow(){
  return texture(32,48,(u,v)=>{
    const r=Math.hypot((u-.5)*2.7,(v-.38)*1.65),density=clamp(1-r);
    return [1,.36+.63*density,.09+.66*density**2,density**2*clamp(v*12)];
  });
}
