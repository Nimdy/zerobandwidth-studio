"""Bounded descriptive camera-path geometry. No solver, classifier, or ground truth.

Input is the Cockpit normalized forensic-geometry/v1 artifact. All translations
are relative; world-to-camera translation is NOT the camera center. Thresholds
are explicit provisional criteria until a separate end-to-end corpus qualifies
them. A fit alone never establishes observability or authenticity.
"""
import copy
import hashlib
import json
import math
import re
from fractions import Fraction

import numpy as np


THRESHOLDS_V1 = {
    "version": "trajectory-thresholds/v1",
    "qualification": "provisional-until-reference-corpus-qualified",
    "maxFrames": 64, "maxSensitivityRuns": 5,
    "minRegistered": 6, "minRegisteredFraction": .6,
    "minTimedExtentFraction": .6,
    "minTrackCount": 12, "maxReprojectionRmsPx": 3.,
    "minTriangulationDegrees": 1.,
    "maxLineNormalizedRms": .03, "maxPlaneNormalizedRms": .03,
    "maxCircleNormalizedRms": .04, "minArcSweepDegrees": 20.,
    "minCircleImprovementFraction": .5, "maxRadiusRelativeRange": .25,
    "maxAngularBacktrackFraction": .1,
    "maxArcAdjacentAngleDegrees": 90.,
    "minRotationDegrees": .5, "maxTranslationSceneDepthRatio": .002,
    "maxSensitivityNormalizedShapeRms": .15,
    "maxSensitivitySweepDifferenceDegrees": 10.,
    "maxSensitivityRotationErrorDegrees": 5.,
    "maxCircleConditionNumber": 1e8,
}
SENSITIVITY_AXES = ("frame-subsampling", "feature-match-threshold", "intrinsics-assumption", "weak-frame-removal", "bundle-adjustment")
SHA = re.compile(r"^[0-9a-f]{64}$")
INTEGER = re.compile(r"^-?(0|[1-9][0-9]{0,20})$")


def _number(value):
    return type(value) in (int, float) and math.isfinite(value)


def _array(value, shape, name):
    def numeric(v):
        if isinstance(v, (list, tuple, np.ndarray)): return all(numeric(x) for x in v)
        return not isinstance(v, (bool, np.bool_)) and isinstance(v, (int, float, np.integer, np.floating)) and math.isfinite(v)
    if not numeric(value): raise ValueError(name + " requires finite numbers, not booleans")
    a = np.asarray(value)
    if a.shape != shape or a.dtype.kind not in "iuf" or not np.isfinite(a).all():
        raise ValueError(name + " must have the finite numeric shape " + str(shape))
    return a.astype(np.float64)


def validate_rotation(value):
    r = _array(value, (3, 3), "worldToCameraR")
    if not np.allclose(r@r.T, np.eye(3), atol=1e-6, rtol=0) or abs(np.linalg.det(r)-1) > 1e-6:
        raise ValueError("worldToCameraR is not a proper SO(3) rotation")
    return r


def camera_center(rotation, translation):
    return -validate_rotation(rotation).T @ _array(translation, (3,), "worldToCameraT")


def world_to_camera(points, rotation, translation):
    p = np.asarray(points, dtype=np.float64)
    if p.ndim != 2 or p.shape[1] != 3 or not np.isfinite(p).all():
        raise ValueError("world points must be finite Nx3")
    return p@validate_rotation(rotation).T + _array(translation, (3,), "worldToCameraT")


def camera_to_world(points, rotation, translation):
    p = np.asarray(points, dtype=np.float64)
    if p.ndim != 2 or p.shape[1] != 3 or not np.isfinite(p).all():
        raise ValueError("camera points must be finite Nx3")
    return (p-_array(translation, (3,), "worldToCameraT"))@validate_rotation(rotation)


def rotation_degrees(a, b):
    # atan2 remains stable near both zero and pi, unlike acos(trace) alone.
    relative = validate_rotation(b)@validate_rotation(a).T
    sine = np.linalg.norm(np.array([relative[2, 1]-relative[1, 2], relative[0, 2]-relative[2, 0], relative[1, 0]-relative[0, 1]]))/2
    cosine = np.clip((np.trace(relative)-1)/2, -1., 1.)
    return float(np.degrees(np.arctan2(sine, cosine)))


def _residuals(values, normalizer):
    values = np.asarray(values, dtype=np.float64)
    rms = float(np.sqrt(np.mean(values**2)))
    return {"rms": rms, "median": float(np.median(values)), "p95": float(np.quantile(values, .95)),
            "max": float(np.max(values)), "values": values.tolist(),
            "normalizedRms": rms/normalizer if normalizer > 0 else None,
            "normalization": "camera-center-rms-radius"}


def fit_line_plane(points):
    p = np.asarray(points, dtype=np.float64)
    if p.ndim != 2 or p.shape[1] != 3 or len(p) < 2 or not np.isfinite(p).all():
        raise ValueError("At least two finite camera centers required")
    origin = p.mean(0)
    centered = p-origin
    _, singular, axes = np.linalg.svd(centered, full_matrices=True)
    norm = float(np.sqrt(np.mean(np.sum(centered**2, axis=1))))
    direction, normal = axes[0], axes[-1]
    along = centered@direction
    line_dist = np.linalg.norm(centered-along[:, None]*direction, axis=1)
    plane_dist = abs(centered@normal)
    line = {"origin": origin.tolist(), "direction": direction.tolist(),
            "points": [(origin+direction*along.min()).tolist(), (origin+direction*along.max()).tolist()],
            "residuals": _residuals(line_dist, norm)}
    plane = {"origin": origin.tolist(), "normal": normal.tolist(), "basis": axes[:2].tolist(),
             "singularValues": singular.tolist(), "residuals": _residuals(plane_dist, norm)}
    return line, plane, norm


def _circle_fit(xy, condition_limit):
    # Center/scale before least squares; coordinate-origin changes must not change fits.
    origin = xy.mean(0)
    scale = float(np.sqrt(np.mean(np.sum((xy-origin)**2, axis=1))))
    if scale <= 0: return None
    q = (xy-origin)/scale
    design = np.column_stack([2*q, np.ones(len(q))])
    singular = np.linalg.svd(design, compute_uv=False)
    condition = float(singular[0]/singular[-1]) if singular[-1] > 0 else math.inf
    if condition > condition_limit: return None
    solution = np.linalg.lstsq(design, np.sum(q*q, axis=1), rcond=None)[0]
    center = solution[:2]
    radius2 = solution[2]+center@center
    if radius2 <= 0: return None
    radius = math.sqrt(radius2)
    # Bounded geometric refinement minimizes radial distances, not only algebraic error.
    iterations = 0
    for iterations in range(20):
        delta = q-center
        distance = np.linalg.norm(delta, axis=1)
        if np.any(distance < 1e-12): return None
        residual = distance-radius
        jac = np.column_stack([-delta/distance[:, None], -np.ones(len(q))])
        update = np.linalg.lstsq(jac, -residual, rcond=None)[0]
        if not np.isfinite(update).all() or np.linalg.norm(update) > 10: return None
        center += update[:2]
        radius += update[2]
        if radius <= 0: return None
        if np.linalg.norm(update) < 1e-12: break
    return center*scale+origin, float(radius*scale), condition, iterations+1


def fit_arc(points, plane, normalizer, thresholds=THRESHOLDS_V1):
    p = np.asarray(points, dtype=np.float64)
    if len(p) < 3 or normalizer <= 0: return None
    origin, basis = np.array(plane["origin"]), np.array(plane["basis"])
    xy = (p-origin)@basis.T
    fit = _circle_fit(xy, thresholds["maxCircleConditionNumber"])
    if fit is None: return None
    center, radius, condition, iterations = fit
    planar_distance = np.linalg.norm(xy-center, axis=1)-radius
    off_plane = (p-origin)@np.array(plane["normal"])
    # Full 3D distance to circle, not merely the projected radial residual.
    residual = np.sqrt(planar_distance**2+off_plane**2)
    angle = np.unwrap(np.arctan2(xy[:, 1]-center[1], xy[:, 0]-center[0]))
    changes = np.diff(angle)
    sweep = float(abs(angle[-1]-angle[0]))
    travelled = float(np.sum(abs(changes)))
    backtrack = (travelled-sweep)/travelled if travelled > 1e-12 else 0.
    radii = []
    # Deterministic, bounded leave-one-out checks expose unstable short/noisy arcs.
    for index in np.linspace(0, len(xy)-1, min(len(xy), 12), dtype=int):
        if len(xy) < 5: break
        sub = _circle_fit(np.delete(xy, index, 0), thresholds["maxCircleConditionNumber"])
        if sub is not None: radii.append(sub[1])
    radius_range = (max(radii)-min(radii))/radius if len(radii) >= 3 else None
    curve_angles = np.linspace(angle[0], angle[-1], 64)
    curve_xy = center + radius*np.stack([np.cos(curve_angles), np.sin(curve_angles)], 1)
    return {"center": (origin+center@basis).tolist(), "radius": radius,
            "normal": plane["normal"], "points": (origin+curve_xy@basis).tolist(),
            "residuals": _residuals(residual, normalizer), "angularSweepDegrees": math.degrees(sweep),
            "angularTravelDegrees": math.degrees(travelled), "angularBacktrackFraction": backtrack,
            "maximumAdjacentAngleDegrees": math.degrees(float(np.max(abs(changes)))),
            "conditionNumber": condition, "solver": {"method": "normalized-algebraic-init-geometric-refinement", "iterations": iterations, "maximumIterations": 20},
            "stability": {"method": "up-to-12-leave-one-out-fits", "attemptedFits": min(len(xy), 12) if len(xy)>=5 else 0, "successfulFits": len(radii),
                          "radii": radii, "radiusRelativeRange": radius_range}}


def _timestamp(frame):
    fields = [frame.get(k) for k in ("pts", "timeBaseNumerator", "timeBaseDenominator")]
    if fields == [None, None, None]: return None
    if any(not isinstance(v, str) or INTEGER.fullmatch(v) is None for v in fields):
        raise ValueError("Timestamp must retain bounded integer PTS and rational time base strings")
    pts, numerator, denominator = map(int, fields)
    if numerator <= 0 or denominator <= 0: raise ValueError("Positive time base required")
    return Fraction(pts*numerator, denominator)


def _thresholds(value):
    if value != THRESHOLDS_V1:
        raise ValueError("Unsupported threshold configuration; changes require a new version and qualification")
    return copy.deepcopy(value)


def _clean_json(value):
    if isinstance(value, float):
        return 0. if value == 0 else value
    if isinstance(value, list): return [_clean_json(v) for v in value]
    if isinstance(value, dict): return {k: _clean_json(v) for k, v in value.items()}
    return value


def _limitations(*groups):
    """Retain exact source caveats under the normalized schema's text bounds."""
    result = []
    for group in groups:
        if not isinstance(group, list) or len(group) > 256:
            raise ValueError("Bounded limitation string list required")
        for text in group:
            if (not isinstance(text, str) or not text.strip()
                    or sum(2 if ord(char) > 0xffff else 1 for char in text) > 4096
                    or re.search(r"[\x00-\x1f\x7f]", text)):
                raise ValueError("Invalid limitation string")
            if text not in result: result.append(text)
    if len(result) > 256: raise ValueError("Combined limitations exceed normalized schema bound")
    return result


def _solution(solution, thresholds):
    if not isinstance(solution, dict) or solution.get("schema") != "forensic-geometry/v1":
        raise ValueError("Normalized forensic-geometry/v1 required")
    if solution.get("coordinateSystem") != {"handedness": "right", "cameraAxes": "x-right-y-down-z-forward", "poseConvention": "world-to-camera", "scale": "relative"}:
        raise ValueError("Unsupported coordinate/scale convention")
    chronology = solution.get("chronology")
    if chronology not in ("timed", "ordered", "unordered"): raise ValueError("Explicit chronology required")
    frames = solution.get("frames")
    if not isinstance(frames, list) or not 1 <= len(frames) <= thresholds["maxFrames"]:
        raise ValueError("Bounded selected frame list required")
    ids, order, rows = set(), set(), []
    for frame in frames:
        if not isinstance(frame, dict) or not isinstance(frame.get("id"), str) or not frame["id"] or frame["id"] in ids:
            raise ValueError("Unique frame identities required")
        ordinal = frame.get("ordering")
        if type(ordinal) is not int or ordinal < 0 or ordinal in order: raise ValueError("Unique explicit frame order required")
        ids.add(frame["id"]); order.add(ordinal)
        state = frame.get("state")
        if state not in ("registered", "rejected", "unregistered"): raise ValueError("Invalid registration state")
        time = _timestamp(frame)
        if chronology != "timed" and time is not None: raise ValueError("Physical timestamps require timed chronology")
        if chronology == "timed" and time is None: raise ValueError("Timed chronology has a missing timestamp")
        camera, r, c = frame.get("camera"), None, None
        if camera is not None:
            if not isinstance(camera, dict): raise ValueError("Invalid camera")
            r = validate_rotation(camera.get("worldToCameraR"))
            t = camera.get("worldToCameraT")
            center = camera.get("center")
            if (t is None) != (center is None): raise ValueError("Translation and center observability must agree")
            if t is not None:
                c = camera_center(r, t)
                supplied = _array(center, (3,), "center")
                if not np.allclose(c, supplied, atol=1e-7, rtol=1e-7): raise ValueError("Camera center is not -R^T t")
                # Preserve the solver's retained numeric values after the
                # convention check; BLAS/C++ rounding is not a new pose.
                c = supplied
            if state != "registered": raise ValueError("An unregistered camera must not carry a solved pose")
        elif state == "registered": raise ValueError("Registered frame lacks orientation")
        rows.append({"frame": frame, "r": r, "c": c, "time": time})
    rows.sort(key=lambda row: row["frame"]["ordering"])
    if chronology == "timed" and any(b["time"] <= a["time"] for a, b in zip(rows, rows[1:])):
        raise ValueError("Ordered physical timestamps must increase strictly")
    return rows, chronology


def _core(solution, source_sha, thresholds):
    rows, chronology = _solution(solution, thresholds)
    registered = [row for row in rows if row["r"] is not None]
    attempted = [row for row in rows if row["frame"]["state"] != "rejected"]
    translated = [row for row in rows if row["c"] is not None]
    centers = np.array([row["c"] for row in translated])
    line = plane = arc = None
    normalizer = 0.
    if len(centers) >= 2:
        line, plane, normalizer = fit_line_plane(centers)
        if chronology != "unordered": arc = fit_arc(centers, plane, normalizer, thresholds)
    support = solution.get("support", {})
    if not isinstance(support, dict): raise ValueError("Invalid support object")
    degeneracies = support.get("degeneracies", [])
    if not isinstance(degeneracies, list) or any(not isinstance(v, str) for v in degeneracies): raise ValueError("Invalid degeneracy list")
    reasons = []
    if chronology == "unordered": reasons.append("Unordered photos do not establish a chronological camera path")
    if len(registered) < thresholds["minRegistered"]: reasons.append("Too few registered orientations")
    if len(registered)/max(1, len(attempted)) < thresholds["minRegisteredFraction"]: reasons.append("Low registration coverage")
    if support.get("connectedComponents") != 1: reasons.append("One connected view graph has not been established")
    if support.get("staticSceneSupport") != "supported": reasons.append("Sufficient static-scene support has not been established")
    if support.get("intrinsicsStable") is not True: reasons.append("Intrinsic stability has not been established; zoom/calibration remains an alternative")
    for row in registered:
        camera = row["frame"]["camera"]
        count, rms = camera.get("trackCount"), camera.get("reprojectionRmsPx")
        if type(count) is not int or count < thresholds["minTrackCount"]:
            reasons.append("Registered pose lacks minimum recorded track support"); break
        if not _number(rms) or not 0 <= rms <= thresholds["maxReprojectionRmsPx"]:
            reasons.append("Registered pose lacks acceptable recorded reprojection support"); break
    increments, segment_lengths, speeds, tangent_angles = [], [], [], []
    for a, b in zip(attempted, attempted[1:]):
        elapsed = float(b["time"]-a["time"]) if chronology == "timed" else None
        if a["r"] is not None and b["r"] is not None and chronology != "unordered":
            angle = rotation_degrees(a["r"], b["r"])
            increments.append({"fromFrameId": a["frame"]["id"], "toFrameId": b["frame"]["id"],
                               "angleDegrees": angle, "elapsedSeconds": elapsed,
                               "rateDegreesPerSecond": angle/elapsed if elapsed else None})
        if a["c"] is not None and b["c"] is not None and chronology != "unordered":
            delta = b["c"]-a["c"]
            distance = float(np.linalg.norm(delta))
            segment_lengths.append(distance)
            speeds.append(distance/elapsed if elapsed else None)
            direction = a["r"].T@np.array([0., 0., 1.])
            tangent_angles.append(float(np.degrees(np.arccos(np.clip(direction@delta/distance, -1, 1)))) if distance > 1e-12 else None)
    total_rotation = sum(v["angleDegrees"] for v in increments) if increments else None
    curvatures, turn_angles, accelerations = [], [], []
    if chronology != "unordered":
        for a, b, c in zip(attempted, attempted[1:], attempted[2:]):
            if any(row["c"] is None for row in (a, b, c)): continue
            ab, bc, ac = b["c"]-a["c"], c["c"]-b["c"], c["c"]-a["c"]
            lengths = [float(np.linalg.norm(v)) for v in (ab, bc, ac)]
            curvature = 2*float(np.linalg.norm(np.cross(ab, bc)))/math.prod(lengths) if all(v>0 for v in lengths) else None
            curvatures.append(curvature)
            turn_angles.append(float(np.degrees(np.arccos(np.clip(ab@bc/(lengths[0]*lengths[1]), -1, 1)))) if lengths[0]>0 and lengths[1]>0 else None)
            if chronology == "timed":
                before, after = float(b["time"]-a["time"]), float(c["time"]-b["time"])
                accelerations.append(float(np.linalg.norm(2*(bc/after-ab/before)/(before+after))))
    finite_curvatures = [v for v in curvatures if v is not None]
    curvature_median = float(np.median(finite_curvatures)) if finite_curvatures else None
    curvature_mad = float(np.median(abs(np.array(finite_curvatures)-curvature_median))) if finite_curvatures else None
    path_length = sum(segment_lengths) if segment_lengths else None
    net = float(np.linalg.norm(centers[-1]-centers[0])) if len(centers) >= 2 and chronology != "unordered" else None
    times = [row["time"] for row in registered if row["time"] is not None]
    selected_duration = float(attempted[-1]["time"]-attempted[0]["time"]) if chronology == "timed" and attempted else None
    covered_duration = float(times[-1]-times[0]) if len(times) >= 2 else None
    points = solution.get("points", [])
    depths = []
    sampled_points = 0
    if points and translated:
        if not isinstance(points, list) or len(points) > 50000: raise ValueError("Bounded sparse points required")
        subset = [points[index] for index in np.linspace(0, len(points)-1, min(512, len(points)), dtype=int)]
        xyz = np.array([_array(p.get("xyz"), (3,), "point.xyz") for p in subset])
        sampled_points = len(xyz)
        for row in translated:
            z = (xyz-row["c"])@row["r"][2]
            depths.extend(z[z>0].tolist())
    median_depth = float(np.median(depths)) if depths else None
    translation_depth_ratio = normalizer/median_depth if _number(median_depth) and median_depth > 0 else None
    if selected_duration and (covered_duration is None or covered_duration/selected_duration < thresholds["minTimedExtentFraction"]):
        reasons.append("Low registered temporal extent")
    rotation_only = support.get("rotationOnly") is True and not translated
    triangulation = support.get("medianTriangulationAngleDegrees")
    if not rotation_only and (not _number(triangulation) or triangulation < thresholds["minTriangulationDegrees"]):
        reasons.append("Triangulation/parallax support is missing or weak")
    allowed_orientation_limits = ("pure-rotation", "translation-and-depth-unobservable") if rotation_only else ()
    blocking_degeneracies = [v for v in degeneracies if v not in allowed_orientation_limits]
    if support.get("rotationOnly") is True and translated:
        reasons.append("Rotation-only support conflicts with translation-observable poses")
    reasons.extend("Recorded degeneracy: " + v for v in blocking_degeneracies)
    candidate = "insufficient-evidence"
    if rotation_only:
        if total_rotation is not None and total_rotation >= thresholds["minRotationDegrees"]:
            candidate = "rotation-dominant"
        else: reasons.append("Stationarity versus unresolved motion is not observable from these facts")
    elif len(translated) < thresholds["minRegistered"]:
        reasons.append("Too few translation-observable camera centers")
    elif normalizer <= 0 or (translation_depth_ratio is not None and translation_depth_ratio <= thresholds["maxTranslationSceneDepthRatio"]):
        reasons.append("Translation is negligible relative to recorded scene depth or collapsed; do not infer an arc")
    elif line["residuals"]["normalizedRms"] <= thresholds["maxLineNormalizedRms"]:
        candidate = "linear"
    else:
        candidate = "general-curve"
        if arc:
            improvement = 1-arc["residuals"]["rms"]/line["residuals"]["rms"] if line["residuals"]["rms"] > 0 else 0.
            arc["improvementOverLineFraction"] = improvement
            stable_radius = arc["stability"]["radiusRelativeRange"]
            if (plane["residuals"]["normalizedRms"] <= thresholds["maxPlaneNormalizedRms"]
                    and arc["residuals"]["normalizedRms"] <= thresholds["maxCircleNormalizedRms"]
                    and arc["angularSweepDegrees"] >= thresholds["minArcSweepDegrees"]
                    and improvement >= thresholds["minCircleImprovementFraction"]
                    and stable_radius is not None and stable_radius <= thresholds["maxRadiusRelativeRange"]
                    and arc["stability"]["successfulFits"] == arc["stability"]["attemptedFits"]
                    and arc["angularBacktrackFraction"] <= thresholds["maxAngularBacktrackFraction"]
                    and arc["maximumAdjacentAngleDegrees"] <= thresholds["maxArcAdjacentAngleDegrees"]):
                candidate = "arc-like"
    observed = [{"frameId": row["frame"]["id"], "center": row["c"].tolist() if row["c"] is not None else None,
                 "worldToCameraR": row["r"].tolist() if row["r"] is not None else None,
                 "timeSeconds": float(row["time"]-rows[0]["time"]) if chronology == "timed" else None,
                 "pts": row["frame"].get("pts"), "timeBaseNumerator": row["frame"].get("timeBaseNumerator"),
                 "timeBaseDenominator": row["frame"].get("timeBaseDenominator"),
                 "registered": row["r"] is not None} for row in rows]
    return {"schema": "forensic-path-analysis/v1", "sourceGeometrySha256": source_sha,
            "frameIds": [row["frame"]["id"] for row in rows], "chronology": chronology,
            "classification": {"label": "insufficient-evidence" if reasons else candidate, "candidate": candidate,
                               "status": "insufficient" if reasons else "provisional", "reasons": list(dict.fromkeys(reasons))},
            "thresholds": thresholds, "scale": {"mode": "relative", "normalizer": "camera-center-rms-radius", "value": normalizer if len(centers) >= 2 else None},
            "models": {"line": line, "plane": plane, "arc": arc}, "observed": observed,
            "rotations": {"increments": increments, "totalDegrees": total_rotation, "convention": "SO3 geodesic rotation magnitude between consecutive registered frames; no bridging registration gaps"},
            "metrics": {"sourceFrames": len(rows), "selectedFrames": len(attempted), "registeredFrames": len(registered), "translationObservableFrames": len(translated),
                        "registrationFraction": len(registered)/max(1, len(attempted)), "pathLengthRelative": path_length,
                        "pathLengthBridgesGaps": False, "netDisplacementRelative": net,
                        "pathEfficiency": net/path_length if path_length and len(segment_lengths) == len(attempted)-1 else None,
                        "segmentLengthsRelative": segment_lengths, "segmentSpeedsRelativePerSecond": speeds,
                        "viewDirectionToTangentDegrees": tangent_angles,
                        "discreteCurvatureRelativeInverse": curvatures, "discreteCurvatureMedianRelativeInverse": curvature_median,
                        "discreteCurvatureMadRelativeInverse": curvature_mad,
                        "turnAnglesDegrees": turn_angles, "accelerationsRelativePerSecondSquared": accelerations,
                        "curvatureMethod": "three-consecutive-observed-center circumcircle; no gap interpolation",
                        "cameraCenterCovarianceRelativeSquared": ((centers-centers.mean(0)).T@(centers-centers.mean(0))/len(centers)).tolist() if len(centers) else None,
                        "maximumDisplacementRelative": float(np.max(np.linalg.norm(centers[:, None]-centers[None, :], axis=2))) if len(centers) else None,
                        "selectedDurationSeconds": selected_duration, "registeredExtentSeconds": covered_duration,
                        "registeredTemporalExtentFraction": covered_duration/selected_duration if covered_duration is not None and selected_duration else None,
                        "translationSceneDepthRatio": translation_depth_ratio,
                        "sceneDepthReference": {"medianPositiveZRelative": median_depth, "sampledPoints": sampled_points,
                                                "positiveCameraPointPairs": len(depths), "method": "up-to-512-evenly-indexed-retained-points-all-registered-camera-positive-z"},
                        "registrationGaps": [row["frame"]["id"] for row in attempted if row["r"] is None],
                        "policyExcludedFrames": [{"frameId": row["frame"]["id"], "reasons": copy.deepcopy(row["frame"].get("reasons", []))} for row in rows if row["frame"]["state"] == "rejected"],
                        "translationGaps": [row["frame"]["id"] for row in rows if row["c"] is None]},
            "degeneracies": copy.deepcopy(degeneracies), "support": copy.deepcopy(support),
            "sensitivity": {"runs": [], "stable": None, "requiredAxes": list(SENSITIVITY_AXES)},
            "limitations": _limitations(solution.get("limitations"), ["Relative reconstruction scale; no metres or physical speed.",
                            "Model fits describe supplied reconstructed poses, not ground truth or media authenticity.",
                            "Thresholds are provisional until the recorded reference/corpus qualification completes.",
                            "One pose per frame assumes a global shutter and negligible motion during exposure; exposure integration and rolling shutter can violate this model and are not detected or excluded by this analysis.",
                            "Temporal extent is first-to-last support, not continuous coverage across registration gaps."])}


def align_similarity(source, target):
    """Proper (no reflection) least-squares Sim(3), for shape/qualification only."""
    a, b = np.asarray(source, float), np.asarray(target, float)
    if a.shape != b.shape or a.ndim != 2 or a.shape[1] != 3 or len(a) < 3 or not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError("Matching finite Nx3 arrays required for similarity alignment")
    ma, mb = a.mean(0), b.mean(0)
    aa, bb = a-ma, b-mb
    variance = float(np.sum(aa*aa))
    if variance <= 1e-20: return None
    u, singular, vt = np.linalg.svd(aa.T@bb)
    correction = np.eye(3)
    correction[-1, -1] = np.linalg.det(u@vt)
    rotation = u@correction@vt
    scale = float(np.sum(singular*np.diag(correction))/variance)
    if scale <= 0: return None
    translation = mb-scale*ma@rotation
    aligned = scale*a@rotation+translation
    return {"scale": scale, "rotationForRowVectors": rotation.tolist(), "translation": translation.tolist(),
            "rms": float(np.sqrt(np.mean(np.sum((aligned-b)**2, axis=1)))), "aligned": aligned.tolist(),
            "convention": "target ~= scale * source_row @ rotation + translation; proper Sim3, scale fitted, no reflection"}


def analyze_trajectory(solution, source_geometry_sha256, sensitivity_runs=None, threshold_config=THRESHOLDS_V1):
    if not isinstance(source_geometry_sha256, str) or SHA.fullmatch(source_geometry_sha256) is None:
        raise ValueError("Exact input geometry SHA-256 required")
    thresholds = _thresholds(threshold_config)
    result = _core(solution, source_geometry_sha256, thresholds)
    runs = [] if sensitivity_runs is None else sensitivity_runs
    if not isinstance(runs, list) or len(runs) > thresholds["maxSensitivityRuns"]: raise ValueError("At most five sensitivity runs")
    seen = set()
    comparisons = []
    base_points = {r["frameId"]: r["center"] for r in result["observed"] if r["center"] is not None}
    for run in runs:
        if not isinstance(run, dict) or set(run) != {"axis", "geometrySha256", "parametersSha256", "solution"}:
            raise ValueError("Sensitivity run requires exact axis, geometry, parameters and normalized solution")
        axis = run["axis"]
        if axis not in SENSITIVITY_AXES or axis in seen: raise ValueError("Sensitivity axes must be unique and supported")
        if any(not isinstance(run[k], str) or SHA.fullmatch(run[k]) is None for k in ("geometrySha256", "parametersSha256")):
            raise ValueError("Sensitivity evidence hashes required")
        encoded = json.dumps(run["solution"], sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
        if hashlib.sha256(encoded).hexdigest() != run["geometrySha256"]:
            raise ValueError("Sensitivity geometry differs from the recorded compact sorted UTF-8 artifact digest")
        seen.add(axis)
        other = _core(run["solution"], run["geometrySha256"], thresholds)
        other_points = {r["frameId"]: r["center"] for r in other["observed"] if r["center"] is not None}
        common = [key for key in base_points if key in other_points]
        alignment = align_similarity([other_points[k] for k in common], [base_points[k] for k in common]) if len(common) >= 3 else None
        normalized_rms = alignment["rms"]/result["scale"]["value"] if alignment and result["scale"]["value"] else None
        sweep_difference = abs(other["models"]["arc"]["angularSweepDegrees"]-result["models"]["arc"]["angularSweepDegrees"]) if other["models"]["arc"] and result["models"]["arc"] else None
        supported_comparison = other["classification"]["label"] != "insufficient-evidence" and result["classification"]["label"] != "insufficient-evidence"
        stable = other["classification"]["label"] == result["classification"]["label"]
        if normalized_rms is not None: stable = stable and normalized_rms <= thresholds["maxSensitivityNormalizedShapeRms"]
        if sweep_difference is not None and result["classification"]["candidate"] == "arc-like":
            stable = stable and sweep_difference <= thresholds["maxSensitivitySweepDifferenceDegrees"]
        if result["classification"]["candidate"] != "rotation-dominant" and normalized_rms is None: stable = False
        base_rotations = {r["frameId"]: np.array(r["worldToCameraR"]) for r in result["observed"] if r["worldToCameraR"] is not None}
        other_rotations = {r["frameId"]: np.array(r["worldToCameraR"]) for r in other["observed"] if r["worldToCameraR"] is not None}
        common_rotations = [k for k in base_rotations if k in other_rotations]
        rotation_errors = []
        if len(common_rotations) >= 2:
            first = common_rotations[0]
            for k in common_rotations[1:]:
                rotation_errors.append(rotation_degrees(base_rotations[k]@base_rotations[first].T, other_rotations[k]@other_rotations[first].T))
        maximum_rotation_error = max(rotation_errors) if rotation_errors else None
        stable = stable and maximum_rotation_error is not None and maximum_rotation_error <= thresholds["maxSensitivityRotationErrorDegrees"]
        comparisons.append({"axis": axis, "geometrySha256": run["geometrySha256"], "parametersSha256": run["parametersSha256"],
                            "classification": other["classification"], "commonFrames": common, "normalizedShapeRmsAfterSim3": normalized_rms,
                            "angularSweepDifferenceDegrees": sweep_difference, "maximumRelativeRotationErrorDegrees": maximum_rotation_error,
                            "stable": bool(stable) if supported_comparison else None})
    complete = seen == set(SENSITIVITY_AXES)
    supported_baseline = result["classification"]["label"] != "insufficient-evidence"
    supported_all = all(row["stable"] is not None for row in comparisons)
    stable = complete and supported_baseline and supported_all and all(row["stable"] for row in comparisons)
    result["sensitivity"].update({"runs": comparisons, "stable": bool(stable) if complete and supported_baseline and supported_all else None})
    if not complete:
        result["classification"]["label"] = "insufficient-evidence"
        result["classification"]["status"] = "insufficient"
        result["classification"]["reasons"].append("The five bounded sensitivity axes have not all been measured")
    elif supported_baseline and any(row["stable"] is False for row in comparisons):
        result["classification"]["label"] = "insufficient-evidence"
        result["classification"]["status"] = "unstable"
        result["classification"]["reasons"].append("Path inference is not stable across the recorded perturbations")
    elif not stable:
        result["classification"]["label"] = "insufficient-evidence"
        result["classification"]["status"] = "insufficient"
        result["classification"]["reasons"].append("At least one solution has insufficient support; this is not a measured path-instability claim")
    # Also reject NaN/Infinity before crossing the JSON evidence boundary.
    json.dumps(result, allow_nan=False)
    return _clean_json(result)


def bounded_sensitivity_plan(frame_ids):
    """Declarative requests only; the reference owner records exact actual settings.

    No commands, paths, ground truth, or hidden solver launch. The owner must
    report unavailable axes rather than claim this plan itself performed them.
    """
    if not isinstance(frame_ids, list) or not 6 <= len(frame_ids) <= 64 or any(not isinstance(v, str) or not v for v in frame_ids) or len(set(frame_ids)) != len(frame_ids):
        raise ValueError("Six to 64 unique frame IDs required")
    return {"version": "camera-path-sensitivity/v1", "maximumAdditionalSolves": 5,
            "runs": [{"axis": axis, "policy": policy} for axis, policy in zip(SENSITIVITY_AXES, [
                {"frameIds": list(dict.fromkeys(frame_ids[::2]+[frame_ids[-1]])), "sameSolverSettings": True},
                {"change": "stricter-match-acceptance", "recordExactValue": True},
                {"change": "declared-focal-uncertainty-or-explicit-assumption", "neverRelabelAssumedAsKnown": True},
                {"change": "remove-lowest-recorded-track-support-frame", "deterministicTieBreak": "frame-order"},
                {"change": "fixed-intrinsics-bundle-adjustment", "recordOptimizedParameterGroups": True}]) ]}


def to_trajectory(solution, path_analysis):
    """First-class relative camera trajectory, retaining exact source time/poses.

    The caller binds the normalized geometry's exact raw SHA through the path
    analysis. No file lookup, timestamp interpolation, gap filling, or new fit.
    """
    if not isinstance(path_analysis, dict) or path_analysis.get("schema") != "forensic-path-analysis/v1":
        raise ValueError("Validated path analysis required")
    sha = path_analysis.get("sourceGeometrySha256")
    if not isinstance(sha, str) or SHA.fullmatch(sha) is None: raise ValueError("Supporting geometry hash required")
    rows, chronology = _solution(solution, _thresholds(path_analysis.get("thresholds")))
    ids = [row["frame"]["id"] for row in rows]
    if ids != path_analysis.get("frameIds") or chronology != path_analysis.get("chronology"):
        raise ValueError("Path analysis describes a different frame scope")
    expected = _core(solution, sha, copy.deepcopy(THRESHOLDS_V1))
    for key in ("observed", "models", "metrics", "rotations", "scale"):
        if _clean_json(expected[key]) != path_analysis.get(key):
            raise ValueError("Path analysis measurements do not describe supplied geometry")
    registered = []
    gaps = []
    for row in rows:
        frame = row["frame"]
        if row["r"] is None:
            gaps.append({"frameId": frame["id"], "ordering": frame["ordering"], "state": frame["state"],
                         "reasons": copy.deepcopy(frame.get("reasons", []))})
            continue
        registered.append({"frameId": frame["id"], "ordering": frame["ordering"],
                           "pts": frame.get("pts"), "timeBaseNumerator": frame.get("timeBaseNumerator"),
                           "timeBaseDenominator": frame.get("timeBaseDenominator"),
                           "worldToCameraR": row["r"].tolist(),
                           "worldToCameraT": copy.deepcopy(frame["camera"].get("worldToCameraT")),
                           "center": row["c"].tolist() if row["c"] is not None else None,
                           "support": {"trackCount": frame["camera"].get("trackCount"),
                                       "reprojectionRmsPx": frame["camera"].get("reprojectionRmsPx")}})
    result = {"schema": "camera-trajectory/v1", "sourceGeometrySha256": sha,
              "chronology": chronology, "coordinateSystem": copy.deepcopy(solution["coordinateSystem"]),
              "frameIds": ids, "registeredFrames": registered, "registrationGaps": gaps,
              "translationGaps": copy.deepcopy(path_analysis["metrics"]["translationGaps"]),
              "metrics": copy.deepcopy(path_analysis["metrics"]), "rotations": copy.deepcopy(path_analysis["rotations"]),
              "scaleStatus": {"mode": "relative", "externalAnchor": None, "physicalSpeedAvailable": False},
              "limitations": _limitations(solution.get("limitations"), path_analysis.get("limitations"), ["Array order in unordered-photo evidence is an identity listing, not a temporal trajectory.",
                              "Missing registration and unobservable translation are preserved; no interpolation.",
                              "Camera coordinates have arbitrary reconstruction scale and world gauge."])}
    json.dumps(result, allow_nan=False)
    return _clean_json(result)
