#!/usr/bin/env python3
"""SYN-1b: image-only camera recovery along a dense, nearly constant-elevation synthetic arc (#18).

Owner decision, 2026-11-08: no 16-view TRAIN arc meets both 10-15 degree neighbour spacing and near-constant elevation
(the longest such arc has 6-9 views), so SYN-1b uses every fourth frame of the TEST spiral. The TEST designation belongs to the
historical Gaussian reconstruction, whose training withheld those views. Here they are F4 inputs; after this run they are no
longer untouched holdouts for this research track.

The SYN-1 runner is reused unchanged, so its bytes stay those SYN-1 preregistered. A separate module instance of it is
configured with SYN-1b's identity, case and file names, and every SYN-1 guard applies as written: the closed input manifest,
the camera-material scan, image-only policies, the oracle opened only after every arm is terminal, and the join through image
bytes. SYN-1b adds its own prepare (TEST split, spiral-stride rule) and, after the core evaluation, its preregistered measures.

prepare   Design. May read generator cameras: verifies the TEST camera file and images against the research binding, applies
          the spiral-stride rule, and writes the closed manifest, the evaluation-only oracle and the preregistration.
run       The SYN-1 governed run, unchanged: one case, original PNG acquisitions, F3, one frame-selection, three arms.
evaluate  The SYN-1 comparator evaluation, then the arc distribution, adjacency support, alignment spread, focal lengths,
          per-job performance and the preregistered decision category.
"""
import argparse
import importlib.util
import json
import math
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("forensics_syn1_core_for_syn1b", ROOT/"scripts/forensics-syn1-lego.py")
core = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(core)
driver = core.driver
Halt, sha, read, json_read, save = driver.Halt, driver.sha, driver.read, driver.json_read, driver.save

EXPERIMENT_ID = "syn1b-lego-30k-dense-arc/v1"
ARC_MEASURES = "syn1b-arc-measures.json"
SPIRAL_RULE = {
    "id": "test-spiral-stride/v1", "split": "test", "stride": 4, "views": 16,
    "startChoice": "smallest elevation range across the 16 views, then the median adjacent separation nearest 12.5 degrees, then the lowest start frame",
    "supplyOrder": "ascending frame index; on this spiral it is also the arc order",
    "designUse": "Generator camera centres choose the window, as a planned station map would. They are not an analyzer input.",
    "ownerDecision": "2026-11-08: no 16-view TRAIN arc meets 10-15 degree spacing at near-constant elevation, so the TEST spiral is used.",
}
ROLES = {
    "historicalGaussian": "TEST: withheld from the historical Gaussian reconstruction's training and used for its evaluation.",
    "syn1b": "F4 image inputs. After this run these 16 views are not untouched evaluation holdouts for this research track.",
}
ENDPOINT_REGION = 3  # arc positions 1-3 and 14-16
PRIMARY_ARM = "A-default"  # the decision category is read from this arm
CASE = {"title": "SYN-1b image-only camera recovery — dense synthetic LEGO arc (research)",
        "description": "Sixteen retained synthetic LEGO renders (every fourth TEST-spiral frame) acquired as ordinary image observations. "
                       "Generator camera definitions are withheld from every analyzer request and used only afterwards as an evaluation "
                       "oracle. TEST names the historical Gaussian split; here the views are F4 inputs. Engineering experiment; not "
                       "real-camera, physical-scene or F5 qualification."}

# Configure this instance only. The SYN-1 module object other code loads keeps SYN-1's own constants.
core.EXPERIMENT_ID = EXPERIMENT_ID
core.MANIFEST, core.ORACLE, core.PREREGISTRATION, core.EVALUATION = "syn1b-input-manifest.json", "syn1b-oracle-evaluation-only.json", "syn1b-preregistration.json", "syn1b-evaluation.json"
core.CASE = CASE
core.PREREGISTRATION_KEYS = set(core.PREREGISTRATION_KEYS) | {"roles", "design", "prospectiveMeasures", "decisionCategories"}
core.SELECTION_RULE = SPIRAL_RULE


def unit(v):
    n = math.sqrt(sum(x*x for x in v)); return [x/n for x in v]


def angle(a, b):
    a, b = unit(a), unit(b); return math.degrees(math.acos(max(-1, min(1, sum(x*y for x, y in zip(a, b))))))


def spiral_selection(frames, rule=SPIRAL_RULE):
    """frames: [{"id","index","center"}] of one split. Returns (chosen ids in ascending frame index, adjacent separations)."""
    ordered = sorted(frames, key=lambda f: f["index"]); span = rule["stride"]*(rule["views"]-1); best = None
    for start in range(0, len(ordered)-span):
        chain = ordered[start:start+span+1:rule["stride"]]
        if [f["index"] for f in chain] != [chain[0]["index"]+rule["stride"]*k for k in range(rule["views"])]: continue  # a gap in the frame sequence
        elevations = [math.degrees(math.asin(unit(f["center"])[2])) for f in chain]
        separations = [angle(chain[k]["center"], chain[k+1]["center"]) for k in range(len(chain)-1)]
        key = (max(elevations)-min(elevations), abs(sorted(separations)[len(separations)//2]-12.5), chain[0]["index"])
        if best is None or key < best[0]: best = (key, chain, separations, elevations)
    if best is None: raise Halt("No complete spiral window of the declared length")
    _, chain, separations, elevations = best
    return [f["id"] for f in chain], separations, elevations, chain


def prepare(archive, binding_path, out):
    archive, out = pathlib.Path(archive).resolve(), pathlib.Path(out).resolve()
    binding_bytes = read(binding_path); binding = json.loads(binding_bytes)
    if binding.get("schema") != "forensic-research-archive-binding/v1" or binding.get("id") != "lego-30k": raise Halt("LEGO research binding required")
    meta = binding["cameraMetadata"]["test"]
    transforms_bytes = read(archive/meta["path"])
    if sha(transforms_bytes) != meta["sha256"] or len(transforms_bytes) != meta["byteLength"]: raise Halt("Generator camera file differs from the binding")
    transforms = json.loads(transforms_bytes)
    split = {c["id"]: c for c in binding["cameras"] if c["split"] == "test"}
    oracle, design = {}, []
    for frame in transforms["frames"]:
        match = re.fullmatch(r"\./test/r_(0|[1-9][0-9]{0,2})", frame["file_path"])
        if not match: raise Halt("Unexpected generator frame path")
        index = int(match[1]); camera = split["test:r_%d" % index]
        rotation, translation, centre = core._w2c_from_blender(frame["transform_matrix"])
        bound = camera["w2c"]
        if max(abs(bound[4*i+j]-rotation[i][j]) for i in range(3) for j in range(3)) > 1e-6 or max(abs(bound[4*i+3]-translation[i]) for i in range(3)) > 1e-5:
            raise Halt("Generator conversion disagrees with the viewer's bound cameras")
        focal = .5*camera["width"]/math.tan(.5*transforms["camera_angle_x"])
        oracle[camera["id"]] = {"cameraId": camera["id"], "sha256": camera["source"]["sha256"], "worldToCameraR": rotation, "worldToCameraT": translation,
                                "center": centre, "width": camera["width"], "height": camera["height"], "focalPx": focal}
        design.append({"id": camera["id"], "index": index, "center": centre})
    selected, separations, elevations, chain = spiral_selection(design)
    sweep = sum((math.degrees(math.atan2(chain[k+1]["center"][1], chain[k+1]["center"][0]))-math.degrees(math.atan2(chain[k]["center"][1], chain[k]["center"][0]))) % 360 for k in range(len(chain)-1))
    out.mkdir(parents=True, exist_ok=False); (out/"images").mkdir()
    images = []
    for camera_id in selected:
        source = split[camera_id]["source"]; data = read(archive/source["path"], 16*1024**2)
        if sha(data) != source["sha256"] or len(data) != source["byteLength"]: raise Halt("Archived image differs from the binding")
        name = pathlib.PurePosixPath(source["path"]).name
        (out/"images"/name).write_bytes(data); images.append({"file": name, "sha256": source["sha256"], "byteLength": len(data)})
    save(out/core.MANIFEST, {"schema": "forensic-syn1-input-manifest/v1", "experimentId": EXPERIMENT_ID, "images": images})
    save(out/core.ORACLE, {"schema": "forensic-syn1-oracle/v1", "evaluationOnly": True, "experimentId": EXPERIMENT_ID, "source": {"path": meta["path"], "sha256": meta["sha256"]},
                           "convention": "OpenCV world-to-camera x_camera = R x_world + t; centre C = -R^T t; NeRF Blender c2w with camera Y/Z flipped. Synthetic scene units.",
                           "cameras": [oracle[i] for i in selected]})
    prereg = {
        "schema": "forensic-syn1-preregistration/v1", "experimentId": EXPERIMENT_ID,
        "track": "Synthetic engineering track of #18, after SYN-1 (PR #105). Separate from the frozen physical L0 protocol; changes none of it, nor SYN-1.",
        "selectionRule": SPIRAL_RULE, "selected": selected, "roles": ROLES,
        "design": {"adjacentSeparationsDegrees": [round(s, 3) for s in separations], "elevationRangeDegrees": [round(min(elevations), 3), round(max(elevations), 3)],
                   "azimuthSweepDegrees": round(sweep, 3), "endpointSeparationDegrees": round(angle(chain[0]["center"], chain[-1]["center"]), 3),
                   "arcLengthDegrees": round(sum(separations), 3), "source": "generator camera centres, design time only"},
        "frameSelectionPolicy": core.FRAME_SELECTION_POLICY, "arms": core.ARMS,
        "metrics": ["registered share of supplied images", "connected components", "camera-centre error after one proper Sim(3) fitted to registered centres, normalized by the oracle centre RMS radius",
                    "absolute orientation error after that alignment; its global rotation comes from the centre-based alignment, so it is not independent of that fit",
                    "relative rotation and translation-direction errors between consecutive supplied images (gauge-free); here consecutive supply order is the arc order",
                    "solver focal length against the generator focal length", "A-default against A-repeat consistency"],
        "prospectiveMeasures": {
            "arcDistribution": "Per arm: which of the 16 arc positions register; the registered span along the arc (sum of adjacent separations from the first to the last registered position); whether each endpoint region (positions 1-3 and 14-16) holds a registered camera; the longest run of unregistered positions.",
            "adjacencySupport": "Per arm, for each of the 15 preregistered adjacent pairs: F4's candidate, accepted and geometric-inlier counts from its own pair records; whether the pair reaches F4's 15-inlier edge threshold; whether both cameras registered; and where both did, relative rotation and translation-direction errors against the oracle. Summaries: supported adjacent pairs out of 15; the longest chain of consecutive supported pairs; supported pairs with an unregistered camera (support the incremental mapper did not incorporate) against unsupported pairs (insufficient correspondence).",
            "alignmentSpread": "The number of cameras the Sim(3) is fitted to, the RMS distance of their oracle centres from their centroid, and the largest angular separation among them.",
            "featureSupport": "Retained features per image from F4's solver details; pairs out of 120 reaching 15 geometric inliers.",
            "performance": "Wall seconds, CPU seconds and peak resident memory per job, from the sealed receipts.",
        },
        "decisionCategories": {
            "readFrom": PRIMARY_ARM, "readFromNote": "B (estimated intrinsics) is reported beside it",
            "STRONG IMPROVEMENT": "at least 12 of 16 register in F4's one reconstruction, and they are distributed: both endpoint regions hold a registered camera and the registered span covers at least two thirds of the arc length",
            "PARTIAL IMPROVEMENT": "more than 3 register, without meeting the strong condition",
            "NO MATERIAL IMPROVEMENT": "3 or fewer register",
            "standing": "Prospective engineering categories, not scientific qualification thresholds. A strong result makes planning SYN-2 reasonable; it authorizes nothing.",
        },
        "stopConditions": ["A refused, cancelled or interrupted job stops the experiment; nothing is re-admitted.",
                           "An incomplete F3 receipt stops the experiment; no image is substituted.",
                           "An analytical failure of an arm is recorded as the result for that arm; no parameter, seed or image is changed and re-run."],
        "inputManifestSha256": sha(read(out/core.MANIFEST)), "oracleSha256": sha(read(out/core.ORACLE)),
        "sources": {"bindingSha256": sha(binding_bytes), "generatorCamerasSha256": meta["sha256"], "driverSha256": sha(read(driver.__file__)),
                    "syn1Sha256": sha(read(core.__file__)), "syn1bSha256": sha(read(__file__))},
        "limitations": ["Synthetic renders on a black background with a uniform focal length; not real-camera, physical-scene or F5 qualification.",
                        "The input cohort, elevation (7-15 degrees) and coverage (one arc, not a ring) all differ from SYN-1, so spacing is not isolated as the cause of any difference.",
                        "TEST names the historical Gaussian split. These 16 views are F4 inputs here and not untouched holdouts for this track afterwards.",
                        "Supply order is the frame index, which on this spiral is also the arc order. F4 runs unordered-images and matches every pair, so order only breaks ties.",
                        "Alignment fits relative scale; no metric scale or physical accuracy is claimed. Units are synthetic scene units.",
                        "F4's synthetic-fixture acceptance bounds are shown for reference only and are not applied as a pass mark."],
    }
    save(out/core.PREREGISTRATION, prereg)
    return prereg


def arc_measures(prepared, out, evaluation):
    """The preregistered SYN-1b measures, computed after the core evaluation from sealed outputs and the oracle."""
    import numpy as np
    sys.path.insert(0, str(ROOT/"forensics-server"))
    from geometry_math import rotation_degrees
    prereg = json.loads(read(prepared/core.PREREGISTRATION)); oracle = json.loads(read(prepared/core.ORACLE))
    order = prereg["selected"]; separations = prereg["design"]["adjacentSeparationsDegrees"]; arc_length = sum(separations)
    truth = {c["cameraId"]: c for c in oracle["cameras"]}
    state = json_read(out/"run.json"); case = state["cases"][0]; case_id = case["create"]["response"]["case"]["id"]
    def performance(record):
        receipt, terminal = record["receipt"], record["terminal"]
        commands = receipt["execution"].get("service", {}).get("commands", []) if isinstance(receipt.get("execution"), dict) else []
        return {"attemptCreatedAt": terminal.get("createdAt"), "sealedAt": receipt.get("sealedAt"), "wallSeconds": sum(c.get("wallSeconds", 0) for c in commands),
                "cpuUserSeconds": sum(c.get("cpuUserSeconds", 0) for c in commands), "maxResidentBytes": max([c.get("maxResidentBytes", 0) for c in commands] or [0])}
    arms = []
    for arm in evaluation["arms"]:
        record = case["stages"]["scene-geometry-" + arm["id"]]
        entry = {"id": arm["id"], "completion": arm["completion"], "performance": performance(record)}
        if arm["completion"] != "complete": arms.append(entry); continue
        directory = out/case_id/("scene-geometry-" + arm["id"]); outputs = {a["sha256"] for a in record["receipt"]["outputs"]}
        geometry_bytes, details_bytes = read(directory/"geometry.json", 64*1024**2), read(directory/"solver-details.json", 64*1024**2)
        if sha(geometry_bytes) not in outputs or sha(details_bytes) not in outputs: raise Halt("geometry.json and solver-details.json must be this receipt's sealed outputs")
        geometry, details = json.loads(geometry_bytes), json.loads(details_bytes)
        by_camera = {c["cameraId"]: c for c in arm["cameras"]}; frame_of = {c["frameId"]: c["cameraId"] for c in arm["cameras"]}
        registered = [by_camera[i]["state"] == "registered" and (by_camera[i]["recovered"] or {}).get("center") is not None for i in order]
        positions = [k for k, r in enumerate(registered) if r]
        span = sum(separations[positions[0]:positions[-1]]) if len(positions) >= 2 else 0.0
        runs, current = [], 0
        for r in registered: current = 0 if r else current + 1; runs.append(current)
        pairs = {}
        for pair in geometry["pairs"]:
            a, b = frame_of[pair["frameA"]], frame_of[pair["frameB"]]; pairs[frozenset((a, b))] = pair["counts"]
        frames = {frame_of[f["id"]]: f for f in geometry["frames"]}
        if any(order[f["ordering"]] != frame_of[f["id"]] for f in geometry["frames"]): raise Halt("Geometry frame order differs from the preregistered supply order")
        retained = {frame_of[f["id"]]: details.get("featureCounts", {}).get(str(f["ordering"]+1)) for f in geometry["frames"]}
        adjacency = []
        for k in range(len(order)-1):
            a, b = order[k], order[k+1]; counts = pairs[frozenset((a, b))]; row = {
                "position": k+1, "from": a, "to": b, "separationDegrees": separations[k], "candidate": counts["candidate"], "accepted": counts["accepted"],
                "inliers": counts["inliers"], "supported": counts["inliers"] >= 15, "bothRegistered": registered[k] and registered[k+1],
                "relativeRotationErrorDegrees": None, "translationDirectionErrorDegrees": None}
            if row["bothRegistered"]:
                ca, cb = frames[a]["camera"], frames[b]["camera"]; ta, tb = truth[a], truth[b]
                observed = np.array(cb["worldToCameraR"])@np.array(ca["worldToCameraR"]).T; expected = np.array(tb["worldToCameraR"])@np.array(ta["worldToCameraR"]).T
                row["relativeRotationErrorDegrees"] = rotation_degrees(expected, observed)
                predicted = np.array(cb["worldToCameraR"])@(np.array(ca["center"])-np.array(cb["center"])); wanted = np.array(tb["worldToCameraR"])@(np.array(ta["center"])-np.array(tb["center"]))
                pn, wn = np.linalg.norm(predicted), np.linalg.norm(wanted)
                row["translationDirectionErrorDegrees"] = None if pn <= 1e-12 or wn <= 1e-12 else float(np.degrees(np.arccos(np.clip(predicted@wanted/(pn*wn), -1, 1))))
            adjacency.append(row)
        chain, longest = 0, 0
        for row in adjacency: chain = chain + 1 if row["supported"] else 0; longest = max(longest, chain)
        aligned_ids = (arm["metrics"].get("alignment") or {}).get("frameIds", [])
        anchors = np.array([truth[frame_of[f]]["center"] for f in aligned_ids]) if aligned_ids else np.empty((0, 3))
        spread = {"cameras": len(aligned_ids), "rmsRadius": float(np.sqrt(np.mean(np.sum((anchors-anchors.mean(0))**2, axis=1)))) if len(anchors) else None,
                  "maxSeparationDegrees": max((angle(p, q) for p in anchors.tolist() for q in anchors.tolist()), default=None)}
        distributed = bool(positions) and min(positions) < ENDPOINT_REGION and max(positions) >= len(order)-ENDPOINT_REGION and span >= 2*arc_length/3
        count = len(positions)
        category = "STRONG IMPROVEMENT" if count >= 12 and distributed else "PARTIAL IMPROVEMENT" if count > 3 else "NO MATERIAL IMPROVEMENT"
        inlier_pairs = [p["counts"]["inliers"] for p in geometry["pairs"]]
        entry.update({
            "distribution": {"registeredPositions": [k+1 for k in positions], "registered": count, "of": len(order), "registeredSpanDegrees": span, "arcLengthDegrees": arc_length,
                             "startRegionRegistered": any(registered[:ENDPOINT_REGION]), "endRegionRegistered": any(registered[-ENDPOINT_REGION:]),
                             "longestUnregisteredRun": max(runs) if runs else 0, "distributed": distributed},
            "adjacency": adjacency,
            "adjacencySummary": {"supported": sum(r["supported"] for r in adjacency), "of": len(adjacency), "longestSupportedChain": longest,
                                 "supportedWithUnregisteredCamera": sum(r["supported"] and not r["bothRegistered"] for r in adjacency),
                                 "unsupported": sum(not r["supported"] for r in adjacency)},
            "alignmentSpread": spread,
            "featureSupport": {"retainedFeatures": {i: retained[i] for i in order}, "pairsWith15Inliers": sum(i >= 15 for i in inlier_pairs), "pairs": len(inlier_pairs)},
            "focalPx": {i: by_camera[i]["focalPx"] for i in order if by_camera[i]["focalPx"] is not None}, "oracleFocalPx": truth[order[0]]["focalPx"],
            "category": category})
        arms.append(entry)
    primary = next((a for a in arms if a["id"] == prereg["decisionCategories"]["readFrom"]), None)
    return {"schema": "forensic-syn1b-arc-measures/v1", "experimentId": EXPERIMENT_ID, "preregistrationSha256": sha(read(prepared/core.PREREGISTRATION)),
            "evaluationSha256": sha(read(out/core.EVALUATION)), "order": order, "design": prereg["design"], "roles": prereg["roles"],
            "decision": {"category": primary.get("category") if primary else None, "readFrom": prereg["decisionCategories"]["readFrom"],
                         "standing": prereg["decisionCategories"]["standing"]},
            "arms": arms, "label": "Preregistered SYN-1b measures"}


def evaluate(prepared, out):
    prepared, out = pathlib.Path(prepared).resolve(), pathlib.Path(out).resolve()
    result = core.evaluate(prepared, out)  # every SYN-1 guard, then the comparator
    measures = arc_measures(prepared, out, result)
    save(out/ARC_MEASURES, measures)
    return result, measures


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    p = sub.add_parser("prepare"); p.add_argument("--archive", required=True); p.add_argument("--binding", default=str(ROOT/"lib/forensics/research-scenes/lego-30k.json")); p.add_argument("--out", required=True)
    r = sub.add_parser("run"); r.add_argument("--prepared", required=True); r.add_argument("--out", required=True); r.add_argument("--base", required=True)
    e = sub.add_parser("evaluate"); e.add_argument("--prepared", required=True); e.add_argument("--out", required=True)
    args = parser.parse_args(argv); owner = None; outcome = "ERROR"
    try:
        if args.mode == "prepare": summary = {"selected": prepare(args.archive, args.binding, args.out)["selected"]}
        elif args.mode == "run":
            owner = core.Syn1Run(args.prepared, args.out, driver.Client(args.base)); summary = {"case": owner.run()["cases"][0].get("status")}
        else:
            result, measures = evaluate(args.prepared, args.out)
            summary = {"arms": [(a["id"], a["completion"]) for a in result["arms"]], "decision": measures["decision"]["category"]}
        outcome = "COMPLETE"; print(json.dumps({"status": outcome, **summary}))
        return 0
    except Exception as error:
        status = "AWAITING" if isinstance(error, driver.Awaiting) else "HALTED"
        if owner is not None: owner.state["status"] = status.lower(); owner.state["error"] = str(error); owner.persist()
        print(json.dumps({"status": status, "reason": str(error)}), file=sys.stderr)
        return 1
    finally:
        print("FORENSIC_SYN1B_EXIT " + outcome, flush=True)


if __name__ == "__main__": raise SystemExit(main())
