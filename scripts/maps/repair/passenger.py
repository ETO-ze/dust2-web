"""Measured livery, lights and glazing on the stationary passenger unit."""
import numpy as np
from joinery import Frame,UP,IVORY
from garage import split_panels
from finishes import coating
from station import ALLOY,DARK,INK,MARINE,SLATE,SAFFRON,GASKET

# Centre of the badge on the raked front face. The leading coach is on a
# curve. Its side panels follow the actual body, not the flat platform axis.
ORIGIN=np.array([-11.6975,-3.177,-44.1995])
FRONT=np.array([.976854,0.,-.213907])
FRONT/=np.linalg.norm(FRONT)
BASIS=np.column_stack([np.cross(UP,FRONT),UP,FRONT])

def local(tri):
    return (tri-ORIGIN)@BASIS

def bands(tri):
    # Split enamel only at real panel boundaries. Never overlay a quad
    # across the nose, a rounded door or the gaps between carriages.
    use=tri[:,:,0].max(1)>-30.43
    skin=tri[use]
    for height in (-4.055,-4.007,-3.974,-3.276,-3.195,-3.142,-1.618,-1.585,-1.482):
        skin=split_panels(skin,1,height)
    return np.concatenate([tri[~use],skin])

def livery(tri,col):
    centre=tri.mean(1)
    active=tri[:,:,0].max(1)>-30.43
    y=centre[:,1]
    for low,high,colour in [
        (-4.66,-4.055,SLATE),(-4.055,-4.007,MARINE),(-4.007,-3.974,SAFFRON),
        (-3.974,-3.276,MARINE),(-3.276,-3.195,('347476',97)),
        (-3.195,-3.142,SAFFRON),(-1.618,-1.585,SAFFRON),(-1.585,-1.482,MARINE)]:
        col[active&(y>=low)&(y<high)]=coating((colour,255) if isinstance(colour,str) else colour)

def pilot(tri):
    # Cut the flared steel plate itself. Preserve the apertures for the
    # hoses and hitch. A rectangular decal here would float off the plough.
    p=local(tri)
    x,y,z=p.mean(1).T
    pick=(y<-1.19)&(z>-.542)&(np.abs(x)<1.328)
    t=split_panels(p[pick],0,0.)
    halves=[]
    for side in (-1,1):
        f=t[side*t[:,:,0].mean(1)>=0].copy()
        for a in (-1.781,-1.354):
            f=split_panels(f,1,a)
        f[:,:,0]+=side*(f[:,:,1]+1.565)*.745
        for j in range(7):
            f=split_panels(f,0,side*(j*.208+.088))
        f[:,:,0]-=side*(f[:,:,1]+1.565)*.745
        halves.append(f@BASIS.T+ORIGIN)
    return np.concatenate([tri[~pick],*halves]).astype('f')

def steel(tri,col):
    x,y,z=local(tri).mean(1).T
    shoe=(y<-1.19)&(z>-.542)&(np.abs(x)<1.328)
    col[shoe]=coating(('39454a',98))
    plate=shoe&(y>=-1.781)&(y<-1.354)&(np.abs(z+.397*y+.853)<.053)
    stripe=((np.abs(x)+(y+1.565)*.745-.088)%.416)<.208
    col[plate&stripe]=coating(('d89b43',97))
    col[shoe&(y<-1.804)&(z<-.058)]=coating(('727570',98))
    col[shoe&(z>-.085)]=coating(('603832',255))
    col[(z>.063)&(np.abs(x)<.255)&(y<-.84)&(y>-1.222)]=coating(('847362',98))

def bogie(tri,col):
    # Expose the rims and bearing boxes without brightening the wheel wells.
    x,y,z=local(tri).mean(1).T
    here=(np.abs(x)<1.175)&(z> -3.57)&(z<-.641)&(y<-1.26)
    col[here]=coating(('454a49',98))
    col[here&(np.abs(x)<.79)]=coating(('323838',255))
    col[here&(np.abs(x)>1.083)&(y>-1.85)]=coating(('676763',98))

def glass(patch,tri):
    # Use only the original closed cab and lens material. Interactive
    # glazing elsewhere on the map remains under gameplay control.
    p=local(tri)
    col=np.broadcast_to(coating(('284452',137)),(*tri.shape[:2],4)).copy()
    x,y,z=p.mean(1).T
    gain=np.clip((p[:,:,1]-.59)/.94,0.,1.)
    col[:,:,:3]=np.rint(col[:,:,:3]*(.64+1.27*gain[:,:,None])).clip(2,255)
    housing=(np.abs(x)<.245)&(y>1.64)&(z>-.4)
    col[housing]=coating(('37494c',98))
    col[(y<-.5)&(z>-.1)]=coating(('ffe2a2',255))
    patch.add(tri,col)

def details(model):
    cab=Frame(model,ORIGIN,FRONT)
    nose=Frame(model,ORIGIN,FRONT-UP*.1043)
    # Raised side markers and number board on the sloping apron.
    nose.box(0,0,.008,.758,.176,.018,SLATE)
    nose.panel(0,0,.022,.732,.154,INK)
    nose.rim(0,0,.027,.727,.15,.009,SAFFRON)
    nose.number('306',.064,0,.03,.103,IVORY)
    nose.badge(-.146,0,.031,.089,SAFFRON)
    nose.badge(0,.313,.009,.289,MARINE)
    for s in (-1,1):
        nose.panel(.676*s,.319,.009,.803,.043,MARINE)
        nose.panel(.599*s,.235,.01,.641,.022,SAFFRON)
        # Slatted intakes in the radiator housing.
        nose.rim(s*.373,-.38,.021,.636,.521,.019,ALLOY)
        for j in range(9):
            nose.panel(s*.373,-.599+.054*j,.024,.595,.022,('4c5c5c',98))
            nose.panel(s*.373,-.592+.054*j,.026,.593,.006,('84918b',98))
        # Lamp bezel, warm lens, and a small pilot light.
        x=s*1.136
        cab.disk(x,-.63,.038,.109,INK,20)
        cab.disk(x,-.63,.043,.094,ALLOY,20)
        cab.disk(x,-.63,.046,.081,'ffe2a9',20)
        cab.disk(x-s*.151,-.637,.035,.035,'cd6d2a',10)
        # Hanging wipers follow the sweep and rake of each windscreen.
        v=(s*.746,1.536,-.176)
        w=(s*.402,1.144,-.077)
        cab.tube(v,w,.013,INK,6)
        cab.tube((s*.453,1.426,-.15),(s*.362,.872,-.036),.016,GASKET,6)
        cab.disk(v[0],v[1],v[2]+.015,.027,ALLOY,8)
        # Replace the blank panels below the header with side identification.
        wall=Frame(model,cab.p(s*1.676,0.,-7.21),s*cab.x)
        wall.box(0,0,.008,.807,.194,.022,INK)
        wall.rim(0,0,.025,.782,.176,.012,ALLOY)
        wall.number('306',.064,0,.028,.119,IVORY)
        wall.badge(-.196,0,.029,.097,SAFFRON)
    # Top destination box is tilted about four degrees towards the tracks.
    header=Frame(model,cab.p(0.,1.91,-.133),FRONT+UP*.07)
    header.rim(0.,0.,.006,.446,.417,.022,ALLOY)
    header.panel(0.,0.,.009,.41,.378,INK)
    header.number('03',0.,0.,.013,.231,'ffca64')
    header.panel(0.,-.151,.014,.291,.016,SAFFRON)
