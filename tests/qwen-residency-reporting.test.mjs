import test from "node:test";
import assert from "node:assert/strict";
import { cockpitDb } from "@/lib/server/sqlite";
import { prepareHeavyLibraryEngine, markResidentEngine, residentEngine } from "@/lib/projects/model-residency";
import { recordLibraryRenderAttempt } from "@/lib/qa/intelligence";

async function prepare(t) {
  t.mock.method(globalThis, "fetch", () => assert.fail("Reporting fixture must not contact runtime services"));
  const calls = [];
  await prepareHeavyLibraryEngine({
    assertComfyQueueSafe: async () => { calls.push("queue"); },
    freeComfyMemory: async () => { calls.push("free"); },
    waitForVramHeadroom: async minimum => { calls.push(minimum); return 30 * 1_073_741_824; },
  });
  assert.deepEqual(calls, ["queue", "free", 29 * 1_073_741_824]);
  assert.equal(residentEngine(), "z-image", "reporting must preserve the existing policy family");
}

function attempt(id, engine = "qwen-image-edit") {
  assert.equal(recordLibraryRenderAttempt({ kind: "reporting-fixture", promptId: id, prompt: "Exact fixture instruction", engine }), true);
  return cockpitDb().prepare("SELECT engine, context_json FROM telemetry_render_attempts WHERE id = ?").get(id);
}

test("real Qwen preparation records its actual workload in the attempt cold-start context", async t => {
  await prepare(t);
  const stamp = JSON.parse(cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = 'last_cold_start'").get().value);
  assert.equal(stamp.workload, "qwen-image-edit");
  const saved = attempt("qwen-reporting-cold-start");
  assert.equal(saved.engine, "qwen-image-edit");
  assert.deepEqual(JSON.parse(saved.context_json).coldStart, { engine: "qwen-image-edit", at: stamp.at });
});

test("Qwen warm trace distinguishes workload from the unchanged residency policy family", async t => {
  await prepare(t);
  const event = cockpitDb().prepare("SELECT message, meta_json FROM cockpit_trace_events WHERE kind = 'model.warm' ORDER BY rowid DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(event.meta_json), { engine: "qwen-image-edit", residencyFamily: "z-image" });
  assert.match(event.message, /qwen-image-edit/);
  assert.doesNotMatch(event.message, /z-image is resident/);
  markResidentEngine("ltx");
  const ordinary = cockpitDb().prepare("SELECT message, meta_json FROM cockpit_trace_events WHERE kind = 'model.warm' ORDER BY rowid DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(ordinary.meta_json), { engine: "ltx" });
  assert.equal(ordinary.message, "ltx is resident");
});

test("cold-start stamps without workload keep their historical engine and existing attempts stay unchanged", () => {
  const db = cockpitDb();
  const stamp = { engine: "z-image", at: new Date().toISOString() };
  db.prepare("INSERT INTO cockpit_kv(key,value,updated_at) VALUES('last_cold_start',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").run(JSON.stringify(stamp), stamp.at);
  const saved = attempt("legacy-reporting-cold-start", "z-image");
  assert.deepEqual(JSON.parse(saved.context_json).coldStart, stamp);
  db.prepare("UPDATE cockpit_kv SET value=? WHERE key='last_cold_start'").run(JSON.stringify({ ...stamp, workload: "qwen-image-edit" }));
  assert.equal(attempt("legacy-reporting-cold-start").context_json, saved.context_json, "reporting changes do not rewrite accepted historical telemetry");
});
