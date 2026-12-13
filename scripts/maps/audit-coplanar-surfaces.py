"""Survey small, static faces that lie over opaque surfaces in a local map pool.

Requires NumPy, SciPy and Shapely for the offline survey. Reads the sealed
render files only. Coordinates in the survey use the game's Y-up axes.
"""
import argparse
from collections import Counter
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely import STRtree, box
from shapely.geometry import Polygon
from shapely.ops import unary_union


MAP_IDS = ('de_mirage', 'de_inferno', 'de_nuke', 'de_ancient',
           'de_anubis', 'de_cache', 'de_train', 'de_vertigo')
DTYPE = {5126:'<f4', 5121:'u1', 5123:'<u2', 5125:'<u4'}
WIDTH = {'SCALAR':1, 'VEC2':2, 'VEC3':3, 'VEC4':4}
GAP = .0035


def read(path):
    return json.loads(path.read_bytes())


def hash_bytes(data):
    return hashlib.sha256(data).hexdigest()


def stream(model, binary, index):
    accessor = model['accessors'][index]
    view = model['bufferViews'][accessor['bufferView']]
    scalar = np.dtype(DTYPE[accessor['componentType']])
    width = WIDTH[accessor['type']]
    return np.ndarray(
        (accessor['count'], width), scalar, binary,
        offset=view.get('byteOffset',0)+accessor.get('byteOffset',0),
        strides=(view.get('byteStride',width*scalar.itemsize),scalar.itemsize))


@dataclass
class Batch:
    name: str
    mesh: int
    material: int
    label: str
    mask: bool
    points: np.ndarray
    indices: np.ndarray
    colors: np.ndarray


def static_batches(model, binary):
    for ni in model['scenes'][model.get('scene', 0)]['nodes']:
        node = model['nodes'][ni]
        if 'mesh' not in node or not node['name'].startswith('tile_review_'):
            continue
        name = node['name']
        mesh = node['mesh']
        primitive, = model['meshes'][mesh]['primitives']
        if primitive.get('mode',4) != 4:
            continue
        if 'matrix' in node or 'rotation' in node or 'children' in node:
            raise ValueError('Unexpected transform on static tile '+name)
        material_id = primitive['material']
        material = model['materials'][material_id]
        alpha = material.get('alphaMode', 'OPAQUE')
        if not material.get('doubleSided') or alpha not in ['MASK','OPAQUE']:
            continue
        attributes = primitive['attributes']
        attr = attributes['POSITION']
        pos = stream(model,binary,attr).astype('f8')
        if model['accessors'][attr].get('normalized'):
            pos /= np.iinfo(stream(model,binary,attr).dtype).max
        pos = pos * node.get('scale',(1,1,1)) + node.get('translation',(0,0,0))
        indices = stream(model,binary,primitive['indices']).reshape(-1,3).astype('i4')
        colors = stream(model,binary,attributes['COLOR_0'])
        yield Batch(name,mesh,material_id,material['name'],alpha=='MASK',
                    pos[:,[2,1,0]] * (1,1,-1),indices,colors)


def exact_repetitions(indices):
    # Static, double-sided primitives with the same three vertex indices
    # share shader inputs. Winding has no bearing on their baked colour.
    _, first = np.unique(np.sort(indices,axis=1),axis=0,return_index=True)
    used = np.zeros(len(indices), bool)
    used[first] = True
    return np.flatnonzero(~used)


def components(batch):
    ix = batch.indices
    edges = coo_matrix((np.ones(ix.size,dtype=bool),(ix.ravel(),ix[:,[1,2,0]].ravel())),
                       shape=(len(batch.points),)*2).tocsr()
    _, labels = connected_components(edges,directed=False)
    labels = labels[ix[:,0]]
    order = np.argsort(labels,kind='stable')
    for rows in np.split(order,np.flatnonzero(np.diff(labels[order]))+1):
        if 1 <= len(rows) <= 24:
            yield rows


class Backing:
    def __init__(self, batches):
        self.triangles = np.concatenate([b.points[b.indices] for b in batches if not b.mask])
        self.owners = np.concatenate([np.full(len(b.indices),b.mesh) for b in batches if not b.mask])
        self.rows = np.concatenate([np.arange(len(b.indices)) for b in batches if not b.mask])
        a,b,c = self.triangles.transpose(1,0,2)
        cross = np.cross(b-a,c-a)
        self.area2 = np.linalg.norm(cross,axis=1)
        self.normals = cross/np.maximum(self.area2[:,None],1.e-12)
        self.lo = self.triangles.min(axis=1)
        self.hi = self.triangles.max(axis=1)
        self.trees = {}
        dominant = np.abs(self.normals).argmax(axis=1)
        for axis in range(3):
            xy = [i for i in range(3) if i!=axis]
            ids = np.flatnonzero((dominant==axis)&(self.area2>.001))
            lo,hi = self.lo[ids][:,xy],self.hi[ids][:,xy]
            self.trees[axis] = STRtree(box(lo[:,0],lo[:,1],hi[:,0],hi[:,1])),ids,xy

    def coverage(self, verts, faces, normal, max_area, *, extended_card=None):
        axis = int(np.abs(normal).argmax())
        tree,ids,xy = self.trees[axis]
        lo = verts.min(axis=0)
        hi = verts.max(axis=0)
        s,t = xy
        matches = ids[tree.query(box(lo[s],lo[t],hi[s],hi[t]))]
        matches = matches[(self.lo[matches,axis] <= hi[axis]+GAP) &
                          (self.hi[matches,axis] >= lo[axis]-GAP)]
        if extended_card:
            mesh,rows = extended_card
            original = (self.owners[matches]==mesh)&np.isin(self.rows[matches],rows)
            matches = matches[~original & (self.area2[matches]>.13*max_area)]
        else:
            matches = matches[self.area2[matches]>max_area]
        if not len(matches):
            return None
        matches = matches[np.abs(self.normals[matches]@normal)>.997]
        if not len(matches):
            return None
        delta = verts[None] - self.triangles[matches,0,None]
        distance = np.abs(np.einsum('ivc,ic->iv',delta,self.normals[matches])).max(axis=1)
        hits = distance <= GAP
        matches,distance = matches[hits],distance[hits]
        if not len(matches):
            return None
        shape = unary_union([Polygon(f[:,xy]) for f in faces])
        if shape.area <= .0005:
            return None
        layers = [Polygon(t[:,xy]) for t in self.triangles[matches]]
        if extended_card and not any(
            self.area2[i]>max_area and shape.intersection(p).area>.35*shape.area
            for i,p in zip(matches,layers)
        ):
            return None
        backing = unary_union(layers)
        ratio = shape.intersection(backing).area/shape.area
        if ratio < .93:
            return None
        ranked = sorted(zip(matches,layers),key=lambda m: -shape.intersection(m[1]).area)
        primary = ranked[0][0]
        return float(ratio),float(distance.max()),int(self.owners[primary])


def scan_map(folder):
    gltf = (folder/'render/map.gltf').read_bytes()
    binary = (folder/'render/map.bin').read_bytes()
    model = json.loads(gltf)
    batches = list(static_batches(model,binary))
    backing = Backing(batches)
    cards, taller_cards, duplicates = [], [], {}
    for batch in batches:
        ix = batch.indices
        same = exact_repetitions(ix)
        if len(same):
            duplicates[batch.name] = same.tolist()
        for rows in components(batch):
            ids = np.unique(ix[rows])
            verts = batch.points[ids]
            span = np.ptp(verts,axis=0)
            tall = span.max() > 1.80
            if span.max() < .07:
                continue
            # Review taller vertical cards separately. Hangar access panels
            # can repeat on the very same backing at both scales.
            if tall and (len(rows)>2 or span[1]>3.10 or span[[0,2]].max()>1.90):
                continue
            faces = batch.points[ix[rows]]
            normals = np.cross(faces[:,1]-faces[:,0],faces[:,2]-faces[:,0])
            area2 = np.linalg.norm(normals,axis=1)
            main = int(area2.argmax())
            if area2[main] < .002:
                continue
            normal = normals[main]/area2[main]
            if tall and abs(normal[1]) > .12:
                continue
            if np.ptp(verts@normal) > .0025:
                continue
            if np.any(np.abs(normals@normal) < .997*area2):
                continue
            support = backing.coverage(verts,faces,normal,area2.sum()*1.35,
                                       extended_card=(batch.mesh,rows) if tall else None)
            if support is None:
                continue
            ratio, gap, owner = support
            group = taller_cards if tall else cards
            group.append(dict(node=batch.name, rows=rows.tolist(), label=batch.label, mask=batch.mask,
                center=verts.mean(axis=0).round(5).tolist(), normal=normal.round(7).tolist(),
                span=span.round(5).tolist(), area=round(float(area2.sum())*.5,6),
                gap=round(gap,7), coverage=round(ratio,7), backing=owner,
                alpha=bool((batch.colors[ids,3]==255).all())))
    return dict(map=folder.name,gltf=hash_bytes(gltf),binary=hash_bytes(binary),
                cards=cards+taller_cards,repeated=duplicates)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('maps',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--map',choices=MAP_IDS,action='append')
    args = parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    for map_id in args.map or MAP_IDS:
        report = scan_map(args.maps/map_id)
        (args.output/(map_id+'.json')).write_text(
            json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
        counts = Counter((c['label'],c['mask']) for c in report['cards'])
        print(map_id,len(report['cards']),dict(counts),
              'repeated',sum(map(len,report['repeated'].values())),flush=True)


if __name__=='__main__':
    main()
