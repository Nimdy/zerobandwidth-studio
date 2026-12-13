import test from "node:test";
import assert from "node:assert/strict";
import { parseAudioInspectionReport } from "@/lib/forensics/audio-types";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { audioView, audioProps, audioReport, audioId, audioSha } from "./fixtures/audio-inspection-ui-contract.mjs";
const moduleName = "@/components/rnd/forensics/audio-inspection-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
async function panel(name, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName);
  const render = () => runtime.render(module[name], props);
  return { runtime, module, render, flush: async () => { for (let i = 0; i < 5; i++) { render(); await runtime.flushEffects(); } return render(); } };
}
async function withFetch(run, responder) {
  const previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = previous; }
}
const readView = view => () => Response.json(view);
function noOriginalMedia(tree, view) {
  assert.equal(renderedNodes(tree, n => ["canvas", "video", "object", "embed"].includes(n.type)).length, 0);
  for (const a of renderedNodes(tree, n => n.type === "audio")) { assert.equal(a.props.src, view.preview.url); assert.equal(a.props.preload, "none"); assert.equal(a.props.autoPlay, undefined); }
}
function input(tree, name, value) { control(tree, name).props.onChange({ target: { value: String(value) } }); }

test("F10.1 client fixture obeys exact native arithmetic and separate timing clocks", () => {
  const report = audioReport(); assert.deepEqual(parseAudioInspectionReport(report), report);
  assert.equal(report.channels[1].sumSquaresQ, "1073741824"); assert.equal(report.frames[0].packedFilterClock.timeBase, null);
});
test("native audio shows exact per-channel quantities, partial coverage and only the adopted WAV", async () => {
  const view = audioView(), p = await panel("AudioInspectionReportPanel", { view }), tree = p.render();
  assert.match(text(control(tree, "Exact per-channel audio measurements")), /1 · UNKNOWN 4 0\/1 1\/2 1\/2 1\/4 ≈ 0.5 0\/1/);
  assert.match(text(tree), /\[\s*2\s*,\s*6\s*\)/); assert.match(text(tree), /outside.*uninspected/i); assert.match(text(tree), /999.99/); assert.match(text(tree), /not.*verified|unverified/i);
  assert.match(text(tree), /DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT/);
  assert.equal(control(tree, "Governed selected-audio display").props.src, view.preview.url); noOriginalMedia(tree, view); p.runtime.dispose();
});
test("channel selection exposes its integer accumulators and source-filter boundary observations", async () => {
  const p = await panel("AudioInspectionReportPanel", { view: audioView() }); let tree = p.render();
  assert.match(text(control(tree, "Recorded digital-zero run locations")), /2 4 Yes · boundary-limited Yes · boundary-limited/);
  assert.match(text(control(tree, "Recorded maximum audio-step locations")), /3\s*→\s*4 Yes AGREES/);
  input(tree, "Selected audio channel", 1); tree = p.render();
  assert.match(text(control(tree, "Selected channel exact integer totals")), /Exact sum\(q\) 65536 Exact sum\(q²\) 1073741824/);
  assert.equal(renderedNodes(control(tree, "Recorded digital-zero run locations"), n => n.type === "tbody")[0].props.children.length, 0);
  assert.match(text(tree), /Source-filter timestamp relation/); assert.match(text(tree), /physical clipping UNKNOWN/); p.runtime.dispose();
});
test("probe PTS absence stays unavailable while best-effort DTS and source-filter clocks remain distinct", async () => {
  const view = audioView(), r = view.report;
  for (const f of r.frames) { f.probeClock.rawPts = null; f.probeClock.presentationTime = null; }
  r.timing.sourceProbeOrigin = null; Object.assign(r.timing.frameIntervals[0].probe, { deltaSeconds: null, residualSeconds: null, classification: "UNKNOWN" });
  Object.assign(r.timing.selected, { probeStart: null, probeEndExclusive: null, sourceRelativeProbeStart: null });
  parseAudioInspectionReport(r);
  const p = await panel("AudioInspectionReportPanel", { view }); let tree = p.render(); await clickRendered(renderedButton(tree, "Timing / packet observations")); tree = p.render();
  assert.match(text(tree), /Probe presentation start Unavailable/); assert.match(text(tree), /Source filter presentation start 101\/4/); assert.match(text(tree), /Occupied sample duration N\/rate 1\/2/);
  assert.match(text(tree), /UNAVAILABLE · first-observed audio\/video packet/);
  await clickRendered(renderedButton(tree, "Native frames / clocks")); tree = p.render();
  assert.match(text(control(tree, "Recorded audio native frame clocks")), /Unavailable.*100.*99.*200/); noOriginalMedia(tree, view); p.runtime.dispose();
});
test("browser playback failure retains native measurements and never requests a fallback conversion", async () => {
  await withFetch(async calls => { const view = audioView(), p = await panel("AudioInspectionReportPanel", { view }); let tree = p.render(); control(tree, "Governed selected-audio display").props.onError(); tree = p.render();
    assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0); assert.match(text(tree), /Browser playback unavailable/); assert.match(text(tree), /No fallback conversion is requested/); assert.equal(calls.length, 0); assert.match(text(control(tree, "Exact per-channel audio measurements")), /1\/4/); p.runtime.dispose(); }, () => { throw Error("Unexpected fetch"); });
});
test("one explicit admission sends the frozen source sample window once despite double activation", async () => {
  await withFetch(async calls => { const view = audioView(), props = audioProps(view), admitted = []; let release;
    props.onRunInspection = (...args) => { admitted.push(args); return new Promise(resolve => { release = resolve; }); };
    const p = await panel("AudioInspectionWorkbench", props); let tree = await p.flush(); input(tree, "Audio start sample frame", 2); input(tree, "Audio sample frame count", 4); tree = p.render();
    const button = renderedButton(tree, "Inspect bounded audio window"); assert.equal(button.props.disabled, false); const a = button.props.onClick(), b = button.props.onClick();
    assert.deepEqual(admitted, [["audio-inspection", { version: "audio-inspection/v1", streamIndex: 0, startSample: 2, sampleCount: 4, videoStreamIndex: null }]]);
    release(); await Promise.all([a, b]); assert.ok(calls.every(c => !c.init.method)); p.runtime.dispose(); }, readView(audioView()));
});
test("fallback admission contains one acquired evidence ID and no arbitrary artifact source or path", async () => {
  const view = audioView(); await withFetch(async calls => { const p = await panel("AudioInspectionWorkbench", audioProps(view)), tree = await p.flush();
    await clickRendered(renderedButton(tree, "Inspect bounded audio window")); const writes = calls.filter(c => c.init.method === "POST"); assert.equal(writes.length, 1); assert.equal(writes[0].url, "/api/forensics/experiments");
    const body = JSON.parse(writes[0].init.body); assert.equal(body.evidenceId, view.evidence.id); assert.equal(body.analyzerId, "audio-inspection"); assert.equal(body.parameters.sampleCount, 262144);
    for (const key of ["artifactIds", "sourceReceiptIds", "path", "source", "conversion", "gain", "seek"]) assert.equal(body[key], undefined); p.runtime.dispose(); }, (url, init) => init.method === "POST" ? Response.json({}) : Response.json(view));
});
test("invalid draft closed pending unavailable oversized and active source states cannot admit audio", async () => {
  for (const change of [p => { p.pending = true; }, p => { p.detail.case.status = "closed"; }, p => { p.analyzers[0].available = false; }, p => { p.detail.evidence[0].original.byteLength = 134217729; }, p => { p.detail.attempts = [{ id: audioId(99), experimentId: p.detail.experiments[0].id, status: "running" }]; }, p => { p.evidenceId = ""; }]) {
    const view = audioView(); await withFetch(async () => { const props = audioProps(view); change(props); const p = await panel("AudioInspectionWorkbench", props), tree = await p.flush(); assert.equal(renderedButton(tree, "Inspect bounded audio window").props.disabled, true); p.runtime.dispose(); }, readView(view));
  }
  await withFetch(async () => { const p = await panel("AudioInspectionWorkbench", audioProps()), tree = await p.flush(); input(tree, "Audio sample frame count", 1); assert.equal(renderedButton(p.render(), "Inspect bounded audio window").props.disabled, true); input(tree, "Audio sample frame count", 4); input(p.render(), "Optional audio comparison video stream index", 0); assert.equal(renderedButton(p.render(), "Inspect bounded audio window").props.disabled, true); p.runtime.dispose(); }, readView(audioView()));
});
test("source receipt policy native artifact and media substitutions refuse before playback", async () => {
  const mutations = [
    { label: "receipt case", change: v => { v.receipt.caseId = audioId(999); } },
    { label: "report source hash", change: v => { v.report.input.sha256 = audioSha("f"); } },
    { label: "reported window", change: v => { v.report.policy.startSample = 3; } },
    { label: "selected native artifact ID", preserveReceipt: true, change: v => { v.nativeArtifacts.selected.id = audioId(998); } },
    { label: "selected native replaced by prefix", preserveReceipt: true, change: v => { v.nativeArtifacts.selected = v.nativeArtifacts.prefix; } },
    { label: "channel exact square sum", change: v => { v.report.channels[1].sumSquaresQ = "1"; } },
    { label: "original media URL", change: v => { v.preview.url = `/api/forensics/artifacts/${v.evidence.original.id}?caseId=${v.receipt.caseId}`; } },
    { label: "external media URL", change: v => { v.preview.url = "https://example.test/replacement.wav"; } },
    { label: "preview artifact ID", preserveReceipt: true, change: v => { v.preview.artifact.id = audioId(996); } },
    { label: "preview selected-native source hash", change: v => { v.preview.sourceSelectedSha256 = audioSha("f"); } },
  ];
  for (const [index, mutation] of mutations.entries()) {
    // HTTP JSON repeats artifact values as independent objects. structuredClone
    // preserves this synthetic fixture's aliases and could accidentally change
    // both the candidate reference and the authoritative sealed output at once.
    const good = JSON.parse(JSON.stringify(audioView())), wrong = JSON.parse(JSON.stringify(good));
    const before = JSON.stringify(wrong), sealedReceiptBefore = JSON.stringify(wrong.receipt), label = `mutation ${index}: ${mutation.label}`;
    mutation.change(wrong);
    assert.notEqual(JSON.stringify(wrong), before, `${label} must change actual candidate data`);
    if (mutation.preserveReceipt) assert.equal(JSON.stringify(wrong.receipt), sealedReceiptBefore, `${label} must preserve authoritative receipt outputs`);
    if (index === 3) { assert.equal(wrong.receipt.outputs.find(a => a.id === good.nativeArtifacts.selected.id).id, good.nativeArtifacts.selected.id); assert.notEqual(wrong.nativeArtifacts.selected.id, good.nativeArtifacts.selected.id); }
    if (index === 8) { assert.equal(wrong.receipt.outputs.find(a => a.id === good.preview.artifact.id).id, good.preview.artifact.id); assert.notEqual(wrong.preview.artifact.id, good.preview.artifact.id); }
    await withFetch(async calls => {
      const p = await panel("AudioInspectionWorkbench", audioProps(good)), tree = await p.flush();
      assert.ok(calls.some(c => c.url === `/api/forensics/audio/${good.receipt.id}?caseId=${good.receipt.caseId}`), `${label} must reach the real view-loading guard`);
      assert.ok(renderedNodes(tree, n => n.props.role === "alert").length, `${label} must display the refusal`);
      assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0, `${label} must refuse before playback`);
      p.runtime.dispose();
    }, readView(wrong));
  }
});
test("refused audio preserves its diagnostics and receipt without manufactured measurements or WAV", async () => {
  const view = audioView(); view.report = null; view.preview = null; view.nativeArtifacts = null; view.reportArtifact = null; view.receipt.completion = "failed"; view.receipt.outputs = []; view.receipt.execution = { stderr: "preserved unsupported native scalar refusal" };
  await withFetch(async () => { const props = audioProps(view), opened = []; props.onViewReceipt = id => opened.push(id); const p = await panel("AudioInspectionWorkbench", props), tree = await p.flush(); assert.match(text(tree), /preserved unsupported native scalar refusal/); assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Exact per-channel audio measurements").length, 0); await clickRendered(renderedButton(tree, "Open audio receipt / export")); assert.deepEqual(opened, [view.receipt.id]); p.runtime.dispose(); }, readView(view));
});
test("recorded comparison exposes independent compatible or incompatible domains without alignment arithmetic", async () => {
  const a = audioView(), b = audioView(); b.receipt.id = audioId(55); b.evidence.originalFilename = "second-controlled-window.wav";
  const p = await panel("AudioInspectionComparison", { a, b }); let tree = p.render(); assert.match(text(tree), /Compatible recorded method/); assert.match(text(tree), /does not align, subtract or re-decode/);
  b.report.native.sampleRate = 16; tree = p.render(); assert.match(text(tree), /Incompatible recorded domains/); assert.match(text(control(tree, "Recorded audio comparison fields")), /Observed sample rate 8 16 different/); assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0); p.runtime.dispose();
});
test("case transition aborts pending audio read and cannot display a stale earlier source", async () => {
  const view = audioView(), pending = []; await withFetch(async calls => { const props = audioProps(view), p = await panel("AudioInspectionWorkbench", props); await p.flush(); props.detail = { ...props.detail, case: { ...props.detail.case, id: audioId(999) }, evidence: [], experiments: [], receipts: [] }; props.evidenceId = ""; await p.flush(); assert.equal(calls.length, 1); assert.equal(calls[0].init.signal.aborted, true); for (const release of pending) release(Response.json(view)); await p.runtime.flushEffects(); assert.equal(renderedNodes(p.render(), n => n.type === "audio").length, 0); p.runtime.dispose(); }, () => new Promise(resolve => pending.push(resolve)));
});
