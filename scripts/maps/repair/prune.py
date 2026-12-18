"""Cull unseen internal fasteners conservatively, never re-simplify silhouettes."""
import numpy as np
from survey import low_scene,directions
from world import normals,World,options,ids
from package import Patch

def eye_samples(w):
    points=[w.eyes]
    for ladder in w.ladders:
        n=ladder['normal']
        points.append(np.linspace(ladder['bottom'],ladder['top'],22)+np.array([n[0]*.38,.44,n[1]*.38]))
    for team in ('T','CT'):
        points.append([[v['x'],v['y']+1.36,v['z']] for v in w.cfg['spawns'][team]])
    return np.concatenate(points).astype('f')

def trim(w,patch,width=136,debug=False):
    # Only the refitted geometry. Never prune the old board, additions or seals.
    if not patch.layers.get(0) or sum(len(t) for t,c in patch.layers[0])<60000:return
    assert set(patch.layers)=={0}
    tree,old_id=low_scene(w,patch)
    tri,col=(np.concatenate(z) for z in zip(*patch.layers[0]))
    base=len(old_id)-1-len(tri)
    assert base>=0 and np.all(old_id[base:]==-1)
    rays=directions(width)
    hit=np.zeros(len(tri),bool)
    per=max(1,167000//len(rays))
    eyes=eye_samples(w)
    for j in range(0,len(eyes),per):
        o=np.repeat(eyes[j:j+per],len(rays),axis=0)
        d=np.tile(rays,(len(eyes[j:j+per]),1))
        h,t=tree.cast(o+d*.035,d)
        hit[h[h>=base]-base]=True
    # Retain the full edge neighbourhood of every observation, along with
    # unused open walls and long strips. Weld across separate UV islands.
    q=np.rint(tri.reshape(-1,3)*1000).astype('i')
    _,first,k=np.unique(q.view('V12'),return_inverse=True,return_index=True)
    k=k.reshape(-1,3)
    mask=np.zeros(int(k.max())+1,bool)
    mask[k[hit]]=True
    shared=mask[k].sum(1)
    n,area=normals(tri)
    span=np.ptp(tri,axis=1).max(axis=1)
    # Remove only whole tiny disconnected components. Taking a few faces
    # from a closed part leaves holes, especially in tyre walls, balusters
    # and the bevels of carved stone seen at a shallow angle.
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    a=k[:,[0,1]].ravel()
    b=k[:,[1,2]].ravel()
    graph=coo_matrix((np.ones(len(a),dtype='u1'),(a,b)),shape=(len(mask),len(mask)))
    count,component=connected_components(graph,directed=False)
    group=component[k[:,0]]
    observed=np.zeros(count,dtype=bool)
    observed[group[hit]]=True
    surface=np.bincount(group,weights=area,minlength=count)
    extent=np.zeros(count,dtype='f')
    for dim in range(3):
        lo=np.full(count,np.inf,dtype='f')
        hi=-lo
        np.minimum.at(lo,component,q[first,dim])
        np.maximum.at(hi,component,q[first,dim])
        extent=np.maximum(extent,hi-lo)
    keep=(observed|(surface>=.009)|(extent>195.))[group]
    if debug:
        print(w.id,len(tri),hit.sum(),(shared>=1).sum(),keep.sum(),((shared>=2)|(area>=.003)|(span>.42)).sum())
    patch.layers[0]=[(tri[keep],col[keep])]
    patch.meta['internal']=int((~keep).sum())

if __name__=='__main__':
    p=options()
    p.add_argument('--pack',default='data')
    args=p.parse_args()
    for mid in ids(args):
        w=World(args,mid)
        patch=Patch.read(args.output/args.pack/(mid+'.bin'),w)
        patch.layers.pop(1,None)
        trim(w,patch,debug=True)
        del patch,w
