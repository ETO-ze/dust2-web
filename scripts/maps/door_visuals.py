"""Validate the flat scene against the same Source door registry used by the server."""
import json
from pathlib import Path
import tarfile

registry = Path(__file__).resolve().parents[2] / 'shared/private-map-doors-data.js'
data = registry.read_text(encoding='utf8').split('export const SOURCE_DOORS = ', 1)[1]
source_doors = json.JSONDecoder().raw_decode(data)[0]


def definitions_for(meta):
    entry = source_doors[meta['id']]
    if entry['source'] != meta['sourceSha256']:
        raise ValueError(f"{meta['id']}: verify door definitions for this Source map build")
    return entry['doors']


def validate_leaves(model, doors, label):
    if not doors:
        return {}
    nodes = model['nodes']
    scene = model['scenes'][model.get('scene', 0)]
    visible = set()
    pending = list(scene['nodes'])
    while pending:
        index = pending.pop()
        if index not in visible:
            visible.add(index)
            pending.extend(nodes[index].get('children', []))

    bindings = {}
    for door in doors:
        name = door['flatNodeName']
        matches = [i for i,n in enumerate(nodes) if n.get('name') == name]
        if len(matches) != 1 or matches[0] not in visible:
            raise ValueError(f"{label}: expected one visible node for {door['id']}, found {matches}")
        index = matches[0]
        node = nodes[index]
        primitives = model['meshes'][node['mesh']]['primitives'] if 'mesh' in node else []
        if not any(p.get('mode',4) == 4 and 'POSITION' in p.get('attributes', {}) and
                   model['accessors'][p.get('indices',p['attributes']['POSITION'])]['count'] >= 3
                   for p in primitives):
            raise ValueError(f"{label}: missing renderable door geometry for {door['id']}")
        if node.get('extras',{}).get('sourceDoorId',door['id']) != door['id'] or index in bindings.values():
            raise ValueError(f"{label}: door identity conflict for {door['id']}")
        bindings[door['id']] = index
    return bindings


def validate_archive(path):
    """Check the actual distributable, including packages assembled outside the sealer."""
    needed = {'catalog.json'}
    for id in source_doors:
        needed.update({id+'/compiled/map.json', id+'/render/map.gltf'})
    found = {}
    with tarfile.open(path, 'r|gz') as archive:
        for entry in archive:
            name = entry.name.removeprefix('./')
            if name not in needed:
                continue
            if name in found or not entry.isfile():
                raise ValueError(f'{path}: invalid map asset {name}')
            found[name] = json.load(archive.extractfile(entry))
    missing = sorted(needed - found.keys())
    if missing:
        raise ValueError(f'{path}: missing map assets {missing}')
    maps = [row['id'] for row in found['catalog.json']['maps']]
    if len(maps) != len(source_doors) or set(maps) != set(source_doors):
        raise ValueError(f'{path}: incomplete map catalog')
    for id in maps:
        meta = found[id+'/compiled/map.json']
        if meta['id'] != id:
            raise ValueError(f'{path}: incorrect map identity for {id}')
        validate_leaves(found[id+'/render/map.gltf'], definitions_for(meta), id)
