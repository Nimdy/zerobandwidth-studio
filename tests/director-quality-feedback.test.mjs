import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { register } from "node:module";
import * as store from "@/lib/projects/store";
import { cockpitDb } from "@/lib/server/sqlite";
import { DIRECTOR_EVIDENCE_MARKER } from "@/lib/director/authority";
import { requestDirectorQualityReview, readDirectorQualityReview, runNextDirectorQualityReview, qualityReviewText } from "@/lib/director/quality-review-server";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`);
const { POST } = await import("@/app/api/director/feedback/route");
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ref = filename => ({ filename, subfolder: "isolated-quality-feedback", type: "output" });
const request = body => new Request("http://sandbox/api/director/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const clone = value => structuredClone(value);
const qualityRows = projectId => cockpitDb().prepare("SELECT id, kind, action_json, status FROM director_ledger WHERE project_id = ? AND kind IN ('project-quality-request', 'project-quality-review') ORDER BY id").all(projectId).map(row => ({ ...row }));
const feedbackRows = projectId => cockpitDb().prepare("SELECT id, action_json, created_at FROM director_ledger WHERE project_id = ? AND kind = 'project-quality-feedback' ORDER BY created_at, rowid").all(projectId).map(row => ({ ...row }));

/** Retained model failures, with production identifiers replaced by fixture IDs.
 * These are intentionally inaccurate observations, not expected model output.
 * The exact authored widening and kneeling evidence must remain inspectable.
 */
const CAMERA_FAILURE = "The wide color photograph inside the timber-and-plaster room is not consistently framed across retained frames; the view widens progressively, contradicting the static composition requirement.";
const CAMERA_CORRECTION = "Maintain consistent framing throughout the retained interval to match the static composition requirement.";
const KNEEL_FAILURE = "The woman lowers her knees to the wet paving in frame-action-middle, but the action is not fully executed as 'lowering her knees' — she is in a crouching position, not kneeling.";
const KNEEL_CORRECTION = "Animate the woman lowering her knees to the ground in a smooth motion, ensuring the action is clearly visible in the retained frames.";
const CAMERA_PROMPT = "The kneeling woman gently guides the small mechanical being a short distance to the right until its side meets the low beacon mechanism. Both hands remain on the top of its body during the movement. Its ball supports roll along the wooden floor. As the mechanism engages, the bulb inside the fixed glass globe gradually lights amber. She pauses, still kneeling beside it. The view slowly widens to include the woman, the complete mechanical body and its rolling supports, and the entire fixed beacon together within the timber-and-plaster room.";
const KNEEL_PROMPT = "The woman in weathered gear observes the stranded mechanical body before lowering her knees to the wet paving. The wet stone paving reflects the cool ambient light as gentle waves lap beyond the landing. The mechanical body remains stationary with its central spindle securely attached to the chassis. The view pulls slowly back from the exposed mechanical gears.";

async function fixture({ frames = true, scope = "movie" } = {}) {
  const project = await store.createProject({ name: `Synthetic feedback ${randomUUID()}`, kind: "visual", castPolicy: "none", treatment: "A keeper repairs a signal. Its light reaches the water." });
  const current = await store.getProjectReadOnly(project.id);
  const runId = randomUUID(), shotId = randomUUID(), workflowId = "existing-two-stage-fixture";
  const sources = [
    { id: "executed-camera", kind: "motion", sourcePath: `runs.${runId}.executed-prompt`, text: CAMERA_PROMPT, sha256: hash(CAMERA_PROMPT), shotId, runId },
    { id: "executed-action", kind: "motion", sourcePath: `runs.${runId}.executed-action-fixture`, text: KNEEL_PROMPT, sha256: hash(KNEEL_PROMPT), shotId, runId },
    { id: "story-intent", kind: "story", sourcePath: "project.treatment", text: "A keeper repairs a signal. Its light reaches the water.", sha256: hash("A keeper repairs a signal. Its light reaches the water."), shotId: null, runId: null },
    { id: "workflow-binding", kind: "cut", sourcePath: `runs.${runId}.receipt`, text: JSON.stringify({ workflowPackageId: workflowId }), sha256: hash(workflowId), shotId, runId },
  ];
  const shots = [{ shotId, number: 1, label: "Existing signal repair", runId, clip: ref("preserved.mp4"), artifactSha256: hash("clip"), byteLength: 1000, fps: 24, totalFrames: 217, inFrame: 0, outFrame: 217, movieStartSeconds: 0, retainedSeconds: 217 / 24, sourceIds: sources.map(row => row.id), existingMeasurements: [] }];
  const packet = { schema: "director-quality-packet-v1", projectId: project.id, projectUpdatedAt: current.updatedAt, scope, sourceSha: hash({ projectId: project.id, sources, shots }), preparedAt: "2026-10-22T12:00:00.000Z", sources, shots, omissions: [] };
  const evidence = frames ? [0, 108, 216].map((sourceFrame, index) => ({ id: ["frame-start", "frame-action-middle", "frame-end"][index], projectId: project.id, shotId, runId, artifactSha256: shots[0].artifactSha256, sourceFrame, sourceSeconds: sourceFrame / 24, movieSeconds: sourceFrame / 24, ref: ref(`decoded-${sourceFrame}.png`), sha256: hash(sourceFrame), byteLength: 100, width: 1920, height: 1088, purpose: index === 0 ? "start" : index === 2 ? "end" : "sample" })) : [];
  const requirement = (id, sourceId, feature, category) => ({ id, sourceId, quote: sources.find(row => row.id === sourceId).text, feature, category, shotIds: [shotId] });
  const finding = (id, requirementId, observed, correction) => ({ id, projectId: project.id, shotIds: [shotId], runIds: [runId], requirementIds: [requirementId], classification: "rendering-defect", observed, confidence: "high", evidenceFrameIds: evidence.map(row => row.id), limitations: ["Synthetic retained response fixture; no pixels or model are evaluated by this test."], correction: { kind: "motion", proposalOnly: true, text: correction } });
  let calls = 0;
  const prepare = async (id, requestedScope) => {
    assert.equal(id, project.id); assert.equal(requestedScope, scope); return clone(packet);
  };
  const deps = { prepare, wake: async () => {}, execute: async (input, options) => {
    calls++;
    return { schema: "director-quality-review-v1", projectId: project.id, requestId: options.requestId, scope, sourceSha: input.sourceSha, status: "complete", startedAt: "2026-10-22T12:00:00.000Z", completedAt: "2026-10-22T12:00:01.000Z",
      requirements: [requirement("required-camera", "executed-camera", "The view widens as authored.", "framing"), requirement("required-action", "executed-action", "The keeper lowers her knees.", "action")],
      findings: [finding("wrong-static-camera", "required-camera", CAMERA_FAILURE, CAMERA_CORRECTION), finding("wrong-kneel", "required-action", KNEEL_FAILURE, KNEEL_CORRECTION)],
      frames: evidence, shots: clone(shots), sources: clone(sources), passes: [{ id: "retained-model-response", kind: "shot", shotIds: [shotId], status: "complete", durationMs: 1, model: "synthetic-no-model-call", inputSha256: hash(packet), rawResponse: JSON.stringify({ findings: [CAMERA_FAILURE, KNEEL_FAILURE] }), imageInputs: [], estimatedInputTokens: 0, tokenUsage: null, error: null, omissions: [] }], limitations: ["Synthetic lifecycle test only; not a visual qualification."], omissions: [], artistAcceptance: "not-performed" };
  } };
  await requestDirectorQualityReview(project.id, { requestId: randomUUID(), scope }, deps);
  await runNextDirectorQualityReview(deps);
  const reading = await readDirectorQualityReview(project.id, { prepare });
  const input = (meaning, findingId = "wrong-static-camera", extra = {}) => ({ requestId: randomUUID(), projectId: project.id, sourceSha: reading.sourceSha, reportRequestId: reading.report.requestId, findingId, meaning, note: "The executed instruction explicitly asks for the widening. Preserve that observation; the static-framing recommendation is incorrect.", frameIds: evidence.length ? [evidence[0].id] : [], sourceIds: ["executed-camera"], actor: "agent", ...extra });
  return { project, packet, reading, deps, input, get calls() { return calls; } };
}

test("the existing feedback HTTP authority captures a source-bound correction rather than only returning success for a thumb", async () => {
  const f = await fixture(), before = qualityRows(f.project.id), projectBefore = await store.getProjectReadOnly(f.project.id);
  const response = await POST(request({ quality: f.input("incorrect-observation") }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(feedbackRows(f.project.id).length, 1);
  const { projectDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  const corrected = await projectDirectorQualityFeedback(f.reading);
  assert.equal(corrected.feedback.events.length, 1, "persisted feedback must be read into subsequent quality conclusions");
  assert.equal(corrected.feedback.events[0].meaning, "incorrect-observation");
  assert.deepEqual(corrected.report, f.reading.report, "a corrected recommendation cannot rewrite its original observation, source text or raw model response");
  assert.deepEqual(qualityRows(f.project.id), before, "feedback is a new ledger event, not a report/cursor mutation");
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), projectBefore);
  assert.equal(f.calls, 1, "feedback must not buy a new critic completion");
});

test("ordinary thumbs remain usefulness-only and cannot imply that an observation is false or resolve it", async () => {
  const f = await fixture(), row = qualityRows(f.project.id).find(row => row.kind === "project-quality-review");
  const response = await POST(request({ id: row.id, reward: -1, note: "This recommendation was unhelpful." }));
  assert.equal(response.status, 200);
  const { projectDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  const projected = await projectDirectorQualityFeedback(f.reading);
  assert.equal(projected.feedback?.events.length ?? 0, 0, "a generic negative reward cannot be guessed into incorrect detection");
  assert.deepEqual(projected.feedback.usefulness, { ledgerId: row.id, reward: -1, note: "This recommendation was unhelpful." });
  assert.ok(projected.feedback.assessments.every(assessment => assessment.detection === "unassessed" && assessment.recommendation === "original-proposal"),
    "whole-review usefulness cannot become evidence that any detection is false or expected");
  const current = await readDirectorQualityReview(f.project.id, { prepare: f.deps.prepare });
  assert.deepEqual(current.feedback.usefulness, projected.feedback.usefulness, "the actual quality reader must consume the preexisting reward path");
  assert.match(qualityReviewText(current), /unhelpful|not useful/i);
  assert.ok(qualityReviewText(current).includes("This recommendation was unhelpful."));
  const { directorRetrievedStateReading } = await import("@/lib/director/context-pack");
  const retrieval = { projectId: f.project.id, sourceSha: hash("retrieved"), projectSourceSha: hash("project"), artifacts: [], jobsRead: true, jobs: [], budgetsRead: true, budgets: [], errors: [], shots: [], hardware: { packages: [] } };
  const context = directorRetrievedStateReading({ project: { ...f.project, shots: [] }, production: { state: { retrieval, qualityReview: current } } });
  const contextText = JSON.stringify(context.qualityReview);
  assert.ok(contextText.includes("This recommendation was unhelpful."));
  assert.match(contextText, /unhelpful|not useful/i);
  const changed = clone(f.reading); changed.report.shots[0].runId = randomUUID();
  assert.equal((await projectDirectorQualityFeedback(changed)).feedback.usefulness, undefined,
    "a report-level thumb must not transfer to changed evidence either");
  const stored = cockpitDb().prepare("SELECT reward,reward_note,status,action_json FROM director_ledger WHERE id = ?").get(row.id);
  assert.equal(stored.reward, -1); assert.equal(stored.reward_note, "This recommendation was unhelpful.");
  assert.equal(stored.status, row.status); assert.equal(stored.action_json, row.action_json);
});

test("typed feedback is append-only and replay-safe, and an altered request cannot overwrite a prior correction", async () => {
  const f = await fixture(), { recordDirectorQualityFeedback, projectDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  const before = qualityRows(f.project.id), input = f.input("incorrect-observation");
  const first = await recordDirectorQualityFeedback(input), stored = feedbackRows(f.project.id);
  const replay = await recordDirectorQualityFeedback(clone(input));
  assert.deepEqual(replay, first); assert.deepEqual(feedbackRows(f.project.id), stored);
  await assert.rejects(async () => recordDirectorQualityFeedback({ ...input, note: "A changed payload under the same request identity." }), error => error.status === 409);
  assert.deepEqual(feedbackRows(f.project.id), stored);
  await assert.rejects(async () => recordDirectorQualityFeedback(f.input("correct-action")), error => error.status === 409,
    "a later opposing meaning requires an explicit supersedes identity");
  const next = await recordDirectorQualityFeedback(f.input("correct-action", "wrong-static-camera", { supersedesId: first.id, note: "After inspecting comparable frames, this now warrants action in this exact specimen." }));
  assert.notEqual(next.id, first.id);
  const after = feedbackRows(f.project.id);
  assert.equal(after.length, 2); assert.deepEqual(after.find(row => row.id === stored[0].id), stored[0], "superseding must preserve the original event bytes");
  const projected = await projectDirectorQualityFeedback(f.reading);
  assert.equal(projected.feedback.events.length, 2);
  assert.ok(projected.feedback.events.some(event => event.id === first.id && event.meaning === "incorrect-observation"));
  assert.ok(projected.feedback.events.some(event => event.id === next.id && event.meaning === "correct-action"));
  assert.deepEqual(qualityRows(f.project.id), before);
  assert.deepEqual(projected.report, f.reading.report); assert.equal(f.calls, 1);
});

test("the five meanings separate detection accuracy from recommendation usefulness without granting any action", async () => {
  const { recordDirectorQualityFeedback, projectDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  for (const [meaning, disposition, detection, recommendation] of [
    ["incorrect-observation", "disputed", "disputed", "withheld"],
    ["correct-action", "actionable", "confirmed", "proposal-only"],
    ["expected", "expected", "confirmed", "no-action"],
    ["calibration-specimen", "specimen", "confirmed", "preserve-specimen"],
    ["missing-observation", "missing", "agent-reported-unverified", "needs-evidence"],
  ]) {
    const f = await fixture(), original = clone(f.reading.report), before = qualityRows(f.project.id);
    const findingId = meaning === "missing-observation" ? null : "wrong-static-camera";
    const event = await recordDirectorQualityFeedback(f.input(meaning, findingId));
    const projected = await projectDirectorQualityFeedback(f.reading), assessment = projected.feedback.assessments.find(row => row.findingId === findingId);
    assert.equal(assessment.disposition, disposition, meaning); assert.equal(assessment.detection, detection, meaning);
    assert.equal(assessment.recommendation, recommendation, meaning); assert.deepEqual(assessment.feedbackIds, [event.id]);
    assert.equal(projected.feedback.applicable, true); assert.equal(event.actor, "agent");
    assert.deepEqual(projected.report, original); assert.deepEqual(qualityRows(f.project.id), before); assert.equal(f.calls, 1);
    assert.equal(projected.report.artistAcceptance, "not-performed");
    if (meaning === "missing-observation") {
      assert.equal(projected.report.findings.length, 2, "user feedback cannot fabricate a third model observation");
      assert.match(assessment.reason, /reported omission.*not.*(?:observed|verified)/i);
    }
    const unaffected = projected.feedback.assessments.find(row => row.findingId === "wrong-kneel");
    assert.equal(unaffected.disposition, "unassessed", "feedback on framing cannot suppress another action finding");
    assert.equal(unaffected.recommendation, "original-proposal");
  }
});

test("both retained false-positive responses remain intact while the shared reader and next Director context consume their exact correction", async () => {
  const f = await fixture(), { recordDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  const { directorRetrievedStateReading } = await import("@/lib/director/context-pack");
  const before = clone(f.reading.report);
  await recordDirectorQualityFeedback(f.input("incorrect-observation"));
  await recordDirectorQualityFeedback(f.input("expected", "wrong-kneel", { sourceIds: ["executed-action"], note: "The kneeling action is the intended retained beat. Do not recommend another kneeling take from sparse sampling alone." }));
  const current = await readDirectorQualityReview(f.project.id, { prepare: f.deps.prepare });
  assert.equal(current.feedback.events.length, 2, "the public quality read must use persisted feedback, not only a directly invoked helper");
  const text = qualityReviewText(current);
  assert.match(text, /disputed/i); assert.match(text, /expected|no.action/i);
  const retrieval = { projectId: f.project.id, sourceSha: hash("retrieved"), projectSourceSha: hash("project"), artifacts: [], jobsRead: true, jobs: [], budgetsRead: true, budgets: [], errors: [], shots: [], hardware: { packages: [] } };
  const context = directorRetrievedStateReading({ project: { ...f.project, shots: [] }, production: { state: { retrieval, qualityReview: current } } });
  const contextText = JSON.stringify(context.qualityReview);
  assert.match(contextText, /disputed/); assert.match(contextText, /withheld/); assert.match(contextText, /expected/); assert.match(contextText, /no-action/);
  assert.ok(contextText.includes(current.feedback.events[0].id), "recommendation context must cite the feedback that changed its disposition");
  assert.ok(contextText.includes("The executed instruction explicitly asks for the widening"));
  assert.deepEqual(current.report, before);
  assert.equal(current.report.findings[0].observed, CAMERA_FAILURE); assert.equal(current.report.findings[1].observed, KNEEL_FAILURE);
  assert.equal(current.report.sources.find(row => row.id === "executed-camera").text, CAMERA_PROMPT);
  assert.equal(current.report.sources.find(row => row.id === "executed-action").text, KNEEL_PROMPT);
  assert.equal(f.calls, 1);
});

test("exact report, Run, source, project intent and workflow boundaries prevent global suppression", async () => {
  const f = await fixture(), { recordDirectorQualityFeedback, projectDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  await recordDirectorQualityFeedback(f.input("calibration-specimen"));
  const original = clone(f.reading), preserved = qualityRows(f.project.id);
  for (const [label, change] of [
    ["other project", value => { value.projectId = randomUUID(); value.report.projectId = value.projectId; }],
    ["other source epoch", value => { value.sourceSha = hash("other source"); value.report.sourceSha = value.sourceSha; }],
    ["other Run", value => { value.report.shots[0].runId = randomUUID(); value.report.frames[0].runId = value.report.shots[0].runId; }],
    ["changed image evidence", value => { value.report.frames[0].sha256 = hash("different frame"); }],
    ["different project intent", value => { const source = value.report.sources.find(row => row.id === "story-intent"); source.text = "Preserve the fault for measurement."; source.sha256 = hash(source.text); }],
    ["different workflow", value => { const source = value.report.sources.find(row => row.id === "workflow-binding"); source.text = JSON.stringify({ workflowPackageId: "different-qualified-package" }); source.sha256 = hash(source.text); }],
  ]) {
    const variant = clone(original); change(variant);
    const projected = await projectDirectorQualityFeedback(variant);
    assert.equal(projected.feedback.events.length, 0, label);
    const target = projected.feedback.assessments.find(row => row.findingId === "wrong-static-camera");
    if (target) { assert.equal(target.detection, "unassessed", label); assert.equal(target.recommendation, "original-proposal", label); }
  }
  const stale = await projectDirectorQualityFeedback({ ...original, stale: true });
  assert.equal(stale.feedback.events.length, 1, "historical feedback stays readable against its original report");
  assert.equal(stale.feedback.applicable, false);
  assert.ok(stale.feedback.assessments.every(row => row.disposition === "historical" && row.recommendation === "needs-evidence"));
  assert.deepEqual(qualityRows(f.project.id), preserved); assert.deepEqual(f.reading, original); assert.equal(f.calls, 1);
});

test("an agent review cannot impersonate or supersede an owner's scoped quality judgment", async () => {
  const f = await fixture(), { recordDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  const owner = await recordDirectorQualityFeedback(f.input("correct-action", "wrong-static-camera", { actor: "human", note: "The owner confirms this exact defect requires correction." }));
  const before = feedbackRows(f.project.id);
  await assert.rejects(async () => recordDirectorQualityFeedback(f.input("expected", "wrong-static-camera", { actor: "agent", supersedesId: owner.id })), error => error.status === 409);
  assert.deepEqual(feedbackRows(f.project.id), before);
  const human = await recordDirectorQualityFeedback(f.input("expected", "wrong-static-camera", { actor: "human", supersedesId: owner.id, note: "The owner now confirms the authored widening is expected." }));
  assert.equal(human.actor, "human"); assert.equal(human.supersedesId, owner.id);
});

test("feedback admission refuses fabricated evidence, unsupported meanings and unbound missing observations", async () => {
  const f = await fixture(), { recordDirectorQualityFeedback } = await import("@/lib/director/quality-feedback-server");
  for (const patch of [
    { findingId: "invented-finding" }, { frameIds: ["invented-frame"] }, { sourceIds: ["invented-source"] },
    { sourceSha: "f".repeat(64) }, { reportRequestId: randomUUID() }, { projectId: randomUUID() },
    { meaning: "globally-ignore-this-class" }, { note: "" }, { actor: "model-owner" },
    { meaning: "missing-observation", findingId: "wrong-static-camera" }, { meaning: "incorrect-observation", findingId: null },
    { meaning: "missing-observation", findingId: null, frameIds: [], sourceIds: [] },
  ]) {
    await assert.rejects(async () => recordDirectorQualityFeedback(f.input("incorrect-observation", "wrong-static-camera", patch)),
      error => [400, 404, 409].includes(error.status), JSON.stringify(patch));
  }
  assert.deepEqual(feedbackRows(f.project.id), []);
  assert.equal(f.calls, 1);
});

test("zero decoded frames remain story coverage only, never a completed visual inspection", async () => {
  const f = await fixture({ frames: false, scope: "coverage" });
  const projected = await readDirectorQualityReview(f.project.id, { prepare: f.deps.prepare });
  assert.equal(projected.report.frames.length, 0);
  assert.match(qualityReviewText(projected), /no visual inspection/i,
    "explicitly state the absent pixel observation even when authored coverage completed successfully");
  assert.deepEqual(projected.report, f.reading.report);
  assert.equal(f.calls, 1);
});
