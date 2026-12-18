"""Rebuild cutouts and ground in the existing atlas space.

All images, alpha tests, colour encodings and sampler transforms remain owned
by the existing painted meshes. Restore only complete, audited atlas groups.
"""
from collections import defaultdict
import numpy as np
from scipy.spatial import cKDTree
from world import attribute,first_transform,normals

# The Dust palette predates the trace plan. Match by texture *and* source
# primitive numbers, never by a fuzzy surface name.
STONE={
    '7746dbe9445063a5':(551,554), '0e30e57a4bfbb214':(552,553),
    'e74d52fdf00b0ab3':(555,556), 'baa6e43f976757dc':(572,581),
    '7caa14e95dd6dd5f':(582,), 'df33f6f3cae5c917':(658,),
    'd4cd80118f739e30':tuple(range(199,213)),
    'b5d264eb7699e585':(320,),  # Translucent insets at the street signs.
    # Forms, planks, decking, pallet and the stone apron. Use the existing
    # bitmap + its unbroken UV islands. Never also draw the planks as sheets.
    '0fb938d12a3b1548':(322,323), 'f421b4424993294a':tuple(range(324,332)),
    'b93ed2783dc315e7':(332,333,334), '7a6872ed864318b1':(546,),
    '8a1937a3f64421d2':(312,313),
}
IMAGES={
    'de_train':(383,385),
    'de_cache':(186,270,271,295), 'de_nuke':(181,184,187,192,193,197,201,418,419), 'de_mirage':(88,159,311,312,330), 'de_vertigo':(165,),
    'de_inferno':(191,296,589,805), 'de_anubis':(162,168,174,265,291,396,402), 'de_ancient':(34,56,90,93,96,100,198,270)
}

def families(w):
    if w.id=='de_dust2':
        return {'prop-'+sha+'.webp':set(keys) for sha,keys in STONE.items()}
    targets={w.plan[key]['image'] for key in IMAGES.get(w.id,())}
    return {file:{m for m,plan in enumerate(w.plan) if plan.get('image')==file} for file in targets}

def raw_faces(w,i,p):
    use=attribute(w.raw,w.data,p['indices']).reshape(-1,3).astype('i')
    v=attribute(w.raw,w.data,p['attributes']['POSITION'])
    uv=attribute(w.raw,w.data,p['attributes']['TEXCOORD_0'])
    idx,inv=np.unique(use,return_inverse=True)
    xyz=first_transform(v[idx],w.matrices[i])
    return np.column_stack((xyz,uv[idx])).astype('f')[inv.reshape(-1,3)]

def transform(w,t):
    parts=w.doc['meshes'][w.doc['nodes'][t.i]['mesh']]['primitives']
    assert len(parts)==1 and t.kind in ('mask','uv')
    p=parts[0]
    texture=w.doc['materials'][p['material']]['pbrMetallicRoughness']['baseColorTexture']
    kh=texture.get('extensions',{}).get('KHR_texture_transform',{})
    assert not kh.get('rotation') and texture.get('texCoord',0)==0
    return np.array(kh.get('offset',[0.,0.])),np.array(kh.get('scale',[1.,1.]))

def install(w,patch):
    groups=families(w)
    if not groups:return
    by_material={k:name for name,keys in groups.items() for k in keys}
    source=defaultdict(list)
    batches=[]
    for i,k,p,m in w.raw_primitives():
        if m not in by_material:continue
        corners=raw_faces(w,i,p)
        if w.id=='de_train' and m in (383,385):
            # The folds and the printed panels on the cargo covers share
            # positions but not UV islands. A position-only reduction pulled
            # a triangle of the side texture across the end of the wagon.
            v,inv=np.unique(corners.reshape(-1,5),axis=0,return_inverse=True)
            batches.append((m,(i,k),v,inv.reshape(-1,3),.014,.09,6))
        elif w.id=='de_dust2' and m in {312,313,322,323,*range(324,335),546}:
            v,inv=np.unique(corners.reshape(-1,5),axis=0,return_inverse=True)
            # Preserve the formwork seams and all small hardware.
            batches.append((m,(i,k),v,inv.reshape(-1,3),.006 if len(corners)>1400 else 0.,.12,5))
        else:
            source[by_material[m]].append(corners)
    if batches:
        from refit import reduce_batch
        for m,_,tri in reduce_batch(batches):
            source[by_material[m]].append(tri)
    total=removed=0
    for file,keys in groups.items():
        tiles=[t for t in w.tiles if t.name.startswith('tile_review_paint_'+file+'_')]
        assert tiles and source[file],(w.id,file)
        all_faces=np.concatenate(source[file])
        _,area=normals(all_faces[:,:,:3])
        all_faces=all_faces[area>1.e-7]
        ctr=all_faces[:,:,:3].mean(1)
        old=np.concatenate([t.tri.mean(1) for t in tiles])
        owner=np.repeat(np.arange(len(tiles)),[len(t.faces) for t in tiles])
        _,j=cKDTree(old).query(ctr)
        dest=owner[j]
        # Multiple neighbouring tiles can own portions of a continuous road.
        # Sample baked illumination from the nearest retained colour, while
        # taking XYZ and UV coordinates from the same original corner.
        xyz=np.concatenate([t.xyz for t in tiles])
        rgba=np.concatenate([t.rgba for t in tiles])
        # A Dust balcony shares the door image. Its 24 transparent panels
        # have bespoke grid UVs and use the alpha byte as a shader tag.
        # Keep that complete tile unchanged, and don't copy the tag into
        # opaque vertices owned by adjacent tiles.
        opaque=rgba[:,3]!=7 if w.id=='de_dust2' else np.ones(len(rgba),bool)
        tree=cKDTree(xyz[opaque])
        rgba=rgba[opaque]
        for tile,t in enumerate(tiles):
            if t.material.get('extras',{}).get('sandstoneRail'):continue
            chunk=all_faces[dest==tile]
            if not len(chunk):continue
            _,key,ind=np.unique(chunk.reshape(-1,5).view('V20'),return_index=True,return_inverse=True)
            v=chunk.reshape(-1,5)[key]
            off,scale=transform(w,t)
            uv=((v[:,3:]-off)/scale).astype('<f4')
            _,a=tree.query(v[:,:3])
            assert len(v)<65535 and np.isfinite(uv).all() and np.max(np.abs(uv))<8192
            assert np.all(np.isin(t.mid,list(keys)+[-1])),(w.id,t.name,np.unique(t.mid),keys)
            patch.paint[t.i]=(v[:,:3],uv,rgba[a],ind.reshape(-1,3).astype('<u2'))
            total+=len(chunk)
            removed+=len(t.faces)
    patch.meta.update(restoredUV=total,oldUV=removed)
