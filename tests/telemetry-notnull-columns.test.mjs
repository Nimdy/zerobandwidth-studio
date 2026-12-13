/**
 * Every column the telemetry writer fills must accept what it writes.
 *
 * THE DEFECT THIS PINS. #57 stopped resolving design assets and locations, so the
 * writer began sending null for all three of their columns. Two are nullable.
 * `design_assets_json` is NOT NULL with a DEFAULT of '[]', so every insert failed
 * the constraint and took the whole `telemetry_render_attempts` row with it --
 * four clip-metric rows landed with only two attempt rows beside them, and every
 * join through `job_id` returned empty.
 *
 * It failed SILENTLY into a dead-letter counter. The renders succeeded, the clips
 * were fine, and the only symptom was measurements that would not correlate. The
 * AI Director's dead-letter validator surfaced it by naming the constraint; I had
 * spent two turns blaming my own SQL.
 *
 * Asserted against the SCHEMA rather than the writer, so a future column that
 * gains a NOT NULL is covered without anyone remembering to extend a list.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the writer never sends null to a NOT NULL telemetry column", async () => {
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const writer = strip(await readFile("lib/qa/intelligence.ts", "utf8"));

  /*
   * NOT NULL is read from the DDL IN CODE, not from a live database. The
   * hermetic suite redirects COCKPIT_DB_PATH to a sandbox, and a test that
   * reached for the real file would either fail there or assert against
   * whatever a developer's machine happens to hold. lib/server/sqlite.ts is
   * what actually creates the table, so it is the authority.
   */
  const ddl = await readFile("lib/server/sqlite.ts", "utf8");
  const table = ddl.slice(ddl.indexOf("telemetry_render_attempts ("));
  const body = table.slice(0, table.indexOf(");"));

  const notNull = [...body.matchAll(/^\s*([a-z_]+)\s+[A-Z]+\s+NOT NULL/gm)].map((m) => m[1]);
  assert.ok(
    notNull.includes("design_assets_json"),
    "the column this test was written for must still be NOT NULL, or the guard is vacuous",
  );

  for (const column of notNull) {
    assert.doesNotMatch(
      writer,
      new RegExp(`\\n\\s*${column}:\\s*null\\s*,`),
      `${column} is NOT NULL in the schema; writing null there fails the insert and loses `
        + "the entire attempt row, silently, into a dead-letter counter",
    );
  }
});

/*
 * AND THE FINDING THAT CAUGHT IT MUST NOT OUTLIVE IT.
 *
 * The defect above was fixed on 2026-08-25. On 2026-08-30 the live database
 * still carried its dead letter -- one failure, `NOT NULL constraint failed:
 * telemetry_render_attempts.design_assets_json` -- and the Director was still
 * reporting it as a current system warning on every review, four days and 227
 * successful telemetry writes later.
 *
 * The counter is persistent and has no reset. The old finding's own thought
 * admitted it "does not establish whether failures continue now", and its
 * recommendation asked the producer to verify a current write BY HAND -- a query
 * the validator was holding the database to run. A checklist that keeps
 * reporting a fixed problem is how a checklist stops being read.
 */

import { DatabaseSync } from "node:sqlite";
import { cockpitDb } from "@/lib/server/sqlite";
import { checkDeadLetters } from "@/lib/director/service";

function seedDeadLetter(lastAt) {
  const db = cockpitDb();
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('telemetry_dead_letters', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(
    JSON.stringify({
      "render-job-server.recordRenderAttemptSnapshot": {
        count: 1,
        lastError: "NOT NULL constraint failed: telemetry_render_attempts.design_assets_json",
        lastAt,
      },
    }),
    lastAt,
  );
}

function clearTelemetry() {
  const db = cockpitDb();
  for (const t of ["telemetry_render_attempts", "telemetry_clip_metrics", "generation_receipt_events"]) {
    try { db.prepare(`DELETE FROM ${t}`).run(); } catch { /* table may not exist */ }
  }
  db.prepare(`DELETE FROM cockpit_kv WHERE key = 'telemetry_dead_letters'`).run();
}

function writeClipMetric(createdAt) {
  const db = cockpitDb();
  const columns = db.prepare("PRAGMA table_info(telemetry_clip_metrics)").all();
  const names = [], values = [];
  for (const c of columns) {
    if (c.name === "created_at") { names.push(c.name); values.push(createdAt); continue; }
    if (c.notnull && c.dflt_value == null) {
      names.push(c.name);
      values.push(c.type?.toUpperCase().includes("INT") || c.type?.toUpperCase().includes("REAL") ? 0 : "x");
    }
  }
  db.prepare(`INSERT INTO telemetry_clip_metrics (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...values);
}

test("a dead letter with no telemetry written since stays a live warning", async () => {
  clearTelemetry();
  seedDeadLetter("2026-08-25T12:55:22.025Z");
  const [finding] = await checkDeadLetters({ id: "p", name: "n", shots: [] });
  assert.ok(finding, "a recorded dead letter must always be reported");
  assert.equal(finding.severity, "warn", "nothing has written since, so it may be current");
  assert.match(finding.title, /dead-letter write failure/);
  assert.ok(
    finding.evidence.some((e) => /no telemetry row has been written since/.test(e)),
    `expected the no-writes-since evidence; got ${JSON.stringify(finding.evidence)}`,
  );
});

test("a dead letter that telemetry has written past is reported as history, not as a live fault", async () => {
  clearTelemetry();
  seedDeadLetter("2026-08-25T12:55:22.025Z");
  writeClipMetric("2026-08-29T23:14:46.547Z");
  const [finding] = await checkDeadLetters({ id: "p", name: "n", shots: [] });
  assert.ok(finding, "the counter still exists, so it is still reported -- just not as a warning");
  assert.equal(finding.severity, "info", "telemetry has written since; this is history");
  assert.match(finding.title, /historical telemetry write failure/);
  assert.match(finding.title, /none since 2026-08-25/);

  // Both halves of what it can honestly claim must be present: the subsystem is
  // up, AND that is not proof this particular site recovered.
  assert.ok(
    finding.evidence.some((e) => /most recent telemetry write: 2026-08-29/.test(e)),
    `expected the recovery timestamp; got ${JSON.stringify(finding.evidence)}`,
  );
  assert.ok(
    finding.evidence.some((e) => /1 telemetry row\(s\) written since/.test(e)),
    `expected a count of writes since; got ${JSON.stringify(finding.evidence)}`,
  );
  assert.match(
    finding.thought,
    /does not prove this particular site recovered/,
    "a site that is never exercised also never fails again, and the finding must say so",
  );
});

test("the recovered state is part of the finding id, holding the fingerprint fixed", async () => {
  /*
   * The first version of this test seeded two dead letters with DIFFERENT
   * `lastAt` values and asserted the ids differed. They always would: `lastAt`
   * is inside the fingerprint. The test passed while the recovered flag was
   * removed from the id entirely -- verified by removing it and watching the
   * test stay green.
   *
   * So the dead letter is held EXACTLY constant and only the world moves: no
   * telemetry written (current), then a write that postdates it (recovered).
   * Same fingerprint, different id, or a site that starts failing again silently
   * reuses a row the producer already resolved.
   */
  clearTelemetry();
  seedDeadLetter("2026-08-25T12:55:22.025Z");
  const [current] = await checkDeadLetters({ id: "p", name: "n", shots: [] });
  assert.equal(current.severity, "warn");

  writeClipMetric("2026-08-29T23:14:46.547Z");
  const [recovered] = await checkDeadLetters({ id: "p", name: "n", shots: [] });
  assert.equal(recovered.severity, "info", "the fixture must actually change the state");

  assert.notEqual(
    current.id,
    recovered.id,
    "same dead letter, different recovery state, same id -- a fresh failure would reuse a resolved row",
  );
});

test("no dead letters at all means no finding", async () => {
  clearTelemetry();
  assert.deepEqual(await checkDeadLetters({ id: "p", name: "n", shots: [] }), []);
});
