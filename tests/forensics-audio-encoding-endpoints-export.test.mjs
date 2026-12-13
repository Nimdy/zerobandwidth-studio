import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { canonicalForensicJson } from "@/lib/forensics/canonical";
import { getForensicReceipt } from "@/lib/forensics/store";
import { forensicRoots, readArtifactBytes } from "@/lib/forensics/storage";
import { readAudioInspection } from "@/lib/forensics/audio-read-server";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";
import { adoptedAudioEncodingEndpoints } from "./fixtures/audio-encoding-endpoints-adopted.mjs";
import { adoptedAudioInspection } from "./fixtures/audio-inspection-adopted.mjs";

function verify(record) { const r = spawnSync("python3", ["-I", "-B", "scripts/verify-forensic-bundle.py", path.join(forensicRoots().exports, `${record.id}.tar`), "--expected-sha256", record.sha256], { encoding: "utf8", timeout: 30000 }); assert.equal(r.status, 0, r.stderr || r.stdout); return JSON.parse(r.stdout); }
const refused = error => error?.status === 409 && /audio|endpoint/i.test(error.message);

test("an installed v1 audio instrument leaves the service healthy but cannot invent the fresh v2 endpoint capability", async () => {
  const registry = { protocol: "forensics-service/v1", isolation: { available: true, reason: null, implementation: "landlock-seccomp-cgroup/v1" }, analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ id, version: ["metadata", "container"].includes(id) ? "2" : "1", available: true, reason: null, implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64), resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) };
  const offered = () => listForensicAnalyzers({ profileId: () => "dgx-spark", service: async () => registry });
  let result = await offered(); assert.equal(result.service.available, true); assert.equal(result.analyzers.find(a => a.id === "audio-inspection").available, false); assert.equal(result.analyzers.find(a => a.id === "audio-inspection").revision, null); assert.equal(result.analyzers.find(a => a.id === "native-frames").available, true);
  registry.analyzers.find(a => a.id === "audio-inspection").version = "2"; result = await offered(); assert.equal(result.service.available, true); assert.equal(result.analyzers.find(a => a.id === "audio-inspection").revision.version, "2");
  registry.analyzers.find(a => a.id === "audio-inspection").version = "3"; assert.equal((await offered()).service.available, false);
});

test("actual v2 custody read/export preserves the frozen v1 component and exact PCM24 supplement in both original modes", async () => {
  const f = await adoptedAudioEncodingEndpoints(), before = canonicalForensicJson(f.receipt), view = await readAudioInspection(f.receipt.id, f.c.id);
  assert.equal(view.specification.analyzer.version, "2"); assert.equal(view.report.method, "audio-inspection/v1"); assert.equal(view.receipt.outputs.length, 18); assert.equal(view.receipt.execution.service.commands.length, 6);
  assert.deepEqual(view.encodingEndpoints.report.channels.map(c => [c.negativeEncodedEndpointCount, c.positiveEncodedEndpointCount]), [[2, 1], [1, 2]]);
  assert.deepEqual(view.report.channels.map(c => [c.digitalLimits.integerMinimumCodeCount, c.digitalLimits.integerMaximumCodeCount]), [[2, 0], [1, 0]]);
  assert.equal(view.encodingEndpoints.artifact.role, "analysis-report"); assert.equal(view.encodingEndpoints.report.inferences.physicalClipping, "UNKNOWN");
  for (const includeOriginals of [true, false]) { const record = await exportForensicReceipt(f.receipt.id, { includeOriginals }), result = verify(record); assert.equal(result.status, "verified"); assert.equal(result.receiptSha256, f.receipt.receiptSha256); assert.deepEqual(result.originalsOmitted, includeOriginals ? [] : [f.evidence.original.id]); }
  assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before); assert.deepEqual(await readArtifactBytes(f.byName["report.json"]), f.blobs["report.json"]); assert.deepEqual(await readArtifactBytes(f.byName["audio-02-selected.raw"]), f.blobs["audio-02-selected.raw"]);
});

test("coherently rehashed endpoint counts, parent identities and old carrier facts are refused at read/export", async () => {
  for (const mutate of [({ endpoint }) => { endpoint.channels[0].positiveEncodedEndpointCount = 0; }, ({ endpoint }) => { endpoint.parentComponent.report.sha256 = "f".repeat(64); }, ({ endpoint }) => { endpoint.retained.selectedRaw.sha256 = "f".repeat(64); }, ({ findings }) => { findings.find(f => f.id === "audio-channel-0-digital-limits").value.integerMaximumCodeCount = 1; }, ({ execution }) => { execution.commands[5].arguments.push("--repair"); }]) {
    const f = await adoptedAudioEncodingEndpoints({ mutate, validate: false }), before = canonicalForensicJson(f.receipt); await assert.rejects(readAudioInspection(f.receipt.id, f.c.id), refused); await assert.rejects(exportForensicReceipt(f.receipt.id, { includeOriginals: true }), refused); assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before);
  }
});

test("unavailable PCM depth and float domains export honest null encoded counts without discarding native component observations", async () => {
  for (const options of [{ raw_bits: null }, { raw_bits: "16" }, { floating: true }]) {
    const f = await adoptedAudioEncodingEndpoints({ options }), view = await readAudioInspection(f.receipt.id, f.c.id); assert.equal(view.encodingEndpoints.report.eligibility.status, "UNAVAILABLE"); assert.ok(view.encodingEndpoints.report.eligibility.reason);
    assert.ok(view.encodingEndpoints.report.channels.every(c => c.negativeEncodedEndpointCount === null && c.positiveEncodedEndpointCount === null)); assert.ok(view.report); assert.equal(verify(await exportForensicReceipt(f.receipt.id, { includeOriginals: false })).status, "verified");
  }
});

test("legacy v1 and failed v2 exports retain their exact original contracts without invented supplements", async () => {
  const legacy = await adoptedAudioInspection(), old = canonicalForensicJson(legacy.receipt), view = await readAudioInspection(legacy.receipt.id, legacy.caseRecord.id); assert.equal(view.encodingEndpoints, undefined); assert.equal(view.receipt.analyzer.version, "1");
  assert.equal(verify(await exportForensicReceipt(legacy.receipt.id, { includeOriginals: true })).status, "verified"); assert.equal(canonicalForensicJson(getForensicReceipt(legacy.receipt.id)), old);
  const failure = await adoptedAudioEncodingEndpoints({ emptyFailure: true }), failed = await readAudioInspection(failure.receipt.id, failure.c.id); assert.equal(failed.encodingEndpoints, undefined); assert.equal(failed.report, null); assert.equal(failed.preview, null); assert.equal(verify(await exportForensicReceipt(failure.receipt.id, { includeOriginals: false })).status, "verified");
});
