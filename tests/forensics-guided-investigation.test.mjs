import test from "node:test";
import assert from "node:assert/strict";
import { coverageFor, unexaminedIntervals } from "@/lib/forensics/investigation-map";
import { coverageTarget, investigationGuide } from "@/lib/forensics/investigation-guide";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { navigationView, detailFor, analyzers as navigationAnalyzers } from "./fixtures/video-navigation-view.mjs";

// Record shapes follow the native analyzers: every coverage finding names its stream in its scope.
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const art = n => ({ id: id(900 + n), sha256: String(n % 10).repeat(64), byteLength: 1000 + n, role: "encoded-original", storage: "originals", objectKey: String(n % 10).repeat(64) });
function caseWith(evidence, runs, extra = {}) {
  const experiments = [], receipts = [], attempts = [];
  runs.forEach((r, i) => {
    const spec = { id: id(100 + i), caseId: id(1), inputs: [{ evidenceId: r.evidence, artifact: art(1), role: "source", ordinal: 0 }], analyzer: { id: r.analyzer, version: "1" }, parameters: {} };
    experiments.push(spec);
    attempts.push({ id: id(300 + i), experimentId: spec.id, status: r.attempt ?? (r.receipt === false ? "queued" : "succeeded") });
    if (r.receipt !== false) receipts.push({ id: id(300 + i), caseId: id(1), experimentId: spec.id, attemptId: id(300 + i), analyzer: { id: r.analyzer, version: "1" }, completion: r.completion ?? "complete",
      findings: r.findings ?? [], outputs: [], inputs: [{ id: art(1).id }], limitations: [], sealedAt: `2026-11-01T00:00:${String(i).padStart(2, "0")}Z`, receiptSha256: String(i % 10).repeat(64),
      execution: { service: { error: r.code ? { code: r.code, message: "recorded" } : null } } });
  });
  return { case: { id: id(1), title: "Guided", status: extra.status ?? "open", createdAt: "2026-11-01T00:00:00.000Z" }, evidence, experiments, attempts, receipts, derivations: [], audit: [], acquisitions: [] };
}
const video = { id: id(11), caseId: id(1), originalFilename: "sintel_trailer.mp4", declaredMime: "video/mp4", receivedAt: "2026-11-01T00:00:00.000Z", original: art(1) };
const audio = { id: id(12), caseId: id(1), originalFilename: "segment.wav", declaredMime: "audio/wav", receivedAt: "2026-11-01T00:00:00.000Z", original: art(2) };
const image = { id: id(13), caseId: id(1), originalFilename: "frame.png", declaredMime: "image/png", receivedAt: "2026-11-01T00:00:00.000Z", original: art(3) };
const f = (name, value, scope = {}) => ({ id: name, name, kind: "measurement", value, unit: null, scope });
const tool = (id, extra = {}) => ({ id, label: { "video-navigation": "Video overview & navigation", "video-inspection": "Investigator video timeline", "video-window-inspection": "Exact long-video window", "video-timing": "Video Timing / Cadence", "visual-continuity": "Visual continuity measurements", "audio-navigation": "Audio overview & navigation", "audio-inspection": "Native audio inspection", container: "Container & streams", metadata: "Metadata", c2pa: "Content Credentials", "pixel-domain": "Pixel structure" }[id] ?? id, available: true, reason: null, ...extra });
const tools = ids => ids.map(i => typeof i === "string" ? tool(i) : tool(i[0], i[1]));
const ALL = ["video-navigation", "video-inspection", "video-window-inspection", "video-timing", "visual-continuity", "audio-navigation", "audio-inspection", "container", "metadata", "c2pa", "pixel-domain"];
const guide = (detail, evidenceId, extra = {}) => investigationGuide({ detail, evidenceId, tools: tools(ALL), inputLimit: () => undefined, findings: null, lineages: null, ...extra });
const nav = (count, stream = 0) => ({ evidence: video.id, analyzer: "video-navigation", findings: [f("navigation-source-index-frame-count", count, { streamIndex: stream })] });
const timing = (start, count, stream = 0, analyzer = "video-timing") => ({ evidence: video.id, analyzer, findings: [f("timing-selected-frame-count", count, { startOrdinal: start, frameCount: count, streamIndex: stream })] });

test("unexamined intervals are the exact complement of measured windows within the recorded extent, and UNKNOWN without one", () => {
  const d = caseWith([video], [nav(1253), timing(0, 16), timing(224, 10), timing(230, 8, 0, "video-inspection"), timing(1250, 3)]);
  const c = coverageFor(d, video.id);
  assert.deepEqual(unexaminedIntervals(c), [{ start: 16, end: 223 }, { start: 238, end: 1249 }]);
  const g = guide(d, video.id);
  assert.equal(g.unexamined.total, 208 + 1012);
  assert.equal(g.measured.covered + g.unexamined.total, 1253, "measured and unexamined partition the recorded extent exactly");
  assert.deepEqual(g.unexamined.targets.map(t => [t.start, t.end, t.basis, t.navigationReceiptId, t.sourceReceiptId]), [[16, 223, "unexamined", id(300), null], [238, 1249, "unexamined", id(300), null]]);
  const review = g.actions.find(a => a.kind === "review-interval");
  assert.equal(review.target.start, 16); assert.match(review.label, /16–223/); assert.match(review.detail, /nothing runs/);

  const unknown = caseWith([video], [timing(0, 16)]);
  assert.equal(unexaminedIntervals(coverageFor(unknown, video.id)), null);
  const ug = guide(unknown, video.id);
  assert.equal(ug.unexamined.known, false); assert.equal(ug.measured.extent, null);
  assert.equal(ug.actions[0].kind, "run-instrument"); assert.equal(ug.actions[0].analyzerId, "video-navigation");
  assert.match(ug.actions[0].detail, /whole-stream extent/); assert.match(ug.actions[0].detail, /nothing runs until you use its own run control/);
  assert.ok(!ug.actions.some(a => a.kind === "review-interval"), "no interval is called unexamined without a recorded extent");
});

test("a window measured on another stream is neither drawn on the index axis nor navigable", () => {
  const d = caseWith([video], [nav(1253, 0), timing(0, 16, 1)]);
  const c = coverageFor(d, video.id);
  assert.deepEqual(c.tracks.find(t => t.id === "measured").intervals, []);
  assert.match(c.unplaced[0].reason, /stream 1; the navigation index covers stream 0/);
  assert.deepEqual(unexaminedIntervals(c), [{ start: 0, end: 1252 }], "another stream's measurement does not examine this one");
  const foreign = { start: 0, end: 15, receiptId: id(301), analyzerId: "video-timing", label: "", findingName: "", streamIndex: 1 };
  assert.equal(coverageTarget(video.id, c, foreign, "measured", foreign), null);
  assert.equal(coverageTarget(video.id, c, { start: 1250, end: 1253 }, "unexamined"), null, "a span past the recorded extent is not navigable");
  const own = coverageTarget(video.id, c, { start: 4, end: 9 }, "unexamined");
  assert.deepEqual([own.kind, own.start, own.end, own.streamIndex, own.navigationReceiptId], ["video", 4, 9, 0, id(300)]);
});

test("audio coverage targets carry exact sample coordinates and the retained listening window is not a measurement", () => {
  const d = caseWith([audio], [
    { evidence: audio.id, analyzer: "audio-navigation", findings: [f("audio-navigation-decoded-sample-frames", 1323000, { streamIndex: 0 }), f("audio-navigation-selected-sample-frames", 64000, { startSample: 0, sampleCount: 64000, streamIndex: 0 })] },
    { evidence: audio.id, analyzer: "audio-inspection", findings: [f("audio-selected-sample-frames", 262144, { startSample: 441000, sampleCount: 262144, streamIndex: 0 })] },
  ]);
  const c = coverageFor(d, audio.id), g = guide(d, audio.id);
  assert.deepEqual(g.unexamined.gaps, [{ start: 0, end: 440999 }, { start: 703144, end: 1322999 }], "the listening window does not count as examined");
  const listening = c.tracks.find(t => t.id === "selected").intervals[0], measured = c.tracks.find(t => t.id === "measured").intervals[0];
  assert.deepEqual(coverageTarget(audio.id, c, listening, "listening", listening), { evidenceId: audio.id, kind: "audio", start: 0, end: 63999, streamIndex: 0, navigationReceiptId: id(300), sourceReceiptId: id(300), analyzerId: "audio-navigation", basis: "listening" });
  assert.deepEqual([coverageTarget(audio.id, c, measured, "measured", measured).start, coverageTarget(audio.id, c, measured, "measured", measured).sourceReceiptId], [441000, id(301)]);
});

test("each unresolved state explains itself and offers only a valid next action", () => {
  const d = caseWith([video], [
    nav(400),
    { evidence: video.id, analyzer: "video-timing", completion: "failed", code: "decode-error" },
    { evidence: video.id, analyzer: "c2pa", completion: "failed", code: "unsupported-format" },
    { evidence: video.id, analyzer: "container", receipt: false, attempt: "running" },
  ]);
  const g = investigationGuide({ detail: d, evidenceId: video.id, tools: tools(["video-navigation", "video-inspection", "video-timing", "visual-continuity", "container", ["metadata", { available: false, reason: "Analyzer service unavailable" }], "c2pa"]), inputLimit: id => id === "video-inspection" ? 10 : undefined, findings: null, lineages: null });
  const row = id => g.instruments.find(i => i.analyzerId === id);
  assert.equal(row("video-timing").state, "failed"); assert.match(row("video-timing").explanation, /without a complete result \(decode-error\)/); assert.equal(row("video-timing").next.kind, "open-analysis"); assert.equal(row("video-timing").next.receiptId, id(301));
  assert.equal(row("c2pa").state, "unsupported"); assert.match(row("c2pa").explanation, /cannot process this source \(unsupported-format\)\. Running it again on the same bytes will not change that/); assert.equal(row("c2pa").next.label, "Review the refusal receipt");
  assert.equal(row("container").state, "running"); assert.equal(row("container").next.kind, "run-controls");
  assert.equal(row("metadata").state, "not-run"); assert.equal(row("metadata").next, null); assert.match(row("metadata").explanation, /Unavailable: Analyzer service unavailable/);
  assert.equal(row("video-inspection").next, null, "over its input limit: no run is offered"); assert.match(row("video-inspection").explanation, /exceeds this instrument's 10 B input limit/);
  assert.equal(row("visual-continuity").next, null, "its prerequisite is over the size limit too, so nothing is offered");
  assert.match(row("visual-continuity").explanation, /completed Investigator video timeline receipt, and none exists yet/);
  assert.equal(g.actions[0].kind, "run-controls", "an active inspection is surfaced first");
  assert.equal(row("video-window-inspection").state, "not-run"); assert.equal(row("video-window-inspection").next, null, "F7.4 is listed for every video but not offered when the service does not declare it");
  assert.match(row("video-window-inspection").explanation, /does not offer this instrument/);
  assert.deepEqual(g.counts, { completed: 1, unsupported: 1, failed: 1, running: 1, "not-run": 4 });

  const closed = guide(caseWith([video], [nav(400)], { status: "closed" }), video.id);
  assert.ok(closed.instruments.filter(i => i.state === "not-run").every(i => i.next === null && /case is closed/.test(i.explanation)));
  assert.ok(!closed.actions.some(a => a.kind === "run-instrument" || a.kind === "create-finding"), "a closed case offers no new inspection or record");
  const prereq = guide(caseWith([video], [nav(400)]), video.id);
  assert.equal(prereq.instruments.find(i => i.analyzerId === "visual-continuity").next.analyzerId, "video-inspection", "the valid next action for visual continuity is its prerequisite");
});

test("images state no region coverage; compare, finding and report actions follow the records", () => {
  const d = caseWith([image, { ...image, id: id(14), originalFilename: "frame-q50.jpg", declaredMime: "image/jpeg", original: art(4) }], [
    { evidence: image.id, analyzer: "container", findings: [] },
    { evidence: image.id, analyzer: "pixel-domain", completion: "failed", code: "pixel-bound" },
  ]);
  const g = guide(d, image.id);
  assert.equal(g.measured.unit, null); assert.equal(g.unexamined.known, false);
  assert.ok(!g.actions.some(a => a.kind === "review-interval"));
  assert.deepEqual(g.actions.filter(a => ["create-finding", "continue-report"].includes(a.kind)).map(a => a.label), ["Record a finding", "Continue to the report"]);
  assert.ok(!g.actions.some(a => a.kind === "compare"), "no comparison without a declared relation");
  const lineage = { status: "CURRENT", event: { id: id(70) }, declaration: { source: { evidenceId: image.id }, target: { evidenceId: id(14) }, operation: { name: "JPEG re-encode q50" } } };
  const withLineage = guide(d, image.id, { lineages: [lineage, { ...lineage, status: "SUPERSEDED" }], findings: [{ status: "CURRENT", record: { kind: "finding" } }, { status: "SUPERSEDED", record: { kind: "finding" } }] });
  assert.equal(withLineage.actions.find(a => a.kind === "compare").label, "Compare with frame-q50.jpg");
  assert.equal(withLineage.actions.find(a => a.kind === "continue-report").label, "Continue to the report · 1 current finding");
  assert.deepEqual(guide(caseWith([image], []), image.id).actions.filter(a => ["create-finding", "continue-report", "open-analysis"].includes(a.kind)), [], "nothing to open, cite or report before a completed receipt exists");
});

// Component boundary: every guide and coverage action is navigation. The fetch stub fails the test on any non-GET.
const hook = "@/components/rnd/forensics/use-analyst-workspace";
const clientModules = [hook, "@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-primitives", "@/components/rnd/forensics/analyst-panels", "@/components/rnd/forensics/investigation-guide", "@/components/rnd/forensics/coverage-map", "@/components/rnd/forensics/use-known-lineages"];
const registry = ALL.map(id => ({ id, label: tool(id).label, description: id, available: true, reason: null, resources: {}, capabilities: {}, defaultParameters: {} }));
async function harness(detail) {
  const previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url); calls.push({ url, init }); assert.ok(!init.method || init.method === "GET", `Unexpected mutation ${url}`);
    if (url === "/api/forensics/cases") return Response.json({ cases: [detail.case] });
    if (url === "/api/forensics/analyzers") return Response.json({ service: { available: true, reason: null }, analyzers: registry });
    if (url === `/api/forensics/cases/${detail.case.id}`) return Response.json(detail);
    if (url === `/api/forensics/cases/${detail.case.id}/investigation`) return Response.json({ investigation: { schema: "forensic-case-investigation-view/v1", caseId: detail.case.id, questions: [], findings: [] } });
    if (url === `/api/forensics/cases/${detail.case.id}/lineage`) return Response.json({ lineages: [] });
    throw Error(`Unexpected read ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  const { useAnalystWorkspace } = await runtime.load(hook), { ContextInspector } = await runtime.load("@/components/rnd/forensics/analyst-panels"), { CoverageMap } = await runtime.load("@/components/rnd/forensics/coverage-map");
  let state, pane = "inspector";
  function Probe() { state = useAnalystWorkspace(); return state.detail ? { type: pane === "coverage" ? CoverageMap : ContextInspector, props: { workspace: state } } : null; }
  const draw = () => runtime.render(Probe, {});
  return { calls, get state() { return state; }, draw, show(p) { pane = p; }, async flush() { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = previous; } };
}
const buttons = (tree, match) => renderedNodes(tree, n => (n.type === "button" || n.props.role === "button") && match.test(renderedText(n) + " " + (n.props["aria-label"] ?? "")));

test("the Guide answers the five questions and its actions navigate without admitting jobs or writing records", async () => {
  const d = caseWith([video], [nav(1253), timing(0, 16), timing(224, 10)]);
  const h = await harness(d);
  try {
    let tree = await h.flush();
    assert.equal(h.state.inspectorTab, "guide", "the inspector opens on the Guide");
    const text = renderedText(tree).replace(/\s+/g, " ");
    for (const heading of ["WHAT THIS IS", "NEXT", "MEASURED", "NOT YET EXAMINED", "ANALYSES · 2 OF 8 COMPLETED"]) assert.ok(text.includes(heading), heading);
    assert.match(text, /26 frames in 2 windows · 2\.1% of 1,253/); assert.match(text, /1,227 frames in 2 gaps/);
    await clickRendered(buttons(tree, /^Inspect unexamined frames 16–223/)[0]); tree = await h.flush();
    assert.deepEqual([h.state.tab, h.state.tool.id, h.state.selectedReceipt, h.state.coverageFocus.start, h.state.coverageFocus.end, h.state.coverageFocus.basis], ["analyze", "video-navigation", id(300), 16, 223, "unexamined"]);
    h.state.setInspectorTab("guide"); tree = await h.flush();
    await clickRendered(buttons(tree, /^Prepare Container & streams/)[0]); tree = await h.flush();
    assert.deepEqual([h.state.tab, h.state.tool.id], ["analyze", "container"], "Prepare opens the instrument only");
    await clickRendered(buttons(tree, /^Record a finding/)[0]); await h.flush();
    assert.deepEqual([h.state.findingDraft.selection, h.state.findingDraft.source.evidenceId, h.state.findingDraft.source.artifact.sha256], [null, video.id, video.original.sha256], "a source-level finding opens the existing drawer");
    assert.deepEqual(h.calls.filter(c => c.init.method && c.init.method !== "GET"), []);
    assert.ok(!h.calls.some(c => c.url.includes("/experiments") || c.url.includes("/reports") || c.url.includes("/exports")));
  } finally { h.dispose(); }
});

test("selecting a measured window on the coverage map opens the viewer at its exact recorded start with its source receipt", async () => {
  const d = caseWith([video], [nav(1253), timing(224, 10)]);
  const h = await harness(d);
  try {
    h.show("coverage"); let tree = await h.flush();
    const window = buttons(tree, /video-timing · ordinals 224–233 · 10 measured\. Show in the viewer; source receipt/);
    assert.equal(window.length, 1);
    await clickRendered(window[0]); tree = await h.flush();
    assert.deepEqual([h.state.tab, h.state.tool.id, h.state.coverageFocus.start, h.state.coverageFocus.end, h.state.coverageFocus.sourceReceiptId, h.state.coverageFocus.navigationReceiptId, h.state.coverageFocus.basis], ["analyze", "video-navigation", 224, 233, id(301), id(300), "measured"]);
    h.show("coverage"); tree = await h.flush();
    const gaps = buttons(tree, /^Inspect in viewer/);
    assert.equal(gaps.length, 2, "each unexamined interval has an exact review action");
    await clickRendered(gaps[1]); await h.flush();
    assert.deepEqual([h.state.coverageFocus.start, h.state.coverageFocus.end, h.state.coverageFocus.sourceReceiptId], [234, 1252, null]);
    assert.deepEqual(h.calls.filter(c => c.init.method && c.init.method !== "GET"), []);
  } finally { h.dispose(); }
});

test("the video viewer applies a coverage focus once: exact index row, verified-window receipt and an explicit banner, never staging", async () => {
  const view = navigationView(), detail = detailFor(view), previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET"); if (String(url) === `/api/forensics/video-navigation/${view.receipt.id}?caseId=${detail.case.id}`) return Response.json(view); throw Error(`Unexpected read ${url}`); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/forensics/video-navigation-workbench", "@/components/rnd/forensics/video-inspection-workbench"] });
  try {
    const { VideoNavigationWorkbench } = await runtime.load("@/components/rnd/forensics/video-navigation-workbench");
    const staged = [], viewed = [], focus = { token: "t1", evidenceId: view.evidence.id, kind: "video", start: 240, end: 249, streamIndex: 0, navigationReceiptId: view.receipt.id, sourceReceiptId: id(77), analyzerId: "video-timing", basis: "measured" };
    const props = { detail, evidenceId: view.evidence.id, analyzers: navigationAnalyzers(), refresh: async () => {}, onViewReceipt: r => viewed.push(r), onStageInspection: s => staged.push(s), coverageFocus: focus };
    const render = () => runtime.render(VideoNavigationWorkbench, props), flush = async () => { for (let i = 0; i < 6; i++) { render(); await runtime.flushEffects(); } return render(); };
    let tree = await flush();
    const ordinal = renderedNodes(tree, n => n.props["aria-label"] === "Provisional source index ordinal")[0];
    assert.equal(ordinal.props.value, 240, "positioned at the exact recorded start row");
    const banner = renderedNodes(tree, n => n.props["aria-label"] === "Recorded coverage position")[0], text = renderedText(banner).replace(/\s+/g, " ");
    assert.match(text, /Measured window · video-timing receipt 00000000/); assert.match(text, /Decoded frame ordinals 240–249 \(10 frames\)/); assert.match(text, /only the receipt verifies native frame identity/);
    await clickRendered(renderedNodes(banner, n => n.type === "button" && /^Open source receipt/.test(renderedText(n)))[0]);
    assert.deepEqual(viewed, [id(77)]);
    renderedNodes(tree, n => n.props["aria-label"] === "Provisional source index ordinal")[0].props.onChange({ target: { value: "12" } }); tree = await flush();
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Provisional source index ordinal")[0].props.value, 12, "a consumed focus is not reapplied over the analyst's own choice");
    props.coverageFocus = { ...focus, token: "t2", streamIndex: 3 }; tree = await flush();
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Provisional source index ordinal")[0].props.value, 12, "a span on another stream does not move the display");
    assert.match(renderedText(renderedNodes(tree, n => n.props["aria-label"] === "Recorded coverage position")[0]), /on stream 3; this navigation index covers stream 0\. The display was not moved/);
    assert.deepEqual(staged, []); assert.deepEqual(calls.filter(c => c.init.method && c.init.method !== "GET"), []);
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});
