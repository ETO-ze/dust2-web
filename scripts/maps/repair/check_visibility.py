"""An independent set of sight lines, including lowered and raised eyes."""
from world import World,options,ids,write
from package import Patch
from visibility import samples
from occluders import key
from survey import low_scene
import numpy as np

def verify(w,patch,width):
    if not patch.visibility:return dict(map=w.id,zones=0)
    scene,lookup=low_scene(w,patch)
    slots=[(kind,len(t)) for kind,parts in patch.layers.items() for t,_ in parts]
    assert len(slots)==patch.allowed.shape[1]
    owner=np.repeat(np.arange(len(slots)),[0 if kind in (2,3,5) else n for kind,n in slots])
    rows={int(k):v for k,v in zip(patch.zones,patch.allowed)}
    all_visible=np.ones(patch.allowed.shape[1],dtype=bool)
    original=w.eyes.copy()
    checks=[]
    try:
        for height in [0.,-.51,.56]:
            w.eyes=original.copy()
            w.eyes[:,1]+=height
            expected=np.stack([rows.get(int(k),all_visible) for k in key(w.eyes)])
            observed=samples(w,scene,lookup,owner,len(slots),width)
            errors=np.column_stack(np.where(observed&~expected))
            checks.append(dict(height=height,measured=int(observed.sum()),missed=len(errors),
                               examples=errors[:6].tolist()))
    finally:
        w.eyes=original
    return dict(map=w.id,zones=len(rows),checks=checks)

if __name__=='__main__':
    p=options()
    p.add_argument('--pack',default='data')
    p.add_argument('--dest',default='visibility-check')
    p.add_argument('--width',type=int,default=124)
    args=p.parse_args()
    failed=0
    for mid in ids(args):
        w=World(args,mid)
        patch=Patch.read(args.output/args.pack/(w.id+'.bin'),w)
        verdict=verify(w,patch,args.width)
        print(verdict,flush=True)
        write(args.output/args.dest/(mid+'.json'),verdict)
        failed+=sum(row['missed'] for row in verdict.get('checks',[]))
        del patch,w
    if failed:raise SystemExit('Visibility set missed '+str(failed)+' observations')
