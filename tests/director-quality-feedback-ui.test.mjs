import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const stamp = "2026-10-22T16:00:00.000Z";
const frame = { id: "frame-current", projectId: "quality-project", shotId: "shot-current", runId: "run-current", artifactSha256: "b".repeat(64), sourceFrame: 24, sourceSeconds: 1, movieSeconds: 5, ref: { filename: "evidence.png", subfolder: "qa", type: "output" }, sha256: "c".repeat(64), byteLength: 1234, width: 1920, height: 1088, purpose: "sample" };
function fixture({ coverage = false } = {}) {
  const report = { schema: "director-quality-review-v1", projectId: "quality-project", requestId: "immutable-report-request", scope: coverage ? "coverage" : "movie", sourceSha: "a".repeat(64), status: "complete", startedAt: stamp, completedAt: stamp,
    findings: coverage ? [] : [{ id: "finding-widening", projectId: "quality-project", shotIds: ["shot-current"], runIds: ["run-current"], requirementIds: ["requirement-motion"], classification: "rendering-defect", observed: "The view widens instead of holding its framing.", confidence: "high", evidenceFrameIds: [frame.id], limitations: ["Only sampled frames were inspected."], correction: { kind: "motion", proposalOnly: true, text: "Hold the framing instead of widening." } }],
    requirements: [{ id: "requirement-motion", sourceId: "source-motion", quote: "The view slowly widens.", feature: "A widening view", category: "action", shotIds: ["shot-current"] }],
    frames: coverage ? [] : [frame], shots: [{ shotId: "shot-current", number: 3, label: "The adjustment", runId: "run-current" }],
    sources: [{ id: "source-motion", kind: "motion", sourcePath: "runs.run-current.executed-prompt", text: "The view slowly widens.", sha256: "d".repeat(64), shotId: "shot-current", runId: "run-current" }], passes: [], limitations: [], omissions: [], artistAcceptance: "not-performed" };
  return { schema: "director-quality-reading-v1", requestId: "displayed-review-request", projectId: report.projectId, sourceSha: report.sourceSha, scope: report.scope, status: "complete", phase: "Review recorded", requestedAt: stamp, completedAt: stamp, report, error: null, stale: false,
    feedback: { events: [], assessments: [], applicable: true } };
}
function named(tree, label) { const nodes = renderedNodes(tree, node => node.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; }
const change = (tree, label, value) => named(tree, label).props.onChange({ target: { value } });
const submit = async form => { await form.props.onSubmit({ preventDefault() {} }); };

test("a source-bound feedback form records expected motion as agent feedback without rewriting the original observation", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), packet = fixture(), original = structuredClone(packet.report), requests = [];
  const draw = () => runtime.render(DirectorQualityReviewCard, { reading: packet });
  context.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
    return Response.json({ ok: true, qualityReview: { ...packet, requestId: packet.report.requestId, feedback: { applicable: true,
      events: [{ id: "feedback-1", meaning: "expected", note: "The executed instruction explicitly requests this widening.", actor: "agent", findingId: "finding-widening", supersedesId: null, createdAt: stamp }],
      assessments: [{ findingId: "finding-widening", disposition: "expected", detection: "confirmed", recommendation: "no-action", reason: "The executed instruction explicitly requests this widening.", feedbackIds: ["feedback-1"] }] } } });
  });
  assert.match(flat(draw()), /Detection accuracy/); assert.match(flat(draw()), /Recommendation usefulness/);
  const formLabel = "Feedback for finding-widening";
  assert.equal(named(draw(), formLabel).props.onSubmit instanceof Function, true);
  await submit(named(draw(), formLabel)); assert.equal(requests.length, 0, "empty feedback cannot become a disposition");
  change(draw(), "Observation assessment for finding-widening", "expected");
  change(draw(), "Feedback author for finding-widening", "agent");
  change(draw(), "Feedback note for finding-widening", "The executed instruction explicitly requests this widening.");
  await submit(named(draw(), formLabel));
  assert.equal(requests.length, 1); assert.equal(requests[0].url, "/api/director/feedback"); assert.equal(requests[0].method, "POST");
  const sent = requests[0].body.quality;
  assert.equal(typeof sent.requestId, "string"); assert.ok(sent.requestId.length > 10);
  assert.deepEqual({ ...sent, requestId: "generated" }, { requestId: "generated", projectId: packet.projectId, sourceSha: packet.sourceSha, reportRequestId: packet.report.requestId, findingId: "finding-widening", meaning: "expected", note: "The executed instruction explicitly requests this widening.", frameIds: [frame.id], sourceIds: ["source-motion"], actor: "agent" });
  assert.match(flat(draw()), /Original proposed motion correction: Hold the framing instead of widening/);
  assert.match(flat(draw()), /Current recommendation: No action/);
  assert.match(flat(draw()), /Simulated filmmaker/); assert.match(flat(draw()), /The executed instruction explicitly requests this widening/);
  assert.equal(named(draw(), "Director quality review").props["data-quality-request-id"], packet.requestId, "a cached report's original request cannot replace the displayed replay request identity");
  assert.deepEqual(packet.report, original, "a corrected recommendation never edits its immutable critic observation");
});

test("reporting a missed visual observation binds its exact source and selected frame and remains unverified", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), packet = fixture(), requests = [];
  context.mock.method(globalThis, "fetch", async (url, init) => { requests.push(JSON.parse(init.body).quality); return Response.json({ ok: true, qualityReview: { ...packet, feedback: { applicable: true, assessments: [], events: [{ id: "missing-feedback", findingId: null, meaning: "missing-observation", note: "The shoulder straps are missing in this frame.", actor: "agent", createdAt: stamp, supersedesId: null }] } } }); });
  const draw = () => runtime.render(DirectorQualityReviewCard, { reading: packet });
  change(draw(), "Feedback note for missing-observation", "The shoulder straps are missing in this frame.");
  change(draw(), "Feedback author for missing-observation", "agent");
  await submit(named(draw(), "Report a missed observation")); assert.equal(requests.length, 0);
  change(draw(), "Frame for missing observation", frame.id);
  await submit(named(draw(), "Report a missed observation")); assert.equal(requests.length, 0);
  change(draw(), "Source for missing observation", "source-motion");
  await submit(named(draw(), "Report a missed observation"));
  assert.equal(requests.length, 1); assert.equal(requests[0].findingId, null); assert.equal(requests[0].meaning, "missing-observation");
  assert.deepEqual(requests[0].frameIds, [frame.id]); assert.deepEqual(requests[0].sourceIds, ["source-motion"]);
  assert.match(flat(draw()), /Reported missing observation.*unverified/);
  assert.equal(packet.report.findings.length, 1, "feedback is not fabricated model detection");
});

test("a missed authored payoff uses source-only feedback even when the movie report contains twenty sampled frames", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), packet = fixture(), requests = [];
  packet.report.frames = Array.from({ length: 20 }, (_, index) => index === 0 ? frame : ({ ...frame, id: `sample-${index}`, sourceFrame: 24 + index * 12, sourceSeconds: 1 + index / 2, movieSeconds: 5 + index / 2 }));
  packet.report.sources.push({ id: "source-story", kind: "story", sourcePath: "project.treatment", text: "The restored beacon shines over the tide.", sha256: "e".repeat(64), shotId: null, runId: null });
  context.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push(JSON.parse(init.body).quality);
    return Response.json({ ok: true, qualityReview: { ...packet, feedback: { applicable: true, assessments: [], events: [{ id: "missing-payoff", findingId: null, meaning: "missing-observation", note: "The authored sequence does not cover the light reaching the tide.", actor: "agent", createdAt: stamp, supersedesId: null }] } } });
  });
  const draw = () => runtime.render(DirectorQualityReviewCard, { reading: packet });
  change(draw(), "Feedback note for missing-observation", "The authored sequence does not cover the light reaching the tide.");
  change(draw(), "Feedback author for missing-observation", "agent");
  change(draw(), "Source for missing observation", "source-story");
  await submit(named(draw(), "Report a missed observation"));
  assert.equal(requests.length, 1); assert.deepEqual(requests[0].sourceIds, ["source-story"]); assert.deepEqual(requests[0].frameIds, []);
  assert.equal(requests[0].findingId, null); assert.equal(requests[0].meaning, "missing-observation");
  assert.match(flat(draw()), /Reported missing observation.*unverified/);
  assert.equal(packet.report.findings.length, 1, "source-only feedback cannot fabricate a model finding or sampled-pixel observation");
});

test("zero-frame coverage reports explicitly disclaim visual inspection even when complete", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review");
  const tree = runtime.render(DirectorQualityReviewCard, { reading: fixture({ coverage: true }) });
  assert.match(flat(tree), /Story coverage only/); assert.match(flat(tree), /No visual inspection was performed/);
  assert.match(flat(tree), /does not qualify the footage/);
  assert.equal(renderedNodes(tree, node => node.type === "button" && /accept|render|save (?:still|motion)/i.test(flat(node))).length, 0);
});

test("bare thumbs rate recommendation usefulness without adjudicating observations", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/quality-review"] }); context.after(() => runtime.dispose());
  const { DirectorQualityReviewCard } = await runtime.load("@/components/director/quality-review"), packet = fixture();
  packet.feedback.usefulness = { ledgerId: "existing-review-ledger", reward: -1, note: "This advice did not help." };
  const tree = runtime.render(DirectorQualityReviewCard, { reading: packet });
  assert.match(flat(tree), /Overall recommendation usefulness: Rated unhelpful.*This advice did not help/);
  assert.match(flat(tree), /Detection accuracy: Unassessed/);
  assert.match(flat(tree), /Current recommendation: Original proposal/);
  assert.ok(flat(tree).includes(packet.report.findings[0].observed));
});
