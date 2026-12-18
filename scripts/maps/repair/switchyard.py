"""Outdoor plant details. Follow the original insulator tips and the verge."""
from random import Random
from math import sin,cos
import numpy as np
from joinery import Frame,IVORY
from hardware import parts
from service_road import grove

def span(f,a,b,radius,sag):
    count=14
    last=a
    for i in range(1,count+1):
        t=i/count
        p=a*(1.-t)+b*t
        p[1]-=sag*4.*t*(1.-t)
        f.tube(last,p,radius,('41484d',98),4,False)
        last=p

def runs(w,model):
    pylons=[]
    posts={}
    for i,k,p,m in w.raw_primitives():
        if m not in (402,403):continue
        v,idx=w.geometry(i,p)
        if m==402 and np.ptp(v[:,1])>30.:
            ends=[]
            for _,tri,a,b in parts(v[idx]):
                if 1.3<b[1]-a[1]<1.6:
                    ends.append(np.array([(a[0]+b[0])*.5,a[1]+.025,(a[2]+b[2])*.5]))
            assert len(ends)==6
            pylons.append((i,np.array(ends)))
        if m==403 and np.ptp(v[:,1])>12.:
            posts[i]=v
    assert len(pylons)==6
    rows=[]
    for j,(_,ends) in enumerate(sorted(pylons)):
        levels=ends[np.argsort(ends[:,1])].reshape(3,2,3)
        # Keep the outer phase on the outside when turning the corner.
        axis=2 if j<4 else 0
        rows.append(np.vstack([q[np.argsort(q[:,axis])] for q in levels]))
    f=Frame(model,(0,0,0))
    for left,right in zip(rows,rows[1:]):
        for start,end in zip(left,right):
            span(f,start,end,.035,np.linalg.norm(end-start)*.052)
    for u,v in ((2829,6879),(6877,6878)):
        # The smaller utility poles come in pairs across the service drive.
        def tips(vertices):
            top=vertices[:,1].max()
            for level in [top-.295,top-2.05,top-3.68]:
                near=vertices[abs(vertices[:,1]-level)<.14]
                assert len(near)
                far=near[np.argmax(abs(near[:,0]-(vertices[:,0].min()+.42)))]
                # The cross arm faces the local service road.
                if u==6877:far=near[np.argmin(near[:,0])]
                yield far.astype(float)
        for a,b in zip(tips(posts[u]),tips(posts[v])):
            span(f,a,b,.024,1.08)

def strands(w,model):
    """Thread the centre of each razor-wire ribbon on the angled fence cap.

    Its two faces are just 38 mm wide. Applying the diamond pattern to
    these narrow faces alone would leave floating crosses instead of wires.
    """
    f=Frame(model,(0,0,0))
    seen=[]
    for tile in w.tiles:
        if tile.kind!='wire':continue
        for _,tri,lo,hi in parts(tile.tri):
            if hi[1]-lo[1]>.135 or np.linalg.norm(hi-lo)<1.:continue
            a=tri.reshape(-1,3)
            b=np.roll(tri,1,axis=1).reshape(-1,3)
            width=np.linalg.norm(a-b,axis=1)
            ok=(width>.024)&(width<.059)
            if not ok.any():continue
            # Endpoints are the midpoints of measured cross edges. Never
            # bridge separate components or extend a cable across a gate.
            centres=np.unique(((a[ok]+b[ok])*.5).round(4),axis=0)
            # The far export can collapse both ends of a strip to a point.
            # Keep those real tip vertices as well as the paired cross edges.
            t=np.argmax(hi-lo)
            for u in (a[:,t].argmin(),a[:,t].argmax()):
                if min(abs(centres[:,t]-a[u,t]))>.085:
                    centres=np.vstack([centres,a[u]])
            if len(centres)<2:continue
            centres=centres[np.argsort(centres[:,t])]
            ends=centres[[0,-1]]
            if np.linalg.norm(ends[0]-ends[1])<.79*np.linalg.norm(hi-lo):continue
            if any(np.max(abs(old-ends))<.012 for old in seen):continue
            seen.append(ends)
            for u,v in zip(centres,centres[1:]):
                if .06<np.linalg.norm(u-v)<3.72:
                    f.tube(u,v,.0108,('657379',98),5,False)

def storage(model):
    # Metered from the original cylinder lobes on nodes 6721..6725.
    # Their gallery rails and caps stay in place. Banding and ID panels
    # sit just outside the 7.93 / 3.96 m shells, below the top lip.
    body=('687f87',97)
    band=('3b615f',97)
    gold=('ce9849',97)
    for j,(x,y,z,r,h) in enumerate([(-121.95,-9.80,135.30,7.93,9.31),
                                (-25.13,-9.19,128.90,7.93,9.31),(.25,-9.19,128.90,7.93,9.31),
                                (79.30,-9.82,132.24,7.93,9.31),(127.81,-10.52,130.05,3.96,10.94)]):
        f=Frame(model,(x,y,z))
        for v,thickness,col in [(.359,.24,body),(h-.832,.54,band),(h-1.304,.139,gold)]:
            f.tube((0,v,0),(0,v+thickness,0),r+.139,col,28,False)
        # Small fittings on a distant tank must not silhouette a second tower.
        for alpha in (.64,2.15,3.75,5.32):
            point=lambda u,t: f.p((r+.08)*sin(u),t,(r+.08)*cos(u))
            for t in [1.481,4.981]:
                f.model.quad(point(alpha-.014,t),point(alpha+.014,t),
                             point(alpha+.014,t+2.72),point(alpha-.014,t+2.72),body)
        for a in (3.29,4.8 if x>0 else 1.85):
            front=np.array([sin(a),0.,cos(a)])
            label=Frame(model,(x,y,z),front)
            label.box(0,h*.546,r-.016,3.198,1.98,.152,body)
            label.panel(0,h*.546,r+.073,2.999,1.78,'344d55')
            label.number('0'+str(j+1),0,h*.546,r+.093,1.269,IVORY)
        a=2.36 if j<3 else 3.97
        ladder=Frame(model,(x,y,z),(sin(a),0,cos(a)))
        for k in (-1,1):
            ladder.box(.385*k,h*.516,r+.36,.089,h*1.046,.092,gold)
            for v in (1.23,h*.5,h-1.93):
                ladder.box(k*.382,v,r+.12,.128,.13,.49,body)
        for v in np.arange(.42,h-.12,.38):
            ladder.box(0,v,r+.36,.811,.054,.075,body)
        for level in (1.29,2.095):
            f.tube((-.81,level,-r+.036),(-.81,level,-r-2.35),.237,body,8)
            f.tube((-.81,level,-r-2.35),(-.81,-2.36,-r-2.35),.237,body,8)
            f.tube((-.81,level,-r-.36),(-.81,level,-r-.492),.275,gold,8)

def install(w,patch,model):
    runs(w,model)
    strands(w,model)
    storage(model)
    f=Frame(model,(0,0,0))
    # Continue the grade *behind* the road. The 3-D tree fringe belongs
    # to the distant horizon, outside the roof and all traversable ground.
    f.box(4.,-12.52,172.34,372.,2.48,76.,('778061',93))
    f.box(196.,-12.47,63.,68.,2.37,212.,('7e836a',93))
    f.box(0.,-12.62,-88.,345.,2.63,68.,('88886c',93))
    f.box(-178.,-12.46,53.,62.,2.34,207.,('778267',93))
    rows={379:[],380:[],382:[]}
    rng=Random(405)
    for side,dest in [(1,379),(-1,380)]:
        for j in range(58):
            p=(-172.+6.28*j,-12.23,(145.12 if side==1 else -65.12)+side*rng.uniform(.2,10.1))
            rows[dest].append((p,rng.uniform(-.42,.46),rng.uniform(6.96,16.75)))
    for dest,base in [(380,-153.),(382,176.)]:
        for j in range(38):
            p=(base+rng.uniform(-3.5,4.82),-12.19,-60.21+j*6.18)
            rows[dest].append((p,rng.uniform(1.05,1.94),rng.uniform(6.25,14.34)))
    grove(w,patch,rows,384,465,2,(6,4))
