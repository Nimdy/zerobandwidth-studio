"""Qualification-only comparisons. Never imported by production analyzers.

The caller must supply a hash-verified frame→ground-truth join. Alignment fits
one proper Sim(3) to observed centers; its fitted scale is not physical scale.
Failures and unmatched/unregistered views stay in the denominator.
"""
import math
import pathlib
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from geometry_math import align_similarity, camera_center, rotation_degrees, validate_rotation


def compare_solution(solution, ground_truth_frames, frame_join):
    frames = solution["frames"]
    by_id = {frame["id"]: frame for frame in frames}
    truth = {frame["ordinal"]: frame for frame in ground_truth_frames}
    if len(by_id) != len(frames) or len(truth) != len(ground_truth_frames):
        raise ValueError("Duplicate solution/ground-truth identity")
    if set(frame_join) != set(by_id) or len(set(frame_join.values())) != len(frame_join):
        raise ValueError("Explicit one-to-one join must include every selected frame")
    if not set(frame_join.values()).issubset(truth): raise ValueError("Unknown ground-truth ordinal")
    pairs, unavailable, rotation_errors, direction_errors = [], [], [], []
    ordered = sorted(frames, key=lambda frame: frame["ordering"])
    for frame in ordered:
        gt = truth[frame_join[frame["id"]]]
        camera = frame.get("camera")
        if gt.get("singlePoseValid") is False:
            unavailable.append({"frameId": frame["id"], "reason": "fixture has no single physical per-frame pose"})
        elif frame["state"] != "registered" or camera is None:
            unavailable.append({"frameId": frame["id"], "reason": "unregistered"})
        elif camera.get("center") is None or camera.get("worldToCameraT") is None:
            unavailable.append({"frameId": frame["id"], "reason": "translation unobservable"})
        else:
            center = camera_center(camera["worldToCameraR"], camera["worldToCameraT"])
            if not np.allclose(center, camera["center"], atol=1e-7, rtol=1e-7): raise ValueError("Invalid reconstructed camera center")
            target = camera_center(gt["worldToCameraR"], gt["worldToCameraT"])
            pairs.append((frame, gt, center, target))
    comparable = {p[0]["id"]: p for p in pairs}
    for a, b in zip(ordered, ordered[1:]):
        if a.get("camera") is None or b.get("camera") is None: continue
        ga, gb = truth[frame_join[a["id"]]], truth[frame_join[b["id"]]]
        if ga.get("singlePoseValid") is False or gb.get("singlePoseValid") is False: continue
        observed = validate_rotation(b["camera"]["worldToCameraR"])@validate_rotation(a["camera"]["worldToCameraR"]).T
        expected = validate_rotation(gb["worldToCameraR"])@validate_rotation(ga["worldToCameraR"]).T
        rotation_errors.append({"fromFrameId": a["id"], "toFrameId": b["id"], "degrees": rotation_degrees(expected, observed)})
        if a["id"] not in comparable or b["id"] not in comparable: continue
        pa, pb = comparable[a["id"]], comparable[b["id"]]
        # Translation of camera a's origin in camera b coordinates. This is
        # invariant to a proper world gauge and positive scale, unlike applying
        # the center-fitted Sim3 to displacement vectors with unrelated poses.
        predicted = validate_rotation(b["camera"]["worldToCameraR"])@(pa[2]-pb[2])
        expected = validate_rotation(gb["worldToCameraR"])@(pa[3]-pb[3])
        pn, en = np.linalg.norm(predicted), np.linalg.norm(expected)
        error = None if pn <= 1e-12 or en <= 1e-12 else float(np.degrees(np.arccos(np.clip(predicted@expected/(pn*en), -1, 1))))
        direction_errors.append({"fromFrameId": a["id"], "toFrameId": b["id"], "degrees": error})
    alignment = align_similarity([p[2] for p in pairs], [p[3] for p in pairs]) if len(pairs) >= 3 else None
    result = {"schema": "forensic-geometry-qualification-metrics/v1", "selectedFrames": len(frames),
              "registeredFrames": sum(frame["state"] == "registered" for frame in frames),
              "registrationFraction": sum(frame["state"] == "registered" for frame in frames)/len(frames) if frames else 0,
              "translationComparableFrames": len(pairs), "unavailable": unavailable,
              "connectedComponents": solution.get("support", {}).get("connectedComponents"),
              "relativeRotationErrors": rotation_errors,
              "relativeRotationRmsDegrees": math.sqrt(np.mean([p["degrees"]**2 for p in rotation_errors])) if rotation_errors else None,
              "alignment": None, "trajectoryError": None, "absoluteRotationErrorsDegrees": None,
              "translationDirectionErrorsDegrees": direction_errors,
              "translationDirectionConvention": "relative pose t_ba = R_b @ (C_a - C_b); direction only, no fitted world alignment",
              "limitations": ["Ground truth used only by qualification, never the analyzer.",
                              "One global proper Sim3 alignment fits relative scale; no independent metric scale claim.",
                              "No single-pose score for synthetic rolling shutter.",
                              "Successful reconstruction does not establish media authenticity or opaque-scene truth."]}
    if alignment is None: return result
    target = np.array([p[3] for p in pairs])
    aligned = np.array(alignment.pop("aligned"))
    residual = np.linalg.norm(aligned-target, axis=1)
    normalizer = float(np.sqrt(np.mean(np.sum((target-target.mean(0))**2, axis=1))))
    rank = int(np.linalg.matrix_rank(target-target.mean(0), tol=max(normalizer, 1e-12)*1e-8))
    result["alignment"] = {**alignment, "groundTruthCenterRank": rank, "frameIds": [p[0]["id"] for p in pairs]}
    result["trajectoryError"] = {"rmsRelative": float(np.sqrt(np.mean(residual**2))), "medianRelative": float(np.median(residual)),
                                 "maxRelative": float(max(residual)), "normalizedRms": float(np.sqrt(np.mean(residual**2)))/normalizer if normalizer else None,
                                 "normalization": "ground-truth-camera-center-rms-radius", "perFrameRelative": residual.tolist()}
    if rank >= 2:
        q = np.array(alignment["rotationForRowVectors"])
        result["absoluteRotationErrorsDegrees"] = [rotation_degrees(np.array(p[0]["camera"]["worldToCameraR"])@q, p[1]["worldToCameraR"]) for p in pairs]
    else:
        result["limitations"].append("Center alignment cannot determine all rotation gauge axes for collinear/stationary cameras; absolute orientation error omitted.")
    return result
