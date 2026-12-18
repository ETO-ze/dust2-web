"""Distant limestone bluffs, bank, palms and houses across the navigable water.

Coordinates are in map metres. Buildings and trees never enter the playable
bank or the boat lanes. Render as exterior so solids-only QA still sees sky.
"""
from math import sin,cos,pi
from random import Random
import numpy as np
from joinery import Frame,UP

def shore(a,y,r):
    return np.array([-10.5-r*sin(a),y,-48.4-r*cos(a)])

def local(model,a,r,h):
    return Frame(model,shore(a,h,r),(sin(a),0,cos(a)))

def shore_r(a):
    return 105.+2.88*sin(5*a-.65)+1.59*cos(12*a)+.65*sin(34*a+1.7)

def bank(model):
    rows=[]
    for a in np.linspace(-.99,2.38,224):
        r=shore_r(a)
        swell=.54+.21*sin(39*a)+.19*cos(10*a+.11)
        rows.append([
            # Begin below the waterline. Only the last few metres of the
            # original water apron run out before meeting the distant bank.
            shore(a,-4.293,62.),shore(a,-4.276,r-6),shore(a,-4.256,r-1.5),
            shore(a,-4.168,r-.21),shore(a,-4.05,r),shore(a,-3.61+swell*.22,r+.9),
            shore(a,-3.21+swell*.45,r+2.86),shore(a,-2.886+swell,r+6.24),
            shore(a,-2.67+swell,r+15.8),shore(a,-1.46+swell,148.)])
    for k,(vertices,other) in enumerate(zip(rows,rows[1:])):
        for j,shade in enumerate(['b5d5d1','92b8b5','819e98','8c856d','c1a274','d6ba88','bca475','c6a171','b9956d']):
            gain=1. if j<2 else .967+.065*sin(k*.51+j*.81)+.044*cos(k*1.43)
            model.quad(vertices[j],other[j],other[j+1],vertices[j+1],shade,gain)

def bluffs(model):
    # Two continuous folding ridgelines with lighter, more distant profiles.
    for j,base in enumerate((139.,199.)):
        last=None
        rng=Random(742+j)
        for a in np.linspace(-1.26,2.73,296):
            angle=a+j*2.4
            ridge=.47+.28*sin(5.15*angle-1.17)+.19*sin(10.*angle+.16)+.09*cos(18*angle)
            ridge=max(0,min(1.1,ridge))
            top=3.5+ridge*15.4+11*j+rng.uniform(-.62,.62)
            # Cut a few dry gullies between stepped faces. Keep bedding
            # heights independent of the ridge so strata break at scree.
            gully=max(0.,cos(29*angle+.44*sin(17*angle)))**5
            top-=gully*(3.48+1.1*cos(18*angle))
            shelf=top*(.61+.174*cos(7*angle)+.039*sin(31*angle))
            step=1.6*sin(angle*37.92)+.62*cos(angle*66.)+.72*sin(14.83*angle)
            r=base+5.8*sin(angle*7.2)+3.74*cos(angle*15.6)+step*1.32+4.82*gully
            cross=[
                shore(a,-4.7,r-18.),shore(a,top*.21-1.96,r-9.),
                shore(a,shelf*.51,r-3.16),shore(a,shelf,r-2.5),
                shore(a,shelf+.15,r-.85),shore(a,(shelf+top)*.5,r-.328),
                shore(a,(shelf+top)*.5+.33,r+.887),shore(a,top-.75,r+2.63),
                shore(a,top,r+4.79),shore(a,top-.36,r+11.56)]
            shades=(['cbb494','ceb197','c2a489','d2b798','c7a988','d4b491','d7b493','dac099','dfc599'],
                    ['dacdc1','ded0c5','dbccc0','e4d5c8','ddd0c4','e2d1bf','ded0c3','e5d5ca','e8d9cd'])[j]
            if last is not None:
                for q,shade in enumerate(shades):
                    k=(.107 if not j else .053)*cos(67*angle-.23*q)+(.077 if not j else .046)*sin(17*angle)
                    model.quad(last[q],last[q+1],cross[q+1],cross[q],shade,.99+k)
            last=cross

def date_palm(model,a,r,height,rng):
    p=shore(a,-3.43,r)
    tilt=rng.uniform(-.133,.14)
    phase=rng.uniform(0.,pi*2)
    end=p+height*np.array([tilt,1.,tilt*.42])
    mid=(end+p)*.5+np.array([.14,.0,.2])
    f=Frame(model,p)
    f.tube((0.,0.,0.),mid-p,.02*height,'79654d',5,False)
    f.tube(mid-p,end-p,.015*height,'86745c',5,False)
    for j in range(13):
        b=phase+j*2.39996
        d=np.array([sin(b),0.,cos(b)])
        side=np.array([-cos(b),0.,sin(b)])*.047*height
        length=height*rng.uniform(.285,.446)
        slope=rng.uniform(-.67,-.09) if j<7 else rng.uniform(.028,.55)
        shade=(['536654','657755','5a714c','667c51'] if j<7 else ['7b884d','849358','859757','6e864c'])[j%4]
        a0=end
        v=end+d*length*.46+UP*(.264+.41*slope)*length
        a1=end+d*length+UP*slope*length
        model.triangle(a0,v+side,v,shade,.83)
        model.triangle(a0,v,v-side,shade,.96)
        model.triangle(v+side,a1,v,shade,1.04)
        model.triangle(v,a1,v-side,shade,.88)
        # Detached tips read as pinnate foliage at long range.
        model.triangle(v-.31*side,v+side*.93,a1+side*1.18-d*.09,shade,.93)
        model.triangle(v+.31*side,v-side*.93,a1-side*1.14-d*.14,shade,.87)

def dwelling(model,a,r,h,colour,rng):
    f=local(model,a,r,-2.84)
    width=rng.uniform(4.53,6.63)
    walls=(colour,90)
    f.box(0,h*.5-1.28,-2.663,width,h+2.56,5.218,walls)
    f.box(0,h-.09,-2.68,width+.172,.235,5.45,'e6cba1')
    f.box(0,h+.173,-.178,width,.432,.248,walls)
    for k in [-1,1]:
        f.box(k*(width*.5-.11),h+.173,-2.62,.206,.415,5.19,walls)
    # Put the ground storey in shade and occasionally reveal a doorway.
    f.panel(0,.598,.006,width,1.24,'ad8b6a')
    frames=['476965','6d776c','866346','517579']
    door=rng.choice([-1.,0.,1.])
    hue=rng.choice(frames)
    awning=rng.choice(['cb7351','63867a','b59151'])
    for j in range(2 if h>4.68 else 1):
        level=h-1.674-j*2.84
        for s in [-1.,0.,1.]:
            x=s*width*.30
            if s==door and level<2.84:
                f.panel(x,1.018,.016,.986,2.25,'866249')
                f.panel(x,.984,.032,.856,2.1,hue)
                f.box(x,2.257,.24,1.436,.131,.908,awning)
            else:
                f.panel(x,level,.012,.831,1.154,'75624d')
                f.panel(x,level+.046,.038,.66,.946,hue)
                f.box(x,level-.631,.012,.949,.112,.241,'dbba88')
                if s!=0 and j==0:
                    f.panel(x+.039,level-.018,.044,.049,.944,'a28f75')
                    f.box(x,level+.609,.119,1.053,.104,.422,'cdad78')
    if rng.random()<.5:
        f.box(-.6,h+.714,-2.,1.98,1.44,2.17,walls)
        f.panel(-.6,h+.7,-.89,.904,.574,'695249')
    if rng.random()<.33:
        f.box(.52,h-2.516,.392,width*.69,.16,.956,'a47e5a')
        f.panel(.52,h-2.162,.853,width*.69,.462,'67887f')

def shore_patch(model,centre,r,radius,height,tint,rng):
    # Irregular clusters rather than a continuous strip of vegetation.
    last=None
    top=shore(centre,-3.472+height,r)
    for k in range(8):
        angle=(k%7)*2*pi/7
        q=radius*(.94+.19*sin(4*angle+.69))
        b=shore(centre+q*cos(angle)/r,-4.085,r+q*sin(angle))
        shoulder=shore(centre+q*.85*cos(angle)/r,-3.547+height*(.63+.126*cos(3*angle)),r+q*.77*sin(angle))
        if last is not None:
            v,u=last
            shade=rng.uniform(.83,1.08)
            model.quad(v,b,shoulder,u,tint,shade*.82)
            model.triangle(u,shoulder,top,tint,shade)
        last=b,shoulder

def install(model):
    bank(model)
    bluffs(model)
    rng=Random(1254)
    for center,count in [(-.25,4),(.166,4),(.918,5),(1.623,5),(2.038,4)]:
        for j in range(count):
            a=center+(j-(count-1)*.5)*.062
            r=shore_r(a)+rng.uniform(6.51,10.92)
            colour=rng.choice(['d2af81','eed7b2','dba572','c9996b','ead0a0','dfbd93','89a599'])
            dwelling(model,a,r,rng.choice([3.039,3.81,5.946,6.438]),colour,rng)
    for j in range(56):
        a=rng.uniform(-.755,2.285)
        r=shore_r(a)
        for k in range(rng.randint(2,5)):
            v=a+k*.012
            near=rng.random()<.42
            tint=rng.choice(['c69866','d1ac81','b49571'] if near else ['748150','8f9251','68784d','a49356'])
            shore_patch(model,v,r+(1.3 if near else 3.4)+rng.uniform(-.58,.59),
                        rng.uniform(.697,1.986),rng.uniform(.46,1.15 if near else 2.37),tint,rng)
    for a in [-.43,-.351,-.14,.009,.237,.346,.444,.683,.826,.98,1.16,1.206,1.415,1.74,2.12,2.28]:
        for j in range(rng.randint(2,4)):
            v=a+(j-1)*.029+rng.uniform(-.009,.008)
            date_palm(model,v,shore_r(v)+rng.uniform(2.36,5.78),rng.uniform(5.12,10.36),rng)
