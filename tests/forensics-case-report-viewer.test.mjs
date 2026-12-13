import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { reportDetail, reportOptions, reportSelection, reportCreated, reportProps, addReportMarker, reportId, reportSha } from "./fixtures/case-report-ui-contract.mjs";
const moduleName = "@/components/rnd/forensics/case-report-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const change = (tree, label, value) => control(tree, label).props.onChange({ target: { value } });
const check = (tree, label, checked = true) => control(tree, label).props.onChange({ target: { checked } });
const route = d => `/api/forensics/cases/${d.case.id}/reports`;
const noExecution = calls => assert.ok(calls.every(c => !/\/experiments|\/attempts|\/comfy|\/research/.test(c.url)));
async function panel(props, fetcher = async () => Response.json({ options: reportOptions(props.detail) })) {
  const old = globalThis.fetch, calls = []; globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return fetcher(String(url), init); };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName), draw = () => runtime.render(module.CaseReportWorkbench, props);
  return { calls, props, runtime, module, draw, flush: async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = old; } };
}
const selectReceipt = (p, r) => check(p.draw(), `Include report receipt ${r.id}`);
const selectFinding = (p, r, id = r.findings[0].id) => check(p.draw(), `Include finding ${r.id} ${id}`);

test("Reports reads only bounded documentation metadata until an explicit sealed selection is submitted", async () => {
  const props = reportProps(), p = await panel(props);
  try { const tree = await p.flush(); assert.deepEqual(p.calls.map(c => c.url), [route(props.detail)]); assert.ok(p.calls.every(c => !c.init.method)); assert.equal(renderedButton(tree, "Seal report and evidence package").props.disabled, true); assert.equal(control(tree, "Include case report original bytes").props.checked, false); assert.equal(renderedNodes(tree, n => n.type === "iframe").length, 0); assert.match(text(tree), /Selected records only/); assert.match(text(tree), /failed/); assert.match(text(tree), /partial/); noExecution(p.calls); } finally { p.dispose(); }
});

test("explicit ordered receipt findings notes and declaration pins produce one sealed package with an exact sandboxed report route", async () => {
  const detail = reportDetail(), props = reportProps(detail), submitted = []; let release;
  props.onCreateReport = selection => { submitted.push(selection); return new Promise(resolve => { release = () => resolve(reportCreated(detail, selection)); }); };
  const p = await panel(props);
  try { await p.flush(); selectReceipt(p, detail.receipts[2]); selectReceipt(p, detail.receipts[0]); selectFinding(p, detail.receipts[0]); const options = reportOptions(detail);
    check(p.draw(), `Include report note ${options.notes[1].event.id}`); check(p.draw(), `Include report declaration ${options.knownTransformations[1].event.id}`); check(p.draw(), "Include case report original bytes"); change(p.draw(), "Case report title", "Selected controlled recording");
    const button = renderedButton(p.draw(), "Seal report and evidence package"), a = button.props.onClick(), b = button.props.onClick(); assert.equal(submitted.length, 1);
    assert.deepEqual(submitted[0], { ...reportSelection(detail), title: "Selected controlled recording", receipts: [{ receiptId: detail.receipts[2].id, receiptSha256: detail.receipts[2].receiptSha256, findingIds: [] }, { receiptId: detail.receipts[0].id, receiptSha256: detail.receipts[0].receiptSha256, findingIds: [detail.receipts[0].findings[0].id] }], includeOriginals: true });
    release(); await Promise.all([a, b]); const tree = await p.flush(), frames = renderedNodes(tree, n => n.type === "iframe"); assert.equal(frames.length, 1); assert.equal(frames[0].props.sandbox, ""); assert.equal(frames[0].props.src, `/api/forensics/cases/${detail.case.id}/reports?exportId=${reportId(800)}&format=html`); assert.equal(frames[0].props.srcDoc, undefined); assert.equal(renderedNodes(tree, n => n.props.dangerouslySetInnerHTML).length, 0); assert.equal(renderedNodes(tree, n => n.type === "a" && text(n) === "Download evidence package").length, 1); assert.match(text(tree), /Included for offline byte verification/); assert.ok(p.calls.every(c => !c.init.method)); noExecution(p.calls);
  } finally { p.dispose(); }
});

test("receipt order and explicit finding order survive reordering without selecting other measurements", async () => {
  const detail = reportDetail(), props = reportProps(detail), submitted = []; props.onCreateReport = async s => { submitted.push(s); return reportCreated(detail, s); }; const p = await panel(props);
  try { await p.flush(); selectReceipt(p, detail.receipts[0]); selectReceipt(p, detail.receipts[1]); selectFinding(p, detail.receipts[0], "capture-time"); selectFinding(p, detail.receipts[0], "recorded-window"); await clickRendered(control(p.draw(), `Move report receipt ${detail.receipts[1].id} earlier`)); await clickRendered(renderedButton(p.draw(), "Seal report and evidence package")); assert.deepEqual(submitted[0].receipts.map(r => [r.receiptId, r.findingIds]), [[detail.receipts[1].id, []], [detail.receipts[0].id, ["capture-time", "recorded-window"]]]); } finally { p.dispose(); }
});

test("partial failures and unselected UNKNOWN remain visible beside exact scope and limitations", async () => {
  const detail = reportDetail(), p = await panel(reportProps(detail));
  try { await p.flush(); for (const r of detail.receipts) selectReceipt(p, r); const tree = p.draw(), selected = control(tree, "Selected report receipts"); assert.match(text(selected), /Physical capture time UNKNOWN/); assert.match(text(selected), /Only the selected sample window/); assert.match(text(selected), /Malformed input: no decoded native samples/); assert.match(text(selected), /no rescue decode/); assert.match(text(selected), /Whole-source coverage is UNKNOWN/); assert.equal(control(tree, `Include finding ${detail.receipts[0].id} capture-time`).props.checked, false); assert.equal(control(tree, `Include finding ${detail.receipts[2].id} decode-failure`).props.checked, false); } finally { p.dispose(); }
});

test("supporting receipt source inspection and comparison navigation retain real identities without admitting jobs", async () => {
  const detail = reportDetail(), props = reportProps(detail), opened = [], source = [], analyzed = [], compared = []; props.onViewReceipt = id => opened.push(id); props.onSelectEvidence = id => source.push(id); props.onAnalyzeEvidence = (...args) => analyzed.push(args); props.onCompareReceipts = (...args) => compared.push(args); const p = await panel(props);
  try { await p.flush(); const r = detail.receipts[0]; selectReceipt(p, r); let tree = p.draw(); await clickRendered(renderedButton(tree, `Open supporting receipt ${r.id.slice(0, 8)}`)); await clickRendered(renderedButton(tree, `Focus source ${detail.evidence[0].originalFilename}`)); await clickRendered(renderedButton(tree, `Inspect recorded ${r.analyzer.id} ${r.id.slice(0, 8)}`)); await clickRendered(renderedButton(tree, `Open recorded comparison ${r.id.slice(0, 8)}`)); assert.deepEqual(opened, [r.id]); assert.deepEqual(source, [detail.evidence[0].id]); assert.deepEqual(analyzed, [[detail.evidence[0].id, r.analyzer.id, r.id]]); assert.deepEqual(compared, [[detail.evidence[0].id, r.id, detail.receipts[1].id, r.analyzer.id]]); noExecution(p.calls); } finally { p.dispose(); }
});

test("only typed case-export markers reopen immutable reports and preserve historical receipt export separation", async () => {
  const detail = reportDetail(), result = reportCreated(detail); addReportMarker(detail, result); detail.audit.push({ ...detail.audit.at(-1), id: reportId(991), subjectId: reportId(999), details: { receiptId: detail.receipts[0].id, sha256: reportSha("b"), byteLength: 500, includeOriginals: false } }); const p = await panel(reportProps(detail), async url => Response.json(url === route(detail) ? { options: reportOptions(detail) } : result));
  try { let tree = await p.flush(); assert.equal(renderedNodes(tree, n => n.type === "button" && text(n).startsWith("Open case report ")).length, 1); await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n).startsWith("Open case report "))[0]); tree = await p.flush(); assert.equal(p.calls.at(-1).url, result.jsonUrl); assert.equal(renderedNodes(tree, n => n.type === "iframe")[0].props.src, result.htmlUrl); assert.match(text(tree), /Omitted; source-byte verification unavailable/); assert.ok(p.calls.every(c => !c.init.method)); } finally { p.dispose(); }
});

test("substituted case receipt selection or display URL prevents the report iframe and export actions", async () => {
  const mutations = [v => { v.report.case.id = reportId(999); }, v => { v.report.receipts[0].receipt.receiptSha256 = reportSha("b"); }, v => { v.report.selection.receipts[0].findingIds = ["not-a-retained-finding"]; }, v => { v.htmlUrl = "javascript:untrusted()"; }, v => { v.exportId = reportId(999); }];
  for (const [index, mutate] of mutations.entries()) {
    const detail = reportDetail(), good = reportCreated(detail); addReportMarker(detail, good); const wrong = JSON.parse(JSON.stringify(good)), before = JSON.stringify(wrong); mutate(wrong); assert.notEqual(JSON.stringify(wrong), before, `mutation ${index} changes the actual response`); const p = await panel(reportProps(detail), async url => Response.json(url === route(detail) ? { options: reportOptions(detail) } : wrong));
    try { let tree = await p.flush(); await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n).startsWith("Open case report "))[0]); tree = await p.flush(); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length, `mutation ${index} reaches refusal`); assert.equal(renderedNodes(tree, n => n.type === "iframe").length, 0, `mutation ${index}`); assert.equal(renderedNodes(tree, n => n.type === "a" && text(n) === "Download evidence package").length, 0); } finally { p.dispose(); }
  }
});

test("a source-level report refusal preserves the ordered draft and does not retry or synthesize measurements", async () => {
  const props = reportProps(), attempts = []; props.onCreateReport = async s => { attempts.push(s); throw Error("Selected note context exceeds its bounded closure."); }; const p = await panel(props);
  try { await p.flush(); selectReceipt(p, props.detail.receipts[0]); selectFinding(p, props.detail.receipts[0]); check(p.draw(), "Include case report original bytes"); await clickRendered(renderedButton(p.draw(), "Seal report and evidence package")); const tree = p.draw(); assert.equal(attempts.length, 1); assert.match(text(tree), /Selected note context exceeds/); assert.equal(control(tree, "Include case report original bytes").props.checked, true); assert.equal(control(tree, `Include finding ${props.detail.receipts[0].id} recorded-window`).props.checked, true); assert.equal(renderedNodes(tree, n => n.type === "iframe").length, 0); } finally { p.dispose(); }
});

test("bounded selection rejects queued stale additions beyond eight receipts and sixty-four findings", async () => {
  const detail = reportDetail(); detail.receipts = Array.from({ length: 10 }, (_, i) => ({ ...JSON.parse(JSON.stringify(detail.receipts[0])), id: reportId(1000 + i), receiptSha256: reportSha(String(i % 10)), findings: Array.from({ length: 9 }, (_, f) => ({ ...detail.receipts[0].findings[0], id: `field-${f}` })) })); const props = reportProps(detail), submitted = []; props.onCreateReport = async s => { submitted.push(s); throw Error("Intentional terminal fixture refusal"); }; const p = await panel(props);
  try { await p.flush(); const stale = detail.receipts.map(r => control(p.draw(), `Include report receipt ${r.id}`).props.onChange); for (const invoke of stale) invoke({ target: { checked: true } }); let tree = p.draw(); assert.match(text(control(tree, "Case report selection limits")), /8\s*\/\s*8 receipts/); assert.equal(control(tree, `Include report receipt ${detail.receipts[8].id}`).props.checked, false);
    for (const r of detail.receipts.slice(0, 8)) for (const f of r.findings) control(p.draw(), `Include finding ${r.id} ${f.id}`).props.onChange({ target: { checked: true } }); tree = p.draw(); assert.match(text(control(tree, "Case report selection limits")), /64\s*\/\s*64 findings/); await clickRendered(renderedButton(tree, "Seal report and evidence package")); assert.equal(submitted[0].receipts.length, 8); assert.equal(submitted[0].receipts.reduce((n, r) => n + r.findingIds.length, 0), 64); } finally { p.dispose(); }
});

test("hostile selected text remains inert and foreign documentation options cannot authorize a report", async () => {
  const detail = reportDetail(), p = await panel(reportProps(detail));
  try { const tree = await p.flush(); assert.ok(text(tree).includes("<script>never execute()</script>")); assert.equal(renderedNodes(tree, n => ["script", "img", "audio", "video", "object", "embed"].includes(n.type)).length, 0); assert.equal(renderedNodes(tree, n => n.props.dangerouslySetInnerHTML).length, 0); } finally { p.dispose(); }
  const foreign = reportOptions(detail); foreign.notes[0].event.caseId = reportId(999); const blocked = await panel(reportProps(detail), async () => Response.json({ options: foreign }));
  try { await blocked.flush(); selectReceipt(blocked, detail.receipts[0]); const tree = blocked.draw(); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); assert.equal(renderedButton(tree, "Seal report and evidence package").props.disabled, true); noExecution(blocked.calls); } finally { blocked.dispose(); }
});

test("queued documentation choices retain ordered sixteen-note and eight-declaration bounds", async () => {
  const detail = reportDetail(), base = reportOptions(detail), options = { caseId: detail.case.id, notes: Array.from({ length: 17 }, (_, i) => ({ ...JSON.parse(JSON.stringify(base.notes[1])), event: { ...JSON.parse(JSON.stringify(base.notes[1].event)), id: reportId(2000 + i) }, eventSha256: reportSha("a") })), knownTransformations: Array.from({ length: 9 }, (_, i) => ({ ...JSON.parse(JSON.stringify(base.knownTransformations[0])), event: { ...JSON.parse(JSON.stringify(base.knownTransformations[0].event)), id: reportId(3000 + i) }, eventSha256: reportSha("b") })) }, props = reportProps(detail), submitted = []; props.onCreateReport = async s => { submitted.push(s); throw Error("Intentional terminal fixture refusal"); }; const p = await panel(props, async () => Response.json({ options }));
  try { await p.flush(); selectReceipt(p, detail.receipts[0]); const noteChanges = options.notes.map(v => control(p.draw(), `Include report note ${v.event.id}`).props.onChange), declarationChanges = options.knownTransformations.map(v => control(p.draw(), `Include report declaration ${v.event.id}`).props.onChange); for (const invoke of noteChanges) invoke({ target: { checked: true } }); for (const invoke of declarationChanges) invoke({ target: { checked: true } });
    const tree = p.draw(); assert.match(text(control(tree, "Case report selection limits")), /16\s*\/\s*16 notes/); assert.match(text(control(tree, "Case report selection limits")), /8\s*\/\s*8 declarations/); assert.equal(control(tree, `Include report note ${options.notes[16].event.id}`).props.checked, false); assert.equal(control(tree, `Include report declaration ${options.knownTransformations[8].event.id}`).props.checked, false); await clickRendered(renderedButton(tree, "Seal report and evidence package")); assert.deepEqual(submitted[0].notes.map(v => v.eventId), options.notes.slice(0, 16).map(v => v.event.id)); assert.deepEqual(submitted[0].knownTransformations.map(v => v.eventId), options.knownTransformations.slice(0, 8).map(v => v.event.id));
  } finally { p.dispose(); }
});

test("versioned concise print is primary while historical archival HTML remains separately reachable", async () => {
  const detail = reportDetail(), result = reportCreated(detail);
  result.archiveSchema = "forensic-case-export/v2";
  result.printUrl = result.htmlUrl.replace("format=html", "format=print-v1");
  result.printSummary = { schema: "forensic-case-print/v1", reportSha256: result.reportSha256, htmlSha256: reportSha("c"), visuals: [{ path: `visuals/${reportSha("a")}.png`, sha256: reportSha("a"), byteLength: 300 }] };
  addReportMarker(detail, result); detail.audit.at(-1).details.schema = "forensic-case-export/v2";
  const p = await panel(reportProps(detail), async url => Response.json(url === route(detail) ? { options: reportOptions(detail) } : result));
  try {
    let tree = await p.flush(); await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n).startsWith("Open case report "))[0]); tree = await p.flush();
    assert.equal(renderedNodes(tree, n => n.type === "iframe")[0].props.src, result.printUrl);
    assert.equal(renderedNodes(tree, n => n.type === "a" && text(n) === "Open printable HTML")[0].props.href, result.printUrl);
    assert.equal(renderedNodes(tree, n => n.type === "a" && text(n) === "Open archival full-provenance HTML")[0].props.href, result.htmlUrl);
    assert.match(text(tree), /forensic-case-print\/v1/); assert.ok(text(tree).includes(result.printSummary.htmlSha256)); noExecution(p.calls);
  } finally { p.dispose(); }
});

test("foreign print URL, report identity, missing version or substituted visual path cannot supply the primary print", async () => {
  for (const mutate of [v => { v.printUrl = v.printUrl.replace("format=print-v1", "format=html"); }, v => { v.printSummary.reportSha256 = reportSha("b"); }, v => { delete v.archiveSchema; }, v => { v.printSummary.visuals[0].path = "visuals/../untrusted.png"; }, v => { v.printSummary.visuals.push(v.printSummary.visuals[0]); }]) {
    const detail = reportDetail(), value = reportCreated(detail); value.archiveSchema = "forensic-case-export/v2"; value.printUrl = value.htmlUrl.replace("format=html", "format=print-v1"); value.printSummary = { schema: "forensic-case-print/v1", reportSha256: value.reportSha256, htmlSha256: reportSha("c"), visuals: [{ path: `visuals/${reportSha("a")}.png`, sha256: reportSha("a"), byteLength: 300 }] };
    addReportMarker(detail, value); detail.audit.at(-1).details.schema = "forensic-case-export/v2"; mutate(value);
    const p = await panel(reportProps(detail), async url => Response.json(url === route(detail) ? { options: reportOptions(detail) } : value));
    try { let tree = await p.flush(); await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n).startsWith("Open case report "))[0]); tree = await p.flush(); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); assert.equal(renderedNodes(tree, n => n.type === "iframe").length, 0); noExecution(p.calls); } finally { p.dispose(); }
  }
});
