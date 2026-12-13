import {BufferAttribute, BufferGeometry, Vector3} from 'three';
import {MeshBVH} from 'three-mesh-bvh';

function buildTree(xyz, indices) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(xyz, 3));
  // The BVH builder reorders faces. Never hand it the caller's index buffer.
  geometry.setIndex(new BufferAttribute(indices.slice(), 1));
  return new MeshBVH(geometry, {targetLeafSize: 6, verbose: false});
}

// Sample removed vertices and triangle centroids in both directions. This
// measures sampled surface distance, not a continuous Hausdorff bound.
// With optional locks, collect all outliers to pin on a subsequent attempt.
export function checkSurface(input, index, output, limit, locks = null) {
  if (!index.length || !output.length || index.length % 3 || output.length % 3 ||
      input.length % 3 || !(limit >= 0)) return Infinity;
  const used = new Uint8Array(input.length / 3);
  for (const i of index) {
    if (i >= used.length) return Infinity;
    used[i] = 1;
  }
  for (const i of output) {
    if (i >= used.length) return Infinity;
    used[i] = 2;
  }
  const after = buildTree(input, output);
  const before = buildTree(input, index);
  const point = new Vector3(), temp = new Vector3();
  const hit = {point: new Vector3()};
  let worst = 0;
  function probe(tree, faces, i) {
    const distance = tree.closestPointToPoint(point, hit)?.distance ?? Infinity;
    worst = Number.isFinite(distance) ? Math.max(worst, distance) : Infinity;
    if (distance <= limit) return true;
    if (!locks) return false;
    if (faces) {
      for (let k = i; k < i + 3; k++) locks[faces[k]] = 1;
    } else locks[i] = 1;
    return true;
  }
  for (let i = 0; i < used.length; i++) {
    if (used[i] !== 1) continue;
    point.fromArray(input, i * 3);
    if (!probe(after, null, i)) return worst;
  }
  for (const [faces, tree] of [[index, after], [output, before]]) {
    for (let i = 0; i < faces.length; i += 3) {
      point.fromArray(input, 3 * faces[i])
        .add(temp.fromArray(input, 3 * faces[i + 1]))
        .add(temp.fromArray(input, 3 * faces[i + 2])).multiplyScalar(1 / 3);
      if (!probe(tree, faces, i)) return worst;
    }
  }
  return worst;
}
