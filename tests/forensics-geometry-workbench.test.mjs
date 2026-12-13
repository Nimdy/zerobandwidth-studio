import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { parseGeometryParameters } from "@/lib/forensics/geometry-parameters";

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const receipt = (n, id, completion = "complete") => ({ id: uuid(n), analyzer: { id }, completion, sealedAt: "2026-09-30T20:00:00.000Z", inputs: [] });
const detail = () => ({ case: { id: uuid(1), status: "open" }, evidence: [], receipts: [receipt(10, "image-measurements"), receipt(11, "image-measurements"), receipt(12, "image-measurements", "failed"), receipt(20, "frame-selection"), receipt(21, "frame-selection"), receipt(30, "scene-geometry"), receipt(31, "scene-geometry"), receipt(40, "arc-analysis")] });
const analyzers = ["frame-selection", "scene-geometry", "arc-analysis"].map(id => ({ id, available: true, description: id }));
function control(tree, label, tag) {
  const labels = renderedNodes(tree, n => n.type === "label" && renderedText(n).trim().startsWith(label));
  assert.equal(labels.length, 1, label); const controls = renderedNodes(labels[0], n => n.type === tag); assert.equal(controls.length, 1, `${label} ${tag}`); return controls[0];
}
function sourceCheckbox(tree, id) {
  const label = renderedNodes(tree, n => n.type === "label" && renderedText(n).includes(id))[0]; assert.ok(label, `source ${id}`);
  const checkboxes = renderedNodes(label, n => n.type === "input" && n.props.type === "checkbox"); assert.equal(checkboxes.length, 1); return checkboxes[0];
}
async function mount(options = {}) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/forensics/geometry-workbench"] });
  const { GeometryWorkbench } = await runtime.load("@/components/rnd/forensics/geometry-workbench");
  let refreshes = 0; const props = { detail: detail(), analyzers, refresh: async () => { refreshes++; }, ...options };
  const render = () => runtime.render(GeometryWorkbench, props); render(); await runtime.flushEffects();
  return { runtime, props, render, refreshes: () => refreshes };
}
async function withFetch(fn, responder = () => new Response(JSON.stringify({ ok: true }), { status: 202 })) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, options = {}) => { calls.push({ url: String(url), ...options, json: options.body ? JSON.parse(options.body) : null }); return responder(url, options); };
  try { await fn(calls); } finally { globalThis.fetch = original; }
}

test("geometry workbench mounts without HTTP, admissions or selecting an upstream receipt", async () => withFetch(async calls => {
  const v = await mount(), tree = v.render(); assert.equal(calls.length, 0);
  assert.equal(renderedButton(tree, "Run geometry stage").props.disabled, true);
  assert.equal(renderedNodes(tree, n => n.type === "input" && n.props.type === "checkbox").length, 2, "failed native receipt must not be selectable");
  assert.ok(renderedNodes(tree, n => n.type === "input" && n.props.type === "checkbox").every(n => n.props.checked === false));
  v.runtime.dispose();
}));
test("selection transmits analyst receipt order and exact ordered-photo policy and masks in one admission", async () => withFetch(async calls => {
  const v = await mount(); let tree = v.render();
  sourceCheckbox(tree, uuid(11)).props.onChange({ target: { checked: true } }); tree = v.render();
  sourceCheckbox(tree, uuid(10)).props.onChange({ target: { checked: true } }); tree = v.render();
  const policy = { ...parseGeometryParameters("frame-selection", undefined), sourceMode: "ordered-images", minSharpness: 17.25, minTemporalDistanceSeconds: 0, excludedFrames: [`${uuid(10)}:3`], masks: [{ frameId: `${uuid(11)}:2`, x: 0.1, y: 0.2, width: 0.3, height: 0.4, reason: "Actor crosses the static wall" }] };
  control(tree, "Policy", "textarea").props.onChange({ target: { value: JSON.stringify(policy) } }); tree = v.render();
  await clickRendered(renderedButton(tree, "Run geometry stage")); tree = v.render();
  assert.equal(calls.length, 1); assert.equal(calls[0].url, "/api/forensics/experiments"); assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].json.sourceReceiptIds, [uuid(11), uuid(10)]); assert.deepEqual(calls[0].json.parameters, policy);
  assert.equal(calls[0].json.analyzerId, "frame-selection"); assert.equal(calls[0].json.caseId, uuid(1)); assert.match(calls[0].json.idempotencyKey, /^[a-f0-9-]{36}$/);
  assert.equal(v.refreshes(), 1); assert.match(renderedText(tree), /Experiment admitted/); v.runtime.dispose();
}));
test("stage changes reset sources and policy, and reconstruction and path each admit exactly one selected parent", async () => withFetch(async calls => {
  const v = await mount(); let tree = v.render(); sourceCheckbox(tree, uuid(10)).props.onChange({ target: { checked: true } });
  for (const [stage, first, second] of [["scene-geometry", 20, 21], ["arc-analysis", 30, 31]]) {
    tree = v.render(); control(tree, "Stage", "select").props.onChange({ target: { value: stage } }); tree = v.render();
    assert.equal(renderedButton(tree, "Run geometry stage").props.disabled, true);
    assert.deepEqual(JSON.parse(control(tree, "Policy", "textarea").props.value), parseGeometryParameters(stage, undefined));
    sourceCheckbox(tree, uuid(first)).props.onChange({ target: { checked: true } }); tree = v.render();
    sourceCheckbox(tree, uuid(second)).props.onChange({ target: { checked: true } }); tree = v.render();
    assert.equal(sourceCheckbox(tree, uuid(first)).props.checked, false); assert.equal(sourceCheckbox(tree, uuid(second)).props.checked, true);
    await clickRendered(renderedButton(tree, "Run geometry stage"));
    assert.deepEqual(calls.at(-1).json.sourceReceiptIds, [uuid(second)]); assert.equal(calls.at(-1).json.analyzerId, stage);
  }
  assert.equal(calls.length, 2); v.runtime.dispose();
}));
test("malformed JSON and closed policy violations are reported before any HTTP admission", async () => withFetch(async calls => {
  const v = await mount(); let tree = v.render(); sourceCheckbox(tree, uuid(10)).props.onChange({ target: { checked: true } }); tree = v.render();
  const defaults = parseGeometryParameters("frame-selection", undefined);
  for (const input of ["{", JSON.stringify({ ...defaults, executable: "/bin/sh" }), JSON.stringify({ ...defaults, maxFrames: "16" }), JSON.stringify({ ...defaults, masks: [{ frameId: `${uuid(10)}:0`, x: 0.9, y: 0, width: 0.2, height: 1, reason: "Outside bounds" }] })]) {
    control(tree, "Policy", "textarea").props.onChange({ target: { value: input } }); tree = v.render();
    await clickRendered(renderedButton(tree, "Run geometry stage")); tree = v.render();
    assert.equal(calls.length, 0); assert.equal(renderedNodes(tree, n => n.props.role === "alert").length, 1);
  }
  assert.equal(v.refreshes(), 0); v.runtime.dispose();
}));
test("sealed viewer selection performs one read-only GET and case changes clear source and viewer selections", async () => withFetch(async calls => {
  const v = await mount(); let tree = v.render();
  control(tree, "Diagnostic reconstruction", "select").props.onChange({ target: { value: uuid(30) } }); tree = v.render(); await v.runtime.flushEffects(); tree = v.render();
  assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/forensics/geometry/${uuid(30)}`); assert.equal(calls[0].method, undefined); assert.equal(calls[0].cache, "no-store"); assert.ok(calls[0].signal instanceof AbortSignal);
  assert.equal(v.refreshes(), 0); assert.equal(renderedNodes(tree, n => n.props.role === "alert").length, 1);
  sourceCheckbox(tree, uuid(10)).props.onChange({ target: { checked: true } }); tree = v.render();
  v.props.detail = { ...detail(), case: { id: uuid(2), status: "open" }, receipts: [] }; v.render(); await v.runtime.flushEffects(); tree = v.render(); await v.runtime.flushEffects(); tree = v.render();
  assert.equal(control(tree, "Diagnostic reconstruction", "select").props.value, ""); assert.equal(renderedNodes(tree, n => n.type === "input" && n.props.type === "checkbox").length, 0); assert.equal(renderedButton(tree, "Run geometry stage").props.disabled, true); assert.equal(calls.length, 1); assert.equal(calls[0].signal.aborted, true);
  v.runtime.dispose();
}, () => new Response(JSON.stringify({ error: "Fixture lineage is unavailable" }), { status: 409 })));
test("closed cases and unavailable analyzers disable admission without HTTP", async () => withFetch(async calls => {
  for (const options of [{ detail: { ...detail(), case: { id: uuid(1), status: "closed" } } }, { analyzers: analyzers.map(a => ({ ...a, available: false, reason: "Qualification not available" })) }]) {
    const v = await mount(options); let tree = v.render(); sourceCheckbox(tree, uuid(10)).props.onChange({ target: { checked: true } }); tree = v.render(); assert.equal(renderedButton(tree, "Run geometry stage").props.disabled, true); v.runtime.dispose();
  }
  assert.equal(calls.length, 0);
}));

test("switching cases aborts a pending geometry read during that effect commit", async () => {
  let release;
  await withFetch(async calls => {
    const v = await mount(); let tree = v.render();
    control(tree, "Diagnostic reconstruction", "select").props.onChange({ target: { value: uuid(30) } }); v.render(); await v.runtime.flushEffects();
    assert.equal(calls.length, 1); assert.equal(calls[0].signal.aborted, false);
    v.props.detail = { ...detail(), case: { id: uuid(2), status: "open" }, receipts: [] };
    v.render(); await v.runtime.flushEffects();
    assert.equal(calls[0].signal.aborted, true, "the prior case request must be invalidated in the case-switch effect commit, before its pending result can update view state");
    assert.equal(calls.length, 1, "changing cases must not launch a stale receipt read");
    release(new Response(JSON.stringify({ error: "Late result from prior case" }), { status: 409 }));
    await v.runtime.flushEffects(); tree = v.render();
    assert.equal(renderedNodes(tree, n => n.props.role === "alert").length, 0); v.runtime.dispose();
  }, () => new Promise(resolve => { release = resolve; }));
});
