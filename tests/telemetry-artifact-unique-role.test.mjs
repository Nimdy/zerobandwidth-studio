/**
 * ONE CLIP, TWO WRITERS, TWO SUBFOLDERS -- AND THE 2026-11-11 DEAD LETTER, WHICH WAS TWO RUNS.
 *
 * The AI Director reported one telemetry write failure at
 * `ltx-semantic-worker.project-clip-metrics`, 2026-11-11T14:37:51.820Z:
 * "UNIQUE constraint failed: telemetry_artifacts.render_attempt_id,
 * telemetry_artifacts.role, telemetry_artifacts.filename".
 *
 * Read off the live database (read-only, 2026-11-23, receipts included). Run
 * 9ab435ad rendered `a-b-take_ltx_reference_00001_.mp4` into the subfolder
 * `video/comfyui-v0-45-0-a-b-2026-11-11` and finished at 14:32:02. Run 6e923092
 * was admitted at 14:32:04, and its render snapshot recorded the shot's clip AT
 * ADMISSION -- 9ab435ad's take -- as 6e923092's "clip". 9ab435ad's semantic
 * pass waited for the GPU and ran at 14:37:51, after 6e923092's render, and
 * `recordClipMetricsEvent` gave its measurement to the shot's NEWEST clip
 * attempt, 6e923092, with the subfolder "" (it named the clip by filename
 * alone). `recordArtifact` hashes the subfolder into the row id, so the two ids
 * differed, `ON CONFLICT(id)` did not apply, and the insert hit the unique
 * index on (render_attempt_id, role, filename). Of 207 clip-metric rows on the
 * live database, that one is the only one on another Run's attempt.
 *
 * So two fixes, both here. The semantic pass names the Run it measured and the
 * clip's full reference, so that write lands on 9ab435ad and touches nothing of
 * 6e923092's. And `recordArtifact` merges two records of ONE file for one
 * attempt (a filename-only writer and a full-reference writer), but refuses to
 * merge two files that share a name in two folders.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { recordArtifact, telemetryDeadLetterReport } from "@/lib/qa/intelligence";
import { projectMeasurementsToTelemetry } from "@/lib/receipts/ltx-reference-measurement-server";
import { cockpitDb } from "@/lib/server/sqlite";

const RUN_ID = "6e923092-ef31-4c56-a316-e4ca2f78f524";
const PROJECT_ID = "project-artifact-unique-role";
const SHOT_ID = "shot-artifact-unique-role";
const CLIP = "a-b-take_ltx_reference_00001_.mp4";
const SUBFOLDER = "video/comfyui-v0-45-0-a-b-2026-11-11";
const SITE = "ltx-semantic-worker.project-clip-metrics";

function seedClipRun() {
  const db = cockpitDb();
  const at = "2026-11-11T14:32:04.430Z";
  db.prepare("DELETE FROM telemetry_artifacts").run();
  db.prepare("DELETE FROM telemetry_clip_metrics").run();
  db.prepare(
    `INSERT OR REPLACE INTO cockpit_jobs
       (id, job_class, kind, status, project_id, shot_id, stage, created_at, updated_at)
     VALUES (?, 'gpu', 'render-stage', 'succeeded', ?, ?, 'clip', ?, ?)`,
  ).run(RUN_ID, PROJECT_ID, SHOT_ID, at, at);
  // The render snapshot's own attempt row: `latestAttemptId(project, shot, "clip")`
  // resolves the semantic pass's clip to it, exactly as it did on 11-11.
  db.prepare(
    `INSERT OR REPLACE INTO telemetry_render_attempts
       (id, job_id, kind, status, project_id, shot_id, stage, created_at, updated_at)
     VALUES (?, ?, 'render-stage', 'succeeded', ?, ?, 'clip', ?, ?)`,
  ).run(RUN_ID, RUN_ID, PROJECT_ID, SHOT_ID, at, at);
}

function clipRows(attempt = RUN_ID) {
  return cockpitDb()
    .prepare(
      `SELECT * FROM telemetry_artifacts
       WHERE render_attempt_id IS ? AND role = 'clip' AND filename = ?`,
    )
    .all(attempt, CLIP);
}

const snapshotRef = { filename: CLIP, subfolder: SUBFOLDER, type: "output" };

test("a filename-only record of a clip already recorded with its subfolder merges into that row, without a dead letter", () => {
  seedClipRun();
  // recordRenderAttemptSnapshot's write: the clip's full ComfyUI reference.
  recordArtifact({
    renderAttemptId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    role: "clip",
    ref: snapshotRef,
    mediaKind: "video",
  });
  const [first] = clipRows();
  assert.ok(first, "the fixture must record the snapshot's row first");
  const before = telemetryDeadLetterReport()[SITE]?.count ?? 0;

  // A projection that names the clip by filename alone (no clipRef), for the same Run.
  projectMeasurementsToTelemetry({
    runId: RUN_ID,
    clipFilename: CLIP,
    measurements: [{
      instrument: { id: "clip-motion", version: "1" },
      name: "motionProfile",
      value: {
        status: "complete", frames: 121, fps: 24, seconds: 5.04, width: 1920, height: 1088,
        motionMean: 3.2, centerCropMotionMean: 2.1, perSecondMotion: [1, 2, 3], deadSeconds: 0,
        maxJumps: [], colorSpread: 2.4, colorJumpMax: 3.1,
      },
    }],
  });

  assert.equal(
    telemetryDeadLetterReport()[SITE]?.count ?? 0,
    before,
    "the same clip recorded twice for one attempt must not dead-letter",
  );
  const rows = clipRows();
  assert.equal(rows.length, 1, "one artifact row per attempt, role and filename");
  const [row] = rows;
  assert.equal(row.id, first.id, "the existing row keeps its id");
  assert.equal(row.subfolder, SUBFOLDER, "a writer that knows only the filename does not erase where the clip is");
  assert.equal(row.created_at, first.created_at, "the row's first record keeps its time");
  assert.equal(row.width, 1920, "the projection's measurements land on the existing row");
  assert.equal(row.fps, 24);
  assert.equal(row.seconds, 5.04);
  assert.equal(
    cockpitDb().prepare("SELECT COUNT(*) AS n FROM telemetry_clip_metrics WHERE project_id = ?").get(PROJECT_ID).n,
    1,
    "the clip-metrics row is written beside it",
  );
});

test("the other order: a filename-only record first, then the snapshot's full reference, keeps the first id and gains the subfolder", () => {
  seedClipRun();
  recordArtifact({
    renderAttemptId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    role: "clip",
    ref: { filename: CLIP, subfolder: "", type: "output" },
    mediaKind: "video",
    width: 1920,
    fps: 24,
  });
  const [first] = clipRows();
  assert.doesNotThrow(() => recordArtifact({
    renderAttemptId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    role: "clip",
    ref: snapshotRef,
    mediaKind: "video",
  }));
  const rows = clipRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, first.id, "the existing row keeps its id");
  assert.equal(rows[0].subfolder, SUBFOLDER, "the full reference names the folder the filename-only record could not");
  assert.equal(rows[0].width, 1920, "a later record with no measurement does not erase one");
  assert.equal(rows[0].fps, 24);
});

test("the same reference recorded again still updates its own row", () => {
  seedClipRun();
  recordArtifact({ renderAttemptId: RUN_ID, role: "clip", ref: snapshotRef, mediaKind: "video", width: 960 });
  recordArtifact({ renderAttemptId: RUN_ID, role: "clip", ref: snapshotRef, mediaKind: "video", width: 1920 });
  const rows = clipRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].width, 1920, "an identical reference is the same row, updated in place as before");
});

test("with no attempt, the two references stay two rows, as before (NULLs never collide in SQLite)", () => {
  seedClipRun();
  recordArtifact({ renderAttemptId: null, role: "clip", ref: snapshotRef, mediaKind: "video" });
  recordArtifact({ renderAttemptId: null, role: "clip", ref: { filename: CLIP, subfolder: "", type: "output" }, mediaKind: "video" });
  assert.equal(clipRows(null).length, 2);
});

test("a different attempt or role is a different row", () => {
  seedClipRun();
  recordArtifact({ renderAttemptId: RUN_ID, role: "clip", ref: snapshotRef, mediaKind: "video" });
  recordArtifact({ renderAttemptId: "another-attempt", role: "clip", ref: { ...snapshotRef, subfolder: "" }, mediaKind: "video" });
  recordArtifact({ renderAttemptId: RUN_ID, role: "keyframe", ref: { ...snapshotRef, subfolder: "" }, mediaKind: "image" });
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM telemetry_artifacts WHERE filename = ?").get(CLIP).n, 3);
});

const PREVIOUS_RUN = "9ab435ad-f32c-4699-ace4-dd2e40236260";

const motionProfile = (width) => [{
  instrument: { id: "clip-motion", version: "1" },
  name: "motionProfile",
  value: {
    status: "complete", frames: 193, fps: 24, seconds: 8.04, width, height: 1088,
    motionMean: 3.2, centerCropMotionMean: 2.1, perSecondMotion: [1, 2, 3], deadSeconds: 0,
    maxJumps: [], colorSpread: 2.4, colorJumpMax: 3.1,
  },
}];

test("the real 11-11 shape: a semantic pass that runs after the next Run's admission lands on the Run it measured", () => {
  seedClipRun();
  const db = cockpitDb();
  // Run 9ab435ad rendered the clip; Run 6e923092 (RUN_ID, seeded above at 14:32:04) is the shot's newest clip attempt.
  db.prepare(
    `INSERT OR REPLACE INTO cockpit_jobs
       (id, job_class, kind, status, project_id, shot_id, stage, created_at, updated_at)
     VALUES (?, 'gpu', 'render-stage', 'succeeded', ?, ?, 'clip', ?, ?)`,
  ).run(PREVIOUS_RUN, PROJECT_ID, SHOT_ID, "2026-11-11T14:23:22.482Z", "2026-11-11T14:32:02.019Z");
  db.prepare(
    `INSERT OR REPLACE INTO telemetry_render_attempts
       (id, job_id, kind, status, project_id, shot_id, stage, created_at, updated_at)
     VALUES (?, ?, 'render-stage', 'succeeded', ?, ?, 'clip', ?, ?)`,
  ).run(PREVIOUS_RUN, PREVIOUS_RUN, PROJECT_ID, SHOT_ID, "2026-11-11T14:23:22.482Z", "2026-11-11T14:32:02.019Z");
  // 6e923092's admission snapshot: the shot's clip at admission is 9ab435ad's take.
  recordArtifact({ renderAttemptId: RUN_ID, projectId: PROJECT_ID, shotId: SHOT_ID, role: "clip", ref: snapshotRef, mediaKind: "video" });
  const [nextRunRow] = clipRows(RUN_ID);
  const before = telemetryDeadLetterReport()[SITE]?.count ?? 0;

  // 9ab435ad's semantic pass, as the worker calls it: its own Run and the receipt's output locator.
  projectMeasurementsToTelemetry({ runId: PREVIOUS_RUN, clipFilename: CLIP, clipRef: snapshotRef, measurements: motionProfile(1920) });

  assert.equal(telemetryDeadLetterReport()[SITE]?.count ?? 0, before, "no dead letter");
  const measured = clipRows(PREVIOUS_RUN);
  assert.equal(measured.length, 1, "the measurement lands on the Run that rendered the clip");
  assert.equal(measured[0].subfolder, SUBFOLDER, "with the clip's own folder");
  assert.equal(measured[0].width, 1920);
  assert.deepEqual(clipRows(RUN_ID), [nextRunRow], "the next Run's row is not given the previous Run's measurements");
  assert.deepEqual(
    db.prepare("SELECT render_attempt_id FROM telemetry_clip_metrics WHERE project_id = ?").all(PROJECT_ID).map((r) => r.render_attempt_id),
    [PREVIOUS_RUN],
    "the clip-metrics row names the measured Run too",
  );
});

test("two files of one name in two folders, or of two types, are never merged into one row: the second is refused", () => {
  seedClipRun();
  recordArtifact({ renderAttemptId: RUN_ID, role: "clip", ref: snapshotRef, mediaKind: "video", width: 1920, fps: 24 });
  const before = clipRows();
  for (const ref of [
    { ...snapshotRef, subfolder: "video/another-arm" },
    { ...snapshotRef, type: "input" },
  ]) {
    assert.throws(
      () => recordArtifact({ renderAttemptId: RUN_ID, role: "clip", ref, mediaKind: "video", width: 960 }),
      /the two files were not merged/,
      `${JSON.stringify(ref)} is another file`,
    );
    assert.deepEqual(clipRows(), before, "the recorded row keeps its folder, type and measurements");
  }
  // Through the semantic pass, the refusal is a dead letter at its site, not a silent merge.
  const deadBefore = telemetryDeadLetterReport()[SITE]?.count ?? 0;
  projectMeasurementsToTelemetry({
    runId: RUN_ID, clipFilename: CLIP, clipRef: { ...snapshotRef, subfolder: "video/another-arm" }, measurements: motionProfile(960),
  });
  assert.equal(telemetryDeadLetterReport()[SITE]?.count, deadBefore + 1);
  assert.deepEqual(clipRows(), before);
});
