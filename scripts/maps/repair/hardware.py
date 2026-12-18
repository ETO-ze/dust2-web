"""Treatment of existing posts, service stairs, wire ropes and moorings."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely import MultiPoint
from finishes import coating
from joinery import Frame,UP,OUT,RIGHT

def parts(tri):
    # Weld only for classification. Keep colour/normal changes and seams
    # on the full source meshes. Coordinates below are in world metres.
    q=np.rint(tri.reshape(-1,3)*1000).astype('i')
    _,v,b=np.unique(q.view('V12'),return_index=True,return_inverse=True)
    b=b.reshape(-1,3)
    g=coo_matrix((np.ones(len(b)*2,'u1'),(b[:,:2].ravel(),b[:,1:].ravel())),shape=(len(v),len(v)))
    count,cc=connected_components(g,directed=False)
    owner=cc[b[:,0]]
    order=np.argsort(owner)
    for sel in np.split(order,np.cumsum(np.bincount(owner,minlength=count))[:-1]):
        if not len(sel): continue
        t=tri[sel]
        yield sel,t,t.min((0,1)),t.max((0,1))

def at_height(tri,y):
    p=tri.reshape(-1,3)
    q=tri[:,[1,2,0]].reshape(-1,3)
    cross=(p[:,1]<y)!=(q[:,1]<y)
    p,q=p[cross],q[cross]
    return p+(q-p)*((y-p[:,1])/(q[:,1]-p[:,1]))[:,None]

def moorings(tri,rgb,model):
    # Follow each irregular piece of timber down to the water. A strand
    # follows the convex outline of the actual pile cluster, not a cylinder
    # with a guessed centre or radius.
    groups={}
    for ids,t,low,high in parts(tri):
        if high[1]-low[1]<.49 or high[2]>-68:continue
        c=(low+high)*.5
        x,y,z=t.mean(1).T
        n=np.arctan2(z-c[2],x-c[0])
        grain=.93+.1*np.cos(n*9)+.06*np.cos(n*16.5+y*.4)
        weather=(.58+.41*np.clip((y+4.05)/.54,0.,1.))
        rgb[ids,:3]=np.rint(rgb[ids,:3]*(grain*weather)[:,None]).clip(2,255)
        key=min([-18.,-16.,-11.55,-7.,-6.,-3.5,2.8,5.5], key=lambda a:abs(a-c[0]))
        groups.setdefault(key,[]).append((t,low,high))
    f=Frame(model,(0.,0.,0.))
    for x,group in groups.items():
        cap=min(p[2][1] for p in group)
        start=max(-3.938,cap-.396)
        all_tri=np.concatenate([p[0] for p in group])
        for j in range(4 if len(group)>1 else 3):
            y=start+j*.034
            points=at_height(all_tri,y)
            if len(points)<3: continue
            hull=MultiPoint(points[:,[0,2]]).convex_hull
            if hull.area<.001:continue
            ring=hull.buffer(.016,quad_segs=3).simplify(.005)
            loop=np.asarray(ring.exterior.coords)
            for k,((a,b),(c,d)) in enumerate(zip(loop,loop[1:])):
                if abs(a-c)+abs(d-b)<.001:continue
                shade=['9e7950','c1a06b','ae8a5c','c6a575'][j]
                f.tube((a,y,b),(c,y,d),.018,shade,7,False)

def site(tri,rgb,model,m):
    f=Frame(model,(0.,0.,0.))
    near=tri.mean(1)
    for ids,t,low,high in parts(tri):
        dx,dy,dz=high-low
        width=min(dx,dz)
        length=max(dx,dz)
        x,y,z=(high+low)*.5
        if m==85:
            # Galvanised cable, orange posts, dark feet and reflective caps.
            if length>.7 and width<.25:
                rgb[ids]=coating(('717878',98))
            elif dy>1.60 and length<.201:
                a,b=high[1],low[1]
                rgb[ids]=coating(('ce6d35',97))
                f.box(x,a+.018,z,dx+.014,.046,dz+.014,('414844',98))
                f.box(x,a-.068,z,dx+.008,.079,dz+.008,('e6b249',97))
                f.box(x,a-.068,z,dx+.01,.041,dz+.01,'fff0c6')
                f.box(x,b+.031,z,dx+.021,.067,dz+.022,('515655',98))
            elif dy<.065:
                rgb[ids]=coating(('535b60',98))
            continue
        if m!=58:continue
        if length>2.9 and .045<dy<.096 and .33<width<.47:
            # A steel tread with a non-slip leading edge. Find the open
            # edge from adjacent stair heights and avoid painting both ends.
            rgb[ids]=coating(('69767a',96))
            normal=OUT if dx>dz else RIGHT
            tangent=RIGHT if dx>dz else -OUT
            u=(high+low)*.5
            delta=near-u
            lower=(delta[:,1]<-.127)&(delta[:,1]>-.286)
            local=delta[lower]
            d=local@normal
            sel=(np.abs(d)>.215)&(np.abs(d)<.585)&(np.abs(local@tangent)<length*.36)
            side=1 if not sel.any() or np.median(d[sel])>0 else -1
            top=Frame(model,(x,high[1]+.004,z),UP,-normal*side)
            top.panel(0,-width/2+.034,0,length-.039,.052,('e2a63b',97))
            top.panel(0,-width/2+.071,0,length-.049,.018,'313a3c')
            for j in (-1,0,1):
                top.panel(0,.033+j*.046,0,length-.134,.012,'444d4c')
        elif width<.155 and (length>1. or dy>.75):
            rgb[ids]=coating(('e2a23c',97))
        elif length<.34 and dy<.39:
            rgb[ids]=coating(('646963',98))
        elif dy>.6:
            rgb[ids]=coating(('889391',98))

def safety_gear(tri,col,m):
    for ix,t,lo,hi in parts(tri):
        size=hi-lo
        height=t.mean(1)[:,1]-lo[1]
        if m==164:
            # The warning drums have five moulded courses and a separate
            # handle. Use their own ring edges to avoid diagonal stripes.
            paint=np.broadcast_to(coating(('da6225',97)),(len(ix),4)).copy()
            if size[1]>.72:
                stripe=((height>.179)&(height<.354))|((height>.544)&(height<.731))
                paint[stripe]=coating(('f3ebcf',255))
                paint[height<.029]=coating(('48463e',98))
                paint[(height>.908)&(height<.958)]=coating(('b44824',97))
            else:paint[:]=coating(('3c4343',98))
            col[ix]=paint
        elif m==142:
            # Stowed rolls, not flattened wedges, with metal tie brackets.
            col[ix]=coating(('a54a20',97) if len(t)>96 else ('636660',98))
        else:
            col[ix]=coating(('df7c24',97))
            if size[1]>.92:
                edge=(height<.126)|(height>size[1]-.119)
                col[ix[edge]]=coating(('e6a044',97))

def courtyard_tables(tri,col):
    """Fit the five square inlays to the rotated, bevelled table frames."""
    from joinery import Model
    model=Model()
    top=tri[:,:,1].max()
    lid=tri[:,:,1].min(1)>top-.0001
    height=top-tri.mean(1)[:,1]
    col[:]=coating(('3a4445',98))
    col[height<.035]=coating(('8b5b33',95))
    col[(height>.035)&(height<.06)]=coating(('b6874f',98))
    col[top-tri[:,:,1].max(1)>.866]=coating(('34322f',255))
    for idx,t,_,_ in parts(tri[lid]):
        corners=np.unique(t.reshape(-1,3).astype('d'),axis=0)
        assert len(corners)==4 and len(idx)==2
        v=corners-corners[0]
        axis=v[np.argsort(np.linalg.norm(v,axis=1))[1]]
        half=np.linalg.norm(axis)*.5
        assert .314<half<.315
        f=Frame(model,corners.mean(0),UP,axis)
        # Replace the original two triangles. All pieces meet on common
        # edges, including the chamfer. No floating overlay or depth bias.
        ivory='e5cc9b'
        f.rim(0.,0.,0.,2*half,2*half,half-.301,('a47d4e',98))
        f.rim(0.,0.,0.,.602,.602,.016,'305151')
        f.rim(0.,0.,0.,.570,.570,.009,ivory)
        f.rim(0.,0.,0.,.552,.552,.016,'3b7879')
        def point(j,r):
            a=np.pi*j/8
            return f.p(np.cos(a)*r,np.sin(a)*r,0.)
        ring=[]
        for j in range(16):
            a=np.pi*j/8
            r=.26/max(abs(np.sin(a)),abs(np.cos(a)))
            ring.append([point(j,s) for s in (.045,.077 if j%2 else .144,
                        .124 if j%2 else .217,.141 if j%2 else .238,r)])
        for j,q in enumerate(ring):
            p=ring[j-1]
            model.triangle(f.origin,p[0],q[0],'c48846')
            for k,color in enumerate(['276369',ivory,'955439','d7bb8d' if (j+1)%4<2 else 'ccb183']):
                model.quad(p[k],p[k+1],q[k+1],q[k],color,1. if j%2 else .93)
    return np.concatenate([tri[~lid],model.tri]),np.concatenate([col[~lid],model.tint])

def planters(tri,col):
    # A glazed band follows the clay shoulder at each instance's own scale.
    for ix,t,lo,hi in parts(tri):
        mid=(lo+hi)/2
        h=hi[1]-lo[1]
        if h<.65:continue
        q=(t-mid)/h
        y=q[:,:,1].min(1)
        r=np.hypot(q[:,:,0],q[:,:,2]).min(1)
        # Classify complete lathe strips by both lower endpoints. Testing
        # triangle centres would split the two halves of a trapezoid.
        col[ix]=coating(('aa6848',255))
        col[ix[(y<-.37)|(r<.411)&(y>.40)]]=coating(('82452f',255))
        col[ix[(r>.428)&(y>.33)&(y<.42)]]=coating(('38696b',255))
        col[ix[(r>.44)&(y>=.42)&(y<.45)]]=coating(('deb783',255))
        col[ix[(y>.46)&(r>.47)]]=coating(('8b4c34',255))

def finish(w,m,tri,col,model):
    if w.id=='de_vertigo' and m in (141,142,164):
        safety_gear(tri,col,m)
    if w.id=='de_vertigo' and m in (58,85):
        site(tri,col,model,m)
    if w.id=='de_anubis' and m==215:
        planters(tri,col)
    if w.id=='de_anubis' and m==92:
        moorings(tri,col,model)
