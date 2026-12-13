"""Stitch inset canopy edges to measured masonry. Leave open passages alone."""
import numpy as np

def fit_arcade_paving(points,ix,enabled,rgba,drop,stats):
    """Follow the open tiled floor boundary, never extend the playable area."""
    # Clockwise outline. The two new corners sit under the existing baseboard.
    # The left end is the measured edge of a neighbouring textured tile batch.
    outline=np.array([(10.516,0,9.678),(13.005,.052,16.256),
        (13.005,0,14.071),(26.010,0,13.258),(26.010,-.003,15.443),
        (28.854,0,15.849),(31.699,.016,16.256),(31.699,0,10.560),
        (13.005,0,10.030)])
    faces=np.array([[0,1,2],[0,2,8],[8,2,3],[8,3,7],
                    [7,3,4],[7,4,5],[7,5,6]])
    refs=np.zeros(len(outline),dtype=int)
    for j in range(1,7):
        hits=np.flatnonzero((enabled==21)&(abs(points-outline[j])<.0016).all(axis=1))
        if len(hits)!=1:return False
        refs[j]=hits[0]
    available=np.flatnonzero(drop)
    free=np.setdiff1d(ix[drop],ix[~drop])
    if len(available)<len(faces) or len(free)<3:
        raise ValueError('No free floor slots in the reviewed arcade mesh')
    slots=free[:3]
    refs[[0,7,8]]=slots
    points[slots]=outline[[0,7,8]]
    rgba[slots]=rgba[refs[2]]
    enabled[slots]=21
    ix[available[:len(faces)]]=refs[faces]
    drop[available[:len(faces)]]=False
    stats['paving_patches']+=len(faces)
    return True


def fit_portal_keys(points,enabled,stats):
    """Widen the base of each witnessed keystone, within the existing lintel."""
    x,y,z=points.T
    changed=False
    for center,depth in ((16.256,-18.948),(16.282,-7.569)):
        key=(enabled==3)&(abs(abs(x-center)-.141)<.002)&(abs(abs(z-depth)-.121)<.002)
        feet=key&(abs(y-5.355)<.002)
        crown=key&(abs(y-7.100)<.002)
        if feet.sum()!=4 or crown.sum()!=4:continue
        x[feet]=center+np.sign(x[feet]-center)*.232
        y[feet]=5.214
        stats['portal_keys']+=1
        changed=True
    return changed


def repair_arcade_returns(points,ix,enabled,drop,stats):
    """Repair only the two surveyed masonry returns, in world metres.

    Match the complete corner and its edge connectivity before changing a
    vertex. A wall on the other side of an opening is never used as a target.
    """
    if not np.any(enabled==1):
        return False
    active=ix[~drop]
    def anchor(x,y,z):
        hits=np.flatnonzero((enabled==1)&(np.abs(points-[x,y,z])<.0016).all(axis=1))
        return int(hits[0]) if len(hits) else None
    def linked(i,j):
        # Adjacent material islands may duplicate a vertex at the same position.
        first=(points==points[i]).all(axis=1)[active].any(axis=1)
        second=(points==points[j]).all(axis=1)[active].any(axis=1)
        return np.any(first & second)
    changed=False
    # The bottom of the return was skewed onto the adjacent wall. Align the
    # duplicated plaster vertices, then reuse two discarded, unprotected
    # triangle slots to close the two remaining triangular notches.
    left=[anchor(13.817,h,10.566) for h in (0,3.454,3.810,4.420)]
    left+= [anchor(14.021,4.420,10.566),anchor(13.817,3.810,10.770)]
    if None not in left:
        a,b,c,d,e,f=left
        lip=np.flatnonzero((enabled==1)&(abs(points[:,0]-13.817)<.0016)&
            (abs(points[:,2]-10.770)<.0016)&(np.minimum(abs(points[:,1]),abs(points[:,1]-3.454))<.0016))
        slots=np.flatnonzero(drop)[:2]
        near=active[np.isin(active,lip).any(axis=1)]
        if (len(lip)==3 and len(slots)==2 and linked(d,e)
                and linked(f,d) and linked(c,d) and linked(c,e)
                and np.all(enabled[near]==1) and np.any(near==a)
                and not linked(b,f)):
            points[lip,2]=points[a,2]
            ix[slots]=[[c,d,e],[b,c,f]]
            drop[slots]=False
            stats['corner_patches']+=2
            changed=True
    # The blind side of the arcade is solid in the immutable player mesh.
    # These are the four existing corners around its missing lower panel.
    panel=[anchor(23.571,h,z) for h,z in ((0,10.566),(0,15.443),(3.657,15.443),(3.657,7.468))]
    if None not in panel:
        a,b,c,d=panel
        slots=np.flatnonzero(drop)[:2]
        if len(slots)==2 and linked(c,d) and linked(d,a) and not linked(a,b):
            ix[slots]=[[a,b,c],[a,c,d]]
            drop[slots]=False
            stats['return_panel']+=2
            changed=True
    # The far plaster panel ends short of both adjacent walls. Only its own
    # four corners may move. Match both flanking walls and their elevations.
    far=[anchor(31.699,h,z) for z in (10.668,16.053) for h in (0,8.941)]
    bounds=[anchor(31.699,6.502,10.566),anchor(31.699,8.941,16.255)]
    if None not in far+bounds:
        incident=active[np.isin(active,far).any(axis=1)]
        if len(incident)==2 and set(incident.ravel())==set(far):
            points[far[:2],2]=points[bounds[0],2]
            points[far[2:],2]=points[bounds[1],2]
            stats['end_wall_edges']+=2
            changed=True
    return changed

def seal_eaves(points,ix,enabled,stats):
    # Only a horizontal cap can be fitted to a vertical wall with a level top.
    # No nearest-point snapping across stairs, bent edges, windows or railings.
    flat=ix[np.all(enabled[ix]==20,axis=1)]
    if not len(flat):return False
    flat=flat[(np.ptp(points[flat,1],axis=1)<.002)&(points[flat[:,0],1]>3.9)]
    wall=ix[np.all(np.isin(enabled[ix],[1,33,35]),axis=1)]
    if not len(flat) or not len(wall):return False
    order=np.argsort(points[wall,1],axis=1)
    ordered=np.take_along_axis(wall,order,axis=1)
    y=points[ordered,1]
    top=ordered[(y[:,1]-y[:,0]>.16)&(y[:,2]-y[:,1]<.002),1:]
    if not len(top):return False
    # Only move vertices that are exclusive to the cap.
    locked=np.ones(len(points),bool)
    locked[np.unique(flat)]=False
    locked[ix[~np.all(np.isin(ix,flat),axis=1)].ravel()]=True
    edges=np.vstack([flat[:,[0,1]],flat[:,[1,2]],flat[:,[2,0]]])
    edges,count=np.unique(np.sort(edges,axis=1),axis=0,return_counts=True)
    move={}
    for a,b in edges[count==1]:
        if locked[a] or locked[b]:continue
        for axis,along in [(0,2),(2,0)]:
            s=points[a,axis]
            lo,hi=sorted(points[[a,b],along])
            if hi-lo<1.1 or abs(points[b,axis]-s)>.001:continue
            m=(np.abs(points[top[:,0],1]-points[a,1])<.0015)&(np.ptp(points[top,axis],axis=1)<.001)
            m&=abs(abs(points[top[:,0],axis]-s)-.1016)<.002
            # Offset must face the exterior of this triangle and a real wall
            # must span the entire gap. Reject ambiguous pairs.
            if not m.any():continue
            face=flat[np.any(flat==a,axis=1)&np.any(flat==b,axis=1)]
            if len(face)!=1:continue
            inward=points[face[0],axis].mean()-s
            matched=top[m & ((points[top[:,0],axis]-s)*inward<0.)]
            if not len(matched) or np.ptp(points[matched,axis])>.001:continue
            end=lo
            for start,stop in sorted(np.sort(points[matched,along],axis=1).tolist()):
                if start>end+.002:break
                end=max(end,stop)
            if end<hi-.002:continue
            pos=points[matched[0,0],axis]
            for vertex in (a,b):
                move[(vertex,axis)]=pos
            stats['eave_edges']+=1
    if not move:return False
    for (vertex,axis),value in move.items():
        points[vertex,axis]=value
    # Only the reviewed arcade has trim teeth below the soffit. Lift those
    # buried tips into the molding, preserving the exterior edge and fascia.
    x,y,z=points.T
    here=(x>=13.7)&(x<=23.9)&(z>=10.40)&(z<=15.61)
    below=here&(enabled==16)&(y>4.80)&(y<4.884)
    if np.any(below):
        y[below]=4.886
        stats['eave_trim']+=int(below.sum())
    return True
