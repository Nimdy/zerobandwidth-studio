import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton } from "./component-runtime.mjs";
import { jpegReport, jpegView, jpegId, jpegSha } from "./fixtures/jpeg-structure-contract.mjs";
const moduleName = "@/components/rnd/forensics/jpeg-workbench";
async function mounted(name, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] });
  const module = await runtime.load(moduleName), render = () => runtime.render(module[name], props);
  return { runtime, render, async flush() { render(); await runtime.flushEffects(); return render(); } };
}
function propsFor(view = jpegView()) {
  return { detail: { case: { id: view.evidence.caseId, title: "Retained controls", status: "open" }, evidence: [view.evidence], experiments: [], attempts: [], receipts: [view.receipt], acquisitions: [], audit: [] }, analyzers: [{ id: "jpeg-structure", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}

test("analyst JPEG delegates one frozen inspection to the shared admission owner and honors pending without a second transport", async () => {
  const oldFetch = globalThis.fetch, calls = [], admitted = []; let release, refreshed = 0;
  globalThis.fetch = async (...args) => { calls.push(args); throw new Error("Unexpected direct JPEG transport"); };
  try {
    const props = propsFor(); props.detail.receipts = []; props.refresh = async () => { refreshed++; };
    props.onRunInspection = async (id, parameters) => { admitted.push({ id, parameters }); await new Promise(resolve => { release = resolve; }); };
    const v = await mounted("JpegWorkbench", props), tree = await v.flush(), run = renderedButton(tree, "Inspect JPEG structure").props.onClick;
    const first = run(), repeated = run(); assert.equal(admitted.length, 1); assert.deepEqual(admitted[0], { id: "jpeg-structure", parameters: { version: "jpeg-structure/v1" } });
    release(); await Promise.all([first, repeated]); assert.equal(calls.length, 0); assert.equal(refreshed, 0, "shared owner also owns refresh");
    props.pending = true; assert.equal(renderedButton(v.render(), "Inspect JPEG structure").props.disabled, true); v.runtime.dispose();
  } finally { globalThis.fetch = oldFetch; }
});

test("analysis keeps exact quantization integers visible with source markers and compact scientific policy", async () => {
  const v = await mounted("JpegReportPanel", { report: jpegReport() }), tree = v.render();
  const cells = renderedNodes(tree, n => n.props["data-quantization-cell"] !== undefined); assert.equal(cells.length, 64);
  assert.equal(renderedText(cells.find(n => n.props["data-quantization-cell"] === "1:0")), "3");
  assert.equal(renderedNodes(tree, n => n.type === "table" && n.props["aria-label"] === "JPEG marker sequence").length, 1);
  assert.equal(renderedNodes(tree, n => ["img", "canvas", "video"].includes(n.type)).length, 0); v.runtime.dispose();
});

test("analyst comparison shows two measured matrices and readable source facts while preserving exact differences behind details", async () => {
  const a = jpegView(), b = structuredClone(a); b.evidence.originalFilename = "other-quantization.jpg"; b.evidence.id = jpegId(31); b.evidence.original.sha256 = jpegSha("e"); b.receipt.id = jpegId(32);
  b.report.input.evidenceId = b.evidence.id; b.report.input.sha256 = b.evidence.original.sha256;
  b.report.quantizationTables[0].valuesNaturalOrder[0] = 11; b.report.quantizationTables[0].valuesZigZag[0] = 11;
  const originalA = structuredClone(a.report), originalB = structuredClone(b.report), v = await mounted("JpegInspectionComparison", { a, b }), tree = v.render();
  for (const label of ["JPEG comparison source A", "JPEG comparison source B"]) {
    const source = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(source.length, 1);
    assert.equal(renderedNodes(source[0], n => n.props["data-quantization-cell"] !== undefined).length, 64);
  }
  const changed = renderedNodes(tree, n => n.type === "td" && n.props["data-quantization-cell"] === "0:0");
  assert.deepEqual(changed.map(renderedText), ["1", "11"]); assert.ok(changed.every(n => n.props["data-different"] === true));
  const table = renderedNodes(tree, n => n.type === "table" && n.props["aria-label"] === "JPEG comparison measurements")[0];
  assert.match(renderedText(table), /64 × 48/); assert.match(renderedText(table), /Table 0: 8-bit, 64 recorded values/);
  const details = renderedNodes(tree, n => n.type === "details"); assert.ok(details.length); assert.ok(details.every(n => n.props.open !== true), "raw values are disclosed on demand");
  assert.deepEqual(a.report, originalA); assert.deepEqual(b.report, originalB); v.runtime.dispose();
});

test("switching analysis and compare retains one verified report, reports its receipt to the inspector and never submits work", async () => {
  const originalFetch = globalThis.fetch, calls = [], selected = [], view = jpegView();
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return Response.json(view); };
  try {
    const props = propsFor(view); props.onSelectReceipt = id => selected.push(id); const v = await mounted("JpegWorkbench", props); await v.flush(); await v.flush();
    assert.equal(selected.at(-1), view.receipt.id); assert.equal(calls.length, 1);
    props.mode = "compare"; await v.flush(); props.mode = "analysis"; const tree = await v.flush(); assert.equal(calls.length, 1);
    assert.equal(renderedNodes(tree, n => n.props["data-quantization-cell"] !== undefined).length, 64);
    assert.match(renderedText(tree), /UNKNOWN: tampering · double compression · encoder quality · entropy/);
    assert.ok(calls.every(c => !c.init.method || c.init.method === "GET")); v.runtime.dispose();
  } finally { globalThis.fetch = originalFetch; }
});
