/**
 * A ROOM PASS NAMES THE BRAIN THAT ANSWERED IT (2026-09-24, design §3.6). Since
 * the planner role a pass can be written by the 35B or the 4B, so each row
 * records the endpoint's own model (from its /props), the role, the server's
 * finish_reason, whether the answer was cut short, and the model's reasoning
 * apart from the pass's stated `thinking`. Held on a sandbox database that
 * already holds a room_passes table from before the columns existed: the
 * migration adds them, the old row reads NULL, and calls made through the real
 * client against fake brains fill them -- a truncated planner call included,
 * which is recorded with its error and never returned as an answer.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "room-pass-brain-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
process.env.BRAIN_URL = "http://chat.test";
process.env.BRAIN_PLANNER_URL = "http://planner.test";
await fs.mkdir(dataDir, { recursive: true });

/* The room_passes table exactly as it was created before 2026-09-24, with one row in it. */
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const legacy = new DatabaseSync(process.env.COCKPIT_DB_PATH);
legacy.exec(`CREATE TABLE room_passes (
  id TEXT PRIMARY KEY, pass_id TEXT NOT NULL, ts TEXT NOT NULL, project_id TEXT NOT NULL, pass TEXT NOT NULL,
  scene_number INTEGER, call_index INTEGER NOT NULL, attempt INTEGER NOT NULL, status TEXT NOT NULL, ms INTEGER NOT NULL,
  prompt_chars INTEGER NOT NULL, answer_chars INTEGER NOT NULL, prompt_json TEXT NOT NULL, answer_text TEXT, error TEXT,
  result_json TEXT, dropped_json TEXT, thinking TEXT, summary TEXT)`);
legacy.prepare(`INSERT INTO room_passes (id, pass_id, ts, project_id, pass, call_index, attempt, status, ms, prompt_chars, answer_chars, prompt_json, answer_text, thinking)
  VALUES ('old', 'old-pass', '2026-09-20T00:00:00.000Z', 'proj-old', 'bible', 0, 1, 'ok', 5, 1, 2, '[]', '{}', 'the pass said why')`).run();
legacy.close();

const PROPS = {
  "chat.test": { default_generation_settings: { n_ctx: 16384 }, total_slots: 4, model_path: "/m/Qwen3-4B-Instruct-2507-Q4_K_M.gguf" },
  "planner.test": { default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: "/m/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf" },
};
const next = {};
const sentBodies = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.pathname === "/props") return Response.json(PROPS[u.host]);
  if (u.pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
  if (u.pathname === "/v1/chat/completions") {
    sentBodies.push(JSON.parse(String(init.body)));
    const chunks = next[u.host] ?? [{ choices: [{ delta: { content: "{}" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }];
    delete next[u.host];
    return new Response(`${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  }
  throw new Error(`unexpected fetch ${u} ${init.method ?? "GET"}`);
};

const room = await import("@/lib/brain/room-pass");
const { brainChat, BrainError } = await import("@/lib/brain/client");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

test("each call's row names the model, the role and the finish, keeps the reasoning, and marks a cut answer", async () => {
  const pass = room.startRoomPass({ pass: "bible", projectId: "proj-1" }, { brain: brainChat });
  next["planner.test"] = [
    { choices: [{ delta: { reasoning_content: "Read the intro first." } }] },
    { choices: [{ delta: { content: "{\"summary\": \"x\"}" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ];
  assert.equal(await pass.chat([{ role: "user", content: "section 1" }], { role: "planner", maxTokens: 500, json: true }, 1), "{\"summary\": \"x\"}");
  await pass.chat([{ role: "user", content: "section 2" }], { maxTokens: 100 }, 2);
  next["planner.test"] = [
    { choices: [{ delta: { reasoning_content: "Too much to say." } }] },
    { choices: [{ delta: { content: "{\"summ" } }] },
    { choices: [{ delta: {}, finish_reason: "length" }] },
  ];
  await assert.rejects(pass.chat([{ role: "user", content: "section 3" }], { role: "planner", maxTokens: 30 }, 3),
    (error) => error instanceof BrainError && error.code === "truncated");
  pass.finish({ status: "thin", summary: "two of three sections", thinking: "section 3 ran long" });

  const rows = room.readRoomPasses("proj-1").sort((a, b) => a.callIndex - b.callIndex);
  assert.equal(rows.length, 3);
  const [planned, chatted, cut] = rows;
  assert.equal(planned.model, "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf");
  assert.equal(planned.role, "planner");
  assert.equal(planned.finishReason, "stop");
  assert.equal(planned.truncated, null);
  assert.equal(planned.reasoning, "Read the intro first.");
  assert.equal(planned.reasoningTokens, 1);
  assert.equal(planned.thinking, "section 3 ran long", "the pass's stated reasoning is its own column, untouched");

  assert.equal(chatted.model, "Qwen3-4B-Instruct-2507-Q4_K_M.gguf");
  assert.equal(chatted.role, "chat");
  assert.equal(chatted.reasoning, null);

  assert.equal(cut.role, "planner");
  assert.equal(cut.finishReason, "length");
  assert.equal(cut.truncated, "length");
  assert.equal(cut.answer, null, "a truncated answer is never recorded as the answer");
  assert.match(cut.error, /ran out of its 30-token budget/);
  assert.equal(cut.reasoning, "Too much to say.", "what it thought before running out is kept");
});

test("a brain that reports nothing leaves the model null and still records the role asked for", async () => {
  const pass = room.startRoomPass({ pass: "dp", projectId: "proj-2" }, { brain: async () => "{}" });
  await pass.chat([{ role: "user", content: "x" }], { role: "planner" });
  pass.finish({ status: "ok", summary: "one" });
  const [row] = room.readRoomPasses("proj-2");
  assert.equal(row.role, "planner");
  assert.equal(row.model, null);
  assert.equal(row.finishReason, null);
  assert.equal(row.reasoningTokens, null);
});

test("a row written before the columns existed reads them as null", () => {
  const [old] = room.readRoomPasses("proj-old");
  assert.equal(old.thinking, "the pass said why");
  assert.equal(old.model, null);
  assert.equal(old.role, null);
  assert.equal(old.finishReason, null);
  assert.equal(old.truncated, null);
  assert.equal(old.reasoningTokens, null);
  assert.equal(old.reasoning, null);
});

/*
 * THE SERVER'S OWN TOKEN COUNTS ON THE ROW (gap analysis M2/P8, 2026-11-25). The planning prompts' sizes were
 * estimated from characters; llama-server already sends its own counts on every completion, and the client dropped them
 * after a trace. The stream's last event below is the shape llama.cpp b9864 (the Spark's build) sends: `timings` on
 * the finishing chunk, and `usage` only in an extra chunk when a request asks for it, which none here does.
 */
const B9864_TIMINGS = { cache_n: 1536, prompt_n: 21_480, prompt_ms: 13_402.5, prompt_per_token_ms: 0.624, prompt_per_second: 1602.7,
  predicted_n: 3_911, predicted_ms: 59_861.2, predicted_per_token_ms: 15.31, predicted_per_second: 65.33 };
const RECORDED_TIMINGS = { cacheN: 1536, promptN: 21_480, promptMs: 13_402.5, promptPerTokenMs: 0.624, promptPerSecond: 1602.7,
  predictedN: 3_911, predictedMs: 59_861.2, predictedPerTokenMs: 15.31, predictedPerSecond: 65.33, draftN: null, draftNAccepted: null };

test("each call's row carries the server's own timings and usage as it sent them, and the request asks for nothing new", async () => {
  const pass = room.startRoomPass({ pass: "film-shots", projectId: "proj-usage" }, { brain: brainChat });
  next["planner.test"] = [
    { choices: [{ delta: { reasoning_content: "Scene 2 first." } }] },
    { choices: [{ delta: { content: "{\"shots\": []}" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }], timings: B9864_TIMINGS },
  ];
  const before = sentBodies.length;
  await pass.chat([{ role: "user", content: "scene 2" }], { role: "planner", maxTokens: 8000, json: true }, 2);
  /* A server asked for usage on a stream sends it in one more chunk, with no choices (llama.cpp `include_usage`). */
  next["planner.test"] = [
    { choices: [{ delta: { content: "{\"shots\": [1]}" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 23_016, completion_tokens: 3_911, total_tokens: 26_927, prompt_tokens_details: { cached_tokens: 1536 } }, timings: B9864_TIMINGS },
  ];
  await pass.chat([{ role: "user", content: "scene 3" }], { role: "planner", maxTokens: 8000, json: true }, 3);
  next["planner.test"] = [
    { choices: [{ delta: { content: "{\"sho" } }] },
    { choices: [{ delta: {}, finish_reason: "length" }], timings: { ...B9864_TIMINGS, predicted_n: 30 } },
  ];
  await assert.rejects(pass.chat([{ role: "user", content: "scene 4" }], { role: "planner", maxTokens: 30 }, 4),
    (error) => error instanceof BrainError && error.code === "truncated");
  pass.finish({ status: "thin", summary: "two of three scenes" });

  for (const body of sentBodies.slice(before)) {
    assert.equal(body.stream, true);
    assert.equal("stream_options" in body, false, "no request asks the server for anything it did not already send");
  }
  const [timed, counted, cut] = room.readRoomPasses("proj-usage").sort((a, b) => a.callIndex - b.callIndex);
  assert.deepEqual(timed.timings, RECORDED_TIMINGS, "the server's timings, every number as sent");
  assert.equal(timed.usage, null, "no usage was sent, so none is recorded and none is estimated");
  assert.deepEqual(counted.usage, { promptTokens: 23_016, completionTokens: 3_911, cachedTokens: 1536 });
  assert.deepEqual(counted.timings, RECORDED_TIMINGS);
  assert.equal(cut.truncated, "length");
  assert.equal(cut.timings.predictedN, 30, "a cut call keeps the counts the server sent before it stopped");
  /* The planning prompt's whole size, from the server: the tokens it read plus those it reused. */
  assert.equal(timed.timings.promptN + timed.timings.cacheN, 23_016);
});

test("a brain that reports nothing, and a row written before the columns existed, read no counts", async () => {
  const pass = room.startRoomPass({ pass: "dp", projectId: "proj-usage-stub" }, { brain: async () => "{}" });
  await pass.chat([{ role: "user", content: "x" }], { role: "planner" });
  pass.finish({ status: "ok", summary: "one" });
  const [stub] = room.readRoomPasses("proj-usage-stub");
  assert.equal(stub.usage, null);
  assert.equal(stub.timings, null);
  const [old] = room.readRoomPasses("proj-old");
  assert.equal(old.usage, null);
  assert.equal(old.timings, null);
});

test("a measurement column holding a bad value reads as null and the row still reads whole", async () => {
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const insert = cockpitDb().prepare(`INSERT INTO room_passes (id, pass_id, ts, project_id, pass, call_index, attempt, status, ms, prompt_chars, answer_chars, prompt_json,
    answer_text, usage_json, timings_json) VALUES (?, 'bad-pass', ?, 'proj-bad', 'dp', ?, 1, 'ok', 5, 1, 2, '[]', '{}', ?, ?)`);
  insert.run("bad-1", "2026-11-25T00:00:01.000Z", 0, "{not json", "[1, 2]");
  insert.run("bad-2", "2026-11-25T00:00:02.000Z", 1, "null", "\"text\"");
  insert.run("good-3", "2026-11-25T00:00:03.000Z", 2, JSON.stringify({ promptTokens: 9, completionTokens: 3, cachedTokens: 0 }), JSON.stringify(RECORDED_TIMINGS));
  const rows = room.readRoomPass("proj-bad", "bad-pass");
  assert.deepEqual(rows.map(row => [row.usage, row.timings]).slice(0, 2), [[null, null], [null, null]]);
  assert.equal(rows[0].answer, "{}", "the rest of the row reads as written");
  assert.deepEqual(rows[2].usage, { promptTokens: 9, completionTokens: 3, cachedTokens: 0 });
  assert.deepEqual(rows[2].timings, RECORDED_TIMINGS);
});
