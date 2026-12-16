import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { register } from "node:module";
import * as store from "@/lib/projects/store";
import { readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const realExport = await import("@/lib/projects/export-server");
let exportHold = null;
mock.module("@/lib/projects/export-server", { namedExports: { ...realExport, exportProject: async (...args) => {
  const hold = exportHold;
  if (hold) {
    hold.calls.push({ observeOnly: args[2]?.observeOnly === true });
    if (!args[2]?.observeOnly) { hold.started.resolve(); await hold.release.promise; }
  }
  return realExport.exportProject(...args);
} } });
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const execFileP = promisify(execFile);
const request = body => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

async function fixture() {
  const project = await store.createProject({ name: `Conversation cut ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 36 });
  const first = { filename: `${randomUUID()}.mp4`, subfolder: "director-cut-route-fixture", type: "output" };
  await fs.mkdir(path.dirname(refToPath(first)), { recursive: true });
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=24", "-frames:v", "217", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", refToPath(first)], { timeout: 30000 });
  for (let index = 1; index <= 4; index++) {
    const shot = await store.addShot(project.id, { label: `Connected take ${index}`, durationSeconds: 9, prompt: `Exact opening ${index}.` });
    const clip = index === 1 ? first : { ...first, filename: `${randomUUID()}.mp4` };
    if (index !== 1) await fs.copyFile(refToPath(first), refToPath(clip));
    await store.updateShot(project.id, shot.id, { clip, clipRunId: randomUUID(), status: "completed" });
  }
  return { project: await store.getProjectReadOnly(project.id), context: { params: Promise.resolve({ projectId: project.id }) } };
}

test("actual ordinary Show me the current cut returns the shared authoritative preview without model advice, source changes or export", async context => {
  let inferenceOrGeneration = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) inferenceOrGeneration++;
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("The isolated read-only cut request cannot call an external service");
  });
  const f = await fixture(), before = await store.getProjectReadOnly(f.project.id);
  const input = { text: "As the simulated filmmaker, Show me the current cut.", shotId: f.project.shots[2].id, requestId: randomUUID() };
  const response = await POST(request(input), f.context), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const shown = body.assistantMessage?.conversation?.cutReview;
  assert.ok(shown, "the current cut request must reach the existing timeline preview instead of a 4096-token advice pack");
  assert.equal(shown.projectId, f.project.id);
  assert.equal(shown.messageId, body.assistantMessage.id);
  assert.match(shown.sourceSha256, /^[a-f0-9]{64}$/);
  assert.equal(body.userMessage.conversation.source, "agent", "simulated filmmaking is not the owner's personal verdict");
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), before, "showing a cut does not enable edits, trim, export or accept takes");
  const refreshed = await (await GET(new Request("http://sandbox/director"), f.context)).json();
  assert.deepEqual(refreshed.messages.find(row => row.id === body.assistantMessage.id).conversation.cutReview, shown);
  const replay = await (await POST(request(input), f.context)).json();
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.assistantMessage.conversation.cutReview, shown);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), before);
  assert.equal(inferenceOrGeneration, 0);
});

test("conversational Use and first-4.5-second trim require the exact displayed cut, preserve all takes and refuse stale source changes", async context => {
  let inferenceOrGeneration = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) inferenceOrGeneration++;
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("No external model or generation is allowed in this cut fixture");
  });
  const f = await fixture();
  async function post(value) { const response = await POST(request(value), f.context); return { response, body: await response.json() }; }
  async function show() {
    const result = await post({ text: "As the simulated filmmaker, Show me the current cut.", requestId: randomUUID() });
    assert.equal(result.response.status, 200, JSON.stringify(result.body));
    const review = result.body.assistantMessage.conversation.cutReview;
    return { review, binding: { messageId: review.messageId, sourceSha256: review.sourceSha256 } };
  }
  const initial = await show(), before = await store.getProjectReadOnly(f.project.id);
  for (const cutReview of [undefined, { ...initial.binding, sourceSha256: "f".repeat(64) }]) {
    const refused = await post({ text: "As the simulated filmmaker, Use this exact cut.", requestId: randomUUID(), ...(cutReview ? { cutReview } : {}) });
    assert.ok(refused.response.status >= 400, "missing or mismatched displayed source is an explicit refusal, not model advice");
    assert.match(refused.body.error ?? refused.body.assistantMessage?.text ?? "", /review|displayed|source|exact|cut/i);
    assert.deepEqual(await store.getProjectReadOnly(f.project.id), before);
  }
  const useInput = { text: "As the simulated filmmaker, Use this exact cut.", requestId: randomUUID(), cutReview: initial.binding };
  const used = await post(useInput);
  assert.equal(used.response.status, 200, JSON.stringify(used.body));
  assert.equal(used.body.userMessage.conversation.source, "agent");
  const enabled = await store.getProjectReadOnly(f.project.id);
  assert.deepEqual(enabled.timelineEditMode, { version: 1, fps: 24 });
  assert.deepEqual(enabled.shots.map(row => [row.clip, row.clipRunId, row.prompt, row.seed, row.approved]), before.shots.map(row => [row.clip, row.clipRunId, row.prompt, row.seed, row.approved]));
  assert.equal((await post(useInput)).body.replayed, true);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), enabled);
  const current = await show();
  const trimInput = { text: "As the simulated filmmaker, Keep only the first 4.5 seconds of Shot 1 at 1x.", requestId: randomUUID(), cutReview: current.binding };
  const trimmed = await post(trimInput);
  assert.equal(trimmed.response.status, 200, JSON.stringify(trimmed.body));
  const edited = await store.getProjectReadOnly(f.project.id), edit = edited.shots[0].clipEdit;
  assert.equal(edit.inFrame, 0); assert.equal(edit.outFrame, 108); assert.equal(edit.holdFrames, 0); assert.equal(edit.outputFps, 24);
  assert.equal(edit.source.frameCount, 217, "the complete original nine-second take remains the immutable source");
  assert.deepEqual(edited.shots.map(row => [row.clip, row.clipRunId, row.prompt, row.seed, row.approved]), before.shots.map(row => [row.clip, row.clipRunId, row.prompt, row.seed, row.approved]));
  assert.equal((await post(trimInput)).body.replayed, true);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), edited);
  const finalReview = await show();
  await store.updateShot(f.project.id, edited.shots[1].id, { clipRunId: randomUUID() });
  const drifted = await store.getProjectReadOnly(f.project.id);
  const stale = await post({ text: "As the simulated filmmaker, Export this exact cut.", requestId: randomUUID(), cutReview: finalReview.binding });
  assert.ok(stale.response.status >= 400, "a different selected Run cannot inherit the reviewed cut's export permission");
  assert.match(stale.body.error ?? stale.body.assistantMessage?.text ?? "", /changed|source|stale|selected|review/i);
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), drifted);
  assert.equal(inferenceOrGeneration, 0);
});

test("one explicit conversational provisional export is playable, honestly attributed and replayed without another encode or acceptance", async context => {
  let inferenceOrGeneration = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) inferenceOrGeneration++;
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("No external model or generation is allowed in this cut fixture");
  });
  const f = await fixture();
  async function post(value) { const response = await POST(request(value), f.context); return { response, body: await response.json() }; }
  async function show() {
    const result = await post({ text: "As the simulated filmmaker, Show me the current cut.", requestId: randomUUID() });
    assert.equal(result.response.status, 200, JSON.stringify(result.body));
    const review = result.body.assistantMessage.conversation.cutReview;
    return { messageId: review.messageId, sourceSha256: review.sourceSha256 };
  }
  const use = await post({ text: "As the simulated filmmaker, Use this exact cut.", requestId: randomUUID(), cutReview: await show() });
  assert.equal(use.response.status, 200, JSON.stringify(use.body));
  const before = await store.getProjectReadOnly(f.project.id);
  const input = { text: "As the simulated filmmaker, Export this exact cut.", requestId: randomUUID(), cutReview: await show() };
  const result = await post(input);
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  const exported = result.body.assistantMessage?.conversation?.cutExport;
  assert.ok(exported, "a successful export must return its actual source-bound playable output");
  assert.equal(exported.actor, "agent"); assert.equal(exported.projectId, f.project.id); assert.equal(exported.clipCount, 4);
  assert.ok((await fs.stat(refToPath(exported.ref))).size > 0);
  const metadata = await fs.stat(refToPath(exported.ref), { bigint: true });
  const after = await store.getProjectReadOnly(f.project.id);
  assert.equal(after.finalCutApproved, false, "export cannot fabricate the owner's artistic or release acceptance");
  assert.deepEqual(after.shots.map(row => [row.clip, row.clipRunId, row.clipEdit, row.approved]), before.shots.map(row => [row.clip, row.clipRunId, row.clipEdit, row.approved]));
  const replay = await post(input);
  assert.equal(replay.body.replayed, true); assert.deepEqual(replay.body.assistantMessage.conversation.cutExport, exported);
  assert.equal((await fs.stat(refToPath(exported.ref), { bigint: true })).mtimeNs, metadata.mtimeNs, "acknowledged request replay cannot encode or overwrite the movie again");
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), after);
  const refreshed = await (await GET(new Request("http://sandbox/director"), f.context)).json();
  assert.deepEqual(refreshed.messages.find(row => row.id === result.body.assistantMessage.id).conversation.cutExport, exported);
  assert.equal(inferenceOrGeneration, 0);
});

/* The timeout is a hang guard, not a speed claim: the real export takes about 6 s on the Spark and took 31.9 s on
 * GitHub's shared 4-core runner while two other test files ran beside it (official main, 2026-12-14). */
test("a reconnect during one pending export cannot publish a failure over its eventual successful movie", { timeout: 120000 }, async context => {
  context.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("A pending export reconnect cannot invoke an external model or GPU service");
  });
  const f = await fixture();
  async function post(value) { const response = await POST(request(value), f.context); return { response, body: await response.json() }; }
  async function show() {
    const result = await post({ text: "As the simulated filmmaker, Show me the current cut.", requestId: randomUUID() });
    assert.equal(result.response.status, 200, JSON.stringify(result.body));
    const review = result.body.assistantMessage.conversation.cutReview;
    return { messageId: review.messageId, sourceSha256: review.sourceSha256 };
  }
  const enabled = await post({ text: "As the simulated filmmaker, Use this exact cut.", requestId: randomUUID(), cutReview: await show() });
  assert.equal(enabled.response.status, 200, JSON.stringify(enabled.body));
  const input = { text: "As the simulated filmmaker, Export this exact cut.", requestId: randomUUID(), cutReview: await show() };
  const before = await (await GET(new Request("http://sandbox/director"), f.context)).json();
  const hold = { started: deferred(), release: deferred(), calls: [] };
  exportHold = hold;
  let original;
  context.after(async () => { hold.release.resolve(); await Promise.allSettled(original ? [original] : []); exportHold = null; });
  original = post(input);
  await hold.started.promise;
  assert.equal(readDirectorMotionDraftRequest(f.project.id, input.requestId).state, "pending");
  const reconnect = await post(input);
  assert.equal(reconnect.response.status, 409, JSON.stringify(reconnect.body));
  assert.equal(reconnect.body.pending, true, "read-only recovery refusal remains transient while the original export is running");
  assert.equal(reconnect.body.assistantMessage, undefined, "a reconnect cannot create the canonical request's terminal assistant failure");
  assert.equal(readDirectorMotionDraftRequest(f.project.id, input.requestId).state, "pending", "the active export keeps ownership of its eventual response");
  const during = await (await GET(new Request("http://sandbox/director"), f.context)).json();
  assert.equal(during.messages.filter(row => row.role === "assistant").length, before.messages.filter(row => row.role === "assistant").length);
  assert.equal(during.messages.filter(row => row.role === "user" && row.text === input.text).length, 1);
  hold.release.resolve();
  const completed = await original;
  assert.equal(completed.response.status, 200, JSON.stringify(completed.body));
  const exported = completed.body.assistantMessage?.conversation?.cutExport;
  assert.ok(exported, "the original success survives the overlapping reconnect");
  assert.equal(exported.actor, "agent");
  const refreshed = await (await GET(new Request("http://sandbox/director"), f.context)).json();
  assert.deepEqual(refreshed.messages.find(row => row.id === completed.body.assistantMessage.id).conversation.cutExport, exported);
  assert.equal(refreshed.messages.filter(row => row.conversation?.cutExport).length, 1);
  const replay = await post(input);
  assert.equal(replay.body.replayed, true);
  assert.deepEqual(replay.body.assistantMessage.conversation.cutExport, exported);
  assert.equal(hold.calls.filter(row => !row.observeOnly).length, 1, "only the original request can start the encoding operation");
  assert.equal(hold.calls.filter(row => row.observeOnly).length, 1, "the overlapping reconnect only observes the already-reserved export");
  assert.equal(readDirectorMotionDraftRequest(f.project.id, input.requestId).state, "complete");
});
