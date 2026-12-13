"""Focused CPU checks for tensor mapping, bit preservation and deterministic bytes."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import research_browser_asset as asset


class BrowserAsset(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import numpy
        import torch
        cls.np, cls.torch = numpy, torch

    def fixture(self):
        t = self.torch
        fields = {"means": (2, 3), "scales": (2, 3), "quats": (2, 4),
                  "opacities": (2,), "sh0": (2, 1, 3), "shN": (2, 15, 3)}
        result = {}
        for shape, (name, dimensions) in enumerate(fields.items()):
            count = 1
            for size in dimensions:
                count *= size
            result[name] = (t.arange(count, dtype=t.float32).reshape(dimensions) - 2.75) / (shape + 1)
        result["means"][0, 0] = -0.0
        return result

    def test_every_tensor_family_roundtrips_as_identical_ieee754_bits(self):
        original = self.fixture()
        rows = asset.gaussian_rows(original, self.np)
        proof = asset.verify_roundtrip(rows, original, self.np)
        self.assertEqual(set(proof), set(original))
        self.assertTrue(all(row["float32BitExact"] for row in proof.values()))
        self.assertTrue(self.np.signbit(rows[0, 0]))

    def test_higher_order_coefficients_are_channel_major_without_truncation(self):
        original = self.fixture()
        rows = asset.gaussian_rows(original, self.np)
        self.assertEqual(rows.shape, (2, 62))
        self.np.testing.assert_array_equal(rows[0, 9:24], original["shN"][0, :, 0])
        self.np.testing.assert_array_equal(rows[0, 39:54], original["shN"][0, :, 2])
        rows[1, 53] += 0.125
        with self.assertRaisesRegex(ValueError, "shN"):
            asset.verify_roundtrip(rows, original, self.np)

    def test_logs_logits_quaternion_order_and_output_bytes_are_deterministic(self):
        original = self.fixture()
        first = asset.gaussian_rows(original, self.np)
        second = asset.gaussian_rows(original, self.np)
        self.assertEqual(asset.header(2) + first.tobytes(), asset.header(2) + second.tobytes())
        self.np.testing.assert_array_equal(first[:, 54], original["opacities"])
        self.np.testing.assert_array_equal(first[:, 55:58], original["scales"])
        self.np.testing.assert_array_equal(first[:, 58:62], original["quats"])
        self.assertEqual(asset.FIELDS[-4:], ("rot_0", "rot_1", "rot_2", "rot_3"))
        self.assertEqual(len([field for field in asset.FIELDS if field.startswith("f_rest_")]), 45)


if __name__ == "__main__":
    unittest.main(verbosity=2)
