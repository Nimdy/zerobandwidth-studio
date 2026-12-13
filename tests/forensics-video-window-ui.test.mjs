import test from "node:test";
import assert from "node:assert/strict";
import * as store from "@/lib/forensics/store";
import { readVideoWindowInspection } from "@/lib/forensics/video-window-read-server";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { adoptedVideoWindow, lateVideoPolicy } from "./fixtures/video-window-adopted.mjs";

const moduleName = "@/components/rnd/forensics/video-window-workbench";
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const control = (tree, label) => { const found = renderedNodes(tree, n => n.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const input = (tree, label, value) => control(tree, label).props.onChange({ target: { value: String(value) } });

/** A sealed synthetic window read through the real server path, and the workbench mounted on that case. */
async function mounted(substitute = view => view) {
  const f = await adoptedVideoWindow(), view = substitute(JSON.parse(JSON.stringify(await readVideoWindowInspection(f.receipt.id, f.caseRecord.id))));
  const detail = JSON.parse(JSON.stringify(store.getCaseDetail(f.caseRecord.id))), admitted = [], calls = [];
  const props = { detail, evidenceId: f.evidence.id, analyzers: [{ id: "video-window-inspection", label: "Exact long-video window", available: true, reason: null }],
    refresh: async () => {}, onViewReceipt: () => {}, onRunInspection: async (...args) => { admitted.push(args); } };
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), method: init.method ?? "GET" }); return String(url).startsWith(`/api/forensics/video-window/${f.receipt.id}?caseId=${f.caseRecord.id}`) ? Response.json(view) : Response.json({ error: "unexpected" }, { status: 500 }); };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] }), module = await runtime.load(moduleName);
  const render = () => runtime.render(module.VideoWindowWorkbench, props);
  for (let i = 0; i < 6; i++) { render(); await runtime.flushEffects(); }
  return { f, view, props, admitted, calls, runtime, render, dispose: () => { runtime.dispose(); globalThis.fetch = previous; } };
}

test("F7.4 workbench shows the verified ordinals and exact stills, and admits exactly the typed window only on Inspect", async () => {
  const m = await mounted();
  try {
    let tree = m.render();
    assert.match(text(control(tree, "Video window frame coverage")), /measured decoder-output ordinals 12,000–12,003 · 4 frames.*measured exactly as requested.*Ordinals 0–11,999 were decoded only to establish position and remain unexamined/);
    const still = control(tree, "Selected native-frame display derivative");
    assert.equal(still.props["data-selected-frame-ordinal"], 12000);
    assert.equal(renderedNodes(still, n => n.type === "img")[0].props.src, m.view.previews[0].url);
    assert.equal(renderedButton(tree, "Inspect exact video window").props.disabled, true, "an empty first ordinal admits nothing");
    input(tree, "Video window first decoder-output ordinal", 65535); input(m.render(), "Video window frame count", 2);
    assert.equal(renderedButton(m.render(), "Inspect exact video window").props.disabled, true, "a window past ordinal 65,535 is not shortened");
    input(m.render(), "Video window first decoder-output ordinal", 14299); input(m.render(), "Video window frame count", 16);
    await clickRendered(renderedButton(m.render(), "Inspect exact video window"));
    assert.deepEqual(m.admitted, [["video-window-inspection", lateVideoPolicy(14299, 16)]]);
    assert.deepEqual(m.calls.map(c => c.method), m.calls.map(() => "GET"), "the workbench itself writes nothing; admission is the workspace's");
  } finally { m.dispose(); }
});

test("F7.4 workbench refuses a substituted view instead of rendering its frames or stills", async () => {
  for (const substitute of [v => ({ ...v, previews: v.previews.map((p, i) => i === 1 ? { ...p, url: p.url.replace("display=png", "display=mp4") } : p) }),
    v => ({ ...v, report: { ...v.report, coverage: { ...v.report.coverage, actualFirstOrdinal: v.report.coverage.actualFirstOrdinal + 1 } } }),
    v => ({ ...v, natives: v.natives.map((a, i) => i === 2 ? { ...a, sha256: "0".repeat(64) } : a) })]) {
    const m = await mounted(substitute);
    try {
      const tree = m.render();
      assert.match(text(tree), /substituted/); assert.equal(renderedNodes(tree, n => n.type === "img").length, 0);
      assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Video window frame coverage").length, 0);
    } finally { m.dispose(); }
  }
});
