/** Live CPU-only qualification. Runtime writes use Cockpit routes exclusively.
 * Cases and exports deliberately remain as append-only qualification evidence. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { BASE, ok, api, post as postRequest } from "./harness.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const root = path.resolve(import.meta.dirname, "../..");
const post = (route, body) => postRequest(route, body, { headers: { origin: new URL(BASE).origin } });

test("live Forensics preserves opaque evidence through bounded analyzers, sealed comparisons and offline export", { timeout: 600_000 }, async () => {
  const health = await ok("/api/system");
  assert.equal(health.busy, null, "qualification starts with the shared resource owner idle");
  const registry = await ok("/api/forensics/analyzers");
  assert.equal(registry.service.available, true, registry.service.reason);
  for (const id of ["container", "metadata", "c2pa", "native-frames", "image-measurements"]) assert.equal(registry.analyzers.find(item => item.id === id)?.available, true, `${id} F1–F3 analyzer must remain available`);
  const created = await post("/api/forensics/cases", { title: `F1–F3 live qualification ${new Date().toISOString()}`, description: "Deterministic test corpus; no user source media." });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const caseId = created.body.case.id;
  const summary = { base: BASE, caseId, evidence: [], attempts: [], receipts: [], exports: [] };
  const directory = await mkdtemp(path.join(tmpdir(), "forensics-live-qualification-"));
  console.log(`Qualification case ${caseId}; local records ${directory}`);
  const record = () => writeFile(path.join(directory, "qualification.json"), JSON.stringify(summary, null, 2));
  async function acquire(filename, declaredMime, sourceBytes) {
    const bytes = sourceBytes ?? await readFile(path.join(root, "tests/fixtures/forensics", filename));
    const result = await api(`/api/forensics/cases/${caseId}/evidence`, { method: "POST", headers: { origin: new URL(BASE).origin, "content-type": "application/octet-stream", "x-forensic-filename": encodeURIComponent(filename), "x-forensic-declared-mime": declaredMime }, body: bytes });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const evidence = result.body.evidence;
    assert.equal(evidence.original.sha256, sha(bytes)); assert.equal(evidence.original.byteLength, bytes.length);
    summary.evidence.push(evidence); await record(); return evidence;
  }
  async function settle(attemptId) {
    const deadline = Date.now() + 330_000;
    for (;;) {
      const view = await ok(`/api/forensics/cases/${caseId}`);
      const attempt = view.attempts.find(item => item.id === attemptId);
      if (attempt && !["queued", "running"].includes(attempt.status)) {
        const receipt = view.receipts.find(item => item.attemptId === attemptId);
        assert.ok(receipt, `terminal ${attempt.status} attempt must retain a receipt: ${JSON.stringify(attempt)}`);
        summary.attempts.push(attempt); summary.receipts.push(receipt); await record();
        return { attempt, receipt };
      }
      assert.ok(Date.now() < deadline, `Attempt ${attemptId} did not settle within its bounded execution/recovery window`);
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
  async function inspect(evidence, analyzerId, parameters, expected = "succeeded") {
    const payload = { caseId, evidenceId: evidence.id, analyzerId, parameters, idempotencyKey: randomUUID() };
    const admission = await post("/api/forensics/experiments", payload);
    assert.equal(admission.status, 202, JSON.stringify(admission.body));
    const replay = await post("/api/forensics/experiments", payload);
    assert.equal(replay.status, 202); assert.equal(replay.body.attempt.id, admission.body.attempt.id); assert.equal(replay.body.replayed, true);
    const result = await settle(admission.body.attempt.id);
    assert.equal(result.attempt.status, expected, JSON.stringify(result.attempt));
    assert.equal(result.receipt.inputs[0].sha256, evidence.original.sha256);
    assert.match(result.receipt.analyzer.implementationSha256, /^[a-f0-9]{64}$/);
    assert.match(result.receipt.environmentSha256, /^[a-f0-9]{64}$/);
    return result.receipt;
  }
  try {
    const jpeg = await acquire("grid-exif.jpg", "image/jpeg");
    const duplicate = await acquire("grid-exif.jpg", "image/jpeg");
    assert.notEqual(jpeg.id, duplicate.id); assert.equal(jpeg.original.sha256, duplicate.original.sha256);
    const before = await ok(`/api/forensics/cases/${caseId}`); assert.equal(before.experiments.length, 0, "intake starts no analyzer");
    assert.equal((await api(`/api/forensics/artifacts/${jpeg.original.id}?caseId=${caseId}`)).status, 403, "raw original has no generic download route");
    await inspect(jpeg, "container", { maxPackets: 16 });
    await inspect(jpeg, "metadata", {});
    const unsigned = await inspect(jpeg, "c2pa", {});
    assert.equal(unsigned.findings.find(item => item.id === "c2pa-offline-report").value.manifestPresence, "absent");
    const signed = await acquire("c2pa/C.jpg", "image/jpeg");
    const credentials = await inspect(signed, "c2pa", {});
    const provenance = credentials.findings.find(item => item.id === "c2pa-offline-report").value;
    assert.equal(provenance.manifestPresence, "present");
    assert.equal(provenance.assetBinding.state, "valid"); assert.equal(provenance.signature.state, "valid");
    assert.equal(provenance.signerTrust.state, "unknown"); assert.equal(provenance.revocation.state, "unknown");
    const changedImage = await readFile(path.join(root, "tests/fixtures/forensics/c2pa/C.jpg"));
    assert.equal(changedImage[46763], 0xa0); changedImage[46763] = 0xa1; // Outer scan data; embedded APP11 manifest is unchanged.
    const tamperedAsset = await acquire("signed-binding-negative.jpg", "image/jpeg", changedImage);
    const negativeCredentials = await inspect(tamperedAsset, "c2pa", {});
    const negativeProvenance = negativeCredentials.findings.find(item => item.id === "c2pa-offline-report").value;
    assert.equal(negativeProvenance.assetBinding.state, "invalid"); assert.equal(negativeProvenance.signature.state, "valid");
    const native = await inspect(jpeg, "native-frames", { streamIndex: 0, frameOrdinals: [0] });
    assert.ok(native.outputs.some(item => item.role === "native-decoded")); assert.ok(native.outputs.some(item => item.role === "display-proxy"));
    const measured = await inspect(jpeg, "image-measurements", { streamIndex: 0, frameOrdinals: [0] });
    const reproduced = await inspect(jpeg, "image-measurements", { streamIndex: 0, frameOrdinals: [0] });
    const comparison = await ok(`/api/forensics/compare?a=${measured.id}&b=${reproduced.id}`);
    assert.equal(comparison.sameInputs, true); assert.equal(comparison.sameSpecification, true);
    const pixels = receipt => receipt.outputs.filter(item => ["native-decoded", "display-proxy"].includes(item.role)).map(({ role, sha256, byteLength }) => ({ role, sha256, byteLength }));
    assert.deepEqual(pixels(measured), pixels(reproduced), "deterministic native and display bytes reproduce; raw diagnostic logs may carry process addresses/timing");
    assert.deepEqual(measured.findings, reproduced.findings, "the same media measurements reproduce");
    const otherAnalyzer = await ok(`/api/forensics/compare?a=${native.id}&b=${measured.id}`);
    assert.equal(otherAnalyzer.sameInputs, true); assert.equal(otherAnalyzer.sameSpecification, false);
    const video = await acquire("native-10bit-vfr.mp4", "video/mp4");
    const frames = await inspect(video, "image-measurements", { streamIndex: 0, frameOrdinals: [0, 1, 2, 3, 4] });
    const frameReports = [];
    for (const output of frames.outputs.filter(item => item.role === "analysis-report")) {
      const response = await fetch(`${BASE}/api/forensics/artifacts/${output.id}?caseId=${caseId}`);
      assert.equal(response.status, 200); const bytes = Buffer.from(await response.arrayBuffer()); assert.equal(sha(bytes), output.sha256);
      try { const report = JSON.parse(bytes.toString("utf8")); if (report.frames) frameReports.push(report); } catch { /* stderr and raw parser output remain opaque artifacts */ }
    }
    assert.equal(frameReports.length, 1);
    const report = frameReports[0];
    assert.deepEqual(report.frames.map(frame => frame.pts), ["0", "512", "1536", "2048", "4096"]);
    assert.ok(report.frames.every(frame => frame.timeBaseNumerator === "1" && frame.timeBaseDenominator === "12288" && frame.bitDepth === 10 && frame.nativePixelFormat === "yuv420p10le"));
    assert.equal(report.frames[0].outputSha256, report.frames[1].outputSha256);
    assert.equal(report.frames[1].outputSha256, report.frames[2].outputSha256);
    assert.notEqual(report.frames[2].outputSha256, report.frames[3].outputSha256);
    assert.equal(report.selectedCadence.length, 4);
    const subset = await inspect(video, "image-measurements", { streamIndex: 0, frameOrdinals: [0, 4] });
    const parameterDifference = await ok(`/api/forensics/compare?a=${frames.id}&b=${subset.id}`);
    assert.equal(parameterDifference.sameInputs, true); assert.equal(parameterDifference.sameSpecification, false);
    assert.equal(parameterDifference.rows.find(row => row.path === "parameters and preprocessing").equal, false);
    const spoof = await acquire("png-spoofed-as-jpeg.jpg", "image/jpeg");
    const sniffed = await inspect(spoof, "container", { maxPackets: 16 });
    assert.match(JSON.stringify(sniffed.findings), /png/i, "inspection observes PNG despite JPEG name/MIME");
    const corrupt = await acquire("opaque-corrupt.bin", "image/png");
    await inspect(corrupt, "container", { maxPackets: 16 }, "failed");
    assert.equal((await post("/api/forensics/experiments", { caseId, evidenceId: jpeg.id, analyzerId: "container", parameters: { executable: "/bin/sh" }, idempotencyKey: randomUUID() })).status, 400);
    const note = await post(`/api/forensics/cases/${caseId}/notes`, { note: "Fixture qualification is not an authenticity assessment." }); assert.equal(note.status, 201);
    assert.equal((await post(`/api/forensics/cases/${caseId}/notes`, { note: "Superseding interpretation leaves the earlier note intact.", supersedes: note.body.event.id })).status, 201);
    assert.equal((await post("/api/forensics/recovery", {})).status, 200);
    for (const includeOriginals of [false, true]) {
      const exported = await post("/api/forensics/exports", { receiptId: measured.id, includeOriginals }); assert.equal(exported.status, 201, JSON.stringify(exported.body));
      const response = await fetch(`${BASE}/api/forensics/exports/${exported.body.exportId}`); assert.equal(response.status, 200);
      const bytes = Buffer.from(await response.arrayBuffer()); assert.equal(sha(bytes), exported.body.record.sha256);
      const file = path.join(directory, includeOriginals ? "with-original.tar" : "without-original.tar"); await writeFile(file, bytes);
      const verified = execFileSync("python3", [path.join(root, "scripts/verify-forensic-bundle.py"), file, "--expected-sha256", exported.body.record.sha256], { encoding: "utf8", timeout: 30_000 });
      summary.exports.push({ ...exported.body.record, file, verified }); await record();
      const altered = Buffer.from(bytes); altered[1024] ^= 1; const tampered = path.join(directory, "tampered.tar"); await writeFile(tampered, altered);
      assert.throws(() => execFileSync("python3", [path.join(root, "scripts/verify-forensic-bundle.py"), tampered, "--expected-sha256", exported.body.record.sha256], { stdio: "pipe", timeout: 30_000 }));
    }
    const cancelAdmission = await post("/api/forensics/experiments", { caseId, evidenceId: jpeg.id, analyzerId: "native-frames", parameters: { streamIndex: 0, frameOrdinals: [0] }, idempotencyKey: randomUUID() });
    assert.equal(cancelAdmission.status, 202);
    const stopped = await post(`/api/forensics/attempts/${cancelAdmission.body.attempt.id}/cancel`, {}); assert.equal(stopped.status, 200);
    await settle(cancelAdmission.body.attempt.id);
    const view = await ok(`/api/forensics/cases/${caseId}`);
    assert.equal(view.evidence.find(item => item.id === jpeg.id).original.sha256, jpeg.original.sha256);
  } finally { await record(); }
});
