/**
 * THE TRAINER SUPERVISOR (scripts/trainer/trainer_supervisor.py, issue #181),
 * run for real with the system python3 over a fake trainer that prints
 * ai-toolkit's real formats, and over a REPLAY of the real G0 log.
 *
 * What is held:
 *   1. a run to the end: every checkpoint the trainer saves is found on disk
 *      and inspected (key count, rank), progress reaches step N of N, the
 *      trainer ran with oom_score_adj 1000 in its own process group, and DONE
 *      carries the launch;
 *   2. the real G0 log parses: 30 steps, the final checkpoint's line;
 *   3. STOP AT THE NEXT CHECKPOINT stops only after a checkpoint and its
 *      optimizer landed, and a RESUME in the same folder (earlier launch's
 *      files moved aside) trains on from that step to the end;
 *   4. STOP NOW stops at once; a stubborn trainer that ignores SIGINT and
 *      SIGTERM is killed by its process group;
 *   5. THE WATCHDOG: MemAvailable below the floor kills the trainer's whole
 *      process group and the attempt is `watchdog-memory`; 5b. a spec that
 *      names no meminfoPath (the Cockpit's) samples this machine's
 *      /proc/meminfo, and every other test's supervisor reads the sandbox
 *      file tests/setup.mjs writes, so a busy host cannot fail them;
 *   6. a signalled supervisor stops its trainer and still writes DONE; an OOM
 *      is `oom`; an exit that never reached the last step is `error`.
 *   Test 1 also holds that the trainer never inherits AITK_JOB_ID, which would
 *   make ai-toolkit run as its own UI's trainer.
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - the sampler's `self.kill_group(signal.SIGKILL)` removed: test 5 fails
 *     (the trainer runs to the end and the outcome is `completed`);
 *   - the checkpoint stop firing on the first "Saved checkpoint" line without
 *     waiting for the optimizer's: test 3 fails (the optimizer is not saved);
 *   - `stop_child` without its SIGKILL rung: test 4 fails (the stubborn
 *     trainer survives);
 *   - the finally block without its DONE write: test 6 fails;
 *   - the spawn without `env.pop("AITK_JOB_ID", None)`: test 1 fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  G0_LOG, REPLAY, alive, meminfo, readJson, readJsonl, runFolder, sandbox, sandboxMeminfo, startSupervisor, waitFor, writeSpec,
} from "./training-fixtures.mjs";

test("1. a run to the end: every checkpoint on disk inspected, step N of N, oom_score_adj 1000 in its own group, DONE for this launch", async () => {
  const root = await sandbox("sup-complete");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10 });
  await writeSpec(runDir, { launchId: "launch-a", fake: { step_s: 0.02 } });
  // A stray AITK_JOB_ID in the Cockpit's environment would make ai-toolkit run as its own UI's trainer.
  const { exited } = startSupervisor(runDir, { AITK_JOB_ID: "someone-elses-ui-job" });
  const { code } = await exited;
  assert.equal(code, 0);
  assert.equal((await fs.readFile(path.join(runDir, "DONE"), "utf8")).trim(), "TRAINER DONE status=completed launch=launch-a");
  assert.doesNotMatch(await fs.readFile(path.join(runDir, "train.log"), "utf8"), /Job ID:/, "the trainer never runs as ai-toolkit's UI trainer");
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.outcome, "completed");
  assert.equal(result.exitCode, 0);
  assert.equal(result.steps, 30);
  assert.deepEqual(result.checkpoints.map((checkpoint) => [checkpoint.file, checkpoint.step, checkpoint.keys, checkpoint.ranks]), [
    ["lora.safetensors", null, 40, { 32: 40 }],
    ["lora_000000010.safetensors", 10, 40, { 32: 40 }],
    ["lora_000000020.safetensors", 20, 40, { 32: 40 }],
  ]);
  const progress = await readJson(path.join(runDir, "progress.json"));
  assert.equal(progress.step, 30);
  assert.equal(progress.maxSteps, 30);
  const trainer = await readJson(path.join(runDir, "trainer.json"));
  assert.equal(trainer.oomScoreAdj, 1000, "the kernel takes the trainer first");
  assert.equal(trainer.pgid, trainer.pid, "the trainer leads its own process group");
  assert.ok((await fs.readFile(path.join(runDir, "memory.jsonl"), "utf8")).trim().split("\n").length >= 2, "memory sampled while it ran");
});

test("2. the real G0 log parses through the pipe: 30 steps and the final checkpoint's line", async () => {
  const root = await sandbox("sup-g0");
  const runDir = await runFolder(root);
  await writeSpec(runDir, { launchId: "g0", argv: ["python3", REPLAY, G0_LOG, "0.005"], maxSteps: 30 });
  const spec = await readJson(path.join(runDir, "supervisor-spec.json"));
  spec.progressDesc = "smoke-int8convrot-f1";
  await fs.writeFile(path.join(runDir, "supervisor-spec.json"), JSON.stringify(spec));
  await startSupervisor(runDir).exited;
  const progress = await readJson(path.join(runDir, "progress.json"));
  assert.equal(progress.step, 30, "every bar count read from ai-toolkit's own output");
  assert.equal(progress.checkpoints.length, 1);
  assert.match(progress.checkpoints[0].path, /smoke-int8convrot-f1\.safetensors$/);
  assert.equal(progress.checkpoints[0].complete, true, "the optimizer line after it marks the save complete");
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.outcome, "error", "no checkpoint file is on disk in this sandbox, so it is not called complete");
});

test("3. stop at the next checkpoint waits for a checkpoint and its optimizer; a resume in the same folder trains on from it to the end", async () => {
  const root = await sandbox("sup-stop-resume");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10 });
  await writeSpec(runDir, { launchId: "first", fake: { step_s: 0.05, load_s: 0.6 } });
  const first = startSupervisor(runDir);
  // Asked while the trainer is still loading: the stop waits for the first checkpoint (step 10), not the end.
  await waitFor(async () => (await readJson(path.join(runDir, "trainer.json")).catch(() => null)), { what: "the trainer's start" });
  await fs.writeFile(path.join(runDir, "stop-request.json"), JSON.stringify({ mode: "checkpoint" }));
  await first.exited;
  const stopped = await readJson(path.join(runDir, "result.json"));
  assert.equal(stopped.outcome, "stopped-at-checkpoint");
  assert.deepEqual(stopped.checkpoints.map((checkpoint) => checkpoint.file), ["lora_000000010.safetensors"]);
  assert.ok(stopped.steps < 30);
  assert.match(await fs.readFile(path.join(runDir, "output", "lora", "optimizer.pt"), "utf8"), /at 10/, "the optimizer of that checkpoint was saved before the stop");
  assert.equal(stopped.checkpointsSeen[0].complete, true);

  // The Cockpit moves the first launch's files aside before a resume.
  await fs.mkdir(path.join(runDir, "attempts", "first"), { recursive: true });
  for (const name of ["supervisor-spec.json", "supervisor.pid", "trainer.json", "progress.json", "result.json", "DONE", "stop-request.json"]) {
    await fs.rename(path.join(runDir, name), path.join(runDir, "attempts", "first", name));
  }
  await writeSpec(runDir, { launchId: "second", fake: { step_s: 0.02 } });
  await startSupervisor(runDir).exited;
  const resumed = await readJson(path.join(runDir, "result.json"));
  assert.equal(resumed.outcome, "completed");
  const progress = await readJson(path.join(runDir, "progress.json"));
  assert.equal(progress.startStep, 10, "the trainer resumed from the checkpoint's step");
  assert.match(await fs.readFile(path.join(runDir, "train.log"), "utf8"), /Found step 10 in metadata, starting from there/);
  assert.deepEqual(resumed.checkpoints.map((checkpoint) => checkpoint.file), ["lora.safetensors", "lora_000000010.safetensors", "lora_000000020.safetensors"]);
});

test("4. stop now stops at once; a trainer that ignores SIGINT and SIGTERM is killed by its process group", async () => {
  const root = await sandbox("sup-stop-now");
  const runDir = await runFolder(root, { steps: 400, saveEvery: 1000 });
  await writeSpec(runDir, { launchId: "now", fake: { step_s: 0.05, scenario: "stubborn" }, maxSteps: 400, stopGraceS: [1, 1] });
  const run = startSupervisor(runDir);
  await waitFor(async () => (await readJson(path.join(runDir, "progress.json")).catch(() => ({ step: 0 }))).step >= 3, { what: "step 3" });
  const trainer = await readJson(path.join(runDir, "trainer.json"));
  await fs.writeFile(path.join(runDir, "stop-request.json"), JSON.stringify({ mode: "now" }));
  await run.exited;
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.outcome, "stopped");
  assert.equal(result.signal, "SIGKILL", "the third rung reached it");
  assert.equal(alive(trainer.pid), false);
  assert.ok(result.steps < 400);
});

test("5. the watchdog: MemAvailable below the floor kills the trainer's whole group, and the attempt says so", async () => {
  const root = await sandbox("sup-watchdog");
  const runDir = await runFolder(root, { steps: 400, saveEvery: 1000 });
  const mem = await meminfo(path.join(root, "meminfo"), 60);
  await writeSpec(runDir, { launchId: "wd", fake: { step_s: 0.03, scenario: "leak", at: 4, meminfo: mem }, meminfoPath: mem, watchdogGiB: 8, maxSteps: 400 });
  await startSupervisor(runDir).exited;
  const result = await readJson(path.join(runDir, "result.json"));
  assert.equal(result.outcome, "watchdog-memory");
  assert.equal(result.watchdog.floorGiB, 8);
  assert.ok(result.watchdog.memAvailableGiB < 8);
  assert.ok(result.steps < 400, "killed long before the end");
  const trainer = await readJson(path.join(runDir, "trainer.json"));
  assert.equal(alive(trainer.pid), false);
  assert.match(await fs.readFile(path.join(runDir, "train.log"), "utf8"), /WATCHDOG: MemAvailable 2\.00 GiB < 8\.00 GiB; SIGKILL to process group/);
});

test("5b. where the watchdog reads: a spec naming no meminfoPath samples this machine's /proc/meminfo, as the Cockpit's does; a test's spec, by default, its sandbox file", async () => {
  const memTotal = async (file) => Number(/^MemTotal:\s+(\d+) kB$/m.exec(await fs.readFile(file, "utf8"))[1]) * 1024;
  const host = await memTotal("/proc/meminfo");
  const own = await memTotal(sandboxMeminfo());
  assert.notEqual(host, own, "the two pools can be told apart by MemTotal");
  // The host case runs at floor 0, so this machine's pool, whatever it holds right now, cannot fire the watchdog here.
  for (const [launchId, meminfoPath, watchdogGiB, total] of [["host", null, 0, host], ["sandbox", undefined, 8, own]]) {
    const runDir = await runFolder(await sandbox(`sup-pool-${launchId}`), { steps: 10, saveEvery: 10 });
    const spec = await writeSpec(runDir, { launchId, fake: { step_s: 0.03 }, meminfoPath, watchdogGiB, maxSteps: 10 });
    assert.equal(Object.hasOwn(spec, "meminfoPath"), meminfoPath !== null, `${launchId}: the spec names a meminfo only when it is not the host's`);
    await startSupervisor(runDir).exited;
    assert.equal((await readJson(path.join(runDir, "result.json"))).outcome, "completed", launchId);
    const memory = await readJsonl(path.join(runDir, "memory.jsonl"));
    assert.ok(memory.length >= 1, `${launchId}: memory sampled`);
    assert.deepEqual([...new Set(memory.map((row) => row.memTotal))], [total], `${launchId}: every sample read ${launchId === "host" ? "/proc/meminfo" : "the sandbox file"}`);
  }
});

test("6. a signalled supervisor stops its trainer and writes DONE; an OOM is oom; an early exit is error", async () => {
  const root = await sandbox("sup-signal");
  const runDir = await runFolder(root, { steps: 400, saveEvery: 1000 });
  await writeSpec(runDir, { launchId: "sig", fake: { step_s: 0.05 }, maxSteps: 400 });
  const run = startSupervisor(runDir);
  await waitFor(async () => (await readJson(path.join(runDir, "progress.json")).catch(() => ({ step: 0 }))).step >= 2, { what: "step 2" });
  const trainer = await readJson(path.join(runDir, "trainer.json"));
  run.child.kill("SIGTERM");
  await run.exited;
  assert.equal((await fs.readFile(path.join(runDir, "DONE"), "utf8")).trim(), "TRAINER DONE status=supervisor-signalled launch=sig");
  assert.equal(alive(trainer.pid), false);

  const oomRoot = await sandbox("sup-oom");
  const oomDir = await runFolder(oomRoot, { steps: 30, saveEvery: 10 });
  await writeSpec(oomDir, { launchId: "oom", fake: { step_s: 0.01, scenario: "oom-at", at: 5 } });
  await startSupervisor(oomDir).exited;
  assert.equal((await readJson(path.join(oomDir, "result.json"))).outcome, "oom");

  const errRoot = await sandbox("sup-err");
  const errDir = await runFolder(errRoot, { steps: 30, saveEvery: 10 });
  await writeSpec(errDir, { launchId: "err", fake: { step_s: 0.01, scenario: "exit-error", at: 5 } });
  await startSupervisor(errDir).exited;
  const errored = await readJson(path.join(errDir, "result.json"));
  assert.equal(errored.outcome, "error");
  assert.equal(errored.exitCode, 139);
});
