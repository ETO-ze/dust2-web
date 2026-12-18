"""Audited, non-structural objects excluded by the default shader filter."""
import numpy as np
from world import normals
from finishes import coating
from refit import reduce_batch

# Several intact meshes are exported with the wind-animated foliage shader.
# Only these measured, opaque props are approved. Never import the leaf cards.
FLEXIBLE={
    'de_dust2':{98:'c8a370',99:'bb6e51',100:'9a6143',101:'718f88',102:'bb8750',
                103:'a95e46',104:'477779',357:'c89555',358:'b95c3d'},
    'de_anubis':{82:'c19160',85:'a35139',110:'996248',111:'be8255',
                 191:'c39552',192:'607777',385:'895739'},
    'de_inferno':{662:'9a705d',663:'b5b2a0',664:'b39467',665:'7d999e',
                  666:'9c817d',667:'bdad99',668:'687f99'},
    'de_ancient':{80:'70563e'},
}

def fit(w,patch):
    objects=FLEXIBLE.get(w.id)
    if not objects:return
    parts=[]
    for i,k,p,m in w.raw_primitives():
        if m not in objects:continue
        source=w.raw['materials'][m]
        assert source.get('alphaMode','OPAQUE')=='OPAQUE'
        assert source['extras']['vmat']['ShaderName']=='csgo_foliage.vfx'
        v,f=w.geometry(i,p)
        ratio,err,flags=1.,0.,0
        if m==80:
            # The old tree export splits vertex indices at each UV island.
            # Quantise to the level grid and give distant canopies a wider
            # tolerance than the roots in the playable area.
            _,use,weld=np.unique(np.rint(v*1000).astype('i').view('V12'),
                                 return_index=True,return_inverse=True)
            v=v[use]
            f=weld.ravel()[f]
            near=np.clip(w.eyes,v.min(0),v.max(0))
            d=np.linalg.norm(near-w.eyes,axis=1).min()
            ratio,err,flags=.038,min(.118,.035+.0048*d),2
        elif w.id=='de_inferno':ratio,err,flags=.084,.009,0
        parts.append((m,(i,k),v,f,err,ratio,flags))
    assert {r[0] for r in parts}==set(objects)
    result=[]
    for m,_,tri in reduce_batch(parts):
        n,area=normals(tri)
        ok=area>1.e-6
        n=n[ok]
        tri=tri[ok]
        x,y,z=tri.mean(1).T
        col=np.broadcast_to(coating((objects[m],255)),(len(tri),4)).copy()
        if m==80:
            # Moist darker roots and moss on upper branches. Colour changes
            # are restrained so the silhouette remains readable in shadow.
            col[np.abs(n[:,1])+.12*np.cos(x*2.8+z*4.3)>.859]=coating(('59603a',255))
            col[:,:3]=np.rint(col[:,:3]*(.92+.105*np.sin(x*14+z*5))[:,None])
        if (w.id=='de_dust2' and m in (357,358)) or (w.id=='de_anubis' and m in (191,192)):
            col[np.abs(n[:,1])<.24]=coating(('715747',255))
        result.append((tri,col))
    for t in w.tiles:
        if t.kind=='base':patch.drop(t,np.isin(t.mid,list(objects)))
    patch.add(*(np.concatenate(v) for v in zip(*result)))
    patch.meta['flexible']=sum(len(v) for v,c in result)

def windows(w,patch):
    if w.id!='de_train':return
    # Only missing static glass from checked window meshes. This is not
    # the opaque industrial backing and not interactive or breakable glass.
    panes={52,53,56,58,130,452,453,454,455,456}
    tris=[]
    for i,k,p,m in w.raw_primitives():
        if m==365:
            import passenger
            assert w.leaves[m]=='train_locomotive_passenger_01_glass_01'
            v,f=w.geometry(i,p)
            tri=v[f]
            passenger.glass(patch,tri[normals(tri)[1]>1.e-6])
        if m not in panes:continue
        assert 'window' in w.leaves[m] and 'glass' in w.leaves[m]
        v,f=w.geometry(i,p)
        tri=v[f]
        n,area=normals(tri)
        valid=area>.000015
        if valid.any():tris.append(tri[valid])
    mesh=np.concatenate(tris)
    patch.add(mesh,coating(('426b76',137)),2)
    patch.meta['glass']=len(mesh)
