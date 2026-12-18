"""Measure actual first hits independently of the occlusion builder."""
import numpy as np
from survey import directions

def samples(w,scene,ids,tri_cell,slot_count,width=112):
    rays=directions(width)
    per=max(1,187000//len(rays))
    # Slots for glazing/exterior geometry are intentionally absent from
    # the opaque ray scene, including any slots at the end of the stream.
    assert np.all((tri_cell>=0)&(tri_cell<slot_count))
    seen=np.zeros((len(w.eyes),slot_count),bool)
    first=len(ids)-1-len(tri_cell)
    assert first>=0 and np.all(ids[first:]==-1)
    for start in range(0,len(seen),per):
        eyes=w.eyes[start:start+per]
        d=np.tile(rays,(len(eyes),1))
        o=np.repeat(eyes,len(rays),axis=0)+d*.042
        result,_=scene.cast(o,d)
        i=np.flatnonzero(result>=first)
        seen[start+i//len(rays),tri_cell[result[i]-first]]=True
    return seen
