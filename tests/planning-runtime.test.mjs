import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

/**
 * THE PLANNING RUNTIME, THROUGH THE REAL STORE (design §3.1, #180).
 *
 * The tables and their triggers, the artifact store, the pure staleness
 * function and the in-process runner, against an isolated SQLite file and an
 * isolated project store. The only fake is the pass itself: a deterministic
 * stage registered here, in the test, because no real stage ships in this
 * slice. Everything it proves is about the runtime:
 *
 *   1. content is append-only and status only moves forward, BY TRIGGER, so a
 *      writer that bypasses the store is refused too
 *   2. accepting supersedes in one transaction and the one-accepted index holds
 *   3. staleness is a pure function of recorded inputs against the accepted set
 *   4. the runner runs one job at a time, links identical inputs instead of
 *      re-running, survives being killed mid-pass, writes nothing for a
 *      deleted project or a failed pass, and never touches cockpit_jobs or the
 *      destructive-admission fences
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "planning-runtime-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const { registerPlanningPass } = await import("@/lib/projects/planning/registry");
const staleness = await import("@/lib/projects/planning/staleness");
const admission = await import("@/lib/projects/destructive-admission");

after(async () => {
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const FAST = { heartbeatMs: 20, expireMs: 150, maxAttempts: 3 };
const sha = (text) => staleness.planningSha(text);
const db = () => cockpitDb();
const cockpitJobCount = () => Number(db().prepare("SELECT count(*) AS n FROM cockpit_jobs").get().n);

async function waitFor(predicate, label, timeoutMs = 5000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function freshProject() {
  return store.createProject({ name: `Planning ${randomUUID().slice(0, 8)}` });
}

function draft(projectId, overrides = {}) {
  return artifacts.createPlanningDraft({
    projectId,
    kind: "song.notes",
    key: "",
    schemaVersion: 1,
    passVersion: "notes@1",
    inputs: {},
    content: { moods: ["dusk"] },
    origin: "brain",
    ...overrides,
  });
}

function gate() {
  let open;
  const promise = new Promise((resolve) => { open = resolve; });
  return { promise, open };
}

/* ------------------------------------------------------------ 1. triggers */

test("the trigger rejects every content UPDATE, and status only moves forward", async () => {
  const project = await freshProject();
  const a = draft(project.id);
  const refused = [
    ["content_json", "'{\"moods\":[\"noon\"]}'"],
    ["content_sha", `'${"0".repeat(64)}'`],
    ["inputs_json", "'{\"song.map:\":\"x\"}'"],
    ["inputs_sha", `'${"1".repeat(64)}'`],
    ["kind", "'pitch'"],
    ["key", "'scene-2'"],
    ["version", "7"],
  ];
  for (const [column, value] of refused) {
    assert.throws(
      () => db().prepare(`UPDATE planning_artifacts SET ${column} = ${value} WHERE id = ?`).run(a.id),
      /append-only/,
      `an UPDATE of ${column} must be refused`,
    );
  }
  assert.deepEqual(artifacts.getPlanningArtifact(a.id).content, { moods: ["dusk"] }, "the content is unchanged");
  assert.throws(() => db().prepare("DELETE FROM planning_artifacts WHERE id = ?").run(a.id), /append-only/);

  // The lock is the artist's and moves freely; it is not content.
  db().prepare("UPDATE planning_artifacts SET locked = 1 WHERE id = ?").run(a.id);
  db().prepare("UPDATE planning_artifacts SET locked = 0 WHERE id = ?").run(a.id);

  // Forward only.
  artifacts.acceptPlanningArtifact(project.id, "song.notes", a.id, { decidedBy: "artist" });
  assert.throws(() => db().prepare("UPDATE planning_artifacts SET status = 'draft' WHERE id = ?").run(a.id), /only moves forward/);
  assert.throws(() => db().prepare("UPDATE planning_artifacts SET status = 'rejected' WHERE id = ?").run(a.id), /only moves forward/);
  const b = draft(project.id);
  artifacts.rejectPlanningArtifact(project.id, "song.notes", b.id, { decidedBy: "artist" });
  assert.throws(() => db().prepare("UPDATE planning_artifacts SET status = 'accepted' WHERE id = ?").run(b.id), /only moves forward/);
  const c = draft(project.id);
  artifacts.acceptPlanningArtifact(project.id, "song.notes", c.id, { decidedBy: "artist" });
  assert.equal(artifacts.getPlanningArtifact(a.id).status, "superseded");
  assert.throws(() => db().prepare("UPDATE planning_artifacts SET status = 'accepted' WHERE id = ?").run(a.id), /only moves forward/);
  assert.throws(
    () => db().prepare("UPDATE planning_artifacts SET status = 'draft' WHERE id = ?").run(a.id),
    /only moves forward/,
  );

  // Inserts are checked too: an artifact is born a draft or (artist) accepted.
  assert.throws(
    () => db().prepare(
      `INSERT INTO planning_artifacts (id, project_id, kind, key, version, schema_version, pass_version, inputs_json, inputs_sha,
         content_json, content_sha, origin, status, created_at)
       VALUES (?, ?, 'song.notes', '', 99, 1, 'x', '{}', ?, '{}', ?, 'brain', 'superseded', ?)`,
    ).run(randomUUID(), project.id, sha({}), sha({}), new Date().toISOString()),
    /malformed planning artifact/,
  );
});

/* ----------------------------------------------- 2. accept and the index */

test("accepting supersedes the previous accepted version, and one accepted per (project, kind, key) holds", async () => {
  const project = await freshProject();
  const v1 = draft(project.id, { content: { v: 1 } });
  const v2 = draft(project.id, { content: { v: 2 } });
  const other = draft(project.id, { key: "scene-2", content: { v: "other key" } });
  assert.deepEqual([v1.version, v2.version, other.version], [1, 2, 1], "versions count per key");

  artifacts.acceptPlanningArtifact(project.id, "song.notes", v1.id, { decidedBy: "artist" });
  artifacts.acceptPlanningArtifact(project.id, "song.notes", other.id, { decidedBy: "artist" });
  const second = artifacts.acceptPlanningArtifact(project.id, "song.notes", v2.id, { decidedBy: "artist" });
  assert.equal(second.superseded.id, v1.id);
  assert.equal(artifacts.getPlanningArtifact(v1.id).status, "superseded");
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "song.notes", "").id, v2.id);
  assert.equal(
    artifacts.currentAcceptedPlanningArtifact(project.id, "song.notes", "scene-2").id,
    other.id,
    "another key's accepted version is not superseded",
  );
  // Accepting it again answers and writes nothing.
  assert.equal(artifacts.acceptPlanningArtifact(project.id, "song.notes", v2.id, { decidedBy: "artist" }).changed, false);

  // A second accepted row is refused, whoever writes it: by the REPLACE guard
  // trigger first, and by the design's unique partial index behind it.
  const v3 = draft(project.id, { content: { v: 3 } });
  assert.throws(
    () => db().prepare("UPDATE planning_artifacts SET status = 'accepted' WHERE id = ?").run(v3.id),
    /one accepted planning artifact/,
  );
  const oneAccepted = db().prepare("PRAGMA index_list(planning_artifacts)").all().find((index) => index.name === "idx_planning_one_accepted");
  assert.equal(oneAccepted?.unique, 1, "the design's one-accepted index exists and is unique");
  assert.equal(oneAccepted?.partial, 1);
  assert.equal(
    db().prepare("SELECT count(*) AS n FROM planning_artifacts WHERE project_id = ? AND kind = 'song.notes' AND key = '' AND status = 'accepted'")
      .get(project.id).n,
    1,
  );
  // A superseded or rejected version cannot be accepted by the store either.
  assert.throws(
    () => artifacts.acceptPlanningArtifact(project.id, "song.notes", v1.id, { decidedBy: "artist" }),
    (error) => error.status === 409 && /superseded/.test(error.message),
  );
  // A draft from another kind or project is not found under this one.
  assert.throws(
    () => artifacts.acceptPlanningArtifact(project.id, "pitch", v3.id, { decidedBy: "artist" }),
    (error) => error.status === 404,
  );
});

test("a locked accepted version is never replaced by an accept; the artist's own edit replaces it and is locked", async () => {
  const project = await freshProject();
  const v1 = draft(project.id, { content: { v: 1 } });
  artifacts.acceptPlanningArtifact(project.id, "song.notes", v1.id, { decidedBy: "artist" });
  artifacts.setPlanningArtifactLock(project.id, "song.notes", "", true);
  const v2 = draft(project.id, { content: { v: 2 } });
  assert.throws(
    () => artifacts.acceptPlanningArtifact(project.id, "song.notes", v2.id, { decidedBy: "artist" }),
    (error) => error.status === 409 && /locked/.test(error.message),
  );
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "song.notes", "").id, v1.id);
  assert.equal(artifacts.getPlanningArtifact(v2.id).status, "draft");

  const edit = artifacts.createArtistPlanningVersion(
    { projectId: project.id, kind: "song.notes", key: "", schemaVersion: 1, passVersion: "artist-edit", inputs: {}, content: { v: "mine" } },
    "artist",
  );
  assert.equal(edit.status, "accepted");
  assert.equal(edit.origin, "artist-edit");
  assert.equal(edit.locked, true, "artist edits are locked by default");
  assert.equal(artifacts.getPlanningArtifact(v1.id).status, "superseded");
});

/* ------------------------------------------------------- 3. staleness */

test("staleness is a pure function: changed input, missing input, fresh, and a locked artifact still reports stale", () => {
  const up = sha({ up: 1 });
  const upNew = sha({ up: 2 });
  const place = sha({ place: "tunnel" });
  const artifact = { inputs: { "song.map:": up, "design.place:tunnel": place } };

  const fresh = staleness.planningArtifactStaleness(artifact, new Map([["song.map:", up], ["design.place:tunnel", place]]));
  assert.deepEqual(fresh, { stale: false, reasons: [] });

  const changed = staleness.planningArtifactStaleness(artifact, new Map([["song.map:", upNew], ["design.place:tunnel", place]]));
  assert.equal(changed.stale, true);
  assert.deepEqual(changed.reasons, [{ input: "song.map:", reason: "changed", recorded: up, current: upNew }]);

  const missing = staleness.planningArtifactStaleness(artifact, new Map([["song.map:", up]]));
  assert.equal(missing.stale, true);
  assert.deepEqual(missing.reasons, [{ input: "design.place:tunnel", reason: "missing", recorded: place, current: null }]);
  assert.match(staleness.describePlanningStaleReason(missing.reasons[0]), /no accepted version/);

  const locked = staleness.planningArtifactStaleness({ ...artifact, locked: true }, new Map([["song.map:", upNew], ["design.place:tunnel", place]]));
  assert.equal(locked.stale, true, "a lock keeps the artifact, it does not hide that its upstream moved");

  // No inputs: never stale. And the function neither reads nor writes anything.
  assert.deepEqual(staleness.planningArtifactStaleness({ inputs: {} }, new Map()), { stale: false, reasons: [] });

  // The inputs sha ignores key order; the content sha refuses what JSON cannot say.
  assert.equal(
    staleness.planningInputsSha({ a: up, b: place }),
    staleness.planningInputsSha({ b: place, a: up }),
  );
  assert.throws(() => staleness.planningJsonValue({ x: Number.NaN }), /non-finite/);
  assert.throws(() => staleness.planningJsonValue({ x: undefined }), /not JSON/);
});

test("staleness against the store: accepting a new upstream version stales what was made from the old one", async () => {
  const project = await freshProject();
  const upstream = draft(project.id, { kind: "song.map", content: { sections: 4 } });
  artifacts.acceptPlanningArtifact(project.id, "song.map", upstream.id, { decidedBy: "artist" });
  const inputs = artifacts.acceptedPlanningInputShas(project.id, ["song.map:", "design.style:"]);
  assert.equal(inputs["song.map:"], upstream.contentSha);
  assert.equal(inputs["design.style:"], null, "nothing accepted there yet");

  const notes = draft(project.id, { inputs: { "song.map:": upstream.contentSha } });
  assert.equal(staleness.planningArtifactStaleness(notes, artifacts.acceptedPlanningContentShas(project.id)).stale, false);

  const upstream2 = draft(project.id, { kind: "song.map", content: { sections: 5 } });
  artifacts.acceptPlanningArtifact(project.id, "song.map", upstream2.id, { decidedBy: "artist" });
  const now = staleness.planningArtifactStaleness(notes, artifacts.acceptedPlanningContentShas(project.id));
  assert.equal(now.stale, true);
  assert.equal(now.reasons[0].reason, "changed");
  assert.equal(now.reasons[0].current, upstream2.contentSha);
});

/* ---------------------------------------------------------- 4. runner */

function fakePass(stage, kind, behaviour) {
  const calls = [];
  const unregister = registerPlanningPass(stage, {
    kind,
    passVersion: `${stage}@1`,
    inputs: () => ({}),
    run: async (ctx) => {
      calls.push(ctx);
      return behaviour(ctx, calls.length);
    },
  });
  return { calls, unregister };
}

test("the runner runs queued jobs one at a time, in order, and writes one draft each", async () => {
  const project = await freshProject();
  const beforeCockpitJobs = cockpitJobCount();
  let active = 0;
  let peak = 0;
  const order = [];
  const { unregister } = fakePass("fake.sequential", "fake-sequential", async (ctx) => {
    active += 1;
    peak = Math.max(peak, active);
    order.push(ctx.key);
    await new Promise((resolve) => setTimeout(resolve, 30));
    active -= 1;
    return { content: { key: ctx.key }, findings: [{ code: "T1" }], metrics: { ms: 30 } };
  });
  try {
    const queued = ["a", "b", "c"].map((key) => jobs.createPlanningJob({
      projectId: project.id, stage: "fake.sequential", key, inputsSha: sha({}), passVersion: "fake.sequential@1",
    }));
    runner.ensurePlanningRunner(FAST);
    runner.ensurePlanningRunner(); // a second wake while it runs starts nothing new
    await waitFor(() => queued.every((job) => jobs.getPlanningJob(job.id).status === "done"), "three done");
    assert.equal(peak, 1, "never two passes at once");
    assert.deepEqual(order, ["a", "b", "c"], "oldest first");
    for (const job of queued) {
      const settled = jobs.getPlanningJob(job.id);
      const artifact = artifacts.getPlanningArtifact(settled.artifactId);
      assert.equal(artifact.status, "draft");
      assert.equal(artifact.planningJobId, job.id);
      assert.equal(artifact.origin, "brain");
      assert.deepEqual(artifact.findings, [{ code: "T1" }]);
      assert.deepEqual(artifact.metrics, { ms: 30 });
      assert.equal(settled.attempts, 1);
    }
    assert.equal(cockpitJobCount(), beforeCockpitJobs, "planning never writes cockpit_jobs");
  } finally {
    unregister();
  }
});

test("a job for identical inputs links the existing draft instead of running again", async () => {
  const project = await freshProject();
  const { calls, unregister } = fakePass("fake.dedupe", "fake-dedupe", async (_ctx, n) => ({ content: { take: n } }));
  try {
    const first = jobs.createPlanningJob({ projectId: project.id, stage: "fake.dedupe", key: "", inputsSha: sha({}), passVersion: "fake.dedupe@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(first.id).status === "done", "first done");
    const second = jobs.createPlanningJob({ projectId: project.id, stage: "fake.dedupe", key: "", inputsSha: sha({}), passVersion: "fake.dedupe@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(second.id).status === "done", "second done");
    assert.equal(calls.length, 1, "the pass ran once");
    assert.equal(jobs.getPlanningJob(second.id).artifactId, jobs.getPlanningJob(first.id).artifactId);
    assert.equal(artifacts.listPlanningArtifactVersions(project.id, "fake-dedupe", "").length, 1, "no duplicate version");

    // Rejecting it and asking again is asking for a different answer.
    artifacts.rejectPlanningArtifact(project.id, "fake-dedupe", jobs.getPlanningJob(first.id).artifactId, { decidedBy: "artist" });
    const third = jobs.createPlanningJob({ projectId: project.id, stage: "fake.dedupe", key: "", inputsSha: sha({}), passVersion: "fake.dedupe@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(third.id).status === "done", "third done");
    assert.equal(calls.length, 2);
    assert.equal(artifacts.listPlanningArtifactVersions(project.id, "fake-dedupe", "").length, 2);
  } finally {
    unregister();
  }
});

test("a runner killed mid-pass: the job is re-queued once its heartbeat expires and completes, once", async () => {
  const project = await freshProject();
  const hang = gate();
  const { calls, unregister } = fakePass("fake.crash", "fake-crash", async (_ctx, n) => {
    if (n === 1) await hang.promise; // the first attempt never returns while its runner lives
    return { content: { attempt: n } };
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.crash", key: "", inputsSha: sha({}), passVersion: "fake.crash@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => calls.length === 1, "first attempt started");
    const held = jobs.getPlanningJob(job.id);
    assert.equal(held.status, "running");
    assert.ok(held.runnerId);

    // Next dies. Nothing settles the row; it keeps claiming "running".
    runner.abandonPlanningRunnerForTests();
    assert.equal(jobs.getPlanningJob(job.id).status, "running");

    // Next starts again. A FRESH heartbeat is respected: the new runner does
    // not re-queue or re-run a job whose runner may still be alive.
    // (Checked under a 2 s expiry, so the check cannot race the expiry.)
    runner.ensurePlanningRunner({ ...FAST, expireMs: 2000 });
    await runner.planningRunnerIdle();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(jobs.getPlanningJob(job.id).status, "running", "a live-looking job is left alone");
    assert.equal(calls.length, 1, "and is not run a second time");
    // An expired one is re-queued and run.
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(job.id).status === "done", "resumed and done");
    const done = jobs.getPlanningJob(job.id);
    assert.equal(done.attempts, 2);
    assert.notEqual(done.runnerId, held.runnerId, "a different runner finished it");
    assert.deepEqual(artifacts.getPlanningArtifact(done.artifactId).content, { attempt: 2 });

    // The dead runner's pass finally returns. It must write nothing.
    hang.open();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(artifacts.listPlanningArtifactVersions(project.id, "fake-crash", "").length, 1);
  } finally {
    unregister();
  }
});

test("a job that keeps killing its runner fails after maxAttempts instead of looping", async () => {
  const project = await freshProject();
  const unregister = registerPlanningPass("fake.poison", {
    kind: "fake-poison", passVersion: "p@1", inputs: () => ({}),
    run: () => new Promise(() => {}),
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.poison", key: "", inputsSha: sha({}), passVersion: "p@1" });
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      runner.ensurePlanningRunner({ ...FAST, maxAttempts: 2 });
      await waitFor(() => jobs.getPlanningJob(job.id).status === "running" && jobs.getPlanningJob(job.id).attempts === attempt, `attempt ${attempt}`);
      runner.abandonPlanningRunnerForTests();
    }
    runner.ensurePlanningRunner({ ...FAST, maxAttempts: 2 });
    await waitFor(() => jobs.getPlanningJob(job.id).status === "failed", "abandoned");
    assert.match(jobs.getPlanningJob(job.id).error, /2 times/);
    assert.equal(artifacts.listPlanningArtifactVersions(project.id, "fake-poison", "").length, 0);
  } finally {
    runner.abandonPlanningRunnerForTests();
    unregister();
  }
});

test("a project deleted mid-pass gets nothing written; a failing pass records its error and writes nothing", async () => {
  const project = await freshProject();
  const hold = gate();
  const { calls, unregister } = fakePass("fake.orphan", "fake-orphan", async () => {
    await hold.promise;
    return { content: { late: true } };
  });
  const failing = fakePass("fake.fails", "fake-fails", async () => {
    throw new Error("the brain answered with half a JSON object");
  });
  const refusing = registerPlanningPass("fake.invalid", {
    kind: "fake-invalid", passVersion: "i@1", inputs: () => ({}),
    run: async () => ({ content: { shots: "not a list" } }),
    validate: (content) => (Array.isArray(content.shots) ? null : "shots must be a list"),
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.orphan", key: "", inputsSha: sha({}), passVersion: "fake.orphan@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => calls.length === 1, "pass started");
    assert.equal((await store.deleteProject(project.id)).outcome, "deleted");
    hold.open();
    await waitFor(() => jobs.getPlanningJob(job.id).status === "failed", "failed");
    assert.match(jobs.getPlanningJob(job.id).error, /deleted/);
    assert.equal(db().prepare("SELECT count(*) AS n FROM planning_artifacts WHERE project_id = ?").get(project.id).n, 0);

    const other = await freshProject();
    const bad = jobs.createPlanningJob({ projectId: other.id, stage: "fake.fails", key: "", inputsSha: sha({}), passVersion: "fake.fails@1" });
    const invalid = jobs.createPlanningJob({ projectId: other.id, stage: "fake.invalid", key: "", inputsSha: sha({}), passVersion: "i@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(invalid.id).status === "failed", "both failed");
    assert.equal(jobs.getPlanningJob(bad.id).status, "failed");
    assert.match(jobs.getPlanningJob(bad.id).error, /half a JSON object/);
    assert.match(jobs.getPlanningJob(invalid.id).error, /shots must be a list/);
    assert.equal(db().prepare("SELECT count(*) AS n FROM planning_artifacts WHERE project_id = ?").get(other.id).n, 0);
  } finally {
    unregister();
    failing.unregister();
    refusing();
  }
});

test("a cancelled running job is told to stop and its late result is discarded", async () => {
  const project = await freshProject();
  const hold = gate();
  let sawAbort = false;
  const { calls, unregister } = fakePass("fake.cancel", "fake-cancel", async (ctx) => {
    ctx.signal.addEventListener("abort", () => { sawAbort = true; });
    await hold.promise;
    return { content: { late: true } };
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.cancel", key: "", inputsSha: sha({}), passVersion: "fake.cancel@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => calls.length === 1, "pass started");
    jobs.cancelPlanningJob(job.id);
    assert.equal(runner.abortRunningPlanningJob(job.id), true);
    assert.equal(sawAbort, true);
    hold.open();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(jobs.getPlanningJob(job.id).status, "cancelled");
    assert.equal(artifacts.listPlanningArtifactVersions(project.id, "fake-cancel", "").length, 0);
  } finally {
    unregister();
  }
});

test("while a pass runs, character and project edits are not fenced and cockpit_jobs stays empty of it", async () => {
  const project = await freshProject();
  const hold = gate();
  const beforeCockpitJobs = cockpitJobCount();
  const { calls, unregister } = fakePass("fake.fence", "fake-fence", async () => {
    await hold.promise;
    return { content: {} };
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.fence", key: "", inputsSha: sha({}), passVersion: "fake.fence@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => calls.length === 1, "pass started");
    assert.equal(jobs.getPlanningJob(job.id).status, "running");
    assert.equal(cockpitJobCount(), beforeCockpitJobs, "a running planning pass has no cockpit_jobs row");
    assert.equal(
      await admission.withLibrarySourceMutationMaintenance("character-zero", "edit character", async () => "edited"),
      "edited",
      "a character edit during a pass is admitted",
    );
    assert.equal(
      await admission.withProjectTimelineMutationMaintenance(project.id, async () => "edited"),
      "edited",
      "a project edit during a pass is admitted",
    );
    hold.open();
    await waitFor(() => jobs.getPlanningJob(job.id).status === "done", "done");
  } finally {
    unregister();
  }
});

/* ------------------------------------------- 5. review regressions (2026-09-24) */

test("a result that lands while another module holds a transaction on the shared connection waits, and is kept", async () => {
  const project = await freshProject();
  let calls = 0;
  const unregister = registerPlanningPass("fake.wedge", {
    kind: "fake-wedge", passVersion: "w@1", inputs: () => ({}),
    run: async () => {
      calls += 1;
      // What the character and project-keyframe adoption servers do on
      // cockpitDb(): BEGIN IMMEDIATE, await file IO, COMMIT.
      db().exec("BEGIN IMMEDIATE;");
      setTimeout(() => db().exec("COMMIT;"), 100);
      return { content: { take: calls } };
    },
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.wedge", key: "", inputsSha: sha({}), passVersion: "w@1" });
    runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 3000, maxAttempts: 3 });
    await waitFor(() => jobs.getPlanningJob(job.id).status === "done", "done after the other transaction committed");
    assert.equal(calls, 1, "the finished pass was stored, not run a second time");
    assert.deepEqual(artifacts.getPlanningArtifact(jobs.getPlanningJob(job.id).artifactId).content, { take: 1 });
    assert.equal(jobs.getPlanningJob(job.id).attempts, 1);
  } finally {
    unregister();
  }
});

test("a job whose stage has not registered yet is left queued at boot, unattempted, and runs once it registers", async () => {
  const project = await freshProject();
  runner.abandonPlanningRunnerForTests();
  const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.late", key: "", inputsSha: sha({}), passVersion: "late@1" });
  // A fresh process: the runner drains before the stage's module has loaded,
  // while another stage's module has (so the runner has stages to claim for).
  const other = registerPlanningPass("fake.early", {
    kind: "fake-early", passVersion: "early@1", inputs: () => ({}), run: async () => ({ content: {} }),
  });
  runner.ensurePlanningRunner(FAST);
  await runner.planningRunnerIdle();
  other();
  let held = jobs.getPlanningJob(job.id);
  assert.equal(held.status, "queued", held.error ?? "");
  assert.equal(held.attempts, 0, "not counted as an attempt");
  let calls = 0;
  const unregister = registerPlanningPass("fake.late", {
    kind: "fake-late", passVersion: "late@1", inputs: () => ({}),
    run: async () => ({ content: { take: ++calls } }),
  });
  try {
    // Registration itself wakes the runner.
    await waitFor(() => jobs.getPlanningJob(job.id).status === "done", "ran once the stage registered");
    held = jobs.getPlanningJob(job.id);
    assert.equal(calls, 1);
    assert.equal(held.attempts, 1);
  } finally {
    unregister();
  }
});

test("a live runner whose job was taken by another cannot write, and its heartbeat tells the pass to stop", async () => {
  const project = await freshProject();
  const hold = gate();
  let signal = null;
  const { calls, unregister } = fakePass("fake.taken", "fake-taken", async (ctx, n) => {
    if (n === 1) {
      signal = ctx.signal;
      await hold.promise;
    }
    return { content: { take: n } };
  });
  try {
    const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.taken", key: "", inputsSha: sha({}), passVersion: "fake.taken@1" });
    runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 60_000, maxAttempts: 3 });
    await waitFor(() => calls.length === 1, "first pass started");
    const first = jobs.getPlanningJob(job.id);
    // Another runner takes the job through the store's own transitions.
    jobs.requeueExpiredPlanningJobs(new Date(Date.now() + 60_000).toISOString(), 9);
    const taken = jobs.claimNextPlanningJob("another-runner", { stages: ["fake.taken"], foreignFreshAfter: new Date(Date.now() + 60_000).toISOString() });
    assert.equal(taken.job?.id, job.id);
    assert.notEqual(taken.job.runnerId, first.runnerId);
    await waitFor(() => signal?.aborted, "the first runner's heartbeat found it no longer holds the job and aborted the pass");
    hold.open();
    await runner.planningRunnerIdle();
    assert.equal(artifacts.listPlanningArtifactVersions(project.id, "fake-taken", "").length, 0, "the superseded runner wrote nothing");
    const now = jobs.getPlanningJob(job.id);
    assert.equal(now.status, "running");
    assert.equal(now.runnerId, "another-runner", "the job is still the other runner's");
  } finally {
    jobs.cancelPlanningJob(jobs.listPlanningJobs(project.id, { stage: "fake.taken" })[0].id);
    unregister();
  }
});

test("a new passVersion re-runs identical inputs instead of linking the old version", async () => {
  const project = await freshProject();
  let calls = 0;
  const define = (passVersion) => registerPlanningPass("fake.bump", {
    kind: "fake-bump", passVersion, inputs: () => ({}),
    run: async () => ({ content: { take: ++calls, passVersion } }),
  });
  let unregister = define("bump@1");
  try {
    const first = jobs.createPlanningJob({ projectId: project.id, stage: "fake.bump", key: "", inputsSha: sha({}), passVersion: "bump@1" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(first.id).status === "done", "v1 done");
    unregister();
    unregister = define("bump@2");
    const second = jobs.createPlanningJob({ projectId: project.id, stage: "fake.bump", key: "", inputsSha: sha({}), passVersion: "bump@2" });
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(second.id).status === "done", "v2 done");
    assert.equal(calls, 2, "the new pass version ran");
    assert.notEqual(jobs.getPlanningJob(second.id).artifactId, jobs.getPlanningJob(first.id).artifactId);
    assert.equal(artifacts.getPlanningArtifact(jobs.getPlanningJob(second.id).artifactId).passVersion, "bump@2");
  } finally {
    unregister();
  }
});

test("an upstream that stops being accepted between queue and start fails the job before the pass runs", async () => {
  const project = await freshProject();
  let calls = 0;
  const unregister = registerPlanningPass("fake.reads", {
    kind: "fake-reads", passVersion: "reads@1",
    inputs: (p) => artifacts.acceptedPlanningInputShas(p.id, ["fake-src:"]),
    run: async () => ({ content: { take: ++calls } }),
  });
  try {
    const src = draft(project.id, { kind: "fake-src", content: { src: 1 } });
    artifacts.acceptPlanningArtifact(project.id, "fake-src", src.id, { decidedBy: "artist" });
    const job = jobs.createPlanningJob({
      projectId: project.id, stage: "fake.reads", key: "",
      inputsSha: staleness.planningInputsSha({ "fake-src:": src.contentSha }), passVersion: "reads@1",
    });
    // Superseded with nothing accepted in its place.
    db().prepare("UPDATE planning_artifacts SET status = 'superseded' WHERE id = ?").run(src.id);
    runner.ensurePlanningRunner(FAST);
    await waitFor(() => jobs.getPlanningJob(job.id).status === "failed", "failed at start");
    assert.match(jobs.getPlanningJob(job.id).error, /Upstream not accepted: fake-src:/);
    assert.equal(calls, 0, "the pass never ran on a missing upstream");
  } finally {
    unregister();
  }
});

test("a project deleted WHILE the result is being stored gets nothing written", async () => {
  for (let trial = 0; trial < 5; trial += 1) {
    const project = await freshProject();
    const unregister = registerPlanningPass("fake.race", {
      kind: "fake-race", passVersion: "race@1", inputs: () => ({}),
      run: async () => {
        void store.deleteProject(project.id); // concurrent, not awaited
        return { content: { late: true } };
      },
    });
    try {
      const job = jobs.createPlanningJob({ projectId: project.id, stage: "fake.race", key: "", inputsSha: sha({}), passVersion: "race@1" });
      runner.ensurePlanningRunner(FAST);
      await waitFor(() => !["queued", "running"].includes(jobs.getPlanningJob(job.id).status), "settled");
      assert.equal(jobs.getPlanningJob(job.id).status, "failed", `trial ${trial}`);
      assert.match(jobs.getPlanningJob(job.id).error, /deleted/);
      assert.equal(db().prepare("SELECT count(*) AS n FROM planning_artifacts WHERE project_id = ?").get(project.id).n, 0, `trial ${trial}`);
    } finally {
      unregister();
    }
  }
});

test("REPLACE from a connection with recursive_triggers OFF cannot rewrite, revive or double-accept planning rows", async () => {
  const project = await freshProject();
  const accepted = draft(project.id, { content: { v: "real" } });
  artifacts.acceptPlanningArtifact(project.id, "song.notes", accepted.id, { decidedBy: "artist" });
  const pending = draft(project.id, { content: { v: "pending" } });
  const cancelled = jobs.createPlanningJob({ projectId: project.id, stage: "fake.replace", key: "", inputsSha: sha({}), passVersion: "r@1" });
  jobs.cancelPlanningJob(cancelled.id);

  // Opened the way scripts/reset-recovery-baseline.mjs and the sqlite3 CLI open it.
  const raw = new DatabaseSync(process.env.COCKPIT_DB_PATH);
  try {
    raw.exec("PRAGMA busy_timeout = 5000;");
    assert.equal(raw.prepare("PRAGMA recursive_triggers").get().recursive_triggers, 0);
    const forged = JSON.stringify({ v: "forged" });
    const insert = (id, version, status) => raw.prepare(
      `INSERT OR REPLACE INTO planning_artifacts (id, project_id, kind, key, version, schema_version, pass_version,
         inputs_json, inputs_sha, content_json, content_sha, origin, status, created_at)
       VALUES (?, ?, 'song.notes', '', ?, 1, 'x', '{}', ?, ?, ?, 'brain', ?, ?)`,
    ).run(id, project.id, version, sha({}), forged, sha({ v: "forged" }), status, new Date().toISOString());
    assert.throws(() => insert(accepted.id, 99, "draft"), /replacement rejected/, "same id");
    assert.throws(() => insert(randomUUID(), accepted.version, "draft"), /replacement rejected/, "same version");
    assert.throws(() => insert(randomUUID(), 99, "accepted"), /replacement rejected/, "a second accepted");
    assert.throws(
      () => raw.prepare("UPDATE OR REPLACE planning_artifacts SET status = 'accepted' WHERE id = ?").run(pending.id),
      /one accepted planning artifact/,
    );
    assert.throws(
      () => raw.prepare(
        `INSERT OR REPLACE INTO planning_jobs (id, project_id, stage, key, inputs_sha, pass_version, status, attempts, created_at, updated_at)
         VALUES (?, ?, 'fake.replace', '', ?, 'r@1', 'queued', 0, ?, ?)`,
      ).run(cancelled.id, project.id, sha({}), new Date().toISOString(), new Date().toISOString()),
      /replacement rejected/,
      "a cancelled job cannot be revived as queued",
    );
  } finally {
    raw.close();
  }
  assert.deepEqual(artifacts.getPlanningArtifact(accepted.id).content, { v: "real" });
  assert.equal(artifacts.getPlanningArtifact(accepted.id).status, "accepted");
  assert.equal(artifacts.getPlanningArtifact(pending.id).status, "draft");
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, "song.notes", "").length, 2);
  assert.equal(jobs.getPlanningJob(cancelled.id).status, "cancelled");
});

test("several stages may write one kind, but never under one passVersion", () => {
  const offs = [];
  try {
    offs.push(registerPlanningPass("fake.plan", { kind: "fake-shots", passVersion: "plan@1", inputs: () => ({}), run: async () => ({ content: {} }) }));
    offs.push(registerPlanningPass("fake.revise", { kind: "fake-shots", passVersion: "revise@1", inputs: () => ({}), run: async () => ({ content: {} }) }));
    assert.throws(
      () => registerPlanningPass("fake.clash", { kind: "fake-shots", passVersion: "plan@1", inputs: () => ({}), run: async () => ({ content: {} }) }),
      /already writes fake-shots as passVersion plan@1/,
    );
  } finally {
    for (const off of offs) off();
  }
});

test("a row the runner itself left 'running' between jobs is re-queued at once, not left for the expiry", async () => {
  const project = await freshProject();
  let calls = 0;
  const unregister = registerPlanningPass("fake.orphaned", {
    kind: "fake-orphaned", passVersion: "o@1", inputs: () => ({}),
    run: async () => ({ content: { take: ++calls } }),
  });
  try {
    // Learn this runner's id from a job it ran.
    const probe = jobs.createPlanningJob({ projectId: project.id, stage: "fake.orphaned", key: "probe", inputsSha: sha({}), passVersion: "o@1" });
    runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 60_000, maxAttempts: 3 });
    await waitFor(() => jobs.getPlanningJob(probe.id).status === "done", "probe done");
    const runnerId = jobs.getPlanningJob(probe.id).runnerId;
    await runner.planningRunnerIdle();

    // A settle that threw leaves exactly this: 'running' under the live
    // runner's own id, a fresh heartbeat, and nothing holding it.
    const left = jobs.createPlanningJob({ projectId: project.id, stage: "fake.orphaned", key: "left", inputsSha: sha({}), passVersion: "o@1" });
    const claimed = jobs.claimNextPlanningJob(runnerId, { stages: ["fake.orphaned"], foreignFreshAfter: new Date().toISOString() });
    assert.equal(claimed.job?.id, left.id);
    runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 60_000, maxAttempts: 3 });
    await waitFor(() => jobs.getPlanningJob(left.id).status === "done", "re-queued and run well inside the 60 s expiry", 2000);
    assert.equal(jobs.getPlanningJob(left.id).attempts, 2);
  } finally {
    unregister();
  }
});
