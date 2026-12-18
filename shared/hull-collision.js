import {Vector3} from 'three';

// A BVH leaf may overlap the player even when most of its faces lie well
// outside. Eliminate only definitely separated triangles before computing
// the 13 SAT axes. Keep touching endpoints for the downward sweep.
function separated({a,b,c},{min,max},drop){
 const low=min.y-drop-1e-8;
 return (a.y<low&&b.y<low&&c.y<low)||
   (a.y>max.y&&b.y>max.y&&c.y>max.y)||
   (a.x<min.x&&b.x<min.x&&c.x<min.x)||
   (a.x>max.x&&b.x>max.x&&c.x>max.x)||
   (a.z<min.z&&b.z<min.z&&c.z<min.z)||
   (a.z>max.z&&b.z>max.z&&c.z>max.z);
}

/** Triangle/AABB separating-axis contact. A flat sole stays supported at ledges;
 * the rounded end of the old capsule could slide off and alternate grounded. */
export class HullContact {
 constructor(){this.axes=Array.from({length:13},()=>new Vector3());this.center=new Vector3();this.half=new Vector3();this.edges=Array.from({length:3},()=>new Vector3());this.surface=new Vector3();}
 sweepDown(tri,box,maxDrop){
  if(separated(tri,box,maxDrop))return null;
  box.getCenter(this.center);box.getSize(this.half).multiplyScalar(.5);
  const {a,b,c}=tri,axes=this.axes,edges=this.edges;tri.getNormal(this.surface);
  axes[0].copy(this.surface);axes[1].set(0,1,0);axes[2].set(1,0,0);axes[3].set(0,0,1);
  edges[0].subVectors(b,a);edges[1].subVectors(c,b);edges[2].subVectors(a,c);
  for(let i=0;i<3;i++){const e=edges[i];axes[4+i*3].set(0,e.z,-e.y);axes[5+i*3].set(-e.z,0,e.x);axes[6+i*3].set(e.y,-e.x,0);}
  let enter=-Infinity,exit=1,normalY=0;
  for(const n of axes){
   const length=n.length();if(length<1e-10)continue;n.multiplyScalar(1/length);
   const center=n.dot(this.center),radius=Math.abs(n.x)*this.half.x+Math.abs(n.y)*this.half.y+Math.abs(n.z)*this.half.z;
   const lo=Math.min(n.dot(a),n.dot(b),n.dot(c))-radius-center,hi=Math.max(n.dot(a),n.dot(b),n.dot(c))+radius-center,speed=-maxDrop*n.y;
   if(Math.abs(speed)<1e-10){if(lo>=-1e-8||hi<=1e-8)return null;continue;}
   const first=Math.min(lo/speed,hi/speed),last=Math.max(lo/speed,hi/speed);
   if(first>enter){enter=first;normalY=speed<0?n.y:-n.y;}
   exit=Math.min(exit,last);if(enter>exit+1e-8)return null;
  }
  if(enter<-.00001||enter>1||exit<0)return null;
  return {distance:Math.max(0,enter)*maxDrop,walkable:Math.abs(this.surface.y)>=.7&&normalY>=.7};
 }
 intersect(tri,box){
  if(separated(tri,box,0))return null;
  box.getCenter(this.center);box.getSize(this.half).multiplyScalar(.5);
  const {a,b,c}=tri,axes=this.axes,edges=this.edges;tri.getNormal(this.surface);
  axes[0].copy(this.surface);axes[1].set(0,1,0);axes[2].set(1,0,0);axes[3].set(0,0,1);
  edges[0].subVectors(b,a);edges[1].subVectors(c,b);edges[2].subVectors(a,c);
  for(let i=0;i<3;i++){const e=edges[i];axes[4+i*3].set(0,e.z,-e.y);axes[5+i*3].set(-e.z,0,e.x);axes[6+i*3].set(e.y,-e.x,0);}
  let depth=Infinity,best=null,sign=1;
  for(const n of axes){
   const length=n.length();if(length<1e-10)continue;n.multiplyScalar(1/length);
   const center=n.dot(this.center),radius=Math.abs(n.x)*this.half.x+Math.abs(n.y)*this.half.y+Math.abs(n.z)*this.half.z;
   const pa=n.dot(a),pb=n.dot(b),pc=n.dot(c),min=Math.min(pa,pb,pc),max=Math.max(pa,pb,pc);
   const positive=max-center+radius,negative=center+radius-min;
   if(positive<=1e-8||negative<=1e-8)return null;
   const overlap=Math.min(positive,negative);
   // Stable ties keep the face plane ahead of internal triangulation edges.
   if(overlap<depth-1e-7){depth=overlap;best=n;sign=positive<negative?1:-1;}
  }
  if(!best||!Number.isFinite(depth))return null;
  // A grounded hull may enter a shallow triangle by a few microns at a
  // diagonal edge. Resolving along that edge turns a floor seam into a
  // side impact and redirects the entire forward velocity. Prefer lifting
  // the sole only when the face itself clears within half a millimetre.
  // An actual riser, ceiling or normal ledge cannot satisfy this test.
  if(depth<.0001&&Math.abs(best.y)<.01&&Math.abs(this.surface.y)>.999){
    const nx=this.surface.x/this.surface.y,nz=this.surface.z/this.surface.y;
    const lowX=nx>0?box.min.x:box.max.x,lowZ=nz>0?box.min.z:box.max.z;
    const lift=a.y-box.min.y+nx*(a.x-lowX)+nz*(a.z-lowZ);
    if(lift>0&&lift<=.0005){best=axes[1];depth=lift;sign=1;}
  }
  const normal=best.clone().multiplyScalar(sign),surface=this.surface.clone();if(surface.dot(normal)<0)surface.negate();
  return {normal,surface,depth,walkable:surface.y>=.7&&normal.y>=.7};
 }
}
