"""The tracks beyond the east gate, visible past the checkpost from the yard."""
from joinery import Frame,RIGHT,OUT,IVORY
from backlot import sawmill,stack,tanks,track,STEEL

IRON=('41484a',98)
LIP=('a19483',98)

def boxcar(model,x,z,shade,trim,serial):
    # Local y=0 is the rail head. Two sprung bogies, a coupler at each
    # end and a sliding corrugated door with a separate running track.
    f=Frame(model,(x,-5.367,z))
    f.box(0,.939,0,13.74,.293,2.691,IRON)
    f.box(0,2.665,0,13.55,3.16,2.694,shade)
    f.box(0,4.262,0,13.84,.145,2.884,LIP)
    f.box(0,4.374,0,13.67,.115,2.38,STEEL)
    for s in [-1,1]:
        f.box(s*7.053,.716,0,.429,.284,.355,IRON)
        f.box(s*4.623,.691,0,3.134,.416,1.96,IRON)
        for j in [-1,1]:
            axle=s*4.623+j*1.062
            for side in [-1,1]:
                f.tube((axle,.451,.615*side),(axle,.451,.856*side),.46,IRON,10)
            f.disk(axle,.451,.874,.301,'6d6861',10)
            f.disk(axle,.451,.893,.128,'baa989',8)
        f.box(s*4.623,.59,1.042,2.864,.149,.152,LIP)
        f.box(s*4.623,.533,1.053,1.061,.339,.214,IRON)
        f.box(s*6.718,2.69,1.369,.146,3.181,.138,trim)
        for j in range(5):
            u=s*(2.041+j*.925)
            f.box(u,2.667,1.374,.118,3.104,.122,trim)
            for k in (1.274,3.993):f.panel(u+.186,k,1.449,.046,.125,IVORY)
        f.panel(s*5.19,1.023,1.364,.527,.089,'e7b647')
    f.box(0,2.539,1.403,3.674,2.874,.101,trim)
    for j in range(9):
        f.box(.385*(j-4),2.534,1.477,.259,2.715,.063,shade)
    for y in (1.165,4.014):f.box(.82,y,1.539,5.464,.074,.101,IRON)
    f.box(-1.55,2.096,1.547,.048,1.38,.072,LIP)
    f.panel(-4.353,2.536,1.463,2.437,.88,trim)
    f.badge(-4.352,2.55,1.479,.618,IVORY)
    f.panel(4.871,2.364,1.466,2.089,.766,IRON)
    f.number(serial,4.87,2.365,1.484,.43,IVORY)
    end=Frame(model,(x-6.802,-5.367,z),-RIGHT)
    for j in range(5):end.box((j-2)*.57,2.674,0,.093,3.131,.128,trim)
    for v in (1.219,3.928):end.box(0,v,.067,2.618,.145,.104,IRON)
    for v in (-.93,.93):
        end.tube((v,.837,.04),(v,.837,.266),.134,IRON,6)
        end.disk(v,.837,.284,.084,'b24d31',8)

def terminal(model):
    # The two station tracks terminate at x=-84.6328. The centre strip is
    # an island platform, not a third track. Continue from the existing
    # 1.4224 m gauge. This scenery stays past the final concrete panel.
    f=Frame(model,(0.,0.,0.))
    f.box(-106.82,-6.022,-50.34,46.02,.498,56.16,('857764',94))
    for z in (-40.1828,-54.8132):
        f.box(-96.64,-5.741,z,24.198,.101,3.27,('665f55',94))
        for j in range(34):
            f.box(-84.925-.724*j,-5.637,z,.251,.197,2.235,('635447',95))
        for s in (-1,1):
            line=z+.7112*s
            f.box(-96.717,-5.455,line,24.185,.18,.092,STEEL)
            f.box(-96.717,-5.35,line,24.185,.032,.141,LIP)
        # Low headshunt stop, with A-frame shoes and buffer lights.
        stop=Frame(model,(-98.34,-5.336,z),RIGHT)
        for s in (-1,1):
            p=.7112*s
            stop.box(p,.063,-.925,.164,.134,2.324,STEEL)
            stop.box(p,.551,-.12,.163,.935,.167,IRON)
            stop.tube((p,.18,-1.97),(p,.912,-.121),.105,STEEL,5)
            stop.disk(p,.897,.183,.185,IRON,10)
            stop.disk(p,.897,.194,.116,'c5422b',9)
        stop.box(0,.926,0.,2.396,.366,.259,('b69148',97))
        for j in range(7):
            stop.stroke(-1.119+j*.329,.781,-.841+j*.329,1.07,.143,.124,IRON)
        # Repeat the catenary, connected to the overhead gallery.
        for y in (1.056,1.912):
            f.tube((-84.571,y,z),(-103.17,y,z),.024,IRON,4)
    for x in (-87.388,-101.54):
        for s in (-1,1):
            v=-47.498+s*10.112
            f.box(x,-1.456,v,.208,8.686,.232,STEEL)
            f.box(x,-5.233,v,.6,.971,.6,('999388',93))
            f.tube((x,.812,v),(x,2.661,v-1.928*s),.103,STEEL,5)
        f.box(x,2.765,-47.498,.233,.219,20.563,STEEL)
        for z in (-40.1828,-54.8132):
            f.box(x,1.863,z,.182,1.688,.122,IRON)
            f.box(x,1.102,z,.113,.115,1.577,LIP)
    # Orange brick depot with an inset clerestory, end doors and a central
    # glazed control room. All relief is on this one face, towards the yard.
    hall=Frame(model,(-105.716,-5.78,-47.498),RIGHT)
    hall.box(0,6.35,-6.947,34.6,12.7,13.89,('926953',91))
    hall.box(0,.792,.021,34.68,1.584,.156,('7c7567',93))
    hall.box(0,12.763,-6.874,35.107,.253,14.791,STEEL)
    for side in (-1,1):
        u=side*7.3152
        hall.box(u,3.481,.07,6.95,6.962,.26,IRON)
        hall.panel(u,3.367,.22,6.24,6.734,('506663',97))
        for j in range(24):
            hall.panel(u,.165+j*.273,.241,6.16,.042,('3a504e',97))
        hall.box(u,6.93,.411,7.152,.254,.974,STEEL)
        hall.box(u,7.746,.143,2.21,1.103,.18,IRON)
        hall.number('11' if side<0 else '12',u,7.715,.261,.714,IVORY)
        for sign in (-1,1):
            hall.box(u+sign*3.714,4.401,.333,.484,8.83,.812,('b09c81',93))
            hall.box(u+sign*3.715,1.25,.774,.493,2.478,.092,('d9a244',97))
            for j in range(4):
                hall.stroke(u+sign*3.72-.209,.12+j*.572,u+sign*3.72+.209,.392+j*.572,.842,.145,IRON)
    hall.box(0,5.117,.7,5.578,4.644,1.66,('afac93',93))
    hall.box(0,7.518,.868,5.949,.18,2.05,STEEL)
    hall.panel(0,5.996,1.547,5.572,1.798,IRON)
    for j in range(6):
        hall.panel(-2.3+j*.92,5.996,1.558,.793,1.622,'667f84')
    hall.badge(0.,3.931,1.562,1.218,'375b5d')
    hall.box(0,10.79,.095,34.832,3.434,.308,('547776',97))
    hall.box(0,9.018,.17,34.876,.188,.372,STEEL)
    for j in range(8):
        u=(j-3.5)*4.241
        hall.panel(u,10.77,.268,3.844,2.52,IRON)
        for k in range(5):
            for row in (-1,1):
                hall.panel(u+(k-2)*.745,10.77+row*.602,.291,.647,1.102,
                           ['687d7c','556362','6e7c7c','7c8c8a'][(k+j+2*row+j*k)%4])
    for j in (-1,1):
        z=-47.498+21.312*j
        f.box(-95.196,-3.812,z,41.219,4.212,.431,('817866',93))
        f.box(-95.196,-1.63,z,41.48,.168,.614,STEEL)
        sawmill(model,(-94.44,-5.79,z+2.883*j),-OUT*j,6,9.38,('6c7776',97))
    stack(model,-117.35,-5.84,-65.24,26.9,1.395)
    tanks(model,-102.121,-5.786,-32.421,8.135,RIGHT)

def extend(model):
    terminal(model)
    f=Frame(model,(0,0,0))
    # Map extents measured at the last sleeper x=55.54 and the long paved
    # crossing between x=33.91 and 42.72. Everything lies beyond the fence.
    f.box(86.61,-5.896,-53.66,61.542,.461,23.03,('877561',94))
    f.box(57.44,-5.995,-89.49,118.,.496,66.15,('8c7d6b',94))
    # The opposite edge is also visible when looking along the rails.
    f.box(87.18,-5.936,-35.712,62.70,.482,13.22,('857463',94))
    f.box(87.13,-4.432,-40.372,62.50,2.79,.264,('926e59',91))
    f.box(87.13,-2.974,-40.372,62.63,.137,.413,('777974',93))
    for j in range(16):
        f.box(56.33+j*4.102,-4.389,-40.459,.372,2.92,.367,('7b7266',93))
    for x in (69.45,98.9):
        sawmill(model,(x,-5.72,-35.04),-OUT,6,8.52,('6e7675',97))
    f.box(38.32,-5.707,-79.72,8.808,.384,71.66,('6e7071',93))
    for j in range(18):
        road=Frame(model,(38.32,-5.47,-57.91-2.961*j),(0,1,0),-OUT)
        road.panel(0,0,.004,.127,1.288,'cbb993')
    for z in (-54.8132,-47.4984):
        f.box(84.895,-5.66,z,58.043,.073,3.115,('635b51',94))
        track(model,(55.93,-5.677,z),OUT,81)
    for j in range(3):
        boxcar(model,65.08+14.533*j,-54.8132,
            [('97543a',97),('54736d',97),('b17a3d',97)][j],
            [('713f34',97),('344e4d',97),('80532d',97)][j],['7138','2831','6257'][j])
    # Upper wires and arched steel catenary portals line up with the two
    # existing utility poles. Terminate both sidings inside an engine shed.
    for x in [58.27,76.98,95.69,112.16]:
        for u in [-57.1,-45.194]:
            f.box(x,-1.77,u,.167,7.946,.206,STEEL)
            f.box(x,-5.213,u,.563,.841,.614,('958f81',93))
        f.box(x,2.094,-51.15,.209,.214,12.31,STEEL)
        for z in (-54.81,-47.49):
            f.box(x,1.512,z,.116,1.143,.118,IRON)
            f.box(x,1.108,z,.081,.088,.873,LIP)
    for z in (-54.81,-47.49):
        for y in (1.068,1.923):f.tube((55.89,y,z),(113.,y,z),.029,IRON,4)
    # Shunting signal and ladder, clear of the wagon and the play space.
    post=Frame(model,(58.64,-5.655,-51.19),-RIGHT)
    post.tube((0,0,0),(0,4.8,0),.081,LIP,7)
    post.box(0,4.75,0,.696,1.687,.296,IRON)
    for j,c in enumerate(('c9492d','5a4934','293d35')):
        v=5.243-j*.5
        post.disk(0,v,.157,.206,'242b30',9)
        post.disk(0,v,.172,.153,c,9)
        post.box(0,v+.218,.296,.488,.039,.336,IRON)
    post.panel(0,3.424,.137,.636,.47,IVORY)
    post.number('43',0,3.417,.151,.318,'393e40')
    sawmill(model,(114.,-5.68,-51.),-RIGHT,5,9.81)
    for x,bays,h,col in [(60.,6,10.8,'897562'),(91.,7,12.27,'6b8584'),(19.,6,9.32,'8f715d')]:
        sawmill(model,(x,-5.751,-82.-x*.045),OUT,bays,h,(col,97))
    sawmill(model,(38.,-5.85,-111.5),OUT,6,10.21)
    f.box(59.,-3.633,-107.,115.,4.56,.47,('89857b',93))
    tanks(model,50.,-5.75,-71.,9.85,-RIGHT)
    tanks(model,98.,-5.75,-73.62,11.4,OUT)
    for x in (65.,88.):
        sawmill(model,(x,-5.75,-104.),OUT,5,10.8,('857568',97))
    stack(model,72.,-5.76,-96.,28.8,1.436)
    stack(model,64.35,-5.76,-94.,24.7,1.254)
