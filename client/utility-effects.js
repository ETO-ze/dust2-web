import * as THREE from 'three';
import {EQUIPMENT,UTILITY_IDS} from '../shared/equipment.js';
import {flashOpacity,ignitionDelay,smokeRadius} from '../shared/utility-envelope.js';
import {smokeBillow,flameTongues,burningGround,animateFlames,wickGlow} from './utility-particles.js';
import {worldUtility,prepareWorldUtility,fallbackUtility} from './utility-world.js';

const clamp=x=>Math.max(0,Math.min(1,x));
function seed(id){
  let value=2166136261;for(const c of String(id))value=Math.imul(value^c.charCodeAt(0),16777619);
  return (value>>>0)/4294967296*2*Math.PI;
}
function instances(scene,texture,capacity,renderOrder){
  const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,side:THREE.DoubleSide,toneMapped:false});
  const mesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),material,capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.count=0;mesh.frustumCulled=false;mesh.renderOrder=renderOrder;scene.add(mesh);
  return mesh;
}
function overlay(id,classes){const e=document.createElement('div');e.id=id;e.className=classes;e.setAttribute('aria-hidden','true');document.body.append(e);return e;}
function release(mesh){mesh.removeFromParent();mesh.geometry.dispose();mesh.material.map?.dispose();mesh.material.dispose();mesh.dispose?.();}

export class UtilityEffects{
  constructor(scene){
    this.scene=scene;this.projectiles=new Map();this.fallbacks=new Map();this.smokes=[];this.fires=[];this.bursts=[];this.flashes=[];this.clock=0;
    this.smokeMesh=instances(scene,smokeBillow(),40*16,4);
    this.fireMesh=instances(scene,flameTongues(),12*60*2,2);
    this.fireTime=animateFlames(this.fireMesh);
    this.groundMesh=instances(scene,burningGround(),12*60,1);
    this.emberMaterial=new THREE.SpriteMaterial({map:wickGlow(),transparent:true,depthWrite:false,toneMapped:false,blending:THREE.AdditiveBlending});
    this.transform=new THREE.Object3D();this.direction=new THREE.Vector3();this.tint=new THREE.Color();
    this.flash=overlay('flash-effect','utility-screen');this.fog=overlay('smoke-effect','utility-screen smoke-screen');
    this.flashRemaining=0;
    for(const id of [...UTILITY_IDS,'defusekit'])prepareWorldUtility(id);
  }
  sync(snapshot){
    this.fires=(snapshot.fires||[]).slice(-12).map(f=>({...f,phase:seed(f.id)}));
    this.smokes=(snapshot.smokes||[]).slice(-40).map(s=>({...s,phase:seed(s.id)}));
    const visible=new Set(),kits=(snapshot.defuseKits||[]).slice(-20).map(k=>({...k,weapon:'defusekit'}));
    for(const p of [...(snapshot.grenades||[]).slice(-40),...(snapshot.decoys||[]).slice(-20),...kits]){
      visible.add(p.id);let entry=this.projectiles.get(p.id);
      if(!entry){
        const mesh=new THREE.Group();mesh.position.set(p.x,p.y,p.z);this.scene.add(mesh);
        entry={mesh};this.projectiles.set(p.id,entry);
      }
      const loaded=worldUtility(p.weapon);if(!loaded)prepareWorldUtility(p.weapon);
      const model=loaded||fallbackUtility(p.weapon,this.fallbacks);
      if(entry.model!==model){
        entry.mesh.clear();entry.mesh.add(model.clone(true));entry.model=model;
        if(model.userData.wick){
          entry.ember=new THREE.Sprite(this.emberMaterial);entry.ember.position.fromArray(model.userData.wick);
          entry.ember.center.set(.5,.22);entry.mesh.add(entry.ember);
        }
      }
      entry.state=p;entry.age=0;
    }
    for(const [id,e] of this.projectiles)if(!visible.has(id)){e.mesh.removeFromParent();this.projectiles.delete(id);}
  }
  event(event,myId){
    if(event.type==='flash'){
      const hit=event.affected?.find(p=>p.playerId===myId);
      if(hit?.duration>0&&hit.exposure>0){
        this.flashes.push({exposure:hit.exposure,duration:hit.duration,remaining:hit.duration});
        if(this.flashes.length>12)this.flashes.sort((a,b)=>flashOpacity(b.exposure,b.remaining,b.duration)-flashOpacity(a.exposure,a.remaining,a.duration)).pop();
        this.flashRemaining=Math.max(this.flashRemaining,hit.duration);
      }
    }
    if(event.type==='explosion'&&event.origin){
      if(this.bursts.length>=12)release(this.bursts.shift().mesh);
      const mesh=new THREE.Mesh(new THREE.IcosahedronGeometry(1,1),new THREE.MeshBasicMaterial({color:0xffb75d,transparent:true,opacity:.65,depthWrite:false}));
      mesh.position.set(event.origin.x,event.origin.y,event.origin.z);this.scene.add(mesh);this.bursts.push({mesh,remaining:.35});
    }
  }
  update(dt,camera,visible=true){
    this.clock+=dt;let alpha=0;this.flashRemaining=0;
    for(let i=this.flashes.length-1;i>=0;i--){
      const f=this.flashes[i];f.remaining-=dt;
      if(f.remaining<=0){this.flashes.splice(i,1);continue;}
      alpha=Math.max(alpha,flashOpacity(f.exposure,f.remaining,f.duration));this.flashRemaining=Math.max(this.flashRemaining,f.remaining);
    }
    this.flash.style.opacity=String(visible?alpha:0);
    for(const e of this.projectiles.values()){
      const p=e.state;e.age=Math.min(.10,e.age+dt);const moving=Math.hypot(p.vx||0,p.vy||0,p.vz||0)>.1;
      if(moving){e.mesh.rotation.x+=dt*6;e.mesh.rotation.z+=dt*3;}
      if(e.ember)e.ember.scale.set(.045,.08+.015*Math.sin(this.clock*26),1);
      this.direction.set(p.x+(p.vx||0)*e.age,p.y+(p.vy||0)*e.age-(moving?(EQUIPMENT[p.weapon]?.gravity||0)*e.age**2*.5:0)+(p.weapon==='defusekit'?.06:0),p.z+(p.vz||0)*e.age);
      e.mesh.position.lerp(this.direction,1-Math.exp(-35*dt));
    }
    this.drawFire(dt,camera);this.drawSmoke(dt,camera,visible);
    for(let i=this.bursts.length-1;i>=0;i--){
      const b=this.bursts[i];b.remaining-=dt;
      if(b.remaining<=0){release(b.mesh);this.bursts.splice(i,1);}
      else{b.mesh.scale.setScalar(.3+(1-b.remaining/.35)*1.7);b.mesh.material.opacity=b.remaining/.35*.65;}
    }
  }
  drawFire(dt,camera){
    let flames=0,ground=0;const t=this.transform;
    this.fireTime.value=this.clock;
    for(const f of this.fires){
      f.remaining=Math.max(0,f.remaining-dt);if(!f.remaining)continue;
      const age=EQUIPMENT[f.weapon].duration-f.remaining,inc=f.weapon==='incgrenade';
      for(let i=0;i<Math.min(60,f.cells.length);i++){
        const c=f.cells[i],elapsed=age-ignitionDelay(f,c);if(elapsed<0)continue;
        const phase=f.phase+i*2.39996,strength=clamp(.12+elapsed*5)*clamp(f.remaining/.48);
        t.position.set(c.x,c.y+.014,c.z);t.rotation.set(-Math.PI/2,0,phase);t.scale.set(1.35*strength,1.27*strength,1);
        t.updateMatrix();this.groundMesh.setMatrixAt(ground++,t.matrix);
        for(let side=0;side<2;side++){
          const a=phase+side*2.7,time=this.clock*6+a,wave=Math.sin(time)+.45*Math.sin(time*1.91);
          const fuel=1-.30*clamp(age/EQUIPMENT[f.weapon].duration);
          const h=strength*fuel*(inc?.70:1)*(.84+.16*wave+.20*Math.sin(phase*2.13))*(side?.49:1);
          t.position.set(c.x+Math.cos(a)*.18+.05*Math.sin(time),c.y+h*.5,c.z+Math.sin(a)*.18);
          t.rotation.set(0,Math.atan2(camera.position.x-c.x,camera.position.z-c.z)+side*.38,Math.sin(time*.8)*.095);
          t.scale.set(strength*(.72+.09*Math.cos(time)),h,1);t.updateMatrix();this.fireMesh.setMatrixAt(flames,t.matrix);
          this.tint.setRGB(1,inc?.79:.95,inc?.60:.86);this.fireMesh.setColorAt(flames++,this.tint);
        }
      }
    }
    this.fireMesh.count=flames;this.groundMesh.count=ground;this.fireMesh.instanceMatrix.needsUpdate=this.groundMesh.instanceMatrix.needsUpdate=true;
    if(this.fireMesh.instanceColor)this.fireMesh.instanceColor.needsUpdate=true;
  }
  drawSmoke(dt,camera,visible){
    let count=0,inside=0;const t=this.transform;
    for(const s of this.smokes){
      s.remaining=Math.max(0,s.remaining-dt);if(!s.remaining)continue;
      const age=EQUIPMENT.smokegrenade.duration-s.remaining;
      const r=s.maxRadius?smokeRadius(s.maxRadius,age,s.remaining):s.radius*Math.min(1,s.remaining/1.45);
      const distance=camera.position.distanceTo(s);inside=Math.max(inside,clamp((r-distance)/Math.max(.3,r*.29)));
      for(let i=0;i<16;i++){
        const a=s.phase+i*2.39996+.052*Math.sin(age*.66+i),layer=i%3;
        const rad=i===0?0:r*(.39+.17*layer),height=r*(i===0?0:.31*Math.sin(i*1.89+s.phase))+.07*r*Math.sin(age*.63+i);
        t.position.set(s.x+Math.cos(a)*rad,s.y+height,s.z+Math.sin(a)*rad);
        t.quaternion.copy(camera.quaternion);t.rotateZ(a+.055*age*(i%2?1:-1));
        const size=r*(i===0?2.10:1.34+.09*layer);t.scale.set(size,size*(1+.06*Math.sin(i)),1);t.updateMatrix();
        this.smokeMesh.setMatrixAt(count,t.matrix);
        if(s.team==='T')this.tint.setRGB(1,.943,.86);else if(s.team==='CT')this.tint.setRGB(.91,.96,1);else this.tint.setRGB(1,1,1);
        this.smokeMesh.setColorAt(count++,this.tint);
      }
    }
    this.smokeMesh.count=count;this.smokeMesh.instanceMatrix.needsUpdate=true;
    if(this.smokeMesh.instanceColor)this.smokeMesh.instanceColor.needsUpdate=true;
    this.fog.style.opacity=String(visible?inside:0);
  }
  resetFlash(){this.flashes=[];this.flashRemaining=0;this.flash.style.opacity='0';}
  clear(){
    for(const p of this.projectiles.values())p.mesh.removeFromParent();
    this.projectiles.clear();this.smokes=[];this.fires=[];this.smokeMesh.count=this.fireMesh.count=this.groundMesh.count=0;
    this.resetFlash();this.fog.style.opacity='0';for(const b of this.bursts)release(b.mesh);this.bursts=[];
  }
  dispose(){
    this.clear();for(const m of [this.fireMesh,this.groundMesh,this.smokeMesh])release(m);
    for(const model of this.fallbacks.values())model.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});
    this.fallbacks.clear();this.emberMaterial.map.dispose();this.emberMaterial.dispose();this.flash.remove();this.fog.remove();
  }
}
