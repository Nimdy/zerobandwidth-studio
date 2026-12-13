/**
 * RIEMANN `age-mlkem768x25519/v1` WIRED END TO END (2026-12-02): the recipients route stores upstream age's hybrid
 * post-quantum recipients (riemann_pq_recipients, schema revision 2026120201), the capabilities route reports the
 * profile, admission refuses a mixed selection or a classical recovery identity before anything is created, and the
 * worker packs, encrypts, verifies and publishes a hybrid `.zre.age` whose receipt names the profile its own header
 * derives; restoring it through the route is byte-exact. Runs on the DGX Spark with the pinned age v1.3.2 provider.
 * Synthetic identities only, in the test sandbox's RIEMANN_IDENTITY_ROOT (tests/setup.mjs).
 *
 * The ZRE provider child is the faithful in-process stub of tests/spark/riemann-envelope-export.test.mjs; everything else is
 * real: store, ledger, storage, the age child, decoding. The classical profile's own end-to-end behaviour stays held
 * by tests/spark/riemann-envelope-export.test.mjs, unchanged.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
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
const identities = await import("@/lib/riemann/crypto/identities-server");
const { ageToolPin } = await import("@/lib/riemann/crypto/age-provider-server");
const { encodeBech32 } = await import("@/lib/riemann/crypto/recipients");
const { encodeZre } = await import("@/lib/riemann/container/index");
const runsRoute = await import("@/app/api/riemann/runs/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");
const recipientsRoute = await import("@/app/api/riemann/recipients/route");
const retireRoute = await import("@/app/api/riemann/recipients/[id]/retire/route");
const identitiesRoute = await import("@/app/api/riemann/identities/route");
const capabilitiesRoute = await import("@/app/api/riemann/capabilities/route");

const PQ = "age-mlkem768x25519/v1";
const CLASSICAL = "age-x25519/v1";
const BASE = "http://127.0.0.1:3000";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const params = (id) => ({ params: Promise.resolve({ id }) });
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const IDENTITY_ROOT = process.env.RIEMANN_IDENTITY_ROOT;
assert.ok(IDENTITY_ROOT && IDENTITY_ROOT.includes("zerobandwidth-test-"), "the identity registry is the test sandbox's");

function jsonRequest(pathname, body, headers = {}, method = "POST") {
  return new Request(`${BASE}${pathname}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
}
async function call(route, request, ctx) {
  const response = await route(request, ctx);
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}

// ── Identities and recipients ─────────────────────────────────────────────────────────────────────────────────

const P = await identities.createSyntheticIdentityForTests({ label: "pq recovery", postQuantum: true });
const Q = await identities.createSyntheticIdentityForTests({ label: "pq colleague", postQuantum: true });
const X = await identities.createSyntheticIdentityForTests({ label: "classical" });

async function addRecipient(label, recipient) {
  const r = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label, recipient }, { "idempotency-key": `recipient-${randomUUID()}` }));
  assert.equal(r.status, 201, r.text);
  return r.body.recipient;
}
const recipientP = await addRecipient("pq recovery", P.recipient);
const recipientQ = await addRecipient("pq colleague", Q.recipient);
const recipientX = await addRecipient("classical", X.recipient);

// ── Worker harness ────────────────────────────────────────────────────────────────────────────────────────────

async function publishInput(bytes) {
  const upload = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(upload, new Blob([bytes]).stream());
}
function context(workerName = "riemann-pq-envelope-test") {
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
async function execute(run) {
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job?.id, run.jobId, "the run's own job is claimed");
  await executor.runRiemannTaskJob(job, ctx, {
    reserve: () => ({ admitted: true, lease: { renew: () => true, release: () => {} } }),
    prepare: async () => prepared, sleep: async () => {}, pollMs: 1, startGraceMs: 0, alive: () => false, terminate: async () => "terminated",
    launch: async (input) => { await provide(input.attemptDir); return fakeIdentity(input); },
  });
  return store.getRun(run.runId);
}
const admit = (body) => call(runsRoute.POST, jsonRequest("/api/riemann/runs", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": `run-${randomUUID()}` }));
const packBody = (artifact, recipientIds, decryptionIdentityId, profileId = PQ) => ({
  operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 },
  envelope: { profileId, recipientIds }, decryptionIdentityId,
});
const restoreBody = (artifact, decryptionIdentityId) => ({ operation: "restore", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, decryptionIdentityId });
const counts = () => ({
  runs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_runs").get().n,
  jobs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n,
  artifacts: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts").get().n,
});
function stanzaTypes(bytes) {
  const text = bytes.subarray(0, 64 * 1024).toString("latin1");
  return text.slice(0, text.indexOf("\n--- ") + 1).split("\n").filter((l) => l.startsWith("-> ")).map((l) => l.slice(3).split(" ")[0]);
}

// ── Routes ────────────────────────────────────────────────────────────────────────────────────────────────────

test("the recipients route stores hybrid recipients beside classical ones, in one view and one ID space; retirement works the same", async () => {
  assert.equal(recipientP.recipient, P.recipient);
  assert.equal(recipientP.recipient.length, 1959);
  assert.deepEqual(Object.keys(recipientP).sort(), Object.keys(recipientX).sort(), "the same view for both kinds");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_pq_recipients WHERE id = ?").get(recipientP.recipientId).n, 1);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_recipients WHERE id = ?").get(recipientX.recipientId).n, 1);
  const list = await call(recipientsRoute.GET, new Request(`${BASE}/api/riemann/recipients`));
  const ids = list.body.items.map((r) => r.recipientId);
  for (const r of [recipientP, recipientQ, recipientX]) assert.ok(ids.includes(r.recipientId));
  // A bad checksum or a wrong length is refused with RECIPIENT_INVALID; nothing is created.
  const before = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_pq_recipients").get().n;
  const flipped = P.recipient.slice(0, -1) + (P.recipient.endsWith("q") ? "p" : "q");
  for (const [recipient, reason] of [[flipped, "bad_checksum"], [encodeBech32("age1pq", new Uint8Array(1215)), "wrong_length"]]) {
    const r = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "bad", recipient }, { "idempotency-key": `recipient-${randomUUID()}` }));
    assert.equal(r.status, 422, r.text);
    assert.equal(r.body.error.code, "RECIPIENT_INVALID");
    assert.equal(r.body.error.details.reason, reason);
    assert.ok(!r.text.includes(recipient), "never echoed");
  }
  const again = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", label: "twice", recipient: P.recipient.toUpperCase() }, { "idempotency-key": `recipient-${randomUUID()}` }));
  assert.equal(again.status, 422);
  assert.equal(again.body.error.details.reason, "recipient_already_registered");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_pq_recipients").get().n, before);
  // Retirement of a hybrid recipient (a throwaway encoding, never selected below).
  const throwaway = await addRecipient("throwaway", encodeBech32("age1pq", Uint8Array.from({ length: 1216 }, (_, i) => i & 0xff)));
  const retired = await call(retireRoute.POST, jsonRequest(`/api/riemann/recipients/${throwaway.recipientId}/retire`, { apiVersion: "riemann-api/v1", expectedRevision: 0 }), params(throwaway.recipientId));
  assert.equal(retired.status, 200, retired.text);
  assert.equal(retired.body.recipient.retired, true);
  assert.throws(() => cockpitDb().prepare("DELETE FROM riemann_pq_recipients WHERE id = ?").run(throwaway.recipientId), /retained/);
  assert.throws(() => cockpitDb().prepare("UPDATE riemann_pq_recipients SET label = 'x', revision = revision + 1 WHERE id = ?").run(throwaway.recipientId), /write-once/);
});

test("identities and capabilities: a hybrid identity lists with kind; the hybrid profile is reported available beside the classical one", async () => {
  const r = await call(identitiesRoute.GET, new Request(`${BASE}/api/riemann/identities`));
  const byId = Object.fromEntries(r.body.items.map((i) => [i.identityId, i]));
  assert.equal(byId[P.identityId].kind, "mlkem768x25519");
  assert.deepEqual(Object.keys(byId[X.identityId]).sort(), ["createdAt", "fingerprint", "identityId", "label", "recipient", "synthetic"], "a classical item keeps its keys");
  assert.ok(!r.text.includes("AGE-SECRET-KEY"));
  const caps = await call(capabilitiesRoute.GET, new Request(`${BASE}/api/riemann/capabilities`));
  assert.equal(caps.body.envelope.profileId, CLASSICAL, "the original field is unchanged");
  assert.equal(caps.body.envelope.available, true);
  const byProfile = Object.fromEntries(caps.body.envelope.profiles.map((p) => [p.profileId, p]));
  assert.deepEqual(Object.keys(byProfile), [CLASSICAL, PQ]);
  assert.equal(byProfile[PQ].available, true, caps.text);
  assert.equal(byProfile[PQ].reason, null);
  assert.equal(byProfile[PQ].versionReported, "v1.3.2");
});

test("admission refuses a mixed selection, a classical recovery identity and an unknown profile — creating nothing", async () => {
  const input = await publishInput(Buffer.from(`pq admission ${randomUUID()}`));
  const before = counts();
  for (const [body, status, code, reason] of [
    [packBody(input, [recipientP.recipientId, recipientX.recipientId], P.identityId), 422, "RECIPIENT_INVALID", "classical_recipient_in_post_quantum_profile"],
    [packBody(input, [recipientP.recipientId], X.identityId), 422, "RECIPIENT_INVALID", "classical_recovery_identity_in_post_quantum_profile"],
    [packBody(input, [recipientX.recipientId, recipientP.recipientId], X.identityId, CLASSICAL), 422, "RECIPIENT_INVALID", "post_quantum_recipient_in_classical_profile"],
    [packBody(input, [recipientQ.recipientId], P.identityId), 422, "RECIPIENT_INVALID", "recovery_recipient_missing"],
    [packBody(input, [recipientP.recipientId], P.identityId, "age-mlkem1024x448/v1"), 422, "SPEC_INVALID", "envelope_profile_unsupported"],
  ]) {
    const r = await admit(body);
    if (r.status === 202) { jobServer.cancelRiemannRun(r.body.run.runId, "refusal expected"); assert.fail(`${code}/${reason} was admitted`); }
    assert.equal(r.status, status, `${reason}: ${r.text}`);
    assert.equal(r.body.error.code, code);
    assert.equal(r.body.error.details.reason, reason);
  }
  assert.deepEqual(counts(), before, "no run, job or artifact from a refusal");
});

let exported = null;

test("a post-quantum export runs end to end: every stanza mlkem768x25519, and the receipt and run view name the profile its header derives", async () => {
  const bytes = Buffer.from(`post-quantum export ${randomUUID()} `.repeat(400));
  const input = await publishInput(bytes);
  const admitted = await admit(packBody(input, [recipientQ.recipientId, recipientP.recipientId], P.identityId));
  assert.equal(admitted.status, 202, admitted.text);
  const run = await execute(admitted.body.run);
  assert.equal(run.state, "completed", JSON.stringify(run.reason));
  const output = store.getArtifact(run.outputArtifactId);
  assert.equal(output.kind, "zre-age");
  const ciphertext = readFileSync(storage.resolveLocator(output.locator));
  assert.deepEqual(stanzaTypes(ciphertext), ["mlkem768x25519", "mlkem768x25519"]);
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.envelope.profileId, PQ);
  assert.deepEqual(receipt.envelope.provider, ageToolPin(PQ));
  assert.deepEqual(receipt.envelope.recipients.map((r) => r.recipientId).sort(), [recipientP.recipientId, recipientQ.recipientId].sort());
  assert.equal(receipt.evidence.envelopeAuthentication, "passed");
  assert.equal(receipt.evidence.bitExactRoundTrip, "passed");
  const spec = store.getSpec(run.specId).spec;
  assert.deepEqual(spec.envelope, { profileId: PQ, recipientIds: [recipientP.recipientId, recipientQ.recipientId].sort() });
  assert.ok(spec.providers.some((p) => p.providerId === "age/v1.3.2" && p.environmentSha256 === ageToolPin(PQ).environmentSha256));
  const view = await call(runRoute.GET, new Request(`${BASE}/api/riemann/runs/${run.id}`), params(run.id));
  assert.equal(view.body.run.envelopeProfileId, PQ);
  exported = { output, bytes, input };
});

test("restoring the post-quantum .zre.age through the route is byte-exact and recorded under the profile its header derives", async () => {
  assert.ok(exported, "depends on the export above");
  const admitted = await admit(restoreBody(exported.output, Q.identityId));
  assert.equal(admitted.status, 202, admitted.text);
  const run = await execute(admitted.body.run);
  assert.equal(run.state, "completed", JSON.stringify(run.reason));
  const restored = store.getArtifact(run.outputArtifactId);
  assert.equal(restored.kind, "restored-file");
  assert.ok(readFileSync(storage.resolveLocator(restored.locator)).equals(exported.bytes), "byte-exact");
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.envelope.profileId, PQ);
  assert.equal(receipt.evidence.bitExactRoundTrip, "passed");
  const view = await call(runRoute.GET, new Request(`${BASE}/api/riemann/runs/${run.id}`), params(run.id));
  assert.equal(view.body.run.envelopeProfileId, PQ);
  // A classical identity is not a recipient of it: AUTHENTICATION_FAILED, and the failure still names the header's profile.
  const wrong = await admit(restoreBody(exported.output, X.identityId));
  assert.equal(wrong.status, 202, wrong.text);
  const failed = await execute(wrong.body.run);
  assert.equal(failed.state, "failed");
  assert.equal(failed.reason.code, "AUTHENTICATION_FAILED");
  assert.equal(store.getReceipt(failed.receiptId).receipt.envelope.profileId, PQ);
  assert.equal(failed.outputArtifactId, null);
});

test("a classical export through the same routes still records age-x25519/v1 and the classical pin", async () => {
  const input = await publishInput(Buffer.from(`classical ${randomUUID()} `.repeat(100)));
  const admitted = await admit(packBody(input, [recipientX.recipientId], X.identityId, CLASSICAL));
  assert.equal(admitted.status, 202, admitted.text);
  const run = await execute(admitted.body.run);
  assert.equal(run.state, "completed", JSON.stringify(run.reason));
  const output = store.getArtifact(run.outputArtifactId);
  assert.deepEqual(stanzaTypes(readFileSync(storage.resolveLocator(output.locator))), ["X25519"]);
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.envelope.profileId, CLASSICAL);
  assert.deepEqual(receipt.envelope.provider, ageToolPin());
  assert.deepEqual(store.getSpec(run.specId).spec.envelope, { profileId: CLASSICAL, recipientIds: [recipientX.recipientId] });
});

// ── Only public keys are stored; a post-quantum pack is never downgraded ─────────────────────────────────────────

/** Every row of every table in the (isolated) database, as text. */
function databaseText() {
  const names = cockpitDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  return names.map((name) => JSON.stringify(cockpitDb().prepare(`SELECT * FROM "${name}"`).all(), (_, v) => (typeof v === "bigint" ? String(v) : v))).join("\n");
}

test("only PUBLIC recipient strings reach riemann_pq_recipients: a secret-key-shaped string is refused at the route and never reaches SQLite, the console or a run record", async (t) => {
  const secret = encodeBech32("age-secret-key-pq-", Uint8Array.from({ length: 32 }, (_, i) => 200 - i)).toUpperCase();
  const dataPart = secret.slice("AGE-SECRET-KEY-PQ-1".length).toLowerCase();
  const printed = [];
  for (const method of ["log", "info", "warn", "error", "debug"]) t.mock.method(console, method, (...args) => { printed.push(args.map(String).join(" ")); });
  const freshPublic = encodeBech32("age1pq", Uint8Array.from({ length: 1216 }, (_, i) => (i * 13 + 5) & 0xff));
  const before = { pq: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_pq_recipients").get().n, ...counts() };
  for (const [body, code, reason] of [
    [{ label: "pasted secret", recipient: secret }, "RECIPIENT_INVALID", "wrong_hrp"],
    [{ label: "pasted secret, lower case", recipient: secret.toLowerCase() }, "RECIPIENT_INVALID", "wrong_hrp"],
    [{ label: "pasted secret, padded", recipient: `  ${secret}\n` }, "RECIPIENT_INVALID", "wrong_hrp"],
    [{ label: secret, recipient: freshPublic }, "SPEC_INVALID", "label_secret_key"],
    [{ label: `key ${secret.slice(0, 60)}`, recipient: freshPublic }, "SPEC_INVALID", "label_secret_key"],
  ]) {
    const r = await call(recipientsRoute.POST, jsonRequest("/api/riemann/recipients", { apiVersion: "riemann-api/v1", ...body }, { "idempotency-key": `recipient-${randomUUID()}` }));
    assert.equal(r.status, 422, r.text);
    assert.equal(r.body.error.code, code);
    assert.equal(r.body.error.details.reason, reason);
    assert.ok(!r.text.toLowerCase().includes(dataPart) && !/AGE-SECRET-KEY/i.test(r.text), "never echoed");
  }
  assert.deepEqual({ pq: cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_pq_recipients").get().n, ...counts() }, before, "nothing was created");
  // The table itself refuses anything but a 1,959-character age1pq1 string, even written around the route.
  const at = new Date().toISOString();
  assert.throws(() => cockpitDb().prepare("INSERT INTO riemann_pq_recipients (id, recipient, fingerprint, label, retired_at, revision, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)")
    .run(randomUUID(), secret, sha(secret), "direct", at, at), /CHECK constraint failed/);
  // Every stored hybrid row is a valid PUBLIC recipient; no secret text anywhere in the database or on the console.
  for (const row of cockpitDb().prepare("SELECT recipient FROM riemann_pq_recipients").all()) {
    assert.match(row.recipient, /^age1pq1[02-9ac-hj-np-z]{1952}$/);
  }
  const text = databaseText();
  assert.ok(!/AGE-SECRET-KEY/i.test(text), "no secret-key text in any table, run record, receipt or event");
  assert.ok(!text.toLowerCase().includes(dataPart));
  assert.ok(!printed.some((line) => /AGE-SECRET-KEY/i.test(line) || line.toLowerCase().includes(dataPart)), "nothing printed it");
});

test("no code path encrypts a post-quantum pack to a classical recipient: every classical set or recovery is refused at admission, and a recipient that turns classical after admission is refused at the envelope step — never downgraded", async () => {
  const input = await publishInput(Buffer.from(`no downgrade ${randomUUID()} `.repeat(50)));
  const zreAgeBefore = cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'zre-age'").get().n;
  const before = counts();
  const refusals = new Set(["classical_recipient_in_post_quantum_profile", "classical_recovery_identity_in_post_quantum_profile"]);
  for (const [ids, recovery] of [
    [[recipientX.recipientId], X.identityId], // all classical, classical recovery
    [[recipientX.recipientId], P.identityId], // all classical, hybrid recovery
    [[recipientP.recipientId, recipientX.recipientId], P.identityId], // mixed
    [[recipientX.recipientId, recipientP.recipientId], X.identityId], // mixed, classical recovery
    [[recipientP.recipientId], X.identityId], // hybrid set, classical recovery
  ]) {
    const r = await admit(packBody(input, ids, recovery));
    if (r.status === 202) { jobServer.cancelRiemannRun(r.body.run.runId, "refusal expected"); assert.fail(`admitted: ${JSON.stringify(ids)} / ${recovery}`); }
    assert.equal(r.status, 422, r.text);
    assert.equal(r.body.error.code, "RECIPIENT_INVALID");
    assert.ok(refusals.has(r.body.error.details.reason), r.body.error.details.reason);
  }
  assert.deepEqual(counts(), before, "no run, job or artifact from a refusal");

  // A recipient that is classical by the time the executor reads it (the stored row replaced in this isolated test
  // database, triggers set aside for the swap): the envelope step refuses before age runs; nothing is published.
  const throwaway = await addRecipient("turns classical", encodeBech32("age1pq", Uint8Array.from({ length: 1216 }, (_, i) => (i * 29 + 11) & 0xff)));
  const admitted = await admit(packBody(input, [recipientP.recipientId, throwaway.recipientId], P.identityId));
  assert.equal(admitted.status, 202, admitted.text);
  const classical = encodeBech32("age", Uint8Array.from({ length: 32 }, (_, i) => (i * 3 + 77) & 0xff));
  const db = cockpitDb();
  const guards = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN ('riemann_pq_recipients_no_delete')").all();
  db.exec("DROP TRIGGER riemann_pq_recipients_no_delete");
  try {
    const at = new Date().toISOString();
    db.prepare("DELETE FROM riemann_pq_recipients WHERE id = ?").run(throwaway.recipientId);
    db.prepare("INSERT INTO riemann_recipients (id, recipient, fingerprint, label, retired_at, revision, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)")
      .run(throwaway.recipientId, classical, sha(classical), "turned classical", at, at);
  } finally {
    for (const g of guards) db.exec(g.sql);
  }
  const run = await execute(admitted.body.run);
  assert.equal(run.state, "failed");
  assert.equal(run.reason.code, "RECIPIENT_INVALID");
  assert.equal(run.reason.details.reason, "classical_recipient_in_post_quantum_profile");
  assert.equal(run.outputArtifactId, null);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_artifacts WHERE kind = 'zre-age'").get().n, zreAgeBefore, "no .zre.age of any kind was published");
  const receipt = store.getReceipt(run.receiptId).receipt;
  assert.equal(receipt.envelope.profileId, PQ, "the record names the profile that was refused, not a downgrade");
  assert.equal(receipt.evidence.envelopeAuthentication, "not_run");
});
