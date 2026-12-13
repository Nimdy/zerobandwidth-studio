import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-destructive-busy-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const {
  ActiveRunOwnershipError,
  createShotsFromStoryboard,
  deleteProject,
  deleteShot,
  getProject,
  updateShot,
} = await import("@/lib/projects/store");

function shot(id, overrides = {}) {
  return {
    ...mkShot({ id, ...overrides }),
    promptId: overrides.promptId ?? null,
    ...overrides,
  };
}

function fixture(shots) {
  return mkProject(shots, {
    id: "project-1",
    slug: "destructive-busy",
    audio: {
      file: { filename: "song.wav", subfolder: "", type: "input" },
      originalName: "song.wav",
      uploadedAt: "2026-07-13T00:00:00.000Z",
      analysis: {
        durationSeconds: 10,
        bpm: 120,
        key: "C",
        mode: "major",
        keyLabel: "C major",
        keyStrength: 1,
        beats: [0, 0.5, 1],
        downbeats: [0],
        loudestAt: 2,
        sections: [{ start: 0, end: 5, energy: 0.8, level: "high" }],
        cutPoints: [0, 5],
      },
    },
  });
}

async function writeFixture(shots) {
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [fixture(shots)], __itemsMigrated: true }),
    "utf8",
  );
}

async function persistedProject() {
  const db = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  return db.projects[0] ?? null;
}

beforeEach(async () => {
  await writeFixture([shot("shot-1"), shot("shot-2")]);
});

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("shot deletion atomically refuses every active Run ownership shape", async () => {
  for (const busyState of [
    { promptId: "run-owned", status: "completed" },
    { promptId: null, status: "queued" },
    { promptId: null, status: "rendering" },
  ]) {
    await writeFixture([shot("shot-1", busyState), shot("shot-2")]);
    const result = await deleteShot("project-1", "shot-1");
    assert.equal(result.outcome, "busy");
    assert.equal(result.shot.id, "shot-1");
    assert.deepEqual(
      (await persistedProject()).shots.map((candidate) => candidate.id),
      ["shot-1", "shot-2"],
    );
  }
});

test("project deletion refuses one active child and returns the locked snapshot", async () => {
  await writeFixture([
    shot("shot-1"),
    shot("shot-2", { promptId: "run-owned", status: "completed" }),
  ]);

  const blocked = await deleteProject("project-1");
  assert.equal(blocked.outcome, "busy");
  assert.deepEqual(blocked.activeShotIds, ["shot-2"]);
  assert.equal((await persistedProject()).id, "project-1");

  await updateShot("project-1", "shot-2", { promptId: null, status: "completed" });
  const deleted = await deleteProject("project-1");
  assert.equal(deleted.outcome, "deleted");
  assert.equal(deleted.project.id, "project-1");
  assert.deepEqual(deleted.project.shots.map((candidate) => candidate.id), ["shot-1", "shot-2"]);
  const db = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  assert.deepEqual(db.projects, []);
});

test("a concurrent owner claim queued first defeats a stale shot-delete decision", async () => {
  const stale = await getProject("project-1");
  assert.equal(stale.shots[0].promptId, null);

  const claim = updateShot("project-1", "shot-1", {
    promptId: "new-run",
    status: "queued",
    stage: "clip",
  });
  const deletion = deleteShot("project-1", "shot-1");

  await claim;
  const result = await deletion;
  assert.equal(result.outcome, "busy");
  const persisted = await persistedProject();
  assert.equal(persisted.shots[0].promptId, "new-run");
  assert.equal(persisted.shots[0].status, "queued");
});

test("a concurrent owner claim queued first defeats a stale project-delete decision", async () => {
  const stale = await getProject("project-1");
  assert.equal(stale.shots.some((candidate) => candidate.promptId), false);

  const claim = updateShot("project-1", "shot-2", {
    promptId: "new-run",
    status: "rendering",
    stage: "clip",
  });
  const deletion = deleteProject("project-1");

  await claim;
  const result = await deletion;
  assert.equal(result.outcome, "busy");
  assert.deepEqual(result.activeShotIds, ["shot-2"]);
  assert.equal((await persistedProject()).shots[1].promptId, "new-run");
});

/*
 * THREE TESTS WERE REMOVED HERE ON 2026-08-29, and this note is the reason.
 *
 *   - "every replace-all builder refuses active ownership before clearing shots"
 *   - "replace-all rechecks under the lock after a stale idle read"
 *   - "non-destructive storyboard append remains available during an active Run"
 *
 * All three drove `createShotsFromStoryboard`, which is DELETED. It was the
 * second door into a project's shot list and enforced none of the board
 * processor's gates -- no approval, no locked look, no per-panel shotSize, no
 * framing warning, and clip text that fell back to the keyframe text and so
 * carried a character name into the audio track. A pasted storyboard now
 * becomes PANELS through `importStoryboardPanels`, and the producer approves
 * and builds through the one processor.
 *
 * Its list was already down to one entry: `createShotsFromSections` and
 * `createScenesFromSong` went with the project music feature on 2026-08-18. So
 * there is no replace-all shot BUILDER left, and the property those tests
 * guarded now lives entirely on the delete paths, which the four tests above
 * cover -- including both stale-read races.
 *
 * The panel importer has its own suite in tests/storyboard-import-server.test.mjs,
 * including the case the third test held: an import must stay available while a
 * render is active, because panels are not shots.
 */
