/**
 * A TRAINING RUN ADMITTED LIKE A RENDER (issue #181, Phase 2): the `training`
 * Run on the one GPU ledger, claimed by the one worker's claim, holding the
 * heavy slot as `training:<id>`, the guardian's external-trainer row before
 * anything starts, the run folder written from hash-bound bytes, the real
 * supervisor over the fake trainer (ai-toolkit's formats) under the fake Spark
 * install, the record written by the Cockpit's own server path.
 *
 * The guardian itself (planner, ComfyUI restart, the pool) is injected here
 * and held by tests/training-guardian.test.mjs; the restart-survival test is
 * tests/training-reattach.test.mjs.
 *
 * What is held:
 *   1. start: one queued GPU row per run, refused off the Spark, refused while
 *      another training Run is on the ledger, refused when a train caption
 *      lost its trigger;
 *   2. the whole attempt: slot owner training:<id>, the guardian asked for the
 *      run's largest frame bucket, dataset copies that hash to the set, exact
 *      caption bytes, progress on the job and the /api/queue row ("Training
 *      Bandwidth · step N of M", GPU class), gpuBusy describing it, a direct
 *      heavy route refused with TRAINING_BUSY, every checkpoint hashed and
 *      key-checked by the Cockpit, the record (dataset digest, recipe digest,
 *      base pin re-hashed, trainer commit, venv lock, memory series, log), the
 *      slot released;
 *   3. a guardian refusal starts nothing: no folder, no supervisor, the Run
 *      failed in the row's words, the slot released;
 *   4. a non-empty run folder is refused without a resume, before the
 *      guardian is asked; a drifted trainer commit is refused the same way;
 *   5. stop at the next checkpoint, then resume on purpose: the second attempt
 *      trains on from the checkpoint in the same folder, the record keeps both;
 *   6. while a training Run is claimed its lease is the card: a second claim
 *      gets nothing, and after its lease lapses only it can be claimed, never
 *      the render queued behind it;
 *   7. the slot's owner renews it; a slot whose heartbeat went silent for 20
 *      minutes is released;
 *   8. a supervisor that died without DONE is an orphan: the attempt fails and
 *      its trainer is reaped by its recorded group (a recycled pid is not);
 *   9-13. a Stop pressed before the trainer starts launches nothing, in each
 *      window on its own: while another holder keeps the slot (settled at
 *      once, the holder untouched), after the claim (no preflight), during
 *      the preflight (no guardian), while the guardian works (no folder, no
 *      launch: the review's reproduction, where a checkpoint Stop trained to
 *      step 10), while the folder is written (no launch);
 *  14. a Stop on a queued attempt stops it at once, with no worker;
 *  15. the watchdog's pool: with no test override the spec the runner writes
 *      names no meminfoPath, so the supervisor reads /proc/meminfo; under
 *      node --test only, ZB_TEST_TRAINER_MEMINFO names the test's own file.
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `preflightTrainingRun` without the empty-folder check: test 4 fails;
 *   - `claimNextGpuJob` without the live-training filter: test 6 fails (the
 *     queued render is claimed while the trainer still holds the pool);
 *   - `reserveDirectHeavyGpu` without `trainingBusy()`: test 1 fails (a
 *     direct route is admitted while a training Run is queued);
 *   - the runner settling on the supervisor's word without the final
 *     checkpoint on disk: test 2's "completion is the files" case fails;
 *   - `reapOrphanTrainer` without its start-tick check: test 8 fails;
 *   - the start route without its `ensureGpuJobWorker()` kick: test 1 fails
 *     (the queued Run would wait for some other enqueue to start the loop).
 *
 * Break-tested after the review of 2026-09-28, each check set to `if (false)`
 * on its own, seen red, restored:
 *   - the Stop in the slot wait: test 9 fails (it waits for the other holder);
 *   - the Stop before the preflight: test 10 fails (the preflight runs);
 *   - the Stop after the preflight: test 11 fails (the guardian is asked);
 *   - the Stop after the guardian: test 12 fails (the folder is written);
 *   - the Stop before the launch: test 13 fails (the trainer is launched);
 *   - the three new ones together: tests 11-13 fail, and test 12's attempt is
 *     launched and stops at lora_000000010.safetensors, the review's probe;
 *   - stopTrainingRun without its queued branch: test 14 fails.
 */
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
process.env.ZB_TRAINER_OWN_SCOPE = "0";
process.env.COMFY_URL = "http://127.0.0.1:9";
// This suite holds the lifecycle after the verified-reader boundary. The audit
// server suite holds content verification; no face detector runs in these tests.
// Register before queue-admin, which itself imports the training job server.
const auditSha = { current: "a".repeat(64), stale: "b".repeat(64), missing: "c".repeat(64) };
const auditReads = [];
let duringAuditRead = null;
mock.module("@/lib/training/training-set-audit-server", { namedExports: {
  readFrozenTrainingSetAudit: async (requestedSha, setId, setDigest, recipeDigest) => {
    auditReads.push({ requestedSha, setId, setDigest, recipeDigest });
    if (requestedSha === undefined || requestedSha === null) return { status: "not-run", auditSha256: null };
    if (requestedSha !== auditSha.current && requestedSha !== auditSha.stale) {
      return { status: "unavailable", auditSha256: typeof requestedSha === "string" && /^[a-f0-9]{64}$/.test(requestedSha) ? requestedSha : null, reason: "The selected audit is unavailable." };
    }
    const report = await auditReportFixture(setId, setDigest, recipeDigest);
    if (duringAuditRead) await duringAuditRead();
    if (requestedSha === auditSha.stale) report.setDigest = "0".repeat(64);
    return { status: requestedSha === auditSha.stale ? "stale" : "current", auditSha256: requestedSha, report };
  },
} });
const fx = await import("./training-fixtures.mjs");
const install = await fx.fakeSparkInstall();
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter, replaceManagedCharacterReference } = await import("@/lib/projects/character-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const gpuBusy = await import("@/lib/projects/gpu-busy");
const lock = await import("@/lib/comfy/ltx-lock");
const queueAdmin = await import("@/lib/projects/queue-admin");
const training = await import("@/lib/training/training-job-server");
const { ExternalTrainerRefusal } = await import("@/lib/projects/model-residency");
const processes = await import("@/lib/training/trainer-process-server");
/*
 * The routes start the GPU loop after an enqueue (it runs on demand), as every
 * render's enqueue does. Here that kick is counted instead of starting a real
 * loop that would race these tests' own claims.
 */
const kicks = { count: 0 };
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => { kicks.count += 1; } } });
const setsRoute = await import("@/app/api/training/sets/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");
const runsRoute = await import("@/app/api/training/runs/route");
const stopRoute = await import("@/app/api/training/runs/[runId]/stop/route");
const resumeRoute = await import("@/app/api/training/runs/[runId]/resume/route");
const runRoute = await import("@/app/api/training/runs/[runId]/route");

const WORKER = "gpu";
const OWNER = "test-worker";
let generation = 0;

before(() => {
  generation = jobs.bootWorkerGeneration(WORKER);
});
after(() => {
  delete process.env.ZB_TRAINERS_DIR;
  delete process.env.ZB_MODELS_TSV;
});

function json(body, method = "POST") {
  return new Request("http://localhost/api/training", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
const ctx = (params) => ({ params: Promise.resolve(params) });

function clearLedger() {
  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE kind IN ('training', 'render-stage')").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'ltx-slot'").run();
}

function seedLabRun(output, mediaKind) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: output.ref, sha256: output.sha256, byteLength: output.byteLength, mediaKind } }), at, at, runId);
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, ?, 'fixture', ?, 'a world', 1, ?, ?)`,
  ).run(runId, mediaKind === "video" ? "t2v" : "image", "0".repeat(64), at, at);
  return runId;
}

/** A Bandwidth set of one 49-frame clip and one frame of it, both train; with `canvas`, her uploaded Back as a third (2026-09-29). */
async function bandwidthSet({ canvas = false } = {}) {
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const runId = seedLabRun(clip, "video");
  const clipItem = (await (await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "bndwdth on a rain rooftop" }), ctx({ setId: set.setId }))).json()).item;
  const frameItem = (await (await itemsRoute.POST(json({ kind: "take-frame", runId, frame: 12, caption: "bndwdth, close, neon light" }), ctx({ setId: set.setId }))).json()).item;
  assert.ok(clipItem && frameItem, "both items added");
  if (!canvas) return { set, clip, clipItem, frameItem, canvasItem: null };
  const sharp = (await import("sharp")).default;
  const back = { filename: "upload-back-1.png", subfolder: `character-library/${character.id}`, type: "output" };
  const bytes = await sharp({ create: { width: 96, height: 128, channels: 3, background: { r: 30, g: 60, b: 220 } } }).png().toBuffer();
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, back.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, back.subfolder, back.filename), bytes);
  await replaceManagedCharacterReference(character.id, { view: "back", ref: back, expectedCurrent: null });
  const canvasItem = (await (await itemsRoute.POST(json({ kind: "character-view", view: "back", expectedSha256: createHash("sha256").update(bytes).digest("hex"), caption: "bndwdth on a plain white ground, seen from behind" }), ctx({ setId: set.setId }))).json()).item;
  assert.ok(canvasItem, "her Canvas Back added");
  return { set, clip, clipItem, frameItem, canvasItem };
}

function preparedFake(calls) {
  return async (input) => {
    calls.push(input);
    return {
      requirementId: "external-trainer",
      planner: { action: "released", waitedMs: 0 },
      comfyRestart: { id: "restart-1", phase: "verified", policy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: new Date().toISOString() }, setBy: "hand", seconds: 3.2, issuedAt: new Date().toISOString(), verifiedAt: new Date().toISOString() },
      host: { availableGiB: 101.5, neededGiB: 81, frames: input.frames, waitedMs: 0 },
    };
  };
}

function deps(extra = {}) {
  return { heartbeatMs: 100, pollMs: 60, slotWaitMs: 50, readComfyAfter: async () => ({ policy: "studio" }), ...extra };
}

function claim(owner = OWNER) {
  return jobs.claimNextGpuJob({ workerName: WORKER, owner, generation, leaseMs: 30_000 });
}

/** A schema-faithful response from the verified audit reader; no-face remains advisory. */
async function auditReportFixture(setId, setDigest, recipeDigest) {
  const { readTrainingSet } = await import("@/lib/training/training-set-store");
  const item = readTrainingSet(setId).items.find((entry) => entry.kind === "take-frame");
  assert.ok(item);
  return {
    version: 1, status: "complete", setId, setDigest,
    recipeId: "ltx25-subject-smoke-30", recipeDigest,
    createdAt: "2026-09-30T00:00:00.000Z", workerSha256: "d".repeat(64),
    transform: {
      id: "aitk-ecee894-bucket-v1", trainerCommit: "ecee894ed2b1f3716d9d7326693061ec1a3105bb",
      bucketScriptSha256: "0c690491050606fd0c3692f8b1bdb3cf20aba2f53de747358afdb656c185372f",
      resolution: 723, divisibility: 32, pillowVersion: "fixture",
    },
    instrument: {
      status: "available", name: "buffalo_l", reason: null,
      models: {
        "det_10g.onnx": "5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91",
        "1k3d68.onnx": "df5c06b8a0c12e422b2ed8947b8869faa4105387f199c477af038aa01f9a45cc",
      },
    },
    items: [{
      itemId: item.itemId, position: item.position, kind: item.kind, role: item.role, bytesSha256: item.bytesSha256,
      status: "no-face", faces: [], reason: "No face was detected; orientation is unmeasured.",
      sourceSize: [1088, 1472], bucket: [608, 832], resize: [615, 832], crop: [3, 0],
      artifact: { file: `${String(item.position).padStart(4, "0")}-${item.bytesSha256.slice(0, 12)}.png`, sha256: "e".repeat(64), rgbSha256: "f".repeat(64), bytes: 123, width: 608, height: 832 },
    }],
  };
}

async function startRun(setId, recipeId = "ltx25-subject-smoke-30", setAuditSha256) {
  const response = await runsRoute.POST(json({ action: "start", setId, recipeId, setAuditSha256 }));
  const body = await response.json();
  assert.equal(response.status, 202, JSON.stringify(body));
  return body;
}

test("1. start: one queued GPU row, refused off the Spark, refused beside another training Run, refused when a train caption lost its trigger", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const unasked = await runsRoute.POST(json({ setId: set.setId, recipeId: "ltx25-subject-smoke-30" }));
  assert.equal(unasked.status, 400, "a run starts only on an explicit start command");

  process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
  resetRuntimePolicyCache();
  const offSpark = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }));
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  assert.equal(offSpark.status, 409);
  assert.match((await offSpark.json()).error, /only on the DGX Spark/);

  const kicked = kicks.count;
  const started = await startRun(set.setId);
  assert.equal(kicks.count, kicked + 1, "the start kicks the GPU loop, which runs on demand");
  const row = jobs.getJob(started.jobId);
  assert.equal(row.kind, "training");
  assert.equal(row.jobClass, "gpu");
  assert.equal(row.status, "queued");
  assert.equal(row.resourceType, "training-run");
  assert.equal(started.run.status, "queued");
  const { readTrainingSet } = await import("@/lib/training/training-set-store");
  assert.equal(started.run.setDigest, readTrainingSet(set.setId).digest, "the run froze the set's dataset hash");
  // Queued, with no slot yet: a direct heavy route is refused, and the status says why.
  const direct = gpuBusy.reserveDirectHeavyGpu(`direct:${randomUUID()}`, "a character render");
  assert.equal(direct.admitted, false);
  assert.equal(direct.reason, "A LoRA training run is using the GPU. Try again when it finishes.");
  assert.match(gpuBusy.gpuBusy(), /A LoRA training run is queued or training/);
  const again = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }));
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /one runs at a time/);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE kind = 'training' AND status = 'queued'").get().n, 1);

  const stillsOnly = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-stills-v1" }));
  assert.equal(stillsOnly.status, 409, "a stills recipe refuses a set that trains a clip");
  clearLedger();
  cockpitDb().prepare("UPDATE subject_training_set_items SET caption = 'no trigger here' WHERE set_id = ? AND position = 1").run(set.setId);
  const untriggered = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }));
  assert.equal(untriggered.status, 409);
  assert.match((await untriggered.json()).error, /Item 1's caption does not carry the trigger "bndwdth"/);
});

test("1a. Start binds only the selected server audit; not-run, stale, unavailable and no-face evidence never refuse admission", async () => {
  const { set } = await bandwidthSet();
  for (const [selected, status] of [[undefined, "not-run"], [auditSha.current, "current"], [auditSha.stale, "stale"], [auditSha.missing, "unavailable"], [42, "unavailable"]]) {
    clearLedger();
    const before = auditReads.length;
    const response = await runsRoute.POST(json({
      action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30", setAuditSha256: selected,
      setAudit: { status: "current", auditSha256: "9".repeat(64), report: { forged: true } },
    }));
    const body = await response.json();
    assert.equal(response.status, 202, JSON.stringify(body));
    assert.equal(auditReads.length, before + 1, "one selected-report read at Start");
    assert.deepEqual(auditReads.at(-1), { requestedSha: selected, setId: set.setId, setDigest: body.run.setDigest, recipeDigest: body.run.recipeDigest }, "the actual parser forwards only the identity, with frozen Run digests");
    const audit = body.run.record.setAudit;
    assert.equal(audit.status, status);
    assert.equal(audit.auditSha256, typeof selected === "string" ? selected : null);
    assert.deepEqual(jobs.getJob(body.jobId).payload.setAudit, audit, "the first job and Run bind the same verified snapshot");
    if (status === "current" || status === "stale") {
      assert.equal(audit.report.items[0].status, "no-face", "a warning reaches the Run without becoming a Start refusal");
      assert.equal(audit.report.setId, set.setId);
      assert.equal(audit.report.forged, undefined, "the client cannot submit a report as server evidence");
    }
    await stopRun(body.run.runId);
    assert.deepEqual(training.readTrainingRunView(body.run.runId).run.record.setAudit, audit, "queued Stop keeps the snapshot");
    assert.equal(auditReads.length, before + 1, "reads and Stop do not refresh the snapshot");
  }
});

test("1b. Worker record replacement cannot alter the Start audit or manufacture one for an older Run", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.current);
  const runId = started.run.runId;
  const frozenAudit = structuredClone(started.run.record.setAudit);
  const store = await import("@/lib/training/training-run-store");
  assert.equal(store.writeTrainingRunRecord(runId, "queued", { probe: "replacement reached writer", setAudit: { status: "not-run", auditSha256: null } }), true);
  assert.equal(store.readTrainingRun(runId).record.probe, "replacement reached writer");
  assert.deepEqual(store.readTrainingRun(runId).record.setAudit, frozenAudit, "replacement cannot change selected evidence");
  assert.equal(store.writeTrainingRunRecord(runId, "queued", { probe: "field omitted" }), true);
  assert.deepEqual(store.readTrainingRun(runId).record.setAudit, frozenAudit, "replacement cannot drop selected evidence");

  // Fixture for a pre-audit row: do not reinterpret absence as a new not-run claim.
  cockpitDb().prepare("UPDATE subject_training_runs SET record_json = ? WHERE run_id = ?").run(JSON.stringify({ legacy: true }), runId);
  assert.equal(Object.hasOwn(store.readTrainingRun(runId).record, "setAudit"), false);
  assert.equal(store.writeTrainingRunRecord(runId, "queued", { legacy: true, setAudit: frozenAudit }), true);
  assert.equal(Object.hasOwn(store.readTrainingRun(runId).record, "setAudit"), false, "the worker cannot retrospectively bind evidence");
  await stopRun(runId);
  const reads = auditReads.length;
  const resumed = await resumeRoute.POST(new Request("http://localhost", { method: "POST" }), ctx({ runId }));
  assert.equal(resumed.status, 202);
  const body = await resumed.json();
  assert.equal(Object.hasOwn(body.run.record, "setAudit"), false);
  assert.equal(Object.hasOwn(jobs.getJob(body.jobId).payload, "setAudit"), false);
  assert.equal(auditReads.length, reads, "legacy resume does not obtain a newer audit");
  clearLedger();
});

test("1c. A Set edit while audit reading waits does not substitute newer inputs for the Start snapshot", async () => {
  clearLedger();
  const { set, frameItem } = await bandwidthSet();
  const { readTrainingSet } = await import("@/lib/training/training-set-store");
  const itemRoute = await import("@/app/api/training/sets/[setId]/items/[itemId]/route");
  const before = readTrainingSet(set.setId);
  duringAuditRead = async () => {
    const response = await itemRoute.PATCH(json({ caption: "bndwdth beneath new blue light" }, "PATCH"), ctx({ setId: set.setId, itemId: frameItem.itemId }));
    assert.equal(response.status, 200);
  };
  try {
    const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.current);
    assert.notEqual(readTrainingSet(set.setId).digest, before.digest, "the independent Set edit reached its writer");
    assert.equal(started.run.setDigest, before.digest);
    assert.equal(started.run.manifest.items.find((item) => item.position === frameItem.position).caption, frameItem.caption);
    assert.equal(started.run.record.setAudit.status, "current", "current refers to the Run's frozen inputs");
    assert.equal(started.run.record.setAudit.report.setDigest, started.run.setDigest);
    assert.equal(jobs.getJob(started.jobId).payload.setDigest, started.run.setDigest);
    await stopRun(started.run.runId);
  } finally {
    duringAuditRead = null;
  }
});

test("2. the whole attempt: slot, guardian, hash-bound folder, supervisor, progress on the queue, TRAINING_BUSY, checkpoints and record, slot released", async () => {
  clearLedger();
  const { set, clip, frameItem, canvasItem } = await bandwidthSet({ canvas: true });
  const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.current);
  const frozenAudit = structuredClone(started.run.record.setAudit);
  const runId = started.run.runId;
  const job = claim();
  assert.equal(job.id, started.jobId);
  const calls = [];
  const seen = { slot: null, queue: null, busy: null, direct: null };
  const running = training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake(calls) }));
  await fx.waitFor(() => (jobs.getJob(job.id)?.result.progress?.step ?? 0) >= 5, { what: "training step 5" });
  assert.deepEqual(training.readTrainingRunView(runId).run.record.setAudit, frozenAudit, "running record retains the Start audit");
  seen.slot = lock.ltxSlotSnapshot();
  seen.queue = (await queueAdmin.renderQueueSnapshot()).items.find((item) => item.jobId === job.id);
  seen.busy = gpuBusy.gpuBusy();
  seen.direct = gpuBusy.reserveDirectHeavyGpu(`direct:${randomUUID()}`, "a character render");
  await running;

  assert.equal(seen.slot.promptId, `training:${job.id}`, "the heavy slot's owner is the training attempt");
  assert.equal(seen.queue.kind, "training");
  assert.equal(seen.queue.jobClass, "gpu");
  assert.match(seen.queue.shotLabel, /^Training Bandwidth · step \d+ of 30$/);
  assert.match(seen.busy, /Training Bandwidth is using the workstation/);
  assert.equal(seen.direct.admitted, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].frames, 49, "the guardian is asked for the run's largest bucket: the smoke recipe's 49-frame clips");

  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "succeeded", settled.lastError);
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot is released");
  const view = (await (await runRoute.GET(new Request("http://localhost"), ctx({ runId }))).json());
  assert.equal(view.run.status, "succeeded");
  const record = view.run.record;
  assert.deepEqual(record.setAudit, frozenAudit, "completion retains the full selected report");
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(view.run.runDir, "run-record.json"), "utf8")).setAudit, frozenAudit, "the exported Run record carries the same evidence");
  assert.equal(record.setDigest, started.run.setDigest);
  assert.equal(record.recipe.digest, training.recipeDigest((await import("@/lib/training/training-recipes")).trainingRecipe("ltx25-subject-smoke-30")));
  assert.equal(record.preflight.provenance.commit, fx.PINNED_COMMIT);
  assert.equal(record.preflight.provenance.venvLockSha256, createHash("sha256").update("torch==2.13.0+cu130\nfake==1\n").digest("hex"));
  const base = record.preflight.base.files.find((file) => file.role === "ltx-transformer");
  assert.equal(base.sha256, install.transformerSha256);
  assert.equal(base.verified, "sha256");
  assert.deepEqual(record.checkpoints.map((checkpoint) => [checkpoint.file, checkpoint.keys, checkpoint.keysMatchReference]), [
    ["lora.safetensors", 40, true], ["lora_000000010.safetensors", 40, true], ["lora_000000020.safetensors", 40, true],
  ]);
  for (const checkpoint of record.checkpoints) {
    assert.equal(checkpoint.sha256, createHash("sha256").update(await fs.readFile(checkpoint.path)).digest("hex"));
  }
  assert.equal(record.attempts.length, 1);
  assert.equal(record.attempts[0].outcome, "completed");
  assert.equal(record.attempts[0].exitCode, 0);
  assert.equal(record.attempts[0].launch.scope, "none", "ZB_TRAINER_OWN_SCOPE=0 in this suite, and the launch says so");
  assert.match(record.attempts[0].memorySeries.sha256, /^[0-9a-f]{64}$/);
  assert.ok(record.logPath.endsWith("train.log"));
  // The folder: dataset bytes as the set holds them, captions as typed.
  const runDir = view.run.runDir;
  const clipCopy = path.join(runDir, "dataset", "clips", `001-${clip.sha256.slice(0, 12)}.mp4`);
  assert.equal(createHash("sha256").update(await fs.readFile(clipCopy)).digest("hex"), clip.sha256);
  assert.equal(await fs.readFile(clipCopy.replace(/\.mp4$/, ".txt"), "utf8"), "bndwdth on a rain rooftop");
  const frameCopy = path.join(runDir, "dataset", "stills", `002-${frameItem.bytesSha256.slice(0, 12)}.png`);
  assert.equal(createHash("sha256").update(await fs.readFile(frameCopy)).digest("hex"), frameItem.bytesSha256);
  // Her Canvas Back (a character-view item): read from its Lab-store copy, re-hashed, a still like any other.
  const canvasCopy = path.join(runDir, "dataset", "stills", `003-${canvasItem.bytesSha256.slice(0, 12)}.png`);
  assert.equal(createHash("sha256").update(await fs.readFile(canvasCopy)).digest("hex"), canvasItem.bytesSha256);
  assert.equal(await fs.readFile(canvasCopy.replace(/\.png$/, ".txt"), "utf8"), "bndwdth on a plain white ground, seen from behind");
  const config = JSON.parse(await fs.readFile(path.join(runDir, "config.json"), "utf8"));
  assert.equal(config.config.process[0].trigger_word, null, "nothing is prepended to a caption");
  assert.deepEqual(config.config.process[0].datasets.map((dataset) => dataset.num_frames), [1, 49]);
});

test("2b. completion is the files: the supervisor's word without the final checkpoint on disk is a failure", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  const job = claim();
  const launch = async (input) => {
    const launched = await processes.launchTrainerSupervisor(input);
    await fx.waitFor(async () => (await fs.readFile(path.join(input.runDir, "DONE"), "utf8").catch(() => "")).includes("completed"), { what: "DONE" });
    await fs.rm(path.join(input.runDir, "output", "lora", "lora.safetensors"));
    return launched;
  };
  await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]), launch }));
  const settled = jobs.getJob(started.jobId);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /final checkpoint is not on disk/);
});

test("3. a guardian refusal starts nothing: no folder, no supervisor, the Run failed in the row's words, the slot released", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.stale);
  const job = claim();
  let launched = 0;
  const refuse = async () => {
    throw new ExternalTrainerRefusal("The pool has 40.0 GiB available after ComfyUI was emptied and the planner released, and a 49-frame run needs 81 GiB. Nothing was started.", "host-memory", { availableGiB: 40 });
  };
  await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: refuse, launch: async () => { launched += 1; throw new Error("never"); } }));
  const settled = jobs.getJob(started.jobId);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /Refused before anything was started\. The pool has 40\.0 GiB/);
  assert.equal(settled.result.refusal.stage, "guardian");
  assert.equal(settled.result.refusal.guardianStage, "host-memory");
  assert.equal(launched, 0, "no supervisor");
  await assert.rejects(fs.access(started.run.runDir), "no run folder");
  assert.equal(lock.ltxSlotSnapshot(), null);
  assert.equal(training.readTrainingRunView(started.run.runId).run.status, "failed");
  assert.deepEqual(training.readTrainingRunView(started.run.runId).run.record.setAudit, started.run.record.setAudit, "guardian refusal keeps the selected stale report");
});

test("4. a non-empty run folder is refused without a resume, before the guardian; a drifted trainer commit too", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  await fs.mkdir(path.join(started.run.runDir, "output", "lora"), { recursive: true });
  await fs.writeFile(path.join(started.run.runDir, "output", "lora", "lora_000000010.safetensors"), "a leftover");
  const calls = [];
  await training.runTrainingJob(claim(), { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake(calls) }));
  const settled = jobs.getJob(started.jobId);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /is not empty\. ai-toolkit resumes from any checkpoint left in its save folder/);
  assert.equal(settled.result.refusal.stage, "preflight");
  assert.equal(calls.length, 0, "the guardian was never asked: nothing was emptied or released");

  clearLedger();
  await fs.writeFile(path.join(install.aitk, "src", ".git", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
  try {
    const next = await startRun(set.setId);
    await training.runTrainingJob(claim(), { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake(calls) }));
    assert.match(jobs.getJob(next.jobId).lastError, /not the pinned ecee894 that G0 measured/);
    assert.equal(calls.length, 0);
  } finally {
    await fs.writeFile(path.join(install.aitk, "src", ".git", "HEAD"), `${fx.PINNED_COMMIT}\n`);
  }
});

test("4b. Lightricks' trainer: an item whose bucket cannot be fitted is refused at the preflight, before the guardian", async () => {
  // Run 1ff05283 (2026-11-13): a bucket that is not the picture's shape is centre-cropped by the vendor without a word.
  // The buckets are fitted to the recorded sizes (lib/training/ltx-buckets.ts), so an item with none is refused, never guessed.
  clearLedger();
  const { LTX_TRAINER_PINNED_COMMIT } = await import("@/lib/training/trainer-backends");
  const ltx = path.join(install.trainers, "ltx-trainer-1.6.2");
  const scripts = path.join(ltx, "src", "LTX-2", "packages", "ltx-trainer", "scripts");
  await fs.mkdir(path.join(ltx, "venv", "bin"), { recursive: true });
  await fs.mkdir(path.join(ltx, "src", "LTX-2", ".git"), { recursive: true });
  await fs.mkdir(scripts, { recursive: true });
  await fs.writeFile(path.join(ltx, "venv", "bin", "python"), "");
  await fs.writeFile(path.join(ltx, "src", "LTX-2", ".git", "HEAD"), `${LTX_TRAINER_PINNED_COMMIT}\n`);
  await fs.writeFile(path.join(ltx, "src", "LTX-2", "uv.lock"), "fake\n");
  for (const script of ["train.py", "preprocess.py"]) await fs.writeFile(path.join(scripts, script), "");

  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const portrait = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", width: 768, height: 1024, frames: 9, audio: false });
  const item = (await (await itemsRoute.POST(json({ kind: "take-frame", runId: seedLabRun(portrait, "video"), frame: 4, caption: "bndwdth stands, full body" }), ctx({ setId: set.setId }))).json()).item;
  assert.ok(item, "the frame was added");
  cockpitDb().prepare("UPDATE subject_training_set_items SET source_json = json_set(source_json, '$.width', NULL, '$.height', NULL) WHERE item_id = ?").run(item.itemId);

  const started = await startRun(set.setId, "ltx25-official-smoke-30");
  const calls = [];
  await training.runTrainingJob(claim(), { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake(calls) }));
  const settled = jobs.getJob(started.jobId);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /Item 1 records no picture size, so Lightricks' trainer's bucket cannot be fitted to it/);
  assert.equal(settled.result.refusal.stage, "preflight");
  assert.equal(calls.length, 0, "the guardian was never asked");
  clearLedger();
});

test("5. stop at the next checkpoint, then resume on purpose: the second attempt trains on from the checkpoint in the same folder", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.12, load_s: 0.4 });
  try {
    const { set } = await bandwidthSet();
    const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.current);
    const frozenAudit = structuredClone(started.run.record.setAudit);
    const reads = auditReads.length;
    const runId = started.run.runId;
    const first = claim();
    const running = training.runTrainingJob(first, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]) }));
    await fx.waitFor(() => jobs.getJob(first.id)?.result.launch, { what: "the launch" });
    const stop = await stopRoute.POST(json({ mode: "checkpoint" }), ctx({ runId }));
    assert.equal(stop.status, 200);
    await running;
    const stopped = jobs.getJob(first.id);
    assert.equal(stopped.status, "stopped", stopped.lastError);
    assert.equal(stopped.result.outcome, "stopped-at-checkpoint");
    assert.equal(training.readTrainingRunView(runId).run.status, "stopped");
    assert.deepEqual(training.readTrainingRunView(runId).run.record.setAudit, frozenAudit);
    assert.deepEqual(stopped.result.checkpoints.map((checkpoint) => checkpoint.file), ["lora_000000010.safetensors"]);

    process.env.FAKE_AITK = JSON.stringify({ step_s: 0.02 });
    const kicked = kicks.count;
    const resumed = await resumeRoute.POST(new Request("http://localhost", { method: "POST" }), ctx({ runId }));
    assert.equal(resumed.status, 202);
    assert.equal(kicks.count, kicked + 1, "the resume kicks the GPU loop too");
    const second = claim();
    assert.equal(second.id, (await resumed.json()).jobId);
    assert.deepEqual(second.payload.setAudit, frozenAudit, "resume binds the original Start evidence");
    assert.equal(auditReads.length, reads, "resume never reads a newer selected or latest report");
    await training.runTrainingJob(second, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]) }));
    const done = jobs.getJob(second.id);
    assert.equal(done.status, "succeeded", done.lastError);
    const log = await fs.readFile(path.join(started.run.runDir, "train.log"), "utf8");
    assert.match(log, /Found step 10 in metadata, starting from there/, "ai-toolkit resumed from the checkpoint the first attempt left");
    await fs.access(path.join(started.run.runDir, "attempts", first.id, "result.json"));
    const record = training.readTrainingRunView(runId).run.record;
    assert.deepEqual(record.setAudit, frozenAudit, "the report survives attempt archiving and completion");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(started.run.runDir, "run-record.json"), "utf8")).setAudit, frozenAudit);
    assert.equal(auditReads.length, reads);
    assert.deepEqual(record.attempts.map((attempt) => [attempt.mode, attempt.outcome]), [["start", "stopped-at-checkpoint"], ["resume", "completed"]]);
    const again = await resumeRoute.POST(new Request("http://localhost", { method: "POST" }), ctx({ runId }));
    assert.equal(again.status, 409, "a finished run is not resumed");
  } finally {
    delete process.env.FAKE_AITK;
  }
});

test("6. a claimed training Run's lease is the card: no second claim, and after its lease lapses only it is claimable, never the render behind it", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  const first = claim();
  assert.equal(first.id, started.jobId);
  const later = new Date(Date.now() + 1000).toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'render-stage', 'gpu', 'queued', 'p1', 's1', 'clip', '{"engine":"ltx"}', '{}', ?, ?)`,
  ).run(randomUUID(), later, later);
  assert.equal(claim("another-worker"), null, "a second claim gets nothing while the training lease is fresh");
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'running', lease_expires_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), first.id);
  const reclaimed = claim("successor");
  assert.equal(reclaimed?.id, first.id, "the successor re-attaches to the training Run");
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), first.id);
  cockpitDb().prepare("UPDATE cockpit_jobs SET created_at = '2000-01-01T00:00:00.000Z' WHERE kind = 'render-stage'").run();
  assert.equal(claim("successor-2")?.id, first.id, "even an OLDER queued render is not claimed while a trainer may hold the pool");
  clearLedger();
});

test("7. the owner renews the slot while it trains; a slot silent for 20 minutes is released", async () => {
  clearLedger();
  const owner = `training:${randomUUID()}`;
  const t0 = Date.now();
  assert.equal(lock.claimLtxSlotGuarded(owner, "Training Bandwidth", t0).claimed, true);
  assert.equal(lock.ltxInFlight(t0 + 19 * 60_000)?.promptId, owner, "held inside the window");
  assert.equal(lock.renewLtxSlot(owner, t0 + 19 * 60_000), true);
  assert.equal(lock.ltxInFlight(t0 + 38 * 60_000)?.promptId, owner, "a renewal moves the window");
  assert.equal(lock.ltxInFlight(t0 + 39 * 60_000 + 1), null, "twenty silent minutes release it");
  assert.equal(lock.ltxSlotSnapshot(), null);

  const { set } = await bandwidthSet();
  await startRun(set.setId);
  const job = claim();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.1 });
  try {
    const running = training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]) }));
    await fx.waitFor(() => lock.ltxSlotSnapshot()?.promptId === `training:${job.id}`, { what: "the slot" });
    const firstBeat = lock.ltxSlotSnapshot().heartbeatAt;
    await fx.waitFor(() => (lock.ltxSlotSnapshot()?.heartbeatAt ?? 0) > firstBeat, { what: "a renewal" });
    await running;
  } finally {
    delete process.env.FAKE_AITK;
  }
});

test("8. a supervisor that died without DONE is an orphan: the attempt fails; the reaper kills a recorded group, never a recycled pid", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.2 });
  try {
    const job = claim();
    const running = training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]) }));
    const launch = await fx.waitFor(() => jobs.getJob(job.id)?.result.launch, { what: "the launch" });
    await fx.waitFor(() => (jobs.getJob(job.id)?.result.progress?.step ?? 0) >= 1, { what: "a step" });
    process.kill(launch.pid, "SIGKILL");
    await running;
    const settled = jobs.getJob(started.jobId);
    assert.equal(settled.status, "failed");
    assert.equal(settled.result.outcome, "orphaned");
    assert.match(settled.lastError, /wrote no DONE line/);
  } finally {
    delete process.env.FAKE_AITK;
  }
  // The reaper, by group and start tick only.
  const child = spawn("python3", ["-c", "import time; time.sleep(60)"], { detached: true, stdio: "ignore" });
  const ticks = processes.processStartTicks(child.pid);
  assert.equal(processes.reapOrphanTrainer({ pid: child.pid, pgid: child.pid, startTicks: ticks + 1 }), "gone", "a pid whose start tick differs is not the trainer");
  assert.equal(fx.alive(child.pid), true);
  assert.equal(processes.reapOrphanTrainer({ pid: child.pid, pgid: child.pid, startTicks: ticks }), "reaped");
  await fx.waitFor(() => !fx.alive(child.pid), { what: "the reaped group" });
});

/*
 * A STOP BEFORE THE TRAINER STARTS LAUNCHES NOTHING (review of 2026-09-28).
 * Between the claim and the spawn lie the slot wait, the preflight, the
 * guardian (the planner's release alone can wait half an hour) and the folder.
 * A Stop pressed in any of them used to be read only during the slot wait and
 * just before the preflight, so a checkpoint Stop pressed while the guardian
 * worked loaded the model and trained to its first checkpoint (250 steps: up
 * to 2.8 h at 121 frames) with every render and deploy blocked behind it.
 * Each window below is one test, so each check is held on its own.
 */
const { preflightTrainingRun, materializeTrainingRun } = await import("@/lib/training/training-materialize-server");

async function stopRun(runId, mode = "checkpoint") {
  const response = await stopRoute.POST(json({ mode }), ctx({ runId }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  return response.json();
}

/** A launch that counts, and still starts the real supervisor, so a missing guard shows as a launch rather than a hang. */
function countedLaunch(calls) {
  return async (input) => {
    calls.push(input);
    return processes.launchTrainerSupervisor(input);
  };
}

function assertStoppedBeforeStart(jobId, runId) {
  const settled = jobs.getJob(jobId);
  assert.equal(settled.status, "stopped", settled.lastError);
  assert.equal(settled.result.outcome, "stopped-before-start");
  assert.equal(training.readTrainingRunView(runId).run.status, "stopped");
  assert.deepEqual(training.readTrainingRunView(runId).run.record.setAudit, settled.payload.setAudit, "Stop preserves the Start audit in every pre-launch window");
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_kv WHERE key = ?").get(`training.stop-mode:${jobId}`).n, 0, "the attempt's stop mode went with it");
  return settled;
}

test("9. a Stop while another holder keeps the slot settles at once: nothing prepared or launched, the holder's slot untouched", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  const job = claim();
  const holder = `direct:${randomUUID()}`;
  assert.equal(lock.claimLtxSlotGuarded(holder, "a character render", Date.now()).claimed, true);
  const prepared = [];
  const launched = [];
  const running = training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake(prepared), launch: countedLaunch(launched) }));
  try {
    await fx.waitFor(() => jobs.getJob(job.id)?.status === "running", { what: "the attempt waiting for the slot" });
    await stopRun(started.run.runId);
    // Settled while the other holder still holds the slot: the Stop does not wait for the card.
    await fx.waitFor(() => jobs.getJob(job.id)?.status === "stopped", { timeoutMs: 3_000, what: "the Stop honoured during the slot wait" });
    assert.equal(lock.ltxSlotSnapshot()?.promptId, holder, "the other holder's slot is untouched");
  } finally {
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'ltx-slot'").run();
    await running;
  }
  assertStoppedBeforeStart(job.id, started.run.runId);
  assert.equal(prepared.length, 0, "the guardian was never asked");
  assert.equal(launched.length, 0, "no trainer");
});

test("10. a Stop after the claim and before the preflight: the preflight never runs", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  const job = claim();
  assert.equal(job.status, "claimed");
  await stopRun(started.run.runId);
  const preflights = [];
  const prepared = [];
  const launched = [];
  const preflight = async (...args) => {
    preflights.push(args);
    return preflightTrainingRun(...args);
  };
  await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ preflight, prepare: preparedFake(prepared), launch: countedLaunch(launched) }));
  assertStoppedBeforeStart(job.id, started.run.runId);
  assert.equal(preflights.length, 0, "the preflight (which hashes the base transformer) never ran");
  assert.equal(prepared.length, 0);
  assert.equal(launched.length, 0);
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot is released");
});

test("11. a Stop during the preflight: the guardian is never asked, so ComfyUI and the planner are left alone", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId);
  const job = claim();
  const prepared = [];
  const launched = [];
  const preflight = async (...args) => {
    const result = await preflightTrainingRun(...args);
    await stopRun(started.run.runId);
    return result;
  };
  await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ preflight, prepare: preparedFake(prepared), launch: countedLaunch(launched) }));
  assertStoppedBeforeStart(job.id, started.run.runId);
  assert.equal(prepared.length, 0, "the guardian was never asked: nothing restarted, nothing released");
  assert.equal(launched.length, 0);
  await assert.rejects(fs.access(started.run.runDir), "no run folder");
  assert.equal(lock.ltxSlotSnapshot(), null);
});

test("12. a checkpoint Stop while the guardian works launches nothing and writes no folder; the record keeps what the guardian did", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.05 });
  try {
    const { set } = await bandwidthSet();
    const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.missing);
    const job = claim();
    const guardianCalls = [];
    const inner = preparedFake(guardianCalls);
    const prepare = async (input) => {
      await stopRun(started.run.runId, "checkpoint");
      return inner(input);
    };
    const launched = [];
    await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare, launch: countedLaunch(launched) }));
    const settled = assertStoppedBeforeStart(job.id, started.run.runId);
    assert.equal(launched.length, 0, "the trainer was never launched");
    assert.equal(settled.result.checkpoints, undefined, "no checkpoint was trained");
    await assert.rejects(fs.access(started.run.runDir), "no run folder was written");
    assert.equal(guardianCalls.length, 1);
    const record = training.readTrainingRunView(started.run.runId).run.record;
    assert.equal(record.attempts.length, 1);
    assert.equal(record.attempts[0].outcome, "stopped-before-start");
    assert.equal(record.attempts[0].guardian.comfyRestart.id, "restart-1", "the record says ComfyUI was restarted for it");
    assert.equal(lock.ltxSlotSnapshot(), null, "the slot is released");
  } finally {
    delete process.env.FAKE_AITK;
  }
});

test("13. a Stop while the run folder is written: the trainer is never launched", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.05 });
  try {
    const { set } = await bandwidthSet();
    const started = await startRun(set.setId);
    const job = claim();
    const materialize = async (...args) => {
      const result = await materializeTrainingRun(...args);
      await stopRun(started.run.runId);
      return result;
    };
    const launched = [];
    await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]), materialize, launch: countedLaunch(launched) }));
    const settled = assertStoppedBeforeStart(job.id, started.run.runId);
    assert.equal(launched.length, 0, "the trainer was never launched");
    await assert.rejects(fs.access(path.join(started.run.runDir, "supervisor.pid")), "no supervisor");
    assert.equal(settled.result.checkpoints, undefined);
    assert.equal(training.readTrainingRunView(started.run.runId).run.record.attempts[0].outcome, "stopped-before-start");
    assert.equal(lock.ltxSlotSnapshot(), null);
  } finally {
    delete process.env.FAKE_AITK;
  }
});

test("14. a Stop on a queued attempt stops it at once, with no worker: nothing left to claim, the card free", async () => {
  clearLedger();
  const { set } = await bandwidthSet();
  const started = await startRun(set.setId, "ltx25-subject-smoke-30", auditSha.stale);
  assert.match(gpuBusy.gpuBusy() ?? "", /training/i, "queued, it holds the card");
  const body = await stopRun(started.run.runId);
  assert.equal(body.jobId, started.jobId);
  assert.equal(body.run.status, "stopped");
  assert.deepEqual(body.run.record.setAudit, started.run.record.setAudit);
  const row = jobs.getJob(started.jobId);
  assert.equal(row.status, "stopped");
  assert.equal(row.lastError, "Stopped before it started.");
  assert.ok(row.finishedAt);
  assert.equal(training.readTrainingRunView(started.run.runId).run.status, "stopped");
  assert.equal(claim(), null, "nothing is left for a worker to claim");
  assert.doesNotMatch(gpuBusy.gpuBusy() ?? "", /training/i);
  const direct = gpuBusy.reserveDirectHeavyGpu(`direct:${randomUUID()}`, "a character render");
  assert.equal(direct.admitted, true, direct.reason);
  direct.lease.release();
});

test("15. the watchdog's pool: with no test override the Cockpit's spec names no meminfoPath, so its supervisor reads /proc/meminfo; ZB_TEST_TRAINER_MEMINFO moves it under node --test only", async () => {
  const { supervisorMeminfoOverride } = training;
  assert.deepEqual(supervisorMeminfoOverride({}), {}, "no override: the spec names nothing and the supervisor reads /proc/meminfo");
  assert.deepEqual(supervisorMeminfoOverride({ ZB_TEST_TRAINER_MEMINFO: "/tmp/fake-meminfo" }), {}, "the variable alone, outside node --test, never moves a real trainer's watchdog");
  assert.deepEqual(supervisorMeminfoOverride({ NODE_TEST_CONTEXT: "child-v8", ZB_TEST_TRAINER_MEMINFO: " " }), {}, "a blank override is none");
  assert.deepEqual(supervisorMeminfoOverride({ NODE_TEST_CONTEXT: "child-v8", ZB_TEST_TRAINER_MEMINFO: "/tmp/fake-meminfo" }), { meminfoPath: "/tmp/fake-meminfo" });

  // The spec the runner itself writes, read at the launch, which launches nothing.
  const sandboxMeminfo = process.env.ZB_TEST_TRAINER_MEMINFO;
  assert.ok(sandboxMeminfo, "tests/setup.mjs names the sandbox meminfo");
  const specs = [];
  const capture = async ({ runDir }) => {
    specs.push(JSON.parse(await fs.readFile(path.join(runDir, "supervisor-spec.json"), "utf8")));
    throw new processes.TrainerLaunchError("This test reads the spec and launches nothing.");
  };
  try {
    for (const override of [null, sandboxMeminfo]) {
      clearLedger();
      if (override === null) delete process.env.ZB_TEST_TRAINER_MEMINFO;
      else process.env.ZB_TEST_TRAINER_MEMINFO = override;
      const { set } = await bandwidthSet();
      const started = await startRun(set.setId);
      const job = claim();
      await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, deps({ prepare: preparedFake([]), launch: capture }));
      assert.equal(jobs.getJob(started.jobId).status, "failed", "settled as spawn-failed");
      assert.equal(lock.ltxSlotSnapshot(), null);
    }
  } finally {
    process.env.ZB_TEST_TRAINER_MEMINFO = sandboxMeminfo;
  }
  assert.equal(specs.length, 2);
  assert.equal(Object.hasOwn(specs[0], "meminfoPath"), false, "with no override the spec names no meminfoPath: the supervisor's own /proc/meminfo");
  assert.equal(specs[0].watchdogGiB, 8, "the floor is the Cockpit's own");
  assert.equal(specs[1].meminfoPath, sandboxMeminfo, "a test's supervisor reads its sandbox file");
  assert.equal(specs[1].watchdogGiB, 8, "at the same floor");
});
