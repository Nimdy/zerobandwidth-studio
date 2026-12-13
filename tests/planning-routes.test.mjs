import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";

// The queue route imports "next/server", which Node resolves only with its
// extension; the same one-line resolver inspection-service-routes uses.
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/**
 * THE PLANNING ROUTES AND THE QUEUE, DRIVEN THROUGH THE REAL HANDLERS
 * (design §3.2, #180).
 *
 * Two deterministic stages are registered here, in the test — `fake.up`
 * (no inputs) and `fake.down` (reads the accepted `fake-up`) — because no
 * real stage ships in this slice. The route files, the server module, the
 * runner, the SQLite tables and the project store are all the real ones, in
 * an isolated data directory. ComfyUI is a fetch stub answering an empty
 * queue, so nothing here can reach a real render server.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "planning-routes-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
// The queue's raw-ComfyUI probe is answered by a stub (an idle ComfyUI), so a
// unit test never reaches a real render server and the planning rows are seen
// beside a READABLE, empty Comfy queue.
process.env.COMFY_URL = "http://comfy.planning-test.invalid";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith(process.env.COMFY_URL)) {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    return Response.json({});
  }
  return realFetch(url, init);
};
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { registerPlanningPass } = await import("@/lib/projects/planning/registry");
const { acceptedPlanningInputShas, getPlanningArtifact } = await import("@/lib/projects/planning/artifact-store");
const { getPlanningJob } = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const tableRoute = await import("@/app/api/projects/[projectId]/planning/route");
const stageRoute = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
const runRoute = await import("@/app/api/projects/[projectId]/planning/[stage]/run/route");
const acceptRoute = await import("@/app/api/projects/[projectId]/planning/[stage]/accept/route");
const lockRoute = await import("@/app/api/projects/[projectId]/planning/[stage]/lock/route");
const queueRoute = await import("@/app/api/queue/route");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 2000, maxAttempts: 3 });

let upGate = null;
let upRuns = 0;
let upSignal = null;
const downInputs = [];
const unregister = [
  registerPlanningPass("fake.up", {
    kind: "fake-up",
    passVersion: "up@1",
    inputs: () => ({}),
    run: async (ctx) => {
      upRuns += 1;
      upSignal = ctx.signal;
      if (upGate) await upGate.promise;
      return { content: { take: upRuns }, findings: [{ code: "W1", severity: "warn" }], metrics: { tokens: 12 } };
    },
  }),
  registerPlanningPass("fake.down", {
    kind: "fake-down",
    passVersion: "down@1",
    inputs: (project) => acceptedPlanningInputShas(project.id, ["fake-up:"]),
    run: async (ctx) => {
      downInputs.push(ctx.readInput("fake-up:")?.content ?? null);
      return { content: { text: `from ${JSON.stringify(ctx.readInput("fake-up:")?.content)}` } };
    },
    validate: (content) =>
      content && typeof content === "object" && typeof content.text === "string" ? null : "content.text must be a string",
  }),
];

after(async () => {
  globalThis.fetch = realFetch;
  for (const off of unregister) off();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const ctx = (params) => ({ params: Promise.resolve(params) });
function request(method, url, body) {
  const init = { method };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  return new Request(`http://local${url}`, init);
}
async function answer(response) {
  return { status: response.status, body: await response.json() };
}
const table = async (projectId) =>
  answer(await tableRoute.GET(request("GET", `/api/projects/${projectId}/planning`), ctx({ projectId })));
const stageGet = async (projectId, stage, key = "") =>
  answer(await stageRoute.GET(request("GET", `/api/projects/${projectId}/planning/${stage}?key=${encodeURIComponent(key)}`), ctx({ projectId, stage })));
const put = async (projectId, stage, body) =>
  answer(await stageRoute.PUT(request("PUT", `/api/projects/${projectId}/planning/${stage}`, body), ctx({ projectId, stage })));
const run = async (projectId, stage, body) =>
  answer(await runRoute.POST(request("POST", `/api/projects/${projectId}/planning/${stage}/run`, body), ctx({ projectId, stage })));
const accept = async (projectId, stage, body) =>
  answer(await acceptRoute.POST(request("POST", `/api/projects/${projectId}/planning/${stage}/accept`, body), ctx({ projectId, stage })));
const lock = async (projectId, stage, body) =>
  answer(await lockRoute.POST(request("POST", `/api/projects/${projectId}/planning/${stage}/lock`, body), ctx({ projectId, stage })));
const queue = async () => answer(await queueRoute.GET());
const cockpitJobCount = () => Number(cockpitDb().prepare("SELECT count(*) AS n FROM cockpit_jobs").get().n);

async function waitFor(predicate, label, timeoutMs = 5000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
const settled = (jobId) => waitFor(() => {
  const job = getPlanningJob(jobId);
  return job && !["queued", "running"].includes(job.status) ? job : null;
}, `planning job ${jobId}`);
function gate() {
  let open;
  const promise = new Promise((resolve) => { open = resolve; });
  return { promise, open };
}
const freshProject = () => store.createProject({ name: `Planning route ${randomUUID().slice(0, 8)}` });

test("validation: unknown project and stage, malformed bodies", async () => {
  const project = await freshProject();
  assert.equal((await table("no-such-project")).status, 404);
  assert.equal((await run("no-such-project", "fake.up", {})).status, 404);
  const unknown = await run(project.id, "no.such-stage", {});
  assert.equal(unknown.status, 404);
  assert.match(unknown.body.error, /No planning stage/);
  assert.equal((await stageGet(project.id, "no.such-stage")).status, 404);

  for (const body of ["{not json", [1, 2], { key: 5 }, { note: 7 }, { key: "x".repeat(201) }, { note: "n".repeat(2001) }]) {
    assert.equal((await run(project.id, "fake.up", body)).status, 400, `run refuses ${JSON.stringify(body).slice(0, 40)}`);
  }
  assert.equal((await put(project.id, "fake.down", { key: "" })).status, 400, "PUT needs content");
  assert.equal((await put(project.id, "fake.down", { content: { text: "x" } })).status, 400, "PUT needs a key");
  const invalid = await put(project.id, "fake.down", { key: "", content: { text: 3 } });
  assert.equal(invalid.status, 422, "the stage's schema hook refuses it");
  assert.match(invalid.body.error, /content\.text must be a string/);
  assert.equal((await accept(project.id, "fake.up", {})).status, 400);
  assert.equal((await accept(project.id, "fake.up", { artifactId: randomUUID() })).status, 404);
  assert.equal((await lock(project.id, "fake.up", { key: "" })).status, 400, "locked must be a boolean");
  assert.equal((await lock(project.id, "fake.up", { key: "", locked: true })).status, 409, "nothing accepted to lock");
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM planning_jobs WHERE project_id = ?").get(project.id).n, 0);
});

test("run: 202, listed in /api/queue as a planning pass with no cockpit_jobs row, refused while queued or running", async () => {
  const project = await freshProject();
  const before = cockpitJobCount();
  upGate = gate();
  try {
    const first = await run(project.id, "fake.up", { note: "first take, darker" });
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.match(first.body.planningJobId, /^[0-9a-f-]{36}$/);
    await waitFor(() => getPlanningJob(first.body.planningJobId).status === "running", "running");

    const again = await run(project.id, "fake.up", {});
    assert.equal(again.status, 409, "the same pass is already running");
    assert.match(again.body.error, /already running/);

    const listed = await queue();
    assert.equal(listed.status, 200);
    const row = listed.body.items.find((item) => item.jobId === first.body.planningJobId);
    assert.ok(row, "the planning job is on /api/queue");
    assert.equal(row.kind, "planning pass");
    assert.equal(row.stage, "fake.up");
    assert.equal(row.status, "running");
    assert.equal(row.projectId, project.id);
    assert.equal(row.jobClass, "cpu");
    assert.match(row.shotLabel, new RegExp(`${project.name} · fake\\.up`));
    assert.equal(listed.body.comfyReachable, true, "the response keeps its shape; the stubbed Comfy queue was read");
    assert.equal(cockpitJobCount(), before, "no cockpit_jobs row, so no fence and no GPU ledger entry");

    const stageTable = await table(project.id);
    const upRow = stageTable.body.stages.find((s) => s.stage === "fake.up").keys.find((k) => k.key === "");
    assert.equal(upRow.jobs[0].status, "running");
  } finally {
    upGate.open();
    upGate = null;
  }
  const job = await settled((await table(project.id)).body.stages.find((s) => s.stage === "fake.up").keys[0].jobs[0].id);
  const { readActivity } = await import("@/lib/projects/activity");
  const events = await readActivity(project.id, 50);
  assert.ok(
    events.some((event) => /Planning pass queued · fake\.up · note: first take, darker/.test(event.message)),
    "the person's note is kept in the activity log",
  );
  assert.equal(job.status, "done");
  assert.equal(getPlanningArtifact(job.artifactId).status, "draft");
  assert.equal((await queue()).body.items.some((item) => item.jobId === job.id), false, "a finished pass leaves the queue");
});

test("the gate: downstream is refused until upstream is accepted; accept supersedes; an upstream edit stales it", async () => {
  const project = await freshProject();
  const refused = await run(project.id, "fake.down", {});
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Accept the upstream first: fake-up is not accepted yet\./, "an unknown kind by its name, without the ref's colon");
  const waiting = (await table(project.id)).body.stages.find((s) => s.stage === "fake.down").keys[0];
  assert.deepEqual(waiting.missingInputs, ["fake-up:"]);

  const upJob = await settled((await run(project.id, "fake.up", {})).body.planningJobId);
  const upDraft = upJob.artifactId;
  const upAccepted = await accept(project.id, "fake.up", { artifactId: upDraft });
  assert.equal(upAccepted.status, 200, JSON.stringify(upAccepted.body));
  assert.equal(upAccepted.body.artifact.status, "accepted");
  assert.deepEqual(upAccepted.body.projection, { status: "none" }, "no stage projects in this slice; the hook point says so");

  const downJob = await settled((await run(project.id, "fake.down", {})).body.planningJobId);
  assert.equal(downJob.status, "done", downJob.error ?? "");
  const downDraft = getPlanningArtifact(downJob.artifactId);
  assert.deepEqual(downDraft.inputs, { "fake-up:": getPlanningArtifact(upDraft).contentSha }, "the input it read is recorded by hash");
  assert.deepEqual(downInputs.at(-1), getPlanningArtifact(upDraft).content, "the pass read the accepted upstream it recorded");
  assert.equal((await accept(project.id, "fake.down", { artifactId: downDraft.id })).status, 200);

  let downRow = (await table(project.id)).body.stages.find((s) => s.stage === "fake.down").keys[0];
  assert.equal(downRow.acceptedId, downDraft.id);
  assert.equal(downRow.stale, false);

  // The artist rewrites the upstream. Everything made from the old one is now stale, and says why.
  const edit = await put(project.id, "fake.up", { key: "", content: { take: "artist" } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.artifact.origin, "artist-edit");
  assert.equal(edit.body.artifact.status, "accepted");
  assert.equal(edit.body.artifact.locked, true, "an artist edit is locked by default");
  assert.equal(getPlanningArtifact(upDraft).status, "superseded");

  downRow = (await table(project.id)).body.stages.find((s) => s.stage === "fake.down").keys[0];
  assert.equal(downRow.stale, true);
  assert.equal(downRow.staleReasons[0].input, "fake-up:");
  assert.equal(downRow.staleReasons[0].reason, "changed");
  assert.match(downRow.staleSummary[0], /fake-up: changed/);

  const upRow = (await table(project.id)).body.stages.find((s) => s.stage === "fake.up").keys[0];
  assert.equal(upRow.locked, true);
  assert.equal(upRow.acceptedOrigin, "artist-edit");

  // Versions carry findings and metrics.
  const versions = await stageGet(project.id, "fake.up");
  assert.equal(versions.status, 200);
  assert.deepEqual(versions.body.versions.map((v) => [v.version, v.status, v.origin]), [
    [2, "accepted", "artist-edit"],
    [1, "superseded", "brain"],
  ]);
  assert.deepEqual(versions.body.versions[1].findings, [{ code: "W1", severity: "warn" }]);
  assert.deepEqual(versions.body.versions[1].metrics, { tokens: 12 });
});

test("a locked version still reports stale and is never replaced: no run, no accept over it, until unlocked", async () => {
  const project = await freshProject();
  const up1 = await settled((await run(project.id, "fake.up", {})).body.planningJobId);
  await accept(project.id, "fake.up", { artifactId: up1.artifactId });
  const down1 = await settled((await run(project.id, "fake.down", {})).body.planningJobId);
  await accept(project.id, "fake.down", { artifactId: down1.artifactId });
  const lockedSha = getPlanningArtifact(down1.artifactId).contentSha;
  const locked = await lock(project.id, "fake.down", { key: "", locked: true });
  assert.equal(locked.status, 200);
  assert.equal(locked.body.artifact.locked, true);

  // Upstream moves (artist edit), so down1 is stale — and locked.
  assert.equal((await put(project.id, "fake.up", { key: "", content: { take: "moved" } })).status, 200);
  const row = (await table(project.id)).body.stages.find((s) => s.stage === "fake.down").keys[0];
  assert.equal(row.stale, true, "locked does not hide staleness");
  assert.equal(row.locked, true);

  const refused = await run(project.id, "fake.down", {});
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /locked/);

  // Unlock, run, and the new draft still cannot be accepted over a re-lock.
  assert.equal((await lock(project.id, "fake.down", { key: "", locked: false })).status, 200);
  const down2 = await settled((await run(project.id, "fake.down", {})).body.planningJobId);
  assert.equal(down2.status, "done");
  assert.equal((await lock(project.id, "fake.down", { key: "", locked: true })).status, 200);
  const overLock = await accept(project.id, "fake.down", { artifactId: down2.artifactId });
  assert.equal(overLock.status, 409);
  assert.equal(getPlanningArtifact(down1.artifactId).status, "accepted", "the locked version was never overwritten");
  assert.equal(getPlanningArtifact(down1.artifactId).contentSha, lockedSha);
  assert.equal(getPlanningArtifact(down2.artifactId).status, "draft");
});

test("the queue's stop switch cancels a planning pass, and its late result is discarded", async () => {
  const project = await freshProject();
  upGate = gate();
  const runsBefore = upRuns;
  try {
    const started = await run(project.id, "fake.up", {});
    await waitFor(() => getPlanningJob(started.body.planningJobId).status === "running" && upRuns > runsBefore, "the pass is running");
    const killed = await answer(await queueRoute.POST(request("POST", "/api/queue", { action: "kill", jobId: started.body.planningJobId })));
    assert.equal(killed.status, 200);
    assert.equal(killed.body.killed, true);
    assert.equal(getPlanningJob(started.body.planningJobId).status, "cancelled");
    assert.equal(upSignal?.aborted, true, "the kill tells the running pass to stop, at once, not at the next heartbeat");
  } finally {
    upGate.open();
    upGate = null;
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal((await stageGet(project.id, "fake.up")).body.versions.length, 0, "nothing written for a cancelled pass");
});

test("the stage table derives one status per key, and a run on unchanged inputs is shown as a link, not a new take", async () => {
  const project = await freshProject();
  const status = async (stage) => (await table(project.id)).body.stages.find((s) => s.stage === stage).keys[0].status;
  assert.equal(await status("fake.up"), "ready");
  assert.equal(await status("fake.down"), "waiting-upstream");

  const first = await settled((await run(project.id, "fake.up", {})).body.planningJobId);
  assert.equal(await status("fake.up"), "draft");
  const second = await settled((await run(project.id, "fake.up", {})).body.planningJobId);
  assert.equal(second.artifactId, first.artifactId, "identical inputs: the draft already there answers");
  const jobsView = (await stageGet(project.id, "fake.up")).body.jobs;
  assert.equal(jobsView.find((job) => job.id === second.id).linkedExisting, true);
  assert.equal(jobsView.find((job) => job.id === first.id).linkedExisting, false);
  const tableJobs = (await table(project.id)).body.stages.find((s) => s.stage === "fake.up").keys[0].jobs;
  assert.equal(tableJobs.find((job) => job.id === second.id).linkedExisting, true);

  await accept(project.id, "fake.up", { artifactId: first.artifactId });
  assert.equal(await status("fake.up"), "accepted");
  assert.equal(await status("fake.down"), "ready");
});

test("accepting a draft made from an upstream that has since moved says it is stale", async () => {
  const project = await freshProject();
  const up = await settled((await run(project.id, "fake.up", {})).body.planningJobId);
  await accept(project.id, "fake.up", { artifactId: up.artifactId });
  const down = await settled((await run(project.id, "fake.down", {})).body.planningJobId);
  assert.equal((await put(project.id, "fake.up", { key: "", content: { take: "moved" } })).status, 200);
  const accepted = await accept(project.id, "fake.down", { artifactId: down.artifactId });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.artifact.status, "accepted");
  assert.equal(accepted.body.stale, true, "an approval of what it saw, reported as stale");
  assert.equal(accepted.body.staleReasons[0].input, "fake-up:");
  assert.equal(accepted.body.staleReasons[0].reason, "changed");
  const fresh = await settled((await run(project.id, "fake.down", {})).body.planningJobId);
  const clean = await accept(project.id, "fake.down", { artifactId: fresh.artifactId });
  assert.equal(clean.body.stale, false);
});

test("pressing run on a job that is already queued still wakes the runner", async () => {
  const project = await freshProject();
  const { createPlanningJob } = await import("@/lib/projects/planning/job-store");
  const { planningSha } = await import("@/lib/projects/planning/staleness");
  // Queued behind the runner's back: nothing has woken it for this job.
  runner.abandonPlanningRunnerForTests();
  const stuck = createPlanningJob({ projectId: project.id, stage: "fake.up", key: "", inputsSha: planningSha({}), passVersion: "up@1" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(getPlanningJob(stuck.id).status, "queued");
  const again = await run(project.id, "fake.up", {});
  assert.equal(again.status, 409);
  assert.equal((await settled(stuck.id)).status, "done", "the refusal woke the runner and the job ran");
  runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 2000, maxAttempts: 3 });
});

/*
 * SECTIONS IN THE ORDER A PERSON COUNTS THEM (2026-09-27). The table sorted
 * its keys as text, so the Board's section chips read Section 0, 1, 10, 11,
 * 2 ... 9. Section keys are listed by number; any other key (a place's id)
 * as text, as it always was.
 */
test("the stage table lists section keys by number (0, 1, 2, 10, 11) and any other key as text", async () => {
  const project = await freshProject();
  const off = [
    registerPlanningPass("fake.sections", { kind: "fake-sections", passVersion: "sections@1", inputs: () => ({}), keys: () => ["2", "10", "0", "11", "1"], run: async () => ({ content: {} }) }),
    registerPlanningPass("fake.places", { kind: "fake-places", passVersion: "places@1", inputs: () => ({}), keys: () => ["the-yard", "a-loft", "the-bench"], run: async () => ({ content: {} }) }),
  ];
  try {
    const { status, body } = await table(project.id);
    assert.equal(status, 200);
    const keysOf = (stage) => body.stages.find((row) => row.stage === stage).keys.map((row) => row.key);
    assert.deepEqual(keysOf("fake.sections"), ["0", "1", "2", "10", "11"], "by number, never as text");
    assert.deepEqual(keysOf("fake.places"), ["a-loft", "the-bench", "the-yard"], "other keys as text");
  } finally {
    for (const unregisterPass of off) unregisterPass();
  }
});
