import {Box3,Object3D,Quaternion,Vector3} from 'three';

const target = new Vector3();
const contact = new Vector3();
const thumb = new Vector3();
const localHand = new Quaternion();
const actorRotation = new Quaternion();
const inverseActorRotation = new Quaternion();

// First-person weapon origins vary by model. Third-person clips already supply
// the weapon's orientation, but the physical trigger needs the posed trigger finger.
function handMount(root, actor, side) {
  const suffix = side.toLowerCase();
  const trigger = root.getObjectByName('trigger_' + suffix) || (side === 'R' && root.getObjectByName('trigger'));
  const fingers = key => actor.getObjectByName('finger_' + key + '_' + side);
  if (trigger && fingers('index_2')) {
    return {grip:trigger, finger:fingers('index_2'), thumb:fingers('thumb_2'), thumbWeight:.08};
  }
  const grip = root.getObjectByName('ag1_hand_' + suffix);
  const finger = fingers('middle_1');
  return grip && finger ? {grip, finger, thumb:fingers('thumb_2'), thumbWeight:.40} : null;
}

export function worldWeaponMount(visual, actor, weaponId) {
  let right = handMount(visual, actor, 'R');
  if (!right && weaponId === 'c4') {
    // The exported case is static. Support the underside between both curled hands.
    const bounds = new Box3().setFromObject(visual, true);
    const grip = new Object3D();
    bounds.getCenter(grip.position);
    grip.position.y = bounds.min.y;
    visual.add(grip);
    const finger = actor.getObjectByName('finger_middle_1_R');
    const thumb = actor.getObjectByName('finger_middle_1_L');
    if (finger && thumb) right = {grip, finger, thumb, thumbWeight:.5};
  }
  const leftPart = visual.getObjectByName('weapon_hand_l');
  const left = leftPart && handMount(leftPart, actor, 'L');
  return {right, left, leftPart};
}

function alignGrip(part, binding) {
  if (!binding) return;
  binding.finger.getWorldPosition(target);
  if (binding.thumb) target.lerp(binding.thumb.getWorldPosition(thumb), binding.thumbWeight);
  binding.grip.getWorldPosition(contact);
  const parent = part.parent;
  parent.worldToLocal(target);
  parent.worldToLocal(contact);
  part.position.add(target.sub(contact));
  part.updateMatrix();
  part.updateWorldMatrix(false, true);
}

export function poseDualPistols(actor) {
  const right = actor.arms.R?.Wrist;
  if (!right || !actor.arms.L?.Wrist) return;
  // The shared pistol animation cups a single gun in both hands. Give the
  // off hand its own mirrored grip before fitting the two independent meshes.
  actor.group.worldToLocal(right.getWorldPosition(target));
  target.x = -Math.max(.16, Math.abs(target.x));
  actor.group.localToWorld(target);
  actor.group.getWorldQuaternion(actorRotation);
  right.getWorldQuaternion(localHand).premultiply(inverseActorRotation.copy(actorRotation).invert());
  localHand.set(localHand.x, -localHand.y, -localHand.z, localHand.w).premultiply(actorRotation);
  actor.solveArm('L', target, localHand);
}

export function placeWorldWeapon(gun, mount) {
  alignGrip(gun, mount.right);
  if (mount.left) alignGrip(mount.leftPart, mount.left);
}
