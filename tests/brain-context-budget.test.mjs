/**
 * THE BRAIN'S CONTEXT IS ONE SHARED CACHE (2026-09-03). llama-server runs its
 * four slots on one unified KV cache, so the SUM of every in-flight call's
 * prompt and answer must fit. Held here against a fake brain: the context is
 * read from /props (and asked again after a failed read), the prompt is
 * counted by /tokenize, calls past the budget WAIT rather than fail, a call
 * that could never fit fails with both numbers, and a stream releases its
 * reservation when it ends.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://brain.test";
const CONTEXT = 1000;
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const brain = { propsFailuresLeft: 1, propsAsked: 0, inFlight: 0, peak: 0, completions: 0 };
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith("/props")) {
    brain.propsAsked += 1;
    if (brain.propsFailuresLeft > 0) { brain.propsFailuresLeft -= 1; return new Response("down", { status: 503 }); }
    return json({ default_generation_settings: { n_ctx: CONTEXT }, total_slots: 4 });
  }
  if (u.endsWith("/tokenize")) {
    const { content } = JSON.parse(init.body);
    return json({ tokens: new Array(Math.ceil(content.length / 4)).fill(1) });
  }
  if (u.endsWith("/v1/chat/completions")) {
    const body = JSON.parse(init.body);
    brain.inFlight += 1; brain.peak = Math.max(brain.peak, brain.inFlight); brain.completions += 1;
    await sleep(40);
    brain.inFlight -= 1;
    if (body.stream) {
      /* brainChat streams too (2026-09-15), so the stream carries an answer. */
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode("data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n")); controller.close(); },
      }), { status: 200 });
    }
    return json({ choices: [{ message: { content: "ok" } }] });
  }
  throw new Error(`unexpected fetch ${u}`);
};

const client = await import("@/lib/brain/client");
const { brainChat, brainChatStream, brainContextTokens, brainPromptTokens, brainBudgetSnapshot, BrainError,
  BRAIN_CONTEXT_FALLBACK_TOKENS, BRAIN_RESERVE_MARGIN_TOKENS, BRAIN_TEMPLATE_TOKENS_PER_MESSAGE } = client;

const prompt = (chars) => [{ role: "user", content: "x".repeat(chars) }];

test("the context comes from /props; a failed read falls back and is asked again", async () => {
  assert.equal(await brainContextTokens(), BRAIN_CONTEXT_FALLBACK_TOKENS, "the first read fails and the fallback stands in");
  assert.equal(await brainContextTokens(), CONTEXT, "the next call asks the brain again");
  assert.equal(await brainContextTokens(), CONTEXT);
  assert.equal(brain.propsAsked, 2, "a good answer is cached for the process");
});

test("the prompt is counted by the brain's own tokenizer plus the template framing", async () => {
  assert.equal(await brainPromptTokens(prompt(800)), 200 + BRAIN_TEMPLATE_TOKENS_PER_MESSAGE);
  assert.equal(await brainPromptTokens([...prompt(400), ...prompt(400)]), Math.ceil(801 / 4) + 2 * BRAIN_TEMPLATE_TOKENS_PER_MESSAGE);
});

test("calls past the shared budget WAIT: four calls that fit two at a time run two at a time and all answer", async () => {
  /* 800 chars = 200 tokens + 8 framing; 200 answer; 64 margin = 472 each. Two fit in 1000, three do not. */
  brain.peak = 0; brain.completions = 0;
  const answers = await Promise.all(Array.from({ length: 4 }, () => brainChat(prompt(800), { maxTokens: 200 })));
  assert.deepEqual(answers, ["ok", "ok", "ok", "ok"]);
  assert.equal(brain.completions, 4, "nothing was refused");
  assert.equal(brain.peak, 2, `at most two calls of 472 tokens share a 1000-token context; the brain saw ${brain.peak} at once`);
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 }, "every reservation released");
});

test("a call that could never fit fails loud with both numbers, and holds nothing", async () => {
  await assert.rejects(
    brainChat(prompt(4000), { maxTokens: 100 }),
    (error) => error instanceof BrainError && error.status === 413
      && error.message.includes(`${1000 + BRAIN_TEMPLATE_TOKENS_PER_MESSAGE + 100 + BRAIN_RESERVE_MARGIN_TOKENS} tokens`)
      && error.message.includes(`has ${CONTEXT} in all`),
  );
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

test("a failed completion releases its reservation", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).endsWith("/v1/chat/completions") ? new Response("boom", { status: 500 }) : realFetch(url, init));
  try {
    await assert.rejects(brainChat(prompt(800), { maxTokens: 200 }), (error) => error instanceof BrainError && error.status === 502);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

test("a stream holds its reservation until it ends", async () => {
  const res = await brainChatStream(prompt(800), { maxTokens: 200 });
  assert.equal(brainBudgetSnapshot().inFlightTokens, 472, "held while the body streams");
  const text = await res.text();
  assert.match(text, /^data: /);
  await sleep(0);
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 }, "released when the body ended");
});

test("timing reports the existing tokenizer, budget wait and headers without moving admission", async (context) => {
  let clock = 0;
  context.mock.method(performance, "now", () => clock);
  const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
  const tokenized = deferred();
  const headers = deferred();
  let tokenizationStarted = false;
  let completionStarted = false;
  let capacityWaits = 0;
  const heard = [];
  const until = async (predicate) => {
    for (let i = 0; i < 100 && !predicate(); i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(predicate(), "the existing asynchronous boundary was reached");
  };
  const realFetch = globalThis.fetch;
  context.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/tokenize")) {
      tokenizationStarted = true;
      await tokenized.promise;
    }
    if (String(url).endsWith("/v1/chat/completions")) {
      completionStarted = true;
      await headers.promise;
    }
    return realFetch(url, init);
  });
  const releaseHeld = await client.reserveBrainTokens(800, CONTEXT, "timing fixture");
  const pending = brainChat(prompt(800), { maxTokens: 200, onTiming: (timing) => heard.push(timing), onCapacityWait: () => { capacityWaits += 1; } });
  try {
    await until(() => tokenizationStarted);
    assert.equal(completionStarted, false, "tokenization still precedes admission");
    assert.equal(capacityWaits, 0, "context preparation is not model-capacity waiting");
    clock = 11;
    tokenized.resolve();
    await until(() => brainBudgetSnapshot().waiting === 1);
    assert.equal(completionStarted, false, "an observer does not bypass the occupied token budget");
    assert.equal(capacityWaits, 1, "the existing reservation owner reports an actual wait");
    clock = 29;
    releaseHeld();
    await until(() => completionStarted);
    clock = 42;
    headers.resolve();
    assert.equal(await pending, "ok");
    assert.deepEqual(Object.assign({}, ...heard), {
      metadataReadMs: 0,
      tokenizeMs: 11,
      budgetWaitMs: 18,
      completionHeadersMs: 13,
    });
    assert.equal(heard.length, 4, "one observation per completed phase");
    assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
  } finally {
    releaseHeld();
    tokenized.resolve();
    headers.resolve();
    await pending.catch(() => {});
  }
});

test("throwing timing observers cannot change chat, streamed answers, errors or reservation cleanup", async (context) => {
  const throwing = () => { throw new Error("broken timing observer"); };
  assert.equal(await brainChat(prompt(800), { maxTokens: 200, onTiming: throwing }), "ok");
  const response = await brainChatStream(prompt(800), { maxTokens: 200, onTiming: throwing });
  assert.match(await response.text(), /\"content\":\"ok\"/);
  await sleep(0);
  const realFetch = globalThis.fetch;
  context.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/v1/chat/completions")) throw new Error("offline");
    return realFetch(url, init);
  });
  await assert.rejects(brainChat(prompt(800), { maxTokens: 200, onTiming: throwing }),
    (error) => error instanceof BrainError && error.status === 503 && error.code === "not-running");
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});


test("a waiting reservation ends at once when its caller's signal aborts, holding nothing and leaving no waiter (step 3 review)", async () => {
  /* The wait used to ignore the signal: a stopped Director turn or a cancelled planning job stayed queued until the
   * calls ahead of it released the slot. Bounded here by a timer so a regression fails rather than hangs. */
  const releaseHeld = await client.reserveBrainTokens(CONTEXT, CONTEXT, "held fixture");
  const stopper = new AbortController();
  let waits = 0;
  const waiting = client.reserveBrainTokens(10, CONTEXT, "waiting fixture", undefined, null, undefined, () => { waits += 1; }, stopper.signal);
  waiting.catch(() => {});
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(waits, 1);
    assert.equal(brainBudgetSnapshot().waiting, 1);
    stopper.abort();
    const ended = await Promise.race([
      waiting.then(() => "admitted", error => error),
      sleep(1_000).then(() => "still waiting"),
    ]);
    assert.ok(ended instanceof BrainError && ended.status === 499 && ended.message === "The call was cancelled.",
      `the wait ended with the fetch path's own cancellation (${ended?.message ?? ended})`);
    assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: CONTEXT, waiting: 0 }, "the holder keeps its reservation; the waiter is gone");
  } finally {
    releaseHeld();
  }
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
  /* An already-aborted signal on a full budget never waits; on a free one the call is admitted exactly as before. */
  const fullAgain = await client.reserveBrainTokens(CONTEXT, CONTEXT, "held fixture");
  await assert.rejects(client.reserveBrainTokens(10, CONTEXT, "late fixture", undefined, null, undefined, () => { waits += 1; }, AbortSignal.abort()),
    (error) => error instanceof BrainError && error.status === 499);
  assert.equal(waits, 1, "an aborted caller is not reported as waiting");
  fullAgain();
  (await client.reserveBrainTokens(10, CONTEXT, "free fixture", undefined, null, undefined, undefined, AbortSignal.abort()))();
  assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
});

test("capacity observations cannot invent a wait or alter reservation cleanup", async () => {
  let waits = 0;
  const releaseFree = await client.reserveBrainTokens(10, CONTEXT, "free fixture", undefined, null, undefined, () => { waits += 1; });
  assert.equal(waits, 0);
  releaseFree();
  const releaseHeld = await client.reserveBrainTokens(CONTEXT, CONTEXT, "held fixture");
  let released = false;
  const pending = client.reserveBrainTokens(10, CONTEXT, "waiting fixture", undefined, null, undefined, () => {
    waits += 1;
    throw new Error("broken status observer");
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(waits, 1);
    assert.equal(brainBudgetSnapshot().waiting, 1, "an observer cannot bypass admission");
    releaseHeld(); released = true;
    (await pending)();
    assert.deepEqual(brainBudgetSnapshot(), { inFlightTokens: 0, waiting: 0 });
  } finally {
    if (!released) releaseHeld();
    (await pending)();
  }
});
