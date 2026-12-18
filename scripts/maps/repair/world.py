"""Map survey helpers. World space is always game metres (+Y up)."""
from pathlib import Path
from hashlib import sha256
from dataclasses import dataclass
import argparse
import json
import re
import subprocess
import sys

import numpy as np
from embreex import rtcore_scene, mesh_construction

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from site_marking_source import attribute, world_coords, source_file

def read(p):
    return json.loads(p.read_bytes())

def write(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf8')

def options():
    p = argparse.ArgumentParser()
    for arg in ('maps', 'library', 'traces', 'output'):
        p.add_argument(arg, type=Path)
    p.add_argument('--extra', type=Path, default=HERE.parents[2] / 'artifacts/performance-maps/source-extra')
    p.add_argument('--maps', dest='names', default='all')
    return p

def ids(args):
    names = [m['id'] for m in read(args.maps/'catalog.json')['maps']]
    subset = names if args.names=='all' else args.names.split(',')
    assert len(set(subset))==len(subset) and set(subset)<=set(names)
    return subset

def normals(tri):
    n=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0])
    l=np.linalg.norm(n,axis=1)
    return n/np.maximum(l[:,None],1.e-16), l*.5

def first_transform(pts, matrix):
    return world_coords(pts @ matrix[:3,:3].T + matrix[:3,3]).astype('f')

def hashpos(arr):
    v = np.rint(arr*65535).astype(np.uint64)
    return v[:,0] + (v[:,1]<<16) + (v[:,2]<<32)

def pigments(src, trace, ids):
    # Shared boundary vertices can have two pigments. Keep them ambiguous
    # unless the other corners prove a unique source material.
    if trace is None:
        return np.full(len(src), -1, 'i')
    k, want = hashpos(trace), hashpos(src)
    order = np.argsort(k)
    key = k[order]
    l = np.minimum(np.searchsorted(key, want),len(key)-1)
    r = np.maximum(0, np.searchsorted(key, want, side='right')-1)
    a, b = ids[order[l]], ids[order[r]]
    return np.where((a==b)&(key[l]==want),a,-1)

def link_shared_faces(pos,faces,unknown,trace,reference,ids):
    # Reduction sometimes merges vertices of a deck plate with its rim.
    # Do not guess by proximity. Identify the exact triangle in the export
    # that still has the three corner labels, even if indices were reordered.
    # Preserve every possible label when two faces overlap exactly.
    if not len(unknown):return {}
    def keys(vertices,indices):
        points=np.sort(hashpos(vertices)[indices],axis=1)
        return np.ascontiguousarray(points).view('V24').ravel()
    original=keys(trace,reference)
    wanted=keys(pos,faces[unknown])
    order=original.argsort()
    sorted_keys=original[order]
    left,right=(np.searchsorted(sorted_keys,wanted,side=side) for side in ('left','right'))
    links={}
    for j in np.flatnonzero(right>left):
        matches=order[left[j]:right[j]]
        labels=ids[reference[matches]].ravel()
        links[int(unknown[j])]=frozenset(map(int,labels))
    return links

@dataclass
class Tile:
    i: int
    name: str
    xyz: np.ndarray
    faces: np.ndarray
    rgba: np.ndarray
    mid: np.ndarray
    matrix: np.ndarray
    kind: str
    material: dict
    offset: int = 0
    @property
    def tri(self):
        return self.xyz[self.faces]

class World:
    def __init__(self,args,mid):
        self.args,self.id=args,mid
        self.d=args.maps/mid
        self.cfg=read(self.d/'compiled/map.json')
        self.audit=read(self.d/'navigation-audit.json')
        self.path=self.d/'render'
        self.doc=read(self.path/'map.gltf')
        self.rev=self.doc['extras']['reviewedSource']
        self.trace=args.traces/mid if mid!='de_dust2' else args.traces.parents[1]/'dust-pass/trace'
        self.src=source_file(args.library,args.extra,mid,self.cfg['sourceSha256'])
        self.raw=read(self.src)
        assert len(self.raw['buffers'])==1
        self.data=np.memmap(self.src.with_name(self.raw['buffers'][0]['uri']),mode='r',dtype='u1')
        pretty=read(self.trace/'materials.json') if (self.trace/'materials.json').is_file() else None
        self.names=[(pretty[i]['name'] if pretty else m.get('extras',{}).get('vmat',{}).get('Name',m.get('name',''))).lower()
                    for i,m in enumerate(self.raw['materials'])]
        self.leaves=[m.split('/')[-1].removesuffix('.vmat') for m in self.names]
        plan=read(self.trace/'trace-plan.json') if (self.trace/'trace-plan.json').is_file() else None
        if plan: assert plan['hash']==self.rev
        self.plan=plan['materials'] if plan else [{} for m in self.names]
        refs=json.loads(subprocess.check_output(['node',str(HERE/'eligible.mjs'),mid,str(self.src),self.rev]))
        assert refs['ladders']['source']==self.cfg['sourceSha256']
        self.ladders=refs['ladders']['ladders']
        self.matrices={i:np.array(values).reshape(4,4).T for i,values in refs['instances']}
        self.overlays={i:np.array(values).reshape(4,4).T for i,values in refs['overlays']}
        self.repaired_materials=self.recover_materials()
        self.shared_faces={}
        self.tiles=self.load_tiles()
        self.stands=self.audit['standPoints']
        self.eyes=np.array([[p['x'],p['y']+(.95 if p.get('crouch') else 1.615),p['z']] for p in self.stands],dtype='f')
        self.ids=np.array([p['id'] for p in self.stands],dtype='i')
        assert len(np.unique(self.ids))==len(self.eyes)==self.audit['standable']
    def load_tiles(self):
        doc=self.doc
        data=(self.path/'map.bin').read_bytes()
        self.bin_hash=sha256(data).hexdigest()
        reference=read(self.trace/'map.gltf')
        witness=(self.trace/'map.bin').read_bytes()
        trace={n['name']:n for n in reference['nodes']}
        source=read(self.trace/'source-pigments.json')
        tiles=[]
        offset=0
        for i in doc['scenes'][doc.get('scene',0)]['nodes']:
            n=doc['nodes'][i]
            if 'mesh' not in n: continue
            name=n['name']
            assert not any(k in n for k in ['rotation','matrix','children'])
            matrix=np.diag([*n.get('scale',[1]*3),1.])
            matrix[:3,3]=n.get('translation',[0]*3)
            for p in doc['meshes'][n['mesh']]['primitives']:
                if p.get('mode',4)!=4: continue
                m=doc['materials'][p['material']]
                key=name.removeprefix('tile_review_')
                kind='special'
                courtyard=self.id=='de_inferno' and name=='de_inferno-refitted-props'
                if (name.startswith('tile_review_base_') or courtyard) and m.get('alphaMode','OPAQUE')=='OPAQUE':kind='base'
                if m.get('extras',{}).get('performanceFence'):kind='wire'
                if m.get('extras',{}).get('sourcePropAlbedo'):kind='uv'
                if m.get('alphaMode') in ['MASK','BLEND']:kind='mask'
                a=p['attributes']
                pos=attribute(doc,data,a['POSITION'])
                xyz=first_transform(pos,matrix)
                rgba=np.full((len(xyz),4),255,'u1')
                if 'COLOR_0' in a:
                    col=attribute(doc,data,a['COLOR_0'])
                    rgba[:,:col.shape[1]]=np.rint(col*255).clip(0,255)
                f=attribute(doc,data,p['indices']).astype('i').reshape(-1,3)
                mat=np.full(len(f),-1,dtype='i')
                if key in source and name in trace:
                    r=trace[name]
                    if r.get('scale')==n.get('scale') and r.get('translation')==n.get('translation'):
                        rp=reference['meshes'][r['mesh']]['primitives'][0]
                        ref=attribute(reference,witness,rp['attributes']['POSITION'])
                        v=pigments(pos,ref,np.array(source[key],dtype='i'))
                        a,b,c=v[f].T
                        mat=np.where(((a==b)|(a==c))&(a>=0),a,np.where((b==c)&(b>=0),b,-1))
                        mat=np.where(((a<0)&(b<0))|((a<0)&(c<0))|((b<0)&(c<0)),np.maximum.reduce((a,b,c)),mat)
                        if kind=='base' and np.any(mat<0):
                            ref_faces=attribute(reference,witness,rp['indices']).astype('i').reshape(-1,3)
                            self.shared_faces[i]=link_shared_faces(pos,f,np.flatnonzero(mat<0),ref,
                                                                  ref_faces,np.asarray(source[key],dtype='i'))
                tile=Tile(i,name,xyz,f,rgba,mat,matrix,kind,m,offset)
                tiles.append(tile)
                offset+=len(f)
        return tiles
    def recover_materials(self):
        # Train and Vertigo contain fragments with no material index. A
        # common vertex buffer *and* a common model name identify siblings.
        # A furniture mesh can share a buffer with unrelated props.
        siblings={}
        missing=[]
        for i in self.matrices:
            node=self.raw['nodes'][i]
            for k,p in enumerate(self.raw['meshes'][node['mesh']]['primitives']):
                key=(node.get('name'),p['attributes']['POSITION'])
                if 'material' in p:
                    siblings.setdefault(key,set()).add(p['material'])
                else:
                    missing.append((i,k,p,key))
        restored={}
        for i,k,p,key in missing:
            choices=siblings.get(key,set())
            if len(choices)==1:
                m=next(iter(choices))
            elif self.id=='de_train' and i in (6625,6629) and 'train_stair_old_wood_01_dusty' in key[0]:
                m=405
            elif self.id=='de_train' and i==6795 and 'train_steel_beams_rusted_01' in key[0]:
                m=416
            else:
                raise ValueError(f'{self.id} fragment {i} needs material review')
            if self.id=='de_train' and m==391:
                # Underfloor blocker cards, both below the rail bed.
                assert i in (4078,4079)
                continue
            p['material']=m
            restored[(i,k)]=m
        return restored
    def raw_primitives(self):
        for i, matrix in self.matrices.items():
            n=self.raw['nodes'][i]
            for k,p in enumerate(self.raw['meshes'][n['mesh']]['primitives']):
                if 'material' in p and p.get('mode',4)==4 and 'indices' in p:
                    yield i,k,p,p['material']
    def geometry(self,i,p):
        xyz=attribute(self.raw,self.data,p['attributes']['POSITION'])
        f=attribute(self.raw,self.data,p['indices']).reshape(-1,3)
        # Shared vertex streams sometimes contain thousands of unused props.
        index=f.ravel().astype('i')
        lo,hi=index.min(),index.max()
        if hi-lo>len(index)*2:
            used,inv=np.unique(index,return_inverse=True)
            xyz=xyz[used]
            f=inv.reshape(-1,3).astype('i')
        else:
            xyz=xyz[lo:hi+1]
            f=(index-lo).reshape(-1,3)
        matrix=self.matrices[i] if i in self.matrices else self.overlays[i]
        return first_transform(xyz,matrix), f
    def reference_materials(self,active_only=True):
        # Exclude transparent courtyards, in-game effects and layered cards
        # from the opaque solid reference. Their silhouette needs its own QA.
        present=set(np.concatenate([t.mid for t in self.tiles if t.kind not in ('wire','mask')]))
        result=set()
        for k,(path,m) in enumerate(zip(self.names,self.raw['materials'])):
            vm=m.get('extras',{}).get('vmat',{})
            flags=vm.get('IntParams',{})
            if m.get('alphaMode','OPAQUE')!='OPAQUE' or flags.get('F_TRANSLUCENT') or flags.get('F_OVERLAY') or flags.get('F_DEPTH_FEATHER'):continue
            if vm.get('ShaderName') in ('csgo_effects.vfx','csgo_static_overlay.vfx','csgo_foliage.vfx'):continue
            if re.search(r'(^|/)tools/|tools(clip|solid|block)|lightblock|nodraw|visocclud|areaportal|playerclip|skybox|water_caustic|particle|lightshaft|lightcone|fogvolume|lightbeam|lightglow|lensflare|decal|overlay|graffiti|translucent|grime|ivy_leaf|chainlink_fence_wire',path):continue
            if re.search(r'glass|glasspane',self.leaves[k]) and not re.search(r'frame|opaque|fiberglass|trim',self.leaves[k]):continue
            if self.plan[k].get('skip'): continue
            if not active_only or k in present: result.add(k)
        return result

class Tree:
    def __init__(self,tri):
        self.scene=rtcore_scene.EmbreeScene()
        self.mesh=mesh_construction.TriangleMesh(self.scene,np.ascontiguousarray(tri,dtype='f'))
    def cast(self,origin,direction):
        o=np.ascontiguousarray(origin,dtype='f')
        d=np.ascontiguousarray(direction,dtype='f')
        assert o.shape==d.shape and d.ndim==2 and d.shape[1]==3
        a=self.scene.run(o,d,output=1)
        return a['primID'],a['tfar']

def tiles_geometry(tiles):
    return np.concatenate([t.tri for t in tiles]),np.concatenate([t.mid for t in tiles])
