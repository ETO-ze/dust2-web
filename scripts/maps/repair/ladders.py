"""Fittings aligned to the signed climb planes. They never change movement."""
import numpy as np
from joinery import Frame,IVORY

# Measured rail centre, half spacing, face depth, first regular step and pitch.
# The blue and brown tankers are at different heights above the tracks.
ROLLING_STOCK=[
    (0.,.274,-.031,.518,.4064),
    (-.013,.276,-.020,.232,.4064),
    (.012,.275,-.008,.219,.4064),
    (0.,.316,-.060,.297,.381),
    (0.,.316,-.060,.447,.381),
    (0.,.274,-.016,.328,.4064),
    (0.,.274,-.021,.170,.4064),
    (0.,.275,-.023,.358,.4064),
    (0.,.276,-.033,.388,.4064),
    (0.,.276,-.020,.386,.4064),
    (0.,.274,-.047,.228,.4064)
]

def install(model,w):
    for l in w.ladders:
        n=l['normal']
        f=Frame(model,l['bottom'],(n[0],0.,n[1]))
        delta=np.subtract(l['top'],l['bottom'])
        h=delta[1]
        i=l['id']
        if w.id=='de_train':
            rolling_stock(f,h,i)
            markings(f,i)
        elif w.id=='de_mirage' and i==2:
            # Original timber rails are retained by salvage.install.
            for u in [-.374,.352]:
                for y in [.396,1.877,2.864]:
                    z=-.065+(delta@f.z)*y/h
                    f.box(u,y,z-.034,.132,.088,.107,'4e544e')
                    f.disk(u,y,z+.023,.022,'a79872',6)
        elif w.id=='de_cache':
            suspended(f,h)
        elif w.id=='de_nuke' and i==2:
            # The shaft already has a complete ladder, use short luminous
            # grip sleeves only. The breakable vent above stays independent.
            for side in (-1,1):
                for y in (.36,1.58,2.8,3.91):
                    f.box(side*.303,y,-.064,.063,.154,.078,'deb549')
        elif w.id in ('de_nuke','de_vertigo'):
            # Locking collars on the two end steps. Shaft 3 continues into 6.
            anchors=[.28,h-.32]
            if w.id=='de_nuke':
                if i==3:anchors.pop()
                if i==6:anchors.pop(0)
            x,z=(.303,-.069)
            if w.id=='de_vertigo':x,z=.291,-.124
            if w.id=='de_nuke' and i==4:z=-.116
            for y in anchors:
                for side in (-1,1):
                    f.box(side*x,y,z,.075,.137,.12,'4b4f4d')
                    f.panel(side*x,y,z+.062,.068,.037,'ffcb44')

def rolling_stock(f,h,i):
    x,s,z,first,pitch=ROLLING_STOCK[i-1]
    rail=('da9434',97) if i not in (4,5,9,10) else ('e0ad53',97)
    rise=.10 if i in (1,11) else .046
    top=h-.045
    for side in (-1,1):
        u=x+side*s
        f.box(u,(rise+top)*.5,z-.002,.051,top-rise,.069,rail)
        f.panel(u-side*.016,(rise+top)*.5,z+.034,.008,top-rise,'f5c772')
        for y in [rise+.133,top-.137]:
            f.box(u,y,z,.066,.172,.079,('333736',98))
            f.panel(u,y,z+.041,.062,.044,IVORY)
            for k in (-1,1):
                f.disk(u,y+.056*k,z+.043,.011,'a9aa9b',6)
        # The tanker platform, cab and wooden wall all have different reveals.
        if i not in (4,5):
            for y in (.37,h-.45):
                f.box(u,y,z-.146,.044,.056,.295,('534b41',98))
    for j,y in enumerate(np.arange(first,h-.054,pitch)):
        if i==1 and not j:
            f.box(x,.122,z-.039,2*s,.041,.152,'5d5141')
        f.box(x,y,z+.011,s*2,.044,.066,('a39578',98))
        f.panel(x,y+.012,z+.047,2*s-.07,.012,'e2c895')
        f.plane(x-.126,y-.018,z+.048,.252,.023,('5b5750',98))
        for k in [-1,1]:
            f.box(x+k*(s-.058),y,z+.009,.054,.053,.079,rail)

def markings(f,i):
    # Small identification fittings on the ends of the wagons, attached
    # within the existing ladder clearance. Do not put flat labels across
    # the curved tank skins or bridge two independent cars.
    if i in (2,3,6,7):
        # The two pairs of end caps have different radii. Follow the
        # cylinder with a separate tangent frame on the second pair.
        angled=i in (6,7)
        turn=.37 if angled else .115
        a=Frame(f.model,f.p(-.607,1.712,-.377 if angled else -.218),f.z-f.x*turn)
        for j in (-1,1):
            a.box(.124*j,0,-.059,.033,.26,.147,('534b3c',98))
        a.box(0,0,.032,.385,.263,.043,'292d2b')
        a.panel(0,0,.056,.357,.23,'da9437' if not angled else 'efe0b3')
        a.panel(0,0,.06,.358,.015,'3a3124')
        a.number('36' if not angled else '28',0,.056,.063,.074,'2d312b')
        a.number('830' if not angled else '461',0,-.057,.063,.075,'2d312b')
        a=Frame(f.model,f.p(.574,1.335,-.359 if angled else -.196),f.z+f.x*turn)
        a.tube((0,0,-.143),(0,0,.023),.146,('3d4243',98),16)
        a.disk(0,0,.026,.131,('958366',98),16)
        a.disk(0,0,.028,.109,('473d34',98),16)
        a.disk(0,0,.033,.081,('685c50',98),16)
        a.tube((0,0,.026),(0,0,.08),.037,'2e3231',8)
        a.box(0,0,.087,.128,.029,.018,'b55d32')
        for u,v in [(1,0),(-1,0),(0,1),(0,-1)]:
            a.disk(.118*u,.118*v,.031,.011,'cfcbac',6)
    if i in (1,11):
        z=-.316 if i==1 else -.376
        f.box(-.82,1.723,z-.048,.538,.31,.103,('234957',97))
        f.rim(-.82,1.723,z+.007,.528,.297,.013,'bfb590')
        f.number('267' if i==1 else '273',-.82,1.776,z+.011,.106,IVORY)
        for j in range(3):
            f.panel(-.826,1.622+j*.026,z+.01,.428-j*.036,.008,'c7c5af')
        for x in (-1.011,.994):
            f.box(x,.592,z-.061,.212,.068,.137,('415759',98))
            f.panel(x,.592,z+.01,.174,.044,'e1a136')
    if i in (9,10):
        for sign in (-1,1):
            x=.688*sign
            for y in (.552,2.452):
                f.box(x,y,-.154,.118,.16,.132,('463c33',98))
                f.disk(x,y,-.085,.025,'c3b795',6)
            f.panel(x,1.652,-.112,.075,.174,'e2bd6d')
        f.box(.991,.794,-.271,.432,.206,.103,('67392d',97))
        f.rim(.991,.794,-.214,.401,.18,.014,'c8b596')
        f.number('519' if i==9 else '521',.991,.794,-.21,.109,IVORY)

# Free-standing steel ladder under the service canopy.

def suspended(f,h):
    # This one stands out from the canopy. No wall behind the lower rungs.
    # Embrace only the solid lip, and end the uprights on the yard at -.584 m.
    half=.342
    for side in [-1,1]:
        x=side*half
        f.box(x,(h-.584)*.5,-.052,.064,h+.584,.107,'c38a32')
        f.panel(x-side*.018,(h-.584)*.5,.004,.013,h+.57,'f6c96b')
        for y in [3.52,3.84]:
            f.box(x,y,-.126,.119,.085,.286,'525b5c')
            f.disk(x,y,.019,.023,'a1aca6',6)
        f.box(x,-.556,-.067,.187,.073,.225,'353c40')
        for y in (-.382,h-.162):
            f.box(x,y,-.049,.08,.194,.118,'424744')
            f.panel(x,y,.011,.071,.057,'f0bf48')
    for j in range(13):
        y=-.304+j*.352
        f.tube((-half,y,-.054),(half,y,-.054),.029,('b4b4a7',34),8,False)
        f.panel(0,y-.005,-.023,.4,.021,'535b57')
