/**
 * THE SUPERVISOR'S APPEND-ONLY STREAMS (Training Studio data contract B1-B5,
 * issue #181): the per-step loss series, the events, nvidia-smi at 1 Hz, the
 * previews ai-toolkit's own sampler writes, and a checkpoint stop that keeps
 * that checkpoint's previews. The real supervisor (system python3) over the
 * fake trainer, which prints ai-toolkit's formats and samples as ai-toolkit
 * ecee894 does (tests/fixtures/trainer/fake_aitk_run.py), and over a REPLAY of
 * the real G0 log.
 *
 * What is held:
 *   1. series.jsonl: one line per step, the loss and lr ai-toolkit printed on
 *      the line where the bar's count advanced; events in order with a
 *      monotonic seq; memory with MemTotal; nvidia-smi summed over the
 *      trainer's own process group only;
 *   2. the real G0 log: the series equals an independent parse of the log
 *      (step 1 is 0.7234, the advancing line's number, not the next line's);
 *   3. previews: step 0, every checkpoint and the end, each file hashed as it
 *      landed under ai-toolkit's own name, with its size read from the file,
 *      and the prompt and seed the sampler read equal to the config's bytes;
 *   4. B5: a checkpoint stop waits for that checkpoint's previews before its
 *      SIGINT; a resume appends to every stream (seq continues, earlier
 *      samples are not recorded twice, step 0 is not sampled again);
 *   5. the wait is bounded: past its limit the stop goes ahead and says so;
 *   6. no nvidia-smi: one line says so, and the run goes on.
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `checkpoint_stop_ready` returning True at once (no wait for previews):
 *     tests 4 and 5 fail (the SIGINT lands before step 10's previews);
 *   - the series holding each step until the line AFTER the advance and
 *     writing that line's loss (the next step's, printed at the old count):
 *     tests 1 and 2 fail;
 *   - the nvidia-smi sum without the process-group filter: test 1 fails (the
 *     stranger's 999 MiB is counted);
 *   - `sweep_samples` recording a file on its first size read: every test
 *     still passes (ai-toolkit renames finished files into place), so the
 *     two-read rule is kept as defence and NOT claimed as tested.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import {
  G0_LOG, REPLAY, pngText, readJson, readJsonl, runFolder, sandbox, startSupervisor, waitFor, writeSpec,
} from "./training-fixtures.mjs";

const CELLS = [
  { prompt: "bndw stands in the unworldly matrix world, cold blue light", seed: 424242 },
  { prompt: "bndw dances in the middle of the massive rave crowd", seed: 77 },
];
const PREVIEWS = { cells: 2, sampleEvery: 10, step0: true, final: true };

const kinds = (events) => events.map((event) => event.kind);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("1. series, events, memory and nvidia-smi: the trainer's own numbers, in order, one launch", async () => {
  const root = await sandbox("streams-basic");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10 });
  await writeSpec(runDir, { launchId: "one", fake: { step_s: 0.03 } });
  const { code } = await startSupervisor(runDir).exited;
  assert.equal(code, 0);

  const series = await readJsonl(path.join(runDir, "series.jsonl"));
  assert.equal(series.length, 30);
  assert.deepEqual(series.map((row) => row.step), Array.from({ length: 30 }, (_, i) => i + 1));
  // The fake prints loss 0.4312 - s/1000 at iteration s, as "{:.3e}"; step n is iteration n-1.
  for (const row of series) {
    assert.equal(row.loss, Number((0.4312 - (row.step - 1) * 0.001).toExponential(3)), `step ${row.step}`);
    assert.equal(row.lr, 1e-4);
    assert.equal(row.launchId, "one");
    assert.ok(Number.isFinite(Date.parse(row.at)));
  }
  assert.equal(series[0].dt, null, "the first step of a launch has no step before it");
  assert.ok(series.slice(1).every((row) => row.dt > 0));

  const events = await readJsonl(path.join(runDir, "events.jsonl"));
  assert.deepEqual(events.map((event) => event.seq), events.map((_, i) => i + 1), "seq counts every line in order");
  const order = kinds(events).filter((kind) => kind !== "cache-latents");
  assert.deepEqual(order, [
    "spawned", "load-transformer", "load-text-encoder", "load-vaes", "lora-network", "cache-text", "te-unload",
    "first-step", "save-start", "save-done", "optimizer-saved", "save-start", "save-done", "optimizer-saved",
    "save-done", "optimizer-saved", "exit",
  ]);
  assert.deepEqual(events.filter((event) => event.kind === "save-start").map((event) => event.step), [10, 20]);
  assert.equal(events.at(-1).detail.outcome, "completed");
  assert.ok(!kinds(events).includes("samples-start"), "no preview without a sample block");

  const memory = await readJsonl(path.join(runDir, "memory.jsonl"));
  assert.ok(memory.length >= 2);
  assert.ok(memory.every((row) => row.launchId === "one" && row.memTotal > 0 && row.memAvailable > 0));

  const nvsmi = await readJsonl(path.join(runDir, "nvsmi.jsonl"));
  assert.ok(nvsmi.length >= 2, "sampled while it ran");
  const trainer = await readJson(path.join(runDir, "trainer.json"));
  assert.ok(nvsmi.every((row) => row.error === null && row.gpuUtilPct === 87 && row.gpuTempC === 61 && row.gpuPowerW === 42.5));
  const read = nvsmi.filter((row) => row.trainerUsedMiB !== null);
  assert.ok(read.length >= 1);
  assert.ok(read.every((row) => row.trainerUsedMiB % 40500 === 0), "only the trainer's group is summed, never the stranger's 999 MiB");
  assert.ok(trainer.pgid > 1);

  const progress = await readJson(path.join(runDir, "progress.json"));
  assert.equal(progress.lastLoss, series.at(-1).loss);
  assert.equal(progress.seriesRows, 30);
  const result = await readJson(path.join(runDir, "result.json"));
  assert.deepEqual(result.series, { rows: 30, firstStep: 1, lastStep: 30, lastLoss: series.at(-1).loss, lastLr: 1e-4 });
});

test("2. the real G0 log: every step's loss is the number on the line where the count advanced", async () => {
  const root = await sandbox("streams-g0");
  const runDir = await runFolder(root);
  await writeSpec(runDir, { launchId: "g0", argv: ["python3", REPLAY, G0_LOG, "0.004"], maxSteps: 30 });
  const spec = await readJson(path.join(runDir, "supervisor-spec.json"));
  spec.progressDesc = "smoke-int8convrot-f1";
  await fs.writeFile(path.join(runDir, "supervisor-spec.json"), JSON.stringify(spec));
  await startSupervisor(runDir).exited;

  // An independent reading of the same bytes: the last count seen, and the loss on the line that moved it.
  const expected = [];
  let count = 0;
  for (const line of readFileSync(G0_LOG, "utf8").split("\n")) {
    const m = /^smoke-int8convrot-f1:.*?\| (\d+)\/30 .*?loss: ([-+0-9.e]+)\]/.exec(line);
    if (m && Number(m[1]) > count) {
      count = Number(m[1]);
      expected.push([count, Number(m[2])]);
    }
  }
  const series = await readJsonl(path.join(runDir, "series.jsonl"));
  assert.equal(expected.length, 30);
  assert.deepEqual(series.map((row) => [row.step, row.loss]), expected);
  assert.deepEqual(series[0], { ...series[0], step: 1, loss: 0.7234, lr: 1e-4, dt: null });
  assert.equal(series[1].loss, 0.398);
  const losses = series.map((row) => row.loss);
  assert.equal(Math.min(...losses), 0.3832);
  assert.equal(Math.max(...losses), 1.13, "G0 x1: 0.383 to 1.130, the spec's range");
});

test("3. previews: step 0, every checkpoint and the end, hashed as they landed, the prompts and seeds as the config holds them", async () => {
  const root = await sandbox("streams-previews");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10, samples: CELLS });
  await writeSpec(runDir, { launchId: "p", fake: { step_s: 0.02, sample_s: 0.05 }, previews: PREVIEWS });
  // Left over in the sampler's own scratch folders: never a preview.
  await fs.mkdir(path.join(runDir, "output", "lora", "samples", ".tmp"), { recursive: true });
  await fs.writeFile(path.join(runDir, "output", "lora", "samples", ".tmp", "1__000000005_0.png"), "half written");
  await startSupervisor(runDir).exited;

  const samples = await readJsonl(path.join(runDir, "samples.jsonl"));
  assert.deepEqual(samples.map((row) => [row.step, row.index]), [[0, 0], [0, 1], [10, 0], [10, 1], [20, 0], [20, 1], [30, 0], [30, 1]]);
  for (const row of samples) {
    assert.match(row.file, /^\d+__\d{9}_\d\.png$/, "ai-toolkit's own name");
    assert.equal(Number(row.file.split("__")[1].slice(0, 9)), row.step);
    const bytes = await fs.readFile(path.join(runDir, "output", "lora", "samples", row.file));
    assert.equal(row.sha256, sha(bytes));
    assert.equal(row.bytes, bytes.length);
    assert.deepEqual([row.width, row.height, row.frames], [960, 544, 1], "read from the PNG's own header");
    assert.equal(row.launchId, "p");
    assert.equal(row.renderBasis, "bar");
    assert.ok(row.renderS > 0);
    const text = pngText(bytes);
    assert.equal(text["fake-prompt"], CELLS[row.index].prompt, "the sampler read the cell's words byte for byte");
    assert.equal(text["fake-seed"], String(CELLS[row.index].seed));
  }
  const events = await readJsonl(path.join(runDir, "events.jsonl"));
  assert.deepEqual(events.filter((event) => event.kind === "samples-done").map((event) => event.step), [0, 10, 20, 30]);
  assert.equal(events.filter((event) => event.kind === "sample-done").length, 8);
  const at10 = events.filter((event) => event.step === 10).map((event) => event.kind);
  assert.deepEqual(at10, ["save-start", "save-done", "optimizer-saved", "samples-start", "sample-done", "sample-done", "samples-done"], "ai-toolkit saves, THEN samples");
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.outcome, "completed");
  assert.equal(result.samples.length, 8);
  assert.deepEqual(result.previews, PREVIEWS);
});

/*
 * CLIP PREVIEWS (2026-09-29, MEASURED_REFERENCE §8cj). Asked for ONE frame, LTX 2.5 ignored the
 * judging words at 3 of 7 seeds; at 9 frames it followed them at the same seeds. So a preview is
 * a 9-frame clip, which ai-toolkit writes as an mp4, and the supervisor records its frame 0 as the
 * preview every view reads. Break-tested: with the mp4 branch removed from sweep_samples, test 3b
 * is red (the clips become rows, no still exists); with the fallback removed, 3c is red.
 */
const { ffmpegBinary } = await import("./lab-media-fixtures.mjs");
const { execFile } = await import("node:child_process");
const firstPixel = async (ff, file) => new Promise((resolve, reject) => execFile(ff, ["-hide_banner", "-loglevel", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer", maxBuffer: 1 << 24 }, (error, stdout) => (error ? reject(error) : resolve([...stdout.subarray(0, 3)]))));

test("3b. a clip preview is recorded as its frame-0 still, with the clip's name and hash, and never as a row of its own", async () => {
  const ff = await ffmpegBinary();
  const root = await sandbox("streams-clip-previews");
  const runDir = await runFolder(root, { steps: 20, saveEvery: 10, samples: CELLS, sampleFrames: 9, size: [96, 64] });
  await writeSpec(runDir, { launchId: "c", fake: { step_s: 0.02, sample_s: 0.05, ffmpeg: ff }, previews: PREVIEWS, ffmpeg: ff, maxSteps: 20 });
  const { code } = await startSupervisor(runDir).exited;
  assert.equal(code, 0);
  const folder = path.join(runDir, "output", "lora", "samples");
  const samples = await readJsonl(path.join(runDir, "samples.jsonl"));
  assert.deepEqual(samples.map((row) => [row.step, row.index]), [[0, 0], [0, 1], [10, 0], [10, 1], [20, 0], [20, 1]], "one row per cell and point, the clip itself never a row");
  for (const row of samples) {
    assert.match(row.file, /^\d+__\d{9}_\d\.png$/, "the still, under the clip's own name");
    assert.equal(row.clip.file, row.file.replace(/\.png$/, ".mp4"));
    assert.equal(row.clip.sha256, sha(await fs.readFile(path.join(folder, row.clip.file))), "the clip's bytes, hashed as it landed");
    assert.equal(row.clipFrame, 0);
    assert.equal(row.sha256, sha(await fs.readFile(path.join(folder, row.file))));
    assert.deepEqual([row.width, row.height, row.frames], [96, 64, 1], "read from the still's own header");
    assert.equal(row.renderBasis, "bar", "timed by the sampler's bar, as a still is");
    const seed = CELLS[row.index].seed;
    const want = [(row.step * 7 + row.index * 53) % 256, seed % 256, (row.index * 91 + 17) % 256];
    const got = await firstPixel(ff, path.join(folder, row.file));
    assert.ok(got.every((value, channel) => Math.abs(value - want[channel]) <= 8), `frame 0 of the clip the fake drew for step ${row.step} cell ${row.index}: ${got} against ${want}`);
  }
  const events = await readJsonl(path.join(runDir, "events.jsonl"));
  assert.equal(events.filter((event) => event.kind === "preview-still-failed").length, 0);
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.samples.length, 6);
});

test("3c. a clip whose still cannot be made is recorded as the clip, and the event says why", async () => {
  const ff = await ffmpegBinary();
  const root = await sandbox("streams-clip-fallback");
  const runDir = await runFolder(root, { steps: 10, saveEvery: 10, samples: CELLS.slice(0, 1), sampleFrames: 9, size: [96, 64] });
  await writeSpec(runDir, { launchId: "f", fake: { step_s: 0.02, sample_s: 0.05, ffmpeg: ff }, previews: { ...PREVIEWS, cells: 1 }, ffmpeg: path.join(root, "no-such-ffmpeg"), maxSteps: 10 });
  const { code } = await startSupervisor(runDir).exited;
  assert.equal(code, 0);
  const samples = await readJsonl(path.join(runDir, "samples.jsonl"));
  assert.deepEqual(samples.map((row) => row.file.slice(-4)), [".mp4", ".mp4"], "step 0 and the end, each as its clip");
  const failed = (await readJsonl(path.join(runDir, "events.jsonl"))).filter((event) => event.kind === "preview-still-failed");
  assert.equal(failed.length, 2);
  assert.match(failed[0].detail.file, /\.mp4$/);
  assert.ok(failed[0].detail.error.length > 0);
});

test("4. B5: a checkpoint stop waits for that checkpoint's previews; a resume appends to every stream", async () => {
  const root = await sandbox("streams-stop-previews");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10, samples: CELLS });
  await writeSpec(runDir, { launchId: "first", fake: { step_s: 0.03, load_s: 0.4, sample_s: 0.6 }, previews: PREVIEWS });
  const first = startSupervisor(runDir);
  await waitFor(async () => (await readJson(path.join(runDir, "trainer.json")).catch(() => null)), { what: "the trainer's start" });
  await fs.writeFile(path.join(runDir, "stop-request.json"), JSON.stringify({ mode: "checkpoint" }));
  await first.exited;

  const stopped = await readJson(path.join(runDir, "result.json"));
  assert.equal(stopped.outcome, "stopped-at-checkpoint");
  assert.deepEqual(stopped.checkpoints.map((checkpoint) => checkpoint.file), ["lora_000000010.safetensors"]);
  const samples = await readJsonl(path.join(runDir, "samples.jsonl"));
  assert.deepEqual(samples.filter((row) => row.step === 10).map((row) => row.index), [0, 1], "both previews of the checkpoint it stopped at");
  const events = await readJsonl(path.join(runDir, "events.jsonl"));
  const at = (kind, step) => events.find((event) => event.kind === kind && (step === undefined || event.step === step))?.seq ?? Infinity;
  assert.ok(at("optimizer-saved", 10) < at("stop-waits-previews", 10), "the wait starts once the checkpoint is saved");
  assert.ok(at("stop-waits-previews", 10) < at("samples-done", 10));
  assert.ok(at("samples-done", 10) <= at("stop-after-previews", 10));
  assert.ok(at("stop-after-previews", 10) < at("stop-sent"), "SIGINT only after the previews");
  assert.equal(events.find((event) => event.kind === "stop-after-previews").detail.timedOut, false);
  assert.equal(events.find((event) => event.kind === "stop-requested").detail.mode, "checkpoint");
  const firstSeq = Math.max(...events.map((event) => event.seq));

  // The Cockpit moves the first launch's per-launch files aside; the streams stay.
  await fs.mkdir(path.join(runDir, "attempts", "first"), { recursive: true });
  for (const name of ["supervisor-spec.json", "supervisor.pid", "trainer.json", "progress.json", "result.json", "DONE", "stop-request.json"]) {
    await fs.rename(path.join(runDir, name), path.join(runDir, "attempts", "first", name));
  }
  await writeSpec(runDir, { launchId: "second", fake: { step_s: 0.02, sample_s: 0.02 }, previews: PREVIEWS });
  await startSupervisor(runDir).exited;
  assert.equal((await readJson(path.join(runDir, "result.json"))).outcome, "completed");

  const allEvents = await readJsonl(path.join(runDir, "events.jsonl"));
  const second = allEvents.filter((event) => event.launchId === "second");
  assert.equal(second[0].seq, firstSeq + 1, "the sequence continues across launches");
  assert.ok(second.some((event) => event.kind === "resume-found" && event.step === 10));
  const series = await readJsonl(path.join(runDir, "series.jsonl"));
  const resumed = series.filter((row) => row.launchId === "second");
  assert.equal(resumed[0].step, 11);
  assert.equal(resumed[0].dt, null);
  assert.ok(series.filter((row) => row.launchId === "first").length >= 10, "the first launch's steps are kept");
  const allSamples = await readJsonl(path.join(runDir, "samples.jsonl"));
  assert.equal(new Set(allSamples.map((row) => row.file)).size, allSamples.length, "no file recorded twice");
  assert.deepEqual(allSamples.filter((row) => row.launchId === "second").map((row) => row.step), [20, 20, 30, 30], "step 0 and step 10 are not sampled again");
});

test("5. the preview wait is bounded: past its limit the stop goes ahead and the event says so", async () => {
  const root = await sandbox("streams-stop-timeout");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10, samples: CELLS, skipFirst: true });
  await writeSpec(runDir, { launchId: "slow", fake: { step_s: 0.02, load_s: 0.3, sample_s: 2.5 }, previews: { ...PREVIEWS, step0: false }, previewWaitMinS: 0.3 });
  const run = startSupervisor(runDir);
  await waitFor(async () => (await readJson(path.join(runDir, "trainer.json")).catch(() => null)), { what: "the trainer's start" });
  await fs.writeFile(path.join(runDir, "stop-request.json"), JSON.stringify({ mode: "checkpoint" }));
  await run.exited;
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.outcome, "stopped-at-checkpoint");
  const events = await readJsonl(path.join(runDir, "events.jsonl"));
  const after = events.find((event) => event.kind === "stop-after-previews");
  assert.equal(after.detail.timedOut, true);
  assert.equal(after.detail.cells, 2);
  assert.ok(after.detail.samples < 2);
  assert.equal(result.previewWait.limitS, 0.3, "no point measured yet in this launch: the floor is the limit");
});

test("6. no nvidia-smi on this machine: one line says so and the run goes on", async () => {
  const root = await sandbox("streams-no-nvsmi");
  const runDir = await runFolder(root, { steps: 20, saveEvery: 10 });
  await writeSpec(runDir, { launchId: "nn", fake: { step_s: 0.02 }, maxSteps: 20, nvidiaSmi: path.join(root, "no-such-nvidia-smi") });
  await startSupervisor(runDir).exited;
  const nvsmi = await readJsonl(path.join(runDir, "nvsmi.jsonl"));
  assert.equal(nvsmi.length, 1);
  assert.match(nvsmi[0].error, /FileNotFoundError/);
  assert.equal(nvsmi[0].trainerUsedMiB, null);
  assert.equal((await readJson(path.join(runDir, "result.json"))).outcome, "completed");
});
