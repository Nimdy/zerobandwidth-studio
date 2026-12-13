import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { timingReport, timingView, timingId, timingSha } from "./fixtures/video-timing-contract.mjs";
const moduleName = "@/components/rnd/forensics/video-timing-workbench", plots = "@/components/rnd/forensics/video-timing-plots";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const nodes = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };
const noMedia = tree => assert.equal(renderedNodes(tree, n => ["video", "audio", "img", "image", "canvas"].includes(n.type)).length, 0);
async function panel(component, props) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName, plots] }), module = await runtime.load(moduleName);
  const render = () => runtime.render(module[component], props);
  return { runtime, props, render, flush: async () => { render(); await runtime.flushEffects(); return render(); } };
}
async function withFetch(run, responder = () => Response.json({})) {
  const original = globalThis.fetch, calls = []; globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return responder(String(url), init); };
  try { await run(calls); } finally { globalThis.fetch = original; }
}
function propsFor(view = timingView()) {
  return { detail: { case: { id: view.evidence.caseId, title: "Timing controls", status: "open" }, evidence: [view.evidence], receipts: [view.receipt], experiments: [], attempts: [], acquisitions: [], audit: [] }, analyzers: [{ id: "video-timing", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}
function otherView() {
  const view = timingView(); view.receipt.id = timingId(20); view.evidence.id = timingId(21); view.evidence.original.id = timingId(22); view.evidence.original.sha256 = timingSha("3"); view.evidence.originalFilename = "independent-window.mkv";
  Object.assign(view.report.input, { evidenceId: view.evidence.id, sha256: view.evidence.original.sha256 }); view.receipt.inputs = [view.evidence.original]; return view;
}

test("timing surface plots recorded native identities and exact intervals, separates declared rates and labels only selected coverage", async () => {
  const report = timingReport(), v = await panel("VideoTimingReportPanel", { report }), tree = v.render();
  const frames = renderedNodes(tree, n => n.props["data-frame-ordinal"] !== undefined), pairs = renderedNodes(tree, n => n.props["data-interval-from"] !== undefined);
  assert.deepEqual(frames.map(n => [n.props["data-frame-ordinal"], n.props["data-native-sha256"]]), report.frames.map(f => [f.outputOrdinal, f.outputSha256]));
  assert.equal(pairs.length, 1); assert.equal(pairs[0].props["data-delta-numerator"], "1"); assert.equal(pairs[0].props["data-delta-denominator"], "25"); assert.equal(pairs[0].props["data-classification"], "POSITIVE");
  assert.match(text(tree), /Outside this interval: uninspected/); assert.match(text(tree), /Source end of stream: UNKNOWN/); assert.match(text(tree), /Declared avg_frame_rate/); assert.match(text(tree), /1\/25 s/); noMedia(tree); v.runtime.dispose();
});

test("timeline subtracts large exact presentation origins before drawing so adjacent ticks do not collapse", async () => {
  const report = timingReport(); report.frames[0].rawPts = "1000000000000000000"; report.frames[0].presentationTime = { numerator: "40000000000000000", denominator: "1" }; report.frames[1].rawPts = "1000000000000000001"; report.frames[1].presentationTime = { numerator: "1000000000000000001", denominator: "25" };
  const v = await panel("VideoTimingReportPanel", { report }), tree = v.render(), frames = renderedNodes(tree, n => n.props["data-frame-ordinal"] !== undefined);
  assert.equal(frames[0].props.cx, 46); assert.equal(frames[1].props.cx, 520); assert.equal(frames[1].props["data-raw-pts"], "1000000000000000001"); v.runtime.dispose();
});

test("missing primary PTS remains unavailable despite best-effort/filter/DTS values and never creates a zero interval", async () => {
  const report = timingReport(); Object.assign(report.frames[0], { rawPts: null, presentationTime: null, timestampStatus: "UNKNOWN", timestampReason: "FFprobe frame.pts is unavailable; no fallback timestamp is substituted.", bestEffortTimestamp: "100", pktDts: "-5", filterPts: "999" });
  Object.assign(report.adjacentIntervals[0], { deltaSeconds: null, classification: "UNKNOWN", samePrimaryPTS: null }); Object.assign(report.cadenceSummary, { status: "NOT_APPLICABLE", eligiblePairs: 0, unavailablePairs: 1, histogram: [], minimumSeconds: null, maximumSeconds: null, meanSeconds: null, populationVarianceSecondsSquared: null, missingPTSOrdinals: [0] });
  const v = await panel("VideoTimingReportPanel", { report }); let tree = v.render(); assert.equal(renderedNodes(tree, n => n.props["data-interval-from"] !== undefined).length, 0); assert.equal(renderedNodes(tree, n => n.props["data-frame-ordinal"] === 0)[0].props["data-pts-status"], "UNKNOWN"); assert.match(text(tree), /No eligible raw-PTS interval measurements/);
  await clickRendered(renderedButton(tree, "Exact frames")); tree = v.render(); const row = renderedNodes(tree, n => n.props["data-recorded-frame"] === 0)[0], cells = renderedNodes(row, n => n.type === "td").map(renderedText); assert.match(cells[0], /Unavailable/); assert.equal(cells[2], "100"); assert.equal(cells[3], "-5"); assert.equal(cells[4], "999"); assert.ok(renderedText(row).includes(report.frames[0].outputSha256)); noMedia(tree); v.runtime.dispose();
});

test("legitimate identical native frames stay separate from equal timestamps and preserve exact repeated-content groups", async () => {
  const report = timingReport(); report.frames[1].outputSha256 = report.frames[0].outputSha256; report.adjacentIntervals[0].sameNativeBytes = true; report.duplicateGroups = [{ nativeSha256: report.frames[0].outputSha256, ordinals: [0, 1] }];
  const v = await panel("VideoTimingReportPanel", { report }); let tree = v.render(); assert.deepEqual(renderedNodes(tree, n => n.props["data-frame-ordinal"] !== undefined).map(n => n.props["data-duplicate-group"]), [1, 1]);
  await clickRendered(renderedButton(tree, "Intervals & repeated content")); tree = v.render(); const pair = renderedNodes(tree, n => n.props["data-recorded-pair"] === "0:1")[0]; const cells = renderedNodes(pair, n => n.type === "td").map(renderedText); assert.deepEqual(cells, ["1/25", "POSITIVE", "Yes", "No"]); assert.ok(renderedText(control(tree, "Recorded native duplicate groups")).includes(report.frames[0].outputSha256)); assert.match(text(tree), /Static or frozen scenes can legitimately repeat content/); v.runtime.dispose();
});

test("recorded timing reads bind source/window, preserve selected receipt context and compare independent existing observations without execution", async () => {
  const first = timingView(), second = otherView();
  await withFetch(async calls => {
    const props = propsFor(first); props.detail.evidence.push(second.evidence); props.detail.receipts.push(second.receipt); let opened = ""; const selected = []; props.onViewReceipt = id => { opened = id; }; props.onSelectReceipt = id => selected.push(id);
    const v = await panel("VideoTimingWorkbench", props); let tree = await v.flush();
    await v.runtime.flushEffects(); tree = v.render();
    assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/forensics/video-timing/${first.receipt.id}?caseId=${first.evidence.caseId}`); assert.equal(calls[0].init.method, undefined); assert.equal(selected.at(-1), first.receipt.id);
    for (const hash of [first.evidence.original.sha256, first.receipt.receiptSha256, first.report.decoder.ffmpegSha256, first.report.decoder.ffprobeSha256]) assert.ok(renderedText(tree).includes(hash));
    props.mode = "compare"; tree = await v.flush(); control(tree, "Compare recorded video timing inspection").props.onChange({ target: { value: second.receipt.id } }); tree = await v.flush(); assert.equal(calls.length, 2); assert.match(text(tree), /No synchronized footage/); assert.equal(renderedNodes(tree, n => n.props["data-video-timing-plot"] === "frames").length, 2); assert.equal(selected.at(-1), first.receipt.id);
    await clickRendered(renderedButton(tree, "Open receipt / export")); assert.equal(opened, first.receipt.id); await clickRendered(control(tree, "Open video timing comparison B receipt")); assert.equal(opened, second.receipt.id); assert.equal(calls.length, 2); noMedia(tree); v.runtime.dispose();
  }, url => Response.json(url.includes(second.receipt.id) ? second : first));
  const a = timingView(), b = otherView(); b.report.decoder.ffmpegSha256 = timingSha("9"); const v = await panel("VideoTimingInspectionComparison", { a, b }), tree = v.render(); assert.match(text(tree), /Common-domain comparison unavailable/); assert.equal(renderedNodes(tree, n => n.type === "svg").length, 0); v.runtime.dispose();
});

test("visible timing window controls submit only bounded explicit parameters through the shared single-flight callback", async () => withFetch(async calls => {
  const props = propsFor(); props.detail.receipts = []; const admitted = []; let release; props.onRunInspection = (id, policy) => { admitted.push({ id, policy }); return new Promise(resolve => { release = resolve; }); };
  const v = await panel("VideoTimingWorkbench", props); let tree = await v.flush(); assert.equal(control(tree, "Requested frame count").props.value, "16");
  control(tree, "Video stream index").props.onChange({ target: { value: "2" } }); control(tree, "First output ordinal").props.onChange({ target: { value: "240" } }); control(tree, "Requested frame count").props.onChange({ target: { value: "8" } }); tree = v.render(); const button = renderedButton(tree, "Inspect video timing"), first = button.props.onClick(), duplicate = button.props.onClick();
  assert.deepEqual(admitted, [{ id: "video-timing", policy: { version: "video-timing/v1", streamIndex: 2, startOrdinal: 240, frameCount: 8 } }]); release(); await Promise.all([first, duplicate]); assert.equal(calls.length, 0);
  tree = v.render(); control(tree, "First output ordinal").props.onChange({ target: { value: "254" } }); tree = v.render(); assert.equal(renderedButton(tree, "Inspect video timing").props.disabled, true); assert.match(text(tree), /No interval is silently shortened/);
  control(tree, "Requested frame count").props.onChange({ target: { value: "2" } }); tree = v.render(); assert.equal(renderedButton(tree, "Inspect video timing").props.disabled, false); control(tree, "Requested frame count").props.onChange({ target: { value: "" } }); assert.equal(renderedButton(v.render(), "Inspect video timing").props.disabled, true); v.runtime.dispose();
}));

test("standalone timing admission uses the existing experiment API with the exact selected evidence and requested window", async () => withFetch(async calls => {
  const props = propsFor(); props.detail.receipts = []; let refreshed = 0; props.refresh = async () => { refreshed++; }; const v = await panel("VideoTimingWorkbench", props); let tree = await v.flush(); control(tree, "Requested frame count").props.onChange({ target: { value: "8" } }); tree = v.render(); await clickRendered(renderedButton(tree, "Inspect video timing")); assert.equal(calls.length, 1); assert.equal(calls[0].url, "/api/forensics/experiments"); assert.equal(calls[0].init.method, "POST"); const body = JSON.parse(calls[0].init.body); assert.deepEqual({ ...body, idempotencyKey: "generated" }, { caseId: props.detail.case.id, evidenceId: props.evidenceId, analyzerId: "video-timing", parameters: { version: "video-timing/v1", streamIndex: 0, startOrdinal: 0, frameCount: 8 }, idempotencyKey: "generated" }); assert.equal(refreshed, 1); v.runtime.dispose();
}));

test("pending, unavailable, oversized, closed and active timing cases disable admission; failed records remain truthful", async () => {
  await withFetch(async calls => {
    for (const change of [p => { p.pending = true; }, p => { p.analyzers[0].available = false; }, p => { p.detail.case.status = "closed"; }, p => { p.detail.evidence[0].original.byteLength = 134217729; }, p => { p.detail.experiments = [{ id: timingId(50), analyzer: { id: "video-timing" }, inputs: [{ evidenceId: p.evidenceId }] }]; p.detail.attempts = [{ id: timingId(51), experimentId: timingId(50), status: "running" }]; }]) {
      const props = propsFor(); props.detail.receipts = []; change(props); const v = await panel("VideoTimingWorkbench", props), tree = await v.flush(); assert.equal(renderedButton(tree, "Inspect video timing").props.disabled, true); v.runtime.dispose();
    }
    assert.equal(calls.length, 0);
  });
  const failed = timingView(); failed.report = null; failed.reportArtifact = null; failed.receipt.completion = "failed"; failed.receipt.execution = { stderr: "requested ordinal unavailable; preserved refusal" };
  await withFetch(async () => { const v = await panel("VideoTimingWorkbench", propsFor(failed)), tree = await v.flush(); assert.match(text(tree), /Inspection failed · no validated timing report/); assert.match(text(tree), /preserved refusal/); assert.ok(renderedButton(tree, "Open receipt / export")); noMedia(tree); v.runtime.dispose(); }, () => Response.json(failed));
});

test("timing source/window substitution is rejected before plotting and case switches abort late reads", async () => {
  for (const mutate of [v => { v.report.input.sha256 = timingSha("4"); }, v => { v.specification.parameters.frameCount = 16; }]) {
    const wrong = timingView(); mutate(wrong); await withFetch(async () => { const v = await panel("VideoTimingWorkbench", propsFor()), tree = await v.flush(); assert.match(text(tree), /do not match the acquired source|differs from the frozen specification/); assert.equal(renderedNodes(tree, n => n.props["data-video-timing-plot"]).length, 0); v.runtime.dispose(); }, () => Response.json(wrong));
  }
  let release;
  await withFetch(async calls => { const view = timingView(), props = propsFor(view), v = await panel("VideoTimingWorkbench", props); await v.flush(); props.detail = { ...props.detail, case: { ...props.detail.case, id: timingId(100) }, evidence: [], receipts: [] }; props.evidenceId = ""; await v.flush(); assert.equal(calls[0].init.signal.aborted, true); release(Response.json(view)); await v.runtime.flushEffects(); assert.equal(renderedNodes(v.render(), n => n.props["data-video-timing-plot"]).length, 0); v.runtime.dispose(); }, () => new Promise(resolve => { release = resolve; }));
});
