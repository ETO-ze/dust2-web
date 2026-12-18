"""Static visibility certificates from solid level faces.

A part can be skipped only when an entire solid polygon separates the
observer box from the part box. Project the full bounds of every possible
observer-to-part segment onto one common separating plane. A hole in a
wall, the edge of a doorway, and distant views through a window matter.
"""
from collections import defaultdict
import numpy as np
import shapely as sh
from world import normals

STEP=2.
def key(p):
    x,y,z=np.floor(p/STEP).astype('i').T
    assert np.max(np.abs(np.r_[x,y,z]))<500
    return x*1048576+y*1024+z

def planes(w,patch,cells,threshold=10.):
    # Only real, opaque front AND back faces. A textured grille, masking
    # layer, moving prop, separate backfill or depth-only helper is ineligible.
    sections=[]
    for t in w.tiles:
        if t.kind!='base' or not t.material.get('doubleSided') or t.material.get('extras',{}).get('flatHidden'):continue
        mask=np.ones(len(t.faces),bool)
        mask[patch.dropped(t)]=False
        sections.append(t.tri[mask])
    for kind,tri in cells:
        if kind==0:sections.append(tri)
    verts=np.concatenate(sections)
    _,area=normals(verts)
    verts=verts[area>.025]
    area=area[area>.025]
    queue=[]
    for axis in (0,1,2):
        lateral=[i for i in range(3) if i!=axis]
        # Restrict to planar opaque islands. Do not merge nearby parallel walls.
        ids=np.flatnonzero(np.ptp(verts[:,:,axis],axis=1)<.00002)
        coord=np.rint(verts[ids,:,axis].mean(1)*1.e4).astype(np.int64)
        order=np.argsort(coord)
        cuts=np.r_[0,np.where(np.diff(coord[order]))[0]+1,len(ids)]
        for i,j in zip(cuts,cuts[1:]):
            pick=ids[order[i:j]]
            if area[pick].sum()<threshold:continue
            points=verts[pick][:,:,lateral].astype('d')
            geom=sh.union_all(sh.polygons(points),grid_size=.0001)
            level=coord[order[i]]*.0001
            for p in sh.get_parts(geom):
                if p.area<threshold or p.geom_type!='Polygon':continue
                a,b,c,d=p.bounds
                if min(c-a,d-b)<1.15:continue
                queue.append((p.area,axis,lateral,level,p))
    return sorted(queue,key=lambda rec:-rec[0])

def project(zone,half,lo,hi,axis,lat,plane,poly,active,sign):
    # Distances of observer centres and near/far extrema on the opposite side.
    a=sign*(plane-zone[:,axis])
    b=sign*(lo[:,axis]-plane)
    c=sign*(hi[:,axis]-plane)
    near,far=np.minimum(b,c),np.maximum(b,c)
    view=np.flatnonzero(a>half+.21)
    part=np.flatnonzero(near>.035)
    if not len(view) or not len(part):return
    box=poly.bounds
    # First require intersections with the plane even for the centre ray.
    # Reject candidate rectangles numerically before testing the polygon.
    t0,t1=lat
    for off in range(0,len(view),160):
        v=view[off:off+160]
        scale=(a[v,None])/(a[v,None]+(near[part]+far[part])*.5)
        x=zone[v,t0,None]+scale*((lo[part,t0]+hi[part,t0])*.5-zone[v,t0,None])
        z=zone[v,t1,None]+scale*((lo[part,t1]+hi[part,t1])*.5-zone[v,t1,None])
        ok=(x>box[0])&(x<box[2])&(z>box[1])&(z<box[3])&active[np.ix_(v,part)]
        vi,pi=np.nonzero(ok)
        if not len(vi):continue
        v0,p0=v[vi],part[pi]
        f=(a[v0]-half)/(a[v0]-half+far[p0])
        g=(a[v0]+half)/(a[v0]+half+near[p0])
        def extent(dim):
            low=zone[v0,dim]-half
            high=zone[v0,dim]+half
            dl=lo[p0,dim]-low
            dh=hi[p0,dim]-high
            return low+np.minimum(dl*f,dl*g),high+np.maximum(dh*f,dh*g)
        left,right=extent(t0)
        bottom,top=extent(t1)
        valid=(left>box[0])&(right<box[2])&(bottom>box[1])&(top<box[3])
        if not valid.any():continue
        draw=sh.box(left[valid],bottom[valid],right[valid],top[valid])
        test=sh.contains_properly(poly,draw)
        active[v0[valid][test],p0[valid][test]]=False

def conservative(w,patch,cells,max_planes=220):
    parts=[j for j,(kind,t) in enumerate(cells) if kind in (0,4) and len(t)>=18]
    if len(parts)<28:return None
    # The extra rim covers quantisation and conversion to float32 by the GL
    # driver. Movement beyond a checked zone falls back to frustum-only.
    lo=np.stack([cells[j][1].min((0,1)) for j in parts]).astype('d')-.046
    hi=np.stack([cells[j][1].max((0,1)) for j in parts]).astype('d')+.046
    centres=(np.unique(np.floor(w.eyes/STEP),axis=0).astype('d')+.5)*STEP
    active=np.ones((len(centres),len(parts)),bool)
    queue=planes(w,patch,cells)
    for i,(_,axis,lat,level,poly) in enumerate(queue[:max_planes]):
        sh.prepare(poly)
        for sign in (-1,1):
            project(centres,STEP*.5+.035,lo,hi,axis,lat,level,poly,active,sign)
    rows=np.ones((len(centres),len(cells)),bool)
    rows[:,parts]=active
    cull=(~rows)@np.array([len(t) for _,t in cells])
    patch.meta['panels']=min(max_planes,len(queue))
    patch.meta['distant']=int(cull.mean())
    if np.mean(cull)<5000:return None
    return key(centres).tolist(),np.packbits(rows,axis=1,bitorder='little').tobytes()
