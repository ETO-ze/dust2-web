"""Exterior of the secondary gates. The fence itself remains transparent."""
from random import Random
from math import sin,cos
import numpy as np
from world import attribute
from reweave import transform
from joinery import Frame,RIGHT,OUT,UP,IVORY
from backlot import sawmill,tanks,stack,STEEL

def barrier(f,x,y,z):
    # Lowered striped barrier, two squat guards and a maintenance hut.
    f.box(x-3.21,y+.613,z,.437,1.224,.371,('b3803e',97))
    f.box(x,y+1.058,z,6.431,.148,.111,'d4cdaf')
    for j in range(-4,5):
        f.panel(x+j*.694,y+1.061,z+.065,.349,.141,'963c35')
    for j in [-1,1]:
        f.box(x+j*3.854,y+.546,z+.381,.241,1.102,.248,STEEL)
        f.panel(x+j*3.854,y+.814,z+.51,.227,.212,'d8aa4c')
    k=x+6.858
    f.box(k,y+1.639,z-1.5,4.51,3.31,3.78,('8f8877',93))
    f.box(k,y+3.431,z-1.5,5.009,.27,4.385,STEEL)
    f.box(k,y+1.537,z-1.5,4.582,.844,3.833,('4e6263',97))
    for j in range(4):
        f.panel(k+(j-1.5)*.958,y+2.179,z+.433,.889,1.242,'3c4a4c')
        f.panel(k+(j-1.5)*.958,y+2.224,z+.448,.818,.948,'798d8b')
    f.box(k,y+1.552,z+.547,4.247,.068,.344,STEEL)

def street_lights(f,startx,y,z,pitch,count):
    for j in range(count):
        x=startx+j*pitch
        f.tube((x,y,z),(x,y+6.106,z),.084,STEEL,6)
        f.tube((x,y+6.071,z),(x,y+6.623,z+1.42),.064,STEEL,6)
        f.box(x,y+6.58,z+1.664,.349,.175,.896,STEEL)
        f.panel(x,y+6.54,z+2.121,.316,.082,'f1d2a0')
        f.box(x,y+.397,z,.334,.83,.357,('808279',93))

def grove(w,patch,rows,source,material,axis,expected):
    # Reuse the alpha-cut silhouettes and UV transform from this map,
    # keeping the on-map trees and existing sampler untouched.
    buf=(w.path/'map.bin').read_bytes()
    trees=[t for t in w.tiles if t.kind=='mask' and len(t.mid) and np.all(t.mid==material)]
    sample=next(t for t in trees if t.i==source)
    assert (len(sample.xyz),len(sample.faces))==expected
    def uv(t):
        p=w.doc['meshes'][w.doc['nodes'][t.i]['mesh']]['primitives'][0]
        return attribute(w.doc,buf,p['attributes']['TEXCOORD_0'])
    a,b=transform(w,sample)
    tex=a+b*uv(sample)
    coords=sample.xyz-sample.xyz.min(0)
    x=(coords[:,axis]-.5*coords[:,axis].max())/coords[:,1].max()
    y=coords[:,1]/coords[:,1].max()
    for dest,line in rows.items():
        t=next(t for t in trees if t.i==dest)
        assert t.i not in patch.paint and t.material.get('doubleSided')
        offset,scale=transform(w,t)
        items=[(t.xyz,uv(t),t.rgba,t.faces)]
        for j,(pos,angle,height) in enumerate(line):
            lean=.025*sin(6.69*j)
            width=1.14+.28*sin(5.19*j)
            across=x*width+y*lean
            v=pos+height*np.column_stack((across*cos(angle),y,across*sin(angle)))
            tint=sample.rgba.copy()
            tint[:,:3]=np.rint(tint[:,:3]*(.841+.099*cos(2.16*j)))
            items.append((v,(tex-offset)/scale,tint,sample.faces))
        xyz,uvs,tints,indices=zip(*items)
        shifts=np.cumsum([0]+[len(q) for q in xyz[:-1]])
        patch.paint[t.i]=(np.vstack(xyz).astype('f'),np.vstack(uvs).astype('f'),np.vstack(tints),
                          np.vstack([f+shift for f,shift in zip(indices,shifts)]).astype('<u2'))
    patch.meta['trees']=sum(map(len,rows.values()))

def install(model,w,patch):
    rows={124:[],130:[]}
    rng=Random(322)
    f=Frame(model,(0,0,0))
    # West vehicle ramp ends in three concrete steps at x=-55.5.
    f.box(-78.,39.674,-13.13,45.61,.68,131.24,('6c6964',93))
    f.box(-73.216,40.004,-14.5,16.,.108,124.43,('90897c',93))
    f.box(-91.76,39.879,-22.46,23.,.426,137.,('8c887b',93))
    f.box(-65.616,40.153,-15.,.264,.308,123.54,('b4ab97',93))
    road=Frame(model,(0,0,0),UP,-OUT)
    for k in range(-11,18):road.panel(-61.167,4.18*k,40.034,.112,1.807,'cfc0a3')
    for k in range(-9,17):road.panel(-71.42,4.216*k,40.073,7.69,.082,'b5a889')
    # A row of staggered trees leaves the gates readable from the high ramp.
    for j in range(43):
        z=47.-j*2.83
        x=-66.673-rng.uniform(-.3,2.25)
        rows[124].append(((x,39.88,z+rng.uniform(-.52,.74)),rng.uniform(1.17,1.89),rng.uniform(6.39,13.91)))
    for z,b,h,c in [(-49,6,11.26,'66807f'),(-15,7,8.7,'7d8573'),(34,5,11.5,'818371')]:
        sawmill(model,(-82.8,40.048,z),RIGHT,b,h,(c,97))
    tanks(model,-77.,40.043,8.12,9.743,RIGHT)
    stack(model,-89.,40.093,16.208,24.506,1.329)
    f.box(-96.3,43.12,-11.,.53,6.27,139.,('877464',91))
    street_lights(Frame(model,(0,0,0),RIGHT),-38.,40.04,-65.149,14.,8)
    # The other long drive, looking through the star gate along negative Z.
    f.box(-12.,42.337,-104.99,94.76,.697,41.36,('888575',93))
    f.box(-4.27,42.592,-106.6,7.68,.279,28.8,('656767',93))
    for j in range(6):road.panel(-4.13,97.2+4.08*j,42.746,.098,1.51,'c5b694')
    barrier(f,-4.,42.713,-98.25)
    sawmill(model,(-20.68,42.655,-107.51),OUT,5,8.15,('728587',97))
    sawmill(model,(15.73,42.655,-110.125),OUT,6,9.88,('73796c',97))
    f.box(-11.,45.08,-121.,97.63,5.12,.63,('957f67',91))
    f.box(-12.,47.683,-121.,98.26,.214,.85,STEEL)
    for x in [-53.,-37.,31.4,-15.8]:
        stack(model,x,42.637,-115.,rng.uniform(16.54,24.56),1.119)
    for k in range(28):
        x=-39.+k*2.546
        if -9.<x<5.:continue
        rows[130].append(((x+rng.uniform(-.52,.61),42.39,-93.+rng.uniform(-3.28,1.31)),
                          rng.uniform(-.47,.44),rng.uniform(6.33,13.11)))
    grove(w,patch,rows,131,155,0,(16,12))
    street_lights(f,-30.,42.74,-99.712,11.03,6)
