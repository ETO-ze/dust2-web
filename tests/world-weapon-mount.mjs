import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Object3D,Vector3} from 'three';
import {worldWeaponMount,placeWorldWeapon} from '../client/world-weapon-mount.js';

function joint(parent,name,x,y,z){
  const b=new Object3D();b.name=name;b.position.set(x,y,z);parent.add(b);return b;
}
const aimPoint=({finger,thumb,thumbWeight})=>finger.getWorldPosition(new Vector3()).lerp(thumb.getWorldPosition(new Vector3()),thumbWeight);
const error=b=>aimPoint(b).distanceTo(b.grip.getWorldPosition(new Vector3()));

test('third-person skin origins follow each hand in its animated, rotated world transform',()=>{
  const scene=new Group(),actor=new Group(),gun=new Group(),mesh=new Group();
  scene.add(actor,gun);gun.add(mesh);
  actor.position.set(10,3,-7);actor.rotation.set(.18,1.9,0);
  gun.position.set(10.3,4.9,-8);gun.rotation.set(.13,-.9,0);
  const right=joint(actor,'finger_index_2_R',.14,1.33,-.31);
  joint(actor,'finger_thumb_2_R',.07,1.32,-.27);
  joint(actor,'finger_index_2_L',-.15,1.31,-.33);
  joint(actor,'finger_thumb_2_L',-.09,1.32,-.3);
  joint(mesh,'trigger_r',.04,.26,-.11);
  const left=joint(mesh,'weapon_hand_l',.50,.03,.07);
  joint(left,'trigger_l',-.08,.19,-.16);
  const mount=worldWeaponMount(mesh,actor,'elite');
  const orientation=gun.quaternion.clone();
  for(const dy of [0,-.50,.19]){
    right.position.y+=dy;placeWorldWeapon(gun,mount);
    assert(error(mount.right)<1e-8);assert(error(mount.left)<1e-8);
    assert(orientation.angleTo(gun.quaternion)<1e-7);
  }
});

test('an accessory without a trigger is aligned by its own authored palm socket',()=>{
  const actor=new Group(),gun=new Group(),visual=new Group();new Group().add(actor,gun);gun.add(visual);
  joint(actor,'finger_middle_1_R',.1,1.18,-.20);joint(actor,'finger_thumb_2_R',.04,1.21,-.16);
  joint(visual,'ag1_hand_r',.22,1.07,-.7);
  const mount=worldWeaponMount(visual,actor,'knife');
  placeWorldWeapon(gun,mount);
  assert.equal(mount.left,undefined);assert(error(mount.right)<1e-8);
});
