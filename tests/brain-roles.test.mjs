/**
 * ONE CLIENT, FOUR ROLES (2026-09-24, design §3.6; owner decisions D6, D12).
 * Held against three fake brains -- the 4B on chat.test, the 35B planner on
 * planner.test, the VLM on vlm.test -- with nothing real reachable:
 *
 *  - each role reaches its own endpoint, and the reader defaults to the chat one;
 *  - context, slots, tokenizer and model id are read from THAT endpoint, so a
 *    call the 4B's 16K context refuses fits the planner's 64K;
 *  - a finish_reason of "length", or a stream without [DONE], is RAISED as
 *    "truncated" on the planner and the reader, and a partial answer is never
 *    returned; the chat role returns its text as it always did and records it;
 *  - reasoning_content is captured apart from the answer;
 *  - enable_thinking reaches the planner and nothing else;
 *  - a planner that is down fails as "not running" and nothing asks the 4B instead.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://chat.test";
process.env.BRAIN_PLANNER_URL = "http://planner.test";
process.env.COCKPIT_VLM_URL = "http://vlm.test";
delete process.env.BRAIN_READER_URL;

const encoder = new TextEncoder();
const PROPS = {
  "chat.test": { default_generation_settings: { n_ctx: 16384 }, total_slots: 4, model_path: "/home/x/cockpit-brain/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf" },
  "planner.test": { default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: "/home/x/cockpit-brain/models/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf" },
  "vlm.test": { default_generation_settings: { n_ctx: 8192 }, total_slots: 1 },
};

/**
 * A stream as llama.cpp writes it, split mid-line the way a socket delivers
 * it. `cutAfter` delivers only that many characters and then ends the body
 * (a server killed mid-event); `reset` errors the body there instead, as a
 * socket reset does ("terminated").
 */
function sse(chunks, { done = true, cutAfter = null, reset = false } = {}) {
  let whole = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + (done ? "data: [DONE]\n\n" : "");
  if (cutAfter !== null) whole = whole.slice(0, cutAfter);
  return new Response(new ReadableStream({
    async start(controller) {
      for (let i = 0; i < whole.length; i += 9) {
        controller.enqueue(encoder.encode(whole.slice(i, i + 9)));
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (reset) controller.error(new TypeError("terminated"));
      else controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

const brains = {
  requests: [],
  down: new Set(),
  /* The next completion's chunks per host; a default answer otherwise. */
  script: {},
  inFlight: { "planner.test": 0 },
  peak: { "planner.test": 0 },
};

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (brains.down.has(u.host)) throw new TypeError("fetch failed");
  const body = init.body ? JSON.parse(init.body) : null;
  brains.requests.push({ host: u.host, path: u.pathname, body });
  if (u.pathname === "/props") return Response.json(PROPS[u.host]);
  if (u.pathname === "/v1/models") return Response.json({ data: [{ id: `${u.host}-listed-model` }] });
  if (u.pathname === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname === "/v1/chat/completions") {
    if (u.host in brains.inFlight) {
      brains.inFlight[u.host] += 1;
      brains.peak[u.host] = Math.max(brains.peak[u.host], brains.inFlight[u.host]);
      await new Promise((resolve) => setTimeout(resolve, 20));
      brains.inFlight[u.host] -= 1;
    }
    const scripted = brains.script[u.host];
    delete brains.script[u.host];
    if (scripted) return sse(scripted.chunks, scripted);
    return sse([
      { choices: [{ delta: { content: `answer from ${u.host}` }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
    ]);
  }
  throw new Error(`unexpected fetch ${u}`);
};

const client = await import("@/lib/brain/client");
const { brainChat, brainChatResult, brainContextTokens, brainSlots, brainModelId, brainCallTimeoutMs, brainBudgetSnapshot, BrainError } = client;

const completions = (host) => brains.requests.filter((r) => r.host === host && r.path === "/v1/chat/completions");
const ask = [{ role: "user", content: "Write the song notes." }];

test("a planner never read is not given a guessed context: down, it fails as not running before any completion", async () => {
  /* First in the file on purpose: nothing has cached the planner's /props yet. */
  brains.down.add("planner.test");
  brains.requests.length = 0;
  try {
    await assert.rejects(brainContextTokens("planner"), (error) => error instanceof BrainError && error.code === "not-running");
    await assert.rejects(brainChat(ask, { role: "planner", maxTokens: 100 }),
      (error) => error instanceof BrainError && error.code === "not-running" && /planner brain \(Qwen3\.6-35B-A3B\) is not running/.test(error.message));
    assert.deepEqual(brains.requests, [], "no request reached any brain, the 4B included");
  } finally {
    brains.down.delete("planner.test");
  }
});

test("each role reaches its own endpoint; the reader defaults to the chat brain", async () => {
  brains.requests.length = 0;
  assert.equal(await brainChat(ask), "answer from chat.test", "no role is the chat role");
  assert.equal(await brainChat(ask, { role: "chat" }), "answer from chat.test");
  assert.equal(await brainChat(ask, { role: "planner", maxTokens: 100 }), "answer from planner.test");
  assert.equal(await brainChat(ask, { role: "reader" }), "answer from chat.test");
  assert.equal(await brainChat(ask, { role: "critic" }), "answer from vlm.test");
  assert.equal(completions("chat.test").length, 3);
  assert.equal(completions("planner.test").length, 1);
  assert.equal(completions("vlm.test").length, 1);
  assert.ok(brains.requests.filter((r) => r.host === "planner.test").every((r) => ["/props", "/tokenize", "/v1/chat/completions"].includes(r.path)),
    "the planner's context and tokenizer come from the planner");
});

test("context, slots and model come from each endpoint's /props, and the model is recorded, not hard-coded", async () => {
  assert.equal(await brainContextTokens(), 16384);
  assert.equal(await brainContextTokens("planner"), 65536);
  assert.equal(await brainContextTokens("critic"), 8192);
  assert.equal(await brainSlots(), 4);
  assert.equal(await brainSlots("planner"), 1);
  assert.equal(await brainModelId("planner"), "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf");
  assert.equal(await brainModelId("chat"), "Qwen3-4B-Instruct-2507-Q4_K_M.gguf");
  assert.equal(await brainModelId("critic"), "vlm.test-listed-model", "no model_path: /v1/models names it");

  brains.requests.length = 0;
  const result = await brainChatResult(ask, { role: "planner", maxTokens: 100 });
  assert.equal(result.model, "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf");
  assert.equal(result.role, "planner");
  assert.equal(result.finishReason, "stop");
  assert.equal(result.truncated, null);
  assert.equal(completions("planner.test")[0].body.model, "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf", "the planner is sent its own id");
  assert.equal((await brainChatResult(ask)).model, "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", "the 4B's id is recorded while it is still sent the old name");
});

test("a call the 4B's context refuses fits the planner's, each measured against its own", async () => {
  /* 80,000 chars = 20,000 tokens + 8 framing; plus 2,000 answer and 64 margin. */
  const long = [{ role: "user", content: "x".repeat(80_000) }];
  await assert.rejects(brainChat(long, { maxTokens: 2_000 }),
    (error) => error instanceof BrainError && error.status === 413 && /the brain has 16384 in all/.test(error.message));
  assert.equal(await brainChat(long, { role: "planner", maxTokens: 2_000 }), "answer from planner.test");
  assert.deepEqual(brainBudgetSnapshot("planner"), { inFlightTokens: 0, waiting: 0 });
});

test("the planner runs one call at a time, as its /props slots say, so none waits silently inside it", async () => {
  brains.peak["planner.test"] = 0;
  const answers = await Promise.all([1, 2, 3].map(() => brainChat(ask, { role: "planner", maxTokens: 100 })));
  assert.deepEqual(answers, ["answer from planner.test", "answer from planner.test", "answer from planner.test"]);
  assert.equal(brains.peak["planner.test"], 1, `-np 1 is one at a time; the planner saw ${brains.peak["planner.test"]} at once`);
});

test("a planner answer cut by its token budget is raised as truncated, never returned, and keeps what it said for the record", async () => {
  brains.script["planner.test"] = { chunks: [
    { choices: [{ delta: { reasoning_content: "The song opens " } }] },
    { choices: [{ delta: { reasoning_content: "without drums." } }] },
    { choices: [{ delta: { content: "{\"notes\": [\"intro" } }] },
    { choices: [{ delta: {}, finish_reason: "length" }] },
  ] };
  await assert.rejects(brainChat(ask, { role: "planner", maxTokens: 40 }), (error) => {
    assert.ok(error instanceof BrainError);
    assert.equal(error.code, "truncated");
    assert.match(error.message, /^The planner brain ran out of its 40-token budget/);
    assert.equal(error.result.truncated, "length");
    assert.equal(error.result.finishReason, "length");
    assert.equal(error.result.reasoning, "The song opens without drums.");
    assert.equal(error.result.text, "{\"notes\": [\"intro", "kept for the record only");
    return true;
  });
});

test("a stream that ends without [DONE] is truncated on the planner and the reader", async () => {
  for (const [role, host] of [["planner", "planner.test"], ["reader", "chat.test"]]) {
    brains.script[host] = { chunks: [{ choices: [{ delta: { content: "{\"a\": 1}" } }] }], done: false };
    await assert.rejects(brainChat(ask, { role, maxTokens: 100 }),
      (error) => error instanceof BrainError && error.code === "truncated" && error.result.truncated === "no-done" && /without \[DONE\]/.test(error.message),
      `${role}: a stream that broke off is not a whole answer, even when what arrived parses`);
  }
});

/*
 * THE CUT THAT REALLY HAPPENS (review, 2026-09-24). A connection dropped
 * mid-answer rarely ends on a line boundary: it leaves half an event, or the
 * read itself fails "terminated". Both must reach the caller as "truncated"
 * with what arrived kept for the record, never as a bare network error.
 */
test("a planner stream cut mid-line, or reset mid-body, is truncated and keeps its record", async () => {
  const chunks = [
    { choices: [{ delta: { reasoning_content: "Two keys, " } }] },
    { choices: [{ delta: { content: "{\"notes\": [\"verse" } }] },
    { choices: [{ delta: { content: " one\", \"chorus" } }] },
  ];
  const whole = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");
  const midLine = whole.length - 12; /* inside the last event's JSON */
  for (const [label, script] of [
    ["cut mid-line", { chunks, done: false, cutAfter: midLine }],
    ["reset mid-body", { chunks, done: false, cutAfter: midLine, reset: true }],
    ["reset on a line boundary", { chunks, done: false, reset: true }],
  ]) {
    brains.script["planner.test"] = script;
    await assert.rejects(brainChatResult(ask, { role: "planner", maxTokens: 200 }), (error) => {
      assert.ok(error instanceof BrainError, label);
      assert.equal(error.code, "truncated", `${label}: ${error.message}`);
      assert.match(error.message, /^The planner brain's answer broke off/, label);
      assert.equal(error.result?.truncated, "no-done", label);
      assert.equal(error.result.reasoning, "Two keys, ", `${label}: the reasoning so far is kept for the record`);
      assert.match(error.result.text, /^\{"notes": \["verse/, `${label}: what arrived is kept for the record only`);
      return true;
    }, label);
  }
  assert.deepEqual(brainBudgetSnapshot("planner"), { inFlightTokens: 0, waiting: 0 }, "a cut call holds nothing");
});

test("the chat role's cut body is still the error it always was, never a partial answer", async (t) => {
  const chunks = [{ choices: [{ delta: { content: "The Advisor says" } }] }, { choices: [{ delta: { content: " more" } }] }];
  const whole = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");
  brains.script["chat.test"] = { chunks, done: false, cutAfter: whole.length - 6 };
  await assert.rejects(brainChat(ask), (error) => error instanceof BrainError && error.code === null && /answer broke off/.test(error.message));
  /*
   * A reset body: the fetch stream's own failure ("terminated") is no longer appended to the answer (P0 #18). The
   * BrainError says the answer broke off, in its own words, and the stream's failure goes to the server log.
   */
  const logged = t.mock.method(console, "error", () => undefined);
  brains.script["chat.test"] = { chunks, done: false, reset: true };
  await assert.rejects(brainChat(ask), (error) => error instanceof BrainError && error.code === null && error.message === "The brain's answer broke off.");
  assert.ok(logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && /terminated/.test(value.message))),
    "the stream's own failure reaches the server log");
});

test("a planner restarted as another model is recorded as that model, against its own context", async () => {
  const before = PROPS["planner.test"];
  try {
    assert.equal((await brainChatResult(ask, { role: "planner", maxTokens: 100 })).model, "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf");
    brains.down.add("planner.test");
    await assert.rejects(brainChat(ask, { role: "planner", maxTokens: 100 }), (error) => error.code === "not-running");
    brains.down.delete("planner.test");
    /* The owner brings :8092 back as the 4B baseline (D12) with a smaller context. */
    PROPS["planner.test"] = { default_generation_settings: { n_ctx: 8192 }, total_slots: 1, model_path: "/m/Qwen3-4B-Instruct-2507-Q4_K_M.gguf" };
    const after = await brainChatResult(ask, { role: "planner", maxTokens: 100 });
    assert.equal(after.model, "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", "the room pass would record the model that answered");
    assert.equal(await brainContextTokens("planner"), 8192);
    await assert.rejects(brainChat([{ role: "user", content: "x".repeat(40_000) }], { role: "planner", maxTokens: 100 }),
      (error) => error.status === 413 && /has 8192 in all/.test(error.message), "admitted against the context it has now");
    /* The same without any call while it was down: a swap between two calls is still seen. */
    PROPS["planner.test"] = before;
    assert.equal((await brainChatResult(ask, { role: "planner", maxTokens: 100 })).model, "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf");
  } finally {
    PROPS["planner.test"] = before;
    brains.down.delete("planner.test");
  }
});

test("a critic whose /props cannot be read is down, not given a guessed context", async () => {
  brains.down.add("vlm.test");
  try {
    await assert.rejects(brainContextTokens("critic"), (error) => error instanceof BrainError && error.code === "not-running");
    await assert.rejects(brainChat(ask, { role: "critic" }), (error) => error instanceof BrainError && error.code === "not-running");
  } finally {
    brains.down.delete("vlm.test");
  }
});

test("the chat role returns its text as it always has and records the truncation instead", async () => {
  brains.script["chat.test"] = { chunks: [{ choices: [{ delta: { content: "The Advisor's reply, cut" } }] }, { choices: [{ delta: {}, finish_reason: "length" }] }] };
  const result = await brainChatResult(ask, { maxTokens: 5 });
  assert.equal(result.text, "The Advisor's reply, cut");
  assert.equal(result.truncated, "length");
  assert.equal(result.finishReason, "length");
  brains.script["chat.test"] = { chunks: [{ choices: [{ delta: { content: "no done" } }] }], done: false };
  assert.equal(await brainChat(ask), "no done");
});

test("reasoning is captured apart from the answer, counted, and heard while it streams", async () => {
  brains.script["planner.test"] = { chunks: [
    { choices: [{ delta: { role: "assistant", content: null } }] },
    { choices: [{ delta: { reasoning_content: "Three worlds, " } }] },
    { choices: [{ delta: { reasoning_content: "not one." } }] },
    { choices: [{ delta: { content: "{\"pitches\": 3}" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ] };
  const heard = [];
  const result = await brainChatResult(ask, { role: "planner", maxTokens: 200, onProgress: (p) => heard.push(p) });
  assert.equal(result.text, "{\"pitches\": 3}", "the answer carries none of the thinking");
  assert.equal(result.reasoning, "Three worlds, not one.");
  assert.equal(result.reasoningTokens, 2, "one streamed piece a token");
  assert.ok(heard.some((p) => p.thinkingPieces > 0 && p.reading === false), "thinking is not reading the prompt");

  brains.script["planner.test"] = { chunks: [
    { choices: [{ delta: { reasoning_content: "brief" } }] },
    { choices: [{ delta: { content: "ok" } }] },
    { choices: [{ delta: {}, finish_reason: "stop" }], usage: { completion_tokens_details: { reasoning_tokens: 41 } } },
  ] };
  assert.equal((await brainChatResult(ask, { role: "planner", maxTokens: 200 })).reasoningTokens, 41, "the server's own count wins");
  assert.equal((await brainChatResult(ask)).reasoning, null, "the 4B writes none");
});

test("enable_thinking reaches the planner, and only the planner", async () => {
  brains.requests.length = 0;
  await brainChat(ask, { role: "planner", maxTokens: 100, thinking: false });
  await brainChat(ask, { role: "planner", maxTokens: 100, thinking: true });
  await brainChat(ask, { role: "planner", maxTokens: 100 });
  await brainChat(ask, { role: "chat", thinking: true });
  await brainChat(ask, { role: "reader", thinking: true });
  await brainChat(ask, { role: "critic", thinking: true });
  assert.deepEqual(completions("planner.test").map((r) => r.body.chat_template_kwargs), [{ enable_thinking: false }, { enable_thinking: true }, undefined],
    "left out, the planner's own template decides");
  assert.ok([...completions("chat.test"), ...completions("vlm.test")].every((r) => !("chat_template_kwargs" in r.body)));
});

test("timeouts scale with the budget off the chat role; the chat role keeps its 120 s", () => {
  assert.equal(brainCallTimeoutMs("chat", 5_000, 8_000), 120_000);
  const planner = brainCallTimeoutMs("planner", 20_000, 16_000);
  assert.ok(planner > 300_000 * 10, `a 16K-token think-and-answer on the 35B needs well past Node's 300 s; got ${planner} ms`);
  assert.ok(brainCallTimeoutMs("planner", 20_000, 32_000) > planner, "a larger budget waits longer");
});

test("a planner that is down fails as not running, and nothing asks the 4B instead", async () => {
  brains.down.add("planner.test");
  brains.requests.length = 0;
  try {
    /* The planner's /props is read again on every call, so a down planner is found there, before any completion. */
    await assert.rejects(brainChat(ask, { role: "planner", maxTokens: 100 }),
      (error) => error instanceof BrainError && error.code === "not-running" && error.status === 503
        && /planner brain \(Qwen3\.6-35B-A3B\) is not running/.test(error.message) && /planner-server\.sh/.test(error.message));
    assert.equal(brains.requests.filter((r) => r.host === "chat.test").length, 0, "no silent fallback to the 4B");
    assert.deepEqual(brainBudgetSnapshot("planner"), { inFlightTokens: 0, waiting: 0 }, "a failed call holds nothing");
    assert.equal(await client.brainHealth(200, "planner"), false);
  } finally {
    brains.down.delete("planner.test");
  }
});
