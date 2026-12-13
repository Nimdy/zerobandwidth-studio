// Governed learned geometry (DA3-BASE, #18; owner-approved caps 2026-12-11): parameters, its own guardian requirement
// and tuple, admission from sealed photographs only, the service's execution admission, the progress tail, result
// manifests and output adoption. Isolated data (tests/setup.mjs); the native service is a stub; nothing here touches
// CUDA, ComfyUI, DA3 or the live app.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { PHOTO_NORMALIZATION_POLICY, PHOTO_PRIOR_LABEL } from "@/lib/forensics/photo-normalization-types";
import { forensicAnalyzerResources, forensicAnalyzerCapabilities, parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
import { DA3_GPU_PROFILE, FORENSIC_GPU_PROFILE } from "@/lib/forensics/gpu-profile";
import { parseExperimentSpec } from "@/lib/forensics/contracts";
import { LEARNED_GEOMETRY_CAPS, LEARNED_GEOMETRY_LABELS, LEARNED_GEOMETRY_ROLE, learnedGeometryEntrySha256, learnedGeometryRegistry, parseLearnedGeometryParameters, registeredLearnedGeometryParameters } from "@/lib/forensics/learned-geometry-parameters";
import { LEARNED_GEOMETRY_SOURCE_NAMES, parseLearnedGeometryProgress, resolveLearnedGeometryInputs, validateLearnedGeometryExecutionAdmission, validateLearnedGeometryOutputs } from "@/lib/forensics/learned-geometry-server";
import * as worker from "@/lib/forensics/execution-server";
import * as jobs from "@/lib/projects/gpu-job-store";
import { cockpitDb } from "@/lib/server/sqlite";
import { prepareForensicGpuAnalysis, ForensicResourceRefusal } from "@/lib/projects/model-residency";

const GiB = 1024 ** 3, MiB = 1024 ** 2;
const ANALYZER = "learned-geometry";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const code = expected => error => { assert.equal(error.code, expected, `${error.code}: ${error.message}`); return true; };
const application = { buildSha: forensicHash({ fixture: true }), buildIdentity: { fixture: true }, hostQualification: { fixture: true } };
const revision = id => ({ id, version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) });
const offered = [ANALYZER, "gaussian-reconstruction", "spatial-runtime-probe"];
const registry = async () => ({ service: { available: true, reason: null }, analyzers: offered.map(id => ({ id, available: true, reason: null, revision: revision(id), resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) });
const SMOKE = registeredLearnedGeometryParameters("da3-base-smoke-synthetic/v1");
const DEFAULT = registeredLearnedGeometryParameters("da3-base-images-only/v1");
const jobCount = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n;

/** A real PNG signature and IHDR at the given size, then unique filler (only the head is ever read here). */
function pngHead(width, height) {
  const ihdr = Buffer.alloc(25); ihdr.writeUInt32BE(13, 0); ihdr.write("IHDR", 4, "latin1"); ihdr.writeUInt32BE(width, 8); ihdr.writeUInt32BE(height, 12); ihdr[16] = 8; ihdr[17] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ihdr, Buffer.from(randomUUID())]);
}

/** A sealed experiment with the given outputs, through the store's own adoption and sealing. */
async function sealed(caseId, analyzerId, { inputs, parameters, evidenceId, parents }, files) {
  const now = new Date().toISOString(), analyzer = revision(analyzerId), resources = forensicAnalyzerResources(analyzerId);
  const base = { schema: resources.gpu ? "forensic-experiment/v2" : "forensic-experiment/v1", id: randomUUID(), caseId, inputs, analyzer, parameters, parametersSha256: forensicHash(parameters), resources, createdAt: now };
  const spec = store.createExperimentSpec({ ...base, specSha256: forensicHash(base) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const scratch = await createAttemptScratch(attempt.id), outputs = {};
  for (const [name, role, make] of files) {
    const bytes = typeof make === "function" ? make(outputs) : make;
    await writeFile(path.join(scratch.outputs, name), bytes);
    outputs[name] = await store.adoptDerivedArtifact({ caseId, evidenceId, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents, role, expected: { sha256: hash(bytes), byteLength: bytes.length } }, name);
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
/** One sealed photo-normalization receipt with a real PNG head at width x height. */
async function photoReceipt(caseId, width = 160, height = 120) {
  const evidence = await store.acquireEvidence({ caseId, originalFilename: "photo.jpg", declaredMime: "image/jpeg", sourceMethod: "upload", ...application }, (async function* () { yield Buffer.from(`\xff\xd8\xff${randomUUID()}`); })());
  const inputs = [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }];
  return sealed(caseId, "photo-normalization", { inputs, parameters: { ...PHOTO_NORMALIZATION_POLICY }, evidenceId: evidence.id, parents: [evidence.original] }, [
    ["normalized.png", "display-proxy", pngHead(width, height)],
    ["normalized-rgb24.raw", "other", Buffer.concat([Buffer.from(randomUUID()), Buffer.alloc(width * height * 3 - 36, 91)])],
    ["normalization.json", "analysis-report", outputs => normalizationRecord(evidence, outputs["normalized.png"], outputs["normalized-rgb24.raw"], width, height)],
  ]);
}
async function photos(n = 2, size) {
  const c = store.createForensicCase({ title: `learned geometry ${randomUUID()}` });
  const list = [];
  for (let i = 0; i < n; i++) list.push(await photoReceipt(c.id, ...(size ?? [])));
  return { c, list };
}

test("parameters name a registered configuration by hash; the listing default never queues a run by itself", () => {
  const reg = learnedGeometryRegistry();
  assert.deepEqual(parseLearnedGeometryParameters(SMOKE), SMOKE);
  assert.equal(SMOKE.configSha256, learnedGeometryEntrySha256(reg["da3-base-smoke-synthetic/v1"]));
  assert.deepEqual(parseForensicAnalyzerParameters(ANALYZER, undefined), DEFAULT);
  for (const entry of Object.values(reg)) { assert.deepEqual(entry.caps, LEARNED_GEOMETRY_CAPS); assert.equal(entry.condition, "images-only"); }
  assert.deepEqual(LEARNED_GEOMETRY_CAPS, { deviceMemoryBytes: 12 * GiB, wallSeconds: 600, forwardPasses: 1, retries: 0 });
  assert.equal(LEARNED_GEOMETRY_LABELS.confidence, "model output, not physical accuracy");
  assert.throws(() => parseLearnedGeometryParameters({ ...SMOKE, configSha256: "0".repeat(64) }), code("config-undeclared"));
  assert.throws(() => parseLearnedGeometryParameters({ ...SMOKE, configId: "da3-base-images-only/v1" }), code("config-undeclared"), "an id with another record's hash");
  assert.throws(() => parseLearnedGeometryParameters({ ...SMOKE, configId: "__proto__" }), code("config-undeclared"));
  assert.throws(() => parseLearnedGeometryParameters({ ...SMOKE, forwardPasses: 2 }), code("invalid-request"));
  assert.throws(() => parseLearnedGeometryParameters({ ...SMOKE, recipeId: "gaussian-reconstruction/v1" }), code("invalid-request"));
});

test("its own profile and tuple: 12 GiB device budget, 600 s, and no other analyzer's tuple changes", () => {
  const learned = forensicAnalyzerResources(ANALYZER);
  assert.deepEqual(learned, { ramBytes: 16 * GiB, scratchBytes: 512 * MiB, threads: 2, timeoutSeconds: 600, gpu: true, gpuProfile: DA3_GPU_PROFILE });
  assert.deepEqual(DA3_GPU_PROFILE, { schema: "forensic-gpu-profile/v1", id: "da3-base-cuda/v1", addressSpaceBytes: 1099511627776, maxTasks: 64, deviceMemoryBudgetBytes: 12 * GiB });
  assert.equal(FORENSIC_GPU_PROFILE.deviceMemoryBudgetBytes, 8 * GiB, "the spatial profile is unchanged");
  for (const other of ["gaussian-reconstruction", "spatial-runtime-probe", "gaussian-train", "spatial-render"]) assert.deepEqual(forensicAnalyzerResources(other).gpuProfile, FORENSIC_GPU_PROFILE, other);
});

test("the guardian admits exactly the learned tuple under its own named requirement and refuses the DA3 profile elsewhere", async () => {
  const learned = forensicAnalyzerResources(ANALYZER), probe = forensicAnalyzerResources("spatial-runtime-probe"), reconstruction = forensicAnalyzerResources("gaussian-reconstruction");
  const calls = [];
  const deps = (change = {}) => ({ profileId: () => "dgx-spark", assertQueueSafe: async () => calls.push("queue"), releasePlanner: async () => { calls.push("planner"); return { action: "released", waitedMs: 0 }; },
    freeMemory: async () => calls.push("unload"), markResident: value => calls.push(["resident", value]), readHostMemory: () => { calls.push("pool"); return { availableGb: 40 }; }, scratchAvailableBytes: () => 4 * GiB, ...change });
  const input = (limits, analyzerId) => ({ jobId: randomUUID(), scratchRoot: "/isolated", limits, assertLive() {}, ...(analyzerId ? { analyzerId } : {}) });
  const admitted = await prepareForensicGpuAnalysis(input(learned, ANALYZER), deps());
  assert.equal(admitted.requirementId, "bounded-forensic-learned-geometry-gpu-v1");
  assert.deepEqual(calls, ["queue", "planner", "unload", ["resident", null], "pool"], "the same guardian path: Comfy queue, planner release, Comfy unload, host pool");
  assert.equal(admitted.host.requiredBytes, 16 * GiB + 12 * GiB + 8 * GiB);
  assert.equal(admitted.deviceMemoryBudgetBytes, 12 * GiB);
  assert.equal((await prepareForensicGpuAnalysis(input(probe, "spatial-runtime-probe"), deps())).requirementId, "bounded-forensic-gpu-v1", "the existing tuple is unchanged");
  assert.equal((await prepareForensicGpuAnalysis(input(reconstruction, "gaussian-reconstruction"), deps())).requirementId, "bounded-forensic-reconstruction-gpu-v1");
  const refusedBudget = async (limits, analyzerId) => assert.rejects(prepareForensicGpuAnalysis(input(limits, analyzerId), deps()), error => error instanceof ForensicResourceRefusal && error.stage === "budget");
  await refusedBudget(learned);
  await refusedBudget(learned, "gaussian-reconstruction");
  await refusedBudget(learned, "spatial-runtime-probe");
  await refusedBudget(probe, ANALYZER);
  await refusedBudget(reconstruction, ANALYZER);
  for (const change of [{ timeoutSeconds: 601 }, { scratchBytes: GiB }, { threads: 3 }, { ramBytes: 32 * GiB }, { gpuProfile: { ...DA3_GPU_PROFILE, deviceMemoryBudgetBytes: 16 * GiB } }, { gpuProfile: { ...DA3_GPU_PROFILE, id: "gsplat-cuda/v1" } }]) await refusedBudget({ ...learned, ...change }, ANALYZER);
  await assert.rejects(prepareForensicGpuAnalysis(input(learned, ANALYZER), deps({ readHostMemory: () => ({ availableGb: 35.99 }) })), error => error instanceof ForensicResourceRefusal && error.stage === "host-memory");
});

test("inputs: two or more sealed photographs of one size inside the configuration, images only", async () => {
  const { c, list } = await photos(2);
  const resolved = await resolveLearnedGeometryInputs(c.id, list.map(p => p.receipt.id), SMOKE);
  assert.deepEqual(resolved.inputs.map(i => i.role), [LEARNED_GEOMETRY_ROLE, LEARNED_GEOMETRY_ROLE]);
  assert.deepEqual(resolved.inputs.map(i => i.artifact.sha256), list.map(p => p.outputs["normalized.png"].sha256));
  await assert.rejects(resolveLearnedGeometryInputs(c.id, [list[0].receipt.id], SMOKE), code("learned-geometry-inputs"));
  await assert.rejects(resolveLearnedGeometryInputs(c.id, [list[0].receipt.id, list[0].receipt.id], SMOKE), code("learned-geometry-inputs"));
  const third = await photoReceipt(c.id);
  await assert.rejects(resolveLearnedGeometryInputs(c.id, [...list.map(p => p.receipt.id), third.receipt.id], SMOKE), code("learned-geometry-inputs"), "the smoke configuration takes exactly two");
  const wide = await photoReceipt(c.id, 200, 120);
  await assert.rejects(resolveLearnedGeometryInputs(c.id, [list[0].receipt.id, wide.receipt.id], SMOKE), code("invalid-request"), "one size per batch");
  const big = await photos(2, [640, 480]);
  await assert.rejects(resolveLearnedGeometryInputs(big.c.id, big.list.map(p => p.receipt.id), SMOKE), code("invalid-request"), "outside the smoke bounds");
  assert.equal((await resolveLearnedGeometryInputs(big.c.id, big.list.map(p => p.receipt.id), DEFAULT)).inputs.length, 2);
  const other = await photos(1);
  await assert.rejects(resolveLearnedGeometryInputs(c.id, [list[0].receipt.id, other.list[0].receipt.id], SMOKE), code("learned-geometry-inputs"), "another case's receipt");
});

function claim() {
  const workerName = "gpu-learned-geometry-fixture", owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 60000 }; const job = jobs.claimNextGpuJob(context); assert.ok(job); return { job, context };
}
const lease = () => ({ admitted: true, lease: { renew: () => true, release() {} } });
const admitFor = (c, list, parameters) => worker.admitForensicExperiment({ caseId: c.id, sourceReceiptIds: list.map(p => p.receipt.id), analyzerId: ANALYZER, ...(parameters ? { parameters } : {}), idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });

test("admission: omitted or undeclared parameters queue nothing; a registered request freezes the learned tuple", async () => {
  const { c, list } = await photos(2);
  const before = jobCount();
  await assert.rejects(admitFor(c, list, undefined), code("invalid-request"));
  await assert.rejects(admitFor(c, list, { ...SMOKE, configSha256: "1".repeat(64) }), code("config-undeclared"));
  await assert.rejects(admitFor(c, list.slice(0, 1), SMOKE), code("learned-geometry-inputs"));
  assert.equal(jobCount(), before, "nothing was queued");
  const admitted = await admitFor(c, list, SMOKE);
  assert.equal(jobCount(), before + 1);
  assert.equal(admitted.experiment.schema, "forensic-experiment/v2");
  assert.deepEqual(admitted.experiment.resources, forensicAnalyzerResources(ANALYZER));
  assert.deepEqual(admitted.experiment.parameters, SMOKE);
  // The experiment contract accepts the DA3 profile only with the learned tuple, and never on another analyzer.
  const { specSha256, ...base } = admitted.experiment;
  const spec = change => { const b = { ...base, ...change }; return { ...b, specSha256: forensicHash(b) }; };
  assert.equal(specSha256, forensicHash(base));
  assert.equal(parseExperimentSpec(spec({})).resources.gpuProfile.id, "da3-base-cuda/v1");
  const resources = forensicAnalyzerResources(ANALYZER);
  for (const change of [{ timeoutSeconds: 1800 }, { timeoutSeconds: 601 }, { scratchBytes: GiB }, { gpuProfile: { ...DA3_GPU_PROFILE, maxTasks: 65 } }, { gpuProfile: FORENSIC_GPU_PROFILE }]) {
    assert.throws(() => parseExperimentSpec(spec({ resources: { ...resources, ...change } })), /closed spatial profile/);
  }
  assert.throws(() => parseExperimentSpec(spec({ analyzer: revision("gaussian-reconstruction"), resources: { ...forensicAnalyzerResources("gaussian-reconstruction"), gpuProfile: DA3_GPU_PROFILE } })), /closed spatial profile/);
  jobs.requestStopJob(admitted.attempt.jobId);
  const { job, context } = claim();
  assert.equal(job.id, admitted.attempt.jobId);
  await worker.runForensicAnalysisJob(job, context, { service: async () => { throw new Error("never launched"); }, registry, reserve: () => ({ admitted: false }), pollMs: 1, sleep: async () => {} });
  assert.equal(jobs.getJob(job.id).status, "stopped");
});

test("worker: the learned requirement admits the run, its progress is recorded read-only, and cancel settles the row", async () => {
  const { c, list } = await photos(2);
  const f = await admitFor(c, list, SMOKE), { job, context } = claim();
  const progress = { phase: "weights-loaded", views: 2, elapsedSeconds: 12.5, torchPeakAllocatedBytes: GiB, torchPeakReservedBytes: 2 * GiB };
  const guardian = { profileId: () => "dgx-spark", assertQueueSafe: async () => {}, releasePlanner: async () => ({ action: "already-down", waitedMs: 0 }), freeMemory: async () => {}, markResident: () => {}, readHostMemory: () => ({ availableGb: 40 }), scratchAvailableBytes: () => 4 * GiB };
  const calls = []; let statuses = 0, seenAnalyzerId = null;
  const service = async r => {
    calls.push(r.action);
    if (r.action === "execute") { assert.deepEqual(r.resources, forensicAnalyzerResources(ANALYZER)); assert.ok(r.inputs.every(i => i.storage === "derived" && typeof i.artifactId === "string" && i.role === LEARNED_GEOMETRY_ROLE)); return {}; }
    if (r.action === "cancel") return {};
    statuses++;
    if (calls.includes("cancel")) return { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: null, status: "cancelled", manifest: null };
    if (statuses === 2) jobs.requestStopJob(job.id);
    return { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: f.experiment.specSha256, status: "running", manifest: null, progress: statuses === 1 ? null : progress };
  };
  await worker.runForensicAnalysisJob(job, context, { service, registry, prepareGpu: input => { seenAnalyzerId = input.analyzerId; return prepareForensicGpuAnalysis(input, guardian); }, reserve: lease, pollMs: 1, sleep: async () => {} });
  assert.equal(seenAnalyzerId, ANALYZER);
  assert.equal(jobs.getJob(job.id).result.forensicPreparation.requirementId, "bounded-forensic-learned-geometry-gpu-v1");
  assert.deepEqual(jobs.getJob(job.id).result.learnedGeometryProgress, progress);
  assert.equal(jobs.getJob(job.id).result.reconstructionProgress, undefined);
  assert.deepEqual(calls, ["execute", "status", "status", "cancel", "status"]);
  assert.equal(jobs.getJob(job.id).status, "stopped");
});

test("progress replies are bounded and closed", () => {
  assert.equal(parseLearnedGeometryProgress(null), null);
  const good = { phase: "verified", views: 2, elapsedSeconds: 0.5, torchPeakAllocatedBytes: null, torchPeakReservedBytes: null };
  assert.deepEqual(parseLearnedGeometryProgress(good), good);
  for (const bad of [{ ...good, extra: 1 }, { ...good, views: 17 }, { ...good, elapsedSeconds: Infinity }, { ...good, torchPeakAllocatedBytes: -1 }, { ...good, phase: "x".repeat(65) }, { ...good, step: 1 }]) assert.throws(() => parseLearnedGeometryProgress(bad), code("service-attempt-integrity"));
});

const da3Identity = { sourceCommit: "3d835ec1a5802d64a8b8b15f817a1ab54809bfe4", sourceArchiveSha256: "98aa2dd53ab44b96cef5190ae4841c6ae51797d099b784e08e12a1a55bd3a69b", weightsRevision: "f4a6c9b3c95e41c82048423d3493a81ec3fa810e",
  modelSha256: "e01067dc1659613083d9145a9a2547ccdbe6ccbbf83c4fe7b3e8a4e2bdae78b5", modelBytes: 541518028, configSha256: "5e34115ebc17bd2d8d43033c5f72e9446ac8833fd61d3fa160b7e67e0bb5b7b5", configBytes: 1205 };
function admissionExecution(analyzer = revision(ANALYZER)) {
  const resources = forensicAnalyzerResources(ANALYZER);
  const sources = Object.fromEntries(LEARNED_GEOMETRY_SOURCE_NAMES.map((name, i) => [name, { path: `/srv/forensics-server/${name}`, sha256: (i + 1).toString(16).padStart(64, "0"), byteLength: 100 + i }]));
  return { workloadPurpose: "spatial-workload/v1", da3Identity: structuredClone(da3Identity), learnedGeometryAdmission: { schema: "forensic-learned-geometry-admission/v1", action: ANALYZER, recipes: ["learned-geometry-da3-base/v1"],
    implementationSha256: analyzer.implementationSha256, environmentSha256: analyzer.environmentSha256, candidateEnvironmentSha256: "d".repeat(64), da3Identity: structuredClone(da3Identity),
    profile: structuredClone(resources.gpuProfile), resources: structuredClone(resources), caps: { ...LEARNED_GEOMETRY_CAPS }, host: { profileId: "dgx-spark" },
    sources, registrySha256: sources["learned-geometry-configs.json"].sha256, scientificQualification: false } };
}

test("execution admission: the service's learned admission must match this implementation, both capsules, caps and registry", () => {
  const spec = { analyzer: revision(ANALYZER), resources: forensicAnalyzerResources(ANALYZER) };
  validateLearnedGeometryExecutionAdmission(admissionExecution(), spec);
  for (const change of [
    e => { e.learnedGeometryAdmission.implementationSha256 = "0".repeat(64); },
    e => { e.learnedGeometryAdmission.environmentSha256 = "0".repeat(64); },
    e => { e.learnedGeometryAdmission.scientificQualification = true; },
    e => { e.learnedGeometryAdmission.registrySha256 = "0".repeat(64); },
    e => { e.learnedGeometryAdmission.caps.retries = 1; },
    e => { e.learnedGeometryAdmission.caps.deviceMemoryBytes = 16 * GiB; },
    e => { e.learnedGeometryAdmission.recipes = ["learned-geometry-da3-base/v1", "gaussian-reconstruction/v1"]; },
    e => { e.learnedGeometryAdmission.resources.timeoutSeconds = 1800; },
    e => { e.learnedGeometryAdmission.profile = structuredClone(FORENSIC_GPU_PROFILE); },
    e => { e.learnedGeometryAdmission.da3Identity.modelSha256 = "0".repeat(64); },
    e => { e.da3Identity.sourceCommit = "0".repeat(40); },
    e => { e.learnedGeometryAdmission.sources["protocol.py"].path = "/srv/other.py"; },
    e => { delete e.learnedGeometryAdmission.sources["providers/da3_base/allowlist.json"]; },
    e => { e.learnedGeometryAdmission.candidateEnvironmentSha256 = "nope"; },
    e => { e.gsplatIdentity = {}; },
    e => { e.reconstructionAdmission = {}; },
    e => { e.workloadPurpose = "cuda-bootstrap/v1"; },
  ]) { const e = admissionExecution(); change(e); assert.throws(() => validateLearnedGeometryExecutionAdmission(e, spec)); }
  assert.throws(() => validateLearnedGeometryExecutionAdmission(admissionExecution(), { analyzer: revision("gaussian-reconstruction"), resources: forensicAnalyzerResources("gaussian-reconstruction") }));
});

function failedManifest(spec, execution, outputs = []) {
  const wire = spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal, storage: artifact.storage, artifactId: artifact.id }));
  return { schema: "forensics-result/v1", attemptId: spec.attemptId, specSha256: spec.specSha256, analyzer: spec.analyzer, inputs: wire, outputs, findings: [], limitations: [], completion: "failed",
    execution: { isolation: "landlock-seccomp-gpu-sibling/v1", network: "denied", resources: spec.resources, commands: [], error: { code: "unknown-execution-failure", message: "Synthetic prelaunch failure" }, isolationProof: null, ...execution } };
}
const fakeSpec = analyzerId => ({ id: randomUUID(), attemptId: randomUUID(), caseId: randomUUID(), specSha256: "e".repeat(64), analyzer: revision(analyzerId), parameters: analyzerId === ANALYZER ? SMOKE : {}, resources: forensicAnalyzerResources(analyzerId),
  inputs: [0, 1].map(n => ({ evidenceId: randomUUID(), artifact: { id: randomUUID(), sha256: String(n + 1).repeat(64), byteLength: 10, storage: "derived" }, role: LEARNED_GEOMETRY_ROLE, ordinal: n })) });

test("result manifests: learned admission only on learned geometry, which alone may return up to its 512 MiB scratch", () => {
  const spec = fakeSpec(ANALYZER), train = fakeSpec("gaussian-train");
  const npz = bytes => [{ basename: "learned-geometry-arrays.npz", role: "other", sha256: "1".repeat(64), byteLength: bytes }];
  worker.parseForensicResultManifest(failedManifest(spec, { workloadPurpose: "spatial-workload/v1", learnedGeometryAdmission: null }, npz(300 * MiB)), spec, spec.attemptId);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(spec, { workloadPurpose: "spatial-workload/v1", learnedGeometryAdmission: null }, npz(512 * MiB + 1)), spec, spec.attemptId), /exceed the frozen budget/);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(spec, { learnedGeometryAdmission: null }), spec, spec.attemptId), /spatial workload purpose/);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(spec, { workloadPurpose: "spatial-workload/v1", da3Identity: structuredClone(da3Identity), learnedGeometryAdmission: { forged: true } }), spec, spec.attemptId), /admission has missing/);
  worker.parseForensicResultManifest(failedManifest(train, {}), train, train.attemptId);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(train, { learnedGeometryAdmission: null }), train, train.attemptId), /valid only for the governed learned geometry/);
  assert.throws(() => worker.parseForensicResultManifest(failedManifest(train, { da3Identity: structuredClone(da3Identity) }), train, train.attemptId), /valid only for the governed learned geometry/);
});

async function learnedReceipt(change = {}) {
  const { c, list } = await photos(2);
  const resolved = await resolveLearnedGeometryInputs(c.id, list.map(p => p.receipt.id), SMOKE);
  const parents = resolved.inputs.map(i => i.artifact);
  const report = outputs => ({ schema: "forensic-learned-geometry-report/v1", recipeId: SMOKE.recipeId, parameters: SMOKE, configSha256: SMOKE.configSha256, configId: SMOKE.configId, termination: "completed",
    frames: parents.map(a => a.sha256), importAudit: { verdict: "allowed" }, runtime: { forwardPasses: 1, retries: 0, wallSeconds: 20 }, labels: { ...LEARNED_GEOMETRY_LABELS },
    outputs: Object.fromEntries(["reconstruction.json", "artifacts.json", "learned-geometry-arrays.npz"].map(n => [n, { sha256: outputs[n].sha256, byteLength: outputs[n].byteLength }])) });
  change.report ??= r => r;
  return sealed(c.id, ANALYZER, { inputs: resolved.inputs, parameters: SMOKE, evidenceId: resolved.inputs[0].evidenceId, parents }, [
    ["learned-geometry-arrays.npz", change.arraysRole ?? "other", Buffer.from(`npz ${randomUUID()}`)],
    ["artifacts.json", "analysis-report", Buffer.from(JSON.stringify({ files: {} }))],
    ["reconstruction.json", "analysis-report", Buffer.from(JSON.stringify({ methodId: "da3" }))],
    ["learned-geometry-report.json", "analysis-report", outputs => Buffer.from(JSON.stringify(change.report(report(outputs))))],
    ["candidate-runtime.json", change.extraRole ?? "analysis-report", Buffer.from("{}")],
  ]);
}

test("output adoption: fixed names and roles, lineage from every photograph, one forward pass, audit allowed, labels kept", async () => {
  const ok = await learnedReceipt();
  await validateLearnedGeometryOutputs(ok.spec, ok.attempt.id, Object.values(ok.outputs));
  for (const [change, pattern] of [
    [{ report: r => ({ ...r, termination: "device-memory-cap" }) }, /did not complete/],
    [{ report: r => ({ ...r, importAudit: { verdict: "refused" } }) }, /import audit/],
    [{ report: r => ({ ...r, runtime: { ...r.runtime, forwardPasses: 2 } }) }, /one forward pass/],
    [{ report: r => ({ ...r, runtime: { ...r.runtime, retries: 1 } }) }, /one forward pass/],
    [{ report: r => ({ ...r, labels: { ...r.labels, confidence: "confidence" } }) }, /labels differ/],
    [{ report: r => ({ ...r, outputs: { ...r.outputs, "artifacts.json": { sha256: "0".repeat(64), byteLength: 1 } } }) }, /differs from the report/],
    [{ report: r => ({ ...r, frames: [...r.frames].reverse() }) }, /not bound to this request/],
    [{ arraysRole: "analysis-report" }, /another role/],
    [{ extraRole: "other" }, /claims a scientific role/],
  ]) {
    const bad = await learnedReceipt(change);
    await assert.rejects(validateLearnedGeometryOutputs(bad.spec, bad.attempt.id, Object.values(bad.outputs)), pattern);
  }
});
