"""Restore surveyed static openings and material IDs after local mesh clean-up.

Only uses the project's own scene, movement collision, and traced pigment IDs.
Keeps gameplay meshes, animated objects and transparent/decal surfaces untouched.
"""
from collections import Counter
from pathlib import Path
import argparse
import hashlib
import json
import re

import numpy as np
import shapely as sh

from site_marking_source import attribute, world_coords
from mirage_rack_detail import pack_rack_streams, read_rack_stream
from mirage_hq_prop_import import _add_stream

MAPS = ('de_anubis', 'de_ancient', 'de_inferno')
# Reviewed opaque source primitive groups, keyed by their immutable export.
ALLEY = (3104, 3105, 4010, 4014, 4053, 4055)
COURT = (2103, 2104, 2114, 2132, 2140, 3120, 3122, 3123, 4045, 3096,
         4066, 4068, 2099, 2100, 2064, 2117, 2134, 3119, 2102)
INFERNO_REFERENCES = (632, 677, 1345, 2042, 1599, 3495, *ALLEY, *COURT)



def read(path):
    return json.loads(path.read_bytes())


def mesh_tiles(doc):
    for i in doc['scenes'][doc.get('scene', 0)]['nodes']:
        node = doc['nodes'][i]
        if 'mesh' not in node or not node['name'].startswith('tile_review_base_'):
            continue
        prim, = doc['meshes'][node['mesh']]['primitives']
        mat = doc['materials'][prim['material']]
        if mat.get('alphaMode', 'OPAQUE') == 'OPAQUE' and mat.get('extras', {}).get('architecturalFinish') == 1:
            yield node['name'], node, prim


def classify(mid, row):
    if row['mode'] != 'OPAQUE':
        return 0
    name = Path(row['name']).stem.lower()
    if (mid, name) in {('de_ancient', 'hr_aztec_water_shallow'),
                       ('de_anubis', 'anubis_water_coast'), ('de_anubis', 'anubis_water_canal')}:
        return 94
    if mid == 'de_ancient' and name=='black_simple':
        return 103  # exposed backing behind the carved stone plinth
    if mid == 'de_ancient' and name.startswith('train_shipping_crate_'):
        return 95
    if mid == 'de_ancient' and name.startswith('hr_ancient_'):
        if re.search(r'decotrim_set_|wall_\d+_(?:trims|surface_deco)', name):
            return 103
        if re.search(r'wall_\d+_(?:corners|columns|individual_bricks)', name):
            return 92
    if mid == 'de_inferno' and re.match(r'^(?:inferno|italy)_curbs_', name):
        return 93
    return 0


def retag(mid, doc, data, trace):
    trace = trace / mid
    plan = read(trace / 'trace-plan.json')
    if plan['hash'] != doc['extras']['reviewedSource'] or plan['id'] != mid:
        raise ValueError('Wrong material provenance')
    source = read(trace / 'map.gltf')
    raw = (trace / 'map.bin').read_bytes()
    lookup = {n['name']: n for n in source['nodes']}
    pigments = read(trace / 'source-pigments.json')
    rules = np.array([classify(mid, row) for row in read(trace / 'materials.json')])
    updates, stats = {}, Counter()
    for name, node, prim in mesh_tiles(doc):
        key = name.removeprefix('tile_review_')
        if key not in pigments:
            continue
        original = lookup[name]
        if node['scale'] != original['scale'] or node['translation'] != original['translation']:
            raise ValueError('Unexpected transform ' + name)
        src = source['meshes'][original['mesh']]['primitives'][0]
        codes = rules[np.asarray(pigments[key])]
        if not np.any(codes):
            continue
        def get(doc, blob, p, attr):
            return read_rack_stream(doc, blob, p['attributes'][attr], 4, '<u2' if attr == 'POSITION' else 'u1')
        p0, c0 = [get(source, raw, src, k) for k in ('POSITION', 'COLOR_0')]
        pos, color = [get(doc, data, prim, k) for k in ('POSITION', 'COLOR_0')]
        if not (np.array_equal(p0[:, :3], pos[:, :3]) and np.array_equal(c0[:, :3], color[:, :3])):
            # Reindexed tiles match only if both the quantized position and colour
            # identify a single source class. Never guess by colour alone.
            by_key = {}
            def keys(a, b):
                return (x.tobytes() + y.tobytes() for x, y in zip(a[:, :3], b[:, :3], strict=True))
            for token, code in zip(keys(p0, c0), codes, strict=True):
                by_key[token] = code if by_key.get(token, code) == code else 0
            codes = np.array([by_key.get(token, 0) for token in keys(pos, color)])
        idx = read_rack_stream(doc, data, prim['indices'], 1, '<u2').reshape(-1, 3)
        tags = codes[idx]
        valid = (tags[:, 0] > 0) & (tags == tags[:, :1]).all(1) & (color[idx, 3] == 255).all(1)
        h = pos[idx, 1] / 65535 * node['scale'][1]
        valid &= (tags[:, 0] != 94) | (np.ptp(h, axis=1) < .01)
        if not valid.any():
            continue
        if set(prim['attributes']) != {'COLOR_0', 'POSITION'}:
            raise ValueError('Unexpected UV stream on a provenance tile')
        # Duplicate only shared boundary vertices, never a whole surface.
        ids = np.unique(idx[valid])
        shared = np.intersect1d(ids, idx[~valid].ravel())
        if len(pos) + len(shared) > 65535:
            raise ValueError('Tile index limit')
        mapped = np.arange(len(pos))
        mapped[shared] = np.arange(len(pos), len(pos) + len(shared))
        final = np.vstack((color, color[shared]))
        final[mapped[ids], 3] = codes[ids]
        updates[prim['attributes']['COLOR_0']] = final
        if len(shared):
            moved = idx.copy()
            moved[valid] = mapped[idx[valid]]
            updates[prim['indices']] = moved
            updates[prim['attributes']['POSITION']] = np.vstack((pos, pos[shared]))
        stats.update(tags[valid, 0].tolist())
    return pack_rack_streams(doc, data, updates), dict(stats)


def reference(root, source_sha, nodes):
    folder = next((p for p in root.glob(source_sha[:12] + '-*')
                   if read(p / 'source-manifest.json')['sourceSha256'] == source_sha))
    doc = read(folder / 'raw/map.gltf')
    data = np.memmap(folder / 'raw/map.bin', dtype='u1', mode='r')
    result = {}
    for i in nodes:
        n = doc['nodes'][i]
        if i not in doc['scenes'][doc.get('scene', 0)]['nodes']:
            raise ValueError('Unexpected parent transform')
        mat = np.array(n['matrix']).reshape(4, 4).T
        p, = doc['meshes'][n['mesh']]['primitives']
        if doc['materials'][p['material']].get('alphaMode', 'OPAQUE') != 'OPAQUE':
            raise ValueError('Non-solid reference')
        v = attribute(doc, data, p['attributes']['POSITION'])
        points = world_coords(v @ mat[:3, :3].T + mat[:3, 3])
        result[i] = points[attribute(doc, data, p['indices']).reshape(-1, 3)]
    return result


def collision(base):
    root = base / 'compiled'
    blob = root / 'physics.f32'
    with blob.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != read(base / 'entity-collision-policy.json')['physicsSha256']:
            raise ValueError('Physics revision mismatch')
    tri = np.memmap(blob, dtype='<f4', mode='r').reshape(-1, 3, 3)
    mask = np.fromfile(root / 'physics-mask.u8', dtype='u1')
    return tri[(mask & 3) == 3]


def footprint(triangles, axes):
    projected = triangles[:, :, axes].astype('f8')
    shapes = sh.polygons(projected)
    return sh.union_all(shapes[sh.area(shapes) > 1e-8], grid_size=.00001)


def anubis(doc, data, raw, solid):
    # One missing half of a sandstone panel. Reuse existing corners, colour
    # and draw call. Prove the entire missing half against both source layers.
    _, n, prim = next(row for row in mesh_tiles(doc) if row[0] == 'tile_review_base_2_0')
    p = world_coords(attribute(doc, data, prim['attributes']['POSITION']) * n['scale'] + n['translation'])
    rgba = read_rack_stream(doc, data, prim['attributes']['COLOR_0'], 4, 'u1')
    index = read_rack_stream(doc, data, prim['indices'], 1, '<u2').reshape(-1, 3)
    corners = np.array([[9.9568, -2.8448, -69.4944], [9.9568, -2.8448, -62.5856], [9.9568, -.6096, -62.5856]])
    dist = np.linalg.norm(p[:, None] - corners, axis=2)
    dist[rgba[:, 3] != 92] = np.inf
    ids = dist.argmin(0)
    if np.max(dist.min(0)) > .002:
        raise ValueError('Unknown panel boundaries')
    shape = sh.Polygon(p[ids, 1:])
    def plane(tri):
        sel = np.max(abs(tri[:, :, 0] - 9.9568), axis=1) < .001
        return footprint(tri[sel], [1, 2])
    if shape.intersection(plane(p[index])).area > 1e-4:
        raise ValueError('Panel already covered')
    for layer in (raw[2201], solid):
        if shape.difference(plane(layer)).area > shape.area * .001:
            raise ValueError('Unverified sandstone placement')
    return pack_rack_streams(doc, data, {prim['indices']: np.vstack((index, ids.astype('<u2')))}), 1


def inferno(doc, data, raw, solid):
    points, colors = [], []
    def add(xyz, rgba):
        points.extend(xyz)
        colors.extend([rgba] * 3)
    # At the alley corner a simplified plaster edge stops ten centimetres
    # short of its matching wall. Sew the two actual edges, including the
    # return to the curb. Do not lay a second sheet over the facade.
    walls = []
    for _, n, prim in mesh_tiles(doc):
        p = world_coords(attribute(doc, data, prim['attributes']['POSITION']) * n['scale'] + n['translation'])
        rgba = read_rack_stream(doc, data, prim['attributes']['COLOR_0'], 4, 'u1')
        walls.extend(p[rgba[:, 3] == 90])
    corners = np.asarray([[.406, 2.30, -23.654], [.406, 5.385, -23.756], [.406, 2.593, -23.757], [.609, 2.337, -23.774]])
    d = np.linalg.norm(np.array(walls)[:, None] - corners, axis=2)
    if d.min(0).max() > .003:
        raise ValueError('Unexpected alley corner')
    a, b, c, e = np.array(walls)[d.argmin(0)]
    for layer in (raw[3495], solid):
        wall = layer[np.max(abs(layer[:, :, 2] + 23.75614), axis=1) < .003]
        if not footprint(wall, [0, 1]).buffer(.003).contains(sh.Point(.39174, 3.1862)):
            raise ValueError('Missing plaster confirmation')
    add([a, c, b], (97, 91, 82, 90))
    add([a, e, c], (98, 92, 83, 90))

    # Fit the narrow return to the existing lower trim, upper plaster,
    # and the jamb of the adjacent static facade. Only matching original
    # masonry and collision hits are permitted as support.
    def anchors(name, xyz):
        n = next(v for v in doc['nodes'] if v['name'] == name)
        prim, = doc['meshes'][n['mesh']]['primitives']
        p = world_coords(attribute(doc, data, prim['attributes']['POSITION']) * n['scale'] + n['translation'])
        d = np.linalg.norm(p[:, None] - np.asarray(xyz), axis=2)
        if d.min(0).max() > .002:
            raise ValueError('Masonry edge changed ' + name)
        return p[d.argmin(0)]

    def verify_surface(node, point, axes):
        for layer in (raw[node], solid):
            near = layer[((layer.max(1) >= np.array(point) - .015) &
                          (layer.min(1) <= np.array(point) + .015)).all(1)]
            if not footprint(near, axes).buffer(.006).covers(sh.Point(np.array(point)[axes])):
                raise ValueError('Missing surface support at ' + str(point))

    verify_surface(2042, (24.42, 3.859, -66.656), [0, 2])
    lower, rim, left, right, post, top = anchors('tile_review_base_1_0', [
        [22.555, 3.861, -66.65], [24.943, 3.831, -66.701],
        [22.83, 3.454, -60.808], [22.755, 6.286, -60.827],
        [22.81, 3.454, -60.808], [22.81, 6.293, -60.808]])
    edge, = anchors('tile_review_base_2_0', [[24.943, 3.861, -67.006]])
    wall, = anchors('tile_review_paint_prop-babd4bb2a729761d.webp_0_1_0', [[24.942, 3.861, -66.65]])
    add([lower, wall, rim], (79, 55, 25, 93))
    add([wall, edge, rim], (79, 55, 25, 93))
    verify_surface(1599, (22.7076, 3.951, -60.874), [1, 2])
    add([left, right, post], (48, 35, 24, 95))
    add([right, top, post], (48, 35, 24, 95))

    # Narrow plaster returns where the simplified jamb stops short of the
    # adjacent static trim. Only stitch supplied boundary points.
    verify_surface(632, (22.5136, 4.2375, -60.6138), [1, 2])
    verify_surface(677, (22.5022, 3.59, -62.6997), [1, 2])
    jamb = anchors('tile_review_base_1_0', [
        [22.513, 6.502, -60.604], [22.508, 3.454, -60.623], [22.517, 3.454, -60.604],
        [22.508, 3.454, -62.68], [22.504, 3.454, -62.70], [22.504, 3.847, -62.70],
        [22.555, 6.502, -62.738]])
    for face in ((0, 1, 2), (3, 4, 5), (3, 5, 6)):
        add(jamb[list(face)], (89, 85, 77, 93))

    # Two layers of the concrete sacks lost their connecting side panels.
    # Keep the existing silhouette and use only the surviving corner samples.
    verify_surface(1345, (14.6653, 5.4273, -65.0825), [0, 1])
    bag = anchors('tile_review_base_1_0', [
        [14.415, 5.511, -64.838], [14.843, 5.489, -64.909], [14.923, 5.507, -64.894],
        [14.402, 5.334, -64.788], [14.845, 5.088, -64.914], [14.415, 5.098, -64.830],
        [15.073, 5.301, -64.318], [14.970, 5.101, -64.304]])
    for face in ((0, 1, 3), (1, 2, 3), (3, 2, 4), (5, 3, 4), (2, 6, 4), (4, 6, 7)):
        add(bag[list(face)], (96, 75, 57, 100))

    # As in a real paved street, the recessed mortar bed follows the verified
    # solid flooring. The slight recess keeps it separate from the visible
    # tessellated stones at oblique viewing angles and camera motion.
    for nodes, crop, low, high, level, rgba in [
        (ALLEY, (1.02, -20.78, 5.72, -16.1), 1.7, 2.17, 1.72, (80, 72, 61, 99)),
        (COURT, (17.15, -71.76, 36.5, -60.0), 3.1, 3.85, 3.09, (85, 80, 74, 93)),
    ]:
        clip = sh.box(*crop)
        def region(t):
            pick = t[(t[:, :, 1].min(1) >= low) & (t[:, :, 1].max(1) <= high)]
            pick = pick[(pick[:, :, 0].max(1) > crop[0]) & (pick[:, :, 0].min(1) < crop[2])
                        & (pick[:, :, 2].max(1) > crop[1]) & (pick[:, :, 2].min(1) < crop[3])]
            return footprint(pick, [0, 2]).intersection(clip)
        source = region(np.concatenate([raw[i] for i in nodes]))
        support = region(solid)
        verified = source.intersection(support, grid_size=.0001)
        # Exclude minute disconnected islands and keep the contour inside
        # the original floor even at the coarsened perimeter.
        for patch in sh.get_parts(verified.buffer(-.018, join_style='mitre')):
            if patch.area < .04:
                continue
            panel = patch.simplify(.013, preserve_topology=True)
            if not verified.buffer(.0001).covers(panel):
                panel = patch
            if level > 3:
                # Turn the curb-side mortar up at exposed perimeter
                # edges. These lips stay behind the weathered paving trim.
                xy = list(panel.exterior.coords)
                for (x0, z0), (x1, z1) in zip(xy, xy[1:]):
                    if max(abs(z0+71.),abs(z1+71.)) < .003:
                        cap = 24.45
                        x0, x1 = min(cap, x0), min(cap, x1)
                        h0, h1 = (3.44 - max(0., x - 20.7) * .021 for x in (x0, x1))
                    elif max(abs(x0-20.712),abs(x1-20.712)) < .004:
                        h0 = h1 = 3.34
                    elif max(abs(x0-22.69),abs(x1-22.69)) < .003:
                        h0 = h1 = 3.395
                    else:
                        continue
                    a, b = (x0, level, z0), (x1, level, z1)
                    c, e = (x0, h0, z0), (x1, h1, z1)
                    add([a, b, e], rgba)
                    add([a, e, c], rgba)
            for face in sh.get_parts(sh.constrained_delaunay_triangles(panel)):
                if face.area > 1e-7:
                    add([(x, level, z) for x, z in list(face.exterior.coords)[:3]], rgba)
    mat = next(i for i, m in enumerate(doc['materials']) if m['name'] == 'Source architectural colour'
               and m.get('extras', {}).get('architecturalFinish') and m.get('doubleSided'))
    positions = np.asarray(points, dtype='<f4')[:, [2, 1, 0]] * np.array([-1, 1, 1], dtype='<f4')
    compact, ix = np.unique(np.column_stack((positions, np.array(colors, dtype='u1'))), axis=0, return_inverse=True)
    if len(compact) > 65535 or len(ix) > 6000:
        raise ValueError('Unexpected mortar triangle count')
    data = bytearray(data)
    attrs = {
        'POSITION': _add_stream(doc, data, compact[:, :3].astype('<f4'), 'VEC3', 5126, 34962, bounds=True),
        'COLOR_0': _add_stream(doc, data, compact[:, 3:].astype('u1'), 'VEC4', 5121, 34962, normalized=True),
    }
    indices = _add_stream(doc, data, ix.astype('<u2').ravel(), 'SCALAR', 5123, 34963)
    name = 'atelier-inferno-masonry-returns'
    doc['meshes'].append({'name': name, 'primitives': [dict(attributes=attrs, material=mat, indices=indices)]})
    doc['scenes'][doc.get('scene', 0)]['nodes'].append(len(doc['nodes']))
    doc['nodes'].append({'name': name, 'mesh': len(doc['meshes']) - 1})
    doc['buffers'][0]['byteLength'] = len(data)
    return data, len(ix) // 3


def run(args, mid):
    root = args.source / mid / 'render'
    dest = args.out / mid / 'render'
    if root.resolve() == dest.resolve():
        raise ValueError('Use a separate staging folder')
    doc = read(root / 'map.gltf')
    if 'atelier' in doc['extras']:
        raise ValueError('Run geometry corrections before light and material packing')
    if 'atelierOpenings' in doc['extras']:
        raise ValueError('Already repaired')
    data, stats = retag(mid, doc, (root / 'map.bin').read_bytes(), args.trace)
    added = 0
    if mid != 'de_ancient':
        sha = read(args.base / mid / 'compiled/map.json')['sourceSha256']
        nodes = (2201,) if mid == 'de_anubis' else INFERNO_REFERENCES
        raw = reference(args.library / mid, sha, nodes)
        solid = collision(args.base / mid)
        data, added = (anubis if mid == 'de_anubis' else inferno)(doc, data, raw, solid)
    doc['extras']['outputTriangles'] += added
    nfaces = sum(doc['accessors'][p['indices']]['count'] // 3 for mesh in doc['meshes']
                 for p in mesh['primitives'] if p.get('mode', 4) == 4)
    if nfaces != doc['extras']['outputTriangles'] or len(data) != doc['buffers'][0]['byteLength']:
        raise ValueError('Unexpected output geometry')
    doc['extras']['atelierOpenings'] = dict(facesAdded=added, tagged=stats)
    dest.mkdir(parents=True, exist_ok=True)
    (dest / 'map.bin').write_bytes(data)
    (dest / 'map.gltf').write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    print(mid, added, stats, len(data), flush=True)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ('base', 'source', 'trace', 'library', 'out'):
        cli.add_argument(name, type=Path)
    cli.add_argument('--map', action='append', choices=MAPS)
    opts = cli.parse_args()
    for map_id in opts.map or MAPS:
        run(opts, map_id)
