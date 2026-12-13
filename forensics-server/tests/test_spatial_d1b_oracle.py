import importlib.util
import pathlib
import unittest

import numpy as np


PATH = pathlib.Path(__file__).resolve().parents[1] / 'spatial_d1b_oracle.py'
SPEC = importlib.util.spec_from_file_location('d1b_test', PATH)
d = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(d)


class Archive:
    def array(self, value):
        return np.asarray(value).tolist()


class D1bArithmeticTests(unittest.TestCase):
    def test_exact_binary32_integer_conversion(self):
        self.assertEqual(d.integer_units(1), 1)
        self.assertEqual(d.integer_units(0x80000001), -1)
        self.assertEqual(d.integer_units(0x00800000), 1 << 23)
        self.assertEqual(d.integer_units(0x3f800000), 1 << 149)
        self.assertEqual(d.integer_units(0xbf800000), -(1 << 149))
        self.assertEqual(d.integer_units(0x80000000), 0)
        with self.assertRaises(ValueError): d.integer_units(0x7f800000)

    def test_ftz_preserves_sign_until_explicit_zero_normalization(self):
        source = np.array([1, 0x80000001, 0, 0x80000000, 0x00800000], dtype=np.uint32).view(np.float32)
        np.testing.assert_array_equal(d.flush32(source).view(np.uint32), [0, 0x80000000, 0, 0x80000000, 0x00800000])
        np.testing.assert_array_equal(d.flush32(source, True).view(np.uint32), [0, 0, 0, 0, 0x00800000])

    def test_csr_preserves_exact_original_intersection_order(self):
        ids = np.array([2, 0, 2, 1, 0], dtype=np.int32)
        offsets, order = d.csr(ids, 3)
        np.testing.assert_array_equal(offsets, [0, 2, 3, 5])
        np.testing.assert_array_equal(order, [1, 4, 3, 0, 2])
        with self.assertRaises(ValueError): d.csr(np.array([-1], dtype=np.int32), 3)

    def test_cpu_serial_order_and_subnormal_result(self):
        partials = np.array([[[2**24], [1]], [[-2**24], [0]]], dtype=np.float32)
        offsets, order = d.csr(np.array([0, 0], dtype=np.int32), 1)
        self.assertEqual(float(d.cpu_reduce(partials, offsets, order)[0, 0, 0]), 0)
        partials = np.array([[[0x00800001], [0x80800000]]], dtype=np.uint32).view(np.float32)
        result = d.cpu_reduce(partials, np.array([0, 1]), np.array([0]))
        self.assertEqual(int(result.view(np.uint32)[0, 0, 0]), 0)

    def test_exact_bound_accepts_order_change_and_rejects_large_error(self):
        partials = np.array([[[2**24], [1]], [[-2**24], [0]]], dtype=np.float32)
        stats = d.exact_statistics(partials, np.array([0, 0], dtype=np.int32), 1)
        self.assertEqual(stats[0][0, 0], 3)
        self.assertEqual(stats[1][0, 0], 1 << 149)
        result = d.parity(np.array([1], dtype=np.float32), np.array([0], dtype=np.float32), stats, Archive())
        self.assertTrue(result['pairBoundPassed'])
        self.assertTrue(result['nativeToExactSumPassed'])
        bad = d.parity(np.array([100], dtype=np.float32), np.array([0], dtype=np.float32), stats, Archive())
        self.assertFalse(bad['pairBoundPassed'])

    def test_zero_term_bound_is_exact_and_signed_zero_retained(self):
        stats = d.exact_statistics(np.zeros((1, 2, 1), np.float32), np.array([0], np.int32), 1)
        r = d.parity(np.array([-0.], np.float32), np.array([0.], np.float32), stats, Archive())
        self.assertTrue(r['pairBoundPassed'])
        self.assertEqual(r['signedZeroDifferences'], [[True]])
        r = d.parity(np.array([1e-30], np.float32), np.array([0.], np.float32), stats, Archive())
        self.assertFalse(r['pairBoundPassed'])

    def test_subnormal_terms_are_counted_exactly(self):
        partials = np.array([1, 0x80000002, 0], np.uint32).view(np.float32).reshape(1, 3, 1)
        m, s, n, under = d.exact_statistics(partials, np.array([0], np.int32), 1)
        self.assertEqual((int(m[0, 0]), s[0, 0], n[0, 0], under[0, 0]), (2, -1, 3, 3))
        self.assertTrue(d.parity(np.array([0.], np.float32), np.array([0.], np.float32), (m,s,n,under), Archive())['pairBoundPassed'])


if __name__ == '__main__':
    unittest.main()
