/**
 * RIEMANN ENCRYPTED EXPORT, WIRED END TO END (P05): recipients and identities routes, admission of an encrypted pack
 * and of a .zre.age restore, the server-memory authorization, and the executor's encrypt-verify-publish and
 * decrypt-verify-publish paths on the shared worker. Runs on the DGX Spark with the pinned age v1.3.2 provider.
 * Synthetic identities only, in the test sandbox's RIEMANN_IDENTITY_ROOT (tests/setup.mjs).
 *
 * The ZRE provider child is the faithful in-process stub of tests/riemann-worker.test.mjs (reads job.json, writes
 * output.zre with the real encoder); everything else is real: store, ledger, storage, the age child, decoding.
 *
 * Held here:
 *  - recipients route validation: bad Bech32, SSH, plugin, a pasted secret key (never echoed), duplicate; idempotent
 *    replay; retirement by expected revision; the identities route is a nonsecret read;
 *  - admission refuses an envelope that excludes the recovery identity's recipient, a retired recipient, an unknown or
 *    missing identity — creating nothing;
 *  - the worker packs, encrypts, verifies and publishes a "zre-age" artifact with the receipt the design names; the
 *    compressed plaintext is gone; restoring it with the right identity publishes a byte-exact "restored-file";
 *  - a wrong identity → AUTHENTICATION_FAILED, nothing published, the attempt's staging empty;
 *  - a restart between admission and execution (the in-memory table cleared) → KEY_UNAVAILABLE, nothing published,
 *    for both pack and restore; a replay of the admission never renews the authorization;
 *  - an authorization revoked mid-run → KEY_UNAVAILABLE at the envelope step, the plain .zre is NOT published instead;
 *  - two exports of one input → different ciphertexts, identical inner containers;
 *  - corrupted .zre.age bytes on disk → admission SOURCE_CHANGED; corrupted after admission → the run's preflight
 *    revalidation refuses before any decryption;
 *  - the authorization handle, the key-file path and any secret key text appear in NO database row (every table),
 *    response, receipt, event, trace or attempt file.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

let wakes = 0;
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => { wakes += 1; } } });
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const executor = await import("@/lib/riemann/execution-server");
const authorization = await import("@/lib/riemann/run-authorization-server");
const identities = await import("@/lib/riemann/crypto/identities-server");
const { encodeBech32 } = await import("@/lib/riemann/crypto/recipients");
const { encodeZre } = await import("@/lib/riemann/container/index");
const runsRoute = await import("@/app/api/riemann/runs/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const eventsRoute = await import("@/app/api/riemann/runs/[id]/events/route");
const receiptRoute = await import("@/app/api/riemann/receipts/[id]/route");
const recipientsRoute = await import("@/app/api/riemann/recipients/route");
const retireRoute = await import("@/app/api/riemann/recipients/[id]/retire/route");
const identitiesRoute = await import("@/app/api/riemann/identities/route");
const capabilitiesRoute = await import("@/app/api/riemann/capabilities/route");

const BASE = "http://127.0.0.1:3000";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const IDENTITY_ROOT = process.env.RIEMANN_IDENTITY_ROOT;
assert.ok(IDENTITY_ROOT && IDENTITY_ROOT.includes("zerobandwidth-test-"), "the identity registry is the test sandbox's");

function jsonRequest(pathname, body, headers = {}, method = "POST") {
  return new Request(`${BASE}${pathname}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(route, request, ctx) {
  const response = await route(request, ctx);
  const text = await response.text();
  RESPONSES.push(text);
  return { status: response.status, text, body: JSON.parse(text) };
}

/** Every handle ever issued for a run here, and the secret locations, for the leak sweep. */
const HANDLES = new Set();
const RESPONSES = [];

// ── Identities and recipients ─────────────────────────────────────────────────────────────────────────────────

const A = await identities.createSyntheticIdentityForTests({ label: "recovery A" });
const B = await identities.createSyntheticIdentityForTests({ label: "other B" });
const KEY_PATHS = [A, B].map((id) => path.join(IDENTITY_ROOT, `${id.identityId}.key`));
const SECRET_TEXTS = KEY_PATHS.map((file) => readFileSync(file, "utf8").split("\n").find((line) => line.startsWith("AGE-SECRET-KEY-")));
assert.ok(SECRET_TEXTS.every(Boolean));

async function addRecipient(label, recipient) {
  const r = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label, recipient }, { "idempotency-key": `recipient-${randomUUID()}` }));
  assert.equal(r.status, 201, r.text);
  return r.body.recipient;
}
const recipientA = await addRecipient("recovery A", A.recipient);
const recipientB = await addRecipient("colleague B", B.recipient);

// ── Worker harness (tests/riemann-worker.test.mjs) ────────────────────────────────────────────────────────────

async function publishInput(bytes) {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}
function context(workerName = "riemann-envelope-test") {
  return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 60_000 };
}
async function provide(attemptDir) {
  const job = JSON.parse(await readFile(path.join(attemptDir, "job.json"), "utf8"));
  const source = await readFile(job.input.path);
  const parts = [];
  await encodeZre([source], { codec: job.codec.codec, level: job.codec.level ?? undefined, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(source.length), originalSha256: job.input.sha256 }, (b) => { parts.push(Buffer.from(b)); });
  const out = Buffer.concat(parts);
  await writeFile(path.join(attemptDir, job.output), out, { flag: "wx" });
  await writeFile(path.join(attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: job.launchToken, operation: job.operation, output: { name: job.output, byteLength: String(out.length) }, summary: { kind: "pack" }, elapsedNanoseconds: "1000", peakRssBytes: "4096" }));
}
function fakeIdentity(input) {
  return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
}
function deps(onLaunch = null) {
  const counters = { launches: 0 };
  return {
    counters,
    overrides: {
      reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
      prepare: async () => prepared, sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
      launch: async (input) => { counters.launches += 1; if (onLaunch) await onLaunch(input); await provide(input.attemptDir); return fakeIdentity(input); },
    },
  };
}
/** Claim exactly this run's job and execute it. */
async function execute(run, onLaunch = null) {
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the run's own job is claimed");
  const d = deps(onLaunch);
  await executor.runRiemannTaskJob(job, ctx, d.overrides);
  return { run: store.getRun(run.runId), launches: d.counters.launches };
}
function noteHandle(runId) {
  const held = authorization.runAuthorization(runId);
  if (held) HANDLES.add(held.handle);
  return held;
}
async function admit(body, key = `run-${randomUUID()}`) {
  const r = await call(runsRoute.POST, jsonRequest("/api/riemann/runs", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": key }));
  if (r.status === 202) noteHandle(r.body.run.runId);
  return r;
}
const packBody = (artifact, recipientIds, decryptionIdentityId = A.identityId) => ({
  operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 },
  envelope: { profileId: "age-x25519/v1", recipientIds }, decryptionIdentityId,
});
const restoreBody = (artifact, decryptionIdentityId) => ({ operation: "restore", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, decryptionIdentityId });
const counts = () => ({
  runs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n,
  jobs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n,
  artifacts: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n,
});
const artifactsOfKind = (kind) => cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = ?").get(kind).n;
const attemptFiles = (attemptId) => { const dir = storage.attemptDirectory(attemptId); return existsSync(dir) ? readdirSync(dir) : []; };

/** One encrypted export through the worker; returns the completed run, its receipt and the input. */
async function encryptedExport(bytes = Buffer.from(`envelope ${randomUUID()} `.repeat(300)), recipientIds = [recipientA.recipientId, recipientB.recipientId]) {
  const input = await publishInput(bytes);
  const admitted = await admit(packBody(input, recipientIds));
  assert.equal(admitted.status, 202, admitted.text);
  const { run, launches } = await execute(admitted.body.run);
  return { run, launches, input, bytes, receipt: run.receiptId ? store.getReceipt(run.receiptId).receipt : null };
}

// ── Routes ────────────────────────────────────────────────────────────────────────────────────────────────────

test("recipients route: validates natively, refuses SSH/plugin/secret/bad-checksum/duplicate without echoing, replays by key, retires by revision", async () => {
  const before = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_recipients").get().n;
  const flipped = `${B.recipient.slice(0, -1)}${B.recipient.endsWith("q") ? "p" : "q"}`;
  const plugin = encodeBech32("age1yubikey", new Uint8Array(33).fill(7));
  const cases = [
    [flipped, "bad_checksum"],
    ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl user@host", "ssh_recipient_unsupported"],
    [plugin, "plugin_or_hybrid_recipient_unsupported"],
    [SECRET_TEXTS[1], "wrong_hrp"],
    [A.recipient, "recipient_already_registered"],
    ["age1notarecipient", "bad_character"],
  ];
  for (const [recipient, reason] of cases) {
    const r = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "probe", recipient }, { "idempotency-key": `recipient-${randomUUID()}` }));
    assert.equal(r.status, 422, r.text);
    assert.equal(r.body.error.code, "RECIPIENT_INVALID");
    assert.equal(r.body.error.details.reason, reason);
    assert.ok(!r.text.includes(recipient), "the refused input is never echoed");
  }
  assert.ok(!RESPONSES.join("\n").includes("AGE-SECRET-KEY-"), "a pasted secret key never comes back");
  for (const [body, code] of [[{ label: "", recipient: A.recipient }, "SPEC_INVALID"], [{ label: "x", recipient: A.recipient, private: "no" }, "UNKNOWN_FIELD"]]) {
    const r = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": `recipient-${randomUUID()}` }));
    assert.equal(r.body.error.code, code);
  }
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_recipients").get().n, before, "no refused request created a record");

  // Idempotent registration, and a different request under that key is a conflict.
  const fresh = await identities.createSyntheticIdentityForTests({ label: "retire me" });
  const key = `recipient-${randomUUID()}`;
  const first = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "D", recipient: fresh.recipient }, { "idempotency-key": key }));
  const again = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "D", recipient: fresh.recipient }, { "idempotency-key": key }));
  assert.equal(first.status, 201);
  assert.equal(again.body.recipient.recipientId, first.body.recipient.recipientId);
  assert.deepEqual(Object.keys(first.body.recipient).sort(), ["createdAt", "fingerprint", "label", "recipient", "recipientId", "retired", "retiredAt", "revision", "shortFingerprint"]);
  assert.equal(first.body.recipient.fingerprint, fresh.fingerprint, "the same fingerprint the identity owner derives");
  const conflict = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "D2", recipient: fresh.recipient }, { "idempotency-key": key }));
  assert.equal(conflict.status, 409);

  const id = first.body.recipient.recipientId;
  const stale = await call(retireRoute.POST, jsonRequest(`/api/riemann/recipients/${id}/retire`, { apiVersion: "riemann-api/v1", expectedRevision: 5 }), params(id));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "STALE_REVISION");
  const retired = await call(retireRoute.POST, jsonRequest(`/api/riemann/recipients/${id}/retire`, { apiVersion: "riemann-api/v1", expectedRevision: 0 }), params(id));
  assert.equal(retired.status, 200, retired.text);
  assert.equal(retired.body.recipient.retired, true);
  assert.equal(retired.body.recipient.revision, 1);
  const listed = await call(recipientsRoute.GET, new Request(`${BASE}/api/riemann/recipients`));
  assert.ok(listed.body.items.some((r) => r.recipientId === id && r.retired), "a retired recipient stays listed for old receipts");
  assert.throws(() => cockpitDb().prepare("DELETE FROM riemann_recipients WHERE id = ?").run(id), /retained/);
  assert.throws(() => cockpitDb().prepare("UPDATE riemann_recipients SET recipient = recipient, revision = revision + 1, retired_at = retired_at WHERE id = ?").run(id), /write-once/);

  // A retired recipient is refused for a new encrypted export.
  const input = await publishInput(Buffer.from(`retired ${randomUUID()}`));
  const beforeRuns = counts();
  const refused = await admit(packBody(input, [recipientA.recipientId, id]));
  assert.equal(refused.status, 422, refused.text);
  assert.equal(refused.body.error.code, "RECIPIENT_INVALID");
  assert.equal(refused.body.error.details.reason, "recipient_retired");
  assert.deepEqual(counts(), beforeRuns);
});

test("the identities route is a nonsecret read, and capabilities report the verified provider and identity count", async () => {
  const r = await call(identitiesRoute.GET, new Request(`${BASE}/api/riemann/identities`));
  assert.equal(r.status, 200);
  const items = r.body.items;
  assert.ok(items.length >= 2);
  for (const item of items) assert.deepEqual(Object.keys(item).sort(), ["createdAt", "fingerprint", "identityId", "label", "recipient", "synthetic"]);
  assert.ok(items.some((i) => i.identityId === A.identityId && i.recipient === A.recipient && i.synthetic === true));
  assert.ok(!r.text.includes("AGE-SECRET-KEY-") && !r.text.includes(IDENTITY_ROOT), "no key text and no registry path");
  for (const method of ["POST", "PUT", "DELETE"]) assert.equal(typeof identitiesRoute[method], "undefined", `no ${method} on the identities route`);

  const caps = await call(capabilitiesRoute.GET, new Request(`${BASE}/api/riemann/capabilities`));
  assert.equal(caps.body.envelope.available, true, `the pinned age provider verifies on this host: ${caps.text}`);
  assert.equal(caps.body.envelope.profileId, "age-x25519/v1");
  assert.equal(caps.body.envelope.reason, null);
  assert.match(caps.body.envelope.executableSha256, /^[0-9a-f]{64}$/);
  assert.equal(caps.body.envelope.version, "v1.3.2");
  assert.equal(caps.body.identities.count, items.length);
  assert.equal(caps.body.identities.hasRecoveryIdentity, true);
});

// ── Admission ─────────────────────────────────────────────────────────────────────────────────────────────────

test("admission refuses an envelope without the recovery identity's recipient, an unknown or missing identity, and bad selections — creating nothing", async () => {
  const input = await publishInput(Buffer.from(`admission ${randomUUID()}`));
  const before = counts();
  const cases = [
    [packBody(input, [recipientB.recipientId]), 422, "RECIPIENT_INVALID", "recovery_recipient_missing"],
    [packBody(input, [recipientA.recipientId], B.identityId), 422, "RECIPIENT_INVALID", "recovery_recipient_missing"],
    [packBody(input, [recipientA.recipientId], randomUUID()), 422, "KEY_UNAVAILABLE", "identity_unknown"],
    [{ ...packBody(input, [recipientA.recipientId]), decryptionIdentityId: undefined }, 422, "SPEC_INVALID", "recovery_identity_required"],
    [packBody(input, []), 422, "RECIPIENT_INVALID", "no_recipients"],
    [packBody(input, [recipientA.recipientId, recipientA.recipientId]), 422, "RECIPIENT_INVALID", "duplicate_recipient"],
    [packBody(input, [recipientA.recipientId, randomUUID()]), 422, "RECIPIENT_INVALID", "recipient_unknown"],
    [{ ...packBody(input, [recipientA.recipientId]), envelope: { profileId: "age-scrypt/v1", recipientIds: [recipientA.recipientId] } }, 422, "SPEC_INVALID", "envelope_profile_unsupported"],
    [{ ...packBody(input, [recipientA.recipientId]), envelope: { profileId: "age-x25519/v1", recipientIds: [recipientA.recipientId], recipients: [A.recipient] } }, 400, "UNKNOWN_FIELD", null],
    [{ ...packBody(input, [recipientA.recipientId]), envelope: undefined }, 422, "SPEC_INVALID", "identity_without_envelope"],
    [{ operation: "verify", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, decryptionIdentityId: A.identityId }, 422, "SPEC_INVALID", "identity_not_used"],
  ];
  const leaked = [];
  for (const [body, status, code, reason] of cases) {
    const r = await admit(body);
    // An admission that should have been refused is cancelled at once, so the failure stays in this test.
    if (r.status === 202) { leaked.push(`${code}/${reason}`); jobServer.cancelRiemannRun(r.body.run.runId, "refusal expected"); continue; }
    assert.equal(r.status, status, `${code}/${reason}: ${r.text}`);
    assert.equal(r.body.error.code, code);
    if (reason) assert.equal(r.body.error.details.reason, reason);
    assert.equal(r.body.run, undefined);
  }
  assert.deepEqual(leaked, [], "every one of these is refused at admission");
  assert.deepEqual(counts(), before, "no run, job or artifact from a refusal");
});

// ── Execution ─────────────────────────────────────────────────────────────────────────────────────────────────

let exported = null;

test("an encrypted export runs end to end: pack, encrypt, decrypt-and-verify, then a published .zre.age with its receipt", async () => {
  const zreBefore = artifactsOfKind("zre");
  exported = await encryptedExport();
  const { run, receipt, input, launches } = exported;
  assert.equal(launches, 1, "one ZRE provider launch; the envelope runs in the worker");
  assert.equal(run.state, "completed", JSON.stringify(run.reason));
  const output = store.getArtifact(run.outputArtifactId);
  assert.equal(output.kind, "zre-age");
  assert.deepEqual(output.parents, [input.artifactId]);
  assert.equal(artifactsOfKind("zre"), zreBefore, "the inner .zre is never published");
  assert.ok(!attemptFiles(run.attemptId).some((name) => name.endsWith(".zre") || name.endsWith(".zre.age")), "no compressed plaintext or staged ciphertext is left in the attempt directory");
  const bytes = readFileSync(storage.resolveLocator(output.locator));
  assert.equal(bytes.subarray(0, 22).toString("latin1"), "age-encryption.org/v1\n");
  assert.equal(sha(bytes), output.sha256);

  assert.deepEqual(receipt.evidence, { integrity: "passed", envelopeAuthentication: "passed", authorSignature: "not_applicable", bitExactRoundTrip: "passed", externalProof: "not_applicable", localProof: "not_applicable" });
  assert.equal(receipt.output.kind, "zre-age");
  assert.equal(receipt.output.sha256, output.sha256);
  const e = receipt.envelope;
  assert.equal(e.profileId, "age-x25519/v1");
  assert.equal(e.decryptionIdentityId, A.identityId);
  assert.equal(e.ciphertextSha256, output.sha256);
  assert.equal(e.ciphertextBytes, output.byteLength);
  assert.match(e.innerSha256, /^[0-9a-f]{64}$/);
  assert.notEqual(e.innerSha256, e.ciphertextSha256);
  assert.notEqual(e.innerSha256, input.sha256, "source, inner and ciphertext are three identities");
  assert.deepEqual(e.recipients.map((r) => r.fingerprint).sort(), [A.fingerprint, B.fingerprint].sort());
  assert.deepEqual(e.recipients.map((r) => r.recipientId).sort(), [recipientA.recipientId, recipientB.recipientId].sort());
  assert.equal(e.provider.providerId, "age/v1.3.2");
  assert.match(e.provider.executableSha256, /^[0-9a-f]{64}$/);
  assert.equal(receipt.measurements.ciphertextBytes, output.byteLength);
  assert.equal(receipt.measurements.innerBytes, e.innerBytes);
  const spec = store.getSpec(run.specId).spec;
  assert.deepEqual(spec.envelope, { profileId: "age-x25519/v1", recipientIds: [recipientA.recipientId, recipientB.recipientId].sort() });
  assert.equal(spec.decryptionIdentityId, A.identityId);
  assert.ok(spec.providers.some((p) => p.providerId === "age/v1.3.2"));
  assert.equal(authorization.runAuthorization(run.id), null, "the authorization is released after its one step");

  const view = await call(runRoute.GET, new Request(`${BASE}/api/riemann/runs/${run.id}`), params(run.id));
  assert.equal(view.body.run.output.kind, "zre-age");
  assert.equal(view.body.run.evidence.envelopeAuthentication, "passed");
});

test("restoring the .zre.age with its identity publishes a byte-exact restored file, in the worker, with three separate evidence dimensions", async () => {
  assert.ok(exported, "depends on the export above");
  const output = store.getArtifact(exported.run.outputArtifactId);
  const admitted = await admit(restoreBody(output, A.identityId));
  assert.equal(admitted.status, 202, admitted.text);
  assert.ok(authorization.runAuthorization(admitted.body.run.runId), "held in server memory for the executor");
  assert.ok(!admitted.text.includes(authorization.runAuthorization(admitted.body.run.runId).handle), "never in the response");
  const { run, launches } = await execute(admitted.body.run);
  assert.equal(launches, 0, "no ZRE provider child: the age child and the decode run in the worker");
  assert.equal(run.state, "completed", JSON.stringify(run.reason));
  const restored = store.getArtifact(run.outputArtifactId);
  assert.equal(restored.kind, "restored-file");
  assert.deepEqual(restored.parents, [output.artifactId]);
  assert.equal(restored.sha256, sha(exported.bytes));
  assert.deepEqual(readFileSync(storage.resolveLocator(restored.locator)), exported.bytes, "byte-exact");
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.evidence.integrity, "passed");
  assert.equal(receipt.evidence.envelopeAuthentication, "passed");
  assert.equal(receipt.evidence.bitExactRoundTrip, "passed", "compared against the recorded original named by lineage");
  assert.equal(receipt.envelope.expectedOriginalSha256, exported.input.sha256);
  assert.equal(receipt.envelope.innerSha256, exported.receipt.envelope.innerSha256);
  assert.deepEqual(attemptFiles(run.attemptId), [], "nothing staged is left behind");
});

test("a wrong identity fails AUTHENTICATION_FAILED: nothing published, the staging directory empty", async () => {
  // B is a registered identity but not a recipient of an export made for A alone.
  const solo = await encryptedExport(Buffer.from(`solo ${randomUUID()} `.repeat(50)), [recipientA.recipientId]);
  assert.equal(solo.run.state, "completed");
  const output = store.getArtifact(solo.run.outputArtifactId);
  const restoredBefore = artifactsOfKind("restored-file");
  const admitted = await admit(restoreBody(output, B.identityId));
  assert.equal(admitted.status, 202, admitted.text);
  const { run } = await execute(admitted.body.run);
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "AUTHENTICATION_FAILED");
  assert.match(run.reason.message, /nothing was produced/);
  assert.equal(run.outputArtifactId, null);
  assert.equal(artifactsOfKind("restored-file"), restoredBefore);
  assert.deepEqual(attemptFiles(run.attemptId), [], "no authenticated prefix or partial file survives");
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.evidence.envelopeAuthentication, "failed");
  assert.equal(receipt.evidence.integrity, "not_run");
  assert.equal(receipt.output, null);
});

test("a restart between admission and execution fails KEY_UNAVAILABLE for pack and restore, publishes nothing, and a replay never renews the authorization", async () => {
  const input = await publishInput(Buffer.from(`restart ${randomUUID()} `.repeat(40)));
  const key = `run-${randomUUID()}`;
  const admitted = await admit(packBody(input, [recipientA.recipientId]), key);
  assert.equal(admitted.status, 202, admitted.text);
  assert.ok(authorization.forgetAllRunAuthorizationsForTests() >= 1, "the restart drops what this process held");
  const replay = await admit(packBody(input, [recipientA.recipientId]), key);
  assert.equal(replay.status, 202);
  assert.equal(replay.body.run.runId, admitted.body.run.runId, "the same admission");
  assert.equal(authorization.runAuthorization(admitted.body.run.runId), null, "a replay never issues a new authorization");
  const before = counts();
  const { run, launches } = await execute(admitted.body.run);
  assert.equal(launches, 0, "nothing is compressed without the authorization");
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "KEY_UNAVAILABLE");
  assert.match(run.reason.message, /Authorize again by submitting a new request/);
  assert.deepEqual(counts(), before, "nothing published");

  const output = store.getArtifact(exported.run.outputArtifactId);
  const restore = await admit(restoreBody(output, A.identityId));
  authorization.forgetAllRunAuthorizationsForTests();
  const restoredBefore = artifactsOfKind("restored-file");
  const failed = (await execute(restore.body.run)).run;
  assert.equal(failed.state, "failed");
  assert.equal(failed.reason.code, "KEY_UNAVAILABLE");
  assert.equal(artifactsOfKind("restored-file"), restoredBefore);
});

test("an authorization revoked mid-run fails KEY_UNAVAILABLE at the envelope step; the verified plain .zre is not published instead", async () => {
  const input = await publishInput(Buffer.from(`revoked ${randomUUID()} `.repeat(60)));
  const admitted = await admit(packBody(input, [recipientA.recipientId]));
  const runId = admitted.body.run.runId;
  const before = counts();
  const { run } = await execute(admitted.body.run, async () => {
    // The grant disappears while the provider compresses (what a restart of the identity owner does).
    identities.revokeIdentityHandle(authorization.runAuthorization(runId).handle);
  });
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "KEY_UNAVAILABLE");
  assert.equal(run.reason.stage, "encrypting");
  assert.equal(run.outputArtifactId, null);
  assert.deepEqual(counts(), before, "neither the .zre nor a .zre.age is published");
  assert.ok(!attemptFiles(run.attemptId).includes("output.zre"), "the compressed plaintext is deleted");
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.evidence.envelopeAuthentication, "not_run");
  assert.equal(authorization.runAuthorization(runId), null);
});

test("two exports of the same input give different ciphertexts around the identical inner container", async () => {
  const bytes = Buffer.from(`twice ${randomUUID()} `.repeat(120));
  const input = await publishInput(bytes);
  const first = await admit(packBody(input, [recipientA.recipientId]));
  const one = (await execute(first.body.run)).run;
  const second = await admit(packBody(input, [recipientA.recipientId]));
  assert.notEqual(second.body.run.runId, one.id, "a new run, not a resumed one");
  const two = (await execute(second.body.run)).run;
  const [r1, r2] = [one, two].map((r) => store.getReceipt(r.receiptId).receipt);
  assert.equal(r1.envelope.innerSha256, r2.envelope.innerSha256, "identical inner .zre");
  assert.notEqual(r1.envelope.ciphertextSha256, r2.envelope.ciphertextSha256, "fresh file key per export");
  assert.notEqual(one.outputArtifactId, two.outputArtifactId);
});

test("corrupted .zre.age bytes on disk: admission revalidation refuses SOURCE_CHANGED, and a run admitted before the damage refuses at preflight", async () => {
  const damaged = await encryptedExport(Buffer.from(`damage ${randomUUID()} `.repeat(70)), [recipientA.recipientId]);
  const output = store.getArtifact(damaged.run.outputArtifactId);
  const file = storage.resolveLocator(output.locator);
  const admittedFirst = await admit(restoreBody(output, A.identityId));
  assert.equal(admittedFirst.status, 202);
  const original = readFileSync(file);
  const corrupted = Buffer.from(original); corrupted[corrupted.length - 5] ^= 0x01;
  chmodSync(file, 0o600); writeFileSync(file, corrupted); chmodSync(file, 0o400);
  assert.equal(statSync(file).size, original.length, "same size: only the digest can tell");

  const before = counts();
  const refused = await admit(restoreBody(output, A.identityId));
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.error.code, "SOURCE_CHANGED");
  assert.deepEqual(counts(), before);

  const { run } = await execute(admittedFirst.body.run);
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "SOURCE_CHANGED");
  assert.equal(run.reason.stage, "preflight");
  assert.equal(store.getAttempt(run.attemptId).processState, "not-launched", "no decryption was attempted");
  assert.deepEqual(counts(), before, "nothing published");
});

test("the authorization handle, key paths and secret key text appear in no database row, response, receipt, event, trace or attempt file", async () => {
  assert.ok(HANDLES.size >= 6, `handles were issued and observed (${HANDLES.size})`);
  const db = cockpitDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  assert.ok(tables.includes("riemann_runs") && tables.includes("cockpit_jobs"));
  const haystacks = [];
  for (const table of tables) haystacks.push(`${table}:${JSON.stringify(db.prepare(`SELECT * FROM "${table}"`).all())}`);
  haystacks.push(...RESPONSES);
  const runIds = db.prepare("SELECT id FROM riemann_runs").all().map((r) => r.id);
  for (const id of runIds) {
    haystacks.push((await call(eventsRoute.GET, new Request(`${BASE}/x?after=0&limit=200`), params(id))).text);
    const run = store.getRun(id);
    if (run.receiptId) {
      haystacks.push((await call(receiptRoute.GET, new Request(`${BASE}/x`), params(run.receiptId))).text);
      haystacks.push((await call(receiptRoute.GET, new Request(`${BASE}/x?projection=public`), params(run.receiptId))).text);
    }
    const dir = storage.attemptDirectory(run.attemptId);
    if (existsSync(dir)) for (const name of readdirSync(dir)) haystacks.push(`${name}:${readFileSync(path.join(dir, name)).toString("latin1")}`);
  }
  const text = haystacks.join("\n");
  assert.ok(text.length > 10_000, "the sweep read real records");
  for (const handle of HANDLES) assert.ok(!text.includes(handle), "an authorization handle was persisted or returned");
  assert.ok(!text.includes("zrih1_"), "no authorization handle of any run");
  for (const file of KEY_PATHS) assert.ok(!text.includes(file), "a key-file path leaked");
  assert.ok(!text.includes(IDENTITY_ROOT), "the identity registry path leaked");
  assert.ok(!/AGE-SECRET-KEY-/i.test(text), "secret key text leaked");
  for (const secret of SECRET_TEXTS) assert.ok(!text.includes(secret.slice(15, 40)), "secret key material leaked");
  // The job payload is still exactly the id/hash set.
  for (const row of db.prepare("SELECT payload_json FROM cockpit_jobs WHERE kind = 'riemann-task'").all()) {
    assert.deepEqual(Object.keys(JSON.parse(row.payload_json)).sort(), ["attemptId", "runId", "specSha256", "version"]);
  }
  assert.ok(wakes >= 0);
});
