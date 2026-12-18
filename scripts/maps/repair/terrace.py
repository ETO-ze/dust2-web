"""Painted houses across the open storeys behind the construction mesh."""
from math import sin,cos,pi
from random import Random
from joinery import Frame,RIGHT,UP,OUT
from station import vent

SHADE='525355'
TRIM=('eddbb2',90)
STEEL=('485451',98)
WOOD=('875744',95)

def satellite(f,x,h):
    f.tube((x,h,-1.712),(x,h+.933,-1.712),.052,STEEL,6)
    f.tube((x,h+.93,-1.712),(x,h+1.145,-1.294),.043,STEEL,6)
    bowl=Frame(f.model,f.p(x,h+1.234,-1.187),f.z+UP*.648+f.x*.48)
    for j in range(12):
        a,b=pi*j/6,pi*(j+1)/6
        bowl.model.triangle(bowl.p(0,0,-.147),bowl.p(.612*cos(a),.612*sin(a),0),
                            bowl.p(.612*cos(b),.612*sin(b),0),'c5bcab',.89+.16*sin(a))
    bowl.tube((0,-.609,0),(0,-.074,.491),.023,STEEL,5)
    bowl.box(0,-.039,.48,.132,.12,.183,'8c938c')

def canopy(f,x,y,z,w):
    f.box(x,y,z,w,.123,.917,TRIM)
    for u in (-1,1):
        f.stroke(x+u*w*.437,y-.413,x+u*w*.388,y,z-.147,.11,WOOD)

def balcony(f,x,y,z,w,trim):
    f.box(x,y-.045,z+.555,w,.214,1.173,TRIM)
    for v in (.201,.962):
        f.box(x,y+v,z+1.115,w-.061,.05,.06,STEEL)
    for i in range(17):
        f.box(x+(i-8)*(w-.135)/16,y+.52,z+1.115,.035,.907,.042,STEEL)
    for s in (-1,1):
        f.box(x+s*(w*.5-.065),y+.962,z+.58,.047,.054,1.096,STEEL)
        f.box(x+s*(w*.5-.065),y+.55,z+.36,.048,.895,.049,STEEL)
    for u in (-.24,.24):f.box(x+u*w,y+.217,z+.876,.534,.26,.369,trim)

def house(model,rng,x,z,width,n,wall,trim,bay):
    b=Frame(model,(x,2.362,z),-OUT)
    top=n*3.243+.419
    b.box(0,top*.5-1.226,-3.981,width,top+2.46,7.92,(wall,90))
    b.box(0,top*.5,-.009,width-.064,top*.989,.067,(wall,90))
    b.box(0,top+.093,-3.953,width+.277,.173,8.24,TRIM)
    b.box(0,top+.474,-.126,width-.049,.632,.357,(wall,90))
    b.box(0,top+.837,-.126,width+.079,.098,.468,TRIM)
    for s in [-1,1]:
        b.box(s*(width*.5-.182),top+.416,-3.982,.329,.722,7.83,(wall,90))
        b.box(s*(width*.5-.336),top*.5,.069,.277,top,.121,TRIM)
    b.box(0,.36,.082,width,.69,.083,(trim,97))
    for level in range(n):
        y=level*3.243
        if level>0:b.box(0,y+.13,.068,width,.119,.204,TRIM)
        if level==0 and bay%2:
            # Recessed loading shutters with a concrete lintel and a stripe.
            b.box(0,1.527,.139,width*.719,2.858,.135,(trim,97))
            vent(b,0,1.5,.23,width*.695,2.556,13)
            canopy(b,0,3.014,.434,width*.778)
            b.panel(0,2.793,.319,width*.705,.244,trim)
            continue
        for side in [-1,1]:
            u=width*.226*side
            v=y+1.779
            b.panel(u,v,.047,1.462,1.987,SHADE)
            b.rim(u,v,.082,1.64,2.147,.14,'dcc599')
            b.panel(u,v,.101,1.308,1.844,rng.choice(['465661','667574','5c6665']))
            b.panel(u,v,.108,.074,1.892,'c7bb9e')
            b.panel(u,v+.446,.117,1.321,.066,'cfbd9e')
            b.box(u,v-1.042,.178,1.811,.095,.364,TRIM)
            if (bay+level+side)%3==1:
                b.box(u-.343,v,.159,.673,1.799,.081,(trim,95))
                for k in range(7):
                    b.panel(u-.343,v-.707+.225*k,.211,.652,.045,'505655')
            elif level:
                b.box(u,v+1.102,.224,1.839,.128,.495,TRIM)
            if level and (side==1 or bay==1) and (level+bay)%2==0:
                balcony(b,u,y+.708,.108,2.473,trim)
        if level and (level+bay)%2:
            b.box(0,y+2.191,.281,.827,.639,.459,'c4c3b5')
            b.disk(0,y+2.184,.52,.261,STEEL,9)
            b.disk(0,y+2.184,.536,.113,'a3a595',8)
    if bay%3:
        b.box(width*.184,top+1.175,-3.172,3.032,2.228,3.957,(wall,90))
        b.box(width*.184,top+2.31,-3.172,3.279,.149,4.158,TRIM)
        b.panel(width*.184,top+1.301,-1.177,1.114,.714,trim)
        satellite(b,-width*.287,top+.213)
    if bay%2:
        b.tube((-1.72,top,-3.52),(-1.72,top+3.274,-3.52),.039,STEEL,5)
        for v in [2.844,3.201]:
            b.box(-1.735,top+v,-3.52,1.491,.047,.049,STEEL)
    b.tube((width*.456,0,.211),(width*.456,top,.211),.068,STEEL,6)

def install(model):
    rng=Random(773)
    # The last slab ends at z=43.48. The external lane sits a storey below
    # the sun-facing upper floor. Looking through both arcades stays possible.
    f=Frame(model,(0,0,0))
    f.box(-36.65,2.142,61.22,99.237,.572,34.981,('a69175',93))
    f.box(-36.2,2.494,53.66,98.11,.192,3.065,('b89e7a',93))
    f.box(-36.2,2.421,43.857,98.26,.38,1.238,('b3a285',93))
    f.box(-36.2,2.797,44.76,98.38,.859,.438,('b79771',90))
    f.box(-36.2,3.241,44.76,98.45,.12,.557,TRIM)
    colours=[('c49a70','4b7776'),('dec498','7d5941'),('e1caa4','466f7d'),
             ('c68962','436260'),('bda37a','6a5947'),('ded5bb','759197')]
    for j,(x,w,n) in enumerate([(-70,8,2),(-61.91,7.84,3),(-54,7.83,2),(-46.081,7.99,3),
                                (-37.45,8.34,2),(-28.81,8.84,3),(-20.36,7.98,2),(-12.087,8.448,2),(-4.,7.38,3)]):
        wall,trim=colours[(5*j+2)%len(colours)]
        house(model,rng,x,56.1+rng.uniform(.105,2.445),w,n,wall,trim,j)
    for j in range(7):
        x=-70.32+j*11.486
        h=11.98+3.634*cos(j*2.9)
        f.box(x,h*.5+1.04,71.8,11.484,h,8.68,(colours[(j+3)%6][0],90))
        f.box(x,h+1.161,71.8,11.734,.221,9.01,TRIM)
