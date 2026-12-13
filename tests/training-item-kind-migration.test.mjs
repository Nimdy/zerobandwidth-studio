/**
 * THE TRAINING ITEM KIND, WIDENED (revision 2026092901, owner 2026-09-29: "how
 * do I grow her set"). A set can hold one of the subject's own Canvas pictures
 * as a 'character-view' item. SQLite cannot ALTER the kind CHECK, so
 * lib/server/sqlite.ts rebuilds subject_training_set_items once.
 *
 * Held here, on a real database the Cockpit opens in a child process (as the
 * managed-reference migration test does):
 *   1. a table made before the widening (the old CHECK, the Studio's why, tags
 *      and lineage columns added by ALTER, rows in it) is rebuilt: every row
 *      and every column value kept, the index back, a character-view row now
 *      accepted, and a kind that is neither still refused;
 *   2. opening it again changes nothing (the stored SQL already names the new
 *      kind), so the rebuild runs once.
 *
 * Break-tested 2026-09-29: with the migrateTrainingItemKindCheck call removed
 * from applySchema, test 1 is red (the character-view row is refused by the
 * old CHECK); with the row copy dropped from the rebuild, test 1 is red (the
 * rows are gone and the count check throws, so the Cockpit does not open).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "training-item-kind-"));
after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

const CHILD_NODE_FLAGS = [
  "--experimental-strip-types",
  "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
  "--disable-warning=ExperimentalWarning",
  "--conditions",
  "react-server",
  "--import",
  "./tests/setup.mjs",
  "--input-type=module",
];

function openCockpitInChild(dbPath) {
  return spawnSync(process.execPath, [...CHILD_NODE_FLAGS, "--eval", "const { cockpitDb } = await import('@/lib/server/sqlite'); cockpitDb();"], {
    cwd: process.cwd(), env: { ...process.env, COCKPIT_DB_PATH: dbPath }, encoding: "utf8",
  });
}

const SET = "11111111-1111-4111-8111-111111111111";
const at = "2026-09-28T10:00:00.000Z";
const itemRow = (n, kind, extra = {}) => ({
  item_id: `22222222-2222-4222-8222-00000000000${n}`, set_id: SET, position: n, kind,
  source_json: JSON.stringify(kind === "character-view" ? { characterId: "c", view: "back", authority: "upload", inputSha256: "a".repeat(64) } : { runId: "33333333-3333-4333-8333-333333333333", takeSha256: `${n}`.repeat(64).slice(0, 64) }),
  bytes_sha256: `${n}`.repeat(64).slice(0, 64), byte_length: 10 + n, extension: "png", caption: `bndw ${n}`, role: "train", dropped_reason: null,
  created_at: at, updated_at: at, ...extra,
});

/** A database as revision 2026092805 left it: the old kind CHECK, then the Studio's three columns added by ALTER. */
function legacyDatabase(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE subject_training_sets (
      set_id TEXT PRIMARY KEY CHECK (length(set_id) = 36),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      subject_kind TEXT NOT NULL CHECK (subject_kind IN ('character')),
      subject_id TEXT NOT NULL CHECK (length(trim(subject_id)) > 0),
      subject_name TEXT NOT NULL,
      trigger_word TEXT NOT NULL CHECK (length(trigger_word) > 0 AND trigger_word = trim(trigger_word)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE subject_training_set_items (
      item_id TEXT PRIMARY KEY CHECK (length(item_id) = 36),
      set_id TEXT NOT NULL REFERENCES subject_training_sets(set_id),
      position INTEGER NOT NULL CHECK (position >= 1),
      kind TEXT NOT NULL CHECK (kind IN ('take-frame', 'take-clip', 'take-still')),
      source_json TEXT NOT NULL CHECK (json_valid(source_json) AND json_type(source_json) = 'object'),
      bytes_sha256 TEXT NOT NULL CHECK (length(bytes_sha256) = 64),
      byte_length INTEGER NOT NULL CHECK (byte_length > 0),
      extension TEXT NOT NULL CHECK (length(trim(extension)) > 0),
      caption TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('train', 'held-out', 'dropped')),
      dropped_reason TEXT CHECK (
        (role = 'dropped' AND dropped_reason IS NOT NULL AND length(trim(dropped_reason)) > 0)
        OR (role != 'dropped' AND dropped_reason IS NULL)
      ),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (set_id, position),
      UNIQUE (set_id, bytes_sha256)
    );
    CREATE INDEX idx_subject_training_set_items_set ON subject_training_set_items(set_id, position);
    ALTER TABLE subject_training_set_items ADD COLUMN why TEXT CHECK (why IS NULL OR length(why) <= 200);
    ALTER TABLE subject_training_set_items ADD COLUMN tags_json TEXT CHECK (tags_json IS NULL OR (json_valid(tags_json) AND json_type(tags_json) = 'object'));
    ALTER TABLE subject_training_set_items ADD COLUMN lineage_json TEXT CHECK (lineage_json IS NULL OR (json_valid(lineage_json) AND json_type(lineage_json) = 'object'));
  `);
  db.prepare("INSERT INTO subject_training_sets VALUES (?, 'Bandwidth · bndw', 'character', 'bw', 'Bandwidth', 'bndw', ?, ?)").run(SET, at, at);
  const insert = (row) => db.prepare(`INSERT INTO subject_training_set_items (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
  insert(itemRow(1, "take-frame", { why: "the turn", tags_json: JSON.stringify({ angle: { value: "back", by: "owner" } }), lineage_json: JSON.stringify({ rootRunId: "r", madeBy: "ltx-carried" }) }));
  insert(itemRow(2, "take-still", { role: "dropped", dropped_reason: "a test generation" }));
  assert.throws(() => insert(itemRow(3, "character-view")), /CHECK constraint failed/, "the legacy table refuses the new kind: the fixture is the old schema");
  const rows = db.prepare("SELECT * FROM subject_training_set_items ORDER BY position").all();
  db.close();
  return rows;
}

test("1. a table made before the widening is rebuilt with every row and column kept, and takes a character-view row", () => {
  const dbPath = path.join(sandbox, "legacy.db");
  const before = legacyDatabase(dbPath);
  const opened = openCockpitInChild(dbPath);
  assert.equal(opened.status, 0, opened.stderr);
  const db = new DatabaseSync(dbPath);
  try {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subject_training_set_items'").get().sql;
    assert.match(sql, /'character-view'/);
    assert.match(sql, /\bwhy\b[\s\S]*\btags_json\b[\s\S]*\blineage_json\b/, "the columns ALTER added are part of the rebuilt table");
    assert.deepEqual(db.prepare("SELECT * FROM subject_training_set_items ORDER BY position").all().map((row) => ({ ...row })), before.map((row) => ({ ...row })), "every row, every column, byte for byte");
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_subject_training_set_items_set'").get(), "the index is back");
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%__kind_next'").get(), undefined, "no temporary table is left");
    const insert = (row) => db.prepare(`INSERT INTO subject_training_set_items (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
    insert(itemRow(3, "character-view"));
    assert.throws(() => insert(itemRow(4, "some-other-kind")), /CHECK constraint failed/, "the CHECK still refuses what is not a kind");
    assert.throws(() => insert({ ...itemRow(5, "take-frame"), set_id: SET, bytes_sha256: itemRow(1, "take-frame").bytes_sha256 }), /UNIQUE constraint failed/, "the same bytes twice in one set are still refused");
  } finally {
    db.close();
  }
});

test("2. opening it again changes nothing: the rebuild runs once", () => {
  const dbPath = path.join(sandbox, "twice.db");
  legacyDatabase(dbPath);
  assert.equal(openCockpitInChild(dbPath).status, 0);
  const read = () => {
    const db = new DatabaseSync(dbPath);
    try {
      return { sql: db.prepare("SELECT sql FROM sqlite_master WHERE name = 'subject_training_set_items'").get().sql, rows: db.prepare("SELECT * FROM subject_training_set_items ORDER BY position").all().map((row) => ({ ...row })) };
    } finally {
      db.close();
    }
  };
  const first = read();
  assert.equal(openCockpitInChild(dbPath).status, 0);
  assert.deepEqual(read(), first);
});
