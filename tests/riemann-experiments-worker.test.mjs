// A benchmark run through the shared worker: scripts/riemann/providers/bench-provider.mjs started by the real launcher
// (its own systemd user scope where a user manager answers, else the labelled test-only rlimit fallback) over a tiny
// frozen dataset; the executor verifies the report before publishing it, appends every trial, and serves the report
// only after verifying it again. A faithful in-process provider stub (the provider's own steps, with one arm
// deliberately broken) proves that a failed arm keeps its trials and stays incomplete. No GPU.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobServer = await import("@/lib/riemann/job-server");
const experiments = await import("@/lib/riemann/experiment-server");
const store = await import("@/lib/riemann/store-server");
const storage = await import("@/lib/riemann/storage-server");
const proc = await import("@/lib/riemann/process-server");
const executor = await import("@/lib/riemann/execution-server");
const bench = await import("@/lib/riemann/benchmarks/index");
const datasets = await import("@/lib/riemann/datasets/index");
const { encodeZre } = await import("@/lib/riemann/container/index");
const reportRoute = await import("@/app/api/riemann/runs/[id]/report/route");
const trialsRoute = await import("@/app/api/riemann/runs/[id]/trials/route");
const runRoute = await import("@/app/api/riemann/runs/[id]/route");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const HOST = { hostProfileId: () => "dgx-spark", wakeWorker: () => {} };
const prepared = { requirementId: "bounded-riemann-baseline-cpu-v1-v1", plannerReleased: false, comfyTouched: false, host: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 }, scratch: { availableBytes: 1, requiredBytes: 1, reservedBytes: 0 } };
const params = (id) => ({ params: Promise.resolve({ id }) });
let scope = "unknown";

before(async () => {
  if (await proc.riemannScopeAvailable()) scope = "systemd";
  else { process.env.ZB_RIEMANN_PROCESS_FALLBACK = "test-rlimit"; scope = "test-rlimit-fallback"; }
});

async function fixture(generatorId, length) {
  return (await experiments.createFixture({ generatorId, seed: String(Math.floor(Math.random() * 1e15)), byteLength: String(length) }, `fx-${randomUUID()}`)).artifact;
}

async function upload(bytes) {
  const u = await jobServer.createRiemannUpload({ declaredBytes: String(bytes.length), purpose: "input" }, `upload-${randomUUID()}`);
  return jobServer.receiveUploadBytes(u, new Blob([bytes]).stream());
}

async function frozenExperiment(artifacts, { purpose = "development", arms = ["raw/v1", "zstd/v1@3"], rule = { seed: "w", heldOutFraction: 0, developmentFraction: 0 }, family = "text" } = {}) {
  const ds = experiments.createDataset({ label: `worker ${randomUUID().slice(0, 8)}`, purpose: "benchmark" }, null).dataset;
  const { revision } = await experiments.createDatasetRevision(ds.datasetId, {
    expectedParentRevisionId: null, splitRule: rule,
    entries: artifacts.map((a, i) => ({ artifactId: a.artifactId, expectedSha256: a.sha256, family, sourceGroup: `g/${i}` })),
  }, null);
  const { experimentRevision } = experiments.createExperiment({
    hypothesisId: "H-CMP-1", datasetRevisionId: revision.revisionId, arms, repetitions: 1, seed: "42", purpose, budget: { profileId: "baseline-cpu/v1" },
  }, null);
  return { revision, experimentRevision };
}

function context(workerName = "riemann-bench-worker-test") {
  return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 1_000 };
}

const reserve = () => ({ admitted: true, lease: { renew: () => true, release: () => {} } });

async function execute(run, overrides = {}) {
  const ctx = context();
  const job = jobs.claimNextGpuJob(ctx);
  assert.equal(job.id, run.jobId, "the benchmark run is the claimed job");
  await executor.runRiemannTaskJob(job, ctx, { reserve, prepare: async () => prepared, pollMs: 50, ...overrides });
  return store.getRun(run.runId);
}

async function json(response) {
  return { status: response.status, body: await response.json() };
}

async function allTrialsViaRoute(runId, limit) {
  const items = [];
  let after = null;
  for (let pages = 0; pages < 100; pages++) {
    const r = await json(await trialsRoute.GET(new Request(`http://127.0.0.1:3000/x?limit=${limit}${after === null ? "" : `&after=${after}`}`), params(runId)));
    assert.equal(r.status, 200);
    items.push(...r.body.items);
    if (r.body.nextAfter === null) return { items, trialCount: r.body.trialCount };
    after = r.body.nextAfter;
  }
  throw new Error("trial pages did not end");
}

let completed = null;

test("a real benchmark run: the bench provider in its own scope, a verified report, every trial recorded and verified, processedBytes = totalBytes", async (t) => {
  t.diagnostic(`process owner: ${scope}`);
  const artifacts = [await fixture("structured-text", 6000), await fixture("random-bytes", 3000), await upload(Buffer.from(`registered ${randomUUID()} `.repeat(150)))];
  const { revision, experimentRevision } = await frozenExperiment(artifacts);
  const { run } = await experiments.admitExperimentRun(experimentRevision.experimentRevisionId, `run-${randomUUID()}`, HOST);
  assert.equal(run.totalBytes, String(artifacts.reduce((s, a) => s + Number(a.byteLength), 0) * 2));
  const done = await execute(run);
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const view = (await json(await runRoute.GET(new Request("http://127.0.0.1:3000/x"), params(run.runId)))).body.run;
  assert.equal(view.processedBytes, view.totalBytes, "a completed run reports every admitted byte processed");
  assert.equal(view.codec, null);
  assert.equal(view.input, null);
  assert.equal(view.experimentRevisionId, experimentRevision.experimentRevisionId);
  assert.equal(view.datasetRevisionId, revision.revisionId);
  assert.equal(view.output.kind, "benchmark-report");
  assert.equal(view.evidence.bitExactRoundTrip, "passed");
  assert.equal(view.evidence.integrity, "passed");

  const report = await json(await reportRoute.GET(new Request("http://127.0.0.1:3000/x"), params(run.runId)));
  assert.equal(report.status, 200, JSON.stringify(report.body));
  const r = report.body.report;
  const planned = artifacts.length * 2 * 1;
  assert.equal(r.trialCount, planned, "files x arms x repetitions");
  assert.equal(report.body.trialCount, planned);
  assert.equal(r.dataset.manifestSha256, revision.manifestSha256);
  assert.equal(r.claims.performance, "none");
  assert.equal(report.body.artifactId, view.output.artifactId);
  assert.ok(r.trials.every((x) => x.outcome === "ok" && x.restorationVerified && x.independentVerification === "passed"), "every restoration verified");
  assert.deepEqual(bench.verifyReport(r, { manifest: store.getDatasetRevision(revision.revisionId).manifest }).problems, []);
  assert.ok(r.derived.arms.every((a) => a.complete));
  const paged = await allTrialsViaRoute(run.runId, 2);
  assert.equal(paged.items.length, planned);
  assert.equal(paged.trialCount, planned);
  assert.deepEqual(paged.items.map((x) => x.trialIndex), [...Array(planned).keys()]);
  assert.deepEqual(paged.items, r.trials, "the trial rows are the report's trials, in order");
  const receipt = store.getReceipt(done.receiptId).receipt;
  assert.equal(receipt.benchmark.trialCount, planned);
  assert.equal(receipt.benchmark.reportSha256, report.body.reportSha256);
  assert.equal(receipt.measurements.inputBytes, String(artifacts.reduce((s, a) => s + Number(a.byteLength), 0)));
  assert.equal(store.getAttempt(done.attemptId).child.scope, scope);
  completed = { run, report: r, reportSha256: report.body.reportSha256 };
});

test("the report route verifies before serving: a tampered report file is 409 and its bytes are never served", async () => {
  assert.ok(completed, "needs the completed run above");
  const stored = store.getBenchmarkReport(completed.run.runId);
  const file = storage.resolveLocator(store.getArtifact(stored.artifactId).locator);
  const original = readFileSync(file);
  const forged = JSON.parse(original.toString("utf8"));
  forged.derived.ranking.bySize.reverse();
  forged.limitations = [];
  chmodSync(file, 0o600);
  writeFileSync(file, JSON.stringify(forged));
  try {
    const r = await json(await reportRoute.GET(new Request("http://127.0.0.1:3000/x"), params(completed.run.runId)));
    assert.equal(r.status, 409, JSON.stringify(r.body).slice(0, 300));
    assert.equal(r.body.error.code, "SOURCE_CHANGED");
    assert.equal(r.body.error.details.reason, "report_unverifiable");
    assert.equal(r.body.report, undefined);
  } finally {
    writeFileSync(file, original);
    chmodSync(file, 0o400);
  }
  assert.equal((await reportRoute.GET(new Request("http://127.0.0.1:3000/x"), params(completed.run.runId))).status, 200, "the original bytes verify again");
});

/** The provider's own steps, in process, with `armOverride` substituted for one arm id. */
function stubProvider(armOverride) {
  return async (input) => {
    const job = JSON.parse(await readFile(path.join(input.attemptDir, "bench.json"), "utf8"));
    const launch = JSON.parse(await readFile(path.join(input.attemptDir, "launch.json"), "utf8"));
    assert.equal(launch.launchToken, input.launchToken);
    const manifest = job.datasetManifest;
    const files = new Map();
    for (const e of manifest.entries.filter((x) => job.splits.includes(x.split))) {
      files.set(e.fileId, e.provenance.kind === "synthetic" ? datasets.regenerateSyntheticEntry(e) : new Uint8Array(await readFile(path.join(input.attemptDir, "inputs", e.sha256))));
    }
    const arms = job.arms.map((id) => armOverride[id]?.(bench.createArm(id, { chunkRawBytes: job.chunkRawBytes })) ?? bench.createArm(id, { chunkRawBytes: job.chunkRawBytes }));
    const run = await bench.runBenchmark({
      runLabel: job.runLabel, manifest, files, splits: job.splits, purpose: job.purpose,
      ledger: new datasets.SplitAccessLedger(datasets.manifestSha256(manifest), job.priorAccessEvents), arms,
      baselineArmId: job.baselineArmId, repetitions: job.repetitions, warmup: job.warmup, seed: job.seed, chunkRawBytes: job.chunkRawBytes,
      contention: job.contention, provider: bench.collectProviderIdentity(job.implementationCommit), host: bench.collectHostFacts(),
      budget: { maxWallNs: null, maxOutputBytes: null, trialTimeoutNs: null }, bootstrapIterations: job.bootstrapIterations,
    });
    const { canonicalizeJcs } = await import("@/lib/riemann/jcs");
    const reportBytes = canonicalizeJcs(run.report);
    await writeFile(path.join(input.attemptDir, "trials.ndjson"), bench.trialsNdjson(run.trials));
    await writeFile(path.join(input.attemptDir, "report.json"), reportBytes);
    await writeFile(path.join(input.attemptDir, "result.json"), JSON.stringify({
      schema: "riemann-bench-result/v1", ok: true, exitCode: 0, code: null, reason: null, message: "Every planned cell ran.", truncated: false,
      trialCount: run.trials.length, reportSha256: sha(reportBytes), launchToken: input.launchToken,
    }));
    return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: input.attemptDir, launchToken: input.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
  };
}

test("a failed arm keeps every one of its trials visible and the arm incomplete; the run's other arm is unaffected", async () => {
  const artifacts = [await fixture("smooth-f32le", 4096), await fixture("smooth-f32le", 4096)];
  const { experimentRevision } = await frozenExperiment(artifacts, { family: "floats" });
  const { run } = await experiments.admitExperimentRun(experimentRevision.experimentRevisionId, `run-${randomUUID()}`, HOST);
  // zstd/v1@3 restores one wrong byte: an arm defect, not a provider failure.
  const broken = (arm) => ({ descriptor: arm.descriptor, encode: arm.encode, async decode(artifact, ctx) {
    const out = await arm.decode(artifact, ctx);
    const restored = out.restored.slice();
    if (restored.length) restored[0] ^= 0xff;
    return { restored, stages: out.stages };
  } });
  const done = await execute(run, { launch: stubProvider({ "zstd/v1@3": broken }), alive: () => false });
  assert.equal(done.state, "completed", "every planned cell ran; an arm failure is a result, not a run failure");
  const report = (await json(await reportRoute.GET(new Request("http://127.0.0.1:3000/x"), params(run.runId)))).body.report;
  const arm = (id) => report.derived.arms.find((a) => a.armId === id);
  assert.equal(arm("zstd/v1@3").complete, false);
  assert.ok(arm("zstd/v1@3").incompleteReasons.some((reason) => reason.includes("restoration_mismatch")));
  assert.equal(arm("raw/v1").complete, true);
  assert.ok(report.derived.ranking.notRanked.some((n) => n.armId === "zstd/v1@3"));
  const trials = await allTrialsViaRoute(run.runId, 200);
  const failed = trials.items.filter((t) => t.armId === "zstd/v1@3");
  assert.equal(failed.length, 2, "both of the failed arm's trials are recorded");
  assert.ok(failed.every((t) => t.outcome === "failed" && t.reason.code === "restoration_mismatch" && t.restorationVerified === false));
  assert.ok(trials.items.filter((t) => t.armId === "raw/v1").every((t) => t.outcome === "ok"));
  assert.equal(store.getReceipt(done.receiptId).receipt.evidence.bitExactRoundTrip, "failed");
});

test("qualification opens held_out once and records the access durably; development never sees a held_out file", async () => {
  const artifacts = [];
  for (let i = 0; i < 4; i++) artifacts.push(await fixture("structured-text", 1500));
  const rule = { seed: "q", heldOutFraction: 0.25, developmentFraction: 0.25 };
  const dev = await frozenExperiment(artifacts, { rule });
  const heldOut = dev.revision.entries.filter((e) => e.split === "held_out").map((e) => e.fileId);
  assert.equal(heldOut.length, 1);
  const { experimentRevision: qual } = experiments.createExperiment({
    hypothesisId: "H-CMP-1", datasetRevisionId: dev.revision.revisionId, arms: ["zstd/v1@1"], repetitions: 1, seed: "9", purpose: "qualification", budget: { profileId: "baseline-cpu/v1" },
  }, null);
  const ledger = () => cockpitDb().prepare("SELECT * FROM riemann_split_access_events WHERE manifest_sha256 = ? ORDER BY sequence").all(dev.revision.manifestSha256);

  const devRun = (await experiments.admitExperimentRun(dev.experimentRevision.experimentRevisionId, `run-${randomUUID()}`, HOST)).run;
  assert.equal((await execute(devRun)).state, "completed");
  const devTrials = await allTrialsViaRoute(devRun.runId, 200);
  assert.ok(devTrials.items.length > 0);
  assert.ok(devTrials.items.every((t) => t.split !== "held_out" && !heldOut.includes(t.fileId)), "development evaluated no held_out file");
  assert.equal(ledger().length, 0, "development made no held-out request");

  const qRun = (await experiments.admitExperimentRun(qual.experimentRevisionId, `run-${randomUUID()}`, HOST)).run;
  const settled = await execute(qRun);
  assert.equal(settled.state, "completed", JSON.stringify(settled.reason));
  const qTrials = await allTrialsViaRoute(qRun.runId, 200);
  assert.deepEqual([...new Set(qTrials.items.map((t) => t.fileId))], heldOut);
  const events = ledger();
  assert.equal(events.length, 1);
  assert.equal(events[0].outcome, "granted");
  assert.equal(events[0].run_id, qRun.runId);
  assert.equal(events[0].purpose, "qualification");
  const runEvents = store.listEvents(qRun.runId, 0, 200).events;
  assert.ok(runEvents.some((e) => e.kind === "dataset.held_out_access"));
  const qReport = (await json(await reportRoute.GET(new Request("http://127.0.0.1:3000/x"), params(qRun.runId)))).body.report;
  assert.equal(qReport.dataset.heldOut.grantedHeldOutAccesses, 1);
  assert.equal(qReport.dataset.heldOut.heldOutAccessedMoreThanOnce, false);
  // A second qualification run of the same manifest is visible as a repeated holdout access.
  const again = (await experiments.admitExperimentRun(qual.experimentRevisionId, `run-${randomUUID()}`, HOST)).run;
  assert.equal((await execute(again)).state, "completed");
  const againReport = (await json(await reportRoute.GET(new Request("http://127.0.0.1:3000/x"), params(again.runId)))).body.report;
  assert.equal(againReport.dataset.heldOut.heldOutAccessedMoreThanOnce, true);
  assert.equal(ledger().length, 2);
});

test("drift after admission: the executor re-hashes before launch, settles failed naming the entry, and never launches", async () => {
  const blob = await upload(Buffer.from(`late drift ${randomUUID()} `.repeat(80)));
  const { experimentRevision } = await frozenExperiment([blob], { family: "blob" });
  const { run } = await experiments.admitExperimentRun(experimentRevision.experimentRevisionId, `run-${randomUUID()}`, HOST);
  const file = storage.resolveLocator(store.getArtifact(blob.artifactId).locator);
  const original = readFileSync(file);
  chmodSync(file, 0o600);
  const changed = Buffer.from(original);
  changed[3] ^= 0x10;
  writeFileSync(file, changed);
  let launches = 0;
  try {
    const done = await execute(run, { launch: async () => { launches += 1; throw new Error("must not launch"); } });
    assert.equal(done.state, "failed");
    assert.equal(done.reason.code, "SOURCE_CHANGED");
    assert.equal(done.reason.details.fileId, `blob/${blob.artifactId}`);
    assert.equal(done.reason.details.kind, "sha256");
    assert.equal(launches, 0);
    assert.equal(store.countTrials(run.runId), 0);
    assert.equal(store.getBenchmarkReport(run.runId), null);
  } finally {
    writeFileSync(file, original);
    chmodSync(file, 0o400);
  }
});

test("a pack's run view carries its codec and input, and a completed run reports processedBytes = totalBytes even when progress lagged", async () => {
  const bytes = Buffer.from(`pack view ${randomUUID()} `.repeat(500));
  const input = await upload(bytes);
  const { run } = await jobServer.admitRiemannRun({ apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: input.artifactId, expectedSha256: input.sha256 }, codec: { codecId: "zstd/v1", level: 9 } }, `run-${randomUUID()}`, HOST);
  assert.deepEqual(run.codec, { codecId: "zstd/v1", level: 9 });
  assert.deepEqual(run.input, { artifactId: input.artifactId, sha256: input.sha256, byteLength: String(bytes.length), kind: "opaque-source" });
  assert.equal(run.experimentRevisionId, null);
  assert.equal(run.datasetRevisionId, null);
  const done = await execute(run, {
    alive: () => false,
    launch: async (l) => {
      // The provider's last progress sample (taken every 500 ms) stopped short of the total.
      const job = JSON.parse(await readFile(path.join(l.attemptDir, "job.json"), "utf8"));
      await writeFile(path.join(l.attemptDir, "progress.json"), JSON.stringify({ processedBytes: String(Math.floor(bytes.length / 3)) }));
      const parts = [];
      await encodeZre([bytes], { codec: "zstd", level: 9, chunkTarget: Number(job.codec.chunkRawBytes), originalBytes: BigInt(bytes.length), originalSha256: sha(bytes) }, (b) => { parts.push(Buffer.from(b)); });
      const out = Buffer.concat(parts);
      await writeFile(path.join(l.attemptDir, job.output), out);
      await writeFile(path.join(l.attemptDir, "result.json"), JSON.stringify({ status: "succeeded", launchToken: l.launchToken, operation: "pack", output: { name: job.output, byteLength: String(out.length) }, summary: { kind: "pack" }, elapsedNanoseconds: "1", peakRssBytes: "1" }));
      return { pid: 2_000_000_000, startTicks: "1", bootId: null, pgid: 2_000_000_000, scope: "systemd", unit: null, script: "", scriptSha256: "", attemptDir: l.attemptDir, launchToken: l.launchToken, launchedAt: new Date().toISOString(), observedMemoryMax: null };
    },
  });
  assert.equal(done.state, "completed", JSON.stringify(done.reason));
  const view = store.runView(done);
  assert.equal(view.processedBytes, String(bytes.length));
  assert.equal(view.processedBytes, view.totalBytes);
  assert.deepEqual(view.codec, { codecId: "zstd/v1", level: 9 });
});

test("P16-T05: admitting an H-CMP-3 run that names the native kernel arm pins the kernel file, or refuses when it is not built", async () => {
  const a = await fixture("pcm-wav-s16-stereo", 20000);
  const b = await fixture("pcm-wav-s16-stereo", 20000);
  const ds = experiments.createDataset({ label: `kernel ${randomUUID().slice(0, 8)}`, purpose: "benchmark" }, null).dataset;
  const { revision } = await experiments.createDatasetRevision(ds.datasetId, {
    expectedParentRevisionId: null, splitRule: { seed: "k", heldOutFraction: 0, developmentFraction: 0 },
    entries: [a, b].map((x, i) => ({ artifactId: x.artifactId, expectedSha256: x.sha256, family: "pcm-wav", sourceGroup: `k/${i}` })),
  }, null);
  const rule = bench.H_CMP_3_RULE;
  const create = (arms) => experiments.createExperiment({
    hypothesisId: "H-CMP-3", datasetRevisionId: revision.revisionId, arms, repetitions: 1, seed: "7", purpose: "development", budget: { profileId: "baseline-cpu/v1" },
  }, null).experimentRevision;
  const withKernel = create([rule.baselineArm, rule.candidateArm, rule.kernelArm]);
  assert.equal(withKernel.harness, "riemann-bench/1.0.0+h-cmp-3-arms/v1");
  const kernelFile = path.join(process.cwd(), bench.KERNEL_ARM_BUILD_PATH);
  let built = true;
  try { readFileSync(kernelFile); } catch { built = false; }
  if (!built) {
    await assert.rejects(experiments.admitExperimentRun(withKernel.experimentRevisionId, `run-${randomUUID()}`, HOST),
      (e) => e.code === "PROVIDER_UNAVAILABLE" && e.details.reason === "native_kernel_not_built");
    // The same lane without the kernel arm is admitted: the refusal is the kernel's, not the lane's.
    const plain = create([rule.baselineArm, rule.candidateArm]);
    const { run } = await experiments.admitExperimentRun(plain.experimentRevisionId, `run-${randomUUID()}`, HOST);
    assert.equal(store.getSpec(store.getRun(run.runId).specId).spec.providers.some((p) => p.providerId === bench.KERNEL_ARM_KERNEL_ID), false);
  } else {
    const { run } = await experiments.admitExperimentRun(withKernel.experimentRevisionId, `run-${randomUUID()}`, HOST);
    const pin = store.getSpec(store.getRun(run.runId).specId).spec.providers.find((p) => p.providerId === bench.KERNEL_ARM_KERNEL_ID);
    assert.equal(pin.executableSha256, sha(readFileSync(kernelFile)));
  }
});
