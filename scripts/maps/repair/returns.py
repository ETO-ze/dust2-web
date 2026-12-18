"""Backing at original edge returns where a legacy atlas lost the material ID.

The regular survey intentionally ignores untraceable/disabled material slots.
For these few checked families, intersect the same camera samples against the
static source parts. Neither collision triangles nor extended planes are drawn.
"""
import re
import numpy as np
from world import normals
from finishes import coating

# Material numbers belong only to the source revision of the respective map.
# The Dust doors here are the fixed architectural details. eligible.mjs
# already removed any door, glass or grate controlled by the game.
BACKS={
    'de_dust2':{551:('a48d73',2),556:('aa967d',2),581:('ad9f8d',93),582:('af9475',93),
                658:('837e78',93),644:('9a8f7c',93),322:('a68360',93),146:('6c5e50',98)},
    'de_cache':{745:('527478',97),752:('527478',97),686:('798181',97),731:('798181',97),
                219:('383c3a',98),254:('807e66',98),174:('626964',98)},
    'de_mirage':{241:('8d908e',93)},
    'de_train':{409:('6e655d',98)},
    'de_vertigo':{159:('e2a336',97),79:('97764c',255),160:('477284',255)},
    'de_anubis':{222:('4f4841',98),370:('95734b',95)}
}

def witnesses(w):
    from survey import Reference
    from sky_check import directions
    folders=getattr(w.args,'sky_evidence',None) or ()
    if w.id not in BACKS:return
    table=dict(BACKS[w.id])
    allowed=w.reference_materials(False)-w.reference_materials()
    if w.id=='de_dust2':
        for k in allowed:
            if re.match(r'dust_door_46x106_',w.leaves[k]):
                table[k]=('51473b',95)
    subset=set(table)&allowed
    if not subset:return
    ref=Reference(w,subset)
    enabled=np.zeros(ref.size,bool)
    with np.load(w.args.output/w.args.seams/(w.id+'.npz')) as source:
        assert str(source['rev'])==w.rev and str(source['render'])==w.bin_hash
        if 'returnFaces' in source:
            assert np.array_equal(source['returnParts'],ref.parts)
            faces=source['returnFaces']
            assert np.all((faces>=0)&(faces<ref.size))
            enabled[faces]=True
    for name in folders:
        with np.load(w.args.output/name/(w.id+'.npz')) as data:
            assert str(data['rev'])==w.rev and str(data['render'])==w.bin_hash
            a=data['other']
            if not len(a):continue
            ray=directions(int(data['side']),data.get('upper',False))[a[:,1].astype(int)]
            eye=data.get('eyes',w.eyes)[a[:,0].astype(int)]+ray*(.045/np.max(np.abs(ray),axis=1))[:,None]
            h,t=ref.cast(eye,ray)
            keep=(h>=0)&(abs(t-a[:,4])<.20)
            enabled[h[keep]]=True
    return table,ref.parts,enabled

def install(w,patch):
    result=witnesses(w)
    if result is None:return
    table,parts,enabled=result
    count=0
    for first,i,k,m,size in parts:
        mask=enabled[first:first+size]
        if not mask.any():continue
        p=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][k]
        v,f=w.geometry(i,p)
        assert len(f)==size and p['material']==m
        # Keep the adjacent edge, not an entire door or adjacent glass pane.
        if m==241 and w.id=='de_mirage':
            select=f
        else:
            edge=np.zeros(len(v),bool)
            edge[f[mask]]=True
            select=f[edge[f].sum(1)>=2]
        t=v[select]
        t=t[normals(t)[1]>1e-7]
        patch.add(t,coating(table[m]),1)
        count+=len(t)
    patch.meta['returns']=count
