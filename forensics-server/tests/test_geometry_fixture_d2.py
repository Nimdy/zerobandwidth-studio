"""CPU-only regression at the actual qualification fixture renderer seam."""
import unittest

import numpy as np

import generate_geometry_fixture as historical
from generate_geometry_fixture_d2 import render


def quad(origin, u, v, color=123):
    return (np.array(origin, float), np.array(u, float), np.array(v, float),
            np.full((512, 512, 3), color, np.uint8))


class FixtureVisibilityD2(unittest.TestCase):
    def draw(self, surfaces, focal=4):
        return render(surfaces, np.zeros(3), np.eye(3), focal, 8, 8, return_depth=True)

    def test_straddling_surface_reaches_visible_pixels_and_keeps_uv_bounds(self):
        surface = quad([-1, -1, -.5], [2, 0, 2], [0, 2, 0])
        surface[3][255, 255] = [30, 90, 150]
        rgb, depth = self.draw([surface])
        np.testing.assert_array_equal(rgb[4, 4], [30, 90, 150])
        self.assertEqual(depth[4, 4], .5)
        np.testing.assert_array_equal(rgb[4, 7], [18, 18, 18])
        self.assertTrue(np.isinf(depth[4, 7]))

    def test_front_surface_is_exactly_historical(self):
        surfaces = [quad([-1, -1, 1], [2, 0, 0], [0, 2, 0])]
        actual = self.draw(surfaces)
        expected = historical.render(surfaces, np.zeros(3), np.eye(3), 4, 8, 8, return_depth=True)
        for a, b in zip(actual, expected):
            self.assertEqual(a.tobytes(), b.tobytes())

    def test_near_plane_is_strict_and_behind_surface_is_rejected(self):
        for z in [-.5, .05, np.nextafter(.05, np.inf)]:
            with self.subTest(z=z):
                rgb, depth = self.draw([quad([-1, -1, z], [2, 0, 0], [0, 2, 0])])
                if z <= .05:
                    self.assertTrue(np.all(rgb == 18))
                    self.assertTrue(np.all(np.isinf(depth)))
                else:
                    self.assertEqual(depth[4, 4], z)
                    self.assertTrue(np.all(rgb[4, 4] == 123))

    def test_parallel_ray_is_not_filled_by_conservative_region(self):
        rgb, depth = self.draw([quad([-1, -1, -.5], [2, 0, 2], [0, 2, 0])], focal=2)
        self.assertTrue(np.all(rgb[4, 6] == 18))
        self.assertTrue(np.isinf(depth[4, 6]))

    def test_nearest_depth_and_first_surface_tie_are_preserved(self):
        crossing = quad([-1, -1, -.5], [2, 0, 2], [0, 2, 0], 100)
        front = quad([-1, -1, .25], [2, 0, 0], [0, 2, 0], 200)
        for surfaces in [[crossing, front], [front, crossing]]:
            rgb, depth = self.draw(surfaces)
            self.assertTrue(np.all(rgb[4, 4] == 200))
            self.assertEqual(depth[4, 4], .25)
        rgb, _ = self.draw([front, quad([-1, -1, .25], [2, 0, 0], [0, 2, 0], 50)])
        self.assertTrue(np.all(rgb[4, 4] == 200))


if __name__ == '__main__':
    unittest.main()
