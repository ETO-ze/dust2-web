"""Classify GPU sky disagreements without counting a skyline as a hole.

Only consider pixels whose central rays intersect a surveyed, supporting,
opaque source face. Recast those rays against the actual packed positions
(without glass or the scenic horizon). Report single pixels and thin lines
separately from a 2x2 area. Never join different cameras or cubemap faces.
"""
from collections import Counter
from pathlib import Path
import gc
import numpy as np

from package import Patch
from sky_check import directions
from survey import low_scene
from world import World,options,ids,write

def coverage(points,pixels,side):
    # One spare row/column around each face prevents any seam wrapping.
    face,offset=np.divmod(pixels.astype('i8'),side*side)
    row,col=np.divmod(offset,side)
    span=side+1
    code=((points.astype('i8')*5+face)*span+row)*span+col
    assert len(np.unique(code))==len(code)
    # Use sort even when neighbouring camera IDs are very far apart.
    def at(delta):
        return np.isin(code+delta,code,kind='sort',assume_unique=True)
    east,south=at(1),at(span)
    blocks=east&south&at(span+1)
    single=~(east|south|at(-1)|at(-span))
    return single,blocks

def measure(scene,w,folder):
    root=w.args.output/folder
    candidates=[root/(w.id+suffix) for suffix in ('.npz','.track.npz')]
    files=[f for f in candidates if f.is_file()]
    assert len(files)==1,files
    with np.load(files[0]) as data:
        assert str(data['rev'])==w.rev and str(data['render'])==w.bin_hash
        samples=data['evidence']
        samples=samples[samples[:,4]!=0]
        side=int(data['side'])
        indices=samples[:,1]
        origins=data['eyes'][samples[:,0]]
        rays=directions(side,bool(data['upper']))[indices]
    if len(rays):
        start=origins+rays*(.045/np.max(abs(rays),axis=1))[:,None]
        h,_=scene.cast(start,rays)
        missing=samples[h<0]
    else:
        missing=samples
    p=missing[:,0]
    single,blocks=coverage(p,missing[:,1],side)
    top=Counter(p.tolist())
    materials=Counter(missing[:,3].tolist())
    return dict(survey=Path(folder).name,id=w.id,side=side,supported=len(samples),
                recastHit=len(samples)-len(p),missing=len(p),isolated=int(single.sum()),
                blocks=int(blocks.sum()),blockViews=len(set(p[blocks].tolist())),
                points=len(top),worst=top.most_common(6),byMaterial=materials.most_common(10))

if __name__=='__main__':
    p=options()
    p.add_argument('--pack',type=Path,required=True)
    p.add_argument('--evidence',required=True,action='append')
    p.add_argument('--dest',required=True)
    p.add_argument('--reject-blocks',action='store_true')
    args=p.parse_args()
    total=0
    for mid in ids(args):
        w=World(args,mid)
        patch=Patch.read(args.output/args.pack/(mid+'.bin'),w)
        scene,lookup=low_scene(w,patch)
        rows=[]
        for folder in args.evidence:
            row=measure(scene,w,folder)
            rows.append(row)
            total+=row['blocks']
            print(mid,row['survey'],'missing',row['missing'],'of',row['supported'],
                  'isolated',row['isolated'],'blocks',row['blocks'],'views',row['blockViews'],flush=True)
        write(args.output/args.dest/(mid+'.json'),rows)
        del w,scene,lookup,patch
        gc.collect()
    if args.reject_blocks and total:
        raise SystemExit(f'{total} 2x2 square(s) need inspection')
