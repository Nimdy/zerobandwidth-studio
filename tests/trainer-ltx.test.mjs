/**
 * LIGHTRICKS' OWN TRAINER (ltx-trainer 1.6.2, LTX-2 f0f2f860), wired 2026-11-13 (owner: "lets do what you recommend").
 *
 * What is held:
 *   1. the backend writes the vendor's 1.6.2 config from the recipe and the run's preview plan: the BF16 dev
 *      transformer, BF16 Gemma and the conv VAE through its own farm; the vendor's video-only targets as dot-suffixes;
 *      no quantization; lora_trigger null and video only; shifted_logit_normal and AdamW on a linear schedule; the
 *      plan's cells with their own seeds at its size, frames, steps and CFG, on the plan's cadence (the end for
 *      "ends", none with no plan); every checkpoint kept; launched through the Cockpit's launcher, never for an
 *      ai-toolkit recipe;
 *   2. the REAL launcher (scripts/trainer/ltx_trainer_launch.py), over a stand-in of the vendor's package that keeps
 *      1.6.2's loop order, under the REAL supervisor with the "ltx" parser: the dataset file is the run's media with
 *      the captions byte for byte, the vendor's preprocessing reads it before training, every step's loss is in the
 *      series, every checkpoint lands where the Cockpit inspects it (lora_<step> and the final lora.safetensors),
 *      every preview lands as a sample at the plan's steps, and the attempt is completed;
 *   3. stop at the next checkpoint stops after that checkpoint and its resume state, and a resume in the same
 *      folder trains on from it to the end without drawing that step's previews again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { REPO, readJson, readJsonl, sandbox, startSupervisor, waitFor, writeSpec } from "./training-fixtures.mjs";

const { parsePreviewPlan, previewSupervisorSpec, PREVIEW_HOUSE, PREVIEW_SAMPLERS } = await import("@/lib/training/training-preview-plan");
const { trainingRecipe } = await import("@/lib/training/training-recipes");
const { trainerBackend } = await import("@/lib/training/trainer-backends");
const { LTX_CROP_LIMIT, ltxAssign, ltxBucketPlan, ltxCrop, ltxFitSides } = await import("@/lib/training/ltx-buckets");

const LAUNCHER = path.join(REPO, "scripts", "trainer", "ltx_trainer_launch.py");
const FAKE_PKG = path.join(REPO, "tests", "fixtures", "trainer", "fake_ltx");
const FAKE_CWD = path.join(FAKE_PKG, "trainer_cwd");
const SET = { trigger: "hband", trainCaptions: ["hband stands facing the viewer. ", "hband smiles"] };
const TARGETS = ["attn1.to_q", "attn1.to_k", "attn1.to_v", "attn1.to_out.0", "attn2.to_q", "attn2.to_k", "attn2.to_v", "attn2.to_out.0", "ff.net.0.proj", "ff.net.2"];

/** Bandwidth's set as run 1ff05283 trained it: 1152x1536 and 1216x1664 portrait stills. */
const BANDWIDTH_STILLS = [
  { position: 1, kind: "still", width: 1152, height: 1536, frames: 1 },
  { position: 2, kind: "still", width: 1216, height: 1664, frames: 1 },
];

function plan(overrides = {}) {
  const result = parsePreviewPlan({
    version: 1, density: "every", step0: true, ...PREVIEW_HOUSE, sampler: PREVIEW_SAMPLERS["ltx-trainer"],
    cells: [
      { index: 0, prompt: "hband stands at a rain-streaked window", seed: 424242, label: "rain", purpose: "held-out", source: "typed" },
      { index: 1, prompt: "hband walks through a market", seed: 77, label: "market", purpose: "held-out", source: "typed" },
    ],
    ...overrides,
  }, SET);
  assert.deepEqual(result.refusals, [], JSON.stringify(result.refusals));
  return result.plan;
}

test("1b. Official · 2,000 steps writes the vendor's own length: 2,000 steps, a save point and a preview every 200, every other number the 1,000-step recipe's", () => {
  const backend = trainerBackend("ltx-trainer");
  const install = backend.install("/trainers");
  const runDir = "/trainers/runs/00000000-0000-4000-8000-000000000000";
  const write = (id) => backend.config({ install, recipe: trainingRecipe(id), runDir, stillsDir: `${runDir}/dataset/stills`, clipsDir: null, previewPlan: plan(), media: BANDWIDTH_STILLS });
  const long = write("ltx25-official-stills-2000-v1"), short = write("ltx25-official-stills-v1");
  assert.equal(long.maxSteps, 2000);
  assert.equal(long.json.trainer.optimization.steps, 2000);
  assert.deepEqual(long.json.trainer.checkpoints, { interval: 200, keep_last_n: -1, precision: "bfloat16", load_checkpoint: null });
  assert.deepEqual(long.json.trainer.validation, { interval: 200, skip_initial_validation: false });
  assert.deepEqual(long.json.trainer.training_strategy, short.json.trainer.training_strategy, "same model, LoRA, data, optimizer, timesteps and previews");
});

test("1. the backend writes the vendor's 1.6.2 config from the recipe and the preview plan", () => {
  const backend = trainerBackend("ltx-trainer");
  assert.equal(backend.status, "built");
  assert.equal(backend.parser, "ltx");
  const install = backend.install("/trainers");
  const recipe = trainingRecipe("ltx25-official-stills-v1");
  const runDir = "/trainers/runs/00000000-0000-4000-8000-000000000000";
  const config = backend.config({ install, recipe, runDir, stillsDir: `${runDir}/dataset/stills`, clipsDir: null, previewPlan: plan(), media: BANDWIDTH_STILLS });
  assert.equal(config.fileName, "ltx-trainer.json");
  assert.equal(config.checkpointDir, `${runDir}/output/lora`);
  assert.equal(config.checkpointPrefix, "lora");
  assert.equal(config.maxSteps, 1000);
  const json = config.json;
  assert.equal(json.format, "cockpit-ltx-trainer/v1");
  assert.deepEqual(json.outputs, { vendorConfig: `${runDir}/output/ltx-trainer.yaml`, checkpointDir: `${runDir}/output/lora`, prefix: "lora", samplesDir: `${runDir}/output/lora/samples`, maxSteps: 1000 });
  const strategy = json.trainer.training_strategy;
  assert.deepEqual(strategy.model, {
    model_path: "/trainers/ltx-trainer-1.6.2/models/diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors",
    video_vae_path: "/trainers/ltx-trainer-1.6.2/models/vae/ltx-2.5-video-vae-conv-bf16.safetensors",
    audio_vae_path: null,
    text_encoder_path: "/trainers/ltx-trainer-1.6.2/models/text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
    load_text_encoder_in_8bit: false,
  });
  assert.deepEqual(strategy.lora, { rank: 32, alpha: 32, dropout: 0, target_modules: TARGETS });
  assert.equal(strategy.quantization, null);
  assert.equal(strategy.data.lora_trigger, null, "nothing is prepended to the artist's captions");
  assert.equal(strategy.data.skip_audio, true);
  assert.deepEqual(strategy.data.resolution_buckets, [[608, 832, 1], [640, 864, 1]], "fitted to the set's two portrait shapes (test 4)");
  assert.equal(strategy.audio, undefined, "video only");
  assert.deepEqual(strategy.timestep_sampling, { timestep_sampling_mode: "shifted_logit_normal", timestep_sampling_params: {} });
  assert.deepEqual(strategy.optimizer, { learning_rate: 1e-4, optimizer_type: "adamw", scheduler_type: "linear", scheduler_params: {}, gradient_checkpointing: true });
  assert.deepEqual(strategy.validation, {
    samples: [{ prompt: "hband stands at a rain-streaked window", seed: 424242 }, { prompt: "hband walks through a market", seed: 77 }],
    negative_prompt: "", video_dims: [960, 544, 9], frame_rate: 24, seed: 42, inference_steps: 20, video_cfg_scale: 3, generate_audio: false,
  });
  assert.deepEqual(json.trainer.validation, { interval: 100, skip_initial_validation: false });
  assert.deepEqual(json.trainer.checkpoints, { interval: 100, keep_last_n: -1, precision: "bfloat16", load_checkpoint: null });
  assert.equal(json.trainer.optimization.steps, 1000);
  assert.deepEqual(json.trainer.wandb, { enabled: false });

  const ends = backend.config({ install, recipe, runDir, stillsDir: `${runDir}/dataset/stills`, clipsDir: null, previewPlan: plan({ density: "ends", step0: false }) });
  assert.deepEqual(ends.json.trainer.validation, { interval: 1000, skip_initial_validation: true }, "ends: the vendor draws only on its cadence, so the end is the cadence");
  const none = backend.config({ install, recipe, runDir, stillsDir: `${runDir}/dataset/stills`, clipsDir: null, previewPlan: null });
  assert.deepEqual(none.json.trainer.validation, { interval: null, skip_initial_validation: true });
  assert.deepEqual(none.json.trainer.training_strategy.validation.samples, []);

  const argv = backend.argv(install, `${runDir}/ltx-trainer.json`);
  assert.deepEqual(argv, ["/trainers/ltx-trainer-1.6.2/venv/bin/python", path.join(process.cwd(), "scripts", "trainer", "ltx_trainer_launch.py"), `${runDir}/ltx-trainer.json`]);
  assert.throws(() => backend.config({ install, recipe: trainingRecipe("ltx25-subject-stills-v2"), runDir, stillsDir: null, clipsDir: null, previewPlan: null }), /not an ltx-trainer recipe/);
});

async function officialRun(root, { steps = 30 } = {}) {
  const runDir = path.join(root, "run");
  const stills = path.join(runDir, "dataset", "stills");
  await fs.mkdir(stills, { recursive: true });
  await fs.mkdir(path.join(runDir, "output"), { recursive: true });
  await fs.writeFile(path.join(stills, "001.png"), Buffer.from([1, 2, 3]));
  await fs.writeFile(path.join(stills, "001.txt"), "hband stands facing the viewer. ");
  await fs.writeFile(path.join(stills, "002.png"), Buffer.from([4, 5, 6]));
  await fs.writeFile(path.join(stills, "002.txt"), "hband smiles");
  const backend = trainerBackend("ltx-trainer");
  const recipe = { ...trainingRecipe("ltx25-official-smoke-30"), steps };
  const previewPlan = plan();
  const config = backend.config({ install: backend.install(path.join(root, "trainers")), recipe, runDir, stillsDir: stills, clipsDir: null, previewPlan, media: BANDWIDTH_STILLS });
  const configPath = path.join(runDir, config.fileName);
  // The stand-in's scripts/preprocess.py is where the vendor's would be.
  await fs.writeFile(configPath, JSON.stringify({ ...config.json, trainerCwd: FAKE_CWD }, null, 1));
  return { runDir, configPath, config, recipe, previewPlan };
}

async function ltxSpec(run, launchId, knobs) {
  await writeSpec(run.runDir, { launchId, argv: ["python3", LAUNCHER, run.configPath], maxSteps: run.recipe.steps, previews: previewSupervisorSpec(run.previewPlan, run.recipe) });
  const file = path.join(run.runDir, "supervisor-spec.json");
  const spec = await readJson(file);
  spec.parser = "ltx";
  spec.env = { PYTHONPATH: FAKE_PKG, FAKE_LTX: JSON.stringify(knobs) };
  await fs.writeFile(file, JSON.stringify(spec));
}

test("2. the real launcher under the real supervisor: dataset, preprocessing, every step, checkpoint and preview, completed", async () => {
  const run = await officialRun(await sandbox("ltx-complete"));
  await ltxSpec(run, "L1", { step_s: 0.02, sample_s: 0.005 });
  const { code, output } = await startSupervisor(run.runDir).exited;
  assert.equal(code, 0, output);
  const result = await readJson(path.join(run.runDir, "result.json"));
  assert.equal(result.outcome, "completed", JSON.stringify(result.errors ?? result));
  assert.equal(result.steps, 30);
  assert.deepEqual(result.checkpoints.map((checkpoint) => [checkpoint.file, checkpoint.step, checkpoint.keys, checkpoint.ranks]), [
    ["lora.safetensors", null, 40, { 32: 40 }],
    ["lora_000000010.safetensors", 10, 40, { 32: 40 }],
    ["lora_000000020.safetensors", 20, 40, { 32: 40 }],
  ]);
  const rows = JSON.parse(await fs.readFile(path.join(run.runDir, "dataset", "ltx-dataset.json"), "utf8"));
  assert.deepEqual(rows, [{ video: "stills/001.png", caption: "hband stands facing the viewer. " }, { video: "stills/002.png", caption: "hband smiles" }], "the captions byte for byte, every path inside the dataset folder");
  for (const folder of ["latents", "conditions"]) {
    for (const name of ["001.pt", "002.pt"]) await fs.stat(path.join(run.runDir, "dataset", "ltx", ".precomputed", folder, "stills", name));
  }
  const encoded = JSON.parse(await fs.readFile(path.join(run.runDir, "dataset", "ltx", ".precomputed", "encoded.json"), "utf8"));
  assert.deepEqual(encoded, rows, "the vendor's preprocessing read the launcher's dataset file");
  const series = (await readJsonl(path.join(run.runDir, "series.jsonl"))).filter((row) => row.launchId === "L1");
  assert.deepEqual(series.map((row) => row.step), Array.from({ length: 30 }, (_, index) => index + 1));
  assert.ok(series.every((row) => typeof row.loss === "number" && row.lr === 1e-4 && row.dt === 0.02), "the trainer's own loss, lr and step time");
  const events = await readJsonl(path.join(run.runDir, "events.jsonl"));
  const kinds = events.map((event) => event.kind);
  assert.ok(kinds.includes("preprocess-done"), "the marker after the vendor's unterminated last line is read");
  assert.ok(kinds.indexOf("preprocess-start") < kinds.indexOf("preprocess-done") && kinds.indexOf("preprocess-done") < kinds.indexOf("first-step"), "preprocessing before training");
  assert.deepEqual(events.filter((event) => event.kind === "samples-done").map((event) => event.step), [0, 10, 20, 30]);
  const samples = await readJsonl(path.join(run.runDir, "samples.jsonl"));
  assert.deepEqual(samples.map((row) => [row.step, row.index]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), [[0, 0], [0, 1], [10, 0], [10, 1], [20, 0], [20, 1], [30, 0], [30, 1]]);
  const vendor = JSON.parse(await fs.readFile(path.join(run.runDir, "output", "ltx-trainer.yaml"), "utf8"));
  assert.deepEqual(vendor, run.config.json.trainer, "the vendor ran on exactly the config the Cockpit wrote");
  assert.ok(await fs.stat(path.join(run.runDir, "output", "ltx", "checkpoints", "step_00020", "state.pt")), "the vendor's own checkpoint folders stay whole");
});

test("3. stop at the next checkpoint keeps it and its resume state; a resume trains on from it without redrawing its previews", async () => {
  const run = await officialRun(await sandbox("ltx-stop"));
  await ltxSpec(run, "first", { step_s: 0.05, sample_s: 0.005 });
  const first = startSupervisor(run.runDir);
  await waitFor(async () => (await readJson(path.join(run.runDir, "trainer.json")).catch(() => null)), { what: "the trainer's start" });
  await fs.writeFile(path.join(run.runDir, "stop-request.json"), JSON.stringify({ mode: "checkpoint" }));
  await first.exited;
  const stopped = await readJson(path.join(run.runDir, "result.json"));
  assert.equal(stopped.outcome, "stopped-at-checkpoint");
  assert.deepEqual(stopped.checkpoints.map((checkpoint) => checkpoint.file), ["lora_000000010.safetensors"]);
  assert.equal(await fs.readFile(path.join(run.runDir, "output", "ltx", "checkpoints", "step_00010", "state.pt"), "utf8"), "optimizer");
  assert.deepEqual(stopped.errors ?? [], [], "a stop is not an error");

  await fs.mkdir(path.join(run.runDir, "attempts", "first"), { recursive: true });
  for (const name of ["supervisor-spec.json", "supervisor.pid", "trainer.json", "progress.json", "result.json", "DONE", "stop-request.json"]) {
    await fs.rename(path.join(run.runDir, name), path.join(run.runDir, "attempts", "first", name)).catch(() => {});
  }
  await ltxSpec(run, "second", { step_s: 0.01, sample_s: 0.005 });
  await startSupervisor(run.runDir).exited;
  const resumed = await readJson(path.join(run.runDir, "result.json"));
  assert.equal(resumed.outcome, "completed");
  assert.deepEqual(resumed.checkpoints.map((checkpoint) => checkpoint.file), ["lora.safetensors", "lora_000000010.safetensors", "lora_000000020.safetensors"]);
  const events = await readJsonl(path.join(run.runDir, "events.jsonl"));
  assert.deepEqual(events.filter((event) => event.kind === "resume-found").map((event) => [event.launchId, event.step]), [["second", 10]]);
  const second = (await readJsonl(path.join(run.runDir, "series.jsonl"))).filter((row) => row.launchId === "second");
  assert.equal(second[0].step, 11, "trains on from the checkpoint's step");
  const drawn = events.filter((event) => event.kind === "samples-done" && event.launchId === "second").map((event) => event.step);
  assert.deepEqual(drawn, [20, 30], "step 10's previews were drawn before the stop and are not drawn again");
});

test("4. the buckets are fitted to the set, so the vendor's centre crop keeps the whole picture", () => {
  // Run 1ff05283, by the vendor's own arithmetic (media.py _resize_and_crop): a 1152x1536 still in the fixed
  // [960, 544] bucket is scaled to 960x1280 and only rows 368-911 are kept: 42% of it, without the head.
  const fixed = ltxCrop(1152, 1536, [960, 544, 1]);
  assert.deepEqual([fixed.resize, fixed.crop, Math.round(fixed.kept * 1000)], [[960, 1280], [0, 368], 425]);
  const refused = ltxAssign(BANDWIDTH_STILLS, [[960, 544, 1]], { still: 1, clip: 49 });
  assert.deepEqual(refused.refusals.map((refusal) => refusal.code), ["training-crop", "training-crop"], "the fixed bucket is refused, item by item");
  assert.match(refused.refusals[0].message, /crop away 57% of item 1 \(1152x1536 into 960x544\)/);

  const fitted = ltxBucketPlan(BANDWIDTH_STILLS, { still: 1, clip: 49 });
  assert.deepEqual(fitted.refusals, []);
  assert.deepEqual(fitted.buckets, [[608, 832, 1], [640, 864, 1]]);
  assert.deepEqual(fitted.items.map((item) => [item.position, item.bucket, item.resize, item.crop]), [
    [1, [640, 864, 1], [648, 864], [4, 0]],
    [2, [608, 832, 1], [608, 832], [0, 0]],
  ], "each still lands in its own shape, as the vendor's nearest-bucket rule will put it");

  // A Lab take (1920x1088) keeps the vendor's example bucket; 16:9 gets its exact shape.
  assert.deepEqual(ltxFitSides(1920, 1088), [960, 544]);
  assert.deepEqual(ltxFitSides(1920, 1080), [1024, 576]);
  for (const [w, h] of [[1, 1], [3, 4], [4, 3], [9, 16], [16, 9], [2, 3], [21, 9], [1, 2], [1080, 1920], [4000, 3000]]) {
    const one = ltxBucketPlan([{ position: 1, kind: "still", width: w, height: h, frames: 1 }], { still: 1, clip: null });
    assert.deepEqual(one.refusals, [], `${w}x${h}`);
    const [bw, bh] = one.buckets[0];
    assert.ok(bw % 32 === 0 && bh % 32 === 0, `${w}x${h}: sides a multiple of 32`);
    assert.ok(Math.abs((bw * bh) / (960 * 544) - 1) <= 0.15, `${w}x${h}: about 960x544's pixels, ${bw}x${bh}`);
    assert.ok(one.items[0].kept >= 1 - LTX_CROP_LIMIT, `${w}x${h}: kept ${one.items[0].kept}`);
  }

  // A clip trains in its clip bucket, never a still's of the same shape; no recorded size is refused, never guessed.
  const mixed = ltxBucketPlan([
    { position: 1, kind: "clip", width: 1920, height: 1088, frames: 121 },
    { position: 2, kind: "still", width: 1920, height: 1088, frames: 1 },
  ], { still: 1, clip: 49 });
  assert.deepEqual([mixed.buckets, mixed.items.map((item) => item.bucket[2]), mixed.refusals], [[[960, 544, 1], [960, 544, 49]], [49, 1], []]);
  const unsized = ltxBucketPlan([{ position: 3, kind: "still", width: null, height: null, frames: 1 }], { still: 1, clip: null });
  assert.deepEqual([unsized.buckets, unsized.refusals.map((refusal) => refusal.code)], [[], ["training-size"]]);
});
