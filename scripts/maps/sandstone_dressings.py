"""Resolve non-structural wall dressings at bake time, across tile boundaries."""
import numpy as np
from sandstone_facades import groups


# Match only these source families. Never classify structural geometry by colour.
WIRE = 'dust_wire_attachments_01'
PANEL_EDGE = 'dust_electric_panel_color'
TILES = {'dust_wall_vents_01': 60, 'dust_access_panel_02_color': 61,
         'dust_access_panel_03_color': 61}


def _area(poly):
    if len(poly) < 3:
        return 0.
    edges = poly[1:] - poly[0]
    return abs(edges[:-1, 0] @ edges[1:, 1] - edges[1:, 0] @ edges[:-1, 1]) * .5


def _clip(poly, values):
    """Positive half-plane of a convex polygon, including interpolated depth."""
    out = []
    for i, point in enumerate(poly):
        u, v = values[i-1], values[i]
        if (u < 0) != (v < 0):
            out.append(poly[i-1] + (point-poly[i-1]) * (u/(u-v)))
        if v >= 0:
            out.append(point)
    return np.asarray(out).reshape(-1, poly.shape[1])


def _subtract(poly, cover):
    # Split off uncovered pieces one edge at a time. Summing overlap areas
    # directly would let duplicate walls compensate for missing backing.
    centre = cover.mean(axis=0)
    for a, b in zip(cover, np.roll(cover, -1, axis=0)):
        d = b-a
        if np.linalg.norm(d) < 1.e-10:
            continue
        inward = np.array([-d[1], d[0]])
        if (centre-a) @ inward < 0:
            inward *= -1
        side = (poly-a) @ inward
        outside = _clip(poly, -side)
        if _area(outside) > 1.e-11:
            yield outside
        poly = _clip(poly, side)
        if _area(poly) < 1.e-11:
            break


def _backed(faces, walls, normal, gap):
    """Test the whole footprint, even where a sloped wall crosses the card."""
    if not len(walls):
        return False
    basis = np.array([[normal[2], 0, -normal[0]], [0, 1, 0], normal])
    anchor = faces[0, 0]
    pieces = list(((faces-anchor) @ basis.T)[:, :, :2])
    if any(_area(p) < 1.e-6 for p in pieces):
        return False
    # Limit projection to the slab surrounding the card. Perpendicular
    # jambs, remote walls and narrow gaps cannot act as a backing surface.
    for wall in (walls-anchor) @ basis.T:
        n = np.cross(wall[1]-wall[0], wall[2]-wall[0])
        if abs(n[2]) < .98*np.linalg.norm(n):
            continue
        cover = _clip(wall, gap-wall[:, 2])
        cover = _clip(cover, gap+cover[:, 2])[:, :2]
        if _area(cover) < 1.e-10:
            continue
        pieces = [part for poly in pieces for part in _subtract(poly, cover)]
        if not pieces:
            return True
    return sum(_area(piece) for piece in pieces) < 1.e-8


def wall_index(doc, nodes, pigments, tags, array):
    """Collect plaster once, including walls stored in a neighbouring batch."""
    out = []
    for mi, mesh in enumerate(doc['meshes']):
        key = mesh.get('name', '').removeprefix('tile_review_')
        if key not in pigments:
            continue
        prim, = mesh['primitives']
        ix = array(prim['indices'], 1, '<u2').reshape(-1, 3)
        ix = ix[(tags[pigments[key]][ix] == 1).all(1)]
        if not len(ix):
            continue
        node = nodes[mi]
        src = array(prim['attributes']['POSITION'], 4, '<u2')[:, :3]
        world = src/65535*np.asarray(node['scale']) + node['translation']
        out.append((world[:, [2, 1, 0]] * (1, 1, -1))[ix])
    walls = np.vstack(out) if out else np.empty((0, 3, 3))
    return walls, walls.min(1), walls.max(1)


def bake_dressings(points, ix, sources, kinds, index, enabled, rgba, stats):
    walls, lo, hi = index
    drop = np.zeros(len(ix), dtype=bool)
    for src, kind in kinds.items():
        selected = np.all(sources[ix] == src, axis=1)
        if not selected.any():
            continue
        for rows in groups(ix, np.flatnonzero(selected)):
            if len(rows) > 2:
                continue
            verts = np.unique(ix[rows])
            if len(verts) != len(rows)+2 or np.isin(verts, ix[~selected]).any():
                continue
            p = points[verts]
            tri = points[ix[rows]]
            if kind == PANEL_EDGE:
                # The decimator occasionally leaves one side of a box with
                # no front or top. Only remove isolated, wall-backed slivers.
                span = np.ptp(p, axis=0)
                if (len(rows) != 1 or not .49 < span[1] < .75 or
                        max(span[0],span[2]) > .085 or min(span[0],span[2]) > .03):
                    continue
                near = walls[((lo <= p.max(0)+.085) & (hi >= p.min(0)-.085)).all(1)]
                for a,b,c in near:
                    axis = np.cross(b-a,c-a)
                    axis[1] = 0
                    if np.linalg.norm(axis) < 1.e-6:
                        continue
                    axis /= np.linalg.norm(axis)
                    depth = (p-a) @ axis
                    if (np.count_nonzero(abs(depth)<.016) >= 2 and np.ptp(depth) > .05
                            and _backed(tri,near,axis,.085)):
                        drop[rows] = True
                        stats['loose_panel_edges'] += 1
                        break
                continue
            normal = np.cross(tri[0,1]-tri[0,0], tri[0,2]-tri[0,0])
            length = np.linalg.norm(normal)
            if length < 1.e-6 or abs(normal[1]) > .01*length:
                continue
            normal[1] = 0
            normal /= np.linalg.norm(normal)
            if np.ptp(p @ normal) > .001:
                continue
            uv = np.column_stack((p @ [normal[2], 0, -normal[0]], p[:,1]))
            w, h = np.ptp(uv, axis=0)
            wire = kind == WIRE
            if wire:
                if not (.14 <= w <= .29 and .34 <= h <= .51):
                    continue
            elif len(rows) != 2 or min(w,h) < .14 or max(w,h) > .66:
                continue
            gap = .020 if wire else .003
            match = ((lo <= p.max(0)+gap) & (hi >= p.min(0)-gap)).all(1)
            if not _backed(tri, walls[match], normal, gap):
                continue
            if wire:
                # The simplified model retained just the opaque grey back
                # sheet of these decals. Reveal the continuous masonry below.
                drop[rows] = True
                stats['wire_cards'] += 1
                stats['wire_triangles'] += len(rows)
            else:
                # Keep functional details, but give each a single material
                # and explicit local UVs rather than a flat grey placeholder.
                st = (uv - uv.min(0)) / (w, h)
                corners = np.rint(st)
                if np.max(abs(st-corners)) > .12 or len(np.unique(corners,axis=0)) != 4:
                    continue
                enabled[verts] = TILES[kind]
                rgba[verts,:2] = (corners*255).astype('u1')
                stats['wall_vents' if TILES[kind] == 60 else 'service_panels'] += 1
    return drop
