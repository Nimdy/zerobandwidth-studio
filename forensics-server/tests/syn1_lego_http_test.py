"""SYN-1 leakage and rehearsal tests. All HTTP is intercepted; no live address.

What these prove: the reconstruction phase reads only image bytes and closed
policies, never the generator cameras; every request the analyzers receive is
free of camera geometry; F4's own parameter boundary refuses pose material;
and the oracle comparison is reached only after the run, joined through image
bytes, with its alignment convention checked against a known Sim(3).
"""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import math
import pathlib
import sys
import tempfile
import unittest
import urllib.parse
from unittest.mock import patch

REPO = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("forensics_syn1_lego", REPO/"scripts/forensics-syn1-lego.py")
syn1 = importlib.util.module_from_spec(spec); spec.loader.exec_module(syn1)
driver = syn1.driver
sys.path.insert(0, str(REPO/"forensics-server"))
import geometry_policy  # noqa: E402  production F4 parameter boundary
from protocol import Refusal  # noqa: E402


def uid(n): return f"00000000-0000-4000-8000-{n:012d}"
def sha(data): return hashlib.sha256(data).hexdigest()
def canonical(value): return sha(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode())
def matmul(a, b): return [[sum(a[i][k]*b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]
def transpose(a): return [list(r) for r in zip(*a)]
def apply(a, v): return [sum(a[i][k]*v[k] for k in range(3)) for i in range(3)]


def look_at_c2w(azimuth, elevation, radius=4.0):
    """Blender camera-to-world for a camera on a sphere looking at the origin (camera looks down -Z, Y up)."""
    a, e = math.radians(azimuth), math.radians(elevation)
    c = [radius*math.cos(e)*math.cos(a), radius*math.cos(e)*math.sin(a), radius*math.sin(e)]
    z = [v/radius for v in c]
    x = [-z[1], z[0], 0.0]; n = math.sqrt(x[0]**2+x[1]**2); x = [v/n for v in x]
    y = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]]
    return [[x[i], y[i], z[i], c[i]] for i in range(3)] + [[0, 0, 0, 1]]


def fixture_archive(root):
    """32 TRAIN cameras: even frames on a 30-degree ring every 22.5 degrees, odd frames at 60 degrees between them."""
    archive = root/"archive"; (archive/"public/nerf_synthetic/lego/train").mkdir(parents=True)
    frames, cameras = [], []
    for index in range(32):
        c2w = look_at_c2w(index*11.25, 30 if index % 2 == 0 else 60)
        data = b"synthetic-render-bytes-not-decoded-here" + bytes([index])
        path = f"public/nerf_synthetic/lego/train/r_{index}.png"; (archive/path).write_bytes(data)
        rotation, translation, _ = syn1._w2c_from_blender(c2w)
        cameras.append({"id": f"train:r_{index}", "split": "train", "width": 800, "height": 800, "K": [1111.1, 0, 400, 0, 1111.1, 400, 0, 0, 1],
                        "w2c": [*rotation[0], translation[0], *rotation[1], translation[1], *rotation[2], translation[2], 0, 0, 0, 1],
                        "source": {"path": path, "sha256": sha(data), "byteLength": len(data)}})
        frames.append({"file_path": f"./train/r_{index}", "rotation": 0.1, "transform_matrix": c2w})
    transforms = json.dumps({"camera_angle_x": 0.6911112070083618, "frames": frames}).encode()
    meta = "public/nerf_synthetic/lego/transforms_train.json"; (archive/meta).write_bytes(transforms)
    binding = {"schema": "forensic-research-archive-binding/v1", "id": "lego-30k", "cameras": cameras,
               "cameraMetadata": {"train": {"path": meta, "sha256": sha(transforms), "byteLength": len(transforms)}}}
    (root/"binding.json").write_text(json.dumps(binding))
    return archive, root/"binding.json"


# Known Sim(3) from the fake reconstruction frame to the oracle frame: x_oracle = S * x_rec @ Q + T.
S, T = 0.5, [1.0, 2.0, 3.0]
Q = [[math.cos(.5), -math.sin(.5), 0], [math.sin(.5), math.cos(.5), 0], [0, 0, 1]]


class Response(io.BytesIO):
    status = 200
    def __enter__(self): return self
    def __exit__(self, *_args): self.close()


class HTTP:
    """Cockpit HTTP stand-in. The test, not the runner, gives it the oracle poses it needs to fabricate geometry."""

    def __init__(self, poses_by_sha, unregistered_sha=None):
        self.poses, self.unregistered = poses_by_sha, unregistered_sha
        self.calls, self.cases, self.bytes, self.counter = [], {}, {}, 0
        self.revisions = {n: {"id": n, "version": "1", "implementationSha256": "a"*64, "environmentSha256": "b"*64} for n in driver.STAGES}

    def new_id(self): self.counter += 1; return uid(self.counter)

    def artifact(self, case, name, value, attempt_id):
        data = json.dumps(value, separators=(",", ":"), sort_keys=True).encode()
        artifact = {"id": self.new_id(), "sha256": sha(data), "byteLength": len(data), "role": "analysis-report", "storage": "derived", "objectKey": sha(data)}
        self.bytes[artifact["id"]] = data; case["derivations"].append({"attemptId": attempt_id, "output": artifact, "outputName": name})
        return artifact

    def geometry(self, case, selection_receipt):
        frames, points = [], []
        natives = [r for r in case["receipts"] if r["analyzer"]["id"] == "image-measurements"]
        for ordering, native in enumerate(natives):
            original = native["inputs"][0]["sha256"]; frame = {"id": native["id"]+":0", "sourceIdentity": {"receiptId": native["id"]},
                                                                "ordering": ordering, "state": "registered", "reasons": [], "camera": None}
            if original == self.unregistered:
                frame.update(state="unregistered", reasons=["No reference pose registered; translation and depth unresolved"])
            else:
                rotation, centre = self.poses[original]
                rec_centre = [v/S for v in apply(Q, [centre[i]-T[i] for i in range(3)])]
                rec_rotation = matmul(rotation, transpose(Q))
                frame["camera"] = {"model": "PINHOLE", "params": [960.0, 960.0, 400.0, 400.0], "worldToCameraR": rec_rotation,
                                   "worldToCameraT": [-v for v in apply(rec_rotation, rec_centre)], "center": rec_centre, "trackCount": 50, "reprojectionRmsPx": .4}
            frames.append(frame)
        points = [{"id": "1", "xyz": [0.0, 0.0, 0.0], "trackLength": 3}, {"id": "2", "xyz": [.2, -.4, .6], "trackLength": 4}]
        return {"schema": "forensic-geometry/v1", "frames": frames, "points": points, "support": {"connectedComponents": 1}, "diagnostics": ["fixture"]}

    def __call__(self, request, timeout=None):
        route = urllib.parse.urlsplit(request.full_url).path; method = request.get_method()
        body = json.loads(request.data) if request.data and request.get_header("Content-type") == "application/json" else None
        self.calls.append((method, route, body, request.data if body is None else None))
        if route == "/api/queue": value = {"items": []}
        elif route == "/api/system": value = {"busy": None}
        elif route == "/api/forensics/analyzers":
            value = {"service": {"available": True}, "analyzers": [{"id": k, "available": True, "revision": v} for k, v in self.revisions.items()]}
        elif route == "/api/forensics/cases" and method == "POST":
            case_id = self.new_id(); value = {"case": {"id": case_id, **body}}
            self.cases[case_id] = {"case": value["case"], "evidence": [], "experiments": [], "attempts": [], "receipts": [], "derivations": []}
        elif route.endswith("/evidence") and method == "POST":
            case_id = route.split("/")[-2]; data = request.data
            artifact = {"id": self.new_id(), "sha256": sha(data), "byteLength": len(data), "role": "encoded-original", "storage": "originals", "objectKey": sha(data)}
            evidence = {"id": self.new_id(), "caseId": case_id, "original": artifact}; self.cases[case_id]["evidence"].append(evidence); value = {"evidence": evidence}
        elif route == "/api/forensics/experiments" and method == "POST":
            case = self.cases[body["caseId"]]; analyzer = body["analyzerId"]; attempt_id = body["idempotencyKey"]; experiment_id = self.new_id()
            if analyzer == "image-measurements":
                evidence = next(e for e in case["evidence"] if e["id"] == body["evidenceId"]); parents = [evidence["original"]]
            else:
                sources = [next(r for r in case["receipts"] if r["id"] == rid) for rid in body["sourceReceiptIds"]]
                parents = [a for r in sources for a in r["outputs"]]; evidence = case["evidence"][0]
            experiment = {"schema": "forensic-experiment/v1", "id": experiment_id, "caseId": body["caseId"],
                          "inputs": [{"evidenceId": evidence["id"], "artifact": a, "role": "source", "ordinal": i} for i, a in enumerate(parents)],
                          "analyzer": self.revisions[analyzer], "parameters": body["parameters"] if analyzer == "image-measurements" else {"policy": body["parameters"]},
                          "resources": {"ramBytes": 2147483648, "scratchBytes": 268435456, "threads": 1, "timeoutSeconds": 300, "gpu": False}, "createdAt": "2026-11-08T00:00:00.000Z"}
            experiment["parametersSha256"] = canonical(experiment["parameters"]); experiment["specSha256"] = canonical(experiment)
            attempt = {"id": attempt_id, "experimentId": experiment_id, "caseId": body["caseId"], "status": "queued", "details": {}, "_reads": 0}
            case["experiments"].append(experiment); case["attempts"].append(attempt)
            if analyzer == "image-measurements": outputs = [self.artifact(case, "report.json", {"frames": [{"decodedOrdinal": 0}]}, attempt_id)]
            elif analyzer == "frame-selection": outputs = [self.artifact(case, "selection.json", {"schema": "forensic-frame-selection/v1"}, attempt_id)]
            else: outputs = [self.artifact(case, "geometry.json", self.geometry(case, None), attempt_id)]
            receipt = {"schema": "forensic-receipt/v1", "id": attempt_id, "caseId": body["caseId"], "experimentId": experiment_id, "attemptId": attempt_id,
                       "specSha256": experiment["specSha256"], "inputs": parents, "analyzer": self.revisions[analyzer], "environmentSha256": "b"*64,
                       "execution": {"fixture": True}, "outputs": outputs, "findings": [], "limitations": ["HTTP rehearsal only"], "completion": "complete",
                       "sealedAt": "2026-11-08T00:00:01.000Z"}
            receipt["receiptSha256"] = canonical(receipt); case["receipts"].append(receipt)
            value = {"experiment": experiment, "attempt": {k: v for k, v in attempt.items() if not k.startswith("_")}, "replayed": False}
        elif route.startswith("/api/forensics/cases/") and method == "GET":
            case = self.cases[route.split("/")[-1]]
            for attempt in case["attempts"]: attempt["_reads"] += 1; attempt["status"] = "running" if attempt["_reads"] == 1 else "succeeded"
            value = copy.deepcopy(case); value["attempts"] = [{k: v for k, v in a.items() if not k.startswith("_")} for a in value["attempts"]]
        elif route.startswith("/api/forensics/artifacts/") and method == "GET": return Response(self.bytes[route.split("/")[-1]])
        else: raise AssertionError("Unexpected route " + method + " " + route)
        return Response(json.dumps(value, separators=(",", ":")).encode())


class Syn1(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(); self.root = pathlib.Path(self.temporary.name)
        self.archive, self.binding = fixture_archive(self.root)
        with contextlib.redirect_stdout(io.StringIO()): self.prereg = syn1.prepare(self.archive, self.binding, self.root/"prepared")
        self.prepared = self.root/"prepared"

    def tearDown(self): self.temporary.cleanup()

    def oracle_poses(self):
        oracle = json.loads((self.prepared/syn1.ORACLE).read_bytes())
        return {c["sha256"]: (c["worldToCameraR"], c["center"]) for c in oracle["cameras"]}

    def rehearse(self, api):
        reads, real_driver_read, real_syn1_read = [], driver.read, syn1.read
        def recording(module_read):
            def read(path, *args, **kwargs): reads.append(pathlib.Path(path).resolve()); return module_read(path, *args, **kwargs)
            return read
        # The oracle is moved out of the prepared directory for the whole run as well as watched.
        hidden = self.root/"oracle-held-outside"; (self.prepared/syn1.ORACLE).rename(hidden)
        try:
            with patch("urllib.request.OpenerDirector.open", side_effect=api), patch.object(driver.time, "sleep", return_value=None), \
                    patch.object(driver, "read", recording(real_driver_read)), patch.object(syn1, "read", recording(real_syn1_read)), \
                    contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                code = syn1.main(["run", "--prepared", str(self.prepared), "--out", str(self.root/"run"), "--base", "http://127.0.0.1:3001"])
        finally: hidden.rename(self.prepared/syn1.ORACLE)
        return code, reads

    def test_ring_rule_picks_the_designed_ring_and_supplies_it_in_frame_order(self):
        self.assertEqual(self.prereg["selected"], [f"train:r_{i}" for i in range(0, 32, 2)])
        manifest = json.loads((self.prepared/syn1.MANIFEST).read_bytes())
        self.assertEqual([i["file"] for i in manifest["images"]], [f"r_{i}.png" for i in range(0, 32, 2)])
        self.assertEqual(syn1.camera_material(manifest) + syn1.camera_material(self.prereg), [])

    def test_reconstruction_inputs_refuse_camera_material_and_calibrated_policies(self):
        manifest = json.loads((self.prepared/syn1.MANIFEST).read_bytes()); prereg = json.loads((self.prepared/syn1.PREREGISTRATION).read_bytes())
        injections = [("manifest", lambda m, p: m["images"][0].update(transform_matrix=[[1, 0, 0, 0]])),
                      ("manifest", lambda m, p: m.update(K=[1111.1, 0, 400])),
                      ("preregistration", lambda m, p: p["arms"][0]["policy"].update(worldToCameraR=[[1, 0, 0], [0, 1, 0], [0, 0, 1]])),
                      ("preregistration", lambda m, p: p["selectionRule"].update(camera_angle_x=.69)),
                      ("preregistration", lambda m, p: p["arms"][2]["policy"].update(intrinsicsMode="analyst-calibration", calibrationEvidenceId=uid(9))),
                      ("preregistration", lambda m, p: p["arms"][1]["policy"].update(calibrationEvidenceId=uid(9)))]
        for where, mutate in injections:
            with self.subTest(where=where):
                m, p = copy.deepcopy(manifest), copy.deepcopy(prereg); mutate(m, p)
                (self.prepared/syn1.MANIFEST).write_bytes(driver.encoded(m))
                p["inputManifestSha256"] = sha(driver.encoded(m)); (self.prepared/syn1.PREREGISTRATION).write_bytes(driver.encoded(p))
                with self.assertRaises(driver.Halt): syn1.run_inputs(self.prepared)
        (self.prepared/syn1.MANIFEST).write_bytes(driver.encoded(manifest)); (self.prepared/syn1.PREREGISTRATION).write_bytes(driver.encoded(prereg))
        syn1.run_inputs(self.prepared)

    def test_run_never_reads_the_oracle_and_sends_only_image_bytes_and_closed_policies(self):
        api = HTTP(self.oracle_poses()); code, reads = self.rehearse(api)
        self.assertEqual(code, 0, json.loads((self.root/"run/run.json").read_bytes()).get("error"))
        self.assertNotIn((self.prepared/syn1.ORACLE).resolve(), reads)
        self.assertNotIn((self.root/"oracle-held-outside").resolve(), reads)
        images = {sha((self.prepared/"images"/i["file"]).read_bytes()) for i in json.loads((self.prepared/syn1.MANIFEST).read_bytes())["images"]}
        uploads = [raw for method, route, body, raw in api.calls if route.endswith("/evidence")]
        self.assertEqual(len(uploads), 16); self.assertEqual({sha(raw) for raw in uploads}, images)
        posted = [body for method, route, body, raw in api.calls if method == "POST" and body is not None]
        self.assertEqual(syn1.camera_material(posted), [])
        geometry = [b for b in posted if b.get("analyzerId") == "scene-geometry"]
        self.assertEqual([b["parameters"]["intrinsicsMode"] for b in geometry], ["assumed", "assumed", "estimated"])
        self.assertTrue(all(b["parameters"]["calibrationEvidenceId"] is None for b in geometry))
        selection = next(b for b in posted if b.get("analyzerId") == "frame-selection")
        self.assertEqual(len(selection["sourceReceiptIds"]), 16)

    def test_evaluation_joins_through_image_bytes_and_recovers_a_known_similarity(self):
        poses = self.oracle_poses(); missing = sorted(poses)[3]; api = HTTP(poses, unregistered_sha=missing)
        self.assertEqual(self.rehearse(api)[0], 0)
        result = syn1.evaluate(self.prepared, self.root/"run")
        self.assertEqual([a["id"] for a in result["arms"]], ["A-default", "A-repeat", "B-estimated"])
        arm = result["arms"][0]; metrics = arm["metrics"]
        self.assertEqual((metrics["registeredFrames"], metrics["selectedFrames"]), (15, 16))
        self.assertAlmostEqual(metrics["alignment"]["scale"], S, places=9)
        self.assertLess(metrics["trajectoryError"]["maxRelative"], 1e-9)
        self.assertLess(max(metrics["absoluteRotationErrorsDegrees"]), 1e-6)
        oracle = {c["sha256"]: c for c in json.loads((self.prepared/syn1.ORACLE).read_bytes())["cameras"]}
        for camera in arm["cameras"]:
            self.assertEqual(camera["cameraId"], oracle[camera["imageSha256"]]["cameraId"])
            if camera["imageSha256"] == missing:
                self.assertEqual((camera["state"], camera["aligned"], camera["centreError"]), ("unregistered", None, None)); continue
            for got, want in zip(camera["aligned"]["center"], oracle[camera["imageSha256"]]["center"]): self.assertAlmostEqual(got, want, places=9)
            for got, want in zip(sum(camera["aligned"]["worldToCameraR"], []), sum(oracle[camera["imageSha256"]]["worldToCameraR"], [])): self.assertAlmostEqual(got, want, places=9)
        self.assertEqual(result["repeat"]["byteIdentical"], True)
        self.assertEqual(arm["points"]["count"], 2)

    def test_evaluation_refuses_a_reconstruction_that_received_calibration(self):
        self.assertEqual(self.rehearse(HTTP(self.oracle_poses()))[0], 0)
        state_file = self.root/"run/run.json"; original = state_file.read_bytes()
        for mutate in (lambda s: s["parameters"]["policy"].update(intrinsicsMode="analyst-calibration", calibrationEvidenceId=uid(7)),
                       lambda s: s["parameters"].update(calibrationSha256="c"*64),
                       lambda s: s["inputs"].append({"evidenceId": uid(8), "artifact": {"sha256": "d"*64}, "role": "camera-calibration", "ordinal": 99})):
            with self.subTest():
                state = json.loads(original); mutate(state["cases"][0]["stages"]["scene-geometry-B-estimated"]["admit"]["response"]["experiment"])
                state_file.write_bytes(driver.encoded(state))
                with self.assertRaises(driver.Halt): syn1.evaluate(self.prepared, self.root/"run")
        state_file.write_bytes(original)

    def test_the_oracle_is_refused_before_every_arm_is_terminal(self):
        self.assertEqual(self.rehearse(HTTP(self.oracle_poses()))[0], 0)
        state_file = self.root/"run/run.json"; state = json.loads(state_file.read_bytes())
        state["cases"][0]["status"] = "ready"; state_file.write_bytes(driver.encoded(state))
        with self.assertRaises(driver.Halt): syn1.evaluate(self.prepared, self.root/"run")


class F4Boundary(unittest.TestCase):
    """The production parameter validator is the reconstruction path's own gate."""
    policy = dict(syn1.F4_DEFAULT)
    frame = {"id": uid(1)+":0", "sourceEvidenceId": uid(2), "receiptId": uid(1), "streamIndex": 0, "decodedOrdinal": 0, "pts": "0",
             "timeBaseNumerator": "1", "timeBaseDenominator": "25", "nativeSha256": "a"*64, "displaySha256": "b"*64, "nativeArtifactId": uid(3),
             "displayArtifactId": uid(4), "width": 800, "height": 800, "bitDepth": 8, "nativePixelFormat": "rgba", "decoderBuild": "c"*64,
             "conversionPath": [], "displayConversion": [], "statistics": {}, "inputOrder": 0}

    def test_scene_geometry_refuses_pose_or_camera_fields(self):
        geometry_policy.parameters("scene-geometry", {"policy": dict(self.policy), "selectionSha256": "e"*64})
        for extra in ({"worldToCameraR": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}, {"cameras": []}, {"transform_matrix": []}):
            with self.subTest(extra=extra), self.assertRaises(Refusal):
                geometry_policy.parameters("scene-geometry", {"policy": {**self.policy, **extra}, "selectionSha256": "e"*64})
        with self.assertRaises(Refusal): geometry_policy.parameters("scene-geometry", {"policy": dict(self.policy), "selectionSha256": "e"*64, "poses": []})

    def test_frame_selection_refuses_camera_fields_on_source_frames(self):
        policy = dict(syn1.FRAME_SELECTION_POLICY)
        geometry_policy.parameters("frame-selection", {"policy": policy, "frames": [dict(self.frame)]})
        for extra in ({"worldToCameraR": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}, {"K": [1, 0, 0]}, {"center": [0, 0, 4]}):
            with self.subTest(extra=extra), self.assertRaises(Refusal):
                geometry_policy.parameters("frame-selection", {"policy": policy, "frames": [{**self.frame, **extra}]})


if __name__ == "__main__": unittest.main()
