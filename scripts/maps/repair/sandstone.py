"""Retire the matched old Dust courtyard facings when restoring their source."""
import numpy as np
from scipy.spatial import cKDTree
from reweave import raw_faces,transform
from world import attribute

def trim_outside(parts,edge,sign):
    """Clip the original weathered eave at the jamb, including the UV edge."""
    keep=(parts[:,:,0]-edge)*sign>=0
    clipped=[parts[keep.all(1)]]
    for face in parts[keep.any(1)&~keep.all(1)]:
        poly=[]
        for i,b in enumerate(face):
            a=face[i-1]
            if (a[0]<edge)!=(b[0]<edge):
                poly.append(a+(b-a)*((edge-a[0])/(b[0]-a[0])))
            if (b[0]-edge)*sign>=0:poly.append(b)
        for i in range(2,len(poly)):
            clipped.append(np.asarray([[poly[0],poly[i-1],poly[i]]]))
    return np.concatenate(clipped)

def coping_stones(patch,left,right):
    # A single recessed bed connects the two masonry courses. Individual
    # chamfered stones catch the sun on the front and courtyard sides.
    from joinery import Frame,Model
    model=Model()
    mid=-41.2495
    f=Frame(model,(0,0,mid))
    f.box((left+right)/2,2.812,0,right-left,.166,1.285,'988166')
    f.box((left+right)/2,2.725,0,right-left,.042,1.250,'816a53')
    tones=('b49a78','b79d7e','b59b7c','b09778')
    cuts=np.linspace(left,right,13)
    for i,(x1,x2) in enumerate(zip(cuts,cuts[1:])):
        a,b=x1+.004,x2-.004
        top=2.957+.003*(i%3)
        def ring(y,r,d):
            return [np.array([x,y,mid+z]) for x,z in ((a+r,d),(b-r,d),(b-r,-d),(a+r,-d))]
        rings=[ring(2.778,.018,.668),ring(2.801,0,.696),
               ring(top-.020,0,.696),ring(top,.017,.674)]
        tint=tones[i%4]
        for bottom,upper,light in zip(rings,rings[1:],(.61,.94,1.07)):
            for j in range(4):
                model.quad(bottom[j-1],bottom[j],upper[j],upper[j-1],tint,light if j%2 else light*.78)
        model.quad(*rings[-1],tint,1.06)
        model.quad(*rings[0][::-1],tint,.56)
    model.flush(patch)

def restore_coping(w,patch):
    # The middle door's render batch also contains distant parapets. Replace
    # only these five sections. Other courtyard trims have their own profiles.
    t=next(t for t in w.tiles if t.name=='tile_review_paint_prop-3f3c65a198c03f4a.webp_0.891_1_-1')
    assert t.i not in patch.paint
    lo=np.array([-17.36,2.4,-42.42])
    hi=np.array([-6.97,3.01,-40.06])
    old=((t.tri>lo)&(t.tri<hi)).all((1,2))
    assert old.sum()==222
    sections=[raw_faces(w,i,p) for i,k,p,m in w.raw_primitives()
              if m==314 and i in (763,765,774,775,781)]
    parts=np.concatenate(sections)
    assert len(sections)==5 and ((parts[:,:,:3]>lo)&(parts[:,:,:3]<hi)).all()
    # The rear elevation continues two metres past the T-side reveal.
    left,right=-15.052,-7.90
    parts=np.concatenate((trim_outside(parts,left,-1),trim_outside(parts,right,1)))
    coping_stones(patch,left,right)
    v,idx=np.unique(parts.reshape(-1,5),axis=0,return_inverse=True)
    off,scale=transform(w,t)
    stream=w.doc['meshes'][w.doc['nodes'][t.i]['mesh']]['primitives'][0]
    data=np.memmap(w.path/'map.bin',dtype='u1',mode='r')
    uv=attribute(w.doc,data,stream['attributes']['TEXCOORD_0'])
    _,nearest=cKDTree(t.xyz).query(v[:,:3])
    xyz=np.vstack([t.xyz,v[:,:3]])
    coords=np.vstack([uv,(v[:,3:]-off)/scale])
    color=np.vstack([t.rgba,t.rgba[nearest]])
    faces=np.vstack([t.faces[~old],idx.reshape(-1,3)+len(t.xyz)])
    assert len(xyz)<65535 and np.isfinite(coords).all()
    patch.paint[t.i]=(xyz,coords,color,faces)

def finish_archways(w, patch, palette):
    """Store source corner normals and contact shading in the existing RGB bytes.

    Stone and tile use world-space colour in drPortal. Tags 140/141 identify
    this layout, leaving the original flat 40/41 slots intact for old packs.
    Match whole triangles so adjacent mouldings can retain split normals.
    """
    from world import normals, world_coords

    def keys(tri):
        return np.ascontiguousarray(tri, dtype='<f4').reshape(-1, 9).view('V36').ravel()

    parts = []
    for i, _, p, m in w.raw_primitives():
        if m not in (76, 77, 78, 79):
            continue
        pos, f = w.geometry(i, p)
        tri = pos[f]
        _, area = normals(tri)
        keep = area > .000003
        # Index in the raw stream. World.geometry can rebase the position indices.
        idx = attribute(w.raw, w.data, p['indices']).astype('i').reshape(-1, 3)[keep]
        src = attribute(w.raw, w.data, p['attributes']['NORMAL'])
        used, inverse = np.unique(idx, return_inverse=True)
        n = world_coords(src[used] @ np.linalg.inv(w.matrices[i][:3, :3]))
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        assert np.isfinite(n).all()
        parts.append((keys(tri[keep]), n[inverse.reshape(-1, 3)], np.full(keep.sum(), m)))
    faces, directions, materials = (np.concatenate(items) for items in zip(*parts))
    sorted_faces, order = np.unique(faces, return_index=True)
    assert len(sorted_faces) == len(faces)
    covered = np.zeros(len(faces), dtype=bool)
    for slot, (tri, color) in enumerate(patch.layers[0]):
        mask = np.isin(color[:, :, 3], [40, 41]).all(1)
        if not mask.any():
            continue
        if not color.flags.writeable:
            # Quick builds skip the shading pass and still have broadcast RGB.
            color = color.copy()
            patch.layers[0][slot] = (tri, color)
        face = keys(tri[mask])
        source = order[np.searchsorted(sorted_faces, face)]
        assert np.array_equal(faces[source], face) and not covered[source].any()
        covered[source] = True
        base = palette.palette[materials[source]]
        assert np.all(color[mask, :, 3] == base[:, None, 3])
        shade = color[mask, :, :3].sum(axis=2) / base[:, :3].sum(axis=1)[:, None]
        vector = directions[source] * shade[:, :, None]
        color[mask, :, :3] = np.rint(127.5 * (1. + vector)).clip(0, 255)
        color[mask, :, 3] += 100
    assert covered.all()


def reconcile(w,patch,replaced):
    # Tag 19 covers all eight swing leaves. Most triangles are associated
    # with the original door but 24 had no material key after the earlier
    # rebake. Do not remove the leaves until the full arch exists.
    assert {76,77,78,79,236,310,317,319,338,339}<=replaced
    gates=unlinked=freight=0
    for t in w.tiles:
        if t.kind!='base':continue
        tag=t.rgba[t.faces,3]
        leaves=(tag==19).all(1)
        gates+=int(leaves.sum())
        unlinked+=len(np.setdiff1d(np.flatnonzero(leaves),patch.dropped(t)))
        patch.drop(t,leaves)
        # Only the B stacks and the adjacent rack were rebuilt. A-site has
        # unrelated crates using the same atlas; it retains its own faces.
        if t.name not in ('tile_review_base_1_-2','tile_review_base_2_-2'):continue
        cargo=np.isin(tag,[51,52,53,54,55,56,58]).all(1)
        freight+=len(np.setdiff1d(np.flatnonzero(cargo),patch.dropped(t)))
        patch.drop(t,cargo)
    assert (gates,unlinked,freight)==(72,24,92),(gates,unlinked,freight)
    patch.meta.update(doorOverlap=unlinked,cargoOverlap=freight)
    restore_coping(w,patch)
