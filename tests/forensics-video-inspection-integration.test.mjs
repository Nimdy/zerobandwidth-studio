import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import * as fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { createAttemptScratch, forensicRoots } from "@/lib/forensics/storage";
import { forensicHash, canonicalForensicJson } from "@/lib/forensics/canonical";
import { readVideoInspection, validateVideoInspectionOutputs, videoInspectionCommandArguments } from "@/lib/forensics/video-inspection-read-server";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { inspectionReport, inspectionInput, inspectionRaw, inspectionRetained, inspectionId, inspectionPNG } from "./fixtures/video-inspection-contract.mjs";
const context = { buildSha: forensicHash({ fixture: "timing source-bound read model" }), buildIdentity: { fixture: "timing source-bound read model" }, hostQualification: { fixture: true } };
const revision = { id: "video-inspection", version: "1", implementationSha256: "b".repeat(64), environmentSha256: "c".repeat(64) };
async function adopted({ change, rawChange, previewChange, previewParentOriginal = false, inputChange, completion = "complete" } = {}) {
  const c = store.createForensicCase({ title: "Timing isolated report binding" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "synthetic-contract.bin", declaredMime: null, sourceMethod: "upload", ...context }, (async function* () { yield Buffer.alloc(1000, 42); })());
  const now = new Date().toISOString(), report = inspectionReport(); report.input = { evidenceId: evidence.id, sha256: evidence.original.sha256, byteLength: evidence.original.byteLength };
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer: revision, parameters: report.policy, parametersSha256: forensicHash(report.policy), resources: forensicAnalyzerResources("video-inspection"), createdAt: now };
  const execution = { isolation: "landlock-seccomp-cgroup/v1", network: "denied", error: null, resources: material.resources, commands: [{ tool: "ffprobe", returnCode: 0, executableSha256: report.decoder.ffprobeSha256, stdout: report.retained.header.basename }, { tool: "ffprobe", returnCode: 0, executableSha256: report.decoder.ffprobeSha256, stdout: report.retained.frameProbe.basename }, { tool: "ffmpeg", returnCode: 0, executableSha256: report.decoder.ffmpegSha256, stderr: report.retained.decoderLog.basename }, { tool: "ffmpeg", returnCode: 0, executableSha256: report.decoder.ffmpegSha256 }, { tool: "video_inspection", returnCode: 0, scriptSha256: report.methodSourceSha256 }] };
  execution.commands.forEach((c,i) => c.arguments = videoInspectionCommandArguments(report)[i]);
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), experimentId: spec.id, caseId: c.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} }); store.transitionAttempt(attempt.id, "queued", "running");
  change?.(report); const scratch = await createAttemptScratch(attempt.id), outputs = [], nativeOutputs = [];
  async function adopt(name, data, role, parents = [evidence.original]) {
    await writeFile(path.join(scratch.outputs, name), data);
    const a = await store.adoptDerivedArtifact({ caseId: c.id, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer: revision, parametersSha256: spec.parametersSha256, parents, role, expected: { sha256: createHash("sha256").update(data).digest("hex"), byteLength: data.length } }, name); outputs.push(a); return a;
  }
  for (const f of report.frames) { const raw = inspectionRaw(f.selectedIndex); rawChange?.(raw, f.selectedIndex); nativeOutputs.push(await adopt(f.basename, raw, "native-decoded")); }
  for (const p of report.previews) { const png = inspectionPNG(p.selectedIndex); previewChange?.(png, p.selectedIndex); const native = nativeOutputs[p.selectedIndex]; await adopt(p.basename, png, "display-proxy", previewParentOriginal ? [evidence.original] : [native]); }
  for (const [key, data] of Object.entries(inspectionRetained())) await adopt(report.retained[key].basename, data, "analysis-report");
  const input = structuredClone(inspectionInput(report)); inputChange?.(input); await adopt("inspection-input.json", Buffer.from(JSON.stringify(input)), "analysis-report");
  const artifact = await adopt("report.json", Buffer.from(JSON.stringify(report)), "analysis-report");
  const seal = () => store.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: c.id, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer: revision, environmentSha256: revision.environmentSha256, execution: { service: execution }, outputs, findings: [], limitations: ["Synthetic contract fixture; no decoding or authenticity inference"], completion, sealedAt: now }, undefined, { status: completion === "failed" ? "failed" : "succeeded", details: {} });
  return { c, evidence, spec, attempt, artifact, outputs, report, seal, execution };
}
test("actual post-adoption timing guard refuses source, stream-window, native and retained-input substitution before sealing", async () => {
  const valid = await adopted(); await validateVideoInspectionOutputs(valid.spec, valid.attempt.id, valid.outputs, valid.execution);
  for (const options of [{ change: r => { r.input.sha256 = "f".repeat(64); } }, { change: r => { r.input.evidenceId = inspectionId(999); } }, { change: r => { r.input.byteLength++; } }, { change: r => { r.policy.streamIndex++; } }, { change: r => { r.methodSourceSha256 = "f".repeat(64); } }, { change: r => { r.decoder.ffmpegSha256 = "f".repeat(64); } }, { rawChange: (raw, i) => { if (i === 0) raw[0] = 99; } }, { previewChange: (png, i) => { if (i === 0) png[16] = 9; } }, { change: r => { r.previews[0].nativeSha256 = "e".repeat(64); } }, { change: r => { r.selection.sourceFirstRawPts = "3"; } }, { inputChange: i => { i.frames[0].rawPts = "99"; } }, { inputChange: i => { i.sourceEncoding.codecName = "other"; } }]) {
    const wrong = await adopted(options); await assert.rejects(validateVideoInspectionOutputs(wrong.spec, wrong.attempt.id, wrong.outputs, wrong.execution)); assert.equal(store.getForensicReceipt(wrong.attempt.id), null);
  }
});
test("timing read route model binds existing case, exact adopted outputs and sealed receipt; failures preserve original without a report", async () => {
  const f = await adopted(); await validateVideoInspectionOutputs(f.spec, f.attempt.id, f.outputs, f.execution); const receipt = await f.seal();
  const view = await readVideoInspection(receipt.id, f.c.id); assert.equal(view.report.input.sha256, f.evidence.original.sha256); assert.equal(view.receipt.receiptSha256, receipt.receiptSha256); assert.equal(view.reportArtifact.id, f.artifact.id); assert.equal(view.previews.length, 2); assert.match(view.previews[0].url, /display=png$/); assert.equal(view.previews[0].nativeSha256, view.report.frames[0].outputSha256);
  await assert.rejects(readVideoInspection(receipt.id, inspectionId(999)), /not found/);
  const failure = await adopted({ completion: "failed" }), failedReceipt = await failure.seal(), failed = await readVideoInspection(failedReceipt.id, failure.c.id); assert.equal(failed.report, null); assert.equal(failed.reportArtifact, null); assert.equal(failed.evidence.original.sha256, failure.evidence.original.sha256);
});

test("actual inspection adoption refuses seek/preview recipe changes and a broken native-to-display parent", async () => {
  for (const index of [2,3,4]) {
    const f=await adopted(); f.execution.commands[index].arguments.push("-ss","12");
    await assert.rejects(validateVideoInspectionOutputs(f.spec,f.attempt.id,f.outputs,f.execution), /recipe/);
    assert.equal(store.getForensicReceipt(f.attempt.id),null);
  }
  await assert.rejects(adopted({previewParentOriginal:true}), /ancestry/);
});

test("native-parent permission is confined to this exact inspection, attempt and frame index", async () => {
  const f=await adopted(), scratch=await createAttemptScratch(f.attempt.id), native=f.outputs.find(o=>o.role==="native-decoded");
  const base={caseId:f.c.id,evidenceId:f.evidence.id,experimentId:f.spec.id,attemptId:f.attempt.id,analyzer:f.spec.analyzer,parametersSha256:f.spec.parametersSha256,parents:[native],role:"display-proxy"};
  const other=await adopted();
  for(const [name,change] of [["preview-001.png",{}],["preview-002.png",{}],["preview-000.png",{parents:[other.outputs.find(o=>o.role==="native-decoded")]}],["preview-000.png",{role:"analysis-report"}],["arbitrary.png",{}]]) {
    await writeFile(path.join(scratch.outputs,name),inspectionPNG(0));
    await assert.rejects(store.adoptDerivedArtifact({...base,...change},name),/ancestry|ordered/);
  }
  assert.equal(store.getForensicReceipt(f.attempt.id),null);
});

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
/** Mutate an unsigned bundle's descriptive members and rehash its manifest,
 * retaining the ORIGINAL main receipt/spec seals. This reaches semantic checks. */
async function rewriteBundleMetadata(sourceFile, destination, mutate) {
  const original = await fs.readFile(sourceFile); const members = new Map();
  for (let offset = 0; offset < original.length && original[offset] !== 0;) {
    const header = Buffer.from(original.subarray(offset, offset + 512));
    const name = header.subarray(0, 100).toString().split("\0")[0]; const length = parseInt(header.subarray(124, 136).toString().replace(/\0.*$/, ""), 8);
    members.set(name, { header, bytes: Buffer.from(original.subarray(offset + 512, offset + 512 + length)) }); offset += 512 + Math.ceil(length / 512) * 512;
  }
  const documents = Object.fromEntries([...members].filter(([name]) => name.endsWith(".json")).map(([name, entry]) => [name, JSON.parse(entry.bytes)]));
  mutate(documents);
  for (const [name, document] of Object.entries(documents)) if (name !== "manifest.json" && name !== "receipt.json" && name !== "experiment.json") members.get(name).bytes = Buffer.from(canonicalForensicJson(document));
  const manifest = documents["manifest.json"];
  manifest.files = manifest.files.map((entry) => ({ ...entry, sha256: digest(members.get(entry.path).bytes), byteLength: members.get(entry.path).bytes.length }));
  members.get("manifest.json").bytes = Buffer.from(canonicalForensicJson(manifest));
  members.get("manifest.sha256").bytes = Buffer.from(`${digest(members.get("manifest.json").bytes)}\n`);
  const chunks = [];
  for (const { header, bytes } of members.values()) {
    header.fill(0, 124, 136); header.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124, 12);
    header.fill(32, 148, 156); const checksum = [...header].reduce((sum, byte) => sum + byte, 0); header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8);
    chunks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024)); await fs.writeFile(destination, Buffer.concat(chunks));
}

test("native-parented preview export verifies offline while coherently rehashed parent substitutions fail", async () => {
  const f=await adopted();await validateVideoInspectionOutputs(f.spec,f.attempt.id,f.outputs,f.execution);const receipt=await f.seal();
  const exported=await exportForensicReceipt(receipt.id,{includeOriginals:true}), file=path.join(forensicRoots().exports,`${exported.id}.tar`);
  const verified=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",file,"--expected-sha256",exported.sha256],{encoding:"utf8",timeout:15000});
  assert.equal(verified.status,0,verified.stderr);assert.equal(JSON.parse(verified.stdout).status,"verified");
  for(const mutate of [
    docs=>{const d=docs["derivations.json"].find(d=>d.outputName==="preview-000.png");d.parents=docs["receipt.json"].inputs;},
    docs=>{const ds=docs["derivations.json"],d=ds.find(d=>d.outputName==="preview-000.png");d.parents=[ds.find(d=>d.outputName==="frame-001.raw").output];},
    docs=>{docs["derivations.json"].find(d=>d.outputName==="preview-000.png").evidenceId=randomUUID();},
    docs=>{docs["derivations.json"].find(d=>d.outputName==="preview-000.png").outputName="unbound.png";}
  ]) {
    const changed=path.join(forensicRoots().scratch,`${randomUUID()}.tar`);await rewriteBundleMetadata(file,changed,mutate);
    const rejected=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",changed],{encoding:"utf8",timeout:15000});
    assert.equal(rejected.status,1,rejected.stdout);assert.match(rejected.stderr,/derivation authority/);
  }
});
