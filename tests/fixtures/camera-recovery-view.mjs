/** Synthetic camera-recovery views for browser tests, over the synthetic LEGO scene's cameras.
 * SYN-1: TRAIN r_1–r_3 on a ring; the default arm recovers r_1 and r_2 and leaves r_3 unregistered; the estimated arm recovers
 * too few to align. SYN-1b: TEST r_10–r_12 along an arc; the default arm recovers all three; the estimated arm was refused. */
const hex = n => n.toString(16).padStart(64, "0");
const camera = (id, aligned, extra = {}) => ({
  cameraId: id, imageSha256: hex(id.length + Number(id.split("_")[1]) + 7), frameId: `00000000-0000-4000-8000-0000000000${id.split("_")[1].padStart(2, "0")}:0`,
  f3ReceiptId: `00000000-0000-4000-8000-0000000000${id.split("_")[1].padStart(2, "0")}`,
  state: aligned ? "registered" : "unregistered", reasons: aligned ? [] : ["No reference pose registered; translation and depth unresolved"],
  oracleCenter: [4, 0, 1.5], alignedCenter: aligned ? [4.01, 0, 1.5] : null, alignedCorners: aligned ? [[4.1, .1, 1.4], [4.1, -.1, 1.4], [4.1, -.1, 1.6], [4.1, .1, 1.6]] : null,
  centreError: aligned ? .01 : null, centreErrorNormalized: aligned ? .0025 : null, orientationErrorDegrees: aligned ? 1.4 : null,
  focalPx: aligned ? 960 : null, oracleFocalPx: 1111.1, trackCount: aligned ? 238 : null, reprojectionRmsPx: aligned ? .7 : null,
  matchedWith: id === "train:r_3" ? [] : [{ cameraId: id === "train:r_1" ? "train:r_2" : "train:r_1", inliers: 236 }], ...extra });
const metrics = aligned => ({ normalizedCentreRms: aligned ? .0012 : null, centreRms: aligned ? .0008 : null, centreMedian: null, centreMax: null,
  orientationRmsDegrees: aligned ? 1.52 : null, orientationMaxDegrees: aligned ? 1.67 : null, relativeRotationRmsDegrees: null, translationDirectionRmsDegrees: null,
  alignmentScale: aligned ? .43 : null, oracleRadius: aligned ? 3.9 : null });
const spread = aligned => aligned ? { rmsRadius: .9, maxSeparationDegrees: 22.6 } : { rmsRadius: null, maxSeparationDegrees: null };
/** Fresh nested objects per view: a test that mutates one view must not change another's. */
const common = () => ({ standing: { source: "SYNTHETIC_SOURCE", reconstruction: "F4_IMAGE_ONLY", oracle: "GENERATOR_CAMERAS_EVALUATION_ONLY", qualification: "UNQUALIFIED" },
  analyzer: { implementationSha256: hex(6), environmentSha256: hex(7) }, comparatorSha256: hex(5),
  repeat: { available: true, byteIdentical: true, sameRegisteredSet: true, normalizedCentreDiscrepancyMax: 0, orientationDiscrepancyMaxDegrees: 0 },
  referenceBounds: { registeredShare: .9, normalizedCentreRms: .05, relativeRotationRmsDegrees: 2, translationDirectionRmsDegrees: 10, note: "reference only" },
  limitations: ["Synthetic renders on a black background; not real-camera, physical-scene or F5 qualification."] });

export function syntheticRecoveryView() {
  return {
    ...common(), schema: "forensic-camera-recovery-view/v1", experimentId: "syn1-lego-30k-image-only/v1", label: "SYN-1 image-only camera recovery",
    caseId: "00000000-0000-4000-8000-000000000100", bindingSha256: hex(1), preregistrationSha256: hex(2), evaluationSha256: hex(3), oracleSha256: hex(4),
    selection: { rule: "ring-elevation-band/v1: 16 azimuth bins of 22.5° in the 15–45° elevation band", receiptId: "00000000-0000-4000-8000-000000000200",
      supplied: ["train:r_1", "train:r_2", "train:r_3"], orderRule: "ascending frame index" },
    coverage: { kind: "ring", split: "train", adjacentSeparationsDegrees: [6.2, 22.1, 36.6], arcLengthDegrees: 64.9, endpointSeparationDegrees: null, elevationRangeDegrees: [19.1, 38.6],
      description: "3 TRAIN views around a 360° ring at 19.1–38.6° elevation; neighbours 6.2–36.6° apart" },
    roles: null, arc: null,
    arms: [
      { id: "A-default", label: "F4 default policy (assumed intrinsics)", intrinsicsMode: "assumed", completion: "complete", receiptId: "5b925609-0000-4000-8000-000000000301", experimentId: "00000000-0000-4000-8000-000000000302",
        geometrySha256: hex(8), selected: 3, registered: 2, components: 1, aligned: true, alignmentCameras: 3, alignmentSpread: spread(true), metrics: metrics(true),
        cameras: [camera("train:r_1", true), camera("train:r_2", true), camera("train:r_3", false)], points: { count: 2, positions: [0, 0, 0, .1, .2, .3] }, diagnostics: [], failure: [] },
      { id: "A-repeat", label: "Repeat of A-default", intrinsicsMode: "assumed", completion: "complete", receiptId: "00000000-0000-4000-8000-000000000303", experimentId: "00000000-0000-4000-8000-000000000304",
        geometrySha256: hex(8), selected: 3, registered: 2, components: 1, aligned: true, alignmentCameras: 3, alignmentSpread: spread(true), metrics: metrics(true), cameras: [], points: null, diagnostics: [], failure: [] },
      { id: "B-estimated", label: "Solver-estimated intrinsics", intrinsicsMode: "estimated", completion: "complete", receiptId: "00000000-0000-4000-8000-000000000305", experimentId: "00000000-0000-4000-8000-000000000306",
        geometrySha256: hex(9), selected: 3, registered: 2, components: 2, aligned: false, alignmentCameras: 0, alignmentSpread: spread(false), metrics: metrics(false),
        cameras: [camera("train:r_1", false, { state: "registered" }), camera("train:r_2", false), camera("train:r_3", false)], points: null, diagnostics: [], failure: [] },
    ],
    posthoc: { label: "POST-HOC diagnostic; not a preregistered metric", sha256: hex(10), findings: [], refit: null,
      bands: [{ band: "0-15 deg", pairs: 4, with15Inliers: 4, medianInliers: 208 }, { band: "35-60 deg", pairs: 22, with15Inliers: 3, medianInliers: 0 }] },
  };
}

export function syntheticArcRecoveryView() {
  const ids = ["test:r_10", "test:r_11", "test:r_12"];
  const adjacency = [0, 1].map(k => ({ position: k + 1, from: ids[k], to: ids[k + 1], separationDegrees: 14.2, candidate: 900, accepted: 140, inliers: 98 - k * 40, supported: true, bothRegistered: true,
    relativeRotationErrorDegrees: .9, translationDirectionErrorDegrees: 1.3 }));
  return {
    ...common(), schema: "forensic-camera-recovery-view/v1", experimentId: "syn1b-lego-30k-dense-arc/v1", label: "SYN-1b image-only camera recovery",
    caseId: "00000000-0000-4000-8000-000000000110", bindingSha256: hex(11), preregistrationSha256: hex(12), evaluationSha256: hex(13), oracleSha256: hex(14),
    selection: { rule: "test-spiral-stride/v1: every 4th frame of the TEST spiral", receiptId: "00000000-0000-4000-8000-000000000210", supplied: ids, orderRule: "ascending frame index; on this spiral it is also the arc order" },
    coverage: { kind: "arc", split: "test", adjacentSeparationsDegrees: [14.1, 14.3], arcLengthDegrees: 28.4, endpointSeparationDegrees: 28.3, elevationRangeDegrees: [7.2, 8.0],
      description: "3 TEST-split views along one 28° arc (endpoints 28° apart) at 7.2–8.0° elevation; neighbours 14.1–14.3° apart" },
    roles: { historicalGaussian: "TEST: withheld from the historical Gaussian reconstruction's training and used for its evaluation.",
      syn1b: "F4 image inputs. After this run these 16 views are not untouched evaluation holdouts for this research track." },
    arms: [
      { id: "A-default", label: "F4 default policy (assumed intrinsics)", intrinsicsMode: "assumed", completion: "complete", receiptId: "012e39b0-0000-4000-8000-000000000311", experimentId: "00000000-0000-4000-8000-000000000312",
        geometrySha256: hex(15), selected: 3, registered: 3, components: 1, aligned: true, alignmentCameras: 3, alignmentSpread: spread(true), metrics: metrics(true),
        cameras: ids.map(id => camera(id, true, { matchedWith: [] })), points: { count: 1, positions: [1, 1, 1] }, diagnostics: [], failure: [] },
      { id: "A-repeat", label: "Repeat of A-default", intrinsicsMode: "assumed", completion: "complete", receiptId: "00000000-0000-4000-8000-000000000313", experimentId: "00000000-0000-4000-8000-000000000314",
        geometrySha256: hex(15), selected: 3, registered: 3, components: 1, aligned: true, alignmentCameras: 3, alignmentSpread: spread(true), metrics: metrics(true), cameras: [], points: null, diagnostics: [], failure: [] },
      { id: "B-estimated", label: "Solver-estimated intrinsics", intrinsicsMode: "estimated", completion: "failed", receiptId: "4065d4ad-0000-4000-8000-000000000315", experimentId: "00000000-0000-4000-8000-000000000316",
        geometrySha256: null, selected: 0, registered: 0, components: null, aligned: false, alignmentCameras: 0, alignmentSpread: spread(false), metrics: metrics(false), cameras: [], points: null, diagnostics: [],
        failure: ["Forensic validation or execution failed; no unverified output was sealed."] },
    ],
    posthoc: { label: "POST-HOC diagnostic; not a preregistered metric", sha256: hex(16), bands: [{ band: "0-15 deg", pairs: 2, with15Inliers: 2, medianInliers: 78 }],
      findings: ["B-estimated was refused at adoption: sparse point 328 carries COLMAP's invalid-point sentinel."],
      refit: { run: ["test:r_10", "test:r_11"], placed: { "test:r_10": { inRun: true, centreError: .021, orientationErrorDegrees: .87, nearestTrueCamera: "test:r_10" },
        "test:r_11": { inRun: true, centreError: .028, orientationErrorDegrees: 1.77, nearestTrueCamera: "test:r_11" }, "test:r_12": { inRun: false, centreError: 8.28, orientationErrorDegrees: 167, nearestTrueCamera: "test:r_10" } } } },
    arc: { label: "Preregistered SYN-1b measures", sha256: hex(17), order: ids,
      decision: { category: "PARTIAL IMPROVEMENT", readFrom: "A-default", standing: "Prospective engineering categories, not scientific qualification thresholds." },
      arms: [{ id: "A-default", completion: "complete", category: "PARTIAL IMPROVEMENT",
        distribution: { registeredPositions: [1, 2, 3], registered: 3, of: 3, registeredSpanDegrees: 28.4, arcLengthDegrees: 28.4, startRegionRegistered: true, endRegionRegistered: true, longestUnregisteredRun: 0, distributed: true },
        adjacency, adjacencySummary: { supported: 2, of: 2, longestSupportedChain: 2, supportedWithUnregisteredCamera: 0, unsupported: 0 },
        featureSupport: { pairsWith15Inliers: 3, pairs: 3 }, performance: { wallSeconds: 44.1, cpuUserSeconds: 43.6, maxResidentBytes: 216535040 } }] },
  };
}

export const SYN1_ID = "syn1-lego-30k-image-only/v1", SYN1B_ID = "syn1b-lego-30k-dense-arc/v1";
export const recoveryList = (...items) => ({ experiments: items });
export const ready = view => ({ experimentId: view.experimentId, label: view.experimentId === SYN1_ID ? "SYN-1 · ring" : "SYN-1b · dense arc", available: true, view });
export const absent = (id, short) => ({ experimentId: id, label: id === SYN1_ID ? "SYN-1 · ring" : "SYN-1b · dense arc", available: false, reason: `The ${short} run archive is not present on this host.` });
