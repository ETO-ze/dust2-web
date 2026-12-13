"""Blender post-pass for three measured openings on the reviewed Mirage render.

Run after atelier-desert.py. Inputs: atelier output, independent output root,
the detailed Mirage glTF, and the base map root with navigation audits. Pass --rooms last to include
B-side interior, threshold and fabric repairs. atelier-desert-audit.py creates
the camera list used here.
"""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import runpy
import sys

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

here = Path(__file__).resolve().parent
desert = runpy.run_path(str(here / 'atelier-desert.py'))
audit = runpy.run_path(str(here / 'atelier-desert-audit.py'))
from site_marking_source import attribute, world_coords
from mirage_rack_detail import pack_rack_streams


class Region:
    """Attach new loops to the original tile's exact quantized vertices."""
    def __init__(self, doc, data, suffix):
        self.node, = [n for n in doc['nodes'] if n['name'] == 'tile_review_base_' + suffix]
        self.part, = doc['meshes'][self.node['mesh']]['primitives']
        attrs, self.tris = desert['attrs'](doc, data, self.part)
        self.pos = attrs['POSITION']
        self.color = attrs['COLOR_0']
        self.xyz = world_coords(self.pos[:, :3] / 65535 * self.node['scale'] + self.node['translation'])
        self.add = []
        self.deleted = set()
        self.vertices = []
        self.pigment = []

    def at(self, face, corner):
        return self.xyz[self.tris[face, corner]].copy()

    def vertex(self, p, finish):
        local = np.array([-p[2], p[1], p[0]])
        word = np.rint((local - self.node['translation']) / self.node['scale'] * 65535)
        assert np.all((0 <= word) & (word <= 65535))
        match = np.where(self.color[:, 3] == (109 if finish == 116 else finish))[0]
        near = match[np.argmin(np.linalg.norm(self.xyz[match] - p, axis=1))]
        self.vertices.append([*word, 0])
        tone = self.color[near].copy()
        if finish == 116:
            tone[:3] = np.clip(tone[:3] * [1.22, 1.05, .91], 0, 255)
            tone[3] = 116
        self.pigment.append(tone)
        return len(self.pos) + len(self.vertices) - 1

    def face(self, finish, *corners):
        ids = [self.vertex(p, finish) for p in corners]
        for j in range(1, len(ids) - 1):
            self.add.append((ids[0], ids[j], ids[j + 1]))

    def stitch(self, finish, *anchors):
        """Share the boundary vertices and their baked colours, even at a UV seam."""
        ids = [self.tris[i, k] for i, k in anchors]
        assert np.all(self.color[ids, 3] == finish)
        for j in range(1, len(ids) - 1):
            self.add.append((ids[0], ids[j], ids[j + 1]))

    def pack(self, edits, stats):
        f = np.delete(self.tris, sorted(self.deleted), axis=0)
        c = {'POSITION': self.pos, 'COLOR_0': self.color}
        if self.add:
            c['POSITION'] = np.vstack((self.pos, self.vertices)).astype(self.pos.dtype)
            c['COLOR_0'] = np.vstack((self.color, self.pigment)).astype(self.color.dtype)
            f = np.vstack((f, self.add)).astype(self.tris.dtype)
        c, f = desert['compact'](c, f)
        assert len(f) == len(desert['clean'](c, f, {'doubleSided': True}, Counter()))
        for key, a in c.items():
            edits[self.part['attributes'][key]] = a
        edits[self.part['indices']] = f
        stats['removed'] += len(self.deleted)
        stats['added'] += len(self.add)
        stats['verticesDelta'] += len(c['POSITION']) - len(self.pos)


def clerestory(r):
    p = r.at
    # The old corrective strips floated above the 50.8 mm chamfers. Use
    # the edges of the two beams themselves. Restore the third, absent strip.
    r.deleted.update(range(4035, 4039))
    r.face(109, p(2300, 2), p(2401, 0), p(2402, 2), p(2300, 0))
    r.face(109, p(2299, 1), p(2299, 0), p(2297, 2), p(2298, 2))
    low = p(2293, 0)
    low[1] = p(2293, 1)[1]
    r.face(109, p(2296, 2), p(2293, 1), low, p(2295, 0))
    r.face(119, p(2293, 0), low, p(2293, 1))
    # Close both thin slits between the bevelled casing and plaster, keeping
    # the arched opening and the metalwork inside it entirely clear.
    r.face(119, p(1683, 1), p(1365, 1), p(1365, 0))
    r.face(119, p(1680, 2), p(1377, 0), p(1377, 2))
    r.deleted.add(1365)
    r.face(119, p(1365, 0), p(1365, 1), p(525, 0), p(1365, 2))
    r.face(119, p(1682, 1), p(2293, 2), p(1682, 2))
    r.deleted.add(1679)
    r.face(119, p(1679, 0), p(1679, 1), low, p(1679, 2))
    # Small inset on opposite end of beam. Undo the 5 cm skew at the
    # jamb by connecting the four walls to the same corner.
    for k in np.flatnonzero(np.linalg.norm(r.xyz-p(1663, 2), axis=1) < .0001):
        r.pos[k] = r.pos[r.tris[1383, 1]]
    r.face(119, p(1384, 2), p(1670, 1), p(1384, 0))
    r.deleted.add(1661)
    r.face(119, p(1661, 1), p(1661, 2), p(2296, 2), p(1661, 0))


def balcony(r):
    p = r.at
    # Replace the collapsed arch with one continuous reveal spanning
    # corresponding front and back points of the surviving arched wall.
    r.deleted.update(range(774, 798))
    edge = [(579, 2), (1994, 1), (1994, 2), (1994, 0), (1993, 0),
            (1991, 0), (1990, 0), (1989, 1), (1982, 0), (1981, 0),
            (1980, 0), (1977, 0), (1977, 1), (1977, 2), (579, 1)]
    a = np.array([p(*e) for e in edge])
    b = a.copy()
    b[:, 0] = p(1983, 0)[0]
    for pt in b[1:-1]:
        assert np.linalg.norm(r.xyz - pt, axis=1).min() < .0001
    # Restore the narrower internal profile of the arch behind the outside
    # face. These are samples of its half section, kept in game metres.
    side = np.array([[a[0, 1], 44.9386], [2.825, 44.9648], [3.0439, 45.1903],
                     [3.4145, 45.0729], [3.7904, 45.109], [4.2553, 45.3849],
                     [4.5577, 45.8849], [4.7793, 46.5328]])
    reflected = side[-2::-1].copy()
    reflected[:, 1] = 2*side[-1, 1] - reflected[:, 1]
    left = np.column_stack((np.full(len(a), 27.648), np.vstack((side, reflected))))
    right = left.copy()
    right[:, 0] = 28.4353
    for u, v in ((a, left), (left, right), (right, b)):
        for j in range(len(a)-1):
            r.face(125, u[j], v[j], v[j+1], u[j+1])
    # This triangle was lost between two adjacent facade strips.
    r.face(119, p(2174, 0), p(2174, 2), p(2252, 0))
    r.face(119, p(2183, 1), p(2336, 2), p(2183, 2))
    # Return the square pier beside the window to two flush perpendicular
    # strips rather than two twisted faces spanning a diagonal.
    r.deleted.update([382, 383])
    corner = p(382, 0)
    corner[2] = p(382, 1)[2]
    r.face(109, p(382, 0), p(1898, 2), p(382, 1), corner)
    r.face(109, corner, p(382, 1), p(1900, 1), p(1899, 1))
    r.face(109, p(382, 1), p(1898, 2), p(576, 1))
    r.face(109, p(1900, 1), p(382, 1), p(2166, 2))
    r.face(109, p(382, 1), p(576, 2), p(2166, 2))
    r.deleted.update([380, 381])
    other = p(380, 2)
    other[1] = corner[1]
    # Both plinths need a wedge from the bottom corner to the trim.
    r.face(109, other, p(380, 0), p(1897, 1))
    r.face(109, other, p(1439, 2), p(380, 0))
    r.face(109, corner, p(382, 2), p(382, 0))
    r.face(109, corner, p(1899, 1), p(382, 2))
    r.face(109, other, p(380, 2), p(1897, 2), p(1897, 1))
    r.face(109, other, p(1439, 2), p(1439, 1), p(380, 2))
    r.face(109, p(380, 2), p(575, 2), p(1897, 2))
    r.face(109, p(380, 2), p(1439, 1), p(574, 1))
    r.face(109, p(1439, 1), p(1439, 0), p(574, 1))


def jambs(r, neighbor):
    # A wall split across two tiles lost one half of both door returns.
    # Use the exact outer/inner edges, with a 25.4 mm return projecting
    # diagonally from both edges as measured on the high-detail jamb.
    p = r.at
    # At the far arris the next tile's grid steps differ by 0.38 mm.
    # Continue both planes one quantization step for a closed intersection.
    corner = p(486, 0)[[0, 2]]
    for k in np.flatnonzero(np.linalg.norm(r.xyz[:, [0, 2]] - corner, axis=1) < .0001):
        r.pos[k, 0] += 1
        r.pos[k, 2] -= 1
    r.deleted.add(2105)
    neighbor.deleted.add(2815)
    for a, b in ((p(487, 2), p(957, 2)), (p(956, 0), p(483, 0))):
        path = np.array([a, a+[.0254, 0., -.0254], b+[.0254, 0., -.0254], b])
        sill = path.copy()
        sill[:, 1] = p(956, 1)[1]
        for i in range(3):
            r.face(90, path[i], path[i+1], sill[i+1], sill[i])


def interior_seams(palace, door, awning, doc, data, edits, stats):
    # At the shutter, the top and bottom of the skirting drifted 50 mm
    # off the plaster. Straighten the corner on the existing tile grid.
    d = door.at
    for face, corner in ((992, 0), (993, 2)):
        matches = np.all(door.xyz == d(face, corner), axis=1)
        door.pos[matches, 2] = door.pos[door.tris[1277, 2], 2]

    # All three neighbouring streams have different quantization units.
    # Extend the hidden butt ends one grid step to meet the wooden jambs.
    for face, corner, axis, step in ((1279, 2, 2, 1), (992, 1, 0, -1)):
        match = np.all(door.xyz[:, [0, 2]] == d(face, corner)[[0, 2]], axis=1)
        door.pos[match, axis] = door.pos[match, axis].astype(int) + step
    for k in (1, 2):
        match = np.all(awning.xyz == awning.at(2821, k), axis=1)
        awning.pos[match, 1] -= 1

    def primitive(name):
        node, = [n for n in doc['nodes'] if n['name'] == name]
        return node, doc['meshes'][node['mesh']]['primitives'][0]

    def remove(part, attrs, indices, redundant):
        compacted, faces = desert['compact'](attrs, np.delete(indices, redundant, axis=0))
        for key, stream in compacted.items():
            edits[part['attributes'][key]] = stream
        edits[part['indices']] = faces
        stats['removed'] += len(redundant)
        stats['verticesDelta'] += len(compacted['POSITION']) - len(attrs['POSITION'])

    # Use the decoded frame edge for the floating-point shutter. A remnant
    # from the previous repair collapses to a line once the edge is straight.
    frame, trim = primitive('tile_review_paint_prop-6920a5266098689e.webp_0_0_0')
    xyz = attribute(doc, data, trim['attributes']['POSITION']) * frame['scale'] + frame['translation']
    edge = xyz[attribute(doc, data, trim['indices']).reshape(-1, 3)[61, 2]]
    _, shutter = primitive('mirage-restored-facade-openings')
    attrs, faces = desert['attrs'](doc, data, shutter)
    pos = attrs['POSITION']
    left = np.linalg.norm(pos[:, [0, 2]] - edge[[0, 2]], axis=1) < .0002
    assert left[faces[34]].all()
    pos[left, 2] = edge[2]
    remove(shutter, attrs, faces, [34])

    # Rejoin the landing in the original tile. Remove five independently
    # rounded filler triangles before using the exact perimeter vertices.
    _, fillers = primitive('mirage-palace-photo-seams')
    attrs, faces = desert['attrs'](doc, data, fillers)
    assert np.all(attrs['COLOR_0'][faces[8:13], 3] == 110)
    remove(fillers, attrs, faces, list(range(8, 13)))
    p = palace.at
    palace.stitch(110, (965, 2), (972, 1), (969, 2))
    palace.stitch(110, (969, 2), (972, 1), (972, 0))

    # Snap the soffit between the lintel and the actual ceiling edge.
    palace.deleted.update([4031, 4032])
    palace.face(109, p(612, 2), p(612, 1), p(1902, 2), p(1902, 1))
    # The end of the seat needs the same 4-inch tiled base as its front.
    # Its old diagonal bottom edge left an opening right down to the floor.
    palace.deleted.update([1225, 1226])
    palace.face(119, p(1225, 0), p(1225, 1), p(4070, 2), p(1226, 2))
    palace.face(109, p(1226, 2), p(4070, 2), p(1225, 2), p(976, 2))

    # Continue the window-wall skirting around the inside corner. The
    # plaster formerly ran all the way to the floor on one triangle.
    # Several vertices at the exact same position belong to a brighter
    # adjacent wall. Join the existing colours on this side explicitly.
    palace.deleted.update([602, 2216, 4088])
    palace.stitch(109, (4087, 2), (602, 1), (4087, 0))
    palace.stitch(109, (4087, 2), (4087, 1), (4081, 2))
    palace.stitch(119, (4083, 2), (4088, 2), (2217, 1), (2217, 0))
    palace.stitch(119, (4088, 0), (2217, 1), (4088, 2))


def rooms(r, room, canopy):
    # The B-side interior is split by a 2-inch unmeshed strip from ceiling to
    # floor. Anchor the plaster to the corner of the transverse wall.
    q = room.at
    room.face(119, q(1982, 1), q(1923, 0), q(1923, 2), q(1982, 2))

    p = r.at
    # The door reveal has a 4-inch vertical trim and the far wall has a
    # 16-inch skirting course. Split the material exactly at both boundaries.
    r.deleted.update([677, 678, 2391, 2392])
    trim = p(677, 1)
    trim[1] = p(677, 0)[1]
    inner = trim.copy()
    inner[2] -= .1016
    above = inner.copy()
    above[1] = p(677, 2)[1]
    r.face(109, p(677, 0), p(677, 1), trim)
    r.face(109, inner, trim, p(677, 2), above)
    r.face(119, p(2391, 1), p(677, 0), inner, above)
    far = p(678, 0)
    far[1] = p(678, 2)[1]
    r.face(109, p(678, 0), far, p(678, 2))
    r.face(119, far, p(678, 1), p(678, 2))
    # The front threshold shares the same tile field as both approaches.
    # Keep the underlying triangulation, including its 0.4 mm slope.
    for i in (1069, 1070, 1071):
        r.deleted.add(i)
        r.face(110, *(p(i, k) for k in range(3)))

    # The canopy was once a cloud of disconnected stone-coloured fragments.
    # Recut as a drape spanning the existing rafters. Its attachment points
    # and changing span follow the measured overhang, not a rectangle
    # bridging the whole street. The rolled front edge has an inset seam.
    curtain = range(1305, 1564)
    assert (canopy.color[canopy.tris[list(curtain)], 3] == 109).all()
    canopy.deleted.update(curtain)
    # (x, outside edge z, top y, edge y) for the recut textile.
    control = np.array([
        [-18.47, -11.50, 2.37, 2.14], [-17.53, -12.77, 2.40, 1.48],
        [-16., -12.77, 2.56, 1.49], [-14.64, -12.72, 2.59, 1.46],
        [-13.72, -12.70, 2.72, 1.49], [-12.10, -12.70, 2.77, 1.50],
        [-10.65, -12.70, 2.58, 1.50], [-9.70, -12.70, 2.46, 1.49],
        [-8.39, -12.70, 2.44, 1.50], [-7.40, -11.18, 2.27, 2.3]])
    grid = []
    for i, x in enumerate(np.sort(np.r_[control[:, 0], (control[1:, 0]+control[:-1, 0])/2])):
        edge, top, low = [np.interp(x, control[:, 0], col) for col in control.T[1:]]
        sag = (i%2) * .078
        row = []
        wrap = .55 * np.exp(-((x+10.64)/1.68)**4)
        for t in (0, .20, .53, .81, 1):
            z = -8.541 + (edge+8.541)*t
            y = (1-t)*top + t*low + (.07-sag)*np.sin(np.pi*t)
            row.append([x, y+wrap*t, z])
        row.append([x, low+wrap-.075-sag*.67, edge-.016])
        grid.append(np.asarray(row))
    for a, b in zip(grid, grid[1:]):
        for j in range(len(a)-1):
            canopy.face(116, a[j], b[j], b[j+1], a[j+1])


def corridor_arch(r):
    # The paired plaster facades survived but the simplified reveal has
    # a diagonal hole on each leg and missing segments above the spring.
    # Rebuild the two jambs and the arch using their actual perimeter loops.
    # Extend the room-side edge to the adjacent tile's grid (+0.40 mm
    # in depth and +0.32 mm at the far side), including the threshold.
    r.deleted.update(range(16, 37))
    front = np.abs(r.xyz[:, 2]-r.at(49, 1)[2]) < .00001
    far = np.abs(r.xyz[:, 0]-r.at(53, 2)[0]) < .00001
    r.pos[front, 0] -= 6
    r.pos[front & far, 2] += 4
    r.xyz = world_coords(r.pos[:, :3] / 65535 * r.node['scale'] + r.node['translation'])
    back = [(49, 0), (0, 2), (0, 1), (0, 0), (2, 0), (3, 2), (4, 2),
            (5, 2), (7, 2), (8, 2), (9, 2), (11, 2), (12, 2), (10, 2), (52, 2)]
    face = [(49, 1), (37, 2), (37, 0), (37, 1), (38, 2), (40, 2), (41, 2),
            (42, 2), (44, 2), (45, 2), (46, 2), (48, 1), (48, 2), (48, 0), (53, 2)]
    a, d = [np.array([r.at(*e) for e in profile]) for profile in (back, face)]
    # Recover the single missing corner on the front, mirrored from back.
    d[11:13, :2] = a[11:13, :2]
    r.deleted.add(48)
    r.face(119, d[13], d[10], d[11], d[12])
    # Preserve the stone lip, ~32 mm inward along both feet tapering
    # into the narrower chamfer above. Use matched loops across the span.
    b = a.copy()
    b[:, 2] += .010
    b[:, 0] += np.array([.032, .032, .016, .015, 0, 0, 0, 0, 0, 0, 0, -.015, -.016, -.032, -.032])
    crown = np.array([[32.5106, -.8832], [32.7864, -.4183], [32.9993, -.2438]])
    b[4:7, :2] = crown
    b[7, 1] = .0782
    b[8:11, :2] = crown[::-1] * [-1, 1] + [2*b[7, 0], 0]
    c = b.copy()
    c[:, 2] = d[:, 2]-.010
    for u, v in ((a, b), (b, c), (c, d)):
        for i in range(len(u)-1):
            r.face(125, u[i], v[i], v[i+1], u[i+1])


def stage(folder, root, extra=False):
    assert folder.resolve() != root.resolve()
    src = folder / 'de_mirage/render'
    buf = (src / 'map.bin').read_bytes()
    doc = (src / 'map.gltf').read_bytes()
    # The face anchors are valid only for the reviewed post-optimization mesh.
    assert sha256(doc).hexdigest() == '09e36140097d975b0d09c97f740d2a200df5aed5874e37547c1748032c8eaeac'
    assert sha256(buf).hexdigest() == '0423e93da1fb9636dd600931f8439ce46134ac1396b9b04d706cd108b4bda081'
    doc = json.loads(doc)
    data = bytearray(buf)
    palace, door, neighbor = [Region(doc, data, s) for s in ('-2_0', '0_0', '-1_0')]
    clerestory(palace)
    balcony(palace)
    jambs(door, neighbor)
    edits, stats = {}, Counter()
    regions = [palace, door, neighbor]
    if extra:
        room = Region(doc, data, '-1_-2')
        awning = Region(doc, data, '0_-1')
        interior_seams(palace, door, awning, doc, data, edits, stats)
        rooms(palace, room, awning)
        arch = Region(doc, data, '-2_1')
        corridor_arch(arch)
        regions.extend([room, awning, arch])
    for region in regions:
        region.pack(edits, stats)
    new = pack_rack_streams(doc, data, edits)
    stats['bytesDelta'] = len(new)-len(buf)
    doc['extras']['outputTriangles'] += stats['added']-stats['removed']
    desert['verify'](doc, new)
    dest = root / 'de_mirage/render'
    dest.mkdir(parents=True, exist_ok=True)
    (dest / 'map.bin').write_bytes(new)
    (dest / 'map.gltf').write_text(json.dumps(doc, separators=(',', ':'), ensure_ascii=False), encoding='utf8')
    print(stats)
    return stats


def source_geometry(source, expected):
    """Only inspect structural surfaces, not cutouts or decorative geometry."""
    if sha256(source.read_bytes()).hexdigest() != expected:
        raise ValueError('The Mirage material reference is from a different revision')
    doc = json.loads(source.read_bytes())
    data = np.memmap(source.with_name('map.bin'), mode='r', dtype='u1')
    triangles = []
    names = {'dusandwlltrim3', 'sitebwall13a', 'hpe_plaster_tan_wall', 'dust_arch_small',
             'dutile1', 'de_mirage_base_ver1_blend', 'de_mirage_top_ver1_diffuse',
             'de_mirage_mid_ver1_diffuse'}

    def visit(i, parent):
        node = doc['nodes'][i]
        assert 'rotation' not in node
        m = np.array(node.get('matrix', np.eye(4).flat)).reshape(4, 4).T
        if 'translation' in node:
            m[:3, 3] = node['translation']
        if 'scale' in node:
            m[:3, :3] = np.diag(node['scale'])
        tx = parent @ m
        if 'mesh' in node:
            for part in doc['meshes'][node['mesh']]['primitives']:
                if doc['materials'][part['material']]['name'] not in names:
                    continue
                xyz = attribute(doc, data, part['attributes']['POSITION'])
                ix = attribute(doc, data, part['indices']).reshape(-1, 3)
                triangles.append(world_coords(xyz @ tx[:3, :3].T + tx[:3, 3])[ix])
        for child in node.get('children', []):
            visit(child, tx)
    for i in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(i, np.eye(4))
    vertices = np.concatenate(triangles).reshape(-1, 3)
    return BVHTree.FromPolygons(vertices.tolist(), np.arange(len(vertices)).reshape(-1, 3).tolist(),
                                all_triangles=True)


def check_interiors(bvh):
    """Enclosed feedback views must have a surface at every pixel centre.

    An ordinary origin sweep cannot reliably hit a sub-millimetre crack.
    Also bound depth at the end of the seat, where a missing face exposes
    distant geometry rather than the sky.
    """
    poses = json.loads((here / 'atelier-feedback-cameras.json').read_bytes())['de_mirage']
    bounds = {'7350039f': (584, 339, 9.4, 9.7), '8a84a0c8': (212, 556, 4.5, 4.9)}
    width, height = 1280, 720
    report = {}
    for pose in poses:
        tag = pose['tag']
        eye = Vector(pose['eye'])
        front = (Vector(pose['target']) - eye).normalized()
        right = front.cross(Vector((0, 1, 0))).normalized()
        up = right.cross(front)
        k = np.tan(np.deg2rad(pose['fov'] / 2))
        # Generate one scanline at a time so the check does not hold
        # full-resolution position buffers in the build process.
        dx = (np.arange(width) + .5) * (2 / width) - 1
        across = np.array(front) + dx[:, None] * (k * pose['aspect']) * np.array(right)
        missed = 0
        depth = None
        for y in range(height):
            row = across + np.array(up) * (k * (1 - (2*y+1)/height))
            samples = [bvh.ray_cast(eye, Vector(ray), 320.)[3] for ray in row]
            missed += samples.count(None)
            if tag in bounds and y == bounds[tag][1]:
                x, _, low, high = bounds[tag]
                depth = samples[x]
                assert depth and low < depth < high, (tag, x, y, depth)
        report[tag] = dict(samples=width*height, missing=missed, probeMetres=depth)
    return report


def inspect(base, output, raw, maps, extra=False):
    refs = json.loads((base / 'desert-cameras.json').read_bytes())['de_mirage']
    doc = json.loads((output / 'de_mirage/render/map.gltf').read_bytes())
    source = source_geometry(raw, doc['extras']['reviewedSource'])
    before, after = (audit['scene'](folder / 'de_mirage/render') for folder in (base, output))
    # This oblique witness crosses a tiny face on the foot of a pier.
    # It lies between the regular patrol directions. Keep its depth stable.
    eye = Vector((25.36189845, -.21369555, 49.63147908))
    ray = Vector((26.8220577, -1.60373566, 49.3658451)) - eye
    old_depth, new_depth = [bvh.ray_cast(eye, ray)[3] for bvh in (before, after)]
    assert old_depth and new_depth and abs(new_depth-old_depth) < .001
    counts = dict(pier=dict(depthBefore=old_depth, depthAfter=new_depth))
    for name in ('dutile1', 'hpe_plaster_tan_wall', 'door02'):
        cam, = [c for c in refs if c['tag'] == name]
        origin = np.array(cam['eye'])
        front = np.array(cam['target']) - origin
        front /= np.linalg.norm(front)
        right = np.cross(front, [0, 1, 0])
        right /= np.linalg.norm(right)
        up = np.cross(right, front)
        width, height = 688, 387
        factor = 2 * np.tan(np.deg2rad(cam['fov'] * .5)) / height
        y, x = np.indices((height, width))
        rays = (front + factor * ((x+.5-width/2)[..., None]*right +
                                  (height/2-y-.5)[..., None]*up)).reshape(-1, 3)
        eye = Vector(origin)
        def sample(mesh):
            return np.array([mesh.ray_cast(eye, Vector(ray), 10.)[3] or 11. for ray in rays])
        initial, updated, witness = map(sample, (before, after, source))
        counts[name] = dict(samples=len(rays), missingBefore=int(((initial>10) & (witness<9)).sum()),
                            missingAfter=int(((updated>10) & (witness<9)).sum()),
                            newlyClearWithin10m=int(((updated>10) & (initial<10)).sum()))
        assert not counts[name]['missingAfter'] and not counts[name]['newlyClearWithin10m']
    stand = json.loads((maps / 'de_mirage/navigation-audit.json').read_bytes())['standPoints']
    origins = np.array([[q['x'], q['y']+(1.04 if q.get('crouch') else 1.59), q['z']] for q in stand])
    survey = audit['patrol'](before, after, origins)
    deltas = survey['depthChangesOver1cm']
    (output / 'mirage-route.json').write_text(json.dumps(survey, indent=2))
    counts['patrol'] = dict(points=len(stand), samples=survey['rays'], changed=len(deltas),
                            newlyClear=sum(row['after'] is None for row in deltas))
    assert not counts['patrol']['newlyClear']
    if extra:
        counts['interiors'] = check_interiors(after)
        print('Enclosed views:', counts['interiors'], flush=True)
        assert all(v['missing'] == 0 for v in counts['interiors'].values())
    return counts


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--')+1:]
    extra = argv[-1] == '--rooms'
    base, output, raw, maps = map(Path, argv[:-1] if extra else argv)
    summary = dict(stats=stage(base, output, extra), inspection=inspect(base, output, raw, maps, extra))
    summary['geometrySha256'] = sha256((output / 'de_mirage/render/map.bin').read_bytes()).hexdigest()
    summary['camerasSha256'] = sha256((here / 'atelier-feedback-cameras.json').read_bytes()).hexdigest()
    (output / 'palace-audit.json').write_text(json.dumps(summary, indent=2))
    print(summary)
