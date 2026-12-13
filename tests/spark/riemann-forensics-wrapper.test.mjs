/**
 * RIEMANN P12: WRAPPING A SEALED FORENSICS EXPORT (docs/riemann/research/P12-forensics-wrapper-2026-12-01.md).
 *
 * Real Forensics records (a sealed fixture receipt exported by the real `exportForensicReceipt`, isolated test data
 * from tests/setup.mjs), the real resolve route, real admission, the real executor and storage, the pinned age child
 * and the EXISTING offline verifier `scripts/verify-forensic-bundle.py`. Only the ZRE provider child is the in-process
 * stub of tests/riemann-worker.test.mjs (reads job.json, encodes or decodes with the real container code).
 *
 * Held here:
 *  - resolve: only a FINALIZED export (a row in forensic_exports) resolves; a missing ID and a written-but-unfinalized
 *    archive both refuse `not_finalized`; a digest the record does not name, bytes that no longer stream to it, a
 *    foreign owner, an unknown field (a path) refuse by name; one export resolves to one reference; nothing is copied;
 *  - pack of the reference: the provider reads a private attempt-owned snapshot (never the Forensics path), the
 *    snapshot is gone after the run, and the receipt carries the lineage (parent export id and archive SHA-256,
 *    wrapper/envelope identities, "storage/transport transformation, not a new forensic observation", privacy
 *    choices unchanged);
 *  - restore: three SEPARATE results — envelope authentication, byte-exact parent equality and the ORIGINAL verifier
 *    with its own limitation sentence verbatim — and an envelope success alone never makes the bundle valid;
 *  - P12-T07: a tampered .zre / .zre.age, a mismatched parent, source drift under the provider, an interrupted
 *    restore, a cancelled verification and an unavailable verifier each publish nothing, and the Forensics export
 *    file, its row, its receipt and its audit are byte-identical before and after (hash and inode stamp).
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const integration = await import("@/lib/riemann/integrations/forensics-server");
const identities = await import("@/lib/riemann/crypto/identities-server");
const { encodeZre, decodeZre } = await import("@/lib/riemann/container/index");
const resolveRoute = await import("@/app/api/riemann/inputs/resolve/route");
const runsRoute = await import("@/app/api/riemann/runs/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const recipientsRoute = await import("@/app/api/riemann/recipients/route");
const artifactRoute = await import("@/app/api/riemann/artifacts/[id]/route");
const fstore = await import("@/lib/forensics/store");
const { forensicRoots, createAttemptScratch } = await import("@/lib/forensics/storage");
const { forensicHash } = await import("@/lib/forensics/canonical");
const { exportForensicReceipt } = await import("@/lib/forensics/export");

const BASE = "http://127.0.0.1:3000";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const VERIFIER_LIMITS = "Integrity relative to this package, not acquisition authenticity, trusted time, or legal chain of custody.";

function jsonRequest(pathname, body, headers = {}) {
  return new Request(`${BASE}${pathname}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(route, request, ctx) {
  const response = await route(request, ctx);
  const text = await response.text();
  return { status: response.status, text, body: text ? JSON.parse(text) : null };
}

// ── Forensics fixtures (the real store and exporter; the receipt shape of tests/forensics-foundation.test.mjs) ──────

const fixtureIdentity = { commit: "a".repeat(40), sourceManifestSha256: "b".repeat(64), runtime: process.version };
const analyzer = { id: "fixture-observer", version: "1", implementationSha256: "c".repeat(64), environmentSha256: "d".repeat(64) };
const evidenceBody = (bytes) => new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });

/** One sealed receipt in a fresh case, exported by the real Forensics exporter. */
async function sealedExport({ includeOriginals = false } = {}) {
  const forensicCase = fstore.createForensicCase({ title: "P12 wrapper fixture" });
  const bytes = Buffer.from(`P12 evidence ${randomUUID()} `.repeat(40));
  const evidence = await fstore.acquireEvidence({ caseId: forensicCase.id, originalFilename: "opaque.png", declaredMime: "image/png", sourceMethod: "upload", buildSha: forensicHash(fixtureIdentity), buildIdentity: fixtureIdentity, hostQualification: { id: "isolated-cpu-test", status: "fixture" } }, evidenceBody(bytes));
  const at = new Date().toISOString();
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: forensicCase.id, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: "source", ordinal: 0 }], analyzer, parameters: { fixture: 1 }, parametersSha256: "", resources: { ramBytes: 1024 ** 3, scratchBytes: 1024 ** 2, threads: 1, timeoutSeconds: 30, gpu: false }, createdAt: at };
  material.parametersSha256 = forensicHash(material.parameters);
  const spec = fstore.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = fstore.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: spec.caseId, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: at, updatedAt: at, details: {} });
  fstore.transitionAttempt(attempt.id, "queued", "running", { launch: "fixture" });
  const scratch = await createAttemptScratch(attempt.id);
  await writeFile(path.join(scratch.outputs, "report.json"), `{"fixture":"${randomUUID()}"}`);
  const output = await fstore.adoptDerivedArtifact({ caseId: spec.caseId, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: [evidence.original], role: "analysis-report" }, "report.json");
  const receipt = await fstore.sealForensicReceipt({ schema: "forensic-receipt/v1", id: attempt.id, caseId: spec.caseId, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: spec.inputs.map((i) => i.artifact), analyzer, environmentSha256: analyzer.environmentSha256, execution: { fixture: true }, outputs: [output], findings: [{ id: "opaque-observation", kind: "observation", name: "Opaque bytes preserved", value: true, unit: null, method: "byte identity", scope: {}, supportingEvidence: [evidence.original.sha256], contradictingEvidence: [], limitations: ["Not a content authenticity conclusion."] }], limitations: ["CPU fixture."], completion: "complete", sealedAt: new Date().toISOString() }, undefined, { status: "succeeded", details: {} });
  const record = await exportForensicReceipt(receipt.id, { includeOriginals });
  return { record, receipt, caseId: forensicCase.id, file: path.join(forensicRoots().exports, `${record.id}.tar`) };
}

/**
 * A "finalized" export whose archive is NOT a valid bundle: a forensic_exports row (as the exporter writes it) over
 * bytes the original verifier must reject. It lets the envelope and the parent equality pass while the verifier fails.
 */
async function forgedExport(bytes = Buffer.from(`not a forensic bundle ${randomUUID()}\n`.repeat(30))) {
  const id = randomUUID();
  const file = path.join(forensicRoots().exports, `${id}.tar`);
  await mkdir(forensicRoots().exports, { recursive: true, mode: 0o700 });
  writeFileSync(file, bytes, { mode: 0o440 });
  const createdAt = new Date().toISOString();
  cockpitDb().prepare("INSERT INTO forensic_exports(id,case_id,receipt_id,created_at,archive_sha256,byte_length,include_originals) VALUES(?,?,?,?,?,?,?)").run(id, randomUUID(), randomUUID(), createdAt, sha(bytes), bytes.length, 0);
  return { record: { id, sha256: sha(bytes), byteLength: bytes.length }, file, bytes };
}

/** Everything Forensics holds for one export: archive bytes and inode stamp, its row, its receipt, its case audit. */
function forensicState(fixture) {
  const stat = lstatSync(fixture.file, { bigint: true });
  const db = cockpitDb();
  return JSON.stringify({
    bytes: sha(readFileSync(fixture.file)),
    stamp: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.nlink, stat.mode].map(String),
    row: db.prepare("SELECT * FROM forensic_exports WHERE id = ?").get(fixture.record.id),
    receipt: fixture.receipt ? db.prepare("SELECT * FROM forensic_receipts WHERE id = ?").get(fixture.receipt.id) : null,
    audit: fixture.caseId ? db.prepare("SELECT COUNT(*) AS n, MAX(rowid) AS last FROM forensic_audit WHERE case_id = ?").get(fixture.caseId) : null,
  });
}

// ── Riemann harness (tests/spark/riemann-envelope-export.test.mjs) ─────────────────────────────────────────────────────

const A = await identities.createSyntheticIdentityForTests({ label: "P12 recovery" });
const recipient = (await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "P12 recovery", recipient: A.recipient }, { "idempotency-key": `recipient-${randomUUID()}` }))).body.recipient;

async function resolve(body, key = `resolve-${randomUUID()}`) {
  return call(resolveRoute.POST, jsonRequest("/api/riemann/inputs/resolve", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": key }));
}
async function resolveExport(fixture) {
  const r = await resolve({ owner: "forensics", exportId: fixture.record.id, expectedSha256: fixture.record.sha256 });
  assert.equal(r.status, 200, r.text);
  return r.body.artifact;
}
async function admit(body) {
  return call(runsRoute.POST, jsonRequest("/api/riemann/runs", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": `run-${randomUUID()}` }));
}
const packBody = (artifact, encrypted = false) => ({
  operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 },
  ...(encrypted ? { envelope: { profileId: "age-x25519/v1", recipientIds: [recipient.recipientId] }, decryptionIdentityId: A.identityId } : {}),
});
const restoreBody = (artifact, identityId = null) => ({ operation: "restore", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, ...(identityId ? { decryptionIdentityId: identityId } : {}) });

const LAUNCHED = [];
/** The ZRE provider stub: pack encodes job.input.path; restore decodes it into job.output with the real decoder. */
async function provide(attemptDir) {
  const job = JSON.parse(await readFile(path.join(attemptDir, "job.json"), "utf8"));
  LAUNCHED.push(job);
  const source = await readFile(job.input.path);
  let out; let summary;
  if (job.operation === "pack") {
    const parts = [];
    try {
      await encodeZre([source], { codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: job.input.sha256 }, (b) => { parts.push(Buffer.from(b)); });
    } catch {
      // As the real provider reports an input that no longer matches its descriptor.
      await writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "failed", launchToken: job.launchToken, code: "SOURCE_CHANGED", reason: "source_digest" }));
      return;
    }
    out = Buffer.concat(parts); summary = { kind: "pack" };
  } else {
    const parts = [];
    const verification = await decodeZre((async function* () { yield new Uint8Array(source); })(), { sink: (chunk) => { parts.push(Buffer.from(chunk)); } });
    out = Buffer.concat(parts); summary = { kind: job.operation, originalSha256: verification.originalSha256, originalBytes: String(out.length) };
  }
  await writeFile(path.join(attemptDir, job.output), out, { flag: "wx" });
  await writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: job.launchToken, operation: job.operation, output: { name: job.output, byteLength: String(out.length) }, summary, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
}
const fakeIdentity = (input) => ({ pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null });
async function execute(run, { onLaunch = null, provider = provide, forensicVerifier = undefined } = {}) {
  const ctx = { workerName: "riemann-p12-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-p12-test"), leaseMs: 60_000, heartbeatMs: 60_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the run's own job is claimed");
  let launches = 0;
  await executor.runRiemannTaskJob(job, ctx, {
    reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
    prepare: async () => prepared, sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
    launch: async (input) => { launches += 1; if (onLaunch) await onLaunch(input); await provider(input.attemptDir); return fakeIdentity(input); },
    ...(forensicVerifier ? { forensicVerifier } : {}),
  });
  return { run: store.getRun(run.runId), launches };
}
const countOf = (kind) => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = ?").get(kind).n;
const attemptFiles = (attemptId) => { const dir = storage.attemptDirectory(attemptId); return existsSync(dir) ? readdirSync(dir) : []; };
const receiptOf = (run) => store.getReceipt(run.receiptId).receipt;

/** Pack a resolved reference through the worker; returns the completed run and its container artifact. */
async function packed(reference, encrypted = false) {
  const admitted = await admit(packBody(reference, encrypted));
  assert.equal(admitted.status, 202, admitted.text);
  const { run } = await execute(admitted.body.run);
  assert.equal(run.state, "completed", JSON.stringify(run.reason));
  return { run, container: store.getArtifact(run.outputArtifactId) };
}

// ── Resolve ──────────────────────────────────────────────────────────────────────────────────────────────────

const main = await sealedExport();

test("resolve: a finalized export becomes one immutable reference, verified through the Forensics owner, with nothing copied", async () => {
  const before = forensicState(main);
  const objectsBefore = existsSync(storage.riemannRoots().artifacts) ? readdirSync(storage.riemannRoots().artifacts, { recursive: true }).length : 0;
  const key = `resolve-${randomUUID()}`;
  const first = await resolve({ owner: "forensics", exportId: main.record.id, expectedSha256: main.record.sha256 }, key);
  assert.equal(first.status, 200, first.text);
  assert.deepEqual(Object.keys(first.body).sort(), ["apiVersion", "artifact", "registered", "requestId", "source"]);
  const artifact = first.body.artifact;
  assert.deepEqual(Object.keys(artifact).sort(), ["artifactId", "byteLength", "kind", "owner", "sha256"]);
  assert.equal(artifact.kind, "forensic-export");
  assert.equal(artifact.owner, "forensics");
  assert.equal(artifact.sha256, main.record.sha256);
  assert.equal(artifact.byteLength, String(main.record.byteLength));
  assert.equal(first.body.registered, true);
  assert.deepEqual(first.body.source, {
    owner: "forensics", exportId: main.record.id, caseId: main.record.caseId, receiptId: main.record.receiptId, archiveSha256: main.record.sha256,
    byteLength: String(main.record.byteLength), includeOriginals: false, exportCreatedAt: main.record.createdAt, finalized: true,
  });
  const record = store.getArtifact(artifact.artifactId);
  assert.equal(record.locator, `forensics-export:${main.record.id}`, "the locator names the owner's export ID, never a path");
  assert.ok(!first.text.includes(forensicRoots().root), "no host path in the response");
  const objectsAfter = existsSync(storage.riemannRoots().artifacts) ? readdirSync(storage.riemannRoots().artifacts, { recursive: true }).length : 0;
  assert.equal(objectsAfter, objectsBefore, "no Riemann object was written: the export was not copied");

  const replay = await resolve({ owner: "forensics", exportId: main.record.id, expectedSha256: main.record.sha256 }, key);
  assert.equal(replay.body.artifact.artifactId, artifact.artifactId);
  const again = await resolve({ owner: "forensics", exportId: main.record.id, expectedSha256: main.record.sha256 });
  assert.equal(again.body.artifact.artifactId, artifact.artifactId, "one export, one reference");
  assert.equal(again.body.registered, false);
  const conflict = await resolve({ owner: "forensics", exportId: (await sealedExport()).record.id, expectedSha256: main.record.sha256 }, key);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE locator = ?").get(`forensics-export:${main.record.id}`).n, 1);

  const listed = await (await import("@/app/api/riemann/artifacts/route")).GET(new Request(`${BASE}/api/riemann/artifacts?kind=forensic-export`));
  const items = (await listed.json()).items;
  const item = items.find((i) => i.artifactId === artifact.artifactId);
  assert.equal(item.provenance.exportId, main.record.id);
  assert.equal(item.provenance.copied, false);
  const download = await call(artifactRoute.GET, new Request(`${BASE}/api/riemann/artifacts/${artifact.artifactId}`), params(artifact.artifactId));
  assert.equal(download.status, 404, "a reference has no Riemann object to serve; the bytes stay with Forensics");
  assert.equal(forensicState(main), before, "the export file, its row, receipt and audit are unchanged");
});

test("resolve refuses by name: missing, written-but-unfinalized, a digest the record does not name, bytes that no longer verify, a foreign owner, a path field", async () => {
  const before = forensicState(main);
  const artifactsBefore = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n;
  // An export being written: its archive exists under its final name, its immutable row does not yet.
  const partialId = randomUUID();
  const partial = path.join(forensicRoots().exports, `${partialId}.tar`);
  writeFileSync(partial, readFileSync(main.file).subarray(0, 4096), { mode: 0o600 });
  const forged = await forgedExport();
  chmodSync(forged.file, 0o600); writeFileSync(forged.file, Buffer.concat([forged.bytes.subarray(1), Buffer.from("!")])); chmodSync(forged.file, 0o440);
  const cases = [
    [{ owner: "forensics", exportId: randomUUID(), expectedSha256: "e".repeat(64) }, 404, "NOT_FOUND", "not_finalized"],
    [{ owner: "forensics", exportId: partialId, expectedSha256: sha(readFileSync(partial)) }, 404, "NOT_FOUND", "not_finalized"],
    [{ owner: "forensics", exportId: main.record.id, expectedSha256: "f".repeat(64) }, 409, "SOURCE_CHANGED", "recorded_digest_mismatch"],
    [{ owner: "forensics", exportId: forged.record.id, expectedSha256: forged.record.sha256 }, 409, "SOURCE_CHANGED", "export_bytes_unverifiable"],
    [{ owner: "studio", exportId: main.record.id, expectedSha256: main.record.sha256 }, 422, "SPEC_INVALID", "field_not_for_owner"],
    [{ owner: "lab", exportId: main.record.id, expectedSha256: main.record.sha256 }, 422, "SPEC_INVALID", "owner_unsupported"],
    [{ owner: "forensics", exportId: "../exports/x.tar", expectedSha256: main.record.sha256 }, 400, "INVALID_ID", null],
    [{ owner: "forensics", exportId: main.record.id, expectedSha256: main.record.sha256, path: main.file }, 400, "UNKNOWN_FIELD", null],
  ];
  for (const [body, status, code, reason] of cases) {
    const r = await resolve(body);
    assert.equal(r.status, status, `${code}/${reason}: ${r.text}`);
    assert.equal(r.body.error.code, code);
    if (reason) assert.equal(r.body.error.details.reason, reason);
    assert.ok(!r.text.includes(forensicRoots().root), "no host path in a refusal");
  }
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n, artifactsBefore, "no refusal registered anything");
  assert.equal(forensicState(main), before);
});

// ── Pack and restore ─────────────────────────────────────────────────────────────────────────────────────────

test("pack of a reference reads a private snapshot through the owner, records lineage, and leaves no copy behind", async () => {
  const fixture = await sealedExport({ includeOriginals: true });
  const before = forensicState(fixture);
  const reference = await resolveExport(fixture);
  for (const operation of ["verify", "restore"]) {
    const r = await admit({ operation, input: { artifactId: reference.artifactId, expectedSha256: reference.sha256 } });
    assert.equal(r.status, 422, r.text);
    assert.equal(r.body.error.details.reason, "forensic_export_pack_only");
  }
  LAUNCHED.length = 0;
  const { run, container } = await packed(reference);
  assert.equal(LAUNCHED.length, 1);
  const job = LAUNCHED[0];
  assert.equal(path.dirname(job.input.path), storage.attemptDirectory(run.attemptId), "the provider reads the attempt's own snapshot");
  assert.ok(!job.input.path.startsWith(forensicRoots().root), "never the Forensics path");
  assert.equal(job.input.sha256, fixture.record.sha256);
  assert.ok(!attemptFiles(run.attemptId).includes(integration.FORENSIC_SNAPSHOT_NAME), "the snapshot is removed when the run settles");
  assert.equal(container.kind, "zre");
  assert.deepEqual(container.parents, [reference.artifactId]);

  const receipt = receiptOf(run);
  const w = receipt.forensicWrapper;
  assert.equal(w.schema, "riemann-forensic-wrapper/v1");
  assert.equal(w.transformation, "storage-transport");
  assert.match(w.statement, /not a new forensic observation/);
  assert.deepEqual(w.parent, { owner: "forensics", referenceArtifactId: reference.artifactId, exportId: fixture.record.id, archiveSha256: fixture.record.sha256, byteLength: String(fixture.record.byteLength), includeOriginals: true, finalized: true });
  assert.equal(w.wrapper.containerSha256, container.sha256);
  assert.equal(w.envelope, null);
  assert.deepEqual(w.privacy, { bytesWrapped: "exactly-the-sealed-archive", originalsAdded: false, runtimeRecordsAdded: false, reportSelectionsChanged: false, sourceIncludeOriginals: true });
  assert.equal(receipt.evidence.bitExactRoundTrip, "passed", "the .zre decodes to exactly the export's archive SHA-256");
  const view = await call(runRoute.GET, new Request(`${BASE}/api/riemann/runs/${run.id}`), params(run.id));
  assert.equal(view.body.run.forensicWrapper.parent.exportId, fixture.record.id);
  assert.equal(forensicState(fixture), before, "the export, its row, receipt and audit are byte-identical");
});

test("restore of a wrapped export: parent equality and the ORIGINAL verifier (its limits verbatim) before publication; plain and age", async () => {
  const before = forensicState(main);
  const reference = await resolveExport(main);
  for (const encrypted of [false, true]) {
    const { container } = await packed(reference, encrypted);
    assert.equal(container.kind, encrypted ? "zre-age" : "zre");
    const admitted = await admit(restoreBody(container, encrypted ? A.identityId : null));
    assert.equal(admitted.status, 202, admitted.text);
    const { run } = await execute(admitted.body.run);
    assert.equal(run.state, "completed", JSON.stringify(run.reason));
    const restored = store.getArtifact(run.outputArtifactId);
    assert.equal(restored.kind, "restored-file", "a NEW restored-file artifact");
    assert.equal(restored.sha256, main.record.sha256);
    assert.deepEqual(readFileSync(storage.resolveLocator(restored.locator)), readFileSync(main.file), "byte-exact to the sealed export");
    const f = receiptOf(run).forensicRestore;
    assert.equal(f.schema, "riemann-forensic-restore-verification/v1");
    assert.equal(f.envelopeAuthentication.state, encrypted ? "passed" : "not_applicable");
    assert.equal(f.parentHashEquality.state, "passed");
    assert.equal(f.parentHashEquality.observedSha256, main.record.sha256);
    assert.equal(f.originalVerifier.state, "passed");
    assert.equal(f.originalVerifier.outcome, "verified");
    assert.equal(f.originalVerifier.verifier.script, "scripts/verify-forensic-bundle.py");
    assert.equal(f.originalVerifier.verifier.sha256, sha(readFileSync("scripts/verify-forensic-bundle.py")));
    assert.equal(f.originalVerifier.limitations, VERIFIER_LIMITS, "the original verifier's own limitation, verbatim");
    assert.equal(f.originalVerifier.report.receiptSha256, main.receipt.receiptSha256);
    assert.equal(f.originalVerifier.report.originalsOmitted.length, 1, "the source's includeOriginals:false is unchanged");
    assert.equal(f.parent.forensicsRecord, "present-and-equal");
    assert.equal(f.bundleValid, true);
    assert.deepEqual(attemptFiles(run.attemptId).filter((name) => !["job.json", "result.json"].includes(name)), [], "no restored or staged bytes are left");
    const view = await call(runRoute.GET, new Request(`${BASE}/api/riemann/runs/${run.id}`), params(run.id));
    assert.equal(view.body.run.forensicRestore.bundleValid, true);
  }
  assert.equal(forensicState(main), before);
});

test("an envelope success alone never makes the bundle valid: the verifier rejects, nothing is published", async () => {
  const forged = await forgedExport();
  const before = forensicState(forged);
  const reference = await resolveExport(forged);
  const { container } = await packed(reference, true);
  const restoredBefore = countOf("restored-file");
  const admitted = await admit(restoreBody(container, A.identityId));
  assert.equal(admitted.status, 202, admitted.text);
  const { run } = await execute(admitted.body.run);
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "INTEGRITY_FAILED");
  assert.equal(run.reason.details.reason, "forensic_verifier_rejected");
  assert.equal(run.outputArtifactId, null);
  assert.equal(countOf("restored-file"), restoredBefore, "nothing adopted");
  const f = receiptOf(run).forensicRestore;
  assert.equal(f.envelopeAuthentication.state, "passed");
  assert.equal(f.parentHashEquality.state, "passed");
  assert.equal(f.originalVerifier.state, "failed");
  assert.equal(f.originalVerifier.outcome, "invalid");
  assert.equal(typeof f.originalVerifier.error, "string");
  assert.ok(!f.originalVerifier.error.includes(storage.riemannRoots().root), "no host path in the verifier's sentence");
  assert.equal(f.bundleValid, false);
  assert.deepEqual(attemptFiles(run.attemptId), [], "the restored bytes were removed from quarantine");
  assert.equal(forensicState(forged), before);
});

// ── P12-T07: tamper, mismatch, drift, interruption ─────────────────────────────────────────────────────────────

test("a tampered .zre or .zre.age refuses at admission and at preflight; the Forensics export is byte-identical", async () => {
  const fixture = await sealedExport();
  const before = forensicState(fixture);
  const reference = await resolveExport(fixture);
  for (const encrypted of [false, true]) {
    const { container } = await packed(reference, encrypted);
    const file = storage.resolveLocator(container.locator);
    const queued = await admit(restoreBody(container, encrypted ? A.identityId : null));
    assert.equal(queued.status, 202, queued.text);
    const bytes = readFileSync(file);
    const damaged = Buffer.from(bytes); damaged[damaged.length - 7] ^= 0x01;
    chmodSync(file, 0o600); writeFileSync(file, damaged); chmodSync(file, 0o400);
    const restoredBefore = countOf("restored-file");
    // Admitted before the damage: the preflight re-hash refuses before any decode or decryption.
    const { run } = await execute(queued.body.run);
    assert.equal(run.state, "failed");
    assert.equal(run.reason.code, "SOURCE_CHANGED");
    assert.equal(run.reason.stage, "preflight");
    // After the damage: a .zre.age is re-hashed at admission; a .zre's header still parses, so its run refuses at preflight.
    const later = await admit(restoreBody(container, encrypted ? A.identityId : null));
    if (encrypted) {
      assert.equal(later.status, 409, later.text);
      assert.equal(later.body.error.code, "SOURCE_CHANGED");
    } else if (later.status === 202) {
      const { run: second } = await execute(later.body.run);
      assert.equal(second.state, "failed");
      assert.equal(second.reason.code, "SOURCE_CHANGED");
    } else assert.ok([409, 422].includes(later.status), later.text);
    assert.equal(countOf("restored-file"), restoredBefore, "nothing adopted");
  }
  assert.equal(forensicState(fixture), before);
});

test("a container whose bytes differ from its recorded parent fails parent equality; nothing published", async () => {
  const fixture = await sealedExport();
  const before = forensicState(fixture);
  const reference = await resolveExport(fixture);
  // A .zre that claims the reference as its parent but carries other bytes (as a corrupted lineage record would).
  const other = Buffer.from(`not the export ${randomUUID()}`.repeat(20));
  const parts = [];
  await encodeZre([other], { codec: "raw", chunkTarget: 65536, originalBytes: BigInt(other.length), originalSha256: sha(other) }, (b) => { parts.push(Buffer.from(b)); });
  const zre = Buffer.concat(parts);
  const staged = path.join(storage.riemannRoots().root, `p12-mismatch-${randomUUID()}.part`);
  writeFileSync(staged, zre, { mode: 0o600 });
  const locator = await storage.publishContentAddressed(staged, { sha256: sha(zre), byteLength: BigInt(zre.length) });
  const container = store.insertArtifact({ sha256: sha(zre), byteLength: BigInt(zre.length), kind: "zre", locator, parents: [reference.artifactId] });
  const restoredBefore = countOf("restored-file");
  const admitted = await admit(restoreBody(container));
  assert.equal(admitted.status, 202, admitted.text);
  let verifierCalls = 0;
  const { run } = await execute(admitted.body.run, { forensicVerifier: async () => { verifierCalls += 1; return { state: "passed", report: { status: "verified" }, error: null, exitCode: 0 }; } });
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "INTEGRITY_FAILED");
  assert.equal(run.reason.details.reason, "parent_hash_mismatch");
  assert.equal(verifierCalls, 0, "the verifier never runs on bytes that are not the parent");
  const f = receiptOf(run).forensicRestore;
  assert.equal(f.parentHashEquality.state, "failed");
  assert.equal(f.originalVerifier.state, "not_run");
  assert.equal(f.bundleValid, false);
  assert.equal(countOf("restored-file"), restoredBefore);
  assert.ok(!attemptFiles(run.attemptId).includes("restored.bin"), "the mismatched bytes are not kept in quarantine");
  assert.equal(forensicState(fixture), before);
});

test("source drift under the provider fails SOURCE_CHANGED; the Forensics export file is never the provider's input", async () => {
  const fixture = await sealedExport();
  const before = forensicState(fixture);
  const reference = await resolveExport(fixture);
  const zreBefore = countOf("zre");
  const admitted = await admit(packBody(reference));
  assert.equal(admitted.status, 202, admitted.text);
  const { run } = await execute(admitted.body.run, {
    // Something rewrites the provider's input in place while it runs.
    onLaunch: async (input) => {
      const job = JSON.parse(await readFile(path.join(input.attemptDir, "job.json"), "utf8"));
      chmodSync(job.input.path, 0o600);
      const bytes = readFileSync(job.input.path); bytes[100] ^= 0x01;
      writeFileSync(job.input.path, bytes);
    },
  });
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "SOURCE_CHANGED");
  assert.equal(countOf("zre"), zreBefore, "nothing published");
  assert.ok(!attemptFiles(run.attemptId).includes(integration.FORENSIC_SNAPSHOT_NAME), "the snapshot is removed");
  assert.equal(forensicState(fixture), before, "the Forensics archive was never the bytes being rewritten");
});

test("P12-T08 interoperability: a wrapped export is recovered WITHOUT Studio by the independent Python reference decoder, and the original verifier accepts it", async () => {
  const { spawnSync } = await import("node:child_process");
  const os = await import("node:os");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const before = forensicState(main);
  const { container } = await packed(await resolveExport(main));
  const dir = mkdtempSync(path.join(os.tmpdir(), "p12-interop-"));
  try {
    const zre = path.join(dir, "wrapped.zre");
    writeFileSync(zre, readFileSync(storage.resolveLocator(container.locator)));
    const out = path.join(dir, "recovered.tar");
    const decoded = spawnSync("python3", ["-I", "-B", path.join(process.cwd(), "scripts/riemann/reference/zre_reference.py"), "decode", zre, out], { encoding: "utf8", timeout: 120_000 });
    assert.equal(decoded.status, 0, decoded.stdout + decoded.stderr);
    assert.ok(readFileSync(out).equals(readFileSync(main.file)), "the reference decoder reproduces the sealed export byte for byte");
    const verified = spawnSync("python3", ["-I", "-B", path.join(process.cwd(), integration.FORENSIC_VERIFIER_SCRIPT), out, "--expected-sha256", main.record.sha256], { encoding: "utf8", timeout: 600_000 });
    assert.equal(verified.status, 0, verified.stderr);
    const report = JSON.parse(verified.stdout);
    assert.equal(report.status, "verified");
    assert.equal(report.limits, VERIFIER_LIMITS, "the verifier's own limitation is unchanged by the wrapper");
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(forensicState(main), before);
});

test("an interrupted restore, a cancelled verification and an unavailable verifier each publish nothing", async () => {
  const fixture = await sealedExport();
  const before = forensicState(fixture);
  const reference = await resolveExport(fixture);
  const { container } = await packed(reference);
  const restoredBefore = countOf("restored-file");

  // The provider dies mid-restore: a partial restored file, no result.
  const interrupted = await admit(restoreBody(container));
  const cut = await execute(interrupted.body.run, {
    provider: async (dir) => { const job = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8")); await writeFile(path.join(dir, job.output), readFileSync(main.file).subarray(0, 1000)); },
  });
  assert.equal(cut.run.state, "failed");
  assert.equal(cut.run.reason.code, "INTERRUPTED");

  // Cancelled while the original verifier runs.
  const cancelled = await admit(restoreBody(container));
  const stopped = await execute(cancelled.body.run, {
    forensicVerifier: async (_file, _sha, signal) => {
      jobServer.cancelRiemannRun(cancelled.body.run.runId, "operator stop");
      for (let i = 0; i < 500 && !signal.aborted; i += 1) await new Promise((r) => setTimeout(r, 5));
      assert.ok(signal.aborted, "the stop reaches the verifier");
      return { state: "cancelled", report: null, error: "Cancelled while the original verifier ran.", exitCode: null };
    },
  });
  assert.equal(stopped.run.state, "cancelled");
  assert.equal(receiptOf(stopped.run).forensicRestore.bundleValid, false);

  // The verifier cannot run at all (python3 absent): the bundle is not published unverified.
  const unavailable = await admit(restoreBody(container));
  const missing = await execute(unavailable.body.run, { forensicVerifier: async () => ({ state: "unavailable", report: null, error: "python3 is not installed on this host.", exitCode: null }) });
  assert.equal(missing.run.state, "failed");
  assert.equal(missing.run.reason.code, "PROVIDER_UNAVAILABLE");
  assert.equal(receiptOf(missing.run).forensicRestore.originalVerifier.state, "unavailable");

  for (const run of [cut.run, stopped.run, missing.run]) {
    assert.equal(run.outputArtifactId, null);
    assert.ok(!attemptFiles(run.attemptId).includes("restored.bin"), "no partial or unverified restored bundle is kept in quarantine");
  }
  assert.equal(countOf("restored-file"), restoredBefore, "nothing adopted");
  assert.equal(forensicState(fixture), before);
});

test("admission revalidates the reference through the owner: an export whose bytes changed refuses before any run exists", async () => {
  const forged = await forgedExport();
  const reference = await resolveExport(forged);
  chmodSync(forged.file, 0o600); writeFileSync(forged.file, Buffer.concat([Buffer.from("X"), forged.bytes.subarray(1)])); chmodSync(forged.file, 0o440);
  const runsBefore = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n;
  const refused = await admit(packBody(reference));
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.error.code, "SOURCE_CHANGED");
  assert.equal(refused.body.error.details.reason, "export_bytes_unverifiable");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n, runsBefore);
  assert.equal(statSync(forged.file).size, forged.bytes.length);
});
