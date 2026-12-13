/**
 * Completed semantic measurements reach the cross-run analysis store.
 *
 * WHAT WAS WRONG
 *
 * `lib/qa/intelligence.ts` issues 43 queries against `telemetry_*`. Its only
 * writer for clip metrics was `render-batch-server.ts`, and render batches are
 * paused. So on a live database: 29 recorded render attempts, 797 trace events,
 * 55 workflow snapshots — and `telemetry_clip_metrics` at ZERO. The whole
 * analysis layer was reading a table the active manual lane never filled.
 *
 * The data was never missing. The active lane measures MORE than the batch lane
 * ever did — motion, identity and composition profiles from the same
 * `inspect_clip.py` instrument — and writes it to the receipt. The writers moved
 * and the readers did not.
 *
 * WHY THIS IS A PROJECTION, NOT A SECOND MEASUREMENT
 *
 * The tempting fix was to call `recordClipTelemetry` at settlement. That would
 * have run the Python probe a SECOND time per render to store a strict subset of
 * what the semantic pass already computed. The receipt stays the per-run
 * evidence; this carries the already-computed numbers into the flat table the
 * intelligence layer clusters across runs.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { projectMeasurementsToTelemetry } from "@/lib/receipts/ltx-reference-measurement-server";
import { cockpitDb } from "@/lib/server/sqlite";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "project-semantic-projection";
const SHOT_ID = "shot-semantic-projection";

/** The shape `inspectLtxReferenceSemanticMeasurements` records on success. */
function completeMotionProfile(overrides = {}) {
  return [{
    instrument: { id: "clip-motion", version: "1" },
    name: "motionProfile",
    value: {
      status: "complete",
      frames: 121,
      fps: 24,
      seconds: 5.04,
      width: 960,
      height: 544,
      motionMean: 3.2,
      centerCropMotionMean: 2.1,
      perSecondMotion: [1, 2, 3],
      deadSeconds: 0,
      maxJumps: [],
      colorSpread: 2.4,
      colorJumpMax: 3.1,
      ...overrides,
    },
  }];
}

function seedJob() {
  // An LTX clip Run is kind `render-stage` / stage `clip` with a real project
  // and shot — verified against the live ledger. `workflow-package` is the
  // KEYFRAME stage and its admission trigger requires `__library__` with a null
  // shot, so seeding that kind here would both abort and test the wrong lane.
  const at = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT OR REPLACE INTO cockpit_jobs
       (id, job_class, kind, status, project_id, shot_id, stage, created_at, updated_at)
     VALUES (?, 'gpu', 'render-stage', 'succeeded', ?, ?, 'clip', ?, ?)`,
  ).run(RUN_ID, PROJECT_ID, SHOT_ID, at, at);
}

function clipMetricRows() {
  return cockpitDb()
    .prepare("SELECT * FROM telemetry_clip_metrics WHERE project_id = ?")
    .all(PROJECT_ID);
}

test("a complete motion profile lands in telemetry_clip_metrics", () => {
  seedJob();
  assert.equal(clipMetricRows().length, 0);

  projectMeasurementsToTelemetry({
    runId: RUN_ID,
    clipFilename: "take_00001_.mp4",
    measurements: completeMotionProfile(),
  });

  const rows = clipMetricRows();
  assert.equal(rows.length, 1, "the analysis layer received no row");
  const row = rows[0];
  assert.equal(row.shot_id, SHOT_ID);
  assert.equal(row.clip_filename, "take_00001_.mp4");
  assert.equal(row.engine, "ltx");
  // The numbers the intelligence layer clusters on must survive the hop.
  assert.equal(row.frames, 121);
  assert.equal(row.fps, 24);
  assert.equal(row.width, 960);
  assert.equal(row.height, 544);
  assert.equal(row.motion_mean, 3.2);
  assert.equal(row.face_motion_mean, 2.1);
});

test("a failed or not-run instrument writes no row of nulls", () => {
  seedJob();
  cockpitDb().prepare("DELETE FROM telemetry_clip_metrics WHERE project_id = ?").run(PROJECT_ID);

  // `unavailableMeasurement` records a reason, not numbers. Projecting it would
  // put a row of nulls into the table the analysis layer averages over — worse
  // than no row, because it silently drags every aggregate toward zero.
  projectMeasurementsToTelemetry({
    runId: RUN_ID,
    clipFilename: "take_00002_.mp4",
    measurements: [{
      instrument: { id: "clip-motion", version: "1" },
      name: "motionProfile",
      value: { status: "failed", reason: "instrument unavailable" },
    }],
  });

  assert.deepEqual(clipMetricRows(), []);
});

test("an unknown run is skipped rather than throwing", () => {
  // Measurement is advisory and runs after the Run is already terminal. A
  // missing job row must never propagate into the worker, which would
  // dead-letter and could otherwise relabel a proven render.
  assert.doesNotThrow(() => {
    projectMeasurementsToTelemetry({
      runId: "99999999-9999-4999-8999-999999999999",
      clipFilename: "orphan.mp4",
      measurements: completeMotionProfile(),
    });
  });
});

function completeIdentityProfile(overrides = {}) {
  return [{
    instrument: { id: "clip-identity", version: "1" },
    name: "identityProfile",
    value: {
      status: "complete",
      frames: 121,
      selfFirstMid: 0.82,
      selfFirstLast: 0.58,
      anchorFirst: 0.91,
      anchorLast: 0.49,
      facesFound: 3,
      anchorFaceFound: true,
      ...overrides,
    },
  }];
}

/**
 * `identity_self` sat NULL for every row in this table while the semantic pass
 * computed the value and discarded it — the "writes NULL into that column for
 * every render" hazard this projection's own comment warns about, realised on a
 * different field. It matters because `identity_self` is the within-take morph
 * detector and needs no external anchor, so it is the one identity number that
 * is immune to the framing confound that made an anchor comparison read 0.394
 * for a clip which was in fact holding its start frame at 0.896.
 */
test("a complete identity profile reaches identity_self, beside the motion numbers", () => {
  seedJob();
  cockpitDb().prepare("DELETE FROM telemetry_clip_metrics WHERE project_id = ?").run(PROJECT_ID);

  projectMeasurementsToTelemetry({
    runId: RUN_ID,
    clipFilename: "take_00003_.mp4",
    measurements: [...completeMotionProfile(), ...completeIdentityProfile()],
  });

  const rows = clipMetricRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].identity_self, 0.58, "the morph detector must survive the hop");
  assert.equal(rows[0].identity_anchor, 0.49, "carried, but advisory — pose-confounded");
  assert.equal(rows[0].motion_mean, 3.2, "and the motion numbers are untouched");
});

test("an identity instrument that did not complete leaves the column ABSENT, not zero", () => {
  seedJob();
  cockpitDb().prepare("DELETE FROM telemetry_clip_metrics WHERE project_id = ?").run(PROJECT_ID);

  // A recorded 0 would read as "the face changed completely" rather than "not
  // measured", and the intelligence layer diffs these across runs. Motion still
  // lands: one failed instrument must not cost the row.
  projectMeasurementsToTelemetry({
    runId: RUN_ID,
    clipFilename: "take_00004_.mp4",
    measurements: [
      ...completeMotionProfile(),
      {
        instrument: { id: "clip-identity", version: "1" },
        name: "identityProfile",
        value: { status: "failed", reason: "no face detected" },
      },
    ],
  });

  const rows = clipMetricRows();
  assert.equal(rows.length, 1, "a failed identity instrument must not cost the motion row");
  assert.equal(rows[0].identity_self, null);
  assert.equal(rows[0].motion_mean, 3.2);
});

test("motion alone still projects — identity is additive, never required", () => {
  seedJob();
  cockpitDb().prepare("DELETE FROM telemetry_clip_metrics WHERE project_id = ?").run(PROJECT_ID);

  projectMeasurementsToTelemetry({
    runId: RUN_ID,
    clipFilename: "take_00005_.mp4",
    measurements: completeMotionProfile(),
  });

  const rows = clipMetricRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].identity_self, null);
});
