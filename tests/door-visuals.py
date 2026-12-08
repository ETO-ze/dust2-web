"""Regression checks for binding a server-interactive door to a visible glTF leaf."""
import json
import io
import sys
import tarfile
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts/maps'))
from door_visuals import definitions_for, source_doors, validate_archive, validate_leaves


class DoorVisuals(unittest.TestCase):
    def setUp(self):
        registry = source_doors['de_nuke']
        self.door = definitions_for({'id':'de_nuke','sourceSha256':registry['source']})[0]
        self.name = self.door['flatNodeName']
        self.model = {
            'scene':1, 'scenes':[{'nodes':[]},{'nodes':[0]}],
            'nodes':[{'name':'scene','children':[1]},{'name':self.name,'mesh':0}],
            'meshes':[{'primitives':[{'attributes':{'POSITION':0},'indices':1}]}],
            'accessors':[{'count':5},{'count':6}],
        }

    def bind(self, model):
        return validate_leaves(model, [self.door], 'de_nuke')

    def test_active_nested_door(self):
        self.assertEqual(self.bind(self.model), {self.door['id']:1})

    def test_missing_detached_duplicated_or_empty_leaf(self):
        for kind in ('missing','detached','duplicate','empty','no_mesh','wrong_id','not_triangles'):
            model = deepcopy(self.model)
            with self.subTest(kind=kind):
                if kind=='missing':model['nodes'][1]['name']='tile'
                elif kind=='detached':model['nodes'][0]['children']=[]
                elif kind=='duplicate':model['nodes'].append(deepcopy(model['nodes'][1]))
                elif kind=='empty':model['accessors'][1]['count']=0
                elif kind=='wrong_id':model['nodes'][1]['extras']={'sourceDoorId':'other'}
                elif kind=='no_mesh':del model['nodes'][1]['mesh']
                elif kind=='not_triangles':model['meshes'][0]['primitives'][0]['mode']=1
                with self.assertRaisesRegex(ValueError,self.door['id']):self.bind(model)

    def test_map_revision(self):
        with self.assertRaises(ValueError):
            definitions_for({'id':'de_nuke','sourceSha256':'unknown-revision'})

    def test_complete_pool_when_provided(self):
        import os
        if not os.environ.get('DUSTII_DOOR_VISUAL_POOL'):
            self.skipTest('Set DUSTII_DOOR_VISUAL_POOL to validate built assets')
        pool = Path(os.environ['DUSTII_DOOR_VISUAL_POOL'])
        rows = json.loads((pool/'catalog.json').read_bytes())['maps']
        self.assertEqual({r['id'] for r in rows}, set(source_doors))
        for row in rows:
            folder=pool/row['id']
            doors=definitions_for(json.loads((folder/'compiled/map.json').read_bytes()))
            bindings=validate_leaves(json.loads((folder/'render/map.gltf').read_bytes()),doors,row['id'])
            self.assertEqual(len(bindings),len(doors))

    def test_packager_checks_the_archived_scene(self):
        files = {'catalog.json':{'maps':[{'id':id} for id in source_doors]}}
        for id,entry in source_doors.items():
            files[id+'/compiled/map.json']={'id':id,'sourceSha256':entry['source']}
            model=deepcopy(self.model)
            model['nodes']=[{'name':door['flatNodeName'],'mesh':0} for door in entry['doors']]
            model['scenes'][1]['nodes']=list(range(len(model['nodes'])))
            files[id+'/render/map.gltf']=model
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'maps-v1.tgz'
            for intact in (True,False):
                if not intact:files['de_nuke/render/map.gltf']['scenes'][1]['nodes'].remove(0)
                with tarfile.open(path,'w:gz') as archive:
                    for name,doc in files.items():
                        raw=json.dumps(doc).encode()
                        item=tarfile.TarInfo('./'+name);item.size=len(raw)
                        archive.addfile(item, io.BytesIO(raw))
                if intact:validate_archive(path)
                else:
                    with self.assertRaisesRegex(ValueError,'door-10023'):validate_archive(path)


if __name__=='__main__':unittest.main()
