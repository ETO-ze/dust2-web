"""Bake sealed window cards in-place. Never bridge cutouts or adjoining frames."""
from collections import Counter, defaultdict
import numpy as np

# 11/12/13 are reserved for atlas panels. Tag 14 keeps unsupported silhouettes.
TAGS = {'dust_windows_01':14, 'dust_windows_low':14, 'dust_kasbah_windows_01':14,
        'dust_window_frame_stone_01':15, 'hr_dust_wall_trim001_color':16,
        'hr_dust_roof_trim001_color':16, 'hr_dust_metal_trim_01':17,
        'dust_trim_decoractive_01':18}

def groups(ix, indices):
    by_vertex=defaultdict(list)
    for f in indices:
        for v in ix[f]: by_vertex[v].append(f)
    pending=set(indices)
    while pending:
        todo=[pending.pop()]
        for f in todo:
            for v in ix[f]:
                for linked in by_vertex.pop(v, ()):
                    if linked in pending:
                        pending.remove(linked)
                        todo.append(linked)
        yield np.array(todo)

def rectangle(points, faces):
    # Project to the facade, including rotated buildings. Reject irregular
    # boundaries, holes, flipped triangles, recesses and open-sided jambs.
    xz=points[:,[0,2]]
    delta=xz-xz[0]
    axis=delta[np.argmax(np.sum(delta*delta,axis=1))]
    width=np.linalg.norm(axis)
    if width<.30: return
    axis=axis/width
    if axis[np.argmax(abs(axis))]<0: axis=-axis
    uv=np.column_stack((xz@axis,points[:,1]))
    size=np.ptp(uv,axis=0)
    if min(size)<.30 or max(size)>6 or not .27<size[0]/size[1]<3.6: return
    uv=(uv-uv.min(axis=0))/size
    corners=np.array([[0,0],[1,0],[1,1],[0,1]])
    distance=np.linalg.norm(uv[None]-corners[:,None],axis=-1)
    if distance.min(axis=1).max()>.012: return
    ids=distance.argmin(axis=1)
    depth=xz@np.array([-axis[1],axis[0]])
    if np.ptp(depth[ids])>.012 or np.ptp(depth)>.105: return
    a,b,c=uv[faces].transpose(1,0,2)
    ab,ac=b-a,c-a
    twice=ab[:,0]*ac[:,1]-ab[:,1]*ac[:,0]
    if np.any(twice*twice[0]<=0) or abs(abs(twice.sum())-2.)>.006: return
    edges=Counter(tuple(sorted((t[i],t[(i+1)%3]))) for t in faces for i in range(3))
    boundary={e for e,n in edges.items() if n==1}
    if max(edges.values())>2 or boundary!={tuple(sorted((ids[i],ids[(i+1)%4]))) for i in range(4)}:return
    # Canonical UVs go on the existing four vertices. No new vertices or batch.
    return ids, size, twice[0]>0

def bake_windows(points, ix, enabled, rgba, sources, stats):
    eligible=np.all(enabled[ix]==14,axis=1)
    locked=np.zeros(len(points),bool)
    locked[ix[~eligible].ravel()]=True
    drop=np.zeros(len(ix),bool)
    for rows in groups(ix,np.flatnonzero(eligible)):
        if len(rows)<2: continue
        ids,inv=np.unique(ix[rows].ravel(),return_inverse=True)
        if locked[ids].any() or np.ptp(sources[ids]):continue
        match=rectangle(points[ids],inv.reshape(-1,3))
        if match is None:continue
        corners,size,forward=match
        verts=ids[corners]
        tris=verts[[[0,1,2],[0,2,3]]]
        ix[rows[:2]]=tris if forward else tris[:,::-1]
        drop[rows[2:]]=True
        style=12 if size[1]>2.35 else 13 if size[0]/size[1]<.76 else 11
        enabled[verts]=style
        rgba[verts,:2]=[[0,0],[255,0],[255,255],[0,255]]
        # Slight tint drift per elevation, shared by the entire window.
        rgba[verts,2]=np.clip(round(168+points[verts,1].mean()*3),140,233)
        stats['panels']+=1
        stats['flattened']+=int(len(rows)>2)
        stats['saved']+=len(rows)-2
    return drop
