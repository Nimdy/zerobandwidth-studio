import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { captureResidualView, captureResidualProps, captureResidualId, captureResidualSha } from "./fixtures/capture-residual-ui-contract.mjs";

const moduleName = "@/components/rnd/forensics/capture-residual-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const nodes = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };
const noOriginalDecoder = tree => assert.equal(renderedNodes(tree, n => ["video", "audio", "canvas", "object", "embed"].includes(n.type)).length, 0);
async function panel(component, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName);
  assert.equal(typeof module[component], "function");
  const render = () => runtime.render(module[component], props);
  return { runtime, module, props, render, flush: async () => { for (let i = 0; i < 5; i++) { render(); await runtime.flushEffects(); } return render(); } };
}
async function withFetch(run, responder) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = original; }
}
const readView = view => url => {
  for (const s of view.sources) for (const kind of ["jpeg", "pixel"]) if (url.includes(s[kind].receipt.id)) return Response.json(s[kind]);
  return Response.json(view);
};

test("F8.1 shows governed images beside exact residual quantities, native identity and unavailable coverage", async () => {
  const view = captureResidualView(), p = await panel("CaptureResidualReportPanel", { view }), tree = p.render();
  assert.equal(renderedNodes(tree, n => n.type === "img").length, 2);
  for (const [i, letter] of ["A", "B"].entries()) {
    const image = control(tree, `Residual source ${letter} display derivative`);
    assert.equal(image.props["data-native-sha256"], view.sources[i].pixel.report.nativeFrame.outputSha256);
    assert.equal(image.props["data-display-sha256"], view.previews[i].artifact.sha256);
  }
  assert.match(text(control(tree, "Exact residual measurements")), /Cross-capture covariance 115600\/9/);
  assert.match(text(control(tree, "Exact residual measurements")), /Half centered paired-difference energy 0\/1/);
  assert.match(text(control(tree, "Exact residual integer accumulators")), /196 0 0 203918400 203918400 203918400 0/);
  assert.match(text(control(tree, "Residual measured coverage")), /Interior measured: 196\s*\/\s*256.*Unavailable one-pixel border: 60.*Outside raster: uninspected/);
  assert.match(text(tree), /NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING/);
  assert.match(text(tree), /CONTROLLED_DEMONSTRATION/); assert.match(text(tree), /device attribution · authenticity · manipulation: UNKNOWN/);
  noOriginalDecoder(tree); p.runtime.dispose();
});

test("one explicit Run admits only the four ordered selected parent receipts and frozen controlled policy", async () => {
  const view = captureResidualView(); await withFetch(async calls => {
    const props = captureResidualProps(view), admitted = []; let release;
    props.onRunInspection = (...args) => { admitted.push(args); return new Promise(resolve => { release = resolve; }); };
    const p = await panel("CaptureResidualWorkbench", props); let tree = await p.flush();
    assert.equal(renderedButton(tree, "Compare retained image residuals").props.disabled, false);
    const button = renderedButton(tree, "Compare retained image residuals"), a = button.props.onClick(), b = button.props.onClick();
    assert.deepEqual(admitted, [["capture-residual", { version: "capture-residual-repeatability/v1", inputKind: "CONTROLLED_DEMONSTRATION" }, view.sources.flatMap(s => [s.jpeg.receipt.id, s.pixel.receipt.id])]]);
    release(); await Promise.all([a, b]); tree = p.render(); assert.match(text(tree), /No original decode or seek is requested/);
    assert.ok(calls.every(c => !c.init.method)); noOriginalDecoder(tree); p.runtime.dispose();
  }, readView(view));
});

test("fallback admission POST contains no original bytes, evidence grant, arbitrary artifact or measurement setting", async () => {
  const view = captureResidualView(); await withFetch(async calls => {
    const p = await panel("CaptureResidualWorkbench", captureResidualProps(view)); const tree = await p.flush();
    await clickRendered(renderedButton(tree, "Compare retained image residuals"));
    const posted = calls.filter(c => c.init.method === "POST"); assert.equal(posted.length, 1); assert.equal(posted[0].url, "/api/forensics/experiments");
    const body = JSON.parse(posted[0].init.body); assert.deepEqual(body.sourceReceiptIds, view.sources.flatMap(s => [s.jpeg.receipt.id, s.pixel.receipt.id]));
    assert.deepEqual(body.parameters, { version: "capture-residual-repeatability/v1", inputKind: "CONTROLLED_DEMONSTRATION" });
    for (const key of ["evidenceId", "artifactIds", "source", "threshold", "roi", "deviceId"]) assert.equal(body[key], undefined);
    p.runtime.dispose();
  }, (url, init) => init.method === "POST" ? Response.json({}) : readView(view)(url));
});

test("source, parent, raw identity, formula or display substitutions refuse before candidate images appear", async () => {
  const mutations = [
    v => { v.receipt.caseId = captureResidualId(999); },
    v => { v.report.sources[0].sourceArtifact.sha256 = captureResidualSha("9"); },
    v => { v.report.sources[1].pixel.receiptSha256 = captureResidualSha("9"); },
    v => { v.sources[0].pixel.report.nativeFrame.outputSha256 = captureResidualSha("9"); },
    v => { v.specification.parameters.sources[0].pixel.receiptMaterialJson = "{}"; },
    v => { v.specification.parameters.sources.reverse(); },
    v => { v.report.measurements.covariance.numerator = "1"; },
    v => { v.previews[0].url = "https://example.test/substituted.png"; },
    v => { v.previews[1].sourceNativeSha256 = captureResidualSha("9"); },
    v => { v.previews[0].artifact.id = captureResidualId(999); },
    v => { v.previews[0].displayOnly = false; },
  ];
  for (const mutate of mutations) {
    const good = captureResidualView(), wrong = structuredClone(good); mutate(wrong);
    await withFetch(async () => { const p = await panel("CaptureResidualWorkbench", captureResidualProps(good)), tree = await p.flush(); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0); p.runtime.dispose(); }, url => url.includes("/capture-residual/") ? Response.json(wrong) : readView(good)(url));
  }
});

test("incomplete or incompatible native parents disable admission without converting the source", async () => {
  for (const mutate of [
    v => { v.sources[0].jpeg.receipt.completion = "partial"; },
    v => { v.sources[1].jpeg.report.trailingBytes = 1; },
    v => { v.sources[1].pixel.report.nativeFrame.streamColorDeclarations.color_transfer = "bt709"; },
    v => { v.sources[1].pixel.report.analysisPlane.component = "red"; },
  ]) {
    const good = captureResidualView(), wrong = structuredClone(good); mutate(wrong);
    await withFetch(async () => { const props = captureResidualProps(good); props.detail.receipts = props.detail.receipts.filter(r => r.analyzer.id !== "capture-residual"); const p = await panel("CaptureResidualWorkbench", props), tree = await p.flush(); assert.equal(renderedButton(tree, "Compare retained image residuals").props.disabled, true); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); noOriginalDecoder(tree); p.runtime.dispose(); }, readView(wrong));
  }
});

test("closed pending unavailable active and missing-parent cases cannot admit another comparison", async () => {
  const view = captureResidualView();
  for (const change of [p => { p.pending = true; }, p => { p.detail.case.status = "closed"; }, p => { p.analyzers[0].available = false; }, p => { p.detail.attempts = [{ id: captureResidualId(999), experimentId: view.specification.id, status: "running" }]; }, p => { p.detail.receipts = p.detail.receipts.filter(r => r.id !== view.sources[1].pixel.receipt.id); }])
    await withFetch(async () => { const props = captureResidualProps(view); change(props); const p = await panel("CaptureResidualWorkbench", props), tree = await p.flush(); assert.equal(renderedButton(tree, "Compare retained image residuals").props.disabled, true); p.runtime.dispose(); }, readView(view));
});

test("receipt and parent provenance actions preserve exact recorded identities and report download", async () => {
  const view = captureResidualView(); await withFetch(async () => {
    const props = captureResidualProps(view), selected = [], opened = []; props.onSelectReceipt = id => selected.push(id); props.onViewReceipt = (...args) => opened.push(args);
    const p = await panel("CaptureResidualWorkbench", props), tree = await p.flush(); assert.equal(selected.at(-1), view.receipt.id);
    await clickRendered(renderedButton(tree, "Open receipt / export"));
    await clickRendered(renderedButton(tree, "Open source B native pixel parent receipt"));
    assert.deepEqual(opened, [[view.receipt.id], [view.sources[1].pixel.receipt.id, view.receipt.id]]);
    const download = renderedNodes(tree, n => n.type === "a" && n.props.download === true); assert.equal(download.length, 1); assert.equal(download[0].props.href, `/api/forensics/artifacts/${view.reportArtifact.id}?caseId=${view.receipt.caseId}`);
    p.runtime.dispose();
  }, readView(view));
});

test("failed analysis preserves the exact failure instead of fabricating measurements or previews", async () => {
  const view = captureResidualView(); view.report = null; view.reportArtifact = null; view.previews = []; view.receipt.completion = "failed"; view.receipt.outputs = []; view.receipt.execution = { stderr: "preserved bounded native refusal" };
  await withFetch(async () => { const p = await panel("CaptureResidualWorkbench", captureResidualProps(view)), tree = await p.flush(); assert.match(text(tree), /Analysis failed \/ refused/); assert.match(text(tree), /preserved bounded native refusal/); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Exact residual measurements").length, 0); p.runtime.dispose(); }, readView(view));
});

test("preview load failure shows unavailable display without silently changing the measurement domain", async () => {
  const view = captureResidualView(), p = await panel("CaptureResidualReportPanel", { view }); let tree = p.render();
  const firstImage = renderedNodes(tree, n => n.type === "img")[0]; firstImage.props.onError(); tree = p.render();
  assert.equal(renderedNodes(tree, n => n.type === "img").length, 1); assert.match(text(tree), /Governed display unavailable/); assert.match(text(control(tree, "Exact residual measurements")), /115600\/9/); p.runtime.dispose();
});

test("case change aborts all outstanding reads and cannot display an earlier case's images", async () => {
  const view = captureResidualView(), waiting = [];
  await withFetch(async calls => { const props = captureResidualProps(view), p = await panel("CaptureResidualWorkbench", props); await p.flush(); props.detail = { ...props.detail, case: { ...props.detail.case, id: captureResidualId(999) }, evidence: [], receipts: [], experiments: [] }; props.evidenceId = ""; await p.flush(); assert.equal(calls.length, 5); assert.ok(calls.every(c => c.init.signal.aborted)); for (const w of waiting) w.resolve(readView(view)(w.url)); await p.runtime.flushEffects(); assert.equal(renderedNodes(p.render(), n => n.type === "img").length, 0); p.runtime.dispose(); }, url => new Promise(resolve => { waiting.push({ url, resolve }); }));
});
