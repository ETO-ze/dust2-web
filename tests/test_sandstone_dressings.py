import sys
import unittest
from collections import Counter
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'maps'))
from sandstone_dressings import WIRE, PANEL_EDGE, bake_dressings


def quad(left, right, z=0.):
    return np.array([[left,0.,z], [right,0.,z], [right,.484,z], [left,.484,z]])


faces = np.array([[0,1,2],[0,2,3]])
solid = quad(-1.,1.)[faces]


def run_card(walls, name=WIRE, points=None, ix=faces):
    if points is None:
        points = quad(0.,.169)
    sources = np.zeros(len(points), int)
    rgba = np.full((len(points),4),255,dtype='u1')
    index = walls, walls.min(1), walls.max(1)
    drop = bake_dressings(points,ix,sources,{0:name},index,rgba[:,3],rgba,Counter())
    return drop,rgba


class WallCards(unittest.TestCase):
    def test_ct_wall_crosses_a_triangle_boundary(self):
        dropped,_ = run_card(solid,points=quad(0.,.169,.0003))
        self.assertTrue(dropped.all())

    def test_open_slot_even_with_duplicated_wall_surfaces(self):
        left = quad(-1.,.073)[faces]
        right = quad(.074,1.)[faces]
        dropped,_ = run_card(np.vstack([left,right,left,right]))
        self.assertFalse(dropped.any())

    def test_distant_or_oblique_backing(self):
        for wall in (solid+[0.,0.,.055], solid[:, :, [2,1,0]]):
            self.assertFalse(run_card(wall)[0].any())

    def test_exposed_and_dimensional_mounts_are_unchanged(self):
        self.assertFalse(run_card(solid[:0])[0].any())
        points = quad(0.,.17)
        points[2,2] = .04
        self.assertFalse(run_card(solid,points=points)[0].any())
        self.assertFalse(run_card(solid,points=quad(0.,.8))[0].any())

    def test_vent_and_hatch_keep_their_faces_and_receive_uvs(self):
        for kind, tag in [('dust_wall_vents_01',60),('dust_access_panel_03_color',61)]:
            dropped,rgba = run_card(solid,kind)
            self.assertFalse(dropped.any())
            self.assertTrue(np.all(rgba[:,3]==tag))
            self.assertEqual(len(np.unique(rgba[:,:2],axis=0)),4)

    def test_only_orphan_side_faces_against_wall_are_removed(self):
        wall=solid.copy()
        wall[wall[:,:,1]>0,1]=.8
        side=np.array([[.01,.1,0.],[.034,.36,.077],[.028,.61,0.]])
        self.assertTrue(run_card(wall,PANEL_EDGE,side,faces[:1])[0].all())
        self.assertFalse(run_card(wall,PANEL_EDGE,side+[0.,0.,.12],faces[:1])[0].any())


if __name__ == '__main__':
    unittest.main()
