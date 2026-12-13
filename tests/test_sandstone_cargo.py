"""Regression checks for surveyed, render-only freight surfaces."""
import sys
import unittest
from pathlib import Path
from collections import Counter
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'maps'))
from sandstone_a_cargo import _cargo_panels, _STACKS
from sandstone_freight import cargo_profiles, PANELS


class CargoProfiles(unittest.TestCase):
    def test_atlas_islands(self):
        for points, colors, faces in (_cargo_panels(), cargo_profiles()):
            for face in faces:
                tri=points[face]
                self.assertGreater(np.linalg.norm(np.cross(tri[1]-tri[0],tri[2]-tri[0])),.0001)
                self.assertEqual(len(set(colors[face,3])),1)
                uv=colors[face,:2].astype(float)/255
                self.assertAlmostEqual(abs(np.linalg.det(uv[1:]-uv[0])),1)

    def test_closed_boxes(self):
        for points, colors, faces in (_cargo_panels(), cargo_profiles()):
            for start in np.flatnonzero(colors[faces[:,0],3]==52)[::2]-8:
                tris=points[faces[start:start+12]]
                verts={tuple(x) for x in tris.reshape(-1,3)}
                self.assertEqual(len(verts),8)
                edges=Counter(tuple(sorted((tuple(a),tuple(b))))
                              for tri in tris for a,b in zip(tri,np.roll(tri,1,axis=0)))
                self.assertEqual(len(edges),18)
                self.assertEqual(set(edges.values()),{2})

    def test_angled_stack_keeps_aisle(self):
        points, _, faces=_cargo_panels()
        self.assertEqual(len(faces),36)
        self.assertGreater(points[:24,2].min(),points[24:48,2].max())
        for n,(base,top,_) in enumerate(_STACKS):
            self.assertEqual(set(points[n*24:(n+1)*24,1]),{base,top})

    def test_stepped_panels_keep_their_heights_and_tilt(self):
        points, colors, faces=cargo_profiles()
        self.assertEqual(len(PANELS),6)
        self.assertEqual(sum(colors[faces[:,0],3]==51),16)
        for n,(x,u,y,h,z,t,rise,sweep) in enumerate(PANELS):
            bl,br,tr,tl=points[n*4:n*4+4]
            np.testing.assert_allclose([bl,br,tr,tl],[(x,y,z),(u,y+rise,z+sweep),
                                                      (u,h+rise,t+sweep),(x,h,t)])


if __name__=='__main__':
    unittest.main()
