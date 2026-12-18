"""Small non-playable streets seen through gates and windows.

This separate layer is disabled by the open-sky test. Never use it in a
solid-depth comparison, movement or visibility computation. The inner limit
of each street was measured at the existing sill, beyond the playable side.
"""
from math import pi,sin,cos
from random import Random
import numpy as np
from joinery import Model,Frame,UP,OUT,RIGHT,IVORY
from station import vent

STEEL=('586769',98)
BASE=('888a82',93)
PAINT=('4b6d6d',97)

def sawmill(model,origin,front,bays=5,level=9.2,paint=PAINT):
    f=Frame(model,origin,front)
    width=bays*4.2
    f.box(0,level*.5,-4.53,width,level,9.,('a49e8b',93))
    f.box(0,level*.24,-4.56,width+.16,level*.48,9.22,('977560',91))
    f.box(0,level-1.87,.037,width,3.73,.222,paint)
    f.box(0,level+.077,-4.428,width+.56,.202,9.86,STEEL)
    f.box(0,level-3.786,.175,width+.134,.098,.228,STEEL)
    for j in range(bays):
        x=(j-(bays-1)*.5)*4.2
        f.box(x-2.044,level*.5,.219,.157,level,.206,('696b66',98))
        # Clerestory ribbon with a dark reveal and stained glass.
        f.panel(x,level-1.63,.167,3.496,1.668,'384548')
        for v in [-1,1]:
            for u in range(5):
                colour=['64797a','667676','536968','62797d','566969','657475']
                f.panel(x+(u-2)*.667,level-1.63+v*.383,.182,.608,.692,colour[(u+3*j+v)%len(colour)])
        f.box(x,level-2.491,.21,3.681,.069,.243,STEEL)
        if j%3!=1:
            f.box(x,1.917,.083,3.118,3.834,.142,STEEL)
            vent(f,x,1.795,.166,2.876,3.526,18)
            f.box(x,3.77,.289,3.271,.16,.607,paint)
            f.panel(x,4.276,.213,.99,.595,'293e42')
            f.number(str(j+1).rjust(2,'0'),x,4.279,.222,.382,IVORY)
            for u in [-1.63,1.63]:
                f.box(x+u,.532,.372,.158,1.064,.174,('d6a141',97))
                for k in [.355,.689]:
                    f.panel(x+u,k,.47,.151,.158,'2c3839')
        else:
            f.box(x,1.167,.16,1.486,2.334,.099,STEEL)
            f.panel(x,1.836,.224,1.056,.645,'384749')
            vent(f,x,.525,.222,1.049,.39,6)
            f.box(x,2.475,.233,1.718,.094,.392,paint)
            f.box(x,level+.719,-2.8,2.085,1.438,2.473,('8d9490',98))
            vent(f,x,level+.695,-1.51,1.692,.744,5)
    for u in [-1,1]:
        f.tube((u*width*.492,0,.293),(u*width*.492,level,.293),.088,STEEL,7)
        f.box(u*width*.492,level-.115,.285,.408,.263,.423,STEEL)

def stack(model,x,base,z,h,r):
    # Tapered masonry stack with a dark cap, gallery band and paint courses.
    f=Frame(model,(x,base,z))
    for j in range(9):
        y1,y2=h*j/9,h*(j+1)/9
        col='966c58' if j<4 else ('d9cbaf' if j%2==0 else 'ab604a')
        r0,r1=r*(1-.047*j),r*(1-.047*(j+1))
        for s in range(14):
            a,b=2*pi*s/14,2*pi*(s+1)/14
            p=lambda y,t,r:f.p(r*cos(t),y,r*sin(t))
            model.quad(p(y1,a,r0),p(y2,a,r1),p(y2,b,r1),p(y1,b,r0),col,.83+.17*sin(a))
    for y in [h*.433,h*.746,h]:
        f.tube((0,y-.163,0),(0,y,0),r*(1.065-y/h*.42),STEEL,14)

def tanks(model,x,y,z,h,front):
    f=Frame(model,(x,y,z),front)
    for side in [-1,1]:
        u=1.85*side
        f.tube((u,0,0),(u,h,0),1.634,('889591',98),20)
        for v in [.8,h*.5,h-.674]:
            f.tube((u,v-.046,0),(u,v+.046,0),1.669,STEEL,20,False)
        f.tube((u,h,0),(u,h+.49,0),.635,STEEL,10)
        f.box(u,h*.635,1.639,.946,.769,.103,('a66d36',97))
        f.number('07' if side<0 else '08',u,h*.635,1.704,.437,IVORY)

def track(model,origin,front,run):
    f=Frame(model,origin,front)
    for j in range(run):
        x=.72*j
        f.box(x,.093,0,.228,.15,2.532,('655748',95))
    for s in [-1,1]:
        f.box(run*.36,.215,.761*s,run*.72,.135,.098,STEEL)
        f.box(run*.36,.293,.761*s,run*.72,.034,.154,('a29e8f',98))

def rail_yard(model):
    f=Frame(model,(0,0,0))
    # Lower tracks outside the clerestory windows. The inner lines at
    # x=-34.1 / z=46.9 leave the playable warehouse and loading doors free.
    f.box(-51.1,-8.696,24.9,34.,.364,65.,('838176',94))
    f.box(-6.55,-8.716,59.6,55.2,.369,25.4,('8a8475',94))
    f.box(-32.49,-8.738,34.75,3.28,.31,30.5,('80796e',94))
    f.box(31.7,-8.726,59.6,21.5,.332,25.4,('958b72',94))
    # The window nearest the corner looks diagonally *past* the first
    # warehouse. Continue the apron to a second shed and a boundary wall.
    f.box(-56.,-8.742,67.,50.,.391,21.,('847d6c',94))
    f.box(-74.,-8.756,25.,12.,.356,65.,('877d6a',94))
    f.box(-77.4,-5.32,30.,.62,6.67,92.,('969182',93))
    f.box(-77.4,-1.93,30.,.83,.17,92.,('6b6c63',98))
    f.box(-16.,-5.22,72.8,122.,6.84,.61,('807b70',91))
    f.box(-16.,-1.77,72.8,122.,.23,.78,STEEL)
    sawmill(model,(-67.76,-8.57,53.9),RIGHT,6,12.83,('797c74',97))
    sawmill(model,(-42.2,-8.56,66.9),-OUT,6,9.31,('777665',97))
    for x in [-39.2,-44.33]:
        track(model,(x,-8.493,50.),RIGHT,76)
    track(model,(-29.,-8.489,52.67),OUT,86)
    sawmill(model,(-51.,-8.54,35.),RIGHT,7,11.89)
    sawmill(model,(-54.,-8.54,6.67),RIGHT,6,9.29,('716f5c',97))
    sawmill(model,(2.,-8.535,60.7),-OUT,8,12.5,('52727a',97))
    tanks(model,-50.,-8.54,18.,10.6,RIGHT)
    tanks(model,-21.4,-8.54,62.,12.1,-OUT)
    for x,z,h in [(-62.4,33.5,23.4),(-62.4,39.7,23.4),(-58.6,11.,28.9),(8.8,70.1,21.6)]:
        stack(model,x,-8.52,z,h,1.294)
    for z in [-4.,6.,16.,26.,36.,46.]:
        f.tube((-36.48,-8.55,z),(-36.48,-.41,z),.119,STEEL,8)
        f.box(-38.23,-1.27,z,3.77,.13,.15,STEEL)
        f.stroke(-36.48,-3.08,-39.11,-1.27,z,.155,STEEL)
    for x in [-38.17,-39.57]:
        f.tube((x,-1.457,-4.),(x,-1.457,46.),.027,('3d494b',98),5)

def works(model):
    f=Frame(model,(0,0,0))
    # The green gates are openwork. Continue the concrete threshold outside
    # the frame and build the service road below it. Do not cap the mesh.
    f.box(17.81,40.839,37.853,7.788,.169,1.69,('77776f',93))
    f.box(34.8,40.542,49.335,82.,.512,24.11,('686965',93))
    f.box(32.,40.798,49.935,79.,.19,1.5,('b5b0a1',93))
    f.box(34.8,40.78,55.54,82.,.135,10.14,('918776',93))
    for x in np.arange(-4.,75.,3.82):
        f.panel(x,40.872,49.176,3.758,.105,('c3b598',93))
    road=Frame(model,(0.,40.8,0.),UP,-OUT)
    for x in np.arange(-4.,75.,4.1):
        road.panel(x,-44.234,.008,2.047,.119,'d2c2a1')
        road.panel(x,-48.863,.008,4.04,.108,'dcbb63')
    for x in [17.78,48.69]:
        for j in range(10):
            road.panel(x-3.19+.71*j,-38.275,.126 if x<20 else .008,.032,.795,'494944')
        road.panel(x,-39.178,.018,6.473,.224,'d6ccad')
        for k in [-1,1]:
            u=x+3.36*k
            f.box(u,41.398,39.912,.201,1.196,.218,('434b48',98))
            for offset in (.18,.54,.9):
                f.box(u,40.875+offset,39.912,.213,.162,.23,('e5b54c',97))
    f.box(-16.35,40.522,50.61,21.,.512,24.3,('777770',93))
    f.box(88.2,40.526,50.76,25.2,.485,24.3,('71716c',93))
    f.box(37.,42.98,60.61,126.,4.6,.44,('968e82',91))
    f.box(37.,45.29,60.61,126.,.14,.615,('aaa598',93))
    for x in np.arange(-25.,99.,4.):
        f.box(x,43.13,60.35,.276,4.734,.329,('9b9a8d',93))
    for x,sg in [(-23.,1),(97.,-1)]:
        f.box(x,43.22,49.631,.537,5.,22.932,('888980',93))
        sawmill(model,(x+sg*5.42,40.72,49.26),RIGHT*sg,4,10.42,('7e775f',97))
    for x in [-5.,24.3,64.5]:
        f.box(x,47.8,70.01,27.,15.,15.,('787d72',97))
        f.box(x,55.33,70.,28.,.34,15.73,STEEL)
        for offset in (-8.,0.,8.):
            for height in (48.88,52.98):
                f.panel(x+offset,height,62.46,7.39,1.619,'37494b')
                for n in (-2,-1,0,1,2):
                    f.panel(x+offset+n*1.237,height,62.44,.066,1.61,STEEL)
    sawmill(model,(19.14,40.843,53.17),-OUT,7,8.962,('647f7b',97))
    sawmill(model,(50.23,40.843,52.77),-OUT,6,9.916,('657a84',97))
    tanks(model,36.,40.843,54.,7.91,-OUT)
    stack(model,34.7,40.795,58.14,18.4,1.223)
    for x in (6.,29.,43.,60.):
        f.tube((x,40.85,49.97),(x,47.11,49.97),.072,STEEL,7)
        f.tube((x,47.11,49.97),(x,47.482,48.915),.048,STEEL,6)
        f.box(x,47.493,48.721,.274,.186,.665,STEEL)
        f.box(x,47.372,48.738,.239,.075,.466,'d9ceb3')

def cypress(f,x,y,z,height,shade):
    # Slender trees between the farmsteads, irregular in plan and in profile.
    f.tube((x,y-1.8,z),(x,y+height*.32,z),.16,'584d3b',5,False)
    peak=f.p(x+.12,y+height,z+.03)
    for j in range(6):
        a=2*pi*j/6
        b=2*pi*(j+1)/6
        def pt(t,h,r):
            return f.p(x+cos(t)*r*height,y+h*height,z+sin(t)*r*height)
        k=.85+.16*sin(a)
        f.model.quad(pt(a,.078,.054),pt(a,.32,.116),pt(b,.32,.116),pt(b,.078,.054),shade,k*.75)
        f.model.quad(pt(a,.32,.116),pt(a,.76,.071),pt(b,.76,.071),pt(b,.32,.116),shade,k)
        f.model.triangle(pt(a,.76,.071),peak,pt(b,.76,.071),shade,1.06*k)

def farmhouse(f,x,h,z,w,levels,hue,roof):
    top=h+2.98*levels+.521
    f.box(x,(h+top)*.5-2.4,z,w,top-h+4.8,6.4,hue)
    f.box(x,top,z,w+.63,.29,6.92,'a68165')
    for side in (-1,1):
        a=f.p(x+side*(w*.5+.39),top+.124,z+3.59)
        b=f.p(x+side*(w*.5+.39),top+.124,z-3.59)
        f.model.triangle(a,b,f.p(x+side*(w*.5-1.7),top+1.64,z),roof)
        a=f.p(x+w*.5+.39,top+.124,z+side*3.59)
        b=f.p(x-w*.5-.39,top+.124,z+side*3.59)
        f.model.quad(a,b,f.p(x-w*.5+1.7,top+1.64,z),f.p(x+w*.5-1.7,top+1.64,z),roof)
    f.box(x+w*.214,top+1.743,z-.87,.613,2.08,.592,'bc9d7c')
    f.box(x+w*.214,top+2.847,z-.87,.946,.216,.863,roof)
    n=round(w/2.8)
    for i in range(n):
        u=x+w*((i+.5)/n-.5)
        for j in range(levels):
            v=top-1.769-j*2.98
            f.panel(u,v,z+3.217,1.136,1.661,'ebd6a8')
            f.panel(u,v,z+3.25,.898,1.479,'4c5045')
            f.panel(u,v,z+3.29,.068,1.471,'978b75')

def vineyard(model):
    # The broken parapet at the end of the orchard looks across a strip
    # between the terrace wall (z=14.2) and the slopes starting at z=32.
    # Keep the inner edge below the lowest existing masonry, fall away
    # toward the rows of cypresses and finish underneath the distant hill.
    f=Frame(model,(0,0,0))
    rng=Random(17041)
    levels=[(13.82,1.85),(17.12,1.33),(22.56,-.055),(27.86,-2.61),
            (31.,-3.88),(34.,-6.92),(38.,-11.74)]
    for j,((z,y),(zz,yy)) in enumerate(zip(levels,levels[1:])):
        for x in range(45,85,4):
            model.quad(f.p(x,y,z),f.p(x,yy,zz),f.p(x+4,yy,zz),f.p(x+4,y,z),
                       ['696844','888258','787748','898450','918456','71694a'][j],rng.uniform(.95,1.05))
    f.box(61.,1.692,16.88,28.,.74,.34,('a59977',93))
    f.box(61.,2.074,16.88,28.07,.118,.387,('c0b38d',93))
    for x in (54.93,56.76,63.57,65.32,67.45,72.43):
        cypress(f,x,1.43,16.1+rng.uniform(-.48,.28),rng.uniform(3.7,5.6),rng.choice(['404f32','485d3b','54613f']))
    for x in np.arange(50.,78.,1.84):
        for j in [1,2,3]:
            z,y=levels[j]
            zz,yy=levels[j+1]
            h=rng.uniform(.64,.89)
            # A ridge of foliage above two shaded sides, plus sunlit stakes.
            for a,b,col in [(-.37,-.23,'4f5937'),(-.23,.23,'687244'),(.23,.37,'586238')]:
                ha=h if abs(a)<.3 else .075
                hb=h if abs(b)<.3 else .075
                model.quad(f.p(x+a,y+ha,z),f.p(x+a,yy+ha,zz),f.p(x+b,yy+hb,zz),
                           f.p(x+b,y+hb,z),col,rng.uniform(.9,1.065))
            f.box(x,y+.409,z,.066,1.14,.082,('77634a',93))

def countryside(model):
    vineyard(model)
    rng=Random(12283)
    def hill(u,d):
        return -6.77+.071*d+2.8*sin(u*.094+d*.069)+2.27*sin(d*.172-u*.065)
    # Both roads visible below the parapet already carry parked vehicles.
    # Keep their real gradients, extending the terrain beyond the outer kerb.
    f=Frame(model,(0,0,0))
    f.box(92.3,-7.82,-34.,46.,1.34,124.,'9b936b')
    f.box(87.2,-6.98,-37.2,12.,1.83,75.,('887e66',94))
    f.box(92.24,-4.46,-44.5,.73,4.75,69.,('b3a184',93))
    f.box(92.27,-2.048,-44.5,.93,.192,69.,'d5c39e')
    for x in np.arange(-78.,-10.,6.):
        f.box(92.11,-4.26,float(x),.887,4.85,.64,('bdab8f',93))
    for origin,direction,span in [((96.,0.,-40.),-RIGHT,146),((34.,0.,-101.),OUT,97),((49.,0.,32.),-OUT,76)]:
        g=Frame(model,origin,direction)
        for layer,(near,far,col) in enumerate([(0,14,'878c60'),(14,29,'92975f'),(29,46,'7d8657'),
                                              (46,58,'a19a6c'),(58,75,'879165'),(75,93,'9a9c71')]):
            for u in range(-span,span,9):
                p=lambda a,d:g.p(a,hill(a,d),-d)
                g.model.quad(p(u,near),p(u,far),p(u+9,far),p(u+9,near),col,rng.uniform(.94,1.05))
                if layer in (1,3) and (u//36)%3!=1:
                    # Follow the diagonal of this particular pair of triangles.
                    # A straight line from near to far would clip through it.
                    for q in (.08,.31,.54,.77):
                        def vine(t,s):
                            return ((1-t)*p(u+s*9,near)+t*p(u+s*9,far)+UP*.08)
                        def kink(s):
                            return (1-s)*p(u,near)+s*p(u+9,far)+UP*.08
                        a,b=q,q+.085
                        g.model.quad(vine(0,a),kink(a),kink(b),vine(0,b),'71784c')
                        g.model.quad(kink(a),vine(1,a),vine(1,b),kink(b),'6e764a')
        for i in range(-span+13,span-10,21):
            u=i+rng.uniform(-3.1,3.1)
            d=rng.uniform(17,69)
            farmhouse(g,u,hill(u,d),-d,rng.uniform(7.9,14.),rng.choice([1,2,2,3]),
                      rng.choice(['d5b283','dcc694','bf8e66','d8bb8d']),rng.choice(['a66344','ac7553']))
            for j in range(rng.randrange(2,6)):
                a=u+7+j*1.9
                b=d+sin(j)*2.7
                cypress(g,a,hill(a,b),-b,rng.uniform(5.6,10.3),rng.choice(['4b5d3d','586847','53623b']))

def ranges(patch):
    # Continuous rings rather than a separate backdrop behind each street.
    # Integer harmonics and a wrapped index give exactly the same last edge.
    from finishes import rgb
    bands=[(162.,11.4,'93986d','748460','859567'),
           (199.,19.8,'9da994','7b9187','869686'),
           (244.,32.2,'a5b1b0','97a9ad','a6b4ba')]
    n=440
    a=np.arange(n)*2*pi/n
    rows=[0.,.43,.68,.81,.93,1.]
    for k,(distance,h,foot,mid,crest) in enumerate(bands):
        phase=2.12*k
        ridge=(h+4.76*np.sin(a*7-phase)+4.15*np.cos(a*11+phase)+2.5*np.sin(a*17+.4-phase)
               +1.36*np.sin(a*32+phase)+.831*np.cos(a*59-phase)+.47*np.sin(113*a-3*phase))
        terrain=[]
        colours=[]
        for r in rows:
            u=a+.063*(1-r)*np.cos(17*a+phase)
            fold=.68*np.cos(u*31+phase)+.31*np.sin(u*58-1.8)+.23*np.cos(u*79+phase)
            radius=distance-(1-r)*19+1.2*np.cos(a*6+phase)+fold*.25
            y=-24+(ridge+24)*r+7*r*(1.-r)*fold
            terrain.append(np.stack([15.+np.sin(a)*radius,y,-28.+np.cos(a)*radius],1))
            c=(1.-r/.68)*rgb(foot)+r/.68*rgb(mid) if r<=.68 else (
                (1.-r)*rgb(mid)+(r-.68)*rgb(crest))/.32
            tint=1.+(.19-.045*k)*(.55*fold+.46*np.sin(u*16+phase)+.29*np.cos(47*u-1.31))
            colours.append(np.c_[np.rint(c*tint[:,None]).clip(1,255),np.full(n,255)])
        i=np.arange(n*(len(rows)-1))
        j=(i//n)*n+(i+1)%n
        indices=np.vstack([np.stack([i,j,i+n],1),np.stack([j,j+n,i+n],1)])
        patch.add(np.concatenate(terrain)[indices],np.concatenate(colours)[indices],3)
        patch.meta['exterior']+=len(indices)

def install(w,patch):
    street=Model()
    if w.id=='de_train':
        import siding
        rail_yard(street)
        siding.extend(street)
    elif w.id=='de_cache':
        import service_road
        works(street)
        service_road.install(street,w,patch)
    elif w.id=='de_inferno':countryside(street)
    elif w.id=='de_dust2':
        import terrace
        terrace.install(street)
    elif w.id=='de_nuke':
        import switchyard
        switchyard.install(w,patch,street)
    elif w.id=='de_anubis':
        import riverside
        riverside.install(street)
    street.flush(patch,3)
    if w.id=='de_inferno':ranges(patch)
