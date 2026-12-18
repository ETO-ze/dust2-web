import { BufferGeometry, BufferAttribute, Float32BufferAttribute, Vector3, Ray, Box3, DoubleSide } from 'three';
import { MeshBVH, CENTER } from 'three-mesh-bvh';
import {HullContact} from './hull-collision.js';
import {patchMapCollision} from './map-collision-patch.js';
import {laddersForMap,stepLadder} from './ladder-movement.js';

export const PLAYER_RADIUS = 0.30;
export const STAND_HEIGHT = 1.80;
export const CROUCH_HEIGHT = 1.10;
// Source units are converted with the same 0.0254 scale as the map. These are
// the CS jump impulse and gravity, not world-space metres copied as units.
export const GRAVITY = 800 * .0254;
export const RUN_SPEED = 6;
export const groundResponse = dt => Math.min(1,12*dt);
export const JUMP_SPEED = 301.993378 * .0254;
export const STEP_HEIGHT = .46;
export const JUMP_BUFFER_TIME = .05;
// Keep the existing prototype hitbox heights, but cap aerial leg retraction at
// CS's 18-unit standing/crouched hull difference rather than granting 0.70 m.
export const CROUCH_JUMP_LIFT = 18 * .0254;
export const AIR_WISH_SPEED = 30 * .0254;
export const AIR_ACCELERATION = 12;
let world = null;
let currentDoors=null;
let ladders=[];
const ladderIO={radius:PLAYER_RADIUS,landings:new Map(),floor:floorHeight,clear:isHullClear,
  move(p,dx,dy,dz){
    const hull=hullFor(p);
    hull.translate(motion.set(dx,dy,dz));collide(hull,p);
    p.x=(hull.min.x+hull.max.x)/2;p.y=hull.min.y;p.z=(hull.min.z+hull.max.z)/2;
  }};
let bulletWorld = null, grenadeWorld = null;
let sourceAirMovement = false;
let worldBounds = new Box3();
const axis = new Vector3();
const motion = new Vector3();
const ray = new Ray();

// Broadphase BVH with a flat, axis-aligned player hull. Render meshes are not
// used as the character collider; both peers use this same collision geometry.
class MapCollision {
  constructor(geometry,enabled=null){this.bvh=new MeshBVH(geometry,{strategy:CENTER,targetLeafSize:16,maxDepth:32});this.geometry=geometry;this.contact=new HullContact();this.enabled=enabled;}
  triangleEnabled(index){return !this.enabled||this.enabled(Math.floor(this.geometry.index.getX(index*3)/3));}
  hitEnabled(hit){return !this.enabled||this.enabled(Math.floor(hit.face.a/3));}
  rayIntersect(r){const first=this.bvh.raycastFirst(r,DoubleSide);if(!first||this.hitEnabled(first))return first;return this.bvh.raycast(r,DoubleSide).filter(h=>this.hitEnabled(h)).sort((a,b)=>a.distance-b.distance)[0]||null;}
  sweepDown(c,maxDrop){
    const bounds=c.clone();bounds.min.y-=maxDrop;let distance=Infinity,walkable=false;
    this.bvh.shapecast({intersectsBounds:box=>box.intersectsBox(bounds),intersectsTriangle:(tri,index)=>{
      if(!this.triangleEnabled(index))return false;
      const hit=this.contact.sweepDown(tri,c,maxDrop);if(!hit)return false;
      if(hit.distance<distance-.00001){distance=hit.distance;walkable=hit.walkable;}
      else if(Math.abs(hit.distance-distance)<=.00001)walkable||=hit.walkable;
      return false;
    }});
    return Number.isFinite(distance)&&walkable?distance:null;
  }
  hullIntersect(c){
    const resolved=c.clone(),bounds=c.clone().expandByScalar(.002),contacts=[],push=new Vector3();
    this.bvh.shapecast({
      intersectsBounds:box=>box.intersectsBox(bounds),
      intersectsTriangle:(tri,index)=>{
        if(!this.triangleEnabled(index))return false;
        const contact=this.contact.intersect(tri,resolved);
        if(contact){
          contacts.push(contact);resolved.translate(push.copy(contact.normal).multiplyScalar(contact.depth+.00001));
          bounds.copy(resolved).expandByScalar(.002);
        }else if(contacts.length){
          // A vertical side's top edge may resolve upward before its adjacent
          // tread is visited. Retain the tread's original support contact too.
          const support=this.contact.intersect(tri,c);
          if(support?.walkable)contacts.push({...support,depth:0});
        }
        return false;
      }
    });
    const normal=resolved.min.clone().sub(c.min),depth=normal.length();
    return depth>1e-7?{normal:normal.multiplyScalar(1/depth),depth,contacts,walkable:contacts.some(c=>c.walkable)}:false;
  }
}

export function initPhysics(positions, surfaceMaterials = null, {mapPatches=true,bulletPositions=null,bulletMaterials=null,grenadePositions=null,copyPositions=true,airMovement='legacy',triangleEnabled=null,map=null,collisionKey=null,doors=null}={}) {
  if(bulletMaterials && (bulletPositions||positions).length!==bulletMaterials.length*9)
    throw new Error('Collision channel material count mismatch');
  currentDoors=doors;
  ladders=map?laddersForMap(map):[];ladderIO.landings.clear();
  ladderIO.collisionKey=collisionKey;
  sourceAirMovement=airMovement==='source';
  if(mapPatches){const patched=patchMapCollision(positions,surfaceMaterials);positions=patched.positions;surfaceMaterials=patched.materials;}
  for(const old of new Set([world,bulletWorld,grenadeWorld]))old?.geometry?.dispose();
  const attribute=source=>!copyPositions&&source instanceof Float32Array?new BufferAttribute(source,3):new Float32BufferAttribute(source,3);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', attribute(positions));
  geometry.computeBoundingBox();
  worldBounds.copy(geometry.boundingBox);
  world = new MapCollision(geometry,triangleEnabled?i=>triangleEnabled(1,i):null);
  world.surfaceMaterials = surfaceMaterials;
  const channel=(source,id)=>{if(!source||source===positions)return world;const g=new BufferGeometry();g.setAttribute('position',attribute(source));return new MapCollision(g,triangleEnabled?i=>triangleEnabled(id,i):null);};
  bulletWorld=channel(bulletPositions,2);grenadeWorld=grenadePositions===bulletPositions?bulletWorld:channel(grenadePositions,4);
  if(bulletMaterials)bulletWorld.surfaceMaterials=bulletMaterials;
  return world;
}

export function createPlayerState(spawn = {}) {
  return { x:spawn.x||0, y:spawn.y||0, z:spawn.z||0, vx:0,vy:0,vz:0,
    yaw:spawn.yaw||0,pitch:0,grounded:false,crouch:false,height:STAND_HEIGHT,
    lastJump:false,lastJumpId:0,jumpBufferRemaining:0,stepDistance:0,ladderId:0,ladderCooldown:0,ladderExit:0,supportId:null };
}

export function hullFor(p, height=p.crouch?CROUCH_HEIGHT:STAND_HEIGHT) {
  return new Box3(new Vector3(p.x-PLAYER_RADIUS,p.y,p.z-PLAYER_RADIUS),
    new Vector3(p.x+PLAYER_RADIUS,p.y+height,p.z+PLAYER_RADIUS));
}

function hullIntersection(box){
  const level=world?.hullIntersect(box);
  const leaf=currentDoors?.()?.hullIntersect(box);
  return leaf&&(!level||leaf.depth>level.depth)?leaf:level;
}
export function isHullClear(p,height=STAND_HEIGHT){const hit=hullIntersection(hullFor(p,height));return !hit||hit.depth<.025;}

export function raycastWorld(origin, direction, maxDistance=300) {
  return raycastChannel(bulletWorld||world,origin,direction,maxDistance);
}
/** First enabled bullet collider, retaining its original channel triangle ID. */
export function sightBlocked(origin,direction,distance,transparentTriangle){
  const collision=bulletWorld||world;
  ray.origin.set(origin.x,origin.y,origin.z);
  ray.direction.set(direction.x,direction.y,direction.z).normalize();
  if(currentDoors?.()?.rayHits(ray.origin,ray.direction,distance).length)return true;
  if(!collision)return false;
  const opaque=hit=>collision.hitEnabled(hit)&&!transparentTriangle(Math.floor(hit.face.a/3));
  const first=collision.bvh.raycastFirst(ray,DoubleSide,0,distance);
  if(!first)return false;
  if(opaque(first))return true;
  return collision.bvh.raycast(ray,DoubleSide,0,distance).some(opaque);
}
export function raycastWorldHit(origin,direction,maxDistance=300){
  const collision=bulletWorld||world;if(!collision)return null;
  return firstContact(collision,origin,direction,maxDistance);
}
function firstContact(collision,origin,direction,maxDistance){
  ray.origin.copy(origin);ray.direction.copy(direction).normalize();
  const hit=collision?.rayIntersect(ray);
  const leaf=currentDoors?.()?.rayHits(ray.origin,ray.direction,Math.min(hit?.distance??Infinity,maxDistance))[0];
  if(leaf)return leaf;
  if(!hit||hit.distance>maxDistance)return null;
  return {distance:hit.distance,triangle:Math.floor(hit.face.a/3),point:hit.point,normal:hit.face.normal};
}
function raycastChannel(collision,origin,direction,maxDistance){
  if(!currentDoors){
    if(!collision)return null;
    ray.origin.copy(origin);ray.direction.copy(direction).normalize();
    const hit=collision.rayIntersect(ray);
    return hit&&hit.distance<=maxDistance?hit.distance:null;
  }
  return firstContact(collision,origin,direction,maxDistance)?.distance??null;
}

/** Sorted physical crossings, retaining source triangle material after BVH reordering. */
export function raycastWorldSurfaces(origin,direction,maxDistance=300) {
  const collision=bulletWorld||world;if(!collision)return [];
  const r=new Ray(new Vector3(origin.x,origin.y,origin.z),new Vector3(direction.x,direction.y,direction.z).normalize());
  const hits=collision.bvh.raycast(r,DoubleSide).filter(h=>h.distance<=maxDistance&&collision.hitEnabled(h)).sort((a,b)=>a.distance-b.distance);
  const result=[];
  for(const h of hits){
    if(result.length&&h.distance-result.at(-1).distance<.002)continue;
    const triangle=Math.floor(h.face.a/3);
    result.push({distance:h.distance,point:{x:h.point.x,y:h.point.y,z:h.point.z},normal:{x:h.face.normal.x,y:h.face.normal.y,z:h.face.normal.z},material:collision.surfaceMaterials?.[triangle]||0,triangle});
    if(result.length===48)break;
  }
  const leaves=currentDoors?.()?.rayHits(r.origin,r.direction,maxDistance);
  return leaves?.length?[...result,...leaves].sort((a,b)=>a.distance-b.distance).slice(0,48):result;
}

export function floorHeight(x,z,fromY=80,maxDistance=200) {
  const d=raycastChannel(world,{x,y:fromY,z},{x:0,y:-1,z:0},maxDistance);
  return d === null ? null : fromY-d;
}

function collide(hull,p,initialHit=hullIntersection(hull)) {
  let grounded=false;
  for (let i=0;i<3;i++) {
    const hit=i===0?initialHit:hullIntersection(hull);
    if (!hit) break;
    if(hit.walkable&&p.vy<=.1){grounded=true;p.vy=0;}
    for(const contact of hit.contacts){
      if(contact.walkable&&p.vy<=.1){
        grounded=true;
        // Projecting a landing's downward speed along a ramp gave players a
        // free horizontal kick. A walkable floor cancels fall speed instead.
        p.vy=0;
      }else{
        const normal=contact.walkable?contact.surface:contact.normal;
        const dot=p.vx*normal.x+p.vy*normal.y+p.vz*normal.z;
        if(dot<0){p.vx-=normal.x*dot;p.vy-=normal.y*dot;p.vz-=normal.z*dot;}
      }
    }
    hull.translate(axis.copy(hit.normal).multiplyScalar(hit.depth+0.0001));
  }
  return grounded;
}

// Sweep the whole hull, including its leading edge, down onto a tread or
// ramp. A centre ray misses support at the edge of the real Dust2 stairs.
function sweepDown(hull,maxDrop){
  // Test the continuous downward sweep before resolving any individual face.
  // Previously a riser pushed the probe sideways before its tread was tested,
  // hiding valid support and permanently blocking even a 12 cm step.
  const floor=world.sweepDown(hull,maxDrop),leaf=currentDoors?.()?.sweepDown(hull,maxDrop);
  const distance=leaf==null?floor:floor===null?leaf:Math.min(floor,leaf);
  return distance===null?null:hull.clone().translate(new Vector3(0,-Math.max(0,distance-.0001),0));
}

// Read-only probe for a neighbouring stance. A centre ray alone places
// the uphill edge of the player's box inside the ramp.
export function supportHeight(x,z,fromY,maxDrop,height=STAND_HEIGHT) {
  if(!world||!Number.isFinite(x+z+fromY+maxDrop)||maxDrop<0)return null;
  const onFloor=sweepDown(hullFor({x,z,y:fromY},height),maxDrop);
  if(!onFloor)return null;
  const y=onFloor.min.y;
  return isHullClear({x,z,y:y+.003},height)?y:null;
}

/** First collision with an outward-facing surface normal for projectile reflection. */
export function raycastWorldContact(origin,direction,maxDistance=300){
  const collision=grenadeWorld||world;if(!collision)return null;
  const hit=firstContact(collision,origin,direction,maxDistance);if(!hit)return null;
  const normal=new Vector3().copy(hit.normal);if(normal.dot(ray.direction)>0)normal.negate();
  return {distance:hit.distance,normal:{x:normal.x,y:normal.y,z:normal.z}};
}
export function raycastGrenadeWorld(origin,direction,maxDistance=300){return raycastChannel(grenadeWorld||world,origin,direction,maxDistance);}

function updateCrouch(p,wanted){
  if(Boolean(wanted)===p.crouch)return;
  const oldHeight=p.crouch?CROUCH_HEIGHT:STAND_HEIGHT,newHeight=wanted?CROUCH_HEIGHT:STAND_HEIGHT;
  const lift=Math.sign(oldHeight-newHeight)*Math.min(Math.abs(oldHeight-newHeight),CROUCH_JUMP_LIFT);
  const y=p.y+(p.grounded||p.ladderId?0:lift);
  const candidate={...p,y,crouch:Boolean(wanted)};
  const test=hullFor(candidate,newHeight);
  // Raising feet in air retracts the legs. Releasing crouch performs the
  // inverse motion only if the full hull fits; it cannot teleport through a
  // ceiling or the box on which the player is about to land.
  if(!wanted){
    test.translate(new Vector3(0,.0002,0));
    const hit=hullIntersection(test);
    if(hit&&hit.contacts.some(c=>c.depth>.0003))return;
  }
  p.y=y;p.crouch=Boolean(wanted);p.height=newHeight;
}

// Positions supplied by the room or the last authoritative client snapshot.
// Feet and heads use the same box convention as static map collision.
function resolveBodies(p,box,before,near) {
  let support=null;
  for(const q of near){
    // The rider follows its support on its own movement step. During the base's
    // stand transition the rider can still be at the previous (crouched) height.
    if(p.id!=null&&q.supportId===p.id&&q.grounded&&q.y>p.y+.75)continue;
    const top=q.y+(q.crouch?CROUCH_HEIGHT:STAND_HEIGHT);
    if(box.max.x<=q.x-PLAYER_RADIUS||box.min.x>=q.x+PLAYER_RADIUS||
       box.max.z<=q.z-PLAYER_RADIUS||box.min.z>=q.z+PLAYER_RADIUS||
       box.max.y<=q.y||box.min.y>top+.001)continue;
    if(p.vy<=.1&&before.min.y>=top-.035){
      box.translate(axis.set(0,top+.0001-box.min.y,0));support=q.id;p.vy=0;continue;
    }
    if(before.max.y<=q.y+.025&&p.vy>0){
      box.translate(axis.set(0,q.y-.0001-box.max.y,0));p.vy=0;continue;
    }
    const dx=(box.min.x+box.max.x)*.5-q.x,dz=(box.min.z+box.max.z)*.5-q.z;
    const px=2*PLAYER_RADIUS-Math.abs(dx),pz=2*PLAYER_RADIUS-Math.abs(dz);
    if(px<=0||pz<=0)continue;
    const xFirst=px<pz||(px===pz&&Math.abs(p.vx)>=Math.abs(p.vz));
    const side=Math.sign(xFirst?dx:dz)||(String(p.id)<String(q.id)?-1:1);
    const delta=side*((xFirst?px:pz)+.0001);
    if(xFirst){box.translate(axis.set(delta,0,0));if(p.vx*side<0)p.vx=0;}
    else{box.translate(axis.set(0,0,delta));if(p.vz*side<0)p.vz=0;}
  }
  return support;
}

export function stepPlayer(p,input={},dt=1/60,bodies=null) {
  if(!world) return p;
  const near=bodies?bodies.filter(q=>q.alive&&q.id!==p.id&&Math.abs(q.x-p.x)<1.15&&Math.abs(q.z-p.z)<1.15&&Math.abs(q.y-p.y)<2.7):[];
  if(p.supportId!=null){
    const base=near.find(q=>q.id===p.supportId);
    if(base&&Math.abs(base.x-p.x)<2*PLAYER_RADIUS&&Math.abs(base.z-p.z)<2*PLAYER_RADIUS){
      const top=base.y+(base.crouch?CROUCH_HEIGHT:STAND_HEIGHT);
      if(p.grounded&&Math.abs(top-p.y)<=STAND_HEIGHT-CROUCH_HEIGHT+.045&&isHullClear({...p,y:top+.0001},p.crouch?CROUCH_HEIGHT:STAND_HEIGHT))p.y=top+.0001;
    }else{p.supportId=null;p.grounded=false;}
  }
  dt=Math.min(.05,Math.max(.001,dt));
  p.vx=Number.isFinite(p.vx)?p.vx:0;p.vy=Number.isFinite(p.vy)?p.vy:0;p.vz=Number.isFinite(p.vz)?p.vz:0;
  p.yaw=Number.isFinite(input.yaw)?input.yaw:p.yaw;
  p.pitch=Math.max(-1.48,Math.min(1.48,Number.isFinite(input.pitch)?input.pitch:p.pitch));
  if(p.objectiveLocked){
    p.vx=p.vy=p.vz=0;p.crouch=true;p.height=CROUCH_HEIGHT;p.jumpBufferRemaining=0;p.lastJump=!!input.jump;
    p.lastJumpId=Math.max(p.lastJumpId||0,input.jumpId||0);return p;
  }
  if(p.vy>.1)p.grounded=false;
  const jumpId=Number.isSafeInteger(input.jumpId)&&input.jumpId>=0?input.jumpId:null;
  const newId=jumpId!==null&&jumpId>(p.lastJumpId||0);
  if(newId)p.lastJumpId=jumpId;
  if(newId||(input.jump&&!p.lastJump))p.jumpBufferRemaining=JUMP_BUFFER_TIME;
  p.lastJump=Boolean(input.jump);
  p.jumpBufferRemaining=Math.max(0,p.jumpBufferRemaining||0);
  let jumped=false;
  const tryJump=()=>{
    if(p.grounded&&p.jumpBufferRemaining>0){p.vy=JUMP_SPEED;p.grounded=false;p.jumpBufferRemaining=0;jumped=true;return true;}
    return false;
  };
  if(!p.ladderId)tryJump();
  // A seated base can raise its rider only where the rider also has headroom.
  const blockedRise=p.crouch&&!input.crouch&&near.some(q=>q.supportId===p.id&&
      !isHullClear({...q,y:p.y+STAND_HEIGHT+.0001},q.crouch?CROUCH_HEIGHT:STAND_HEIGHT));
  updateCrouch(p,blockedRise||input.crouch);
  p.height=p.crouch?CROUCH_HEIGHT:STAND_HEIGHT;
  const forward=Math.max(-1,Math.min(1,Number(input.forward)||0));
  const right=Math.max(-1,Math.min(1,Number(input.right)||0));
  const len=Math.max(1,Math.hypot(forward,right));
  const mx=(-Math.sin(p.yaw)*forward+Math.cos(p.yaw)*right)/len;
  const mz=(-Math.cos(p.yaw)*forward-Math.sin(p.yaw)*right)/len;
  if(stepLadder(p,input,dt,ladders,ladderIO,mx,mz))return p;
  tryJump();
  const speed=(p.crouch?2.15:input.walk?2.7:RUN_SPEED)*(input.speedScale||1);
  if(p.grounded){
    const t=groundResponse(dt);
    p.vx+=(mx*speed-p.vx)*t;p.vz+=(mz*speed-p.vz)*t;
  }else if(sourceAirMovement){
    // Source-style air acceleration adds only the missing velocity projected
    // onto the requested direction. Ducking, releasing W or turning the view
    // must not apply ground friction to an already airborne player's momentum.
    // The cap is a wish-direction cap, not a total-speed cap or a jump boost.
    const magnitude=Math.hypot(mx,mz);
    if(magnitude>0){
      const dx=mx/magnitude,dz=mz/magnitude,wishSpeed=6.0*(input.speedScale||1)*magnitude;
      const add=Math.min(wishSpeed,AIR_WISH_SPEED)-(p.vx*dx+p.vz*dz);
      if(add>0){const amount=Math.min(add,AIR_ACCELERATION*wishSpeed*dt);p.vx+=dx*amount;p.vz+=dz*amount;}
    }
  }else{
    const t=Math.min(1,2.2*dt);
    p.vx+=(mx*speed-p.vx)*t;p.vz+=(mz*speed-p.vz)*t;
  }
  if(p.grounded&&!forward&&!right){const friction=Math.max(0,1-14*dt);p.vx*=friction;p.vz*=friction;}
  const substeps=Math.max(3,Math.ceil(dt*180)),h=dt/substeps;
  const beforeX=p.x,beforeZ=p.z;
  const incomingHorizontalSpeed=Math.hypot(p.vx,p.vz);
  for(let i=0;i<substeps;i++) {
    tryJump();
    const wasGrounded=p.grounded;
    const horizontalSpeed=Math.hypot(p.vx,p.vz);
    p.vy-=GRAVITY*h*.5;
    const c=hullFor(p);
    const before=c.clone();
    motion.set(p.vx,p.vy,p.vz).multiplyScalar(h);
    c.translate(motion);
    const hit=hullIntersection(c);
    // Source stairs have 0.2–0.4 m risers. Try stepping only from grounded movement.
    let ground=false;
    if(hit&&hit.depth*Math.hypot(hit.normal.x,hit.normal.z)>.0001&&wasGrounded&&!jumped&&Math.hypot(motion.x,motion.z)>.001) {
      const stepped=before.clone();
      stepped.translate(new Vector3(motion.x,STEP_HEIGHT,motion.z));
      if(!hullIntersection(stepped)) {
        const support=sweepDown(stepped,STEP_HEIGHT+.06);
        if(support){c.copy(support);p.vy=0;ground=true;}
      }
    }
    // The stair probe above already queried this exact hull. A successful
    // step moves it and needs a fresh query, as do subsequent body pushes.
    ground=collide(c,p,ground?undefined:hit)||ground;
    if(!ground&&wasGrounded&&!jumped&&p.vy<=0){
      const support=sweepDown(c,STEP_HEIGHT);
      if(support){c.copy(support);ground=true;}
    }
    const preBodyX=c.min.x,preBodyY=c.min.y,preBodyZ=c.min.z;
    p.supportId=near.length?resolveBodies(p,c,before,near):null;
    if(c.min.x!==preBodyX||c.min.y!==preBodyY||c.min.z!==preBodyZ)ground=collide(c,p)||ground;
    if(p.supportId!=null)ground=true;
    p.x=(c.min.x+c.max.x)/2;p.y=c.min.y;p.z=(c.min.z+c.max.z)/2;
    p.grounded=ground;
    if(ground){
      p.vy=0;
      // At seams a hull can touch a steep decorative triangle immediately
      // before the supporting floor. Its tiny gravity projection must not add
      // horizontal energy even when those contacts arrive in separate passes.
      const afterSpeed=Math.hypot(p.vx,p.vz);
      if(afterSpeed>horizontalSpeed&&afterSpeed>0){const scale=horizontalSpeed/afterSpeed;p.vx*=scale;p.vz*=scale;}
    }else p.vy-=GRAVITY*h*.5;
    p.jumpBufferRemaining=Math.max(0,p.jumpBufferRemaining-h);
  }
  if(p.grounded){
    const speed=Math.hypot(p.vx,p.vz);
    if(speed>incomingHorizontalSpeed&&speed>0){const scale=incomingHorizontalSpeed/speed;p.vx*=scale;p.vz*=scale;}
  }
  p.stepDistance=(p.stepDistance||0)+Math.hypot(p.x-beforeX,p.z-beforeZ);
  p.outOfWorld=p.y<worldBounds.min.y-12 || p.x<worldBounds.min.x-20 || p.x>worldBounds.max.x+20 || p.z<worldBounds.min.z-20 || p.z>worldBounds.max.z+20;
  return p;
}
