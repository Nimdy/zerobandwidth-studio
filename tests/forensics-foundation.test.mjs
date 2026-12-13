import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { cockpitDb, cockpitDbPath } from "@/lib/server/sqlite";
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import { parseFinding, parseExperimentSpec, parseForensicReceipt } from "@/lib/forensics/contracts";
import {
  createForensicCase, listForensicCases, getCaseDetail, acquireEvidence, recoverAcquisitions,
  getEvidence, listEvidence, readCaseAcquisitions, createExperimentSpec, createExperimentAttempt,
  transitionAttempt, getAttempt, getForensicReceipt, adoptDerivedArtifact, sealForensicReceipt,
  listCaseDerivations, listCaseAudit, recordForensicAdmission, findForensicAdmission,
} from "@/lib/forensics/store";
import {
  forensicRoots, verifyArtifact, readArtifactBytes, createAttemptScratch, openVerifiedArtifact,
  FORENSIC_MAX_UPLOAD_BYTES,
} from "@/lib/forensics/storage";
import { exportForensicReceipt, readExportBundle } from "@/lib/forensics/export";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const identity = { commit: "a".repeat(40), sourceManifestSha256: "b".repeat(64), runtime: process.version };
const analyzer = { id: "fixture-observer", version: "1", implementationSha256: "c".repeat(64), environmentSha256: "d".repeat(64) };
const body = (bytes) => new ReadableStream({ start(controller) { controller.enqueue(bytes.subarray(0, 2)); controller.enqueue(bytes.subarray(2)); controller.close(); } });
const request = (caseId, filename = "opaque.png") => ({ caseId, originalFilename: filename, declaredMime: "image/png", sourceMethod: "upload", buildSha: forensicHash(identity), buildIdentity: identity, hostQualification: { id: "isolated-cpu-test", status: "fixture" } });
async function source(bytes = Buffer.from(`opaque hostile bytes ${randomUUID()}`)) {
  const forensicCase = createForensicCase({ title: "Foundation fixture" });
  const evidence = await acquireEvidence(request(forensicCase.id), body(bytes));
  return { forensicCase, evidence, bytes };
}
async function experiment() {
  const result = await source(); const at = new Date().toISOString();
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: result.forensicCase.id, inputs: [{ evidenceId: result.evidence.id, artifact: result.evidence.original, role: "source", ordinal: 0 }], analyzer, parameters: { epsilon: 1e-7, integerExponent: 1e20, tiny: 1e-30, "𐀀": 1, "": 2 }, parametersSha256: "", resources: { ramBytes: 1024 ** 3, scratchBytes: 1024 ** 2, threads: 1, timeoutSeconds: 30, gpu: false }, createdAt: at };
  material.parametersSha256 = forensicHash(material.parameters);
  const spec = createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: spec.caseId, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: at, updatedAt: at, details: {} });
  transitionAttempt(attempt.id, "queued", "running", { launch: "fixture" });
  const scratch = await createAttemptScratch(attempt.id);
  const adoption = { caseId: spec.caseId, evidenceId: result.evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: [result.evidence.original], role: "analysis-report" };
  return { ...result, spec, attempt, scratch, adoption };
}
function receiptMaterial(e, outputs = []) {
  return { schema: "forensic-receipt/v1", id: e.attempt.id, caseId: e.spec.caseId, experimentId: e.spec.id, attemptId: e.attempt.id, specSha256: e.spec.specSha256, inputs: e.spec.inputs.map((i) => i.artifact), analyzer, environmentSha256: analyzer.environmentSha256, execution: { fixture: true, floatingPoint: 1e-7 }, outputs, findings: [{ id: "opaque-observation", kind: "observation", name: "Opaque bytes preserved", value: true, unit: null, method: "byte identity", scope: {}, supportingEvidence: [e.evidence.original.sha256], contradictingEvidence: [], limitations: ["Not a content authenticity conclusion."] }], limitations: ["CPU fixture."], completion: "complete", sealedAt: new Date().toISOString() };
}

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

test("forensic reads do not create database or evidence roots", () => {
  assert.equal(existsSync(cockpitDbPath()), false);
  assert.equal(existsSync(forensicRoots().root), false);
  assert.deepEqual(listForensicCases(), []);
  assert.equal(getCaseDetail(randomUUID()), null);
  assert.equal(existsSync(cockpitDbPath()), false);
  assert.equal(existsSync(forensicRoots().root), false);
});

test("canonical JSON rejects non-JSON values, cycles, infinities and negative zero", () => {
  assert.equal(canonicalForensicJson({ z: 1, a: [true, null] }), '{"a":[true,null],"z":1}');
  assert.equal(forensicHash({ a: 1, b: 2 }), forensicHash({ b: 2, a: 1 }));
  const cycle = {}; cycle.self = cycle;
  for (const value of [undefined, NaN, Infinity, -0, { missing: undefined }, cycle, new Date()]) assert.throws(() => canonicalForensicJson(value));
});

test("forensic writes require shared FULL WAL durability, including nested job transactions", () => {
  const db = cockpitDb(); assert.equal(db.prepare("PRAGMA synchronous").get().synchronous, 2);
  db.exec("BEGIN IMMEDIATE");
  try { createForensicCase({ title: "Nested durable writer" }); db.exec("COMMIT"); } catch (error) { db.exec("ROLLBACK"); throw error; }
  db.exec("PRAGMA synchronous = NORMAL");
  try { assert.throws(() => createForensicCase({ title: "Refuse weakened owner" }), /FULL durability/); }
  finally { db.exec("PRAGMA synchronous = FULL"); }
});

test("opaque acquisition preserves corrupt/spoofed media before any parser can accept it", async () => {
  const bytes = Buffer.from([0, 255, 0, 33, 10, 0]); const { forensicCase, evidence } = await source(bytes);
  assert.equal(evidence.original.sha256, digest(bytes)); assert.equal(evidence.original.byteLength, bytes.length);
  assert.deepEqual(await readArtifactBytes(evidence.original), bytes);
  const journal = readCaseAcquisitions(forensicCase.id)[0]; assert.equal(journal.state, "available");
  const states = JSON.parse(cockpitDb().prepare("SELECT progress_json FROM forensic_acquisitions WHERE id = ?").get(evidence.id).progress_json).history.map((entry) => entry.state);
  assert.deepEqual(states, ["receiving", "installed", "recorded", "available"]);
  assert.equal(listCaseAudit(forensicCase.id).filter((event) => event.kind === "evidence-acquired").length, 1);
});

test("same bytes retain distinct acquisition identities while storage deduplicates", async () => {
  const { forensicCase, evidence, bytes } = await source();
  const second = await acquireEvidence(request(forensicCase.id, "second.mov"), body(bytes));
  assert.notEqual(second.id, evidence.id); assert.equal(second.original.sha256, evidence.original.sha256);
  assert.equal(await verifyArtifact(second.original), await verifyArtifact(evidence.original));
  assert.equal((await fs.stat(await verifyArtifact(evidence.original))).nlink, 1);
  assert.equal(listEvidence(forensicCase.id).length, 2);
});

test("zero-byte evidence is preserved as evidence, not rejected by media assumptions", async () => {
  const { evidence } = await source(Buffer.alloc(0)); assert.equal(evidence.original.sha256, digest(Buffer.alloc(0))); assert.equal(evidence.original.byteLength, 0);
});

test("oversized upload has durable failed journal and never becomes analyzable", async () => {
  const forensicCase = createForensicCase({ title: "Bounded intake" });
  await assert.rejects(acquireEvidence(request(forensicCase.id), body(Buffer.from("too much")), { maximumBytes: 3 }), /exceeds/);
  assert.deepEqual(listEvidence(forensicCase.id), []); assert.equal(readCaseAcquisitions(forensicCase.id)[0].state, "failed");
  await assert.rejects(acquireEvidence(request(forensicCase.id), body(Buffer.alloc(0)), { maximumBytes: FORENSIC_MAX_UPLOAD_BYTES + 1 }), /qualified bounds/);
});

test("hostile upload read and cleanup cannot exceed admission's stream deadline", async () => {
  const forensicCase = createForensicCase({ title: "Hung upload" });
  const hostile = new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { return new Promise(() => {}); } });
  await assert.rejects(acquireEvidence(request(forensicCase.id), hostile, { timeoutMs: 25 }), /time limit/);
  assert.equal(readCaseAcquisitions(forensicCase.id)[0].state, "failed"); assert.equal(listEvidence(forensicCase.id).length, 0);
});

test("submitted path-like filenames stay metadata and cannot select the stored path", async () => {
  const forensicCase = createForensicCase({ title: "Filename is a claim" });
  const filename = "../../../../escape.png"; const evidence = await acquireEvidence(request(forensicCase.id, filename), body(Buffer.from(randomUUID())));
  assert.equal(evidence.originalFilename, filename);
  assert.equal(await verifyArtifact(evidence.original), path.join(forensicRoots().originals, evidence.original.sha256.slice(0, 2), evidence.original.sha256));
});

for (const phase of ["installed", "recorded"]) test(`recovery advances durable ${phase} acquisition without duplicate evidence`, async () => {
  const forensicCase = createForensicCase({ title: `Crash ${phase}` });
  await assert.rejects(acquireEvidence(request(forensicCase.id), body(Buffer.from(randomUUID())), { onPhase(current) { if (current === phase) throw new Error("simulated crash"); } }), /simulated crash/);
  const before = readCaseAcquisitions(forensicCase.id)[0]; assert.equal(before.state, phase); assert.equal(getEvidence(before.id), null);
  const recovered = await recoverAcquisitions(); assert.equal(recovered.find((row) => row.id === before.id).state, "available");
  assert.equal(listEvidence(forensicCase.id).length, 1); assert.equal(readCaseAcquisitions(forensicCase.id)[0].state, "available");
  await recoverAcquisitions(); assert.equal(listCaseAudit(forensicCase.id).filter((event) => event.kind === "evidence-acquired").length, 1);
});

test("crash after hardlink installation recovers only the exact two-name inode", async () => {
  const forensicCase = createForensicCase({ title: "Crash in install" });
  await assert.rejects(acquireEvidence(request(forensicCase.id), body(Buffer.from(randomUUID())), { onInstallBoundary() { throw new Error("linked crash"); } }), /linked crash/);
  const row = readCaseAcquisitions(forensicCase.id)[0]; assert.equal(row.state, "receiving"); assert.equal(row.complete, true);
  const target = path.join(forensicRoots().originals, row.identity.sha256.slice(0, 2), row.identity.sha256);
  assert.equal((await fs.stat(target)).nlink, 2);
  const result = await recoverAcquisitions(); assert.equal(result.find((entry) => entry.id === row.id).state, "available");
  assert.equal((await fs.stat(target)).nlink, 1); assert.ok(getEvidence(row.id));
});

test("active acquisition recovery refuses to interfere with receiving source", async () => {
  const forensicCase = createForensicCase({ title: "Concurrent receiver" }); let resume;
  const paused = new Promise((resolve) => { resume = resolve; }); let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const pending = acquireEvidence(request(forensicCase.id), body(Buffer.from(randomUUID())), { async onPhase(phase) { if (phase === "receiving") { entered(); await paused; } } });
  await started; const recovery = await recoverAcquisitions(); const id = readCaseAcquisitions(forensicCase.id)[0].id;
  assert.match(recovery.find((row) => row.id === id).error, /currently receiving/); resume(); await pending;
});

for (const boundary of ["receiving", "linked"]) test(`actual process exit at ${boundary} is recovered without trusting partial input`, async () => {
  const forensicCase = createForensicCase({ title: `Dead receiver ${boundary}` });
  const program = `
    import { acquireEvidence } from '@/lib/forensics/store';
    const request = JSON.parse(process.argv[1]);
    await acquireEvidence(request, new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3,4,5]));c.close();}}), {
      onPhase(phase){if(process.argv[2]==='receiving' && phase==='receiving')process.exit(23);},
      onInstallBoundary(){if(process.argv[2]==='linked')process.exit(24);}
    });
  `;
  const child = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--conditions", "react-server", "--import", "./tests/setup.mjs", "--input-type=module", "-e", program, JSON.stringify(request(forensicCase.id)), boundary], { encoding: "utf8", env: process.env });
  assert.equal(child.status, boundary === "receiving" ? 23 : 24, child.stderr);
  const before = readCaseAcquisitions(forensicCase.id)[0]; assert.equal(before.state, "receiving");
  const recovered = await recoverAcquisitions(); const result = recovered.find((entry) => entry.id === before.id);
  assert.equal(result.state, boundary === "receiving" ? "failed" : "available");
  assert.equal(listEvidence(forensicCase.id).length, boundary === "receiving" ? 0 : 1);
});

test("a hardlink installer crash with an extra hostile link is refused and stays unresolved", async () => {
  const forensicCase = createForensicCase({ title: "Conflicting installer links" });
  await assert.rejects(acquireEvidence(request(forensicCase.id), body(Buffer.from(randomUUID())), { onInstallBoundary() { throw new Error("crash"); } }), /crash/);
  const row = readCaseAcquisitions(forensicCase.id)[0]; const target = path.join(forensicRoots().originals, row.identity.sha256.slice(0, 2), row.identity.sha256);
  const extra = path.join(forensicRoots().scratch, randomUUID()); await fs.link(target, extra);
  const recovery = await recoverAcquisitions(); assert.equal(recovery.find((entry) => entry.id === row.id).state, "receiving"); assert.match(recovery.find((entry) => entry.id === row.id).error, /link count/); assert.equal(getEvidence(row.id), null);
  await fs.unlink(extra); await recoverAcquisitions(); assert.ok(getEvidence(row.id));
});

test("original hash reads reject post-acquisition mutation, symlink and extra hardlink", async () => {
  const a = await source(); const file = await verifyArtifact(a.evidence.original);
  await fs.chmod(file, 0o600); await fs.writeFile(file, Buffer.alloc(a.bytes.length, 90)); await assert.rejects(verifyArtifact(a.evidence.original), /identity/);
  const b = await source(); const fileB = await verifyArtifact(b.evidence.original); const extra = path.join(forensicRoots().scratch, "extra-link"); await fs.link(fileB, extra);
  await assert.rejects(verifyArtifact(b.evidence.original), /link count/); await fs.unlink(extra);
  const c = await source(); const fileC = await verifyArtifact(c.evidence.original); await fs.unlink(fileC); await fs.symlink(fileB, fileC);
  await assert.rejects(verifyArtifact(c.evidence.original), /symlink/);
});

test("runtime contracts enforce findings distinctions and spec hashes", async () => {
  const base = { id: "f", kind: "measurement", name: "Blur", value: 1, unit: "variance", method: "fixture", scope: {}, supportingEvidence: [], contradictingEvidence: [], limitations: [] };
  assert.equal(parseFinding(base).kind, "measurement"); assert.throws(() => parseFinding({ ...base, value: "probably" }), /finite scalar/); assert.throws(() => parseFinding({ ...base, unit: null }), /units/);
  assert.throws(() => parseFinding({ ...base, kind: "unknown", value: null }), /explicit reason/); assert.throws(() => parseFinding({ ...base, kind: "inference" }), /list/);
  const e = await experiment(); assert.throws(() => parseExperimentSpec({ ...e.spec, parameters: { changed: true } }), /parameter hash/);
});

test("adoption refuses unmanifested bytes and retries preserve artifact identity", async () => {
  const e = await experiment(); const bytes = Buffer.from('{"observed":true}'); await fs.writeFile(path.join(e.scratch.outputs, "report.json"), bytes);
  await assert.rejects(adoptDerivedArtifact({ ...e.adoption, expected: { sha256: "e".repeat(64), byteLength: bytes.length } }, "report.json"), /manifest/);
  assert.equal(listCaseDerivations(e.spec.caseId).length, 0);
  const expected = { sha256: digest(bytes), byteLength: bytes.length };
  const one = await adoptDerivedArtifact({ ...e.adoption, expected }, "report.json"); const two = await adoptDerivedArtifact({ ...e.adoption, expected }, "report.json");
  assert.deepEqual(one, two); assert.equal(listCaseDerivations(e.spec.caseId).length, 1);
  await fs.writeFile(path.join(e.scratch.outputs, "report.json"), "changed"); await assert.rejects(adoptDerivedArtifact(e.adoption, "report.json"), /conflicts/);
  await assert.rejects(adoptDerivedArtifact(e.adoption, "../escape"), /basename/);
});

test("receipt byte validation and terminal transition seal atomically; stale fence writes nothing", async () => {
  const e = await experiment(); const material = receiptMaterial(e);
  await assert.rejects(sealForensicReceipt({ ...material, specSha256: "f".repeat(64) }, undefined, { status: "succeeded", details: {} }), /authority/);
  assert.equal(getAttempt(e.attempt.id).status, "running"); assert.equal(getForensicReceipt(e.attempt.id), null);
  await assert.rejects(sealForensicReceipt(material, () => { throw new Error("stale lease"); }, { status: "succeeded", details: {} }), /stale lease/);
  assert.equal(getAttempt(e.attempt.id).status, "running");
  const receipt = await sealForensicReceipt(material, undefined, { status: "succeeded", details: {} }); assert.equal(getAttempt(e.attempt.id).status, "succeeded");
  assert.deepEqual(await sealForensicReceipt(material), receipt);
  await assert.rejects(sealForensicReceipt({ ...material, limitations: ["rewritten"] }), /different content/);
  assert.throws(() => parseForensicReceipt({ ...receipt, findings: [] }), /hash differs/);
});

test("append-only stores reject UPDATE DELETE and conflicting INSERT OR REPLACE", async () => {
  const e = await experiment(); const receipt = await sealForensicReceipt(receiptMaterial(e), undefined, { status: "succeeded", details: {} }); const db = cockpitDb();
  for (const table of ["forensic_cases", "forensic_evidence", "forensic_experiments", "forensic_receipts", "forensic_audit"]) {
    assert.throws(() => db.prepare(`UPDATE ${table} SET payload_json = payload_json WHERE case_id = ?`).run(e.spec.caseId), /immutable/);
    assert.throws(() => db.prepare(`DELETE FROM ${table} WHERE case_id = ?`).run(e.spec.caseId), /append-only/);
    const row = db.prepare(`SELECT * FROM ${table} WHERE case_id = ? LIMIT 1`).get(e.spec.caseId);
    assert.throws(() => db.prepare(`INSERT OR REPLACE INTO ${table}(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)`).run(row.id, row.case_id, row.created_at, row.payload_json, row.payload_sha256), /refused/);
  }
  const other = { ...receipt, id: randomUUID() }; const { receiptSha256: _old, ...otherMaterial } = other; other.receiptSha256 = forensicHash(otherMaterial);
  assert.throws(() => db.prepare("INSERT OR REPLACE INTO forensic_receipts(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)").run(other.id, other.caseId, other.sealedAt, canonicalForensicJson(other), forensicHash(other)), /replacement refused/);
});

test("immutable guard regression reaches the actual SQL mutation when the guard is deliberately removed", async () => {
  const forensicCase = createForensicCase({ title: "Guard mutation proof" }); const db = cockpitDb();
  const row = db.prepare("SELECT * FROM forensic_cases WHERE id = ?").get(forensicCase.id);
  const changed = { ...forensicCase, title: "A rewritten historical case" };
  const update = () => db.prepare("UPDATE forensic_cases SET payload_json = ?, payload_sha256 = ? WHERE id = ?").run(canonicalForensicJson(changed), forensicHash(changed), forensicCase.id);
  assert.throws(update, /immutable/);
  db.exec("SAVEPOINT forensic_guard_mutation");
  try {
    db.exec("DROP TRIGGER forensic_cases_no_update");
    assert.equal(update().changes, 1);
    assert.notEqual(db.prepare("SELECT payload_json FROM forensic_cases WHERE id = ?").get(forensicCase.id).payload_json, row.payload_json);
  } finally { db.exec("ROLLBACK TO SAVEPOINT forensic_guard_mutation"); db.exec("RELEASE SAVEPOINT forensic_guard_mutation"); }
  assert.throws(update, /immutable/);
  assert.equal(db.prepare("SELECT payload_json FROM forensic_cases WHERE id = ?").get(forensicCase.id).payload_json, row.payload_json);
});

test("receipt cannot omit an adopted output or borrow another attempt's artifact", async () => {
  const e = await experiment(); await fs.writeFile(path.join(e.scratch.outputs, "report.json"), "one");
  const output = await adoptDerivedArtifact(e.adoption, "report.json");
  await assert.rejects(sealForensicReceipt(receiptMaterial(e), undefined, { status: "succeeded", details: {} }), /lineage/);
  assert.equal(getAttempt(e.attempt.id).status, "running");
  const other = await experiment();
  await assert.rejects(sealForensicReceipt(receiptMaterial(other, [output]), undefined, { status: "succeeded", details: {} }), /lineage/);
  assert.equal(getAttempt(other.attempt.id).status, "running");
});

test("idempotency binding is immutable and not reused with changed body", async () => {
  const e = await experiment(); const row = { caseId: e.spec.caseId, key: "request-1", requestSha256: "e".repeat(64), experimentId: e.spec.id, attemptId: e.attempt.id, jobId: e.attempt.jobId };
  recordForensicAdmission(row); recordForensicAdmission(row); assert.deepEqual(findForensicAdmission(row.caseId, row.key), row);
  assert.throws(() => recordForensicAdmission({ ...row, requestSha256: "f".repeat(64) }), /already names/);
});

test("offline tar verifies exact canonical number/unicode bytes and optional originals; tampering fails", async () => {
  const e = await experiment(); const outputBytes = Buffer.from('{"method":"identity","scalar":0.0000001}'); await fs.writeFile(path.join(e.scratch.outputs, "report.json"), outputBytes);
  const output = await adoptDerivedArtifact(e.adoption, "report.json"); const receipt = await sealForensicReceipt(receiptMaterial(e, [output]), undefined, { status: "succeeded", details: {} });
  for (const includeOriginals of [false, true]) {
    const exported = await exportForensicReceipt(receipt.id, { includeOriginals }); const file = path.join(forensicRoots().exports, `${exported.id}.tar`);
    const checked = spawnSync("python3", ["scripts/verify-forensic-bundle.py", file, "--expected-sha256", exported.sha256], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr); const report = JSON.parse(checked.stdout); assert.equal(report.status, "verified"); assert.equal(report.originalsOmitted.length, includeOriginals ? 0 : 1);
    const download = await readExportBundle(exported.id); assert.equal(digest(Buffer.from(await new Response(download.stream).arrayBuffer())), exported.sha256);
    const wrongIdentity = spawnSync("python3", ["scripts/verify-forensic-bundle.py", file, "--expected-sha256", "0".repeat(64)], { encoding: "utf8" }); assert.equal(wrongIdentity.status, 1);
    const copy = path.join(forensicRoots().scratch, `${randomUUID()}.tar`); const bytes = await fs.readFile(file); const needle = bytes.indexOf(outputBytes); assert.ok(needle >= 0); bytes[needle] ^= 1; await fs.writeFile(copy, bytes);
    const tampered = spawnSync("python3", ["scripts/verify-forensic-bundle.py", copy], { encoding: "utf8" }); assert.equal(tampered.status, 1); assert.match(tampered.stderr, /hash mismatch/);
  }
});

test("offline verifier rejects rehashed but semantically inconsistent lineage and unbounded archive wrappers", async () => {
  const e = await experiment(); await fs.writeFile(path.join(e.scratch.outputs, "report.json"), "lineage fixture");
  const output = await adoptDerivedArtifact(e.adoption, "report.json"); const receipt = await sealForensicReceipt(receiptMaterial(e, [output]), undefined, { status: "succeeded", details: {} });
  const exported = await exportForensicReceipt(receipt.id, { includeOriginals: true }); const file = path.join(forensicRoots().exports, `${exported.id}.tar`);
  const mutations = [
    [(docs) => { docs["derivations.json"][0].caseId = randomUUID(); }, /authority/],
    [(docs) => { docs["derivations.json"][0].analyzer.version = "unrecorded"; }, /authority/],
    [(docs) => { docs["derivations.json"][0].parametersSha256 = "0".repeat(64); }, /authority/],
    [(docs) => { docs["acquisitions.json"][0].caseId = randomUUID(); }, /acquisition/],
    [(docs) => { const original = docs["artifacts.json"].find((entry) => entry.artifact.storage === "originals"); docs["artifacts.json"].push({ ...structuredClone(original), artifact: { ...original.artifact, id: randomUUID(), storage: "derived", role: "other" } }); }, /closed lineage/],
    [(docs) => { docs["artifacts.json"].find((entry) => entry.artifact.storage === "originals").file = null; }, /omitted/],
  ];
  for (const [mutate, expected] of mutations) {
    const changed = path.join(forensicRoots().scratch, `${randomUUID()}.tar`); await rewriteBundleMetadata(file, changed, mutate);
    const result = spawnSync("python3", ["scripts/verify-forensic-bundle.py", changed], { encoding: "utf8" }); assert.equal(result.status, 1, result.stdout); assert.match(result.stderr, expected);
  }
  const trailing = path.join(forensicRoots().scratch, `${randomUUID()}.tar`); await fs.copyFile(file, trailing); await fs.chmod(trailing, 0o600); await fs.appendFile(trailing, Buffer.alloc(512));
  const trailingResult = spawnSync("python3", ["scripts/verify-forensic-bundle.py", trailing], { encoding: "utf8" }); assert.equal(trailingResult.status, 1); assert.match(trailingResult.stderr, /ending|trailing/);
  const oversized = path.join(forensicRoots().scratch, `${randomUUID()}.tar`); await fs.writeFile(oversized, ""); await fs.truncate(oversized, 4 * 1024 ** 3 + 1);
  const oversizedResult = spawnSync("python3", ["scripts/verify-forensic-bundle.py", oversized], { encoding: "utf8" }); assert.equal(oversizedResult.status, 1); assert.match(oversizedResult.stderr, /bounded regular/);
});

test("verified artifact stream retains one descriptor and detects mutation during streaming", async () => {
  const e = await source(Buffer.alloc(600000, 71)); const file = await verifyArtifact(e.evidence.original);
  const opened = await openVerifiedArtifact(e.evidence.original); const reader = opened.stream.getReader(); const first = await reader.read(); assert.ok(first.value.length > 0);
  await fs.chmod(file, 0o600); await fs.writeFile(file, Buffer.alloc(600000, 72));
  await assert.rejects(async () => { while (!(await reader.read()).done) {} }, /changed/);
});
