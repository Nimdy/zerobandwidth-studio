// Governed photographic reconstruction (#18, owner 2026-12-10): admission, guardian requirement, worker progress and
// cancellation, held-back disjointness, PLY lineage and the read seam. Isolated data (tests/setup.mjs); the native
// service is a stub; nothing here touches CUDA, ComfyUI or the live app.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { normalizedPhotoFrame, resolveGeometryInputs } from "@/lib/forensics/geometry-inputs";
import { parseGeometryParameters } from "@/lib/forensics/geometry-parameters";
import { PHOTO_NORMALIZATION_POLICY, PHOTO_PRIOR_LABEL } from "@/lib/forensics/photo-normalization-types";
import { forensicAnalyzerResources, forensicAnalyzerCapabilities, parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
import { parseReconstructionParameters, registeredReconstructionParameters, RECONSTRUCTION_LABELS, RECONSTRUCTION_ROLES, LOCALIZE_ROLES, reconstructionEntrySha256, reconstructionRegistry,
  GAUSSIAN_RECIPES, LOCALIZE_LEARNED_ROLES, RECONSTRUCTION_LEARNED_ROLES } from "@/lib/forensics/reconstruction-parameters";
import { DA3_INIT, learnedRun, trainedLearnedSplat } from "./fixtures/scene-source-reconstruction.mjs";
import { resolveLocalizeInputs, resolveReconstructionInputs } from "@/lib/forensics/reconstruction-inputs";
import { validateLocalizeOutputs, validateReconstructionOutputs, validateReconstructionExecutionAdmission, parseReconstructionProgress, readReconstructionScene, RECONSTRUCTION_SOURCE_NAMES } from "@/lib/forensics/reconstruction-read-server";
import * as worker from "@/lib/forensics/execution-server";
import * as jobs from "@/lib/projects/gpu-job-store";
import { cockpitDb } from "@/lib/server/sqlite";
import { prepareForensicGpuAnalysis, ForensicResourceRefusal } from "@/lib/projects/model-residency";
import * as route from "@/app/api/forensics/reconstruction/[receiptId]/route";

const GiB = 1024 ** 3, MiB = 1024 ** 2;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const application = { buildSha: forensicHash({ fixture: true }), buildIdentity: { fixture: true }, hostQualification: { fixture: true } };
const revision = id => ({ id, version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) });
const offered = ["gaussian-reconstruction", "scene-geometry-localize", "spatial-runtime-probe"];
const registry = async () => ({ service: { available: true, reason: null }, analyzers: offered.map(id => ({ id, available: true, reason: null, revision: revision(id), resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) });
const SMOKE = registeredReconstructionParameters("3dgs-smoke-synthetic-200/v1", "reconstruction-evaluation/v1");
const jobCount = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n;

/** A sealed experiment with the given outputs, through the store's own adoption and sealing. */
async function sealed(caseId, analyzerId, { inputs, parameters, evidenceId, parents }, files) {
  const now = new Date().toISOString(), analyzer = revision(analyzerId), resources = forensicAnalyzerResources(analyzerId);
  const base = { schema: resources.gpu ? "forensic-experiment/v2" : "forensic-experiment/v1", id: randomUUID(), caseId, inputs, analyzer, parameters, parametersSha256: forensicHash(parameters), resources, createdAt: now };
  const spec = store.createExperimentSpec({ ...base, specSha256: forensicHash(base) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const scratch = await createAttemptScratch(attempt.id), outputs = {};
  for (const [name, role, make, own] of files) {
    const bytes = typeof make === "function" ? make(outputs) : make;
    await writeFile(path.join(scratch.outputs, name), bytes);
    outputs[name] = await store.adoptDerivedArtifact({ caseId, evidenceId, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: own ?? parents, role, expected: { sha256: hash(bytes), byteLength: bytes.length } }, name);
  }
  const receipt = await store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: inputs.map(i => i.artifact), analyzer, environmentSha256: analyzer.environmentSha256,
    execution: { fixture: true }, outputs: Object.values(outputs), findings: [], limitations: ["Synthetic sealed contract fixture; no image decoded."], completion: "complete", sealedAt: now }, undefined, { status: "succeeded", details: {} });
  return { receipt, spec: store.readExperimentSpec(spec.id), attempt, outputs };
}

function normalizationRecord(evidence, png, planes, width, height) {
  return Buffer.from(JSON.stringify({
    schema: "forensic-photo-normalization/v1", method: "photo-normalization/v1", policy: { ...PHOTO_NORMALIZATION_POLICY },
    source: { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength, container: "jpeg", storedWidth: width, storedHeight: height,
      unchangedCheck: { sha256BeforeDecode: evidence.original.sha256, sha256AfterOutputs: evidence.original.sha256, equalToAcquired: true }, role: "encoded-original; never modified or replaced as evidence" },
    operations: [
      { index: 4, operation: "encode", output: { basename: "normalized.png", sha256: png.sha256, byteLength: png.byteLength } },
      { index: 5, operation: "png-decode", input: { basename: "normalized.png", sha256: png.sha256 }, output: { basename: "normalized-rgb24.raw", sha256: planes.sha256, byteLength: planes.byteLength } },
    ],
    outputs: { png: { basename: "normalized.png", sha256: png.sha256, byteLength: png.byteLength, role: "display-proxy" }, planes: { basename: "normalized-rgb24.raw", sha256: planes.sha256, byteLength: planes.byteLength, role: "other", pixelFormat: "rgb24" } },
    frame: { sourceEvidenceId: evidence.id, streamIndex: 0, decodedOrdinal: 0, pts: "0", timeBaseNumerator: "1", timeBaseDenominator: "1", nativePixelFormat: "rgb24", bitDepth: 8, width, height,
      basename: "normalized-rgb24.raw", outputSha256: planes.sha256, decoderBuild: "d".repeat(64), conversionPath: ["derived: photo-normalization/v1, not a native decode"],
      statistics: { laplacianVariance: 40 }, displayProxy: { basename: "normalized.png", sha256: png.sha256, conversion: ["the normalized PNG derivative itself"], analysisSource: true } },
    intrinsicsPrior: { status: "unknown", label: PHOTO_PRIOR_LABEL, reason: "No FocalLengthIn35mmFormat is declared." },
  }));
}
/** One sealed photo-normalization receipt at 160x120; `evidence` reuses an acquired original (a second normalization). */
async function photoReceipt(caseId, evidence) {
  evidence ??= await store.acquireEvidence({ caseId, originalFilename: "photo.jpg", declaredMime: "image/jpeg", sourceMethod: "upload", ...application }, (async function* () { yield Buffer.from(`\xff\xd8\xff${randomUUID()}`); })());
  const inputs = [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }];
  const result = await sealed(caseId, "photo-normalization", { inputs, parameters: { ...PHOTO_NORMALIZATION_POLICY }, evidenceId: evidence.id, parents: [evidence.original] }, [
    ["normalized.png", "display-proxy", Buffer.from(`png fixture ${randomUUID()}`)],
    ["normalized-rgb24.raw", "other", Buffer.concat([Buffer.from(randomUUID()), Buffer.alloc(160 * 120 * 3 - 36, 91)])],
    ["normalization.json", "analysis-report", outputs => normalizationRecord(evidence, outputs["normalized.png"], outputs["normalized-rgb24.raw"], 160, 120)],
  ]);
  return { ...result, evidence };
}

/** forensics-server/geometry_incremental.py's shape: frames 0 and 1 registered in model 0, frame 2 a mapper input only. */
function incrementalRecord(params) {
  const frames = params.frames, R = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const pose = i => ({ worldToCameraR: R, worldToCameraT: [0 - i, 0, 0], center: [i, 0, 0] });
  const claim = { mode: "assumed", claim: "assumed focal length, not a calibration", status: "assumed", source: "focalLengthFactor 1.2", uncertainty: "unknown" };
  const cameras = [0, 1].map(i => ({ frameId: frames[i].id, model: "PINHOLE", params: [38.4, 38.4, 80, 60], intrinsicsClaim: claim, ...pose(i), observations: 40, reprojectionRmsPx: 0.4, registrationInliers: 60,
    guard: { flagged: false, adequateLinks: 1, reason: null, strongestLink: null } }));
  const outcome = i => i < 2 ? { outcome: "registered-primary", models: [0], reason: null } : { outcome: "not-registered", models: [], reason: "Not registered: last attempt (model 0) too few inliers" };
  const view = (f, i) => ({ id: f.id, sourceEvidenceId: f.sourceIdentity.sourceEvidenceId, streamIndex: 0, decodedOrdinal: 0, pts: null, timeBaseNumerator: null, timeBaseDenominator: null,
    nativeSha256: f.sourceIdentity.nativeSha256, displayProxySha256: f.sourceIdentity.displaySha256, width: f.sourceIdentity.width, height: f.sourceIdentity.height, ordering: i,
    state: i < 2 ? "registered" : "unregistered", reasons: i < 2 ? [] : [outcome(i).reason],
    camera: i < 2 ? { model: "PINHOLE", params: [38.4, 38.4, 80, 60], intrinsicsSource: { status: "assumed", source: claim.source, uncertainty: claim.uncertainty }, ...pose(i), trackCount: 40, reprojectionRmsPx: 0.4 } : null,
    features: [], sourceIdentity: f.sourceIdentity });
  return {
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
}
async function incrementalReceipt(caseId) {
  const photos = [await photoReceipt(caseId), await photoReceipt(caseId), await photoReceipt(caseId)];
  const resolved = await resolveGeometryInputs(caseId, "scene-geometry-incremental", photos.map(p => p.receipt.id), parseGeometryParameters("scene-geometry-incremental", undefined));
  const result = await sealed(caseId, "scene-geometry-incremental", { inputs: resolved.inputs, parameters: resolved.parameters, evidenceId: resolved.inputs[0].evidenceId, parents: resolved.inputs.map(i => i.artifact) }, [
    ["incremental-geometry.json", "analysis-report", Buffer.from(JSON.stringify(incrementalRecord(resolved.parameters)))],
    ["solver-details.json", "analysis-report", Buffer.from("{}")],
    ["matches.npz", "analysis-report", Buffer.from("npz fixture")],
  ]);
  return { ...result, photos, geometry: result.outputs["incremental-geometry.json"] };
}
/** The record scene-geometry-localize writes: first query registered at an estimated pose, the rest failed with a reason. */
function localizationRecord(geometrySha, queryShas, change) {
  const record = { schema: "forensic-localization/v1", method: "scene-geometry-localize/v1", model: { sha256: geometrySha, sha256After: geometrySha }, modelMutated: false,
    frames: queryShas.map((sha, i) => i === 0
      ? { displaySha256: sha, status: "registered", reason: null, params: [38.4, 38.4, 80, 60], worldToCameraR: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [0.5, 0, 1], width: 160, height: 120 }
      : { displaySha256: sha, status: "failed", reason: "Not registered: too few inliers against the frozen model", params: null, worldToCameraR: null, worldToCameraT: null, width: 160, height: 120 }) };
  change?.(record);
  return Buffer.from(JSON.stringify(record));
}
async function sealedLocalize(caseId, inputs, change) {
  const queries = inputs.filter(i => i.role === LOCALIZE_ROLES.query).map(i => i.artifact.sha256);
  return sealed(caseId, "scene-geometry-localize", { inputs, parameters: { version: "scene-geometry-localize/v1" }, evidenceId: inputs[0].evidenceId, parents: inputs.map(i => i.artifact) }, [
    ["localization.json", "analysis-report", Buffer.from(localizationRecord(inputs[0].artifact.sha256, queries, change))],
  ]);
}
/** An incremental model, two held-back photographs and a sealed localization against it. */
async function scene() {
  const c = store.createForensicCase({ title: `Governed reconstruction ${randomUUID()}` });
  const inc = await incrementalReceipt(c.id);
  const held = [await photoReceipt(c.id), await photoReceipt(c.id)];
  const localize = await resolveLocalizeInputs(c.id, [inc.receipt.id, ...held.map(p => p.receipt.id)], { version: "scene-geometry-localize/v1" });
  const loc = await sealedLocalize(c.id, localize.inputs);
  return { c, inc, held, localize, loc };
}
const code = expected => error => { assert.equal(error.code, expected, `${error.code}: ${error.message}`); return true; };

test("parameters name a registered configuration and criteria by hash; DA3 and undeclared records are refused", () => {
  const registry = reconstructionRegistry();
  assert.deepEqual(parseReconstructionParameters(SMOKE), SMOKE);
  assert.equal(SMOKE.configSha256, reconstructionEntrySha256(registry.configs["3dgs-smoke-synthetic-200/v1"]));
  assert.deepEqual(parseForensicAnalyzerParameters("gaussian-reconstruction", undefined), registeredReconstructionParameters("3dgs-tum-640x480-30k/v1", "reconstruction-evaluation/v1"), "the listing shows the owner-authorized TUM pair");
  assert.throws(() => parseReconstructionParameters({ ...SMOKE, recipeId: "learned-geometry-da3-base/v1" }), code("recipe-analyzer-mismatch"));
  assert.throws(() => parseReconstructionParameters({ ...SMOKE, configSha256: "0".repeat(64) }), code("config-undeclared"));
  assert.throws(() => parseReconstructionParameters({ ...SMOKE, configId: "3dgs-tum-640x480-30k/v1" }), code("config-undeclared"), "an id with another record's hash");
  assert.throws(() => parseReconstructionParameters({ ...SMOKE, criteriaSha256: "0".repeat(64) }), code("criteria-undeclared"));
  assert.throws(() => parseReconstructionParameters({ ...SMOKE, steps: 10 }), code("invalid-request"));
  assert.throws(() => parseReconstructionParameters({ ...SMOKE, recipeId: "gaussian-reconstruction/v9" }), code("invalid-request"));
});

test("the guardian admits exactly the reconstruction tuple under its own named requirement and never widens the spatial one", async () => {
  const reconstruction = forensicAnalyzerResources("gaussian-reconstruction"), probe = forensicAnalyzerResources("spatial-runtime-probe");
  assert.deepEqual({ ...reconstruction, gpuProfile: undefined }, { ramBytes: 16 * GiB, scratchBytes: GiB, threads: 2, timeoutSeconds: 10800, gpu: true, gpuProfile: undefined });
  const calls = [];
  const deps = (change = {}) => ({ profileId: () => "dgx-spark", assertQueueSafe: async () => calls.push("queue"), releasePlanner: async () => { calls.push("planner"); return { action: "released", waitedMs: 0 }; },
    freeMemory: async () => calls.push("unload"), markResident: value => calls.push(["resident", value]), readHostMemory: () => { calls.push("pool"); return { availableGb: 40 }; }, scratchAvailableBytes: () => 4 * GiB, ...change });
  const input = (limits, analyzerId) => ({ jobId: randomUUID(), scratchRoot: "/isolated", limits, assertLive() {}, ...(analyzerId ? { analyzerId } : {}) });
  const admitted = await prepareForensicGpuAnalysis(input(reconstruction, "gaussian-reconstruction"), deps());
  assert.equal(admitted.requirementId, "bounded-forensic-reconstruction-gpu-v1");
  assert.deepEqual(calls, ["queue", "planner", "unload", ["resident", null], "pool"], "the same guardian path: Comfy queue, planner release, Comfy unload, host pool");
  assert.equal(admitted.host.requiredBytes, 16 * GiB + 8 * GiB + 8 * GiB);
  assert.equal(admitted.scratch.requiredBytes, GiB + GiB);
  assert.equal((await prepareForensicGpuAnalysis(input(probe, "spatial-runtime-probe"), deps())).requirementId, "bounded-forensic-gpu-v1", "the existing tuple is unchanged");
  const refusedBudget = async (limits, analyzerId) => assert.rejects(prepareForensicGpuAnalysis(input(limits, analyzerId), deps()), error => error instanceof ForensicResourceRefusal && error.stage === "budget");
  await refusedBudget(reconstruction);
  await refusedBudget(reconstruction, "gaussian-train");
  await refusedBudget(probe, "gaussian-reconstruction");
  for (const change of [{ timeoutSeconds: 10799 }, { scratchBytes: 2 * GiB }, { threads: 3 }, { ramBytes: 32 * GiB }, { gpuProfile: { ...reconstruction.gpuProfile, maxTasks: 65 } }]) await refusedBudget({ ...reconstruction, ...change }, "gaussian-reconstruction");
  for (const [change, stage] of [[{ profileId: () => "rtx5090" }, "host"], [{ readHostMemory: () => ({ availableGb: 31.99 }) }, "host-memory"], [{ scratchAvailableBytes: () => GiB }, "scratch"]]) {
    await assert.rejects(prepareForensicGpuAnalysis(input(reconstruction, "gaussian-reconstruction"), deps(change)), error => error instanceof ForensicResourceRefusal && error.stage === stage);
  }
  let unloaded = false;
  await assert.rejects(prepareForensicGpuAnalysis(input(reconstruction, "gaussian-reconstruction"), deps({ assertQueueSafe: async () => { throw new Error("raw Comfy job active"); }, freeMemory: async () => { unloaded = true; } })), /raw Comfy job active/);
  assert.equal(unloaded, false, "a busy Comfy queue refuses before anything is unloaded");
});

test("localization takes only held-back photographs: any photograph the frozen model was given is refused", async () => {
  const { c, inc, held, localize, loc } = await scene();
  assert.deepEqual(localize.inputs.map(i => i.role), [LOCALIZE_ROLES.model, LOCALIZE_ROLES.modelFrame, LOCALIZE_ROLES.modelFrame, LOCALIZE_ROLES.query, LOCALIZE_ROLES.query]);
  assert.equal(localize.inputs[0].artifact.id, inc.geometry.id);
  await validateLocalizeOutputs(loc.spec, loc.attempt.id, Object.values(loc.outputs));
  const ids = rest => [inc.receipt.id, held[0].receipt.id, ...rest];
  for (const mapper of inc.photos) {
    // Registered or not, an incremental input shaped the model.
    await assert.rejects(resolveLocalizeInputs(c.id, ids([mapper.receipt.id]), { version: "scene-geometry-localize/v1" }), error => error.code === "heldout-in-training" && /same bytes/.test(error.message));
  }
  const renormalized = await photoReceipt(c.id, inc.photos[2].evidence);
  await assert.rejects(resolveLocalizeInputs(c.id, ids([renormalized.receipt.id]), { version: "scene-geometry-localize/v1" }), error => error.code === "heldout-in-training" && /acquired evidence/.test(error.message));
  const reordered = await sealedLocalize(c.id, localize.inputs, r => r.frames.reverse());
  await assert.rejects(validateLocalizeOutputs(reordered.spec, reordered.attempt.id, Object.values(reordered.outputs)), /exactly its query photographs/);
});

test("reconstruction inputs: incremental model, its localization, training frames, registered held-back frames — disjoint and exact", async () => {
  const { c, inc, held, localize, loc } = await scene();
  const resolved = await resolveReconstructionInputs(c.id, [inc.receipt.id, loc.receipt.id], SMOKE);
  assert.deepEqual(resolved.inputs.map(i => i.role), [RECONSTRUCTION_ROLES.geometry, RECONSTRUCTION_ROLES.localization, RECONSTRUCTION_ROLES.train, RECONSTRUCTION_ROLES.train, RECONSTRUCTION_ROLES.heldout]);
  assert.deepEqual(resolved.inputs.slice(2, 4).map(i => i.artifact.sha256), inc.photos.slice(0, 2).map(p => p.outputs["normalized.png"].sha256), "training = the primary model's registered frames");
  assert.equal(resolved.inputs[4].artifact.sha256, held[0].outputs["normalized.png"].sha256, "only the registered held-back photograph is evaluated");
  // A localization that queried a photograph the mapper was given cannot measure the model.
  const leak = { evidenceId: inc.photos[2].evidence.id, artifact: inc.photos[2].outputs["normalized.png"], role: LOCALIZE_ROLES.query, ordinal: localize.inputs.length };
  const leaked = await sealedLocalize(c.id, [...localize.inputs, leak]);
  await assert.rejects(resolveReconstructionInputs(c.id, [inc.receipt.id, leaked.receipt.id], SMOKE), code("heldout-in-training"));
  // Localization made against another geometry artifact, or one that does not prove the model unchanged, is refused.
  const other = await incrementalReceipt(c.id);
  await assert.rejects(resolveReconstructionInputs(c.id, [other.receipt.id, loc.receipt.id], SMOKE), error => error.code === "localization-model-mismatch" && /frozen model input/.test(error.message));
  const wrongModel = await sealedLocalize(c.id, localize.inputs, r => { r.model.sha256 = "0".repeat(64); });
  await assert.rejects(resolveReconstructionInputs(c.id, [inc.receipt.id, wrongModel.receipt.id], SMOKE), error => error.code === "localization-model-mismatch" && /exact geometry artifact/.test(error.message));
  const mutated = await sealedLocalize(c.id, localize.inputs, r => { r.modelMutated = true; });
  await assert.rejects(resolveReconstructionInputs(c.id, [inc.receipt.id, mutated.receipt.id], SMOKE), /unchanged/);
  const nothing = await sealedLocalize(c.id, localize.inputs, r => { r.frames[0] = { ...r.frames[1], displaySha256: r.frames[0].displaySha256 }; });
  await assert.rejects(resolveReconstructionInputs(c.id, [inc.receipt.id, nothing.receipt.id], SMOKE), code("reconstruction-no-heldout"));
  await assert.rejects(resolveReconstructionInputs(c.id, [inc.receipt.id, loc.receipt.id], registeredReconstructionParameters("3dgs-tum-640x480-30k/v1", "reconstruction-evaluation/v1")), code("reconstruction-resolution"));
});

test("admission: DA3 and omitted parameters queue nothing; a registered request freezes the reconstruction tuple", async () => {
  const { c, inc, loc } = await scene();
  const admit = parameters => worker.admitForensicExperiment({ caseId: c.id, sourceReceiptIds: [inc.receipt.id, loc.receipt.id], analyzerId: "gaussian-reconstruction", ...(parameters ? { parameters } : {}), idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
  const before = jobCount();
  await assert.rejects(admit({ ...SMOKE, recipeId: "learned-geometry-da3-base/v1" }), code("recipe-analyzer-mismatch"));
  await assert.rejects(admit(undefined), code("invalid-request"));
  await assert.rejects(admit({ ...SMOKE, criteriaSha256: "1".repeat(64) }), code("criteria-undeclared"));
  assert.equal(jobCount(), before, "nothing was queued");
  const admitted = await admit(SMOKE);
  assert.equal(jobCount(), before + 1);
  assert.equal(admitted.experiment.schema, "forensic-experiment/v2");
  assert.deepEqual(admitted.experiment.resources, forensicAnalyzerResources("gaussian-reconstruction"));
  assert.deepEqual(admitted.experiment.parameters, SMOKE);
  // Settle the queued job so later worker tests claim their own.
  jobs.requestStopJob(admitted.attempt.jobId);
  const { job, context } = claim();
  assert.equal(job.id, admitted.attempt.jobId);
  await worker.runForensicAnalysisJob(job, context, { service: async () => { throw new Error("never launched"); }, registry, reserve: () => ({ admitted: false }), pollMs: 1, sleep: async () => {} });
  assert.equal(jobs.getJob(job.id).status, "stopped");
});

function claim() {
  const workerName = "gpu-reconstruction-fixture", owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 60000 }; const job = jobs.claimNextGpuJob(context); assert.ok(job); return { job, context };
}
const lease = () => ({ admitted: true, lease: { renew: () => true, release() {} } });
async function admitted(c, inc, loc) {
  return worker.admitForensicExperiment({ caseId: c.id, sourceReceiptIds: [inc.receipt.id, loc.receipt.id], analyzerId: "gaussian-reconstruction", parameters: SMOKE, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
}

test("worker: a held heavy-work lock never launches; stop settles the ledger row with no service call", async () => {
  const { c, inc, loc } = await scene();
  const f = await admitted(c, inc, loc), { job, context } = claim();
  jobs.requestStopJob(job.id);
  const calls = []; let prepared = false;
  await worker.runForensicAnalysisJob(job, context, { service: async r => { calls.push(r.action); throw new Error("must not be called"); }, registry, prepareGpu: async () => { prepared = true; }, reserve: () => ({ admitted: false }), pollMs: 1, sleep: async () => {} });
  assert.deepEqual(calls, []); assert.equal(prepared, false);
  assert.equal(jobs.getJob(job.id).status, "stopped");
  assert.equal(store.readExperimentAttempt(f.attempt.id).status, "cancelled");
});

test("worker: guardian refusals (host memory, busy Comfy queue) settle without a service launch", async () => {
  const { c, inc, loc } = await scene();
  for (const [change, attemptStatus] of [[{ readHostMemory: () => ({ availableGb: 31.99 }) }, "refused"], [{ assertQueueSafe: async () => { throw new Error("raw Comfy job active"); } }, "failed"]]) {
    const f = await admitted(c, inc, loc), { job, context } = claim(), calls = [];
    const guardian = { profileId: () => "dgx-spark", assertQueueSafe: async () => {}, releasePlanner: async () => ({ action: "already-down", waitedMs: 0 }), freeMemory: async () => {}, markResident: () => {}, readHostMemory: () => ({ availableGb: 40 }), scratchAvailableBytes: () => 4 * GiB, ...change };
    await worker.runForensicAnalysisJob(job, context, { service: async r => { calls.push(r.action); throw new Error("must not be called"); }, registry, prepareGpu: input => prepareForensicGpuAnalysis(input, guardian), reserve: lease, pollMs: 1, sleep: async () => {} });
    assert.deepEqual(calls, []);
    assert.equal(store.readExperimentAttempt(f.attempt.id).status, attemptStatus);
    assert.equal(jobs.getJob(job.id).status, "failed");
  }
});

test("worker: the named guardian requirement admits the run, progress is recorded read-only, and cancel settles the row", async () => {
  const { c, inc, loc } = await scene();
  const f = await admitted(c, inc, loc), { job, context } = claim();
  const progress = { step: 120, steps: 200, loss: 0.042, gaussians: 51234, elapsedSeconds: 31.5, torchPeakAllocatedBytes: 2 * GiB, torchPeakReservedBytes: 3 * GiB, phase: "training" };
  const guardian = { profileId: () => "dgx-spark", assertQueueSafe: async () => {}, releasePlanner: async () => ({ action: "already-down", waitedMs: 0 }), freeMemory: async () => {}, markResident: () => {}, readHostMemory: () => ({ availableGb: 40 }), scratchAvailableBytes: () => 4 * GiB };
  const calls = []; let statuses = 0, seenAnalyzerId = null;
  const service = async r => {
    calls.push(r.action);
    if (r.action === "execute") { assert.deepEqual(r.resources, forensicAnalyzerResources("gaussian-reconstruction")); assert.ok(r.inputs.every(i => i.storage === "derived" && typeof i.artifactId === "string")); return {}; }
    if (r.action === "cancel") return {};
    statuses++;
    if (calls.includes("cancel")) return { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: null, status: "cancelled", manifest: null };
    if (statuses === 2) jobs.requestStopJob(job.id);
    return { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: f.experiment.specSha256, status: "running", manifest: null, progress: statuses === 1 ? null : progress };
  };
  await worker.runForensicAnalysisJob(job, context, { service, registry, prepareGpu: input => { seenAnalyzerId = input.analyzerId; return prepareForensicGpuAnalysis(input, guardian); }, reserve: lease, pollMs: 1, sleep: async () => {} });
  assert.equal(seenAnalyzerId, "gaussian-reconstruction");
  assert.equal(jobs.getJob(job.id).result.forensicPreparation.requirementId, "bounded-forensic-reconstruction-gpu-v1");
  assert.deepEqual(jobs.getJob(job.id).result.reconstructionProgress, progress);
  assert.deepEqual(calls, ["execute", "status", "status", "cancel", "status"]);
  assert.equal(jobs.getJob(job.id).status, "stopped");
  assert.equal(store.readExperimentAttempt(f.attempt.id).status, "cancelled");
});

test("progress replies are bounded and closed", () => {
  assert.equal(parseReconstructionProgress(null), null);
  const good = { step: 1, steps: 2, loss: null, gaussians: null, elapsedSeconds: 0, torchPeakAllocatedBytes: null, torchPeakReservedBytes: null, phase: "loading" };
  assert.deepEqual(parseReconstructionProgress(good), good);
  for (const bad of [{ ...good, extra: 1 }, { ...good, step: 3 }, { ...good, loss: Infinity }, { ...good, gaussians: -1 }, { ...good, phase: "x".repeat(65) }]) assert.throws(() => parseReconstructionProgress(bad), code("service-attempt-integrity"));
});

const gsplatIdentity = { schema: "forensic-gsplat-identity/v1", version: "1.6.0", sourceCommit: "512d366b67073d77ca099ede742683c165dfc23b", wheelSha256: "a".repeat(64), installedManifestSha256: "b".repeat(64), prebuiltExtensionSha256: "c".repeat(64) };
function admissionExecution(analyzer = revision("gaussian-reconstruction")) {
  const resources = forensicAnalyzerResources("gaussian-reconstruction");
  const sources = Object.fromEntries(RECONSTRUCTION_SOURCE_NAMES.map((name, i) => [name, { path: `/srv/forensics-server/${name}`, sha256: (i + 1).toString(16).padStart(64, "0"), byteLength: 100 + i }]));
  return { workloadPurpose: "spatial-workload/v1", gsplatIdentity: structuredClone(gsplatIdentity), reconstructionAdmission: { schema: "forensic-reconstruction-admission/v1", action: "gaussian-reconstruction", recipes: ["gaussian-reconstruction/v1"],
    implementationSha256: analyzer.implementationSha256, environmentSha256: analyzer.environmentSha256, profile: structuredClone(resources.gpuProfile), resources: structuredClone(resources), host: { profileId: "dgx-spark" },
    sources, registrySha256: sources["reconstruction-configs.json"].sha256, scientificQualification: false } };
}

test("execution admission: the service's reconstruction admission must match this implementation, capsule and registry", () => {
  const spec = { analyzer: revision("gaussian-reconstruction"), resources: forensicAnalyzerResources("gaussian-reconstruction") };
  validateReconstructionExecutionAdmission(admissionExecution(), spec);
  for (const change of [
    e => { e.reconstructionAdmission.implementationSha256 = "0".repeat(64); },
    e => { e.reconstructionAdmission.environmentSha256 = "0".repeat(64); },
    e => { e.reconstructionAdmission.scientificQualification = true; },
    e => { e.reconstructionAdmission.registrySha256 = "0".repeat(64); },
    e => { e.reconstructionAdmission.recipes = ["gaussian-reconstruction/v1", "learned-geometry-da3-base/v1"]; },
    e => { e.reconstructionAdmission.resources.timeoutSeconds = 1800; },
    e => { e.reconstructionAdmission.sources["protocol.py"].path = "/srv/other.py"; },
    e => { e.d3Admission = {}; },
    e => { e.gsplatIdentity.version = "1.5.0"; },
    e => { e.workloadPurpose = "cuda-bootstrap/v1"; },
  ]) { const e = admissionExecution(); change(e); assert.throws(() => validateReconstructionExecutionAdmission(e, spec)); }
});

function failedManifest(spec, execution, outputs = []) {
  const wire = spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal, storage: artifact.storage, artifactId: artifact.id }));
  return { schema: "forensics-result/v1", attemptId: spec.attemptId, specSha256: spec.specSha256, analyzer: spec.analyzer, inputs: wire, outputs, findings: [], limitations: [], completion: "failed",
    execution: { isolation: "landlock-seccomp-gpu-sibling/v1", network: "denied", resources: spec.resources, commands: [], error: { code: "unknown-execution-failure", message: "Synthetic prelaunch failure" }, isolationProof: null, ...execution } };
}
const fakeSpec = analyzerId => ({ id: randomUUID(), attemptId: randomUUID(), caseId: randomUUID(), specSha256: "e".repeat(64), analyzer: revision(analyzerId), parameters: analyzerId === "gaussian-reconstruction" ? SMOKE : {}, resources: forensicAnalyzerResources(analyzerId),
  inputs: [{ evidenceId: randomUUID(), artifact: { id: randomUUID(), sha256: "f".repeat(64), byteLength: 10, storage: "derived" }, role: RECONSTRUCTION_ROLES.geometry, ordinal: 0 }] });

test("result manifests: reconstruction admission only on the reconstruction, which alone may return up to its 1 GiB scratch", () => {
  const rec = fakeSpec("gaussian-reconstruction"), train = fakeSpec("gaussian-train");
  const ply = bytes => [{ basename: "gaussians.ply", role: "other", sha256: "1".repeat(64), byteLength: bytes }];
  // A prelaunch failure the service refused before admission keeps its record; inputs travel with storage and artifact id.
  worker.parseForensicResultManifest(failedManifest(rec, { workloadPurpose: "spatial-workload/v1", reconstructionAdmission: null }, ply(500 * MiB)), rec, rec.attemptId);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(rec, { workloadPurpose: "spatial-workload/v1", reconstructionAdmission: null }, ply(GiB + 1)), rec, rec.attemptId), /exceed the frozen budget/);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(train, {}, ply(300 * MiB)), train, train.attemptId), /exceed the frozen budget/, "other analyzers keep the shared 256 MiB output cap");
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(rec, { reconstructionAdmission: null }), rec, rec.attemptId), /spatial workload purpose/);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(rec, { workloadPurpose: "spatial-workload/v1", gsplatIdentity: structuredClone(gsplatIdentity), reconstructionAdmission: { forged: true } }), rec, rec.attemptId), /Reconstruction admission has missing/);
  worker.parseForensicResultManifest(failedManifest(train, {}), train, train.attemptId);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(train, { reconstructionAdmission: null }), train, train.attemptId), /valid only for the governed reconstruction/);
});

async function reconstructionReceipt(env, change = {}) {
  const { c, inc, loc } = env;
  const resolved = await resolveReconstructionInputs(c.id, [inc.receipt.id, loc.receipt.id], SMOKE);
  const parents = resolved.inputs.map(i => i.artifact), failed = loc.spec.inputs.filter(i => i.role === LOCALIZE_ROLES.query)[1].artifact.sha256;
  const report = outputs => ({ schema: "forensic-reconstruction-report/v1", parameters: SMOKE, configSha256: SMOKE.configSha256, criteriaSha256: SMOKE.criteriaSha256, termination: "completed",
    ply: { sha256: outputs["gaussians.ply"].sha256, byteLength: outputs["gaussians.ply"].byteLength }, heldOut: { openedAfterStep: 200 } });
  const evaluation = { labels: { ...RECONSTRUCTION_LABELS }, registrationFailures: [{ displaySha256: failed, reason: "Not registered: too few inliers against the frozen model" }], metrics: { psnrDb: 21.5, ssim: 0.71 } };
  change.report ??= r => r; change.evaluation ??= e => e;
  return sealed(c.id, "gaussian-reconstruction", { inputs: resolved.inputs, parameters: SMOKE, evidenceId: resolved.inputs[0].evidenceId, parents }, [
    ["gaussians.ply", change.plyRole ?? "other", change.plyBytes ?? Buffer.from("ply\nformat binary_little_endian 1.0\nelement vertex 0\nend_header\n"), change.plyParents],
    ["heldout-renders.npz", "other", Buffer.from("npz fixture")],
    ["reconstruction-report.json", "analysis-report", outputs => Buffer.from(JSON.stringify(change.report(report(outputs))))],
    ["evaluation.json", "analysis-report", Buffer.from(JSON.stringify(change.evaluation(structuredClone(evaluation))))],
    ["candidate-runtime.json", change.extraRole ?? "analysis-report", Buffer.from("{}")],
  ]);
}

test("PLY adoption: fixed names and roles, lineage from every frozen input, and exact report binding", async () => {
  const env = await scene();
  const good = await reconstructionReceipt(env);
  await validateReconstructionOutputs(good.spec, good.attempt.id, Object.values(good.outputs));
  const derivation = store.listCaseDerivations(env.c.id).find(d => d.output.id === good.outputs["gaussians.ply"].id);
  assert.deepEqual(derivation.parents, good.spec.inputs.map(i => i.artifact), "the PLY descends from every input");
  assert.equal(derivation.output.sha256, hash(Buffer.from("ply\nformat binary_little_endian 1.0\nelement vertex 0\nend_header\n")));
  await assert.rejects(reconstructionReceipt(env, { plyParents: [env.inc.geometry] }), /every ordered input/, "the store adopts the PLY only with every frozen input as its parent");
  for (const [change, pattern] of [
    [{ plyRole: "display-proxy" }, /another role/],
    [{ plyBytes: Buffer.from("not a ply") }, /bounded PLY/],
    [{ extraRole: "other" }, /outside the fixed closure/],
    [{ report: r => ({ ...r, ply: { ...r.ply, sha256: "0".repeat(64) } }) }, /Gaussian bytes differ/],
    [{ report: r => ({ ...r, termination: "time-cap" }) }, /did not complete/],
    [{ report: r => ({ ...r, heldOut: { openedAfterStep: 100 } }) }, /only after the final step/],
    [{ report: r => ({ ...r, configSha256: "0".repeat(64) }) }, /not bound to this request/],
    [{ evaluation: e => ({ ...e, labels: { ...e.labels, appearance: "camera accuracy" } }) }, /not camera accuracy/],
    [{ evaluation: e => ({ ...e, registrationFailures: [] }) }, /Registration failures/],
  ]) {
    const bad = await reconstructionReceipt(env, change);
    await assert.rejects(validateReconstructionOutputs(bad.spec, bad.attempt.id, Object.values(bad.outputs)), pattern);
  }
});

test("read seam: the closed scene descriptor labels appearance at estimated poses, never camera accuracy", async () => {
  const env = await scene();
  const good = await reconstructionReceipt(env);
  const scene1 = await readReconstructionScene(good.receipt.id, env.c.id);
  assert.equal(scene1.schema, "forensic-reconstruction-scene/v1");
  assert.deepEqual(scene1.labels, { model: "RESEARCH_RECONSTRUCTION", qualification: "UNQUALIFIED", scale: "relative", appearance: "appearance at estimated poses — not camera accuracy" });
  assert.deepEqual(scene1.cameras.map(cam => [cam.split, cam.source]), [["train", "mapper"], ["train", "mapper"], ["heldout", "localized"]]);
  assert.deepEqual(scene1.cameras[2].K, [[38.4, 0, 80], [0, 38.4, 60], [0, 0, 1]]);
  assert.deepEqual(scene1.cameras[2].w2c, [[1, 0, 0, 0.5], [0, 1, 0, 0], [0, 0, 1, 1], [0, 0, 0, 1]]);
  assert.deepEqual(scene1.cameras.map(cam => [cam.width, cam.height]), Array(3).fill([160, 120]));
  assert.equal(scene1.registrationFailures.length, 1, "failures are reported apart, never drawn as a camera");
  assert.equal(scene1.ply.url, `/api/forensics/artifacts/${good.outputs["gaussians.ply"].id}?caseId=${env.c.id}`);
  assert.deepEqual(scene1.lineage, { incrementalReceiptId: env.inc.receipt.id, localizationReceiptId: env.loc.receipt.id, parentReceiptIds: [env.inc.receipt.id, env.loc.receipt.id] });
  assert.equal(scene1.configSha256, SMOKE.configSha256);
  const keys = JSON.stringify(scene1).match(/"[A-Za-z]+":/g).map(k => k.slice(1, -2));
  assert.ok(!keys.some(k => /accuracy|error|metric/i.test(k)), "no field presents appearance as a camera measurement");
  const context = id => ({ params: Promise.resolve({ receiptId: id }) });
  const ok = await route.GET(new Request(`http://localhost/api/forensics/reconstruction/${good.receipt.id}?caseId=${env.c.id}`), context(good.receipt.id));
  assert.equal(ok.status, 200); assert.deepEqual(await ok.json(), JSON.parse(JSON.stringify(scene1)));
  assert.equal((await route.GET(new Request(`http://localhost/api/forensics/reconstruction/${good.receipt.id}?caseId=${env.c.id}&x=1`), context(good.receipt.id))).status, 400);
  const other = store.createForensicCase({ title: "Another case" });
  assert.equal((await route.GET(new Request(`http://localhost/api/forensics/reconstruction/${good.receipt.id}?caseId=${other.id}`), context(good.receipt.id))).status, 409);
  assert.equal((await route.GET(new Request(`http://localhost/api/forensics/reconstruction/${env.loc.receipt.id}?caseId=${env.c.id}`), context(env.loc.receipt.id))).status, 409, "a localization receipt is not a reconstruction");
});

/* ---------- gaussian-reconstruction-da3-init/v1: Gaussians initialized from a frozen DA3-BASE run ---------- */

const DA3_LOCALIZE = { version: "scene-geometry-localize-da3/v1" };
/** A full-size DA3 run for the resolver: the record and manifest name 640x480 views (the TUM configuration's native size). */
const tumRun = title => learnedRun(title, { document: d => d.models[0].frames.forEach(f => { f.camera.width = 640; f.camera.height = 480; }), manifest: m => Object.values(m.files).forEach(r => { r.shape = [480, 640, 3]; }) });
/** The record scene-geometry-localize-da3/v1 writes: bound to the run's record, manifest and arrays, each proven unchanged. */
async function sealedLearnedLocalize(caseId, inputs, change) {
  const [d, m, a] = inputs, queries = inputs.filter(i => i.role === LOCALIZE_ROLES.query).map(i => i.artifact.sha256);
  const record = JSON.parse(localizationRecord(d.artifact.sha256, queries).toString());
  record.method = DA3_LOCALIZE.version;
  Object.assign(record.model, { manifestSha256: m.artifact.sha256, manifestSha256After: m.artifact.sha256, arraysSha256: a.artifact.sha256, arraysSha256After: a.artifact.sha256 });
  change?.(record);
  return sealed(caseId, "scene-geometry-localize", { inputs, parameters: DA3_LOCALIZE, evidenceId: d.evidenceId, parents: inputs.map(i => i.artifact) }, [["localization.json", "analysis-report", Buffer.from(JSON.stringify(record))]]);
}

test("DA3-init parameters: its own registered configuration and criteria by hash, paired only with each other", () => {
  const registry = reconstructionRegistry(), base = registry.configs["3dgs-tum-640x480-30k/v1"], learned = registry.configs["3dgs-tum-640x480-30k-da3init/v1"];
  assert.deepEqual(parseReconstructionParameters(DA3_INIT), DA3_INIT);
  assert.equal(DA3_INIT.recipeId, "gaussian-reconstruction-da3-init/v1");
  assert.deepEqual(Object.keys(base).filter(k => JSON.stringify(base[k]) !== JSON.stringify(learned[k])).sort(), ["id", "init", "purpose", "recipeId"], "same steps, seed, resolution, schedule and densification");
  assert.deepEqual(learned.init, { kind: "learned-dense", source: "da3-geometry-per-pixel", stride: 5, offset: 2, colour: "training-photograph-pixel", confidenceFilter: "none", opacity: "0.1", scale: "1.0", knn: 3 });
  assert.deepEqual([base.steps, base.seed, base.resolution], [learned.steps, learned.seed, learned.resolution]);
  const tum = registeredReconstructionParameters("3dgs-tum-640x480-30k/v1", "reconstruction-evaluation/v1");
  assert.throws(() => parseReconstructionParameters({ ...DA3_INIT, criteriaId: tum.criteriaId, criteriaSha256: tum.criteriaSha256 }), code("criteria-undeclared"));
  assert.throws(() => parseReconstructionParameters({ ...tum, criteriaId: DA3_INIT.criteriaId, criteriaSha256: DA3_INIT.criteriaSha256 }), code("criteria-undeclared"));
  assert.throws(() => parseReconstructionParameters({ ...DA3_INIT, recipeId: "gaussian-reconstruction/v1" }), code("config-undeclared"));
  assert.throws(() => parseReconstructionParameters({ ...tum, recipeId: DA3_INIT.recipeId }), code("config-undeclared"));
  assert.deepEqual(parseForensicAnalyzerParameters("scene-geometry-localize", DA3_LOCALIZE), DA3_LOCALIZE);
  assert.throws(() => parseForensicAnalyzerParameters("scene-geometry-localize", { version: "scene-geometry-localize-da3/v2" }), code("invalid-request"));
  // The 60-photograph TUM pair is unchanged, and stays what the listing shows.
  assert.deepEqual(parseForensicAnalyzerParameters("gaussian-reconstruction", undefined), tum);
});

test("synthetic views (research only): the Cockpit never queues a synthetic bundle or the configuration that needs one", () => {
  const registry = reconstructionRegistry(), learned = registry.configs["3dgs-tum-640x480-30k-da3init/v1"], synthetic = registry.configs["3dgs-tum-640x480-30k-da3init-synthetic/v1"];
  assert.deepEqual(Object.keys(synthetic).filter(k => JSON.stringify(learned[k]) !== JSON.stringify(synthetic[k])).sort(), ["id", "purpose", "syntheticViews"]);
  const named = registeredReconstructionParameters("3dgs-tum-640x480-30k-da3init-synthetic/v1", DA3_INIT.criteriaId);
  assert.throws(() => parseReconstructionParameters(named), code("synthetic-bundle-required"));
  for (const parameters of [{ ...named, syntheticBundleSha256: "a".repeat(64) }, { ...DA3_INIT, syntheticBundleSha256: "a".repeat(64) }, { ...SMOKE, syntheticBundleSha256: "a".repeat(64) }])
    assert.throws(() => parseReconstructionParameters(parameters), code("synthetic-staging-unavailable"));
  assert.deepEqual(parseReconstructionParameters(DA3_INIT), DA3_INIT, "the photograph-only DA3-init pair is unchanged");
});

/* ---------- Seeded configurations and the paired schedule (pilot 2, owner 2026-12-12) ---------- */
const G0_V2 = "3dgs-tum-640x480-30k-da3init/v2", CONTROL = "3dgs-tum-640x480-30k-da3init-compute-matched/v1", SYNTH_V2 = "3dgs-tum-640x480-30k-da3init-synthetic/v2";
const seeded = (configId, seed) => registeredReconstructionParameters(configId, DA3_INIT.criteriaId, seed);

test("seeded configurations: a request names one declared seed; every v1 request is unchanged and refuses a seed", () => {
  const registry = reconstructionRegistry();
  assert.deepEqual(Object.fromEntries([G0_V2, SYNTH_V2, CONTROL].map(id => [id, reconstructionEntrySha256(registry.configs[id])])), {
    [G0_V2]: "3de1950e3ba53f09e5f11a6dc58de5aa3639bf37f7e6f067bd8026bb43f0fa36", [SYNTH_V2]: "bb0cfff98cfd4e989fe63387ecc2a278a1e54b783502b77242e29e56a16c7e75",
    [CONTROL]: "e6b51395d3bf414f3f24c7c6bdbd6d66b0a9d11c3dc921a6b0ad86642dcff761" }, "the frozen pilot-2 records");
  assert.equal(reconstructionEntrySha256(registry.configs["3dgs-tum-640x480-30k-da3init/v1"]), DA3_INIT.configSha256);
  for (const id of [G0_V2, CONTROL]) {
    for (const seed of [42, 4242, 424242]) assert.deepEqual(parseReconstructionParameters(seeded(id, seed)), seeded(id, seed));
    const { seed: _seed, ...unseeded } = seeded(id, 42);
    assert.throws(() => parseReconstructionParameters(unseeded), code("seed-required"));
    for (const seed of [43, 0, -42, 4242424]) assert.throws(() => parseReconstructionParameters(seeded(id, seed)), code("seed-undeclared"));
    for (const seed of ["42", true, null, 42.5]) assert.throws(() => parseReconstructionParameters({ ...seeded(id, 42), seed }), code("invalid-request"));
  }
  for (const v1 of [DA3_INIT, SMOKE, registeredReconstructionParameters("3dgs-tum-640x480-30k/v1", "reconstruction-evaluation/v1")]) {
    assert.equal(Object.hasOwn(v1, "seed"), false);
    assert.deepEqual(parseReconstructionParameters(v1), v1);
    assert.throws(() => parseReconstructionParameters({ ...v1, seed: 42 }), code("seed-refused"), "a fixed-seed configuration refuses even its own seed");
  }
  // The synthetic v2 configuration is research only: the Cockpit refuses it exactly as it refuses v1.
  assert.throws(() => parseReconstructionParameters(seeded(SYNTH_V2, 42)), code("synthetic-bundle-required"));
  assert.throws(() => parseReconstructionParameters({ ...seeded(SYNTH_V2, 42), syntheticBundleSha256: "a".repeat(64) }), code("synthetic-staging-unavailable"));
});

test("seeded admission: the seed is in the frozen parameters and spec, and held-back photographs stay refused under every new configuration", async () => {
  const tum = await tumRun("Pilot 2 seeded admission"), tumHeld = await photoReceipt(tum.case.id);
  const localize = await resolveLocalizeInputs(tum.case.id, [tum.receipt.id, tumHeld.receipt.id], DA3_LOCALIZE);
  const loc = await sealedLearnedLocalize(tum.case.id, localize.inputs);
  const admit = parameters => worker.admitForensicExperiment({ caseId: tum.case.id, sourceReceiptIds: [tum.receipt.id, loc.receipt.id], analyzerId: "gaussian-reconstruction", parameters, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
  const settle = async admitted => {
    jobs.requestStopJob(admitted.attempt.jobId);
    const { job, context } = claim();
    assert.equal(job.id, admitted.attempt.jobId);
    await worker.runForensicAnalysisJob(job, context, { service: async () => { throw new Error("never launched"); }, registry, reserve: () => ({ admitted: false }), pollMs: 1, sleep: async () => {} });
    assert.equal(jobs.getJob(job.id).status, "stopped");
    return admitted.experiment;
  };
  const before = jobCount();
  const { seed: _seed, ...unseeded } = seeded(CONTROL, 42);
  await assert.rejects(admit(unseeded), code("seed-required"));
  await assert.rejects(admit(seeded(CONTROL, 43)), code("seed-undeclared"));
  await assert.rejects(admit({ ...DA3_INIT, seed: 42 }), code("seed-refused"));
  await assert.rejects(admit(seeded(SYNTH_V2, 42)), code("synthetic-bundle-required"));
  assert.equal(jobCount(), before, "nothing was queued");
  const c42 = await settle(await admit(seeded(CONTROL, 42))), c4242 = await settle(await admit(seeded(CONTROL, 4242))), g0 = await settle(await admit(seeded(G0_V2, 424242)));
  assert.deepEqual([c42.parameters, c4242.parameters, g0.parameters], [seeded(CONTROL, 42), seeded(CONTROL, 4242), seeded(G0_V2, 424242)]);
  assert.equal(c42.parametersSha256, forensicHash(seeded(CONTROL, 42)));
  assert.notEqual(c42.parametersSha256, c4242.parametersSha256, "each seed is its own parameter identity");
  assert.notEqual(c42.specSha256, c4242.specSha256, "and its own spec");
  // A localization that queried a DA3 input photograph cannot measure a reconstruction under any new configuration.
  const leak = { evidenceId: tum.inputs[2].evidenceId, artifact: tum.inputs[2].artifact, role: LOCALIZE_ROLES.query, ordinal: localize.inputs.length };
  const leaked = await sealedLearnedLocalize(tum.case.id, [...localize.inputs, leak]);
  for (const parameters of [seeded(CONTROL, 42), seeded(G0_V2, 424242)])
    await assert.rejects(resolveReconstructionInputs(tum.case.id, [tum.receipt.id, leaked.receipt.id], parameters), code("heldout-in-training"));
  const leakedAdmit = parameters => worker.admitForensicExperiment({ caseId: tum.case.id, sourceReceiptIds: [tum.receipt.id, leaked.receipt.id], analyzerId: "gaussian-reconstruction", parameters, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
  const queued = jobCount();
  await assert.rejects(leakedAdmit(seeded(CONTROL, 4242)), code("heldout-in-training"));
  assert.equal(jobCount(), queued, "nothing was queued");
});

test("seeded outputs: the report records the requested seed, and a paired schedule every primary and extra step", async () => {
  const run = await learnedRun("Pilot 2 seeded outputs"), control = reconstructionRegistry().configs[CONTROL];
  const schedule = { ...control.stepSchedule, primaryStepsDone: 30000, extraStepsDone: 30000 };
  const splat = (parameters, steps, report) => trainedLearnedSplat(run, { parameters, steps, report });
  const check = async (s, pattern) => pattern ? assert.rejects(validateReconstructionOutputs(s.spec, s.attempt.id, Object.values(s.outputs)), pattern) : validateReconstructionOutputs(s.spec, s.attempt.id, Object.values(s.outputs));
  await check(await splat(seeded(CONTROL, 4242), 60000, r => ({ ...r, seed: 4242, stepSchedule: schedule })));
  await check(await splat(seeded(G0_V2, 424242), 30000, r => ({ ...r, seed: 424242 })));
  for (const [parameters, steps, edit, pattern] of [
    [seeded(CONTROL, 4242), 60000, r => ({ ...r, seed: 42, stepSchedule: schedule }), /requested seed/],
    [seeded(CONTROL, 4242), 60000, r => ({ ...r, stepSchedule: schedule }), /requested seed/],
    [seeded(G0_V2, 424242), 30000, r => ({ ...r, seed: "424242" }), /requested seed/],
    [seeded(CONTROL, 4242), 60000, r => ({ ...r, seed: 4242, stepSchedule: { ...schedule, primaryStepsDone: 15000, extraStepsDone: 45000 } }), /every primary and extra step/],
    [seeded(CONTROL, 4242), 60000, r => ({ ...r, seed: 4242 }), /every primary and extra step/],
    [seeded(CONTROL, 4242), 30000, r => ({ ...r, seed: 4242, stepSchedule: schedule }), /only after the final step/],
  ]) await check(await splat(parameters, steps, edit), pattern);
  // A fixed-seed run's report is read exactly as before: no seed or schedule is required of it.
  await check(await trainedLearnedSplat(run));
});

test("DA3 localization takes only held-back photographs: the bytes, evidence or receipt of any DA3 input is refused", async () => {
  const run = await learnedRun("DA3 localize"), c = run.case, held = [await photoReceipt(c.id), await photoReceipt(c.id)];
  const ids = rest => [run.receipt.id, ...rest];
  const ok = await resolveLocalizeInputs(c.id, ids(held.map(p => p.receipt.id)), DA3_LOCALIZE);
  assert.deepEqual(ok.parameters, DA3_LOCALIZE);
  assert.deepEqual(ok.inputs.map(i => i.role), [LOCALIZE_LEARNED_ROLES.document, LOCALIZE_LEARNED_ROLES.manifest, LOCALIZE_LEARNED_ROLES.arrays, ...Array(3).fill(LOCALIZE_ROLES.modelFrame), LOCALIZE_ROLES.query, LOCALIZE_ROLES.query]);
  assert.deepEqual(ok.inputs.slice(0, 3).map(i => i.artifact.id), ["reconstruction.json", "artifacts.json", "learned-geometry-arrays.npz"].map(n => run.outputs[n].id));
  assert.deepEqual(ok.inputs.slice(3, 6).map(i => i.artifact.sha256), run.inputs.map(i => i.artifact.sha256));
  for (const input of run.photos) {
    await assert.rejects(resolveLocalizeInputs(c.id, ids([held[0].receipt.id, input.receipt.id]), DA3_LOCALIZE), error => error.code === "heldout-in-training" && /same bytes/.test(error.message));
  }
  const renormalized = await photoReceipt(c.id, run.photos[1].evidence);
  await assert.rejects(resolveLocalizeInputs(c.id, ids([renormalized.receipt.id]), DA3_LOCALIZE), error => error.code === "heldout-in-training" && /acquired evidence/.test(error.message));
  // Each method reads only its own kind of frozen model.
  await assert.rejects(resolveLocalizeInputs(c.id, ids([held[0].receipt.id]), { version: "scene-geometry-localize/v1" }), /scene-geometry-incremental/);
  const inc = await incrementalReceipt(c.id);
  await assert.rejects(resolveLocalizeInputs(c.id, [inc.receipt.id, held[0].receipt.id], DA3_LOCALIZE), /learned-geometry/);
  const loc = await sealedLearnedLocalize(c.id, ok.inputs);
  await validateLocalizeOutputs(loc.spec, loc.attempt.id, Object.values(loc.outputs));
  for (const [change, pattern] of [[r => { r.model.arraysSha256After = "0".repeat(64); }, /unchanged learned artifacts/], [r => { r.model.manifestSha256 = "0".repeat(64); }, /unchanged learned artifacts/],
    [r => { r.method = "scene-geometry-localize/v1"; }, /schema differs/], [r => { r.frames.reverse(); }, /exactly its query photographs/]]) {
    const bad = await sealedLearnedLocalize(c.id, ok.inputs, change);
    await assert.rejects(validateLocalizeOutputs(bad.spec, bad.attempt.id, Object.values(bad.outputs)), pattern);
  }
});

test("DA3-init inputs: the run's record, manifest and arrays, its localization, its photographs, registered held-back frames — disjoint and exact", async () => {
  const run = await tumRun("DA3 init inputs"), c = run.case, held = [await photoReceipt(c.id), await photoReceipt(c.id)];
  const localize = await resolveLocalizeInputs(c.id, [run.receipt.id, ...held.map(p => p.receipt.id)], DA3_LOCALIZE);
  const loc = await sealedLearnedLocalize(c.id, localize.inputs);
  const resolved = await resolveReconstructionInputs(c.id, [run.receipt.id, loc.receipt.id], DA3_INIT);
  assert.deepEqual(resolved.parameters, DA3_INIT);
  assert.deepEqual(resolved.inputs.map(i => i.role), [RECONSTRUCTION_LEARNED_ROLES.document, RECONSTRUCTION_LEARNED_ROLES.manifest, RECONSTRUCTION_LEARNED_ROLES.arrays, RECONSTRUCTION_ROLES.localization,
    RECONSTRUCTION_ROLES.train, RECONSTRUCTION_ROLES.train, RECONSTRUCTION_ROLES.train, RECONSTRUCTION_ROLES.heldout]);
  assert.deepEqual(resolved.inputs.slice(4, 7).map(i => i.artifact.sha256), run.inputs.map(i => i.artifact.sha256), "training = every DA3 input photograph, in its order");
  assert.equal(resolved.inputs[7].artifact.sha256, held[0].outputs["normalized.png"].sha256, "only the registered held-back photograph is evaluated");
  // A localization that queried a DA3 input, by bytes or by its acquired evidence, cannot measure the reconstruction.
  const leak = { evidenceId: run.inputs[2].evidenceId, artifact: run.inputs[2].artifact, role: LOCALIZE_ROLES.query, ordinal: localize.inputs.length };
  const leaked = await sealedLearnedLocalize(c.id, [...localize.inputs, leak]);
  await assert.rejects(resolveReconstructionInputs(c.id, [run.receipt.id, leaked.receipt.id], DA3_INIT), error => error.code === "heldout-in-training" && /same bytes/.test(error.message));
  const renormalized = await photoReceipt(c.id, run.photos[0].evidence), again = await normalizedPhotoFrame(renormalized.receipt);
  const leakedEvidence = await sealedLearnedLocalize(c.id, [...localize.inputs, { evidenceId: again.png.evidenceId, artifact: again.png.artifact, role: LOCALIZE_ROLES.query, ordinal: localize.inputs.length }]);
  await assert.rejects(resolveReconstructionInputs(c.id, [run.receipt.id, leakedEvidence.receipt.id], DA3_INIT), error => error.code === "heldout-in-training" && /acquired evidence/.test(error.message));
  // Made against another run (identical bytes), or not proving the arrays unchanged: refused.
  const other = await learnedRun(undefined, { case: c, photos: run.photos, document: d => d.models[0].frames.forEach(f => { f.camera.width = 640; f.camera.height = 480; }), manifest: m => Object.values(m.files).forEach(r => { r.shape = [480, 640, 3]; }) });
  await assert.rejects(resolveReconstructionInputs(c.id, [other.receipt.id, loc.receipt.id], DA3_INIT), code("localization-model-mismatch"));
  const mutated = await sealedLearnedLocalize(c.id, localize.inputs, r => { r.model.arraysSha256After = "0".repeat(64); });
  await assert.rejects(resolveReconstructionInputs(c.id, [run.receipt.id, mutated.receipt.id], DA3_INIT), code("localization-model-mismatch"));
  // Each recipe reads only its own kind of frozen model and localization.
  await assert.rejects(resolveReconstructionInputs(c.id, [run.receipt.id, loc.receipt.id], SMOKE), /scene-geometry-incremental/);
  const { inc, loc: incrementalLoc } = await scene();
  await assert.rejects(resolveReconstructionInputs(inc.receipt.caseId, [inc.receipt.id, incrementalLoc.receipt.id], DA3_INIT), /learned-geometry/);
  // The configuration trains at its native 640x480; a run of another size is refused before anything is frozen.
  const small = await learnedRun("DA3 init small"), smallHeld = await photoReceipt(small.case.id);
  const smallLoc = await sealedLearnedLocalize(small.case.id, (await resolveLocalizeInputs(small.case.id, [small.receipt.id, smallHeld.receipt.id], DA3_LOCALIZE)).inputs);
  await assert.rejects(resolveReconstructionInputs(small.case.id, [small.receipt.id, smallLoc.receipt.id], DA3_INIT), code("reconstruction-resolution"));
});

test("DA3-init outputs and admission: the report records the learned initialization; the service admission names both recipes", async () => {
  const run = await learnedRun("DA3 init outputs"), good = await trainedLearnedSplat(run);
  await validateReconstructionOutputs(good.spec, good.attempt.id, Object.values(good.outputs));
  const sparse = await trainedLearnedSplat(run, { report: r => ({ ...r, init: { kind: "sparse-points" } }) });
  await assert.rejects(validateReconstructionOutputs(sparse.spec, sparse.attempt.id, Object.values(sparse.outputs)), /learned initialization/);
  const early = await trainedLearnedSplat(run, { report: r => ({ ...r, heldOut: { openedAfterStep: 200 } }) });
  await assert.rejects(validateReconstructionOutputs(early.spec, early.attempt.id, Object.values(early.outputs)), /only after the final step/);
  const spec = { analyzer: revision("gaussian-reconstruction"), resources: forensicAnalyzerResources("gaussian-reconstruction") };
  const both = e => { e.reconstructionAdmission.recipes = [...GAUSSIAN_RECIPES]; return e; };
  validateReconstructionExecutionAdmission(both(admissionExecution()), { ...spec, parameters: DA3_INIT });
  validateReconstructionExecutionAdmission(both(admissionExecution()), { ...spec, parameters: SMOKE });
  // An admission from before the learned recipe still reads for the sparse recipe, never for the learned one.
  validateReconstructionExecutionAdmission(admissionExecution(), { ...spec, parameters: SMOKE });
  assert.throws(() => validateReconstructionExecutionAdmission(admissionExecution(), { ...spec, parameters: DA3_INIT }), /changed implementation/);
  for (const recipes of [[...GAUSSIAN_RECIPES].reverse(), [DA3_INIT.recipeId], [...GAUSSIAN_RECIPES, "learned-geometry-da3-base/v1"]]) {
    const e = admissionExecution(); e.reconstructionAdmission.recipes = recipes;
    assert.throws(() => validateReconstructionExecutionAdmission(e, { ...spec, parameters: DA3_INIT }), /changed implementation/);
  }
  // Admission freezes the DA3-init tuple exactly; the sparse 60-photograph pair still cannot be named for a DA3 run.
  const tum = await tumRun("DA3 init admission");
  const tumHeld = await photoReceipt(tum.case.id);
  const loc = await sealedLearnedLocalize(tum.case.id, (await resolveLocalizeInputs(tum.case.id, [tum.receipt.id, tumHeld.receipt.id], DA3_LOCALIZE)).inputs);
  const admit = parameters => worker.admitForensicExperiment({ caseId: tum.case.id, sourceReceiptIds: [tum.receipt.id, loc.receipt.id], analyzerId: "gaussian-reconstruction", parameters, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
  const before = jobCount();
  await assert.rejects(admit(registeredReconstructionParameters("3dgs-tum-640x480-30k/v1", "reconstruction-evaluation/v1")), /scene-geometry-incremental/);
  assert.equal(jobCount(), before, "nothing was queued");
  const admitted = await admit(DA3_INIT);
  assert.equal(jobCount(), before + 1);
  assert.deepEqual(admitted.experiment.parameters, DA3_INIT);
  assert.deepEqual(admitted.experiment.inputs.map(i => i.role).slice(0, 4), [RECONSTRUCTION_LEARNED_ROLES.document, RECONSTRUCTION_LEARNED_ROLES.manifest, RECONSTRUCTION_LEARNED_ROLES.arrays, RECONSTRUCTION_ROLES.localization]);
  jobs.requestStopJob(admitted.attempt.jobId);
  const { job, context } = claim();
  assert.equal(job.id, admitted.attempt.jobId);
  await worker.runForensicAnalysisJob(job, context, { service: async () => { throw new Error("never launched"); }, registry, reserve: () => ({ admitted: false }), pollMs: 1, sleep: async () => {} });
  assert.equal(jobs.getJob(job.id).status, "stopped");
});

// Last: it leaves its attempt deliberately unresolved (a lease the stub never releases).
test("worker: a progress row from any analyzer other than the reconstruction is refused as an integrity failure", async () => {
  const c = store.createForensicCase({ title: "Probe progress" });
  const e = await store.acquireEvidence({ caseId: c.id, originalFilename: "opaque-control", declaredMime: null, sourceMethod: "cockpit-control", ...application }, (async function* () { yield Buffer.from(`probe ${randomUUID()}`); })());
  const f = await worker.admitForensicExperiment({ caseId: c.id, evidenceId: e.id, analyzerId: "spatial-runtime-probe", idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
  const { job, context } = claim(); let statuses = 0;
  const service = async r => {
    if (r.action !== "status") return {};
    statuses++;
    return statuses === 1 ? { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: f.experiment.specSha256, status: "running", manifest: null, progress: null }
      : { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: null, status: "cancelled", manifest: null };
  };
  await worker.runForensicAnalysisJob(job, context, { service, registry, prepareGpu: async () => ({ requirementId: "bounded-forensic-gpu-v1", fixture: true }), reserve: lease, pollMs: 1, sleep: async () => {} });
  assert.equal(statuses, 1);
  assert.equal(jobs.getJob(job.id).result.phase, "service-state-unresolved");
  assert.equal(jobs.getJob(job.id).result.reconstructionProgress, undefined);
});
