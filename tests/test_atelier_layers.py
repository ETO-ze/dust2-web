"""Offline material selection. These tests do not need a map installation."""
from dataclasses import asdict
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'maps'))
from atelier_layers import effective_tags, eligible, packed_indices
from atelier_recipes import BOOK


def selection(mid, *items):
    """A normalized interleaved COLOR_0 stream as written by the map packer."""
    buf = bytearray()
    doc = dict(materials=[], accessors=[], bufferViews=[], meshes=[dict(primitives=[])])
    for i, (tag, material) in enumerate(items):
        doc['materials'].append(material)
        doc['bufferViews'].append(dict(byteOffset=len(buf), byteStride=8, byteLength=24))
        buf.extend(bytes((0, 0, 0, 0, 255, 255, 255, tag)) * 3)
        doc['accessors'].append(dict(bufferView=i, byteOffset=4, componentType=5121,
                                     normalized=True, count=3, type='VEC4'))
        doc['meshes'][0]['primitives'].append(dict(material=i, attributes={'COLOR_0': i}))
    return packed_indices(mid, doc, buf, [asdict(tile) for tile in BOOK[mid]])


class LayerPacking(unittest.TestCase):
    finish = dict(extras=dict(architecturalFinish=1))
    original = dict(finish, pbrMetallicRoughness=dict(baseColorTexture=dict(index=0)))

    def test_zinc_variants_keep_separate_slots_in_recipe_order(self):
        a, b = (96, self.finish), (104, self.finish)
        self.assertEqual(selection('de_nuke', a, b, a), [0, 1])
        self.assertEqual(selection('de_nuke', a), [1])

    def test_existing_albedo_cutouts_and_fences_do_not_require_backup_layers(self):
        self.assertTrue(eligible(self.original, 'de_mirage'))
        self.assertFalse(eligible(self.original, 'de_train'))
        self.assertEqual(selection('de_nuke',
                          (96, self.original),
                          (104, dict(self.finish, alphaMode='MASK')),
                          (98, dict(self.finish, alphaMode='BLEND')),
                          (97, dict(extras=dict(architecturalFinish=1, performanceFence=True))),
                          (93, self.finish)), [4])

    def test_projection_codes_only_apply_to_projected_pavement(self):
        flags = dict(extras=dict(architecturalFinish=1, projectedDepthFinish=99, flatSurfaceDepth=1))
        codes = np.array([250, 251, 252, 253, 254, 255])
        np.testing.assert_array_equal(effective_tags(codes, flags), [250, 99, 99, 99, 99, 255])
        np.testing.assert_array_equal(effective_tags(codes, self.finish), codes)
        self.assertEqual(selection('de_inferno', (252, flags)), [4])

    def test_shader_indexed_maps_preserve_their_layout(self):
        for mid in ('de_dust2', 'de_mirage'):
            self.assertEqual(selection(mid), list(range(len(BOOK[mid]))))

    def test_empty_atlas_fails_before_packaging(self):
        with self.assertRaisesRegex(ValueError, 'de_nuke: no tagged surfaces'):
            selection('de_nuke', (96, self.original), (255, self.finish))


if __name__ == '__main__':
    unittest.main()
