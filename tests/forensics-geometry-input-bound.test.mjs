// TUM stop, 2026-12-11: Cockpit admitted a scene-geometry-incremental run of 60 normalized photographs (120 inputs:
// each display PNG and its normalization record) that the native protocol refused at its 64-input stage bound. The
// two sides now share one declared bound, pinned here by value, and Cockpit refuses above it before admission.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as store from "@/lib/forensics/store";
import { admitForensicExperiment } from "@/lib/forensics/execution-server";
import { assertGeometryInputBound, geometryInputBound, resolveGeometryInputs } from "@/lib/forensics/geometry-inputs";
import { GEOMETRY_STAGE_MAX_INPUTS, INCREMENTAL_MAX_FRAMES, INCREMENTAL_MAX_INPUTS, parseGeometryParameters } from "@/lib/forensics/geometry-parameters";
import { RECONSTRUCTION_MAX_INPUTS } from "@/lib/forensics/reconstruction-parameters";
import { LEARNED_GEOMETRY_MAX_INPUTS, LEARNED_GEOMETRY_MIN_INPUTS } from "@/lib/forensics/learned-geometry-parameters";
import { FORENSIC_SERVICE_REQUEST_BYTES } from "@/lib/forensics/service-client";
import { forensicAnalyzerCapabilities, forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { application, revision, photoReceipt } from "./fixtures/forensic-photo-receipts.mjs";

const SERVER = path.resolve("forensics-server");
function python(code, input = "") {
  const run = spawnSync("python3", ["-I", "-B", "-c", `import sys,json;sys.path.insert(0,sys.argv[1]);${code}`, SERVER], { input, encoding: "utf8", timeout: 10000 });
  assert.equal(run.status, 0, run.stderr); return JSON.parse(run.stdout);
}
const wire = inputs => inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal, artifactId: artifact.id, storage: artifact.storage }));
const nativeAccepts = (spec) => {
  const req = { version: 1, action: "execute", attemptId: randomUUID(), leaseToken: randomUUID(), specSha256: spec.specSha256, analyzer: spec.analyzer, inputs: wire(spec.inputs), parameters: spec.parameters, resources: spec.resources };
  const out = python("from protocol import request,Refusal\ntry:print(json.dumps({'ok':request(json.load(sys.stdin))}))\nexcept Refusal as e:print(json.dumps({'refused':str(e)}))", JSON.stringify(req));
  return out.refused ?? (assert.deepEqual(out.ok, req), true);
};
const registry = async () => ({ service: { available: true, reason: null }, analyzers: [{ id: "scene-geometry-incremental", available: true, reason: null, revision: revision("scene-geometry-incremental"), resources: forensicAnalyzerResources("scene-geometry-incremental"), capabilities: forensicAnalyzerCapabilities("scene-geometry-incremental") }] });
const admit = (caseId, sourceReceiptIds) => admitForensicExperiment({ caseId, analyzerId: "scene-geometry-incremental", sourceReceiptIds, parameters: undefined, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} });

test("Cockpit's input bounds equal the native service's by value", () => {
  const native = python("import protocol,incremental_policy as ip,reconstruction_policy as rp,learned_geometry_policy as lp\nprint(json.dumps({'stage':protocol.STAGE_MAX_INPUTS,'frames':ip.MAX_FRAMES,'incremental':ip.MAX_INPUTS,'reconstruction':rp.MAX_INPUTS,'learned':[lp.MIN_INPUTS,lp.MAX_INPUTS],'request':protocol.MAX_REQUEST}))");
  assert.deepEqual(native, { stage: GEOMETRY_STAGE_MAX_INPUTS, frames: INCREMENTAL_MAX_FRAMES, incremental: INCREMENTAL_MAX_INPUTS, reconstruction: RECONSTRUCTION_MAX_INPUTS, learned: [LEARNED_GEOMETRY_MIN_INPUTS, LEARNED_GEOMETRY_MAX_INPUTS], request: FORENSIC_SERVICE_REQUEST_BYTES });
  // The documented limit: 64 photographs, each with its normalization record, fit the incremental stage.
  assert.ok(INCREMENTAL_MAX_INPUTS >= 2 * INCREMENTAL_MAX_FRAMES);
  for (const id of ["frame-selection", "scene-geometry", "arc-analysis"]) assert.equal(geometryInputBound(id), GEOMETRY_STAGE_MAX_INPUTS);
  assert.equal(geometryInputBound("scene-geometry-incremental"), INCREMENTAL_MAX_INPUTS);
});

test("Cockpit refuses above the native bound with a clear message instead of submitting", () => {
  assertGeometryInputBound("scene-geometry-incremental", INCREMENTAL_MAX_INPUTS, INCREMENTAL_MAX_FRAMES);
  assert.throws(() => assertGeometryInputBound("scene-geometry-incremental", INCREMENTAL_MAX_INPUTS + 1, 64), error => error.status === 409 && error.code === "geometry-input-bound"
    && error.message === `This scene-geometry-incremental run needs ${INCREMENTAL_MAX_INPUTS + 1} inputs for 64 frames; the forensic service accepts at most ${INCREMENTAL_MAX_INPUTS} for this stage. Nothing was submitted; choose fewer sources.`);
  assertGeometryInputBound("scene-geometry", GEOMETRY_STAGE_MAX_INPUTS, null);
  assert.throws(() => assertGeometryInputBound("scene-geometry", GEOMETRY_STAGE_MAX_INPUTS + 1, null), /accepts at most 64 for this stage/);
});

test("64 normalized photographs are admitted and the native protocol accepts the exact request (60 was refused)", async () => {
  const c = store.createForensicCase({ title: "Incremental input bound" });
  const photos = [];
  for (let i = 0; i < INCREMENTAL_MAX_FRAMES; i++) photos.push(await photoReceipt(c.id));
  const policy = parseGeometryParameters("scene-geometry-incremental", undefined);
  const sixty = await resolveGeometryInputs(c.id, "scene-geometry-incremental", photos.slice(0, 60).map(p => p.receipt.id), policy);
  assert.equal(sixty.inputs.length, 120);
  const admitted = await admit(c.id, photos.map(p => p.receipt.id));
  assert.equal(admitted.experiment.inputs.length, 2 * INCREMENTAL_MAX_FRAMES); assert.equal(admitted.experiment.parameters.frames.length, INCREMENTAL_MAX_FRAMES);
  assert.equal(nativeAccepts(admitted.experiment), true);
  const sixtyAdmitted = await admit(c.id, photos.slice(0, 60).map(p => p.receipt.id));
  assert.equal(sixtyAdmitted.experiment.inputs.length, 120); assert.equal(nativeAccepts(sixtyAdmitted.experiment), true);
  // 65 photographs: Cockpit refuses before anything is frozen or queued, and the service would refuse them too.
  photos.push(await photoReceipt(c.id));
  const before = store.getCaseDetail(c.id).experiments.length;
  await assert.rejects(admit(c.id, photos.map(p => p.receipt.id)), /Select one to 64 distinct source receipts/);
  await assert.rejects(resolveGeometryInputs(c.id, "scene-geometry-incremental", photos.map(p => p.receipt.id), policy), /Select one to 64 distinct source receipts/);
  assert.equal(store.getCaseDetail(c.id).experiments.length, before);
  const over = structuredClone(admitted.experiment), extra = photos.at(-1);
  const sixtyFive = await resolveGeometryInputs(c.id, "scene-geometry-incremental", [extra.receipt.id, photos[0].receipt.id], policy);
  const frame = { ...sixtyFive.parameters.frames[0], inputOrder: INCREMENTAL_MAX_FRAMES };
  frame.sourceIdentity = { ...frame.sourceIdentity, inputOrder: INCREMENTAL_MAX_FRAMES };
  over.parameters.frames.push(frame);
  over.inputs.push(...sixtyFive.inputs.slice(0, 2).map((input, i) => ({ ...input, ordinal: 2 * INCREMENTAL_MAX_FRAMES + i })));
  assert.equal(over.inputs.length, 130);
  assert.match(nativeAccepts(over), /One to 64 source frames are required/);
});

test("a run whose execute request exceeds the protocol's request bound is refused at admission, not at execute", async () => {
  const c = store.createForensicCase({ title: "Incremental request bound" });
  // Each frame's recorded statistics travel in the request; 64 of these exceed 256 KiB.
  const padded = { tamper: record => { record.frame.statistics = { laplacianVariance: 40, note: "x".repeat(5000) }; } };
  const photos = [];
  for (let i = 0; i < INCREMENTAL_MAX_FRAMES; i++) photos.push(await photoReceipt(c.id, padded));
  const before = store.getCaseDetail(c.id).experiments.length;
  await assert.rejects(admit(c.id, photos.map(p => p.receipt.id)), error => error.status === 409 && error.code === "service-request-bound" && /the forensic service accepts at most 262144\. Nothing was submitted/.test(error.message));
  assert.equal(store.getCaseDetail(c.id).experiments.length, before);
  // Four of them fit and are admitted.
  const small = await admit(c.id, photos.slice(0, 4).map(p => p.receipt.id));
  assert.equal(nativeAccepts(small.experiment), true);
});
