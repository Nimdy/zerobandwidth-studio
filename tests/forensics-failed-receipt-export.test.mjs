import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const store = await import("@/lib/forensics/store");
const { forensicRoots } = await import("@/lib/forensics/storage");
const { canonicalForensicJson } = await import("@/lib/forensics/canonical");
const { exportForensicReceipt } = await import("@/lib/forensics/export");
const { createCaseReportExport } = await import("@/lib/forensics/case-report-export");
const { FORENSIC_FAILURE_REASONS, FORENSIC_GENERIC_FAILURE_DETAIL, workerFailureNotice, workerFailureNoticeOf } = await import("@/lib/forensics/failure-reasons");
const { adoptedMetadataContext } = await import("./fixtures/metadata-context-adopted.mjs");
const { LEAKY_STDERR, QUICKTIME_BYTES, parserDiagnosticFailure, unwrittenOutputFailure } = await import("./fixtures/forensic-worker-failure.mjs");

const VERIFIER = "scripts/verify-forensic-bundle.py";
const fileFor = record => path.join(forensicRoots().exports, `${record.id}.tar`);
const run = (file, expected) => spawnSync("python3", ["-I", "-B", VERIFIER, file, ...(expected ? ["--expected-sha256", expected] : [])], { encoding: "utf8", timeout: 30000 });
const verified = (file, expected) => { const result = run(file, expected); assert.equal(result.status, 0, result.stderr || result.stdout); return JSON.parse(result.stdout); };
const rejected = (file, pattern, label, expected) => { const result = run(file, expected); assert.notEqual(result.status, 0, `${label}: verifier accepted ${result.stdout}`); const error = JSON.parse(result.stderr).error; assert.match(error, pattern, label); return error; };
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const refused = error => error?.code === "metadata-context-integrity";
const recordedFailure = (reasonCode, outcome = "failed") => ({ completion: "failed", recordedBy: "cockpit-forensic-worker/v1", outcome, reasonCode, publicObservations: 0 });
const leaks = ["missing mandatory atoms", "broken header", "/home/private-host", "Invalid data found", "0xaaaa", "never-written", "ENOENT", "/tmp/"];

// The exporter's plain USTAR subset, so a tampered archive differs from a genuine one only where a test edits it.
function tarHeader(name, length) {
  const header = Buffer.alloc(512), put = (offset, size, value) => header.write(value, offset, Math.min(size, Buffer.byteLength(value)), "utf8"), octal = (offset, size, value) => put(offset, size, `${value.toString(8).padStart(size - 1, "0")}\0`);
  put(0, 100, name); octal(100, 8, 0o440); octal(108, 8, 0); octal(116, 8, 0); octal(124, 12, length); octal(136, 12, 0); header.fill(32, 148, 156); put(156, 1, "0"); put(257, 6, "ustar\0"); put(263, 2, "00");
  put(148, 8, `${[...header].reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `); return header;
}
function readTar(bytes) {
  const members = [];
  for (let at = 0; at + 512 <= bytes.length && bytes.subarray(at, at + 512).some(Boolean);) {
    const header = bytes.subarray(at, at + 512), size = parseInt(header.subarray(124, 136).toString("ascii").replace(/\0.*$/s, ""), 8);
    members.push({ name: header.subarray(0, 100).toString("utf8").replace(/\0.*$/s, ""), bytes: Buffer.from(bytes.subarray(at + 512, at + 512 + size)) }); at += 512 + Math.ceil(size / 512) * 512;
  }
  return members;
}
const writeTar = members => Buffer.concat([...members.flatMap(m => [tarHeader(m.name, m.bytes.length), m.bytes, Buffer.alloc((512 - m.bytes.length % 512) % 512)]), Buffer.alloc(1024)]);
/** Rewrites JSON members and every seal naming them (manifest entry, receipt seal, manifest digest), so only the rule under test can object. */
function reseal(members, edits) {
  const out = members.map(m => ({ ...m })), get = name => out.find(m => m.name === name), manifest = JSON.parse(get("manifest.json").bytes);
  for (const [name, edit] of Object.entries(edits)) {
    if (name === "manifest.json") continue;
    const member = get(name), value = JSON.parse(member.bytes); edit(value); member.bytes = Buffer.from(canonicalForensicJson(value));
    Object.assign(manifest.files.find(f => f.path === name), { sha256: sha(member.bytes), byteLength: member.bytes.length });
    if (name === "receipt.json") manifest.receiptSha256 = sha(member.bytes);
  }
  edits["manifest.json"]?.(manifest); get("manifest.json").bytes = Buffer.from(canonicalForensicJson(manifest)); get("manifest.sha256").bytes = Buffer.from(`${sha(get("manifest.json").bytes)}\n`);
  return out;
}
const scratch = await mkdtemp(path.join(os.tmpdir(), "zb-failed-export-"));
after(() => rm(scratch, { recursive: true, force: true }));
async function archive(members) { const file = path.join(scratch, `${randomUUID()}.tar`); await writeFile(file, Buffer.isBuffer(members) ? members : writeTar(members)); return file; }

test("a worker-sealed failed metadata/container receipt exports and verifies offline, staying failed with its classified reason and no observation", async () => {
  for (const analyzerId of ["container", "metadata"]) {
    const { receipt, blobs } = await parserDiagnosticFailure(analyzerId), before = canonicalForensicJson(receipt);
    assert.equal(workerFailureNoticeOf(receipt)?.code, "metadata-parser-diagnostic");
    for (const includeOriginals of [true, false]) {
      const exported = await exportForensicReceipt(receipt.id, { includeOriginals }), result = verified(fileFor(exported), exported.sha256);
      assert.equal(result.status, "verified"); assert.equal(result.receiptSha256, receipt.receiptSha256);
      assert.deepEqual(result.recordedFailure, recordedFailure("metadata-parser-diagnostic"));
      assert.deepEqual(result.originalsOmitted, includeOriginals ? [] : [receipt.inputs[0].id]);
      const members = readTar(await readFile(fileFor(exported))), packaged = members.find(m => m.name === "receipt.json").bytes;
      const { receiptSha256, ...material } = receipt;
      assert.equal(packaged.toString(), canonicalForensicJson(material), "the packaged receipt is the sealed receipt, byte for byte");
      for (const leak of leaks) assert.ok(!packaged.includes(leak), `packaged receipt contains ${leak}`);
      const stderr = receipt.outputs.find(a => a.sha256 === sha(blobs["command-01.stderr"]));
      assert.deepEqual(members.find(m => m.name === `artifacts/${stderr.sha256}`).bytes, blobs["command-01.stderr"], "the diagnostic stays a retained artifact of the failed record");
    }
    assert.equal(canonicalForensicJson(store.getForensicReceipt(receipt.id)), before, "export never rewrites the sealed receipt");
  }
});

test("unclassified worker failures keep the generic sentence and export and verify for metadata, container and audio revision2", async () => {
  for (const [analyzerId, parameters] of [["metadata", {}], ["container", { maxPackets: 256 }], ["audio-inspection", undefined]]) {
    const { receipt } = await unwrittenOutputFailure(analyzerId, parameters, "control.bin", QUICKTIME_BYTES);
    assert.equal(receipt.execution.detail, FORENSIC_GENERIC_FAILURE_DETAIL); assert.equal(receipt.execution.failure, undefined);
    const exported = await exportForensicReceipt(receipt.id, { includeOriginals: false }), result = verified(fileFor(exported), exported.sha256);
    assert.deepEqual(result.recordedFailure, recordedFailure(null), analyzerId);
  }
});

test("a case report packaging a failed worker receipt beside a complete one verifies offline", async () => {
  const failed = await parserDiagnosticFailure("container"), evidence = store.getEvidence(failed.run.experiment.inputs[0].evidenceId);
  const complete = await adoptedMetadataContext({ caseRecord: failed.run.caseRecord, evidence });
  const selection = { schema: "forensic-case-report-selection/v1", caseId: evidence.caseId, title: "Failed worker receipt beside a complete receipt", includeOriginals: false, notes: [], knownTransformations: [],
    receipts: [{ receiptId: complete.receipt.id, receiptSha256: complete.receipt.receiptSha256, findingIds: ["embedded-metadata"] }, { receiptId: failed.receipt.id, receiptSha256: failed.receipt.receiptSha256, findingIds: [] }] };
  const archived = await createCaseReportExport(evidence.caseId, selection), result = verified(fileFor(archived.record), archived.record.sha256);
  assert.equal(result.status, "verified"); assert.equal(result.nestedReceipts.length, 2);
  assert.equal(result.nestedReceipts[0].recordedFailure, undefined, "a complete receipt states no failure");
  assert.deepEqual(result.nestedReceipts[1].recordedFailure, recordedFailure("metadata-parser-diagnostic"));
});

// Each edit departs from what the worker writes. Applied to a genuine classified container failure.
const FORGERIES = {
  "notice kind": r => { r.findings[0].kind = "observation"; },
  "notice method": r => { r.findings[0].method = "container/v2"; },
  "notice value": r => { r.findings[0].value = "The container structure is consistent with the original capture."; },
  "notice scope": r => { r.findings[0].scope.outcome = "refused"; },
  "notice identifier": r => { r.findings[0].id = "container-reported"; },
  "extra public observation": r => { r.findings.push({ id: "container-reported", kind: "observation", name: "container-reported", value: { format_name: "mov" }, unit: null, method: "container/v2", scope: {}, supportingEvidence: [], contradictingEvidence: [], limitations: [] }); },
  "execution outcome": r => { r.execution.outcome = "succeeded"; r.findings[0].scope.outcome = "succeeded"; },
  "service execution": r => { r.execution.service = { error: null }; },
  "unregistered reason": r => { r.execution.failure.code = "authenticity-confirmed"; },
  "reason class": r => { r.execution.failure.class = "native-refusal"; },
  "reason sentence": r => { r.execution.detail = r.findings[0].value = r.findings[0].limitations[0] = r.limitations[0] = LEAKY_STDERR; },
  "receipt limitations": r => { r.limitations.pop(); },
  "partial completion": r => { r.completion = "partial"; },
};

/** A second attempt of a genuine failure's own frozen experiment, sealed with the worker's notice and then edited. */
async function sealedFailure(base, edit) {
  const spec = base.run.experiment, now = new Date().toISOString();
  const attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: spec.caseId, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, "queued", "running");
  const { receiptSha256, ...material } = structuredClone(base.receipt), receipt = { ...material, id: attempt.id, attemptId: attempt.id, outputs: [], sealedAt: now, ...workerFailureNotice(attempt.id, material.execution.outcome, material.execution.detail) };
  edit(receipt);
  return store.sealForensicReceipt(receipt, undefined, { status: "failed", details: { fixture: "edited worker notice" } });
}

test("the exporter refuses every forged or altered worker notice and leaves the receipt unchanged", async () => {
  const base = await parserDiagnosticFailure("container");
  const control = await sealedFailure(base, () => {});
  assert.equal(verified(fileFor(await exportForensicReceipt(control.id, { includeOriginals: false }))).status, "verified", "the unedited control exports, so each refusal below is the edit's");
  for (const [name, edit] of Object.entries(FORGERIES)) {
    const forged = await sealedFailure(base, edit), before = canonicalForensicJson(forged);
    await assert.rejects(exportForensicReceipt(forged.id, { includeOriginals: false }), refused, name);
    assert.equal(canonicalForensicJson(store.getForensicReceipt(forged.id)), before);
  }
});

test("the offline verifier independently rejects forged notices and tampered archives of a genuine failed export", async () => {
  const { receipt, blobs } = await parserDiagnosticFailure("container"), exported = await exportForensicReceipt(receipt.id, { includeOriginals: true });
  const genuine = readTar(await readFile(fileFor(exported))), stderr = receipt.outputs.find(a => a.sha256 === sha(blobs["command-01.stderr"]));
  // Control: the resealing harness alone changes nothing the verifier objects to.
  assert.deepEqual(verified(await archive(reseal(genuine, { "receipt.json": () => {} }))).recordedFailure, recordedFailure("metadata-parser-diagnostic"));
  for (const [name, edit] of Object.entries(FORGERIES)) rejected(await archive(reseal(genuine, { "receipt.json": edit })), /^metadata context integrity: failed receipt supplies public observations$/, name);
  const tampered = [
    ["receipt seal", reseal(genuine, { "manifest.json": m => { m.receiptSha256 = "0".repeat(64); } }), /receipt seal mismatch/],
    ["receipt bytes without a new seal", genuine.map(m => m.name === "receipt.json" ? { ...m, bytes: Buffer.from(m.bytes.toString().replaceAll("A parser diagnostic", "A parser Diagnostic")) } : m), /artifact hash mismatch: receipt\.json/],
    ["artifact identity", reseal(genuine, { "artifacts.json": list => { list.find(e => e.artifact.id === stderr.id).artifact.sha256 = "f".repeat(64); } }), /artifact manifest binding mismatch/],
    ["substituted retained bytes", (() => { const out = genuine.map(m => m.name === `artifacts/${stderr.sha256}` ? { ...m, bytes: Buffer.alloc(m.bytes.length, 0x58) } : m), substituted = out.find(m => m.name === `artifacts/${stderr.sha256}`).bytes;
      return reseal(out, { "manifest.json": m => { Object.assign(m.files.find(f => f.path === `artifacts/${stderr.sha256}`), { sha256: sha(substituted) }); } }); })(), /artifact file binding mismatch/],
    ["derivation attempt", reseal(genuine, { "derivations.json": list => { list.find(d => d.output.id === stderr.id).attemptId = randomUUID(); } }), /output lineage mismatch/],
    ["unmanifested member", [...genuine, { name: "notes.txt", bytes: Buffer.from("added after export\n") }], /archive contains unmanifested files/],
  ];
  for (const [name, members, pattern] of tampered) rejected(await archive(members), pattern, name);
  const bytes = await readFile(fileFor(exported));
  rejected(await archive(bytes.subarray(0, bytes.length - 1024)), /USTAR member exceeds archive bounds|truncated USTAR header|invalid archive ending/, "truncated archive");
  // A wholly re-sealed substitute stating some other sentence is caught by the independently retained archive SHA-256.
  const substitute = await archive(reseal(genuine, { "receipt.json": r => { delete r.execution.failure; r.execution.detail = r.findings[0].value = r.findings[0].limitations[0] = r.limitations[0] = "Some other sentence."; } }));
  rejected(substitute, /archive hash differs from independently retained identity/, "re-sealed substitute", exported.sha256);
});

test("the application and the offline verifier return identical verdicts for every notice candidate", async () => {
  const classified = (await parserDiagnosticFailure("container")).receipt, generic = (await unwrittenOutputFailure("metadata", {}, "control.bin", QUICKTIME_BYTES)).receipt;
  const as = (r, outcome, detail = r.execution.detail) => ({ ...structuredClone(r), execution: { ...structuredClone(r.execution), outcome, detail }, ...workerFailureNotice(r.attemptId, outcome, detail) });
  const edited = (r, edit) => { const copy = structuredClone(r); edit(copy); return copy; };
  const candidates = [classified, generic, as(generic, "refused", "Forensic analysis is offered only on the DGX Spark; nothing was started."), as(generic, "cancelled", "Cancelled before service launch."),
    as(classified, "refused"), as(generic, "interrupted"), as(generic, "failed", " "), as(generic, "failed", "x".repeat(4097)), as(generic, "failed", "x".repeat(4096)),
    edited(generic, r => { r.execution.launch = []; }), edited(generic, r => { r.execution.qualification = {}; }), edited(generic, r => { r.id = randomUUID(); }),
    edited(classified, r => { r.execution.failure.extra = true; }), edited(generic, r => { r.findings = []; }),
    // The 4096 bound counts UTF-16 code units on both sides; supplementary characters are two units each.
    as(generic, "failed", "\u{1F600}".repeat(2048)), as(generic, "failed", "x".repeat(4094) + "\u{1F600}"), as(generic, "failed", "x".repeat(4095) + "\u{1F600}"), as(generic, "failed", "\u{1F600}".repeat(2048) + "x"),
    ...Object.values(FORGERIES).map(edit => edited(classified, edit))];
  const app = candidates.map(r => { const notice = workerFailureNoticeOf(r); return notice && [notice.outcome, notice.code]; });
  const offline = spawnSync("python3", ["-I", "-B", "-c", "import importlib.util,json,sys\ns=importlib.util.spec_from_file_location('v',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nprint(json.dumps({'verdicts':[m.worker_failure_notice(r) for r in json.load(sys.stdin)],'reasons':m.WORKER_FAILURE_REASONS}))", VERIFIER], { input: JSON.stringify(candidates), encoding: "utf8", timeout: 30000 });
  assert.equal(offline.status, 0, offline.stderr);
  const { verdicts, reasons } = JSON.parse(offline.stdout);
  assert.deepEqual(verdicts, app);
  assert.deepEqual(app.slice(0, 4), [["failed", "metadata-parser-diagnostic"], ["failed", null], ["refused", null], ["cancelled", null]], "genuine notices are recognized");
  assert.deepEqual(app.slice(14, 18).map(Boolean), [true, true, false, false], "4096 UTF-16 code units is the bound, counted alike for supplementary characters");
  assert.equal(app.filter(Boolean).length, 7, "only the four genuine notices and details within the bound are recognized");
  assert.deepEqual(reasons, Object.fromEntries(Object.entries(FORENSIC_FAILURE_REASONS).map(([code, known]) => [code, [known.class, known.reason]])), "the verifier's registry copy is identical");
});
