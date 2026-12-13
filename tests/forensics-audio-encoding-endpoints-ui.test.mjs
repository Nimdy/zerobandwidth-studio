import test from "node:test";
import assert from "node:assert/strict";
import { readAudioInspection } from "@/lib/forensics/audio-read-server";
import { canonicalForensicJson } from "@/lib/forensics/canonical";
import { getCaseDetail, getForensicReceipt } from "@/lib/forensics/store";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { adoptedAudioEncodingEndpoints } from "./fixtures/audio-encoding-endpoints-adopted.mjs";
import { adoptedAudioInspection } from "./fixtures/audio-inspection-adopted.mjs";
const moduleName = "@/components/rnd/forensics/audio-inspection-workbench";

test("v2 selected PCM24 endpoints are visible separately from unchanged S32 carrier extrema without a new inspection", async () => {
  const f = await adoptedAudioEncodingEndpoints(), view = await readAudioInspection(f.receipt.id, f.c.id), previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET"); assert.equal(url, `/api/forensics/audio/${f.receipt.id}?caseId=${f.c.id}`); return Response.json(view); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [moduleName] });
  try {
    const { AudioInspectionWorkbench } = await runtime.load(moduleName), props = { detail: f.detail, evidenceId: f.evidence.id, analyzers: [], refresh: async () => {}, onViewReceipt() {} }, draw = () => runtime.render(AudioInspectionWorkbench, props);
    let tree; for (let i = 0; i < 4; i++) { tree = draw(); await runtime.flushEffects(); } tree = draw();
    const sections = renderedNodes(tree, n => n.props["aria-label"] === "Declared PCM endpoint observations"); assert.equal(sections.length, 1);
    const rows = renderedNodes(sections[0], n => n.type === "tr" && n.props["data-endpoint-channel"] !== undefined);
    assert.equal(rows.length, 2); assert.match(renderedText(sections[0]), /Physical clipping: UNKNOWN/);
    assert.match(renderedText(sections[0]), /8388607/); assert.match(renderedText(sections[0]), /2147483392/);
    assert.deepEqual(rows.map(row => renderedNodes(row, n => n.type === "td").map(n => renderedText(n))), [["7", "2", "0", "2", "1", "0"], ["7", "1", "0", "1", "2", "0"]]);
    assert.equal(renderedNodes(tree, n => n.type === "audio").length, 1); assert.equal(calls.length, 1);
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});

async function mounted(f, view) {
  const previous = globalThis.fetch, calls = [], caseId = f.caseRecord.id;
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET"); assert.equal(url, `/api/forensics/audio/${f.receipt.id}?caseId=${caseId}`); return Response.json(view); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [moduleName] });
  try {
    const module = await runtime.load(moduleName), props = { detail: f.detail ?? getCaseDetail(caseId), evidenceId: f.evidence.id, analyzers: [], refresh: async () => {}, onViewReceipt() {} }, draw = () => runtime.render(module.AudioInspectionWorkbench, props);
    return { calls, draw, async flush() { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = previous; } };
  } catch (error) { runtime.dispose(); globalThis.fetch = previous; throw error; }
}
const region = tree => renderedNodes(tree, n => n.props["aria-label"] === "Declared PCM endpoint observations");

test("missing depth, float and misaligned PCM retain exact carrier facts while encoded endpoints remain unavailable", async () => {
  const misaligned = [[-2147483647, 0], [-2147483392, 2147483392], [0, 2147483136], [2147483136, -2147483648], [2147483392, 2147483392], [-2147483648, 0], [0, 0]];
  for (const options of [{ raw_bits: null }, { floating: true }, { sample_override: misaligned }]) {
    const f = await adoptedAudioEncodingEndpoints({ options }), view = await readAudioInspection(f.receipt.id, f.c.id), p = await mounted(f, view);
    try { const tree = await p.flush(), sections = region(tree); assert.equal(sections.length, 1); const text = renderedText(sections[0]); assert.ok(text.includes(view.encodingEndpoints.report.eligibility.reason)); assert.match(text, /UNAVAILABLE/); assert.match(text, /Physical clipping: UNKNOWN/);
      assert.equal(renderedNodes(tree, n => n.type === "audio").length, 1, "unsupported endpoint inference does not discard the separately validated native playback");
      for (const row of renderedNodes(sections[0], n => n.type === "tr" && n.props["data-endpoint-channel"] !== undefined)) { const cells = renderedNodes(row, n => n.type === "td"); assert.equal(renderedText(cells[3]), "Unavailable"); assert.equal(renderedText(cells[4]), "Unavailable"); }
      if (options.sample_override) { assert.equal(view.encodingEndpoints.report.encodedDomain.encodedBits, 24); assert.match(text, /NOT_ALIGNED/); assert.match(text, /Declared candidate endpoint codes; not eligible/); assert.equal(view.encodingEndpoints.report.alignment.misalignedScalarCount, 1); }
      assert.equal(p.calls.length, 1);
    } finally { p.dispose(); }
  }
});

test("missing or substituted v2 supplement, artifact, parent, source and public finding refuse before playback", async () => {
  const f = await adoptedAudioEncodingEndpoints(), good = await readAudioInspection(f.receipt.id, f.c.id);
  const mutations = [v => { delete v.encodingEndpoints; }, v => { v.encodingEndpoints.artifact.id = "00000000-0000-4000-8000-000000000999"; }, v => { v.encodingEndpoints.artifact.url = "https://example.invalid/endpoint.json"; }, v => { v.encodingEndpoints.artifact.role = "native-decoded"; }, v => { v.encodingEndpoints.report.input.sha256 = "f".repeat(64); }, v => { v.encodingEndpoints.report.parentComponent.report.sha256 = "f".repeat(64); }, v => { v.encodingEndpoints.report.retained.selectedRaw.sha256 = "f".repeat(64); }, v => { v.encodingEndpoints.report.channels[0].positiveEncodedEndpointCount = 0; }, v => { v.receipt.execution.service.commands[5].scriptSha256 = "f".repeat(64); }];
  for (const mutate of mutations) {
    const bad = JSON.parse(JSON.stringify(good)); mutate(bad); const p = await mounted(f, bad);
    try { const tree = await p.flush(); assert.equal(p.calls.length, 1); assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0); assert.equal(region(tree).length, 0); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); } finally { p.dispose(); }
  }
});

test("v1 historical audio remains a v1 carrier report with unchanged receipt and no invented supplement", async () => {
  const f = await adoptedAudioInspection(), before = canonicalForensicJson(f.receipt), view = await readAudioInspection(f.receipt.id, f.caseRecord.id); assert.equal(view.encodingEndpoints, undefined);
  const p = await mounted(f, view);
  try { const tree = await p.flush(); assert.equal(region(tree).length, 0); assert.equal(renderedNodes(tree, n => n.type === "audio").length, 1); assert.match(renderedText(tree), /audio-inspection\/v1 · descriptive samples/); assert.match(renderedText(tree), /Digital endpoints and float ±1/); assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)), before); assert.equal(p.calls.length, 1); } finally { p.dispose(); }
});

test("failed v2 receipts cannot render a claimed endpoint supplement", async () => {
  const valid = await adoptedAudioEncodingEndpoints(), good = await readAudioInspection(valid.receipt.id, valid.c.id), f = await adoptedAudioEncodingEndpoints({ emptyFailure: true }), failed = await readAudioInspection(f.receipt.id, f.c.id); failed.encodingEndpoints = good.encodingEndpoints;
  const p = await mounted(f, failed);
  try { const tree = await p.flush(); assert.equal(region(tree).length, 0); assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); } finally { p.dispose(); }
});
