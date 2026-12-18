import {BufferAttribute,Vector3} from 'three';
import {matchesLayout} from './map-reflections.js';

export const trimGlassTag=137;

// Small architectural corrections in world metres. Use the original opaque
// tile's colour tags, depth test and culling. No extra material or draw call.
function detailBuilder() {
  const vertices=[],faces=[],colours=[],contacts=[];
  function vertex(p,rgb,tag) {
    vertices.push(p);
    colours.push(...rgb,tag);
    return vertices.length-1;
  }
  function quad(a,b,c,d,rgb,tag=255) {
    const k=vertex(a,rgb,tag);
    vertex(b,rgb,tag);vertex(c,rgb,tag);vertex(d,rgb,tag);
    faces.push(k,k+1,k+2,k,k+2,k+3);
  }
  function beam(a,b,r,s,rgb,tag=255,sides=5) {
    const start=new Vector3(...a),end=new Vector3(...b);
    const axis=end.clone().sub(start).normalize();
    const u=new Vector3(Math.abs(axis.y)>.9?1:0,Math.abs(axis.y)>.9?0:1,0).cross(axis).normalize();
    const v=axis.clone().cross(u);
    const k=vertices.length;
    for (let i=0;i<sides;i++) {
      const t=i*(2*Math.PI/sides);
      const offset=u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v,Math.sin(t));
      vertex(start.clone().addScaledVector(offset,r).toArray(),rgb,tag);
      vertex(end.clone().addScaledVector(offset,s).toArray(),rgb,tag);
      const l=k+2*i,h=k+2*((i+1)%sides);
      faces.push(l,l+1,h,h,l+1,h+1);
    }
  }
  function panel(x,y,z,w,h,rgb,tag=98) {
    quad([x,y,z],[x,y+h,z],[x,y+h,z+w],[x,y,z+w],rgb,tag);
  }
  return {vertices,faces,colours,quad,beam,panel,contacts};
}

function courtyard({beam,quad,panel,contacts}) {
  // Soil and wood bridge the gap between the two terracotta pots and the
  // existing foliage cards. The crowns sit at different heights.
  function tree(x,z,height,phase) {
    const root=-.982;
    contacts.push([x,-1.6256,z,.545,.545]);
    const p=(x0,h,z0)=>[x+x0,root+height*h,z+z0];
    const wood=[44,27,13];
    beam(p(0,0,0),p(0,.002,0),.285,.002,[18,12,7],255,14);
    const fork=p(-.066,.36,.048),top=p(.042,.63,.025);
    beam(p(0,-.05,0),fork,.082,.053,wood,255,8);
    beam(fork,top,.055,.045,wood,255,7);
    beam(top,p(-.03,1.13,-.125),.043,.012,wood,255);
    for (let i=0;i<8;i++) {
      const angle=i*2.4+phase;
      const dx=Math.cos(angle),dz=Math.sin(angle);
      const h=.69+i*.034;
      const joint=p(.326*dx,h,.326*dz);
      const twig=p(.59*dx+.08*dz,h+.165,.59*dz-.08*dx);
      beam(i<3?fork:top,joint,.038,.023,wood,255);
      beam(joint,twig,.024,.012,wood,255);
      beam(twig,p(.72*dx,h+.34,.72*dz),.013,.004,wood,255,4);
      beam(joint,p(.4*dx-.26*dz,h+.33,.4*dz+.26*dx),.021,.005,wood,255,4);
    }
  }
  tree(-36.57,-10.57,2.22,.45);
  tree(-36.106,-1.62,1.60,1.77);
  // The checked tablecloth has no support in the simplified mesh.
  for(const x of [-36.766,-36.255]) for (const z of [-11.965,-11.359]) {
    contacts.push([x,-1.6256,z,.17,.17]);
    beam([x,-1.63,z],[x,-.873,z],.038,.048,[38,21,11],255,6);
  }
  quad([-36.89,-.884,-12.14],[-36.14,-.884,-12.14],[-36.14,-.884,-11.19],[-36.89,-.884,-11.19],[42,25,15],95);
  // Recessed wooden bays in the old stone jamb. The backing also closes
  // the small sky gaps along the jambs left by the low-poly reduction.
  panel(-35.647,-1.63,-14.53,1.84,2.845,[23,15,9],255);
  for (const z of [-14.715,-12.77]) {
    panel(-35.756,-1.633,z,.239,.834,[75,65,52],103);
    quad([-35.757,-1.633,z],[-35.475,-1.633,z],[-35.475,1.22,z],[-35.757,1.22,z],[67,56,45],103);
  }
  for (const [z,side] of [[-14.465,1],[-13.606,-1]]) {
    const face=[74,39,18],frame=[95,52,25],inset=[54,29,15];
    panel(-35.66,-1.614,z,.845,2.792,face,95);
    for (const offset of [.012,.74]) panel(-35.683,-1.602,z+offset,.094,2.77,frame,95);
    for (const [y,h] of [[-1.44,.765],[-.537,1.55]]) {
      panel(-35.668,y,z+.119,.61,h,inset,95);
      panel(-35.673,y+.034,z+.15,.55,h-.068,face,95);
    }
    for (const y of [-1.59,-.663,1.021]) panel(-35.681,y,z+.108,.629,.11,frame,95);
    const knob=z+(side>0?.76:.075);
    panel(-35.692,-.616,knob-.027,.054,.176,[56,39,15],255);
    beam([-35.685,-.52,knob],[-35.758,-.52,knob],.047,.032,[139,89,35],255,8);
    beam([-35.758,-.52,knob],[-35.767,-.52,knob],.032,.001,[162,104,47],255,8);
  }
  // The pavement export omits a strip between its two rows of stones.
  quad([-38.13,-1.64,-17.34],[-35.48,-1.64,-17.34],[-35.48,-1.64,-9.92],[-38.13,-1.64,-9.92],[100,92,81],99);
}

function loadingBay({beam,quad,panel,contacts}) {
  contacts.push([-43.18,-10.16,21.714,.728,.676]);
  const steel=[74,83,89],dark=[22,26,27],silver=[130,138,139];
  // Profiled, painted steel on both sides of the loading bay. Each folded
  // rib alternates light and dark faces as the player changes viewing angle.
  function siding(x,z,length,alongZ) {
    const n=Math.round(length/.24);
    const cross=[[0,0],[.60,0],[.73,.027],[.94,.027],[1,0]];
    const point=(u,d,y)=>alongZ?[x-d,y,z+u]:[x-u,y,z+d];
    for (let i=0;i<n;i++) for (let j=0;j<4;j++) {
      const [a,d]=cross[j],[b,e]=cross[j+1];
      const u=(i+a)*length/n,v=(i+b)*length/n;
      const c=[54,36,65,39][j];
      quad(point(u,d,-9.958),point(u,d,1.57),point(v,e,1.57),point(v,e,-9.958),[c,c+5,c+7],96);
    }
  }
  siding(-42.68,21.244,5.37,true);
  siding(-42.68,21.244,3.03,false);
  // Folded cabinet door with louvers, a recessed latch and cable conduits.
  panel(-43.031,-9.397,25.355,.747,1.405,dark);
  panel(-43.038,-9.37,25.38,.695,1.35,[113,121,125],97);
  for (const y of [-9.31,-8.26]) for(let j=0;j<5;j++) {
    const t=y+j*.033;
    panel(-43.043,t,25.47,.50,.014,dark);
    panel(-43.046,t+.012,25.47,.50,.008,silver);
  }
  for (const y of [-9.19,-8.28]) panel(-43.052,y,25.352,.037,.105,steel);
  panel(-43.05,-8.799,25.982,.048,.194,dark);
  panel(-43.055,-8.782,25.995,.025,.14,silver);
  panel(-43.048,-8.52,25.579,.297,.105,[146,84,9],97);
  panel(-43.05,-8.473,25.6,.25,.027,dark);
  for (const z of [25.52,25.68]) {
    beam([-42.761,-9.31,z],[-42.761,-10.563,z],.035,.035,steel,98,7);
    for (const y of [-9.46,-9.94,-10.547]) beam([-42.761,y,z],[-42.761,y-.038,z],.045,.045,silver,98,7);
  }
  // Raised enamel rims and ribs follow the existing drum, including its
  // slightly irregular silhouette. Retain its original footprint.
  const drum=(bottom,top,r,s,rgb,tag)=>beam([-43.18,bottom,21.714],[-43.18,top,21.714],r,s,rgb,tag,24);
  const ochre=[151,93,17];
  drum(-10.161,-9,.408,.408,ochre,97);
  for(const y of [-10.159,-9.795,-9.36,-9.026]) {
    drum(y,y+.016,.407,.424,steel,98);
    drum(y+.016,y+.039,.424,.407,ochre,97);
  }
  drum(-9,-8.999,.405,.001,[92,52,11],97);
}

function platform({panel,beam,quad,contacts}) {
  contacts.push([-40.61,-4.369,-29.879,.56,.49],[-40.23,-4.369,-30.84,.455,.94]);
  const iron=[30,37,36],frame=[70,85,82],paint=[38,68,64],trim=[100,113,107];
  // Paired transom panels. The panes are opaque like the original backing.
  for (const z of [-31.386,-30.09]) {
    panel(-39.847,-2.213,z,1.209,1.26,iron);
    for (const t of [.024,.598,1.156]) panel(-39.875,-2.21,z+t,.045,1.245,frame);
    for (const t of [-2.196,-1.69,-1.034]) panel(-39.878,t,z,1.207,.048,frame);
    for (const offset of [.08,.652]) {
      panel(-39.855,-2.134,z+offset,.495,.43,[16,25,32],trimGlassTag);
      panel(-39.855,-1.628,z+offset,.495,.583,[19,29,36],trimGlassTag);
    }
    quad([-39.835,-2.208,z],[-39.95,-2.224,z],[-39.95,-2.224,z+1.21],[-39.835,-2.208,z+1.21],trim,98);
    panel(-39.95,-2.25,z,1.21,.029,frame);
  }
  // Folded service cupboard below the windows. Add the flanges and hardware
  // without changing the collision mesh or opening a new line of sight.
  panel(-40.366,-4.37,-31.452,1.225,1.82,iron);
  for(const z of [-31.45,-30.231]) {
    quad([-40.366,-4.37,z],[-39.9,-4.37,z],[-39.9,-2.55,z],[-40.366,-2.55,z],paint,98);
  }
  quad([-40.377,-2.53,-31.462],[-39.89,-2.53,-31.462],[-39.89,-2.53,-30.215],[-40.377,-2.53,-30.215],frame,96);
  panel(-40.377,-2.589,-31.461,1.247,.06,frame,96);
  for (const z of [-31.417,-30.825]) {
    panel(-40.377,-4.29,z,.556,1.675,paint,98);
    for (let j=0;j<6;j++) {
      const y=-2.923+.042*j;
      panel(-40.383,y,z+.076,.4,.019,iron,255);
      panel(-40.386,y+.019,z+.076,.4,.009,frame);
    }
    for (const y of [-4.16,-2.904]) panel(-40.389,y,z+.008,.025,.086,trim,96);
    panel(-40.39,-3.493,z+.468,.051,.172,iron,255);
    panel(-40.395,-3.468,z+.472,.032,.115,trim);
  }
  const band=(y,h,r,s,rgb,tag)=>beam([-40.61,y,-29.879],[-40.61,y+h,-29.879],r,s,rgb,tag,24);
  band(-4.364,.19,.27,.277,iron,96);
  band(-4.223,.975,.263,.411,iron,96);
  band(-4.25,.054,.30,.31,frame,98);
  band(-3.311,.072,.421,.425,frame,98);
  band(-3.239,.008,.425,.357,trim,98);
  band(-3.23,-.115,.357,.341,iron,255);
  band(-3.347,.002,.344,.001,[14,18,15],255);
  beam([-40.66,-4.312,-29.155],[-40.702,-3.802,-29.062],.018,.007,[28,40,13]);
  beam([-40.68,-4.102,-29.116],[-41.115,-3.973,-29.34],.009,.004,[27,38,14]);
}

function plantColour(root) {
  // The leaf texture already contains its colour. Undo the extra brick-red
  // tint on these two cards only, preserving their alpha and all other props.
  const original=root.getObjectByName('tile_review_paint_prop-71b2884e0c42238bwebp_048_0_-2');
  if (!original?.material?.map) return;
  // The tile may now be part of a combined foliage buffer.
  const leaves=original.visible?original:root.children.find(o=>o.isMesh && o.visible &&
    o.material.map?.source===original.material.map.source && o.material.alphaTest===original.material.alphaTest);
  const attrs=leaves?.geometry?.attributes;
  const p=attrs?.position,c=attrs?.color;
  if (!p || !c || c.itemSize!==4 || !(c.array instanceof Uint8Array) || c.isInterleavedBufferAttribute) return;
  const indices=[],point=new Vector3();
  for(let i=0;i<p.count;i++) {
    point.fromBufferAttribute(p,i).applyMatrix4(leaves.matrixWorld);
    const {x,z}=point;
    if (Math.hypot(x+36.57,z+10.57)<1.7 || Math.hypot(x+36.106,z+1.62)<1.7) indices.push(i*4);
  }
  if (!indices.length) return;
  const values=indices.map(i=>c.array[i+1]);
  let state=false;
  return enabled=>{
    if (enabled===state) return;
    state=enabled;
    indices.forEach((i,k)=>{c.array[i+1]=enabled?Math.round(c.array[i]*.88):values[k];});
    c.needsUpdate=true;
  };
}

export function installMapTrim(root,id,layout) {
  if (!matchesLayout(id,layout)) return null;
  if (id!=='de_inferno' && id!=='de_nuke' && id!=='de_train') return null;
  const garden=id==='de_inferno';
  const tile=root.getObjectByName(id==='de_nuke'?'tile_review_base_-1_-2':'tile_review_base_0_-2');
  const g=tile?.geometry,p=g?.attributes.position,c=g?.attributes.color;
  if (!(g?.index?.array instanceof Uint16Array) || g.groups.length || g.drawRange.start || g.drawRange.count!==Infinity ||
      !p?.normalized || p.itemSize!==3 || !(p.array instanceof Uint16Array) ||
      !c?.normalized || c.itemSize!==4 || !(c.array instanceof Uint8Array) || c.count!==p.count ||
      Object.keys(g.attributes).length!==2 || tile.matrixWorld.determinant()<=0) return null;
  const shape=detailBuilder();
  if (garden) courtyard(shape);
  else if (id==='de_nuke') loadingBay(shape);
  else platform(shape);
  const total=p.count+shape.vertices.length,base=g.index.count,full=base+shape.faces.length;
  if (total>=65536) return null;
  const xyz=new BufferAttribute(new Uint16Array(3*total),3,true);
  const rgba=new BufferAttribute(new Uint8Array(4*total),4,true);
  const index=new Uint16Array(full),v=new Vector3();
  const inv=tile.matrixWorld.clone().invert();
  for (let i=0;i<shape.vertices.length;i++) {
    v.fromArray(shape.vertices[i]).applyMatrix4(inv);
    if (Math.min(v.x,v.y,v.z)<0 || Math.max(v.x,v.y,v.z)>1) return null;
    xyz.setXYZ(i+p.count,v.x,v.y,v.z);
  }
  for(let i=0;i<p.count;i++) {
    xyz.setXYZ(i,p.getX(i),p.getY(i),p.getZ(i));
    rgba.setXYZW(i,c.getX(i),c.getY(i),c.getZ(i),c.getW(i));
  }
  rgba.array.set(shape.colours,p.count*4);
  index.set(g.index.array);
  for (let i=0;i<shape.faces.length;i++) index[base+i]=p.count+shape.faces[i];
  g.setAttribute('position',xyz);
  g.setAttribute('color',rgba);
  g.setIndex(new BufferAttribute(index,1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const colour=garden?plantColour(root):null;
  return {
    tile,contacts:shape.contacts,triangles:shape.faces.length/3,
    bytes:shape.vertices.length*10+shape.faces.length*2,
    set(enabled) {
      g.setDrawRange(0,enabled?full:base);
      colour?.(enabled);
    },
  };
}
