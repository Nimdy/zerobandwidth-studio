"""Numerical/authority tests use declared synthetic poses, not solver qualification."""
import copy
import ast
import hashlib
import json
import math
import pathlib
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from geometry_math import (THRESHOLDS_V1, SENSITIVITY_AXES, analyze_trajectory, align_similarity,
                           bounded_sensitivity_plan, camera_center, camera_to_world, fit_line_plane,
                           rotation_degrees, to_trajectory, validate_rotation, world_to_camera)


def rotation(angle):
    c, s = math.cos(angle), math.sin(angle)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def fixture(kind="arc", n=12):
    frames = []
    for index, q in enumerate(np.linspace(-.6, .6, n)):
        center = np.array([5*math.sin(q), 0., 5*(1-math.cos(q))]) if kind in ("arc", "partial") else np.array([q, 0., 0.])
        if kind == "partial":
            q /= 8
            center = np.array([5*math.sin(q), 0., 5*(1-math.cos(q))])
        if kind == "general": center = np.array([q, .3*math.sin(q*8), q*q])
        if kind in ("rotation", "collapsed"): center[:] = 0
        r = rotation(q)
        camera = {"worldToCameraR": r.tolist(), "worldToCameraT": (-r@center).tolist(), "center": center.tolist(),
                  "trackCount": 50, "reprojectionRmsPx": .2,
                  "model": "PINHOLE", "params": [430., 430., 256., 192.],
                  "intrinsicsSource": {"status": "known", "source": "synthetic mathematical fixture only", "uncertainty": "exact fixture"}}
        if kind == "rotation": camera.update(worldToCameraT=None, center=None)
        frames.append({"id": f"frame-{index}", "ordering": index, "state": "registered", "camera": camera,
                       "pts": str(index), "timeBaseNumerator": "1", "timeBaseDenominator": "12"})
    return {"schema": "forensic-geometry/v1", "coordinateSystem": {"handedness": "right", "cameraAxes": "x-right-y-down-z-forward", "poseConvention": "world-to-camera", "scale": "relative"},
            "chronology": "timed", "frames": frames, "points": [], "pairs": [], "diagnostics": [], "limitations": [],
            "support": {"connectedComponents": 1, "medianTriangulationAngleDegrees": None if kind == "rotation" else 4.,
                        "rotationOnly": kind == "rotation", "staticSceneSupport": "supported", "intrinsicsStable": True,
                        "degeneracies": ["pure-rotation"] if kind == "rotation" else []}}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def analyze(solution, variants=None):
    if variants is None:
        # Identity variants here validate mathematical plumbing only. The artifact
        # thresholds still say provisional; this is NOT five reference solves.
        variants = [copy.deepcopy(solution) for _ in SENSITIVITY_AXES]
    runs = [{"axis": axis, "solution": variant, "geometrySha256": digest(variant), "parametersSha256": hashlib.sha256(axis.encode()).hexdigest()}
            for axis, variant in zip(SENSITIVITY_AXES, variants)]
    return analyze_trajectory(solution, digest(solution), runs)


class GeometryMath(unittest.TestCase):
    def test_world_camera_roundtrip_and_center_is_not_stored_translation(self):
        r, c = rotation(.73), np.array([3., -2., 5.])
        t = -r@c
        self.assertGreater(np.linalg.norm(t-c), 1)
        np.testing.assert_allclose(camera_center(r, t), c, atol=1e-12)
        points = np.array([[0., 0., 0.], [3., 2., 9.], [-2., 8., 1.]])
        np.testing.assert_allclose(camera_to_world(world_to_camera(points, r, t), r, t), points, atol=1e-12)
        np.testing.assert_allclose(world_to_camera(c[None, :], r, t), 0, atol=1e-12)

    def test_so3_near_zero_pi_and_non_rotation_refusal(self):
        self.assertAlmostEqual(rotation_degrees(np.eye(3), rotation(math.pi)), 180)
        self.assertAlmostEqual(rotation_degrees(np.eye(3), rotation(1e-8)), math.degrees(1e-8), places=10)
        for invalid in (np.diag([1., 1., -1.]), np.eye(3)*2, np.full((3, 3), np.nan)):
            with self.assertRaises(ValueError): validate_rotation(invalid)

    def test_exact_arc_line_plane_circle_and_timed_so3(self):
        result = analyze(fixture())
        self.assertEqual(result["classification"]["label"], "arc-like")
        self.assertEqual(result["classification"]["status"], "provisional")
        self.assertAlmostEqual(result["models"]["arc"]["radius"], 5., places=10)
        self.assertAlmostEqual(result["models"]["arc"]["angularSweepDegrees"], math.degrees(1.2), places=10)
        self.assertLess(result["models"]["arc"]["residuals"]["normalizedRms"], 1e-12)
        self.assertGreater(result["models"]["line"]["residuals"]["normalizedRms"], .1)
        self.assertAlmostEqual(result["rotations"]["totalDegrees"], math.degrees(1.2), places=9)
        self.assertAlmostEqual(result["metrics"]["selectedDurationSeconds"], 11/12)
        self.assertAlmostEqual(result["rotations"]["increments"][0]["rateDegreesPerSecond"], math.degrees(1.2/11)*12)

    def test_linear_camera_path_does_not_acquire_an_arc(self):
        result = analyze(fixture("linear"))
        self.assertEqual(result["classification"]["label"], "linear")
        self.assertIsNone(result["models"]["arc"])
        self.assertAlmostEqual(result["metrics"]["pathEfficiency"], 1.)

    def test_pure_rotation_has_no_invented_center_or_translation(self):
        result = analyze(fixture("rotation"))
        self.assertEqual(result["classification"]["label"], "rotation-dominant")
        self.assertIsNone(result["models"]["arc"])
        self.assertIsNone(result["metrics"]["pathLengthRelative"])
        self.assertTrue(all(row["center"] is None for row in result["observed"]))
        self.assertGreater(result["rotations"]["totalDegrees"], 60)
        value = fixture("rotation"); value["support"]["degeneracies"] = ["translation-and-depth-unobservable"]
        self.assertEqual(analyze(value)["classification"]["label"], "rotation-dominant")

    def test_unsupported_baseline_and_variants_do_not_claim_measured_instability(self):
        value = fixture(); value["support"]["staticSceneSupport"] = "unknown"
        result = analyze(value)
        self.assertEqual(result["classification"]["status"], "insufficient")
        self.assertIsNone(result["sensitivity"]["stable"])
        self.assertTrue(all(row["stable"] is None for row in result["sensitivity"]["runs"]))

    def test_collapsed_centers_do_not_prove_rotation_or_stationarity(self):
        result = analyze(fixture("collapsed"))
        self.assertEqual(result["classification"]["label"], "insufficient-evidence")
        self.assertIsNone(result["models"]["arc"])

    def test_short_partial_arc_is_not_promoted_despite_zero_circle_residual(self):
        result = analyze(fixture("partial"))
        self.assertNotEqual(result["classification"]["label"], "arc-like")
        self.assertLess(result["models"]["arc"]["angularSweepDegrees"], 20)

    def test_general_nonplanar_curve_stays_general(self):
        result = analyze(fixture("general"))
        self.assertEqual(result["classification"]["label"], "general-curve")
        self.assertGreater(result["models"]["plane"]["residuals"]["normalizedRms"], .03)

    def test_similarity_gauge_preserves_classification_and_normalized_residuals(self):
        original = fixture()
        transformed = copy.deepcopy(original)
        q = rotation(.47)
        for frame in transformed["frames"]:
            camera = frame["camera"]
            center = 27*np.array(camera["center"])@q + [400., -900., 17.]
            r = np.array(camera["worldToCameraR"])@q
            camera.update(center=center.tolist(), worldToCameraR=r.tolist(), worldToCameraT=(-r@center).tolist())
        a, b = analyze(original), analyze(transformed)
        self.assertEqual(a["classification"]["label"], b["classification"]["label"])
        self.assertAlmostEqual(b["models"]["arc"]["radius"], 27*a["models"]["arc"]["radius"], places=8)
        self.assertAlmostEqual(a["models"]["line"]["residuals"]["normalizedRms"], b["models"]["line"]["residuals"]["normalizedRms"], places=10)

    def test_circle_residual_includes_out_of_plane_error(self):
        value = fixture()
        for index, frame in enumerate(value["frames"]):
            c = np.array(frame["camera"]["center"])
            c[1] = .8*(-1)**index
            frame["camera"]["center"] = c.tolist()
            frame["camera"]["worldToCameraT"] = (-np.array(frame["camera"]["worldToCameraR"])@c).tolist()
        result = analyze(value)
        self.assertNotEqual(result["classification"]["label"], "arc-like")
        self.assertGreater(result["models"]["arc"]["residuals"]["rms"], .5)

    def test_unordered_and_ordered_photos_never_invent_time(self):
        for chronology in ("unordered", "ordered"):
            value = fixture(); value["chronology"] = chronology
            for frame in value["frames"]:
                frame.update(pts=None, timeBaseNumerator=None, timeBaseDenominator=None)
            result = analyze(value)
            self.assertIsNone(result["metrics"]["selectedDurationSeconds"])
            self.assertTrue(all(row["timeSeconds"] is None for row in result["observed"]))
            if chronology == "unordered":
                self.assertEqual(result["classification"]["label"], "insufficient-evidence")
                self.assertIsNone(result["models"]["arc"])

    def test_exact_huge_pts_uses_relative_rational_difference_without_float_cancellation(self):
        value = fixture()
        for index, frame in enumerate(value["frames"]): frame["pts"] = str(900719925474099100000+index)
        result = analyze(value)
        self.assertAlmostEqual(result["observed"][1]["timeSeconds"], 1/12)
        self.assertAlmostEqual(result["metrics"]["selectedDurationSeconds"], 11/12)

    def test_pose_corruption_and_nonmonotonic_time_are_refused(self):
        for field, change in (("center", [99, 99, 99]), ("worldToCameraT", None)):
            value = fixture(); value["frames"][0]["camera"][field] = change
            with self.assertRaises(ValueError): analyze(value)
        value = fixture(); value["frames"][3]["pts"] = value["frames"][2]["pts"]
        with self.assertRaises(ValueError): analyze(value)

    def test_registration_gaps_are_visible_and_not_bridged_in_motion_sums(self):
        value = fixture("linear")
        value["frames"][5].update(camera=None, state="unregistered", reasons=["lost support"])
        result = analyze(value)
        self.assertEqual(result["metrics"]["registrationGaps"], ["frame-5"])
        self.assertEqual(len(result["rotations"]["increments"]), 9)
        self.assertEqual(len(result["metrics"]["segmentLengthsRelative"]), 9)
        self.assertIsNone(result["metrics"]["pathEfficiency"])

    def test_intentional_policy_subsampling_is_not_failed_registration(self):
        value = fixture("linear")
        for index, frame in enumerate(value["frames"]):
            if index%2: frame.update(camera=None, state="rejected", reasons=["explicit subsampling policy"])
        result = analyze(value)
        self.assertEqual(result["classification"]["label"], "linear")
        self.assertEqual(result["metrics"]["sourceFrames"], 12)
        self.assertEqual(result["metrics"]["selectedFrames"], 6)
        self.assertEqual(result["metrics"]["registrationFraction"], 1)
        self.assertEqual(len(result["metrics"]["policyExcludedFrames"]), 6)
        self.assertEqual(result["metrics"]["registrationGaps"], [])
        self.assertEqual(len(result["rotations"]["increments"]), 5)
        self.assertAlmostEqual(result["rotations"]["increments"][0]["elapsedSeconds"], 2/12)

    def test_missing_support_and_all_named_degeneracies_abstain_but_keep_fits(self):
        for mutation in ({"medianTriangulationAngleDegrees": .02}, {"connectedComponents": 2}, {"staticSceneSupport": "unknown"},
                         {"intrinsicsStable": False}, {"degeneracies": ["homography-dominant"]}, {"degeneracies": ["repeated-texture"]}):
            value = fixture(); value["support"].update(mutation)
            result = analyze(value)
            self.assertEqual(result["classification"]["label"], "insufficient-evidence")
            self.assertIsNotNone(result["models"]["arc"])

    def test_no_sensitivity_results_is_not_a_stability_claim(self):
        value = fixture()
        result = analyze_trajectory(value, digest(value))
        self.assertEqual(result["classification"]["label"], "insufficient-evidence")
        self.assertEqual(result["classification"]["candidate"], "arc-like")
        self.assertIsNone(result["sensitivity"]["stable"])

    def test_one_flip_among_five_real_inputs_downgrades_path(self):
        value = fixture()
        variants = [copy.deepcopy(value) for _ in SENSITIVITY_AXES]
        variants[2] = fixture("linear")
        result = analyze(value, variants)
        self.assertEqual(result["classification"]["status"], "unstable")
        self.assertEqual(result["classification"]["label"], "insufficient-evidence")
        self.assertFalse(result["sensitivity"]["runs"][2]["stable"])

    def test_rotation_only_sensitivity_must_agree_on_rotations_not_only_label(self):
        value = fixture("rotation")
        variants = [copy.deepcopy(value) for _ in SENSITIVITY_AXES]
        for index, frame in enumerate(variants[1]["frames"]):
            frame["camera"]["worldToCameraR"] = rotation(index*.2).tolist()
        result = analyze(value, variants)
        self.assertEqual(result["classification"]["status"], "unstable")
        self.assertGreater(result["sensitivity"]["runs"][1]["maximumRelativeRotationErrorDegrees"], 5)

    def test_small_motion_to_scene_depth_abstains_under_any_relative_scale(self):
        for scale in (1e-6, 1., 1e6):
            value = fixture("linear")
            for frame in value["frames"]:
                c = np.array(frame["camera"]["center"])*scale
                frame["camera"]["center"] = c.tolist()
                frame["camera"]["worldToCameraT"] = (-np.array(frame["camera"]["worldToCameraR"])@c).tolist()
            value["points"] = [{"xyz": [0., 0., 10000*scale]}]
            result = analyze(value)
            self.assertEqual(result["classification"]["label"], "insufficient-evidence")
            self.assertLess(result["metrics"]["translationSceneDepthRatio"], .002)

    def test_similarity_alignment_does_not_allow_reflection(self):
        p = np.array([[0., 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [2, 3, 1]])
        q = p@rotation(.4)*2+[4, 5, 6]
        result = align_similarity(p, q)
        self.assertLess(result["rms"], 1e-12)
        self.assertAlmostEqual(result["scale"], 2)
        reflected = p*np.array([-1, 1, 1])
        self.assertGreater(align_similarity(p, reflected)["rms"], .1)

    def test_bounded_plan_is_declarative_no_solver_execution_or_gt(self):
        plan = bounded_sensitivity_plan([f"frame-{i}" for i in range(12)])
        self.assertEqual(plan["maximumAdditionalSolves"], 5)
        self.assertEqual([r["axis"] for r in plan["runs"]], list(SENSITIVITY_AXES))
        self.assertEqual(plan["runs"][0]["policy"]["frameIds"], ["frame-0", "frame-2", "frame-4", "frame-6", "frame-8", "frame-10", "frame-11"])
        with self.assertRaises(ValueError): bounded_sensitivity_plan(["same"]*6)

    def test_config_bounds_nonfinite_hashes_and_input_immutability(self):
        value = fixture(); before = copy.deepcopy(value)
        result = analyze(value)
        self.assertEqual(value, before)
        json.dumps(result, allow_nan=False)
        with self.assertRaises(ValueError): analyze_trajectory(value, "not-a-hash")
        altered = dict(THRESHOLDS_V1, minArcSweepDegrees=1)
        with self.assertRaises(ValueError): analyze_trajectory(value, digest(value), threshold_config=altered)
        value["frames"][0]["camera"]["worldToCameraR"][0][0] = True
        with self.assertRaises(ValueError): analyze(value)
        with self.assertRaises(ValueError): validate_rotation([[True, 0, 0], [0, 1, 0], [0, 0, 1]])
        valid = fixture()
        run = {"axis": SENSITIVITY_AXES[0], "solution": valid, "geometrySha256": "a"*64, "parametersSha256": "b"*64}
        with self.assertRaisesRegex(ValueError, "differs from the recorded"): analyze_trajectory(valid, digest(valid), [run])

    def test_retained_center_rounding_is_preserved_after_convention_check(self):
        value = fixture()
        c = value["frames"][0]["camera"]["center"]
        c[0] = float(np.nextafter(c[0], 0))
        result = analyze(value)
        self.assertEqual(result["observed"][0]["center"], c)

    def test_first_class_trajectory_preserves_exact_time_orientation_and_unknown_centers(self):
        value = fixture("rotation")
        value["frames"][4].update(camera=None, state="unregistered", reasons=["weak support"])
        path = analyze(value)
        trajectory = to_trajectory(value, path)
        self.assertEqual(trajectory["sourceGeometrySha256"], digest(value))
        self.assertEqual(trajectory["registeredFrames"][2]["pts"], "2")
        self.assertEqual(trajectory["registeredFrames"][2]["worldToCameraR"], value["frames"][2]["camera"]["worldToCameraR"])
        self.assertTrue(all(f["center"] is None for f in trajectory["registeredFrames"]))
        self.assertEqual(trajectory["registrationGaps"][0]["frameId"], "frame-4")
        self.assertFalse(trajectory["scaleStatus"]["physicalSpeedAvailable"])
        corrupt = copy.deepcopy(path); corrupt["metrics"]["pathLengthRelative"] = 999
        with self.assertRaisesRegex(ValueError, "do not describe"): to_trajectory(value, corrupt)

    def test_source_caveats_survive_standalone_path_trajectory_and_receipt_projection(self):
        value = fixture()
        model_limit = "One pose per frame assumes a global shutter and negligible motion during exposure; exposure integration and rolling shutter can violate this model and are not detected or excluded by this analysis."
        caveats = ["Acquired calibration is an analyst claim, not independently verified.",
                   "Fixed focal lengths do not establish absence of zoom.",
                   "Relative reconstruction scale; no metres or physical speed."]
        value["limitations"] = caveats + [caveats[0]]
        before = copy.deepcopy(value)
        path = analyze(value)
        trajectory = to_trajectory(value, path)
        for result in (path, trajectory):
            self.assertEqual(result["limitations"][:3], caveats)
            self.assertEqual(len(result["limitations"]), len(set(result["limitations"])))
            self.assertEqual(result["limitations"].count(model_limit), 1)
        self.assertEqual(value, before)
        self.assertEqual(path["classification"]["label"], "arc-like")

        # Execute the existing adapter's receipt-finding projection over actual
        # serialized math outputs. Only the bounded process runner is replaced.
        tree = ast.parse((pathlib.Path(__file__).resolve().parents[1]/"geometry_adapter.py").read_text())
        owner = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "analyze_geometry")
        namespace = {"read_json": lambda p, bound: json.loads(pathlib.Path(p).read_bytes())}
        exec(compile(ast.Module(body=[owner], type_ignores=[]), "geometry_adapter.py", "exec"), namespace)
        with tempfile.TemporaryDirectory() as directory:
            class Runner:
                request = {"analyzer": {"id": "arc-analysis"}, "parameters": {
                    "policy": {"version": "trajectory-thresholds/v1"}, "geometrySha256": digest(value), "sensitivitySha256": "b"*64}}
                output_roles = {}
                def json_report(self, name, report):
                    p = self.directory/name; p.write_text(json.dumps(report)); return p
                def run(self, tool, args, input_file, outputs, **kwargs):
                    self.json_report(outputs[0], path); self.json_report(outputs[1], trajectory)
            runner = Runner(); runner.directory = pathlib.Path(directory)
            findings, limitations = namespace["analyze_geometry"](runner, {})
            self.assertEqual(limitations[:3], caveats)
            self.assertEqual(findings[0]["limitations"][:3], caveats)
            self.assertEqual(findings[0]["limitations"].count(model_limit), 1)
            self.assertEqual(findings[0]["kind"], "inference")
            self.assertEqual(findings[0]["value"], "arc-like")

    def test_source_limitations_match_bounded_string_schema_without_rewriting(self):
        for invalid in (None, "text", [False], [""], ["  "], ["line\nbreak"], ["x"*4097], ["\U0001f642"*2049], ["valid"]*257):
            value = fixture(); value["limitations"] = invalid
            with self.subTest(value=repr(invalid)[:60]), self.assertRaisesRegex(ValueError, "limitation"):
                analyze(value)
        value = fixture(); value["limitations"] = ["  Exact spacing stays  ", "\U0001f642"*2048]
        self.assertEqual(analyze(value)["limitations"][:2], value["limitations"])


if __name__ == "__main__": unittest.main()
