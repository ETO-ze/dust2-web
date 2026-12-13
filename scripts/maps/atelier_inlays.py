"""Panel artisanship with no alpha overlays or additional draw calls.

The anchors are in the reviewed room coordinates. Retessellate only a
confirmed blank or damaged panel, never a wall inferred from colour alone.
"""
import numpy as np
from mirage_rack_detail import pack_rack_streams, read_rack_stream

# Batch, room-space centre, extent, expected face count, surface recipe
PANELS = {
    'de_dust2': [
        ('2_0',(25.222,4.851,-70.713),(.91,.648,0),2,'expose'),
        ('1_0',(12.979,4.724,-50.551),(0,.598,2.386),2,'border'),
    ],
    'de_nuke': [
        ('-1_0',(7.732,-8.941,16.612),(0,1.828,1.828),2,'hall'),
        ('-1_0',(16.2555,-7.7215,7.900),(6.503,5.689,0),4,'shutter'),
    ],
    'de_cache': [
        ('0_1',(35.865,43.4335,-24.943),(2.032,.813,0),2,'window'),
    ]
}


def bands(style):
    # Each stripe specifies the lower and upper x limits of its cells.
    def stripe(y,top,*stops):
        a=b=0
        for x,z,c in stops:
            yield [(a,y),(x,y),(z,top),(b,top)],c
            a,b=x,z
        assert a==b==1

    if style=='border':
        teal=(10,42,46,255)
        wheat=(207,159,89,255)
        ivory=(210,184,139,255)
        for y,top,c in [(0,.105,teal),(.105,.15,ivory),(.15,.21,teal),
                        (.79,.85,teal),(.85,.895,ivory),(.895,1,teal)]:
            yield from stripe(y,top,(1,1,c))
        for lo,hi in [(.21,.5),(.5,.79)]:
            seq=[]
            for i in range(7):
                x=(i+.5)/7
                def width(y):
                    return .012 if y==.5 else .058
                l,r=width(lo),width(hi)
                seq.extend([(x-.072+l,x-.072+r,teal),(x-.058+l,x-.058+r,ivory),
                            (x+.058-l,x+.058-r,wheat),(x+.072-l,x+.072-r,ivory)])
            yield from stripe(lo,hi,*seq,(1,1,teal))
    elif style=='hall':
        red=(155,21,13,255)
        linen=(237,231,207,255)
        for y,top,c in [(0,.065,red),(.065,.087,linen),(.087,.18,red),(.82,1,red)]:
            yield from stripe(y,top,(1,1,c))
        for lo,hi,l,r in [(.18,.33,.18,.23),(.33,.44,.23,.267),(.44,.695,.267,.354),(.695,.82,.354,.397)]:
            fill=[(l,r,red)]
            if lo in (.18,.44):
                fill.extend([(l+.135,r+.135,linen),(1-l-.135,1-r-.135,red)])
            yield from stripe(lo,hi,*fill,(1-l,1-r,linen),(1,1,red))
    elif style=='shutter':
        for i in range(19):
            zinc=(96,112,122,98) if i!=4 else (197,114,16,255)
            for y,top,c in [(0,.075,(24,34,39,255)),(.075,.9,zinc),(.9,1,(146,158,164,98))]:
                yield from stripe((y+i)/19,(top+i)/19,(1,1,c))
    elif style=='window':
        iron=(18,29,30,255)
        for y,top in [(0,.06),(.49,.535),(.95,1)]:
            yield from stripe(y,top,(1,1,iron))
        for y,top,c in [(.06,.49,(30,52,59,255)),(.535,.95,(48,73,80,255))]:
            seq=[]
            for i in range(6):
                seq.extend([((i+.07)/6,(i+.07)/6,iron),((i+.93)/6,(i+.93)/6,c)])
            yield from stripe(y,top,*seq,(1,1,iron))
    elif style!='expose':
        raise ValueError(style)


def fit(mid,doc,blob):
    if mid not in PANELS:
        return blob
    updates={}
    for key,centre,extent,expected,style in PANELS[mid]:
        node,=[n for n in doc['nodes'] if n['name']=='tile_review_base_'+key]
        p,=doc['meshes'][node['mesh']]['primitives']
        assert doc['materials'][p['material']]['doubleSided']
        position,colour=p['attributes']['POSITION'],p['attributes']['COLOR_0']
        def rows(idx,width,dtype):
            if idx in updates:
                return updates[idx]
            return read_rack_stream(doc,blob,idx,width,dtype)
        pos=rows(position,4,'<u2')
        paint=rows(colour,4,'u1')
        f=rows(p['indices'],1,'<u2').reshape(-1,3)
        xyz=pos[:,:3]/65535*node['scale']+node['translation']
        xyz=xyz[:,[2,1,0]]*(1,1,-1)
        mask=(np.abs(xyz-centre)<=np.array(extent)*.5+.002).all(1)[f].all(1)
        if mask.sum()!=expected or np.max(np.abs(np.ptp(xyz[f[mask].ravel()],axis=0)-extent))>.004:
            raise ValueError('Review panel anchors for '+mid+' '+style)
        if style=='expose':
            # Verified sand-colour brick immediately underneath the two
            # coplanar grey triangles on the low wall in front of the stairs.
            wall=(np.abs(xyz[:,2]-centre[2])<.001)&(paint[:,3]==1)
            assert wall[f].all(1).any()
        corners=pos[f[mask].ravel(),:3]
        lo=corners.min(0).astype(float)
        span=np.ptp(corners,axis=0).astype(float)
        horizontal=0 if extent[0]==0 else 2
        strip=[]
        attributes=[]
        faces=[]
        for cell,tint in bands(style):
            idx=[]
            for u,v in cell:
                if style=='border':
                    u=1-u
                pt=lo.copy()
                pt[horizontal]+=u*span[horizontal]
                pt[1]+=v*span[1]
                idx.append(len(strip)+len(pos))
                strip.append([*np.rint(pt),0])
                attributes.append(tint)
            for i in ((0,1,2),(2,3,0)):
                tri=[idx[k] for k in i]
                if len({tuple(strip[j-len(pos)]) for j in tri})==3:
                    faces.append(tri)
        if style=='window':
            # A missing return in the sloping kerb beside the window.
            # The two edge heights follow the rising street and pavement.
            anchors=np.array([(32.614,40.92,-25.085),(32.614,42.012,-29.261),
                              (32.735,42.113,-29.261),(32.817,40.945,-24.794),
                              (32.614,40.945,-24.787)])
            assert np.linalg.norm(xyz-anchors[3],axis=1).min()<.002
            q=((anchors[:,[2,1,0]]*(-1,1,1)-node['translation'])/node['scale'])
            assert q.min()>=0 and q.max()<=1
            base=len(strip)+len(pos)
            for pt in q:
                strip.append([*np.rint(pt*65535),0])
                attributes.append((37,31,26,93))
            faces.extend([[base,base+i,base+i+1] for i in range(1,4)])
        g=f[~mask]
        if faces:
            pos=np.vstack((pos,np.array(strip,dtype='<u2')))
            paint=np.vstack((paint,np.array(attributes,dtype='u1')))
            g=np.vstack((g,faces))
        used,reverse=np.unique(g,return_inverse=True)
        assert len(used)<65536
        updates[position]=pos[used]
        updates[colour]=paint[used]
        updates[p['indices']]=reverse.reshape(-1,3).astype('<u2')
        doc['extras']['outputTriangles']+=len(g)-len(f)
    return pack_rack_streams(doc,blob,updates)
