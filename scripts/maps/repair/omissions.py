"""Find whole material families lost in the shipping reduction.

Review candidates by hand. A flag is not permission to install a surface.
"""
from world import World,options,ids,write
from survey import Reference,directions,low_scene
from package import Patch
import numpy as np

def audit(w,patch,path,width):
    present=set(np.concatenate([t.mid for t in w.tiles]))
    missing=w.reference_materials(active_only=False)-present
    missing.update(k for k,s in enumerate(w.leaves) if 'blend_' in s and 'grime' in s and k not in present)
    if not missing:return
    ref=Reference(w,missing)
    if not ref.size:return
    low,_=low_scene(w,patch)
    rays=directions(width)
    per=max(1,151552//len(rays))
    count=np.zeros((4,len(w.leaves)),dtype='i')
    needed=np.zeros(ref.size,'u1')
    for start in range(0,len(w.eyes),per):
        eyes=w.eyes[start:start+per]
        d=np.tile(rays,(len(eyes),1))
        o=np.repeat(eyes,len(rays),axis=0)+d*.042
        i,a=ref.cast(o,d)
        sel=np.flatnonzero((i>=0)&(a<55))
        if not len(sel):continue
        hit=i[sel]
        j,b=low.cast(o[sel],d[sel])
        depth=a[sel]
        gap=b>depth+.32
        on=(j<0)
        for arr,ok in zip(count,(gap,on,on&(d[sel,1]<-.025),gap&(depth<8.))):
            arr+=np.bincount(ref.mid[hit[ok]],minlength=len(arr)).astype('i')
        needed[hit[gap]]=np.maximum(1,needed[hit[gap]])
        needed[hit[on]]=2
    m0=np.bincount(ref.mid,minlength=len(w.leaves))
    n=np.bincount(ref.mid[needed>0],minlength=len(w.leaves))
    rows=[[int(k),w.leaves[k],int(m0[k]),int(n[k]),*map(int,count[:,k])] for k in np.argsort(-count[0]) if count[0,k]>0]
    write(path/(w.id+'.json'),rows)
    print(w.id,len(rows),count.sum(1).tolist(),rows[:2],flush=True)

if __name__=='__main__':
    p=options()
    p.add_argument('--pack',default='data')
    p.add_argument('--dest',default='omissions')
    p.add_argument('--width',type=int,default=80)
    args=p.parse_args()
    for mid in ids(args):
        w=World(args,mid)
        patch=Patch.read(args.output/args.pack/(w.id+'.bin'),w)
        audit(w,patch,args.output/args.dest,args.width)
        del w,patch
