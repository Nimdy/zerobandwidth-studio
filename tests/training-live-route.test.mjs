/**
 * THE LIVE READ AND THE PREVIEWS' BYTES (Training Studio B14, B15, B17, B24;
 * issue #181), over a whole attempt through the GPU worker's runner: the real
 * supervisor over the fake trainer (ai-toolkit's formats and sampling) under
 * the fake Spark install.
 *
 * What is held:
 *   1. while it trains: the live read's loss series is ai-toolkit's numbers
 *      step by step, a poll with the handed-back cursors returns only what is
 *      new, an unchanged ETag is answered 304, the checkpoints the runner has
 *      hashed carry their SHA-256 (hashed in the runner's poll loop, never by
 *      the read), the estimate says its basis, and the waiting Lab render is
 *      "behind" with its package's median;
 *   2. settled: the record keeps the loss series and every preview by hash,
 *      equal to the files; a live read on the settled folder changes no byte,
 *      no mtime and no row; the first poll's memory is whole;
 *   3. a preview's bytes are served by the SHA-256 recorded for them, with
 *      immutable caching; a file whose bytes changed is 409, never served
 *      under its old hash; an unknown hash is 404;
 *   4. a stop now, then a resume: each attempt's launch, start and last step
 *      from its own lines, the steps run and thrown away, and the seam.
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - the sample route serving without re-hashing: test 3 fails (the changed
 *     file is served);
 *   - readTrainingLive writing a cache file into the run folder: test 2 fails
 *     (and 1, 3 and 4 with it: a read that writes breaks the run folder);
 *   - the runner's poll-loop inspection removed: test 1 fails (no checkpoint
 *     carries a SHA-256 while it trains).
 * Break-tested 2026-09-28 (review of the Studio), seen red, restored:
 *   - a queued resume read from step 0 (no kept checkpoint as its start):
 *     test 4 fails (30 steps, 4 preview points, 3 saves);
 *   - the live read not telling the narration that the refused attempt was a
 *     Resume: test 5 fails (its words point at a new Start from step 0).
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
process.env.ZB_TRAINER_OWN_SCOPE = "0";
process.env.COMFY_URL = "http://127.0.0.1:9";
const fx = await import("./training-fixtures.mjs");
await fx.fakeSparkInstall();
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter } = await import("@/lib/projects/character-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const training = await import("@/lib/training/training-job-server");
const { PREVIEW_HOUSE } = await import("@/lib/training/training-preview-plan");
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const setsRoute = await import("@/app/api/training/sets/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");
const runsRoute = await import("@/app/api/training/runs/route");
const stopRoute = await import("@/app/api/training/runs/[runId]/stop/route");
const resumeRoute = await import("@/app/api/training/runs/[runId]/resume/route");
const liveRoute = await import("@/app/api/training/runs/[runId]/live/route");
const { ExternalTrainerRefusal } = await import("@/lib/projects/model-residency");
const sampleRoute = await import("@/app/api/training/runs/[runId]/samples/[sha256]/route");

const WORKER = "gpu";
const OWNER = "live-route-worker";
let generation = 0;
before(() => {
  generation = jobs.bootWorkerGeneration(WORKER);
});

const json = (body) => new Request("http://localhost/api/training", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (params) => ({ params: Promise.resolve(params) });
const CONTEXT = () => ({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
const DEPS = () => ({
  heartbeatMs: 100, pollMs: 50, slotWaitMs: 50, readComfyAfter: async () => ({ policy: "studio" }),
  prepare: async (input) => ({
    requirementId: "external-trainer", planner: { action: "released", waitedMs: 0 },
    comfyRestart: { id: "restart-1", phase: "verified", policy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: new Date().toISOString() }, setBy: "hand", seconds: 1, issuedAt: new Date().toISOString(), verifiedAt: new Date().toISOString() },
    host: { availableGiB: 101.5, neededGiB: 81, frames: input.frames, waitedMs: 0 },
  }),
});

function clearLedger() {
  cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE kind IN ('training', 'render-stage') OR (resource_type = 'lab-run' AND status IN ('queued', 'admitting'))").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'ltx-slot'").run();
}

function seedLabRun({ output = null, status = "succeeded", packageId = "ltx25-lab-t2v-two-stage", seconds = 294, createdAt = new Date().toISOString() }) {
  const runId = randomUUID();
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(runId, runId, createdAt, createdAt);
  if (status === "succeeded") {
    const started = new Date(Date.parse(createdAt) + 1000).toISOString();
    const finished = new Date(Date.parse(started) + seconds * 1000).toISOString();
    db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
      .run(JSON.stringify({ workflowPackageOutput: output ? { ref: output.ref, sha256: output.sha256, byteLength: output.byteLength, mediaKind: "video" } : { ref: { filename: "x.mp4", subfolder: "lab", type: "output" }, sha256: "0".repeat(64), byteLength: 1, mediaKind: "video" } }), started, finished, runId);
  } else {
    db.prepare("UPDATE cockpit_jobs SET status = 'queued' WHERE id = ?").run(runId);
  }
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, 't2v', ?, ?, 'a world', 1, ?, ?)`,
  ).run(runId, packageId, "0".repeat(64), createdAt, createdAt);
  return runId;
}

async function startedRun(recipeId = "ltx25-subject-smoke-30") {
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const runId = seedLabRun({ output: clip, packageId: "ltx25-lab-i2v-two-stage" });
  await itemsRoute.POST(json({ kind: "take-frame", runId, frame: 12, caption: "bndwdth, close, neon light" }), ctx({ setId: set.setId }));
  const plan = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: [{ index: 0, prompt: "bndwdth in the matrix", seed: 424242, label: "matrix", purpose: "held-out", source: "typed" }, { index: 1, prompt: "bndwdth in the rave", seed: 77, label: "rave", purpose: "held-out", source: "typed" }] };
  const response = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId, previewPlan: plan }));
  assert.equal(response.status, 202, JSON.stringify(await response.clone().json()));
  return (await response.json()).run;
}

async function live(runId, cursors = null, headers = {}) {
  const query = cursors ? `?${new URLSearchParams(Object.entries(cursors).map(([key, value]) => [key, String(value)]))}` : "";
  return liveRoute.GET(new Request(`http://localhost/api/training/runs/${runId}/live${query}`, { headers }), ctx({ runId }));
}

let settledRun = null;

test("1. while it trains: ai-toolkit's loss step by step, cursors, 304, checkpoints hashed by the runner, the estimate, the queue", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.08, sample_s: 0.05, load_s: 0.2 });
  try {
    // A finished Lab Run of the package, so the queue has a median to quote.
    seedLabRun({ seconds: 294 });
    seedLabRun({ seconds: 300 });
    const run = await startedRun();
    const job = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    const waiting = seedLabRun({ status: "queued", createdAt: new Date(Date.now() + 1000).toISOString() });
    const running = training.runTrainingJob(job, CONTEXT(), DEPS());
    await fx.waitFor(async () => (await (await live(run.runId)).json()).series.length >= 12, { what: "step 12", timeoutMs: 30_000 });
    const first = await (await live(run.runId)).json();
    assert.equal(first.run.status, "running");
    assert.equal(first.eta.label, "estimate");
    assert.match(first.eta.arithmetic, /steps ×/);
    assert.ok(first.series.every((row, index) => row.step === index + 1 && row.loss === Number((0.4312 - index * 0.001).toExponential(3))), "the fake's printed loss, step by step");
    assert.equal(first.now.kind === "training" || first.now.kind === "previewing" || first.now.kind === "saving", true, first.now.kind);
    assert.equal(first.provenance.samples.startsWith("preview:"), true);
    const behind = first.queue.behind.find((row) => row.jobId === waiting);
    assert.ok(behind, "the Lab render queued after it waits behind it");
    assert.equal(behind.estimateS, 297, "the median of the package's finished Runs (294 s and 300 s)");
    assert.match(behind.basis, /lab medians/);
    assert.deepEqual(first.queue.ahead, [], "a running training row has nothing ahead of it");

    // Only what is new past the cursors.
    const again = await (await live(run.runId, first.cursors)).json();
    assert.ok(again.series.every((row) => row.step > first.series.at(-1).step), "no step twice");
    assert.ok(again.cursors.series >= first.cursors.series);

    // The runner hashes each checkpoint as it lands; the read carries it.
    const hashed = await fx.waitFor(async () => {
      const body = await (await live(run.runId)).json();
      return body.checkpoints.find((checkpoint) => checkpoint.file === "lora_000000010.safetensors" && checkpoint.sha256);
    }, { what: "checkpoint 10 hashed while training", timeoutMs: 30_000 });
    assert.equal(hashed.keys, 40);
    assert.equal(hashed.complete, true);
    assert.ok(jobs.getJob(job.id).result.checkpointsLive.some((entry) => entry.file === "lora_000000010.safetensors" && entry.inspectedAt), "hashed in the runner's poll loop");
    await running;
    assert.equal(jobs.getJob(job.id).status, "succeeded", jobs.getJob(job.id).lastError);

    // An unchanged answer: 304 to its own ETag.
    const settledAnswer = await live(run.runId);
    const etag = settledAnswer.headers.get("etag");
    assert.ok(etag);
    const unchanged = await live(run.runId, null, { "if-none-match": etag });
    assert.equal(unchanged.status, 304);
    settledRun = run;
  } finally {
    delete process.env.FAKE_AITK;
  }
});

test("2. settled: the record keeps the loss and the previews, equal to the files; a read changes no byte, mtime or row", async () => {
  assert.ok(settledRun, "test 1 ran");
  const view = training.readTrainingRunView(settledRun.runId);
  const record = view.run.record;
  const dir = settledRun.runDir;
  const series = await fx.readJsonl(path.join(dir, "series.jsonl"));
  assert.deepEqual(record.streams.lossSeries.points.map((point) => [point[1], point[2]]), series.map((row) => [row.step, row.loss]));
  assert.equal(record.streams.files.series.sha256, createHash("sha256").update(await fs.readFile(path.join(dir, "series.jsonl"))).digest("hex"));
  const samples = await fx.readJsonl(path.join(dir, "samples.jsonl"));
  assert.deepEqual(record.streams.samples.map((row) => row.sha256), samples.map((row) => row.sha256));
  assert.deepEqual([...new Set(samples.map((row) => row.step))], [0, 10, 20, 30]);

  // A read on a settled run folder: every file's bytes and mtime, and every row, unchanged.
  const walk = async (folder, out = {}) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full, out);
      else {
        const stat = await fs.stat(full);
        out[full] = `${stat.mtimeMs}:${createHash("sha256").update(await fs.readFile(full)).digest("hex")}`;
      }
    }
    return out;
  };
  const rows = () => JSON.stringify([
    cockpitDb().prepare("SELECT * FROM cockpit_jobs ORDER BY id").all(),
    cockpitDb().prepare("SELECT * FROM subject_training_runs ORDER BY run_id").all(),
    cockpitDb().prepare("SELECT * FROM cockpit_kv ORDER BY key").all(),
  ]);
  const beforeFiles = await walk(dir);
  const beforeRows = rows();
  const body = await (await live(settledRun.runId)).json();
  await live(settledRun.runId, body.cursors);
  await live(settledRun.runId, null);
  const full = await (await liveRoute.GET(new Request(`http://localhost/api/training/runs/${settledRun.runId}/live?full=1`), ctx({ runId: settledRun.runId }))).json();
  assert.deepEqual(await walk(dir), beforeFiles, "no byte and no mtime changed");
  assert.equal(rows(), beforeRows, "no row changed");
  assert.equal(body.now.kind, "done");
  assert.equal(body.eta, null, "no estimate for a finished run");
  assert.ok(body.memory.length >= 1 && body.memory.every((point) => point.memTotalMiB > 0));
  assert.ok(full.memory.length >= 1);
  assert.equal(body.checkpoints.find((checkpoint) => checkpoint.file === "lora.safetensors").sha256.length, 64);
});

test("3. a preview's bytes by the hash recorded for them; a changed file is 409; an unknown hash is 404", async () => {
  assert.ok(settledRun, "test 1 ran");
  const samples = await fx.readJsonl(path.join(settledRun.runDir, "samples.jsonl"));
  const sample = samples[0];
  const answer = await sampleRoute.GET(new Request("http://localhost"), ctx({ runId: settledRun.runId, sha256: sample.sha256 }));
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("content-type"), "image/png");
  assert.equal(answer.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const bytes = Buffer.from(await answer.arrayBuffer());
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sample.sha256);

  const other = samples[1];
  const file = path.join(settledRun.runDir, "output", "lora", "samples", other.file);
  const original = await fs.readFile(file);
  await fs.writeFile(file, Buffer.concat([original, Buffer.from("tampered")]));
  try {
    const changed = await sampleRoute.GET(new Request("http://localhost"), ctx({ runId: settledRun.runId, sha256: other.sha256 }));
    assert.equal(changed.status, 409);
    assert.match((await changed.json()).error, /no longer holds the bytes the run recorded/);
  } finally {
    await fs.writeFile(file, original);
  }
  assert.equal((await sampleRoute.GET(new Request("http://localhost"), ctx({ runId: settledRun.runId, sha256: "f".repeat(64) }))).status, 404);
  assert.equal((await sampleRoute.GET(new Request("http://localhost"), ctx({ runId: settledRun.runId, sha256: "../../etc" }))).status, 404);
});

test("4. stop now, then resume: each attempt's launch, start and last step from its own lines; the discarded steps and the seam", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.3, sample_s: 0.02, load_s: 0.2 });
  try {
    const run = await startedRun();
    const first = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    const running = training.runTrainingJob(first, CONTEXT(), DEPS());
    const midway = await fx.waitFor(async () => {
      const body = await (await live(run.runId)).json();
      return body.series.at(-1)?.step >= 12 ? body : null;
    }, { what: "step 12", timeoutMs: 30_000 });
    const reached = midway.series.at(-1).step;
    assert.ok(reached < 20, `read between checkpoints 10 and 20 (step ${reached}; the fake takes 0.3 s a step)`);
    assert.equal(midway.stops.atCheckpoint.step, 20);
    assert.equal(midway.stops.atCheckpoint.estimate.target.includePreviews, true);
    assert.equal(midway.stops.now.lastCheckpoint, 10);
    assert.deepEqual([midway.stops.now.fromStep, midway.stops.now.toStep, midway.stops.now.steps], [11, reached, reached - 10], "stop now loses the steps since checkpoint 10");
    assert.ok(midway.stops.now.seconds > 0);
    assert.equal((await stopRoute.POST(json({ mode: "now" }), ctx({ runId: run.runId }))).status, 200);
    await running;
    assert.equal(jobs.getJob(first.id).result.outcome, "stopped");

    process.env.FAKE_AITK = JSON.stringify({ step_s: 0.01, sample_s: 0.01 });
    const resumed = await resumeRoute.POST(new Request("http://localhost", { method: "POST" }), ctx({ runId: run.runId }));
    assert.equal(resumed.status, 202);
    /*
     * Queued, before anything of it has run: it trains on from checkpoint 10, so its estimate is what is LEFT after
     * 10 (20 steps; previews at 20 and 30, never 0 or 10 again; saves at 20 and the end), and its checkpoint stop is 20.
     */
    const queued = await (await live(run.runId)).json();
    assert.equal(queued.now.kind, "queued");
    assert.equal(queued.run.step, 10, "a queued resume stands at the checkpoint it resumes from");
    assert.equal(queued.run.startStep, 10);
    assert.match(queued.eta.parts.steps.words, /^20 steps × /, queued.eta.arithmetic);
    assert.match(queued.eta.parts.previews.words, /^2 preview points × /, queued.eta.arithmetic);
    assert.equal(queued.eta.parts.saves.words.startsWith("2 saves × "), true, queued.eta.arithmetic);
    assert.equal(queued.stops.atCheckpoint.step, 20);
    const second = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    await training.runTrainingJob(second, CONTEXT(), DEPS());
    assert.equal(jobs.getJob(second.id).status, "succeeded", jobs.getJob(second.id).lastError);

    const body = await (await live(run.runId)).json();
    const [a, b] = body.run.attempts;
    assert.deepEqual([a.jobId, a.launchId, a.mode, a.outcome, a.startStep], [first.id, first.id, "start", "stopped", 0]);
    assert.ok(a.lastStep >= reached, "the first launch's last step is at least the one the read saw");
    assert.deepEqual([b.jobId, b.mode, b.outcome, b.startStep, b.lastStep], [second.id, "resume", "completed", 10, 30]);
    const { discardedSteps } = await import("@/lib/training/training-live");
    const { seams, discarded } = discardedSteps(body.series);
    assert.deepEqual(seams.map((seam) => [seam.launchId, seam.fromStep]), [[second.id, 10]]);
    assert.ok([...discarded].every((key) => key.startsWith(`${first.id}:`)) && discarded.size === a.lastStep - 10, "every step the first launch ran past checkpoint 10 was thrown away");
    const plain = training.readTrainingRunView(run.runId);
    assert.deepEqual(plain.attempts.map((attempt) => [attempt.launchId, attempt.outcome]), [[second.id, "completed"], [first.id, "stopped"]]);
  } finally {
    delete process.env.FAKE_AITK;
    clearLedger();
  }
});

test("5. a guardian refusal of a RESUME: the refusal verbatim, the run's checkpoint kept, and its words name Resume, not a new Start", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.3, sample_s: 0.02, load_s: 0.2 });
  try {
    const run = await startedRun();
    const first = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    const running = training.runTrainingJob(first, CONTEXT(), DEPS());
    await fx.waitFor(async () => ((await (await live(run.runId)).json()).series.at(-1)?.step >= 12 ? true : null), { what: "step 12", timeoutMs: 30_000 });
    assert.equal((await stopRoute.POST(json({ mode: "now" }), ctx({ runId: run.runId }))).status, 200);
    await running;
    assert.equal((await resumeRoute.POST(new Request("http://localhost", { method: "POST" }), ctx({ runId: run.runId }))).status, 202);
    const second = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    const sentence = "Refused before anything was started. The pool has 40.0 GiB available after ComfyUI was emptied and the planner released, and a 1-frame run needs 83 GiB. Nothing was started.";
    await training.runTrainingJob(second, CONTEXT(), { ...DEPS(), prepare: async () => { throw new ExternalTrainerRefusal(sentence, "host-memory"); } });
    assert.equal(jobs.getJob(second.id).result.outcome, "refused");
    const body = await (await live(run.runId)).json();
    assert.equal(body.now.kind, "refused");
    assert.equal(body.run.attempts.at(-1).mode, "resume");
    assert.ok(body.now.sentence.includes("The pool has 40.0 GiB available"), body.now.sentence);
    assert.ok(body.checkpoints.some((checkpoint) => checkpoint.step === 10 && checkpoint.complete), "checkpoint 10 is still the run's");
    assert.equal(body.narration.title, "Resume refused");
    assert.match(body.narration.why, /The ordinary action is Resume, pressed by you; nothing re-admits it on its own\./);
    assert.doesNotMatch(body.narration.why, /Start again/);
  } finally {
    delete process.env.FAKE_AITK;
    clearLedger();
  }
});
