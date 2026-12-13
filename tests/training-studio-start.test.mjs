/**
 * STARTING A RUN WITH PREVIEWS (Training Studio B6-B8 and B13, issue #181):
 * the Start freezes the artist's preview plan with its digest or refuses it
 * cell by cell, the dry compile answers what a Start would write without
 * writing anything, and a whole attempt through the GPU worker's runner draws
 * the previews with the artist's bytes. The real supervisor over the fake
 * trainer (ai-toolkit's formats and sampling) under the fake Spark install.
 *
 * What is held:
 *   1. Start freezes the plan and its digest on the run row and the job;
 *      every refusal comes back in its own words, and nothing is queued;
 *   2. the dry compile: the config a Start would write with "{runId}" for the
 *      run's id, its SHA-256, the plan and its digest, EVERY refusal at once,
 *      each field's provenance against G0's own config; a read (no row, no
 *      file changes);
 *   3. the whole attempt: the config's sample prompts are the plan's bytes
 *      and trigger_word is null; the caption files are the set's bytes; the
 *      supervisor draws step 0, 10, 20 and 30; every preview PNG's prompt and
 *      seed (as the sampler read them) are the cells'; the record carries the
 *      config's template digest, and it equals the dry compile's.
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - `startTrainingRun` without the plan's refusals: test 1 fails (a
 *     held-out cell without the trigger is queued);
 *   - the config writer with `trigger_word: <the set's trigger>`: tests 2
 *     and 3 fail;
 *   - the runner's supervisor spec without `previews`: test 3 fails (the
 *     trainer still draws the previews, but a checkpoint stop would not wait
 *     for them; the wait itself is held by training-supervisor-streams 4).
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
const install = await fx.fakeSparkInstall();
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter } = await import("@/lib/projects/character-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const training = await import("@/lib/training/training-job-server");
const { PREVIEW_HOUSE } = await import("@/lib/training/training-preview-plan");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => {} } });
const setsRoute = await import("@/app/api/training/sets/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");
const runsRoute = await import("@/app/api/training/runs/route");
const compileRoute = await import("@/app/api/training/compile/route");

const WORKER = "gpu";
const OWNER = "studio-start-worker";
let generation = 0;
before(() => {
  generation = jobs.bootWorkerGeneration(WORKER);
});

const json = (body) => new Request("http://localhost/api/training", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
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

/** Bandwidth's set: one 49-frame clip (train) and one frame of it (train). */
async function bandwidthSet() {
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const runId = seedLabRun(clip, "video");
  await itemsRoute.POST(json({ kind: "take-clip", runId, caption: "bndwdth on a rain rooftop" }), ctx({ setId: set.setId }));
  await itemsRoute.POST(json({ kind: "take-frame", runId, frame: 12, caption: "bndwdth, close, neon light" }), ctx({ setId: set.setId }));
  return set;
}

const CELLS = [
  { index: 0, prompt: "bndwdth stands in the unworldly matrix world, cold blue light", seed: 424242, label: "matrix", purpose: "held-out", source: "typed" },
  { index: 1, prompt: "A woman walks through the massive rave crowd", seed: 77, label: "without the word", purpose: "bleed", source: "typed" },
];
const PLAN = { version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, cells: CELLS };

function preparedFake() {
  return async (input) => ({
    requirementId: "external-trainer",
    planner: { action: "released", waitedMs: 0 },
    comfyRestart: { id: "restart-1", phase: "verified", policy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: new Date().toISOString() }, setBy: "hand", seconds: 3.2, issuedAt: new Date().toISOString(), verifiedAt: new Date().toISOString() },
    host: { availableGiB: 101.5, neededGiB: 81, frames: input.frames, waitedMs: 0 },
  });
}

async function compile(setId, recipeId, plan) {
  const query = new URLSearchParams({ setId, recipeId, ...(plan === undefined ? {} : { plan: Buffer.from(JSON.stringify(plan)).toString("base64url") }) });
  const response = await compileRoute.GET(new Request(`http://localhost/api/training/compile?${query}`));
  assert.equal(response.status, 200);
  return response.json();
}

test("1. Start freezes the plan and its digest, or refuses it cell by cell and queues nothing", async () => {
  clearLedger();
  const set = await bandwidthSet();
  const bad = { ...PLAN, cells: [{ ...CELLS[0], prompt: "a woman stands in the matrix" }, { ...CELLS[1], prompt: "A woman, bndwdth-like, walks" }, { index: 2, prompt: "bndwdth -- walks", seed: -1, label: "", purpose: "held-out", source: "typed" }] };
  const refused = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30", previewPlan: bad }));
  assert.equal(refused.status, 400);
  const body = await refused.json();
  assert.deepEqual(body.refusals.map((refusal) => [refusal.code, refusal.cellIndex]), [
    ["preview-held-out-trigger", 0], ["preview-bleed-trigger", 1], ["preview-flag", 2], ["preview-seed", 2],
  ]);
  assert.match(body.error, /Cell 1: it does not carry the trigger "bndwdth"\. Type it into the words yourself; nothing adds it\./);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs WHERE kind = 'training'").get().n, 0, "nothing was queued");

  const started = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30", previewPlan: { ...PLAN, extra: "ignored" } }));
  assert.equal(started.status, 202);
  const { run, jobId } = await started.json();
  assert.deepEqual(run.previewPlan, PLAN, "frozen exactly as the server parsed it (unknown fields dropped)");
  assert.equal(run.previewPlanDigest, stableJsonSha256(PLAN));
  assert.equal(jobs.getJob(jobId).payload.previewPlanDigest, run.previewPlanDigest);
  const row = cockpitDb().prepare("SELECT preview_plan_json, preview_plan_digest FROM subject_training_runs WHERE run_id = ?").get(run.runId);
  assert.equal(stableJsonSha256(JSON.parse(row.preview_plan_json)), row.preview_plan_digest);

  const plain = await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }));
  assert.equal(plain.status, 409, "one run at a time");
  clearLedger();
  const noPlan = await (await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }))).json();
  assert.equal(noPlan.run.previewPlan, null, "no plan is no previews");
  assert.equal(noPlan.run.previewPlanDigest, null);
  clearLedger();
});

test("2. the dry compile: the config a Start would write, every refusal at once, each field's provenance; a read", async () => {
  clearLedger();
  const set = await bandwidthSet();
  const snapshot = () => JSON.stringify([
    cockpitDb().prepare("SELECT * FROM cockpit_jobs ORDER BY id").all(),
    cockpitDb().prepare("SELECT * FROM subject_training_runs ORDER BY run_id").all(),
    cockpitDb().prepare("SELECT * FROM subject_training_sets ORDER BY set_id").all(),
  ]);
  const before = snapshot();
  const runsBefore = await fs.readdir(path.join(install.trainers, "runs")).catch(() => []);
  const good = await compile(set.setId, "ltx25-subject-clips49-v2", PLAN);
  assert.deepEqual(good.refusals, []);
  assert.equal(good.runIdPlaceholder, "{runId}");
  assert.equal(good.configSha256, createHash("sha256").update(JSON.stringify(good.config, null, 1)).digest("hex"));
  const process0 = good.config.config.process[0];
  assert.equal(process0.training_folder, path.join(install.trainers, "runs", "{runId}", "output"));
  assert.deepEqual(process0.sample.samples, CELLS.map((cell) => ({ prompt: cell.prompt, seed: cell.seed })));
  assert.equal(process0.trigger_word, null);
  assert.deepEqual(good.previewSteps, [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  assert.equal(good.previewPlanDigest, stableJsonSha256(PLAN));
  assert.equal(good.previewCost.basis, "arithmetic");
  const field = (dotted) => good.fields.find((entry) => entry.path === dotted);
  assert.deepEqual([field("train.steps").source, field("train.steps").measuredHere], ["vendor", false], "G0 ran 30 steps, not 1,000");
  assert.deepEqual([field("network.linear").source, field("network.linear").measuredHere], ["g0-config", true]);
  assert.deepEqual([field("save.save_every").value, field("save.save_every").source], [100, "studio"]);
  assert.deepEqual([field("sample.guidance_scale").value, field("sample.guidance_scale").source, field("sample.guidance_scale").measuredHere], [3, "studio", null], "G0 never sampled");
  assert.equal(field("datasets[1].num_frames").value, 49);
  assert.equal(field("datasets[1].num_frames").measuredHere, true);

  const bad = await compile(set.setId, "ltx25-subject-stills-v2", { ...PLAN, cells: [{ ...CELLS[0], prompt: "no trigger here" }] });
  assert.deepEqual(bad.refusals.map((refusal) => refusal.code), ["training-recipe", "preview-held-out-trigger"], "every refusal a Start would give, at once");
  const missing = await compile(randomUUID(), "nope", undefined);
  assert.deepEqual(missing.refusals.map((refusal) => refusal.code), ["training-recipe", "training-set-missing"]);
  const garbled = await compileRoute.GET(new Request(`http://localhost/api/training/compile?setId=${set.setId}&recipeId=ltx25-subject-smoke-30&plan=%%%`));
  assert.equal((await garbled.json()).refusals[0].code, "preview-plan");

  assert.equal(snapshot(), before, "no row changed");
  assert.deepEqual(await fs.readdir(path.join(install.trainers, "runs")).catch(() => []), runsBefore, "no run folder written");
});

test("2b. the dry compile for Lightricks' trainer fits its buckets to the set's own shapes (run 1ff05283)", async () => {
  clearLedger();
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const portrait = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", width: 768, height: 1024, frames: 9, audio: false });
  const runId = seedLabRun(portrait, "video");
  for (const frame of [2, 6]) await itemsRoute.POST(json({ kind: "take-frame", runId, frame, caption: `bndwdth stands, full body, frame ${frame}` }), ctx({ setId: set.setId }));
  const compiled = await compile(set.setId, "ltx25-official-stills-v1", undefined);
  assert.deepEqual(compiled.refusals, []);
  assert.deepEqual(compiled.config.trainer.training_strategy.data.resolution_buckets, [[640, 864, 1]], "a portrait bucket for portrait stills, not a landscape crop of them");
  const field = compiled.fields.find((entry) => entry.path === "training_strategy.data.resolution_buckets");
  assert.equal(field.source, "studio");
  assert.match(field.note, /fitted to the set/);
});

test("3. the whole attempt: the plan's bytes reach ai-toolkit's sampler at step 0, 10, 20 and 30; the record's config digest equals the dry compile's", async () => {
  clearLedger();
  process.env.FAKE_AITK = JSON.stringify({ step_s: 0.02, sample_s: 0.02 });
  try {
    const set = await bandwidthSet();
    const dry = await compile(set.setId, "ltx25-subject-smoke-30", PLAN);
    const started = await (await runsRoute.POST(json({ action: "start", setId: set.setId, recipeId: "ltx25-subject-smoke-30", previewPlan: PLAN }))).json();
    const job = jobs.claimNextGpuJob({ workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 });
    assert.equal(job.id, started.jobId);
    await training.runTrainingJob(job, { workerName: WORKER, owner: OWNER, generation, leaseMs: 30_000 }, { heartbeatMs: 100, pollMs: 60, slotWaitMs: 50, readComfyAfter: async () => ({ policy: "studio" }), prepare: preparedFake() });
    const settled = jobs.getJob(job.id);
    assert.equal(settled.status, "succeeded", settled.lastError);

    const runDir = started.run.runDir;
    const config = JSON.parse(await fs.readFile(path.join(runDir, "config.json"), "utf8"));
    const process0 = config.config.process[0];
    assert.equal(process0.trigger_word, null, "nothing is prepended or appended");
    assert.deepEqual(process0.sample.samples, CELLS.map((cell) => ({ prompt: cell.prompt, seed: cell.seed })));
    for (const [folder, caption] of [["clips", "bndwdth on a rain rooftop"], ["stills", "bndwdth, close, neon light"]]) {
      const names = (await fs.readdir(path.join(runDir, "dataset", folder))).filter((name) => name.endsWith(".txt"));
      assert.equal(await fs.readFile(path.join(runDir, "dataset", folder, names[0]), "utf8"), caption, "the caption file is the set's bytes");
    }
    const spec = JSON.parse(await fs.readFile(path.join(runDir, "attempts", job.id, "supervisor-spec.json"), "utf8").catch(() => fs.readFile(path.join(runDir, "supervisor-spec.json"), "utf8")));
    assert.deepEqual(spec.previews, { cells: 2, sampleEvery: 10, step0: true, final: true });
    assert.equal(spec.samplesDir, path.join(runDir, "output", "lora", "samples"));

    const samples = await fx.readJsonl(path.join(runDir, "samples.jsonl"));
    assert.deepEqual(samples.map((row) => [row.step, row.index]), [[0, 0], [0, 1], [10, 0], [10, 1], [20, 0], [20, 1], [30, 0], [30, 1]]);
    for (const row of samples) {
      const bytes = await fs.readFile(path.join(runDir, "output", "lora", "samples", row.file));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), row.sha256);
      const text = fx.pngText(bytes);
      assert.equal(text["fake-prompt"], CELLS[row.index].prompt, "the sampler read the words the page showed, byte for byte");
      assert.equal(text["fake-seed"], String(CELLS[row.index].seed));
    }
    const record = training.readTrainingRunView(started.run.runId).run.record;
    assert.equal(record.preflight.previewPlanDigest, stableJsonSha256(PLAN));
    assert.equal(record.preflight.configTemplateSha256, dry.configSha256, "the run wrote exactly the config the dry compile showed");
  } finally {
    delete process.env.FAKE_AITK;
    clearLedger();
  }
});
