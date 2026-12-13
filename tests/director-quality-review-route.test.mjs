import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import * as store from "@/lib/projects/store";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
let requests = [];
let current = null;
mock.module("@/lib/director/quality-review-server", { namedExports: {
  hasPendingDirectorQualityReview: () => false,
  queueDirectorQualityReviewAfterExport: async () => { throw new Error("The chat routing fixture must not invoke master-export QA"); },
  runNextDirectorQualityReview: async () => { throw new Error("The chat routing fixture must not execute a QA worker"); },
  requestDirectorQualityReview: async (projectId, input) => {
    requests.push({ projectId, ...input });
    current = { schema: "director-quality-reading-v1", requestId: input.requestId, projectId, sourceSha: "a".repeat(64), scope: input.scope,
      status: "queued", phase: "Waiting for the governed evidence review", requestedAt: "2026-10-22T12:00:00.000Z", completedAt: null, report: null, error: null, stale: false };
    return current;
  },
  readDirectorQualityReview: async projectId => current?.projectId === projectId ? current : null,
  qualityReviewText: reading => `Quality review ${reading.status}. No images, clips, creative changes or artist approvals were made.`,
  qualityReviewCoverageNote: reading => `Quality review ${reading.status}. No images, clips, creative changes or artist approvals were made.`,
} });
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const request = body => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("ordinary entire-movie quality review uses the governed owner and same project conversation across refresh/replay without creative mutation", async context => {
  requests = []; current = null;
  let modelOrGenerationCalls = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (/\/v1\/chat\/completions|\/prompt(?:$|\?)/.test(String(url))) modelOrGenerationCalls++;
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error("This routing fixture cannot call a model or render engine");
  });
  const project = await store.createProject({ name: `Quality conversation ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 36 });
  const shot = await store.addShot(project.id, { label: "Preserved production take", durationSeconds: 9, prompt: "The approved opening instruction remains exact." });
  await store.updateShot(project.id, shot.id, { motionPrompt: "The woman approaches the doorway.", clip: { filename: "preserved-clip.mp4", subfolder: "isolated-quality-fixture", type: "output" }, clipRunId: randomUUID(), status: "completed" });
  const before = await store.getProjectReadOnly(project.id), ctx = { params: Promise.resolve({ projectId: project.id }) };
  const input = { text: "As the simulated filmmaker, Review my entire movie. What looks wrong, what doesn't match the original vision, and how would you fix it?", requestId: randomUUID() };
  const response = await POST(request(input), ctx), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(requests.length, 1, "ordinary review must reach the shared review owner instead of advisory chat");
  assert.equal(requests[0].projectId, project.id); assert.equal(requests[0].scope, "movie"); assert.equal(requests[0].requestId, input.requestId);
  assert.equal(requests[0].userMessageId, body.userMessage.id, "the audit remains linked to the actual persisted filmmaker turn");
  assert.equal(body.userMessage.conversation.source, "agent");
  assert.deepEqual(body.assistantMessage.conversation.qualityReview, current);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before, "QA cannot save creative edits, change media or accept the movie");
  const refreshed = await (await GET(new Request("http://sandbox/director"), ctx)).json();
  assert.deepEqual(refreshed.state.qualityReview, current);
  assert.deepEqual(refreshed.messages.find(row => row.id === body.assistantMessage.id).conversation.qualityReview, current);
  const { directorOverview } = await import("@/lib/director/service");
  const operations = await directorOverview(project.id);
  assert.deepEqual(operations.qualityReview, current, "Glass Box and conversation read the same authoritative report projection");
  const replay = await (await POST(request(input), ctx)).json();
  assert.equal(replay.replayed, true); assert.equal(requests.length, 1, "request replay cannot enqueue another model review");
  assert.deepEqual(replay.assistantMessage, body.assistantMessage);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before); assert.equal(modelOrGenerationCalls, 0);
});

test("ordinary before-generation coverage review reaches the same read owner without a movie, save or media authorization", async context => {
  requests = []; current = null;
  context.mock.method(globalThis, "fetch", async () => { throw new Error("No external calls are needed by the routing fixture"); });
  const project = await store.createProject({ name: `Coverage conversation ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  const before = await store.getProjectReadOnly(project.id), ctx = { params: Promise.resolve({ projectId: project.id }) };
  const response = await POST(request({ text: "As the simulated filmmaker, Review before generating.", requestId: randomUUID() }), ctx), body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body)); assert.equal(requests.length, 1); assert.equal(requests[0].scope, "coverage");
  assert.equal(body.assistantMessage.conversation.qualityReview.scope, "coverage");
  assert.deepEqual(await store.getProjectReadOnly(project.id), before);
});

test("quality review is a read-only request and a forged closed command cannot smuggle creative consent", async context => {
  requests = []; current = null;
  context.mock.method(globalThis, "fetch", async () => { throw new Error("No inference or generation in a refused review request"); });
  const project = await store.createProject({ name: `Refused quality ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  const ctx = { params: Promise.resolve({ projectId: project.id }) }, before = await store.getProjectReadOnly(project.id);
  const response = await POST(request({ text: "Do not review my movie yet.", requestId: randomUUID(), command: { kind: "review-project-quality", scope: "movie" } }), ctx);
  const body = await response.json();
  assert.ok(response.status >= 400, JSON.stringify(body)); assert.equal(requests.length, 0);
  assert.deepEqual(await store.getProjectReadOnly(project.id), before);
});

test("natural quality requests distinguish whole footage, before-generation coverage and discussion without granting correction authority", async () => {
  const { typedDirectorQualityReviewCommand: parse } = await import("@/lib/director/quality-review-intent");
  for (const text of ["Review my entire movie. What looks wrong, what doesn't match the original vision, and how would you fix it?", "Can you review the finished film?", "As the simulated filmmaker, Please inspect my footage."]) {
    assert.deepEqual(parse(text), { kind: "review-project-quality", scope: "movie" }, text);
  }
  for (const text of ["Review the story coverage before we animate.", "As the simulated filmmaker, Review before generating.", "Please review my storyboard."]) {
    assert.deepEqual(parse(text), { kind: "review-project-quality", scope: "coverage" }, text);
  }
  for (const text of ["Do not review my movie yet.", "I don't want you to review my movie.", "How do I review a movie?", "Should I review my entire film?", "The previous movie review was wrong.", "Review my film and regenerate all clips.", "Review my movie; export it afterward."]) {
    assert.equal(parse(text), null, text);
  }
});

test("follow-up retrieval retains actor-qualified limitations and exact requirement/frame citations while disclosing unread quality evidence", async () => {
  const { directorRetrievedStateReading } = await import("@/lib/director/context-pack");
  const project = { id: "quality-context-project", shots: [] };
  const note = "KEEP only the usable opening; the sleeve attachment and later face profile remain unresolved.";
  const originalVerdict = { eventId: "agent-review-event", verdict: "approved", actor: "agent", note };
  const source = { id: "approved-story", sourcePath: "bible.story", sha256: "c".repeat(64) };
  const requirement = { id: "approved-requirement", sourceId: source.id, feature: "The repaired light reaches the water.", quote: "The light sweeps across the tide." };
  const frame = { id: "exact-frame", shotId: "quality-shot", runId: "quality-run", sourceFrame: 24, sourceSeconds: 1, movieSeconds: 5.5, artifactSha256: "d".repeat(64), sha256: "e".repeat(64) };
  const finding = { id: "quality-finding", classification: "authored-coverage-gap", shotIds: [frame.shotId], runIds: [frame.runId], requirementIds: [requirement.id],
    observed: "The retained ending remains inside the room.", confidence: "high", limitations: ["The exterior is outside the observed framing."],
    correction: { kind: "board", proposalOnly: true, text: "Prepare an exterior payoff proposal for review." }, evidenceFrameIds: [frame.id] };
  const qualityReview = { requestId: "context-review", sourceSha: "b".repeat(64), scope: "movie", status: "complete", stale: false, phase: "Evidence ready",
    report: { findings: Array.from({ length: 6 }, (_, index) => ({ ...finding, id: `quality-finding-${index}` })), requirements: [requirement], sources: [source], frames: [frame],
      limitations: ["A completed review does not accept the movie."], omissions: ["Unretained source tails were not reviewed."] } };
  const retrieval = { projectId: project.id, sourceSha: "f".repeat(64), projectSourceSha: "a".repeat(64), artifacts: [], jobsRead: true, jobs: [], jobScope: "current", budgetsRead: true, budgets: [], errors: [],
    shots: [{ shotId: frame.shotId, index: 1, label: "Preserved opening", still: null,
      clip: { runId: frame.runId, sha256: frame.artifactSha256, receiptBound: true, verdict: originalVerdict, error: null }, manualReview: null }],
    hardware: { packages: [] } };
  const result = directorRetrievedStateReading({ project, production: { state: { retrieval, qualityReview } } });
  assert.deepEqual(result.shots[0][4][3], [originalVerdict.eventId, "approved", "agent", note], "provisional KEEP limitations cannot disappear from the conversational reading");
  /* The verdict tuple still names its actor; the column reads in plain words (plain names, 2026-11-24). */
  assert.equal(result.mediaColumns[3], "verdict[eventId,verdict,actor,originalReviewNote]");
  assert.deepEqual(result.qualityReview.findingsRead, { shown: 4, total: 6, omitted: 2 });
  assert.equal(result.qualityReview.findings.length, 4);
  assert.equal(result.qualityReview.requirements[0].quote.text, requirement.quote);
  assert.equal(result.qualityReview.requirements[0].feature.text, requirement.feature);
  assert.deepEqual(result.qualityReview.sources[0], source);
  assert.deepEqual(result.qualityReview.frames[0], { id: frame.id, shotId: frame.shotId, runId: frame.runId, sourceFrame: 24, sourceSeconds: 1, movieSeconds: 5.5, artifactSha256: frame.artifactSha256, frameSha256: frame.sha256 });
  assert.match(result.qualityReview.detailOmission, /Unread findings never mean zero defects/);
  assert.match(result.qualityReview.meaning, /never means artist approval or quality qualification/);
  const pending = directorRetrievedStateReading({ project, production: { state: { retrieval, qualityReview: { ...qualityReview, status: "running", report: null } } } });
  assert.deepEqual(pending.qualityReview.findingsRead, { shown: 0, total: null, omitted: null }, "unavailable observations cannot become a zero-defect review");
});

test("the review card's finish press reaches the same review owner as the typed request", async context => {
  context.mock.method(globalThis, "fetch", async url => { if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] }); throw new Error("No external calls are needed by the routing fixture"); });
  const { directorQualityFinishRequest } = await import("@/lib/director/quality-review-stop");
  const project = await store.createProject({ name: `Finish conversation ${randomUUID()}`, kind: "visual", castPolicy: "none" }), ctx = { params: Promise.resolve({ projectId: project.id }) };
  for (const scope of ["movie", "coverage"]) {
    requests = []; current = null;
    const response = await POST(request({ text: directorQualityFinishRequest(scope), requestId: randomUUID(), command: { kind: "review-project-quality", scope } }), ctx), body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body)); assert.deepEqual(requests.map(row => [row.scope, row.finish]), [[scope, true]]);
  }
});
