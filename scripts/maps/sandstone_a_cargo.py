"""Replace only the three reviewed A cargo stacks in the render-only bake."""
import numpy as np


# Footprints follow the existing timber bases in XZ, not the loose folds of
# the damaged tarps. The middle crate is turned; keep its aisle-facing edge.
# Its near corner stops just short of the first crate, instead of cutting into it.
_STACKS = (
    (2.3877, 4.2665, ((25.5544, -63.3983), (25.5544, -61.7731),
                     (27.1779, -61.7731), (27.1779, -63.3983))),
    (2.4383, 3.8740, ((25.9422, -65.3541), (25.5632, -63.7755),
                     (27.1436, -63.4000), (27.5226, -64.9747))),
    (2.4330, 4.3122, ((30.2248, -64.5907), (30.2248, -62.9672),
                     (31.8500, -62.9672), (31.8500, -64.5907))),
)


def _cargo_panels():
    points, colors, faces = [], [], []
    for bottom, top, corners in _STACKS:
        ring = [(x, h, z) for h in (bottom, top) for x, z in corners]
        for i in range(6):
            if i < 4:
                j = (i + 1) % 4
                panel, tag = (i, j, j+4, i+4), 51
            elif i == 4:
                panel, tag = (5, 6, 7, 4), 52
            else:
                panel, tag = (0, 3, 2, 1), 54
            start = len(points)
            points.extend(ring[v] for v in panel)
            colors.extend((u, v, 180, tag) for u, v in ((0,0), (255,0), (255,255), (0,255)))
            faces.extend(((start, start+1, start+2), (start, start+2, start+3)))
    return np.asarray(points), np.asarray(colors, dtype='u1'), np.asarray(faces)


def bake_a_cargo(doc, data):
    """Return net saved triangles. A changed or already fitted batch is skipped."""
    owners = [node for node in doc['nodes']
              if node.get('name', '').removeprefix('tile_review_') == 'base_1_0']
    if len(owners) != 1:
        return 0
    node, = owners
    primitive, = doc['meshes'][node['mesh']]['primitives']
    attrs = primitive['attributes']
    if set(attrs) != {'POSITION', 'COLOR_0'}:
        return 0

    def stream(index, dtype, width):
        a = doc['accessors'][index]
        view = doc['bufferViews'][a['bufferView']]
        stride = width * np.dtype(dtype).itemsize
        assert view.get('byteStride', stride) == stride and not a.get('byteOffset')
        assert not view.get('buffer', 0) and view['byteLength'] == stride*a['count']
        assert sum(t['bufferView'] == a['bufferView'] for t in doc['accessors']) == 1
        return np.frombuffer(data, dtype=dtype, count=width*a['count'],
                             offset=view.get('byteOffset', 0)).reshape(-1, width)

    pk, ck, ik = attrs['POSITION'], attrs['COLOR_0'], primitive['indices']
    pos, color, ix = stream(pk, '<u2', 4), stream(ck, 'u1', 4), stream(ik, '<u2', 1).reshape(-1, 3)
    scale, origin = np.asarray(node['scale']), np.asarray(node['translation'])
    world = (pos[:, :3]/65535*scale + origin)[:, [2,1,0]] * (1,1,-1)
    inside = ((world > [25.50, 2.37, -65.42]) & (world < [31.90, 4.34, -61.70])).all(axis=1)
    timber = (inside & (color[:, 3] == 2))[ix].all(axis=1)
    tarp = (inside & (color[:, 3] == 32))[ix].all(axis=1)
    if (int(timber.sum()), int(tarp.sum())) != (287, 33):
        return 0
    remove = timber | tarp
    # Only take slots exclusive to these removed faces. Unrelated boxes,
    # detail props, navigation, physics and all other material tags survive.
    still_used = ix[~remove]
    free = np.setdiff1d(ix[remove], still_used)
    points, colors, faces = _cargo_panels()
    quant = np.rint((points[:, [2,1,0]] * (-1,1,1) - origin) / scale * 65535)
    if len(free) < len(points) or quant.min() < 0 or quant.max() > 65535:
        return 0
    slots = free[:len(points)]
    fitted = np.vstack((still_used, slots[faces]))
    pos[slots, :3] = quant
    color[slots] = colors
    ix[:len(fitted)] = fitted
    ix[len(fitted):] = 0
    acc = doc['accessors'][ik]
    acc['count'] = fitted.size
    doc['bufferViews'][acc['bufferView']]['byteLength'] = fitted.size * 2
    pos_acc = doc['accessors'][pk]
    pos_acc['min'] = pos[:, :3].min(axis=0).tolist()
    pos_acc['max'] = pos[:, :3].max(axis=0).tolist()
    return len(ix) - len(fitted)


def bake_outer_cargo(doc, data):
    """Consolidate a market-side rack and a separate covered stack near the car."""
    wood = 'paint_prop-0fb938d12a3b1548.webp_0_1_-2'
    rack = 'paint_prop-f421b4424993294a.webp_0_1_-2'
    ties = 'paint_prop-b93ed2783dc315e7.webp_0_1_-2'
    base = 'base_1_-2'
    expected = {wood: 69, rack: 253, ties: 90, base: 26}
    staged = {}
    def read(key, width, dtype):
        a = doc['accessors'][key]
        v = doc['bufferViews'][a['bufferView']]
        stride = width * np.dtype(dtype).itemsize
        assert not a.get('byteOffset') and v.get('byteStride', stride) == stride
        assert sum(x.get('bufferView') == a['bufferView'] for x in doc['accessors']) == 1
        return np.frombuffer(data,dtype=dtype,offset=v.get('byteOffset',0),
                             count=width*a['count']).reshape(-1,width)
    for n in doc['nodes']:
        key = n.get('name','').removeprefix('tile_review_')
        if key not in expected:
            continue
        p, = doc['meshes'][n['mesh']]['primitives']
        pk, ik = p['attributes']['POSITION'], p['indices']
        pos, ix = read(pk,4,'<u2'), read(ik,1,'<u2').reshape(-1,3)
        origin, scale = np.asarray(n['translation']), np.asarray(n['scale'])
        xyz = (pos[:,:3]/65535*scale+origin)[:,[2,1,0]] * (1,1,-1)
        def inside(lo, hi):
            return ((xyz>lo) & (xyz<hi)).all(axis=1)[ix].all(axis=1)
        frame = inside((-47.43,-.01,-47.38),(-45.25,3.34,-45.47))
        if key == base:
            color = read(p['attributes']['COLOR_0'],4,'u1')
            zinc = frame & (color[ix,3]==31).all(axis=1)
            brick = frame & (color[ix,3]==34).all(axis=1)
            canvas = inside((-47.23,1.42,-61.59),(-44.63,2.62,-59.01)) & (color[ix,3]==32).all(axis=1)
            if (zinc.sum(), brick.sum(), canvas.sum()) != (12,37,14):
                return 0
            frame = zinc | canvas
            owner = (pos, color, xyz, origin, scale, np.unique(ix[brick]), pk)
        if frame.sum() != expected[key]:
            return 0
        staged[key] = ik, ix, ix[~frame]
    if staged.keys() != expected.keys():
        return 0
    pos, color, xyz, origin, scale, brick_slots, pk = owner
    points, colors, faces = [], [], []
    def panel(corners, tag):
        i = len(points)
        points.extend(corners)
        colors.extend((u,v,180,tag) for u,v in ((0,0),(255,0),(255,255),(0,255)))
        faces.extend(((i,i+1,i+2),(i,i+2,i+3)))
    # The rack keeps its irregular brick crown. One uninterrupted facing per
    # side replaces the mutually intersecting slats, brackets and sheet metal.
    for x0,x1,z0,z1,lo,hi,side,top in (
        (-47.375,-45.308,-47.306,-45.515,.142,2.819,55,54),
        (-47.221,-44.585,-61.557,-58.961,1.545,2.606,52,52)):
        ring = [(x,h,z) for h in (lo,hi) for x,z in ((x0,z0),(x0,z1),(x1,z1),(x1,z0))]
        for i in range(4):
            j = (i+1)%4
            panel([ring[t] for t in (i,j,j+4,i+4)],53 if side==55 and i%2 else side)
        panel([ring[t] for t in (5,6,7,4)],top)
        panel([ring[t] for t in (0,3,2,1)],top)
    ik, ix, retained = staged[base]
    slots = np.setdiff1d(np.arange(len(pos)), retained)[:len(points)]
    q = np.rint((np.asarray(points)[:,[2,1,0]]*(-1,1,1)-origin)/scale*65535)
    if len(slots) != len(points) or q.min()<0 or q.max()>65535:
        return 0
    # Recess only the buried ends of the bricks, keeping the crown unchanged.
    buried = brick_slots[xyz[brick_slots,1] < 2.82]
    xyz[buried,0] = np.clip(xyz[buried,0],-47.355,-45.328)
    pos[buried,:3] = np.rint((xyz[buried][:,[2,1,0]]*(-1,1,1)-origin)/scale*65535)
    color[brick_slots,3] = 58
    pos[slots,:3], color[slots] = q, colors
    staged[base] = ik, ix, np.vstack((retained,slots[np.asarray(faces)]))
    doc['accessors'][pk].update(min=pos[:,:3].min(0).tolist(), max=pos[:,:3].max(0).tolist())
    for ik, ix, kept in staged.values():
        ix[:len(kept)] = kept
        ix[len(kept):] = 0
        a = doc['accessors'][ik]
        a['count'] = kept.size
        doc['bufferViews'][a['bufferView']]['byteLength'] = kept.size*2
    return sum(len(ix)-len(kept) for _,ix,kept in staged.values())
