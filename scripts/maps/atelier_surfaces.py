"""Replace surveyed, torn UV patches as complete surfaces before the light bake.

Do not hide them behind a second layer. A match requires both the texture hash
and the contributing original material IDs. Leave masks and overlays alone.
"""
import json
from pathlib import Path
import shutil

from atelier_inlays import PANELS, fit
from mirage_rack_detail import read_rack_stream, pack_rack_streams

# Original texture, permitted source pigments, finish tag, linear RGB.
PROJECT = {
    'de_anubis': ('d904249a80095b26',{344,345,346,347},99,(159,127,85)),
    'de_inferno': ('f363a167dfb8aa6e',{625,626,627},99,(128,118,103)),
    'de_cache': ('813179cba3921e3c',{849,850},100,(69,79,40)),
}


def read(path):
    return json.loads(path.read_bytes())


def stage_surface(mid, src, dst, traces):
    dst.mkdir(parents=True,exist_ok=True)
    if mid not in PROJECT:
        if mid in PANELS:
            doc=read(src/'map.gltf')
            blob=fit(mid,doc,(src/'map.bin').read_bytes())
            (dst/'map.bin').write_bytes(blob)
            (dst/'map.gltf').write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':')),encoding='utf8')
            return
        for file in ('map.gltf','map.bin'):
            shutil.copyfile(src/file,dst/file)
        return
    doc=read(src/'map.gltf')
    data=(src/'map.bin').read_bytes()
    assert read(traces/mid/'trace-plan.json')['hash']==doc['extras']['reviewedSource']
    pigments=read(traces/mid/'source-pigments.json')
    digest,allowed,tag,rgb=PROJECT[mid]
    uri='prop-'+digest+'.webp'
    edits={}
    touched=set()
    for node in doc['nodes']:
        if 'mesh' not in node:
            continue
        for p in doc['meshes'][node['mesh']]['primitives']:
            mat=doc['materials'][p['material']]
            params=mat['pbrMetallicRoughness']
            if 'baseColorTexture' not in params:
                continue
            tex=doc['textures'][params['baseColorTexture']['index']]
            if doc['images'][tex['source']]['uri']!=uri:
                continue
            key=node['name'].removeprefix('tile_review_')
            if not set(pigments[key])<=allowed or mat.get('alphaMode','OPAQUE')!='OPAQUE':
                raise ValueError('Mixed use of reviewed texture '+uri)
            assert mat['extras']['sourcePropAlbedo']
            c=p['attributes']['COLOR_0']
            pixels=read_rack_stream(doc,data,c,4,'u1').copy()
            depth=(pixels[:,3]>=251)&(pixels[:,3]<255)
            if depth.any():
                assert mat['extras']['flatSurfaceDepth']==1
                mat['extras']['projectedDepthFinish']=tag
            pixels[:,:3]=rgb
            pixels[~depth,3]=tag
            edits[c]=pixels
            touched.add(p['material'])
    if not touched:
        raise ValueError('Review required for '+uri)
    for i in touched:
        mat=doc['materials'][i]
        del mat['pbrMetallicRoughness']['baseColorTexture']
        del mat['extras']['sourcePropAlbedo']
        mat['extras']['architecturalFinish']=1
    # Reindex the remaining WebP maps. No replacement decal or additional draw.
    refs=[m['pbrMetallicRoughness']['baseColorTexture'] for m in doc['materials']
          if 'baseColorTexture' in m['pbrMetallicRoughness']]
    compact=sorted({r['index'] for r in refs})
    doc['textures']=[doc['textures'][i] for i in compact]
    for ref in refs:
        ref['index']=compact.index(ref['index'])
    images=sorted({t['source'] for t in doc['textures']})
    doc['images']=[doc['images'][i] for i in images]
    for tex in doc['textures']:
        tex['source']=images.index(tex['source'])
    assert not any(im['uri']==uri for im in doc['images'])
    doc['extras']['projectedFinish']=dict(replaces=digest,tag=tag,batches=len(edits))
    blob=pack_rack_streams(doc,data,edits)
    blob=fit(mid,doc,blob)
    (dst/'map.bin').write_bytes(blob)
    (dst/'map.gltf').write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    print(mid,'stitched surfaces',len(edits),flush=True)
