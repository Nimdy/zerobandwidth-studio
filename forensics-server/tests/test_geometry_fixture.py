import copy
import pathlib
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from generate_geometry_fixture import cameras, generate, look_at, render, render_mirror, scene
from geometry_qualification_metrics import compare_solution
from test_geometry_math import fixture, rotation


class CameraCorpus(unittest.TestCase):
    def test_actual_pinhole_projection_obeys_camera_center_and_look_direction(self):
        center = np.array([2., -.2, 1.])
        target = np.array([0., 0., 6.])
        r = look_at(center, target)
        projected = r@(target-center)
        np.testing.assert_allclose(projected[:2], 0, atol=1e-12)
        self.assertGreater(projected[2], 0)
        self.assertAlmostEqual(np.linalg.det(r), 1.)
        np.testing.assert_allclose(-r.T@(-r@center), center, atol=1e-12)

    def test_static_and_rotation_images_have_distinct_physical_controls(self):
        quads = scene()
        a, b = cameras("static")[0], cameras("static")[-1]
        img_a = render(quads, np.array(a["center"]), np.array(a["worldToCameraR"]), 430)
        img_b = render(quads, np.array(b["center"]), np.array(b["worldToCameraR"]), 430)
        np.testing.assert_array_equal(img_a, img_b)
        pan = cameras("pan")[-1]
        np.testing.assert_array_equal(pan["center"], a["center"])
        img_pan = render(quads, np.array(pan["center"]), np.array(pan["worldToCameraR"]), 430)
        self.assertGreater(np.mean(abs(img_a.astype(float)-img_pan)), 20)

    def test_ideal_mirror_keeps_foreground_occlusion_and_reports_exact_region(self):
        quads = scene(); center = np.zeros(3); r = np.eye(3)
        opaque, depth = render(quads, center, r, 430, return_depth=True)
        reflected, mask = render_mirror(quads, center, r, 430)
        self.assertGreater(mask.sum(), 1000)
        self.assertTrue(np.all(depth[mask]>8))
        np.testing.assert_array_equal(reflected[~mask], opaque[~mask])
        self.assertGreater(np.mean(abs(reflected[mask].astype(float)-opaque[mask])), 10)

    def test_fixture_generation_is_new_directory_only_and_preserves_image_hashes(self):
        import hashlib
        with tempfile.TemporaryDirectory() as temp:
            out = pathlib.Path(temp)/"corpus"
            manifest = generate(out, ["frame-drops"])
            self.assertTrue(manifest["qualificationOnly"])
            self.assertEqual(len(manifest["cases"][0]["frames"]), 9)
            for f in manifest["cases"][0]["frames"]:
                self.assertEqual(hashlib.sha256((out/f["file"]).read_bytes()).hexdigest(), f["sha256"])
            self.assertEqual([f["ordinal"] for f in manifest["cases"][0]["frames"]], [0, 1, 2, 5, 6, 7, 9, 10, 11])
            with self.assertRaises(FileExistsError): generate(out, ["static"])

    def test_qualification_alignment_has_explicit_gauge_and_keeps_failed_frames(self):
        solution = fixture()
        gt = [{"ordinal": i, "worldToCameraR": f["camera"]["worldToCameraR"], "worldToCameraT": f["camera"]["worldToCameraT"]} for i, f in enumerate(solution["frames"])]
        join = {f["id"]: i for i, f in enumerate(solution["frames"])}
        result = compare_solution(solution, gt, join)
        self.assertLess(result["trajectoryError"]["normalizedRms"], 1e-12)
        self.assertLess(result["relativeRotationRmsDegrees"], 1e-10)
        solution["frames"][3].update(camera=None, state="unregistered")
        failed = compare_solution(solution, gt, join)
        self.assertEqual(failed["selectedFrames"], 12)
        self.assertEqual(failed["registeredFrames"], 11)
        self.assertEqual(failed["unavailable"][0], {"frameId": "frame-3", "reason": "unregistered"})
        with self.assertRaises(ValueError): compare_solution(solution, gt, {"frame-0": 0})

    def test_collinear_alignment_does_not_invent_absolute_orientation_gauge(self):
        solution = fixture("linear")
        gt = [{"ordinal": i, "worldToCameraR": f["camera"]["worldToCameraR"], "worldToCameraT": f["camera"]["worldToCameraT"]} for i, f in enumerate(solution["frames"])]
        result = compare_solution(solution, gt, {f["id"]: i for i, f in enumerate(solution["frames"])})
        self.assertEqual(result["alignment"]["groundTruthCenterRank"], 1)
        self.assertIsNone(result["absoluteRotationErrorsDegrees"])
        self.assertLess(result["relativeRotationRmsDegrees"], 1e-10)

    def test_reversed_linear_motion_cannot_hide_behind_fitted_world_alignment(self):
        solution = fixture("linear")
        gt = [{"ordinal": i, "worldToCameraR": copy.deepcopy(f["camera"]["worldToCameraR"]),
               "worldToCameraT": copy.deepcopy(f["camera"]["worldToCameraT"])} for i, f in enumerate(solution["frames"])]
        for f in solution["frames"]:
            camera = f["camera"]
            center = -np.array(camera["center"])
            camera["center"] = center.tolist()
            camera["worldToCameraT"] = (-np.array(camera["worldToCameraR"])@center).tolist()
        result = compare_solution(solution, gt, {f["id"]: i for i, f in enumerate(solution["frames"])})
        # A line reversed in the world can align perfectly, but with unchanged
        # camera orientations its relative translation points the wrong way.
        self.assertLess(result["trajectoryError"]["normalizedRms"], 1e-12)
        self.assertLess(result["relativeRotationRmsDegrees"], 1e-10)
        self.assertEqual(len(result["translationDirectionErrorsDegrees"]), 11)
        self.assertTrue(all(row["degrees"] > 179.999 for row in result["translationDirectionErrorsDegrees"]))

    def test_relative_translation_direction_is_independent_of_world_gauge_and_scale(self):
        solution = fixture()
        gt = [{"ordinal": i, "worldToCameraR": copy.deepcopy(f["camera"]["worldToCameraR"]),
               "worldToCameraT": copy.deepcopy(f["camera"]["worldToCameraT"])} for i, f in enumerate(solution["frames"])]
        q = rotation(.7)
        for f in solution["frames"]:
            camera = f["camera"]
            center = 3.2*q@np.array(camera["center"])+np.array([7., -2., 4.])
            r = np.array(camera["worldToCameraR"])@q.T
            camera.update(center=center.tolist(), worldToCameraR=r.tolist(), worldToCameraT=(-r@center).tolist())
        result = compare_solution(solution, gt, {f["id"]: i for i, f in enumerate(solution["frames"])})
        self.assertTrue(all(row["degrees"] < 1e-5 for row in result["translationDirectionErrorsDegrees"]))

    def test_two_view_translation_direction_needs_no_sim3_and_never_bridges_missing_frame(self):
        solution = fixture("linear")
        solution["frames"] = solution["frames"][:3]
        gt = [{"ordinal": i, "worldToCameraR": copy.deepcopy(f["camera"]["worldToCameraR"]),
               "worldToCameraT": copy.deepcopy(f["camera"]["worldToCameraT"])} for i, f in enumerate(solution["frames"])]
        join = {f["id"]: i for i, f in enumerate(solution["frames"])}
        solution["frames"][2].update(state="unregistered", camera=None)
        result = compare_solution(solution, gt, join)
        self.assertIsNone(result["alignment"])
        self.assertEqual(len(result["translationDirectionErrorsDegrees"]), 1)
        self.assertLess(result["translationDirectionErrorsDegrees"][0]["degrees"], 1e-5)
        solution["frames"][1], solution["frames"][2] = solution["frames"][2], solution["frames"][1]
        solution["frames"][0]["ordering"] = 0
        solution["frames"][1]["ordering"] = 1
        solution["frames"][2]["ordering"] = 2
        result = compare_solution(solution, gt, join)
        self.assertEqual(result["translationDirectionErrorsDegrees"], [])


if __name__ == "__main__": unittest.main()
