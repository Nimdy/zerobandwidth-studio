/**
 * The Director's polled reading (2026-11-19): a five-second poll of a built Film hashed every still and clip and
 * re-decoded every clip for the quality review, 25-31 s per poll. The poll now reads no bytes; the client carries the
 * last exact reading while nothing the evidence depends on changed. Every exact reading stays exact.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { mkProject, mkShot, ref } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { readDirectorConversation, directorMediaEvidenceKey } = await import("@/lib/director/project-conversation-server");
const { carryDirectorMediaEvidence } = await import("@/lib/director/media-evidence-carry");
const { createDirectorQualityReviewEngine } = await import("@/lib/qa/director-quality-review-server");

const STILL = "a".repeat(64), CLIP = "c".repeat(64), EVENT = "e".repeat(64), TS = "2026-11-19T12:00:00.000Z";
const hardware = { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 128e9,
  observedAt: TS, modelListingReadable: false, memoryPolicy: "studio", packages: [], admission: "not-requested", error: null };

function fixture() {
  const still = ref("opening.png", "polled"), clip = ref("take.mp4", "polled");
  const shot = { ...mkShot({ id: "shot-a", index: 1, label: "Opening", keyframe: still, clip, clipRunId: "clip-run" }), keyframeRunId: "still-run" };
  const project = { ...mkProject([shot]), id: "polled-project", kind: "visual", updatedAt: TS };
  const calls = { identify: [], receipt: [], manual: 0, quality: 0 };
  const output = runId => runId === "still-run" ? { sha256: STILL, locator: still, stage: "keyframe" } : { sha256: CLIP, locator: clip, stage: "clip" };
  const receipt = runId => ({ status: "available", runId, run: { id: runId, projectId: project.id, shotId: "shot-a", stage: output(runId).stage },
    artifacts: { inputs: [], outputs: [{ state: "present", identity: { sha256: output(runId).sha256, byteLength: 12, locator: output(runId).locator } }] },
    links: { "human-verdict": { latestEvent: { eventId: EVENT, runId, state: "present", recordedAt: TS,
      payload: { contractVersion: 1, artifactSha256: output(runId).sha256, verdict: "approved", actor: "human", note: null } } } } });
  const marks = { receipts: "2:41", quality: "1:2026-11-19T11:00:00.000Z" };
  const deps = {
    messages: async () => [], table: async () => ({ body: { stages: [] } }), stage: async () => ({ body: { versions: [] } }),
    proofAuthorizations: async () => [], characterReferences: async () => ({ projectId: project.id, characters: [], error: null }),
    identify: async r => { calls.identify.push(r.filename); return { sha256: r.filename.endsWith(".mp4") ? CLIP : STILL, byteLength: 12 }; },
    receipt: id => { calls.receipt.push(id); return receipt(id); },
    manualClipReview: () => { calls.manual++; return null; },
    // The real reader prepares the review's sources from their bytes: the same still twice (a cast picture per Shot) and the clip.
    qualityReview: async (_projectId, identify) => { calls.quality++; await identify(still); await identify(still); await identify(clip); return null; },
    jobs: () => ({ jobs: [], error: null }), planningJobs: () => ({ jobs: [], error: null }), hardware: async () => hardware, productionAuthorizations: async () => [],
    qualityWatermark: async () => marks.quality, receiptWatermark: () => marks.receipts,
  };
  return { project, deps, calls, still, clip, marks };
}

test("the polled reading identifies no bytes, binds no receipt, prepares no quality review, and says so", async () => {
  const f = fixture();
  const polled = await readDirectorConversation(f.project, f.deps, { mediaEvidence: false });
  assert.deepEqual(f.calls, { identify: [], receipt: [], manual: 0, quality: 0 }, "a poll reads no media byte and no evidence bound to one");
  const read = polled.state.retrieval;
  assert.equal(read.mediaEvidence, "omitted");
  assert.match(read.evidenceKey, /^[a-f0-9]{64}$/);
  for (const [row, locator, runId] of [[read.shots[0].still, f.still, "still-run"], [read.shots[0].clip, f.clip, "clip-run"]]) {
    assert.deepEqual(row, { ref: locator, runId, sha256: null, receiptBound: false, verdict: null, error: null, evidence: "omitted" });
  }
  assert.equal("manualReview" in read.shots[0], false);
  assert.equal("qualityReview" in polled.state, false, "no quality-review currency is claimed without its sources");
  assert.equal("qualityAdvice" in polled.state.production, false);
  assert.doesNotMatch(polled.state.production.nextStep, /quality review/i);
});

test("an exact reading still hashes every current file, once per reading, and binds its receipt", async () => {
  const f = fixture();
  const exact = await readDirectorConversation(f.project, f.deps);
  assert.deepEqual([...f.calls.identify].sort(), ["opening.png", "take.mp4"], "the quality review and the retrieval share one pass: each file hashed once");
  assert.equal(f.calls.quality, 1);
  assert.deepEqual([...f.calls.receipt].sort(), ["clip-run", "still-run"]);
  const row = exact.state.retrieval.shots[0];
  assert.equal(row.still.sha256, STILL); assert.equal(row.still.receiptBound, true); assert.equal(row.still.verdict.eventId, EVENT);
  assert.equal(row.clip.sha256, CLIP); assert.equal(row.clip.receiptBound, true);
  assert.equal("evidence" in row.still, false); assert.equal(exact.state.retrieval.mediaEvidence, undefined);
  assert.match(exact.state.production.qualityAdvice, /No source-grounded movie quality review/);
  assert.ok(exact.state.production.nextStep.startsWith(exact.state.production.qualityAdvice));
  // A second exact reading is a new pass: it reads the bytes again.
  await readDirectorConversation(f.project, f.deps);
  assert.equal(f.calls.identify.length, 4);
  const polled = await readDirectorConversation(f.project, f.deps, { mediaEvidence: false });
  assert.equal(polled.state.retrieval.evidenceKey, exact.state.retrieval.evidenceKey, "same state, same key");
  assert.notEqual(polled.state.retrieval.sourceSha, exact.state.retrieval.sourceSha, "a polled digest can never stand for an exact one");
});

test("a carried poll shows exactly what the exact reading read, and nothing once its key moves", async () => {
  const f = fixture();
  const exact = await readDirectorConversation(f.project, f.deps);
  const polled = await readDirectorConversation(f.project, f.deps, { mediaEvidence: false });
  const carried = carryDirectorMediaEvidence(polled, exact);
  assert.equal(carried.complete, true);
  const state = carried.snapshot.state;
  assert.deepEqual(state.retrieval.shots, exact.state.retrieval.shots);
  assert.equal(state.retrieval.mediaEvidence, "carried"); assert.equal(state.retrieval.carriedFrom, exact.state.retrieval.observedAt);
  assert.equal(state.qualityReview, exact.state.qualityReview); assert.equal(state.qualityReviewError, exact.state.qualityReviewError);
  assert.equal(state.production.nextStep, exact.state.production.nextStep, "the carried next step is the exact one");

  f.marks.receipts = "3:42"; // a verdict recorded for a current output
  const verdict = await readDirectorConversation(f.project, f.deps, { mediaEvidence: false });
  assert.notEqual(verdict.state.retrieval.evidenceKey, exact.state.retrieval.evidenceKey);
  assert.deepEqual(carryDirectorMediaEvidence(verdict, exact), { snapshot: verdict, complete: false });
  f.marks.receipts = "2:41";
  for (const change of [
    project => ({ ...project, updatedAt: "2026-11-19T12:00:01.000Z" }),
    project => ({ ...project, shots: [{ ...project.shots[0], clip: ref("take-2.mp4", "polled"), clipRunId: "clip-run-2" }] }),
  ]) {
    const moved = await readDirectorConversation(change(f.project), f.deps, { mediaEvidence: false });
    assert.equal(carryDirectorMediaEvidence(moved, exact).complete, false);
  }
  f.marks.quality = "2:2026-11-19T12:30:00.000Z";
  assert.equal(carryDirectorMediaEvidence(await readDirectorConversation(f.project, f.deps, { mediaEvidence: false }), exact).complete, false);
  // An exact reading passes through untouched; a polled one is never a source for another.
  assert.deepEqual(carryDirectorMediaEvidence(exact, null), { snapshot: exact, complete: true });
  assert.equal(carryDirectorMediaEvidence(polled, polled).complete, false);
  assert.equal(carryDirectorMediaEvidence(polled, null).complete, false);
});

test("a carried row must be the same locator and Run even under an equal key", async () => {
  const f = fixture();
  const exact = await readDirectorConversation(f.project, f.deps);
  const polled = await readDirectorConversation(f.project, f.deps, { mediaEvidence: false });
  const swapped = structuredClone(polled);
  swapped.state.retrieval.shots[0].clip.runId = "another-run";
  assert.equal(carryDirectorMediaEvidence(swapped, exact).complete, false);
});

test("a saved review card is carried from the exact reading that judged it, and a new one forces an exact read", () => {
  const review = id => ({ schema: "director-quality-reading-v1", requestId: id, projectId: "p", sourceSha: STILL, scope: "movie", status: "complete",
    phase: "done", requestedAt: TS, completedAt: TS, report: null, error: null, stale: false });
  const message = (id, reading) => ({ id, ts: TS, role: "assistant", shotId: null, shotLabel: null, text: "Review", conversation: { kind: "reply", source: "system", qualityReview: reading } });
  const retrieval = { projectId: "p", observedAt: TS, sourceSha: STILL, evidenceKey: "k", shots: [] };
  const snapshot = (messages, extra = {}) => ({ messages, question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, retrieval: { ...retrieval, ...extra } } });
  const judged = { ...review("r1"), stale: true, feedback: { events: [], assessments: [], applicable: false } };
  const exact = snapshot([message("m1", judged)]);
  const polled = snapshot([message("m1", review("r1"))], { mediaEvidence: "omitted" });
  const carried = carryDirectorMediaEvidence(polled, exact);
  assert.equal(carried.complete, true);
  assert.deepEqual(carried.snapshot.messages[0].conversation.qualityReview, judged);
  const unseen = snapshot([message("m1", review("r1")), message("m2", review("r2"))], { mediaEvidence: "omitted" });
  assert.equal(carryDirectorMediaEvidence(unseen, exact).complete, false);
});

test("the evidence key moves with what the evidence depends on, and an unreadable mark never repeats", async () => {
  const f = fixture();
  const key = await directorMediaEvidenceKey(f.project, f.deps);
  assert.equal(await directorMediaEvidenceKey(structuredClone(f.project), f.deps), key);
  assert.notEqual(await directorMediaEvidenceKey({ ...f.project, finalCut: { ref: ref("master.mp4"), createdAt: TS, clipCount: 1 } }, f.deps), key);
  const broken = { ...f.deps, receiptWatermark: () => { throw new Error("database is locked"); } };
  const first = await directorMediaEvidenceKey(f.project, broken), second = await directorMediaEvidenceKey(f.project, broken);
  assert.notEqual(first, second, "a mark that cannot be read makes every poll read exactly");
});

test("one quality-review preparation hashes a cast picture once however many Shots name it", async () => {
  const headshot = ref("headshot.png", "cast"), seen = [];
  const shots = [1, 2, 3].map(index => ({ ...mkShot({ id: `shot-${index}`, index, label: `Shot ${index}`, keyframe: ref(`opening-${index}.png`) }), keyframeRunId: null, castMemberIds: ["cast-a"] }));
  const project = { ...mkProject(shots), id: "cast-project", kind: "visual", updatedAt: TS };
  project.castDescriptors = { "cast-a": { id: "cast-a", name: "Bandwidth", sourceArtifact: { ref: headshot, artifactSha256: STILL } } };
  const engine = createDirectorQualityReviewEngine({ getProject: async () => structuredClone(project), planning: async () => [], now: () => TS, receipt: () => null,
    identify: async r => { seen.push(r.filename); return { sha256: r.filename === "headshot.png" ? STILL : CLIP, byteLength: 12 }; } });
  const packet = await engine.prepare(project.id, "coverage");
  assert.equal(seen.filter(name => name === "headshot.png").length, 1);
  assert.equal(packet.sources.filter(source => source.sha256 === STILL && source.ref?.filename === "headshot.png").length, 3, "every Shot still cites the exact picture");
  assert.equal(new Set(seen).size, seen.length);
  const again = await engine.prepare(project.id, "coverage");
  assert.equal(seen.filter(name => name === "headshot.png").length, 2, "the next preparation reads the bytes again");
  assert.equal(again.sourceSha, packet.sourceSha);
});

test("GET ?mediaEvidence=omit never touches the bytes the exact GET refuses, and an unknown mode is refused", async context => {
  context.mock.method(globalThis, "fetch", async () => { throw new Error("This fixture reaches no engine or model."); });
  const store = await import("@/lib/projects/store");
  const { GET } = await import("@/app/api/projects/[projectId]/director/route");
  const folder = `polled-route-${randomUUID()}`, root = path.join(process.env.COMFY_OUTPUT_DIR, folder);
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "real.png"), "not an image, only bytes");
  symlinkSync(path.join(root, "real.png"), path.join(root, "linked.png")); // the identity reader refuses a symlink
  const project = await store.createProject({ name: `Polled ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 12 });
  const shot = await store.addShot(project.id, { label: "Linked opening", durationSeconds: 4, prompt: "A held opening." });
  await store.updateShot(project.id, shot.id, { keyframe: { filename: "linked.png", subfolder: folder, type: "output" }, keyframeRunId: randomUUID() });
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const exact = await (await GET(new Request("http://sandbox/director"), ctx)).json();
  assert.match(exact.state.retrieval.shots[0].still.error, /single-link regular non-symlink/);
  const polled = await (await GET(new Request("http://sandbox/director?mediaEvidence=omit"), ctx)).json();
  assert.equal(polled.state.retrieval.mediaEvidence, "omitted");
  assert.equal(polled.state.retrieval.shots[0].still.error, null);
  assert.equal(polled.state.retrieval.shots[0].still.evidence, "omitted");
  assert.equal(polled.project.id, project.id);
  const refused = await GET(new Request("http://sandbox/director?mediaEvidence=sometimes"), ctx);
  assert.equal(refused.status, 400);
});

// THE POLL NAMES A SAVED REVIEW; IT DOES NOT SEND IT (2026-11-19). Take 2 saved 34 quality-review messages, each
// holding the same 1.44 MB report (the full text of every source the critic read), and the five-second poll sent all
// 49 MB of them. Only the exact reading sends a saved review; the client shows it under the poll's matching name.
function savedReviews(projectId) {
  const report = { schema: "director-quality-review-v1", projectId, requestId: "render-first", scope: "movie", sourceSha: CLIP, status: "inconclusive",
    startedAt: TS, completedAt: TS, requirements: [], findings: [], frames: [], shots: [], passes: [], limitations: [], omissions: [], artistAcceptance: "not-performed",
    sources: [{ id: "source-board", kind: "board", sourcePath: "project.storyboardBoard", text: "B".repeat(400_000), sha256: STILL, shotId: null, runId: null }] };
  const reading = (requestId, withReport) => ({ schema: "director-quality-reading-v1", requestId, projectId, sourceSha: CLIP, scope: "movie",
    status: withReport ? "inconclusive" : "failed", phase: "Ready", requestedAt: TS, completedAt: TS, report: withReport ? report : null,
    error: withReport ? null : "The critic did not answer.", stale: false });
  const message = (id, requestId, withReport = true) => ({ id, ts: TS, role: "assistant", shotId: null, shotLabel: null, text: "Quality review inconclusive.",
    conversation: { kind: "reply", source: "system", qualityReview: reading(requestId, withReport) } });
  return [message("m1", "render-a"), message("m2", "render-b"), message("m3", "render-c", false),
    { id: "m4", ts: TS, role: "user", shotId: null, shotLabel: null, text: "Review the movie.", conversation: { kind: "reply", source: "artist" } }];
}

test("the polled reading names each saved review instead of sending its report, and the carry shows the exact reading's", async () => {
  const f = fixture(), rows = savedReviews(f.project.id);
  const deps = { ...f.deps, messages: async () => structuredClone(rows) };
  const exact = await readDirectorConversation(f.project, deps);
  const polled = await readDirectorConversation(f.project, deps, { mediaEvidence: false });
  const body = JSON.stringify(polled), exactBody = JSON.stringify(exact);
  assert.ok(exactBody.length > 800_000, "the exact reading still sends every saved report");
  assert.equal(body.includes("B".repeat(1_000)), false, `no report travels in the poll (${body.length} bytes)`);
  assert.ok(body.length < 50_000);
  for (const message of polled.messages.slice(0, 3)) assert.equal("qualityReview" in message.conversation, false, "nothing in a poll can be rendered as a review");
  assert.deepEqual(polled.messages[0].conversation.qualityReviewOmitted, { requestId: "render-a", projectId: f.project.id, sourceSha: CLIP, scope: "movie",
    status: "inconclusive", report: { requestId: "render-first", sourceSha: CLIP, scope: "movie", status: "inconclusive", completedAt: TS } });
  assert.equal(polled.messages[2].conversation.qualityReviewOmitted.report, null);
  assert.deepEqual(polled.messages[3], exact.messages[3], "other turns are untouched");

  const carried = carryDirectorMediaEvidence(polled, exact);
  assert.equal(carried.complete, true);
  assert.deepEqual(carried.snapshot.messages, exact.messages, "each saved review is the exact reading's projection of the same message");
  assert.equal(JSON.stringify(carried.snapshot).includes("qualityReviewOmitted"), false);

  for (const change of [
    named => { named.report.completedAt = "2026-11-19T12:00:01.000Z"; },
    named => { named.report.requestId = "render-other"; },
    named => { named.report = null; },
    named => { named.requestId = "render-z"; },
    named => { named.status = "complete"; },
    named => { named.sourceSha = STILL; },
  ]) {
    const moved = structuredClone(polled); change(moved.messages[0].conversation.qualityReviewOmitted);
    assert.equal(carryDirectorMediaEvidence(moved, exact).complete, false, "a name the exact reading does not hold is never shown");
  }
  assert.equal(carryDirectorMediaEvidence(polled, { ...exact, messages: exact.messages.slice(1) }).complete, false, "a saved review the exact reading lacks reads exactly");
  const unmarked = structuredClone(polled); delete unmarked.state.retrieval.mediaEvidence;
  assert.equal(carryDirectorMediaEvidence(unmarked, exact).complete, false, "a named review is completed only as part of a polled reading");
});
