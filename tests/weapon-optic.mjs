import test from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,PerspectiveCamera,Vector3} from 'three';
import {alignOptic,weaponOptic} from '../client/weapon-optic.js';
import {cs2FovToVertical} from '../shared/cs2-settings.js';

test('an offset, animated optical sight intersects the camera centre under either aspect and camera yaw',()=>{
  for (const aspect of [4/3,16/9]) {
    const camera=new PerspectiveCamera(cs2FovToVertical(45),aspect,.025,10);
    camera.position.set(4,2,-7);camera.rotation.set(.3,.8,-.05);
    const group=new Group(),weapon=new Group(),bone=new Group();
    camera.add(group);group.add(weapon);weapon.add(bone);
    const mat=new MeshBasicMaterial();mat.name='shared_scope_lens';
    const lens=new Mesh(new BoxGeometry(.04,.04,.08),mat);
    lens.position.set(.052,.065,.01);bone.add(lens);
    const optic=weaponOptic(weapon,bone);
    group.position.set(.04,-.07,-.17);weapon.rotation.set(.03,Math.PI-.14,-.012);
    camera.updateWorldMatrix(true,true);
    alignOptic(group,camera,optic,1);
    for(const point of [optic.rear,optic.front]){
      const projected=bone.localToWorld(point.clone()).project(camera);
      assert.ok(Math.abs(projected.x)<1e-7 && Math.abs(projected.y)<1e-7);
      assert.ok(projected.z>-1 && projected.z<1);
    }
    assert.equal(weaponOptic(new Group(),bone),null);
    const socket=group.position.clone();
    alignOptic(group,camera,optic,0);assert.deepEqual(group.position,socket);
    lens.geometry.dispose();mat.dispose();
  }
});
