"""Check a packed Dust II scene against its own wooden leaves and B backing."""
from pathlib import Path

import numpy as np

from world import Tree, World, attribute, normals, options, write
from package import Patch
from sandstone_leaf import _LEAVES
from survey import low_scene


def residual_faces(w, patch):
    counts = {'leaves': 0, 'freight': 0}
    for t in w.tiles:
        if t.kind != 'base':
            continue
        tags = t.rgba[t.faces, 3]
        masks = {'leaves': (tags == 19).all(1)}
        if t.name in ('tile_review_base_1_-2', 'tile_review_base_2_-2'):
            masks['freight'] = np.isin(tags, [51, 52, 53, 54, 55, 56, 58]).all(1)
        for key, selected in masks.items():
            counts[key] += int(selected.sum())
            stale = np.setdiff1d(np.flatnonzero(selected), patch.dropped(t))
            if len(stale):
                raise ValueError(f'{t.name} still has {len(stale)} {key} triangles')
    if counts != {'leaves': 72, 'freight': 282}:
        raise ValueError(f'Wrong input geometry: {counts}')
    return counts


def check_leaves(w, patch, scene, arches):
    raw = []
    for i, _, prim, m in w.raw_primitives():
        if m == 236:
            xyz, faces = w.geometry(i, prim)
            raw.append(xyz[faces])
    source = Tree(np.concatenate(raw))
    textured = Tree(np.concatenate([tri for tri, _ in patch.layers[4]]))
    # Probe the solid part of each leaf from both sides, staying inside
    # its jamb. Hinges and other relief are included in both references.
    u, h = np.meshgrid(np.linspace(-.83, .83, 41), np.linspace(.22, 3.96, 72))
    rows = []
    for n, (x, z, ax, az, floor, _) in enumerate(_LEAVES):
        centers = np.stack((x + u*ax, floor + h, z + u*az), axis=-1).reshape(-1, 3)
        normals = np.tile([-az, 0., ax], (len(centers), 1))
        direction = np.vstack((-normals, normals))
        # Some of the wider rays start behind a stone return at the hinge.
        # Keep those rays: the first hit must be either the restored jamb
        # or the leaf. Then look past the return for a second, wood-only test.
        planes = np.vstack((centers, centers))
        outer = planes - .35*direction
        stone = arches.cast(outer, direction)[1]
        wood = textured.cast(outer, direction)[1]
        visible = scene.cast(outer, direction)[1]
        if not np.allclose(np.minimum(stone, wood), visible, rtol=0, atol=.0002):
            raise ValueError(f'Unexpected foreground geometry on leaf {n}')
        origin = planes - .25*direction
        ref, surface, depth = [tree.cast(origin, direction)[1] for tree in (source, textured, scene)]
        if not all(((d > 0) & (d < .50)).all() for d in (ref, surface, depth)):
            raise ValueError(f'Leaf {n} has an opening or missing reference')
        # The old diagonals were in a different batch. Testing the full
        # scene against the detailed batch catches even narrow intrusions.
        if not np.allclose(surface, depth, rtol=0, atol=.0002):
            raise ValueError(f'Leaf {n} has an overlapping surface')
        # A ray next to an iron fitting can change from metal to timber
        # under vertex quantization. Check the contour in BOTH directions:
        # each measured depth must still exist within a 0.5 mm radius in
        # the other mesh. Do not forgive a missing protrusion by count.
        edge = np.abs(ref-depth) > .003
        if edge.any():
            angles = np.linspace(0, 2*np.pi, 32, endpoint=False)
            circle = np.stack((np.sin(angles)*ax, np.cos(angles), np.sin(angles)*az), axis=1)
            offsets = np.vstack((circle*.00025, circle*.0005))
            close = (origin[edge, None, :] + offsets).reshape(-1, 3)
            rays = np.repeat(direction[edge], len(offsets), axis=0)
            for tree, expected in ((source, depth), (scene, ref)):
                local = tree.cast(close, rays)[1].reshape(-1, len(offsets))
                if not (np.abs(local-expected[edge, None]) <= .003).any(1).all():
                    raise ValueError(f'Unmatched contour or missing fitting on leaf {n}')
        rows.append(dict(leaf=n, samples=len(depth), over3mm=int(edge.sum()),
                         jambHits=int((stone < wood).sum())))
    return rows


def check_archways(w, patch):
    # The stone and its tile band form a single profile on each A Long arch.
    # A depth test alone misses changes to the finish tag or the far side.
    # Compare at packed precision, including winding and material on each face.
    def signature(triangles):
        mm = np.rint(triangles * 1000).astype('<i4').reshape(-1, 9)
        return np.ascontiguousarray(mm).view('V36').ravel()

    slots = {76: 140, 77: 140, 78: 141, 79: 141}
    old = 0
    for tile in w.tiles:
        if tile.kind != 'base':
            continue
        matched = np.flatnonzero(np.isin(tile.mid, list(slots)))
        if np.setdiff1d(matched, patch.dropped(tile)).size:
            raise ValueError('A Long retained a reduced arch face')
        old += len(matched)
    if old != 606:
        raise ValueError(f'Unexpected source arch face count {old}')

    source = {140: [], 141: []}
    for node, _, prim, m in w.raw_primitives():
        if m not in slots:
            continue
        xyz, faces = w.geometry(node, prim)
        tri = xyz[faces]
        _, area = normals(tri)
        keep = area > .000003
        indices = attribute(w.raw, w.data, prim['indices']).reshape(-1, 3)[keep]
        raw = attribute(w.raw, w.data, prim['attributes']['NORMAL'])[indices]
        # Solve M^T n' = n independently of the encoder, then map the axes.
        matrix = w.matrices[node][:3, :3]
        vectors = np.linalg.solve(matrix.T, raw.reshape(-1, 3).T).T
        vectors = vectors[:, [2, 1, 0]] * [1., 1., -1.]
        vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)
        source[slots[m]].append((tri[keep], vectors.reshape(-1, 3, 3)))

    result = {}
    packed = []
    for tag, pieces in source.items():
        actual = []
        for tri, rgba in patch.layers[0]:
            select = (rgba[:, :, 3] == tag).all(1)
            if select.any():
                actual.append((tri[select], rgba[select, :, :3] / 127.5 - 1.))
        if not actual or not pieces:
            raise ValueError(f'Missing arch surface for slot {tag}')
        ref, normal = [np.concatenate(group) for group in zip(*pieces)]
        geometry, vector = [np.concatenate(group) for group in zip(*actual)]
        reference = signature(ref)
        observed = signature(geometry)
        left, right = reference.argsort(), observed.argsort()
        if not np.array_equal(reference[left], observed[right]):
            raise ValueError(f'Arch geometry or finish differs for slot {tag}')
        strength = np.linalg.norm(vector, axis=2, keepdims=True)
        if not ((strength >= .59) & (strength <= 1.01)).all():
            raise ValueError(f'Arch ambient values outside range for slot {tag}')
        similarity = (normal[left] * (vector / strength)[right]).sum(axis=2)
        if not np.all(similarity >= np.cos(np.deg2rad(1.))):
            raise ValueError(f'Arch corner normal differs by more than one degree for slot {tag}')
        result[str(tag)] = len(reference)
        packed.append(geometry)
    return result, Tree(np.concatenate(packed))


def check_wall(scene):
    # On the old build a second wall 3.35 m behind this one was visible.
    x, y = np.meshgrid(np.linspace(-46.21, -45.55, 19), np.linspace(2.26, 3.333, 32))
    origin = np.stack((x, y, np.full_like(x, -71)), axis=-1).reshape(-1, 3)
    _, depth = scene.cast(origin, np.tile([0., 0., -1.], (len(origin), 1)))
    if not np.allclose(depth, 2.152, rtol=0, atol=.003):
        raise ValueError('The backing near the B sign is incomplete')
    return len(depth)


def check_awning(scene):
    # A thin strip behind the yellow awning is almost parallel to many
    # player sight lines. Probe from inside the returns to test the full
    # course, including the small triangle above the shutter's center.
    x, y = np.meshgrid(np.linspace(14.85, 17.59, 201), np.linspace(3.555, 3.789, 45))
    origin = np.stack((x, y, np.full_like(x, 10.3)), axis=-1).reshape(-1, 3)
    _, depth = scene.cast(origin, np.tile([0., 0., 1.], (len(origin), 1)))
    # A bracket can be nearer than the wall but nothing can be behind it.
    if not ((depth > 0) & (depth <= .266396 + .003)).all():
        raise ValueError('Missing plaster behind the roll-up door awning')
    return len(depth)


if __name__ == '__main__':
    parser = options()
    parser.add_argument('--pack', type=Path, required=True)
    args = parser.parse_args()
    world = World(args, 'de_dust2')
    packed = Patch.read(args.pack / 'de_dust2.bin', world)
    removed = residual_faces(world, packed)
    complete, _ = low_scene(world, packed)
    arches, stone = check_archways(world, packed)
    leaves = check_leaves(world, packed, complete, stone)
    wall_samples = check_wall(complete)
    awning_samples = check_awning(complete)
    report = dict(removed=removed, leaves=leaves, wallSamples=wall_samples,
                  awningSamples=awning_samples, archFaces=arches)
    write(args.output / 'sandstone-check.json', report)
    print(len(leaves), 'leaves,', sum(row['samples'] for row in leaves),
          'door samples,', wall_samples, 'wall samples,', awning_samples,
          'awning samples and', sum(arches.values()), 'arch faces passed')
