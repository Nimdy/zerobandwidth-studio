import test from "node:test";
import assert from "node:assert/strict";
import * as store from "@/lib/forensics/store";
import { readAudioWindowInspection } from "@/lib/forensics/audio-window-read-server";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { adoptedAudioWindow, latePolicy } from "./fixtures/audio-window-adopted.mjs";

const moduleName = "@/components/rnd/forensics/audio-window-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const input = (tree, label, value) => control(tree, label).props.onChange({ target: { value: String(value) } });

/** A sealed synthetic window read through the real server path, and the workbench mounted on that case. */
async function mounted(substitute = view => view) {
  const f = await adoptedAudioWindow(), view = substitute(JSON.parse(JSON.stringify(await readAudioWindowInspection(f.receipt.id, f.caseRecord.id))));
  const detail = JSON.parse(JSON.stringify(store.getCaseDetail(f.caseRecord.id))), admitted = [], calls = [];
  const props = { detail, evidenceId: f.evidence.id, analyzers: [{ id: "audio-window-inspection", label: "Exact late audio window", available: true, reason: null }],
    refresh: async () => {}, onViewReceipt: () => {}, onRunInspection: async (...args) => { admitted.push(args); } };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), method: init.method ?? "GET" }); return String(url).startsWith(`/api/forensics/audio-window/${f.receipt.id}?caseId=${f.caseRecord.id}`) ? Response.json(view) : Response.json({ error: "unexpected" }, { status: 500 }); };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName);
  const render = () => runtime.render(module.AudioWindowWorkbench, props);
  for (let i = 0; i < 6; i++) { render(); await runtime.flushEffects(); }
  return { f, view, props, admitted, calls, runtime, render, dispose: () => { runtime.dispose(); globalThis.fetch = previous; } };
}

test("F10.2 workbench admits exactly the typed late window through the workspace admission, and nothing for an invalid draft", async () => {
  const m = await mounted();
  try {
    let tree = m.render();
    assert.match(text(control(tree, "Audio window sample coverage")), /measured sample frames \[\s*488,013\s*,\s*492,110\s*\) · 4,097 per channel.*measured exactly as requested/);
    assert.match(text(control(tree, "Whole-stream census and exactness")), /600,333.*No navigation receipt/);
    assert.equal(control(tree, "Governed audio window display").props.src, m.view.preview.url);
    assert.equal(renderedButton(tree, "Inspect exact audio window").props.disabled, true, "an empty first sample admits nothing");
    input(tree, "Audio window start sample frame", 2928013); input(m.render(), "Audio window sample frame count", 1);
    assert.equal(renderedButton(m.render(), "Inspect exact audio window").props.disabled, true, "one sample frame is outside the policy");
    input(m.render(), "Audio window sample frame count", 262144);
    await clickRendered(renderedButton(m.render(), "Inspect exact audio window"));
    assert.deepEqual(m.admitted, [["audio-window-inspection", latePolicy(2928013, 262144)]]);
    assert.deepEqual(m.calls.map(c => c.method), m.calls.map(() => "GET"), "the workbench itself writes nothing; admission is the workspace's");
  } finally { m.dispose(); }
});

test("F10.2 workbench refuses a substituted view instead of rendering its measurements or playback", async () => {
  for (const substitute of [v => ({ ...v, preview: { ...v.preview, url: v.preview.url.replace("display=audio-window", "display=wav") } }),
    v => ({ ...v, report: { ...v.report, coverage: { ...v.report.coverage, actualStartSample: v.report.coverage.actualStartSample + 1 } } })]) {
    const m = await mounted(substitute);
    try {
      const tree = m.render();
      assert.match(text(tree), /substituted/); assert.equal(renderedNodes(tree, n => n.type === "audio").length, 0);
      assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Audio window sample coverage").length, 0);
    } finally { m.dispose(); }
  }
});
