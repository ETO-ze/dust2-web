"""Shoot full spherical panoramas against two meshes from every audited NAV point."""
from pathlib import Path
import gc
import time
import numpy as np
from world import Tree,World,read,write,options,ids,normals
from embreex import rtcore_scene, mesh_construction

class Reference(Tree):
    """Index source data a chunk at a time. No intermediate .obj files."""
    def __init__(self, w,materials=None):
        if materials is None:materials=w.reference_materials()
        self.parts=[]
        self.scene=rtcore_scene.EmbreeScene()
        self.meshes=[]
        self.spans=[]
        start=0
        points=[]
        faces=[]
        off=0
        def flush():
            nonlocal points, faces, off
            if not points: return
            self.spans.append(self.parts[-len(points)][0])
            self.meshes.append(mesh_construction.TriangleMesh(self.scene,np.concatenate(points),np.concatenate(faces)))
            points,faces,off=[],[],0
        for i,k,p,m in w.raw_primitives():
            if m not in materials: continue
            v,f=w.geometry(i,p)
            self.parts.append((start,i,k,m,len(f)))
            start+=len(f)
            faces.append(f+off)
            points.append(v)
            off+=len(v)
            if off>380000: flush()
        flush()
        self.spans=np.asarray(self.spans+[0],dtype='i')
        self.parts=np.asarray(self.parts,dtype='i').reshape(-1,5)
        self.size=start
        self.owners=np.repeat(np.arange(len(self.parts),dtype='i'),self.parts[:,4])
        self.mid=self.parts[self.owners,3]
    def cast(self,o,d):
        a=self.scene.run(o,d,output=1)
        return a['primID']+self.spans[a['geomID']],a['tfar']

def directions(width):
    assert width>=16 and width%4==0
    height=width//2
    az=(np.arange(width)+.5)*np.pi*2/width
    el=(np.arange(height)+.5)*np.pi/height-np.pi/2
    a,e=np.meshgrid(az,el)
    return np.stack([np.cos(a)*np.cos(e),np.sin(e),np.sin(a)*np.cos(e)],axis=-1).reshape(-1,3).astype('f')

def low_scene(w,patch=None):
    tris=[]
    group=[]
    for t in w.tiles:
        if t.kind in ('wire','mask'): continue
        if patch and t.i in patch.paint:
            xyz,uv,color,f=patch.paint[t.i]
            tris.append(xyz[f])
            group.append(np.full(len(f),-1,dtype='i'))
            continue
        keep=np.ones(len(t.faces),bool)
        if patch: keep[patch.dropped(t)]=False
        tris.append(t.tri[keep])
        group.append(np.arange(t.offset,t.offset+len(t.faces),dtype='i')[keep])
    if patch:
        for tri in patch.triangles():
            tris.append(tri)
            group.append(np.full(len(tri),-1,dtype='i'))
    return Tree(np.concatenate(tris)),np.concatenate(group+[np.array([-1],dtype='i')])

def histogram(target,idx):
    if not len(idx):return
    i,c=np.unique(idx,return_counts=True)
    target[i]+=c.astype(target.dtype)

def survey(w,path,width=80,patch=None,report_only=False):
    record=patch is None and not report_only
    started=time.perf_counter()
    path.mkdir(parents=True,exist_ok=True)
    ref=Reference(w)
    low,low_ids=low_scene(w,patch)
    rays=directions(width)
    dim=len(rays)
    per=max(2,131072//dim)
    print(w.id,'stand points',len(w.eyes),'reference',ref.size,'compiled',round(time.perf_counter()-started,1),flush=True)
    if record:
        high=np.zeros((3,ref.size),dtype='u2')
        count=sum(len(t.faces) for t in w.tiles)
        base=np.zeros((3,count),dtype='i')
    points=[]
    rejected=[]
    n=len(w.names)
    witness=np.zeros((5,n),dtype='i')
    for offset in range(0,len(w.eyes),per):
        eyes=w.eyes[offset:offset+per]
        o=np.repeat(eyes,dim,axis=0)
        d=np.tile(rays,(len(eyes),1))
        o+=d*.042
        h,b=ref.cast(o,d)
        i,a=low.cast(o,d)
        j=low_ids[i]
        solid=(h>=0)&(b<70.)
        # A missing nearer layer, a completely open seam and a collapsed
        # triangle stretching across free space are different kinds of work.
        gap=solid&(a>b+.245)
        sky=solid&(i<0)
        bad=(a<30)&(a+.28<b)
        down=d[:,1]<-.025
        leak=sky&down
        eye=solid&(b<24)&(d[:,1]<.18)&(d[:,1]>-.75)
        if record:
            for arr,mask in zip(high,(solid,gap,sky)):
                histogram(arr,h[mask])
            for arr,mask in zip(base,((a<45),bad,bad&(b>70))):
                histogram(arr,j[mask&(j>=0)])
        for arr,mask in zip(witness,(solid,gap,sky,leak,gap&eye)):
            arr+=np.bincount(ref.mid[h[mask]],minlength=n).astype('i')
        counts=np.array([mask.reshape(len(eyes),dim).sum(1) for mask in (sky,leak,gap,gap&eye,bad,(i<0)&down)]).T
        weights=(gap*1.+leak*4.+bad*.5+sky*2.)/(1.+np.minimum(a,b)*.15)
        ring=weights.reshape(len(eyes),width//2,width)
        weight=ring.sum(1)
        peak=sum(np.roll(weight,k,axis=1) for k in range(-width//12,1+width//12)).argmax(1)
        for k,row in enumerate(counts):
            points.append([int(w.ids[offset+k]),*map(int,row),int(peak[k])])
        # Record actual unequal rays for later inspection, without keeping
        # nine whole reference scenes resident or shipping them in the game.
        if record:
            mask=sky|((gap|bad)&(np.minimum(a,b)<22))
            ii=np.flatnonzero(mask)
            if len(ii):
                rejected.append(np.rec.fromarrays([(offset+ii//dim).astype('u2'),(ii%dim).astype('u2'),
                    h[ii].astype('i'),j[ii].astype('i'),a[ii].clip(0,1e4).astype('f2'),b[ii].clip(0,1e4).astype('f2')],
                    names='point,ray,hi,lo,before,ref'))
    totals=np.sum(np.array(points)[:,1:-1],axis=0)
    labels=['open','openDown','further','eye','closer','downAll']
    row={'map':w.id,'source':w.rev,'render':w.bin_hash,'standPoints':len(w.eyes),'rays':len(w.eyes)*dim,
         'width':width,'columns':['id',*labels,'peak'],'totals':dict(zip(labels,map(int,totals))),
         'points':points,'materials':[[int(k),w.leaves[k],*map(int,witness[:,k])] for k in np.argsort(-witness[2]) if witness[0,k]>0],
         'seconds':round(time.perf_counter()-started,2)}
    write(path/(w.id+'.json'),row)
    print(w.id, row['totals'],row['seconds'],'seconds',flush=True)
    if record:
        np.savez_compressed(path/(w.id+'.npz'),ref=ref.parts,high=high,base=base,
            rejected=np.concatenate(rejected) if rejected else np.empty(0),width=width,rev=w.rev,render=w.bin_hash)
    return row

if __name__=='__main__':
    p=options()
    p.add_argument('--width',type=int,default=80)
    p.add_argument('--patch',type=Path)
    p.add_argument('--report-only',action='store_true',help='Skip the build inputs for independent audits')
    args=p.parse_args()
    for mid in ids(args):
        w=World(args,mid)
        patch=None
        if args.patch:
            from package import Patch
            patch=Patch.read(args.patch/(mid+'.bin'),w)
        survey(w,args.output,args.width,patch,args.report_only)
        del w,patch
        gc.collect()
