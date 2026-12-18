"""Generate small, map-local contact strips from the visible architecture.
Run in Blender, passing <maps-v1> <output> [map ...] after --.
No additions to the map geometry, movement data or navigation files.
"""
from collections import defaultdict
from math import floor, hypot, ceil
from pathlib import Path
import json
import runpy
import struct
import sys
from time import monotonic

import numpy as np
from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
geometry = runpy.run_path(str(Path(__file__).with_name('atelier-light.py')))['static_geometry']


def nav_grid(folder):
    grid = defaultdict(set)
    for point in json.loads((folder/'compiled/nav.json').read_bytes()):
        i, j = floor(point['x']/3), floor(point['z']/3)
        for x in range(i-1, i+2):
            for z in range(j-1, j+2):
                grid[x, z].add(round(point['y']*2))
    return grid


def lower_edges(pts, faces):
    tri = pts[faces]
    cross = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
    length = np.linalg.norm(cross, axis=1)
    walls = tri[(np.abs(cross[:, 1]) < length*.085) & (length > .049)]
    order = np.argsort(walls[:, :, 1], axis=1)
    a, b, top = np.take_along_axis(walls, order[:, :, None], axis=1).transpose((1, 0, 2))
    lengths = np.linalg.norm(b-a, axis=1)
    good = (lengths > .24) & ((b[:, 1]-a[:, 1]) < .015+.04*lengths) & (top[:, 1]-b[:, 1] > .105)
    idx = np.flatnonzero(good)
    for k in idx[np.argsort(-lengths[good], kind='stable')]:
        yield a[k].tolist(), b[k].tolist(), float(top[k, 1])


def contacts(folder, pts, faces):
    tree = BVHTree.FromPolygons(pts.tolist(), faces.tolist(), all_triangles=True)
    cast, grid, used = tree.ray_cast, nav_grid(folder), set()
    down = (0, -1, 0)
    for (x0, y0, z0), (x1, y1, z1), top in lower_edges(pts, faces):
        length = hypot(x1-x0, z1-z0)
        steps = max(2, ceil(length/.21))
        for sign in (1, -1):
            nx, nz = sign*(z0-z1)/length, sign*(x1-x0)/length
            inward = (-nx, 0, -nz)
            side = (1 if nx > 0 else 0) if abs(nx) > abs(nz) else (3 if nz > 0 else 2)
            run = []

            def flush():
                if len(run) >= 2:
                    a, b = run[0], run[-1]
                    if sign < 0:
                        a, b = b, a
                    width = min(s[3] for s in run)
                    yield (*a[:3], *b[:3], width, min(1, (top-max(a[1], b[1]))/.85))
                run.clear()

            for i in range(steps+1):
                t = (.014+(length-.028)*i/steps)/length
                x, z = x0+(x1-x0)*t, z0+(z1-z0)*t
                key = (round(x*7), round(z*7), side)
                heights = grid.get((floor(x/3), floor(z/3)))
                if not heights or min(heights)*.5 > top+1.8 or max(heights)*.5 < y0-1.9:
                    yield from flush()
                    continue
                base = y0+(y1-y0)*t
                # Find the actual exterior side. A wall may extend below
                # the playing surface, especially at stairs and raised curbs.
                y = min(top-.019, base+1.45)
                p, normal, _, _ = cast((x+.044*nx,y,z+.044*nz), down, y-base+.067)
                if (p is None or abs(normal.y) < .985 or top-p.y < .10 or
                        not any(abs(h*.5-p.y) < 1.36 for h in heights)):
                    yield from flush()
                    continue
                foot = p.y
                identity = (*key, round(foot*4))
                if identity in used:
                    yield from flush()
                    continue
                hit = cast((x+.11*nx, foot+.069, z+.11*nz), inward, .14)[0]
                if hit is None or hypot(hit.x-x,hit.z-z)>.026:
                    yield from flush()
                    continue
                # A strip may not bridge a void, an adjacent step or a
                # second piece of geometry. Fit it to the clear support.
                width = min(.35, .095+.32*(top-foot), .11+.22*length)
                support = cast((x+nx*width,foot+.10,z+nz*width),down,.16)[0]
                if support is None or abs(support.y-foot)>.024:
                    width = .11
                    support = cast((x+nx*width,foot+.10,z+nz*width),down,.16)[0]
                    if support is None or abs(support.y-foot)>.013:
                        yield from flush()
                        continue
                # The floor can be clear beneath the overhang of a slanted
                # wall. Keep the contact strip, but suppress protruding plants.
                if width > .215:
                    outward = (nx, 0, nz)
                    for h in (.105, .245, .385):
                        root = (x+nx*.10,foot+h,z+nz*.10)
                        if cast(root, outward, .28)[0] is not None or \
                                cast(root, inward, .068)[0] is not None:
                            width = .195
                            break
                if run and (abs(foot-run[-1][1])>.019 or abs(foot-run[0][1])>.028):
                    yield from flush()
                run.append((x,foot,z,width))
                used.add(identity)
            yield from flush()


def bake(folder, out):
    start = monotonic()
    source = folder/'render'
    gltf = json.loads((source/'map.gltf').read_bytes())
    meta = gltf['extras']['atelier']
    origin = meta['origin']
    points, faces = geometry(source)
    lines = list(contacts(folder, points, faces))
    data = bytearray()
    for *ends, width, height in lines:
        coords = [round((p-origin[i%3])*256) for i, p in enumerate(ends)]
        if not all(-32768 <= v <= 32767 for v in coords):
            continue
        data.extend(struct.pack('<6hBB', *coords, round(width*512), round(height*255)))
    header = b'EDG1'+bytes.fromhex(gltf['extras']['reviewedSource'])+struct.pack('<I',len(data)//14)
    (out/(folder.name+'.bin')).write_bytes(header+data)
    print(folder.name,len(data)//14,'supports',len(data)+40,'bytes',round(monotonic()-start,2),'seconds',flush=True)


if __name__ == '__main__':
    source, out, *ids = sys.argv[sys.argv.index('--')+1:]
    dest = Path(out)
    dest.mkdir(parents=True,exist_ok=True)
    root = Path(source)
    for map_id in ids or sorted(d.name for d in root.glob('de_*') if d.is_dir()):
        bake(root/map_id,dest)
