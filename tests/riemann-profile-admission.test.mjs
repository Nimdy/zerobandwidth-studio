// Operator admission of the export profile adaptive-pcm/v1 (docs/riemann/06 §5, docs/riemann/11 §9) and its use, end to
// end through the real routes, admission, shared worker and ZRE provider child (its own systemd user scope where a user
// manager answers, else the labelled test-only rlimit fallback). A real H-CMP-2 v1 qualification runs over synthetic
// pcm-wav fixtures first; nothing is admitted automatically, an admission without verified supported evidence is
// refused with a named reason, an admitted profile exports only an eligible PCM WAV (the default stays zstd), the
// export record names the profile and admission, the restore uses the profile decoder and must reproduce the recorded
// source, and retirement stops new exports while old artifacts still restore. Isolated database and storage
// (tests/setup.mjs). No GPU.
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
const profiles = await import("@/lib/system/hardware/profiles");
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
profiles.resetRuntimePolicyCache();
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; profiles.resetRuntimePolicyCache(); });

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const experiments = await import("@/lib/riemann/experiment-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const profileServer = await import("@/lib/riemann/profiles-server");
const adaptivePcm = await import("@/lib/riemann/profiles/adaptive-pcm");
const contracts = await import("@/lib/riemann/contracts");
const { decodeZre } = await import("@/lib/riemann/container/index");
const decisionsRoute = await import("@/app/api/riemann/decisions/route");
const profilesRoute = await import("@/app/api/riemann/profiles/route");
const { RECIPES } = await import("./riemann-adaptive-pcm-golden.mjs");

const V = "riemann-api/v1";
const BASE = "http://127.0.0.1:3000";
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });
const REFERENCE = fileURLToPath(new URL("../scripts/riemann/reference/zre_reference.py", import.meta.url));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const CAVEATS = ["encode-cost", "small-corpus", "flac-baseline", "not-general-codec"];
const PROFILE = "adaptive-pcm/v1";

before(async () => {
  if (!(await proc.riemannScopeAvailable())) process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit";
});

async function execute(run) {
  const ctx = { workerName: "riemann-profile-test", owner: randomUUID(), generation: jobs.bootWorkerGeneration("riemann-profile-test"), leaseMs: 60_000, heartbeatMs: 1_000 };
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId, "the admitted run is the claimed job");
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50 });
  return store.getRun(run.runId);
}

async function fixture(generatorId, length, seed) {
  return (await experiments.createFixture({ generatorId, seed, byteLength: String(length) }, `fx-${randomUUID()}`)).artifact;
}

async function upload(bytes) {
  const u = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(u, new Blob([bytes]).stream());
}

async function hcmp2Run(artifacts, purpose, rule) {
  const ds = experiments.createDataset({ label: `hcmp2 ${randomUUID().slice(0, 8)}`, purpose: "benchmark" }, null).dataset;
  const { revision } = await experiments.createDatasetRevision(ds.datasetId, {
    expectedParentRevisionId: null, splitRule: rule,
    entries: artifacts.map((a, i) => ({ artifactId: a.artifactId, expectedSha256: a.sha256, family: "pcm-wav", sourceGroup: `g/${i}` })),
  }, null);
  const { experimentRevision } = experiments.createExperiment({
    hypothesisId: "H-CMP-2", datasetRevisionId: revision.revisionId, arms: ["zstd/v1@3", "research:adaptive.v1/pcm+zstd/v1@3"], repetitions: 1, seed: "7", purpose, budget: { profileId: "baseline-cpu/v1" },
  }, null);
  const { run } = await experiments.admitExperimentRun(experimentRevision.experimentRevisionId, `run-${randomUUID()}`, HOST);
  return { revision, settled: await execute(run) };
}

async function decide(body, { key = `decision-${randomUUID()}`, headers = {} } = {}) {
  const response = await decisionsRoute.POST(new Request(`${BASE}/api/riemann/decisions`, {
    method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, ...headers }, body: JSON.stringify({ apiVersion: V, ...body }),
  }));
  return { status: response.status, body: await response.json() };
}

async function status(artifactId = null) {
  const response = await profilesRoute.GET(new Request(`${BASE}/api/riemann/profiles${artifactId ? `?artifactId=${artifactId}` : ""}`));
  assert.equal(response.status, 200);
  return (await response.json()).items[0];
}

const admitBody = (evidenceRunId, extra = {}) => ({
  decision: "admit_profile", profileId: PROFILE, dataClass: "pcm-wav", evidenceRunId, scope: { maxInputBytes: String(4 * 1024 * 1024) },
  acknowledgedCaveats: [...CAVEATS], operator: "test operator", rationale: "Opt-in for PCM WAV exports after the held-out qualification.",
  expectedCurrentDecisionId: null, ...extra,
});

async function refusal(promise) {
  try { await promise; } catch (error) {
    assert.ok(error instanceof contracts.RiemannContractError, String(error));
    return { code: error.code, reason: error.details.reason };
  }
  assert.fail("expected a refusal");
}

function profilePack(input, admissionId, extra = {}) {
  return { apiVersion: V, operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: { codecId: "zstd/v1", level: 3 }, profile: { profileId: PROFILE, admissionId }, ...extra };
}

function python(...args) {
  const r = spawnSync("python3", ["-I", "-B", REFERENCE, ...args], { encoding: "utf8", timeout: 120_000 });
  if (r.error) throw r.error;
  return r;
}

const state = {};

test("a real H-CMP-2 v1 qualification over held-out pcm-wav files: the frozen rule decides, and nothing is admitted by it", async () => {
  const wavs = [];
  for (let i = 0; i < 6; i++) wavs.push(await fixture("pcm-wav-s16-stereo", 24_000 + 1000 * i, String(910_000 + i)));
  const q = await hcmp2Run(wavs, "qualification", { seed: "adm", heldOutFraction: 0.999, developmentFraction: 0 });
  assert.equal(q.settled.state, "completed", JSON.stringify(q.settled.reason));
  assert.ok(q.revision.entries.filter((e) => e.split === "held_out").length >= 4);
  state.evidence = q.settled.id;
  const evidence = await profileServer.verifyProfileEvidence(state.evidence);
  assert.equal(evidence.verdict, "supported", "the synthetic pcm-wav set is a supported qualification");
  assert.equal(evidence.chunkRawBytes, "4194304");
  const s = await status();
  assert.equal(s.state, "eligible_not_admitted", "eligibility is read from the verified run; admission is a separate operator act");
  assert.equal(s.eligibility.evidenceRunId, state.evidence);
  assert.equal(s.admission, null);
  assert.equal(profileServer.listProfileDecisions(PROFILE).length, 0, "the qualification run admitted nothing");

  // A development run of the same hypothesis decides nothing.
  const dev = await hcmp2Run(wavs.slice(0, 2), "development", { seed: "dev", heldOutFraction: 0, developmentFraction: 0.998 });
  assert.equal(dev.settled.state, "completed", JSON.stringify(dev.settled.reason));
  state.development = dev.settled.id;
});

test("admission is refused without verified, supported, held-out evidence and the full declared scope; no decision is recorded", async () => {
  const wav = await upload(RECIPES["wav-s16-stereo-correlated"].source());
  const { run: pack } = await jobServer.admitRiemannRun({ apiVersion: V, operation: "pack", input: { artifactId: wav.artifactId, expectedSha256: wav.sha256 }, codec: { codecId: "zstd/v1", level: 3 } }, `run-${randomUUID()}`, HOST);
  assert.equal((await execute(pack)).state, "completed");
  const cases = [
    [admitBody(randomUUID()), 404, "evidence_run_unknown"],
    [admitBody(pack.runId), 422, "evidence_not_experiment"],
    [admitBody(state.development), 422, "evidence_not_qualification"],
    [admitBody(state.evidence, { acknowledgedCaveats: CAVEATS.slice(1) }), 422, "caveats_unacknowledged"],
    [admitBody(state.evidence, { scope: { maxInputBytes: String(16 * 1024 * 1024 + 1) } }), 422, "scope_max_input_bytes"],
    [admitBody(state.evidence, { dataClass: "audio" }), 422, "data_class"],
    [admitBody(state.evidence, { expectedCurrentDecisionId: undefined }), 422, "expected_decision_required"],
    [admitBody(state.evidence, { operator: "" }), 422, "operator_invalid"],
    [admitBody(state.evidence, { profileId: "zstd/v1" }), 422, "profile_unknown"],
  ];
  for (const [body, code, reason] of cases) {
    const r = await decide(body);
    assert.equal(r.status, code, `${reason}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error.details.reason, reason);
  }
  // A page cannot admit: any browser-marked request is refused before the body is read.
  const fromPage = await decide(admitBody(state.evidence), { headers: { origin: BASE, "sec-fetch-site": "same-origin" } });
  assert.equal(fromPage.status, 403);
  assert.equal(fromPage.body.error.code, "ORIGIN_REFUSED");
  assert.equal(fromPage.body.error.details.reason, "operator_only");
  assert.equal(profileServer.listProfileDecisions(PROFILE).length, 0, "every refusal recorded nothing");
  // A profile pack before any admission is refused; the source never falls back to another method.
  assert.deepEqual(await refusal(jobServer.admitRiemannRun(profilePack(wav, randomUUID()), `run-${randomUUID()}`, HOST)), { code: "SPEC_INVALID", reason: "profile_not_admitted" });
  state.wav = wav;
});

test("the operator admits with verified evidence: who, when, why, scope and evidence are recorded; replay and staleness behave", async () => {
  const key = `decision-${randomUUID()}`;
  const r = await decide(admitBody(state.evidence), { key });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const d = r.body.decision;
  assert.equal(d.decision, "admit_profile");
  assert.equal(d.operator, "test operator");
  assert.match(d.rationale, /held-out qualification/);
  assert.equal(d.evidenceRunId, state.evidence);
  assert.equal(d.evidence.verdict, "supported");
  assert.equal(d.evidence.hypothesisId, "H-CMP-2");
  assert.match(d.evidence.reportSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual({ dataClass: d.scope.dataClass, maxInputBytes: d.scope.maxInputBytes, codecId: d.scope.codecId, level: d.scope.level, chunkRawBytes: d.scope.chunkRawBytes, envelope: d.scope.envelope },
    { dataClass: "pcm-wav", maxInputBytes: String(4 * 1024 * 1024), codecId: "zstd/v1", level: 3, chunkRawBytes: "4194304", envelope: "not_offered" });
  assert.deepEqual(d.scope.caveats.map((c) => c.id), CAVEATS);
  assert.ok(Date.parse(d.createdAt) > 0);
  // The same key replays it (200); a different request under it conflicts.
  const replay = await decide(admitBody(state.evidence), { key });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.decision.decisionId, d.decisionId);
  assert.equal((await decide(admitBody(state.evidence, { rationale: "other" }), { key })).status, 409);
  // A second admission is refused, and so is a writer holding a stale view of the chain.
  assert.equal((await decide(admitBody(state.evidence, { expectedCurrentDecisionId: d.decisionId }))).body.error.details.reason, "already_admitted");
  const stale = await decide(admitBody(state.evidence));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.details.reason, "decision_changed");
  // Append-only by trigger.
  assert.throws(() => cockpitDb().prepare("UPDATE riemann_profile_decisions SET operator = 'x' WHERE id = ?").run(d.decisionId), /append-only/);
  assert.throws(() => cockpitDb().prepare("DELETE FROM riemann_profile_decisions WHERE id = ?").run(d.decisionId), /append-only/);
  const s = await status(state.wav.artifactId);
  assert.equal(s.state, "admitted");
  assert.equal(s.admission.decisionId, d.decisionId);
  assert.deepEqual({ eligible: s.source.eligible, reason: s.source.reason }, { eligible: true, reason: null });
  state.admission = d.decisionId;
});

test("an admitted profile exports an eligible PCM WAV only; the record names profile and admission; both decoders restore it", async () => {
  const text = await upload(Buffer.from("not audio ".repeat(400)));
  assert.deepEqual(await refusal(jobServer.admitRiemannRun(profilePack(text, state.admission), `run-${randomUUID()}`, HOST)), { code: "SPEC_INVALID", reason: "profile_source_ineligible" });
  assert.equal((await status(text.artifactId)).source.reason, "source_not_pcm_wav");
  assert.deepEqual(await refusal(jobServer.admitRiemannRun(profilePack(state.wav, randomUUID()), `run-${randomUUID()}`, HOST)), { code: "STALE_REVISION", reason: "profile_admission_changed" });
  assert.deepEqual(await refusal(jobServer.admitRiemannRun(profilePack(state.wav, state.admission, { codec: { codecId: "zstd/v1", level: 9 } }), `run-${randomUUID()}`, HOST)), { code: "SPEC_INVALID", reason: "profile_codec" });
  assert.deepEqual(await refusal(jobServer.admitRiemannRun(profilePack(state.wav, state.admission, { codec: { codecId: "zstd/v1", level: 3, chunkRawBytes: "65536" } }), `run-${randomUUID()}`, HOST)), { code: "SPEC_INVALID", reason: "profile_codec" });

  const { run } = await jobServer.admitRiemannRun(profilePack(state.wav, state.admission), `run-${randomUUID()}`, HOST);
  assert.deepEqual(run.profile, { profileId: PROFILE, admissionId: state.admission, mode: "encode" });
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const view = store.runView(done);
  assert.equal(view.evidence.integrity, "passed");
  assert.equal(view.evidence.bitExactRoundTrip, "passed");
  const receipt = store.getReceipt(done.receiptId).receipt ?? store.getReceipt(done.receiptId);
  const body = receipt.body ?? receipt;
  assert.equal(body.profile.profileId, PROFILE);
  assert.equal(body.profile.admissionId, state.admission);
  assert.equal(body.profile.contract, "docs/riemann/11-profile-adaptive-pcm-v1.md");
  const output = store.getArtifact(done.outputArtifactId);
  assert.equal(output.kind, "zre");
  const record = profileServer.getProfileArtifact(output.artifactId);
  assert.deepEqual({ profileId: record.profileId, admissionId: record.admissionId, runId: record.runId, sourceSha256: record.sourceSha256 },
    { profileId: PROFILE, admissionId: state.admission, runId: done.id, sourceSha256: state.wav.sha256 });
  const bytes = readFileSync(storage.resolveLocator(output.locator));
  assert.ok(adaptivePcm.hasProfilePrefix(bytes));
  // The profile file is exactly what the qualified arm produces for these bytes.
  assert.equal(sha(bytes), sha((await adaptivePcm.encodeAdaptivePcmProfile(RECIPES["wav-s16-stereo-correlated"].source())).artifact));
  // The independent decoder restores it; a v1 reader refuses it by magic.
  const dir = mkdtempSync(path.join(os.tmpdir(), "zrap-export-"));
  try {
    const file = path.join(dir, "export.zrap");
    writeFileSync(file, bytes);
    const py = JSON.parse(python("profile-verify", file).stdout);
    assert.equal(py.ok, true);
    assert.equal(py.restored_sha256, state.wav.sha256);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  await assert.rejects(decodeZre([bytes]), (e) => e.code === "FORMAT_UNSUPPORTED" && e.details.reason === "magic");

  // The default is untouched: the same source without a profile is a plain v1 zstd container.
  const { run: plain } = await jobServer.admitRiemannRun({ apiVersion: V, operation: "pack", input: { artifactId: state.wav.artifactId, expectedSha256: state.wav.sha256 }, codec: { codecId: "zstd/v1", level: 3 } }, `run-${randomUUID()}`, HOST);
  assert.equal(plain.profile, null);
  const plainDone = await execute(plain);
  assert.equal(plainDone.state, "completed");
  const plainOut = store.getArtifact(plainDone.outputArtifactId);
  assert.equal(profileServer.getProfileArtifact(plainOut.artifactId), null);
  assert.equal((await decodeZre([readFileSync(storage.resolveLocator(plainOut.locator))])).originalSha256, state.wav.sha256);
  const artifactRoute = await import("@/app/api/riemann/artifacts/[id]/route");
  const download = await artifactRoute.GET(new Request(`${BASE}/api/riemann/artifacts/${output.artifactId}`), { params: Promise.resolve({ id: output.artifactId }) });
  assert.match(download.headers.get("content-disposition"), /\.zrap"$/, "a profile container downloads as .zrap, never as a v1 .zre");
  assert.equal(sha(Buffer.from(await download.arrayBuffer())), output.sha256);
  const plainDownload = await artifactRoute.GET(new Request(`${BASE}/api/riemann/artifacts/${plainOut.artifactId}`), { params: Promise.resolve({ id: plainOut.artifactId }) });
  assert.match(plainDownload.headers.get("content-disposition"), /\.zre"$/);
  await plainDownload.body?.cancel();
  state.profileArtifact = output;
});

test("restore of a profile artifact uses the profile decoder and must reproduce the recorded source", async () => {
  const a = state.profileArtifact;
  const { run } = await jobServer.admitRiemannRun({ apiVersion: V, operation: "restore", input: { artifactId: a.artifactId, expectedSha256: a.sha256 } }, `run-${randomUUID()}`, HOST);
  assert.deepEqual(run.profile, { profileId: PROFILE, admissionId: state.admission, mode: "decode" });
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const restored = store.getArtifact(done.outputArtifactId);
  assert.equal(restored.kind, "restored-file");
  assert.equal(restored.sha256, state.wav.sha256);
  assert.equal(store.runView(done).evidence.bitExactRoundTrip, "passed");
  // A restore request cannot name a profile; the record does.
  assert.deepEqual(await refusal(jobServer.admitRiemannRun({ apiVersion: V, operation: "restore", input: { artifactId: a.artifactId, expectedSha256: a.sha256 }, profile: { profileId: PROFILE, admissionId: state.admission } }, `run-${randomUUID()}`, HOST)),
    { code: "SPEC_INVALID", reason: "profile_not_pack" });
});

test("retirement stops new profile exports; artifacts made under the retired admission still restore", async () => {
  const stale = await decide({ decision: "retire_profile", profileId: PROFILE, admissionId: state.admission, operator: "test operator", rationale: "Retire for the test.", expectedCurrentDecisionId: null });
  assert.equal(stale.status, 409);
  const r = await decide({ decision: "retire_profile", profileId: PROFILE, admissionId: state.admission, operator: "test operator", rationale: "Retire for the test.", expectedCurrentDecisionId: state.admission });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.decision.decision, "retire_profile");
  assert.equal(r.body.decision.admissionId, state.admission);
  assert.equal((await status()).state, "retired");
  assert.equal(profileServer.currentAdmission(PROFILE), null);
  assert.deepEqual(await refusal(jobServer.admitRiemannRun(profilePack(state.wav, state.admission), `run-${randomUUID()}`, HOST)), { code: "SPEC_INVALID", reason: "profile_not_admitted" });
  const a = state.profileArtifact;
  const { run } = await jobServer.admitRiemannRun({ apiVersion: V, operation: "restore", input: { artifactId: a.artifactId, expectedSha256: a.sha256 } }, `run-${randomUUID()}`, HOST);
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  assert.equal(store.getArtifact(done.outputArtifactId).sha256, state.wav.sha256);
  state.retirement = r.body.decision.decisionId;
});

test("the operator CLI states admit and retire through the same routes, naming the chain's current decision", async () => {
  const { run: cli } = await import("../scripts/riemann/profile-decision.mjs");
  const sent = [];
  const fetch = async (url, init) => {
    const request = new Request(url, init);
    sent.push({ method: request.method, path: new URL(url).pathname, origin: request.headers.get("origin"), body: init.body ? JSON.parse(init.body) : null });
    const route = new URL(url).pathname === "/api/riemann/decisions" ? decisionsRoute : profilesRoute;
    return request.method === "POST" ? route.POST(request) : route.GET(request);
  };
  let out = "";
  const io = { fetch, stdout: (s) => { out += s; }, stderr: (s) => { out += s; } };
  assert.equal(await cli(["status", "--source", state.wav.artifactId], io), 0);
  assert.match(out, /adaptive-pcm\/v1: retired/);
  assert.equal(await cli(["admit", "--evidence-run", state.evidence, "--max-input-bytes", "1048576", "--operator", "cli operator", "--rationale", "Re-admit from the CLI.", "--acknowledge", CAVEATS.join(",")], io), 0, out);
  const admit = sent.find((s) => s.method === "POST").body;
  assert.equal(admit.expectedCurrentDecisionId, state.retirement, "the CLI names the chain's tail it read");
  assert.ok(sent.every((s) => s.origin === null), "no browser header is ever sent");
  const admission = profileServer.currentAdmission(PROFILE);
  assert.equal(admission.operator, "cli operator");
  assert.equal(await cli(["admit", "--evidence-run", state.evidence, "--max-input-bytes", "1048576", "--operator", "x", "--rationale", "again", "--acknowledge", CAVEATS.join(",")], io), 4, "a second admission is refused");
  assert.equal(await cli(["retire", "--admission", admission.decisionId, "--operator", "cli operator", "--rationale", "Done."], io), 0, out);
  assert.equal(profileServer.currentAdmission(PROFILE), null);
  assert.equal(await cli(["admit"], io), 2);
  state.retirement = profileServer.currentProfileDecision(PROFILE).decisionId;
});

test("the v1 codec allowlist is unchanged and a profile is never a codec", async () => {
  assert.deepEqual([...contracts.PRODUCTION_CODEC_IDS], ["raw/v1", "zstd/v1"]);
  assert.throws(() => jobServer.validateRunRequest({ apiVersion: V, operation: "pack", input: { artifactId: randomUUID(), expectedSha256: "a".repeat(64) }, codec: { codecId: PROFILE } }), (e) => e.code === "CODEC_UNSUPPORTED");
  assert.throws(() => jobServer.validateRunRequest({ apiVersion: V, operation: "pack", input: { artifactId: randomUUID(), expectedSha256: "a".repeat(64) }, codec: { codecId: "zstd/v1", level: 3 }, profile: { profileId: "zstd/v1", admissionId: randomUUID() } }), (e) => e.code === "CODEC_UNSUPPORTED" && e.details.reason === "profile_unknown");
  assert.throws(() => jobServer.validateRunRequest({ apiVersion: V, operation: "pack", input: { artifactId: randomUUID(), expectedSha256: "a".repeat(64) }, codec: { codecId: "zstd/v1", level: 3 }, profile: { profileId: PROFILE, admissionId: randomUUID() }, envelope: { profileId: "age-x25519/v1", recipientIds: [randomUUID()] }, decryptionIdentityId: randomUUID() }), (e) => e.details.reason === "profile_envelope_unsupported");
  const caps = await jobServer.riemannCapabilities(HOST);
  assert.deepEqual(caps.codecs.map((c) => c.codecId), ["raw/v1", "zstd/v1"]);
});

test("a report that no longer verifies cannot carry an admission (the evidence gate re-hashes, mutation-checked)", async () => {
  const report = store.getBenchmarkReport(state.evidence);
  const file = storage.resolveLocator(store.getArtifact(report.artifactId).locator);
  const bytes = readFileSync(file);
  bytes[bytes.length - 3] ^= 1;
  chmodSync(file, 0o600);
  writeFileSync(file, bytes);
  const r = await decide(admitBody(state.evidence, { expectedCurrentDecisionId: state.retirement }));
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error.details.reason, "evidence_report_unverified");
  assert.equal(profileServer.currentAdmission(PROFILE), null, "nothing was admitted");
  assert.equal((await status()).state, "not_eligible");
});
