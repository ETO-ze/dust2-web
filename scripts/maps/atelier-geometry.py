"""Rebuild seven reviewed render streams in Blender without changing gameplay data.

blender -b --factory-startup -t 1 --python-exit-code 1 --python atelier-geometry.py \
    -- BASE_MAPS OUTPUT_ROOT EIGHT_FINISHES_TRACES [--map de_anubis]
Writes map.gltf and map.bin only under each map, plus an audit in OUTPUT_ROOT.
The caller stages textures and seals the result.
"""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy
import sys

import bmesh
import bpy
from mathutils import geometry, Vector
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
shared = runpy.run_path(str(HERE / 'atelier-desert.py'))
finishes = runpy.run_path(str(HERE / 'stage-architectural-finishes.py'))
read, attrs, compact = (shared[name] for name in ('read', 'attrs', 'compact'))
MAPS = ('de_anubis', 'de_ancient', 'de_inferno', 'de_cache', 'de_nuke', 'de_train', 'de_vertigo')


class Trace:
    """Resolve shader IDs from original per-vertex pigments, before welding."""

    def __init__(self, path, mid, source):
        plan = read(path / 'trace-plan.json')
        if plan['hash'] != source or plan['id'] != mid:
            raise ValueError('Stale material trace for ' + mid)
        self.doc = read(path / 'map.gltf')
        self.data = (path / 'map.bin').read_bytes()
        self.nodes = {n['name']: n for n in self.doc['nodes'] if 'mesh' in n}
        self.ids = read(path / 'source-pigments.json')
        rules = [(code, re.compile(pattern)) for code, pattern in finishes['RULES'][mid]]
        self.codes = np.asarray([finishes['surface_code'](row, rules)
                                 for row in read(path / 'materials.json')], dtype='u1')
        self.repaired = Counter()
        self.stats = Counter()

    def restore(self, node, current, f, mat):
        name = node['name']
        ref = self.nodes[name]
        assert all(node.get(k) == ref.get(k) for k in ('translation', 'scale', 'rotation', 'matrix'))
        primitive, = self.doc['meshes'][ref['mesh']]['primitives']
        orig, original_f = attrs(self.doc, self.data, primitive)
        rgb = current['COLOR_0']
        assert np.array_equal(orig['POSITION'], current['POSITION'])
        assert np.array_equal(orig['COLOR_0'][:, :3], rgb[:, :3])
        pigment = np.asarray(self.ids[name.removeprefix('tile_review_')], dtype='i4')
        assert len(pigment) == len(rgb) and pigment.min() >= 0 and pigment.max() < len(self.codes)
        trace = self.codes[pigment[f]]
        old = rgb[f, 3]
        mixed = np.ptp(old, axis=1) != 0
        eligible = ((np.ptp(trace, axis=1) == 0) & (trace[:, 0] != 255)
                    & (old == 255).any(1) & ((old == trace) | (old == 255)).all(1))
        assert not (mixed & ~eligible).any(), 'Ambiguous finish on ' + name
        if not eligible.any():
            return current, f
        # Depth repairs may have removed faces, so validate directed indices
        # on the corrected subset rather than relying on the face order.
        assert mat.get('extras', {}).get('architecturalFinish')
        assert original_f.dtype == f.dtype
        key = np.dtype(('V', 3*f.dtype.itemsize))
        assert np.isin(f[eligible].view(key), original_f.view(key)).all()
        tags = np.where(eligible, trace[:, 0], old[:, 0])
        self.stats['mixedRestored'] += int(mixed.sum())
        self.stats['untaggedRestored'] += int((eligible & ~mixed).sum())
        self.repaired.update(tags[eligible].tolist())
        # Duplicate only corners which belong to more than one finish.
        pairs, reverse = np.unique((f.astype('u8') << 8) | tags[:, None], return_inverse=True)
        assert len(pairs) <= np.iinfo(f.dtype).max + 1
        result = {k: a[pairs >> 8] for k, a in current.items()}
        result['COLOR_0'][:, 3] = pairs & 255
        after = reverse.reshape(-1, 3).astype(f.dtype)
        for k, a in result.items():
            width = 3 if k == 'COLOR_0' else a.shape[1]
            assert np.array_equal(a[after, :width], current[k][f, :width])
        assert (result['COLOR_0'][after, 3] == tags[:, None]).all()
        return result, after


def boundary(f):
    """Count all open, misoriented and non-manifold edges, preserving winding."""
    a = f.astype('u8').ravel()
    b = np.roll(f.astype('u8'), -1, axis=1).ravel()
    keys = (np.minimum(a, b) << 32) | np.maximum(a, b)
    ids, inverse, counts = np.unique(keys, return_inverse=True, return_counts=True)
    sign = np.bincount(inverse.ravel(), np.where(a < b, 1, -1))
    keep = (counts != 2) | (sign != 0)
    return ids[keep], counts[keep], sign[keep]


def quality(tri):
    """Twice the area divided by the sum of squared edge lengths."""
    e = np.roll(tri, -1, axis=-2) - tri
    return np.linalg.norm(np.cross(e[..., 0, :], e[..., 1, :]), axis=-1) / np.maximum(
        1.e-25, np.square(e).sum(axis=(-2, -1)))


def planar_fans(name, f, pos, fields, stats):
    """Collapse convex, flat interior fans with affine colour and UVs in Blender."""
    _, inv, counts = np.unique(pos, axis=0, return_inverse=True, return_counts=True)
    locked = (counts[inv.ravel()] != 1) | (np.bincount(f.ravel(), minlength=len(pos)) < 3)
    locked[pos.argmin(axis=0)] = locked[pos.argmax(axis=0)] = True
    if locked.all():
        return f
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(pos.tolist(), [], f.tolist())
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)
    keep = np.ones(len(f), dtype=bool)
    new = []
    try:
        if len(bm.faces) != len(f):
            return f
        bm.normal_update()
        for vert in bm.verts:
            i = vert.index
            if locked[i] or not vert.is_manifold or vert.is_boundary:
                continue
            if not 3 <= len(vert.link_faces) <= 8 or any(not e.is_contiguous for e in vert.link_edges):
                continue
            if any(face.normal.dot(vert.normal) < .99999 for face in vert.link_faces):
                continue
            loops = list(vert.link_loops)
            nxt = {l.link_loop_next.vert.index: l.link_loop_prev.vert.index for l in loops}
            ring = [next(iter(nxt))]
            while len(ring) < len(nxt):
                ring.append(nxt[ring[-1]])
            if len(set(ring)) != len(loops) or nxt[ring[-1]] != ring[0]:
                continue
            idx = [i, *ring]
            patch = pos[idx] - pos[i]
            drop = int(np.abs(vert.normal).argmax())
            q = np.delete(patch, drop, axis=1)
            # Strict convexity with the centre inside every half-plane.
            edge = np.roll(q[1:], -1, axis=0) - q[1:]
            delta = q[None, :, :] - q[1:, None, :]
            side = edge[:, 0, None]*delta[:, :, 1] - edge[:, 1, None]*delta[:, :, 0]
            if not ((side > 1.e-12).sum(1) == len(ring)-1).all() and not (
                    (side < -1.e-12).sum(1) == len(ring)-1).all():
                continue
            # All original and new triangles interpolate the same plane.
            values = np.column_stack((patch[:, drop], fields[idx]))
            design = np.column_stack((q, np.ones(len(q))))
            fit = np.linalg.lstsq(design, values, rcond=None)[0]
            if np.abs(design @ fit - values).max() > 1.e-8:
                continue
            tris = geometry.tessellate_polygon([[Vector(p) for p in q[1:]]])
            if len(tris) != len(ring)-2:
                continue
            repl = np.asarray(ring)[tris]
            normal = np.asarray(vert.normal)
            a, b, c = pos[repl].transpose(1, 0, 2)
            direction = np.cross(b-a, c-a) @ normal
            if (direction < 0).all():
                repl = repl[:, ::-1]
            elif not (direction > 0).all():
                continue
            old = [l.face.index for l in loops]
            if quality(pos[repl]).min() < quality(pos[f[old]]).min() - 1.e-9:
                continue
            keep[old] = False
            new.extend(repl)
            locked[idx] = True
    finally:
        bm.free()
    if not new:
        return f
    out = np.vstack((f[keep], np.asarray(new, dtype=f.dtype)))
    # Reject new diagonals which coincide with a separate shell.
    if not all(np.array_equal(x, y) for x, y in zip(boundary(f), boundary(out), strict=True)):
        stats['fanBatchesKeptOriginal'] += 1
        return f
    stats['interiorFansRebuilt'] += (len(f)-len(out))//2
    return out


def straighten(f, pos, fields, stats):
    """Rotate interior diagonals only when both sides agree at the crossing."""
    bad = quality(pos[f]) < .085
    if not bad.any():
        return f
    directed = np.stack((f, np.roll(f, -1, axis=1), np.roll(f, 1, axis=1)), axis=-1).reshape(-1, 3)
    a, b = directed[:, :2].astype('u8').T
    key = (np.minimum(a, b) << 32) | np.maximum(a, b)
    order = np.argsort(key)
    pair = key[order][1:] == key[order][:-1]
    idx = np.flatnonzero(pair & ~np.r_[False, pair[:-1]] & ~np.r_[pair[1:], False])
    i, j = order[idx], order[idx+1]
    valid = (bad[i//3] | bad[j//3]) & (a[i] == b[j])
    i, j = i[valid], j[valid]
    if not len(i):
        return f
    x, y, u = directed[i].T
    v = directed[j, 2]
    # A proper crossing guarantees a convex quad. Linear interpolation
    # changes only at the intersection of the two diagonals.
    xy, uv, xu = pos[y]-pos[x], pos[v]-pos[u], pos[u]-pos[x]
    cross = np.cross(xy, uv)
    denom = np.maximum(1.e-35, (cross*cross).sum(1))
    s = ((np.cross(xu, uv)*cross).sum(1)/denom)[:, None]
    t = ((np.cross(xu, xy)*cross).sum(1)/denom)[:, None]
    ok = ((s > 1.e-7) & (s < 1-1.e-7) & (t > 1.e-7) & (t < 1-1.e-7)).ravel()
    ok &= np.abs(s*xy - t*uv - xu).max(1) < 1.e-9
    ok &= np.abs(fields[x]+s*(fields[y]-fields[x])-fields[u]-t*(fields[v]-fields[u])).max(1) < 1.e-8
    replacement = (np.minimum(u, v).astype('u8') << 32) | np.maximum(u, v)
    ok &= ~np.isin(replacement, key)
    i, j = i//3, j//3
    first = np.column_stack((u, x, v))
    second = np.column_stack((v, y, u))
    before = np.minimum(quality(pos[f[i]]), quality(pos[f[j]]))
    after = np.minimum(quality(pos[first]), quality(pos[second]))
    ok &= (after > before*1.25) & (after > before+.002)
    locked = np.zeros(len(f), bool)
    added = set()
    for k in np.argsort(before):
        if not ok[k] or locked[i[k]] or locked[j[k]] or replacement[k] in added:
            continue
        f[i[k]] = first[k]
        f[j[k]] = second[k]
        locked[i[k]] = locked[j[k]] = True
        added.add(replacement[k])
    stats['sliverPairsRetriangulated'] += len(added)
    return f


def optimize(node, current, f, stats):
    # Local metres avoid translation noise and compensate nonuniform tile scale.
    pos = current['POSITION'][:, :3].astype('f8') * np.asarray(node['scale']) / 65535
    fields = current['COLOR_0'].astype('f8')
    if 'TEXCOORD_0' in current:
        fields = np.column_stack((fields, current['TEXCOORD_0']))
    if np.isin(fields[:, 3], (251, 252, 253, 254)).any():
        return f
    perimeter = boundary(f)
    out = planar_fans(node['name'], f, pos, fields, stats)
    out = straighten(out, pos, fields, stats)
    assert all(np.array_equal(x, y) for x, y in zip(perimeter, boundary(out), strict=True))
    assert np.array_equal(pos[f].min((0, 1)), pos[out].min((0, 1)))
    assert np.array_equal(pos[f].max((0, 1)), pos[out].max((0, 1)))
    stats['boundariesVerified'] += 1
    return out


def stage(args, mid):
    folder = args.base / mid / 'render'
    target = args.output / mid / 'render'
    if folder.resolve() == target.resolve():
        raise ValueError('A separate output folder is required')
    seal = read(folder.parent/'render-manifest.json')
    hashes = {row['path']: row['sha256'] for row in seal['files']}
    for name in ('map.gltf', 'map.bin'):
        assert sha256((folder/name).read_bytes()).hexdigest() == hashes[name]
    doc = read(folder/'map.gltf')
    data = (folder/'map.bin').read_bytes()
    trace = Trace(args.traces/mid, mid, doc['extras']['reviewedSource'])
    stats = trace.stats
    updates = {}
    totals = Counter()
    for node in doc['nodes']:
        if 'mesh' not in node:
            continue
        for p in doc['meshes'][node['mesh']]['primitives']:
            assert p.get('mode', 4) == 4 and p['indices'] not in updates
            mat = doc['materials'][p['material']]
            current, f = attrs(doc, data, p)
            stats['verticesBefore'] += len(current['POSITION'])
            stats['trianglesBefore'] += len(f)
            if node['name'].startswith('tile_review_'):
                opaque = mat.get('alphaMode', 'OPAQUE') == 'OPAQUE'
                if opaque:
                    current, f = trace.restore(node, current, f, mat)
                current, f = compact(current, f)
                f = shared['clean'](current, f, mat, stats)
                assert len(f)
                if opaque and len(f) > 8:
                    f = optimize(node, current, f, stats)
                current, f = compact(current, f)
                updates.update({index: current[k] for k, index in p['attributes'].items()})
                updates[p['indices']] = f
            else:
                stats['untouchedBatches'] += 1
            stats['verticesAfter'] += len(current['POSITION'])
            stats['trianglesAfter'] += len(f)
            values, counts = np.unique(current['COLOR_0'][f[:, 0], 3], return_counts=True)
            totals.update({int(v): int(n) for v, n in zip(values, counts) if 90 <= v <= 103})
    result = shared['pack_rack_streams'](doc, data, updates)
    doc['extras']['outputTriangles'] = stats['trianglesAfter']
    doc['extras']['architecturalFinish']['faces'] = dict(sorted(totals.items()))
    stats['binBytesSaved'] = len(data)-len(result)
    shared['verify'](doc, result)
    assert doc['nodes'] == read(folder/'map.gltf')['nodes']
    assert stats['trianglesBefore'] - stats['trianglesAfter'] == (
        stats['zeroAreaRemoved'] + stats['exactCopiesRemoved'] + 2*stats['interiorFansRebuilt'])
    target.mkdir(exist_ok=True, parents=True)
    (target/'map.bin').write_bytes(result)
    (target/'map.gltf').write_text(json.dumps(doc, separators=(',', ':'), ensure_ascii=False), encoding='utf8')
    report = dict(map=mid, stats=stats, restoredByTag=trace.repaired,
                  output={name: sha256((target/name).read_bytes()).hexdigest() for name in hashes
                          if name in ('map.gltf', 'map.bin')})
    (args.output / (mid+'-geometry.json')).write_text(json.dumps(report, indent=2), encoding='utf8')
    print(mid, stats, flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    for field in ('base', 'output', 'traces'):
        ap.add_argument(field, type=Path)
    ap.add_argument('--map', choices=MAPS, action='append')
    args = ap.parse_args(sys.argv[sys.argv.index('--')+1:])
    for mid in args.map or MAPS:
        stage(args, mid)
