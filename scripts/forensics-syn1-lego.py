#!/usr/bin/env python3
"""SYN-1: image-only camera recovery from the retained synthetic LEGO renders (#18).

Three phases, each with its own inputs:

prepare   Design. May read generator cameras. Verifies archive bytes against the
          research binding, applies the declared ring rule to TRAIN camera
          centres, copies the selected original PNG bytes, and writes a closed
          image manifest, an evaluation-only oracle and the preregistration.
run       Reconstruction. Never opens the oracle. One case, the original PNG
          acquisitions, F3 image-measurements, one frame-selection and the
          predeclared scene-geometry arms, through Cockpit HTTP only. Sticky
          POSTs, idle and registry checks, seal and artifact verification are the
          F4 qualification driver's own, imported unchanged.
evaluate  Oracle comparison, only once every arm is terminal. Each geometry frame
          joins its generator camera through the acquired image SHA-256 and is
          scored by the existing qualification comparator.

Synthetic renders are controlled engineering inputs. Nothing here qualifies real
cameras, physical scenes or F5.
"""
import argparse
import importlib.util
import json
import math
import pathlib
import re
import sys
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("forensics_qualify_geometry", ROOT/"scripts/forensics-qualify-geometry.py")
driver = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(driver)
Halt, sha, read, json_read, save, encoded = driver.Halt, driver.sha, driver.read, driver.json_read, driver.save, driver.encoded

EXPERIMENT_ID = "syn1-lego-30k-image-only/v1"
MANIFEST, ORACLE, PREREGISTRATION = "syn1-input-manifest.json", "syn1-oracle-evaluation-only.json", "syn1-preregistration.json"
EVALUATION = "syn1-evaluation.json"
SELECTION_RULE = {
    "id": "ring-elevation-band/v1", "split": "train", "elevationBandDegrees": [15, 45], "targetElevationDegrees": 30,
    "azimuthBins": 16, "azimuthBinWidthDegrees": 22.5, "tieBreak": "lowest frame index",
    "supplyOrder": "ascending frame index",
    "designUse": "Generator camera centres choose the viewpoints, as a planned station map would. They are not an analyzer input, "
                 "and the supply order is the pose-free frame index.",
}
FRAME_SELECTION_POLICY = {"version": "frame-selection-policy/v1", "sourceMode": "unordered-images", "maxFrames": 16, "minSharpness": 0,
                          "duplicateDifference": .002, "minTemporalDistanceSeconds": 0, "sceneChangeThreshold": .6, "sceneSegment": 0,
                          "excludedFrames": [], "masks": []}
F4_DEFAULT = {"version": "reference-geometry-policy/v1", "cameraModel": "PINHOLE", "intrinsicsMode": "assumed", "calibrationEvidenceId": None,
              "focalLengthFactor": 1.2, "maxFeatures": 1024, "matchRatio": .8, "ransacMaxError": 2, "randomSeed": 7, "sensitivity": "bounded-v1"}
ARMS = [
    {"id": "A-default", "label": "F4 default policy (assumed intrinsics)", "policy": F4_DEFAULT},
    {"id": "A-repeat", "label": "Repeat of A-default", "policy": F4_DEFAULT},
    {"id": "B-estimated", "label": "Solver-estimated intrinsics", "policy": {**F4_DEFAULT, "intrinsicsMode": "estimated"}},
]
CASE = {"title": "SYN-1 image-only camera recovery — synthetic LEGO 30K (research)",
        "description": "Retained synthetic LEGO renders acquired as ordinary image observations. Generator camera definitions are withheld "
                       "from every analyzer request and used only afterwards as an evaluation oracle. Engineering experiment; not "
                       "real-camera, physical-scene or F5 qualification."}
# Names that would carry camera geometry. None may appear anywhere in what the
# reconstruction phase reads; the evaluation-only oracle is never one of those files.
CAMERA_KEYS = frozenset({"transform_matrix", "camera_angle_x", "camera_angle_y", "fl_x", "fl_y", "cx", "cy", "k1", "k2", "p1", "p2",
                         "K", "w2c", "c2w", "worldToCameraR", "worldToCameraT", "center", "centre", "rotation", "translation",
                         "pose", "poses", "intrinsics", "extrinsics", "calibration", "cameraMetadata", "cameras", "focal"})
PREREGISTRATION_KEYS = {"schema", "experimentId", "track", "selectionRule", "selected", "frameSelectionPolicy", "arms", "metrics",
                        "stopConditions", "inputManifestSha256", "oracleSha256", "sources", "limitations"}
IMAGE_NAME = re.compile(r"r_(0|[1-9][0-9]{0,2})\.png\Z")


def camera_material(value, path="$"):
    """Every place a camera-geometry key occurs, recursively."""
    found = []
    if isinstance(value, dict):
        for key, item in value.items():
            if key in CAMERA_KEYS: found.append(f"{path}.{key}")
            found += camera_material(item, f"{path}.{key}")
    elif isinstance(value, list):
        for index, item in enumerate(value): found += camera_material(item, f"{path}[{index}]")
    return found


def image_only_policy(policy):
    if policy.get("intrinsicsMode") not in ("assumed", "estimated") or policy.get("calibrationEvidenceId") is not None:
        raise Halt("SYN-1 reconstruction must be image-only: no analyst calibration or calibration evidence")


def run_inputs(prepared):
    """The only files the reconstruction phase reads, refused if they carry camera material."""
    manifest_bytes, prereg_bytes = read(prepared/MANIFEST), read(prepared/PREREGISTRATION)
    manifest, prereg = json.loads(manifest_bytes), json.loads(prereg_bytes)
    leaks = camera_material(manifest, "manifest") + camera_material(prereg, "preregistration")
    if leaks: raise Halt("Camera material in reconstruction inputs: " + ", ".join(leaks[:8]))
    if not isinstance(manifest, dict) or set(manifest) != {"schema", "experimentId", "images"} or manifest["schema"] != "forensic-syn1-input-manifest/v1":
        raise Halt("Closed SYN-1 input manifest required")
    images = manifest["images"]
    if not isinstance(images, list) or not 2 <= len(images) <= 16: raise Halt("Two to sixteen images within F4's bound")
    for image in images:
        if not isinstance(image, dict) or set(image) != {"file", "sha256", "byteLength"} or not isinstance(image["file"], str) or not IMAGE_NAME.fullmatch(image["file"]) \
                or not isinstance(image["sha256"], str) or not driver.SHA.fullmatch(image["sha256"]) or type(image["byteLength"]) is not int:
            raise Halt("Manifest images carry only a file name and byte identity")
    if len({i["sha256"] for i in images}) != len(images): raise Halt("Duplicate image bytes")
    if not isinstance(prereg, dict) or set(prereg) != PREREGISTRATION_KEYS or prereg["schema"] != "forensic-syn1-preregistration/v1" \
            or prereg["experimentId"] != EXPERIMENT_ID or manifest["experimentId"] != EXPERIMENT_ID:
        raise Halt("Closed SYN-1 preregistration required")
    if prereg["inputManifestSha256"] != sha(manifest_bytes): raise Halt("Manifest differs from the preregistered one")
    for arm in prereg["arms"]: image_only_policy(arm["policy"])
    return manifest, prereg, sha(prereg_bytes)


# ---------------------------------------------------------------- prepare ---

def _w2c_from_blender(c2w):
    """NeRF/Blender OpenGL camera-to-world -> OpenCV world-to-camera (flip camera Y and Z, invert)."""
    r = [[c2w[i][0], -c2w[i][1], -c2w[i][2]] for i in range(3)]
    centre = [c2w[i][3] for i in range(3)]
    rotation = [[r[j][i] for j in range(3)] for i in range(3)]
    translation = [-sum(rotation[i][j]*centre[j] for j in range(3)) for i in range(3)]
    return rotation, translation, centre


def ring_selection(cameras, rule=SELECTION_RULE):
    """cameras: [{"id","index","center"}]. Returns the chosen ids in ascending frame index."""
    low, high = rule["elevationBandDegrees"]; width = rule["azimuthBinWidthDegrees"]; chosen = []
    for camera in cameras:
        x, y, z = camera["center"]; radius = math.sqrt(x*x+y*y+z*z)
        camera["_el"] = math.degrees(math.asin(z/radius)); camera["_az"] = math.degrees(math.atan2(y, x)) % 360
    for k in range(rule["azimuthBins"]):
        centre = k*width
        inside = [c for c in cameras if low <= c["_el"] <= high and min(abs(c["_az"]-centre), 360-abs(c["_az"]-centre)) <= width/2]
        if inside:
            pick = min(inside, key=lambda c: (abs(c["_el"]-rule["targetElevationDegrees"]), c["index"]))
            if pick not in chosen: chosen.append(pick)
    return [c["id"] for c in sorted(chosen, key=lambda c: c["index"])]


def prepare(archive, binding_path, out):
    archive, out = pathlib.Path(archive).resolve(), pathlib.Path(out).resolve()
    binding_bytes = read(binding_path); binding = json.loads(binding_bytes)
    if binding.get("schema") != "forensic-research-archive-binding/v1" or binding.get("id") != "lego-30k": raise Halt("LEGO research binding required")
    meta = binding["cameraMetadata"]["train"]
    transforms_bytes = read(archive/meta["path"])
    if sha(transforms_bytes) != meta["sha256"] or len(transforms_bytes) != meta["byteLength"]: raise Halt("Generator camera file differs from the binding")
    transforms = json.loads(transforms_bytes)
    train = {c["id"]: c for c in binding["cameras"] if c["split"] == "train"}
    oracle, design = [], []
    for frame in transforms["frames"]:
        match = re.fullmatch(r"\./train/r_(0|[1-9][0-9]{0,2})", frame["file_path"])
        if not match: raise Halt("Unexpected generator frame path")
        index = int(match[1]); camera = train["train:r_%d" % index]
        rotation, translation, centre = _w2c_from_blender(frame["transform_matrix"])
        bound = camera["w2c"]
        if max(abs(bound[4*i+j]-rotation[i][j]) for i in range(3) for j in range(3)) > 1e-6 or max(abs(bound[4*i+3]-translation[i]) for i in range(3)) > 1e-5:
            raise Halt("Generator conversion disagrees with the viewer's bound cameras")
        focal = .5*camera["width"]/math.tan(.5*transforms["camera_angle_x"])
        oracle.append({"cameraId": camera["id"], "sha256": camera["source"]["sha256"], "worldToCameraR": rotation, "worldToCameraT": translation,
                       "center": centre, "width": camera["width"], "height": camera["height"], "focalPx": focal})
        design.append({"id": camera["id"], "index": index, "center": centre})
    selected = ring_selection(design)
    out.mkdir(parents=True, exist_ok=False); (out/"images").mkdir()
    images = []
    for camera_id in selected:
        source = train[camera_id]["source"]; data = read(archive/source["path"], 16*1024**2)
        if sha(data) != source["sha256"] or len(data) != source["byteLength"]: raise Halt("Archived image differs from the binding")
        name = pathlib.PurePosixPath(source["path"]).name
        (out/"images"/name).write_bytes(data)
        images.append({"file": name, "sha256": source["sha256"], "byteLength": len(data)})
    manifest = {"schema": "forensic-syn1-input-manifest/v1", "experimentId": EXPERIMENT_ID, "images": images}
    oracle_value = {"schema": "forensic-syn1-oracle/v1", "evaluationOnly": True, "experimentId": EXPERIMENT_ID,
                    "source": {"path": meta["path"], "sha256": meta["sha256"]},
                    "convention": "OpenCV world-to-camera x_camera = R x_world + t; centre C = -R^T t; NeRF Blender c2w with camera Y/Z flipped. Synthetic scene units.",
                    "cameras": [o for o in oracle if o["cameraId"] in selected]}
    save(out/MANIFEST, manifest); save(out/ORACLE, oracle_value)
    prereg = {
        "schema": "forensic-syn1-preregistration/v1", "experimentId": EXPERIMENT_ID,
        "track": "Synthetic engineering track of #18. Separate from the frozen physical L0 protocol; changes none of it.",
        "selectionRule": SELECTION_RULE, "selected": selected, "frameSelectionPolicy": FRAME_SELECTION_POLICY, "arms": ARMS,
        "metrics": ["registered share of supplied images", "connected components", "camera-centre error after one proper Sim(3) fitted to registered centres, normalized by the oracle centre RMS radius",
                    "absolute orientation error after that alignment", "relative rotation and translation-direction errors between consecutive supplied images (gauge-free)",
                    "solver focal length against the generator focal length", "A-default against A-repeat consistency"],
        "stopConditions": ["A refused, cancelled or interrupted job stops the experiment; nothing is re-admitted.",
                           "An incomplete F3 receipt stops the experiment; no image is substituted.",
                           "An analytical failure of an arm is recorded as the result for that arm; no parameter is changed and re-run."],
        "inputManifestSha256": sha(read(out/MANIFEST)), "oracleSha256": sha(read(out/ORACLE)),
        "sources": {"bindingSha256": sha(binding_bytes), "generatorCamerasSha256": meta["sha256"], "driverSha256": sha(read(driver.__file__)), "syn1Sha256": sha(read(__file__))},
        "limitations": ["Synthetic renders on a black background with a uniform focal length; not real-camera, physical-scene or F5 qualification.",
                        "The selection is a designed overlapping ring, not an arbitrary photo set.",
                        "Alignment fits relative scale; no metric scale or physical accuracy is claimed. Units are synthetic scene units.",
                        "F4's synthetic-fixture acceptance bounds are shown for reference only and are not applied as a pass mark."],
    }
    save(out/PREREGISTRATION, prereg)
    return prereg


# -------------------------------------------------------------------- run ---

class Syn1Run(driver.Qualification):
    """The driver's governed stages over the SYN-1 inputs. Constructed only from run_inputs()."""

    def __init__(self, prepared, out, client, timeout=2400):
        self.prepared, self.out, self.client, self.timeout = pathlib.Path(prepared).resolve(), pathlib.Path(out).resolve(), client, timeout
        self.manifest, self.prereg, prereg_sha = run_inputs(self.prepared)
        self.out.mkdir(parents=True, exist_ok=True)
        self.state_file = self.out/"run.json"
        identity = {"preregistrationSha256": prereg_sha, "driverSha256": sha(read(driver.__file__)), "syn1Sha256": sha(read(__file__)), "base": client.base}
        self.state = json_read(self.state_file) if self.state_file.exists() else {
            "schema": "forensic-syn1-run/v1", "experimentId": EXPERIMENT_ID, **identity, "registry": None, "cases": [], "status": "ready"}
        if any(self.state.get(k) != v for k, v in identity.items()): raise Halt("Refuse to repin an existing SYN-1 cursor")
        if self.state["status"] in ("halted", "uncertain"): raise Halt("This cursor is sticky; explicit read-only diagnosis is required")

    def stage(self, case, name, parameters, evidence=None, upstream=None, key=None):
        # The driver's stage, with a per-job key (sixteen F3 jobs share one case)
        # and several upstream receipts (frame-selection reads all sixteen).
        key = key or name
        upstreams = upstream if isinstance(upstream, list) else [upstream] if upstream else []
        record = case.setdefault("stages", {}).setdefault(key, {})
        case_id = case["create"]["response"]["case"]["id"]
        if name == "scene-geometry": image_only_policy(parameters)
        if "admit" not in record:
            self.idle(); self.registry()
            body = {"caseId": case_id, "analyzerId": name, "parameters": parameters, "idempotencyKey": str(uuid.uuid4())}
            if evidence: body["evidenceId"] = evidence["id"]
            else: body["sourceReceiptIds"] = [u["id"] for u in upstreams]
            record["body"] = body; self.persist()
        else: body = record["body"]
        admission = self.post_once(record, "admit", "/api/forensics/experiments", body)
        spec = admission["experiment"]
        if spec["caseId"] != case_id or spec["analyzer"] != self.state["registry"][name]: raise Halt("Accepted analyzer/case drifted")
        if (spec["parameters"].get("policy") if name != "image-measurements" else spec["parameters"]) != parameters:
            raise Halt("Accepted experiment changed explicit parameters")
        if evidence and not any(i["artifact"]["sha256"] == evidence["original"]["sha256"] for i in spec["inputs"]): raise Halt("Native inspection is not bound to acquired bytes")
        for source in upstreams:
            if not any(i["artifact"]["sha256"] in {a["sha256"] for a in source["outputs"]} for i in spec["inputs"]): raise Halt("Downstream experiment omitted an upstream sealed artifact")
        receipt, reports = self.settle(record, key, admission, case_id)
        path = self.out/case_id/key; file = path/"experiment.json"
        if not file.exists(): save(file, spec)
        elif json_read(file) != spec: raise Halt("Retained experiment specification changed")
        return receipt, reports

    def stop(self, case, reason):
        case["status"] = "analytical-failure"; case["failure"] = reason; self.persist()
        return self.state

    def run(self):
        self.registry()
        if not self.state["cases"]: self.state["cases"].append({"experimentId": EXPERIMENT_ID, "status": "ready"}); self.persist()
        case = self.state["cases"][0]
        if case["status"] in ("reconstructed", "analytical-failure"): return self.state
        if "create" not in case: self.idle()
        case_id = self.post_once(case, "create", "/api/forensics/cases", CASE)["case"]["id"]
        natives = []
        for index, image in enumerate(self.manifest["images"]):
            data = read(self.prepared/"images"/image["file"], 16*1024**2)
            if sha(data) != image["sha256"] or len(data) != image["byteLength"]: raise Halt("Prepared image bytes changed")
            evidence = self.post_once(case, "acquire-%02d" % index, f"/api/forensics/cases/{case_id}/evidence", raw=data,
                                      headers={"content-type": "application/octet-stream", "x-forensic-filename": image["file"], "x-forensic-declared-mime": "image/png"})["evidence"]
            if evidence["caseId"] != case_id or evidence["original"]["sha256"] != image["sha256"] or evidence["original"]["byteLength"] != image["byteLength"]:
                raise Halt("Acquired identity differs from the prepared image")
            native, _ = self.stage(case, "image-measurements", {"streamIndex": 0, "frameOrdinals": [0]}, evidence=evidence, key="image-measurements-%02d" % index)
            if native["completion"] != "complete": return self.stop(case, "F3 did not complete for " + image["file"] + "; no image is substituted.")
            natives.append(native)
        selection, _ = self.stage(case, "frame-selection", self.prereg["frameSelectionPolicy"], upstream=natives)
        if selection["completion"] != "complete": return self.stop(case, "frame-selection did not complete.")
        for arm in self.prereg["arms"]:
            receipt, _ = self.stage(case, "scene-geometry", arm["policy"], upstream=selection, key="scene-geometry-" + arm["id"])
            case.setdefault("arms", {})[arm["id"]] = {"receiptId": receipt["id"], "completion": receipt["completion"]}; self.persist()
        case["status"] = "reconstructed"; self.persist()
        self.state["status"] = "complete"; self.persist()
        return self.state


# --------------------------------------------------------------- evaluate ---

def evaluate(prepared, out):
    prepared, out = pathlib.Path(prepared).resolve(), pathlib.Path(out).resolve()
    manifest, prereg, prereg_sha = run_inputs(prepared)
    state = json_read(out/"run.json")
    if state.get("preregistrationSha256") != prereg_sha or state.get("status") != "complete": raise Halt("Evaluate only a completed run of this preregistration")
    case = state["cases"][0]
    if case.get("status") != "reconstructed": raise Halt("Every predeclared arm must be terminal before the oracle is opened")
    oracle_bytes = read(prepared/ORACLE)
    if sha(oracle_bytes) != prereg["oracleSha256"]: raise Halt("Oracle differs from the preregistered one")
    oracle = json.loads(oracle_bytes)
    if oracle.get("evaluationOnly") is not True: raise Halt("Evaluation-only oracle required")
    sys.path.insert(0, str(ROOT/"forensics-server/tests")); sys.path.insert(0, str(ROOT/"forensics-server"))
    import numpy as np
    from geometry_qualification_metrics import compare_solution
    from geometry_math import align_similarity, camera_center, rotation_degrees
    case_id = case["create"]["response"]["case"]["id"]
    truth = [{"ordinal": i, "worldToCameraR": c["worldToCameraR"], "worldToCameraT": c["worldToCameraT"]} for i, c in enumerate(oracle["cameras"])]
    by_sha = {c["sha256"]: i for i, c in enumerate(oracle["cameras"])}
    # Join through bytes: F3 receipt -> its sealed original input -> the oracle camera with that image SHA-256.
    native_original = {}
    for key, record in case["stages"].items():
        if key.startswith("image-measurements-"):
            receipt = record["receipt"]
            if len(receipt["inputs"]) != 1: raise Halt("F3 receipt must have exactly one original input")
            native_original[receipt["id"]] = receipt["inputs"][0]["sha256"]
    if sorted(native_original.values()) != sorted(i["sha256"] for i in manifest["images"]): raise Halt("F3 receipts are not exactly the supplied images")
    arms, geometries = [], {}
    for arm in prereg["arms"]:
        record = case["stages"]["scene-geometry-" + arm["id"]]; receipt = record["receipt"]; spec = record["admit"]["response"]["experiment"]
        image_only_policy(spec["parameters"]["policy"])
        if "calibrationSha256" in spec["parameters"] or any(i.get("role") == "camera-calibration" for i in spec["inputs"]):
            raise Halt("A calibration artifact reached the reconstruction; it is not image-only")
        entry = {"id": arm["id"], "label": arm["label"], "policy": arm["policy"], "receiptId": receipt["id"], "experimentId": spec["id"],
                 "completion": receipt["completion"], "geometrySha256": None, "metrics": None, "cameras": [], "points": None}
        if receipt["completion"] != "complete":
            entry["failure"] = receipt.get("limitations", []); arms.append(entry); continue
        data = read(out/case_id/("scene-geometry-" + arm["id"])/"geometry.json", 64*1024**2)
        if sha(data) not in {a["sha256"] for a in receipt["outputs"]}: raise Halt("geometry.json is not this receipt's sealed output")
        geometry = json.loads(data); geometries[arm["id"]] = (sha(data), geometry)
        join = {f["id"]: by_sha[native_original[f["sourceIdentity"]["receiptId"]]] for f in geometry["frames"]}
        metrics = compare_solution(geometry, truth, join)
        alignment = metrics["alignment"]; residual = {}; rotation_error = {}
        if alignment:
            per = metrics["trajectoryError"]["perFrameRelative"]; rot = metrics["absoluteRotationErrorsDegrees"] or [None]*len(per)
            residual = dict(zip(alignment["frameIds"], per)); rotation_error = dict(zip(alignment["frameIds"], rot))
            q, s, t = np.array(alignment["rotationForRowVectors"]), alignment["scale"], np.array(alignment["translation"])
        for frame in sorted(geometry["frames"], key=lambda f: f["ordering"]):
            o = oracle["cameras"][join[frame["id"]]]; camera = frame.get("camera"); row = {
                "cameraId": o["cameraId"], "frameId": frame["id"], "imageSha256": o["sha256"], "state": frame["state"], "reasons": frame.get("reasons", []),
                "oracleCenter": o["center"], "recovered": None, "aligned": None, "centreError": residual.get(frame["id"]),
                "orientationErrorDegrees": rotation_error.get(frame["id"]), "focalPx": None, "oracleFocalPx": o["focalPx"]}
            if camera is not None:
                row["focalPx"] = camera["params"][0]
                row["recovered"] = {"center": camera.get("center"), "worldToCameraR": camera["worldToCameraR"], "params": camera["params"],
                                    "trackCount": camera.get("trackCount"), "reprojectionRmsPx": camera.get("reprojectionRmsPx")}
                if alignment and camera.get("center") is not None:
                    centre = s*np.array(camera_center(camera["worldToCameraR"], camera["worldToCameraT"]))@q+t
                    rotation = np.array(camera["worldToCameraR"])@q
                    row["aligned"] = {"center": centre.tolist(), "worldToCameraR": rotation.tolist()}
            entry["cameras"].append(row)
        if alignment and geometry["points"]:
            xyz = s*np.array([p["xyz"] for p in geometry["points"]], float)@q+t
            entry["points"] = {"count": len(xyz), "aligned": np.round(xyz, 5).tolist(), "trackLength": [p["trackLength"] for p in geometry["points"]],
                               "frame": "oracle scene coordinates through the fitted Sim(3); relative scale only"}
        entry.update(geometrySha256=sha(data), metrics=metrics, support=geometry.get("support"), diagnostics=geometry.get("diagnostics", []))
        arms.append(entry)
    repeat = {"available": False}
    if "A-default" in geometries and "A-repeat" in geometries:
        (first_sha, first), (second_sha, second) = geometries["A-default"], geometries["A-repeat"]
        repeat = {"available": True, "byteIdentical": first_sha == second_sha, "firstGeometrySha256": first_sha, "secondGeometrySha256": second_sha}
        a = {f["id"]: f for f in first["frames"] if f.get("camera") and f["camera"].get("center") is not None}
        b = {f["id"]: f for f in second["frames"] if f.get("camera") and f["camera"].get("center") is not None}
        same = sorted(set(a) & set(b)); repeat["sameRegisteredSet"] = set(a) == set(b)
        if len(same) >= 3:
            fit = align_similarity([b[i]["camera"]["center"] for i in same], [a[i]["camera"]["center"] for i in same])
            if fit:
                ref = np.array([a[i]["camera"]["center"] for i in same]); radius = float(np.sqrt(np.mean(np.sum((ref-ref.mean(0))**2, axis=1))))
                repeat["normalizedCentreDiscrepancyMax"] = float(np.max(np.linalg.norm(np.array(fit["aligned"])-ref, axis=1))/radius) if radius else None
                repeat["orientationDiscrepancyMaxDegrees"] = max(rotation_degrees(np.array(b[i]["camera"]["worldToCameraR"])@np.array(fit["rotationForRowVectors"]), a[i]["camera"]["worldToCameraR"]) for i in same)
        repeat["referenceBounds"] = {"normalizedShape": .001, "orientationDegrees": .1, "source": "docs/FORENSICS_F4.md synthetic-fixture repeat bounds; reference only"}
    result = {"schema": "forensic-syn1-evaluation/v1", "experimentId": EXPERIMENT_ID, "preregistrationSha256": prereg_sha, "oracleSha256": prereg["oracleSha256"],
              "runStateSha256": sha(read(out/"run.json")), "caseId": case_id, "comparator": {
                  "module": "forensics-server/tests/geometry_qualification_metrics.py", "sha256": sha(read(ROOT/"forensics-server/tests/geometry_qualification_metrics.py")),
                  "mathSha256": sha(read(ROOT/"forensics-server/geometry_math.py"))},
              "join": "geometry frame -> F3 receipt -> sealed original SHA-256 -> generator camera with that image SHA-256",
              "referenceBounds": {"registeredShare": .9, "normalizedCentreRms": .05, "relativeRotationRmsDegrees": 2, "translationDirectionRmsDegrees": 10,
                                  "source": "docs/FORENSICS_F4.md positive-control bounds for bounded synthetic fixtures; reference only, not applied as a pass mark"},
              "arms": arms, "repeat": repeat, "limitations": prereg["limitations"]}
    save(out/EVALUATION, result)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    p = sub.add_parser("prepare"); p.add_argument("--archive", required=True); p.add_argument("--binding", default=str(ROOT/"lib/forensics/research-scenes/lego-30k.json")); p.add_argument("--out", required=True)
    r = sub.add_parser("run"); r.add_argument("--prepared", required=True); r.add_argument("--out", required=True); r.add_argument("--base", required=True)
    e = sub.add_parser("evaluate"); e.add_argument("--prepared", required=True); e.add_argument("--out", required=True)
    args = parser.parse_args(argv); owner = None; outcome = "ERROR"
    try:
        if args.mode == "prepare": result = prepare(args.archive, args.binding, args.out); summary = {"selected": result["selected"]}
        elif args.mode == "run":
            owner = Syn1Run(args.prepared, args.out, driver.Client(args.base)); result = owner.run(); summary = {"case": result["cases"][0].get("status")}
        else: result = evaluate(args.prepared, args.out); summary = {"arms": [(a["id"], a["completion"]) for a in result["arms"]]}
        outcome = "COMPLETE"; print(json.dumps({"status": outcome, **summary}))
        return 0
    except Exception as error:
        status = "AWAITING" if isinstance(error, driver.Awaiting) else "HALTED"
        if owner is not None: owner.state["status"] = status.lower(); owner.state["error"] = str(error); owner.persist()
        print(json.dumps({"status": status, "reason": str(error)}), file=sys.stderr)
        return 1
    finally:
        print("FORENSIC_SYN1_EXIT " + outcome, flush=True)


if __name__ == "__main__": raise SystemExit(main())
