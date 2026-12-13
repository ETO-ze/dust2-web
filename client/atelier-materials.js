import {
  Color, DataArrayTexture, DataTexture, Data3DTexture, RedFormat, RGFormat,
  RedIntegerFormat, UnsignedShortType, LinearFilter, LinearMipmapLinearFilter,
  RepeatWrapping, Vector2, Vector3, Vector4,
} from 'three';

// No secondary database keyed only by map name. Lighting and relief belong
// to the mesh's own glTF buffer, including on a cache hit or a map switch.
const triple = (a, rule=Number.isFinite) => Array.isArray(a) && a.length===3 && a.every(rule);
const pigment = chip => typeof chip==='string' && /^[a-f0-9]{6}$/.test(chip);
const unit = v => Number.isFinite(v) && v>=0 && v<=1;
const dim = n => Number.isInteger(n) && n>0 && n<=256;

export function verifyAtelier(doc,id) {
  const a=doc.extras?.atelier;
  if (!a) return null;
  const fail=()=>{throw Error('场景材质与地图版本不一致 · '+id)};
  if (a.id!==id || a.version!==1 || a.side!==384 || a.resolution!==1024 ||
      !triple(a.dimensions,dim) || a.dimensions.reduce((x,y)=>x*y)>2600000 ||
      !triple(a.lower) || !triple(a.origin) || !Array.isArray(a.slope) ||
      a.slope.length!==2 || !a.slope.every(Number.isFinite) ||
      !Number.isFinite(a.pitch) || !(a.pitch>0) || !Number.isFinite(a.extent) || !(a.extent>0) ||
      !Array.isArray(a.layers) || !a.layers.length || a.layers.length>8) fail();
  const tags=new Set();
  for (const layer of a.layers) {
    if (!layer || !Array.isArray(layer.tags) || !layer.tags.length ||
        !Array.isArray(layer.period) || layer.period.length!==2 ||
        !layer.period.every(v=>Number.isFinite(v)&&v>=.1&&v<=16) ||
        !pigment(layer.chip) || !pigment(layer.stain) || !unit(layer.mix) || !unit(layer.worn)) fail();
    for (const tag of layer.tags) {
      if (!Number.isInteger(tag) || tag<1 || tag>137 || tags.has(tag)) fail();
      tags.add(tag);
    }
  }
  const n=doc.bufferViews?.length;
  if (!Number.isSafeInteger(n) || n<3 || a.tileView!==n-3 || a.sunView!==n-2 || a.ambientView!==n-1 ||
      !Number.isSafeInteger(doc.buffers?.[0]?.byteLength)) fail();
  let end=0;
  for(const v of doc.bufferViews.slice(0,n-3)) {
    if ((v.buffer ?? 0)===0) end=Math.max(end,(v.byteOffset ?? 0)+v.byteLength);
  }
  for (const i of [a.tileView,a.sunView,a.ambientView]) {
    const v=doc.bufferViews?.[i];
    if (!Number.isInteger(i) || v?.buffer!==0 || !Number.isInteger(v.byteOffset) ||
        v.byteOffset<end || v.byteOffset%4 || !Number.isInteger(v.byteLength) ||
        v.byteLength<=0 || v.byteLength>3000000) fail();
    end=v.byteOffset+v.byteLength;
  }
  if (end>doc.buffers[0].byteLength || doc.buffers[0].byteLength-end>3) fail();
  return a;
}

async function inflate(bytes,count,signal) {
  const output=new Uint8Array(count);
  if (typeof DecompressionStream==='function') {
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    let offset=0;
    for await (const block of stream) {
      signal?.throwIfAborted();
      output.set(block,offset);
      offset+=block.length;
    }
    if (offset===count) return output;
  } else {
    const {gunzipSync}=await import('three/addons/libs/fflate.module.js');
    if (gunzipSync(bytes,{out:output}).length===count) return output;
  }
  throw Error('场景光照数据不完整');
}

async function decodeTiles(bytes,side,layers,compact,signal) {
  const size=compact?side/2:side;
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/webp'}),{colorSpaceConversion:'none'});
  try {
    signal?.throwIfAborted();
    if (bitmap.width!==2*side || bitmap.height!==side*layers) throw Error('场景材质尺寸不一致');
    const canvas=document.createElement('canvas');
    canvas.width=size*2;
    canvas.height=size;
    const g=canvas.getContext('2d',{willReadFrequently:true});
    const pixels=new Uint8Array(layers*size*size*2);
    // Keep just one RGBA strip in JS memory. Each material has its own
    // array layer so mip generation cannot bleed brass into plaster.
    let k=0;
    for (let i=0;i<layers;i++) {
      g.drawImage(bitmap,0,i*side,side*2,side,0,0,size*2,size);
      const rgba=g.getImageData(0,0,size*2,size).data;
      for (let y=0;y<size;y++) {
        let x=8*size*y;
        for (let j=0;j<size;j++,x+=4) {
          pixels[k++]=rgba[x];
          pixels[k++]=rgba[x+4*size];
        }
      }
    }
    canvas.width=canvas.height=0;
    return pixels;
  } finally { bitmap.close(); }
}

export async function loadAtelier(gltf,id,{compact=false,signal}={}) {
  signal?.throwIfAborted();
  const {parser}=gltf;
  const a=verifyAtelier(parser.json,id);
  if (!a) return null;
  const buffer=await parser.getDependency('buffer',0);
  signal?.throwIfAborted();
  if(buffer.byteLength!==parser.json.buffers[0].byteLength) throw Error('场景数据长度不一致');
  const view=i=>{
    const {byteOffset,byteLength}=parser.json.bufferViews[i];
    return new Uint8Array(buffer,byteOffset,byteLength);
  };
  const dims=a.dimensions;
  const [pixels,lightBytes,shade]=await Promise.all([
    decodeTiles(view(a.tileView),a.side,a.layers.length,compact,signal),
    compact?null:inflate(view(a.sunView),2*a.resolution**2,signal),
    inflate(view(a.ambientView),dims[0]*dims[1]*dims[2],signal),
  ]);
  signal?.throwIfAborted();
  const size=compact?a.side/2:a.side;
  const relief=new DataArrayTexture(pixels,size,size,a.layers.length);
  relief.name=id+' · surface relief';
  relief.format=RGFormat;
  relief.wrapS=relief.wrapT=RepeatWrapping;
  relief.generateMipmaps=true;
  relief.minFilter=LinearMipmapLinearFilter;
  relief.magFilter=LinearFilter;
  relief.anisotropy=compact?2:4;
  const contact=new Data3DTexture(shade,...dims);
  contact.name=id+' · indirect shadows';
  contact.format=RedFormat;
  contact.minFilter=contact.magFilter=LinearFilter;
  let sun=null;
  if (lightBytes) {
    const h=new Uint16Array(lightBytes.buffer);
    for (let y=0;y<h.length;y+=a.resolution) for (let x=y+1;x<y+a.resolution;x++) h[x]+=h[x-1];
    sun=new DataTexture(h,a.resolution,a.resolution,RedIntegerFormat,UnsignedShortType);
    sun.name=id+' · static light depth';
  }
  const textures=[relief,contact,...(sun?[sun]:[])];
  for (const t of textures) t.needsUpdate=true;
  const gpuBytes=Math.ceil(pixels.length*4/3)+shade.length+(lightBytes?.length||0);
  let disposed=false;
  return {a,relief,contact,sun,gpuBytes,dispose() {
    if(disposed)return;
    disposed=true;
    textures.forEach(t=>t.dispose());
  }};
}

const lighting = /* glsl */ `
  varying vec3 atWorld;
  uniform highp sampler3D atContact;
  uniform vec3 atMin, atSpan;
  uniform float atPitch;
  uniform vec2 atSlope;
  #ifdef AT_SUN
    uniform highp usampler2D atShadow;
    uniform vec3 atCenter;
    uniform float atWidth;
    float atLit(vec3 p, vec3 normal) {
      vec3 spot=p-atCenter+normal*(atWidth*.00095);
      vec2 uv=(spot.xz-spot.y*atSlope)/atWidth+.5;
      float radius=max(abs(uv.x-.5),abs(uv.y-.5));
      if (radius>=.499) return .65;
      vec2 pixel=uv*vec2(textureSize(atShadow,0))-.5;
      ivec2 i=ivec2(floor(pixel));
      vec4 z=vec4(texelFetch(atShadow,i,0).r,texelFetch(atShadow,i+ivec2(1,0),0).r,
                  texelFetch(atShadow,i+ivec2(0,1),0).r,texelFetch(atShadow,i+ivec2(1,1),0).r);
      vec4 lit=smoothstep(vec4(-.08),vec4(.025),vec4(spot.y)-(z-32768.)*.001);
      vec2 f=fract(pixel);
      float v=mix(mix(lit.x,lit.y,f.x),mix(lit.z,lit.w,f.x),f.y);
      return mix(v,.65,smoothstep(.45,.499,radius));
    }
  #endif
  vec3 atIlluminate(vec3 base, vec3 normal) {
    vec3 coord=(atWorld+normal*(atPitch*.86)-atMin)/atSpan;
    vec3 edge=min(coord,1.-coord)*atSpan;
    float inside=smoothstep(.0,1.6,min(edge.x,min(edge.y,edge.z)));
    float occlusion=texture(atContact,coord).r*(255./31.)*inside;
    vec3 lightDir=normalize(vec3(atSlope.x,1.,atSlope.y));
    float facing=max(0.,dot(normal,lightDir));
    #ifdef AT_SUN
      float direct=atLit(atWorld,normal)*facing;
    #else
      float direct=.55*facing;
    #endif
    vec3 skylight=vec3(.778,.805,.85)+.058*normal.y;
    vec3 sun=vec3(.42,.36,.281)*direct;
    vec3 colour=base*(skylight+sun)*(1.-.49*occlusion);
    return max(vec3(0.),colour*(1.06)-.006);
  }
`;

const surface = /* glsl */ `
  varying vec2 atClass;
  uniform highp sampler2DArray atRelief;
  uniform vec4 atTint[AT_COUNT], atWear[AT_COUNT];
  uniform vec2 atRepeat[AT_COUNT];
  vec2 atPlane(vec3 p,vec3 n) {
    return n.y>.72?p.xz:n.x>n.z?p.zy:p.xy;
  }
  vec3 atFinish(vec3 prior,vec3 pigment,vec3 dx,vec3 dy,vec3 n) {
    float kind=floor(atClass.x+.5);
    if (kind<.5 || abs(atClass.y-atClass.x*atClass.x)>.01) return prior;
    int index=clamp(int(kind)-1,0,AT_COUNT-1);
    #ifdef AT_MIRAGE
      if (index==0) pigment=mix(pigment,prior,.84);
      if (index==1) pigment=mix(pigment,prior,.62);
    #elif defined(AT_DUST)
      if ((index==0 && n.y>.72) || (index==2 && atWorld.y>4.)) return prior;
    #endif
    vec2 scale=atRepeat[index];
    vec2 uv=atPlane(atWorld,n)*scale;
    vec2 texel=textureGrad(atRelief,vec3(uv,float(index)),atPlane(dx,n)*scale,atPlane(dy,n)*scale).rg;
    vec4 paint=atTint[index], stain=atWear[index];
    float y=dot(pigment,vec3(.213,.715,.072));
    float hi=max(max(pigment.r,pigment.g),pigment.b);
    float span=hi-min(min(pigment.r,pigment.g),pigment.b);
    float neutral=1.-smoothstep(.20,.65,span/max(.08,hi));
    float light=clamp(.60+.88*y,.51,1.19);
    vec3 base=mix(pigment,paint.rgb*light,paint.a*(.42+.58*neutral));
    base=mix(base,stain.rgb*light,texel.g*stain.a);
    return base*(texel.r*2.);
  }
`;

function chip(hex,amount) {
  const c=new Color('#'+hex);
  return new Vector4(c.r,c.g,c.b,amount);
}

// Layer selection is per vertex, with a second moment to reject mixed faces.
// The shader uses one filtered relief read regardless of the style count.
export function attachAtelier(material,pack,paint,depthFinish=0,drum=false) {
  const {a,relief,contact,sun}=pack;
  const decorate=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  const table=Array(138).fill(0);
  a.layers.forEach(({tags},i)=>{for(const tag of tags)table[tag]=i+1;});
  material.customProgramCacheKey=()=>[key,a.id,!!sun,depthFinish,drum,paint?table.join(''):'light'].join('/');
  material.onBeforeCompile=(shader,renderer)=>{
    decorate.call(material,shader,renderer);
    Object.assign(shader.uniforms,{
      atContact:{value:contact},atPitch:{value:a.pitch},atMin:{value:new Vector3(...a.lower)},
      atSpan:{value:new Vector3(...a.dimensions).multiplyScalar(a.pitch)},
      atSlope:{value:new Vector2(...a.slope)},atCenter:{value:new Vector3(...a.origin)},
      atWidth:{value:a.extent},atShadow:{value:sun}
    });
    if (paint) Object.assign(shader.uniforms,{
      atRelief:{value:relief},
      atTint:{value:a.layers.map(r=>chip(r.chip,r.mix))},
      atWear:{value:a.layers.map(r=>chip(r.stain,r.worn))},
      atRepeat:{value:a.layers.map(r=>new Vector2(1/r.period[0],1/r.period[1]))},
    });
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>',`#include <common>
        varying vec3 atWorld;
        ${drum?'attribute vec4 _atprofile; varying vec2 atProfile;':''}
        ${paint?'varying vec2 atClass; const int atLUT[138]=int[138]('+table.join(',')+');':''}`)
      .replace('#include <project_vertex>',`#include <project_vertex>
        ${drum?'atProfile=_atprofile.xy;':''}
        atWorld=(modelMatrix*vec4(transformed,1.)).xyz;
        ${paint?`atClass=vec2(0.);
          #ifdef USE_COLOR_ALPHA
            int atId=int(floor(color.a*255.+.5));
            ${depthFinish===99?'if (atId>=251 && atId<=254) atId=99;':''}
            float atLayer=atId<138?float(atLUT[clamp(atId,0,137)]):0.;
            atClass=vec2(atLayer,atLayer*atLayer);
            vColor.a=1.;
          #endif`:''}`);
    const palette=a.id==='de_mirage'?'#define AT_MIRAGE\n':a.id==='de_dust2'?'#define AT_DUST\n':'';
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\n'+(sun?'#define AT_SUN\n':'')+lighting+
        (drum?'varying vec2 atProfile;\n':'')+
        (paint?'#define AT_COUNT '+a.layers.length+'\n'+palette+surface:''))
      .replace('#include <color_fragment>','#include <color_fragment>\nvec3 atPigment=diffuseColor.rgb;')
      .replace('#include <alphamap_fragment>',`
        vec3 atDx=dFdx(atWorld), atDy=dFdy(atWorld);
        vec3 atN=cross(atDx,atDy);
        atN*=inversesqrt(max(dot(atN,atN),1.e-24));
        ${paint?'diffuseColor.rgb=atFinish(diffuseColor.rgb,atPigment,atDx,atDy,abs(atN));':''}
        ${drum?`
        // Analytic hoops follow the original cylinder axis, even on its side.
        float h=abs(atProfile.x-.5);
        float pixel=max(.003,fwidth(h)*.6);
        float ridge=min(abs(h-.177),abs(h-.475));
        float band=1.-smoothstep(.014-pixel,.014+pixel,ridge);
        float shine=1.-smoothstep(.004-pixel,.004+pixel,abs(ridge-.009));
        float label=1.-smoothstep(.071-pixel,.071+pixel,h);
        vec3 coat=mix(diffuseColor.rgb,vec3(.64,.49,.29),.63*label);
        coat=mix(coat,vec3(.055,.079,.084),.82*band)+.134*shine*band;
        diffuseColor.rgb=mix(diffuseColor.rgb,coat,atProfile.y);
        `:''}
        diffuseColor.rgb=atIlluminate(diffuseColor.rgb,atN);
        #include <alphamap_fragment>`);
  };
}
