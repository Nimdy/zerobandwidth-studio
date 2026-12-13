/**
 * A TRAINER SURVIVES A NEXT RESTART, AND THE NEXT WORKER RE-ATTACHES TO IT
 * (issue #181, Phase 2). The owner asked for long training that does not need
 * the studio taken down; a deploy restarts Next, and zb-studio-next.service
 * stops with KillMode=control-group, so anything left in Next's cgroup dies
 * with it (docs/RIG_DGX_SPARK.md: every deploy killed the planner mid-answer
 * until the brains got scopes of their own on 2026-09-27).
 *
 * Here "Next" is a real second Node process running the real worker claim
 * and the real training runner (tests/fixtures/trainer/worker-child.mjs). On a
 * host with a systemd user manager (this one, and the Spark) that process is
 * itself started in a transient scope and the test STOPS THE SCOPE, which is
 * what systemd does to Next's cgroup on a restart; elsewhere it is killed
 * with SIGKILL. Either way, what is held:
 *   1. the supervisor and its trainer are still running afterwards (in a
 *      scope of their own, zb-trainer-*, where there is a user manager);
 *   2. the dead worker's lease lapses, the next worker's claim takes the
 *      training Run, and the runner RE-ATTACHES to the same supervisor (same
 *      pid, same launch) rather than launching another; it runs to the end and
 *      the Run succeeds with one attempt and one launch;
 *   3. the slot was held by training:<id> throughout, never released between.
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `launchTrainerSupervisor` spawning the supervisor without systemd-run
 *     (in the worker's own cgroup): test 1 fails (stopping the worker's scope
 *     kills the supervisor and its trainer);
 *   - the runner ignoring a recorded launch and its write-ahead (always
 *     preflighting and launching): the test fails (the run folder is not
 *     empty and the re-attempt is refused). Ignoring only the recorded launch
 *     is caught by the write-ahead, which re-adopts the same supervisor.
 *
 * Ordinary CPU runs explicitly stage the no-manager branch below. They prove
 * process survival and re-attachment, and do not validate a real cgroup stop.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
process.env.COMFY_URL = "http://127.0.0.1:9";
const fx = await import("./training-fixtures.mjs");
await fx.fakeSparkInstall();
// Ordinary CPU tests exercise the existing no-manager branch. Real systemd
// scopes can escape the inherited device fence and require a separate test lane.
const scopeProbeBin = await fx.sandbox("reattach-no-manager");
await fs.writeFile(path.join(scopeProbeBin, "systemd-run"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const originalPath = process.env.PATH;
process.env.PATH = `${scopeProbeBin}:${originalPath}`;
after(async () => { process.env.PATH = originalPath; await fs.rm(scopeProbeBin, { recursive: true, force: true }); });
const { writeClip } = await import("./lab-media-fixtures.mjs");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { cockpitDb } = await import("@/lib/server/sqlite");
const { createCharacter } = await import("@/lib/projects/character-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const lock = await import("@/lib/comfy/ltx-lock");
const training = await import("@/lib/training/training-job-server");
const { trainerScopeAvailable } = await import("@/lib/training/trainer-process-server");
const setsRoute = await import("@/app/api/training/sets/route");
const itemsRoute = await import("@/app/api/training/sets/[setId]/items/route");

const json = (body) => new Request("http://localhost/api/training", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (params) => ({ params: Promise.resolve(params) });

function seedLabRun(output) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at, started_at, finished_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?, ?, ?)`,
  ).run(runId, runId, at, at, at, at);
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: output.ref, sha256: output.sha256, byteLength: output.byteLength, mediaKind: "video" } }), runId);
  cockpitDb().prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, 't2v', 'fixture', ?, 'a world', 1, ?, ?)`,
  ).run(runId, "0".repeat(64), at, at);
  return runId;
}

function cgroupOf(pid) {
  try {
    return readFileSync(`/proc/${pid}/cgroup`, "utf8").trim();
  } catch {
    return "";
  }
}

test("a trainer outlives its worker's death (its cgroup stopped where systemd can), and the next worker re-attaches and finishes it", { timeout: 120_000 }, async () => {
  const scoped = await trainerScopeAvailable();
  if (!scoped) process.env.ZB_TRAINER_OWN_SCOPE = "0";
  const character = await createCharacter({ name: "Bandwidth", description: "" });
  const set = (await (await setsRoute.POST(json({ subjectId: character.id, trigger: "bndwdth" }))).json()).set;
  const clip = await writeClip({ subfolder: `video/lab/${randomUUID()}`, filename: "take.mp4", frames: 49, audio: false });
  const labRun = seedLabRun(clip);
  assert.equal((await itemsRoute.POST(json({ kind: "take-clip", runId: labRun, caption: "bndwdth on a rain rooftop" }), ctx({ setId: set.setId }))).status, 201);
  const started = await training.startTrainingRun({ setId: set.setId, recipeId: "ltx25-subject-smoke-30" });
  const jobId = started.job.id;

  // "Next": the real worker in a process of its own, in a scope of its own where systemd can give one.
  // The same isolated database, stores and ComfyUI roots as this file (NODE_TEST_CONTEXT keeps the stores isolated;
  // only the path aliases are registered, so tests/setup.mjs does not hand the child a sandbox of its own).
  const env = { ...process.env, FAKE_AITK: JSON.stringify({ step_s: 0.25, load_s: 0.3 }) };
  const nodeArgs = ["--experimental-strip-types", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--disable-warning=ExperimentalWarning", "--conditions", "react-server", "--import", "./scripts/register-path-aliases.mjs", "tests/fixtures/trainer/worker-child.mjs"];
  const workerUnit = `zb-test-next-${randomUUID().slice(0, 8)}`;
  const child = scoped
    ? spawn("systemd-run", ["--user", "--scope", "--quiet", "--collect", `--unit=${workerUnit}`, "--", process.execPath, ...nodeArgs], { env, stdio: ["ignore", "pipe", "pipe"] })
    : spawn(process.execPath, nodeArgs, { env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  child.stdout.on("data", (chunk) => { said += chunk; });
  child.stderr.on("data", (chunk) => { said += chunk; });
  const exited = new Promise((resolve) => child.on("exit", resolve));

  const launch = await fx.waitFor(() => jobs.getJob(jobId)?.result.launch, { what: "the child's launch", timeoutMs: 60_000 })
    .catch((error) => { throw new Error(`${error.message}; the worker said: ${said}`); });
  await fx.waitFor(() => (jobs.getJob(jobId)?.result.progress?.step ?? 0) >= 3, { what: "step 3", timeoutMs: 30_000 });
  const trainer = JSON.parse(await fs.readFile(path.join(launch.runDir, "trainer.json"), "utf8"));
  const workerCgroup = cgroupOf(child.pid);
  if (scoped) {
    // What a restart of Next's unit does to Next's cgroup: everything in it is killed.
    execFileSync("systemctl", ["--user", "stop", `${workerUnit}.scope`]);
  } else {
    child.kill("SIGKILL");
  }
  await exited;
  assert.doesNotMatch(said, /CHILD DONE/, "the worker died mid-training");

  // 1. The supervisor and its trainer are still running, in a scope of their own.
  assert.equal(fx.alive(launch.pid), true, "the supervisor survived the worker's death");
  assert.equal(fx.alive(trainer.pid), true, "and so did its trainer");
  if (scoped) {
    assert.equal(launch.scope, "systemd");
    assert.match(workerCgroup, new RegExp(`${workerUnit}\\.scope`), "the worker ran in its own scope");
    assert.match(cgroupOf(launch.pid), /zb-trainer-[0-9a-f]{8}-[0-9a-f]{8}\.scope/, "the supervisor sits in a scope of its own");
  } else {
    assert.equal(launch.scope, "none");
  }
  assert.equal(lock.ltxSlotSnapshot()?.promptId, `training:${jobId}`, "the slot is still the training attempt's");

  // 2. The next worker claims ONLY the training Run once the dead lease lapses, and re-attaches.
  const generation = jobs.bootWorkerGeneration("gpu");
  const next = await fx.waitFor(() => jobs.claimNextGpuJob({ workerName: "gpu", owner: "next-worker", generation, leaseMs: 30_000 }), { what: "the lapsed lease", timeoutMs: 10_000 });
  assert.equal(next.id, jobId);
  await training.runTrainingJob(next, { workerName: "gpu", owner: "next-worker", generation, leaseMs: 30_000 }, {
    heartbeatMs: 100, pollMs: 80, slotWaitMs: 50,
    prepare: async () => { throw new Error("a re-attach never asks the guardian again"); },
    launch: async () => { throw new Error("a re-attach never launches again"); },
    readComfyAfter: async () => ({ policy: "studio" }),
  });
  const settled = jobs.getJob(jobId);
  assert.equal(settled.status, "succeeded", settled.lastError ?? "");
  assert.ok(settled.result.reattachedAt, "it re-attached");
  assert.equal(settled.result.launch.pid, launch.pid, "to the same supervisor");
  const record = training.readTrainingRunView(started.run.runId).run.record;
  assert.deepEqual(record.setAudit, started.run.record.setAudit, "the Start audit survives a worker restart");
  assert.deepEqual(record.setAudit, { status: "not-run", auditSha256: null });
  assert.equal(record.attempts.length, 1);
  assert.equal(record.attempts[0].outcome, "completed");
  assert.equal(record.attempts[0].launch.pid, launch.pid);
  assert.equal(fx.alive(launch.pid), false, "the supervisor finished");
  assert.equal(lock.ltxSlotSnapshot(), null, "and the slot was released at the end");
});
