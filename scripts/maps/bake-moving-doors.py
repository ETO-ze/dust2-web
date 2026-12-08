"""Separate original interactive door leaves from a sealed performance map.

Blender's BVH identifies the old simplified door at its source transform. The
replacement uses the actual LOD0 triangles/UVs, not a new door-shaped box.
"""
import argparse
from collections import Counter
import json
import math
import mmap
from pathlib import Path
import runpy
import sys

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from door_visuals import definitions_for, validate_leaves

surface = runpy.run_path(str(HERE/'retag-source-surfaces.py'))
info = runpy.run_path(str(HERE/'extract-source-doors.py'))
read, view = surface['read'], surface['data_view']
basis = info['source']['ROTATE'][:3,:3]

def rgb_from_uvs(file, uv):
    image = bpy.data.images.load(str(file.resolve()))
    # glTF v=0 is the first row in the PNG, Blender arrays start at the bottom.
    width,height=image.size
    image.scale(min(256,width),min(256,height))
    width,height=image.size
    pixels=np.empty(width*height*4,'f4')
    image.pixels.foreach_get(pixels)
    ix=(uv[:,0]*width).astype('i8')%width
    iy=height-1-(uv[:,1]*height).astype('i8')%height
    color=pixels.reshape(height,width,4)[iy,ix,:3].copy()
    bpy.data.images.remove(image)
    return color


def original_model(file, j, extra=None):
    doc=read(file)
    node=doc['nodes'][j]
    mat=info['source']['local_matrix'](node)
    if extra is not None:mat=extra@mat
    parts=[]
    with (file.parent/doc['buffers'][0]['uri']).open('rb') as stream:
        raw=mmap.mmap(stream.fileno(),0,access=mmap.ACCESS_READ)
        for p in doc['meshes'][node['mesh']]['primitives']:
            pos=view(doc,raw,p['attributes']['POSITION'])
            ix=view(doc,raw,p['indices']).reshape(-1,3)
            xyz=(pos@mat[:3,:3].T+mat[:3,3])[ix]
            material=doc.get('materials',[{}])[p.get('material',0)]
            pbr=material.get('pbrMetallicRoughness',{})
            factor=np.array(pbr.get('baseColorFactor',[1,1,1,1])[:3])
            if 'baseColorTexture' in pbr:
                image=doc['textures'][pbr['baseColorTexture']['index']]['source']
                uri=doc['images'][image]['uri']
                uv=view(doc,raw,p['attributes']['TEXCOORD_0'])
                color=rgb_from_uvs(file.parent/uri,uv)*factor
            else:
                color=np.tile(factor,(len(pos),1))
            # Same daylight family as the baked low-poly scene, including shaded mouldings and knobs.
            tri_normal=np.cross(xyz[:,1]-xyz[:,0],xyz[:,2]-xyz[:,0])
            tri_normal/=np.maximum(np.linalg.norm(tri_normal,axis=1)[:,None],1e-9)
            light=.81+.15*np.maximum(0,tri_normal@np.array([.4,.74,.54]))
            color=np.rint(255*np.clip(color[ix]*light[:,None,None]+.008,0,1)).astype('u1')
            parts.append((xyz,color))
    return np.concatenate([p for p,c in parts]),np.concatenate([c for p,c in parts])


def source_leaf(folder, door, portable):
    # The exported indicators of the Vertigo toilet doors are parent brushes.
    # Keep the little green plate rigidly attached to the recovered original door.
    file=(folder/'named/map.gltf') if (folder/'named/map.gltf').is_file() else (folder/'raw/map.gltf')
    geo,rgb=original_model(file,door['sourceNodeIndex'])
    if door.get('child'):
        child=door['child']
        pos=np.array(info['source']['point'](child['origin']))
        transform=np.eye(4)
        transform[:3,:3]=basis.T@info['rotation'](math.radians(child['angles'][1]))@basis
        transform[:3,3]=basis.T@pos
        g,c=original_model(portable,0,transform)
        geo=np.concatenate((geo,g));rgb=np.concatenate((rgb,c))
    return geo,rgb


def find_faces(tri, source, tree):
    low,high=source.reshape(-1,3).min(0)-.028,source.reshape(-1,3).max(0)+.028
    enclosed=(tri.min(1)>=low).all(1)&(tri.max(1)<=high).all(1)
    selected=[]
    for i in np.flatnonzero(enclosed):
        face=tri[i];centre=face.mean(0)
        p,n,_,dist=tree.find_nearest(centre,.045)
        if dist is None:continue
        normal=np.cross(face[1]-face[0],face[2]-face[0])
        if abs(normal@n)<.62*np.linalg.norm(normal):continue
        if all(tree.find_nearest(p,.05)[3] is not None for p in np.concatenate((face,(face+np.roll(face,1,axis=0))*.5))):
            selected.append(int(i))
    return selected


def append_leaf(doc,chunks,door,source,rgb,hinge):
    local=source.reshape(-1,3)-basis.T@hinge
    data=np.zeros(len(local),dtype=[('pos','<f4',(3,)),('rgb','u1',(3,))])
    data['pos']=local
    data['rgb']=rgb.reshape(-1,3)
    unique,ix=np.unique(data,return_inverse=True)
    local=unique['pos'].copy()
    colors=np.ones((len(unique),4),'u1')*255
    colors[:,:3]=unique['rgb']
    colors[:,3]={'metal':2,'wood':3,'plastic':255}[door['material']]
    def accessor(array, kind, comp, target, normalized=False, bounds=False):
        v=len(chunks);raw=array.tobytes()
        chunks.append(raw);doc['bufferViews'].append({'buffer':0,'byteLength':len(raw),'target':target})
        count=len(array)
        a={'bufferView':v,'componentType':comp,'count':count,'type':kind}
        if normalized:a['normalized']=True
        if bounds:a.update(min=array.min(0).tolist(),max=array.max(0).tolist())
        doc['accessors'].append(a);return len(doc['accessors'])-1
    p=accessor(local,'VEC3',5126,34962,bounds=True)
    c=accessor(colors,'VEC4',5121,34962,normalized=True)
    el=accessor(ix.ravel().astype('<u2'),'SCALAR',5123,34963)
    node_name=door['flatNodeName']
    mesh=len(doc['meshes']);index=len(doc['nodes'])
    doc['meshes'].append({'name':node_name,'primitives':[{'attributes':{'POSITION':p,'COLOR_0':c},'indices':el,'material':0}]})
    doc['nodes'].append({'name':node_name,'mesh':mesh,'translation':(basis.T@hinge).tolist(),'extras':{'sourceDoorId':door['id']}})
    doc['scenes'][doc.get('scene',0)]['nodes'].append(index)
    return index


def sealed_leaves(folder, doors):
    """Read the original baked leaf and its colours from a verified same-build export."""
    file = folder/'render/map.gltf'
    doc = read(file)
    bindings = validate_leaves(doc, doors, str(file))
    binary = (file.parent / doc['buffers'][0]['uri']).read_bytes()
    roots = set(doc['scenes'][doc.get('scene',0)]['nodes'])
    leaves = {}
    for door in doors:
        key = door['id']
        index = bindings[key]
        proof = doc['extras']['movingDoors'][key]
        if proof['index'] != index or proof['sourceNodeIndex'] != door['sourceNodeIndex']:
            raise ValueError('Source node provenance mismatch: '+key)
        if index not in roots:
            raise ValueError('Expected a baked, world-space leaf: '+key)
        matrix = info['source']['local_matrix'](doc['nodes'][index])
        hinge = np.array([door['hinge'][axis] for axis in 'xyz'])
        if not np.allclose(matrix[:3,3], basis.T@hinge, atol=1e-5, rtol=0):
            raise ValueError('Source hinge mismatch: '+key)
        mesh = doc['meshes'][doc['nodes'][index]['mesh']]
        triangles, colors = [], []
        for primitive in mesh['primitives']:
            pos = primitive['attributes']['POSITION']
            color = primitive['attributes']['COLOR_0']
            if (doc['accessors'][pos]['componentType'] != 5126 or doc['accessors'][color]['componentType'] != 5121
                    or primitive.get('mode',4) != 4):
                raise ValueError('Unexpected source leaf vertex format: '+key)
            xyz = view(doc,binary,pos) @ matrix[:3,:3].T + matrix[:3,3]
            indices = view(doc,binary,primitive['indices']).reshape(-1,3)
            triangles.append(xyz[indices]); colors.append(view(doc,binary,color)[indices,:3])
        geo, rgb = np.concatenate(triangles), np.concatenate(colors)
        if len(geo) != proof['sourceTriangles']:
            raise ValueError('Source leaf triangle count changed: '+key)
        leaves[key] = (geo, rgb)
    return leaves


def patch(folder,doors,leaves):
    file=folder/'render/map.gltf';doc=read(file)
    if 'movingDoors' in doc.get('extras',{}):raise ValueError('Already processed '+str(folder))
    binary=(file.parent/'map.bin').read_bytes()
    chunks=[binary[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']] for v in doc['bufferViews']]
    pending={};meta={}
    for d in doors:
        geo,rgb=leaves[d['id']]
        points=geo.reshape(-1,3)
        tree=BVHTree.FromPolygons(points.tolist(),np.arange(len(points)).reshape(-1,3).tolist(),all_triangles=True)
        pending[d['id']]={'door':d,'geo':geo,'rgb':rgb,'tree':tree}
        meta[d['id']]={'removed':{},'sourceTriangles':len(geo),'sourceNodeIndex':d['sourceNodeIndex']}
    counts=doc.get('extras',{}).get('surfaceTriangles',{})
    for _,node,matrix in surface['world_nodes'](doc):
        # Reviewed exports already omitted these exact Source entity nodes.
        if 'mesh' not in node or doc.get('extras',{}).get('reviewedSource'):continue
        for prim in doc['meshes'][node['mesh']]['primitives']:
            if prim.get('mode',4)!=4:continue
            pid=prim['attributes']['POSITION'];pos=view(doc,binary,pid).astype('f8')
            if doc['accessors'][pid].get('normalized'):pos/=65535
            pos=pos@matrix[:3,:3].T+matrix[:3,3]
            ia=doc['accessors'][prim['indices']]
            ix=view(doc,binary,prim['indices']).reshape(-1,3)
            colors=view(doc,binary,prim['attributes']['COLOR_0'])
            tri=pos[ix];keep=np.ones(len(ix),bool)
            for name,val in pending.items():
                remove=find_faces(tri,val['geo'],val['tree'])
                if not remove:continue
                if not np.all(keep[remove]):raise ValueError('Door assignments overlap')
                keep[remove]=False
                meta[name]['removed'][node['name']]=remove
                for tag,n in Counter(colors[ix[remove,0],3]).items():
                    if str(tag) in counts:counts[str(tag)]-=int(n)
            if not np.all(keep):
                ix=ix[keep].ravel()
                if not len(ix):raise ValueError('A tile contains only door faces')
                ia['count']=len(ix);chunks[ia['bufferView']]=ix.tobytes()
                if 'min' in ia:ia['min']=[int(ix.min())]
                if 'max' in ia:ia['max']=[int(ix.max())]
    for name,val in pending.items():
        d=val['door'];hinge=np.array([d['hinge'][s] for s in 'xyz'])
        meta[name]['index']=append_leaf(doc,chunks,d,val['geo'],val['rgb'],hinge)
        tag=str({'metal':2,'wood':3,'plastic':255}[d['material']]);counts[tag]=counts.get(tag,0)+len(val['geo'])
        print(name,'node',meta[name]['index'],'replaced',sum(map(len,meta[name]['removed'].values())),'actual',len(val['geo']),flush=True)
    delta=sum(v['sourceTriangles']-sum(map(len,v['removed'].values())) for v in meta.values())
    doc.setdefault('extras',{})['movingDoors']=meta
    doc['extras']['outputTriangles']=doc['extras'].get('outputTriangles',0)+delta
    validate_leaves(doc, doors, str(file))
    surface['write_model'](file,doc,chunks)
    return meta


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('pool',type=Path)
    p.add_argument('library',type=Path,nargs='?')
    p.add_argument('extra',type=Path,nargs='?')
    p.add_argument('portable_leaf',type=Path,nargs='?')
    p.add_argument('proof',type=Path)
    p.add_argument('--from-sealed',type=Path,help='Restore leaves baked from the identical Source map revision')
    args=p.parse_args(sys.argv[sys.argv.index('--')+1:])
    raw_args = (args.library, args.extra, args.portable_leaf)
    if (args.from_sealed and any(raw_args)) or (not args.from_sealed and not all(raw_args)):
        p.error('Supply library, extra and portable_leaf, or --from-sealed with a donor pool')
    result={}
    for item in read(args.pool/'catalog.json')['maps']:
        id=item['id'];folder=args.pool/id
        if args.from_sealed:
            meta = read(folder/'compiled/map.json')
            doors = definitions_for(meta)
            if doors:
                donor = args.from_sealed/id
                if read(donor/'compiled/map.json')['sourceSha256'] != meta['sourceSha256']:
                    raise ValueError('Donor belongs to another Source build: '+id)
                result[id] = patch(folder, doors, sealed_leaves(donor, doors))
            continue
        raw=next((args.library/id).glob('*/compiled/map.json'),None)
        raw=raw.parents[1] if raw else args.extra/id
        signature,doors,info_proof=info['extract'](raw,args.portable_leaf)
        if signature!=read(folder/'compiled/map.json')['sourceSha256']:raise ValueError('Wrong original VPK: '+id)
        if doors:
            leaves={d['id']:source_leaf(raw,proof,args.portable_leaf) for d,proof in zip(doors,info_proof)}
            result[id]=patch(folder,doors,leaves)
    args.proof.write_text(json.dumps(result,indent=2),'utf8')


if __name__=='__main__':main()

