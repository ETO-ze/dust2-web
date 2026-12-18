"""Reconstruct missing sill, floor, roof and edge pieces at source depth.

Use the surveyed silhouettes as witnesses. No large planes underneath the
world and no hole filling across a natural opening or a moving entrance.
"""
import re
from pathlib import Path
import numpy as np
from world import normals,World,options,ids,read
from survey import Reference,directions,low_scene
from package import Patch


def supporting_materials(w):
    return np.array([bool(re.search('asphalt|diamondplate|gravel_grass|concrete|floor|paving|roof|stone|wall|trim|drain|curb|plaster|ceiling|sidewalk|cobble|road|brick',s)) or not re.search(
        r'grass|foliage|shrub|brushcard|leaf|leaves|(?:^|_)trees?(?:_|$)|waterfall|cable|wires?|paper|decals?|grime|signage|lamp_glow|electrical_wire|dustpile|rubble|gravel_pile|_transparent|_alpha|_cards?|chainlink_fence_wire',s)
        for s in w.leaves])

def perspective(row, width):
    eye=np.asarray(row[:3])
    look=np.asarray(row[3:6])-eye
    unit=lambda v:v/np.linalg.norm(v)
    forward=unit(look)
    right=unit(np.cross(forward,[0.,1.,0.]))
    up=unit(np.cross(right,forward))
    height=width*9//16
    scale=np.tan(np.deg2rad(row[6]*.5))*2/height
    across=(np.arange(width)+.5-width*.5)[:,None]*scale*right
    for y in range(0,height,112):
        rise=(height*.5-.5-np.arange(y,min(y+112,height)))[:,None,None]*scale*up
        rays=(forward+across+rise).reshape(-1,3)
        d=(rays/np.linalg.norm(rays,axis=1,keepdims=True)).astype('f')
        yield eye.astype('f')+.042*d,d

def collect(w,patch,files,widths,detail=1024,*,contacts=False):
    ref=Reference(w)
    low,oldid=low_scene(w,patch)
    allowed=supporting_materials(w)
    flat=np.array([bool(re.search('floor|stair|ground|sand|stone|concrete|walkway|plaster|curb|timber|reinforced|road|brick|paving|pavement|roof|curbs|plank|step|asphalt|tile|wall|deck',s)) for s in w.leaves])
    totals=np.zeros(5,dtype=np.int64)
    needs=np.zeros(ref.size,'u1')
    # Also keep diagnostics for unbacked downward rays. Most are intentional
    # map edges. Do not fill them without another source of geometry.
    unbacked=[]
    for width in widths:
        rays=directions(width)
        if contacts:
            # Re-run against the actual encoded mesh. The 1 mm prop grid
            # can expose hairline gaps at the feet of frames and on slopes.
            # Only accept downward misses backed by an opaque source face.
            rays=rays[rays[:,1]<-.015]
        per=max(1,196608//len(rays))
        for offset in range(0,len(w.eyes),per):
            eyes=w.eyes[offset:offset+per]
            d=np.tile(rays,(len(eyes),1))
            o=np.repeat(eyes,len(rays),axis=0)
            o+=d*.042
            i,a=low.cast(o,d)
            down=(d[:,1]<-.015)
            empty=i<0
            test=empty if contacts else empty|(down&(a>2.1))
            if not test.any():
                totals[0]+=len(i)
                continue
            h,b=ref.cast(o[test],d[test])
            e=empty[test]
            miss=e&(h>=0)&(b<75.)
            floor=(~e)&(h>=0)&(b<19.)&(a[test]>b+1.05)&flat[ref.mid[h]]
            open_down=e&(h<0)&down[test]
            if open_down.any() and width==widths[0]:
                ix=np.flatnonzero(test)[open_down]
                unbacked.append(np.stack((ix//len(rays)+offset,ix%len(rays)),axis=1).astype('<u2'))
            needs[h[floor]]=np.maximum(needs[h[floor]],1)
            needs[h[miss]]=2
            totals+=np.array([len(i),miss.sum(),(miss&down[test]).sum(),floor.sum(),open_down.sum()])
    # At rail feet, door angles and stone courses a two-pixel slit can
    # disappear in a coarsely sampled panorama. Recheck these lines at
    # native perspective and retain only genuine missing solid faces.
    if detail and not contacts:
        for row in read(Path(__file__).with_name('probes.json'))[w.id]:
            for o,d in perspective(row,detail):
                i,_=low.cast(o,d)
                test=i<0
                totals[0]+=len(i)
                if not test.any():continue
                h,b=ref.cast(o[test],d[test])
                miss=(h>=0)&(b<75.)
                needs[h[miss]]=2
                totals[1]+=miss.sum()
                totals[2]+=(miss&(d[test,1]<-.015)).sum()
    if w.id=='de_inferno' and not contacts:
        # The masonry trench by the street has many short, deep stone
        # returns. Retain the complete inner courses of this small section,
        # including facets seen only at crouch height along the rim.
        lo=np.array([6.61,.14,-19.15])
        hi=np.array([10.76,2.17,-14.74])
        for start,i,k,m,total in ref.parts:
            if m not in (376,587,593,623,625):continue
            p=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][k]
            v,f=w.geometry(i,p)
            if (v.min(0)>hi).any() or (v.max(0)<lo).any():continue
            t=v[f]
            relevant=((t.min(1)<=hi)&(t.max(1)>=lo)).all(1)
            needs[start+np.flatnonzero(relevant)]=2
    needs[~allowed[ref.mid]]=0
    ix=np.flatnonzero(needs)
    files.mkdir(exist_ok=True,parents=True)
    np.savez_compressed(files/(w.id+'.npz'),rev=w.rev,render=w.bin_hash,widths=widths,detail=detail,parts=ref.parts,
        needed=ix.astype('i'),level=needs[ix],totals=totals,
        unbacked=np.concatenate(unbacked) if unbacked else np.empty((0,2),'u2'))
    print(w.id,'witnesses',totals.tolist(),len(ix),'unique triangles',flush=True)

def expand(v,f,required,level,mat):
    # On dense roof relief keep each new overhead hit verbatim, without
    # growing speculative neighbours around it. Earlier witnesses still
    # carry their adjacency policy regardless of capture order.
    exact=required[level==3]
    required=required[level!=3]
    if not len(required):return f[exact]
    level=level[level!=3]
    mask=np.zeros(len(f),dtype=bool)
    mask[required]=True
    # Follow real adjacency across UV splits. Very large fabric/plant meshes
    # must not grow an entire wall from an unrelated strip elsewhere.
    # The stacked terracotta drip edges share many repeated corners. Add
    # only triangles across a witnessed edge, never a whole ornamental run
    # because it happens to share two vertices from unrelated observations.
    if mat=='roofkit01_trim_01_base':
        weld=np.unique(np.rint(v*1000).astype('i').view('V12'),return_inverse=True)[1].ravel()
        a=weld[f].astype('i8')
        b=np.roll(a,1,axis=1)
        edges=np.minimum(a,b)*len(v)+np.maximum(a,b)
        # On the hidden undersides of the curved lips, tiny unwitnessed
        # bevels alone account for tens of thousands of faces. Every direct
        # sample, including those on a bevel, stays at its original depth.
        _,area=normals(v[f])
        adjacent=np.isin(edges,edges[required[level==2]].ravel(),kind='sort').any(1)
        mask|=adjacent&(area>=.003)
        mask[exact]=True
        return f[mask]
    solid=bool(re.search('step|floor|curb|paving|ceiling|sidewalk|plaster|concrete|road|ground|plywood|stone|brick|wall|roof|tiles|sand|asphalt',mat))
    if len(f)<=16 or (solid and len(f)<100 and np.any(level==2)):
        mask[:]=True
    else:
        weld=np.unique(np.rint(v*1000).astype('i').view('V12'),return_inverse=True)[1].ravel()
        wf=weld[f]
        touch=np.zeros(len(v),bool)
        touch[wf[mask]]=True
        if len(f)<1500:
            mask|=touch[wf].sum(1)>=2
        else:
            # Do not pull entire carvings or bevel chains into a crack.
            mask|=touch[wf].all(1)
            if solid and np.any(level==2):
                # Extend one real edge past each open seam. Do not expand
                # hits from distant differences in detail alone (level 1).
                touch.fill(False)
                touch[wf[required[level==2]]]=True
                mask|=touch[wf].sum(1)>=2
    mask[exact]=True
    return f[mask]

# Complete the two bonded wall leaves and masonry courses close to the
# canal (including the far side of the corner), the floor/wall junction
# in the decontamination room and both lips on the turbine walkway. These
# are measured source nodes, not sheets stretched over the bounding box.
CONTACTS={
    # The two lower courses share a sub-mm edge with the paving at
    # point 1686 and along CT-B. Preserve both under the quantized finish.
    'de_anubis':{3020:340,3268:352,3227:352,3009:338,1241:254,1242:254},
    'de_nuke':{832:139,962:149,1158:158,3435:119,3514:223,
               1255:166,1286:166,1263:166,1258:166,617:107,623:107,630:105,605:105,602:105},
    # Close the 32-sided drain below the frame and the sill on the T to B
    # approach. Keep the adjacent concrete and plaster at the sampled extent.
    'de_cache':{3755:601,5136:127,2637:418,2525:418,2499:418,2211:356,
                1401:200,3582:587},
    'de_mirage':{965:159,2697:109,1070:165,2937:311,1890:230,1963:230,1997:230,1060:165,2107:243},
    'de_dust2':{1009:341},
}

def witnesses(w,files):
    with np.load(files/(w.id+'.npz')) as data:
        assert str(data['rev'])==w.rev and str(data['render'])==w.bin_hash
        level=data['level']
        if 'deltas' in data:
            assert int(data['schema'])==1
            required=np.cumsum(data['deltas'],dtype='i')
        else:required=data['needed']
        parts=data['parts']
        extra=int(data.get('extraFaces',0))
    assert len(required)==len(level) and np.isin(level,[1,2,3]).all()
    assert np.all(np.diff(required)>0)
    assert not len(required) or (0<=required[0] and required[-1]<parts[-1,0]+parts[-1,4])
    # Pixel-accurate background witnesses can find edges too thin for
    # regular spherical sampling. Only merge exact, revision-matched faces
    # with an opaque reference. A physics-only hit is not a repair.
    # Both types record source indices. Route cameras have their own eye
    # positions, so keep them separate from returns.install's NAV lookups.
    captures=[(folder,'.npz') for folder in (getattr(w.args,'sky_evidence',None) or [])]
    captures.extend((folder,'.track.npz') for folder in (getattr(w.args,'track_evidence',None) or []))
    for folder,suffix in captures:
        with np.load(w.args.output/folder/(w.id+suffix)) as gl:
            assert str(gl['rev'])==w.rev and str(gl['render'])==w.bin_hash
            assert np.array_equal(parts,gl['parts'])
            e=gl['evidence']
            found=e[e[:,4]!=0,2]
            if not len(found): continue
            assert found.min()>=0 and found.max()<parts[-1,0]+parts[-1,4]
            merged=np.union1d(required,found)
            grades=np.full(len(merged),3,'u1')
            grades[np.searchsorted(merged,required)]=level
            if not (w.id in ('de_inferno','de_train') and gl.get('upper',False)):
                grades[np.searchsorted(merged,found)]=2
            extra+=len(merged)-len(required)
            required,level=merged,grades
    # A later structural pass can expose an edge formerly hidden underneath
    # a misplaced triangle. Keep the actual hit and existing grades; do not
    # expand speculative neighbours of distant relief or overhead cables.
    for folder in getattr(w.args,'extra_survey',None) or ():
        with np.load(w.args.output/folder/(w.id+'.npz')) as survey:
            assert str(survey['rev'])==w.rev and str(survey['render'])==w.bin_hash
            assert np.array_equal(survey['parts'],parts)
            found=survey['needed'][survey['level']==2]
        if not len(found):continue
        assert found.min()>=0 and found.max()<parts[-1,0]+parts[-1,4]
        merged=np.union1d(required,found)
        grades=np.full(len(merged),3,'u1')
        grades[np.searchsorted(merged,required)]=level
        extra+=len(merged)-len(required)
        required,level=merged,grades
    return parts,required,level,extra

def install(w,patch,palette,files):
    parts,required,level,extra=witnesses(w,files)
    patch.meta['extraFaces']=extra
    seq=np.searchsorted(required,parts[:,0])
    batch=[]
    expected=CONTACTS.get(w.id,{})
    retained=set()
    for n,(first,i,k,m,total) in enumerate(parts):
        x,y=seq[n],seq[n+1] if n+1<len(seq) else len(required)
        complete=expected.get(i)==m
        if x==y and not complete:continue
        p=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][k]
        v,f=w.geometry(i,p)
        assert len(f)==total and p['material']==m
        if complete:
            retained.add(i)
            selected=f
        else:
            selected=expand(v,f,required[x:y]-first,level[x:y],w.leaves[m])
        # Keep each witnessed source triangle. Even a submillimetre reduction
        # can drop an open, one-sided sheet with a zero-volume error metric.
        batch.append((m,(i,k),v,selected,0.,1.,0))
    if not batch:return
    triangles=[];colors=[]
    for m,source,v,selected,*_ in batch:
        tri=v[selected]
        n,area=normals(tri)
        keep=area>1.e-6
        if not keep.any():continue
        tri=tri[keep]
        rgba=np.broadcast_to(palette.palette[m],(len(tri),4)).copy()
        gain=(.82+.12*np.abs(n[keep,1]))[:,None]
        rgba[:,:3]=np.rint(rgba[:,:3]*gain)
        triangles.append(tri)
        colors.append(rgba)
    assert retained==set(expected),(w.id,set(expected)-retained)
    merged=np.concatenate(triangles)
    patch.add(merged,np.concatenate(colors),1)
    patch.meta['backing']=len(merged)

if __name__=='__main__':
    p=options()
    p.add_argument('--widths',default='80,116,144,216')
    p.add_argument('--detail',type=int,default=1024)
    p.add_argument('--stage',default='seams')
    p.add_argument('--pack',default='data')
    p.add_argument('--contacts',action='store_true',
                   help='additional downward checks on a packed, sealed build')
    p.add_argument('--unsealed',action='store_true',
                   help='ignore earlier depth backing when surveying a repaired map')
    args=p.parse_args()
    for mid in ids(args):
        w=World(args,mid)
        current=Patch.read(args.output/args.pack/(mid+'.bin'),w)
        if args.unsealed:
            current.layers.pop(1,None)
        collect(w,current,args.output/args.stage,list(map(int,args.widths.split(','))),
                0 if args.contacts else args.detail,contacts=args.contacts)
        del w, current
