import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { resolveGeometryInputs } from "@/lib/forensics/geometry-inputs";
import { parseGeometryParameters, INCREMENTAL_GEOMETRY_POLICY } from "@/lib/forensics/geometry-parameters";
import { validateGeometryOutputs, readGeometryView } from "@/lib/forensics/geometry-read-server";
import { validatePhotoNormalizationOutputs } from "@/lib/forensics/photo-normalization-read-server";
import { PHOTO_NORMALIZATION_POLICY, PHOTO_PRIOR_LABEL, photoNormalizationChainProblem } from "@/lib/forensics/photo-normalization-types";
import { parseIncrementalGeometryArtifact } from "@/lib/forensics/incremental-geometry-types";
import { geometryRejectionNotice } from "@/lib/forensics/geometry-types";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";

import { hash, revision, sealed, normalizationRecord, photoReceipt } from "./fixtures/forensic-photo-receipts.mjs";

function pythonAccepts(analyzerId, resolved) {
  const req = { version: 1, action: "execute", attemptId: randomUUID(), leaseToken: randomUUID(), specSha256: "e".repeat(64), analyzer: revision(analyzerId), resources: forensicAnalyzerResources(analyzerId), parameters: resolved.parameters,
    inputs: resolved.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal, artifactId: artifact.id, storage: artifact.storage })) };
  const py = spawnSync("python3", ["-I", "-B", "-c", "import sys,json;sys.path.insert(0,sys.argv[1]);from protocol import request;print(json.dumps(request(json.load(sys.stdin))))", path.resolve("forensics-server")], { input: JSON.stringify(req), encoding: "utf8", timeout: 5000 });
  assert.equal(py.status, 0, py.stderr); assert.deepEqual(JSON.parse(py.stdout), req);
}

test("a sealed normalization closes the hash chain from the acquired original to the adopted PNG and planes", async () => {
  const c = store.createForensicCase({ title: "Photo normalization chain" });
  const photo = await photoReceipt(c.id);
  await validatePhotoNormalizationOutputs(photo.spec, photo.attempt.id, Object.values(photo.outputs));
  const expected = { source: { evidenceId: photo.evidence.id, sha256: photo.evidence.original.sha256, byteLength: photo.evidence.original.byteLength }, policy: PHOTO_NORMALIZATION_POLICY, png: photo.outputs["normalized.png"], planes: photo.outputs["normalized-rgb24.raw"] };
  const record = () => JSON.parse(normalizationRecord(photo.evidence, expected.png, expected.planes).toString());
  assert.equal(photoNormalizationChainProblem(record(), expected), null);
  const breaks = [
    [r => { r.source.sha256 = "0".repeat(64); }, /different original/],
    [r => { r.source.unchangedCheck.sha256AfterOutputs = "0".repeat(64); r.source.unchangedCheck.equalToAcquired = false; }, /unchanged before and after/],
    [r => { r.outputs.png.sha256 = "0".repeat(64); }, /recorded PNG differs/],
    [r => { r.outputs.planes.byteLength += 1; }, /rgb24 planes differ/],
    [r => { r.frame.outputSha256 = "0".repeat(64); }, /recorded frame differs/],
    [r => { r.operations[1].input.sha256 = "0".repeat(64); }, /do not chain/],
    [r => { r.policy.maxLongSide = 2048; }, /policy differs/],
    [r => { r.intrinsicsPrior = { status: "declared-metadata-prior", label: "calibrated focal length", params: [1, 1, 1, 1] }; }, /neither labelled/],
  ];
  for (const [change, pattern] of breaks) { const r = record(); change(r); assert.match(photoNormalizationChainProblem(r, expected) ?? "accepted", pattern); }
  const forged = await photoReceipt(c.id, { tamper: r => { r.outputs.png.sha256 = "0".repeat(64); } });
  await assert.rejects(validatePhotoNormalizationOutputs(forged.spec, forged.attempt.id, Object.values(forged.outputs)), /recorded PNG differs/);
});

test("normalized photographs enter F4 frame selection unchanged in method, through the Python request boundary", async () => {
  const c = store.createForensicCase({ title: "Photos into F4" });
  const a = await photoReceipt(c.id), b = await photoReceipt(c.id);
  const resolved = await resolveGeometryInputs(c.id, "frame-selection", [b.receipt.id, a.receipt.id], { ...parseGeometryParameters("frame-selection", undefined), sourceMode: "unordered-images" });
  assert.deepEqual(resolved.parameters.frames.map(f => f.id), [`${b.receipt.id}:0`, `${a.receipt.id}:0`]);
  assert.equal(resolved.parameters.frames[0].nativeArtifactId, b.outputs["normalized-rgb24.raw"].id);
  assert.equal(resolved.parameters.frames[0].displayArtifactId, b.outputs["normalized.png"].id);
  assert.equal(resolved.parameters.frames[0].nativePixelFormat, "rgb24");
  assert.ok(resolved.parameters.frames[0].conversionPath.some(step => /photo-normalization\/v1, not a native decode/.test(step)), "the derivation is named in the frame's open conversion list");
  assert.deepEqual(resolved.inputs.map(i => i.role), ["native-frame-report", "native-frame", "geometry-display-input", "native-frame-report", "native-frame", "geometry-display-input"]);
  pythonAccepts("frame-selection", resolved);
  const forged = await photoReceipt(c.id, { tamper: r => { r.frame.outputSha256 = "0".repeat(64); } });
  await assert.rejects(resolveGeometryInputs(c.id, "frame-selection", [forged.receipt.id], parseGeometryParameters("frame-selection", undefined)), /disagree with sealed derivative lineage/);
});

test("the incremental method takes normalized photographs directly, binds each record, and refuses too few frames", async () => {
  const c = store.createForensicCase({ title: "Incremental photo inputs" });
  const photos = [await photoReceipt(c.id, { prior: "declared" }), await photoReceipt(c.id, { prior: "declared" }), await photoReceipt(c.id)];
  const policy = parseGeometryParameters("scene-geometry-incremental", undefined);
  const resolved = await resolveGeometryInputs(c.id, "scene-geometry-incremental", photos.map(p => p.receipt.id), policy);
  assert.deepEqual(resolved.parameters.frames.map(f => [f.sourceKind, f.recordSha256, f.inputOrder, f.sourceIdentity.inputOrder]),
    photos.map((p, i) => ["photo-normalization", p.outputs["normalization.json"].sha256, i, i]));
  assert.deepEqual(resolved.inputs.map(i => i.role), Array(3).fill(["geometry-display-input", "photo-normalization-record"]).flat());
  assert.ok(!resolved.inputs.some(i => i.role === "native-frame"), "the method reads display PNGs and records only");
  pythonAccepts("scene-geometry-incremental", resolved);
  await assert.rejects(resolveGeometryInputs(c.id, "scene-geometry-incremental", [photos[0].receipt.id], policy), /at least two frames; these receipts provide 1/);
  await assert.rejects(resolveGeometryInputs(c.id, "scene-geometry-incremental", photos.map(p => p.receipt.id), { ...policy, maxFrames: 2 }), /at most 2/);
  assert.equal(forensicAnalyzerResources("scene-geometry-incremental").threads, INCREMENTAL_GEOMETRY_POLICY.threads);
});

/** A record in the shape forensics-server/geometry_incremental.py writes: frames 0 and 1 in model 0, frame 2 outside. */
function incrementalRecord(params, mutate) {
  const frames = params.frames, R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const pose = i => ({ worldToCameraR: R, worldToCameraT: [0 - i, 0, 0], center: [i, 0, 0] }); // 0 - 0 is +0: the reader refuses -0
  const claim = { mode: "assumed", claim: "assumed focal length, not a calibration", status: "assumed", source: "focalLengthFactor 1.2", uncertainty: "unknown" };
  const cameras = [0, 1].map(i => ({ frameId: frames[i].id, model: "PINHOLE", params: [38.4, 38.4, 16, 12], intrinsicsClaim: claim, ...pose(i), observations: 40, reprojectionRmsPx: 0.4, registrationInliers: 60,
    guard: { flagged: false, adequateLinks: 1, reason: null, strongestLink: null } }));
  const outcome = i => i < 2 ? { outcome: "registered-primary", models: [0], reason: null } : { outcome: "not-registered", models: [], reason: "Not registered: last attempt (model 0) too few inliers" };
  const view = (f, i) => ({ id: f.id, sourceEvidenceId: f.sourceIdentity.sourceEvidenceId, streamIndex: 0, decodedOrdinal: 0, pts: null, timeBaseNumerator: null, timeBaseDenominator: null,
    nativeSha256: f.sourceIdentity.nativeSha256, displayProxySha256: f.sourceIdentity.displaySha256, width: f.sourceIdentity.width, height: f.sourceIdentity.height, ordering: i,
    state: i < 2 ? "registered" : "unregistered", reasons: i < 2 ? [] : [outcome(i).reason],
    camera: i < 2 ? { model: "PINHOLE", params: [38.4, 38.4, 16, 12], intrinsicsSource: { status: "assumed", source: claim.source, uncertainty: claim.uncertainty }, ...pose(i), trackCount: 40, reprojectionRmsPx: 0.4 } : null,
    features: [], sourceIdentity: f.sourceIdentity });
  const record = {
    schema: "forensic-geometry-incremental/v1", method: "scene-geometry-incremental/v1", policy: params.policy,
    coordinateSystem: { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" },
    thresholds: { identity: "colmap-3.13-default/v1" }, intrinsics: { mode: "assumed", claims: {} },
    frames: frames.map((f, i) => ({ id: f.id, sourceKind: f.sourceKind, inputOrder: i, width: f.sourceIdentity.width, height: f.sourceIdentity.height, displaySha256: f.sourceIdentity.displaySha256,
      nativeSha256: f.sourceIdentity.nativeSha256, usable: true, rejectionReasons: [], featureCount: 300, ...outcome(i) })),
    matchGraph: { minInliers: 15, pairCount: 3, edgeCount: 1, components: [] },
    models: [{ index: 0, status: "kept", primary: true, initialPair: [frames[0].id, frames[1].id], registeredCount: 2, registeredFrameIds: [frames[0].id, frames[1].id], pointCount: 0, reprojectionRmsPx: 0.4,
      medianTriangulationAngleDegrees: 5, maximumRelativeFocalChange: 0, guardFlaggedFrameIds: [], cameras, points: [], pointExclusions: { rule: "", count: 0, points: [] }, gauge: "model-local similarity gauge; not comparable with any other model",
      initialization: { relaxationStep: 1, relaxed: true, initMinNumInliers: 50, initMinTriAngleDegrees: 16 } }],
    primaryModelIndex: 0, merge: { attempted: false, reason: "Models are separate components; nothing is merged." },
    attempts: [{ model: 0, phase: "initial-pair", frameIds: [frames[0].id, frames[1].id], outcome: "registered", inliers: 60, visiblePoints: null, reason: null }],
    guard: { version: "wide-baseline-link-guard/v1", minSharedPoints: 30, maxViewAngleDegrees: 60, rule: "Flags are reported, never used to delete or move a camera.", flaggedFrameIds: [] },
    summary: { inputFrames: 3, usableFrames: 3, modelCount: 1, keptModelCount: 1, registeredInPrimary: 2, registeredInAnyModel: 2, guardFlaggedCount: 0 },
    execution: { threads: 4, extractionThreads: 4, matchingWorkers: 4, mapperThreads: 1, determinism: "single-threaded mapper" },
    primaryView: { schema: "forensic-geometry/v1", coordinateSystem: { handedness: "right", cameraAxes: "x-right-y-down-z-forward", poseConvention: "world-to-camera", scale: "relative" }, chronology: "unordered",
      frames: frames.map(view), points: [], pairs: [], support: { connectedComponents: 1, medianTriangulationAngleDegrees: 5, rotationOnly: false, staticSceneSupport: "insufficient", intrinsicsStable: true, degeneracies: [] },
      diagnostics: [], limitations: [] },
    diagnostics: [], limitations: ["No F5 camera authority."],
  };
  mutate?.(record);
  return record;
}

async function incrementalReceipt(c, mutate) {
  const photos = [await photoReceipt(c.id), await photoReceipt(c.id), await photoReceipt(c.id)];
  const resolved = await resolveGeometryInputs(c.id, "scene-geometry-incremental", photos.map(p => p.receipt.id), parseGeometryParameters("scene-geometry-incremental", undefined));
  return sealed(c.id, "scene-geometry-incremental", { inputs: resolved.inputs, parameters: resolved.parameters, evidenceId: resolved.inputs[0].evidenceId, parents: resolved.inputs.map(i => i.artifact) }, [
    ["incremental-geometry.json", "analysis-report", Buffer.from(JSON.stringify(incrementalRecord(resolved.parameters, mutate)))],
    ["solver-details.json", "analysis-report", Buffer.from("{}")],
    ["matches.npz", "analysis-report", Buffer.from("npz fixture")],
  ]);
}

test("an incremental receipt is adopted and drawn only when its record, primary view and frames match the frozen request", async () => {
  const c = store.createForensicCase({ title: "Incremental lineage" });
  const good = await incrementalReceipt(c);
  await validateGeometryOutputs(good.spec, good.attempt.id, Object.values(good.outputs));
  const view = await readGeometryView(good.receipt.id);
  assert.equal(view.method, "scene-geometry-incremental");
  assert.equal(view.notice, null);
  assert.equal(view.geometry.frames.filter(f => f.state === "registered").length, 2);
  assert.match(view.incremental.line, /^2 of 3 frames registered in the largest model/);
  assert.equal(view.incremental.frames[2].outcome, "not-registered");
  assert.deepEqual(view.incremental.models[0].initialization, { relaxationStep: 1, relaxed: true, initMinNumInliers: 50, initMinTriAngleDegrees: 16 }, "a relaxed initialization is visible per model");
  for (const mutate of [
    r => { r.merge.attempted = true; },
    r => { r.frames.reverse(); r.frames.forEach((f, i) => { f.inputOrder = i; }); },
    r => { r.primaryView.frames[0].sourceIdentity = { ...r.primaryView.frames[0].sourceIdentity, displayArtifactId: randomUUID() }; },
    r => { r.models[0].cameras[1].center = [5, 0, 0]; },
    r => { r.primaryView.frames[2].state = "registered"; r.primaryView.frames[2].reasons = []; r.primaryView.frames[2].camera = r.primaryView.frames[1].camera; },
    r => { r.policy = { ...r.policy, maxFeatures: 4096 }; },
  ]) {
    const bad = await incrementalReceipt(c, mutate);
    await assert.rejects(validateGeometryOutputs(bad.spec, bad.attempt.id, Object.values(bad.outputs)));
  }
});

test("a reconstruction that registered nothing says so plainly, frame by frame, instead of reading as a success", () => {
  const frame = (id, state, reasons) => ({ id, state, reasons });
  assert.equal(geometryRejectionNotice({ frames: [frame("a:0", "registered", []), frame("b:0", "rejected", ["too dark"])] }), null);
  const all = geometryRejectionNotice({ frames: [frame("a:0", "rejected", ["unsupported dimensions: geometry V1 accepts 32–1024 pixels per axis without resizing"]), frame("b:0", "rejected", ["insufficient sharpness under declared threshold"])] });
  assert.match(all, /^Every frame was rejected \(2 of 2\); no camera was recovered\./);
  assert.match(all, /a:0: unsupported dimensions/); assert.match(all, /b:0: insufficient sharpness/);
  assert.match(geometryRejectionNotice({ frames: [frame("a:0", "unregistered", ["no inliers"])] }), /^No frame was registered \(1 of 1/);
  assert.match(geometryRejectionNotice({ frames: [] }), /bound no frames/);
});

test("the incremental record parser refuses a merged, unlabelled or mis-centred record", () => {
  const params = { policy: { ...INCREMENTAL_GEOMETRY_POLICY }, frames: [0, 1, 2].map(i => ({ id: `${randomUUID()}:0`, sourceKind: "photo-normalization",
    sourceIdentity: { id: null, sourceEvidenceId: randomUUID(), receiptId: randomUUID(), streamIndex: 0, decodedOrdinal: 0, pts: "0", timeBaseNumerator: "1", timeBaseDenominator: "1", nativeSha256: hash(`n${i}`), displaySha256: hash(`d${i}`),
      nativeArtifactId: randomUUID(), displayArtifactId: randomUUID(), width: 32, height: 24, bitDepth: 8, nativePixelFormat: "rgb24", decoderBuild: "d".repeat(64), conversionPath: [], displayConversion: [], statistics: {}, inputOrder: i } })) };
  params.frames.forEach(f => { f.sourceIdentity.id = f.id; });
  assert.equal(parseIncrementalGeometryArtifact(incrementalRecord(params)).summary.registeredInPrimary, 2);
  for (const [mutate, pattern] of [
    [r => { r.merge.attempted = true; }, /merged/],
    [r => { r.models[0].cameras[0].intrinsicsClaim.claim = ""; }, /intrinsics claim label/],
    [r => { r.models[0].cameras[1].center = [3, 0, 0]; }, /-R\^T t/],
    [r => { r.frames[2].reason = null; }, /no reason/],
    [r => { r.primaryModelIndex = null; }, /primary model marking/],
    [r => { delete r.models[0].initialization; }, /model initialization/],
    [r => { r.models[0].initialization.relaxed = false; }, /which initialization thresholds started it/],
    [r => { r.models[0].initialization.relaxationStep = 5; }, /relaxation step/],
  ]) assert.throws(() => parseIncrementalGeometryArtifact(incrementalRecord(params, mutate)), pattern);
  assert.equal(INCREMENTAL_GEOMETRY_POLICY.intrinsicsMode, "estimated", "COLMAP's default: the start focal length is refined and labelled an estimate");
});
