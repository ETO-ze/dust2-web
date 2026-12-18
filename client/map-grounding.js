import {
  BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,ShaderMaterial,
} from 'three';

// World-space support data only. This detail mesh never participates in
// movement, sight lines, hit tests, map markings or the navigation mesh.
export function parseSupports(buffer,revision) {
  // Eight vertices per support plus the bounded scatter budget must fit
  // in a single Uint16 index stream, including on the desktop path.
  if (buffer.byteLength<40 || buffer.byteLength>40+5000*14) return null;
  const bytes=new Uint8Array(buffer);
  if (String.fromCharCode(...bytes.subarray(0,4))!=='EDG1') return null;
  const hash=Array.from(bytes.subarray(4,36),v=>v.toString(16).padStart(2,'0')).join('');
  const view=new DataView(buffer);
  if (hash!==revision || 40+14*view.getUint32(36,true)!==buffer.byteLength) return null;
  return view;
}

export async function readSupports(id,revision,signal) {
  if (!/^de_[a-z0-9_]+$/.test(id) || !/^[a-f0-9]{64}$/.test(revision)) return null;
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,1800);
  try {
    signal?.throwIfAborted();
    const res=await fetch(new URL(`./map-grounding/${id}.bin`,import.meta.url),
      {signal:controller.signal,cache:'force-cache'});
    if (!res.ok) return null;
    return parseSupports(await res.arrayBuffer(),revision);
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}

const vertexShader=/* glsl */ `
  attribute vec4 shade;
  attribute vec2 profile;
  uniform float atSeconds;
  uniform float atExposure;
  uniform float reach;
  varying vec4 paint;
  varying vec2 shape;
  void main() {
    vec3 p=position;
    float distance2=dot(cameraPosition-p,cameraPosition-p);
    float fade=1.-smoothstep(.36*reach*reach,reach*reach,distance2);
    float t=profile.x/255.;
    if (profile.y>1.5) {
      float phase=p.x*1.23+p.z*.89;
      float wind=sin(atSeconds*1.5707963+phase)+.35*sin(atSeconds*3.9269908+phase*4.1);
      p.xz+=vec2(.013,.006)*wind*t*t;
    }
    paint=vec4(shade.rgb*shade.rgb*atExposure,shade.a*fade);
    shape=vec2(t,profile.y);
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }
`;
const fragmentShader=/* glsl */ `
  varying vec4 paint;
  varying vec2 shape;
  void main() {
    float a=paint.a;
    if (shape.y<.5) a*=(1.-shape.x)*(1.-shape.x);
    if (a<.004) discard;
    gl_FragColor=vec4(paint.rgb,a);
    #include <colorspace_fragment>
  }
`;

function sunAt(pack,x,y,z) {
  const {origin,slope,extent,resolution:r}=pack.a;
  const dy=y-origin[1]+.18;
  const i=Math.floor(((x-origin[0]-dy*slope[0])/extent+.5)*r);
  const j=Math.floor(((z-origin[2]-dy*slope[1])/extent+.5)*r);
  if (i<0||i>=r||j<0||j>=r) return false;
  return pack.sun.image.data[j*r+i]<32768+dy*1000;
}

// Bucket indices, not geometry. Only refresh a single index range after
// moving two metres. The guard band is wider than that step, so vertices
// outside the selection were already transparent on the preceding frame.
export function nearbyDetails(geometry,reach) {
  const xyz=geometry.attributes.position.array;
  const index=geometry.index.setUsage(DynamicDrawUsage);
  const buckets=new Map();
  for (let i=0;i<index.count;i+=3) {
    const v=index.array[i]*3;
    const key=Math.floor(xyz[v]/6)+4096*Math.floor(xyz[v+2]/6);
    let b=buckets.get(key);
    if (!b) {
      b={x0:Infinity,x1:-Infinity,y0:Infinity,y1:-Infinity,z0:Infinity,z1:-Infinity,indices:[]};
      buckets.set(key,b);
    }
    for (let j=i;j<i+3;j++) {
      const k=index.array[j]*3;
      b.x0=Math.min(b.x0,xyz[k]);b.x1=Math.max(b.x1,xyz[k]);
      b.y0=Math.min(b.y0,xyz[k+1]);b.y1=Math.max(b.y1,xyz[k+1]);
      b.z0=Math.min(b.z0,xyz[k+2]);b.z1=Math.max(b.z1,xyz[k+2]);
      b.indices.push(index.array[j]);
    }
  }
  for (const b of buckets.values()) b.indices=Uint16Array.from(b.indices);
  let cx=Infinity,cy=0,cz=0;
  return ({x,y,z})=>{
    if ((x-cx)**2+(y-cy)**2+(z-cz)**2<4) return;
    cx=x;cy=y;cz=z;
    let count=0;
    for (const b of buckets.values()) {
      const dx=Math.max(0,b.x0-x,x-b.x1),dy=Math.max(0,b.y0-y,y-b.y1),dz=Math.max(0,b.z0-z,z-b.z1);
      if (dx*dx+dy*dy+dz*dz>(reach+2.05)**2) continue;
      index.array.set(b.indices,count);
      count+=b.indices.length;
    }
    geometry.setDrawRange(0,count);
    index.clearUpdateRanges();
    if (count) {
      index.addUpdateRange(0,count);
      index.needsUpdate=true;
    }
  };
}

export function buildGrounding(pack,uniforms) {
  const {supports:view,a,compact}=pack;
  if (!view || view.byteLength===40) return null;
  const count=view.getUint32(36,true);
  const [ox,oy,oz]=a.origin;
  const jungle=a.id==='de_ancient';
  const sand=/^de_(dust2|mirage|anubis)$/.test(a.id);
  const autumn=/^de_(inferno|train)$/.test(a.id);
  const clean=/^de_(nuke|vertigo)$/.test(a.id);
  const greenery=jungle ? .84 : clean ? 0 : sand ? .38 : .45;
  const capacity=count*8+(compact?10500:24000);
  const xyz=new Float32Array(capacity*3),rgba=new Uint8Array(capacity*4),uv=new Uint8Array(capacity*2);
  const indices=new Uint16Array(capacity*3);
  let k=0,q=0,seed=0;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function vertex(x,y,z,color,scale,alpha,t,kind=0) {
    xyz[k*3]=x;xyz[k*3+1]=y;xyz[k*3+2]=z;
    rgba[k*4]=Math.min(255,(color>>16)*scale);
    rgba[k*4+1]=Math.min(255,((color>>8)&255)*scale);
    rgba[k*4+2]=Math.min(255,(color&255)*scale);
    rgba[k*4+3]=Math.round(255*alpha);
    uv[k*2]=Math.round(t*255);uv[k*2+1]=kind;
    return k++;
  }
  function tri(u,v,w) {
    indices[q++]=u;indices[q++]=v;indices[q++]=w;
  }
  function quad(i) {
    tri(i,i+1,i+2);tri(i+2,i+1,i+3);
  }
  const shade=0x111116;
  // A shaded fillet for each floor / wall pair, clipped to the measured
  // clear width. The rise and run have different falloffs.
  for (let i=40;i<view.byteLength;i+=14) {
    const ax=ox+view.getInt16(i,true)/256,ay=oy+view.getInt16(i+2,true)/256,az=oz+view.getInt16(i+4,true)/256;
    const bx=ox+view.getInt16(i+6,true)/256,by=oy+view.getInt16(i+8,true)/256,bz=oz+view.getInt16(i+10,true)/256;
    const width=view.getUint8(i+12)/512,height=view.getUint8(i+13)/255;
    const len=Math.hypot(ax-bx,az-bz);
    if (len<.1||width<.08||width>.36||(compact&&len<.32)) continue;
    const nx=(az-bz)/len,nz=(bx-ax)/len;
    const rise=Math.min(width,.08+.175*height);
    const alpha=.27+.17*height;
    const gap=.005;
    let n=vertex(ax,ay+gap,az,shade,1,alpha,0);
    vertex(bx,by+gap,bz,shade,1,alpha,0);
    vertex(ax+nx*width,ay+gap,az+nz*width,shade,1,alpha,1);
    vertex(bx+nx*width,by+gap,bz+nz*width,shade,1,alpha,1);
    quad(n);
    n=vertex(ax+nx*gap,ay,az+nz*gap,shade,1,alpha*.91,0);
    vertex(bx+nx*gap,by,bz+nz*gap,shade,1,alpha*.91,0);
    vertex(ax+nx*gap,ay+rise,az+nz*gap,shade,1,alpha*.91,1);
    vertex(bx+nx*gap,by+rise,bz+nz*gap,shade,1,alpha*.91,1);
    quad(n);
  }
  const bands=q/6;
  // Contact falloff around the measured supports of nearby props.
  for (const [x,y,z,rx,rz] of pack.trim?.contacts||[]) {
    if (k+17>=capacity) break;
    const centre=vertex(x,y+.004,z,shade,1,.84,0,1);
    for (let j=0;j<16;j++) {
      const angle=j*Math.PI/8;
      vertex(x+rx*Math.cos(angle),y+.004,z+rz*Math.sin(angle),shade,1,0,1,1);
      tri(centre,centre+j+1,centre+1+(j+1)%16);
    }
  }
  for (let i=40;i<view.byteLength&&k+260<capacity;i+=14) {
    const width=view.getUint8(i+12)/512;
    if (width<.215||view.getUint8(i+13)<118) continue;
    const ax=ox+view.getInt16(i,true)/256,ay=oy+view.getInt16(i+2,true)/256,az=oz+view.getInt16(i+4,true)/256;
    const dx=view.getInt16(i+6,true)/256+ox-ax,dy=view.getInt16(i+8,true)/256+oy-ay,dz=view.getInt16(i+10,true)/256+oz-az;
    const len=Math.hypot(dx,dz);
    if (len<.57) continue;
    seed=Math.imul(i,31337)^0xb012173;
    const chance=clean ? .14 : jungle ? .96 : .78;
    if (random()>chance*(compact ? .66 : 1)) continue;
    const nx=-dz/len,nz=dx/len,t=.2+.6*random();
    const x=ax+dx*t+nx*.084,y=ay+t*dy+.008,z=az+dz*t+nz*.084;
    const sunshine=sunAt(pack,x,y,z);
    const value=sunshine?1:.63;
    if (random()<greenery && (jungle||sunshine||random()<.25)) {
      const leaves=compact?7:12;
      const size=(jungle ? .415 : .242)*(.62+random()*.63);
      const leaf=jungle?(random()<.58?0x669148:0x98a24d):sand?0x998347:0x81934e;
      // An elliptical contact falloff anchors the clump even in shade.
      const root=vertex(x,y-.002,z,shade,1,.49,0);
      for (let j=0;j<8;j++) {
        const a=j*Math.PI/4,u=Math.sin(a)*size*.65,d=Math.cos(a)*.099;
        vertex(x+nz*u+nx*d,y-.003,z-nx*u+nz*d,shade,1,.49,1);
        tri(root,root+1+j,root+1+(j+1)%8);
      }
      for (let l=0;l<leaves;l++) {
        const u=(random()-.5)*.20,h=(.43+.61*random())*size;
        const x0=x+nz*u,z0=z-nx*u;
        // Spread in the tangent plane, with a strictly outward bend so
        // even a paper-thin partition cannot show leaves from behind it.
        const along=(random()-.5)*h*1.51,away=(.05+.53*random())*h;
        const ex=nz*along+nx*away,ez=-nx*along+nz*away;
        const a1=random()*6.283,w=(jungle ? .021 : .011)*(.36+.89*random());
        const wx=Math.cos(a1)*w,wz=Math.sin(a1)*w;
        const brightness=value*(.56+random()*.52);
        const n=vertex(x0,y-.031,z0,leaf,brightness*.25,1,0,2);
        if (compact) {
          vertex(x0+ex*.32-wx,y+h*.54,z0+ez*.32-wz,leaf,brightness*.73,1,.46,2);
          vertex(x0+ex*.32+wx,y+h*.54,z0+ez*.32+wz,leaf,brightness,1,.46,2);
          vertex(x0+ex,y+h,z0+ez,leaf,brightness*1.23,1,1,2);
          quad(n);
        } else {
          const arch=h*(.79+.22*random());
          vertex(x0+ex*.13-wx,y+h*.40,z0+ez*.13-wz,leaf,brightness*.61,1,.33,2);
          vertex(x0+ex*.13+wx,y+h*.40,z0+ez*.13+wz,leaf,brightness*.85,1,.33,2);
          vertex(x0+ex*.55-wx*.69,y+h*.77,z0+ez*.55-wz*.69,leaf,brightness*.89,1,.69,2);
          vertex(x0+ex*.55+wx*.69,y+h*.77,z0+ez*.55+wz*.69,leaf,brightness*1.12,1,.69,2);
          vertex(x0+ex,y+arch,z0+ez,leaf,brightness*1.34,1,1,2);
          tri(n,n+1,n+2);quad(n+1);tri(n+3,n+4,n+5);
        }
      }
    }
    const pieces=(compact?3:5)+Math.floor(random()*(jungle?6:3));
    for (let j=0;j<pieces;j++) {
      const f=Math.max(.08,Math.min(.92,t+(random()-.5)*.48/len));
      const d=width*(.34+.44*random());
      const x0=ax+dx*f+nx*d,z0=az+dz*f+nz*d,y0=ay+dy*f+.009;
      const angle=random()*6.283,s=Math.sin(angle),c=Math.cos(angle);
      const leaf=(jungle||autumn)&&random()<.76;
      const size=(leaf ? .072 : clean ? .022 : .049)*(.32+.7*random());
      const color=leaf?(jungle?0x9c8d42:random()>.5?0xd69939:0xad582c):sand?0xb69a75:0x868078;
      const light=value*(.64+.45*random());
      const h=leaf ? .006 : size*.43;
      const n=vertex(x0-s*size*.48,y0,z0+c*size*.48,color,light*.56,1,0,1);
      vertex(x0-c*size,y0,z0-s*size,color,light*.86,1,0,1);
      vertex(x0+c*size,y0+.004,z0+s*size,color,light,1,0,1);
      vertex(x0+s*size*.55,y0,z0-c*size*.55,color,light*.82,1,0,1);
      vertex(x0,y0+h,z0,color,light*1.35,1,0,1);
      tri(n,n+1,n+4);tri(n+1,n+3,n+4);tri(n+3,n+2,n+4);tri(n+2,n,n+4);
    }
  }
  if (!q) return null;
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(xyz.slice(0,k*3),3));
  geometry.setAttribute('shade',new BufferAttribute(rgba.slice(0,k*4),4,true));
  geometry.setAttribute('profile',new BufferAttribute(uv.slice(0,k*2),2));
  geometry.setIndex(new BufferAttribute(indices.slice(0,q),1));
  const reach=compact?15:22;
  const material=new ShaderMaterial({uniforms:{atSeconds:uniforms.atSeconds,atExposure:uniforms.atExposure,
      reach:{value:reach}},side:DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,toneMapped:false,vertexShader,fragmentShader});
  const mesh=new Mesh(geometry,material);
  mesh.name='Ground contact and verge details';
  mesh.userData={triangles:q/3,bands,bytes:k*18+q*2};
  mesh.updateCoverage=nearbyDetails(geometry,reach);
  mesh.matrixAutoUpdate=false;
  mesh.renderOrder=-2;
  mesh.raycast=()=>{};
  return mesh;
}
