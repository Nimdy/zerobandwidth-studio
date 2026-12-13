"""SYN-1b rehearsal: the TEST-spiral selection, SYN-1's guards carried unchanged, and the preregistered arc measures.

All HTTP is intercepted (the SYN-1 harness, extended with F4 pair records and solver details); no live address. The fixture
spiral's elevation is lowest at frame 30, so the declared rule must choose frames 0, 4, ... 60.
"""
import contextlib
import importlib.util
import io
import json
import math
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import syn1_lego_http_test as base  # noqa: E402  the SYN-1 harness; its TestCases are not re-exported here
spec = importlib.util.spec_from_file_location("forensics_syn1b_lego", REPO/"scripts/forensics-syn1b-lego.py")
syn1b = importlib.util.module_from_spec(spec); spec.loader.exec_module(syn1b)
driver, core = syn1b.driver, syn1b.core
SELECTED = [f"test:r_{k}" for k in range(0, 61, 4)]


def spiral_archive(root):
    archive = root/"archive"; (archive/"public/nerf_synthetic/lego/test").mkdir(parents=True)
    frames, cameras = [], []
    for k in range(64):
        c2w = base.look_at_c2w(k*3.6, 10 + .002*(k-30)**2)
        data = b"synthetic-test-render-not-decoded" + bytes([k]); path = f"public/nerf_synthetic/lego/test/r_{k}.png"; (archive/path).write_bytes(data)
        rotation, translation, _ = core._w2c_from_blender(c2w)
        cameras.append({"id": f"test:r_{k}", "split": "test", "width": 800, "height": 800, "K": [1111.1, 0, 400, 0, 1111.1, 400, 0, 0, 1],
                        "w2c": [*rotation[0], translation[0], *rotation[1], translation[1], *rotation[2], translation[2], 0, 0, 0, 1],
                        "source": {"path": path, "sha256": base.sha(data), "byteLength": len(data)}})
        frames.append({"file_path": f"./test/r_{k}", "rotation": .1, "transform_matrix": c2w})
    transforms = json.dumps({"camera_angle_x": 0.6911112070083618, "frames": frames}).encode()
    meta = "public/nerf_synthetic/lego/transforms_test.json"; (archive/meta).write_bytes(transforms)
    binding = {"schema": "forensic-research-archive-binding/v1", "id": "lego-30k", "cameras": cameras,
               "cameraMetadata": {"test": {"path": meta, "sha256": base.sha(transforms), "byteLength": len(transforms)}}}
    (root/"binding.json").write_text(json.dumps(binding))
    return archive, root/"binding.json"


class ArcHTTP(base.HTTP):
    """The SYN-1 stand-in plus F4's pair records and solver details. Unregistered photographs and pair inliers are set by the test."""

    def __init__(self, poses, unregistered=(), inliers=lambda a, b: 40 if abs(a-b) == 1 else 6):
        super().__init__(poses); self.missing, self.inliers = set(unregistered), inliers

    def geometry(self, case, selection):
        value = super().geometry(case, selection)
        natives = [r for r in case["receipts"] if r["analyzer"]["id"] == "image-measurements"]
        for frame, native in zip(value["frames"], natives):
            if native["inputs"][0]["sha256"] in self.missing: frame.update(state="unregistered", camera=None, reasons=["No reference pose registered; translation and depth unresolved"])
        frames = value["frames"]
        value["pairs"] = [{"frameA": frames[a]["id"], "frameB": frames[b]["id"], "counts": {"candidate": 900, "accepted": 120, "inliers": self.inliers(a, b), "rejected": 780}}
                          for a in range(len(frames)) for b in range(a+1, len(frames))]
        return value

    def __call__(self, request, timeout=None):
        response = super().__call__(request, timeout)
        body = json.loads(request.data) if request.data and request.get_header("Content-type") == "application/json" else None
        if body and body.get("analyzerId") == "scene-geometry":
            case = self.cases[body["caseId"]]; receipt = case["receipts"][-1]
            receipt["outputs"].append(self.artifact(case, "solver-details.json", {"featureCounts": {str(k+1): 900+k for k in range(16)}}, receipt["attemptId"]))
            receipt["execution"] = {"service": {"commands": [{"wallSeconds": 12.5, "cpuUserSeconds": 12.25, "maxResidentBytes": 2**28}]}}
            receipt.pop("receiptSha256"); receipt["receiptSha256"] = base.canonical(receipt)
        return response


class Syn1b(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(); self.root = pathlib.Path(self.temporary.name)
        archive, binding = spiral_archive(self.root)
        with contextlib.redirect_stdout(io.StringIO()): self.prereg = syn1b.prepare(archive, binding, self.root/"prepared")
        self.prepared = self.root/"prepared"
        oracle = json.loads((self.prepared/core.ORACLE).read_bytes())
        self.poses = {c["sha256"]: (c["worldToCameraR"], c["center"]) for c in oracle["cameras"]}
        self.sha_of = {c["cameraId"]: c["sha256"] for c in oracle["cameras"]}

    def tearDown(self): self.temporary.cleanup()

    def rehearse(self, api, out="run"):
        reads, real_driver, real_core = [], driver.read, core.read
        def recording(fn):
            def read(path, *args, **kwargs): reads.append(pathlib.Path(path).resolve()); return fn(path, *args, **kwargs)
            return read
        hidden = self.root/"oracle-held-outside"; (self.prepared/core.ORACLE).rename(hidden)
        try:
            with patch("urllib.request.OpenerDirector.open", side_effect=api), patch.object(driver.time, "sleep", return_value=None), \
                    patch.object(driver, "read", recording(real_driver)), patch.object(core, "read", recording(real_core)), \
                    contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                code = syn1b.main(["run", "--prepared", str(self.prepared), "--out", str(self.root/out), "--base", "http://127.0.0.1:3001"])
        finally: hidden.rename(self.prepared/core.ORACLE)
        self.assertEqual(code, 0, json.loads((self.root/out/"run.json").read_bytes()).get("error"))
        self.assertNotIn((self.prepared/core.ORACLE).resolve(), reads); self.assertNotIn(hidden.resolve(), reads)
        return syn1b.evaluate(self.prepared, self.root/out)

    def test_spiral_rule_chooses_the_declared_window_supplies_it_in_frame_order_and_states_both_roles(self):
        self.assertEqual(self.prereg["selected"], SELECTED)
        self.assertEqual(self.prereg["experimentId"], "syn1b-lego-30k-dense-arc/v1")
        manifest = json.loads((self.prepared/core.MANIFEST).read_bytes())
        self.assertEqual([i["file"] for i in manifest["images"]], [f"r_{k}.png" for k in range(0, 61, 4)])
        self.assertEqual(len(self.prereg["design"]["adjacentSeparationsDegrees"]), 15)
        self.assertAlmostEqual(self.prereg["design"]["arcLengthDegrees"], sum(self.prereg["design"]["adjacentSeparationsDegrees"]), places=6)
        self.assertIn("not untouched evaluation holdouts", self.prereg["roles"]["syn1b"])
        self.assertIn("centre-based alignment", " ".join(self.prereg["metrics"]))
        self.assertEqual(core.camera_material(manifest) + core.camera_material(self.prereg), [])
        core.run_inputs(self.prepared)  # SYN-1's closed-input guard accepts the SYN-1b preregistration

    def test_syn1_runner_and_its_constants_are_untouched(self):
        self.assertEqual(base.sha((REPO/"scripts/forensics-syn1-lego.py").read_bytes()), self.prereg["sources"]["syn1Sha256"])
        self.assertEqual(self.prereg["sources"]["syn1Sha256"], "e0485ef958cf6238eaca8cff8d46c7e19538712d34861971258a5e1f168165a4", "SYN-1's preregistered runner bytes")
        fresh = importlib.util.module_from_spec(importlib.util.spec_from_file_location("syn1_fresh", REPO/"scripts/forensics-syn1-lego.py"))
        fresh.__spec__.loader.exec_module(fresh)
        self.assertIsNot(fresh, core)
        self.assertEqual((fresh.EXPERIMENT_ID, fresh.MANIFEST, fresh.CASE["title"][:5]), ("syn1-lego-30k-image-only/v1", "syn1-input-manifest.json", "SYN-1"))
        self.assertEqual(base.syn1.EXPERIMENT_ID, "syn1-lego-30k-image-only/v1")
        self.assertNotIn("roles", fresh.PREREGISTRATION_KEYS)
        with self.assertRaises(fresh.Halt): fresh.run_inputs(self.prepared)  # a SYN-1 runner refuses a SYN-1b preregistration

    def test_camera_material_and_calibration_are_still_refused_for_syn1b(self):
        prereg = json.loads((self.prepared/core.PREREGISTRATION).read_bytes())
        for mutate in (lambda p: p["design"].update(worldToCameraR=[[1, 0, 0]]), lambda p: p["arms"][2]["policy"].update(intrinsicsMode="analyst-calibration", calibrationEvidenceId=base.uid(9))):
            changed = json.loads(json.dumps(prereg)); mutate(changed)
            (self.prepared/core.PREREGISTRATION).write_bytes(driver.encoded(changed))
            with self.assertRaises(driver.Halt): core.run_inputs(self.prepared)
        (self.prepared/core.PREREGISTRATION).write_bytes(driver.encoded(prereg)); core.run_inputs(self.prepared)

    def test_arc_measures_separate_unsupported_pairs_from_support_the_mapper_left_out(self):
        missing = {self.sha_of[SELECTED[6]], self.sha_of[SELECTED[7]]}
        api = ArcHTTP(self.poses, missing, inliers=lambda a, b: (5 if {a, b} == {6, 7} else 40) if abs(a-b) == 1 else 6)
        result, measures = self.rehearse(api)
        arm = next(a for a in measures["arms"] if a["id"] == "A-default")
        self.assertEqual(arm["distribution"]["registered"], 14)
        self.assertEqual(arm["distribution"]["registeredPositions"], [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14, 15, 16])
        self.assertTrue(arm["distribution"]["startRegionRegistered"] and arm["distribution"]["endRegionRegistered"])
        self.assertEqual(arm["distribution"]["longestUnregisteredRun"], 2)
        self.assertEqual(arm["adjacencySummary"], {"supported": 14, "of": 15, "longestSupportedChain": 8, "supportedWithUnregisteredCamera": 2, "unsupported": 1})
        both = [r for r in arm["adjacency"] if r["bothRegistered"]]
        self.assertEqual(len(both), 12)
        self.assertLess(max(r["relativeRotationErrorDegrees"] for r in both), 1e-6)
        self.assertLess(max(r["translationDirectionErrorDegrees"] for r in both), 1e-5)
        self.assertEqual(arm["alignmentSpread"]["cameras"], 14)
        self.assertEqual(arm["featureSupport"]["retainedFeatures"][SELECTED[0]], 900)
        self.assertEqual(arm["performance"]["wallSeconds"], 12.5)
        self.assertEqual((arm["category"], measures["decision"]["category"]), ("STRONG IMPROVEMENT", "STRONG IMPROVEMENT"))
        self.assertLess(result["arms"][0]["metrics"]["trajectoryError"]["maxRelative"], 1e-9)
        self.assertEqual(result["experimentId"], "syn1b-lego-30k-dense-arc/v1")

    def test_decision_categories_follow_the_preregistered_rules(self):
        cases = [  # (unregistered photographs, registered count, expected category)
            (SELECTED[3:], 3, "NO MATERIAL IMPROVEMENT"),
            (SELECTED[8:], 8, "PARTIAL IMPROVEMENT"),
            (SELECTED[:4], 12, "PARTIAL IMPROVEMENT"),  # twelve, but none in the start region: not distributed
        ]
        for index, (missing_ids, registered, category) in enumerate(cases):
            with self.subTest(registered=registered, category=category):
                _, measures = self.rehearse(ArcHTTP(self.poses, {self.sha_of[i] for i in missing_ids}), out=f"run-{index}")
                arm = next(a for a in measures["arms"] if a["id"] == "A-default")
                self.assertEqual((arm["distribution"]["registered"], arm["category"]), (registered, category), arm["distribution"])
        self.assertEqual((arm["distribution"]["startRegionRegistered"], arm["distribution"]["distributed"]), (False, False))

    def test_the_oracle_stays_closed_until_every_arm_is_terminal(self):
        self.rehearse(ArcHTTP(self.poses))
        state_file = self.root/"run/run.json"; state = json.loads(state_file.read_bytes())
        state["cases"][0]["status"] = "ready"; state_file.write_bytes(driver.encoded(state))
        with self.assertRaises(driver.Halt): syn1b.evaluate(self.prepared, self.root/"run")


if __name__ == "__main__": unittest.main()
