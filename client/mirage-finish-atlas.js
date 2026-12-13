import {DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, RGFormat} from 'three';
import {paintMirageCrates} from './mirage-crate-finish.js';
import {mirageStreetStyles,paintMirageStreet} from './mirage-street-finish.js';
import {createMiragePlaster,miragePlasterMetres,miragePlasterSize} from './mirage-plaster-data.js';
import {sandstoneBrickGLSL} from './sandstone-brick.js';

// Width and height in world metres for each repeating tile. A zero mix
// retains the original surface colour. A nonzero mix tints a named fixture.
const neutral = [.25,.25,.25,0];
const styles = [
  [1.94,1.94,.46, neutral], // 90 limewash
  [1.53,.88,.80,[.45,.33,.22,.12]],
  [1.82,1.24,.77,[.55,.42,.28,.16]],
  [1.64,1.64,.61, neutral],
  [1.65,1.65,.48, neutral],
  [1.37,.68,.72, neutral],
  [.92,.91,.69, neutral],
  [1.40,1.58,.52, neutral],
  [1.29,1.19,.41, neutral],
  [1.58,1.58,.71,[.37,.30,.23,.13]],
  [1.53,1.53,.68, neutral],
  [.92,1.30,.64, neutral],
  [1.32,1.32,.64, neutral],
  [1.82,.82,.69, neutral],
  [1.26,1.26,.88,[.37,.25,.145,.38]], // 104 field crates
  [1.27,1.27,.72,[.31,.25,.125,.15]], // 105 painted rack
  [1.41,1.38,.76,[.18,.292,.26,.28]], // 106 canvas
  [1.33,.84,.79,[.30,.21,.12,.38]],   // 107 pallet
  [.73,1.03,.83,[.098,.194,.209,.71]], // 108 louvres
  [.80,.27,.77,[.40,.32,.218,.43]],   // 109 sills and cornice
  [1.38,1.38,.84,[.41,.34,.25,.14]],  // 110 sandstone slab
  [.83,1.29,.71,[.138,.186,.205,.38]], // 111 enamel box
  [.91,1.33,.82,[.26,.141,.078,.53]], // 112 doors
  [1.05,1.36,.70, neutral],         // 113 roof edges
  [.86,.88,.70,[.25,.15,.106,.37]],   // 114 pottery
  [.95,.95,.65, neutral],           // 115 interior upholstery
  [1.56,1.56,.70,[.35,.205,.106,.36]], // 116 canopy
  [1.16,1.16,.75,[.24,.26,.25,.31]],  // 117 street props
  [1.24,1.24,.83,neutral],             // 118 aged zinc
  ...mirageStreetStyles.map(([x,y,strength])=>[x,y,strength,neutral]),
];

const masonryTag=137;
export const lastMirageFinishTag=masonryTag;
// Tile periods match the metre-scale Blender proof. Reuse the existing
// atlas slots so the additional finish coverage does not grow the texture.
const reviewedStyles={
  90:['limewash',2.5,2.5,.58],
  91:['sandstone',2.2,1.4,.48],
  110:['pavers',2.,2.,.85],
  119:['limewash',2.5,2.5,.76],
  122:['wood',2.,1.2,.79],
  123:['shutter',1.2,1.2,.84],
  125:['sandstone',2.2,1.4,.81],
  130:['wrought',.75,1.20,.84],
  131:['steel',2.,2.,.87],
};
const channel = value => Math.max(0,Math.min(255,Math.round(value)));
const shade = value => `rgb(${channel(value)},${channel(value)},${channel(value)})`;
const usesPaintedColor=tag=>(tag>=104 && tag<=107) || tag>=118;
function tileContext(g,n,tag) {
  let seed=tag*2263;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const rectangle=(x,y,w,h,value)=>{
    g.fillStyle=shade(value);
    g.fillRect(x,y,w,h);
  };
  const mark=(x,y,r,value)=>{
    g.fillStyle=shade(value);
    g.beginPath();
    g.arc(x,y,r,0,Math.PI*2);
    g.fill();
  };
  const cloudy=(count, opacity, radius) => {
    for (let i=0; i<count; i++) {
      const x=rand()*n, y=rand()*n;
      const r=radius*(.35+rand());
      const brightness=rand()<.5?48:249;
      const density=opacity*rand();
      for (const dx of [-n,0,n]) for (const dy of [-n,0,n]) {
        if (x+dx+r<0 || x+dx-r>n || y+dy+r<0 || y+dy-r>n) continue;
        const zone=g.createRadialGradient(x+dx,y+dy,0,x+dx,y+dy,r);
        zone.addColorStop(0,`rgba(${brightness},${brightness},${brightness},${density})`);
        zone.addColorStop(1,`rgba(${brightness},${brightness},${brightness},0)`);
        g.fillStyle=zone;
        g.fillRect(x+dx-r,y+dy-r,2*r,2*r);
      }
    }
  };
  rectangle(0,0,n,n,166);
  return {rand,rectangle,mark,cloudy};
}

function drawLayer(g,n,tag) {
  if (tag>=119) {
    paintMirageStreet(g,n,tag);
    return;
  }
  const {rand,rectangle,mark,cloudy}=tileContext(g,n,tag);
  if ((tag>=104 && tag<=107) || tag===118) {
    paintMirageCrates(g,n,tag);
    return;
  }
  if ([91,92,99,109,110].includes(tag)) {
    const rows=tag===99?4:tag===109?2:tag===110?3:4;
    const cols=tag===92?2:tag===99?4:tag===109?4:3;
    const h=n/rows,w=n/cols;
    const mortar=tag===109?126:tag===99?117:123;
    rectangle(0,0,n,n,mortar);
    for (let row=0;row<rows;row++) {
      const offset=tag===99||tag===110?0:(row%2)*w/2;
      for (let col=0;col<cols;col++) {
        const v=161+rand()*27;
        for (const dx of [0,-n]) {
          let x=col*w+offset+dx;
          const y=row*h, gap=tag===109?1.25:1.9;
          rectangle(x+gap,y+gap,w-gap*2,h-gap*2,v);
          rectangle(x+gap,y+gap,w-gap*2,1.68,v+34);
          rectangle(x+gap,y+h-gap-1.65,w-gap*2,1.65,v-22);
          rectangle(x+w-gap-1.5,y+gap,1.5,h-gap*2,v-19);
          if(tag===109) {
            g.fillStyle=shade(v-31);
            g.beginPath();
            const cx=x+w*.5, cy=y+h*.5;
            g.moveTo(cx,cy-6);g.lineTo(cx+8,cy);g.lineTo(cx,cy+6);g.lineTo(cx-8,cy);
            g.closePath();g.fill();
          }
        }
      }
    }
    cloudy(44,.11,n*.13);
    return;
  }
  if (tag===95 || tag===112) {
    const vertical=tag===112;
    g.save();
    if(vertical){g.translate(n,0);g.rotate(Math.PI/2);}
    for(let p=0;p<5;p++){
      const y=p*n/5, tone=157+rand()*26;
      rectangle(0,y,n,n/5,tone);
      rectangle(0,y+1,n,1.6,tone+28);
      rectangle(0,y+n/5-2.2,n,2.2,tone-44);
      for(let i=0;i<35;i++){
        const x=rand()*n,v=y+4+rand()*(n/5-9),w=8+rand()*n*.65;
        rectangle(x,v,w,1.1,tone+(rand()>.5?12:-16));
        if(x+w>n)rectangle(x-n,v,w,1.1,tone-8);
      }
      if(vertical)for(const x of [n*.085,n*.915])mark(x,y+6,1.7,tone-93);
    }
    if(vertical)for(const x of [n*.04,n*.48,n*.93]){
      rectangle(x,0,8,n,107);
      rectangle(x+1,0,1,n,181);
    }
    g.restore();
    return;
  }
  if (tag===108 || tag===96 || tag===101 || tag===113) {
    const horizontal=tag===108 || tag===113;
    g.save();
    if (horizontal){g.translate(n,0);g.rotate(Math.PI/2);}
    const count=tag===108?14:tag===113?9:8;
    for(let i=0;i<count;i++){
      const x=i*n/count,pitch=n/count;
      rectangle(x,0,pitch,n,133);
      rectangle(x+1,0,pitch*.48,n,184);
      rectangle(x+pitch*.54,0,pitch*.19,n,207);
      rectangle(x+pitch*.74,0,pitch*.21,n,113);
    }
    if (tag===108) {
      for (const x of [0,n-6]){rectangle(x,0,6,n,130);rectangle(x+1,0,1.3,n,211);}
    } else {
      for (const y of [2,n*.50,n-2]) {
        rectangle(0,y,n,2,109);
        for(let i=0;i<count;i++)mark((i+.32)*n/count,y+3,1.2,109);
      }
    }
    g.restore();
    return;
  }
  if ([97,98,111,117].includes(tag)) {
    rectangle(0,0,n,n,123); rectangle(4,4,n-8,n-8,177);
    rectangle(4,4,n-8,2,220); rectangle(4,n-6,n-8,2,139);
    for (const x of [9,n-9]) for (const y of [9,n-9]){
      mark(x,y,2.7,92);mark(x-1,y-1,1.1,213);
    }
    if (tag===111) {
      rectangle(n*.15,n*.75,n*.45,6,93);
      rectangle(n*.81,n*.38,5,n*.21,106);
      rectangle(n*.81+2,n*.38,3,n*.21,209);
    }
    cloudy(34,.16,n*.16);
    return;
  }
  if ([100,115,116].includes(tag)) {
    const widths=[.13,.06,.16,.08,.20,.09,.14,.14];
    let x=0;
    for(let i=0;i<widths.length;i++){
      const w=widths[i]*n;
      const tone=tag===116?[162,180,129,174,158,181,133,179][i]:163+rand()*17;
      rectangle(x,0,w+1,n,tone);
      x+=w;
    }
    for(let y=0;y<n;y+=3)rectangle(0,y,n,.6,154+rand()*23);
    cloudy(38,.16,n*.32);
    return;
  }
  if(tag===114){
    for(let y=0;y<n;y++){
      rectangle(0,y,n,1,156+9*Math.cos(y*4*Math.PI/n)+4*rand());
    }
  }
  cloudy(65,.22,n*.24);
  for(let i=0;i<370;i++) {
    const x=rand()*n,y=rand()*n;
    rectangle(x,y,1+rand()*1.2,1,142+rand()*39);
  }
  if (tag===93 || tag===103) {
    rectangle(0,0,n,1.5,117);rectangle(0,2,n,1,208);rectangle(0,0,1.5,n,123);
  }
}

let library, leases=0, reviewed, reviewPromise;

export function prepareMirageFinish() {
  if (reviewed) return Promise.resolve();
  return reviewPromise??=Promise.all([
    import('./mirage-sample-data.js'),
    import('three/addons/libs/fflate.module.js'),
  ]).then(([resource,{gunzipSync}])=>{
    const {authoredMirageTileSize:side,authoredMirageTiles:tiles,authoredMiragePacked:packed}=resource;
    const bytes=gunzipSync(Uint8Array.from(atob(packed),char=>char.charCodeAt(0)));
    const layerSize=side*side*2;
    if (side!==128 || bytes.length!==layerSize*Object.keys(tiles).length) throw Error('荒漠迷城材质库长度不符');
    for(let y=0;y<bytes.length;y+=side*2){
      for(let x=2;x<side*2;x++)bytes[y+x]+=bytes[y+x-2];
    }
    reviewed={tiles,bytes,layerSize};
  }).catch(()=>{
    // Cached/local clients can keep using the prior surface library if the
    // optional paint chunk is unavailable.
    reviewPromise=null;
  });
}

// A material tile needs one luminance channel and one chroma channel. Store
// the average and principal colour axis per layer, where they can be fetched
// per vertex. RG8 takes half the texel memory of the previous RGBA8 array.
function packMirageLayer(pixels, data, offset, painted) {
  const texels=pixels.length/4;
  if (!painted) {
    for(let i=0;i<texels;i++)data[offset+i*2]=pixels[i*4];
    return [[0,0,0],[0,0,0]];
  }
  const chroma=new Float32Array(texels*2);
  const linear=Array.from({length:256},(_,i)=>{
    const x=i/255;
    return x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4;
  });
  let meanR=0,meanB=0;
  for(let i=0;i<texels;i++){
    const r=linear[pixels[i*4]],g=linear[pixels[i*4+1]],b=linear[pixels[i*4+2]];
    const light=.213*r+.715*g+.072*b;
    const cR=r-light,cB=b-light;
    data[offset+i*2]=channel(255*light);
    chroma[i*2]=cR;
    chroma[i*2+1]=cB;
    meanR+=cR/texels;
    meanB+=cB/texels;
  }
  let rr=0,rb=0,bb=0;
  for(let i=0;i<chroma.length;i+=2){
    const r=chroma[i]-meanR,b=chroma[i+1]-meanB;
    rr+=r*r; rb+=r*b; bb+=b*b;
  }
  const angle=.5*Math.atan2(2*rb,rr-bb);
  const axisR=Math.cos(angle),axisB=Math.sin(angle);
  let low=0,high=0;
  for(let i=0;i<chroma.length;i+=2){
    const projection=(chroma[i]-meanR)*axisR+(chroma[i+1]-meanB)*axisB;
    low=Math.min(low,projection);
    high=Math.max(high,projection);
  }
  const width=Math.max(high-low,1e-6);
  for(let i=0;i<texels;i++){
    const projection=(chroma[i*2]-meanR)*axisR+(chroma[i*2+1]-meanB)*axisB;
    data[offset+i*2+1]=channel(255*(projection-low)/width);
  }
  const centerR=meanR+axisR*low,centerB=meanB+axisB*low;
  const green=(r,b)=>(-.213*r-.072*b)/.715;
  return [[centerR,green(centerR,centerB),centerB],
    [axisR*width,green(axisR,axisB)*width,axisB*width]];
}

function buildMirageTiles() {
  const n=128;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=n;
  const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
  const data=new Uint8Array(n*n*2*styles.length);
  const offsets=[], axes=[], periods=[];
  for(let i=0;i<styles.length;i++){
    const tag=90+i;
    const sample=reviewed && reviewedStyles[tag];
    const tile=sample && reviewed.tiles[sample[0]];
    if (tile) {
      const start=tile.layer*reviewed.layerSize;
      data.set(reviewed.bytes.subarray(start,start+reviewed.layerSize),n*n*2*i);
      offsets.push(tile.offset);
      axes.push(tile.axis);
      periods.push([1/sample[1],1/sample[2],sample[3],i>=29?2:1]);
      continue;
    }
    drawLayer(ctx,n,tag);
    const pixels=ctx.getImageData(0,0,n,n).data;
    const painted=usesPaintedColor(tag);
    const [offset,axis]=packMirageLayer(pixels,data,n*n*2*i,painted);
    offsets.push(offset);
    axes.push(axis);
    const [width,height,contrast]=styles[i];
    const strength=!painted || i>=29 ? contrast : i===15 ? .74 : i===28 ? .91 : .80;
    periods.push([1/width,1/height,strength,painted?(i>=29?2:1):0]);
  }
  const tiles=new DataArrayTexture(data,n,n,styles.length);
  tiles.name='Mirage · painted detail';
  tiles.format=RGFormat;
  tiles.unpackAlignment=1;
  tiles.wrapS=tiles.wrapT=RepeatWrapping;
  tiles.minFilter=LinearMipmapLinearFilter;
  tiles.magFilter=LinearFilter;
  tiles.generateMipmaps=true;
  tiles.needsUpdate=true;
  const plaster = new DataTexture(createMiragePlaster(),miragePlasterSize,miragePlasterSize,RedFormat);
  plaster.name='Mirage · lime plaster grain';
  plaster.wrapS=plaster.wrapT=RepeatWrapping;
  plaster.minFilter=LinearMipmapLinearFilter;
  plaster.magFilter=LinearFilter;
  plaster.generateMipmaps=true;
  plaster.needsUpdate=true;
  return {tiles,plaster,offsets,axes,periods};
}

const atlasTint = styles.map(row=>`vec4(${row[3].map(v=>v.toFixed(4)).join(',')})`).join(',');

export function useMirageFinish(material) {
  leases++;
  const dispose=()=>{
    material.removeEventListener('dispose',dispose);
    if(--leases===0){
      library?.tiles.dispose();
      library?.plaster.dispose();
      library=null;
    }
  };
  material.addEventListener('dispose',dispose);
}

export function addMirageFinish(shader) {
  const {tiles,plaster,offsets,axes,periods}=library??=buildMirageTiles();
  shader.uniforms.mirageTiles={value:tiles};
  shader.uniforms.miragePlaster={value:plaster};
  const encode=rows=>rows.map(row=>`vec${row.length}(${row.map(v=>v.toFixed(6)).join(',')})`).join(',');
  shader.vertexShader=shader.vertexShader.replace('#include <common>', `
    #include <common>
    varying vec4 miragePeriod;
    varying vec4 mirageColor;
    varying vec3 mirageChromaOffset;
    varying vec3 mirageChromaAxis;
    const vec4 mirageStyle[${styles.length}]=vec4[${styles.length}](${encode(periods)});
    const vec4 mirageTone[${styles.length}]=vec4[${styles.length}](${atlasTint});
    const vec3 chromaOffsets[${styles.length}]=vec3[${styles.length}](${encode(offsets)});
    const vec3 chromaAxes[${styles.length}]=vec3[${styles.length}](${encode(axes)});
  `).replace('#include <project_vertex>', `
    #include <project_vertex>
    int styleIdx=clamp(int(finishTag.x)-1,0,${styles.length-1});
    miragePeriod=mirageStyle[styleIdx];
    mirageColor=mirageTone[styleIdx];
    mirageChromaOffset=chromaOffsets[styleIdx];
    mirageChromaAxis=chromaAxes[styleIdx];
  `);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>', `
    #include <common>
    varying vec3 finishWorld;
    varying vec2 finishTag;
    varying vec4 miragePeriod;
    varying vec4 mirageColor;
    varying vec3 mirageChromaOffset;
    varying vec3 mirageChromaAxis;
    uniform highp sampler2DArray mirageTiles;
    uniform highp sampler2D miragePlaster;
    vec2 mirageProjection(vec3 p,bool floorFace,bool sideFace) {
      return floorFace ? p.xz : sideFace ? p.zy : p.xy;
    }
    ${sandstoneBrickGLSL}
    bool mirageMasonry() {
      float masonry = ${(masonryTag-89).toFixed(1)};
      return abs(finishTag.x-masonry)<.1 && abs(finishTag.y-finishTag.x*finishTag.x)<.021;
    }
  `).replace('#include <map_fragment>', `
    // Authored courses replace the baked albedo joints on these opaque faces.
    if (!mirageMasonry()) {
      #include <map_fragment>
    }
  `).replace('#include <color_fragment>', `
    #include <color_fragment>
    vec3 dx=dFdx(finishWorld),dy=dFdy(finishWorld);
    float variance=abs(finishTag.y-finishTag.x*finishTag.x);
    int index=int(floor(finishTag.x+.5))-1;
    vec3 n=abs(cross(dx,dy));
    bool floorFace=n.y*n.y>.5184*dot(n,n), sideFace=n.x>n.z;
    if (mirageMasonry()) {
      vec2 uv=mirageProjection(finishWorld,false,sideFace);
      vec2 gx=mirageProjection(dx,false,sideFace), gy=mirageProjection(dy,false,sideFace);
      vec2 footprint=max(abs(gx)+abs(gy),vec2(.0002));
      vec3 brick=sandstoneBrick(diffuseColor.rgb,uv,footprint,vec2(.60,.27),vec3(.657,.554,.416),.33);
      const float grainScale=1.0/${miragePlasterMetres.toFixed(4)};
      float grit=textureGrad(miragePlaster,uv*grainScale,gx*grainScale,gy*grainScale).r;
      diffuseColor.rgb=brick*vec3(.90,.855,.785)*(1.+.62*(grit-.524));
    } else if (index>=0 && index<${styles.length} && variance<.021) {
      vec2 invTile=miragePeriod.xy;
      vec2 uv=mirageProjection(finishWorld,floorFace,sideFace)*invTile;
      vec2 gx=mirageProjection(dx,floorFace,sideFace)*invTile;
      vec2 gy=mirageProjection(dy,floorFace,sideFace)*invTile;
      vec2 texel=textureGrad(mirageTiles,vec3(uv,float(index)),gx,gy).rg;
      float luminance=dot(diffuseColor.rgb,vec3(.213,.715,.072));
      if (miragePeriod.w>.5) {
        float light=miragePeriod.w>1.5 ? .72+.40*sqrt(max(luminance,0.)) : .58+.60*sqrt(max(luminance,0.));
        vec3 paint=clamp(vec3(texel.r)+mirageChromaOffset+texel.g*mirageChromaAxis,0.,1.);
        diffuseColor.rgb=mix(diffuseColor.rgb,paint*light,miragePeriod.z);
      } else {
        vec3 finishBase=mix(diffuseColor.rgb,mirageColor.rgb*(.46+1.18*luminance),mirageColor.a);
        diffuseColor.rgb=finishBase*mix(1.,texel.r*(255./169.),miragePeriod.z);
      }
      // Limewash and painted plaster share one repeat. Floors, ceilings and
      // other finishes continue to use the existing atlas sampler only.
      if (!floorFace && (index==0 || (index>=29 && index<=31))) {
        const float plasterScale=1.0/${miragePlasterMetres.toFixed(4)};
        vec2 grainUV=mirageProjection(finishWorld,false,sideFace)*plasterScale;
        vec2 grainDx=mirageProjection(dx,false,sideFace)*plasterScale;
        vec2 grainDy=mirageProjection(dy,false,sideFace)*plasterScale;
        float grain=textureGrad(miragePlaster,grainUV,grainDx,grainDy).r;
        diffuseColor.rgb*=1.0+1.13*(grain-.524);
      }
    }
  `);
}
