/**
 * THE GPU CLAIM PREFERS THE RESIDENT ENGINE (#84). The rule is pure and
 * asserted directly; then the real store is driven through the sandboxed
 * sqlite so the SQL candidate list and the pick agree on real rows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

test("a job's engine family comes from the payload when admission wrote one, else from the stage", () => {
  const f = jobs.gpuJobEngineFamily;
  assert.equal(f({ stage: "keyframe", engine: "z-image" }), "z-image");
  assert.equal(f({ stage: "keyframe", engine: "qwen-image-edit" }), "qwen-image-edit", "Qwen is itself, never a resident family");
  assert.equal(f({ stage: "clip", engine: "ltx" }), "ltx");
  assert.equal(f({ stage: "clip", engine: "motion" }), null, "a legacy chain engine is no family");
  assert.equal(f({ stage: "clip", engine: undefined }), "ltx", "the stage is the coarse answer");
  assert.equal(f({ stage: "keyframe", engine: undefined }), "z-image");
  assert.equal(f({ stage: null, engine: undefined }), null, "audio separation and the like are neutral");
});

test("with a resident engine, the oldest job that reuses it goes first; without one, or without a match, the FIFO holds", () => {
  const pick = jobs.pickGpuClaim;
  const queue = [
    { id: "kf-1", stage: "keyframe", engine: "z-image" },
    { id: "clip-1", stage: "clip", engine: undefined },
    { id: "kf-2", stage: "keyframe", engine: "z-image" },
    { id: "clip-2", stage: "clip", engine: "ltx" },
    { id: "qwen-1", stage: "keyframe", engine: "qwen-image-edit" },
  ];
  assert.deepEqual(pick(queue, null), { id: "kf-1", skippedOlder: 0 }, "no preference: FIFO");
  assert.deepEqual(pick(queue, "z-image"), { id: "kf-1", skippedOlder: 0 }, "the oldest already matches");
  assert.deepEqual(pick(queue, "ltx"), { id: "clip-1", skippedOlder: 1 }, "LTX resident: the oldest clip jumps one keyframe");
  assert.deepEqual(pick(queue.slice(1), "z-image"), { id: "kf-2", skippedOlder: 1 }, "z-image resident: the keyframe jumps the clip");
  assert.deepEqual(pick([queue[4], queue[1]], "z-image"), { id: "qwen-1", skippedOlder: 0 }, "Qwen never matches; FIFO holds");
  assert.deepEqual(pick([queue[1], queue[3]], "z-image"), { id: "clip-1", skippedOlder: 0 }, "no job wants the resident engine: FIFO");
  assert.equal(pick([], "ltx"), null);
});

/*
 * `render-stage` rows, not `workflow-package`: a raw package row without its
 * admission receipt is refused by the store as malformed, which is right --
 * the affinity rule reads only stage and payload.engine, and those are the
 * same columns on every kind.
 */
function insertGpuRow(db, { id, kind, stage, payload, createdAt }) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, shot_id, stage,
      parent_id, payload_json, result_json, created_at, updated_at
    ) VALUES (?, ?, 'gpu', 'queued', ?, ?, ?, NULL, ?, '{}', ?, ?)`,
  ).run(id, kind, "p-affinity", `s-${id}`, stage, JSON.stringify(payload), createdAt, createdAt);
}

test("claimNextGpuJob claims by affinity on real rows, and plain FIFO when nothing is resident", () => {
  const db = cockpitDb();
  db.prepare("DELETE FROM cockpit_jobs WHERE project_id = 'p-affinity'").run();
  const kf = `kf-${randomUUID().slice(0, 8)}`;
  const clip = `clip-${randomUUID().slice(0, 8)}`;
  insertGpuRow(db, { id: kf, kind: "render-stage", stage: "keyframe", payload: { engine: "z-image" }, createdAt: "2026-09-02T00:00:01.000Z" });
  insertGpuRow(db, { id: clip, kind: "render-stage", stage: "clip", payload: { lane: "ltx-template-reference" }, createdAt: "2026-09-02T00:00:02.000Z" });

  const claim = (preferEngine) => jobs.claimNextGpuJob({
    workerName: "affinity-test",
    owner: `affinity-${randomUUID().slice(0, 8)}`,
    generation: 1,
    leaseMs: 30_000,
    preferEngine,
  });

  const first = claim("ltx");
  assert.equal(first?.id, clip, "LTX resident: the newer clip is claimed ahead of the older keyframe");
  /* Release it so the next claim is not blocked by a valid lease. */
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', lease_expires_at = NULL WHERE id = ?").run(clip);
  const second = claim("ltx");
  assert.equal(second?.id, kf, "nothing left that wants LTX: the keyframe is claimed");
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', lease_expires_at = NULL WHERE id = ?").run(kf);

  const a = `a-${randomUUID().slice(0, 8)}`;
  const b = `b-${randomUUID().slice(0, 8)}`;
  insertGpuRow(db, { id: a, kind: "render-stage", stage: "keyframe", payload: { engine: "z-image" }, createdAt: "2026-09-02T00:01:01.000Z" });
  insertGpuRow(db, { id: b, kind: "render-stage", stage: "clip", payload: {}, createdAt: "2026-09-02T00:01:02.000Z" });
  const fifo = claim(null);
  assert.equal(fifo?.id, a, "no resident engine: the oldest job is claimed, exactly as before #84");
  db.prepare("DELETE FROM cockpit_jobs WHERE project_id = 'p-affinity'").run();
});
