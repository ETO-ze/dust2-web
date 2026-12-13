import {Box3, MathUtils, Quaternion, Vector3} from 'three';

const localPoint = new Vector3(), near = new Vector3(), far = new Vector3();
const cameraForward = new Vector3(0,0,-1), correction = new Quaternion(), identity = new Quaternion();

// A skin may move the lens relative to the shared viewmodel origin. Find its
// actual optical axis in the imported weapon basis (+Z forwards) once per skin.
export function weaponOptic(weapon, bone) {
  weapon.updateWorldMatrix(true,true);
  const bounds = new Box3();
  weapon.traverse(mesh=>{
    if (!mesh.isMesh) return;
    const materials = [].concat(mesh.material);
    const lens = materials.findIndex(m=>m.name.startsWith('shared_scope_lens'));
    if (lens<0) return;
    const g = mesh.geometry, indices=g.index;
    const groups = materials.length>1 ? g.groups.filter(group=>group.materialIndex===lens) :
      [{start:0,count:indices?.count ?? g.attributes.position.count}];
    for(const {start,count} of groups) for(let i=start;i<start+count;i++) {
      mesh.getVertexPosition(indices ? indices.getX(i) : i,localPoint);
      weapon.worldToLocal(mesh.localToWorld(localPoint));
      bounds.expandByPoint(localPoint);
    }
  });
  if (bounds.isEmpty()) return null;
  const rear = bounds.getCenter(new Vector3());
  const radius = Math.max(bounds.max.x-rear.x,bounds.max.y-rear.y);
  rear.z=bounds.min.z;
  const front=rear.clone();front.z+=Math.max(.04,bounds.max.z-rear.z);
  bone.worldToLocal(weapon.localToWorld(rear));
  bone.worldToLocal(weapon.localToWorld(front));
  return {bone,rear,front,radius};
}

// Align the optical centre with the gameplay camera ray. Hip placement and the
// HUD's red dot can now use different projection matrices without parallax.
export function alignOptic(group,camera,optic,blend) {
  if (!optic || blend<.001) return;
  camera.worldToLocal(optic.bone.localToWorld(near.copy(optic.rear)));
  camera.worldToLocal(optic.bone.localToWorld(far.copy(optic.front)));
  correction.setFromUnitVectors(far.sub(near).normalize(),cameraForward);
  group.quaternion.copy(identity).slerp(correction,blend);
  near.sub(group.position).applyQuaternion(group.quaternion).add(group.position);
  const distance=MathUtils.clamp(optic.radius/(Math.tan(camera.fov*Math.PI/360)*.34),.095,.28);
  group.position.x-=near.x*blend;
  group.position.y-=near.y*blend;
  group.position.z+=(-distance-near.z)*blend;
  group.updateWorldMatrix(true,true);
}
