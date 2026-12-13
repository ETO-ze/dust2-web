import sys
import unittest
from collections import Counter
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "maps"))
from sandstone_eaves import seal_eaves


class CanopySeams(unittest.TestCase):
    def setUp(self):
        # The eave sits 10.16 cm short of two adjoining wall sections.
        self.points = np.array([
            [0, 5, .1016], [4, 5, .1016], [4, 5, 2], [0, 5, 2],
            [0, 5, 0], [2, 5, 0], [0, 1, 0],
            [2, 5, 0], [4, 5, 0], [4, 1, 0],
        ])
        self.faces = np.array([[0, 1, 2], [2, 3, 0], [4, 5, 6], [7, 8, 9]])
        self.tags = np.array([20] * 4 + [1] * 6)
        self.stats = Counter()

    def assert_preserved(self):
        original = self.points.copy()
        self.assertFalse(seal_eaves(self.points, self.faces, self.tags, self.stats))
        np.testing.assert_array_equal(self.points, original)
        self.assertEqual(self.stats["eave_edges"], 0)

    def test_whole_edge_snaps_to_contiguous_wall_once(self):
        expected = self.points.copy()
        expected[:2, 2] = 0
        self.assertTrue(seal_eaves(self.points, self.faces, self.tags, self.stats))
        np.testing.assert_array_equal(self.points, expected)
        self.assertEqual(self.stats["eave_edges"], 1)
        self.assertFalse(seal_eaves(self.points, self.faces, self.tags, self.stats))
        self.assertEqual(self.stats["eave_edges"], 1)

    def test_partial_support(self):
        self.faces = self.faces[:-1]
        self.assert_preserved()

    def test_opening_between_walls(self):
        self.points[7, 0] = 3
        self.assert_preserved()

    def test_door_window_or_trim_cannot_replace_wall(self):
        for tag in (3, 14, 16):
            with self.subTest(tag=tag):
                self.tags[7:] = tag
                self.assert_preserved()

    def test_shared_corner_stays_fixed(self):
        self.faces = np.vstack([self.faces, [0, 4, 6]])
        self.assert_preserved()

    def test_wall_inside_canopy_is_ignored(self):
        self.points[4:, 2] = .2032
        self.assert_preserved()


if __name__ == "__main__":
    unittest.main()
