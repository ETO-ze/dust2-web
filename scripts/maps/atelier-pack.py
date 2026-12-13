"""Attach versioned relief and lighting views to each immutable glTF package.
Input and destination must be different directories. No extra fetches or
mutable texture URLs. Run seal-performance-maps.py on the destination next.
"""
import argparse
from hashlib import sha256
import gzip
import io
import json
from pathlib import Path
import shutil
import numpy as np
from scipy.ndimage import gaussian_filter
from PIL import Image

from atelier_recipes import BOOK
from atelier_layers import packed_indices
from dataclasses import asdict

def read(path):
    return json.loads(path.read_bytes())

def payload(model,binary,raw):
    binary.extend(b'\0'*(-len(binary)%4))
    index=len(model['bufferViews'])
    model['bufferViews'].append(dict(buffer=0,byteOffset=len(binary),byteLength=len(raw)))
    binary.extend(raw)
    return index

def encode(pixels):
    n,h,w,channels=pixels.shape
    assert h==w and n<=8 and channels==2
    # Side-by-side grayscale planes retain the small-scale relief that
    # would disappear in a subsampled chroma channel.
    strip=pixels.transpose(0,1,3,2).reshape(n*h,2*w)
    blob=io.BytesIO()
    Image.fromarray(strip).save(blob,format='WEBP',quality=88,method=5)
    blob.seek(0)
    restored=np.asarray(Image.open(blob).convert('L'))
    err=np.abs(restored.astype(float)-strip)
    if np.mean(err)>3.5 or np.quantile(err,.995)>19:
        raise ValueError('Relief codec error exceeds budget')
    return blob.getvalue(),float(err.mean())

def pack(source,out,bakes,map_id):
    src=source/map_id
    dst=out/map_id
    folder=dst/'render'
    meta=read(dst/'compiled/map.json')
    model=read(src/'render/map.gltf')
    assert 'atelier' not in model['extras'] and model['extras']['reviewedSource']==read(folder/'map.gltf')['extras']['reviewedSource']
    binary=bytearray((src/'render/map.bin').read_bytes())
    assert len(binary)==model['buffers'][0]['byteLength']
    layers=read(bakes/'relief'/(map_id+'.json'))
    assert layers==json.loads(json.dumps([asdict(r) for r in BOOK[map_id]]))
    relief=np.load(bakes/'relief'/(map_id+'.npy'))
    assert len(layers)==len(relief)
    selected=packed_indices(map_id,model,binary,layers)
    if len(selected)!=len(layers):
        print(map_id,'library only:',[r['kind'] for i,r in enumerate(layers) if i not in selected],flush=True)
        layers=[layers[i] for i in selected]
        relief=relief[selected]
    data,err=encode(relief)
    light=np.load(bakes/'light'/(map_id+'.npz'))
    assert str(light['source'])==meta['sourceSha256']
    if (str(light['mesh'])!=sha256(binary).hexdigest() or
            str(light['scene'])!=sha256((src/'render/map.gltf').read_bytes()).hexdigest()):
        raise ValueError(map_id+': rebake light for this exact scene')
    cell=float(light['cell'])
    occupied=light['volume']
    # Bias away from a single flat receiver. Only corners and nearby
    # occluders get the strongest contact shading.
    near=gaussian_filter(occupied,.86,mode='constant')
    far=gaussian_filter(occupied,2.6,mode='constant')
    shadow=np.clip((near-.072)*1.20+(far-.072)*1.1,0.,1.)
    ambient=np.rint(shadow*31.).astype('u1').T.copy()
    depth=light['depth']
    # Horizontal differences compress large roofs to a few runs per scanline.
    delta=np.diff(depth,axis=1,prepend=np.zeros((len(depth),1),dtype='<u2'))
    sun=gzip.compress(delta.astype('<u2').tobytes(),compresslevel=6,mtime=0)
    occlusion=gzip.compress(ambient.tobytes(),compresslevel=6,mtime=0)
    extra=dict(version=1,id=map_id,side=relief.shape[1],layers=layers,
               tileView=payload(model,binary,data),sunView=payload(model,binary,sun),
               ambientView=payload(model,binary,occlusion),resolution=len(depth),
               lower=light['low'].tolist(),dimensions=list(occupied.shape),pitch=round(cell,8),
               origin=light['mid'].tolist(),extent=float(light['width']),slope=light['slope'].tolist())
    model['extras']['atelier']=extra
    binary.extend(b'\0'*(-len(binary)%4))
    model['buffers'][0]['byteLength']=len(binary)
    for name,raw in [('map.bin',binary),('map.gltf',json.dumps(model,ensure_ascii=False,separators=(',',':')).encode())]:
        tmp=folder/(name+'.part')
        tmp.write_bytes(raw)
        tmp.replace(folder/name)
    print(map_id,len(data),len(sun),len(occlusion),'mean texel error',round(err,3),flush=True)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('base',type=Path)
    p.add_argument('work',type=Path)
    p.add_argument('--source',type=Path,help='Optional per-map compiled geometry overrides')
    p.add_argument('--map',action='append',choices=BOOK)
    args=p.parse_args()
    out=args.work/'maps-v1'
    if out.resolve() in (args.base.resolve(),args.source and args.source.resolve()):
        p.error('Keep source and staging pools separate')
    if not out.exists():
        shutil.copytree(args.base,out)
    for name in args.map or BOOK:
        source=args.source if args.source and (args.source/name/'render/map.gltf').exists() else args.base
        pack(source,out,args.work,name)

if __name__=='__main__':
    main()
