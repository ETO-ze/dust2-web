"""Measured fittings for the arcade and the two delivery vans in Inferno."""
from math import pi,cos,sin
from random import Random
import numpy as np
from world import normals
from finishes import coating
from joinery import Frame,IVORY,UP,OUT,RIGHT
from hardware import parts

# Local frames taken at the centres of the back axles. The van tilted on
# the plinth has a detached front wheel and a pitched, rolled body.
VANS=[
    (np.array([-46.015663,-1.739353,-22.425137]),np.array([
        [.614475,-.176046,.769044],[.098209,.984272,.146846],[-.7828,-.014706,.6221]])),
    (np.array([-40.442177,-1.213482,-22.74986]),np.array([
        [.324752,0,.945799],[0,1,0],[-.945799,0,.324752]]))
]

def paint(m,tri,col):
    if m==801:
        # The slats and the narrow folded legs come from a single paint.
        # Classify whole connected pieces so the wood grain never changes
        # colour along the diagonal of an individual slat.
        col[:]=coating(('364c4c',98))
        for ix,_,lo,hi in parts(tri):
            dx,dy,dz=hi-lo
            if max(dx,dz)>.43 and dy<.19 and len(ix)<=28:
                shade=('b67546','a66438','c0824e')[round((lo[1]+hi[1])*6)%3]
                col[ix]=coating((shade,95))
            elif max(dx,dy,dz)<.035:
                col[ix]=coating(('b9ac83',98))
        return
    if m not in (184,185,186,187,188,189):return
    c=tri.mean(1)
    a,b=[(c-p)@mat for p,mat in VANS]
    # The vehicles meet at a corner. A local box test prevents the rear
    # lamp of the level van picking up the other van's bumper material.
    first=(np.abs(a[:,0])<1.35)&(a[:,2]<5.01)
    x,y,z=np.where(first[:,None],a,b).T
    u=np.abs(x)
    if m in (184,186):
        col[first]=coating(('a44335',97))
        col[~first]=coating(('426574',97))
        if m==184:
            bumper=(((z>4.53)|(z<-.885))&(y<.366))|(y<.086)
            col[bumper]=coating(('464c4e',255))
            col[(z>4.901)&(u<.172)]=coating(('dad5c2',255))
            col[(z>4.598)&(y>=.36)&(y<.731)&(u<.526)]=coating(('283238',98))
            col[(z>4.68)&(y>.4)&(y<.67)&(u<.499)&(np.ptp(tri@VANS[1][1][:,1],axis=1)<.039)]=coating(('8b9b9b',98))
            col[(y>1.12)&(z>3.68)]=coating(('292f32',255))
            col[(z<-.93)&(u<.23)]=coating(('454943',255))
    elif m in (187,188):
        col[y<.43]=coating(('282a2b',255))
        col[y>=.43]=coating(('414447',98))

def lenses(tri):
    # A tint per whole source triangle produces a sawtooth where two colours
    # meet. Clip only the lamp glass into real horizontal lens bands.
    for face in tri:
        c=face.mean(0)
        a,b=[(c-p)@mat for p,mat in VANS]
        first=abs(a[0])<1.35 and a[2]<5.01
        x,y,z=a if first else b
        p,mat=VANS[not first]
        if z>4.3: sections=[(.496,'e59d37'),(.509,'545550'),(.66,'e6e1cc'),(1.,'fbf8e4')]
        elif z<0: sections=[(.871,'a2372c'),(.895,'6f3329'),(1.09,'e89931')]
        else:
            yield face,coating(('364f58',255))
            continue
        remain=list((face-p)@mat)
        for y0,hue in sections:
            if not remain:break
            piece=[]
            upper=[]
            for k,u in enumerate(remain):
                v=remain[k-1]
                if (u[1]<y0)!=(v[1]<y0):
                    q=v+(u-v)*((y0-v[1])/(u[1]-v[1]))
                    piece.append(q)
                    upper.append(q)
                (piece if u[1]<y0 else upper).append(u)
            for k in range(1,len(piece)-1):
                row=np.array([piece[0],piece[k],piece[k+1]])@mat.T+p
                if np.linalg.norm(np.cross(row[1]-row[0],row[2]-row[0]))>1.e-7:
                    yield row,coating((hue,255))
            remain=upper
        assert not remain

def van_fittings(w,model):
    for j,(p,basis) in enumerate(VANS):
        x,y,z=basis.T
        f=Frame(model,p,z,y)
        f.panel(0,.178,4.935,.306,.153,IVORY)
        f.number('324' if j else '608',0,.176,4.941,.084,'2a3942')
        f.box(0,.554,4.753,.136,.079,.018,('b6bcb4',98))
        f.badge(0,.551,4.765,.043,'3e544f')
        for side in (-1,1):
            # The side rubbing strip and its pair of amber reflectors.
            f.box(1.107*side,.335,1.941,.044,.079,2.716,'313e42')
            f.box(1.131*side,.336,.804,.012,.038,.159,'ddb454')
            f.box(1.131*side,.336,3.078,.012,.038,.119,'efb254')
            f.box(1.119*side,.783,2.227,.042,.075,.212,'2e3739')
            f.box(1.143*side,.796,2.227,.018,.031,.174,('afb5b2',98))
            # Short stems and two-tone mirror housings.
            f.tube((1.054*side,1.10,3.185),(1.229*side,1.17,3.173),.022,'363d3e')
            f.box(1.225*side,1.214,3.167,.139,.202,.073,'333c41')
            f.panel(1.225*side,1.214,3.127,.109,.167,'9baeb0')
    tyres=[]
    for i,k,p,m in w.raw_primitives():
        if m not in (187,188):continue
        v,f=w.geometry(i,p)
        tyres.append(v[f])
    count=0
    for _,t,lo,hi in parts(np.vstack(tyres)):
        if len(t)!=1200:continue
        centre=(lo+hi)*.5
        v=np.unique(t.reshape(-1,3),axis=0)
        axis=np.linalg.eigh(np.cov(v-centre,rowvar=False))[1][:,0]
        origin,mat=VANS[int(centre[0]>-41.3)]
        if (axis@mat[:,0])*((centre-origin)@mat[:,0])<0:axis=-axis
        f=Frame(model,centre,axis)
        f.disk(0,0,.145,.236,'949c99',20)
        f.disk(0,0,.148,.209,'485055',20)
        f.disk(0,0,.154,.184,('89938e',98),20)
        f.disk(0,0,.161,.083,'585d5a',12)
        for j in range(8):
            u,v=cos(j*pi/4),sin(j*pi/4)
            f.disk(.141*u,.141*v,.159,.028,'252e31',7)
            f.disk(.066*u,.066*v,.166,.013,'b2b5a8',6)
        count+=1
    assert count==8

def menu(f):
    # Two-tone chalk, the café mark, three menu rows and a narrow pine rim.
    chalk='e0dfc9'
    accent='dfad68'
    f.panel(0,0,.006,.565,.817,'283737')
    f.rim(0,0,.009,.557,.809,.024,('966136',95))
    f.rim(0,0,.01,.46,.715,.006,accent)
    f.stroke(-.115,.143,.115,.143,.014,.011,chalk)
    f.stroke(-.086,.245,-.058,.168,.014,.009,chalk)
    f.stroke(.086,.245,.058,.168,.014,.009,chalk)
    f.stroke(-.058,.168,.058,.168,.014,.009,chalk)
    f.stroke(-.093,.247,.093,.247,.014,.011,chalk)
    f.stroke(.081,.228,.133,.228,.014,.01,chalk)
    f.stroke(.133,.228,.109,.195,.014,.01,chalk)
    f.stroke(.109,.195,.071,.195,.014,.009,chalk)
    for j in [-1,0,1]:
        f.stroke(j*.049,.271,j*.049-.01,.306,.014,.009,accent)
        f.stroke(j*.049-.01,.306,j*.049,.327,.014,.009,accent)
    for i,digit in enumerate('354'):
        y=.058-i*.112
        f.plane(-.173,y,.013,.175+.039*i,.013,chalk)
        f.plane(-.173,y-.036,.013,.135-.023*i,.009,'a7afa1')
        f.number(digit,.157,y-.009,.015,.058,accent)
    f.stroke(-.113,-.281,.113,-.281,.015,.007,accent)

def signs(w,model):
    for i,k,p,m in w.raw_primitives():
        if m!=749:continue
        v,f=w.geometry(i,p)
        tri=v[f]
        n,area=normals(tri)
        # Each sign has one recessed writing surface. Read its actual
        # corner axes instead of assuming a horizontal or upright prop.
        panels=[]
        for j in np.flatnonzero((area>.233)&(area<.235)):
            a,b,c=tri[j]
            pairs=[(b-a,a+b),(c-b,b+c),(a-c,c+a)]
            _,(up,_),(_,diagonal)=sorted(pairs,key=lambda pair:np.linalg.norm(pair[0]))
            if any(np.linalg.norm(diagonal-other)<.006 for other in panels):continue
            panels.append(diagonal)
            if up[1]<0:up=-up
            menu(Frame(model,diagonal*.5,n[j],up))

def geranium(f,rng,x,z,r,petals):
    # Fold leaves along their centre veins. The two halves get different
    # light as the viewer walks past. No cutout cards crossing the sill.
    def q(u,h,v):return f.p(x+u*r,h*r,z+v*r)
    for j in range(21):
        a=j*2.39996+rng.uniform(-.2,.2)
        dx,dz=cos(a),sin(a)
        reach=rng.uniform(.52,1.16)*(1-j*.023)
        wide=rng.uniform(.085,.185)
        high=.23+.69*j/20+rng.uniform(-.04,.17)
        def leaf(t,h,w):
            return q(dx*t*reach-dz*w,h,dz*t*reach+dx*w)
        start=leaf(.03,-.068,0)
        mid=leaf(.59,high,0)
        tip=leaf(1.,high*.86-.185,0)
        shade=rng.choice(['496031','65783a','515f24','819146','587236','718744'])
        for side in (-1,1):
            edge=leaf(.52,high-.095,wide*side)
            f.model.triangle(start,mid,edge,shade,.65 if side>0 else .53)
            f.model.triangle(mid,edge,tip,shade,.98 if side>0 else .81)
    for j in range(rng.choice([2,3])):
        a=j*2.4+rng.uniform(-.49,.49)
        dx,dz=cos(a),sin(a)
        height=rng.uniform(.83,1.46)
        f.tube((x,-.014,z),(x+.48*dx*r,height*r,z+.48*dz*r),r*.021,'54783e',4,False)
        centre=q(.48*dx,height,.48*dz)
        for k in range(5):
            angle=k*2*pi/5
            side=(f.x*sin(angle)-f.z*cos(angle))*r*.098
            reach=(f.x*cos(angle)+f.z*sin(angle))*r
            crown=centre+reach*.204+UP*(.087+.092*sin(angle+a))*r
            f.model.quad(centre,crown-side,crown+reach*.067,crown+side,petals,.84+.15*cos(angle))
        f.model.triangle(centre+f.x*r*.085+UP*r*.04,centre-f.x*r*.048+f.z*r*.082+UP*r*.04,
                         centre-f.x*r*.048-f.z*r*.082+UP*r*.04,'ffcf55')

def gardens(w,model):
    # Only the empty, upright cafe, arcade, landing and window planters.
    # The two trees by the tables already have their own trunks and soil.
    rng=Random(19343)
    for i,k,p,m in w.raw_primitives():
        if i not in (4856,4861,4864,4866,4877,6628,6794) or m not in (65,718,890):continue
        v,f=w.geometry(i,p)
        for ids,t,lo,hi in parts(v[f]):
            dx,dy,dz=hi-lo
            x,_,z=(hi+lo)*.5
            top=hi[1]
            if m==65:
                if len(ids)!=130 or not (dx<.5 and dz>.85):continue
                if not (abs(x+44.704)<.05 or (abs(x+22.10)<.1 and -17<z<-9)):continue
                f1=Frame(model,(x,top-.045,z),RIGHT)
                soil=Frame(model,f1.origin,UP,-RIGHT)
                soil.panel(0,0,0,dz*.893,dx*.813,'493829')
                n=max(3,round(dz/.23))
                for j in range(n):
                    geranium(f1,rng,dz*((j+.5)/n-.5)*.94,rng.uniform(-.048,.048),
                             rng.uniform(.139,.198),rng.choice(['ec633c','ca382b','fbcc87','f9e7af']))
            elif m==718 and len(ids)>=290:
                # Wall bowls, anchored on the arcade piers.
                f1=Frame(model,(x,top-.039,z),RIGHT)
                for a in (-.103,.103):
                    geranium(f1,rng,a,0.,.141,rng.choice(['edbc68','f9dfa5','d04732']))
            elif m==890 and len(ids)==260 and .31<dy<.4:
                f1=Frame(model,(x,top-.037,z))
                Frame(model,f1.origin,UP,-OUT).disk(0,0,0,.416*dx,'43362b',16)
                geranium(f1,rng,0,0,.217,'f17146')

def arch_planters(w,model):
    # Only two stubs of the mounting plates survived in the alpha-test
    # sheet. Recover the wall bolts, arms and hoops hidden by the reduction,
    # without reinstating the remainder of the gates over open passages.
    rng=Random(31109)
    centres=(57.022,48.262)
    for i,k,p,m in w.raw_primitives():
        if i!=2352 or m!=395:continue
        vertices,faces=w.geometry(i,p)
        tri=vertices[faces]
        x,y,z=tri.mean(1).T
        bracket=((abs(x-centres[0])<.30)|(abs(x-centres[1])<.30))&(
                    abs(z+40.25)<.40)&(y>6.32)&(y<6.98)
        assert bracket.sum()==464
        for t in tri[bracket]:model.triangle(*t,('3c4946',98))
    for x,petals in zip(centres,('fbcd83','ef5239')):
        f=Frame(model,(x,6.787,-40.253),-OUT)
        Frame(model,f.origin,UP,-OUT).disk(0,0,0,.145,'423426',16)
        geranium(f,rng,0.,0.,.188,petals)

def install(w,model):
    van_fittings(w,model)
    signs(w,model)
    gardens(w,model)
    arch_planters(w,model)
