import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "planning-live-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
process.env.BRAIN_PLANNER_URL = "http://planner.live-test.invalid";
process.env.BRAIN_URL = "http://chat.live-test.invalid";
await fs.mkdir(dataDir, { recursive: true });
const realFetch = globalThis.fetch;
const encoder = new TextEncoder();
const model = "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf";
let held = null;
let calls = 0;
let holdFirst = false;
/* What each call thinks before it answers: its own words per take, so a row can be traced to the call it came from. */
let reasoningFor = (take) => [`REASONING_TAKE_${take}`];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.pathname === "/props") return Response.json({ model_path: `/models/${model}`, total_slots: 1, default_generation_settings: { n_ctx: 65536 } });
  if (u.pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
  if (u.pathname === "/health") return Response.json({ status: "ok" });
  if (u.pathname !== "/v1/chat/completions") throw new Error(`Unexpected network request: ${u}`);
  const body = JSON.parse(init.body);
  assert.equal(body.stream, true);
  calls += 1;
  const take = calls;
  return new Response(new ReadableStream({
    start(controller) {
      const send = (delta) => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`));
      controller.enqueue(encoder.encode(": keepalive\n\n"));
      for (const thought of reasoningFor(take)) send({ reasoning_content: thought });
      send({ content: '{"take":' });
      const finish = () => {
        send({ content: `${take}}` });
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      };
      if (holdFirst && take === 1) {
        held = { finish, signal: init.signal };
        init.signal.addEventListener("abort", () => controller.error(new DOMException("cancelled", "AbortError")), { once: true });
      } else finish();
    },
  }), { headers: { "Content-Type": "text/event-stream" } });
};

const { brainChat, BrainError, appendThinkingWindow, BRAIN_THINKING_WINDOW_CHARS } = await import("@/lib/brain/client");
const { runPlannerStage } = await import("@/lib/projects/planning/stage-kit");
const { emitTrace, recentTraceReceipts } = await import("@/lib/trace/runtime");
const room = await import("@/lib/brain/room-pass");
const store = await import("@/lib/projects/store");
const traceRoute = await import("@/app/api/trace/route");
const traceEventsRoute = await import("@/app/api/trace/events/route");

after(async () => { globalThis.fetch = realFetch; await fs.rm(sandbox, { recursive: true, force: true }); });
async function waitFor(read) {
  const started = Date.now();
  while (Date.now() - started < 7_500) { const value = read(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 10)); }
  throw new Error("Live observation did not arrive before completion");
}

/*
 * THE REASONING IS SHOWN LIVE NOW (owner, 2026-11-16: "its okay to show if possible the aucal thoughts and processes
 * firing off"). Until then these tests held that live progress carried reasoning counts only. They now hold the new
 * contract: the newest reasoning travels apart from the answer, in a bounded window, and the answer never carries it.
 */
test("the real streamed client exposes provisional answer, actual model and the newest reasoning apart from the answer", async () => {
  calls = 0; holdFirst = false;
  const progress = [];
  const result = await brainChat([{ role: "user", content: "status fixture" }], { role: "planner", maxTokens: 100, onProgress: (value) => progress.push(value) });
  assert.equal(result, '{"take":1}');
  assert.equal(progress.at(-1).model, model);
  assert.equal(progress.at(-1).answerText, result);
  assert.equal(progress.at(-1).thinkingPieces, 1);
  assert.equal(progress.at(-1).thinkingText, "REASONING_TAKE_1");
  assert.equal(progress.at(-1).thinkingChars, "REASONING_TAKE_1".length);
  assert.equal(progress.at(-1).pieces, 2);
  assert.ok(progress.some((value) => value.reading));
  assert.ok(progress.every((value) => !/REASONING/.test(value.answerText ?? "")), "the answer never carries the reasoning");
});

test("the live reasoning window keeps only the newest characters, whole, and counts every one", async () => {
  calls = 0; holdFirst = false;
  const thoughts = Array.from({ length: 7 }, (_, at) => `${String.fromCharCode(97 + at)}`.repeat(900));
  reasoningFor = () => thoughts;
  try {
    const progress = [];
    await brainChat([{ role: "user", content: "window fixture" }], { role: "planner", maxTokens: 100, onProgress: (value) => progress.push(value) });
    const whole = thoughts.join("");
    assert.equal(BRAIN_THINKING_WINDOW_CHARS, 4_000);
    assert.equal(progress.at(-1).thinkingChars, whole.length, "every reasoning character is counted");
    assert.equal(progress.at(-1).thinkingText, whole.slice(-4_000), "the window is the newest 4,000 characters");
    assert.ok(progress.every((value) => (value.thinkingText ?? "").length <= 4_000), "no observation ever carries more than the window");
    assert.ok(progress.every((value) => (value.thinkingText ?? "") === whole.slice(0, value.thinkingChars).slice(-4_000)), "each observation's window ends where its count does");
  } finally { reasoningFor = (take) => [`REASONING_TAKE_${take}`]; }
  assert.equal(appendThinkingWindow("abc", "def", 4), "cdef");
  assert.equal(appendThinkingWindow("", "a\u{1F600}b", 3), "\u{1F600}b", "a whole character survives at the cut");
  assert.equal(appendThinkingWindow("", "a\u{1F600}b", 2), "b", "half a surrogate pair is never the window's first character");
});

test("planning progress persists before Room Pass completion and recovers through scoped trace GET/SSE without a second execution", { timeout: 15_000 }, async () => {
  calls = 0; holdFirst = true; held = null;
  const project = await store.createProject({ name: "Isolated live planning fixture" });
  const jobId = randomUUID();
  const def = {
    stage: "fixture.live", kind: "fixture.live", passVersion: "fixture@1", roomPass: "film-pitches", brain: { thinking: true, maxTokens: 100, temperature: 0 }, maxRetakes: 1,
    inputs: () => ({}), gather: () => ({}), messages: () => [{ role: "user", content: "status fixture" }],
    parse: (value) => ({ ok: true, value }),
    check: (value) => ({ value, findings: value.take === 1 ? [{ code: "FIXTURE", severity: "gate", path: "take", message: "Retake this fixture" }] : [] }),
    leakFields: () => [], summary: (value) => `take ${value.take}`,
  };
  const abort = new AbortController();
  let finished = false;
  const running = runPlannerStage(def, { jobId, stage: def.stage, key: "", projectId: project.id, project, inputs: {}, note: null, readInput: () => null, signal: abort.signal, ensurePlanner: async () => {} }).finally(() => { finished = true; });
  try {
  const first = await waitFor(() => recentTraceReceipts(10, { projectId: project.id, jobId }).find((row) => row.meta.phase === "writing"));
  assert.equal(finished, false);
  assert.equal(first.meta.answerPreview, '{"take":');
  assert.equal(first.meta.model, model);
  assert.equal(first.meta.thinkingPieces, 1);
  assert.equal(first.meta.provisional, true);
  assert.equal(first.meta.page, 0);
  assert.equal(first.meta.pageCount, 1);
  assert.equal(room.readRoomPasses(project.id).length, 0, "the in-flight trace is observable before the buffered Room Pass rows finish");
  assert.equal(first.meta.thinkingPreview, "REASONING_TAKE_1", "the live row carries this call's newest thoughts");
  assert.equal(first.meta.thinkingChars, "REASONING_TAKE_1".length);
  assert.doesNotMatch(first.meta.answerPreview, /REASONING/, "and keeps them apart from the answer");
  for (let i = 0; i < 180; i += 1) emitTrace({ source: "other", kind: "unrelated", projectId: "different-project", jobId: "different-job", message: "unrelated traffic" });
  assert.equal(recentTraceReceipts(10).some((row) => row.jobId === jobId), false);
  assert.equal(recentTraceReceipts(2, { projectId: project.id, jobId })[0].meta.phase, "writing", "scope filtering must precede the recent-history limit");
  const url = `http://studio.test/api/trace?projectId=${project.id}&jobId=${jobId}`;
  const recovered = await (await traceRoute.GET(new Request(url))).json();
  assert.ok(recovered.receipts.length);
  assert.ok(recovered.receipts.every((row) => row.projectId === project.id && row.jobId === jobId));
  const navigation = new AbortController();
  const stream = await traceEventsRoute.GET(new Request(url.replace("/trace?", "/trace/events?"), { signal: navigation.signal }));
  const reader = stream.body.getReader();
  const chunk = await reader.read();
  assert.match(new TextDecoder().decode(chunk.value), /planning.execution/);
  navigation.abort();
  assert.equal(held.signal.aborted, false, "leaving the live view does not cancel the planner");
  assert.equal(calls, 1, "reads and reconnects must never enqueue a new call");
  held.finish();
  const result = await running;
  assert.equal(result.content.take, 2);
  assert.equal(result.metrics.retakes, 1);
  const receipts = recentTraceReceipts(80, { projectId: project.id, jobId });
  assert.ok(receipts.some((row) => row.meta.phase === "retrying" && /Retake this fixture/.test(row.meta.retryReason)));
  assert.ok(receipts.some((row) => row.meta.phase === "validating" && row.meta.findings?.gate === 1));
  assert.equal(receipts[0].meta.phase, "settling", "only the durable job owner can announce committed completion");
  assert.equal(room.readRoomPasses(project.id).length, 2);
  /* The retake's own rows start with no thoughts and never show the refused answer's. */
  const retakeStart = receipts.find((row) => row.meta.attempt === 2 && row.meta.calls === 1);
  assert.ok(retakeStart, "the retake announces its attempt before its call starts");
  assert.equal(retakeStart.meta.thinkingPreview, "", "the thoughts clear the moment the retake starts");
  assert.equal(retakeStart.meta.thinkingChars, 0);
  const secondCall = receipts.filter((row) => row.meta.calls === 2);
  assert.equal(secondCall.find((row) => row.meta.phase === "reading")?.meta.thinkingPreview, "", "the retake's call opens with no thoughts");
  assert.ok(secondCall.some((row) => row.meta.thinkingPreview === "REASONING_TAKE_2"), "then shows its own");
  assert.ok(secondCall.every((row) => !/REASONING_TAKE_1/.test(JSON.stringify(row.meta))), "never the refused answer's");
  assert.doesNotMatch(JSON.stringify(result), /REASONING_TAKE/, "the thoughts are never part of what the pass returns to be stored");
  } finally {
    if (!finished) { abort.abort(); await running.catch(() => {}); }
    holdFirst = false;
    held = null;
  }
});

test("a repair call starts with no thoughts: the refused answer's never show under it", { timeout: 15_000 }, async () => {
  calls = 0; holdFirst = false;
  /* A repair runs with thinking off, so the real planner streams no reasoning for it: nothing new would overwrite the old. */
  reasoningFor = (take) => (take === 1 ? ["REASONING_TAKE_1"] : []);
  try {
    const project = await store.createProject({ name: "Isolated repair thinking fixture" });
    const jobId = randomUUID();
    const def = {
      stage: "fixture.repair", kind: "fixture.repair", passVersion: "fixture@1", roomPass: "film-pitches", brain: { thinking: true, maxTokens: 100, temperature: 0 }, maxRetakes: 0,
      inputs: () => ({}), gather: () => ({}), messages: () => [{ role: "user", content: "repair fixture" }],
      parse: (value) => (value.take === 1 ? { ok: false, error: "The take must be the second one." } : { ok: true, value }),
      check: (value) => ({ value, findings: [] }), leakFields: () => [], summary: (value) => `take ${value.take}`,
    };
    const result = await runPlannerStage(def, { jobId, stage: def.stage, key: "", projectId: project.id, project, inputs: {}, note: null, readInput: () => null, signal: new AbortController().signal, ensurePlanner: async () => {} });
    assert.equal(result.content.take, 2);
    assert.equal(result.metrics.repairs, 1, "the second call was the repair");
    const receipts = recentTraceReceipts(80, { projectId: project.id, jobId });
    assert.ok(receipts.some((row) => row.meta.calls === 1 && row.meta.thinkingPreview === "REASONING_TAKE_1"), "the written answer showed its thoughts");
    const repairRows = receipts.filter((row) => row.meta.calls === 2);
    assert.ok(repairRows.length > 0 && repairRows.every((row) => row.meta.repair === true));
    assert.ok(repairRows.every((row) => row.meta.thinkingPreview === "" && row.meta.thinkingChars === 0), "the repair's rows carry no thoughts, never the refused answer's");
  } finally { reasoningFor = (take) => [`REASONING_TAKE_${take}`]; }
});

test("cancelling the caller aborts the actual held stream and never returns a usable partial answer", { timeout: 15_000 }, async () => {
  calls = 0; holdFirst = true; held = null;
  const abort = new AbortController();
  const pending = brainChat([{ role: "user", content: "cancel fixture" }], { role: "planner", maxTokens: 100, signal: abort.signal, onProgress: () => {} });
  try {
  await waitFor(() => held);
  abort.abort();
  await assert.rejects(pending, (error) => error instanceof BrainError);
  assert.equal(held.signal.aborted, true);
  assert.equal(calls, 1);
  } finally { abort.abort(); await pending.catch(() => {}); holdFirst = false; held = null; }
});
