"""Feature edges are welded across color seams; a flat quad has no diagonal."""
import importlib.util
from pathlib import Path
import unittest
import numpy as np

module = Path(__file__).resolve().parents[1]/'scripts/maps/outlined_surfaces.py'
spec=importlib.util.spec_from_file_location('outlined_surfaces',module)
outline=importlib.util.module_from_spec(spec)
spec.loader.exec_module(outline)

class OutlineTests(unittest.TestCase):
    def test_quad_and_corner(self):
        # Vertices 0/3 and 2/4 intentionally have independent color seams.
        p=np.array([[0,0,0],[2,0,0],[2,2,0],[0,0,0],[2,2,0],[0,2,0]],dtype='f4')
        indices=np.arange(6,dtype='u2')
        self.assertEqual(len(outline.feature_indices(p,indices)),8)
        p[5]=[1,1,2]
        self.assertEqual(len(outline.feature_indices(p,indices)),10)

    def test_degenerate_faces_and_micro_bevels(self):
        for s in [0,.02]:
            p=np.array([[0,0,0],[s,0,0],[0,s,0]],dtype='f4')
            self.assertFalse(outline.feature_indices(p,np.arange(3,dtype='u2')).size)

if __name__=='__main__':unittest.main()
