"""Check staged desert geometry from every audited navigation point in Blender."""
import argparse
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from site_marking_source import attribute, world_coords


def read(path):
    return json.loads(path.read_bytes())


def scene(folder):
    doc = read(folder/'map.gltf')
    data = (folder/'map.bin').read_bytes()
    points, indices = [], []
    count = 0
    for node in doc['nodes']:
        if 'mesh' not in node:
            continue
        assert not any(k in node for k in ('rotation', 'matrix'))
        for p in doc['meshes'][node['mesh']]['primitives']:
            xyz = attribute(doc, data, p['attributes']['POSITION'])
            positions = world_coords(xyz * node.get('scale', 1) + node.get('translation', 0))
            faces = attribute(doc, data, p['indices']).reshape(-1, 3).astype('i4')
            indices.append(faces + count)
            points.append(positions)
            count += len(positions)
    mesh = bpy.data.meshes.new('Surface comparison')
    mesh.vertices.add(count)
    mesh.vertices.foreach_set('co', np.concatenate(points).astype('f4').ravel())
    tris = np.concatenate(indices)
    mesh.loops.add(tris.size)
    mesh.polygons.add(len(tris))
    mesh.loops.foreach_set('vertex_index', tris.ravel())
    mesh.polygons.foreach_set('loop_start', np.arange(0, tris.size, 3, dtype='i4'))
    mesh.update()
    obj = bpy.data.objects.new('Surface comparison', mesh)
    bpy.context.collection.objects.link(obj)
    index = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return index


def patrol(before, after, origins):
    phi = np.arange(64)[:, None] * (np.pi / 32)
    theta = np.deg2rad([-53, -29, -12, 0, 12, 26, 44, 66])
    xyz = np.stack(np.broadcast_arrays(np.cos(phi)*np.cos(theta), np.sin(theta),
                                       np.sin(phi)*np.cos(theta)), axis=-1)
    directions = [Vector(d) for d in xyz.reshape(-1, 3)]
    changes = []
    largest = 0.
    for i, point in enumerate(origins):
        eye = Vector(point)
        for ray in directions:
            d1 = before.ray_cast(eye, ray, 85.)[3]
            d2 = after.ray_cast(eye, ray, 85.)[3]
            if d1 == d2:
                continue
            change = (d2 or 85.) - (d1 or 85.)
            largest = max(largest, abs(change))
            if abs(change) > .01:
                changes.append(dict(index=i, eye=list(eye), ray=list(ray), before=d1, after=d2))
    return dict(points=len(origins), rays=len(origins)*len(directions),
                depthChangesOver1cm=changes, maxDepthDelta=largest)


def cameras(bvh, origins, witnesses):
    selected = {}
    for w in witnesses:
        key = w['material']
        q = np.asarray(w['point'])
        distances = np.linalg.norm(origins-q, axis=1)
        for i in np.argsort(np.abs(distances-3))[:90]:
            eye = origins[i]
            delta = (q-eye) / max(distances[i], .001)
            score = w['area'] * abs(delta @ w['normal']) / (distances[i]+1)
            if distances[i] < 1 or key in selected and score <= selected[key][0]:
                continue
            hit = bvh.ray_cast(Vector(eye), Vector(delta))[3]
            if hit and abs(hit-distances[i]) < .01:
                selected[key] = (score, dict(eye=eye.tolist(), target=q.tolist(),
                                              tag=key, withoutDepth=True, fov=63))
    return [data for _, data in selected.values()]


def audit(args):
    views = {}
    for mid in ('de_mirage', 'de_dust2'):
        before = scene(args.base/mid/'render')
        after = scene(args.output/mid/'render')
        stand = read(args.base/mid/'navigation-audit.json')['standPoints']
        origins = np.array([[e['x'], e['y']+(1.04 if e.get('crouch') else 1.59), e['z']] for e in stand])
        stats = patrol(before, after, origins)
        witnesses = read(args.output/(mid+'-desert.json'))['witnesses']
        views[mid] = cameras(after, origins, witnesses)
        (args.output/(mid+'-desert-depth.json')).write_text(json.dumps(stats, indent=2))
        print(mid, stats['rays'], len(stats['depthChangesOver1cm']), stats['maxDepthDelta'], flush=True)
        del before, after
    (args.output/'desert-cameras.json').write_text(json.dumps(views, indent=2))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('base', type=Path)
    ap.add_argument('output', type=Path)
    audit(ap.parse_args(sys.argv[sys.argv.index('--')+1:]))
