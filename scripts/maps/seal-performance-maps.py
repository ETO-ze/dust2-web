"""Validate and seal a built performance map pool, with compressed HTTP variants."""
import argparse
import gzip
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
from door_visuals import definitions_for, validate_leaves

def read(path):
    return json.loads(path.read_bytes())

def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def write(path,value):
    tmp=path.with_name(path.name+'.part')
    tmp.write_text(json.dumps(value,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    tmp.replace(path)

def validate_model(model, file):
    """Validate all streamed triangle batches, including the quantized post-lighting format."""
    data=memoryview(file.read_bytes())
    assert len(data)==model['buffers'][0]['byteLength']
    for view in model['bufferViews']:
        assert view.get('buffer',0)==0
        assert 0<=view.get('byteOffset',0)<=len(data)-view['byteLength']
    for mesh in model['meshes']:
        for p in mesh['primitives']:
            if p.get('mode',4)!=4:continue
            attributes=p['attributes']
            pos=model['accessors'][attributes['POSITION']]
            if 'COLOR_0' in attributes:
                assert model['accessors'][attributes['COLOR_0']]['count']==pos['count']
            else:
                material=model['materials'][p['material']]
                assert material.get('extras',{}).get('sourcePropAlbedo') is True
                assert material.get('pbrMetallicRoughness',{}).get('baseColorTexture')
                assert model['accessors'][attributes['TEXCOORD_0']]['count']==pos['count']
            ix=model['accessors'][p['indices']]
            assert ix['count']>0 and ix['count']%3==0
            v=model['bufferViews'][ix['bufferView']]
            width,fmt={5123:(2,'H'),5125:(4,'I')}[ix['componentType']]
            start=v.get('byteOffset',0)+ix.get('byteOffset',0)
            length=width*ix['count']
            assert ix.get('byteOffset',0)+length<=v['byteLength'] and not v.get('byteStride')
            assert max(data[start:start+length].cast(fmt))<pos['count']

def main():
    p=argparse.ArgumentParser()
    p.add_argument('root',type=pathlib.Path)
    p.add_argument('--map',action='append',dest='selected',help='Re-seal selected maps in a previously sealed pool')
    args=p.parse_args()
    root=args.root
    maps=[]
    keys=('dust2','mirage','inferno','nuke','ancient','anubis','cache','train','vertigo')
    if args.selected:
        previous = {item['id']:item for item in read(root/'catalog.json')['maps']}
        if set(previous) != {'de_'+key for key in keys} or not set(args.selected) <= previous.keys():
            p.error('A complete existing map catalog and valid map IDs are required')
    for key in keys:
        if args.selected and 'de_'+key not in args.selected:
            maps.append(previous['de_'+key])
            continue
        folder=root/('de_'+key)
        cp=folder/'compiled'
        mapdata=read(cp/'map.json')
        policy=read(folder/'entity-collision-policy.json')
        audit=read(folder/'navigation-audit.json')
        model=read(folder/'render/map.gltf')
        validate_leaves(model, definitions_for(mapdata), mapdata['id'])
        if mapdata['id']=='de_cache':
            registry=(pathlib.Path(__file__).resolve().parents[2]/'shared/cache-grilles-data.js').read_text(encoding='utf8')
            definition=json.JSONDecoder().raw_decode(registry.split('export const CACHE_GRILLES = ',1)[1])[0]
            if definition['sourceSha256']!=mapdata['sourceSha256']:
                raise ValueError('Review Cache vent covers for the new Source revision')
            covers=[{'id':o['id'],'flatNodeName':o['id']} for o in definition['objects']]
            mapped=validate_leaves(model,covers,'Cache vent covers')
            manifest=folder/'flat-breakables.json'
            if not manifest.is_file() or any(read(manifest)['nodesById'].get(k)!=idx for k,idx in mapped.items()):
                raise ValueError('Bake and register both Cache vent covers before sealing the map')
        images = [image['uri'] for image in model.get('images', [])]
        referenced = set()
        for material in model['materials']:
            texture = material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
            if texture:
                assert material.get('extras', {}).get('sourcePropAlbedo') is True
                referenced.add(model['textures'][texture['index']]['source'])
        assert referenced == set(range(len(images))) and len(set(images)) == len(images)
        for image in images:
            assert re.fullmatch(r'prop-[0-9a-f]{16}\.webp', image)
            assert sha(folder/'render'/image).startswith(image[5:-5])
        validate_model(model,folder/'render/map.bin')
        assert all(r['passed'] for r in audit['routes']) and len(audit['routes'])==4
        for keyhash,f in [('sourceSha256',None),('physicsSha256','physics.f32'),('maskSha256','physics-mask.u8')]:
            expected=sha(cp/f) if f else mapdata[keyhash]
            assert audit[keyhash]==policy[keyhash]==expected
        assert audit['navigationSha256']==sha(cp/'nav.json') and audit['policySha256']==sha(folder/'entity-collision-policy.json')
        assert policy['groupsSha256']==sha(cp/'physics-groups.json')
        files=[{'path':f,'sha256':sha(folder/'render'/f),'bytes':(folder/'render'/f).stat().st_size} for f in ('map.gltf','map.bin',*images)]
        write(folder/'render-manifest.json',{'schemaVersion':1,'id':mapdata['id'],'sourceSha256':mapdata['sourceSha256'],'files':files})
        if (folder/'flat-breakables.json').is_file():
            vis=read(folder/'flat-breakables.json')
            for name,index in vis['nodesById'].items(): assert model['nodes'][index]['name']==name
            vis['renderSha256']=files[0]['sha256'];write(folder/'flat-breakables.json',vis)
        paths=[*cp.glob('*'),folder/'entity-collision-policy.json',folder/'render/map.bin',folder/'render/map.gltf']
        size=compressed=sum(f['bytes'] for f in files[2:])
        for file in paths:
            if file.suffix in ('.gz','.br','.part') or not file.is_file():continue
            size+=file.stat().st_size
            zipped=file.with_name(file.name+'.gz'); tmp=zipped.with_name(zipped.name+'.part')
            with tmp.open('wb') as out,file.open('rb') as src,gzip.GzipFile(fileobj=out,filename='',mode='wb',compresslevel=3,mtime=0) as z:shutil.copyfileobj(src,z)
            tmp.replace(zipped);compressed+=zipped.stat().st_size
        brotli_bytes=None
        if model.get('extras',{}).get('reviewedSource'):
            inputs=[str(f) for f in paths if f.is_file() and f.suffix not in ('.gz','.br','.part')]
            report=subprocess.check_output(['node',str(pathlib.Path(__file__).with_name('precompress-reviewed-map.mjs')),*inputs],text=True)
            brotli_bytes=int(report)+sum(f['bytes'] for f in files[2:])
        item={k:mapdata[k] for k in ('id','name','nameZh')}
        extras=model.get('extras',{})
        triangle_count=sum((model['accessors'][primitive['indices']]['count']//3)
                           if 'indices' in primitive else model['accessors'][primitive['attributes']['POSITION']]['count']//3
                           for mesh in model['meshes'] for primitive in mesh['primitives'] if primitive.get('mode',4)==4)
        item['gameplayHashes'] = {
            'map.json':sha(cp/'map.json'), 'nav.json':audit['navigationSha256'],
            'physics.f32':audit['physicsSha256'], 'physics-mask.u8':audit['maskSha256'],
            'physics-groups.json':sha(cp/'physics-groups.json'), 'entity-collision-policy.json':audit['policySha256']
        }
        item.update(source=extras.get('source', 'awpy-visibility' if key in ('train','vertigo') else 'cs2-collision'),
                    gameplaySource=mapdata.get('geometrySource','CS2 VPK physics, NAV and spawn/bombsite entities'),
                    sourceBuild=mapdata['sourceBuild'],gameplaySha256=mapdata['sourceSha256'],renderSha256=files[0]['sha256'],
                    triangles=triangle_count, drawBatches=sum(len(m['primitives']) for m in model['meshes']),
                    sourceVisibleTriangles=extras.get('visibleTriangles'), sampledBaseColorImages=extras.get('baseColorImages',0),
                    renderBytes=sum(f['bytes'] for f in files),rawBytes=size,gzipBytes=compressed)
        if brotli_bytes is not None:item['brotliBytes']=brotli_bytes
        maps.append(item);write(folder/'READY.json',item)
        print(mapdata['id'],compressed,flush=True)
    write(root/'catalog.json',{'schemaVersion':1,'maps':maps})

if __name__=='__main__':main()
