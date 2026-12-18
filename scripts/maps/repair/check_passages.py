"""Find player-only obstructions without nearby visible geometry.

This is a diagnostic, not a mesh generator. A distant sky opening, an open
grille or a dynamic door can be entirely intentional. Confirm any change
using the original entity/PHYS evidence and a stepPlayer regression.
"""
import gc
import hashlib
import subprocess
from pathlib import Path
import numpy as np
from world import HERE, World, Tree, read, write, ids, options
from package import Patch
from survey import low_scene


def collision(w):
    # The same decoder as the game verifies all five hashes. Use the compact
    # source indices so reports still refer to the full, sealed triangle IDs.
    raw=subprocess.check_output(['node','--input-type=module','-e',"""
      import {loadPrivatePhysics} from './load-private-physics.mjs';
      const {sourceTriangles:t}=loadPrivatePhysics(process.argv[1]);
      process.stdout.write(Buffer.from(t.buffer,t.byteOffset,t.byteLength));
      """,str(w.d.resolve())],cwd=HERE.parent)
    idx=np.frombuffer(raw,dtype='<u4')
    folder=w.d/'compiled'
    tri=np.memmap(folder/'physics.f32',dtype='<f4',mode='r').reshape(-1,3,3)
    return Tree(tri[idx]),idx,read(folder/'physics-groups.json')


def radial(w,patch,target,width=96):
    scene,_=low_scene(w,patch)
    hull,indices,groups=collision(w)
    starts=np.asarray([e['firstTriangle'] for e in groups])
    angle=np.arange(width)*2*np.pi/width
    vec=np.stack((np.sin(angle),np.zeros(width),np.cos(angle)),axis=-1).astype('f')
    # Angles share a foot position. Look above normal step height and near
    # the knees, chest and head. Left/right probes reject narrow silhouettes.
    levels=np.array([.30,.49,.80,1.08,1.38,1.63],dtype='f')
    foot=np.asarray([[p['x'],p['y'],p['z']] for p in w.stands],dtype='f')
    hits=[]
    for start in range(0,len(foot),160):
        p=foot[start:start+160]
        n=len(p)
        shape=(n,width,len(levels))
        o=np.broadcast_to(p[:,None,None,:],(*shape,3)).copy()
        o[:,:,:,1]+=levels
        d=np.broadcast_to(vec[None,:,None,:],o.shape).reshape(-1,3)
        o=o.reshape(-1,3)
        i,a=hull.cast(o,d)
        j,b=scene.cast(o,d)
        mask=((i>=0)&(a>=.13)&(a<6.2)&(b>a+.56)).reshape(shape)
        mask&=(mask.sum(2)>=2)[:,:,None]
        sel=np.flatnonzero(mask.ravel())
        if not len(sel):continue
        offsets=d[sel][:,[2,1,0]]*np.array([-.176,0,.176],dtype='f')
        valid=np.ones(len(sel),bool)
        for side in (-1,1):
            origins=o[sel]+offsets*side
            _,dv=scene.cast(origins,d[sel])
            _,dp=hull.cast(origins,d[sel])
            valid&=(dv>a[sel]+.48)&(np.abs(dp-a[sel])<.32)
        ids=sel[valid]
        view,direction,level=np.unravel_index(ids,shape)
        blocked=o[ids]+d[ids]*a[ids,None]
        hits.append(np.stack([view+start,direction,level,indices[i[ids]],a[ids],*blocked.T],axis=1))
    data=np.concatenate(hits) if hits else np.empty((0,8))
    point,ray,level,source=data[:,:4].astype('i').T
    group=np.searchsorted(starts,source,side='right')-1
    distance=data[:,4]
    xyz=data[:,5:8]
    # A candidate must span at least two levels. Aggregate viewpoints behind
    # each obstruction so that one large boundary doesn't hide a smaller one.
    same,first,inverse,count=np.unique(point*width+ray,return_index=True,return_inverse=True,return_counts=True)
    order=first[np.argsort(-(count/(distance[first]+1)),kind='stable')]
    rows=[]
    occupied=set()
    for h in order:
        vertical=int(count[inverse[h]])
        if vertical<2:continue
        g=int(group[h])
        x,y,z=xyz[h]
        cell=(g,round(x/2),round(y/2),round(z/2))
        if cell in occupied:continue
        occupied.add(cell)
        pid=int(point[h])
        eye=w.eyes[pid]
        aim=xyz[h].copy()
        aim[1]=max(aim[1],eye[1]-.36*distance[h])
        rows.append(dict(id=int(w.ids[pid]),eye=eye.tolist(),target=aim.tolist(),fov=77,group=g,
                    name=groups[g]['name'],source=int(source[h]),levels=vertical,
                    distance=round(float(distance[h]),3),hit=xyz[h].round(3).tolist()))
    policy=hashlib.sha256((w.d/'entity-collision-policy.json').read_bytes()).hexdigest()
    write(target/(w.id+'.json'),dict(map=w.id,policySha256=policy,points=len(w.eyes),
                                     rays=len(w.eyes)*width*len(levels),candidates=rows))
    print(w.id,len(rows),'suspect cells,',len({v['group'] for v in rows}),'groups',flush=True)

if __name__=='__main__':
    p=options()
    p.add_argument('--pack',type=Path,required=True)
    p.add_argument('--dest',required=True)
    p.add_argument('--width',type=int,default=96)
    args=p.parse_args()
    if not 16<=args.width<=512:p.error('use 16 to 512 directions')
    for mid in ids(args):
        w=World(args,mid)
        radial(w,Patch.read(args.pack/(mid+'.bin'),w),args.output/args.dest,args.width)
        del w
        gc.collect()
