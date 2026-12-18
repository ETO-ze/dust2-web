"""Restore the cab windows, hardware and static lamp housings in the factory yard."""
import numpy as np
from finishes import coating
from hardware import parts
from joinery import Frame,RIGHT,UP,OUT,IVORY
from world import normals

# The four rigid truck bodies share the same sheet, with mirrored islands
# shifted by one tile. Measurements are in map metres at the cab roof.
ROOF={993:45.25,998:43.24,999:44.86,1001:43.55}
ORIGIN=np.array([47.3964,42.108,-15.709])
SHELL='8c2923'
METAL=('adb2a6',98)
RUBBER='252c2d'
AMBER='f6a339'

def tint(m,tri,uv,base):
    if m not in (*ROOF,997,1000):return base
    u,v=(uv.mean(1)%1.).T
    y=tri[:,:,1].mean(1)
    col=np.empty((*tri.shape[:2],4),'u1')
    col[:]=base
    if m==997:
        col[:]=[141,22,15,255]
        col[y<41.904]=[152,147,135,255]
        glass=((u>.813)&(u<.899)&(((v>.717)&(v<.767))|((v>.466)&(v<.504))))&(y>42.88)
        high=43.29
    elif m==1000:
        col[:]=[153,167,164,98]
        glass=(u>.686)&(u<.712)&(v>.456)&(v<.501)
        high=tri[:,:,1].max()
    else:
        high=ROOF[m]-.17
        col[:]=[139,21,15,255] if m==998 else [32,83,54,255] if m==999 else [70,106,132,255]
        # The chassis has its own rust, tyres, bumper and licence paint.
        # The window islands share space with hardware lower down the cab.
        # A face crossing the arch belongs entirely to the enamel fender.
        under=tri[:,:,1].max(1)<high-(1.596 if m==999 else 1.305)
        col[under]=[155,162,156,255]
        col[(u>.913)&(u<.933)&(v>.085)&(v<.194)]=[219,215,196,255]
        col[(u>.649)&(u<.659)&(v>.5)&(v<.596)]=[205,203,190,98]
        glass=(((u>.01)&(u<.305)&(v>.27)&(v<.338))|
               ((u>.349)&(u<.435)&(v>.779)&(v<.844))|
               ((u>.740)&(u<.789)&(v>.59)&(v<.762)))&(y>high-(.69 if m==999 else .509))
    if glass.any():
        # Retain the source mottling and a cooler sky gradient on the panes.
        gain=np.clip(1.1+1.66*(tri[glass,:,1]-high),.31,1.25)
        col[glass,:,:3]=np.rint(gain[:,:,None]*[45,83,111])
        col[glass,:,3]=137
    return col

def lenses(w,patch):
    count=0
    for i,k,p,m in w.raw_primitives():
        if m not in (95,97,102,108):continue
        assert w.leaves[m]=='truck_large_01_glow_off'
        v,f=w.geometry(i,p)
        for _,t,lo,hi in parts(v[f]):
            if m in (102,108):
                paint='be3924'
            elif len(t) in (168,64):
                paint='f5dfaa'
            elif len(t) in (150,56,26):
                paint=METAL
            else:
                paint=AMBER
            _,area=normals(t)
            t=t[area>1.e-8]
            patch.add(t,coating(paint if isinstance(paint,tuple) else (paint,255)))
            count+=len(t)
    patch.meta.update(lenses=count)

def install(w,patch,details):
    lenses(w,patch)
    nose=Frame(details,ORIGIN)
    # Pressed radiator slats follow the bonnet curvature in short sections.
    for y in (-.142,-.052,.043,.133):
        line=[(-.57,-.001),(-.39,.051),(-.19,.076),(0.,.083),(.19,.076),(.39,.051),(.57,-.001)]
        for (x,z),(a,b) in zip(line,line[1:]):
            details.quad(nose.p(x,y-.022,z),nose.p(a,y-.022,b),
                         nose.p(a,y+.022,b),nose.p(x,y+.022,z),RUBBER)
            details.quad(nose.p(x,y+.022,z+.001),nose.p(a,y+.022,b+.001),
                         nose.p(a,y+.034,b+.001),nose.p(x,y+.034,z+.001),METAL)
    nose.box(0.,-.443,.357,.725,.147,.014,RUBBER)
    nose.panel(0.,-.443,.367,.697,.129,IVORY)
    nose.panel(-.314,-.443,.369,.062,.127,'335477')
    nose.panel(-.314,-.476,.371,.039,.015,'efad40')
    nose.number('916',-.146,-.443,.371,.098,'243537')
    nose.panel(-.008,-.443,.373,.036,.011,RUBBER)
    nose.number('331',.126,-.443,.371,.098,'243537')
    nose.rim(.286,-.443,.372,.09,.111,.009,RUBBER)
    nose.number('7',.286,-.443,.374,.068,'243537')
    nose.box(0.,.045,.093,.105,.166,.025,METAL)
    nose.panel(0.,.045,.109,.081,.139,SHELL)
    nose.number('7',0.,.045,.111,.09,IVORY)
    for s in (-1,1):
        nose.tube((.16*s,.566,-1.264),(.411*s,.685,-1.347),.013,RUBBER)
        nose.tube((.236*s,.651,-1.323),(.655*s,.729,-1.444),.014,RUBBER)
        # An ivory service band stops at the actual seam of each door.
        door=Frame(details,nose.p(s*.998,.166,-1.965),s*RIGHT+.116*UP+.092*OUT)
        door.panel(0.,0.,.002,.783,.132,IVORY)
        door.panel(0.,.09,.003,.774,.015,IVORY)
        door.panel(.014,-.003,.005,.198,.135,SHELL)
        door.number('07',.014,0.,.009,.105,IVORY)
        bay=Frame(details,nose.p(s*1.187,.166,-4.665),s*RIGHT)
        bay.panel(0.,0.,.006,4.21,.132,IVORY)
        bay.panel(0.,.091,.006,4.21,.015,IVORY)
        bay.panel(0.,-.302,.006,4.21,.039,METAL)
        for j in (-1,1):
            bay.panel(j*2.054,-.242,.008,.089,.052,AMBER)
        bay.number('07',s*.776,.695,.009,.471,IVORY)
        bay.panel(s*.767,.359,.009,.692,.022,IVORY)
        for j in range(5):
            bay.box(s*1.563,.499+j*.056,.01,.606,.027,.028,RUBBER)
            bay.panel(s*1.563,.512+j*.056,.027,.608,.011,METAL)
        for j in range(3):
            x=s*(.533+.102*j)
            face=Frame(details,nose.p(x,-.446,.341-.115*(abs(x)-.46)),OUT+.12*s*RIGHT)
            face.stroke(-.033*s,-.064,.033*s,.064,.004,.051,IVORY)
