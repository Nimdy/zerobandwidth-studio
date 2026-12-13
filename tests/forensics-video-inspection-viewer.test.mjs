import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { inspectionView, inspectionId, inspectionSha } from "./fixtures/video-inspection-contract.mjs";
const moduleName = "@/components/rnd/forensics/video-inspection-workbench", plots = "@/components/rnd/forensics/video-inspection-plots";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const nodes = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };
const noOriginalDecoder = tree => assert.equal(renderedNodes(tree, n => ["video", "audio", "canvas", "object", "embed"].includes(n.type)).length, 0);
const q = (n, d = 25) => { let a = BigInt(n), b = BigInt(d), x = a < 0 ? -a : a, y = b; while (y) [x, y] = [y, x % y]; return { numerator: String(a / x), denominator: String(b / x) }; };
function windowView(start = 300) {
  const v = inspectionView(), r = v.report; r.policy.startOrdinal = start; Object.assign(r.selection, { requestedStartOrdinal: start, actualFirstOrdinal: start, actualLastOrdinal: start + 1 });
  Object.assign(r.coverage, { requestedStartOrdinal: start, firstOrdinal: start, lastOrdinal: start + 1, probeFrameRecords: start + 2, decodedPrefixLastOrdinal: start + 1 });
  r.frames.forEach((f, i) => Object.assign(f, { outputOrdinal: start + i, rawPts: String(start + i), presentationTime: q(start + i), sourceRelativeTime: q(start + i) }));
  r.previews.forEach((p, i) => { p.outputOrdinal = start + i; v.previews[i].outputOrdinal = start + i; }); Object.assign(r.adjacentIntervals[0], { fromOrdinal: start, toOrdinal: start + 1 });
  v.specification.parameters = { ...r.policy }; return v;
}
function propsFor(view = windowView()) {
  return { detail: { case: { id: view.evidence.caseId, title: "Later frame controls", status: "open" }, evidence: [view.evidence], receipts: [view.receipt], experiments: [view.specification], attempts: [], acquisitions: [], audit: [] }, analyzers: [{ id: "video-inspection", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}
async function panel(component, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName, plots] }), module = await runtime.load(component === "VideoInspectionPlots" ? plots : moduleName);
  assert.equal(typeof module[component], "function", `The test must execute the actual exported ${component}`);
  const render = () => runtime.render(module[component], props);
  // External receipt intent commits first, its guarded read commits next, then
  // the inspector callback effect commits. The real React runtime does these
  // automatically; this harness requires each effect/render boundary explicitly.
  return { runtime, module, props, render, flush: async () => { render(); await runtime.flushEffects(); render(); await runtime.flushEffects(); render(); await runtime.flushEffects(); return render(); } };
}
async function withFetch(run, responder = () => Response.json({})) {
  const original = globalThis.fetch, calls = []; globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = original; }
}

test("later frame inspection displays only case-bound PNG derivatives, traverses recorded adjacent frames and retains exact identities", async () => {
  const view = windowView(), p = await panel("VideoInspectionReportPanel", { view, report: view.report }); let tree = p.render();
  const selected = () => control(tree, "Selected native-frame display derivative"); assert.equal(selected().props["data-selected-frame-ordinal"], 300);
  assert.equal(selected().props["data-native-sha256"], view.report.frames[0].outputSha256); assert.equal(selected().props["data-display-sha256"], view.previews[0].sha256);
  assert.equal(renderedButton(tree, "Previous recorded frame").props.disabled, true); await clickRendered(renderedButton(tree, "Next recorded frame")); tree = p.render(); assert.equal(selected().props["data-selected-frame-ordinal"], 301); assert.equal(renderedButton(tree, "Next recorded frame").props.disabled, true);
  await clickRendered(control(tree, "Select output frame 300")); tree = p.render(); assert.equal(selected().props["data-selected-frame-ordinal"], 300);
  const images = renderedNodes(tree, n => n.type === "img"); assert.equal(images.length, 3); for (const image of images) assert.match(image.props.src, /^\/api\/forensics\/artifacts\/[a-f0-9-]+\?caseId=[a-f0-9-]+&display=png$/);
  assert.match(text(tree), /Verified actual ordinals 300\s*–\s*301/); assert.match(text(tree), /Requested ordinals 300\s*–\s*301/); assert.match(text(tree), /Outside this interval: uninspected/); assert.match(text(tree), /artificial 1 fps display clock/); noOriginalDecoder(tree); p.runtime.dispose();
});

test("source timeline uses recorded source-relative rationals beyond256 without rebasing selected frames to zero", async () => {
  const view = windowView(), p = await panel("VideoInspectionPlots", { report: view.report }), tree = p.render(), frames = renderedNodes(tree, n => n.props["data-frame-ordinal"] !== undefined);
  assert.deepEqual(frames.map(n => n.props["data-frame-ordinal"]), [300, 301]); assert.deepEqual(frames.map(n => [n.props.cx, n.props["data-source-relative-numerator"], n.props["data-source-relative-denominator"]]), [[46, "12", "1"], [520, "301", "25"]]); assert.match(text(tree), /12\/1 s/); assert.match(text(tree), /301\/25 s/); noOriginalDecoder(tree); p.runtime.dispose();
});

test("missing source-first PTS never acquires a selected-window clock even when selected rawPTS is available", async () => {
  const view = windowView(); view.report.selection.sourceFirstRawPts = null; view.report.frames.forEach(f => { f.sourceRelativeTime = null; });
  const p = await panel("VideoInspectionPlots", { report: view.report }), tree = p.render(), frames = renderedNodes(tree, n => n.props["data-frame-ordinal"] !== undefined);
  assert.equal(frames.length, 2); assert.ok(frames.every(n => n.props.cy === 143 && n.props["data-source-relative-numerator"] === undefined)); assert.match(text(tree), /Source-relative timestamps unavailable/); assert.equal(renderedNodes(tree, n => n.props["data-interval-from"] !== undefined).length, 1); p.runtime.dispose();
});

test("governed display URL guard rejects arbitrary URLs, original/raw roles, foreign case and substituted display hashes", async () => {
  const view = windowView(), p = await panel("VideoInspectionReportPanel", { report: view.report, view }), helper = p.module.videoInspectionPreviewUrl, valid = view.previews[0]; assert.equal(helper(view.evidence.caseId, valid), valid.url);
  for (const mutate of [v => { v.url = "https://example.test/preview.png"; }, v => { v.artifact.role = "native-decoded"; }, v => { v.artifact.storage = "originals"; }, v => { v.artifact.sha256 = inspectionSha("9"); }, v => { v.url = v.url.replace(view.evidence.caseId, inspectionId(999)); }]) { const wrong = structuredClone(valid); mutate(wrong); assert.equal(helper(view.evidence.caseId, wrong), null); } p.runtime.dispose();
});

test("adjacent windows are staged without execution; only explicit Run admits bounded later ordinal parameters once", async () => {
  const view = windowView(); await withFetch(async calls => {
    const props = propsFor(view), admitted = []; let release; props.onRunInspection = (id, policy) => { admitted.push({ id, policy }); return new Promise(resolve => { release = resolve; }); };
    const p = await panel("VideoInspectionWorkbench", props); let tree = await p.flush(); await clickRendered(renderedButton(tree, "Stage next window")); tree = p.render(); assert.equal(control(tree, "First output ordinal").props.value, "302"); assert.equal(control(tree, "Requested frame count").props.value, "2"); assert.deepEqual(admitted, []); assert.equal(calls.length, 1);
    const run = renderedButton(tree, "Inspect selected video window"), one = run.props.onClick(), duplicate = run.props.onClick(); assert.deepEqual(admitted, [{ id: "video-inspection", policy: { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 302, frameCount: 2 } }]); release(); await Promise.all([one, duplicate]);
    tree = p.render(); control(tree, "First output ordinal").props.onChange({ target: { value: "8190" } }); control(tree, "Requested frame count").props.onChange({ target: { value: "8" } }); tree = p.render(); assert.equal(renderedButton(tree, "Inspect selected video window").props.disabled, true); control(tree, "Requested frame count").props.onChange({ target: { value: "2" } }); assert.equal(renderedButton(p.render(), "Inspect selected video window").props.disabled, false); p.runtime.dispose();
  }, () => Response.json(view));
});

test("same-source historical and comparison receipt selection reaches the exact center readmodel and inspector callback", async () => {
  const first = windowView(), second = windowView(302); second.receipt.id = inspectionId(20); second.specification.id = inspectionId(21); second.receipt.experimentId = second.specification.id;
  await withFetch(async calls => {
    const props = propsFor(first), selected = [], opened = []; props.detail.receipts.push(second.receipt); props.detail.experiments.push(second.specification); props.onSelectReceipt = id => selected.push(id); props.onViewReceipt = id => opened.push(id);
    const p = await panel("VideoInspectionWorkbench", props); let tree = await p.flush(); assert.equal(selected.at(-1), first.receipt.id);
    assert.match(renderedText(control(tree, "Recorded video inspection")), /requested 300–301/); props.selectedReceiptId = second.receipt.id; tree = await p.flush(); assert.equal(control(tree, "Recorded video inspection").props.value, second.receipt.id); assert.equal(selected.at(-1), second.receipt.id);
    props.mode = "compare"; tree = await p.flush(); control(tree, "Compare recorded video inspection").props.onChange({ target: { value: first.receipt.id } }); tree = await p.flush(); assert.equal(renderedNodes(tree, n => n.props["data-video-inspection-plot"] === "frames").length, 2);
    await clickRendered(control(tree, "Open video inspection comparison B receipt")); tree = await p.flush(); assert.equal(opened.at(-1), first.receipt.id); assert.equal(control(tree, "Recorded video inspection").props.value, first.receipt.id); assert.equal(selected.at(-1), first.receipt.id); assert.ok(calls.every(c => !c.init.method)); p.runtime.dispose();
  }, url => Response.json(url.includes(second.receipt.id) ? second : first));
});

test("display/native and requested-window substitutions fail before any preview image is shown", async () => {
  for (const mutate of [v => { v.previews[0].nativeSha256 = inspectionSha("9"); }, v => { v.previews[0].url = "https://example.test/frame.png"; }, v => { v.specification.parameters.startOrdinal = 301; }, v => { v.report.input.sha256 = inspectionSha("9"); }]) {
    const wrong = windowView(); mutate(wrong); await withFetch(async () => { const p = await panel("VideoInspectionWorkbench", propsFor()), tree = await p.flush(); assert.match(text(tree), /differ|do not match/); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0); p.runtime.dispose(); }, () => Response.json(wrong));
  }
});

test("closed, pending and active cases disable admission; failed receipt stays readable without fabricated PNGs", async () => {
  await withFetch(async () => {
    for (const change of [p => { p.pending = true; }, p => { p.detail.case.status = "closed"; }, p => { p.analyzers[0].available = false; }, p => { p.detail.attempts = [{ id: inspectionId(51), experimentId: p.detail.experiments[0].id, status: "running" }]; }]) { const props = propsFor(); change(props); const p = await panel("VideoInspectionWorkbench", props), tree = await p.flush(); assert.equal(renderedButton(tree, "Inspect selected video window").props.disabled, true); p.runtime.dispose(); }
  }, () => Response.json(windowView()));
  const failed = windowView(); failed.report = null; failed.reportArtifact = null; failed.previews = []; failed.receipt.completion = "failed"; failed.receipt.execution = { stderr: "requested ordinal unavailable; preserved refusal" };
  await withFetch(async () => { const p = await panel("VideoInspectionWorkbench", propsFor(failed)), tree = await p.flush(); assert.match(text(tree), /Inspection failed/); assert.ok(text(tree).includes("preserved refusal")); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0); assert.ok(renderedButton(tree, "Open receipt / export")); p.runtime.dispose(); }, () => Response.json(failed));
});

test("case switches abort in-flight timing/preview reads and cannot paint prior evidence into a new case", async () => {
  let release; await withFetch(async calls => { const view = windowView(), props = propsFor(view), p = await panel("VideoInspectionWorkbench", props); await p.flush(); props.detail = { ...props.detail, case: { ...props.detail.case, id: inspectionId(100) }, evidence: [], receipts: [] }; props.evidenceId = ""; await p.flush(); assert.equal(calls[0].init.signal.aborted, true); release(Response.json(view)); await p.runtime.flushEffects(); assert.equal(renderedNodes(p.render(), n => n.type === "img").length, 0); p.runtime.dispose(); }, () => new Promise(resolve => { release = resolve; }));
});
