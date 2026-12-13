import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { pixelReport, pixelView, pixelId, pixelSha } from "./fixtures/pixel-domain-contract.mjs";
const moduleName = "@/components/rnd/forensics/pixel-workbench";
const plots = "@/components/rnd/forensics/pixel-plots";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const matches = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(matches.length, 1, label); return matches[0]; };
const noMediaDecoder = tree => assert.equal(renderedNodes(tree, n => ["img", "image", "video", "canvas"].includes(n.type)).length, 0);
async function panel(component, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName, plots] }), module = await runtime.load(moduleName);
  const render = () => runtime.render(module[component], props);
  return { runtime, props, render, flush: async () => { render(); await runtime.flushEffects(); return render(); } };
}
async function withFetch(run, responder = () => Response.json({})) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = original; }
}
function propsFor(view = pixelView()) {
  const detail = { case: { id: view.evidence.caseId, title: "Pixel inspection", status: "open" }, evidence: [view.evidence], experiments: [], attempts: [], receipts: [view.receipt], acquisitions: [], audit: [] };
  return { detail, analyzers: [{ id: "pixel-domain", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}
function secondView() {
  const view = pixelView(); view.receipt.id = pixelId(20); view.evidence.id = pixelId(21); view.evidence.original.id = pixelId(22); view.evidence.original.sha256 = pixelSha("3"); view.evidence.originalFilename = "separately-acquired.pgm";
  Object.assign(view.report.input, { evidenceId: view.evidence.id, sha256: view.evidence.original.sha256 }); view.report.nativeFrame.sourceEvidenceId = view.evidence.id; view.receipt.inputs = [view.evidence.original]; view.specification.inputs = [{ evidenceId: view.evidence.id, artifact: view.evidence.original, role: "source", ordinal: 0 }]; return view;
}

test("pixel surface renders recorded energy and four signed ACF lags as accessible SVG and exact values without decoding original media", async () => {
  const v = await panel("PixelReportPanel", { report: pixelReport() }), tree = v.render();
  const bars = renderedNodes(tree, n => n.type === "rect" && n.props["data-value"] !== undefined), points = renderedNodes(tree, n => n.type === "circle");
  assert.deepEqual(bars.map(n => n.props["data-value"]), [1, 1]); assert.equal(points.length, 8);
  const first = points.find(p => p.props["data-lag"] === 1 && p.props["data-direction"] === "horizontal"); assert.equal(first.props["data-value"], -15 / 16); assert.equal(first.props.cy, 161.5);
  assert.equal(renderedText(renderedNodes(tree, n => n.props["data-pixel-acf"] === "0:1:horizontal")[0]), "-0.9375");
  assert.match(text(tree), /16 × 16 · gray · 8\s*-bit/); assert.match(text(tree), /gray · unsigned 8-bit code values/); assert.match(text(tree), /red component is not luminance/);
  assert.ok(control(tree, "Recorded horizontal and vertical forward-difference energy")); assert.ok(control(tree, "Recorded directional autocorrelation values")); noMediaDecoder(tree); v.runtime.dispose();
});

test("constant and unsupported pixel domains preserve undefined ACF and unavailable measurements rather than plotting zeros", async () => {
  const constant = pixelReport(); constant.metrics.summary = { minimum: 42, maximum: 42, mean: 42, variance: 0 };
  for (const axis of ["horizontal", "vertical"]) Object.assign(constant.metrics.energy[axis], { sumSquaredDifference: "0", meanSquaredDifference: 0, normalizedMeanSquaredDifference: 0 });
  Object.assign(constant.metrics.autocorrelation, { status: "NOT_APPLICABLE", reason: "Selected component has zero variance." }); constant.metrics.autocorrelation.lags.forEach(l => { l.horizontal.value = null; l.vertical.value = null; });
  const v = await panel("PixelReportPanel", { report: constant }), tree = v.render();
  assert.equal(renderedNodes(tree, n => n.type === "circle" || n.type === "polyline").length, 0); assert.equal(renderedNodes(tree, n => n.props["data-pixel-acf"] && renderedText(n) === "Unavailable").length, 8);
  assert.deepEqual(renderedNodes(tree, n => n.type === "rect" && n.props["data-value"] !== undefined).map(n => n.props["data-value"]), [0, 0]); assert.match(text(tree), /zero variance/); noMediaDecoder(tree); v.runtime.dispose();
  const unsupported = pixelReport(); Object.assign(unsupported, { applicability: "NOT_APPLICABLE", reason: "Native gray16le component is not an 8-bit analysis domain.", analysisPlane: null, metrics: null }); Object.assign(unsupported.nativeFrame, { nativePixelFormat: "gray16le", bitDepth: 16, rawByteLength: 512 });
  const u = await panel("PixelReportPanel", { report: unsupported }), unavailable = u.render(); assert.match(text(unavailable), /NOT_APPLICABLE/); assert.match(text(unavailable), /gray16le · 16\s*-bit/); assert.equal(renderedNodes(unavailable, n => n.type === "svg").length, 0); u.runtime.dispose();
});

test("pixel workbench reads source-bound recorded JSON, compares existing reports and hands off the selected sealed receipt without executing", async () => {
  const first = pixelView(), second = secondView();
  await withFetch(async calls => {
    let opened = ""; const props = propsFor(first); props.detail.evidence.push(second.evidence); props.detail.receipts.push(second.receipt); props.onViewReceipt = id => { opened = id; };
    const v = await panel("PixelWorkbench", props); let tree = await v.flush(); assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/forensics/pixel/${first.receipt.id}?caseId=${first.evidence.caseId}`); assert.equal(calls[0].init.method, undefined);
    for (const hash of [first.evidence.original.sha256, first.receipt.receiptSha256, first.report.methodSourceSha256, first.report.nativeFrame.outputSha256, first.report.analysisPlane.sha256]) assert.ok(renderedText(tree).includes(hash));
    props.mode = "compare"; tree = await v.flush(); control(tree, "Compare recorded pixel inspection").props.onChange({ target: { value: second.receipt.id } }); tree = await v.flush(); assert.equal(calls.length, 2); assert.match(text(tree), /Source bytes: different/); assert.match(text(tree), /compatible recorded conventions/);
    assert.equal(renderedNodes(tree, n => n.type === "circle").length, 16); await clickRendered(renderedButton(tree, "Open receipt / export")); assert.equal(opened, first.receipt.id); assert.equal(calls.length, 2);
    const otherReceipt = control(tree, "Open pixel comparison B receipt"); await clickRendered(otherReceipt); assert.equal(opened, second.receipt.id);
    const download = renderedNodes(tree, n => n.type === "a" && renderedText(n) === "Download recorded report.json")[0]; assert.equal(download.props.href, `/api/forensics/artifacts/${first.reportArtifact.id}?caseId=${first.evidence.caseId}`); noMediaDecoder(tree); v.runtime.dispose();
  }, url => Response.json(url.includes(second.receipt.id) ? second : first));
});

test("pixel comparison refuses overlaid plots when color domains differ while keeping recorded source identities and fields", async () => {
  const a = pixelView(), b = secondView(); b.report.nativeFrame.streamColorDeclarations.color_range = "pc";
  const v = await panel("PixelInspectionComparison", { a, b }), tree = v.render(); assert.match(text(tree), /Plots are not overlaid across incompatible measurement domains/); assert.match(text(tree), /Color range: Unknown/); assert.match(text(tree), /Color range: pc/); assert.equal(renderedNodes(tree, n => n.type === "svg").length, 0); assert.ok(control(tree, "Pixel comparison recorded measurements")); v.runtime.dispose();
});

test("pixel run uses the shared pending callback with exactly the frozen policy and rejects a second stale-handler click", async () => withFetch(async calls => {
  const props = propsFor(); props.detail.receipts = []; let release, admissions = [];
  props.onRunInspection = (id, policy) => { admissions.push({ id, policy }); return new Promise(resolve => { release = resolve; }); };
  const v = await panel("PixelWorkbench", props); let tree = await v.flush(); const button = renderedButton(tree, "Inspect pixel structure"); const first = button.props.onClick(), duplicate = button.props.onClick();
  assert.deepEqual(admissions, [{ id: "pixel-domain", policy: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] } }]); release(); await Promise.all([first, duplicate]); tree = v.render(); assert.equal(calls.length, 0); assert.match(text(tree), /existing CPU worker/); assert.match(text(tree), /UNKNOWN: resampling · interpolation kernel · manipulation/); v.runtime.dispose();
}));

test("standalone pixel run uses the existing experiment API with selected evidence and no extra processing settings", async () => withFetch(async calls => {
  const props = propsFor(); props.detail.receipts = []; let refreshed = 0; props.refresh = async () => { refreshed++; };
  const v = await panel("PixelWorkbench", props); const tree = await v.flush(); await clickRendered(renderedButton(tree, "Inspect pixel structure")); assert.equal(calls.length, 1); assert.equal(calls[0].url, "/api/forensics/experiments"); assert.equal(calls[0].init.method, "POST");
  const spec = JSON.parse(calls[0].init.body); assert.deepEqual({ ...spec, idempotencyKey: "generated" }, { caseId: props.detail.case.id, evidenceId: props.evidenceId, analyzerId: "pixel-domain", parameters: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] }, idempotencyKey: "generated" }); assert.match(spec.idempotencyKey, /^[a-f0-9-]{36}$/); assert.equal(refreshed, 1); v.runtime.dispose();
}));

test("unavailable, closed, pending, oversized and active pixel inspections disable admission without losing failure receipts", async () => {
  await withFetch(async calls => {
    for (const change of [p => { p.analyzers[0].available = false; }, p => { p.detail.case.status = "closed"; }, p => { p.pending = true; }, p => { p.detail.evidence[0].original.byteLength = 33554433; }, p => { p.detail.experiments = [{ id: pixelId(50), analyzer: { id: "pixel-domain" }, inputs: [{ evidenceId: p.evidenceId }] }]; p.detail.attempts = [{ id: pixelId(51), experimentId: pixelId(50), status: "running" }]; }]) {
      const props = propsFor(); props.detail.receipts = []; change(props); const v = await panel("PixelWorkbench", props), tree = await v.flush(); assert.equal(renderedButton(tree, "Inspect pixel structure").props.disabled, true); v.runtime.dispose();
    }
    assert.equal(calls.length, 0);
  });
  const failed = pixelView(); Object.assign(failed, { report: null, reportArtifact: null }); failed.receipt.completion = "failed"; failed.receipt.limitations = ["Native decoder refused malformed media."]; failed.receipt.execution = { stderr: "retained native diagnostic" };
  await withFetch(async () => { const v = await panel("PixelWorkbench", propsFor(failed)), tree = await v.flush(); assert.match(text(tree), /Inspection failed · no validated pixel report/); assert.match(text(tree), /retained native diagnostic/); assert.ok(renderedButton(tree, "Open receipt / export")); v.runtime.dispose(); }, () => Response.json(failed));
});

test("pixel source substitution is rejected before rendering measurements and stale case reads are aborted", async () => {
  const mismatched = pixelView(); mismatched.report.input.sha256 = pixelSha("4");
  await withFetch(async () => { const v = await panel("PixelWorkbench", propsFor()), tree = await v.flush(); assert.match(text(tree), /do not match the acquired source/); assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Recorded pixel-domain measurements").length, 0); v.runtime.dispose(); }, () => Response.json(mismatched));
  let release;
  await withFetch(async calls => {
    const view = pixelView(), props = propsFor(view), v = await panel("PixelWorkbench", props); await v.flush(); props.detail = { ...props.detail, case: { ...props.detail.case, id: pixelId(100) }, evidence: [], receipts: [] }; props.evidenceId = ""; await v.flush(); assert.equal(calls[0].init.signal.aborted, true); release(Response.json(view)); await v.runtime.flushEffects(); assert.equal(renderedNodes(v.render(), n => n.props["aria-label"] === "Recorded pixel-domain measurements").length, 0); assert.equal(calls.length, 1); v.runtime.dispose();
  }, () => new Promise(resolve => { release = resolve; }));
});
