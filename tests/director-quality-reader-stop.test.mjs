import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/*
 * WHEN THE PICTURE READER IS GONE, THE REVIEW SAYS SO AND STOPS (Four Seasons take 6, 2026-11-22). The VLM
 * (llama-server on :8091) died mid-prompt during a movie review; 25 of 26 passes then failed with "fetch failed" and
 * the review was stored "inconclusive" with no finding. Here a stub reader on a port this process owns answers like
 * llama-server, dies during a request like the take-6 crash, refuses connections once closed, and is started on
 * demand. The review's own client (reviewDirectorQualityEvidence through the VLM gate) talks to it, so the errors
 * are undici's real shapes, not copies of their wording.
 */
const reader = { server: null, port: 0, requests: 0, dieAt: null, slow: null, quietAt: null, bodies: [] };
const ANSWER = JSON.stringify({ model: "stub-reader", choices: [{ finish_reason: "stop", message: { content: '{"requirements":[],"findings":[]}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
const sse = value => `data: ${JSON.stringify(value)}\n\n`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/*
 * `reader.slow = { readMs, everyMs }` answers like llama-server reading a long prompt on the CPU: asked whole, nothing
 * at all until it has read it; streamed, its headers at once and, asked with `return_progress`, a progress chunk every
 * `everyMs` while it reads. `reader.quietAt = n` makes the n-th question stream its headers and then say nothing for
 * `readMs`.
 */
function handler(req, res) {
  const parts = [];
  req.on("data", part => parts.push(part));
  req.on("end", async () => {
    reader.requests++;
    if (reader.dieAt !== null && reader.requests >= reader.dieAt) { req.socket.destroy(); void close(); return; }
    let body = null; try { body = JSON.parse(Buffer.concat(parts).toString()); } catch {}
    if (req.url.startsWith("/v1/")) reader.bodies.push(body);
    const slow = reader.slow;
    if (!slow || !req.url.startsWith("/v1/") || reader.quietAt !== null && reader.quietAt !== reader.bodies.length) { res.writeHead(200, { "content-type": "application/json" }); res.end(ANSWER); return; }
    if (!body?.stream) { await pause(slow.readMs); res.writeHead(200, { "content-type": "application/json" }); res.end(ANSWER); return; }
    res.writeHead(200, { "content-type": "text/event-stream" }); res.flushHeaders();
    if (reader.quietAt === reader.bodies.length || !body.return_progress) await pause(slow.readMs);
    else for (let read = 0; read < slow.readMs; read += slow.everyMs) { res.write(sse({ choices: [], prompt_progress: { total: slow.readMs, processed: read } })); await pause(slow.everyMs); }
    const content = '{"requirements":[],"findings":[]}';
    res.write(sse({ model: "stub-reader", choices: [{ delta: { content: content.slice(0, 10) }, finish_reason: null }] }));
    res.write(sse({ model: "stub-reader", choices: [{ delta: { content: content.slice(10) }, finish_reason: "stop" }] }));
    res.write(sse({ model: "stub-reader", choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
    res.end("data: [DONE]\n\n");
  });
}
/*
 * NODE'S OWN WAITS, SCALED DOWN. Node's fetch gives up at 300 s without the answer's headers, and at 300 s without a
 * body chunk (undici's defaults, which no caller here sets). This swaps the dispatcher Node's fetch uses for one with
 * the same two waits at `ms`. Undici's timers are coarse: asked for 300 ms they fire at about 1 s (measured on the
 * Spark's Node 22: 1,002 ms), so a reader here that must outlast the wait says nothing for 2.5 s, and one that must not
 * hit it sends a chunk every 100 ms.
 */
const NODE_DISPATCHER = Symbol.for("undici.globalDispatcher.1");
async function withNodeWaits(ms, work) {
  await fetch(`http://127.0.0.1:${reader.port}/health`).then(response => response.arrayBuffer()); // Node creates its dispatcher with its first request
  const original = globalThis[NODE_DISPATCHER];
  assert.equal(original?.constructor?.name, "Agent", "Node's fetch dispatches through undici's Agent");
  const scaled = new original.constructor({ headersTimeout: ms, bodyTimeout: ms });
  globalThis[NODE_DISPATCHER] = scaled;
  try { return await work(); } finally { globalThis[NODE_DISPATCHER] = original; await scaled.close(); }
}
function listen(port = reader.port) {
  return new Promise((resolve, reject) => {
    reader.server = http.createServer(handler);
    reader.server.once("error", reject);
    reader.server.listen(port, "127.0.0.1", () => { reader.port = reader.server.address().port; resolve(); });
  });
}
function close() {
  const server = reader.server; reader.server = null;
  if (!server) return Promise.resolve();
  return new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
}
await listen(0);
process.env.COCKPIT_VLM_URL = `http://127.0.0.1:${reader.port}`;
after(() => close());

const { createDirectorQualityReviewEngine, directorQualityReaderUnreachable, directorQualityReaderReady } = await import("@/lib/qa/director-quality-review-server");
const { reviewDirectorQualityEvidence } = await import("@/lib/qa/vlm-critic");

const hash = "a".repeat(64), imageHash = "b".repeat(64);
// Long enough for two requirements passes (3,200 characters each), so a stop at the first is followed by one more of its kind.
const TREATMENT = "The keeper lights the shore. The light reaches the water. ".repeat(60);
function movie(overrides = {}) {
  const shots = [1, 2, 3].map(n => {
    const clip = ref(`reader-take-${n}.mp4`), runId = `reader-run-${n}`;
    const edit = { version: 1, source: { ref: clip, clipRunId: runId, sha256: hash, byteLength: 100, frameCount: 217, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 0, outFrame: 108, holdFrames: 0, outputFps: 24 };
    return { ...mkShot({ id: `reader-shot-${n}`, index: n, label: `Shot ${n}`, keyframe: ref(`reader-opening-${n}.png`) }), clip, clipRunId: runId, clipEdit: edit, motionPrompt: `Shot ${n}: the keeper walks to the gate.` };
  });
  const project = mkProject(shots, { id: `reader-stop-${randomUUID()}`, name: "Reader stop", treatment: TREATMENT, timelineEditMode: { version: 1, fps: 24 } });
  const receipts = new Map(shots.map(shot => [shot.clipRunId, { status: "available", runId: shot.clipRunId, run: { id: shot.clipRunId, projectId: project.id, shotId: shot.id, status: "succeeded" }, evidenceEpoch: "epoch",
    links: { intent: { latestEvent: { payload: { runEvidence: { currentInputs: { bindings: { prompt: shot.motionPrompt } } } } } }, "declared-bindings": { latestEvent: null } }, artifacts: { inputs: [], outputs: [{ identity: { sha256: hash } }] }, history: [] }]));
  const missing = { status: "missing", run: null, evidenceEpoch: null, links: { intent: { latestEvent: null }, "declared-bindings": { latestEvent: null } }, artifacts: { inputs: [], outputs: [] }, history: [] };
  const log = { calls: [], appended: [], sampled: 0, ready: 0 };
  const deps = {
    getProject: async () => structuredClone(project), planning: async () => [], now: () => "2026-11-22T00:00:00.000Z",
    identify: async r => ({ sha256: r.filename.endsWith(".mp4") ? hash : imageHash, byteLength: 100 }),
    receipt: runId => structuredClone(receipts.get(runId) ?? missing),
    sample: async (projectId, shot) => { log.sampled++; return [0, 54, 107].map((index, i) => ({ id: `${shot.shotId}-frame-${index}`, projectId, shotId: shot.shotId, runId: shot.runId, artifactSha256: shot.artifactSha256, sourceFrame: index, sourceSeconds: index / 24, movieSeconds: shot.movieStartSeconds + index / 24, ref: ref(`${shot.shotId}-frame-${index}.png`), sha256: imageHash, byteLength: 100, width: 1920, height: 1088, purpose: i === 0 ? "start" : i === 2 ? "end" : "sample" })); },
    image: async source => ({ id: source.id, bytes: new Uint8Array([1, 2, 3]), width: 1, height: 1 }),
    reserve: async (_owner, action) => action(),
    ready: async () => { log.ready++; return { ok: true }; },
    append: input => { log.appended.push(input); receipts.get(input.runId)?.history.push({ ...input, payload: structuredClone(input.payload) }); return { inserted: true, event: input }; },
    pass: input => { log.calls.push(input.kind); return reviewDirectorQualityEvidence(input); },
    ...overrides,
  };
  const engine = createDirectorQualityReviewEngine(deps);
  return { project, log, engine, review: async () => engine.execute(await engine.prepare(project.id, "movie"), { requestId: `reader-${randomUUID()}` }) };
}

// The plan a healthy reader runs: what "pass X of Y" counts against.
let healthy;
test("with the reader answering, the whole plan runs and the review is not stopped", async () => {
  if (!reader.server) await listen();
  reader.requests = 0; reader.dieAt = null;
  const f = movie();
  healthy = await f.review();
  assert.equal(healthy.stopped, undefined, "a review that ran its plan carries no stop");
  assert.deepEqual(healthy.passes.map(p => p.id), ["requirements-1", "requirements-2", "authored-coverage-1", "shot-1", "shot-2", "shot-3", "cut-1-2", "cut-2-3"]);
  assert.ok(healthy.passes.every(p => p.status === "complete"));
  assert.equal(reader.requests, healthy.passes.length);
  assert.equal(f.log.ready, 1, "the reader is made ready once, before the first pass");
  assert.equal(f.log.appended.length, 3, "a review that ran is the movie's evidence on each selected Run");
});

test("the reader dies during the second pass: the review stops there, says so first, and asks it nothing more", async () => {
  if (!reader.server) await listen();
  reader.requests = 0; reader.dieAt = 2;
  const f = movie(), review = await f.review(), planned = healthy.passes.length;
  assert.equal(f.log.calls.length, 2, "no pass after the one the reader died in");
  assert.equal(review.status, "failed", "not 'inconclusive', which reads as the model's judgement");
  assert.deepEqual({ ...review.stopped }, { reason: "reader-unreachable", atPass: 2, passId: healthy.passes[1].id, plannedPasses: planned, notRun: planned - 2, error: "fetch failed" });
  assert.equal(review.passes.length, 2); assert.equal(review.passes[1].status, "failed"); assert.equal(review.passes[1].error, "fetch failed");
  assert.equal(review.omissions[0], `The picture reader stopped answering at pass 2 of ${planned} (${healthy.passes[1].id}: fetch failed). The remaining ${planned - 2} passes were not run. Nothing was retried. Start the VLM on the System page, then ask for the review again.`);
  assert.equal(review.omissions.some(text => /not shown in any bounded model pass|No automatic repair/.test(text)), false, "the stop is the reason, not a list of every reference it never reached");
  assert.equal(f.log.sampled, 0, "no Shot's frames are extracted for passes that will not run");
  assert.deepEqual(f.log.appended, [], "a stopped review is not written to the Runs' receipts");
});

test("a reader that refuses connections stops the review at its first pass", async () => {
  await close();
  await new Promise(resolve => setTimeout(resolve, 50)); // let the client drop sockets the closed server ended
  const errors = [];
  const f = movie({ pass: async input => { try { return await reviewDirectorQualityEvidence(input); } catch (error) { errors.push(error); throw error; } } });
  const review = await f.review(), planned = healthy.passes.length;
  assert.equal(errors.length, 1); assert.equal(errors[0].cause?.code, "ECONNREFUSED", "a real refused connection");
  assert.equal(review.stopped.reason, "reader-unreachable"); assert.equal(review.stopped.atPass, 1);
  assert.equal(review.stopped.plannedPasses, planned); assert.equal(review.stopped.notRun, planned - 1);
  assert.match(review.omissions[0], new RegExp(`^The picture reader stopped answering at pass 1 of ${planned} \\(requirements-1: fetch failed\\)\\. The remaining ${planned - 1} passes were not run\\.`));
});

test("a reader that is down is started before the first pass, and the review then runs its plan", async () => {
  await close();
  reader.requests = 0; reader.dieAt = null;
  let requestsWhenStarted = null;
  const f = movie({ ready: async () => { requestsWhenStarted = reader.requests; await listen(); return { ok: true }; } });
  const review = await f.review();
  assert.equal(requestsWhenStarted, 0, "started before any pass reached it");
  assert.equal(review.stopped, undefined);
  assert.equal(review.passes.length, healthy.passes.length); assert.ok(review.passes.every(p => p.status === "complete"));
});

test("a reader that cannot be started ends the review before any pass, with the reason", async () => {
  if (!reader.server) await listen();
  reader.requests = 0; reader.dieAt = null;
  const f = movie({ ready: async () => ({ ok: false, error: "only 4.0 GiB of host memory is free and it needs 18.0 GiB" }) });
  const review = await f.review(), planned = healthy.passes.length;
  assert.equal(reader.requests, 0, "nothing was sent to the reader"); assert.deepEqual(f.log.calls, []);
  assert.equal(review.status, "failed"); assert.deepEqual(review.passes, []);
  assert.deepEqual({ ...review.stopped }, { reason: "reader-not-started", atPass: 1, passId: "requirements-1", plannedPasses: planned, notRun: planned, error: "only 4.0 GiB of host memory is free and it needs 18.0 GiB" });
  assert.equal(review.omissions[0], `The picture reader could not be started before pass 1 of ${planned} (only 4.0 GiB of host memory is free and it needs 18.0 GiB). Passes 1 to ${planned} were not run. Nothing was retried. Start the VLM on the System page, then ask for the review again.`);
  assert.deepEqual(f.log.appended, []);
});

test("a reader that answers badly is not a stopped reader: that pass fails and the review goes on", async () => {
  if (!reader.server) await listen();
  reader.requests = 0; reader.dieAt = null;
  let first = true;
  const f = movie({ pass: async input => { if (first) { first = false; throw new Error("Local quality critic refused HTTP 503; no retry was made."); } return reviewDirectorQualityEvidence(input); } });
  const review = await f.review();
  assert.equal(review.stopped, undefined);
  assert.equal(review.passes.length, healthy.passes.length);
  assert.match(review.omissions.join(" "), /refused HTTP 503.*No automatic repair or model reroll was made/);
});

test("a reader slower than Node's own waits still answers every pass: each is streamed, with its progress while it reads", async () => {
  if (!reader.server) await listen();
  reader.requests = 0; reader.dieAt = null; reader.bodies = [];
  reader.slow = { readMs: 1600, everyMs: 100 };
  try {
    const f = movie(), review = await withNodeWaits(300, () => f.review());
    assert.equal(review.stopped, undefined, "take 7's first pass was cut at Node's 300 s wait and the review stopped");
    assert.deepEqual(review.passes.map(p => [p.id, p.status]), healthy.passes.map(p => [p.id, "complete"]), "every pass answered, each reading for longer than Node's wait");
    assert.equal(reader.bodies.length, healthy.passes.length);
    for (const body of reader.bodies) { assert.equal(body.stream, true); assert.equal(body.return_progress, true, "the reader's progress keeps the stream from going quiet"); }
    assert.deepEqual(review.passes[0].tokenUsage, { promptTokens: 10, completionTokens: 5, totalTokens: 15 }, "the usage the stream ends with is kept");
  } finally { reader.slow = null; }
});

test("a reader that goes quiet past Node's wait fails that one pass, and the review goes on", async () => {
  if (!reader.server) await listen();
  reader.requests = 0; reader.dieAt = null; reader.bodies = [];
  reader.slow = { readMs: 2500, everyMs: 100 }; reader.quietAt = 1;
  const errors = [];
  try {
    const f = movie({ pass: async input => { try { return await reviewDirectorQualityEvidence(input); } catch (error) { errors.push(error); throw error; } } });
    const review = await withNodeWaits(300, () => f.review());
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, "terminated"); assert.equal(errors[0].cause?.code, "UND_ERR_BODY_TIMEOUT", "Node's own wait between chunks, not a reader that is gone");
    assert.equal(review.stopped, undefined, "a slow reader is not told to be started");
    assert.equal(review.passes.length, healthy.passes.length);
    assert.equal(review.passes[0].status, "failed"); assert.ok(review.passes.slice(1).every(p => p.status === "complete"));
  } finally { reader.slow = null; reader.quietAt = null; }
});

test("Node's wait for an answer's headers is a slow reader, not a gone one (take 7's first pass)", async () => {
  if (!reader.server) await listen();
  reader.slow = { readMs: 2500, everyMs: 100 };
  try {
    const cut = await withNodeWaits(300, () => fetch(`http://127.0.0.1:${reader.port}/v1/chat/completions`, { method: "POST", body: "{}" }).then(() => null, error => error));
    assert.equal(cut?.message, "fetch failed"); assert.equal(cut.cause?.code, "UND_ERR_HEADERS_TIMEOUT", "the shape take 7's review stored after 310 s");
    assert.equal(directorQualityReaderUnreachable(cut), false);
  } finally { reader.slow = null; }
});

test("the reader-unreachable shapes are undici's real ones; a timeout, an HTTP refusal or a bad answer is not one", async () => {
  await close();
  // A port nothing ever connected to, so no pooled keep-alive socket answers "other side closed" instead of a refusal.
  const spare = http.createServer();
  await new Promise(resolve => spare.listen(0, "127.0.0.1", resolve));
  const sparePort = spare.address().port;
  await new Promise(resolve => spare.close(resolve));
  const refused = await fetch(`http://127.0.0.1:${sparePort}/health`).then(() => null, error => error);
  assert.equal(refused?.message, "fetch failed"); assert.equal(refused.cause?.code, "ECONNREFUSED");
  assert.equal(directorQualityReaderUnreachable(refused), true);
  reader.requests = 0; reader.dieAt = 1; await listen();
  const died = await fetch(`http://127.0.0.1:${reader.port}/v1/chat/completions`, { method: "POST", body: "{}" }).then(() => null, error => error);
  assert.equal(died?.message, "fetch failed"); assert.equal(died.cause?.code, "UND_ERR_SOCKET", "a server dying during the request");
  assert.equal(directorQualityReaderUnreachable(died), true);
  reader.dieAt = null;
  assert.equal(directorQualityReaderUnreachable(Object.assign(new Error("The VLM critic is not running at http://127.0.0.1:8091."), { name: "BrainError", code: "not-running" })), true);
  assert.equal(directorQualityReaderUnreachable(Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })), true);
  const timeout = await fetch("http://127.0.0.1:1/", { signal: AbortSignal.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")) }).then(() => null, error => error);
  assert.equal(directorQualityReaderUnreachable(timeout), false, "a timeout may be a slow reader, not a gone one");
  assert.equal(directorQualityReaderUnreachable(new Error("Local quality critic refused HTTP 503; no retry was made.")), false);
  assert.equal(directorQualityReaderUnreachable(new SyntaxError("Unexpected token } in JSON")), false);
  assert.equal(directorQualityReaderUnreachable(null), false);
});

test("a reader that is up is used as it is; on the Spark one that is down is started through Scene Builder's owner; off it, never", async () => {
  const calls = [];
  const owner = (policy, ensureAnswer, up = false) => ({ policyId: () => policy, available: async () => { calls.push("available"); return up; }, ensure: async reason => { calls.push(`ensure:${reason}`); return ensureAnswer; } });
  const blocked = (code, extra = {}) => ({ ok: false, status: 503, body: { error: "owner words", code, service: { id: "vlm", running: false, port: 8091, ...extra } } });
  assert.deepEqual(await directorQualityReaderReady(owner("dgx-spark", { ok: true, service: { id: "vlm", running: true, port: 8091, preparedBy: "system-service-manager", hostMemory: { ok: true, availableGb: 60, minAvailableGb: 18 } } })), { ok: true });
  assert.deepEqual(calls, ["available", "ensure:Director quality review"], "down, so the owner gates memory and starts it");
  calls.length = 0;
  assert.deepEqual(await directorQualityReaderReady(owner("dgx-spark", blocked("vlm-host-memory-low", { hostMemory: { ok: false, availableGb: 4, minAvailableGb: 18 } }), true)), { ok: true });
  assert.deepEqual(calls, ["available"], "a reader already up is not held to the start's memory gate, which the review never had");
  assert.deepEqual(await directorQualityReaderReady(owner("dgx-spark", blocked("vlm-host-memory-low", { hostMemory: { ok: false, availableGb: 4, minAvailableGb: 18 } }))), { ok: false, error: "only 4.0 GiB of host memory is free and it needs 18.0 GiB" });
  assert.deepEqual(await directorQualityReaderReady(owner("dgx-spark", blocked("vlm-start-failed", { output: "llama-server exited\n  code 1" }))), { ok: false, error: "the System service manager could not start it: llama-server exited code 1" });
  assert.deepEqual(await directorQualityReaderReady(owner("dgx-spark", blocked("vlm-not-installed"))), { ok: false, error: "it is not installed on this machine" });
  assert.deepEqual(await directorQualityReaderReady({ policyId: () => "dgx-spark", available: async () => false, ensure: async () => { throw new Error("service manager exploded"); } }), { ok: false, error: "it could not be started (service manager exploded)" });
  calls.length = 0;
  assert.deepEqual(await directorQualityReaderReady(owner("rtx5090", null, true)), { ok: true });
  assert.deepEqual(await directorQualityReaderReady(owner("rtx5090", null, false)), { ok: false, error: "it is not running, and off the DGX Spark a review does not start it" });
  assert.deepEqual(calls, ["available", "available"], "the 5090's VLM is never started by a review");
});

/* ------------------------------------------------------------ the request that carries it -- */

const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { requestDirectorQualityReview, runNextDirectorQualityReview, readDirectorQualityReview } = await import("@/lib/director/quality-review-server");

async function prepare(projectId, scope) {
  const project = await store.getProjectReadOnly(projectId);
  return { schema: "director-quality-packet-v1", projectId, projectUpdatedAt: project.updatedAt, scope, sourceSha: createHash("sha256").update(JSON.stringify(project)).digest("hex"),
    preparedAt: new Date().toISOString(), sources: [], shots: [], omissions: [] };
}
const stop = { reason: "reader-unreachable", atPass: 2, passId: "requirements-2", plannedPasses: 26, notRun: 24, error: "fetch failed" };
function report(packet, input, stopped) {
  return { schema: "director-quality-review-v1", projectId: packet.projectId, requestId: input.requestId, scope: packet.scope, sourceSha: packet.sourceSha,
    status: stopped ? "failed" : "inconclusive", startedAt: "2026-11-22T00:00:00.000Z", completedAt: "2026-11-22T00:16:00.000Z", requirements: [], findings: [], frames: [], shots: [], sources: [], passes: [],
    limitations: ["Synthetic lifecycle fixture."], omissions: stopped ? ["The picture reader stopped answering at pass 2 of 26 (requirements-2: fetch failed). The remaining 24 passes were not run. Nothing was retried. Start the VLM on the System page, then ask for the review again."] : [],
    artistAcceptance: "not-performed", ...(stopped ? { stopped: stop } : {}) };
}
const savedReports = projectId => cockpitDb().prepare("SELECT COUNT(*) AS n FROM director_ledger WHERE kind = 'project-quality-review' AND project_id = ?").get(projectId).n;

test("a stopped review stays on its request: the artist asking again reviews the movie, and no hook retries it", async () => {
  const project = await store.createProject({ name: `Reader stop lifecycle ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  let executions = 0, readerUp = false;
  const deps = { prepare, wake: async () => {}, execute: async (packet, input) => { executions++; return report(packet, input, !readerUp); } };
  await requestDirectorQualityReview(project.id, { requestId: `export-${randomUUID().replaceAll("-", "")}`, scope: "movie", oncePerSource: true }, deps);
  await runNextDirectorQualityReview(deps);
  const stopped = await readDirectorQualityReview(project.id, { prepare });
  assert.equal(stopped.status, "failed"); assert.deepEqual(stopped.report.stopped, stop); assert.equal(stopped.error, null);
  assert.equal(savedReports(project.id), 0, "not stored as this movie's immutable evidence");
  const [message] = await readDirectorMessages(project.id);
  assert.match(message.text, /^The picture reader stopped answering at pass 2 of 26, so the review stopped there and 24 passes were not run\. It is not a verdict on the movie\.\n\nStart the VLM on System, then ask the Director to review the movie again\./);

  const hook = await requestDirectorQualityReview(project.id, { requestId: `export-${randomUUID().replaceAll("-", "")}`, scope: "movie", oncePerSource: true }, deps);
  assert.equal(hook.status, "failed", "an automatic request for the same movie takes the stopped outcome; nothing retries it");
  assert.equal((await runNextDirectorQualityReview(deps)).worked, false); assert.equal(executions, 1);

  readerUp = true;
  const asked = await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope: "movie", userMessageId: "artist-turn" }, deps);
  assert.equal(asked.status, "queued", "the artist's request is not answered from the stopped review");
  await runNextDirectorQualityReview(deps);
  assert.equal(executions, 2);
  const reviewed = await readDirectorQualityReview(project.id, { prepare });
  assert.equal(reviewed.status, "inconclusive"); assert.equal(reviewed.report.stopped, undefined);
  assert.equal(savedReports(project.id), 1, "the review that ran is the movie's evidence");
});
