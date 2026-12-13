/**
 * WHY THE VISION MODEL DID NOT ANSWER, SAID FROM THE CAUSE (2026-11-22).
 *
 * `askVision` (lib/lab/lab-prompt-server.ts) used to call every fetch failure "The vision model is not running". On
 * 2026-11-22 a Word test reading waited in the in-process vision gate (lib/brain/vlm-gate.ts) behind seven other
 * ladders, its own 15-minute limit ran out while it was queued, and it was told to start a model that was up. It now
 * reads the cause chain the way the movie review does (lib/brain/reader-failure.ts, #252).
 *
 * A stub reader on a port this process owns answers like llama-server, stalls, or dies mid-request, and askVision's
 * own client talks to it through the real gate, so every error is undici's real shape, not a copy of its words:
 *  - nothing listening (ECONNREFUSED) is "not running", 503 (break: read a refusal as anything else);
 *  - a limit that runs out while queued in the gate says the model was never asked, and how long it waited, 504
 *    (break: restore the old catch-all, and both waits read "not running");
 *  - a limit that runs out during the request says it did not answer, 504;
 *  - a server that dies mid-request stopped answering, 503, and is not called "not running";
 *  - a stopped request (AbortError) is a wait that ended, and anything else is 502 in the cause's own words.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reader = { server: null, port: 0, mode: "answer", requests: 0 };

function handler(req, res) {
  req.resume();
  req.on("end", () => {
    reader.requests += 1;
    if (reader.mode === "stall") return;
    if (reader.mode === "die") { req.socket.destroy(); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ model: "stub-reader", choices: [{ delta: { content: "woman\nbench\n" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
}
function listen(port) {
  return new Promise((resolve, reject) => {
    reader.server = http.createServer(handler);
    reader.server.once("error", reject);
    reader.server.listen(port, "127.0.0.1", () => { reader.port = reader.server.address().port; resolve(); });
  });
}
function close() {
  const server = reader.server; reader.server = null;
  if (!server) return Promise.resolve();
  return new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
}
/* A port nothing has connected to yet, so the first question is refused, never answered "other side closed" by a pooled socket. */
await listen(0);
await close();
process.env.COCKPIT_VLM_URL = `http://127.0.0.1:${reader.port}`;
after(() => close());

const { askVision, labVisionFailure, LabPromptError } = await import("@/lib/lab/lab-prompt-server");
const { withVlmGate } = await import("@/lib/brain/vlm-gate");
const failure = await import("@/lib/brain/reader-failure");

const INPUT = Object.freeze({ instruction: "List every distinct thing you can see in this picture.", images: [Buffer.from([1, 2, 3])], temperature: 0, maxTokens: 50, seed: 241 });
const refusal = (promise) => promise.then(() => assert.fail("the question was answered"), (error) => error);

test("a vision model with nothing listening is not running (503), read from undici's real refused connection", async () => {
  const error = await refusal(askVision(INPUT));
  assert.ok(error instanceof LabPromptError);
  assert.equal(error.status, 503);
  assert.equal(error.message, `The vision model is not running at http://127.0.0.1:${reader.port} (ECONNREFUSED). Start it with brain/vlm-server.sh.`);
  assert.equal(error.cause?.message, "fetch failed"); assert.equal(error.cause?.cause?.code, "ECONNREFUSED", "a real refused connection");
  assert.deepEqual([failure.readerRefused(error.cause), failure.readerUnreachable(error.cause), failure.readerTimedOut(error.cause)], [true, true, false]);
});

test("a question whose limit runs out while it waits in the vision gate was never asked (504), and the model is not called down", async () => {
  await listen(reader.port);
  reader.mode = "answer"; reader.requests = 0;
  const holder = withVlmGate(() => pause(2200));
  const error = await refusal(askVision(INPUT, { waitMs: 1000 }));
  await holder;
  assert.equal(error.status, 504);
  assert.match(error.message, /^The vision model was not asked: the request ran out of its 1 s limit while it waited [23] s in line behind other vision requests in this app\. It is not known to be down; ask again once those have finished\.$/);
  assert.doesNotMatch(error.message, /not running/);
  assert.equal(error.cause?.name, "TimeoutError", "undici rejects with the signal's own TimeoutError");
  assert.equal(reader.requests, 0, "nothing reached the model");
  /* The gate moves on: the next question is answered. */
  assert.equal((await askVision(INPUT)).text, "woman\nbench\n");
  assert.equal(reader.requests, 1);
});

test("a model that does not answer within the limit is a wait that ran out (504), with how long it waited", async () => {
  if (!reader.server) await listen(reader.port);
  reader.mode = "stall"; reader.requests = 0;
  try {
    const error = await refusal(askVision(INPUT, { waitMs: 1000 }));
    assert.equal(error.status, 504);
    assert.match(error.message, /^The vision model did not answer: the request ran out of its 1 s limit after [12] s\. It is not known to be down\.$/);
    assert.equal(error.cause?.name, "TimeoutError");
    assert.equal(reader.requests, 1, "the model was asked, and said nothing");
  } finally { reader.mode = "answer"; }
});

test("a model that dies during the request stopped answering (503), and is not called not running", async () => {
  await close();
  await listen(reader.port);
  reader.mode = "die"; reader.requests = 0;
  try {
    const error = await refusal(askVision(INPUT));
    assert.equal(error.status, 503);
    assert.equal(error.cause?.message, "fetch failed"); assert.equal(error.cause?.cause?.code, "UND_ERR_SOCKET", "a server dying during the request");
    assert.match(error.message, new RegExp(`^The vision model at http://127\\.0\\.0\\.1:${reader.port} stopped answering during the request \\(UND_ERR_SOCKET\\) after \\d+ s: it may have stopped\\.`));
    assert.doesNotMatch(error.message, /is not running/);
  } finally { reader.mode = "answer"; }
});

test("a stopped request (a real AbortError) is a wait that ended (504); anything else is 502 in the cause's own words", async () => {
  if (!reader.server) await listen(reader.port);
  const stopped = await fetch(`http://127.0.0.1:${reader.port}/v1/chat/completions`, { method: "POST", body: "{}", signal: AbortSignal.abort() }).then(() => null, (error) => error);
  assert.equal(stopped?.name, "AbortError");
  assert.deepEqual([failure.readerAborted(stopped), failure.readerTimedOut(stopped), failure.readerUnreachable(stopped)], [true, false, false]);
  const asked = labVisionFailure(stopped, { askedAt: 0, admittedAt: 0, endedAt: 3_000, limitMs: 900_000 });
  assert.deepEqual([asked.status, asked.message], [504, "The vision model did not answer: the request was stopped after 3 s. It is not known to be down."]);
  const queued = labVisionFailure(stopped, { askedAt: 0, admittedAt: 125_000, endedAt: 905_000, limitMs: 900_000 });
  assert.match(queued.message, /was stopped after 15 min 5 s, 2 min 5 s of it in line behind other vision requests in this app\./);
  /* Node's own wait for an answer's headers is a wait, never "not running" (take 7's movie review, #252). */
  const headers = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) });
  assert.deepEqual([labVisionFailure(headers, { askedAt: 0, admittedAt: 0, endedAt: 301_000, limitMs: 900_000 }).status, failure.readerUnreachable(headers)], [504, false]);
  assert.match(labVisionFailure(headers, { askedAt: 0, admittedAt: 0, endedAt: 301_000, limitMs: 900_000 }).message, /ran out of Node's own wait for the answer \(UND_ERR_HEADERS_TIMEOUT\) after 5 min 1 s\./);
  const other = labVisionFailure(new SyntaxError("Unexpected token < in JSON"), { askedAt: 0, admittedAt: 0, endedAt: 10, limitMs: 900_000 });
  assert.deepEqual([other.status, other.message], [502, "The vision model could not be asked: Unexpected token < in JSON."]);
});
