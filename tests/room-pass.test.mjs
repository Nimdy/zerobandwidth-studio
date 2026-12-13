/**
 * THE ROOM PASS RECORD: every brain pass under the script leaves the full
 * data behind. Held on a sandbox ledger: one row per call with the prompt
 * and the raw answer whole, the attempt and the scene, a failed call kept
 * with its error, the finish's outcome on every row, a trace event and a
 * Director-ledger row per pass with the drops as evidence, and the read
 * route's shape. Finishing twice writes once.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "room-pass-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const room = await import("@/lib/brain/room-pass");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { readLedger } = await import("@/lib/director/service");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

test("a pass records every call whole, the outcome on each row, a trace event and a ledger row", async () => {
  let tick = 1000;
  const pass = room.startRoomPass({ pass: "dp", projectId: "proj-1" }, {
    brain: async (messages) => {
      if (/scene 2/.test(messages[1].content)) throw new Error("brain down");
      return JSON.stringify({ panels: [{ index: 1, motion: "x", camera: "static" }] });
    },
    now: () => (tick += 250),
  });
  const first = await pass.chat([{ role: "system", content: "You are the DP" }, { role: "user", content: "scene 1" }], { json: true }, 1);
  assert.match(first, /panels/);
  pass.attempt(2);
  await assert.rejects(() => pass.chat([{ role: "system", content: "You are the DP" }, { role: "user", content: "scene 2" }], { json: true }, 2), /brain down/);
  assert.equal(pass.calls.length, 2, "the failed call is kept");
  pass.finish({
    status: "thin",
    summary: "read 2 panels, changed 1",
    result: { read: 2, changed: 1 },
    dropped: [{ what: "the roof motion", reason: "carries a camera word" }],
    thinking: "one camera off static",
  });
  pass.finish({ status: "ok", summary: "twice" });

  const rows = room.readRoomPasses("proj-1");
  assert.equal(rows.length, 2, "one row per call, finishing twice writes once");
  const [a, b] = rows.sort((x, y) => x.callIndex - y.callIndex);
  assert.equal(a.pass, "dp");
  assert.equal(a.sceneNumber, 1);
  assert.equal(a.attempt, 1);
  assert.equal(a.ms, 250, "timed by the injected clock");
  assert.deepEqual(a.messages.map((m) => m.role), ["system", "user"], "the prompt whole");
  assert.match(a.answer, /panels/, "the raw answer whole");
  assert.equal(a.error, null);
  assert.equal(a.status, "thin", "the pass's outcome on every row");
  assert.deepEqual(a.result, { read: 2, changed: 1 });
  assert.deepEqual(a.dropped, [{ what: "the roof motion", reason: "carries a camera word" }]);
  assert.equal(a.thinking, "one camera off static");
  assert.equal(a.summary, "read 2 panels, changed 1");
  assert.equal(b.sceneNumber, 2);
  assert.equal(b.attempt, 2);
  assert.equal(b.answer, null);
  assert.equal(b.error, "brain down", "a failed call keeps its error");
  assert.equal(a.passId, b.passId);

  const trace = cockpitDb().prepare("select kind, level, project_id, message, meta_json from cockpit_trace_events where kind = 'room.pass'").all();
  assert.equal(trace.length, 1);
  assert.equal(trace[0].level, "warn");
  assert.equal(trace[0].project_id, "proj-1");
  assert.match(trace[0].message, /^dp: read 2 panels/);
  const meta = JSON.parse(trace[0].meta_json);
  assert.equal(meta.calls, 2);
  assert.equal(meta.failedCalls, 1);
  assert.equal(meta.dropped, 1);
  assert.equal(meta.passId, a.passId);

  const ledger = readLedger(20, "proj-1").filter((row) => row.kind === "room-pass");
  assert.equal(ledger.length, 1);
  assert.match(ledger[0].title, /^DP pass: read 2 panels/);
  assert.equal(ledger[0].thought, "one camera off static");
  assert.ok(ledger[0].evidence.some((line) => /dropped the roof motion: carries a camera word/.test(line)), "the drops are the evidence");
  assert.ok(ledger[0].evidence.some((line) => /2 brain calls/.test(line)));
  assert.equal(room.readRoomPasses("other").length, 0);
});

test("three calls asked at once get three call indexes", async () => {
  const pass = room.startRoomPass({ pass: "worlds", projectId: "proj-2" }, { brain: async () => { await new Promise((r) => setTimeout(r, 5)); return "{}"; } });
  await Promise.all([1, 2, 3].map(() => pass.chat([{ role: "user", content: "angle" }])));
  assert.deepEqual(pass.calls.map((c) => c.callIndex).sort(), [0, 1, 2], "concurrent calls are numbered at the start, not from the landed count");
  pass.finish({ status: "ok", summary: "three" });
  assert.deepEqual(room.readRoomPasses("proj-2").map((r) => r.callIndex).sort(), [0, 1, 2]);
});
