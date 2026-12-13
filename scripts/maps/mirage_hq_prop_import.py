"""Stage reviewed, simplified pieces from the project's quality render pack."""
from collections import defaultdict
from hashlib import file_digest, sha256
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image


def _texture_pixels(source, limit):
    with Image.open(source) as image:
        alpha = 'A' in image.getbands() or 'transparency' in image.info
        image = image.convert('RGBA' if alpha else 'RGB')
        image.thumbnail((limit,limit),Image.Resampling.LANCZOS)
        size=image.size
        packed=io.BytesIO()
        image.save(packed,format='WEBP',quality=92,method=6)
    return packed.getvalue(),size


def _add_stream(model, blob, values, type_name, component, target, *, normalized=False, bounds=False):
    values=np.ascontiguousarray(values)
    blob.extend(b'\0'*(-len(blob)%4))
    index=len(model['bufferViews'])
    model['bufferViews'].append({'buffer':0,'byteOffset':len(blob),'byteLength':values.nbytes,'target':target})
    blob.extend(values.tobytes())
    accessor={'bufferView':index,'componentType':component,'count':len(values),'type':type_name}
    if normalized:
        accessor['normalized']=True
    if bounds:
        accessor.update(min=values.min(axis=0).tolist(),max=values.max(axis=0).tolist())
    index=len(model['accessors'])
    model['accessors'].append(accessor)
    return index


def _load_parts(manifest):
    folder=manifest.parent
    for row in json.loads(manifest.read_bytes()):
        geometry=(folder/row['geometry']).resolve()
        if not geometry.is_relative_to(folder.resolve()):
            raise ValueError(f'Mesh file is outside its reviewed source subset: {geometry}')
        with np.load(geometry,allow_pickle=False) as packet:
            pos=np.asarray(packet['pos'],dtype='<f4')
            uv=np.asarray(packet['uv'],dtype='<f4')
            indices=np.asarray(packet['indices'],dtype='i8').reshape(-1,3)
            normal=np.asarray(packet['normal'],dtype='<f4') if 'normal' in packet else None
            colors=np.asarray(packet['color'],dtype='<f4') if 'color' in packet else np.ones((len(pos),4),dtype='<f4')
        if pos.shape!=(len(pos),3) or uv.shape!=(len(pos),2) or colors.shape!=(len(pos),4):
            raise ValueError(f'Invalid vertex attributes: {geometry}')
        if normal is not None and normal.shape!=pos.shape:
            raise ValueError(f'Invalid vertex normals: {geometry}')
        if not len(pos) or not len(indices) or indices.min()<0 or indices.max()>=len(pos):
            raise ValueError(f'Invalid or empty mesh: {geometry}')
        for value in (pos,uv,colors,normal):
            if value is not None and not np.isfinite(value).all():
                raise ValueError(f'Non-finite mesh data: {geometry}')
        if (colors<0).any() or (colors>1).any():
            raise ValueError(f'Expected normalized vertex colours: {geometry}')
        if row.get('alphaMode','OPAQUE')=='OPAQUE' and (colors[:,3]<.999).any():
            raise ValueError(f'Expected opaque vertex colours: {geometry}')
        # Game-space X/Y/Z was exposed for review. The scene loader rotates
        # the entire map by +90 degrees about Y, so undo that for the glTF.
        pos=pos[:,[2,1,0]]*np.array((-1,1,1),dtype='<f4')
        if normal is not None:
            normal=normal[:,[2,1,0]]*np.array((-1,1,1),dtype='<f4')
        yield row,pos,normal,uv,indices,np.rint(colors*255).astype('u1')


def import_reviewed_props(model, data, render, manifests, quality_root, quality_hashes):
    data=bytearray(data)
    image_ids={image['uri']:i for i,image in enumerate(model.get('images',[]))}
    image_sizes={}
    texture_sources={}
    texture_files={}
    materials={}
    batches=defaultdict(list)
    report={}
    scene=model['scenes'][model.get('scene',0)]
    for manifest in manifests:
        for row,pos,normal,uv,indices,rgba in _load_parts(manifest):
            source=Path(row['base']).resolve() if row.get('base') else None
            if source and not source.is_relative_to(quality_root):
                raise ValueError(f'Prop texture is outside the reviewed quality pack: {source}')
            wrap=(row.get('wrapS',10497),row.get('wrapT',10497))
            factor=tuple(row.get('factor') or (1,1,1,1))
            double=bool(row.get('doubleSided',False))
            mode=row.get('alphaMode','OPAQUE')
            cutoff=row.get('alphaCutoff',.5)
            overlay=bool(row.get('overlay',False) or row.get('decal',False))
            if mode not in ('OPAQUE','MASK','BLEND'):
                raise ValueError(f'Unknown prop texture mode: {mode}')
            key=(source,wrap,factor,double,mode,cutoff,overlay)
            if source and source not in texture_sources:
                source_path = 'raw/' + source.relative_to(quality_root).as_posix()
                with source.open('rb') as original:
                    if file_digest(original, 'sha256').hexdigest() != quality_hashes.get(source_path):
                        raise ValueError(f'Texture does not match the quality-pack manifest: {source_path}')
                # Albedo is shared among every A/B instance of the same
                # original material. A mip transition retains detail at range.
                # The shared pallet sheet also carries the narrow woven
                # straps and buckles seen close up on both sites.
                limit=1024 if source.name.startswith('ammo_pallet01_color') else 512
                pixels,dimensions=_texture_pixels(source,limit)
                filename='prop-'+sha256(pixels).hexdigest()[:16]+'.webp'
                destination=render/filename
                if not destination.exists():
                    destination.write_bytes(pixels)
                image_sizes[filename]=dimensions
                texture_files[str(source)]=filename
                if filename not in image_ids:
                    image_ids[filename]=len(model.setdefault('images',[]))
                    model['images'].append({'uri':filename})
                texture_sources[source]=image_ids[filename]
            if key not in materials:
                name=row['material']+(' decal' if overlay else '')
                material={'name':name,'doubleSided':double,'alphaMode':mode,'pbrMetallicRoughness':{
                    'baseColorFactor':factor,'metallicFactor':0,'roughnessFactor':1}}
                if mode=='MASK':
                    material['alphaCutoff']=cutoff
                if source:
                    sampler=len(model.setdefault('samplers',[]))
                    model['samplers'].append({'wrapS':wrap[0],'wrapT':wrap[1],
                        'minFilter':9987,'magFilter':9729})
                    texture=len(model.setdefault('textures',[]))
                    model['textures'].append({'source':texture_sources[source],'sampler':sampler})
                    material['pbrMetallicRoughness']['baseColorTexture']={'index':texture}
                    material['extras']={'sourcePropAlbedo':True}
                materials[key]=len(model['materials'])
                model['materials'].append(material)
            layer=(manifest.parent.name,materials[key],normal is not None)
            batches[layer].append((pos,normal,uv,indices,rgba))
            summary=report.setdefault(row['kit'],{'qualityTriangles':0,'stagedTriangles':0})
            summary['stagedTriangles']+=len(indices)
            summary['qualityTriangles']+=row['sourceTriangles']

    by_site=defaultdict(list)
    for (site,material,smooth),parts in batches.items():
        pos=np.concatenate([p[0] for p in parts])
        uv=np.concatenate([p[2] for p in parts])
        rgba=np.concatenate([p[4] for p in parts])
        offsets=np.cumsum([0]+[len(p[0]) for p in parts[:-1]])
        indices=np.concatenate([p[3]+offset for p,offset in zip(parts,offsets,strict=True)]).ravel()
        narrow=len(pos)<=65536
        attributes={
            'POSITION':_add_stream(model,data,pos,'VEC3',5126,34962,bounds=True),
            'TEXCOORD_0':_add_stream(model,data,uv,'VEC2',5126,34962),
        }
        textured = model['materials'][material].get('extras', {}).get('sourcePropAlbedo') is True
        if not textured or np.any(rgba!=255):
            attributes['COLOR_0']=_add_stream(model,data,rgba,'VEC4',5121,34962,normalized=True)
        if smooth:
            normals=np.concatenate([p[1] for p in parts])
            attributes['NORMAL']=_add_stream(model,data,normals,'VEC3',5126,34962)
        by_site[site].append({'attributes':attributes,'material':material,
            'indices':_add_stream(model,data,indices.astype('<u2' if narrow else '<u4'),
                                  'SCALAR',5123 if narrow else 5125,34963)})
    for site,primitives in by_site.items():
        mesh=len(model['meshes'])
        model['meshes'].append({'name':f'Quality-source {site.upper()} storage','primitives':primitives})
        scene['nodes'].append(len(model['nodes']))
        model['nodes'].append({'name':f'mirage-hq-{site}-storage','mesh':mesh})
    model['buffers'][0]['byteLength']=len(data)
    return data, {'props': report,'drawBatchesAdded':len(batches),'uniqueBoundTextures':len(image_sizes),
                  'textureDimensions':image_sizes,'textureTransfers':texture_files}
