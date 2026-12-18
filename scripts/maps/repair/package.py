"""Lossless edit lists and cell geometry for one exact map.bin."""
import gzip
import json
import struct
import zlib
from pathlib import Path

import numpy as np

MAGIC=b'MRF1'
EMPTY=np.empty(0,dtype='i')

def unique_opaque(faces,two_sided=False):
    # Only after quantization and the full position/finish vertex merge.
    # A single-sided face must retain its winding. The double-sided,
    # unlit architectural shader uses screen gradients for its normal.
    # Both orders there produce the same opaque fragment. Never merge
    # alternate pigments, UV materials or overlapping glass.
    a,b,c=faces.T
    ids=np.flatnonzero((a!=b)&(a!=c)&(b!=c))
    f=faces[ids]
    if len(ids)<2:return ids
    if two_sided:
        rotated=np.sort(f,axis=1)
    else:
        offset=np.argmin(f,axis=1)[:,None]
        rotated=np.take_along_axis(f,(offset+np.arange(3))%3,axis=1)
    # Retain the last occurrence in draw order at equal depth.
    triples=np.ascontiguousarray(rotated[::-1]).view('V6')
    _,index=np.unique(triples,return_index=True)
    return ids[np.sort(len(ids)-1-index)]

def sorted_cells(t,c,kind,uv=None,*,two_sided=False):
    # Quantise ordinary props once on a shared 1 mm grid. At a thin
    # opening even submillimetre drift on opposite edges is visible.
    # Step 0 is reserved for source-precision backing positions in metres.
    source=t if kind==1 else None
    t=np.rint(t*1000).astype('i')
    cell=np.floor_divide(t.sum(1),3*(6800 if kind==0 else 9500))
    if kind==0:
        # Keep large walls and roofs separate from the hardware around
        # them. A large bounding box is rarely fully hidden behind a wall.
        span=np.ptp(t,axis=1).max(1)>=2300
    else:
        span=0
    code=(cell[:,0]*1048576+cell[:,2]*1024+cell[:,1])*2+span
    order=np.argsort(code,kind='stable')
    cuts=np.r_[0,np.flatnonzero(np.diff(code[order]))+1,len(t)]
    def pack(idx):
        p=t[idx].reshape(-1,3)
        if source is not None:
            base=np.zeros(3,dtype='i')
            step=0
            local=source[idx].reshape(-1,3).astype('<f4')
            assert np.all(np.abs(local)<1000.)
        else:
            base=p.min(0)
            extent=p.max(0)-base
            # A single long roof can span more than 65 m.
            step=max(1,int(np.ceil(extent.max()/65535)))
            local=np.rint((p-base)/step).astype('<u2')
        paint=np.ascontiguousarray(c[idx].reshape(-1,4)).view('<u4').ravel()
        fields=[('p',local.dtype,3),('c','<u4')]
        if uv is not None:fields.append(('uv','<u2',3))
        structured=np.empty(len(p),dtype=fields)
        structured['p']=local
        structured['c']=paint
        if uv is not None:structured['uv']=uv[idx].reshape(-1,3)
        _,v,inv=np.unique(structured.view('V'+str(structured.itemsize)),return_index=True,return_inverse=True)
        if len(v)>=65535 or len(idx)>45000:
            n=len(idx)//2
            yield from pack(idx[:n])
            yield from pack(idx[n:])
            return
        seq=np.argsort(v)
        idxs=np.empty(len(v),dtype='<u2')
        idxs[seq]=np.arange(len(v))
        indices=idxs[inv.ravel()]
        if kind==0:
            faces=indices.reshape(-1,3)
            kept=unique_opaque(faces,two_sided)
            if not len(kept):return
            idx=idx[kept]
            indices=faces[kept].ravel()
        unique=v[seq]
        data=local[unique].tobytes()+paint[unique].tobytes()+indices.tobytes()
        if uv is not None:data+=structured['uv'][unique].tobytes()
        yield [kind,*base.tolist(),step,len(v),len(idx)],data,idx
    for i,j in zip(cuts,cuts[1:]):
        if i<j:yield from pack(order[i:j])

class Patch:
    def __init__(self,w):
        self.w=w
        self.colors={}
        self.remove={}
        self.paint={}
        self.layers={}
        self.uv={4:[],5:[]}
        self.sheets=None
        self.meta={}
        self.size=0
        self.visibility=False
    def dropped(self,t):
        return self.remove.get(t.i,EMPTY)
    def drop(self,t,which):
        if which.dtype==bool:which=np.flatnonzero(which)
        if len(which):self.remove[t.i]=np.union1d(self.dropped(t),which).astype('i')
    def add(self,tri,color,kind=0,uv=None):
        if not len(tri):return
        tri=np.ascontiguousarray(tri,dtype='f')
        assert tri.ndim==3 and tri.shape[1:]==(3,3) and np.isfinite(tri).all()
        color=np.asarray(color,dtype='u1')
        if color.ndim==2:color=color[:,None,:]
        color=np.broadcast_to(color,(*tri.shape[:2],4))
        assert (kind in self.uv)==(uv is not None)
        if uv is not None:
            assert uv.shape==tri.shape and uv.dtype==np.uint16
            self.uv[kind].append(uv)
        self.layers.setdefault(kind,[]).append((tri,color))
    def triangles(self):
        # Only opaque geometry can block a sight line. Exterior scenery
        # and glazing must never conceal an error in a solid-depth survey.
        for kind,sets in self.layers.items():
            if kind in (2,3,5): continue
            for tri,_ in sets: yield tri
    def encode(self):
        w=self.w
        header=dict(id=w.id,layout=w.rev,sha=w.bin_hash,length=w.doc['buffers'][0]['byteLength'],
                    crc=zlib.crc32((w.path/'map.bin').read_bytes()),edits=[],paint=[],cells=[])
        stream=bytearray()
        for t in w.tiles:
            drop=self.dropped(t)
            if t.i not in self.colors and not len(drop): continue
            assert t.kind=='base' and len(t.faces)<65536
            col=self.colors.get(t.i)
            header['edits'].append([t.i,len(t.xyz),len(t.faces),len(drop),int(col is not None)])
            stream+=drop.astype('<u2').tobytes()
            if col is not None:stream+=col.astype('u1').tobytes()
        for t in w.tiles:
            if t.i not in self.paint: continue
            assert t.kind in ('mask','uv')
            xyz,uv,rgba,f=self.paint[t.i]
            header['paint'].append([t.i,len(t.xyz),len(t.faces),len(xyz),len(f)])
            stream+=np.rint(xyz*1000).astype('<i4').tobytes()
            stream+=uv.astype('<f4').tobytes()+rgba.tobytes()+f.astype('<u2').tobytes()
        packed=[]
        source_count=0
        base=[t.material for t in w.tiles if t.name.startswith('tile_review_base_')]
        two_sided=bool(base) and all(m.get('doubleSided') and 'KHR_materials_unlit' in m.get('extensions',{}) for m in base)
        for kind,sets in sorted(self.layers.items()):
            tri,col=(np.concatenate(z) for z in zip(*sets))
            source_count+=len(tri)
            uv=np.concatenate(self.uv[kind]) if kind in self.uv else None
            for cell,data,idx in sorted_cells(tri,col,kind,uv,two_sided=two_sided):
                header['cells'].append(cell)
                stream+=data
                if self.visibility:packed.append((kind,tri[idx]))
        # Same allocation caps as parseRepairs. Reject an oversized
        # candidate before replacing a working, loadable package.
        self.meta['redundant']=source_count-sum(c[-1] for c in header['cells'])
        chunks=header['cells']+header['paint']
        vertices=sum(row[-2] for row in chunks)
        faces=sum(row[-1] for row in chunks)
        if not header['cells'] or len(header['cells'])>12000 or max(vertices,faces)>1600000:
            raise ValueError(f'{w.id} exceeds the geometry budget ({vertices} vertices, {faces} faces)')
        if self.visibility:
            from occluders import conservative,STEP
            visibility=conservative(w,self,packed)
            if visibility:
                header['zones'],bits=visibility
                header['zoneStep']=STEP
                stream+=bits
        if self.sheets:
            side,n,image=self.sheets
            assert 4 in self.layers and side in (288,320,336,352,368,384,416,448,512) and 1<=n<=2048**2//(side*side) and len(image)<=4*1024**2
            header['sheets']=[side,n,len(image),zlib.crc32(image)]
            stream+=image
        meta=json.dumps(header,separators=(',',':')).encode()
        raw=struct.pack('<I',len(meta))+meta+b'\0'*(-len(meta)%4)+stream
        if len(meta)>=3000000 or len(raw)>36*1024**2 or len(header.get('zones',()))>12000:
            raise ValueError(f'{w.id} exceeds the unpacked geometry budget')
        data=MAGIC+struct.pack('<I',len(raw))+gzip.compress(raw,compresslevel=6,mtime=0)
        if len(data)>16*1024**2:raise ValueError(f'{w.id} exceeds 16 MiB')
        return data
    def save(self,path):
        data=self.encode()
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_bytes(data)
        self.size=len(data)
    @classmethod
    def read(cls,path,w):
        patch=cls(w)
        data=path.read_bytes()
        raw=gzip.decompress(data[8:])
        assert data[:4]==MAGIC and len(raw)==struct.unpack_from('<I',data,4)[0]
        n=struct.unpack_from('<I',raw,0)[0]
        header=json.loads(raw[4:n+4])
        assert header['id']==w.id and header['layout']==w.rev and header['sha']==w.bin_hash
        offset=4+((n+3)//4)*4
        def take(type,n):
            nonlocal offset
            r=np.frombuffer(raw,offset=offset,dtype=type,count=n)
            offset+=r.nbytes
            return r
        tiles={t.i:t for t in w.tiles}
        for i,nv,nf,removed,tint in header['edits']:
            t=tiles[i]
            assert t.kind=='base' and len(t.xyz)==nv and len(t.faces)==nf
            patch.drop(t,take('<u2',removed))
            if tint:patch.colors[i]=take('u1',nv*4).reshape(-1,4)
        for i,nv,nf,nextv,nextf in header.get('paint',[]):
            t=tiles[i]
            assert t.kind in ('mask','uv') and len(t.xyz)==nv and len(t.faces)==nf
            xyz=take('<i4',nextv*3).reshape(-1,3).astype('f')*.001
            uv=take('<f4',nextv*2).reshape(-1,2)
            color=take('u1',nextv*4).reshape(-1,4)
            f=take('<u2',nextf*3).reshape(-1,3)
            assert f.max()<len(xyz)
            patch.paint[i]=(xyz,uv,color,f)
        for kind,x,y,z,step,nv,nf in header['cells']:
            if not step:
                assert kind==1 and (x,y,z)==(0,0,0)
                xyz=take('<f4',nv*3).reshape(-1,3)
                assert np.all(np.abs(xyz)<1000.)
            else:
                xyz=(take('<u2',nv*3).reshape(-1,3).astype('f')*step+np.array([x,y,z],dtype='f'))*.001
            colors=take('u1',nv*4).reshape(-1,4)
            f=take('<u2',nf*3).reshape(-1,3)
            uv=take('<u2',nv*3).reshape(-1,3)[f] if kind in patch.uv else None
            patch.add(xyz[f],colors[f],kind,uv)
        if 'zones' in header:
            from occluders import STEP
            assert header['zoneStep']==STEP
            patch.zones=np.asarray(header['zones'])
            stride=(len(header['cells'])+7)//8
            patch.visibility=True
            patch.allowed=np.unpackbits(take('u1',len(patch.zones)*stride).reshape(-1,stride),
                                        axis=1,bitorder='little')[:,:len(header['cells'])]
        if 'sheets' in header:
            side,n,size,crc=header['sheets']
            image=take('u1',size).tobytes()
            assert zlib.crc32(image)==crc and max(t[:,:,2].max() for layers in patch.uv.values() for t in layers)<n
            patch.sheets=(side,n,image)
        assert offset==len(raw)
        patch.size=len(data)
        return patch
