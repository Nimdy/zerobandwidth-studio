/**
 * NO AUTO-TRAINING (issue #181; PLAN §3 and §7; DIRECTOR_AUTHORITY.canAutoTrain
 * is false). A training run holds the whole GPU pool for hours, so it starts
 * only when the artist presses Start (or Resume) in the Lab's Training tab.
 *
 * What is held, by the source (a behavioural test cannot see WHICH function
 * something calls, and that was the whole defect of the unattended still
 * composer, AGENTS.md 2026-09-21):
 *   1. the Director is advisor-only and cannot auto-train;
 *   2. the commands that enqueue training (`startTrainingRun`,
 *      `resumeTrainingRun`) are reached only from their two POST routes, and
 *      the ledger insert (`createTrainingJob`) only from those commands;
 *   3. nothing that runs on its own (the Director, the heartbeat, the planning
 *      runner, the ladders and chains, instrumentation) reaches the training
 *      modules at all;
 *   4. reading is not acting: the training GETs change no row and start no
 *      worker, even with a Run queued; and the start route refuses a body that
 *      does not say action "start".
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `import { startTrainingRun } from "@/lib/training/training-job-server"`
 *     added to lib/director/heartbeat.ts: tests 2 and 3 fail;
 *   - the start route accepting a body without action "start": test 4 fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { mock } from "node:test";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const ROOT = process.cwd();

function walk(dir, out = []) {
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx|mjs)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

function code(file) {
  return readFileSync(path.join(ROOT, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
}

const SOURCES = [...walk("app"), ...walk("lib"), ...walk("components"), ...walk("scripts"), "instrumentation.ts", "instrumentation-node.ts"];

function users(name) {
  const pattern = new RegExp(`\\b${name}\\b`);
  return SOURCES.filter((file) => pattern.test(code(file))).sort();
}

test("1. the Director is advisor-only and cannot auto-train", async () => {
  const { DIRECTOR_AUTHORITY } = await import("@/lib/director/authority");
  assert.equal(DIRECTOR_AUTHORITY.canAutoTrain, false);
  assert.equal(DIRECTOR_AUTHORITY.canQueueRenders, false);
});

test("2. the enqueue commands are reached only from their POST routes, and the ledger insert only from them", () => {
  assert.deepEqual(users("startTrainingRun"), ["app/api/training/runs/route.ts", "lib/training/training-job-server.ts"]);
  assert.deepEqual(users("resumeTrainingRun"), ["app/api/training/runs/[runId]/resume/route.ts", "lib/training/training-job-server.ts"]);
  assert.deepEqual(users("extendTrainingRun"), ["app/api/training/runs/[runId]/extend/route.ts", "lib/training/training-continuation-server.ts"]);
  assert.deepEqual(users("createTrainingJob"), ["lib/projects/gpu-job-store.ts", "lib/training/training-continuation-server.ts", "lib/training/training-job-server.ts"]);
});

test("3. nothing that runs on its own reaches the training modules", () => {
  const unattended = SOURCES.filter((file) =>
    file.startsWith("lib/director/")
    || file.startsWith("lib/projects/planning/")
    || file === "lib/lab/lab-ladder-server.ts"
    || file === "lib/lab/lab-chain-server.ts"
    || file === "instrumentation.ts"
    || file === "instrumentation-node.ts");
  assert.ok(unattended.length > 10, "the unattended set was found");
  const reaching = unattended.filter((file) => /lib\/training\/|trainingJob|TrainingRun\b|startTraining|resumeTraining/.test(code(file)));
  assert.deepEqual(reaching, []);
});

test("4. reading is not acting: the GETs change no row and start no worker; the start route needs action start", async () => {
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
  resetRuntimePolicyCache();
  const kicks = { count: 0 };
  mock.module("@/lib/projects/render-job-server", { namedExports: { ensureGpuJobWorker: () => { kicks.count += 1; } } });
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const { createCharacter } = await import("@/lib/projects/character-store");
  const setsRoute = await import("@/app/api/training/sets/route");
  const runsRoute = await import("@/app/api/training/runs/route");
  const runRoute = await import("@/app/api/training/runs/[runId]/route");
  const character = await createCharacter({ name: "Zero", description: "" });
  const set = (await (await setsRoute.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ subjectId: character.id, trigger: "zro" }) }))).json()).set;
  // A queued training Run, inserted as the start command would leave it.
  const runId = randomUUID();
  const jobId = randomUUID();
  const at = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO subject_training_runs (run_id, set_id, set_digest, manifest_json, subject_id, subject_name, trigger_word, recipe_id, recipe_version, recipe_digest, recipe_json, backend_id, run_dir, status, record_json, created_at, updated_at)
     VALUES (?, ?, ?, '{"items":[]}', ?, 'Zero', 'zro', 'ltx25-subject-smoke-30', 1, ?, '{}', 'ai-toolkit', '/nowhere', 'queued', '{}', ?, ?)`,
  ).run(runId, set.setId, "a".repeat(64), character.id, "b".repeat(64), at, at);
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'training', 'gpu', 'queued', '__library__', 'training-run', ?, '{"subjectName":"Zero","mode":"start"}', '{}', ?, ?)`,
  ).run(jobId, runId, at, at);
  const snapshot = () => JSON.stringify([
    cockpitDb().prepare("SELECT * FROM cockpit_jobs ORDER BY id").all(),
    cockpitDb().prepare("SELECT * FROM subject_training_runs ORDER BY run_id").all(),
    cockpitDb().prepare("SELECT key, value FROM cockpit_kv WHERE key LIKE 'training%' OR key = 'ltx-slot' ORDER BY key").all(),
  ]);
  const before = snapshot();
  const listed = await (await runsRoute.GET()).json();
  assert.equal(listed.runs.find((run) => run.run.runId === runId).active.label, "Training Zero · queued");
  const read = await runRoute.GET(new Request("http://localhost"), { params: Promise.resolve({ runId }) });
  assert.equal(read.status, 200);
  assert.equal(snapshot(), before, "no row changed");
  assert.equal(kicks.count, 0, "no worker was started by a read");

  const noAction = await runsRoute.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ setId: set.setId, recipeId: "ltx25-subject-smoke-30" }) }));
  assert.equal(noAction.status, 400);
  const wrongAction = await runsRoute.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ action: "auto", setId: set.setId, recipeId: "ltx25-subject-smoke-30" }) }));
  assert.equal(wrongAction.status, 400);
  assert.equal(snapshot(), before, "a body that does not ask to start queues nothing");
  assert.equal(kicks.count, 0);
});
