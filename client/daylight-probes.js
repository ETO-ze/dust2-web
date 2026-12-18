import {Data3DTexture,LinearFilter,RedFormat,RGFormat,RGBAFormat} from 'three';

// Measured fixture centres in the palace, connector and market, plus broad
// pools over the upper and lower turbine halls. Only apply them to the
// matching source layout. Coordinates are world metres, followed by radius.
const fixtures={
  de_mirage:{
    layout:'3a9961c304591790a591d56bd09482c32dc52a1d7d1dedb1e04fac84b7dc72fe',
    lights:[
      [-14.37,-2.54,23.62,4],[-57.2,-.53,15.16,4],[-52.12,-1.06,14.2,4],
      [-48.68,-.53,11.41,4],[-48.27,-.53,15.16,4],
      [13.34,5.48,51.94,7],[17.81,5.49,51.93,7],
      [13.79,2.87,58.14,5],[16.74,2.87,58.12,5],[22.33,2.87,58.14,5],[25.28,2.88,58.12,5],
      [24.36,1.43,39.63,5],[25.18,3.26,46.54,6],
      [26.61,-2.28,35.01,4],[31.89,-2.25,35.02,4],[26.75,1,55.27,4],
      [29.77,-3.11,-12.88,4],[34.39,-1.75,-8.13,4],[35.43,-.47,29.46,4],
    ],
  },
  de_nuke:{
    layout:'c735572f522ec5316862cca209361da37b08c2ae947df6e1374624fe2903f659',
    lights:[
      [10,-4,13,9],[19,-4,13,9],[10,-4,23,9],[19,-4,23,9],
      [11,-13,17,9],[20,-13,17,9],[11,-13,28,9],[20,-13,28,9],
      [32,-6,13,6],[32,-6,21,6],[9,-6,-9,6],
    ],
  },
};

function addLight(data,[nx,ny,nz],[dx,dy,dz],[x0,y0,z0],[x,y,z,r],direction) {
  const start=(v,step)=>Math.max(0,Math.ceil((v-r)/step));
  const i0=start(x-x0,dx),j0=start(y-y0,dy),k0=start(z-z0,dz);
  const i1=Math.min(nx-1,(x+r-x0)/dx),j1=Math.min(ny-1,(y+.4*r-y0)/dy),k1=Math.min(nz-1,(z+r-z0)/dz);
  for (let k=k0;k<=k1;k++) for (let j=j0;j<=j1;j++) {
    const height=(y0+dy*j-y)/r;
    const axial=height*height*(height>0?6.25:.72);
    for (let i=i0;i<=i1;i++) {
      const radial=((x0+dx*i-x)**2+(z0+dz*k-z)**2)/(r*r);
      const falloff=Math.max(0,1-axial-1.65*radial);
      const cell=(k*ny+j)*nx+i;
      const weight=Math.round(255*falloff*falloff);
      const index=(direction?4:2)*cell+1;
      data[index]=Math.min(255,data[index]+weight);
      if (direction && weight) {
        // Accumulate the incident direction weighted by the same light
        // distribution used by diffuse. This keeps specular lobes local.
        const s=weight/Math.sqrt(.05+axial+radial);
        direction[cell*3]+=(x-x0-dx*i)/r*s;
        direction[cell*3+1]+=Math.max(.12,-height)*s;
        direction[cell*3+2]+=(z-z0-dz*k)/r*s;
      }
    }
  }
}

// Estimate light arriving from nearby sunlit space, once per map. The 4x4
// footprint is in metres, not screen pixels. One trilinear lookup then gives
// soft falloff through doorways, without leaking the actual direct shadow.
export function buildSunProbes(a,depth,layout,directional=false) {
  const dims=a.dimensions.map(n=>Math.ceil(n/3));
  const step=dims.map((n,i)=>a.dimensions[i]*a.pitch/n);
  const [x0,y0,z0]=a.lower.map((v,i)=>v-a.origin[i]+.5*step[i]);
  const [nx,ny,nz]=dims,r=a.resolution,scale=r/a.extent;
  const rig=fixtures[a.id];
  const lights=rig && rig.layout===layout ? rig.lights : null;
  const channels=lights?(directional?4:2):1;
  const data=new Uint8Array(nx*ny*nz*channels);
  const offsets=[-1.8,-.6,.6,1.8].map(d=>Math.round(d*scale));
  let k=0;
  for (let z=0;z<nz;z++) for (let y=0;y<ny;y++) {
    const height=y0+y*step[1];
    const threshold=32768+(height+.12)*1000;
    const v=Math.floor(.5*r+(z0+z*step[2]-height*a.slope[1])*scale);
    const start=.5*r+(x0-height*a.slope[0])*scale;
    for (let x=0;x<nx;x++) {
      const u=Math.floor(start+x*step[0]*scale);
      let lit=0;
      for (let j=0;j<4;j++) {
        const row=Math.max(0,Math.min(r-1,v+offsets[j]))*r;
        for (let i=0;i<4;i++) {
          const col=Math.max(0,Math.min(r-1,u+offsets[i]));
          if (depth[row+col]<=threshold) lit++;
        }
      }
      data[(k++)*channels]=Math.round(lit*255/16);
    }
  }
  if (lights) {
    const first=a.lower.map((v,i)=>v+.5*step[i]);
    const direction=directional?new Float32Array(nx*ny*nz*3):null;
    for (const light of lights) addLight(data,dims,step,first,light,direction);
    if (direction) {
      for (let i=0,j=0;i<data.length;i+=4,j+=3) {
        const x=direction[j],y=direction[j+1],z=direction[j+2];
        const n=127/Math.max(1,Math.sqrt(x*x+y*y+z*z));
        data[i+2]=Math.round(128+x*n);
        data[i+3]=Math.round(128+z*n);
      }
    }
  }
  const probes=new Data3DTexture(data,nx,ny,nz);
  probes.name=a.id+' · daylight probes';
  probes.format=channels===4?RGBAFormat:lights?RGFormat:RedFormat;
  probes.minFilter=probes.magFilter=LinearFilter;
  return probes;
}
