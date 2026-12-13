"""Stage original surface-finish tags for the eight reviewed static map builds.

Reads a local material trace produced by ReviewedSurfaces with tracePigments and
traceTexturedPigments enabled. No position, UV, RGB, index or gameplay data is
rewritten. Keep each surface's original base colour and prior depth treatment.
"""
import argparse
from collections import Counter
from hashlib import file_digest
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

import numpy as np

from site_marking_source import source_file


MAP_IDS=('de_mirage','de_inferno','de_nuke','de_ancient','de_anubis',
         'de_cache','de_train','de_vertigo')
HERE=Path(__file__).resolve().parent

# Planar surfaces only. Objects that share colour or finish names are not
# inferred from their tint, keeping orientation, trim and signs distinct.
EXCLUDED=re.compile(r'glass|_window|^window_|sign(?:s|age)?_|decal|logotype|_logo|tape|marking|'
                    r'ladder|catwalk|vent_slats|_fence|grate|gutter|^track|_tracks|_detail|'
                    r'_leaves|foliage|branches|_moss_top|_letter|site_arrow|'
                    r'wires|industrial_props|_light|monitor|_tree|rebar')
RULES={
    'de_nuke': (
        (96,r'^(?:hr_)?metal_corrugated|^hr_metal_wall_003'),
        (97,r'^hr_metal_(?:wall|panel)|^(?:hr_)?(?:metal_floor|floor_plate)|^nuke_floor_hatch'),
        (98,r'^web_joist|^hr_metal_trim|^metal_crate|^airduct_hvac|^hr_ceiling_001'),
        (93,r'^hr_concrete_(?:floor|stair)|^hr_ceiling_tile|^floor_tile'),
        (103,r'^hr_concrete_(?:wall|trim)|^curbs_|^hr_concrete_ceiling'),
        (94,r'^hr_asphalt|^asphalt|^nuke_road'),
        (101,r'^roof_metal|^hr_metal_roof'),
    ),
    'de_mirage': (
        (90,r'^hpe_plaster|^plaster$|^(?:de_)?mirage_plaster|^site[ab]wall|^residwall|^de_mirage_(?:top|mid)_ver|^wall_arch_'),
        (91,r'^brick_ext|^de_mirage_brick|^cinderblock'),
        (92,r'^base_rocks|^stoneblocks|^stonestep|^dust_arch_small|^marble_'),
        (95,r'^woodfloor|^wood_ver|^de_mirage_wood|^wood_pallet|^dust_shipping_crate_.*wood|^plywood|^vietnam_hut_wood|^wood_dock_'),
        (99,r'^dutile|^de_mirage_tile|^cobblestone|^pav(?:ement|er)|^stone_floor'),
        (100,r'^hanging_cloth|^bomb_site_tarp|^(?:mirage_)?awning|^canopy_cloth'),
        (103,r'^curbs|^dusandwlltrim'),
    ),
    'de_inferno': (
        (90,r'^inferno_(?:old_)?plaster|^inferno_stone_wall.*plaster|^inferno_shop_front_.*dirt'),
        (91,r'^inferno_brick|^hr_.*brick'),
        (92,r'^inferno_stone_(?:wall|trim)|^stone_wall_church|^italy_stone'),
        (93,r'^inferno_concrete_(?:[0-9]|floor)|^concrete_floor'),
        (95,r'^(?:bk01_)?trim_wood|^inferno_trim_(?:wood|plywood)|^inferno_wood_crate_plywood|^wood_floor'),
        (99,r'^inferno_tile_floor|^inferno_.*(?:cobble|paver)|^cobble'),
        (100,r'^italy_hanging_clothes|^terrace_tablecloth|^inferno_awning'),
        (101,r'^roofkit.*(?:shingles|trim)|^inferno_roof_tile|^roof_tiles?'),
        (103,r'^(?:bk01|tspawn)_trim_concrete|^inferno_.*trim_concrete|^inferno_concrete_trim'),
    ),
    'de_ancient': (
        (90,r'^(?:hr_)?ancient_.*plaster(?:blue|white|red|yellow)?_(?:base|wall)|^(?:hr_)?ancient_.*plaster(?:blue|white|red|yellow)?-wet'),
        (92,r'^(?:hr_)?ancient_.*(?:wall_stone|sculpture_stelle|stone_blocks)|^hr_ancient_.*wall_.*individual_bricks'),
        (99,r'^(?:hr_)?ancient_.*(?:groundpaver|flagstone|stone_floor|stairs)'),
        (95,r'^ancient_.*(?:scaffolding|door_largewood|wet_wood|wooden|formwork|plywood)'),
        (100,r'^ancient_.*(?:tarp|cloth)'),
        (101,r'^ancient_roof_trim|^hr_ancient_blend_roof_trim'),
    ),
    'de_anubis': (
        (90,r'^mudbrick.*plaster|^hr_stone_wall.*plaster|^wall0[12]$|^wall_detail|^plaster'),
        (91,r'^mudbrick.*(?:blend|roof_trim|wall)|^mudbrick_roof_trim'),
        (92,r'^stone_blocks|^stones_single|^hr_stone_wall|^sandstone_wall|^cliff_wall|^hr_dust_wall_trim'),
        (95,r'^dust_shipping_crate.*wood|^wood_fence|^wood_floor|^anubis_wood'),
        (99,r'^stairs03|^paving|^stone_pavers?|^stone_floor|^sandstone_floor|^groundstone'),
        (100,r'^anubis_.*(?:tarp|cloth)|^dust_.*tarp'),
        (101,r'^dust_rooftop|^terracotta_roof'),
    ),
    'de_cache': (
        (96,r'^ch2_.*(?:shifer_corrugated|metal_corrugated)|^cache_.*corrugated'),
        (97,r'^ch2_trim_metal_painted|^ch2_metal_.*(?:painted|diamondplate)|^lockers_01_(?:metal|painted)'),
        (98,r'^ch2_trim_metal_(?:rust|metal)|^cache_backdrop_metal_trim|^train_hvac|^fluorescent_.*frame'),
        (90,r'^ch2_painted_plaster_blend|^ch2_.*plaster_rough_(?!brick)'),
        (91,r'^ch2_.*(?:brick_decorative|plaster_brick|rough_brick)'),
        (95,r'^ch2_trim_wood_painted_worn|^inferno_wood_crate_plywood|^ammo_.*crate_.*(?:wood|base)'),
        (99,r'^ch2_.*(?:tile_exterior_wall|wall_tile_ceramic|ceramic_tile)'),
        (93,r'^ch2_.*(?:concrete_floor|concrete_panel_gravel)'),
        (94,r'^ch2_.*(?:blend_asphalt|asphalt_|gravel_road)'),
        (103,r'^ch2_.*(?:concrete_siding|trim_concrete_beams|concrete_wall|concrete_fence_modular)'),
        (100,r'^crate_supply_cloth|^cache_.*(?:tarp|cloth)'),
    ),
    'de_train': (
        (96,r'^(?:train_.*(?:wall_metal_corrugated|steel_sliding_roof)|hrts2_.*roofmetal)'),
        (97,r'^shipping_container_.*tint|^train_(?:railcar_base_tintable|locomotive_passenger_.*mainbody|electronic_equipment_enclosure)|^blend_train_electronic_equipment'),
        (98,r'^(?:blend_)?train_steel_beam|^train_crane_metal|^(?:blend_)?train_hvac|^trim_medium_metal'),
        (95,r'^hrts2_wood_|^train_stair_old_wood|^train_shipping_crate|^train_door_old_factory'),
        (90,r'^hrts2_plaster|^hrts2_.*plaster.*bare|^hrts2_blend_trimfactorybare'),
        (91,r'^train_trim_sculpted_brick|^hrts2_blend_brick'),
        (93,r'^train_stair_concrete|^(?:train_|hrts2_).*concretefloor'),
        (94,r'^hrts2_asphalt|^train_.*ballast'),
        (103,r'^train_column_concrete|^hrts2_.*concretewall'),
        (101,r'^train_.*roof_(?:panel|tile)|^train_ceiling_drop_tile'),
    ),
    'de_vertigo': (
        (96,r'^vertigo_metal_corrugated|^corrugated_floor_plate'),
        (97,r'^elevator_door|^construction_elevator_1|^vertigo_metal_panel|^elevator_shaft'),
        (98,r'^ibeam|^web_joist|^construction_elevator_support|^metal2x4|^scaffolding$|^hvac_ducts'),
        (95,r'^wood_crate|^wood_planks|^dizzy_wooden_planks|^construction_stack_plywood|^prop_concrete_formwork'),
        (91,r'^hr_brick_white|^dizzy_cinderblock'),
        (93,r'^vertigo_concretefloor|^hr_concrete_floor'),
        (102,r'^dizzy_drywall|^vertigo_drywall'),
        (103,r'^vertigo_concretewall|^concrete_framework|^concreteedgewear|^crane_concrete_slabs'),
    ),
}


def read(file):
    return json.loads(file.read_bytes())


def digest(file):
    with file.open('rb') as fp:
        return file_digest(fp,'sha256').hexdigest()


def build_trace(map_dir, trace, library, plans, extras, palette_cache):
    """Replay the local, reviewed export with diagnostic material IDs."""
    map_id=map_dir.name
    source_hash=read(map_dir/'compiled/map.json')['sourceSha256']
    source=source_file(library,extras,map_id,source_hash)
    plan=read(plans/(map_id+'.json'))
    if plan['id']!=map_id or digest(source)!=plan['hash']:
        raise ValueError(f'{map_id} inputs do not match the reviewed source')
    plan.update(tracePigments=True,traceTexturedPigments=True)
    trace.mkdir(parents=True,exist_ok=True)
    recipe=trace/'trace-plan.json'
    recipe.write_text(json.dumps(plan),encoding='utf8')
    entities=source.parent.parent/'source/entities.txt'
    if not entities.is_file():
        entities=extras/map_id/'source/entities.txt'
    pixels=palette_cache/(map_id+'-'+plan['hash'][:16]+'.rgba')
    subprocess.run(['node','--max-old-space-size=7000',str(HERE/'visible-lowpoly.mjs'),
                    str(source),str(trace),map_id,str(pixels),'32','300000',
                    str(entities) if entities.is_file() else '','',str(recipe)],check=True)
    materials=[
        {'name':m.get('extras',{}).get('vmat',{}).get('Name') or m.get('name',''),
         'mode':m.get('alphaMode','OPAQUE')}
        for m in read(source)['materials']
    ]
    (trace/'materials.json').write_text(json.dumps(materials),encoding='utf8')


def surface_code(material, rules):
    name=material['name'].split('/')[-1].lower().removesuffix('.vmat')
    if material['mode'] != 'OPAQUE' or EXCLUDED.search(name):
        return 255
    return next((code for code,pattern in rules if pattern.search(name)),255)


def view(model, binary, index, width):
    accessor=model['accessors'][index]
    region=model['bufferViews'][accessor['bufferView']]
    dtype=np.dtype({5121:'<u1',5123:'<u2',5125:'<u4',5126:'<f4'}[accessor['componentType']])
    return np.ndarray((accessor['count'],width), dtype=dtype, buffer=binary,
                      offset=region.get('byteOffset',0)+accessor.get('byteOffset',0),
                      strides=(region.get('byteStride',width*dtype.itemsize),dtype.itemsize))


def authored_tiles(model):
    for node in model['nodes']:
        if not node.get('name','').startswith('tile_review_') or 'mesh' not in node:
            continue
        primitive,=model['meshes'][node['mesh']]['primitives']
        material=model['materials'][primitive['material']]
        if material.get('alphaMode','OPAQUE')=='OPAQUE' and primitive.get('mode',4)==4:
            yield node,primitive,material


def stage_map(source, out, trace, mid):
    manifest=source/'render/map.gltf'
    payload=source/'render/map.bin'
    original=read(manifest)
    model=read(manifest)
    geometry=payload.read_bytes()
    binary=bytearray(geometry)
    traces=read(trace/'source-pigments.json')
    trace_model=read(trace/'map.gltf')
    trace_binary=(trace/'map.bin').read_bytes()
    trace_plan=read(trace/'trace-plan.json')
    if trace_plan['hash'] != model['extras']['reviewedSource'] or trace_plan['id'] != mid:
        raise ValueError(f'{mid} trace revision differs from game geometry')
    names=read(trace/'materials.json')
    rules=[(code,re.compile(pattern)) for code,pattern in RULES[mid]]
    material_codes=np.array([surface_code(material,rules) for material in names],dtype='u1')
    trace_tiles={n['name']:(n,p) for n,p,_ in authored_tiles(trace_model)}

    faces=Counter()
    tagged_materials=Counter()
    landmarks={}
    covered_batches=0
    for node,primitive,material in authored_tiles(model):
        key=node['name'].removeprefix('tile_review_')
        if key not in traces:
            continue
        attrs=primitive['attributes']
        tnode,tprim=trace_tiles[node['name']]
        tattrs=tprim['attributes']
        pigments=np.asarray(traces[key],dtype='i4')
        tags=material_codes[pigments]
        if np.all(tags==255):
            continue
        if node.get('scale')!=tnode.get('scale') or node.get('translation')!=tnode.get('translation'):
            raise ValueError('Trace transform differs at '+node['name'])
        positions=view(model,geometry,attrs['POSITION'],3)
        trace_pos=view(trace_model,trace_binary,tattrs['POSITION'],3)
        if not np.array_equal(positions,trace_pos):
            raise ValueError('Trace vertex order differs at '+node['name'])
        colors=view(model,binary,attrs['COLOR_0'],4)
        trace_colors=view(trace_model,trace_binary,tattrs['COLOR_0'],4)
        if not np.array_equal(colors[:,:3],trace_colors[:,:3]):
            raise ValueError('Trace colour order differs at '+node['name'])
        if len(pigments)!=len(colors):
            raise ValueError('Trace count differs at '+node['name'])
        tris=view(model,geometry,primitive['indices'],1).reshape(-1,3)
        mismatch=np.ptp(tags[tris],axis=1)!=0
        # Reject any triangle belonging to a previous overlap correction or
        # adjacent to mixed authored categories. Matching ingredients do not
        # share classes even when their colours happen to coincide.
        protected=(colors[tris,3]!=255).any(1)
        tags[tris[mismatch | protected].ravel()]=255
        valid=tags[tris]
        eligible=(valid.min(1)!=255)&(valid.max(1)==valid.min(1))
        if not eligible.any():
            continue
        selected=tris[eligible]
        ids=np.unique(selected)
        if np.any(colors[ids,3]!=255):
            raise ValueError('Attempted to overwrite existing render layer')
        colors[ids,3]=tags[ids]
        c=view(original,geometry,attrs['COLOR_0'],4)
        assert np.array_equal(colors[:,:3],c[:,:3]) and np.array_equal(colors[c[:,3]!=255,3],c[c[:,3]!=255,3])
        # Buffer contents other than alpha are never edited anywhere.
        face_tags=tags[selected[:,0]]
        faces.update(face_tags.tolist())
        tagged_materials.update(pigments[selected[:,0]].tolist())
        material.setdefault('extras',{})['architecturalFinish']=1
        covered_batches+=1
        world=positions.astype(float)/65535*np.asarray(node['scale'])+node['translation']
        world=world[:,[2,1,0]] * [1,1,-1]
        patches=world[selected]
        areas=np.linalg.norm(np.cross(patches[:,1]-patches[:,0],patches[:,2]-patches[:,0]),axis=1)
        for tag in np.unique(face_tags):
            q=np.flatnonzero(face_tags==tag)
            best=q[np.argmax(areas[q])]
            existing=landmarks.get(int(tag))
            if existing is not None and existing['area'] >= areas[best]*.5:
                continue
            tri=patches[best]
            normal=np.cross(tri[1]-tri[0],tri[2]-tri[0])/max(areas[best],1e-12)
            landmarks[int(tag)]={'point':tri.mean(0).round(4).tolist(),'normal':normal.round(4).tolist(),
                                 'area':round(float(areas[best]*.5),3),
                                 'material':names[pigments[selected[best,0]]]['name']}
    if len(faces)<3:
        raise ValueError(f'{mid} finish coverage is incomplete: {faces}')
    assert model['nodes']==original['nodes'] and model['meshes']==original['meshes']
    assert model['bufferViews']==original['bufferViews'] and model['accessors']==original['accessors']
    if not out.exists():
        shutil.copytree(source,out)
    assert out.resolve()==out
    model['extras']['architecturalFinish']={'version':1,'faces':dict(sorted(faces.items()))}
    render=out/'render'
    for p,data in ((render/'map.gltf',json.dumps(model,separators=(',',':'),ensure_ascii=False).encode('utf8')),
                   (render/'map.bin',binary)):
        temp=p.with_suffix(p.suffix+'.pending')
        temp.write_bytes(data)
        temp.replace(p)
    return {'map':mid,'faces':dict(sorted(faces.items())),'taggedBatches':covered_batches,'landmarks':landmarks,
            'topMaterials':[(names[i]['name'],n) for i,n in tagged_materials.most_common(20)]}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('traces',type=Path)
    parser.add_argument('--map',choices=MAP_IDS,action='append')
    parser.add_argument('--library',type=Path,help='Identify local source exports when rebuilding the material trace')
    parser.add_argument('--review-plans',type=Path,help='Reviewed JSON plans used by the original geometry builds')
    parser.add_argument('--source-extras',type=Path,default=HERE.parents[1]/'artifacts/performance-maps/source-extra')
    parser.add_argument('--palette-cache',type=Path,default=HERE.parents[1]/'artifacts/performance-maps/palette-cache')
    args=parser.parse_args()
    if bool(args.library)!=bool(args.review_plans):
        parser.error('Set both --library and --review-plans to rebuild the trace')
    source,out,traces=(p.resolve() for p in [args.source,args.output,args.traces])
    if source==out or out.is_relative_to(source) or source.is_relative_to(out):
        raise ValueError('Create an independent pool')
    out.mkdir(parents=True,exist_ok=True)
    map_ids=args.map or MAP_IDS
    if not (out/'catalog.json').exists():
        shutil.copy2(source/'catalog.json',out/'catalog.json')
    summaries={}
    prior=out.parent/'architectural-tags.json'
    if prior.exists():
        summaries.update(read(prior))
    for mid in map_ids:
        if args.library:
            build_trace(source/mid,traces/mid,args.library,args.review_plans,args.source_extras,args.palette_cache)
        result=stage_map(source/mid,out/mid,traces/mid,mid)
        print(mid,result['faces'],flush=True)
        summaries[mid]=result
    for name in ('de_dust2','radars'):
        if not (out/name).exists():
            shutil.copytree(source/name,out/name)
    subprocess.run([sys.executable,str(HERE/'seal-performance-maps.py'),str(out),
                    *(part for mid in map_ids for part in ('--map',mid))],check=True)
    before={r['id']:r for r in read(source/'catalog.json')['maps']}
    for row in read(out/'catalog.json')['maps']:
        for key in ('gameplayHashes','gameplaySha256','triangles','drawBatches'):
            if row[key]!=before[row['id']][key]:
                raise ValueError(f'Unexpected change to {row["id"]} {key}')
    prior.write_text(json.dumps(summaries,indent=2),encoding='utf8')


if __name__=='__main__':
    main()
