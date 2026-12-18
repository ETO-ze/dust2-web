"""Independent diagnostic. A collision hit is evidence to review, not artwork."""
import numpy as np
import time
from world import World,Tree,read,write,options,ids,normals
from package import Patch
from survey import directions,low_scene

def colliders(w):
    root=w.d/'compiled'
    t=np.memmap(root/'physics.f32',dtype='<f4',mode='r').reshape(-1,3,3)
    mask=np.memmap(root/'physics-mask.u8',dtype='u1',mode='r')
    groups=read(root/'physics-groups.json')
    # A player clip and bullet-only glass need separate treatment. Neither is
    # a reason to add an opaque face. Leave masks for later examination.
    include=np.flatnonzero((mask&3)==3)
    return t,groups,include

def check(w,patch,width,target):
    tris,groups,indices=colliders(w)
    roots=np.asarray([entry['firstTriangle'] for entry in groups])
    physics=Tree(tris[indices])
    scene,_=low_scene(w,patch)
    ray=directions(width)
    per=max(1,196608//len(ray))
    flags=[]
    for start in range(0,len(w.eyes),per):
        eyes=w.eyes[start:start+per]
        o=np.repeat(eyes,len(ray),axis=0)
        d=np.tile(ray,(len(eyes),1))
        o+=d*.042
        i,a=scene.cast(o,d)
        sel=np.flatnonzero((i<0)&(d[:,1]<.18))
        if not len(sel):continue
        h,b=physics.cast(o[sel],d[sel])
        ok=(h>=0)&(b<48.)
        if ok.any():
            s=sel[ok]
            flags.append(np.stack((s//len(ray)+start,s%len(ray),indices[h[ok]],b[ok]),axis=1))
    flags=np.concatenate(flags) if flags else np.empty((0,4))
    point=flags[:,0].astype('i')
    direction=flags[:,1].astype('i')
    tri=flags[:,2].astype('i')
    group=np.searchsorted(roots,tri,side='right')-1
    depth=flags[:,3].astype('f')
    xyz=w.eyes[point]+ray[direction]*(.042+depth[:,None])
    down=ray[direction,1]<-.025
    normal=normals(tris[tri])[0]
    level=down&(np.abs(normal[:,1])>.7)
    count=np.bincount(group,minlength=len(groups))
    count_down=np.bincount(group[down],minlength=len(groups))
    count_level=np.bincount(group[level],minlength=len(groups))
    rows=[[int(g),groups[g]['name'],int(count[g]),int(count_down[g]),int(count_level[g])] for g in np.argsort(-count) if count[g]]
    write(target/(w.id+'.json'),dict(map=w.id,groups=rows,width=width,visible=len(flags),down=int(down.sum()),level=int(level.sum())))
    np.savez_compressed(target/(w.id+'.npz'),width=width,point=point,direction=direction,depth=depth,
                        xyz=xyz,group=group,tri=tri,normal=normal,down=down,level=level)
    print(w.id,'suspect',len(flags),int(down.sum()),int(level.sum()),'top groups',rows[:2],flush=True)

if __name__=='__main__':
    p=options()
    p.add_argument('--pack',default='data')
    p.add_argument('--dest',default='edges')
    p.add_argument('--width',type=int,default=116)
    args=p.parse_args()
    for mid in ids(args):
        w=World(args,mid)
        patch=Patch.read(args.output/args.pack/(w.id+'.bin'),w)
        check(w,patch,args.width,args.output/args.dest)
        del w,patch
