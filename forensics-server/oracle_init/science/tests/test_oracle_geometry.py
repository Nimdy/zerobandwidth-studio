"""Toy geometry only: no retained fixture initialization or GPU execution."""
import importlib.util
import pathlib
import unittest
from fractions import Fraction

PATH = pathlib.Path(__file__).parents[1] / 'oracle_geometry.py'
spec = importlib.util.spec_from_file_location('oracle_geometry_tested', PATH)
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)


def sheet(sid, z):
    return {'surfaceId': sid, 'origin': [-2., -2., z], 'u': [4., 0., 0.], 'v': [0., 4., 0.]}


class GeometryTests(unittest.TestCase):
    def test_first_opaque_sheet_and_exact_source_order_tie(self):
        surfaces = [sheet(0, 4.), sheet(1, 2.), sheet(2, 2.)]
        result = g.first_hit([0., 0., 0.], [0., 0., 1.], surfaces)
        self.assertEqual((result['surfaceId'], result['depth']), (1, Fraction(2)))
        self.assertEqual(result['ties'], [1, 2])
        self.assertEqual(g.axis_first_hit([0., 0., 0.], [0., 0., 1.], surfaces)['depth'], Fraction(2))

    def test_closed_edges_two_sides_parallel_near_and_scaled_threshold(self):
        for c, d, sheets, expected in [
            ([2.,2.,0.],[0.,0.,1.],[sheet(0,2.)],0),
            ([0.,0.,3.],[0.,0.,-1.],[sheet(0,2.)],0),
            ([0.,0.,2.],[1.,0.,0.],[sheet(0,2.)],-1),
            ([0.,0.,0.],[0.,0.,1.],[sheet(0,.05)],-1),
            ([3.,0.,0.],[0.,0.,1.],[sheet(0,2.)],-1),
            ([0.,0.,0.],[0.,0.,1e-13],[sheet(0,2.)],0),
        ]:
            with self.subTest(c=c,d=d):
                a=g.first_hit(c,d,sheets);b=g.axis_first_hit(c,d,sheets)
                self.assertEqual(a['surfaceId'],expected)
                self.assertTrue(all(a[k]==b[k] for k in ('surfaceId','depth','point','ties')))


if __name__ == '__main__':
    unittest.main()
