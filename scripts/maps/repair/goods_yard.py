"""Surface details at the gap between the two freight cars in A yard."""
from math import cos,sin
from random import Random
import numpy as np
from finishes import coating
from hardware import parts
from joinery import Frame,IVORY,RIGHT,UP,OUT

def enamel(tri,col):
    # Keep the shaded canvas distinct from the painted metal, pivot bars
    # and handles. Work on entire connected fittings, not single triangles.
    for sel,t,a,b in parts(tri):
        if a[0]<-13.72 or b[0]>-12.4 or a[2]<-6.21 or b[2]>-2.86:continue
        x,y,z=b-a
        if z>2.8 and y>1.:shade='968041'
        elif z>2.8 and a[1]<-4.1:shade='524a3e'
        elif z>2.8 or y>2.:shade='c6a254'
        elif y>.59 and x>.082:shade='d6ad53'
        elif b[0]<-12.73:shade='65503b'
        else:shade='525042'
        col[sel]=coating((shade,97 if y<2. or x<.44 else 255))

def wagon(model):
    # Inset panel and the two end reflectors stop short of the corner posts.
    f=Frame(model,(-12.678,-3.78,-4.547),RIGHT)
    f.box(0,0,0,.895,.277,.043,('28383c',98))
    f.rim(0,0,.024,.866,.245,.008,'a5a98c')
    f.badge(-.265,0,.026,.141,'edb844')
    f.number('0715',.128,0,.026,.16,IVORY)
    for u in (-.395,.395):
        for v in (-.085,.085):f.disk(u,v,.027,.011,'9e9c86',6)
    for side in (-1,1):
        u=side*1.098
        f.box(u,-.499,.053,.524,.123,.027,('353737',98))
        for j in (-1,0,1):
            a=u+j*.15
            f.stroke(a-side*.036,-.545,a+side*.036,-.453,.069,.072,'dda144')
        f.box(u,-.172,-.007,.237,.099,.047,('5a4937',98))
        f.panel(u,-.172,.019,.195,.064,'b93322')
        f.panel(u,-.16,.021,.181,.017,'f88151')

def verge(w,patch,model):
    # Restore a few tufts at the actual root clusters, without bringing
    # back the flat billboard or using its bounding box for player contact.
    from survey import low_scene
    ground,_=low_scene(w,patch)
    roots=np.array([(-11.76,-11.56),(-11.69,-11.61),(-11.58,-11.535),
        (-11.41,-11.645),(-9.79,-11.98),(-9.725,-12.13),(-9.695,-11.75),
        (-9.61,-11.81),(-9.55,-11.96),(-10.04,1.78),(-9.96,1.83),
        (-9.858,1.757),(-9.78,1.80),(-9.635,1.84),(-9.49,1.767)])
    origin=np.column_stack((roots[:,0],np.full(len(roots),-5.1),roots[:,1]))
    hit,dist=ground.cast(origin,np.tile(-UP,(len(roots),1)))
    assert (hit>=0).all() and (.31<dist).all() and (dist<.62).all()
    rng=Random(35254)
    for point,depth in zip(origin,dist):
        base=point-(depth+.013)*UP
        height=rng.uniform(.06,.16)
        for j in range(9):
            a=j*2.39996+rng.uniform(-.36,.36)
            d=RIGHT*cos(a)+OUT*sin(a)
            width=(OUT*cos(a)-RIGHT*sin(a))*rng.uniform(.004,.009)
            scale=rng.uniform(.63,1.07)*height
            start=base+d*rng.uniform(.003,.019)
            middle=start+(.13*d+.6*UP)*scale
            tip=start+(rng.uniform(.22,.8)*d+UP)*scale
            colour=rng.choice(['877a42','9b9053','687037','938747','626b37'])
            model.quad(start-width,start+width,middle+width*.68,middle-width*.68,colour,.67)
            model.triangle(middle-width*.68,middle+width*.68,tip,colour)
