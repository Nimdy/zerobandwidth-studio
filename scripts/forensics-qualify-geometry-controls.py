#!/usr/bin/env python3
"""Supplemental calibrated F4 controls, repeats and photo modes via Cockpit HTTP.

Ground-truth poses are used only by the local comparator. The only calibration
sent to Cockpit is a separately acquired, explicitly declared pinhole K record.
No POST retries, hold clearing, direct service calls or runtime filesystem writes.
"""
import argparse
import importlib.util
import json
import math
import pathlib
import sys
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("forensic_controls_core", ROOT/"scripts/forensics-qualify-geometry.py")
core = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(core)
sys.path.insert(0, str(ROOT/"forensics-server/tests"))
from geometry_qualification_metrics import compare_solution
from geometry_math import align_similarity, rotation_degrees, SENSITIVITY_AXES
import numpy as np

BOUNDS = {"version": "f4-positive-control-bounds/v1", "registrationMinimum": .9,
          "connectedComponents": 1, "normalizedAteRmsMaximum": .05,
          "relativeRotationRmsDegreesMaximum": 2, "translationDirectionRmsDegreesMaximum": 10,
          "arcSweepErrorDegreesMaximum": 8, "repeatNormalizedShapeRmsMaximum": .001,
          "repeatMaximumRelativeOrientationDegrees": .1}
EXPECTED = {"pan": "rotation-dominant", "linear": "linear", "arc": "arc-like"}
SELECT = {"version": "frame-selection-policy/v1", "maxFrames": 16, "minSharpness": 0,
          "duplicateDifference": .002, "minTemporalDistanceSeconds": 0,
          "sceneChangeThreshold": .6, "sceneSegment": 0, "excludedFrames": [], "masks": []}
ARC = {"version": "arc-analysis-policy/v1", "thresholds": "trajectory-thresholds/v1"}


def rms(values): return math.sqrt(sum(v*v for v in values)/len(values)) if values else None
def finite(value): return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
def maximum(value, limit): return finite(value) and value <= limit


def calibration(truth, manifest_sha):
    """Closed, pose-free record; reject a corpus that does not carry known K430."""
    expected = {"model": "PINHOLE", "width": 512, "height": 384, "params": [430, 430, 256, 192]}
    if not truth["frames"] or any(f.get("intrinsics") != expected for f in truth["frames"]):
        raise core.Halt("Positive control does not have the frozen K430 pinhole intrinsics")
    return {"schema": "camera-calibration/v1", "cameraModel": "PINHOLE", "width": 512, "height": 384,
            "params": [430, 430, 256, 192], "uncertaintyPixels": 1,
            "source": "Synthetic renderer declared K; manifest SHA-256 "+manifest_sha+"; one-pixel sensitivity uncertainty, not an empirical calibration estimate."}


def positive_gates(name, geometry, analysis, metrics, expected_frames, expected_sweep=None):
    sensitivity = analysis.get("sensitivity", {})
    runs = sensitivity.get("runs", [])
    fraction = metrics["registeredFrames"]/expected_frames
    direction = rms([r["degrees"] for r in metrics["translationDirectionErrorsDegrees"] if finite(r["degrees"])])
    gates = {"registeredOriginalFrames": fraction >= BOUNDS["registrationMinimum"],
             "oneComponent": metrics["connectedComponents"] == BOUNDS["connectedComponents"],
             "relativeRotation": maximum(metrics["relativeRotationRmsDegrees"], BOUNDS["relativeRotationRmsDegreesMaximum"]),
             "pathConclusion": analysis["classification"]["label"] == EXPECTED[name] and analysis["classification"]["status"] in ("provisional", "qualified"),
             "fiveStableAxes": len(runs) == 5 and {r["axis"] for r in runs} == set(SENSITIVITY_AXES) and sensitivity.get("stable") is True and all(r.get("stable") is True for r in runs)}
    measurements = {"registeredOriginalFrameFraction": fraction, "translationDirectionRmsDegrees": direction}
    if name == "pan":
        gates["translationExplicitlyUnobservable"] = geometry.get("support", {}).get("rotationOnly") is True and all(f.get("camera") is None or (f["camera"].get("center") is None and f["camera"].get("worldToCameraT") is None) for f in geometry["frames"])
        measurements["translationDirectionRmsDegrees"] = None
    else:
        gates["trajectory"] = maximum((metrics.get("trajectoryError") or {}).get("normalizedRms"), BOUNDS["normalizedAteRmsMaximum"])
        gates["translationDirection"] = maximum(direction, BOUNDS["translationDirectionRmsDegreesMaximum"])
    if name == "arc":
        sweep = (analysis.get("models", {}).get("arc") or {}).get("angularSweepDegrees")
        error = abs(abs(sweep)-expected_sweep) if finite(sweep) and finite(expected_sweep) else None
        measurements.update(expectedAbsoluteSweepDegrees=expected_sweep, absoluteSweepErrorDegrees=error)
        gates["arcSweep"] = maximum(error, BOUNDS["arcSweepErrorDegreesMaximum"])
    return {"passed": all(gates.values()), "gates": gates, "measurements": measurements}


def repeat_comparison(first, second, first_analysis, second_analysis, pure_rotation):
    a = {f["id"]: f for f in first["frames"]}; b = {f["id"]: f for f in second["frames"]}
    common = [k for k in a if k in b and a[k].get("camera") and b[k].get("camera")]
    rotations = []
    if len(common) >= 2:
        origin = common[0]
        for key in common[1:]:
            ra = np.array(a[key]["camera"]["worldToCameraR"])@np.array(a[origin]["camera"]["worldToCameraR"]).T
            rb = np.array(b[key]["camera"]["worldToCameraR"])@np.array(b[origin]["camera"]["worldToCameraR"]).T
            rotations.append(rotation_degrees(ra, rb))
    centers = [k for k in common if a[k]["camera"].get("center") is not None and b[k]["camera"].get("center") is not None]
    shape = None
    if len(centers) >= 3 and not pure_rotation:
        target = np.array([a[k]["camera"]["center"] for k in centers])
        radius = float(np.sqrt(np.mean(np.sum((target-target.mean(0))**2, axis=1))))
        alignment = align_similarity([b[k]["camera"]["center"] for k in centers], target.tolist())
        shape = alignment["rms"]/radius if alignment and radius > 0 else None
    orientation = max(rotations) if rotations else None
    gates = {"sameFrameRegistration": list(a) == list(b) and all(a[k]["state"] == b[k]["state"] for k in a),
             "sameConclusion": first_analysis["classification"]["label"] == second_analysis["classification"]["label"],
             "relativeOrientation": maximum(orientation, BOUNDS["repeatMaximumRelativeOrientationDegrees"])}
    if not pure_rotation: gates["shape"] = maximum(shape, BOUNDS["repeatNormalizedShapeRmsMaximum"])
    return {"passed": all(gates.values()), "gates": gates, "normalizedShapeRmsAfterSim3": shape,
            "maximumRelativeOrientationDegrees": orientation, "translationScoreAvailable": not pure_rotation}


def expected_arc_sweep(truth):
    # Independent fixture oracle: these renderer centers lie on the declared
    # radius-five circle at (0,0,5). No recovered fit participates in the oracle.
    centers = [f["center"] for f in truth["frames"]]
    if any(abs(c[1]) > 1e-10 or abs(c[0]**2+(c[2]-5)**2-25) > 1e-8 for c in centers):
        raise core.Halt("Arc fixture no longer matches the predeclared circle oracle")
    angles = np.unwrap([math.atan2(c[0], 5-c[2]) for c in centers])
    return abs(float(angles[-1]-angles[0]))*180/math.pi


class Controls(core.Qualification):
    def __init__(self, prepared, out, client):
        if pathlib.Path(out).resolve().is_relative_to(ROOT/"data"):
            raise core.Halt("Qualification output cannot be application runtime data")
        super().__init__(prepared, out, client)
        identity = core.sha(core.read(__file__))
        if self.state.get("controlsDriverSha256", identity) != identity or self.state.get("bounds", BOUNDS) != BOUNDS:
            raise core.Halt("Refuse to repin supplemental driver or predeclared bounds")
        if self.state["cases"] and "controlsDriverSha256" not in self.state:
            raise core.Halt("Supplemental runner requires its own cursor")
        self.state.update(controlsDriverSha256=identity, bounds=BOUNDS, supplementalSchema="forensic-f4-controls/v1")
        self.persist()

    def operation(self, case, slot, name, parameters, evidence=None, upstream=None, calibration_evidence=None):
        record = case.setdefault("stages", {}).setdefault(slot, {})
        case_id = case["create"]["response"]["case"]["id"]
        parents = upstream or []
        if "admit" not in record:
            self.idle(); self.registry()
            body = {"caseId": case_id, "analyzerId": name, "parameters": parameters, "idempotencyKey": str(uuid.uuid4())}
            if evidence: body["evidenceId"] = evidence["id"]
            else: body["sourceReceiptIds"] = [r["id"] for r in parents]
            record["body"] = body; self.persist()
        body = record["body"]
        if body["parameters"] != parameters or body["analyzerId"] != name or body.get("sourceReceiptIds", []) != [r["id"] for r in parents]:
            raise core.Halt("Supplemental operation intent changed across resume")
        admission = self.post_once(record, "admit", "/api/forensics/experiments", body)
        spec = admission["experiment"]
        if spec["caseId"] != case_id or spec["analyzer"] != self.state["registry"][name]: raise core.Halt("Accepted analyzer/case drifted")
        accepted = spec["parameters"] if name == "image-measurements" else spec["parameters"].get("policy")
        if accepted != parameters: raise core.Halt("Accepted experiment changed explicit parameters")
        hashes = {i["artifact"]["sha256"] for i in spec["inputs"]}
        if evidence and evidence["original"]["sha256"] not in hashes: raise core.Halt("Native inspection omitted acquired bytes")
        if calibration_evidence and calibration_evidence["original"]["sha256"] not in hashes: raise core.Halt("Geometry omitted acquired calibration")
        if any(not hashes.intersection(a["sha256"] for a in r["outputs"]) for r in parents): raise core.Halt("Downstream experiment omitted an upstream receipt")
        return self.settle(record, slot, admission, case_id)

    def acquire(self, case, key, data, filename, mime):
        case_id = case["create"]["response"]["case"]["id"]
        result = self.post_once(case, key, f"/api/forensics/cases/{case_id}/evidence", raw=data,
                                headers={"content-type": "application/octet-stream", "x-forensic-filename": filename, "x-forensic-declared-mime": mime})["evidence"]
        if result["caseId"] != case_id or result["original"]["sha256"] != core.sha(data) or result["original"]["byteLength"] != len(data): raise core.Halt("Acquired identity differs from fixture")
        return result

    def case(self, name):
        records = [c for c in self.state["cases"] if c["fixtureId"] == name]
        if len(records) > 1: raise core.Halt("Duplicate qualification case")
        record = records[0] if records else {"fixtureId": name, "status": "ready", "stages": {}}
        if not records: self.state["cases"].append(record); self.persist()
        if "create" not in record: self.idle()
        self.post_once(record, "create", "/api/forensics/cases", {"title": "F4 calibrated control — "+name,
            "description": "Synthetic qualification; pose truth stays local. Declared calibration is separately acquired. No authenticity verdict."})
        return record

    def native(self, case, slot, evidence, ordinals):
        receipt, reports = self.operation(case, slot, "image-measurements", {"streamIndex": 0, "frameOrdinals": ordinals}, evidence=evidence)
        if receipt["completion"] == "complete" and [f["decodedOrdinal"] for f in reports.get("report.json", {}).get("frames", [])] != ordinals:
            raise core.Halt("Native frame scope differs from requested ordinals")
        return receipt

    def evaluate(self, case, slot, selected, calibration_evidence, truth, identities, mode):
        policy = {"version": "reference-geometry-policy/v1", "cameraModel": "PINHOLE", "intrinsicsMode": "analyst-calibration",
                  "calibrationEvidenceId": calibration_evidence["id"], "focalLengthFactor": 1.2, "maxFeatures": 1024,
                  "matchRatio": .8, "ransacMaxError": 2, "randomSeed": 7, "sensitivity": "bounded-v1"}
        reconstructed, reports = self.operation(case, slot+"-geometry", "scene-geometry", policy, upstream=[selected], calibration_evidence=calibration_evidence)
        if reconstructed["completion"] != "complete": return None
        arc, arc_reports = self.operation(case, slot+"-arc", "arc-analysis", ARC, upstream=[reconstructed])
        if arc["completion"] != "complete": return None
        geometry, analysis, trajectory = reports["geometry.json"], arc_reports["path-analysis.json"], arc_reports["trajectory.json"]
        digest = core.sha(core.read(self.out/case["create"]["response"]["case"]["id"]/(slot+"-geometry")/"geometry.json", core.MAX_JSON))
        if analysis["sourceGeometrySha256"] != digest or trajectory["sourceGeometrySha256"] != digest: raise core.Halt("Path and trajectory are not bound to exact geometry bytes")
        chronology = {"video": "timed", "ordered-images": "ordered", "unordered-images": "unordered"}[mode]
        if any(v.get("chronology") != chronology for v in (geometry, analysis, trajectory)): raise core.Halt("Source ordering mode changed downstream")
        join = {}
        for frame in geometry["frames"]:
            identity = identities.get(frame["id"])
            if identity is None or frame["sourceEvidenceId"] != identity[0] or frame["decodedOrdinal"] != identity[1]: raise core.Halt("Geometry frame is outside exact native receipt scope")
            join[frame["id"]] = identity[2]
        metrics = compare_solution(geometry, truth["frames"], join)
        if mode == "unordered-images":
            gates = {"unorderedAbstention": analysis["classification"]["label"] == "insufficient-evidence",
                     "noInventedTimes": all(f.get("timeSeconds") is None and f.get("pts") is None for f in analysis["observed"]),
                     "noChronologicalRotations": not analysis["rotations"]["increments"], "noArcPath": analysis["models"]["arc"] is None}
            qualification = {"passed": all(gates.values()), "gates": gates, "measurements": {}}
        else:
            qualification = positive_gates(truth["id"], geometry, analysis, metrics, len(truth["frames"]), expected_arc_sweep(truth) if truth["id"] == "arc" else None)
            if mode == "ordered-images":
                qualification["gates"]["noInventedTimes"] = all(f.get("timeSeconds") is None and f.get("pts") is None for f in analysis["observed"])
                qualification["passed"] = all(qualification["gates"].values())
        result = {"qualification": qualification, "metrics": metrics, "pathClassification": analysis["classification"],
                  "sourceGeometrySha256": digest, "geometryReceiptId": reconstructed["id"], "arcReceiptId": arc["id"],
                  "groundTruthJoin": join, "sourceManifestSha256": self.inputs["manifestSha256"], "chronology": chronology}
        case.setdefault("results", {})[slot] = result; self.persist()
        return geometry, analysis

    def video(self, name):
        entry = next(c for c in self.inputs["cases"] if c["id"] == name)
        truth = next(c for c in self.truth["cases"] if c["id"] == name)
        calibrated = calibration(truth, self.inputs["manifestSha256"])
        case = self.case("calibrated-"+name)
        if case["status"] in ("complete", "analytical-failure"): return
        video = core.read(self.prepared/entry["video"], 64*1024**2)
        if core.sha(video) != entry["sha256"] or len(video) != entry["byteLength"]: raise core.Halt("Prepared video bytes changed")
        evidence = self.acquire(case, "acquire", video, name+".mkv", "video/x-matroska")
        calibration_evidence = self.acquire(case, "calibration", core.encoded(calibrated), "calibration.json", "application/json")
        native = self.native(case, "native", evidence, list(range(entry["frameCount"])))
        if native["completion"] != "complete": case["status"] = "analytical-failure"; self.persist(); return
        selected, _ = self.operation(case, "selection", "frame-selection", {**SELECT, "sourceMode": "video"}, upstream=[native])
        if selected["completion"] != "complete": case["status"] = "analytical-failure"; self.persist(); return
        identities = {native["id"]+":"+str(i): (evidence["id"], i, ordinal) for i, ordinal in enumerate(entry["groundTruthOrdinals"])}
        primary = self.evaluate(case, "primary", selected, calibration_evidence, truth, identities, "video")
        if primary is None: case["status"] = "analytical-failure"; self.persist(); return
        repeat = self.evaluate(case, "repeat", selected, calibration_evidence, truth, identities, "video")
        if repeat is None: case["status"] = "analytical-failure"; self.persist(); return
        a = case["stages"]["primary-geometry"]["admit"]["response"]["experiment"]
        b = case["stages"]["repeat-geometry"]["admit"]["response"]["experiment"]
        if any(a[k] != b[k] for k in ("inputs", "parameters", "analyzer", "resources")): raise core.Halt("Exact repeat changed inputs, parameters, analyzer or resources")
        case["repeatability"] = repeat_comparison(primary[0], repeat[0], primary[1], repeat[1], name == "pan")
        case["passed"] = all(v["qualification"]["passed"] for v in case["results"].values()) and case["repeatability"]["passed"]
        case["status"] = "complete"; self.persist()

    def photos(self):
        truth = next(c for c in self.truth["cases"] if c["id"] == "linear")
        calibrated = calibration(truth, self.inputs["manifestSha256"])
        case = self.case("photos-linear")
        if case["status"] in ("complete", "analytical-failure"): return
        calibration_evidence = self.acquire(case, "calibration", core.encoded(calibrated), "calibration.json", "application/json")
        natives, identities = [], {}
        for index, frame in enumerate(truth["frames"]):
            data = core.read(self.prepared/"linear"/f"input-{index:03d}.png", 16*1024**2)
            if core.sha(data) != frame["sha256"] or len(data) != frame["byteLength"]: raise core.Halt("Prepared photo bytes changed")
            evidence = self.acquire(case, f"image-{index}", data, f"linear-{index:03d}.png", "image/png")
            native = self.native(case, f"native-{index}", evidence, [0])
            if native["completion"] != "complete": case["status"] = "analytical-failure"; self.persist(); return
            natives.append(native); identities[native["id"]+":0"] = (evidence["id"], 0, frame["ordinal"])
        for mode in ("ordered-images", "unordered-images"):
            selected, _ = self.operation(case, mode+"-selection", "frame-selection", {**SELECT, "sourceMode": mode}, upstream=natives)
            if selected["completion"] != "complete" or self.evaluate(case, mode, selected, calibration_evidence, truth, identities, mode) is None:
                case["status"] = "analytical-failure"; self.persist(); return
        case["passed"] = all(v["qualification"]["passed"] for v in case["results"].values())
        case["status"] = "complete"; self.persist()

    def run(self, phase):
        self.registry()
        if phase in ("controls", "all"):
            for name in EXPECTED: self.video(name)
        if phase in ("photos", "all"): self.photos()
        selected = [c for c in self.state["cases"] if phase == "all" or (c["fixtureId"] == "photos-linear") == (phase == "photos")]
        passed = bool(selected) and all(c.get("passed") is True for c in selected)
        self.state.update(status="complete" if passed else "complete-with-failures", lastPhase=phase, lastPhasePassed=passed)
        self.persist(); return passed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepared", required=True); parser.add_argument("--out", required=True); parser.add_argument("--base", required=True)
    parser.add_argument("--phase", choices=("controls", "photos", "all"), default="all")
    args = parser.parse_args(argv); owner = None; outcome = "ERROR"
    try:
        owner = Controls(args.prepared, args.out, core.Client(args.base))
        passed = owner.run(args.phase); outcome = "PASS" if passed else "MEASURED_FAILURE"
        print(json.dumps({"status": outcome, "phase": args.phase, "out": args.out, "cases": len(owner.state["cases"])}))
        return 0 if passed else 2
    except Exception as error:
        outcome = "AWAITING" if isinstance(error, core.Awaiting) else "HALTED"
        if owner is not None:
            owner.state.update(status=outcome.lower(), error=str(error)); owner.persist()
        print(json.dumps({"status": outcome, "reason": str(error)}), file=sys.stderr)
        return 1
    finally:
        print("FORENSIC_F4_CONTROLS_EXIT "+outcome, flush=True)


if __name__ == "__main__": raise SystemExit(main())
