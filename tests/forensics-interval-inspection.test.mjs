import test from "node:test";
import assert from "node:assert/strict";
import { coverageFor, instrumentStatus, unexaminedIntervals, unionLength } from "@/lib/forensics/investigation-map";
import { investigationGuide } from "@/lib/forensics/investigation-guide";
import { checkInspectionWindow, intervalActivity, intervalInspections, navigationSampleRate, planIntervalInspection } from "@/lib/forensics/interval-inspection";
import { parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
const flat = node => renderedText(node).replace(/\s+/g, " ").replace(/ – /g, "–");
import { navigationView, detailFor, analyzers as navigationAnalyzers } from "./fixtures/video-navigation-view.mjs";

// Record shapes follow the native analyzers: coverage findings name their stream and start in their scope,
// and frozen specifications carry the analyzer's own parameters.
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const art = n => ({ id: id(900 + n), sha256: String(n % 10).repeat(64), byteLength: 1000 + n, role: "encoded-original", storage: "originals", objectKey: String(n % 10).repeat(64) });
const video = { id: id(11), caseId: id(1), originalFilename: "sintel_trailer.mp4", declaredMime: "video/mp4", receivedAt: "2026-11-01T00:00:00.000Z", original: art(1) };
const audio = { id: id(12), caseId: id(1), originalFilename: "segment.wav", declaredMime: "audio/wav", receivedAt: "2026-11-01T00:00:00.000Z", original: art(2) };
const f = (name, value, scope = {}) => ({ id: name, name, kind: "measurement", value, unit: null, scope });
const WORKER = "Forensic validation or execution failed; no unverified output was sealed.";
function caseWith(evidence, runs, extra = {}) {
  const experiments = [], receipts = [], attempts = [];
  runs.forEach((r, i) => {
    const spec = { id: id(100 + i), caseId: id(1), specSha256: String(i % 10).repeat(64), inputs: [{ evidenceId: r.evidence, artifact: r.evidence === audio.id ? audio.original : video.original, role: "source", ordinal: 0 }], analyzer: { id: r.analyzer, version: "1" }, parameters: r.parameters ?? {} };
    experiments.push(spec);
    attempts.push({ id: id(300 + i), experimentId: spec.id, jobId: id(500 + i), status: r.attempt ?? (r.receipt === false ? "queued" : r.completion === "failed" ? "failed" : "succeeded"), updatedAt: `2026-11-01T00:01:${String(i).padStart(2, "0")}Z` });
    if (r.receipt !== false) receipts.push({ id: id(700 + i), caseId: id(1), experimentId: spec.id, attemptId: id(300 + i), analyzer: { id: r.analyzer, version: "1", implementationSha256: "a".repeat(64) }, environmentSha256: "b".repeat(64), completion: r.completion ?? "complete",
      findings: r.findings ?? [], outputs: [], inputs: [{ id: (r.evidence === audio.id ? audio : video).original.id }], limitations: ["Recorded limitation."], sealedAt: `2026-11-01T00:00:${String(i).padStart(2, "0")}Z`, receiptSha256: String(i % 10).repeat(64),
      execution: r.code ? { service: { error: { code: r.code, message: "recorded" } } } : r.completion === "failed" ? { outcome: "failed", detail: r.detail ?? WORKER, launch: null, preparation: null, application: null } : { service: { error: null } } });
  });
  return { case: { id: id(1), title: "Interval", status: extra.status ?? "open", createdAt: "2026-11-01T00:00:00.000Z" }, evidence, experiments, attempts, receipts, derivations: [], audit: [], acquisitions: [] };
}
const nav = (count, stream = 0) => ({ evidence: video.id, analyzer: "video-navigation", findings: [f("navigation-source-index-frame-count", count, { streamIndex: stream })] });
const vparams = (start, count, stream = 0) => ({ version: "video-inspection/v1", streamIndex: stream, startOrdinal: start, frameCount: count });
const measured = (start, count, stream = 0, analyzer = "video-inspection", recorded = count) => ({ evidence: video.id, analyzer, parameters: { ...vparams(start, count, stream), ...(analyzer === "video-timing" ? { version: "video-timing/v1" } : {}) }, findings: [f("timing-selected-frame-count", recorded, { startOrdinal: start, frameCount: recorded, streamIndex: stream }), { ...f("timing-tampering", "UNKNOWN"), kind: "unknown" }] });
const queued = (start, count, stream = 0) => ({ evidence: video.id, analyzer: "video-inspection", parameters: vparams(start, count, stream), receipt: false });
const failed = (start, count, detail) => ({ evidence: video.id, analyzer: "video-inspection", parameters: vparams(start, count), completion: "failed", detail, findings: [] });
const tool = (available = true, reason = null) => ({ id: "video-inspection", label: "Investigator video timeline", available, reason });
const axis = (extent, extra = {}) => ({ evidenceId: video.id, kind: "video", extent, streamIndex: 0, navigationReceiptId: id(700), sampleRate: null, width: 1920, height: 1080, ...extra });
const plan = (detail, sel, extra = {}) => planIntervalInspection({ detail, axis: axis(extra.extent ?? 1253, extra.axis), selection: sel, tool: extra.tool ?? tool(), inputLimit: extra.inputLimit });

test("the proposed window is the first unexamined one F7.2 accepts, within its limits, the recorded extent and its ordinal reach", () => {
  const d = caseWith([video], [nav(1253), measured(0, 16, 0, "video-timing")]);
  const p = plan(d, { start: 16, end: 1252 });
  assert.deepEqual([p.analyzerId, p.proposal, p.refusal, p.blocked], ["video-inspection", { start: 16, count: 16 }, null, null]);
  const ok = checkInspectionWindow(p, coverageFor(d, video.id), "16", "16");
  assert.deepEqual(ok.parameters, { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 16, frameCount: 16 });
  assert.deepEqual(parseForensicAnalyzerParameters("video-inspection", ok.parameters), ok.parameters, "the admission parser accepts the exact window the panel would submit");
  assert.equal(ok.alreadyMeasured, 0);
  const overlap = checkInspectionWindow(p, coverageFor(d, video.id), "10", "8");
  assert.deepEqual([overlap.ok, overlap.alreadyMeasured, overlap.outsideSelection], [true, 6, true], "an overlapping window is allowed and its already measured frames are stated");
  for (const [start, count, reason] of [["16", "17", /measures 2–16 contiguous frames/], ["16", "1", /measures 2–16/], ["1245", "16", /past the last recorded position 1,252.*No shorter window is substituted/], ["1e3", "4", /whole numbers/], ["-1", "4", /whole numbers/]])
    assert.match(checkInspectionWindow(p, coverageFor(d, video.id), start, count).reason, reason, `${start}+${count}`);

  const tail = caseWith([video], [nav(20), measured(0, 16), measured(16, 3)]);
  assert.deepEqual(plan(tail, { start: 19, end: 19 }, { extent: 20 }).proposal, { start: 18, count: 2 }, "a one-frame gap extends backward over a measured frame instead of shrinking below the minimum");

  const long = caseWith([video], [nav(20000), measured(0, 16)]);
  assert.deepEqual(plan(long, { start: 16, end: 19999 }, { extent: 20000 }).proposal, { start: 16, count: 16 });
  const beyond = plan(long, { start: 9000, end: 19999 }, { extent: 20000 });
  assert.equal(beyond.proposal, null); assert.match(beyond.refusal, /9,000–19,999 lie beyond the instrument's reach\. F7\.2 decodes continuously from source start .* ordinal 8,191\. They remain unexamined/);
  assert.deepEqual(plan(long, { start: 8185, end: 9000 }, { extent: 20000 }).proposal, { start: 8185, count: 7 }, "a gap straddling the reach is proposed only up to ordinal 8191");
  assert.match(checkInspectionWindow(plan(long, { start: 8000, end: 9000 }, { extent: 20000 }), coverageFor(long, video.id), "8180", "16").reason, /end at 8,195\. F7\.2 decodes continuously/);
});

test("audio windows use exact sample coordinates and F10.1's 2,880,000-sample / 60-second prefix reach at the recorded rate", () => {
  const d = caseWith([audio], [
    { evidence: audio.id, analyzer: "audio-navigation", findings: [f("audio-navigation-decoded-sample-frames", 1323000, { streamIndex: 0 }), f("audio-navigation-coverage", { decodedSampleFrames: 1323000, occupiedDurationSeconds: { numerator: "30", denominator: "1" } }, { streamIndex: 0 })] },
    { evidence: audio.id, analyzer: "audio-inspection", parameters: { version: "audio-inspection/v1", streamIndex: 0, startSample: 0, sampleCount: 262144, videoStreamIndex: null }, findings: [f("audio-selected-sample-frames", 262144, { startSample: 0, sampleCount: 262144, streamIndex: 0 })] },
  ]);
  assert.equal(navigationSampleRate(d, audio.id), 44100, "frames over the exact occupied duration");
  const audioAxis = { evidenceId: audio.id, kind: "audio", extent: 1323000, streamIndex: 0, navigationReceiptId: id(700), sampleRate: 44100, channels: 2 };
  const audioTool = { id: "audio-inspection", label: "Native audio inspection", available: true, reason: null };
  const p = planIntervalInspection({ detail: d, axis: audioAxis, selection: { start: 262144, end: 1322999 }, tool: audioTool, inputLimit: undefined });
  assert.deepEqual([p.proposal, p.reach.last], [{ start: 262144, count: 262144 }, 2645999]);
  const ok = checkInspectionWindow(p, coverageFor(d, audio.id), "262144", "262144");
  assert.deepEqual(ok.parameters, { version: "audio-inspection/v1", streamIndex: 0, startSample: 262144, sampleCount: 262144, videoStreamIndex: null });
  assert.deepEqual(parseForensicAnalyzerParameters("audio-inspection", ok.parameters), ok.parameters);
  assert.match(checkInspectionWindow(p, coverageFor(d, audio.id), "262144", "262145").reason, /measures 2–262,144 contiguous sample frames/);

  const slow = { ...audioAxis, extent: 2400000, sampleRate: 8000 };
  const late = planIntervalInspection({ detail: d, axis: slow, selection: { start: 480000, end: 2399999 }, tool: audioTool, inputLimit: undefined });
  assert.equal(late.proposal, null); assert.match(late.refusal, /60 s of decoded output \(480,000 at 8,000 Hz\).*end at or before sample 479,999/);
  assert.deepEqual(planIntervalInspection({ detail: d, axis: slow, selection: { start: 400000, end: 2399999 }, tool: audioTool, inputLimit: undefined }).proposal, { start: 400000, count: 80000 });
  assert.match(planIntervalInspection({ detail: d, axis: { ...audioAxis, sampleRate: null }, selection: { start: 262144, end: 1322999 }, tool: audioTool, inputLimit: undefined }).refusal, /sample rate is not recorded/);
});

test("availability, case state, input limit and an active inspection block the action; another stream or unsupported geometry refuses the interval", () => {
  const d = caseWith([video], [nav(1253), measured(0, 16)]);
  const sel = { start: 16, end: 1252 };
  assert.match(plan(d, sel, { tool: tool(false, "Analyzer service unavailable.") }).blocked, /F7\.2 · video-inspection\/v1 is unavailable: Analyzer service unavailable\./);
  assert.deepEqual(plan(d, sel, { tool: tool(false) }).proposal, { start: 16, count: 16 }, "the window stays visible while the action is blocked");
  assert.match(plan(caseWith([video], [nav(1253)], { status: "closed" }), sel).blocked, /case is closed/);
  assert.match(plan(d, sel, { inputLimit: 10 }).blocked, /exceeds F7\.2 · video-inspection\/v1's 10-byte input limit/);
  assert.match(plan(caseWith([video], [nav(1253), queued(16, 16)]), sel).blocked, /already queued or running/);
  assert.match(plan(d, sel, { axis: { streamIndex: 1 } }).refusal, /covers stream 0; this viewer shows stream 1/);
  assert.match(plan(d, sel, { axis: { width: 4096, height: 2160 } }).refusal, /4096 × 2160\. F7\.2 accepts 16–4096 pixels per side and at most 4,194,304 pixels/);
  assert.match(plan(d, { start: 16, end: 1253 }).refusal, /not inside the recorded 1,253-position extent/);
});

test("queued and failed inspections add no coverage; a completed receipt adds exactly the window it records; another stream adds nothing", () => {
  const base = [nav(1253), measured(0, 16, 0, "video-timing")];
  const before = unexaminedIntervals(coverageFor(caseWith([video], base), video.id));
  const pending = caseWith([video], [...base, queued(16, 16)]);
  const [row] = intervalInspections(pending, video.id, "video").filter(r => r.analyzerId === "video-inspection");
  assert.deepEqual([row.phase, row.requested, row.measured, row.receipt], ["active", { start: 16, end: 31, count: 16, streamIndex: 0 }, null, null]);
  assert.deepEqual(unexaminedIntervals(coverageFor(pending, video.id)), before, "a queued request is not coverage");
  assert.deepEqual(intervalActivity(pending, video.id).active.map(r => r.requested), [{ start: 16, end: 31, count: 16, streamIndex: 0 }]);
  const g = investigationGuide({ detail: pending, evidenceId: video.id, tools: [{ ...tool(), id: "video-inspection" }], inputLimit: () => undefined, findings: null, lineages: null });
  assert.deepEqual(g.inspections.active, [{ start: 16, end: 31, status: "queued" }]);

  const refused = caseWith([video], [...base, failed(16, 16, "Output validation refused the analyzer result.")]);
  const [bad] = intervalInspections(refused, video.id, "video").filter(r => r.analyzerId === "video-inspection");
  assert.deepEqual([bad.phase, bad.measured, bad.failure.detail], ["failed", null, "Output validation refused the analyzer result."]);
  assert.deepEqual(unexaminedIntervals(coverageFor(refused, video.id)), before, "a failed inspection is not coverage");
  assert.equal(intervalActivity(refused, video.id).unsuccessful.length, 1);

  const done = caseWith([video], [...base, measured(16, 16)]);
  assert.deepEqual(unexaminedIntervals(coverageFor(done, video.id)), [{ start: 32, end: 1252 }], "coverage grows by exactly the 16 recorded frames");
  assert.equal(unionLength(coverageFor(done, video.id).tracks.find(t => t.id === "measured").intervals), 32);
  const short = caseWith([video], [...base, measured(16, 16, 0, "video-inspection", 12)]);
  const [s] = intervalInspections(short, video.id, "video").filter(r => r.analyzerId === "video-inspection");
  assert.deepEqual([s.requested.count, s.measured.count], [16, 12]);
  assert.deepEqual(unexaminedIntervals(coverageFor(short, video.id)), [{ start: 28, end: 1252 }], "the receipt's recorded count, not the request, is coverage");

  const other = caseWith([video], [...base, measured(16, 16, 1), queued(40, 16, 1)]);
  assert.deepEqual(unexaminedIntervals(coverageFor(other, video.id)), before, "a window measured on another stream examines nothing here");
  assert.deepEqual(intervalActivity(other, video.id).active, [], "another stream's request is not drawn on this axis");
  const overlapping = caseWith([video], [...base, measured(16, 16), measured(24, 16)]);
  assert.equal(intervalActivity(overlapping, video.id).remeasured, 8 + 0, "frames 24–31 measured twice are counted once");
  assert.deepEqual(unexaminedIntervals(coverageFor(overlapping, video.id)), [{ start: 40, end: 1252 }]);
});

test("another window's refusal or cancellation does not mark a windowed instrument unsupported once a window completed", () => {
  const refusedStream1 = { evidence: video.id, analyzer: "video-inspection", parameters: vparams(16, 16, 1), completion: "failed", code: "unsupported-stream", findings: [] };
  const d = caseWith([video], [nav(1253), measured(16, 16), refusedStream1, failed(32, 16, "Cancelled before service launch.")]);
  const row = instrumentStatus(d, video.id).find(r => r.analyzerId === "video-inspection");
  assert.deepEqual([row.state, row.receipt.id, row.otherWindows, row.code], ["completed", id(701), 2, null], "the state is read from the completed window, with the other windows counted");
  const g = investigationGuide({ detail: d, evidenceId: video.id, tools: [{ ...tool(), id: "video-inspection" }], inputLimit: () => undefined, findings: null, lineages: null });
  assert.match(g.instruments.find(i => i.analyzerId === "video-inspection").explanation, /recorded findings in receipt 00000000\. 2 other windows of this instrument failed or were refused; they add no coverage\./);
  const only = instrumentStatus(caseWith([video], [nav(1253), refusedStream1]), video.id).find(r => r.analyzerId === "video-inspection");
  assert.deepEqual([only.state, only.code, only.otherWindows], ["unsupported", "unsupported-stream", 0], "without a completed window the refusal remains the recorded state");
  const container = instrumentStatus(caseWith([video], [{ evidence: video.id, analyzer: "container", findings: [] }, { evidence: video.id, analyzer: "container", completion: "failed", code: "parser-diagnostic", findings: [] }]), video.id).find(r => r.analyzerId === "container");
  assert.equal(container.state, "failed", "a whole-file instrument still reports its latest attempt");
});

test("a refused navigation reader leaves the extent UNKNOWN, nothing targetable, and the guide states the recorded refusal", () => {
  const d = caseWith([audio], [
    { evidence: audio.id, analyzer: "audio-navigation", completion: "failed", findings: [] },
    { evidence: audio.id, analyzer: "audio-inspection", parameters: { version: "audio-inspection/v1", streamIndex: 0, startSample: 0, sampleCount: 262144, videoStreamIndex: null }, findings: [f("audio-selected-sample-frames", 262144, { startSample: 0, sampleCount: 262144, streamIndex: 0 })] },
  ]);
  d.receipts[0].execution = { service: { error: { code: "audio-navigation-unsupported", message: "recorded" } } };
  const g = investigationGuide({ detail: d, evidenceId: audio.id, tools: [{ id: "audio-navigation", label: "Audio overview & navigation", available: true, reason: null }, { id: "audio-inspection", label: "Native audio inspection", available: true, reason: null }], inputLimit: () => undefined, findings: null, lineages: null });
  assert.equal(g.unexamined.known, false); assert.equal(navigationSampleRate(d, audio.id), null);
  assert.match(g.unexamined.extentRefusal, /Audio overview & navigation recorded that it could not process this source \(audio-navigation-unsupported\), so no whole-stream extent exists/);
  assert.ok(!g.actions.some(a => a.kind === "review-interval"), "no interval is offered without a recorded extent");
});

test("the guide says Inspect only when F7.2 can reach and run the first gap, and says why not otherwise", () => {
  const tools = available => [{ id: "video-navigation", label: "Video overview & navigation", available: true, reason: null }, { ...tool(available), id: "video-inspection" }];
  const guide = (detail, available = true) => investigationGuide({ detail, evidenceId: video.id, tools: tools(available), inputLimit: () => undefined, findings: null, lineages: null }).actions.find(a => a.kind === "review-interval");
  const d = caseWith([video], [nav(1253), measured(0, 16)]);
  assert.match(guide(d).label, /^Inspect unexamined frames 16–1,252$/); assert.match(guide(d).detail, /F7\.2 · video-inspection\/v1 prepared for a bounded window; nothing runs until you choose Inspect selected interval/);
  assert.match(guide(d, false).label, /^Review unexamined/); assert.match(guide(d, false).detail, /No inspection is offered: F7\.2 · video-inspection\/v1 is unavailable/);
  const reached = caseWith([video], [nav(20000), measured(0, 8192)]);
  assert.match(guide(reached).label, /^Review unexamined frames 8,192–19,999/); assert.match(guide(reached).detail, /ordinal 8,191/);
});

// The panel inside the real video viewer: selection renders a proposal and never submits; only the explicit action calls the workspace's admission.
test("the video viewer opens the interval panel beside the player; only Inspect selected interval submits, once, with the exact window", async () => {
  const view = navigationView(), detail = detailFor(view), previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET", `Unexpected mutation ${url}`); if (String(url) === `/api/forensics/video-navigation/${view.receipt.id}?caseId=${detail.case.id}`) return Response.json(view); throw Error(`Unexpected read ${url}`); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/forensics/video-navigation-workbench", "@/components/rnd/forensics/video-inspection-workbench", "@/components/rnd/forensics/interval-inspection-panel", "@/components/rnd/forensics/analyst-tools"] });
  try {
    const { VideoNavigationWorkbench } = await runtime.load("@/components/rnd/forensics/video-navigation-workbench");
    const inspected = [], cited = [], focused = [], dismissed = [];
    const actions = { inspect: async (a, p) => { inspected.push([a, p]); }, cancel: async () => {}, openReceipt: () => {}, review: () => {}, focus: t => focused.push(t), cite: (r, ids) => cited.push([r, ids]), report: () => {} };
    const focus = { token: "t1", evidenceId: view.evidence.id, kind: "video", start: 240, end: 399, streamIndex: 0, navigationReceiptId: view.receipt.id, sourceReceiptId: null, analyzerId: null, basis: "unexamined" };
    const props = { detail, evidenceId: view.evidence.id, analyzers: navigationAnalyzers(), refresh: async () => {}, onViewReceipt: () => {}, onStageInspection: () => {}, coverageFocus: focus, onDismissCoverageFocus: () => dismissed.push(1), intervalActions: actions };
    const render = () => runtime.render(VideoNavigationWorkbench, props), flush = async () => { for (let i = 0; i < 6; i++) { render(); await runtime.flushEffects(); } return render(); };
    let tree = await flush();
    const panel = () => renderedNodes(tree, n => n.props["aria-label"] === "Interval inspection")[0];
    assert.ok(panel(), "an applied unexamined focus opens the panel");
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Recorded coverage position").length, 0, "the panel replaces the banner");
    assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Provisional source index ordinal")[0].props.value, 240, "the viewer is at the interval's first row");
    const text = flat(panel());
    assert.match(text, /Unexamined interval/); assert.match(text, /Ordinals 240–399 · 160 frames · stream 0/); assert.match(text, /Requests ordinals 240–255 · 16 frames on stream 0 · all unexamined/);
    const button = () => renderedNodes(tree, n => n.type === "button" && renderedText(n) === "Inspect selected interval")[0];
    assert.equal(button().props["data-inspection-parameters"], JSON.stringify({ version: "video-inspection/v1", streamIndex: 0, startOrdinal: 240, frameCount: 16 }));
    assert.deepEqual(inspected, [], "selecting an interval submits nothing");

    renderedNodes(tree, n => n.props["aria-label"] === "Inspection window frames")[0].props.onChange({ target: { value: "17" } }); tree = await flush();
    assert.equal(button().props.disabled, true); assert.match(flat(panel()), /measures 2–16 contiguous frames/);
    renderedNodes(tree, n => n.props["aria-label"] === "Inspection window first ordinal")[0].props.onChange({ target: { value: "390" } });
    renderedNodes(tree, n => n.props["aria-label"] === "Inspection window frames")[0].props.onChange({ target: { value: "10" } }); tree = await flush();
    assert.equal(button().props.disabled, false);
    await clickRendered(button()); tree = await flush();
    assert.deepEqual(inspected, [["video-inspection", { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 390, frameCount: 10 }]], "one explicit action, the exact typed window");
    assert.match(flat(panel()), /was admitted through the existing worker/);

    // The admitted attempt and then its sealed receipt arrive through the workspace's own refresh.
    const spec = { ...view.specification, id: id(4001), analyzer: { id: "video-inspection", version: "2", implementationSha256: "c".repeat(64), environmentSha256: "d".repeat(64) }, parameters: { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 390, frameCount: 10 }, specSha256: "e".repeat(64) };
    props.detail = { ...detail, experiments: [...detail.experiments, spec], attempts: [{ id: id(4002), experimentId: spec.id, jobId: id(4003), status: "queued", updatedAt: "2026-11-02T00:00:00Z" }] }; tree = await flush();
    assert.match(flat(panel()), /Queued or running.*Requested ordinals 390–399/); assert.equal(button().props.disabled, true, "one inspection of this source at a time");
    const sealed = { ...view.receipt, id: id(4004), experimentId: spec.id, attemptId: id(4002), analyzer: spec.analyzer, completion: "complete", receiptSha256: "f".repeat(64), sealedAt: "2026-11-02T00:01:00Z",
      findings: [f("timing-selected-frame-count", 10, { startOrdinal: 390, frameCount: 10, streamIndex: 0, sourceSha256: view.evidence.original.sha256 })] };
    props.detail = { ...props.detail, attempts: [{ ...props.detail.attempts[0], status: "succeeded" }], receipts: [...detail.receipts, sealed] }; tree = await flush();
    const record = renderedNodes(panel(), n => n.props["data-receipt-id"] === sealed.id)[0];
    assert.match(flat(record), /Measured ordinals 390–399 · 10/);
    await clickRendered(renderedNodes(record, n => n.type === "button" && renderedText(n) === "Record a finding citing this receipt")[0]);
    assert.deepEqual(cited, [[sealed.id, ["timing-selected-frame-count"]]]);
    await clickRendered(renderedNodes(record, n => n.type === "button" && renderedText(n) === "Show measured interval here")[0]);
    assert.deepEqual([focused[0].start, focused[0].end, focused[0].basis, focused[0].sourceReceiptId], [390, 399, "measured", sealed.id]);
    assert.deepEqual(inspected.length, 1, "nothing after the explicit action submitted again");
    assert.deepEqual(calls.filter(c => c.init.method && c.init.method !== "GET"), []);
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});

test("audio windows beyond F10.1's 60-second prefix route to F10.2 at exact sample ordinals; early windows stay F10.1; the typed window decides", () => {
  const navigation = { evidence: audio.id, analyzer: "audio-navigation", findings: [f("audio-navigation-decoded-sample-frames", 7200777, { streamIndex: 0 }), f("audio-navigation-coverage", { decodedSampleFrames: 7200777, occupiedDurationSeconds: { numerator: "7200777", denominator: "48000" } }, { streamIndex: 0 })] };
  const d = caseWith([audio], [navigation]);
  const axis = { evidenceId: audio.id, kind: "audio", extent: 7200777, streamIndex: 0, navigationReceiptId: id(700), sampleRate: 48000, channels: 2 };
  const early = { id: "audio-inspection", label: "Native audio inspection", available: true, reason: null }, late = { id: "audio-window-inspection", label: "Exact late audio window", available: true, reason: null, revision: { version: "1" } };
  const plan = (selection, lateTool = late) => planIntervalInspection({ detail: d, axis, selection, tool: early, inputLimit: undefined, lateTool, lateInputLimit: undefined });
  const p = plan({ start: 6000000, end: 7200776 });
  assert.deepEqual([p.analyzerId, p.proposal, p.refusal, p.blocked], ["audio-window-inspection", { start: 6000000, count: 262144 }, null, null]);
  assert.deepEqual(p.instruments.map(c => [c.analyzerId, c.reach.last]), [["audio-inspection", 2879999], ["audio-window-inspection", 7200776]]);
  const ok = checkInspectionWindow(p, coverageFor(d, audio.id), "7200775", "2");
  assert.deepEqual([ok.instrument.analyzerId, ok.parameters], ["audio-window-inspection", { version: "audio-window-inspection/v1", streamIndex: 0, startSample: 7200775, sampleCount: 2 }]);
  assert.deepEqual(parseForensicAnalyzerParameters("audio-window-inspection", ok.parameters), ok.parameters);
  assert.match(checkInspectionWindow(p, coverageFor(d, audio.id), "7200776", "2").reason, /past the last recorded position 7,200,776.*No shorter window is substituted/);
  const first = plan({ start: 0, end: 7200776 });
  assert.deepEqual([first.analyzerId, first.proposal], ["audio-inspection", { start: 0, count: 262144 }], "an early window keeps the unchanged F10.1 instrument");
  assert.equal(checkInspectionWindow(first, coverageFor(d, audio.id), "2879000", "1000").instrument.analyzerId, "audio-inspection", "ends at 2,879,999: inside F10.1's reach");
  assert.equal(checkInspectionWindow(first, coverageFor(d, audio.id), "2879000", "1001").instrument.analyzerId, "audio-window-inspection", "ends one sample past it: F10.2, not split");
  assert.match(plan({ start: 6000000, end: 7200776 }, { ...late, available: false, reason: "Exact late audio window inspection is not declared by the installed native service." }).blocked, /F10\.2 · audio-window-inspection\/v1 is unavailable: Exact late audio window inspection is not declared/);
  assert.match(plan({ start: 6000000, end: 7200776 }, null).refusal, /beyond the instrument's reach\. F10\.1 decodes a complete prefix/, "without F10.2 the late interval is refused exactly as before");

  const measured = caseWith([audio], [navigation, { evidence: audio.id, analyzer: "audio-window-inspection", parameters: { ...ok.parameters, startSample: 6000000, sampleCount: 262144 }, findings: [f("audio-selected-sample-frames", 262144, { startSample: 6000000, sampleCount: 262144, streamIndex: 0 })] }]);
  assert.deepEqual(coverageFor(measured, audio.id).tracks.find(t => t.id === "measured").intervals.map(i => [i.start, i.end, i.analyzerId]), [[6000000, 6262143, "audio-window-inspection"]]);
  assert.deepEqual(intervalInspections(measured, audio.id, "audio").map(r => [r.analyzerId, r.measured]), [["audio-window-inspection", { start: 6000000, end: 6262143, count: 262144, streamIndex: 0, findingId: "audio-selected-sample-frames" }]]);
  assert.deepEqual(planIntervalInspection({ detail: measured, axis, selection: { start: 6000000, end: 7200776 }, tool: early, inputLimit: undefined, lateTool: late }).proposal, { start: 6262144, count: 262144 }, "the next proposal starts after the measured late window");
});

test("video windows ending beyond F7.2's ordinal 8,191 route to F7.4 at exact decoder-output ordinals; early windows stay F7.2; the typed window decides", () => {
  const d = caseWith([video], [nav(14315)]);
  const late = { id: "video-window-inspection", label: "Exact long-video window", available: true, reason: null, revision: { version: "1" } };
  const p = (selection, lateTool = late) => planIntervalInspection({ detail: d, axis: axis(14315), selection, tool: tool(), inputLimit: undefined, lateTool, lateInputLimit: undefined });
  const later = p({ start: 12000, end: 14314 });
  assert.deepEqual([later.analyzerId, later.proposal, later.refusal, later.blocked], ["video-window-inspection", { start: 12000, count: 16 }, null, null]);
  assert.deepEqual(later.instruments.map(c => [c.analyzerId, c.reach.last]), [["video-inspection", 8191], ["video-window-inspection", 14314]]);
  const ok = checkInspectionWindow(later, coverageFor(d, video.id), "12000", "16");
  assert.deepEqual([ok.instrument.analyzerId, ok.parameters], ["video-window-inspection", { version: "video-window-inspection/v1", streamIndex: 0, startOrdinal: 12000, frameCount: 16 }]);
  assert.deepEqual(parseForensicAnalyzerParameters("video-window-inspection", ok.parameters), ok.parameters);
  assert.match(checkInspectionWindow(later, coverageFor(d, video.id), "14300", "16").reason, /past the last recorded position 14,314.*No shorter window is substituted/);
  const early = p({ start: 0, end: 14314 });
  assert.deepEqual([early.analyzerId, early.proposal], ["video-inspection", { start: 0, count: 16 }], "an early window keeps the unchanged F7.2 instrument");
  assert.equal(checkInspectionWindow(early, coverageFor(d, video.id), "8176", "16").instrument.analyzerId, "video-inspection", "ends at 8,191: inside F7.2's reach");
  const across = checkInspectionWindow(early, coverageFor(d, video.id), "8177", "16");
  assert.deepEqual([across.instrument.analyzerId, across.parameters.version], ["video-window-inspection", "video-window-inspection/v1"], "ends at 8,192: F7.4, never split");
  assert.match(p({ start: 12000, end: 14314 }, { ...late, available: false, reason: "Exact long-video window inspection is not declared by the installed native service." }).blocked, /F7\.4 · video-window-inspection\/v1 is unavailable: Exact long-video window inspection is not declared/);
  assert.match(p({ start: 12000, end: 14314 }, null).refusal, /beyond the instrument's reach\. F7\.2 decodes continuously from source start/, "without F7.4 the late interval is refused exactly as before");
  const recorded = caseWith([video], [nav(14315), { evidence: video.id, analyzer: "video-window-inspection", parameters: { ...ok.parameters }, findings: [f("video-window-selected-frame-count", 16, { startOrdinal: 12000, frameCount: 16, streamIndex: 0 })] }]);
  assert.deepEqual(coverageFor(recorded, video.id).tracks.find(t => t.id === "measured").intervals.map(i => [i.start, i.end, i.analyzerId]), [[12000, 12015, "video-window-inspection"]]);
  assert.deepEqual(intervalInspections(recorded, video.id, "video").map(r => [r.analyzerId, r.measured]), [["video-window-inspection", { start: 12000, end: 12015, count: 16, streamIndex: 0, findingId: "video-window-selected-frame-count" }]]);
  assert.deepEqual(planIntervalInspection({ detail: recorded, axis: axis(14315), selection: { start: 12000, end: 14314 }, tool: tool(), inputLimit: undefined, lateTool: late }).proposal, { start: 12016, count: 16 }, "the next proposal starts after the measured late window");
  const refused = caseWith([video], [nav(14315), { evidence: video.id, analyzer: "video-window-inspection", parameters: { ...ok.parameters }, completion: "failed", code: "video-window-unsupported-codec", findings: [] }]);
  assert.deepEqual(coverageFor(refused, video.id).tracks.find(t => t.id === "measured").intervals, [], "a refused F7.4 window adds no coverage");
  assert.deepEqual(intervalActivity(refused, video.id).unsuccessful.map(r => [r.analyzerId, r.phase, r.requested.start]), [["video-window-inspection", "unsupported", 12000]]);
});

// F7.4's native contract accepts 1–16 frames; F7.2 keeps its two-frame minimum. The window's end decides which applies.
test("F7.4 accepts one frame at ordinals 12,000 and 65,535, F7.2 still refuses one frame, a one-frame late gap is proposed as that frame, and selecting never submits", async () => {
  const late = { id: "video-window-inspection", label: "Exact long-video window", available: true, reason: null, revision: { version: "1" } };
  const lateWindow = (start, count) => ({ evidence: video.id, analyzer: "video-window-inspection", parameters: { version: "video-window-inspection/v1", streamIndex: 0, startOrdinal: start, frameCount: count }, findings: [f("video-window-selected-frame-count", count, { startOrdinal: start, frameCount: count, streamIndex: 0 })] });
  const d = caseWith([video], [nav(70000)]), cov = coverageFor(d, video.id);
  const p = (detail, selection, extent = 70000) => planIntervalInspection({ detail, axis: axis(extent), selection, tool: tool(), inputLimit: undefined, lateTool: late, lateInputLimit: undefined });

  for (const at of [12000, 65535]) {
    const one = p(d, { start: at, end: at });
    assert.deepEqual([one.analyzerId, one.proposal, one.minCount, one.maxCount, one.refusal], ["video-window-inspection", { start: at, count: 1 }, 1, 16, null], `a one-frame selection at ${at} is proposed as exactly that frame`);
    const ok = checkInspectionWindow(one, cov, String(at), "1");
    assert.deepEqual([ok.ok, ok.instrument.analyzerId, ok.parameters], [true, "video-window-inspection", { version: "video-window-inspection/v1", streamIndex: 0, startOrdinal: at, frameCount: 1 }]);
    assert.deepEqual(parseForensicAnalyzerParameters("video-window-inspection", ok.parameters), ok.parameters, "the admission parser accepts the exact single-frame window");
    assert.match(checkInspectionWindow(one, cov, String(at), "0").reason, /F7\.4 · video-window-inspection\/v1 measures 1–16 contiguous frames/);
    assert.match(checkInspectionWindow(one, cov, String(at), "17").reason, /F7\.4 · video-window-inspection\/v1 measures 1–16 contiguous frames/);
  }
  assert.match(checkInspectionWindow(p(d, { start: 65535, end: 65535 }), cov, "65535", "2").reason, /would end at 65,536\. F7\.4 .* its fixed 65,535-ordinal bound/, "one past the bound is refused, not shortened");

  // F7.2 is unchanged: a window ending at or before ordinal 8,191 needs two frames, even with F7.4 offered.
  const early = p(d, { start: 100, end: 100 });
  assert.deepEqual([early.analyzerId, early.proposal, early.minCount], ["video-inspection", { start: 100, count: 2 }, 2], "an early one-frame selection keeps F7.2's two-frame proposal");
  for (const at of ["100", "8191"]) assert.match(checkInspectionWindow(early, cov, at, "1").reason, /^F7\.2 · video-inspection\/v1 measures 2–16 contiguous frames per inspection\.$/, `one frame at ${at} stays on F7.2 and is refused`);
  assert.throws(() => parseForensicAnalyzerParameters("video-inspection", vparams(100, 1)));
  assert.match(checkInspectionWindow(plan(d, { start: 100, end: 100 }, { extent: 70000 }), cov, "100", "1").reason, /F7\.2 · video-inspection\/v1 measures 2–16/, "without F7.4 nothing changes");
  assert.deepEqual(p(d, { start: 8191, end: 8191 }).proposal, { start: 8191, count: 2 }, "a one-frame gap at 8,191 still extends forward, so F7.4 measures 8,191–8,192");

  // A one-frame late gap between measured windows: the guide names it, opens it, and its plan proposes that frame only.
  const gap = caseWith([video], [nav(12033), measured(0, 12016), lateWindow(12017, 16)]);
  const tools = [{ id: "video-navigation", label: "Video overview & navigation", available: true, reason: null }, { ...tool(), id: "video-inspection" }, late];
  const action = investigationGuide({ detail: gap, evidenceId: video.id, tools, inputLimit: () => undefined, findings: null, lineages: null }).actions.find(a => a.kind === "review-interval");
  assert.equal(action.label, "Inspect unexamined frame 12,016");
  assert.match(action.detail, /^1 frame that no recorded instrument measured\. Opens the viewer there with F7\.4 · video-window-inspection\/v1 prepared for a bounded window; nothing runs until you choose Inspect selected interval\.$/);
  assert.deepEqual([action.target.start, action.target.end], [12016, 12016]);
  const gapPlan = p(gap, action.target, 12033);
  assert.deepEqual([gapPlan.analyzerId, gapPlan.proposal, gapPlan.unexamined], ["video-window-inspection", { start: 12016, count: 1 }, [{ start: 12016, end: 12016 }]], "not silently widened over measured or unselected frames");
  const gapCheck = checkInspectionWindow(gapPlan, coverageFor(gap, video.id), "12016", "1");
  assert.deepEqual([gapCheck.alreadyMeasured, gapCheck.outsideSelection], [0, false]);

  // The real panel: each selection renders its proposal and submits nothing; only Inspect selected interval admits, once.
  const previous = globalThis.fetch, writes = [];
  globalThis.fetch = async (url, init = {}) => { writes.push([String(url), init.method]); throw Error(`Unexpected request ${url}`); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/forensics/interval-inspection-panel", "@/components/rnd/forensics/analyst-tools"] });
  try {
    const { IntervalInspectionPanel } = await runtime.load("@/components/rnd/forensics/interval-inspection-panel");
    const inspected = [], actions = { inspect: async (a, q) => { inspected.push([a, q]); }, cancel: async () => {}, openReceipt: () => {}, review: () => {}, focus: () => {}, cite: () => {}, report: () => {} };
    const analyzers = [{ ...tool(), id: "video-inspection" }, late];
    const open = async (detail, target, extent) => {
      runtime.dispose();
      const props = { detail, analyzers, focus: { ...target, token: `t${target.start}` }, axis: axis(extent), pending: false, actions };
      let tree; for (let i = 0; i < 4; i++) { tree = runtime.render(IntervalInspectionPanel, props); await runtime.flushEffects(); }
      const view = () => runtime.render(IntervalInspectionPanel, props);
      return { tree, view, button: t => renderedNodes(t, n => n.type === "button" && renderedText(n) === "Inspect selected interval")[0] };
    };
    const focusAt = (start, end) => ({ evidenceId: video.id, kind: "video", start, end, streamIndex: 0, navigationReceiptId: id(700), sourceReceiptId: null, analyzerId: null, basis: "unexamined" });

    for (const [detail, target, extent] of [[gap, action.target, 12033], [d, focusAt(12000, 12000), 70000], [d, focusAt(65535, 65535), 70000]]) {
      const { tree, button } = await open(detail, target, extent), text = flat(tree);
      const at = target.start.toLocaleString("en-US");
      assert.match(text, new RegExp(`Ordinal ${at} · 1 frame · stream 0`));
      assert.match(text, /F7\.4 · video-window-inspection\/v1 · revision 1 · 1–16 contiguous frames/);
      assert.match(text, new RegExp(`Requests ordinal ${at} · 1 frame on stream 0 · all unexamined`));
      assert.equal(button(tree).props["data-inspection-analyzer"], "video-window-inspection");
      assert.equal(button(tree).props["data-inspection-parameters"], JSON.stringify({ version: "video-window-inspection/v1", streamIndex: 0, startOrdinal: target.start, frameCount: 1 }));
      assert.equal(button(tree).props.disabled, false);
      assert.deepEqual(inspected, [], `selecting ordinal ${at} submits nothing`);
    }

    const f72 = await open(d, focusAt(100, 100), 70000);
    assert.match(flat(f72.tree), /F7\.2 · video-inspection\/v1 · 2–16 contiguous frames/);
    assert.match(flat(f72.tree), /Requests ordinals 100–101 · 2 frames on stream 0 · all unexamined · extends outside the selected interval/);
    renderedNodes(f72.tree, n => n.props["aria-label"] === "Inspection window frames")[0].props.onChange({ target: { value: "1" } });
    const typed = f72.view();
    assert.equal(f72.button(typed).props.disabled, true); assert.match(flat(typed), /F7\.2 · video-inspection\/v1 measures 2–16 contiguous frames per inspection/);
    assert.deepEqual(inspected, []);

    const chosen = await open(d, focusAt(65535, 65535), 70000);
    await clickRendered(chosen.button(chosen.tree));
    assert.deepEqual(inspected, [["video-window-inspection", { version: "video-window-inspection/v1", streamIndex: 0, startOrdinal: 65535, frameCount: 1 }]], "one explicit action, the exact single-frame window");
    assert.match(flat(chosen.view()), /One F7\.4 · video-window-inspection\/v1 inspection of ordinal 65,535 was admitted/);
    assert.deepEqual(writes, [], "the panel itself makes no request");
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});

// #62: Stop and the result actions are classified in the control registry; each must reach exactly its own owner.
test("the interval panel hands each result action its exact attempt or receipt and Stop requests only that cancellation", async () => {
  const late = { id: "video-window-inspection", label: "Exact long-video window", available: true, reason: null, revision: { version: "1" } };
  const window = (start, count) => ({ version: "video-window-inspection/v1", streamIndex: 0, startOrdinal: start, frameCount: count });
  const d = caseWith([video], [nav(14315),
    { evidence: video.id, analyzer: "video-window-inspection", parameters: window(12000, 16), findings: [f("video-window-selected-frame-count", 16, { startOrdinal: 12000, frameCount: 16, streamIndex: 0 })] },
    { evidence: video.id, analyzer: "video-window-inspection", parameters: window(12016, 16), receipt: false }]);
  const completed = id(701), queuedAttempt = id(302);
  const previous = globalThis.fetch, writes = [];
  globalThis.fetch = async (url, init = {}) => { writes.push([String(url), init.method]); throw Error(`Unexpected request ${url}`); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/forensics/interval-inspection-panel", "@/components/rnd/forensics/analyst-tools"] });
  try {
    const { IntervalInspectionPanel } = await runtime.load("@/components/rnd/forensics/interval-inspection-panel");
    const calls = { inspect: [], cancel: [], openReceipt: [], review: [], focus: [], cite: [], report: 0 };
    const actions = { inspect: async (...a) => { calls.inspect.push(a); }, cancel: async attempt => { calls.cancel.push(attempt); }, openReceipt: r => calls.openReceipt.push(r), review: r => calls.review.push(r),
      focus: t => calls.focus.push(t), cite: (r, ids) => calls.cite.push([r, ids]), report: () => { calls.report += 1; } };
    const props = { detail: d, analyzers: [{ ...tool(), id: "video-inspection" }, late], axis: axis(14315), pending: false, actions,
      focus: { token: "t", evidenceId: video.id, kind: "video", start: 12000, end: 14314, streamIndex: 0, navigationReceiptId: id(700), sourceReceiptId: null, analyzerId: null, basis: "unexamined" } };
    let tree; for (let i = 0; i < 3; i++) { tree = runtime.render(IntervalInspectionPanel, props); await runtime.flushEffects(); }
    const record = attempt => renderedNodes(tree, n => n.props["data-attempt-id"] === attempt)[0];
    const press = async (attempt, label) => { await clickRendered(renderedNodes(record(attempt), n => n.type === "button" && flat(n) === label)[0]); tree = runtime.render(IntervalInspectionPanel, props); };
    assert.equal(record(queuedAttempt).props["data-phase"], "active");
    await press(queuedAttempt, "Stop inspection");
    assert.deepEqual(calls.cancel, [queuedAttempt], "Stop requests cancellation of exactly the listed attempt");
    const done = id(301);
    await press(done, "Open sealed receipt"); await press(done, "Review measured frames"); await press(done, "Show measured interval here");
    await press(done, "Record a finding citing this receipt"); await press(done, "Add to a report →");
    assert.deepEqual([calls.openReceipt, calls.review, calls.cite, calls.report], [[completed], [completed], [[completed, ["video-window-selected-frame-count"]]], 1]);
    assert.deepEqual([calls.focus[0].start, calls.focus[0].end, calls.focus[0].basis, calls.focus[0].sourceReceiptId, calls.focus[0].analyzerId], [12000, 12015, "measured", completed, "video-window-inspection"]);
    assert.deepEqual(calls.inspect, [], "no result action admits an inspection");
    assert.deepEqual(writes, [], "the panel itself makes no request");
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});
