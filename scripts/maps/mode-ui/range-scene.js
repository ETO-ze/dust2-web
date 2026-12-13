import * as THREE from 'three';
import {bodyHalf,headRadius,headY,rangeCovers} from '../../../shared/duel-range.js';
import {gameGLTFLoader} from '../../../client/gltf-loader.js';
import {loadPlayerAssets} from '../../../client/player-assets.js';
import {loadSkin,retainSkin,releaseSkin} from '../../../client/skin-assets.js';
import {PlayerModel} from '../../../client/models.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {disposeInstanceSkeletons} from '../../../client/resource-lifecycle.js';
import {cs2FovToVertical} from '../../../shared/cs2-settings.js';
import {viewportSize} from '../../../shared/video-settings.js';

export function drawRange(canvas){
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(1.75,devicePixelRatio||1));
  let video={};
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(cs2FovToVertical(),1,.1,65);
  scene.background=new THREE.Color(0x192329);scene.fog=new THREE.Fog(0x192329,15,43);
  const hemi=new THREE.HemisphereLight(0xe7f8ff,0x546058,2.05);scene.add(hemi);
  const sun=new THREE.DirectionalLight(0xffe4bc,2.4);sun.position.set(-6,11,4);scene.add(sun);
  const materials=new Map(),geometries=[];
  function mat(color,lit=true){
    const key=color+':'+lit;
    if(!materials.has(key))materials.set(key,lit?new THREE.MeshStandardMaterial({color,roughness:.79}):new THREE.MeshBasicMaterial({color}));
    return materials.get(key);
  }
  function geometry(g){geometries.push(g);return g;}
  const cube=geometry(new THREE.BoxGeometry(1,1,1));
  const sphere=geometry(new THREE.SphereGeometry(1,16,12));
  const box=(group,x,y,z,w,h,d,color,yaw=0,lit=true)=>{
    const m=new THREE.Mesh(cube,mat(color,lit));m.position.set(x,y,z);m.scale.set(w,h,d);m.rotation.y=yaw;group.add(m);return m;
  };
  box(scene,0,-.1,0,48,.2,48,0x6a7476);
  const grid=new THREE.GridHelper(46,46,0x8a9691,0x707c7b);grid.position.y=.003;scene.add(grid);
  const ring=(radius,width,color)=>{
    const mesh=new THREE.Mesh(geometry(new THREE.RingGeometry(radius-width,radius,96)),mat(color,false));
    mesh.rotation.x=-Math.PI/2;mesh.position.y=.011;scene.add(mesh);
  };
  ring(4.55,.06,0xfeedc5);ring(18,.1,0xc7af78);
  const covers=new THREE.Group();scene.add(covers);
  for(const c of rangeCovers()){
    box(covers,c.x,c.y,c.z,c.half.x*2,c.half.y*2,c.half.z*2,0x4f666a,c.yaw);
    box(covers,c.x,2.065,c.z,c.half.x*2+.012,.072,c.half.z*2+.012,0xd4b17a,c.yaw);
  }
  for(let i=0;i<32;i++){
    const a=i*Math.PI/16,x=-21*Math.sin(a),z=-21*Math.cos(a);
    box(scene,x,2.7,z,4.16,5.4,.3,i%4?0x445454:0x5c7071,a);
    box(scene,x,4.3,z,4.11,.08,.38,i%4?0x939f98:0xe2c794,a,false);
  }
  const figures=new Map();
  const actors=new Map(),freeActors=[];
  const skin='ak47-vanilla';let closing=false,native=false,gun=null,previousTime=0;
  scene.add(camera);
  retainSkin(skin);
  const assets=Promise.all([loadPlayerAssets(gameGLTFLoader(),['CT']),loadSkin(skin)]);
  assets.then(([,model])=>{
    if(closing)return;
    gun=clone(model.scene);
    camera.add(gun);gun.scale.setScalar(.78);gun.position.set(.215,-.23,-.49);gun.rotation.set(.035,.075,0);
    gun.visible=false;native=true;canvas.dataset.agents='source';
  }).catch(()=>{ /* The lightweight hitbox models remain available on a failed optional download. */ });
  function mannequin(t){
    const g=new THREE.Group();
    box(g,0,.78,0,bodyHalf.x*2,bodyHalf.y*2,bodyHalf.z*2,0xc76650);
    box(g,0,1.21,-.234,.33,.15,.011,0xf7c099);
    const head=new THREE.Mesh(sphere,mat(0xe0ba91));head.position.y=headY;head.scale.setScalar(headRadius);g.add(head);
    box(g,0,1.64,-.188,.26,.055,.055,0x273e47);
    const shadow=new THREE.Mesh(geometryShadow,mat(0x485555,false));shadow.rotation.x=-Math.PI/2;shadow.position.y=.014;g.add(shadow);
    scene.add(g);figures.set(t.id,g);return g;
  }
  const geometryShadow=geometry(new THREE.CircleGeometry(.41,20));
  function resize(){
    const r=canvas.parentElement.getBoundingClientRect();if(!r.width||!r.height)return;
    const view=viewportSize(r.width,r.height,video);
    renderer.setSize(view.width,view.height,false);
    canvas.style.width=view.displayWidth+'px';canvas.style.height=view.displayHeight+'px';
    camera.aspect=view.aspect;camera.updateProjectionMatrix();
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas.parentElement);resize();
  function render(range){
    covers.rotation.y=range?.coverRotation||0;
    const alive=new Set();
    const dt=range?Math.min(.05,Math.max(0,range.time-previousTime)):0;previousTime=range?.time||0;
    for(const t of range?.targets||[]){
      if(t.start>range.time)continue;
      alive.add(t.id);
      if(native){
        if(figures.has(t.id)){scene.remove(figures.get(t.id));figures.delete(t.id);}
        let actor=actors.get(t.id);
        if(!actor){actor=freeActors.pop()||new PlayerModel('CT',scene,'ct-sas',{weaponId:'ak47',skinId:skin});actors.set(t.id,actor);actor.group.visible=true;}
        actor.update({x:t.x,y:0,z:t.z,vx:t.vx||0,vz:t.vz||0,vy:0,yaw:Math.atan2(t.x-range.player.x,t.z-range.player.z),pitch:0,
          alive:true,grounded:true,crouch:false,weapon:'ak47',skinId:skin},dt,{exactPosition:true,animationRate:30});
        continue;
      }
      const g=figures.get(t.id)||mannequin(t);
      g.position.set(t.x,0,t.z);g.rotation.y=Math.atan2(t.x-range.player.x,t.z-range.player.z);
    }
    for(const [id,g] of figures)if(!alive.has(id)){scene.remove(g);figures.delete(id);}
    for(const [id,a] of actors)if(!alive.has(id)){actors.delete(id);a.group.visible=false;freeActors.push(a);}
    if(gun){gun.visible=!!range;const kick=range?Math.max(0,1-(range.time-range.lastShot)/.11):0;
      gun.position.z=-.49+kick*.035;gun.rotation.x=.035+kick*.037;}
    const p=range?.player||{x:0,z:2.7,pitch:.015,yaw:-.38};
    camera.position.set(p.x,1.62,p.z);camera.rotation.set(p.pitch,p.yaw,0,'YXZ');renderer.render(scene,camera);
  }
  render(null);
  return {render,configure(settings){video=settings;resize();},get aspect(){return camera.aspect;},close(){closing=true;observer.disconnect();grid.geometry.dispose();grid.material.dispose();
    for(const a of [...actors.values(),...freeActors])a.dispose();if(gun)disposeInstanceSkeletons(gun);releaseSkin(skin);
    geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());renderer.dispose();renderer.forceContextLoss();}};
}
