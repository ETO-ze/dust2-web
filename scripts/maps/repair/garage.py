"""Bodywork fittings for the row of stationary cars in the train yard."""
import numpy as np
from math import sin,cos,pi
from joinery import Frame,UP,IVORY
from finishes import coating

def tractors():
    # The reference points are the centres of the front windscreens.
    for point,a,number in [([8.439,-2.9923,-39.497],16.8,'37'),
                            ([36.3855,-3.0089,-44.2883],50.,'54')]:
        a*=pi/180
        yield np.array(point),np.array([cos(a),0.,-sin(a)]),np.array([sin(a),0.,cos(a)]),number

def split_panels(tri,axis,level):
    # Cut the original faces at an enamel-to-metal transition. Both sides
    # receive the very same two intersection points, in the original winding.
    s=tri[:,:,axis]-level
    cross=(s.min(1)<-1e-7)&(s.max(1)>1e-7)
    if not cross.any():return tri
    pos=s[cross]>0
    lone=np.argmax(pos==(pos.sum(1)==1)[:,None],axis=1)
    face=tri[cross]
    i=np.arange(len(face))
    a,b,c=[face[i,(lone+j)%3] for j in range(3)]
    def hit(q):
        u=(level-a[:,axis])/(q[:,axis]-a[:,axis])
        return a+u[:,None]*(q-a)
    j,k=hit(b),hit(c)
    return np.concatenate([tri[~cross],np.stack([a,j,k],1),
                           np.stack([j,b,c],1),np.stack([j,c,k],1)])

def panels(tri):
    parts=[]
    seen=np.zeros(len(tri),bool)
    for p,u,v,_ in tractors():
        basis=np.array([u,UP,v])
        local=(tri-p)@basis.T
        here=np.abs(local.mean(1)[:,0])<2.
        assert here.any() and not np.any(seen&here)
        seen|=here
        local=local[here]
        for axis,h in ((1,-1.58),(1,-1.53),(1,-.794),(2,2.5),(0,-.772),(0,.782)):
            local=split_panels(local,axis,h)
        parts.append(local@basis+p)
    assert seen.all()
    return np.concatenate(parts).astype('f')

def livery(centres,col):
    for p,u,v,_ in tractors():
        x,y,z=np.array([u,UP,v])@(centres-p).T
        x=np.abs(x-.005)
        local=(x<2.)&(z>-.42)&(z<6.25)
        col[local&(z>2.5)]=coating(('606568',98))
        col[local&(y<-1.58)]=coating(('404848',98))
        col[local&(y<-1.58)&(z>2.5)&(x>.877)]=coating(('818a89',98))
        # Steel mirrors, steps, rubber windscreen gasket, wipers, louvres.
        col[local&(x>1.301)&(y>-.512)]=coating(('303536',255))
        col[local&(x>1.14)&(y<-1.74)&(z<.61)]=coating(('949a92',98))
        col[local&(z<-.133)&(y>-.45)&(y<-.312)]=coating(('273639',255))
        grille=local&(z<-.13)&(x<.777)&(y<-.794)&(y>-1.53)
        col[grille]=coating(('273537',255))
        col[grille&(z-.052*x*x<-.214)]=coating(('808b87',98))

def wheels(w,tri,col):
    from hardware import parts
    centres=tri.mean(1)
    # The front wheels steer independently, and spares are lying flat.
    # Measure each axle from the tread, before mesh simplification.
    for i,k,p,m in w.raw_primitives():
        if m!=270:continue
        v,f=w.geometry(i,p)
        for ids,t,lo,hi in parts(v[f]):
            if len(ids)<300:continue
            q=np.unique(t.reshape(-1,3),axis=0)
            axis=np.linalg.eigh(np.cov(q,rowvar=False))[1][:,0]
            r=1.1 if lo[1]<-6.8 else 1.
            d=centres-(lo+hi)*.5
            z=d@axis
            radial=np.maximum(0,(d*d).sum(1)-z*z)
            rim=(radial<(.319*r)**2)&(np.abs(z)<(.423 if len(ids)==334 else .275)*r)
            offsets=tri[rim]-(lo+hi)*.5
            outer=(offsets*offsets).sum(2)-(offsets@axis)**2
            rim[rim]=outer.max(1)<(.335*r)**2
            col[rim]=coating(('818783',98))
            col[rim&(radial<(.215*r)**2)]=coating(('444e52',98))
            col[rim&(radial<(.118*r)**2)]=coating(('94978c',98))
            col[rim&(radial>(.131*r)**2)&(radial<(.192*r)**2)&(np.abs(z)>.184*r)]=coating(('b5b19d',98))

def fleet_marks(model):
    for p,u,v,number in tractors():
        for side in (1,-1):
            f=Frame(model,p+u*(.005+side*1.28),side*u)
            f.panel(-side*1.121,-.949,.004,1.76,.045,IVORY)
            f.panel(-side*1.121,-1.002,.004,1.76,.024,IVORY)
            f.badge(-side*.63,-.755,.005,.18,IVORY)
            f.number(number,-side*1.674,-.721,.005,.194,IVORY)
            f.box(-side*.995,-.573,.009,.156,.054,.027,'333c3c')
            f.panel(-side*.995,-.562,.024,.13,.018,'b8bbb1')
        f=Frame(model,p,-v)
        f.panel(0,-1.865,.282,.515,.138,'e7dfbc')
        f.number('80'+number,0,-1.865,.287,.09,'374044')

# A tyre in the local model has two lowest tread vertices (0.156 m apart).
# This also works on the two front wheels that are turned away from the axle.
def axles(w):
    contacts=[]
    for i in [1597,1598,1600,1601,1602,1605,5679,5680,5681,5682]:
        p=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][0]
        assert p['material'] in (163,164)
        v,f=w.geometry(i,p)
        points=v[f.ravel()]
        low=np.unique(points[points[:,1]<points[:,1].min()+.0008],axis=0)
        while len(low):
            a=low[0]
            indices=np.linalg.norm(low-a,axis=1)<.21
            assert indices.sum()==2
            a,b=low[indices]
            assert .151<np.linalg.norm(b-a)<.161
            d=(b-a)/np.linalg.norm(b-a)
            contacts.append(((a+b)*.5+[0.,.35,0.],d))
            low=low[~indices]
    assert len(contacts)==20
    for p,d in contacts:
        q=min((u for u,v in contacts if u is not p),key=lambda u:np.linalg.norm(u-p))
        if (p-q)@d<0:d=-d
        yield p,d

def coat(centres,tri,col,tyres):
    # A metal hub only extends to the rim, not across the black tyre wall.
    a=centres[tyres]
    c=col[tyres]
    c[:]=coating(('26292a',255))
    for p,n in tri:
        v=a-p
        axial=v@n
        r2=(v*v).sum(1)-axial**2
        c[(r2<.22**2)&(np.abs(axial)<=.165)]=coating(('50595b',98))
    col[tyres]=c

def install(model,w):
    fleet_marks(model)
    for p,d in axles(w):
        f=Frame(model,p,d)
        f.disk(0,0,.117,.206,'858d8b',20)
        f.disk(0,0,.12,.185,'303435',20)
        f.disk(0,0,.126,.081,'a7ada7',12)
        for j in range(6):
            a=j*pi/3.
            u,v=sin(a),cos(a)
            f.stroke(u*.066,v*.066,u*.187,v*.187,.124,.045,('949d9a',98))
            f.disk(u*.053,v*.053,.13,.012,'414444',6)
        f.disk(0,0,.134,.03,'4e5756',8)
