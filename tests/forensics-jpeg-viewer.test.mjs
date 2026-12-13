import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { jpegReport, jpegView, jpegId, jpegSha } from "./fixtures/jpeg-structure-contract.mjs";
const moduleName = "@/components/rnd/forensics/jpeg-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const matches = renderedNodes(tree, node => node.props["aria-label"] === label); assert.equal(matches.length, 1, label); return matches[0]; };
async function panel(component, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName);
  const render = () => runtime.render(module[component], props);
  return { runtime, props, render, flush: async () => { render(); await runtime.flushEffects(); return render(); } };
}
async function withFetch(run, responder = () => Response.json({})) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = original; }
}
function propsFor(view = jpegView()) {
  const detail = { case: { id: view.evidence.caseId, title: "JPEG inspection", status: "open" }, evidence: [view.evidence], experiments: [], attempts: [], receipts: [view.receipt], acquisitions: [], audit: [] };
  return { detail, analyzers: [{ id: "jpeg-structure", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}

test("actual JPEG report controls show recorded frame geometry, marker offsets, exact 8x8 quantization and encoded scan limitations", async () => {
  const v = await panel("JpegReportPanel", { report: jpegReport() }); let tree = v.render();
  assert.match(renderedText(tree), /64 × 48/); assert.match(renderedText(control(tree, "JPEG marker sequence")), /SOF0.*115/s);
  await clickRendered(renderedButton(tree, "Coding tables")); tree = v.render();
  const cells = renderedNodes(tree, node => node.props["data-quantization-cell"]); assert.equal(cells.length, 64); assert.equal(renderedText(cells.find(c => c.props["data-quantization-cell"] === "1:0")), "3");
  assert.match(renderedText(tree), /not confidence or suspicion/); assert.match(renderedText(tree), /not decoded or validated/);
  await clickRendered(renderedButton(tree, "Scans & restarts")); tree = v.render(); assert.match(text(tree), /SOS at 128/); assert.match(text(tree), /Entropy byte offset 138/);
  assert.equal(renderedNodes(tree, node => ["img", "image", "video", "canvas"].includes(node.type)).length, 0); v.runtime.dispose();
});

test("actual JPEG workbench loads recorded JSON once, exposes exact provenance, compares another recorded inspection and hands off existing export", async () => {
  const first = jpegView(), second = structuredClone(first); second.receipt.id = jpegId(20); second.evidence.originalFilename = "metadata-only.jpg"; second.evidence.id = jpegId(21); second.report.input.evidenceId = second.evidence.id;
  second.evidence.original.id = jpegId(22); second.evidence.original.sha256 = jpegSha("3"); second.receipt.inputs = [second.evidence.original]; second.report.input.sha256 = second.evidence.original.sha256; second.report.input.byteLength = second.evidence.original.byteLength;
  await withFetch(async calls => {
    let opened = ""; const props = propsFor(first); props.detail.evidence.push(second.evidence); props.detail.receipts.push(second.receipt); props.onViewReceipt = id => { opened = id; };
    const v = await panel("JpegWorkbench", props); let tree = await v.flush();
    assert.equal(calls.length, 1); assert.equal(calls[0].init.method, undefined); assert.equal(calls[0].url, `/api/forensics/jpeg/${first.receipt.id}?caseId=${first.evidence.caseId}`);
    assert.match(renderedText(tree), new RegExp(first.evidence.original.sha256)); assert.match(renderedText(tree), new RegExp(first.receipt.receiptSha256)); assert.match(renderedText(tree), new RegExp(first.report.parserSourceSha256));
    control(tree, "Compare recorded JPEG inspection").props.onChange({ target: { value: second.receipt.id } }); tree = await v.flush();
    assert.equal(calls.length, 2); assert.equal(calls[1].init.method, undefined); assert.match(text(tree), /Source bytes: different · coding declarations: same/);
    assert.match(renderedText(tree), /Different structure does not establish editing, tampering, double compression/);
    await clickRendered(renderedButton(tree, "Open receipt / export")); assert.equal(opened, first.receipt.id); assert.equal(calls.length, 2, "opening existing receipt performs no new export or execution");
    const download = renderedNodes(tree, node => node.type === "a" && renderedText(node) === "Download recorded report.json")[0]; assert.equal(download.props.href, `/api/forensics/artifacts/${first.reportArtifact.id}?caseId=${first.evidence.caseId}`);
    assert.equal(renderedNodes(tree, node => ["img", "image", "video", "canvas"].includes(node.type)).length, 0); v.runtime.dispose();
  }, url => Response.json(url.includes(second.receipt.id) ? second : first));
});

test("JPEG run control admits exactly the selected acquired evidence and fixed version through the ordinary experiment API", async () => withFetch(async calls => {
  const props = propsFor(); props.detail.receipts = []; let refreshed = 0; props.refresh = async () => { refreshed++; };
  const v = await panel("JpegWorkbench", props); let tree = await v.flush(); assert.equal(calls.length, 0);
  await clickRendered(renderedButton(tree, "Inspect JPEG structure")); tree = v.render(); assert.equal(calls.length, 1); const call = calls[0], input = JSON.parse(call.init.body);
  assert.equal(call.url, "/api/forensics/experiments"); assert.equal(call.init.method, "POST"); assert.deepEqual({ ...input, idempotencyKey: "generated" }, { caseId: props.detail.case.id, evidenceId: props.evidenceId, analyzerId: "jpeg-structure", parameters: { version: "jpeg-structure/v1" }, idempotencyKey: "generated" }); assert.match(input.idempotencyKey, /^[a-f0-9-]{36}$/); assert.equal(refreshed, 1);
  assert.match(renderedText(tree), /existing CPU worker/); assert.match(renderedText(tree), /Tampering, double compression, encoder quality and entropy validity remain UNKNOWN/); v.runtime.dispose();
}));

test("JPEG unavailable, closed, oversized and active cases disable admission while retained unsupported and failure outcomes remain visible", async () => {
  await withFetch(async calls => {
    for (const change of [p => { p.analyzers[0].available = false; p.analyzers[0].reason = "Pinned JPEG analyzer not installed"; }, p => { p.detail.case.status = "closed"; }, p => { p.detail.evidence[0].original.byteLength = 33554433; }, p => { p.detail.experiments = [{ id: jpegId(50), analyzer: { id: "jpeg-structure" }, inputs: [{ evidenceId: p.evidenceId }] }]; p.detail.attempts = [{ id: jpegId(51), experimentId: jpegId(50), status: "running" }]; }]) {
      const props = propsFor(); props.detail.receipts = []; change(props); const v = await panel("JpegWorkbench", props), tree = await v.flush(); assert.equal(renderedButton(tree, "Inspect JPEG structure").props.disabled, true); v.runtime.dispose();
    }
    assert.equal(calls.length, 0);
  });
  const failed = jpegView(); failed.report = null; failed.reportArtifact = null; failed.receipt.completion = "failed"; failed.receipt.limitations = ["JPEG parser refused truncated segment at byte 71"]; failed.receipt.execution = { stderr: "preserved diagnostic fixture" };
  await withFetch(async () => { const v = await panel("JpegWorkbench", propsFor(failed)), tree = await v.flush(); assert.match(renderedText(tree), /Inspection failed · no validated JPEG report/); assert.match(renderedText(tree), /refused truncated segment at byte 71/); assert.match(renderedText(tree), /preserved diagnostic fixture/); assert.ok(renderedButton(tree, "Open receipt / export")); v.runtime.dispose(); }, () => Response.json(failed));
  const unsupported = jpegReport(); Object.assign(unsupported, { applicability: "NOT_APPLICABLE", reason: "Not a JPEG source", encoding: null, frame: null, markers: [], quantizationTables: [], huffmanTables: [], scans: [], parseComplete: false, endOfImageOffset: null, trailingBytes: null });
  const v = await panel("JpegReportPanel", { report: unsupported }); assert.match(text(v.render()), /NOT_APPLICABLE · Not a JPEG source/); v.runtime.dispose();
});

test("switching a JPEG case aborts an in-flight read and never shows a late report from the previous case", async () => {
  let release;
  await withFetch(async calls => {
    const view = jpegView(), props = propsFor(view), v = await panel("JpegWorkbench", props); await v.flush(); assert.equal(calls.length, 1);
    props.detail = { ...props.detail, case: { ...props.detail.case, id: jpegId(100) }, evidence: [], receipts: [] }; props.evidenceId = ""; await v.flush();
    assert.equal(calls[0].init.signal.aborted, true); release(Response.json(view)); await v.runtime.flushEffects(); const tree = v.render();
    assert.equal(renderedNodes(tree, node => node.props["aria-label"] === "Recorded JPEG structure").length, 0); assert.equal(calls.length, 1); v.runtime.dispose();
  }, () => new Promise(resolve => { release = resolve; }));
});
