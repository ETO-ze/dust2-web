import runpy
import unittest
from pathlib import Path

import numpy as np

MODULE = runpy.run_path(str(Path(__file__).resolve().parents[1]/'scripts/maps/audit-coplanar-surfaces.py'))
Backing, Batch = MODULE['Backing'], MODULE['Batch']
faces = np.array([[0,1,2],[0,2,3]])


def panel(left,right,bottom,top,depth=0.):
    return np.array([[left,bottom,depth],[right,bottom,depth],[right,top,depth],[left,top,depth]])


def batch(verts,mesh,masked=False):
    return Batch(str(mesh),mesh,0,'wall',masked,verts,faces,np.full((4,4),255,dtype='u1'))


class WallSurfaceCoverage(unittest.TestCase):
    def test_index_repeat_respects_distinct_faces(self):
        indices=np.array([[1,2,3],[4,5,6],[2,1,3],[4,1,6]])
        self.assertEqual(MODULE['exact_repetitions'](indices).tolist(),[2])

    def test_backing_can_cross_two_render_chunks(self):
        card=panel(-.3,.3,.8,1.3)
        two=[batch(panel(-3,0,0,2),0),batch(panel(0,3,0,2),1)]
        result=Backing(two).coverage(card,card[faces],np.array([0,0,1]),1.)
        self.assertIsNotNone(result)
        self.assertAlmostEqual(result[0],1.)

    def test_open_gap_and_glass_are_not_opaque_backing(self):
        card=panel(-.3,.3,.8,1.3)
        left=batch(panel(-3,-.06,0,2),0)
        right=batch(panel(.06,3,0,2),1)
        glass=batch(panel(-1,1,0,2),2,True)
        self.assertIsNone(Backing([left,right,glass]).coverage(
            card,card[faces],np.array([0,0,1]),1.))

    def test_offset_objects_keep_existing_depth(self):
        card=panel(-.3,.3,.8,1.3,.013)
        wall=batch(panel(-3,3,0,2),0)
        self.assertIsNone(Backing([wall]).coverage(card,card[faces],np.array([0,0,1]),1.))

    def test_tall_card_does_not_supply_its_own_missing_coverage(self):
        card=batch(panel(.7,2.,.6,3.3),0)
        left=batch(panel(0.,1.2,0.,4.),1)
        right=batch(panel(1.2,6.,0.,4.),2)
        args=card.points,card.points[faces],np.array([0,0,1]),9.5
        def cover(*supports):
            return Backing([card,*supports]).coverage(*args,extended_card=(0,np.arange(2)))
        self.assertIsNotNone(cover(left,right))
        self.assertAlmostEqual(cover(left,right)[0],1.)
        self.assertIsNone(cover(right))


if __name__=='__main__':
    unittest.main()
