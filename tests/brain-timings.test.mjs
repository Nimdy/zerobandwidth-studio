/**
 * BRAIN TIMINGS, MEASURE-ONLY (2026-11-24, lib/brain/client.ts). Every completion's own speed, as llama-server
 * reports it on the stream's last event, becomes one `brain.timings` trace: the 35B planner and the 4B alike, and the
 * 4B's piped stream too, whose bytes reach the browser untouched. A response without timings is traced as such.
 * The servers here are fakes: nothing reaches a real brain.
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://chat.test";
process.env.BRAIN_PLANNER_URL = "http://planner.test";

const TIMINGS = Object.freeze({ prompt_n: 120, prompt_ms: 75.8, prompt_per_second: 1582.3, predicted_n: 40, predicted_ms: 785.9, predicted_per_second: 50.9 });
let finalEvent = { choices: [{ delta: {}, finish_reason: "stop" }], timings: TIMINGS, usage: { prompt_tokens: 120, completion_tokens: 40 } };
const streamBody = () => [
  `data: ${JSON.stringify({ choices: [{ delta: { content: "o" } }] })}`,
  `data: ${JSON.stringify({ choices: [{ delta: { content: "k" } }] })}`,
  `data: ${JSON.stringify(finalEvent)}`,
  "data: [DONE]",
  "",
].join("\n\n");

globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  const planner = u.host === "planner.test";
  if (u.pathname === "/props") {
    return Response.json({
      default_generation_settings: { n_ctx: planner ? 65536 : 16384 },
      total_slots: planner ? 1 : 4,
      model_path: planner ? "/m/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf" : "/m/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    });
  }
  if (u.pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
  if (u.pathname === "/v1/models") return Response.json({ data: [{ id: planner ? "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf" : "cockpit-brain" }] });
  if (u.pathname === "/v1/chat/completions") return new Response(streamBody(), { headers: { "content-type": "text/event-stream" } });
  throw new Error(`unexpected fetch ${u}`);
};

const { brainChatResult, brainChatStream, BrainError } = await import("@/lib/brain/client");
const { cockpitDb } = await import("@/lib/server/sqlite");
const messages = [{ role: "system", content: "You are the DP" }, { role: "user", content: "scene 1" }];

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_trace_events WHERE kind = 'brain.timings'").run();
  finalEvent = { choices: [{ delta: {}, finish_reason: "stop" }], timings: TIMINGS, usage: { prompt_tokens: 120, completion_tokens: 40 } };
});

/* The trace is written off the reply's path, on a later turn of the event loop: wait one turn before reading it. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

function timings() {
  return cockpitDb().prepare("SELECT message, meta_json FROM cockpit_trace_events WHERE kind = 'brain.timings' ORDER BY ts").all()
    .map((row) => ({ message: row.message, meta: JSON.parse(row.meta_json) }));
}

test("a planner completion traces its prompt and generated tokens per second, as the server sent them", async () => {
  assert.equal((await brainChatResult(messages, { role: "planner", maxTokens: 100 })).text, "ok");
  await settled();
  const [row] = timings();
  assert.equal(row.meta.role, "planner");
  assert.equal(row.meta.timingsPresent, true);
  assert.equal(row.meta.promptPerSecond, 1582.3);
  assert.equal(row.meta.predictedPerSecond, 50.9);
  assert.equal(row.meta.predictedN, 40);
  assert.equal(row.meta.completionTokens, 40);
  assert.equal(row.meta.finishReason, "stop");
  assert.match(row.message, /^planner brain .*: read 120 prompt tokens at 1582\.3 tok\/s, wrote 40 at 50\.9 tok\/s\.$/);
});

test("the 4B is traced the same way, and its piped stream too, byte for byte untouched", async () => {
  assert.equal((await brainChatResult(messages, { maxTokens: 50 })).text, "ok");
  const piped = await (await brainChatStream(messages, { maxTokens: 70 })).text();
  assert.equal(piped, streamBody(), "the browser gets the server's bytes");
  await settled();
  const rows = timings();
  assert.deepEqual(rows.map((row) => row.meta.role), ["chat", "chat"]);
  for (const row of rows) assert.equal(row.meta.predictedPerSecond, 50.9);
});

test("a completion without timings is traced as such, never estimated; a truncated one is still measured", async () => {
  finalEvent = { choices: [{ delta: {}, finish_reason: "stop" }] };
  await brainChatResult(messages, { role: "planner", maxTokens: 100 });
  await settled();
  const [plain] = timings();
  assert.equal(plain.meta.timingsPresent, false);
  assert.equal(plain.meta.predictedPerSecond, null);
  assert.match(plain.message, /the server sent no timings for this completion\.$/);

  cockpitDb().prepare("DELETE FROM cockpit_trace_events WHERE kind = 'brain.timings'").run();
  finalEvent = { choices: [{ delta: {}, finish_reason: "length" }], timings: TIMINGS };
  await assert.rejects(brainChatResult(messages, { role: "planner", maxTokens: 100 }), (error) => error instanceof BrainError && error.code === "truncated");
  await settled();
  const [cut] = timings();
  assert.equal(cut.meta.finishReason, "length");
  assert.equal(cut.meta.predictedPerSecond, 50.9);
});

test("the measurement cannot delay a reply: the answer is back before the trace is written, for a completion and a stream", async () => {
  const result = await brainChatResult(messages, { role: "planner", maxTokens: 100 });
  assert.equal(result.text, "ok");
  assert.equal(timings().length, 0, "nothing written yet when the answer arrives");
  await settled();
  assert.equal(timings().length, 1, "written on the next turn");

  cockpitDb().prepare("DELETE FROM cockpit_trace_events WHERE kind = 'brain.timings'").run();
  const piped = await (await brainChatStream(messages, { maxTokens: 70 })).text();
  assert.equal(piped, streamBody());
  assert.equal(timings().length, 0, "nothing written yet when the stream has ended");
  await settled();
  assert.equal(timings().length, 1);
});
