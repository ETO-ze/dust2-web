"""Re-fit the render mesh at the two stepped stacks, pallet and outlying bundle."""
import numpy as np

BASE='base_2_-2'
BRACE='paint_prop-b93ed2783dc315e7.webp_0_2_-2'
SLATS='paint_prop-0fb938d12a3b1548.webp_0_2_-2'
POSTS={'paint_prop-f421b4424993294a.webp_0_1_-2':246,
       'paint_prop-f421b4424993294a.webp_0_2_-2':231}

# Extents were surveyed individually. The opposing faces are neither centred
# nor at identical heights. Preserve both the tilt and the step at the corner.
PANELS=(
    (-37.228,-35.787,.315,1.407,-67.544,-67.536,.037,.002),
    (-35.639,-34.222,.303,2.700,-65.658,-65.670,0,.011),
    (-35.675,-34.222,1.208,2.946,-69.196,-69.189,0,.022),
    (-37.164,-35.719,.238,1.296,-65.610,-65.627,.039,-.026),
    (-42.139,-40.720,.383,2.805,-63.745,-63.745,0,0),
    (-42.157,-40.738,.383,2.805,-65.528,-65.528,0,0),
)


def cargo_profiles():
    """Each quad owns four UV corners. Never share a corner across UV seams."""
    points,colors,faces=[],[],[]
    def panel(bl,br,tr,tl,tag):
        start=len(points)
        points.extend((bl,br,tr,tl))
        colors.extend((u,v,180,tag) for u,v in [(0,0),(255,0),(255,255),(0,255)])
        faces.extend(((start,start+1,start+2),(start,start+2,start+3)))
    for j,(x,u,y,h,z,t,rise,sweep) in enumerate(PANELS):
        panel((x,y,z),(u,y+rise,z+sweep),(u,h+rise,t+sweep),(x,h,t),55 if h-y>1.5 else 56)
        if j in (0,2,5):
            colors[-4:]=[(255-r,g,b,a) for r,g,b,a in colors[-4:]]
    for x,front,back,low,high in [(-42.281,-63.729,-65.522,.381,2.815),
                                    (-40.597,-63.729,-65.522,.381,2.815),
                                    (-35.806,-67.115,-69.179,.356,3.053)]:
        bands=[(low,1.02),(1.46,high)] if x < -40 else [(low,high)]
        for a,b in bands:
            panel((x,a,front),(x,a,back),(x,b,back),(x,b,front),53)
    # One outer skin rather than a coplanar tarp, stripes and a second solid
    # box underneath it. The pallet below is a different, untouched object.
    for cx,cz,ux,uz,w,d,low,high in [
            (-40.235,-69.982,.920505,.390731,.779,.813,.392,1.620),
            (-52.421,-72.562,.99985,-.01745,.811,.748,1.032,2.260)]:
        def ring(h):
            return [(cx+a*ux-b*uz,h,cz+a*uz+b*ux) for a,b in [(-w,-d),(w,-d),(w,d),(-w,d)]]
        foot,top=ring(low),ring(high)
        for i in range(4):panel(foot[i-1],foot[i],top[i],top[i-1],51)
        panel(*top,52)
        panel(*foot[::-1],54)
    # Recessed retaining boards follow the sand bank, with a real return at
    # each end. Replace warped wood fragments against the bank, not the bank.
    stations=(-73.12,-70.72,-68.28,-65.84,-63.4,-61.78)
    for a,b in zip(stations,stations[1:]):
        panel((-43.642,.01,a),(-43.642,.01,b),(-43.642,1.59,b),(-43.642,1.59,a),53)
        panel((-43.642,1.59,a),(-43.642,1.59,b),(-43.717,1.59,b),(-43.717,1.59,a),54)
    # Fitted adobe cap. Its lower course seats into the stack; the four
    # surveyed top corners keep the slight lean of the existing outline.
    corners=[(-37.006,2.692,-67.132),(-35.898,2.677,-67.040),
             (-35.941,2.644,-65.859),(-37.015,2.664,-65.804)]
    bottom=[(x,1.176,z) for x,y,z in corners]
    for j in range(4):panel(bottom[j-1],bottom[j],corners[j],corners[j-1],58)
    panel(*corners,58)
    return np.array(points),np.array(colors,dtype='u1'),np.array(faces)


def bake_b_cargo(doc,data,pigments):
    """All-or-nothing edit of an exact, traced set of source batches."""
    def read(i,dtype,width):
        a=doc['accessors'][i]
        view=doc['bufferViews'][a['bufferView']]
        stride=np.dtype(dtype).itemsize*width
        if (view.get('byteStride',stride)!=stride or a.get('byteOffset',0)
                or a['count']*stride!=view['byteLength'] or view.get('buffer',0)
                or sum(v['bufferView']==a['bufferView'] for v in doc['accessors'])!=1):
            raise ValueError('Unexpected cargo layout')
        return np.frombuffer(data,dtype,offset=view.get('byteOffset',0),count=a['count']*width).reshape(-1,width).copy()

    jobs={}
    savings=0
    found=set()
    for node in doc['nodes']:
        key=node.get('name','').removeprefix('tile_review_')
        if key not in (BASE,BRACE,SLATS) and key not in POSTS:continue
        if key in found:raise ValueError('Repeated cargo batch')
        found.add(key)
        p,=doc['meshes'][node['mesh']]['primitives']
        pk,ck,ik=p['attributes']['POSITION'],p['attributes']['COLOR_0'],p['indices']
        pos=read(pk,'<u2',4)
        ix=read(ik,'<u2',1).reshape(-1,3)
        scale,origin=np.array(node['scale']),np.array(node['translation'])
        world=(pos[:,:3]/65535*scale+origin)[:,[2,1,0]]*(1,1,-1)
        tri=world[ix]
        lo,hi=tri.min(1),tri.max(1)
        def inside(a,b):return ((lo>=a)&(hi<=b)).all(1)
        if key in POSTS:
            posts=inside((-42.50,.03,-69.3),(-34.1,3.18,-63.66))
            if posts.sum()!=POSTS[key]:raise ValueError('Changed post cluster')
            exclusive=np.setdiff1d(ix[posts],ix[~posts])
            colors=read(ck,'u1',4)
            colors[exclusive,:3]=np.rint(colors[exclusive,:3]*[1.,.855,.67])
            jobs[ck]=colors
            continue
        elif key==BRACE:
            keep=inside((-35.80,2.71,-67.17),(-35.72,2.95,-65.74))
            if len(ix)!=118 or keep.sum()!=14:raise ValueError('Changed brace cluster')
            out=ix[keep]
        elif key==SLATS:
            a=inside((-42.31,.37,-65.54),(-40.57,2.83,-63.70))
            b=inside((-35.82,.34,-69.21),(-35.73,3.11,-67.07))
            if (a.sum(),b.sum())!=(82,46):raise ValueError('Changed shuttering')
            rails=inside((-43.90,-.09,-73.2),(-43.52,1.72,-61.7))
            if rails.sum()!=212:raise ValueError('Changed retaining boards')
            out=ix[~(a|b|rails)]
        else:
            rgba=read(ck,'u1',4)
            material=np.full(len(pos),-1,dtype=int)
            material[:len(pigments[key])]=pigments[key]
            def every(k):return (material[ix]==k).all(axis=1)
            steel=every(338)
            tarp=every(319)
            covers=(inside((-41.34,.35,-71.22),(-39.05,1.7,-68.81))|
                    inside((-53.32,1.01,-73.40),(-51.52,2.32,-71.74)))
            under=every(310)&covers
            if (steel.sum(),tarp.sum(),under.sum(),(tarp&covers).sum())!=(23,21,35,21):
                raise ValueError('Changed pallet or panel input')
            cap=every(310)&(lo[:,0]<-36.)&(hi[:,1]>1.61)&inside((-37.8,.05,-69.6),(-34.10,3.3,-65.6))
            if cap.sum()!=16:raise ValueError('Changed adobe cap')
            keep=~(steel|tarp|under|cap)
            pile=every(310)&inside((-42.4,0,-69.61),(-34.10,3.5,-63.6))&keep
            dedicated=np.setdiff1d(ix[pile],ix[keep&~pile])
            rgba[dedicated,3]=58
            xyz,col,faces=cargo_profiles()
            quant=np.rint((xyz[:,[2,1,0]]*(-1,1,1)-origin)*65535/scale)
            if quant.min()<0 or quant.max()>65535:raise ValueError('Cargo out of bounds')
            spare=np.setdiff1d(ix[~keep],ix[keep])
            n=max(0,len(xyz)-len(spare))
            slots=np.r_[spare,np.arange(len(pos),len(pos)+n)][:len(xyz)].astype(int)
            if len(pos)+n>65535:raise ValueError('Cargo index overflow')
            pos=np.pad(pos,((0,n),(0,0)))
            rgba=np.pad(rgba,((0,n),(0,0)))
            pos[slots,:3]=quant
            rgba[slots]=col
            jobs[pk]=pos
            jobs[ck]=rgba
            out=np.vstack([ix[keep],slots[faces]])
        jobs[ik]=out.reshape(-1,1).astype('<u2')
        savings+=len(ix)-len(out)
    if found!={BASE,BRACE,SLATS,*POSTS}:raise ValueError('Incomplete B cargo assembly')
    for i,arr in jobs.items():
        a=doc['accessors'][i]
        view=doc['bufferViews'][a['bufferView']]
        data.extend(bytes(-len(data)%4))
        a['count']=len(arr)
        if 'min' in a:
            width=len(a['min'])
            a['min']=arr[:,:width].min(axis=0).tolist()
            a['max']=arr[:,:width].max(axis=0).tolist()
        view.update(byteOffset=len(data),byteLength=arr.nbytes)
        data.extend(arr.tobytes())
    doc['buffers'][0]['byteLength']=len(data)
    return savings
