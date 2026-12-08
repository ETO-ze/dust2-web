"""Transfer pre-existing Source material identities to sealed low-poly geometry in Blender.

blender -b --python scripts/maps/retag-source-surfaces.py -- BASE_MAPS OUT_MAPS LIBRARY
All axes, transforms and normal checks are in glTF scene coordinates. Only the
spare finish byte changes; vertices shared with another material are duplicated.
"""
import argparse
import hashlib
from collections import Counter, defaultdict
import json
import mmap
from pathlib import Path
import re
import shutil
import sys

import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

DTYPE = {5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4',5122:'<i2',5120:'i1'}
WIDTH = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
DISTANCE = .034
# Existing metal/wood/rock tags already use their respective finishes.
# Only source stone steps and kerbs whose original name lacks a stone keyword need transfer.
STONE = re.compile(r'^(hr_dust_(?:kasbah_)?stairs\d+_color|milsteps\d+|stairs\d+(?:_trim)?|'
                   r'(?:dust_|inferno_|italy_|ch2_)?curbs?_?\d+(?:_[a-z0-9_]+)?|'
                   r'hr_ancient_(?:blend_)?stair[_0-9][a-z0-9_-]*)\.vmat$')


def read(path):
    return json.loads(path.read_bytes())


def data_view(doc, data, idx):
    a = doc['accessors'][idx]
    view = doc['bufferViews'][a['bufferView']]
    dtype, width = np.dtype(DTYPE[a['componentType']]), WIDTH[a['type']]
    return np.ndarray((a['count'],width),dtype,data,
                      offset=view.get('byteOffset',0)+a.get('byteOffset',0),
                      strides=(view.get('byteStride',width*dtype.itemsize),dtype.itemsize))


def world_nodes(doc):
    def visit(index, parent):
        node=doc['nodes'][index]
        if 'matrix' in node:
            local=np.array(node['matrix']).reshape(4,4).T
        else:
            x,y,z,w = node.get('rotation',(0,0,0,1))
            local=np.array(Matrix.LocRotScale(Vector(node.get('translation',(0,0,0))),
                                              Quaternion((w,x,y,z)),Vector(node.get('scale',(1,1,1)))))
        world=parent@local
        yield index,node,world
        for child in node.get('children',[]):
            yield from visit(child,world)
    for root in doc['scenes'][doc.get('scene',0)]['nodes']:
        yield from visit(root,np.eye(4))


def source_surfaces(raw_file, selectors):
    src=read(raw_file)
    expected_hashes={s['sourceGltfSha256'] for s in selectors if 'sourceGltfSha256' in s}
    if expected_hashes and expected_hashes!={hashlib.sha256(raw_file.read_bytes()).hexdigest()}:
        raise ValueError('A location-specific selector belongs to a different source glTF')
    groups=defaultdict(list)
    restores={}
    selected=Counter()
    by_name=defaultdict(list)
    by_index=defaultdict(list)
    by_material=defaultdict(list)
    for selector in selectors:
        if 'node' in selector:by_name[selector['node']].append(selector)
        elif 'sourceNodeIndex' in selector:by_index[selector['sourceNodeIndex']].append(selector)
        elif 'material' in selector:by_material[selector['material'].lower()].append(selector)
        else:raise ValueError('Selection requires an exact node, index or material')
    with (raw_file.parent/src['buffers'][0]['uri']).open('rb') as srcfile:
        binary=mmap.mmap(srcfile.fileno(),0,access=mmap.ACCESS_READ)
        for index,node,matrix in world_nodes(src):
            if 'mesh' not in node:continue
            for p in src['meshes'][node['mesh']]['primitives']:
                if p.get('mode',4)!=4:continue
                material=src['materials'][p['material']] if 'material' in p else {}
                name=Path(material.get('extras',{}).get('vmat',{}).get('Name',material.get('name',''))).name.lower()
                targets=by_index.get(index,[])+by_name.get(node.get('name'),[])+by_material.get(name,[])
                targets=[t for t in targets if t.get('sourceNodeIndex',index)==index and
                         t.get('node',node.get('name'))==node.get('name') and t.get('material',name).lower()==name]
                tags={t['tag'] for t in targets}
                if len(tags)>1:raise ValueError('Ambiguous source selector '+str(targets))
                tag=next(iter(tags),1 if STONE.fullmatch(name) else None)
                if tag is None:continue
                pos=data_view(src,binary,p['attributes']['POSITION'])
                if src['accessors'][p['attributes']['POSITION']].get('normalized'):
                    raise ValueError('An unexpected quantized source needs explicit decoding')
                ix=data_view(src,binary,p['indices']).reshape(-1,3) if 'indices' in p else np.arange(len(pos)).reshape(-1,3)
                world=pos@matrix[:3,:3].T+matrix[:3,3]
                faces=world[ix]
                if targets and all('sourceBounds' in t for t in targets):
                    keep=np.zeros(len(faces),bool)
                    for t in targets:
                        lo,hi=np.array(t['sourceBounds'])
                        keep|=(faces.min(axis=1)>=lo).all(axis=1)&(faces.max(axis=1)<=hi).all(axis=1)
                    faces=faces[keep]
                if len(faces):
                    for selector in targets:
                        if 'restoreGeometry' not in selector:continue
                        if not selector.get('sourceGltfSha256') or not selector.get('sourceBounds'):
                            raise ValueError('Source reconstruction needs an exact build and envelope')
                        key=selector['restoreGeometry']
                        recipe=restores.setdefault(key,{'tag':tag,'bounds':selector['sourceBounds'],'parts':[]})
                        if recipe['tag']!=tag or recipe['bounds']!=selector['sourceBounds']:
                            raise ValueError('Conflicting reconstruction bounds')
                        recipe['parts'].append(faces.astype('f4'))
                    groups[tag].append(faces.astype('f4'))
                    selected[(tag,name)]+=len(faces)
        del binary
    trees={}
    for tag,arrays in groups.items():
        points=np.concatenate(arrays).reshape(-1,3)
        triangles=np.arange(len(points)).reshape(-1,3)
        tree=BVHTree.FromPolygons(points.tolist(),triangles.tolist(),all_triangles=True)
        trees[tag]=(tree,points.min(0)-DISTANCE,points.max(0)+DISTANCE)
    return trees,selected,restores


def classify(xyz, indices, original_tags, trees):
    triangles=xyz[indices]
    centers=triangles.mean(axis=1)
    target=original_tags.copy()
    for tag,(tree,low,high) in sorted(trees.items()):
        candidates=np.all((centers>=low)&(centers<=high),axis=1)
        # An optional ladder selection can supersede a generic metal/wood tag.
        if tag==1:candidates&=original_tags==255
        for i in np.flatnonzero(candidates):
            _,normal,_,distance=tree.find_nearest(centers[i],DISTANCE)
            if distance is None:continue
            verts=triangles[i]
            cross=np.cross(verts[1]-verts[0],verts[2]-verts[0])
            if abs(cross@normal)<.93*np.linalg.norm(cross):continue
            # A center sample alone could claim a neighbouring broad wall. Require
            # all corners and edge midpoints to agree with the same source selection.
            sites=np.concatenate((verts,(verts+np.roll(verts,1,axis=0))*.5))
            if all(tree.find_nearest(site,DISTANCE)[3] is not None for site in sites):
                target[i]=tag
    return target


def rewrite_faces(doc,pl,data,views,ix,rgba,tags,indices):
    pos_id,col_id=pl['attributes']['POSITION'],pl['attributes']['COLOR_0']
    keys,reverse=np.unique(ix.astype('i8').ravel()*256+np.repeat(tags,3),return_inverse=True)
    source=(keys//256).astype('i4')
    new_tag=(keys%256).astype('u1')
    first_orig,first_key=np.unique(source,return_index=True)
    preserve=np.full(len(rgba),-1,'i4')
    preserve[first_orig]=first_key
    same=np.flatnonzero(new_tag==rgba[source,3])
    preserve[source[same]]=same
    primary=preserve[source]==np.arange(len(keys))
    key_vertex=np.empty(len(keys),'i4')
    key_vertex[primary]=source[primary]
    extras=source[~primary]
    key_vertex[~primary]=len(rgba)+np.arange(len(extras))
    new_ix=key_vertex[reverse].ravel()
    for aid in (pos_id,col_id):
        a=doc['accessors'][aid];vi=a['bufferView'];v=doc['bufferViews'][vi]
        stride=v.get('byteStride',np.dtype(DTYPE[a['componentType']]).itemsize*WIDTH[a['type']])
        start=v.get('byteOffset',0)
        if a.get('byteOffset',0) or v['byteLength']!=len(rgba)*stride:
            raise ValueError('Packed review model has an unexpected shared attribute layout')
        raw=np.ndarray((len(rgba),stride),'u1',data,offset=start)
        out=np.concatenate((raw,raw[extras]))
        if aid==col_id:out[key_vertex,3]=new_tag
        a['count']=len(out)
        views[vi]=out.tobytes()
    ia=doc['accessors'][pl['indices']]
    size=5125 if ia['componentType']==5125 or int(new_ix.max())>65535 else 5123
    ia['componentType']=size
    if 'max' in ia:ia['max']=[int(new_ix.max())]
    views[ia['bufferView']]=new_ix.astype(DTYPE[size]).tobytes()
    # Although vertices can be duplicated at a material boundary, every output
    # triangle still references the exact same positions/RGBs in the same order.
    old_lookup=np.concatenate((np.arange(len(rgba)),extras))
    assert np.array_equal(old_lookup[new_ix].reshape(-1,3),indices)
    return len(extras)


def restore_feature(file,name,recipe):
    """Restore original triangles of a ladder reduced into two posts and slivers.
    The source envelope is authenticated and verified free of other compact meshes.
    Keep all boundaries, references and draw batches by extending the original tile.
    """
    doc=read(file)
    data=(file.parent/'map.bin').read_bytes()
    views=[data[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']] for v in doc['bufferViews']]
    source=np.concatenate(recipe['parts']);lo,hi=np.array(recipe['bounds'])
    tag=recipe['tag'];replaced=[]
    feature=doc['extras'].setdefault('restoredSourceFeatures',{})
    for _,node,matrix in world_nodes(doc):
        if not node.get('name','').startswith('tile_'):continue
        pl=doc['meshes'][node['mesh']]['primitives'][0]
        pid,cid,iid=pl['attributes']['POSITION'],pl['attributes']['COLOR_0'],pl['indices']
        pos=data_view(doc,data,pid)
        if not doc['accessors'][pid].get('normalized'):continue
        points=(pos.astype('f8')/65535)@matrix[:3,:3].T+matrix[:3,3]
        if np.any(points.max(0)<lo) or np.any(points.min(0)>hi):continue
        ix=data_view(doc,data,iid).reshape(-1,3)
        tri=points[ix];colors=data_view(doc,data,cid)
        inside=(tri.min(1)>=lo).all(1)&(tri.max(1)<=hi).all(1)
        # Only metal triangles entirely enclosed by the original ladder volume.
        inside&=np.isin(colors[ix[:,0],3],[2,tag])
        if not np.any(inside):continue
        if replaced:raise ValueError('Restoration unexpectedly crosses multiple map tiles')
        source_local=(source-matrix[:3,3])@np.linalg.inv(matrix[:3,:3]).T
        if np.any(source_local<0) or np.any(source_local>1):
            raise ValueError('Ladder exceeded its original tile quantization domain')
        original_count=len(pos)
        quantized=np.rint(source_local*65535).astype('<u2')
        unique,reverse=np.unique(quantized.reshape(-1,3),axis=0,return_inverse=True)
        original_ix=ix[~inside]
        new_ix=np.concatenate((original_ix,reverse.reshape(-1,3)+original_count))
        median=np.median(colors[ix[inside].ravel(),:3],axis=0).round().astype('u1')
        for aid in (pid,cid):
            a=doc['accessors'][aid];vi=a['bufferView'];v=doc['bufferViews'][vi]
            stride=v.get('byteStride',np.dtype(DTYPE[a['componentType']]).itemsize*WIDTH[a['type']])
            if a.get('byteOffset',0) or v['byteLength']!=original_count*stride:
                raise ValueError('Unexpected source tile layout')
            append=np.zeros((len(unique),stride),'u1')
            if aid==pid:
                append[:,:6]=unique.view('u1').reshape(-1,6)
                if 'min' in a:a['min']=np.minimum(a['min'],unique.min(0)).tolist()
                if 'max' in a:a['max']=np.maximum(a['max'],unique.max(0)).tolist()
            else:
                append[:,:3]=median;append[:,3]=tag
            views[vi]=views[vi]+append.tobytes()
            a['count']+=len(unique)
        ia=doc['accessors'][iid]
        size=5125 if ia['componentType']==5125 or int(new_ix.max())>65535 else 5123
        ia['componentType']=size;ia['count']=int(new_ix.size)
        if 'max' in ia:ia['max']=[int(new_ix.max())]
        views[ia['bufferView']]=new_ix.astype(DTYPE[size]).tobytes()
        removed=np.flatnonzero(inside)
        for old,cnt in zip(*np.unique(colors[ix[inside,0],3],return_counts=True)):
            doc['extras']['surfaceTriangles'][str(old)]-=int(cnt)
        doc['extras']['surfaceTriangles'][str(tag)]=doc['extras']['surfaceTriangles'].get(str(tag),0)+len(source)
        doc['extras']['outputTriangles']+=len(source)-len(removed)
        restored=(quantized.astype('f8')/65535)@matrix[:3,:3].T+matrix[:3,3]
        max_error=float(np.linalg.norm(source-restored,axis=-1).max())
        if max_error>.002:raise ValueError('Restored ladder failed spatial tolerance')
        feature[name]={'tile':node['name'],'removedFaces':removed.tolist(),'sourceTriangles':len(source),
                       'tag':tag,'maxVertexErrorMm':round(max_error*1000,4)}
        replaced.append(node['name'])
    if not replaced:raise ValueError('Original ladder tile not found: '+name)
    write_model(file,doc,views)


def write_model(file,doc,views):
    binary=bytearray()
    for view,chunk in zip(doc['bufferViews'],views):
        binary.extend(bytes((-len(binary))%4))
        view['byteOffset']=len(binary);view['byteLength']=len(chunk)
        binary.extend(chunk)
    binary.extend(bytes((-len(binary))%4))
    doc['buffers'][0]['byteLength']=len(binary)
    (file.parent/'map.bin').write_bytes(binary)
    file.write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':')),'utf8')


def patch(folder,source_file,selectors):
    file=folder/'render/map.gltf'
    doc=read(file)
    if doc.get('extras',{}).get('originalFinishTransfer'):raise ValueError('Run from a clean base map')
    data=(file.parent/'map.bin').read_bytes()
    views=[data[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']] for v in doc['bufferViews']]
    trees,source_items,restores=source_surfaces(source_file,selectors)
    counts,totals=Counter(),Counter()
    copies=0
    for _,n,matrix in world_nodes(doc):
        if 'mesh' not in n:continue
        for pl in doc['meshes'][n['mesh']]['primitives']:
            if pl.get('mode',4)!=4:continue
            p,c=pl['attributes']['POSITION'],pl['attributes']['COLOR_0']
            ix=data_view(doc,data,pl['indices']).reshape(-1,3)
            rgba=data_view(doc,data,c)
            old=rgba[ix,3]
            assert np.all(old==old[:,:1]),'Mixed surface IDs on input'
            tags=old[:,0]
            material=doc['materials'][pl.get('material',0)]
            if trees and material.get('extras',{}).get('surfaceMaterialVersion')==1:
                xyz=data_view(doc,data,p).astype('f8')
                if doc['accessors'][p].get('normalized'):
                    xyz/=np.iinfo(np.dtype(DTYPE[doc['accessors'][p]['componentType']])).max
                xyz=xyz@matrix[:3,:3].T+matrix[:3,3]
                updated=classify(xyz,ix,tags,trees)
                changed=updated!=tags
                if np.any(changed):
                    for t,count in zip(*np.unique(updated[changed],return_counts=True)):
                        counts[int(t)]+=int(count)
                    copies+=rewrite_faces(doc,pl,data,views,ix,rgba,updated,ix)
                tags=updated
            for t,count in zip(*np.unique(tags,return_counts=True)):
                totals[int(t)]+=int(count)
    if counts:
        doc['extras']['surfaceTriangles']={str(tag):n for tag,n in sorted(totals.items())}
        doc['extras']['originalFinishTransfer']={str(tag):n for tag,n in sorted(counts.items())}
        write_model(file,doc,views)
    for name,recipe in restores.items():restore_feature(file,name,recipe)
    return {'faces':dict(counts),'boundaryCopies':copies,'sourceMaterials':{str(k):v for k,v in source_items.items()}}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('base',type=Path)
    p.add_argument('out',type=Path)
    p.add_argument('library',type=Path)
    p.add_argument('--extra-source',type=Path, default=Path('artifacts/performance-maps/source-extra'))
    p.add_argument('--selectors',type=Path)
    p.add_argument('--report',type=Path)
    p.add_argument('--maps',nargs='+')
    args=p.parse_args(sys.argv[sys.argv.index('--')+1:])
    if args.base.resolve()==args.out.resolve():raise ValueError('A separate destination is required')
    selectors=read(args.selectors) if args.selectors else {}
    report={}
    for m in read(args.base/'catalog.json')['maps']:
        name=m['id']
        if args.maps and name not in args.maps:continue
        source=next((args.library/name).glob('*/raw/map.gltf'),None)
        if source is None:source=args.extra_source/name/'key-colors/map.gltf'
        folder=args.out/name
        if not folder.is_dir():shutil.copytree(args.base/name,folder)
        else:
            # Reruns start from the two immutable render source files. All gameplay
            # data, navigation audits and optional files stay in the separate package.
            for f in ('map.bin','map.gltf'):
                shutil.copyfile(args.base/name/'render'/f,folder/'render'/f)
        report[name]=patch(folder,source,selectors.get(name,[]))
        print('TRANSFER',name,report[name]['faces'],'duplicates',report[name]['boundaryCopies'],flush=True)
    for f in ('exports.json',):
        if (args.base/f).is_file():shutil.copyfile(args.base/f,args.out/f)
    if not (args.out/'radars').exists():shutil.copytree(args.base/'radars',args.out/'radars')
    if args.report:args.report.write_text(json.dumps(report,indent=2),'utf8')


if __name__=='__main__':
    main()
