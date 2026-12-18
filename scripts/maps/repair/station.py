"""Matching finishes for the concourse, carriage, and yard service doors.

Measurements here are for the checked static export only. No freestanding
collision is introduced. Glass and enamel share the existing station atlas.
"""
import numpy as np
from math import cos,sin,pi
from joinery import Frame,UP,RIGHT,OUT,IVORY,DARK,GOLD

MARINE=('235659',97)
WATERLINE=('317474',97)
ALLOY=('909e99',98)
GASKET='26373c'
SLATE=('33474b',98)
PORCELAIN='ebe0bf'
SAFFRON='e4a138'
INK='19353a'

def vent(f,x,y,z,width,height,n):
    f.panel(x,y,z,width,height,'213238')
    pitch=height/n
    for i in range(n):
        v=y+(i-(n-1)*.5)*pitch
        f.panel(x,v,z+.004,width-.014,pitch*.57,('556669',98))
        f.panel(x,v+.23*pitch,z+.007,width-.012,pitch*.086,'859493')
    f.rim(x,y,z+.01,width+.026,height+.026,.014,SLATE)

def carriage(model):
    f=Frame(model,(0,0,-38.509))
    # The curve and the flex joint of the two coaches remain uncovered.
    for x1,x2 in [(-61.03,-48.025),(-47.47,-30.55)]:
        f.plane(x1,-1.583,.011,x2-x1,.103,MARINE)
        f.plane(x1,-1.617,.012,x2-x1,.019,SAFFRON)
    for x1,x2 in [(-60.99,-49.85),(-45.628,-32.38)]:
        span=x2-x1
        f.plane(x1,-4.014,.006,span,.782,MARINE)
        f.plane(x1,-3.276,.009,span,.081,WATERLINE)
        f.plane(x1,-3.176,.008,span,.037,SAFFRON)
        f.plane(x1,-3.966,.01,span,.031,SAFFRON)
        f.plane(x1,-4.032,.011,span,.062,SLATE)
        for j in range(1,int(span/.742)+1):
            f.plane(x1+.742*j,-3.917,.012,.007,.601,('244649',97))
    # Panes are individually recessed behind black gaskets and aluminium
    # retaining clips. The narrow hopper panes reflect a lighter sky.
    centers=[-56.480,-54.7015,-52.9235,-51.151,-44.3285,-42.5555,-40.7785,
             -39.0055,-37.2255,-35.4485,-33.6755]
    for i,x in enumerate(centers):
        y=-2.595
        f.panel(x,y,.012,1.276,.948,GASKET)
        f.panel(x,-2.776,.017,1.182,.501,('284450' if i%3 else '2d4953',137))
        f.panel(x,-2.326,.017,1.182,.336,('4b6a71',137))
        f.rim(x,y,.033,1.296,.971,.021,('697675',98))
        f.panel(x,-2.512,.029,1.213,.061,SLATE)
        f.panel(x,-2.49,.035,1.193,.013,'bac0b3')
        f.box(x,-3.084,.019,1.301,.031,.062,ALLOY)
        for side in [-1,1]:
            f.panel(x+side*.51,-2.512,.035,.059,.029,'b5b9ac')
            f.panel(x+side*.637,-2.97,.037,.018,.034,IVORY)
        # Narrow stampings in the enamel, below the window reveal.
        for k in range(3):
            f.panel(x,-3.86+k*.047,.014,1.323,.018,('416e6b',97))
            f.panel(x,-3.875+k*.047,.014,1.317,.009,INK)
    for x in (-51.865,-40.76,-34.145):
        f.panel(x,-3.526,.017,1.2,.325,('224f53',97))
        f.badge(x,-3.526,.022,.24,IVORY)
        for k in [-1,1]:
            f.panel(x+k*.387,-3.534,.022,.32,.033,'f1c674')
            f.panel(x+k*.326,-3.596,.022,.221,.012,IVORY)
    for i,(x,no) in enumerate([(-49.111,'01'),(-46.368,'02'),(-31.636,'02')]):
        f.rim(x,-3.124,.023,1.465,2.455,.033,SLATE)
        f.panel(x,-3.126,-.071,1.36,2.32,'20393a')
        for k in [-1,1]:
            a=x+.333*k
            f.panel(a,-3.126,-.061,.645,2.311,MARINE)
            f.panel(a,-2.638,-.048,.473,1.009,GASKET)
            f.panel(a,-2.638,-.039,.406,.951,('254550',137))
            f.rim(a,-2.639,-.033,.45,.99,.016,ALLOY)
            f.panel(a,-3.256,-.038,.635,.047,SAFFRON)
            f.rim(a,-3.751,-.045,.45,.713,.021,('417170',97))
            u=x+.091*k
            f.box(u,-3.42,-.042,.066,.36,.05,SLATE)
            f.tube((u,-3.537,.009),(u,-3.315,.009),.015,'c6c3b3')
            for v in [-3.537,-3.315]:
                f.tube((u,v,-.041),(u,v,.009),.015,'9ba7a3',6,False)
        f.box(x,-4.295,.033,1.413,.045,.162,DARK)
        f.panel(x,-4.294,.117,1.335,.022,GOLD)
        f.box(x,-1.746,.039,.505,.199,.077,SLATE)
        f.panel(x,-1.745,.082,.472,.168,INK)
        f.number(no,x,-1.746,.086,.118,IVORY)
        xside=x+(-.853 if i==0 else .853)
        f.box(xside,-2.878,.017,.207,.348,.044,GASKET)
        f.panel(xside,-2.876,.043,.173,.313,'c6b891')
        f.disk(xside,-2.811,.046,.051,'2c7655')
        f.disk(xside,-2.936,.046,.044,'963a2d')
        # Header vent, with a visible lip instead of a grey rectangle.
        vent(f,x,-1.371,.045,.911,.122,3)

def board(f,x,y,z,number,sign=1):
    f.box(x,y,z,1.358,.47,.075,SLATE)
    f.panel(x,y,z+.041,1.293,.412,'123d43')
    f.panel(x-.455,y,z+.044,.372,.405,SAFFRON)
    f.number(number,x-.456,y,z+.05,.211,INK)
    f.badge(x-.047,y,z+.047,.211,IVORY)
    f.panel(x+.19,y,z+.047,.012,.276,ALLOY)
    f.arrow(x+.41,y,z+.047,.238,sign,IVORY)

def clock(f,x,y,z):
    # A station clock with enamel bezel and cast-shadow rim.
    f.tube((x,y,z-.078),(x,y,z),.412,SLATE,36)
    f.disk(x,y,z+.005,.379,'d6bc83',36)
    f.disk(x,y,z+.007,.36,'f3e8c8',36)
    for j in range(60):
        dx,dy=sin(j*pi/30),cos(j*pi/30)
        r=.27 if j%5==0 else .317
        f.stroke(x+dx*r,y+dy*r,x+dx*.34,y+dy*.34,z+.011,.023 if j%5==0 else .009,INK)
    f.stroke(x,y,x-.154,y+.111,z+.019,.043,INK)
    f.stroke(x,y,x+.212,y+.132,z+.022,.023,INK)
    f.stroke(x+.045,y+.072,x-.133,y-.218,z+.024,.01,'ad442a')
    f.disk(x,y,z+.029,.029,'b96133')

def platform(model):
    # The facing of the two platform buildings is at z=-31.699. Windows on
    # the returning wall in the recess are set back by another 3.251 m.
    f=Frame(model,(0,0,-31.699),-OUT)
    for x in [37.395,52.033]:
        # The shutters extend past the transom. Keep the brackets bolted
        # into the lintel, with a clear gap between the plate and the glass.
        for side in [-1,1]:
            u=x+side*1.266
            f.panel(u,-1.618,.159,.804,2.769,'324b4b')
            f.rim(u,-1.618,.172,.834,2.806,.061,('53746d',95))
            for j in range(26):
                y=-2.891+j*.102
                f.panel(u,y,.174,.714,.079,('486561',95))
                f.panel(u,y+.034,.177,.714,.009,'819188')
            f.panel(u,-1.616,.182,.718,.083,('59756f',95))
            for dy in [-1.026,0.,1.026]:
                f.panel(u-side*.263,-1.618+dy,.185,.256,.052,DARK)
                for k in (-1,1):
                    f.disk(u-side*.263+k*.085,-1.618+dy,.19,.011,ALLOY,6)
            f.box(x+.475*side,-.264,.037,.039,.552,.054,SLATE)
            f.box(x+.475*side,-.02,.065,.106,.109,.028,SLATE)
            f.disk(x+.475*side,-.02,.082,.016,ALLOY,8)
        f.box(x,-3.107,.076,1.778,.065,.196,('b0ae9b',93))
    # Recessed mortar along the back of the sculpted coping stones.
    for left,right in ((33.17,39.93),(49.48,55.86)):
        f.box((left+right)*.5,-4.325,.204,right-left,.17,.312,('715a46',93))
    # Use the former blanked-off opening as a glazed route display.
    x=33.353
    f.box(x,-2.252,.105,1.876,1.403,.126,MARINE)
    f.panel(x,-2.252,.172,1.763,1.277,INK)
    f.panel(x,-2.381,.179,1.638,.886,'d6d4bd')
    f.badge(x-.645,-1.833,.181,.137,IVORY)
    f.number('02',x+.614,-1.818,.181,.145,IVORY)
    f.plane(x-.452,-1.833,.185,.788,.037,SAFFRON)
    for j in range(3):
        y=-2.112-.22*j
        f.panel(x,y,.183,1.392,.012,'888b7c')
    route=[(-.722,-.167),(-.449,-.167),(-.29,.015),(.236,.015),(.427,.176),(.711,.176)]
    for a,b in zip(route,route[1:]):
        f.stroke(x+a[0],-2.34+a[1],x+b[0],-2.34+b[1],.19,.042,'2c7473')
    for u,v in route:
        f.disk(x+u,-2.34+v,.193,.048,INK,10)
        f.disk(x+u,-2.34+v,.195,.029,IVORY,10)
        f.panel(x+u,-2.443+v,.196,.108,.021,SLATE)
    f.rim(x,-2.252,.197,1.817,1.329,.025,ALLOY)
    clock(f,35.049,-2.126,.115)
    board(f,37.395,-.475,.103,'02',-1)
    board(f,52.033,-.475,.103,'01',1)
    # Double doors and bronze pull handles inside the alcove.
    a=Frame(model,(44.7*-1,0,-28.448),-OUT)
    for side in (-1,1):
        x=side*.098
        a.box(x,-2.988,-.135,.073,.465,.072,'634b32')
        a.tube((x,-3.157,-.056),(x,-2.82,-.056),.024,'d4b476',8)
        for y in (-3.157,-2.82):
            a.tube((x,y,-.167),(x,y,-.056),.02,'ac8851')
    for x in [-.455,.455]:
        a.box(x,-.86,.037,.042,.453,.08,SLATE)
    board(a,0,-1.176,.082,'02',-1)
    # Slip-resistant grooved tiles and the platform edge, following the
    # existing brick course. Keep the stair landing and the track clear.
    ground=Frame(model,(0,-4.369,-37.285),UP,-OUT)
    for j in range(37):
        x=-55.494+.585*j
        hue=['d0a04a','e5b55d','daaa4f','c9994b','d9aa57'][j%5]
        ground.panel(x,0,.006,.579,.244,(hue,93))
        for k in [-1,0,1]:
            ground.panel(x,.064*k,.009,.494,.016,'a77837')
            ground.panel(x,.064*k+.01,.01,.494,.007,'f0cc7b')
        ground.panel(x,.194,.007,.582,.044,'efe2be')
    for x in [-49.111,-46.368]:
        for k in [-1,1]:
            ground.stroke(x+.3*k,-.26,x,-.438,.009,.056,'ede0ba')

def flash(f,x,y,z,scale):
    p=lambda u,v,h:f.p(x+u*scale,y+v*scale,z+h)
    for r,t,color in [(1.,0,INK),(.82,.004,'edb835')]:
        f.model.triangle(p(-.5*r,-.334*r,t),p(.5*r,-.334*r,t),p(0,.548*r,t),color)
    for a,b,c in [((.062,.262),(-.128,-.033),(-.021,-.033)),
                  ((-.041,.064),(.105,.064),(-.062,-.23))]:
        f.model.triangle(*(p(*v,.008) for v in (a,b,c)),INK)

def sign_fronts(w):
    # Decal meshes are merged by material, not by plaque. Split them
    # at the physical gap between signs, also across adjacent doors.
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    from world import normals
    for i,k,p,m in w.raw_primitives():
        if m not in (121,147,148,149,371):continue
        v,f=w.geometry(i,p)
        _,index=np.unique(np.rint(v*1000).astype('i').view('V12'),return_inverse=True)
        a=index.ravel()[f]
        graph=coo_matrix((np.ones(2*len(f)),(a[:,:2].ravel(),a[:,1:].ravel())),shape=(len(v),len(v)))
        _,group=connected_components(graph,directed=False)
        for g in np.unique(group[a[:,0]]):
            tri=v[f[group[a[:,0]]==g]]
            n,area=normals(tri)
            if area.max()<.003:continue
            front=np.rint(n[area.argmax()])
            if abs(front[1])>.01 or np.linalg.norm(front)!=1:continue
            points=tri.reshape(-1,3)
            lo,hi=points.min(0),points.max(0)
            middle=(lo+hi)*.5
            middle+=front*(np.dot(hi-lo,np.abs(front))*.5)
            width=(hi-lo)[0]+(hi-lo)[2]-(hi-lo)@np.abs(front)
            height=(hi-lo)[1]
            yield i,front,middle,round(float(width),3),round(float(height),3)

def yard_plates(model,w):
    # Printed enamel on the existing mounting faces. Numbers identify
    # service bays, never the bomb sites or a gameplay objective.
    for i,normal,centre,a,b in sign_fronts(w):
        if i==1362:continue  # Bay 05 already has a finished face in the export.
        f=Frame(model,centre,normal)
        w0=a-.018
        h0=b-.018
        # Subtle turned edges and a consistent border over the old frame.
        f.box(0.,0.,-.001,w0,h0,.012,SLATE)
        inset=min(w0,h0)*.046
        w1=w0-inset
        h1=h0-inset
        colour='173f47' if (i%5)!=1 else '245260'
        f.panel(0,0,.008,w1,h1,colour)
        if a>1.:
            code='04' if i==1361 else ('06' if centre[2]>33 else '07')
            f.panel(0,h1*.415,.012,w1,h1*.06,IVORY)
            f.panel(0,-h1*.398,.012,w1,h1*.088,SAFFRON)
            f.number(code,0,.008,.016,.57*h1,IVORY)
        elif a>1.7*b:
            f.badge(-a*.303,0,.017,.4*b,SAFFRON)
            f.panel(-.091*a,0,.015,.009,.66*b,'9caa9f')
            f.number(str(i%88+10),.151*a,0,.017,.51*b,IVORY)
        elif a>=b:
            f.panel(-.265*w1,0,.013,.468*w1,h1,SAFFRON)
            f.badge(-.265*w1,0,.016,min(.39*h1,.26*w1),INK)
            f.number(str(i%88+10),.231*w1,0,.017,.341*h1,IVORY)
        else:
            f.panel(0,.063*h1,.011,w1*.943,.8*h1,'e4dfc1')
            f.panel(0,-.408*h1,.012,w1*.903,.074*h1,'de9a34')
            if i%3==0:
                # No entry, including the knockout through the red disk.
                f.disk(0,.119*h1,.014,w1*.331,'bb3828',20)
                f.panel(0,.119*h1,.017,w1*.493,w1*.092,IVORY)
            elif i%3==1:
                flash(f,0,h1*.103,.014,w1*.673)
            else:
                # An industrial rail-crossing symbol, outlined on both sides.
                f.panel(0,.021*h1,.014,w1*.047,.406*h1,INK)
                for j in [-1,1]:
                    f.stroke(-w1*.294,h1*.119-j*w1*.146,w1*.294,h1*.119+j*w1*.146,.017,.114*w1,INK)
                    f.stroke(-w1*.267,h1*.119-j*w1*.134,w1*.267,h1*.119+j*w1*.134,.019,.058*w1,'bc3e27')
            f.badge(-.282*w1,-.225*h1,.018,.081*h1,INK)
            f.panel(.098*w1,-.214*h1,.018,.425*w1,.036*h1,INK)
            f.panel(.03*w1,-.266*h1,.018,.289*w1,.016*h1,INK)
        for x in [-1,1]:
            for y in [-1,1]:
                f.disk((.5*w0-inset)*x,(.5*h0-inset)*y,.023,min(.008,.016*h0),ALLOY,6)

CASTINGS=[
    ((-15.910,-2.540,-22.129),-OUT), ((18.212,-2.024,-38.793),-OUT),
    ((44.571,-4.300,13.976),OUT), ((17.241,-1.923,-17.932),-RIGHT)
]

def plaque_bodies(tri):
    # Keep the cast rims but strip the old raised lettering under the
    # new caution symbol. Facing surfaces protrude up to 44 mm.
    keep=np.ones(len(tri),bool)
    for centre,front in CASTINGS:
        rel=tri-centre
        z=rel@front
        centreline=(np.abs(rel@np.cross(UP,front))<.31)&(np.abs(rel[:,:,1])<.17)
        keep&=~(centreline.all(1)&(z.max(1)>.014)&(z.max(1)<.056))
    return tri[keep]

def caution(model):
    # Use the four measured front planes, retaining their original rims.
    for centre,front in CASTINGS:
        f=Frame(model,centre,front)
        for size,z,col in [(.493,.011,'ecaa2b'),(.451,.014,INK),(.414,.017,'f0b338')]:
            f.model.quad(f.p(-size,0,z),f.p(0,-size,z),f.p(size,0,z),f.p(0,size,z),col)
        f.model.quad(f.p(-.038,-.096,.022),f.p(.038,-.096,.022),
                     f.p(.061,.224,.022),f.p(-.061,.224,.022),INK)
        f.disk(0,-.181,.022,.049,INK)
        for x in (-.358,.358):
            f.disk(x,0,.024,.014,SLATE,8)
            f.disk(x,.003,.027,.008,'ccccac',6)

def entrance(model):
    # Centre of the exterior lintel. Positive x is to the right as you
    # approach the stairs from spawn (towards increasing world z).
    f=Frame(model,(-22.86,0,-32.106),-OUT)
    f.box(0,-2.347,.066,2.011,.302,.082,SLATE)
    f.panel(0,-2.347,.11,1.964,.251,'153c42')
    f.panel(-.773,-2.347,.113,.403,.251,SAFFRON)
    f.number('03',-.773,-2.347,.118,.162,INK)
    f.badge(-.387,-2.347,.114,.146,IVORY)
    f.panel(.201,-2.345,.115,.767,.03,'d7d1ad')
    f.arrow(.787,-2.344,.116,.16,-1,IVORY)
    for s in (-1,1):
        x=s*.993
        f.panel(x,-4.274,.034,.066,2.085,('5a7474',97))
        for j in range(5):
            f.panel(x,-5.211+j*.115,.038,.065,.068,'e4ad48')
        for j in range(4):
            f.disk(x,-3.292-j*.475,.042,.014,'b1ad93',6)
    for x in (-.705,.705):
        f.box(x,-2.164,.315,.444,.064,.246,SLATE)
        f.box(x,-2.194,.316,.36,.044,.164,'ffe2a0')
    # Steel service cabinet with vent, hinged cover and isolation switch.
    x=2.166
    f.box(x,-2.943,.095,.838,1.194,.159,('43585b',98))
    f.panel(x,-2.943,.178,.763,1.12,('83908a',98))
    f.rim(x,-2.943,.18,.723,1.084,.011,('4e625e',98))
    vent(f,x,-2.59,.182,.546,.183,4)
    flash(f,x,-2.978,.185,.341)
    for j in [-1,1]:
        f.box(x+.36,-2.944+j*.367,.187,.051,.14,.061,SLATE)
    f.box(x-.294,-3.115,.199,.044,.212,.052,DARK)
    f.panel(x,-3.317,.185,.365,.082,'414e49')
    f.badge(x-.11,-3.317,.19,.05,'e7debe')
    f.number('03',x+.08,-3.317,.19,.054,IVORY)
    f.tube((1.667,-3.552,.061),(1.667,-2.021,.061),.024,ALLOY)
    for y in [-3.37,-2.68,-2.223]:
        f.box(1.667,y,.068,.112,.038,.061,SLATE)
    f.box(2.514,-3.659,.095,1.781,.076,.113,SLATE)
    # Narrow expanded-metal gate at the adjacent utility enclosure.
    g=Frame(model,(-28.72,-5.486,-30.994),-OUT)
    for x in (-2.092,-1.056,0.,1.056,2.092):
        g.box(x,.904,.008,.048,1.796,.068,('624b3b',96))
        g.box(x,1.803,.008,.067,.047,.087,('7c6750',96))
        g.box(x,.139,.008,.094,.193,.112,SLATE)
    for y in (.236,1.234,1.741):
        g.box(0,y,.034,4.228,.034,.036,('796151',96))
    for x in (-1.569,-.524,.524,1.569):
        g.stroke(x-.484,.247,x+.484,1.727,.057,.019,'825f46')

def lamp(f,x,y,z,r,colour):
    # Fluted safety glass and a pressed metal lens ring on a short barrel.
    f.tube((x,y,z-.118),(x,y,z),r,SLATE,16)
    for depth,scale,paint in [(0.002,.944,ALLOY),(.005,.845,DARK),(.008,.761,colour)]:
        f.disk(x,y,z+depth,r*scale,paint,16)
    for j in (-2,-1,0,1,2):
        f.panel(x+.231*r*j,y,z+.011,r*.043,r*(1.37-.122*abs(j)),'ccb595')
    f.stroke(x-.37*r,y+.31*r,x+.161*r,y+.515*r,z+.012,.092*r,'ffedbc')

def buffer(f,x,y,z):
    # A steel buffer has a shallow convex wear surface. Follow the four
    # measured radii of the cap, leaving the cast socket and air hose exposed.
    t=np.arange(20)*(2*pi/20)
    a=np.cos(t)
    b=np.sin(t)
    ring=lambda r,d:[f.p(x+r*u,y+r*v,z+d) for u,v in zip(a,b)]
    prev=ring(.197,-.036)
    for r,d,paint in [(.198,-.019,('303c40',98)),(.186,-.013,('918979',98)),
                      (.169,-.011,('384247',98)),(.146,-.006,('555e60',98)),
                      (.098,-.001,('666e6d',98)),(.039,.004,('555d60',98))]:
        face=ring(r,d)
        for j in range(20):
            gain=round(.87+.17*b[j]+.044*a[j],2)
            f.model.quad(prev[j-1],prev[j],face[j],face[j-1],paint,gain)
        prev=face
    f.disk(x,y,z+.004,.039,('4e5958',98),20)
    for sx in (-1,1):
        for sy in (-1,1):
            f.disk(x+.193*sx,y+.149*sy,z-.132,.016,SLATE,6)

def shunter(model):
    # Two different ends of the same locomotive. The cooler at the rear is
    # set deeper than the hood, and the outer lamp sockets are asymmetric.
    cab=Frame(model,(2.8702,-8.0518,26.289),(1,0,0))
    rear=Frame(model,(-7.06119,-8.0772,26.289),(-1,0,0))
    for front,f in ((True,cab),(False,rear)):
        # Recessed headlamps above the windscreen and the cooler. The
        # original export only retained a grey triangular fragment of glass.
        lamp(f,0.,3.483 if front else 2.977,-.859 if front else -.276,
             .121,'fae2b2' if front else 'e3ba7d')
        for side in (-1,1):
            buffer(f,side*.762,.112 if front else .138,.138 if front else .145)
            lamp(f,side*(1.133 if front else 1.212),.778 if front else .8,
                 .063 if front else .074,.124,'ffdc9b' if front else 'ac4530')
            f.panel(side*.944,.489,-.094,1.086,.194,INK)
            for j in range(5):
                d=.536+.192*j
                f.stroke(side*(d-.054),.412,side*(d+.054),.56,-.086,.082,('daa34d',97))
            for j in range(4):
                f.disk(side*(.455+.253*j),.34,-.089,.016,ALLOY,6)
            f.box(side*.699,.86,-.091,.494,.166,.057,SLATE)
            f.rim(side*.699,.86,-.058,.486,.164,.012,ALLOY)
            f.number('742',side*.699,.86,-.053,.1,IVORY)
    for center,width,low,high in [(-1.092,.43,2.325,3.012),(0.,.966,2.514,3.235),(1.093,.437,2.311,3.047)]:
        y=(low+high)/2
        cab.panel(center,y,-.941,width,high-low,GASKET)
        cab.panel(center,y,-.937,width-.066,high-low-.072,('2f505b',137))
        cab.panel(center,high-.131,-.934,width-.069,.168,('4d6871',137))
        cab.rim(center,y,-.928,width+.012,high-low+.012,.014,ALLOY)
        cab.box(center,low-.01,-.932,width+.04,.032,.063,SLATE)
        cab.stroke(center-width*.26,low+.039,center+width*.19,y+.021,-.905,.018,INK)
        cab.stroke(center+width*.173,y-.098,center+width*.173,y+.128,-.9,.021,DARK)
    cab.box(1.289,2.112,-.911,.045,.28,.079,ALLOY)
    cab.box(1.289,2.11,-.862,.033,.174,.032,INK)
    cab.panel(-1.092,1.918,-.938,.582,.365,MARINE)
    cab.badge(-1.092,1.918,-.932,.252,IVORY)
    for side in (-1,1):
        vent(cab,.427*side,1.663,-.142,.173,.674,9)
        cab.box(side*.318,1.221,-.104,.046,.048,.105,SLATE)
        cab.box(side*.318,1.976,-.104,.046,.048,.105,SLATE)
    cab.rim(0.,1.567,-.151,.511,.864,.021,('395758',97))
    cab.badge(0.,1.627,-.142,.201,'d5bc84')
    vent(rear,0.,2.178,-.289,1.135,1.062,15)
    for x in (-.493,-.159,.159,.493):
        rear.box(x,2.178,-.264,.019,1.063,.034,SLATE)
    for side in (-1,1):
        rear.box(side*.316,1.232,-.182,.051,.043,.276,SLATE)
        rear.box(side*.316,2.685,-.182,.051,.043,.276,SLATE)
    rear.panel(0.,1.299,-.281,.981,.172,('e1b358',97))
    rear.panel(0.,1.3,-.278,.926,.139,INK)
    rear.badge(0.,1.3,-.272,.107,IVORY)
    for side in (-1,1):
        rear.panel(.278*side,1.3,-.272,.25,.018,IVORY)

def instruments(w,model,groups,keep,col):
    # These are pressure pipes and two models of wall meter. Their scale,
    # facing and depth change around the station. Work in each case's local
    # coordinates so the readout stays on the cover, clear of the shutoff.
    from finishes import coating
    col[:]=coating(('866643',98))
    labels=np.concatenate([np.full(len(tri),i) for (i,k),tri in groups])[keep]
    centres=np.concatenate([tri.mean(1) for _,tri in groups])[keep]
    for (i,k),_ in groups:
        if i not in (5687,5688,5689,5690,5691,*range(5695,5706)):continue
        prim=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][k]
        v,faces=w.geometry(i,prim)
        centre=(v.min(0)+v.max(0))*.5
        digital=len(faces)<3000
        axis=0 if np.ptp(v[:,0])>.29 else 2
        if digital:axis=2-axis
        direction=np.sign(np.median(v[:,axis]-centre[axis]))
        front=np.eye(3)[axis]*direction
        f=Frame(model,centre,front)
        y=centres[:,1]-centre[1]
        case=labels==i
        col[case]=coating(('83a399' if digital else '7d9298',97))
        col[case&(np.abs(y-.054)<.016)]=coating(('365356',98))
        col[case&(y>.165)]=coating(('997349',98))
        col[case&(y<-.171)]=coating(('46565a',98))
        if digital:
            f.box(0,.105,.107,.189,.098,.071,('234245',97))
            f.rim(0,.105,.144,.18,.082,.009,('bec5ad',98))
            f.number(str(5019+7*(i-5687)),0,.107,.146,.039,IVORY)
            f.panel(.069,.107,.146,.014,.041,'c5532a')
        else:
            f.tube((0,.11,.074),(0,.11,.166),.079,SLATE,14)
            f.disk(0,.11,.168,.069,ALLOY,18)
            f.disk(0,.11,.17,.059,'f2e5c5',18)
            for j in range(9):
                a=(j/8-.5)*4.5
                s,c=sin(a),cos(a)
                f.stroke(.038*s,.11+.038*c,.051*s,.11+.051*c,.172,.004,INK if j<7 else 'c33d2b')
            f.stroke(-.028,.143,.005,.102,.173,.006,'b34127')
            f.disk(0,.11,.175,.008,GASKET,7)
        z=.126 if digital else .157
        f.box(0,-.062,z-.041,.108,.052,.08,('d7aa58',97))
        for j in range(3):
            f.panel(-.005,-.076+.014*j,z+.002,.063+.009*j,.005,'60452c')
        for s in (-1,1):
            f.disk(s*.046,-.062,z+.002,.005,('736a55',98),6)

def service_panel(model):
    # West face of the metering cabinet beside the overhead loading door.
    # Leave the upper pipe joints exposed, including the two narrow elbows.
    f=Frame(model,(35.559,-3.721,-8.543),-OUT)
    # The original runs bend into the wall before reaching the box. Add
    # connectors around the measured ends and gland nuts in the lintel.
    for x,z in [(-.077,.042),(-.153,.026)]:
        f.tube((x,.316,z),(x,.554,z),.023,('aa865a',98),8)
        f.tube((x,.47,z),(x,.528,z),.034,SLATE,8,False)
        f.tube((x,.338,z),(x,.376,z),.03,ALLOY,6,False)
        f.box(x,.336,.018,.069,.036,.094,SLATE)
    f.rim(0.,0.,.003,.361,.65,.014,GASKET)
    f.rim(0.,0.,.007,.342,.63,.007,ALLOY)
    for y in [-.204,.204]:
        f.box(-.171,y,.008,.019,.07,.014,SLATE)
    f.box(.127,-.008,.012,.016,.093,.017,SLATE)
    f.box(.127,-.008,.021,.01,.078,.013,ALLOY)
    vent(f,0.,-.193,.009,.24,.09,5)
    f.panel(0.,.171,.01,.213,.095,INK)
    f.panel(-.058,.171,.014,.078,.078,SAFFRON)
    f.number('04',.043,.171,.015,.058,PORCELAIN)
    for y in [.15,.17,.19]:
        f.panel(-.058,y,.018,.052,.008,INK)

def install(model,w):
    service_panel(model)
    shunter(model)
    yard_plates(model,w)
    carriage(model)
    platform(model)
    caution(model)
    entrance(model)
