import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { continuityView, continuityParent, continuityId, continuitySha } from "./fixtures/visual-continuity-contract.mjs";

const moduleName = "@/components/rnd/forensics/visual-continuity-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const nodes = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };
const noOriginalDecoder = tree => assert.equal(renderedNodes(tree, n => ["video", "audio", "canvas", "object", "embed"].includes(n.type)).length, 0);
function propsFor(view = continuityView()) {
  return { detail: { case: { id: view.evidence.caseId, title: "F7.3 retained frame controls", status: "open" }, evidence: [view.evidence], receipts: [view.parent.receipt, view.receipt], experiments: [view.parent.specification, view.specification], attempts: [], acquisitions: [], audit: [] }, analyzers: [{ id: "visual-continuity", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}
async function panel(component, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName, "@/components/rnd/forensics/video-inspection-workbench", "@/components/rnd/forensics/video-inspection-plots"] }), module = await runtime.load(moduleName);
  assert.equal(typeof module[component], "function", `Execute the actual ${component}`);
  const render = () => runtime.render(module[component], props);
  return { runtime, module, props, render, flush: async () => { render(); await runtime.flushEffects(); render(); await runtime.flushEffects(); render(); await runtime.flushEffects(); return render(); } };
}
async function withFetch(run, responder) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = original; }
}
const readView = view => url => Response.json(url.includes("/video-inspection/") ? view.parent : view);
function missingTiming(view) {
  const r = view.parent.report; r.selection.sourceFirstRawPts = null;
  for (const f of r.frames) Object.assign(f, { rawPts: null, presentationTime: null, sourceRelativeTime: null, bestEffortTimestamp: "999", pktDts: null, timestampStatus: "UNKNOWN", timestampReason: "FFprobe frame.pts is unavailable; no fallback timestamp is substituted." });
  for (const p of r.adjacentIntervals) Object.assign(p, { deltaSeconds: null, classification: "UNKNOWN", samePrimaryPTS: null });
  Object.assign(r.cadenceSummary, { status: "NOT_APPLICABLE", eligiblePairs: 0, unavailablePairs: r.frames.length - 1, histogram: [], minimumSeconds: null, maximumSeconds: null, meanSeconds: null, populationVarianceSecondsSquared: null, missingPTSOrdinals: r.frames.map(f => f.outputOrdinal) });
  view.report.inspection = structuredClone(r); return view;
}

test("F7.3 shows two retained governed PNGs with exact native component arithmetic and traverses only recorded adjacent pairs", async () => {
  const view = continuityView(), p = await panel("VisualContinuityReportPanel", { view }); let tree = p.render();
  assert.equal(control(tree, "Continuity frame A display derivative").props["data-frame-ordinal"], 269); assert.equal(control(tree, "Continuity frame B display derivative").props["data-frame-ordinal"], 270);
  assert.equal(control(tree, "Continuity frame A display derivative").props["data-native-sha256"], view.parent.report.frames[0].outputSha256);
  assert.equal(control(tree, "Continuity frame B display derivative").props["data-display-sha256"], view.parent.previews[1].sha256);
  assert.equal(renderedNodes(tree, n => n.type === "img").length, 2); for (const img of renderedNodes(tree, n => n.type === "img")) assert.match(img.props.src, /^\/api\/forensics\/artifacts\/[a-f0-9-]+\?caseId=[a-f0-9-]+&display=png$/);
  const values = text(control(tree, "Exact native component differences")); assert.match(values, /gray 16 × 16 256 256 256 256\s*\/\s*256 Reduced: 1\/1 256\s*\/\s*256 Reduced: 1\/1 1/);
  assert.match(text(tree), /Verified native ordinals 269\s*–\s*271/); assert.match(text(tree), /2\s*\/\s*2 adjacent pairs measured/); assert.match(text(tree), /Outside this interval: uninspected/); assert.match(text(tree), /Capture time: UNKNOWN/);
  assert.equal(renderedButton(tree, "Previous recorded pair").props.disabled, true); await clickRendered(renderedButton(tree, "Next recorded pair")); tree = p.render(); assert.equal(control(tree, "Continuity frame A display derivative").props["data-frame-ordinal"], 270); assert.equal(control(tree, "Continuity frame B display derivative").props["data-frame-ordinal"], 271); assert.equal(renderedButton(tree, "Next recorded pair").props.disabled, true);
  await clickRendered(control(tree, "Inspect recorded continuity pair 269 to 270")); tree = p.render(); assert.equal(control(tree, "Selected visual continuity pair").props.value, "0");
  control(tree, "Select continuity pair 270 to 271 in plot").props.onKeyDown({ key: "Enter", preventDefault() {} }); tree = p.render(); assert.equal(control(tree, "Selected visual continuity pair").props.value, "1"); noOriginalDecoder(tree); p.runtime.dispose();
});

test("component table and ordinal plot keep RGB alpha and odd subsampled chroma domains distinct without combining values", async () => {
  for (const [options, names, dimensions] of [[{ format: "rgba" }, ["R", "G", "B", "A"], [[16, 16], [16, 16], [16, 16], [16, 16]]], [{ format: "yuv420p", width: 17, height: 19 }, ["Y", "U", "V"], [[17, 19], [9, 10], [9, 10]]]]) {
    const view = continuityView(options), p = await panel("VisualContinuityReportPanel", { view }); let tree = p.render();
    const rows = renderedNodes(tree, n => n.props["data-measured-component"]); assert.deepEqual(rows.map(n => n.props["data-measured-component"]), names); rows.forEach((r, i) => assert.match(text(r), new RegExp(`${dimensions[i][0]} × ${dimensions[i][1]}`)));
    control(tree, "Continuity plot component").props.onChange({ target: { value: names.at(-1) } }); tree = p.render(); assert.ok(renderedNodes(tree, n => n.props["data-component"] !== undefined).every(n => n.props["data-component"] === names.at(-1))); assert.match(text(tree), /No elapsed-time normalization, threshold, ranking or continuity verdict/); assert.doesNotMatch(text(tree), /anomaly detected|editing detected|authentic recording/i); p.runtime.dispose();
  }
});

test("missing timestamps remain unavailable while native ordinal pair inspection and exact differences remain available", async () => {
  const view = missingTiming(continuityView()); await withFetch(async calls => { const p = await panel("VisualContinuityWorkbench", propsFor(view)), tree = await p.flush(); assert.equal(renderedNodes(tree, n => n.type === "img").length, 2); assert.match(text(tree), /Raw frame\.pts Unavailable · source-relative Unavailable s/); assert.match(text(tree), /Unavailable s · UNKNOWN/); assert.match(text(tree), /Best-effort timestamp 999/); assert.match(text(tree), /No elapsed-time normalization/); assert.ok(calls.every(c => !c.init.method)); noOriginalDecoder(tree); p.runtime.dispose(); }, readView(view));
});

test("one explicit Run admits exactly one selected sealed F7.2 parent and no direct evidence or decode request", async () => {
  const view = continuityView(), other = continuityParent({ start: 277 }); other.receipt.id = continuityId(501); other.specification.id = continuityId(502); other.receipt.experimentId = other.specification.id; other.receipt.sealedAt = "2026-10-26T00:03:00.000Z";
  await withFetch(async calls => {
    const props = propsFor(view), admitted = []; props.detail.receipts.push(other.receipt); props.detail.experiments.push(other.specification); let release;
    props.onRunInspection = (...args) => { admitted.push(args); return new Promise(resolve => { release = resolve; }); };
    const p = await panel("VisualContinuityWorkbench", props); let tree = await p.flush(); assert.equal(control(tree, "Parent sealed video inspection receipt").props.value, other.receipt.id);
    control(tree, "Parent sealed video inspection receipt").props.onChange({ target: { value: view.parent.receipt.id } }); tree = await p.flush(); assert.deepEqual(admitted, []);
    const button = renderedButton(tree, "Measure retained adjacent frames"), a = button.props.onClick(), b = button.props.onClick(); assert.deepEqual(admitted, [["visual-continuity", { version: "visual-continuity/v1" }, [view.parent.receipt.id]]]); release(); await Promise.all([a, b]); assert.ok(calls.every(c => !c.init.method)); assert.match(text(p.render()), /No original decode or seek is requested/); p.runtime.dispose();
  }, url => Response.json(url.includes(other.receipt.id) ? other : url.includes("/video-inspection/") ? view.parent : view));
});

test("the fallback admission POST carries only the closed method policy and one parent receipt", async () => {
  const view = continuityView(); await withFetch(async calls => {
    const p = await panel("VisualContinuityWorkbench", propsFor(view)); let tree = await p.flush(); await clickRendered(renderedButton(tree, "Measure retained adjacent frames"));
    const posted = calls.filter(c => c.init.method === "POST"); assert.equal(posted.length, 1); assert.equal(posted[0].url, "/api/forensics/experiments"); const body = JSON.parse(posted[0].init.body); assert.deepEqual(body.sourceReceiptIds, [view.parent.receipt.id]); assert.deepEqual(body.parameters, { version: "visual-continuity/v1" }); assert.equal(body.analyzerId, "visual-continuity"); assert.equal(body.caseId, view.evidence.caseId); assert.equal(body.evidenceId, undefined); assert.equal(body.artifactIds, undefined); assert.equal(body.source, undefined); p.runtime.dispose();
  }, (url, init) => init.method === "POST" ? Response.json({}) : readView(view)(url));
});

test("recorded parent source receipt frame and display substitutions fail closed before showing any candidate image", async () => {
  const cases = [v => { v.receipt.caseId = continuityId(999); }, v => { v.report.parent.receiptSha256 = continuitySha("3"); }, v => { v.specification.parameters.parent.nativeArtifacts[1].id = continuityId(999); }, v => { v.specification.parameters.parent.nativeArtifacts.reverse(); }, v => { v.parent.previews[0].url = "https://example.test/substitute.png"; }, v => { v.parent.previews[0].nativeSha256 = continuitySha("3"); }, v => { v.report.inspection.frames[1].outputOrdinal = 300; }, v => { v.report.inspection.input.sha256 = continuitySha("3"); }];
  for (const mutate of cases) { const good = continuityView(), wrong = structuredClone(good); mutate(wrong); await withFetch(async () => { const p = await panel("VisualContinuityWorkbench", propsFor(good)), tree = await p.flush(); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length, "substituted data must visibly refuse"); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0); p.runtime.dispose(); }, url => Response.json(url.includes("/video-inspection/") ? good.parent : wrong)); }
});

test("higher-bit NOT_APPLICABLE retains human display previews without invented native measurements or zero values", async () => {
  const view = continuityView({ format: "gray16le", bitDepth: 16 }); await withFetch(async () => { const p = await panel("VisualContinuityWorkbench", propsFor(view)), tree = await p.flush(); assert.match(text(tree), /NOT_APPLICABLE · native component measurements unavailable/); assert.match(text(tree), /0\s*\/\s*2 adjacent pairs measured/); assert.equal(renderedNodes(tree, n => n.type === "img").length, 2); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Exact native component differences").length, 0); assert.equal(renderedNodes(tree, n => n.props["data-visual-continuity-plot"] !== undefined).length, 0); assert.match(text(tree), /no unavailable result is shown as zero/); p.runtime.dispose(); }, readView(view));
});

test("closed pending unavailable active or invalid parents disable admission; failed F7.3 results preserve their recorded failure and parent receipt", async () => {
  const view = continuityView();
  for (const change of [p => { p.pending = true; }, p => { p.detail.case.status = "closed"; }, p => { p.analyzers[0].available = false; }, p => { p.detail.attempts = [{ id: continuityId(999), experimentId: view.specification.id, status: "running" }]; }, p => { p.detail.receipts = p.detail.receipts.filter(r => r.id !== view.parent.receipt.id); }]) await withFetch(async () => { const props = propsFor(view); change(props); const p = await panel("VisualContinuityWorkbench", props), tree = await p.flush(); assert.equal(renderedButton(tree, "Measure retained adjacent frames").props.disabled, true); p.runtime.dispose(); }, readView(view));
  const failed = continuityView(); failed.report = null; failed.reportArtifact = null; failed.receipt.completion = "failed"; failed.receipt.outputs = []; failed.receipt.execution = { stderr: "preserved native refusal" };
  await withFetch(async () => { const opened = [], props = propsFor(failed); props.onViewReceipt = id => opened.push(id); const p = await panel("VisualContinuityWorkbench", props), tree = await p.flush(); assert.match(text(tree), /Analysis failed \/ refused/); assert.match(text(tree), /preserved native refusal/); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0); await clickRendered(renderedButton(tree, "Open receipt / export")); await clickRendered(renderedButton(tree, "Open recorded parent receipt / export")); assert.deepEqual(opened, [failed.receipt.id, failed.parent.receipt.id]); p.runtime.dispose(); }, readView(failed));
});

test("F7.3 inspector intent selects exact recorded analysis while receipt and export controls preserve identities", async () => {
  const view = continuityView(), second = structuredClone(view); second.receipt.id = continuityId(950); second.specification.id = continuityId(951); second.receipt.experimentId = second.specification.id;
  await withFetch(async () => { const props = propsFor(view), selected = [], opened = []; props.detail.receipts.push(second.receipt); props.detail.experiments.push(second.specification); props.onSelectReceipt = id => selected.push(id); props.onViewReceipt = id => opened.push(id); const p = await panel("VisualContinuityWorkbench", props); let tree = await p.flush(); assert.equal(selected.at(-1), view.receipt.id); props.selectedReceiptId = second.receipt.id; tree = await p.flush(); assert.equal(control(tree, "Recorded visual continuity analysis").props.value, second.receipt.id); assert.equal(selected.at(-1), second.receipt.id); await clickRendered(renderedButton(tree, "Open receipt / export")); assert.equal(opened.at(-1), second.receipt.id); const download = renderedNodes(tree, n => n.type === "a" && n.props.download === true); assert.equal(download.length, 1); assert.equal(download[0].props.href, `/api/forensics/artifacts/${second.reportArtifact.id}?caseId=${view.evidence.caseId}`); p.runtime.dispose(); }, url => Response.json(url.includes("/video-inspection/") ? view.parent : url.includes(second.receipt.id) ? second : view));
});

test("case changes abort all pending parent and continuity reads and cannot show earlier-case frames", async () => {
  const view = continuityView(), waiting = []; await withFetch(async calls => { const props = propsFor(view), p = await panel("VisualContinuityWorkbench", props); await p.flush(); props.detail = { ...props.detail, case: { ...props.detail.case, id: continuityId(999) }, evidence: [], receipts: [], experiments: [] }; props.evidenceId = ""; await p.flush(); assert.equal(calls.length, 2); assert.ok(calls.every(c => c.init.signal.aborted)); for (const { url, resolve } of waiting) resolve(Response.json(url.includes("/video-inspection/") ? view.parent : view)); await p.runtime.flushEffects(); assert.equal(renderedNodes(p.render(), n => n.type === "img").length, 0); p.runtime.dispose(); }, url => new Promise(resolve => { waiting.push({ url, resolve }); }));
});
