import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, propsAnswer } from "./director-planner-stub.mjs";

/**
 * THE SET-PIECE SUITES' RUNTIME: an isolated data directory, the planner
 * stubbed (`director-planner-stub.mjs`), the real planning routes, runner,
 * artifact store and project store, and a project designed through pitch C
 * of the stub (its style, presence, three places and props accepted) so a
 * suite starts at the section plan. Called once, at the top of a test file,
 * before anything else imports the store.
 *
 * `hardware`: the machine profile to pin before the first policy read (the
 * suite pins the 5090, which renders no bridge; a set piece bridges on the
 * DGX Spark).
 */
export async function setPieceRuntime(label, { hardware = null } = {}) {
  if (hardware) {
    process.env.COCKPIT_HARDWARE_PROFILE = hardware;
    const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
    resetRuntimePolicyCache();
  }
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), `${label}-`));
  const dataDir = path.join(sandbox, "data");
  process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
  process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
  process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
  await fs.mkdir(dataDir, { recursive: true });

  const planner = installPlannerStub(DEFAULT_ANSWERS);
  const store = await import("@/lib/projects/store");
  const characters = await import("@/lib/projects/character-store");
  const { buildSongReading } = await import("@/lib/projects/song-reading");
  const routes = await import("@/lib/projects/planning/planning-route-server");
  const artifacts = await import("@/lib/projects/planning/artifact-store");
  const jobs = await import("@/lib/projects/planning/job-store");
  const runner = await import("@/lib/projects/planning/runner");
  runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

  after(async () => {
    planner.restore();
    runner.abandonPlanningRunnerForTests();
    await fs.rm(sandbox, { recursive: true, force: true });
  });
  /* An accepted artifact is another piece's words to the next test's leak check: each test's projects go. */
  const made = [];
  afterEach(async () => {
    while (made.length) await store.deleteProject(made.pop());
  });

  const human = await characters.createCharacter({ name: "Wren", description: "" });
  await characters.updateCharacter(human.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
  const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
  await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
  CAST_IDS.human = human.id;
  CAST_IDS.wisp = wisp.id;
  const PLACE_IDS = ["the-pylon-orchard", "the-cable-river", "the-relay-tower"];

  /** `fresh`: a new take even where the same inputs already have one. */
  async function runStage(projectId, stage, key = "", { fresh = false } = {}) {
    const queued = await routes.queuePlanningRun(projectId, stage, { key, ...(fresh ? { fresh: true } : {}) });
    for (let tick = 0; tick < 1500; tick += 1) {
      const row = jobs.getPlanningJob(queued.body.planningJobId);
      if (row && !["queued", "running"].includes(row.status)) {
        return { job: row, artifact: row.artifactId ? artifacts.getPlanningArtifact(row.artifactId) : null };
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`timed out on ${stage}`);
  }

  async function settle(projectId, stage, key = "", options = {}) {
    const { job, artifact } = await runStage(projectId, stage, key, options);
    assert.equal(job.status, "done", job.error ?? "");
    return artifact;
  }

  const accept = (projectId, stage, artifactId, extra = {}) => routes.acceptPlanningStageArtifact(projectId, stage, { artifactId, ...extra });

  /** A project with the stub's song and every stage before the section plan accepted (pitch C). */
  async function designedProject() {
    const project = await store.createProject({ name: `Set piece ${randomUUID().slice(0, 8)}` });
    made.push(project.id);
    const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
    assert.equal(built.ok, true);
    await store.setProjectSong(project.id, {
      ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
    });
    await store.updateProject(project.id, { treatment: "A slow song about keeping watch until the signal comes." });
    await accept(project.id, "song-notes", (await settle(project.id, "song-notes")).id);
    await accept(project.id, "look", (await settle(project.id, "look")).id, { choice: "C" });
    assert.equal((await accept(project.id, "design-style", (await settle(project.id, "design-style")).id)).body.projection.status, "done");
    await accept(project.id, "design-presence", (await settle(project.id, "design-presence")).id);
    for (const id of PLACE_IDS) await accept(project.id, "design-place", (await settle(project.id, "design-place", id)).id);
    planner.queue("design-props", propsAnswer(PLACE_IDS));
    await accept(project.id, "design-props", (await settle(project.id, "design-props")).id);
    return store.getProject(project.id);
  }

  /** The section plan the stub writes, accepted. */
  async function plannedProject() {
    const project = await designedProject();
    const plan = await settle(project.id, "section-plan");
    await accept(project.id, "section-plan", plan.id);
    return { project: await store.getProject(project.id), plan };
  }

  return { planner, store, routes, artifacts, jobs, runner, runStage, settle, accept, designedProject, plannedProject, made, PLACE_IDS };
}
