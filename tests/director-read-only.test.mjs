import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { register } from "node:module";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "director-read-only-"));
const ledgerDir = path.join(tmp, "ledger-does-not-exist");
const ledgerPath = path.join(ledgerDir, "cockpit.db");
process.env.COCKPIT_DB_PATH = ledgerPath;

const { directorOverview, readLedger, readOpenFindings } = await import(
  "@/lib/director/service"
);
const { readDirectorMessages } = await import("@/lib/projects/director");
const { DIRECTOR_EVIDENCE_MARKER } = await import("@/lib/director/authority");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("Director GET projections do not initialize a missing Cockpit database", async () => {
  const overview = await directorOverview();
  assert.deepEqual(overview.ledger, []);
  assert.deepEqual(overview.findings, []);
  assert.deepEqual(overview.review, { state: "not-run", completedAt: null });

  assert.deepEqual(await readDirectorMessages("project-1"), []);

  await assert.rejects(fs.stat(ledgerDir), { code: "ENOENT" });
});

test("Director GET projections hold on an old schema without migrating it", async () => {
  await fs.mkdir(ledgerDir, { recursive: true });
  const db = new DatabaseSync(ledgerPath);
  db.exec(`
    CREATE TABLE director_ledger (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL
    );
    INSERT INTO director_ledger (id, kind) VALUES ('legacy-row', 'finding');
  `);
  db.close();

  const beforeBytes = await fs.readFile(ledgerPath);
  const beforeStat = await fs.stat(ledgerPath);

  const overview = await directorOverview();
  assert.deepEqual(overview.ledger, []);
  assert.deepEqual(overview.findings, []);
  assert.deepEqual(await readDirectorMessages("project-1"), []);

  assert.deepEqual(await fs.readFile(ledgerPath), beforeBytes);
  const afterStat = await fs.stat(ledgerPath);
  assert.equal(afterStat.size, beforeStat.size);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);

  const verify = new DatabaseSync(ledgerPath, { readOnly: true });
  assert.deepEqual(
    verify.prepare("PRAGMA table_info('director_ledger')").all().map((row) => row.name),
    ["id", "kind"],
  );
  assert.equal(
    verify.prepare("SELECT COUNT(*) AS count FROM director_ledger").get().count,
    1,
  );
  verify.close();
});

test("Director GET projections read current evidence without touching database pages", async () => {
  const db = new DatabaseSync(ledgerPath);
  db.exec(`
    DROP TABLE director_ledger;
    CREATE TABLE director_ledger (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      severity TEXT,
      project_id TEXT,
      shot_id TEXT,
      scene_number INTEGER,
      title TEXT NOT NULL,
      thought TEXT,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      recommendation TEXT,
      action_json TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      reward INTEGER,
      reward_note TEXT,
      outcome_json TEXT,
      where_stage TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const insert = db.prepare(`
    INSERT INTO director_ledger (
      id, kind, severity, project_id, shot_id, title, thought,
      evidence_json, action_json, status, where_stage, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insert.run(
    "finding-1",
    "finding",
    "warn",
    "project-1",
    "shot-1",
    "Exact stored finding",
    "Observed stored state only.",
    JSON.stringify([DIRECTOR_EVIDENCE_MARKER, "shot-1: missing current gate"]),
    null,
    "open",
    "gate",
    "2026-07-14T12:00:00.000Z",
    "2026-07-14T12:00:00.000Z",
  );
  insert.run(
    "message-1",
    "project-chat-director",
    null,
    "project-1",
    null,
    "Stored transcript line",
    "Stored transcript line",
    JSON.stringify([DIRECTOR_EVIDENCE_MARKER]),
    JSON.stringify({
      schema: "project-director-message-v1",
      message: {
        id: "message-1",
        ts: "2026-07-14T12:01:00.000Z",
        role: "assistant",
        shotId: null,
        shotLabel: null,
        text: "Stored transcript line",
      },
    }),
    "executed",
    "system",
    "2026-07-14T12:01:00.000Z",
    "2026-07-14T12:01:00.000Z",
  );
  db.close();

  const beforeBytes = await fs.readFile(ledgerPath);
  const beforeStat = await fs.stat(ledgerPath);

  const ledger = readLedger(20, "project-1");
  assert.deepEqual(ledger.map((row) => row.id), ["message-1", "finding-1"]);
  assert.deepEqual(
    readOpenFindings("project-1").map((row) => row.id),
    ["finding-1"],
  );
  assert.deepEqual(
    (await readDirectorMessages("project-1")).map((message) => message.id),
    ["message-1"],
  );

  assert.deepEqual(await fs.readFile(ledgerPath), beforeBytes);
  const afterStat = await fs.stat(ledgerPath);
  assert.equal(afterStat.size, beforeStat.size);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
});

// ── project scope: the ledger must not answer with another piece ─────────────

/*
 * Two defects found by auditing every telemetry reader on 2026-08-30, on a
 * database where 72% of director_ledger rows belong to projects the owner
 * deleted. Both are producer-visible in the header Director's glass box, which
 * app/layout.tsx mounts on every page.
 */

function seedScopeFixture() {
  const db = new DatabaseSync(ledgerPath);
  db.exec("DELETE FROM director_ledger");
  const insert = db.prepare(`
    INSERT INTO director_ledger (
      id, kind, severity, project_id, shot_id, title, thought,
      evidence_json, action_json, status, where_stage, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const marker = JSON.stringify([DIRECTOR_EVIDENCE_MARKER]);
  const rows = [
    // Belongs to the piece being asked about.
    ["mine", "finding", "warn", "project-1", "This piece's own finding"],
    // A genuinely rig-wide fact: no project, and not a conversation. Must show.
    ["rig", "finding", "warn", null, "Telemetry dead-letter, rig-wide"],
    // The HEADER chat's global turns. Not a rig fact; another conversation.
    ["chat-u", "chat-user", null, null, "What is the state of this project?"],
    ["chat-d", "chat-director", null, null, "Flight check: zb-live-e2e-director-33894"],
    // Another piece entirely.
    ["theirs", "finding", "warn", "project-2", "A different piece's finding"],
  ];
  for (const [id, kind, severity, projectId, title] of rows)
    insert.run(id, kind, severity, projectId, null, title, title, marker, null, "open", "system",
      "2026-08-30T12:00:00.000Z", "2026-08-30T12:00:00.000Z");
  db.close();
}

test("a project's ledger keeps rig-wide findings and drops the header chat's global turns", () => {
  /*
   * `readLedger`'s NULL arm exists so rig-wide system findings -- the
   * dead-letter counter, the GPU slot, telemetry health -- appear in every
   * piece's ledger. Correct. But the HEADER chat writes its turns with
   * project_id NULL too, so 16 of them appeared in every project's advisor
   * ledger, naming eight pieces the owner had deleted. That is not a rig fact
   * a producer should read beside their own work; it is a different
   * conversation.
   */
  seedScopeFixture();
  const ids = readLedger(50, "project-1").map((row) => row.id).sort();
  assert.deepEqual(ids, ["mine", "rig"], `got ${JSON.stringify(ids)}`);
});

test("an unresolvable project id answers empty, never with every project's rows", async () => {
  /*
   * `directorOverview` read `readLedger(150, project?.id ?? null)`, collapsing
   * "this id did not resolve" into "no scope" -- and a null scope is an
   * UNSCOPED read. A bookmarked deleted piece, or the literal "new" that the
   * badge's path regex produced on /projects/new, therefore rendered the whole
   * store's ledger in the glass box under a header reading "no project".
   *
   * Empty is the honest answer: the piece asked about is not here.
   */
  seedScopeFixture();
  for (const missing of ["new", "project-that-was-deleted"]) {
    const overview = await directorOverview(missing);
    assert.equal(overview.project, null, `${missing} must not resolve to a project`);
    assert.deepEqual(overview.ledger, [], `${missing} leaked ledger rows`);
    assert.deepEqual(overview.findings, [], `${missing} leaked findings`);
  }

  // And the fix must not have broken the case it was protecting: a real id
  // still reads its own rows, and no id at all still falls back rather than
  // returning nothing.
  assert.deepEqual(
    readLedger(50, "project-1").map((r) => r.id).sort(),
    ["mine", "rig"],
    "a resolvable project must still see its own ledger",
  );
});

test("readOpenFindings is scoped the same way", () => {
  seedScopeFixture();
  const ids = readOpenFindings("project-1").map((row) => row.id).sort();
  assert.deepEqual(ids, ["mine", "rig"], `got ${JSON.stringify(ids)}`);
});

test("closed badge projection preserves current scoped findings and stats without loading historical request bodies or writing records", async context => {
  seedScopeFixture();
  const { createProject, getProjectReadOnly } = await import("@/lib/projects/store");
  const project = await createProject({ name: "Badge summary fixture", kind: "visual", castPolicy: "none" });
  const payload = { exactHistoricalRequest: "a".repeat(4 * 1024 * 1024) };
  const outcome = { exactHistoricalResponse: "b".repeat(1024 * 1024) };
  const db = new DatabaseSync(ledgerPath);
  const insert = db.prepare(`INSERT INTO director_ledger
    (id,kind,severity,project_id,title,thought,evidence_json,action_json,outcome_json,status,reward,where_stage,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const marker = JSON.stringify([DIRECTOR_EVIDENCE_MARKER]);
  insert.run("badge-request", "project-conversation-request", null, project.id, "Preserved request", null, marker, JSON.stringify(payload), JSON.stringify(outcome), "executed", 1, "system", project.updatedAt, project.updatedAt);
  insert.run("badge-block", "finding", "block", project.id, "Current project warning", "Active warning remains visible.", marker, null, null, "open", -1, "system", project.updatedAt, project.updatedAt);
  insert.run("badge-checkpoint", "review-checkpoint", null, project.id, "Current check", null, marker, null, null, "executed", null, "system", project.updatedAt, project.updatedAt);
  db.close();
  const beforeBytes = await fs.readFile(ledgerPath), beforeStat = await fs.stat(ledgerPath), beforeProject = await getProjectReadOnly(project.id);
  const full = await directorOverview(project.id), summary = await directorOverview(project.id, "badge");
  assert.equal(full.project.film, true, "a Film is named as one, from the project alone (FR6)");
  assert.deepEqual(summary.ledger, full.ledger.map(row => ({ ...row, action: null, outcome: null })));
  assert.deepEqual(summary.findings, full.findings); assert.deepEqual(summary.stats, full.stats);
  assert.deepEqual(summary.pipeline, full.pipeline); assert.deepEqual(summary.review, full.review);
  assert.equal(summary.review.state, "complete"); assert.ok(summary.stats.blocks > 0);
  assert.ok(summary.findings.some(row => row.id === "badge-block")); assert.ok(summary.findings.some(row => row.id === "rig"));
  assert.equal(summary.qualityReview, null); assert.ok(!summary.ledger.some(row => row.id === "theirs"));
  assert.ok(JSON.stringify(summary).length < 20_000, "closed polling excludes the multi-megabyte request and outcome bodies");
  assert.deepEqual(full.ledger.find(row => row.id === "badge-request").action, payload);
  assert.deepEqual(full.ledger.find(row => row.id === "badge-request").outcome, outcome);
  assert.deepEqual((await directorOverview("missing-badge-project", "badge")).ledger, []);
  register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
  context.mock.method(globalThis, "fetch", async url => { assert.match(String(url), /\/health$/); return new Response(null, { status: 200 }); });
  const { GET } = await import("@/app/api/director/route");
  const read = async suffix => (await GET({ nextUrl: new URL(`http://sandbox/api/director?projectId=${project.id}${suffix}`) })).json();
  const badgeResponse = await read("&view=badge"), defaultResponse = await read("");
  assert.deepEqual(badgeResponse.ledger, summary.ledger); assert.deepEqual(badgeResponse.stats, full.stats);
  assert.deepEqual(defaultResponse.ledger, full.ledger, "the default HTTP reader still returns every exact historical body");
  assert.equal(badgeResponse.brainOnline, true);
  assert.deepEqual(await fs.readFile(ledgerPath), beforeBytes); assert.equal((await fs.stat(ledgerPath)).mtimeMs, beforeStat.mtimeMs);
  assert.deepEqual(await getProjectReadOnly(project.id), beforeProject);
});
