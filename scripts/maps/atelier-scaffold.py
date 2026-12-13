"""Re-fit Vertigo's scaffold screens, supports and adjacent street props.

blender -b -t 1 --factory-startup --python-exit-code 1 -P atelier-scaffold.py \
    -- GEO_ROOT OUTPUT_ROOT TRACES_ROOT VERTIGO_LOCAL_SOURCE_GLTF
The input is the unsealed render from atelier-geometry.py. All material
identification uses the project-local, revision-checked geometry witness.
"""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import runpy
import sys

import bmesh
import bpy
import numpy as np

sys.dont_write_bytecode = True
tools = runpy.run_path(str(Path(__file__).with_name('atelier-desert.py')))
attrs, read, attribute = (tools[k] for k in ('attrs', 'read', 'attribute'))

# The review export splits these bays into three draw calls by location.
PANELS = {7: (2345, 2349), 8: (2346, 2347), 9: (2348,)}
SITE = 'tile_review_base_-1_-1'
STREET = 'tile_review_base_-1_-2'
NORTH = 'tile_review_base_0_-2'
WEST = 'tile_review_base_0_-1'
FRAMES = {SITE: (1581, 1586, 1589, 1596, 1598, 1603),
          WEST: (1585, 1587, 1591, 1593, 1595, 1600)}
# Each entry names only local render groups on the affected street.
PROPS = (
    (STREET, 'steps', 58, (308, 311, 312, 313, 315, 316, 318), .22, (130, 149, 164, 98)),
    (STREET, 'cover', 79, (689,), .14, (170, 111, 42, 100)),
    (NORTH, 'cover', 79, (690, 691), .14, (177, 121, 50, 100)),
    (NORTH, 'generator', 70, (562,), .18, (180, 127, 46, 97)),
    (NORTH, 'wheels', 71, (564,), .10, (46, 52, 57, 255)),
    (NORTH, 'net', 141, (1553,), .6, (202, 91, 38, 100)),
)


def components(points, faces):
    """Find connected geometry even across UV splits."""
    keys = np.unique(points.round(4), axis=0, return_inverse=True)[1].ravel()
    triangles = keys[faces]
    parent = np.arange(len(points))
    while True:
        before = parent.copy()
        root = parent[triangles].min(1)
        for v in triangles.T:
            np.minimum.at(parent, v, root)
        parent = parent[parent]
        if np.array_equal(parent, before):
            break
    group = parent[triangles[:, 0]]
    for key in np.unique(group):
        yield faces[group == key]


def local_source(path, expected):
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError('Source revision mismatch')
    doc = read(path)
    data = np.memmap(path.with_name('map.bin'), dtype='u1', mode='r')

    def fetch(index, material):
        n = doc['nodes'][index]
        p, = doc['meshes'][n['mesh']]['primitives']
        assert p['material'] == material and index in doc['scenes'][0]['nodes']
        transform = np.array(n['matrix']).reshape(4, 4).T
        stream = p['attributes']
        v = attribute(doc, data, stream['POSITION'])
        f = attribute(doc, data, p['indices']).reshape(-1, 3)
        uv = attribute(doc, data, stream['TEXCOORD_0'])
        used, inverse = np.unique(f, return_inverse=True)
        return v[used] @ transform[:3, :3].T + transform[:3, 3], inverse.reshape(-1, 3), uv[used]

    return fetch


def panel_grid(pos, f, uv):
    """Fit a fresh stitched grid to each fabric island in its own UV space.

    The witness has coincident front and back copies. A single double-sided
    layer removes that overlap. Extra grid lines at the edges preserve hems.
    """
    coords = np.array([0, .029, .234, .494, .754, .971, 1.])
    grid = np.stack(np.meshgrid(coords, coords), axis=-1)
    lo = uv[f].min((0, 1))
    hi = uv[f].max((0, 1))
    samples = lo + grid.reshape(-1, 2)*(hi-lo)
    a, b, c = uv[f].transpose(1, 0, 2).astype('f8')
    def cross(x, y):
        return x[..., 0]*y[..., 1] - x[..., 1]*y[..., 0]
    den = cross(b-a, c-a)
    front = den > 1.e-10
    q = samples[:, None, :]-a[front]
    u = cross(q, (c-a)[front])/den[front]
    v = cross((b-a)[front], q)/den[front]
    weights = np.stack((1-u-v, u, v), axis=-1)
    face = weights.min(2).argmax(1)
    blend = weights[np.arange(len(samples)), face]
    assert blend.min() > -1.e-4
    surface = (pos[f[front][face]]*blend[:, :, None]).sum(1)
    bm = bmesh.new()
    try:
        verts = [bm.verts.new(x) for x in surface]
        width = len(grid)
        for i in range(width-1):
            for j in range(width-1):
                k = i*width + j
                bm.faces.new([verts[t] for t in (k, k+1, k+1+width, k+width)])
        bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method='BEAUTY')
        bm.verts.index_update()
        triangles = np.array([[v.index for v in face.verts] for face in bm.faces])
        assert sum(e.is_boundary for e in bm.edges) == 4*(width-1)
        assert all(e.is_boundary or e.is_contiguous for e in bm.edges)
    finally:
        bm.free()
    # Stitched hems and a soft centre crease use the same existing canvas UVs.
    s, t = grid.reshape(-1, 2).T
    shade = np.where(np.minimum.reduce([s, t, 1-s, 1-t]) < .01, .68, 1.)
    shade *= .92 + .08*np.cos((s*4.2+t*.4)*np.pi)
    color = np.empty((len(surface), 4), dtype='u1')
    color[:, :3] = np.rint(shade[:, None]*np.array([228, 158, 55]))
    color[:, 3] = 100
    return surface, triangles, color, samples


def join(parts):
    sizes = np.cumsum([0]+[len(p[0]) for p in parts])
    values = [np.concatenate(z) for z in zip(*parts, strict=True)]
    values[1] = np.vstack([p[1]+base for p, base in zip(parts, sizes[:-1], strict=True)])
    return values


def panels(fetch, material, node, mat, stats):
    pieces = []
    for index in PANELS[material]:
        pos, f, uv = fetch(index, 160)
        for island in components(pos, f):
            pieces.append(panel_grid(pos, island, uv))
    xyz, faces, colors, uv = join(pieces)
    stats['fittedPanels'] += len(pieces)
    stats['panelTriangles'] += len(faces)
    lo = xyz.min(0)
    scale = np.ptp(xyz, axis=0)
    node.update(translation=lo.tolist(), scale=scale.tolist())
    a = np.zeros((len(xyz), 4), dtype='<u2')
    a[:, :3] = np.rint((xyz-lo)/scale*65535)
    uv_lo, uv_scale = uv.min(0), np.ptp(uv, axis=0)
    transform = mat['pbrMetallicRoughness']['baseColorTexture']['extensions']['KHR_texture_transform']
    transform.update(offset=uv_lo.tolist(), scale=uv_scale.tolist())
    mat['extras']['architecturalFinish'] = 1
    packed = np.rint((uv-uv_lo)/uv_scale*65535).astype('<u2')
    return dict(POSITION=a, COLOR_0=colors, TEXCOORD_0=packed), faces.astype('<u2')


def cover_surface(source, rgba):
    """One continuous cap with a rolled edge fitted to a crate's lower hem.

    The witness contains overlapping inner and outer skins with different
    triangulations. Refit the visible envelope instead of collapsing both.
    """
    angles = np.deg2rad(np.arange(-45, 45, .1))
    c, s = np.cos(angles), np.sin(angles)
    x, _, z = source.T
    lengths = np.ptp(x[:, None]*c + z[:, None]*s, axis=0)
    widths = np.ptp(z[:, None]*c - x[:, None]*s, axis=0)
    i = np.argmin(lengths*widths)
    axes = np.array([[c[i], 0, -s[i]], [0, 1, 0], [s[i], 0, c[i]]])
    local = source @ axes
    center = (local.max(0)+local.min(0))*.5
    local -= center
    xz = local[:, [0, 2]]
    y = local[:, 1]
    radius = np.abs(xz).max(1)
    half_width = np.median(radius[y < 0])
    assert 1.23 < half_width < 1.28 and .77 < np.ptp(y) < .83
    n = 10
    extent = np.linspace(-1, 1, n+1)
    grid = np.stack(np.meshgrid(extent, extent), axis=-1).reshape(-1, 2)
    order = np.arange(len(grid)).reshape(n+1, n+1)
    rim = np.r_[order[0, :-1], order[:-1, -1], order[-1, :0:-1], order[:0:-1, 0]]
    side = grid[rim]
    upper = grid*(half_width-.059)
    # Smooth the top softly but retain the rise over the crate corners.
    distances = np.square(upper[:, None]-xz[y > .30]).sum(2)
    influence = 1./(.003+distances)**2
    top = influence @ y[y > .30] / influence.sum(1)
    top = np.clip(top, .335, .396)
    vertical = y < .12
    distances = np.square(half_width*side[:, None]-xz[vertical]).sum(2)
    closest = np.argpartition(distances, 5, axis=1)[:, :5]
    low = y[vertical][closest].min(1)
    low = (low*2+np.roll(low, 1)+np.roll(low, -1))*.25
    outer = np.clip(np.median(radius[vertical][closest], 1), half_width-.01, half_width+.025)
    # Follow the source's rolled shoulder separately from the low hem.
    # Pulling the entire fold inward erases its upper silhouette.
    shoulder = (y > .30) & (y < .35) & (radius > half_width-.016)
    distances = np.square(half_width*side[:, None]-xz[shoulder]).sum(2)
    near = np.argpartition(distances, 4, axis=1)[:, :4]
    crease = radius[shoulder][near].max(1)
    upper_side = np.minimum(top[rim]-.015, np.quantile(y[shoulder][near], .75, axis=1))
    folds = np.column_stack((upper[:, 0], top, upper[:, 1])).tolist()
    tone = np.clip(1.+(top-.36)*2., .92, 1.08).tolist()
    quads = [[cell, cell+n+1, cell+n+2, cell+1] for cell in order[:-1, :-1].ravel()]
    last = rim
    for dist, height, tint in ((crease, upper_side, .95),
                                (outer-.012, .48*low+.52*upper_side, .9),
                                (outer, low+.045, .96), (outer-.002, low, .65)):
        ids = np.arange(len(folds), len(folds)+len(side))
        folds.extend(np.column_stack((side[:, 0]*dist, height, side[:, 1]*dist)))
        tone.extend((tint*(1.+(outer-half_width)*2.5)).tolist())
        quads.extend(np.column_stack((last, np.roll(last, -1), np.roll(ids, -1), ids)).tolist())
        last = ids
    bm = bmesh.new()
    try:
        verts = [bm.verts.new(v) for v in folds]
        for q in quads:
            bm.faces.new([verts[i] for i in q])
        bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method='BEAUTY')
        bm.verts.index_update()
        assert sum(e.is_boundary for e in bm.edges) == 4*n
        assert all(e.is_contiguous or e.is_boundary for e in bm.edges)
        tri = np.array([[v.index for v in face.verts] for face in bm.faces])
    finally:
        bm.free()
    colors = np.tile(np.asarray(rgba, dtype='u1'), (len(folds), 1))
    colors[:, :3] = np.rint(np.asarray(tone)[:, None]*colors[:, :3])
    pos = np.clip((np.asarray(folds)+center) @ axes.T, source.min(0), source.max(0))
    return pos, tri, colors


def simplify(fetch, ids, material, ratio, name):
    """Retopologize locally identified props, retaining their silhouette."""
    pos, faces = join([fetch(i, material)[:2] for i in ids])
    center = pos.mean(0)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata((pos-center).tolist(), [], faces.tolist())
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00025)
    bmesh.ops.dissolve_degenerate(bm, edges=list(bm.edges), dist=.00008)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    try:
        mod = obj.modifiers.new('Consolidate folds', 'DECIMATE')
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        deps = bpy.context.evaluated_depsgraph_get()
        result = obj.evaluated_get(deps).data
        vertices = np.array([tuple(v.co) for v in result.vertices])+center
        triangles = np.array([tuple(t.vertices) for t in result.loop_triangles])
        # Do not let the simplifier extend a prop beyond its original bounds.
        vertices = np.clip(vertices, pos.min(0), pos.max(0))
        return vertices, triangles
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)


def stair_run(fetch, ids, ratio, node):
    """Keep load-bearing edges on the open stair flight.

    Reducing every component by one budget makes treads vanish before
    the smaller brackets. Rebuild the long members separately from the
    fittings, dissolving only near-planar interior seams on them.
    """
    pos, faces, _ = fetch(ids[0], 58)
    structural, small = [], []
    for island in components(pos, faces):
        span = np.ptp(pos[np.unique(island)], axis=0)
        (structural if span.max() >= 1.5 else small).append(island)
    used, inverse = np.unique(np.vstack(structural), return_inverse=True)
    center = pos[used].mean(0)
    mesh = bpy.data.meshes.new('Stair flight')
    mesh.from_pydata((pos[used]-center).tolist(), [], inverse.reshape(-1, 3).tolist())
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)
    try:
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00004)
        bm.normal_update()
        bmesh.ops.dissolve_limit(bm, angle_limit=.002, use_dissolve_boundaries=False,
                                 verts=[], edges=[e for e in bm.edges if e.is_contiguous])
        # A single vertical quantization step is large compared to the cable
        # gauge. Sample long sloping spans midway so endpoint rounding cannot
        # displace an entire handrail into the opening.
        sloped = []
        for e in bm.edges:
            diff = e.verts[0].co - e.verts[1].co
            if abs(diff.y) > .25 and max(abs(diff.x), abs(diff.z)) > .5:
                sloped.append(e)
        step = node['scale'][1]/65535
        origin = node['translation'][1]-center[1]
        for e in sloped:
            a, b = e.verts
            heights = (np.array([a.co.y, b.co.y])-origin)/step
            residual = np.rint(heights)-heights
            if residual[0]*residual[1] > 0:
                # Split at an exactly representable height nearest the
                # midpoint. Keep the new vertex on the original segment.
                ratio_y = (np.rint(heights.mean())-heights[0])/(heights[1]-heights[0])
                bmesh.utils.edge_split(e, a, float(ratio_y))
        bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method='BEAUTY')
        bm.verts.index_update()
        main = (np.array([tuple(v.co) for v in bm.verts])+center,
                np.array([[v.index for v in face.verts] for face in bm.faces]))
    finally:
        bm.free()

    def secondary(index, code):
        if index != ids[0]:
            return fetch(index, code)
        used, inverse = np.unique(np.vstack(small), return_inverse=True)
        return pos[used], inverse.reshape(-1, 3), None

    brackets = simplify(secondary, ids, 58, ratio, 'Step brackets')
    return join([main, brackets])


def beam(pos):
    """Fit a closed slim steel section along the measured beam axis."""
    c = pos.mean(0)
    _, axes = np.linalg.eigh((pos-c).T @ (pos-c))
    local = (pos-c) @ axes
    lo, hi = local.min(0), local.max(0)
    # Use a stable basis on square posts regardless of tessellation density.
    axis = int(np.ptp(pos, axis=0).argmax())
    if abs(axes[axis, -1]) > .999:
        axes = np.eye(3)[:, [(axis+1)%3, (axis+2)%3, axis]]
        local = (pos-c) @ axes
        lo, hi = local.min(0), local.max(0)
    if np.max(hi[:2]-lo[:2]) > .22 or np.min(hi[:2]-lo[:2]) < .009:
        return None
    corners = np.array([[u, v, w] for w in (0, 1) for u, v in ((0,0),(1,0),(1,1),(0,1))])
    box = c + (lo + corners*(hi-lo)) @ axes.T
    quad = np.array([[3,2,1,0],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]])
    indices = np.vstack((quad[:, [0,1,2]], quad[:, [2,3,0]]))
    rgba = np.tile(np.array([107, 127, 144, 98], 'u1'), (8, 1))
    return box, indices, rgba


def structure(fetch, ids, stats):
    sections = []
    for i in ids:
        pos, f, _ = fetch(i, 38)
        for component in components(pos, f):
            points = pos[np.unique(component)]
            if np.ptp(points, axis=0).max() < 2.:
                continue
            section = beam(points)
            if section is not None:
                sections.append(section)
    stats['steelMembers'] += len(sections)
    return join(sections)


def keys(streams):
    parts = [streams['POSITION'][:, :3].astype('u2'), streams['COLOR_0'][:, :3].astype('u2')]
    return np.column_stack(parts).view('V12').ravel()


def rebuild(fetch, node, current, faces, orig, pigment, stats):
    name = node['name']
    before, now = keys(orig), keys(current)
    assert np.isin(now, before).all()
    xyz = current['POSITION'][:, :3]*np.asarray(node['scale'])/65535 + node['translation']
    centers = xyz[faces].mean(1)
    drop = np.zeros(len(faces), dtype=bool)
    parts = []
    for tile, label, material, ids, ratio, rgba in PROPS:
        if tile != name:
            continue
        source = np.vstack([fetch(i, material)[0] for i in ids])
        inside = ((centers >= source.min(0)-.04) & (centers <= source.max(0)+.04)).all(1)
        match = np.isin(now, before[pigment == material])
        remove = inside & match[faces].all(1)
        assert remove.any(), label
        drop |= remove
        if material == 79:
            pos, f, colors = cover_surface(source, rgba)
        else:
            if material == 58:
                pos, f = stair_run(fetch, ids, ratio, node)
            else:
                pos, f = simplify(fetch, ids, material, ratio, label)
            colors = np.tile(np.array(rgba, dtype='u1'), (len(pos), 1))
        parts.append((pos, f, colors))
        stats[label+'Triangles'] += len(f)
    if name in FRAMES:
        stage = np.isin(now, before[pigment == 38])[faces].all(1)
        if name == SITE:
            stage &= (centers[:, 0] < -18.6) & (centers[:, 1] > 295.72)
        drop |= stage
        parts.append(structure(fetch, FRAMES[name], stats))
    stats['fragmentsRemoved'] += int(drop.sum())
    world, replacement, rgba = join(parts)
    encoded = np.rint((world-node['translation'])/node['scale']*65535)
    assert encoded.min() >= 0 and encoded.max() <= 65535
    packed = np.zeros((len(world), 4), dtype='<u2')
    packed[:, :3] = encoded
    # Only new surfaces need a second pass after snapping to tile precision.
    new = dict(POSITION=packed, COLOR_0=rgba)
    new, replacement = tools['compact'](new, replacement)
    replacement = tools['clean'](new, replacement, {'doubleSided': True}, stats)
    combined = {k: np.vstack((current[k], new[k])) for k in current}
    assert len(combined['POSITION']) < 65536
    f = np.vstack((faces[~drop], replacement+len(current['POSITION']))).astype(faces.dtype)
    result, remap = tools['compact'](combined, f)
    for k, a in current.items():
        assert np.array_equal(result[k][remap[:len(faces)-drop.sum()]], a[faces[~drop]])
    return result, remap


def main(args):
    source = args.geo / 'de_vertigo/render'
    dest = args.output / 'de_vertigo/render'
    if source.resolve() == dest.resolve():
        raise ValueError('Output must be separate')
    doc = read(source / 'map.gltf')
    data = (source / 'map.bin').read_bytes()
    rev = doc['extras']['reviewedSource']
    trace = args.traces / 'de_vertigo'
    assert read(trace/'trace-plan.json')['hash'] == rev
    ref = read(trace/'map.gltf')
    buf = (trace/'map.bin').read_bytes()
    nodes = {n['name']: n for n in ref['nodes']}
    pigment = read(trace/'source-pigments.json')
    fetch = local_source(args.raw, rev)
    updates = {}
    stats = Counter()
    codes = Counter()
    for node in doc['nodes']:
        if 'mesh' not in node:
            continue
        name = node['name']
        p, = doc['meshes'][node['mesh']]['primitives']
        current, f = attrs(doc, data, p)
        stats['trianglesBefore'] += len(f)
        code = p['material']
        if code in PANELS:
            assert set(pigment[name[12:]]) == {160}
            current, f = panels(fetch, code, node, doc['materials'][code], stats)
        elif name in (SITE, STREET, NORTH, WEST):
            old = nodes[name]
            assert old['translation'] == node['translation'] and old['scale'] == node['scale']
            pp, = ref['meshes'][old['mesh']]['primitives']
            orig, _ = attrs(ref, buf, pp)
            current, f = rebuild(fetch, node, current, f, orig, np.asarray(pigment[name[12:]]), stats)
        if code in PANELS or name in (SITE, STREET, NORTH, WEST):
            updates.update({index: current[k] for k, index in p['attributes'].items()})
            updates[p['indices']] = f
            a, b, c = current['POSITION'][f, :3].astype('f8').transpose(1,0,2)
            assert np.linalg.norm(np.cross(b-a, c-a), axis=1).min() > 0
        values, count = np.unique(current['COLOR_0'][f[:, 0], 3], return_counts=True)
        codes.update({int(v): int(n) for v, n in zip(values, count) if 90 <= v <= 103})
        stats['trianglesAfter'] += len(f)
    assert stats['fittedPanels'] == 23
    result = tools['pack_rack_streams'](doc, data, updates)
    doc['extras']['outputTriangles'] = stats['trianglesAfter']
    doc['extras']['architecturalFinish']['faces'] = dict(sorted(codes.items()))
    tools['verify'](doc, result)
    stats['binBytesAdded'] = len(result)-len(data)
    dest.mkdir(parents=True, exist_ok=True)
    (dest/'map.bin').write_bytes(result)
    (dest/'map.gltf').write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    (args.output/'de_vertigo-scaffold.json').write_text(json.dumps(stats, indent=2), encoding='utf8')
    print(stats, flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    for k in ('geo', 'output', 'traces', 'raw'):
        ap.add_argument(k, type=Path)
    main(ap.parse_args(sys.argv[sys.argv.index('--')+1:]))
