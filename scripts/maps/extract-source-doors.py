"""Export native Source revolving leaf entities, their original pivots, motion and collision hulls."""
import argparse
import json
import math
from pathlib import Path
import runpy

import numpy as np

BASE = Path(__file__).resolve().parent
source = runpy.run_path(str(BASE / 'compile-source.py'))
read = lambda file: json.loads(file.read_bytes())
CLASSES = {'prop_door_rotating', 'func_door_rotating'}


def rotation(angle):
    c, s = math.cos(angle), math.sin(angle)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def point(values):
    return dict(zip(('x', 'y', 'z'), np.round(values, 6).tolist()))


def resource(entity):
    return entity.get('model', '').removeprefix('resource_name:').strip('"')


def mesh_nodes(doc, name, origin):
    found = []
    for i, node in enumerate(doc['nodes']):
        if not node.get('name', '').startswith(name) or 'mesh' not in node:
            continue
        mat = source['local_matrix'](node)
        dist = np.linalg.norm(source['ROTATE'][:3,:3] @ mat[:3,3] - origin)
        if dist < .004:
            found.append(i)
    if len(found) != 1:
        raise ValueError(f'Missing/ambiguous leaf at {origin}: {name} {found}')
    return found[0]


def extract(folder, portable):
    data = read(folder / 'compiled/map.json')
    ents = source['entities'](folder / 'source/entities.txt')
    doors = [(i,e) for i,e in enumerate(ents) if e.get('classname') in CLASSES]
    if not doors:
        return data['sourceSha256'], [], []
    doc = read(folder / 'raw/map.gltf')
    pdoc = read(folder / 'raw/map_physics.gltf')
    hulls = [(node, triangles) for node,triangles in source['physics_meshes'](folder/'raw/map_physics.gltf')
             if node['name'].split()[0] in CLASSES]
    items, evidence = [], []
    for index,entity in doors:
        hinge = np.array(source['point'](entity['origin']))
        cls = entity['classname']
        brush = cls == 'func_door_rotating'
        model = resource(entity)
        stem = Path(model).stem
        j = mesh_nodes(doc, stem + '.', hinge)
        pj = mesh_nodes(pdoc, cls, hinge)
        hull = next(tri for node,tri in hulls if np.linalg.norm(node['_gameOrigin']-hinge)<.004)
        nodes = [j]
        child = None
        if brush:
            # The brush is the small status indicator. Its actual solid leaf is a
            # separately parented prop with the same pivot, supplied by the Steam base depot.
            children = [e for e in ents if e.get('parentname') == entity['targetname']
                        and e.get('classname') == 'prop_dynamic']
            if len(children) != 1 or not portable or Path(resource(children[0])).stem!='portapotty01_door':
                raise ValueError('Missing or ambiguous parented door model')
            child = children[0]
            child_origin = np.array(source['point'](child['origin']))
            child_yaw = math.radians(child['angles'][1])
            child_tri = np.concatenate([t for _,t in source['physics_meshes'](portable.with_name(portable.stem+'_physics.gltf'))])
            hull = child_tri @ rotation(child_yaw).T + child_origin
        corners = hull.reshape(-1,3)
        low,high = corners.min(0),corners.max(0)
        center = (low+high)*.5
        half = (high-low)*.5
        along_z = half[2]>half[0]
        yaw = math.pi*.5 if along_z else 0.
        sizes = half[[2,1,0]] if along_z else half
        flags = int(entity.get('spawnflags',0))
        correction = 0
        if not brush:
            # VRF renders the Nuke door bind pose at right angles to its true
            # Source collision leaf. Compare signed hinge->latch directions.
            p=doc['meshes'][doc['nodes'][j]['mesh']]['primitives'][0]
            a=doc['accessors'][p['attributes']['POSITION']]
            local=(np.asarray(a['min'])+a['max'])*.5
            m=source['ROTATE'] @ source['local_matrix'](doc['nodes'][j])
            delta=(m @ np.r_[local,1])[:3]-hinge
            raw_yaw=math.atan2(-delta[2],delta[0])
            actual_yaw=math.atan2(hinge[2]-center[2],center[0]-hinge[0])
            quarter=round((actual_yaw-raw_yaw)/(math.pi*.5))
            correction=math.remainder(quarter*math.pi*.5,2*math.pi)
        id='door-'+str(entity['compile_source_id'])
        angle=math.radians(float(entity['distance']))
        if brush and flags&2:angle*=-1
        item={'id':id,'kind':'rotate','hinge':point(hinge),'closed':{'center':point(center),'half':point(sizes),'yaw':round(yaw,8)},
              'openAngle':round(angle,8),'durationMs':round(1000*abs(float(entity['distance']))/float(entity['speed'])),
              'initialOpen':bool(int(entity.get('spawnpos',0))),'bidirectional':not bool(flags&16) if brush else int(entity.get('opendir',0))==0,
              'autoCloseMs':0 if (brush and flags&32) else max(0,round(1000*float(entity.get('wait',entity.get('returndelay',-1))))),
              'material':'plastic' if brush else 'wood' if 'wood' in model else 'metal','sourceNodeIndex':j,'flatNodeName':id,
              'visualYawCorrection':round(correction,8),'sourceModel':model}
        if child:item['childSourceModel']=resource(child)
        items.append(item)
        evidence.append({'id':id,'entityIndex':index,'class':cls,'sourceNodeIndex':j,'physicsNodeIndex':pj,'sourceModel':model,
                         'child':child,'compiledId':entity['compile_source_id'],'hammerId':entity['hammeruniqueid'],
                         'sourceName':entity.get('targetname',''),'slave':entity.get('slavename',''),
                         'spawnflags':flags,'hullTriangles':len(hull),'hullAABB':[low.tolist(),high.tolist()],'packedStaticSourceDoorGroups':0})
    for i,entry in enumerate(evidence):
        if not entry['slave']:continue
        paired=next(k for k,e in enumerate(evidence) if e['sourceName']==entry['slave'])
        group=items[i]['id']+'-'+items[paired]['id']
        items[i]['group']=items[paired]['group']=group
        items[paired]['openAngle']*=-1
    return data['sourceSha256'],items,evidence


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('library',type=Path)
    p.add_argument('extra',type=Path)
    p.add_argument('portable_leaf',type=Path,help='Standalone official portapotty01_door glTF export')
    p.add_argument('output',type=Path)
    p.add_argument('evidence',type=Path)
    args=p.parse_args()
    entries={};audit={}
    for id in ['de_dust2','de_mirage','de_inferno','de_nuke','de_ancient','de_anubis','de_cache','de_train','de_vertigo']:
        folder=next((args.library/id).glob('*/compiled/map.json'),None)
        folder=folder.parents[1] if folder else args.extra/id
        signature,doors,report=extract(folder,args.portable_leaf.resolve())
        entries[id]={'source':signature,'doors':doors};audit[id]=report
    js='// Generated from the native map entities, render nodes and physics hulls.\n'
    js+='export const SOURCE_DOORS = '+json.dumps(entries,indent=1,ensure_ascii=False)+';\n\n'
    js+='export function doorsForMap(meta) {\n  const source = SOURCE_DOORS[meta?.id];\n  return source && source.source === meta.sourceSha256 ? source.doors : [];\n}\n'
    args.output.write_text(js,'utf8');args.evidence.write_text(json.dumps(audit,indent=2),'utf8')


if __name__=='__main__':main()

