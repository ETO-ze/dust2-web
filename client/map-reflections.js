import {
  CubeTexture,DataTexture,LinearFilter,LinearMipmapLinearFilter,SRGBColorSpace,RepeatWrapping,Vector4,
} from 'three';

// Capture centres and finite bank bounds, in world metres. Horizontal
// limits come from the masonry beyond the low stone lips at the waterline.
export const riverProbes={
  de_anubis:{position:[1.5,-4.08,-77.2],bounds:[-19.9,-100,11.96,-63.2]},
  de_ancient:{position:[14,-3.73,46.2],bounds:[-.5,42.35,21.45,57.3]},
};

// Each probe strip is a bake from this specific world layout. If a map is
// replaced or the small strip is unavailable the lighting remains usable.
const revisions={
  de_ancient:'6d486f4b0fd0fa4e3338bd257c5e3cc8641e46451757417e5e7bf175f4201b12',
  de_anubis:'a01536360c0b115bc868c65f5ce51fd1b471a831dc6bb9ea2f1364ac807a07e9',
  de_cache:'01de68195efbce06e99ccc7d91cf26cc3f773d87ebd033f2239c92ed3142ccd9',
  de_dust2:'7d2d041f4192f19c3939179faf941f7d0c5c54c917f2c752ee8ddcf6c20e3449',
  de_inferno:'50443c7652275ece36a13bcf4c8086819531500a1eeaa1802c1a5d9f5a572182',
  de_mirage:'3a9961c304591790a591d56bd09482c32dc52a1d7d1dedb1e04fac84b7dc72fe',
  de_nuke:'c735572f522ec5316862cca209361da37b08c2ae947df6e1374624fe2903f659',
  de_train:'013f1b4d3e7c1cbba0f16a5d9fa9ec4f1d86c96be90fa93c35b6444c2f30e0f1',
  de_vertigo:'54d7ad452d37ae8b3d89c2c550f13fbc74a17841cf4f10839f2e4c83c8457b2a',
};

export function matchesLayout(id,revision) {
  return Object.hasOwn(revisions,id) && revisions[id]===revision;
}

export async function readReflections(id,revision,compact,signal) {
  if (!matchesLayout(id,revision)) return null;
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  const timer=setTimeout(cancel,1800);
  signal?.addEventListener('abort',cancel,{once:true});
  let bitmap;
  try {
    signal?.throwIfAborted();
    const url=new URL(`./map-reflections/${id}.webp`,import.meta.url);
    const res=await fetch(url,{signal:controller.signal,cache:'force-cache'});
    if (!res.ok) return null;
    const blob=await res.blob();
    if (blob.size>180000) return null;
    bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none'});
    if (bitmap.width!==768||bitmap.height!==256||controller.signal.aborted) return null;
    const size=compact?64:128;
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=size;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const groups=[];
    for(let j=0;j<2;j++){
      const faces=[];
      for(let i=0;i<6;i++){
        ctx.drawImage(bitmap,i*128,j*128,128,128,0,0,size,size);
        faces.push(new Uint8Array(ctx.getImageData(0,0,size,size).data.buffer));
      }
      groups.push(faces);
    }
    canvas.width=canvas.height=0;
    return {groups,size,bytes:blob.size};
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
    bitmap?.close();
  }
}

export function makeReflections(id,source) {
  if (!source) return null;
  const {groups,size,bytes}=source;
  const textures=groups.map((group,j)=>{
    const faces=group.map(data=>new DataTexture(data,size,size));
    const cube=new CubeTexture(faces);
    cube.name=id+(j?' · interior radiance':' · exterior radiance');
    cube.colorSpace=SRGBColorSpace;
    cube.flipY=false;
    cube.generateMipmaps=true;
    cube.minFilter=LinearMipmapLinearFilter;
    cube.magFilter=LinearFilter;
    cube.needsUpdate=true;
    return cube;
  });
  return {textures,bytes,size,gpuBytes:12*4*(size*size*4-1)/3};
}

// Per-tile gradient pairs share the same mip chain as the two authored
// channels. Compute them once while decoding; preserve the original RG data.
export function reliefSlopes(pixels,size,layerCount) {
  const data=new Uint8Array(pixels.length*2);
  const slope=v=>Math.max(0,Math.min(255,128+3*v));
  for (let layer=0;layer<layerCount;layer++) {
    const first=layer*size*size;
    for (let y=0;y<size;y++) {
      const row=first+y*size;
      const up=first+((y+size-1)%size)*size,down=first+((y+1)%size)*size;
      for (let x=0;x<size;x++) {
        const i=(row+x)*2;
        data[i*2]=pixels[i];
        data[i*2+1]=pixels[i+1];
        data[i*2+2]=slope(pixels[2*(row+(x===0?size-1:x-1))]-pixels[2*(row+(x+1===size?0:x+1))]);
        data[i*2+3]=slope(pixels[2*(up+x)]-pixels[2*(down+x)]);
      }
    }
  }
  return data;
}

// Seamless multi-scale noise. Red and green carry weathering and runoff,
// blue and alpha are the slopes of two wave trains. No time-varying uploads.
export function weatherTile() {
  const n=128, data=new Uint8Array(n*n*4);
  const table=new Float32Array(n*n);
  let seed=17144;
  for (let i=0;i<table.length;i++) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    table[i]=seed/4294967296;
  }
  const smooth=a=>a*a*(3-2*a);
  function noise(u,v,w,h) {
    const x=u*w,z=v*h;
    const i=Math.floor(x),j=Math.floor(z),a=smooth(x-i),b=smooth(z-j);
    const x1=(i+1)%w,z1=((j+1)%h)*n;
    return (table[j*n+i]*(1-a)+table[j*n+x1]*a)*(1-b)+(table[z1+i]*(1-a)+table[z1+x1]*a)*b;
  }
  const byte=v=>Math.min(255,Math.max(0,Math.round(v*255)));
  const tau=Math.PI*2;
  for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
    const i=(x+y*n)*4,u=x/n,v=y/n;
    const slow=noise(u,v,4,4),medium=noise(u,v,13,13),fine=noise(u,v,47,41);
    const patch=.44*slow+.30*medium+.17*fine+.09*table[i/4];
    data[i]=byte(.5+1.65*(patch-.5));
    data[i+1]=byte(.56*noise(u,v,56,5)+.24*noise(u,v,19,2)+.2*fine);
    const angle=tau*(4*v+2*u)+5*slow+2*medium;
    const chop=tau*(12*v-4*u)+3*medium+fine;
    const cross=tau*(8*u+3*v)+4*slow+fine;
    data[i+2]=byte(.5+.17*Math.cos(angle)-.11*Math.cos(chop)+.19*Math.cos(cross));
    data[i+3]=byte(.5+.23*Math.cos(angle)+.16*Math.cos(chop)+.09*Math.cos(cross));
  }
  const texture=new DataTexture(data,n,n);
  texture.name='Weathering and wave gradients';
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.generateMipmaps=true;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.magFilter=LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

// Roughness, reflection strength, normal amplitude and response class.
// Class 1 is moving water. Class 2 is metal, 3 is sealed glazing.
const responses={
  lagoon:[.15,.335,.028,1],
  brushed:[.29,.31,.16,2], zinc:[.375,.255,.21,2], deck:[.42,.19,.23,2],
  enamel:[.345,.187,.125,2], boxcar:[.40,.158,.2,2], oxidized:[.55,.115,.24,2],
  glaze:[.255,.158,.145,0], zellige:[.235,.154,.16,0], epoxy:[.36,.135,.082,0],
  flags:[.59,.042,.265,0], courtyard:[.5,.060,.19,0], travertine:[.46,.072,.236,0],
  cedar:[.57,.055,.235,0], walnut:[.57,.06,.24,0], teak:[.55,.063,.25,0],
  gypsum:[.82,.012,.08,0], canvas:[.92,.008,.097,0], linen:[.94,.006,.10,0],
  tar:[.76,.022,.23,0], sand:[.87,.01,.21,0], ballast:[.84,.015,.36,0],
  jungle:[.68,.044,.38,0], mineral:[.64,.042,.32,0], tadelakt:[.65,.035,.18,0],
  ashlar:[.70,.025,.31,0], adobe:[.79,.014,.24,0], clinker:[.72,.022,.35,0],
  fresco:[.78,.017,.18,0], rubble:[.81,.022,.31,0], setts:[.57,.061,.28,0],
  ply:[.62,.048,.19,0], frieze:[.61,.047,.25,0], pantile:[.50,.075,.21,0],
  cast:[.66,.034,.21,0],
};
export function responseFor(kind) {
  return new Vector4(...(responses[kind]??[.73,.025,.27,0]));
}
