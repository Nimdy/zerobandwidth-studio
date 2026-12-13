/**
 * A RECOVERED TELEMETRY DEAD LETTER, MARKED AS HISTORY.
 *
 * The owner's Glass Box showed "1 historical telemetry write failure(s), none since 2026-11-11" on every review:
 * `ltx-semantic-worker.project-clip-metrics`, ×1, a UNIQUE constraint on telemetry_artifacts that was found and
 * fixed (tests/telemetry-artifact-unique-role.test.mjs). The counter has no reset, on purpose, and finding status is
 * validator-owned, so nothing could say "this is history" short of deleting the counter row by hand.
 *
 * POST /api/system/telemetry-dead-letters records an acknowledgement BESIDE the counter. Each guard here has a test
 * that reaches it and fails without it (each was checked by removing the guard):
 *  - a stale press (count or last failure no longer the counter's) is refused, writing nothing;
 *  - an unknown site is refused, writing nothing;
 *  - a site telemetry has not written past is refused, writing nothing;
 *  - a new failure reopens the site as a new finding;
 *  - the counter row is never changed and the acknowledgement history only grows;
 *  - only the recovered form of the finding carries the press.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { cockpitDb } = await import("@/lib/server/sqlite");
const { checkDeadLetters } = await import("@/lib/director/service");
const { telemetryDeadLetter, telemetryDeadLetterReport } = await import("@/lib/qa/intelligence");
const route = await import("@/app/api/system/telemetry-dead-letters/route");
const { NextRequest } = await import("next/server.js");

const PROJECT = { id: "p", name: "n", shots: [] };
const T_FAIL = "2026-11-11T14:37:51.820Z";
const T_WRITE = "2026-11-22T14:53:31.000Z";
const ERROR = "UNIQUE constraint failed: telemetry_artifacts.render_attempt_id, telemetry_artifacts.role, telemetry_artifacts.filename";

function reset() {
  const db = cockpitDb();
  for (const table of ["telemetry_render_attempts", "telemetry_clip_metrics", "generation_receipt_events"]) {
    try { db.prepare(`DELETE FROM ${table}`).run(); } catch { /* table may not exist */ }
  }
  db.prepare("DELETE FROM cockpit_kv WHERE key IN ('telemetry_dead_letters', 'telemetry_dead_letters_acknowledged')").run();
}

function seedCounter(letters, updatedAt = Object.values(letters).map((e) => e.lastAt).sort().at(-1)) {
  cockpitDb().prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('telemetry_dead_letters', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(letters), updatedAt);
}

function writeClipMetric(createdAt) {
  const db = cockpitDb();
  const names = [], values = [];
  for (const c of db.prepare("PRAGMA table_info(telemetry_clip_metrics)").all()) {
    if (c.name === "created_at") { names.push(c.name); values.push(createdAt); continue; }
    if (c.name === "id") { names.push(c.name); values.push(`metric-${createdAt}`); continue; }
    if (c.notnull && c.dflt_value == null) {
      names.push(c.name);
      values.push(c.type?.toUpperCase().includes("INT") || c.type?.toUpperCase().includes("REAL") ? 0 : "x");
    }
  }
  db.prepare(`INSERT INTO telemetry_clip_metrics (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...values);
}

function kv(key) {
  return cockpitDb().prepare("SELECT value, updated_at FROM cockpit_kv WHERE key = ?").get(key) ?? null;
}

async function press(body) {
  const response = await route.POST(new NextRequest("http://localhost/api/system/telemetry-dead-letters", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

async function read() {
  const response = await route.GET();
  assert.equal(response.status, 200);
  return response.json();
}

const recovered = (site, count = 1, lastAt = T_FAIL) => {
  reset();
  seedCounter({ [site]: { count, lastError: ERROR, lastAt } });
  writeClipMetric(T_WRITE);
};

test("a recovered dead letter marked as history leaves the finding, keeps the counter row byte for byte, and is recorded with its history", async () => {
  const site = "ltx-semantic-worker.project-clip-metrics";
  recovered(site);
  const [before] = await checkDeadLetters(PROJECT);
  assert.equal(before.severity, "info", "the fixture must be the recovered form");
  assert.deepEqual(before.action, { type: "acknowledge-dead-letters", sites: [{ site, count: 1, lastAt: T_FAIL }] });
  const counter = kv("telemetry_dead_letters");

  const answer = await press({ action: "acknowledge", site, count: 1, lastAt: T_FAIL });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.alreadyAcknowledged, false);
  assert.deepEqual(await checkDeadLetters(PROJECT), [], "every site acknowledged at its current state: no finding");
  assert.deepEqual(kv("telemetry_dead_letters"), counter, "the counter row is never changed");

  const state = await read();
  assert.deepEqual(state.counter[site], { count: 1, lastError: ERROR, lastAt: T_FAIL }, "the counter still holds the failure");
  assert.equal(state.acknowledged[site].count, 1);
  assert.equal(state.acknowledged[site].lastAt, T_FAIL);
  assert.match(state.acknowledged[site].acknowledgedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(state.history, [{ site, ...state.acknowledged[site], lastError: ERROR }]);
});

test("a stale press is refused and writes nothing: the count or the last failure moved after the finding was read", async () => {
  const site = "stale.site";
  recovered(site, 2, T_FAIL);
  for (const posted of [{ count: 1, lastAt: T_FAIL }, { count: 2, lastAt: "2026-11-10T09:00:00.000Z" }]) {
    const answer = await press({ action: "acknowledge", site, ...posted });
    assert.equal(answer.status, 409, `a press for ${JSON.stringify(posted)} must be refused`);
    assert.match(answer.body.error, /changed after the finding was shown\. Nothing was acknowledged/);
    assert.equal(kv("telemetry_dead_letters_acknowledged"), null, "a refused press writes nothing");
  }
  assert.equal((await checkDeadLetters(PROJECT)).length, 1, "the finding stays");
});

test("an unknown site is refused and writes nothing", async () => {
  recovered("known.site");
  for (const site of ["not.a.recorded.site", "constructor", "__proto__"]) {
    const answer = await press({ action: "acknowledge", site, count: 1, lastAt: T_FAIL });
    assert.equal(answer.status, 409, `${site} is not in the counter`);
    assert.match(answer.body.error, /No telemetry write failure is recorded at/);
  }
  assert.equal(kv("telemetry_dead_letters_acknowledged"), null);
  assert.equal((await checkDeadLetters(PROJECT)).length, 1);
});

test("a site no telemetry has written past is refused: the failure may be current", async () => {
  const site = "current.site";
  reset();
  seedCounter({ [site]: { count: 1, lastError: ERROR, lastAt: T_FAIL } });
  writeClipMetric("2026-11-10T00:00:00.000Z");
  const [finding] = await checkDeadLetters(PROJECT);
  assert.equal(finding.severity, "warn", "the fixture must be the current form");
  const answer = await press({ action: "acknowledge", site, count: 1, lastAt: T_FAIL });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /No telemetry has been written since/);
  assert.equal(kv("telemetry_dead_letters_acknowledged"), null);
});

test("only the recovered form of the finding carries the press", async () => {
  const site = "press.site";
  reset();
  seedCounter({ [site]: { count: 1, lastError: ERROR, lastAt: T_FAIL } });
  const [current] = await checkDeadLetters(PROJECT);
  assert.equal(current.severity, "warn");
  assert.equal(current.action, undefined, "a failure nothing has written past is never offered as history");
  writeClipMetric(T_WRITE);
  const [history] = await checkDeadLetters(PROJECT);
  assert.equal(history.severity, "info");
  assert.deepEqual(history.action?.sites, [{ site, count: 1, lastAt: T_FAIL }]);
});

test("a new failure reopens an acknowledged site as a new finding, whether its count or only its last failure moved", async () => {
  const site = "reopen.site";
  recovered(site);
  const [original] = await checkDeadLetters(PROJECT);
  assert.equal((await press({ action: "acknowledge", site, count: 1, lastAt: T_FAIL })).status, 200);
  assert.deepEqual(await checkDeadLetters(PROJECT), []);

  // The writer itself records the new failure: its last failure is now.
  telemetryDeadLetter(site, new Error("failed again"));
  const [again] = await checkDeadLetters(PROJECT);
  assert.ok(again, "a new failure must bring the finding back");
  assert.notEqual(again.id, original.id, "as a new finding, not the resolved one");
  assert.ok(again.evidence.some((line) => line.startsWith(`${site} ×`)), JSON.stringify(again.evidence));

  // A count that did not move (a counter written by an older process) still reopens on the newer last failure.
  seedCounter({ [site]: { count: 1, lastError: ERROR, lastAt: "2026-11-23T08:00:00.000Z" } });
  const [moved] = await checkDeadLetters(PROJECT);
  assert.ok(moved, "the same count with a newer last failure is a new failure");
  assert.notEqual(moved.id, original.id);
});

test("the history stays: acknowledgements only append, a repeated press writes nothing, and the counter row never changes", async () => {
  const site = "history.site";
  recovered(site);
  assert.equal((await press({ action: "acknowledge", site, count: 1, lastAt: T_FAIL })).status, 200);
  const first = (await read()).history;
  assert.equal(first.length, 1);

  const repeat = await press({ action: "acknowledge", site, count: 1, lastAt: T_FAIL });
  assert.equal(repeat.status, 200);
  assert.equal(repeat.body.alreadyAcknowledged, true);
  assert.deepEqual((await read()).history, first, "pressing the same state again adds nothing");

  const T_AGAIN = "2026-11-20T10:00:00.000Z";
  seedCounter({ [site]: { count: 2, lastError: "second", lastAt: T_AGAIN } });
  const counter = kv("telemetry_dead_letters");
  assert.equal((await press({ action: "acknowledge", site, count: 2, lastAt: T_AGAIN })).status, 200);
  const state = await read();
  assert.equal(state.history.length, 2, "the second acknowledgement is appended");
  assert.deepEqual(state.history[0], first[0], "the first is kept as it was recorded");
  assert.deepEqual([state.history[1].count, state.history[1].lastAt, state.history[1].lastError], [2, T_AGAIN, "second"]);
  assert.deepEqual([state.acknowledged[site].count, state.acknowledged[site].lastAt], [2, T_AGAIN]);
  assert.deepEqual(kv("telemetry_dead_letters"), counter, "the counter row is never changed");
});

test("with one of two sites marked as history, the finding covers the other and says one was left out", async () => {
  reset();
  seedCounter({
    "left.site": { count: 1, lastError: ERROR, lastAt: T_FAIL },
    "other.site": { count: 3, lastError: "other", lastAt: "2026-11-12T10:00:00.000Z" },
  });
  writeClipMetric(T_WRITE);
  assert.equal((await press({ action: "acknowledge", site: "left.site", count: 1, lastAt: T_FAIL })).status, 200);
  const [finding] = await checkDeadLetters(PROJECT);
  assert.match(finding.title, /^3 historical telemetry write failure/);
  assert.ok(finding.evidence.some((line) => line.startsWith("other.site ×3")));
  assert.ok(!finding.evidence.some((line) => line.startsWith("left.site")));
  assert.ok(finding.evidence.includes("1 other site(s) marked as history at their current count and left out"));
  assert.deepEqual(finding.action.sites.map((s) => s.site), ["other.site"]);
});

test("a malformed press is refused with 400 and writes nothing", async () => {
  recovered("malformed.site");
  for (const body of [
    { site: "malformed.site", count: 1, lastAt: T_FAIL },
    { action: "reset", site: "malformed.site", count: 1, lastAt: T_FAIL },
    { action: "acknowledge", count: 1, lastAt: T_FAIL },
    { action: "acknowledge", site: "malformed.site", count: 0.5, lastAt: T_FAIL },
    { action: "acknowledge", site: "malformed.site", count: 1 },
  ]) {
    assert.equal((await press(body)).status, 400, JSON.stringify(body));
  }
  assert.equal(kv("telemetry_dead_letters_acknowledged"), null);
});

test("the counter keeps every site across a restart: a failure in a fresh process adds to the row, never replaces it", () => {
  /*
   * This process has never dead-lettered "earlier.site", which is exactly the state after a restart: the in-memory
   * map is empty for it. The writer used to persist only its memory, so this one failure at another site erased
   * "earlier.site" from the row, and a site failing again restarted at 1.
   */
  reset();
  seedCounter({ "earlier.site": { count: 3, lastError: ERROR, lastAt: T_FAIL } });
  telemetryDeadLetter("fresh.site", new Error("first failure this lifetime"));
  const row = JSON.parse(kv("telemetry_dead_letters").value);
  assert.deepEqual(row["earlier.site"], { count: 3, lastError: ERROR, lastAt: T_FAIL }, "an earlier site's failures stay");
  assert.equal(row["fresh.site"].count, 1);
  telemetryDeadLetter("earlier.site", new Error("again"));
  assert.equal(JSON.parse(kv("telemetry_dead_letters").value)["earlier.site"].count, 4, "the count continues from the row");
  assert.equal(telemetryDeadLetterReport()["earlier.site"].count, 4);
});

test("a failure another process saves between this process's read and its write is kept, not overwritten", async () => {
  /*
   * Next and the planning runner both dead-letter, through two connections. The other process's whole
   * read-merge-write is run, on a second connection, at the moment this process has read the row and not yet
   * written it. Read and written as one immediate transaction, the other write cannot land there (it is refused as
   * busy, and lands after this one commits, merging what it finds); read and written apart, it landed and was
   * overwritten.
   */
  const { DatabaseSync } = await import("node:sqlite");
  const { cockpitDbPath } = await import("@/lib/server/sqlite");
  reset();
  // A site this process has never failed at: its memory of earlier tests' sites would merge in its own counts.
  seedCounter({ "saved.before.site": { count: 3, lastError: ERROR, lastAt: T_FAIL } });
  const other = new DatabaseSync(cockpitDbPath());
  other.exec("PRAGMA busy_timeout = 0");
  const otherProcessFails = () => {
    const row = other.prepare("SELECT value FROM cockpit_kv WHERE key = 'telemetry_dead_letters'").get();
    const letters = JSON.parse(row.value);
    letters["other.process.site"] = { count: 1, lastError: "other", lastAt: "2026-11-23T10:00:00.000Z" };
    other.prepare("UPDATE cockpit_kv SET value = ? WHERE key = 'telemetry_dead_letters'").run(JSON.stringify(letters));
  };
  const db = cockpitDb();
  const prepare = db.prepare;
  let deferred = false;
  db.prepare = (sql) => {
    const statement = prepare.call(db, sql);
    if (!/SELECT value, updated_at FROM cockpit_kv/.test(sql)) return statement;
    return {
      get: (...args) => {
        const row = statement.get(...args);
        try {
          otherProcessFails();
        } catch (error) {
          if (!/locked|busy/i.test(String(error?.message))) throw error;
          deferred = true;
        }
        return row;
      },
    };
  };
  try {
    telemetryDeadLetter("this.process.site", new Error("this process"));
  } finally {
    db.prepare = prepare;
  }
  if (deferred) otherProcessFails();
  other.close();
  const row = JSON.parse(kv("telemetry_dead_letters").value);
  assert.equal(row["saved.before.site"].count, 3);
  assert.equal(row["this.process.site"]?.count, 1, "this process's failure is saved");
  assert.equal(row["other.process.site"]?.count, 1, "the other process's failure is not overwritten");
});

test("a failure recorded inside a caller's open transaction joins it, and never ends it", () => {
  reset();
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('dead-letter-caller-row', '1', ?)").run(T_WRITE);
    telemetryDeadLetter("inside.transaction.site", new Error("inside"));
    assert.equal(db.isTransaction, true, "the caller's transaction is still open");
    db.exec("COMMIT");
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
  assert.equal(JSON.parse(kv("telemetry_dead_letters").value)["inside.transaction.site"]?.count, 1);
  assert.ok(kv("dead-letter-caller-row"), "the caller's own write committed with it");
  db.prepare("DELETE FROM cockpit_kv WHERE key = 'dead-letter-caller-row'").run();
});
