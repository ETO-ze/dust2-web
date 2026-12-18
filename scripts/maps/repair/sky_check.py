"""Match the WebGL background mask to the static opaque reference.

This is a separate observation from a CPU ray survey. In particular it can
see camera near-plane clipping, alpha testing, actual backface rules and
quantisation. A sky pixel, including one below eye level, is not itself a
defect. Keep non-sky physics witnesses separate for close manual review.
"""
import gc
import gzip
import json
import numpy as np
from collections import Counter
from world import World,Tree,options,ids,write
from survey import Reference
from edges import colliders
from seams import supporting_materials

def directions(side,upper=False):
    u,v=np.meshgrid((np.arange(side)+.5)*2/side-1,(np.arange(side)+.5)*2/side-1)
    a=np.ones_like(u)
    pole=[-u,a,-v] if upper else [-u,-a,v]
    rays=np.stack([[u,v,-a],[a,v,u],[-u,v,a],[-a,v,-u],pole])
    d=np.moveaxis(rays,1,-1).reshape(-1,3)
    return (d/np.linalg.norm(d,axis=1,keepdims=True)).astype('f')

def unpack(rows,start):
    groups=[len(r[1]) for r in rows]
    data=np.fromiter((n for r in rows for n in r[1]),dtype='i',count=sum(groups))
    if not len(data):return None
    size=data&511
    point=np.repeat(np.repeat(np.arange(len(rows),dtype='i')+start,groups),size)
    first=np.cumsum(size,dtype='i')-size
    ix=np.repeat((data>>9)-first,size)+np.arange(len(point),dtype='i')
    return point,ix

def check(w,path,dest):
    raw=json.loads(gzip.decompress((path/(w.id+'.json.gz')).read_bytes()))
    assert raw['id']==w.id and raw['sha']==w.bin_hash
    moving='moving' in raw
    upper=raw.get('upper',False)
    eyes=np.asarray(raw.get('moving',raw.get('stationary',w.eyes)),dtype='f')
    assert eyes.shape==(raw['points'],3) and np.isfinite(eyes).all()
    assert [r[0] for r in raw['results']]==(list(range(1,len(eyes)+1)) if moving else w.ids.tolist())
    ref=Reference(w)
    usable=supporting_materials(w)
    tri,groups,ids=colliders(w)
    physical=Tree(tri[ids])
    roots=np.asarray([entry['firstTriangle'] for entry in groups])
    solid=np.array(['sky' not in entry['name'] for entry in groups])
    rays=directions(raw['side'],upper)
    seen=0
    evidence=[]
    hints=[]
    for start in range(0,len(eyes),24):
        pair=unpack(raw['results'][start:start+24],start)
        if pair is None:continue
        p,ix=pair
        seen+=len(p)
        d=rays[ix]
        # Compare from the same clipped start as the cubemap projection.
        o=eyes[p]+d*(.045/np.max(np.abs(d),axis=1))[:,None]
        h,t=ref.cast(o,d)
        eligible=(h>=0)&(t<70.)
        if eligible.any():
            m=ref.mid[h[eligible]]
            evidence.append(np.column_stack((p[eligible],ix[eligible],h[eligible],m,usable[m])))
        todo=~eligible
        if todo.any() and not upper:
            f,r=physical.cast(o[todo],d[todo])
            k=np.searchsorted(roots,ids[f],side='right')-1
            ok=(f>=0)&(r<45.)&solid[k]
            if ok.any():
                hints.append(np.column_stack((p[todo][ok],ix[todo][ok],ids[f[ok]],k[ok],r[ok])))
    assert seen==raw['count']
    e=np.concatenate(evidence).astype('i') if evidence else np.empty((0,5),'i')
    a=np.concatenate(hints) if hints else np.empty((0,5))
    materials=Counter(e[:,3].tolist())
    other=Counter(a[:,3].astype(int).tolist())
    b=e[e[:,4]!=0]
    record={'id':w.id,'mode':raw['mode'],'moving':moving,'upper':upper,'playable':raw.get('playable',False),'side':raw['side'],'points':raw['points'],'pixels':raw['pixels'],
            'background':seen,'reference':len(e),'supported':len(b),'unique_faces':len(np.unique(b[:,2])),
            'affected_points':len(np.unique(b[:,0])),'other':len(a),
            'materials':[[i,w.leaves[i],n,bool(usable[i])] for i,n in materials.most_common()],
            'physics':[[i,groups[i]['name'],n] for i,n in other.most_common()]}
    write(dest/(w.id+'.json'),record)
    # Moving-camera detections are for independent inspection. They must
    # never get indexed using the fixed NAV eyes by the seam builder.
    name=w.id+('.track.npz' if moving else '.npz')
    np.savez_compressed(dest/name,evidence=e,other=a,side=raw['side'],upper=upper,eyes=eyes,
                        parts=ref.parts,rev=w.rev,render=w.bin_hash)
    print(w.id,seen,'sky',len(e),'reference',len(b),'support',len(a),'other',
          record['materials'][:2],record['physics'][:2],flush=True)

if __name__=='__main__':
    p=options()
    p.add_argument('--from-sky',required=True)
    p.add_argument('--dest',required=True)
    args=p.parse_args()
    for mid in ids(args):
        w=World(args,mid)
        check(w,args.output/args.from_sky,args.output/args.dest)
        del w
        gc.collect()
