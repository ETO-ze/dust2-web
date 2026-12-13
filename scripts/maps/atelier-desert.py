"""Rebuild the two local desert render meshes with Blender 5, leaving gameplay alone.

blender -b --factory-startup -t 1 --python-exit-code 1 --python atelier-desert.py --
    BASE_MAPS OUTPUT_ROOT REVIEW_ROOT DUST_RAW_GLTF MIRAGE_RAW_GLTF
The review root contains dust-pass/trace and eight-finishes/traces/de_mirage.
Only map.gltf and map.bin are staged. The caller supplies textures and seals.
"""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

import bmesh
import bpy
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mirage_rack_detail import pack_rack_streams
from site_marking_source import attribute


# Tags are byte-valued shader selectors. Resolve single-source faces by name.
# Mixed traces need detailed spatial samples or a reviewed adjacency rule.
# Preserve existing explicit finishes.
PLASTER = ('de_mirage_mid_ver1_diffuse', 'de_mirage_top_ver1_diffuse',
           'de_mirage_top_ver1_blend', 'hpe_plaster_trim_light')
MIRAGE = {
    **dict.fromkeys(PLASTER, 119),
    **dict.fromkeys(('hpe_plaster_tint_tan', 'plasterwall04', 'residwall04a', 'plaster'), 90),
    'marble_01': 92, 'dutile1': 99, 'de_mirage_tile_ver4_diffuse': 99,
    'de_mirage_base_trim_ver1_diffuse_': 109, 'woodsiding_ext_05': 122,
    'de_mirage_base_ver1_blend': 125, 'brick_ext_04': 91,
    'tile_int_02': 99, 'tilewall009b': 99, 'ladderaluminium': 131,
    'telephone_pole001': 122, 'furniture_wood02': 122,
    'wooddoor019a': 112, 'door02': 112, 'door_a': 112, 'door_c': 112,
    'hpe_plaster_tan_wall': 119, 'hpe_plaster_yellow_wall': 119, 'sitebwall13a': 119,
    'sitebwall08a': 119, 'dusandwlltrim3': 109, 'tile_mall_floor00': 110,
    'doora': 112, 'metaldoor034a': 118, 'stonestep02': 92, 'window_4x8_square': 108,
    'dust_food_crates': 104, 'metalhull003a': 118,
}
DUST = {'hr_dust_blend_sand02_sand03': 24, 'dust_cell_tower_color': 31,
        'dust_ceiling_light_01': 31, 'dust_chainlink_fence_cover_001': 32}


def read(path):
    return json.loads(path.read_bytes())


def rows(doc, data, idx):
    a = doc['accessors'][idx]
    view = doc['bufferViews'][a['bufferView']]
    dt = np.dtype({5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']])
    cols = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    stride = view.get('byteStride', dt.itemsize * cols)
    assert not a.get('byteOffset') and stride * a['count'] == view['byteLength']
    return np.ndarray((a['count'], stride // dt.itemsize), dt, data, view.get('byteOffset', 0))


def attrs(doc, data, p):
    return {k: rows(doc, data, i) for k, i in p['attributes'].items()}, rows(
        doc, data, p['indices']).reshape(-1, 3)


def triangle_keys(points):
    q = points[:, :3].astype('u8')
    return q[:, 0] | q[:, 1] << 16 | q[:, 2] << 32


def material_witness(path, digest):
    """Build a Blender lookup from the local detailed walls, floors and doors."""
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('The detailed material witness must match the map revision')
    doc = read(path)
    data = np.memmap(path.with_name('map.bin'), mode='r', dtype='u1')
    materials = [m['name'] for m in doc['materials']]
    points, faces, owners = [], [], []
    count = 0
    def visit(index, parent):
        nonlocal count
        n = doc['nodes'][index]
        if 'matrix' in n:
            local = np.array(n['matrix']).reshape(4, 4).T
        else:
            assert 'rotation' not in n
            local = np.eye(4)
            local[:3, :3] = np.diag(n.get('scale', [1,1,1]))
            local[:3, 3] = n.get('translation', 0)
        tx = parent @ local
        if 'mesh' in n:
            for p in doc['meshes'][n['mesh']]['primitives']:
                material = materials[p['material']]
                if material not in MIRAGE:
                    continue
                vertices = attribute(doc, data, p['attributes']['POSITION'])
                f = attribute(doc, data, p['indices']).reshape(-1, 3)
                used, remap = np.unique(f, return_inverse=True)
                points.append(vertices[used] @ tx[:3, :3].T + tx[:3, 3])
                faces.append(remap.reshape(-1, 3) + count)
                owners.extend([material] * len(f))
                count += len(used)
        for j in n.get('children', []):
            visit(j, tx)
    for i in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(i, np.eye(4))
    bvh = BVHTree.FromPolygons(np.concatenate(points).tolist(), np.concatenate(faces).tolist(), all_triangles=True)
    weights = np.array([(i+.35, j+.35, 6-i-j+.35) for i in range(7) for j in range(7-i)]) / 7.05

    def sample(tri):
        normal = np.cross(tri[1]-tri[0], tri[2]-tri[0])
        magnitude = np.linalg.norm(normal)
        if magnitude < 1.e-9:
            return None
        direction = Vector(normal / magnitude)
        votes = Counter()
        for pt in weights @ tri:
            _, hit_normal, index, _ = bvh.ray_cast(Vector(pt)+direction*.01, -direction, .02)
            if index is not None and abs(hit_normal.dot(direction)) > .98:
                votes[owners[index]] += 1
        if not votes:
            return None
        best, count = votes.most_common(1)[0]
        if count >= 22:
            return best
        if sum(votes.values()) >= 22 and len({MIRAGE[x] for x in votes}) == 1:
            return best
        return None
    return sample


def split_skirt(raw, rgba, f, selected, node):
    # Reuse the exact elevation of the two previously drawn lower panels.
    lower = raw[f[(rgba[f,3] == 125).all(axis=1)], 1]
    metres = lower / 65535 * node['scale'][1] + node['translation'][1]
    edges = np.unique(lower[abs(metres + 2.934) < .004])
    level, = edges
    added, colors, index = [], [], []
    for i in selected:
        points = raw[f[i]].astype(float)
        tones = rgba[f[i], :3].astype(float)
        for below, tag in ((True, 125), (False, 119)):
            keep = points[:, 1] < level if below else points[:, 1] >= level
            corners = []
            for j in range(3):
                k = (j + 1) % 3
                if keep[j]:
                    corners.append((points[j], tones[j]))
                if keep[j] != keep[k] and level not in (points[j,1], points[k,1]):
                    t = (float(level) - points[j,1]) / (points[k,1] - points[j,1])
                    corners.append((points[j]+t*(points[k]-points[j]), tones[j]+t*(tones[k]-tones[j])))
                elif below and points[j,1] == level:
                    corners.append((points[j], tones[j]))
            assert len(corners) >= 3
            base = len(raw) + len(added)
            for point, rgb in corners:
                added.append(np.rint(point))
                colors.append([*np.rint(rgb), tag])
            for j in range(1, len(corners)-1):
                index.append([base, base+j, base+j+1])
    return (np.vstack((raw, added)).astype(raw.dtype), np.vstack((rgba, colors)).astype(rgba.dtype),
            np.vstack((np.delete(f, selected, axis=0), index)).astype(f.dtype))


class Reference:
    def __init__(self, mid, review, raw, source, mirage_raw):
        self.mirage = mid == 'de_mirage'
        trace = review / ('eight-finishes/traces/de_mirage' if self.mirage else 'dust-pass/trace')
        self.doc = read(trace/'map.gltf')
        self.data = (trace/'map.bin').read_bytes()
        self.ids = read(trace/'source-pigments.json')
        self.nodes = {n['name']: n for n in self.doc['nodes'] if 'mesh' in n}
        if self.mirage:
            materials = read(trace/'materials.json')
            assert read(trace/'trace-plan.json')['hash'] == source
            self.sample = material_witness(mirage_raw, source)
        else:
            assert sha256(raw.read_bytes()).hexdigest() == source
            materials = read(raw)['materials']
        self.materials = [Path(row['name']).stem for row in materials]
        self.lookup = MIRAGE if self.mirage else DUST
        self.stats = Counter()
        self.repaired = Counter()
        self.samples = []

    def correct(self, node, current, f):
        name = node['name']
        uv = current.get('TEXCOORD_0')
        xyz = current['POSITION']
        missing_uv = uv is not None and len(uv) != len(xyz)
        if not missing_uv and not name.startswith('tile_review_base_'):
            return current, f
        orig = self.nodes[name]
        if any(node.get(k) != orig.get(k) for k in ('scale', 'translation')):
            raise ValueError(f'Unexpected transform on {name}')
        part, = self.doc['meshes'][orig['mesh']]['primitives']
        prior, ff = attrs(self.doc, self.data, part)
        original = triangle_keys(prior['POSITION'])
        now = triangle_keys(xyz)
        if missing_uv:
            # Recover exact UVs from the same directed triangle, not from a
            # coincident vertex on a different side of a texture seam.
            assert self.mirage and (current['COLOR_0'][len(uv):, 3] == 137).all()
            original_faces = original[ff]
            new = np.empty((len(xyz), 2), dtype=uv.dtype)
            new[:len(uv)] = uv
            for i in range(len(uv), len(xyz)):
                options = set()
                for tri, corner in zip(*np.where(f == i)):
                    matches = np.flatnonzero((original_faces == now[f[tri]]).all(axis=1))
                    options.update(map(tuple, prior['TEXCOORD_0'][ff[matches, corner]]))
                if len(options) != 1:
                    raise ValueError(f'No unique source UV on {name}, vertex {i}')
                new[i], = options
            current['TEXCOORD_0'] = new
            self.stats['uvStreamsRestored'] += 1
            self.stats['uvVerticesRestored'] += len(xyz) - len(uv)
            return current, f

        assert set(current) == {'POSITION', 'COLOR_0'}
        ids = np.asarray(self.ids[name.removeprefix('tile_review_')])[ff]
        source, clusters = {}, {}
        for triangle, group in zip(np.sort(original[ff], axis=1), ids, strict=True):
            key = tuple(triangle)
            mid = group[0] if group[0] == group[1] == group[2] else -1
            clusters[key] = frozenset(self.materials[j] for j in group)
            source[key] = mid if source.get(key, mid) == mid else -1
        col = current['COLOR_0']
        tags = col[f, 3]
        todo = np.flatnonzero((tags == 255).any(axis=1))
        new_tags = tags[:, 0].copy()
        points = xyz[:, :3] / 65535 * node['scale'] + node['translation']
        trim_split = []
        for i, triangle in zip(todo, np.sort(now[f[todo]], axis=1), strict=True):
            mid = source.get(tuple(triangle), -1)
            material = self.materials[mid] if mid >= 0 else ''
            if self.mirage and mid < 0:
                group = clusters.get(tuple(triangle), set())
                if len(group) < 2 or not group <= self.lookup.keys():
                    continue
                tri = points[f[i]]
                witness = self.sample(tri)
                span = np.ptp(tri, axis=0)
                if group == {'door_a', 'sitebwall08a'}:
                    # The sampled jamb and the broad inset leaf are separated
                    # by a 5cm bevel. Only the latter spans over a metre.
                    witness = 'door_a' if min(span[0], span[1]) > 1. else 'woodsiding_ext_05'
                elif group == {'door_a', 'wooddoor019a'}:
                    witness = 'door_a'
                elif group == {'plaster', 'doora'} and span[1] < .2:
                    witness = 'stonestep02'
                elif group == {'de_mirage_base_ver1_blend', 'sitebwall13a'}:
                    # The two adjacent sides of one corner have the same
                    # horizontal break. The low mesh cut it diagonally.
                    assert -32 < tri[:, 2].mean() < -30 and 7 < tri[:, 0].mean() < 11
                    trim_split.append(i)
                    witness = 'sitebwall13a'
                elif not witness and len({self.lookup[j] for j in group}) == 1:
                    witness = sorted(group)[0]
                elif not witness and group == {'dusandwlltrim3','dutile1'}:
                    witness = 'dutile1'
                elif not witness and group == {'stonestep02', 'window_4x8_square'}:
                    witness = 'stonestep02'
                elif not witness and 'brick_ext_04' in group:
                    witness = 'brick_ext_04'
                elif not witness and 'dusandwlltrim3' in group:
                    witness = next(j for j in group if j != 'dusandwlltrim3')
                elif not witness and group == {'dutile1', 'hpe_plaster_yellow_wall'}:
                    witness = 'hpe_plaster_yellow_wall'
                elif not witness and group == {'de_mirage_mid_ver1_diffuse', 'plasterwall04'}:
                    witness = 'de_mirage_mid_ver1_diffuse'
                elif not witness and group == {'marble_01', 'sitebwall13a'}:
                    witness = 'marble_01' if span[1] < max(span[0], span[2]) else 'sitebwall13a'
                if not witness:
                    continue
                self.stats['crossMaterialRestored'] += 1
                material = witness
            tag = self.lookup.get(material)
            if not tag:
                continue
            a, b, c = points[f[i]]
            normal = np.cross(b-a, c-a)
            vertical = abs(normal[1]) < .25 * max(abs(normal[0]), abs(normal[2]))
            if min(tags[i]) != 255:
                assert (np.isin(tags[i], (tag, 255))).all()
                self.stats['mixedTrianglesRestored'] += 1
            if material == 'brick_ext_04' and vertical:
                tag = 137
            if material == 'dutile1' and abs(normal[1]) > .96 * np.linalg.norm(normal):
                if 3 < a[2] < 39.5 and 31 < -a[0] < 64.5:
                    tag = 110
            new_tags[i] = tag
            self.repaired[material] += 1
            area = np.linalg.norm(normal) / 2
            self.stats['materialAreaM2'] += float(area)
            if area > .5:
                # glTF is quarter-turned into the game's coordinates.
                self.samples.append(dict(material=material, tag=tag, area=float(area),
                    point=(((a+b+c)/3)[[2,1,0]] * [1,1,-1]).tolist(),
                    normal=((normal/(2*area))[[2,1,0]] * [1,1,-1]).tolist()))
        # Split only vertices whose neighbouring faces use different finishes.
        keys = (f.astype('u8') << 8) | new_tags[:, None]
        unique, reverse = np.unique(keys, return_inverse=True)
        indices = unique >> 8
        rgba = col[indices].copy()
        rgba[:, 3] = unique & 255
        assert len(unique) <= 65536
        next_f = reverse.reshape(-1, 3).astype(f.dtype)
        assert np.array_equal(xyz[indices][next_f], xyz[f])
        assert np.array_equal(rgba[next_f, :3], col[f, :3])
        raw = xyz[indices]
        if trim_split:
            raw, rgba, next_f = split_skirt(raw, rgba, next_f, trim_split, node)
            self.stats['reconstructedSkirt'] += len(trim_split)
        return {'POSITION': raw, 'COLOR_0': rgba}, next_f


def compact(current, f):
    """Remove unused indices and weld only byte-identical vertex attributes."""
    packed = np.hstack([a.view('u1') for a in current.values()])
    keys = packed.view(np.dtype(('V', packed.shape[1]))).ravel()
    _, first, inverse = np.unique(keys, return_index=True, return_inverse=True)
    remapped = first[inverse.ravel()[f]]
    used, mapped = np.unique(remapped, return_inverse=True)
    return {k: a[used] for k, a in current.items()}, mapped.reshape(-1, 3).astype(f.dtype)


def clean(current, f, mat, stats):
    pts = current['POSITION'][f, :3].astype('f8')
    n = np.cross(pts[:, 1] - pts[:, 0], pts[:, 2] - pts[:, 0])
    collapsed = (n == 0).all(axis=1)
    # Depth-biased decals can be geometrically flat before the shader runs.
    if mat.get('extras', {}).get('flatSurfaceDepth'):
        collapsed &= (current['COLOR_0'][f, 3] < 251).all(axis=1) | (current['COLOR_0'][f, 3] == 255).all(axis=1)
    stats['zeroAreaRemoved'] += int(collapsed.sum())
    f = f[~collapsed]
    if mat.get('alphaMode') == 'BLEND' or mat.get('extras', {}).get('performanceFence'):
        return f
    if mat.get('doubleSided') and 'NORMAL' not in current:
        keys = np.sort(f, axis=1)
    else:
        keys = np.take_along_axis(f, (f.argmin(axis=1)[:, None] + np.arange(3)) % 3, axis=1)
    _, first = np.unique(keys, axis=0, return_index=True)
    stats['exactCopiesRemoved'] += len(f) - len(first)
    return f[np.sort(first)]


def boundary(f):
    edges = np.stack((f, np.roll(f, -1, axis=1)), axis=-1).reshape(-1, 2)
    keys, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    return keys[counts != 2], counts[counts != 2]


def remesh(current, faces, name, stats, reductions):
    """Rebuild interior fans in Blender. Preserve open edges and UV/normal splits.

    Each replacement uses a convex projected perimeter. An affine fit over
    the old centre and perimeter bounds the error on BOTH triangulations.
    """
    pos = current['POSITION'].astype('f8')
    normals = current['NORMAL'].astype('f8')
    uv = current['TEXCOORD_0'].astype('f8')
    _, inv, count = np.unique(pos, return_inverse=True, return_counts=True, axis=0)
    locked = count[inv.ravel()] != 1
    locked[pos.argmin(axis=0)] = True
    locked[pos.argmax(axis=0)] = True
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(pos.tolist(), [], faces.tolist())
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)
    replacements = []
    keep = np.ones(len(faces), bool)
    if len(bm.faces) != len(faces):
        bm.free()
        return faces
    bm.normal_update()
    for vert in bm.verts:
        i = vert.index
        if locked[i] or not vert.is_manifold or vert.is_boundary or not 3 <= len(vert.link_faces) <= 10:
            continue
        if any(not edge.is_contiguous for edge in vert.link_edges):
            continue
        if any(face.normal.dot(vert.normal) < .992 for face in vert.link_faces):
            continue
        loops = list(vert.link_loops)
        around = {l.link_loop_next.vert.index: l.link_loop_prev.vert.index for l in loops}
        if len(around) != len(loops):
            continue
        ring = [next(iter(around))]
        while len(ring) < len(around):
            ring.append(around[ring[-1]])
        if around[ring[-1]] != ring[0] or len(set(ring)) != len(ring):
            continue
        idx = [i, *ring]
        v = pos[idx] - pos[i]
        normal = np.asarray(vert.normal)
        height = v @ normal
        if np.ptp(height) > .0018:
            continue
        u = v[1] - normal * height[1]
        u /= max(1e-15, np.linalg.norm(u))
        flat = v @ np.stack((u, np.cross(normal, u)), axis=1)
        edge = np.roll(flat[1:], -1, axis=0) - flat[1:]
        other = np.roll(edge, -1, axis=0)
        if np.min(edge[:, 0] * other[:, 1] - edge[:, 1] * other[:, 0]) < 1.e-9:
            continue
        if np.min(edge[:, 1] * flat[1:, 0] - edge[:, 0] * flat[1:, 1]) < 1.e-9:
            continue
        design = np.column_stack((flat, np.ones(len(flat))))
        fields = np.column_stack((height, uv[idx], normals[idx]))
        error = np.abs(design @ np.linalg.lstsq(design, fields, rcond=None)[0] - fields)
        if error[:, 0].max() > .0006 or error[:, 1:3].max() > .00045 or error[:, 3:].max() > .018:
            continue
        result = geometry.tessellate_polygon([[Vector(a) for a in flat[1:]]])
        if len(result) != len(ring) - 2:
            continue
        tri = np.asarray(ring)[result]
        a, b, c = pos[tri].transpose(1,0,2)
        new_normal = np.cross(b-a, c-a)
        if np.all(new_normal @ normal < 0):
            tri = tri[:, ::-1]
            new_normal *= -1
        if np.any(new_normal @ normal <= np.linalg.norm(new_normal, axis=1) * .992):
            continue
        keep[[l.face.index for l in loops]] = False
        replacements.extend(tri)
        locked[idx] = True
        stats['maxDisplacementBoundMm'] = max(stats['maxDisplacementBoundMm'], float(error[:, 0].max()*2000))
        stats['maxUvDeltaBound'] = max(stats['maxUvDeltaBound'], float(error[:, 1:3].max()*2))
        stats['interiorFansRebuilt'] += 1
    bm.free()
    if not replacements:
        return faces
    updated = np.vstack((faces[keep], np.asarray(replacements, dtype=faces.dtype)))
    assert all(np.array_equal(a, b) for a, b in zip(boundary(faces), boundary(updated), strict=True))
    assert np.array_equal(pos[faces].min((0,1)), pos[updated].min((0,1)))
    assert np.array_equal(pos[faces].max((0,1)), pos[updated].max((0,1)))
    reductions[name] += len(faces)-len(updated)
    return updated


def compress_normals(doc, idx, values, stats):
    assert 'KHR_mesh_quantization' in doc['extensionsRequired']
    desc = doc['accessors'][idx]
    assert desc['componentType'] == 5126 and desc['type'] == 'VEC3' and 'min' not in desc
    normals = values.astype('f8')
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    assert np.max(abs(lengths - 1)) < .001
    normals /= lengths
    packed = np.zeros((len(values), 4), dtype='<i2')
    packed[:, :3] = np.rint(normals * 32767)
    back = packed[:, :3].astype('f8')
    back /= np.linalg.norm(back, axis=1, keepdims=True)
    angle = np.rad2deg(np.arccos(np.clip(np.sum(normals * back, axis=1), -1., 1.))).max()
    assert angle < .002
    stats['maxNormalDeltaDegrees'] = max(stats['maxNormalDeltaDegrees'], float(angle))
    stats['bytesSavedNormals'] += values.nbytes - packed.nbytes
    desc.update(componentType=5122, normalized=True)
    doc['bufferViews'][desc['bufferView']]['byteStride'] = 8
    return packed


def verify(doc, data):
    count = 0
    for mesh in doc['meshes']:
        for p in mesh['primitives']:
            index = attribute(doc, data, p['indices']).reshape(-1, 3)
            count += len(index)
            attrs = {k: attribute(doc, data, v) for k, v in p['attributes'].items()}
            assert index.max() < len(attrs['POSITION'])
            assert all(len(a) == len(attrs['POSITION']) and np.isfinite(a).all() for a in attrs.values())
            if 'NORMAL' in attrs:
                assert np.max(np.abs(np.linalg.norm(attrs['NORMAL'], axis=1)-1)) < .00004
            if 'COLOR_0' in attrs:
                tags = attrs['COLOR_0'][index, 3]
                assert not np.ptp(tags, axis=1).any()
    assert count == doc['extras']['outputTriangles']


def stage(args, mid):
    folder = args.base / mid / 'render'
    target = args.output / mid / 'render'
    if folder.resolve() == target.resolve():
        raise ValueError('A separate output folder is required')
    seal = read(folder.parent/'render-manifest.json')
    hashes = {r['path']:r['sha256'] for r in seal['files']}
    for name in ('map.bin', 'map.gltf'):
        assert sha256((folder/name).read_bytes()).hexdigest() == hashes[name]
    doc = read(folder/'map.gltf')
    data = (folder/'map.bin').read_bytes()
    ref = Reference(mid, args.review, args.dust, doc['extras']['reviewedSource'], args.mirage)
    stats = ref.stats
    reductions = Counter()
    edits = {}
    empty = set()
    for node in doc['nodes']:
        if 'mesh' not in node:
            continue
        name = node['name']
        for p in doc['meshes'][node['mesh']]['primitives']:
            assert p.get('mode', 4) == 4 and p['indices'] not in edits
            mat = doc['materials'][p['material']]
            current, f = attrs(doc, data, p)
            stats['trianglesBefore'] += len(f)
            stats['verticesBefore'] += len(current['POSITION'])
            current, f = ref.correct(node, current, f)
            current, f = compact(current, f)
            f = clean(current, f, mat, stats)
            if (set(current) == {'POSITION', 'NORMAL', 'TEXCOORD_0'} and
                    mat.get('alphaMode', 'OPAQUE') == 'OPAQUE' and len(f) > 32):
                f = remesh(current, f, name, stats, reductions)
            if not len(f):
                assert len(doc['meshes'][node['mesh']]['primitives']) == 1
                empty.add(node.pop('mesh'))
                continue
            current, f = compact(current, f)
            if 'NORMAL' in current:
                current['NORMAL'] = compress_normals(doc, p['attributes']['NORMAL'], current['NORMAL'], stats)
            edits.update({idx: current[k] for k, idx in p['attributes'].items()})
            edits[p['indices']] = f
            stats['trianglesAfter'] += len(f)
            stats['verticesAfter'] += len(current['POSITION'])
    if empty:
        # Keep node numbers intact for the dynamic scene registry.
        remap = {i: i-sum(j < i for j in empty) for i in range(len(doc['meshes']))}
        doc['meshes'] = [m for i, m in enumerate(doc['meshes']) if i not in empty]
        for node in doc['nodes']:
            if 'mesh' in node:
                node['mesh'] = remap[node['mesh']]
        stats['emptyBatchesRemoved'] = len(empty)
    out = pack_rack_streams(doc, data, edits)
    doc['extras']['outputTriangles'] = stats['trianglesAfter']
    stats['binBytesSaved'] = len(data) - len(out)
    verify(doc, out)
    target.mkdir(exist_ok=True, parents=True)
    (target/'map.gltf').write_text(json.dumps(doc, separators=(',', ':'), ensure_ascii=False), encoding='utf8')
    (target/'map.bin').write_bytes(out)
    report = dict(map=mid, stats=stats, materials=ref.repaired, trianglesReducedByRemeshing=reductions,
                  witnesses=sorted(ref.samples, key=lambda row: -row['area']))
    (args.output / (mid+'-desert.json')).write_text(json.dumps(report, indent=2), encoding='utf8')
    print(mid, stats, reductions, flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    for field in ('base', 'output', 'review', 'dust', 'mirage'):
        ap.add_argument(field, type=Path)
    args = ap.parse_args(sys.argv[sys.argv.index('--')+1:])
    for name in ('de_mirage', 'de_dust2'):
        stage(args, name)
