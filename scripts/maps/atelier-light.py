"""Static lighting from the actual playable low-poly mesh. Run inside Blender.
The projected depth field and contact probes are data, never visible geometry.
"""
import json
from hashlib import sha256
import sys
from pathlib import Path
from time import monotonic

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parent))
from site_marking_source import attribute,world_coords

SUN = dict(dust2=(-.56,.38), mirage=(.47,-.53), inferno=(-.52,-.45),
           nuke=(.45,.36), cache=(-.48,.58), train=(.56,-.32),
           vertigo=(-.67,.39), ancient=(.37,.45), anubis=(-.51,-.44))
RES = 1024

def read(p):
    return json.loads(p.read_bytes())

def static_geometry(path):
    doc = read(path/'map.gltf')
    buf = np.memmap(path/'map.bin',mode='r',dtype=np.uint8)
    vertices,faces = [],[]
    count = 0
    for i in doc['scenes'][doc.get('scene',0)]['nodes']:
        node=doc['nodes'][i]
        if node.get('children') or 'rotation' in node or 'matrix' in node:
            raise ValueError('Expected a compiled flat scene')
        if 'mesh' not in node or node['name'].startswith(('door-','nuke-vent-','cache-vent-','fence_')):
            continue
        for prim in doc['meshes'][node['mesh']]['primitives']:
            mat=doc['materials'][prim['material']]
            if prim.get('mode',4)!=4 or mat.get('alphaMode','OPAQUE')!='OPAQUE' or mat.get('extras',{}).get('performanceFence'):
                continue
            attr=prim['attributes']
            ix=attribute(doc,buf,prim['indices']).reshape(-1,3)
            if 'COLOR_0' in attr:
                rgba=attribute(doc,buf,attr['COLOR_0'])
                if rgba.shape[1]==4:
                    tag=np.rint(255*rgba[:,3])
                    ix=ix[~np.any((tag[ix]>=251)&(tag[ix]<255),axis=1)]
            xyz=attribute(doc,buf,attr['POSITION'])*node.get('scale',[1]*3)+node.get('translation',[0]*3)
            positions=world_coords(xyz)
            vertices.append(positions)
            faces.append(ix.astype('i4')+count)
            count+=len(positions)
    return np.concatenate(vertices).astype('f4'),np.concatenate(faces)

def scene_bvh(path):
    points,tri=static_geometry(path)
    mesh=bpy.data.meshes.new('Static occluders')
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set('co',points.ravel())
    mesh.loops.add(tri.size)
    mesh.polygons.add(len(tri))
    mesh.loops.foreach_set('vertex_index',tri.ravel())
    mesh.polygons.foreach_set('loop_start',np.arange(0,tri.size,3,dtype='i4'))
    mesh.polygons.foreach_set('loop_total',np.full(len(tri),3,dtype='i4'))
    mesh.update()
    obj=bpy.data.objects.new(mesh.name,mesh)
    bpy.context.collection.objects.link(obj)
    tree=BVHTree.FromObject(obj,bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(obj,do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return tree,len(tri)

def key_depth(tree,mid,span,slope):
    # Project every sample to the plane at mid.y. Heights are signed millimetres.
    w = np.ceil(max(span[0],span[2]) + 18.)
    start = mid[1]+31.
    dx,dz=slope
    ray = Vector((-dx,-1.,-dz)).normalized()
    offset=(np.arange(RES)+.5-RES*.5)*(w/RES)
    xs=(mid[0]+offset+dx*31.).tolist()
    zs=(mid[2]+offset+dz*31.).tolist()
    heights=np.full((RES,RES),-32.768,dtype='f4')
    cast=tree.ray_cast
    for j,z in enumerate(zs):
        for i,x in enumerate(xs):
            loc=cast((x,start,z),ray,90.)[0]
            if loc: heights[j,i]=loc.y-mid[1]
    depth=np.clip(np.rint(heights*1000+32768),0,65535).astype('<u2')
    return depth,float(w)

def blockers(tree,low,cell,dims):
    # Three sweeps make narrow walls visible to the bake from either side.
    field=np.zeros(dims,dtype='f4')
    cast=tree.ray_cast
    for k in range(3):
        i,j=(k+1)%3,(k+2)%3
        ray=Vector((0,0,0));ray[k]=1.
        start=Vector(low)
        limit=low[k]+cell*dims[k]
        for u in range(dims[i]):
            start[i]=low[i]+(u+.5)*cell
            for v in range(dims[j]):
                start[j]=low[j]+(v+.5)*cell
                start[k]=low[k]
                for _ in range(100):
                    if start[k]>=limit: break
                    loc,normal,_,_=cast(start,ray,limit-start[k])
                    if loc is None: break
                    start[k]=loc[k]+.055
                    if abs(normal[k])<.52: continue
                    h=(loc[k]-low[k])/cell-.5
                    a=int(np.floor(h))
                    for l,t in ((a,1.-(h-a)),(a+1,h-a)):
                        if 0<=l<dims[k]:
                            key=((l,u,v),(v,l,u),(u,v,l))[k]
                            field[key]=max(field[key],t)
    return field

def bake(folder,out,geometry):
    begin=monotonic()
    meta=read(folder/'compiled/map.json')
    slope=SUN[meta['id'][3:]]
    nav=read(folder/'compiled/nav.json')
    pts=np.array([[n['x'],n['y'],n['z']] for n in nav])
    low=np.floor(pts.min(0))-[6,3,6]
    high=np.ceil(pts.max(0))+[6,9,6]
    mid=(low+high)*.5
    span=high-low
    cell=max(.38,np.cbrt(span.prod()/2240000),np.max(span)/252)
    dims=np.ceil(span/cell).astype(int)
    render=geometry/folder.name/'render'
    tree,total=scene_bvh(render)
    depth,width=key_depth(tree,mid,span,slope)
    volume=blockers(tree,low,cell,dims.tolist())
    np.savez(out/(folder.name+'.npz'),low=low,mid=mid,cell=cell,slope=slope,width=width,
             depth=depth,volume=volume,source=meta['sourceSha256'],
             mesh=sha256((render/'map.bin').read_bytes()).hexdigest(),
             scene=sha256((render/'map.gltf').read_bytes()).hexdigest())
    print(folder.name,total,'occluders',depth.shape,volume.shape,'grid',round(cell,3),'m',
          round(monotonic()-begin,1),'sec',flush=True)

if __name__=='__main__':
    root,geometry,dest,*maps=sys.argv[sys.argv.index('--')+1:]
    out=Path(dest)
    out.mkdir(exist_ok=True,parents=True)
    for name in maps or ['de_'+s for s in SUN]:
        bake(Path(root)/name,out,Path(geometry))
