"""Archive the reviewed source-face numbers, not the multi-gigabyte captures.

The output can be passed directly to build.py --seams. Relative evidence
paths resolve under the survey directory. Every capture must describe the
same map export and index ordering. No image, model or user path is stored.
"""
import gc
from pathlib import Path
import numpy as np

import returns
import seams
from world import World,options,ids

def freeze(w,folder):
    parts,required,level,extra=seams.witnesses(w,w.args.output/w.args.seams)
    with np.load(w.args.output/'baseline'/(w.id+'.npz')) as survey:
        assert str(survey['rev'])==w.rev and str(survey['render'])==w.bin_hash
        assert np.array_equal(survey['ref'],parts)
    deltas=np.diff(required,prepend=0).astype('<u4')
    assert np.array_equal(np.cumsum(deltas,dtype='i'),required)
    data=dict(rev=w.rev,render=w.bin_hash,schema=1,parts=parts,deltas=deltas,
              level=level,extraFaces=extra)
    result=returns.witnesses(w)
    if result is not None:
        _,return_parts,enabled=result
        data.update(returnParts=return_parts,returnFaces=np.flatnonzero(enabled).astype('<i4'))
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/(w.id+'.npz')
    assert path.resolve()!=(w.args.output/w.args.seams/path.name).resolve()
    np.savez_compressed(path,**data)
    print(w.id,len(required),'faces,',extra,'from additional views,',path.stat().st_size,'bytes',flush=True)

if __name__=='__main__':
    p=options()
    p.add_argument('--seams',required=True)
    p.add_argument('--sky-evidence',action='append')
    p.add_argument('--track-evidence',action='append')
    p.add_argument('--extra-survey',action='append',help='follow-up ray surveys of repaired geometry')
    p.add_argument('--dest',type=Path,required=True)
    args=p.parse_args()
    for mid in ids(args):
        freeze(World(args,mid),args.dest)
        gc.collect()
