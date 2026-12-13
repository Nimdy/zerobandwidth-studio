import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-telemetry-recovery-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "telemetry.db");

const { cockpitDb } = await import("@/lib/server/sqlite");
const intelligence = await import("@/lib/qa/intelligence");
const telemetryRoute = await import("@/app/api/telemetry/route");

const attemptId = "recovery-attempt";

test.before(() => {
  const at = "2026-07-13T12:00:00.000Z";
  cockpitDb()
    .prepare(
      `INSERT INTO telemetry_render_attempts
       (id, kind, status, engine, requested_duration, actual_duration,
        context_json, created_at, updated_at)
       VALUES (?, 'render-stage', 'succeeded', 'ltx-legacy-label', 8, 5,
               '{}', ?, ?)`,
    )
    .run(attemptId, at, at);

  const insertReview = cockpitDb().prepare(
    `INSERT INTO telemetry_keyframe_reviews
     (id, shot_id, attempt, verdict, score, reasons_json, measured_json, created_at)
     VALUES (?, 'confounded-shot', ?, ?, ?, '["face low 0.4"]', '{}', ?)`,
  );
  for (let pair = 0; pair < 5; pair += 1) {
    const failAt = `2026-07-13T12:00:${String(pair * 2).padStart(2, "0")}.000Z`;
    const passAt = `2026-07-13T12:00:${String(pair * 2 + 1).padStart(2, "0")}.000Z`;
    insertReview.run(`confounded-fail-${pair}`, 0, "fail", 0.4, failAt);
    insertReview.run(`confounded-pass-${pair}`, pair % 2 === 0 ? 1 : 0, "pass", 0.8, passAt);
  }
});

test("opening telemetry is a durable read-only operation during recovery", async () => {
  const db = cockpitDb();
  const before = db.prepare("SELECT total_changes() AS n").get().n;

  const response = await telemetryRoute.GET(
    new Request("http://localhost/api/telemetry?limit=20"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json();

  const after = db.prepare("SELECT total_changes() AS n").get().n;
  assert.equal(after, before, "GET /api/telemetry must not mutate SQLite");
  assert.equal(payload.recovery.active, true);
  assert.equal(payload.recovery.legacyJsonlImport, "quarantined");
  assert.equal(payload.recovery.generatedRecommendations, "quarantined");
  assert.equal(payload.recovery.recommendationActions, "quarantined");
  assert.equal(payload.recovery.nextAttemptAnalysis, "confounded-observation-only");
  assert.deepEqual(payload.insights.observedNextAttemptOutcomes, [
    {
      reason: "face low #",
      laterLadderAttempts: 3,
      laterLadderPasses: 3,
      laterResetAttempts: 2,
      laterResetPasses: 2,
      provenance: "confounded",
    },
  ]);

  const forensicCase = payload.forensics.cases.find((entry) => entry.id === attemptId);
  assert.ok(forensicCase, "raw attempt remains visible as a forensic case");
  assert.deepEqual(forensicCase.recommendations, []);
  assert.deepEqual(forensicCase.recommendationStates, {});
  assert.ok(
    forensicCase.evidence.includes("Duration mismatch: requested 8s, rendered 5s"),
    "an ltx-prefixed label must not suppress the observed mismatch",
  );
  assert.equal(
    forensicCase.evidence.some((entry) => /cap|stretch|expected/i.test(entry)),
    false,
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM telemetry_recommendations").get().n,
    0,
  );
  assert.equal(
    db.prepare("SELECT value FROM cockpit_kv WHERE key = 'telemetry_backfill_v1'").get(),
    undefined,
  );
});

test("legacy import requires explicit maintenance acknowledgement", async () => {
  await assert.rejects(
    () => intelligence.backfillLegacyTelemetryLedgers(),
    /Legacy telemetry import is quarantined/,
  );
});

/*
 * The "recommendation lifecycle writes are fenced" test was retired on
 * 2026-08-23 with POST /api/telemetry/recommendation - an unconditional 409 with
 * no client anywhere in the tree.
 *
 * It proved a real property: the route refused the write AND the historical row
 * was unchanged, asserted through total_changes(). With no route there is no
 * write to fence, so the test would have been asserting that a deleted endpoint
 * declines - which tests nothing. Retired rather than skipped; test-skip-guard
 * has no bucket for it.
 *
 * The rows it protected are still protected, by there being no writer at all.
 * The test below still asserts the UI exposes no recommendation-action client.
 */
test("telemetry UI exposes evidence quarantine and no recommendation action client", () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), "components/telemetry/telemetry-dashboard.tsx"),
    "utf8",
  );
  assert.match(source, /Recommendation quarantine/);
  assert.match(source, /Observed next-attempt outcomes/);
  assert.match(source, /Confounded observation/);
  assert.doesNotMatch(source, /\/api\/telemetry\/recommendation/);
  assert.doesNotMatch(source, /what actually fixes|Knob efficacy/);
  assert.doesNotMatch(source, /hasGenerationRun/);
  assert.match(source, /\{c\.run\?\.receiptPath && \(\s*<Link/);
  assert.match(source, /href=\{c\.run\.receiptPath\}/);
  assert.match(source, /Open Generation Receipt/);
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
