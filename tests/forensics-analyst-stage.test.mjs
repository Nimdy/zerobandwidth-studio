import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton } from "./component-runtime.mjs";
import { parseGeometryParameters } from "@/lib/forensics/geometry-parameters";
import { spatialDefaultParameters } from "@/lib/forensics/spatial-parameters";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const receipt = (n, analyzer) => ({ id: id(n), analyzer: { id: analyzer }, completion: "complete", sealedAt: "2026-10-26T00:00:00.000Z", inputs: [] });
const definitions = [
  { module: "geometry-workbench", component: "GeometryWorkbench", stage: "frame-selection", button: "Run geometry stage", source: 10, policy: "Policy", defaults: () => parseGeometryParameters("frame-selection", undefined) },
  { module: "spatial-workbench", component: "SpatialWorkbench", stage: "scene-consistency", button: "Run spatial stage", source: 20, policy: "Spatial policy", defaults: () => spatialDefaultParameters("scene-consistency") },
];
function control(tree, label, tag = "select") {
  const labels = renderedNodes(tree, n => n.type === "label" && renderedText(n).trim().startsWith(label)); assert.equal(labels.length, 1, label);
  const found = renderedNodes(labels[0], n => n.type === tag); assert.equal(found.length, 1); return found[0];
}
async function mount(definition, options = {}) {
  const moduleName = `@/components/rnd/forensics/${definition.module}`, runtime = await componentRuntime({ mountEffects: true, clientModules: [moduleName] });
  const module = await runtime.load(moduleName), detail = { case: { id: id(1), status: "open" }, evidence: [], receipts: [receipt(10, "image-measurements"), receipt(20, "spatial-evaluate"), receipt(30, "spatial-dataset")], experiments: [], attempts: [] };
  const props = { detail, analyzers: ["frame-selection", "spatial-dataset", "scene-consistency", "gaussian-train"].map(name => ({ id: name, available: true })), refresh: async () => { throw new Error("Shared owner must own refresh"); }, ...options };
  const render = () => runtime.render(module[definition.component], props); render(); await runtime.flushEffects();
  if (definition.stage === "scene-consistency") control(render(), "Spatial stage").props.onChange({ target: { value: definition.stage } });
  const choose = sourceId => {
    const label = renderedNodes(render(), n => n.type === "label" && renderedText(n).includes(id(sourceId)))[0]; assert.ok(label);
    renderedNodes(label, n => n.type === "input" && n.props.type === "checkbox")[0].props.onChange({ target: { checked: true } });
  };
  return { runtime, props, render, choose };
}

test("geometry and spatial stages delegate exact parsed policy and selected parents once through the shared owner", async () => {
  const previous = globalThis.fetch; globalThis.fetch = async () => { throw new Error("Unexpected stage transport"); };
  try {
    for (const definition of definitions) {
      const calls = []; let release; const w = await mount(definition, { onRunStage: async (...args) => { calls.push(args); await new Promise(resolve => { release = resolve; }); } });
      w.choose(definition.source); const run = renderedButton(w.render(), definition.button).props.onClick;
      const first = run(), duplicate = run(); assert.equal(calls.length, 1); assert.deepEqual(calls[0], [definition.stage, definition.defaults(), [id(definition.source)]]);
      release(); await Promise.all([first, duplicate]); w.props.pending = true; assert.equal(renderedButton(w.render(), definition.button).props.disabled, true); w.runtime.dispose();
    }
  } finally { globalThis.fetch = previous; }
});

test("invalid stage policies fail before delegation and remounted queued/running stages remain disabled", async () => {
  for (const definition of definitions) {
    const calls = [], w = await mount(definition, { onRunStage: async (...args) => { calls.push(args); } }); w.choose(definition.source);
    control(w.render(), definition.policy, "textarea").props.onChange({ target: { value: "{" } }); await renderedButton(w.render(), definition.button).props.onClick();
    assert.equal(calls.length, 0); assert.equal(renderedNodes(w.render(), n => n.props.role === "alert").length, 1); w.runtime.dispose();
    for (const status of ["queued", "running"]) {
      const fresh = await mount(definition, { onRunStage: async (...args) => { calls.push(args); } }); fresh.choose(definition.source);
      fresh.props.detail.experiments = [{ id: id(50), analyzer: { id: definition.stage } }]; fresh.props.detail.attempts = [{ id: id(51), experimentId: id(50), status }];
      const run = renderedButton(fresh.render(), definition.button); assert.equal(run.props.disabled, true); await run.props.onClick(); assert.equal(calls.length, 0); fresh.runtime.dispose();
    }
  }
});

test("the shared stage callback cannot bypass the existing separately authorized F5 training refusal", async () => {
  const calls = [], w = await mount(definitions[1], { onRunStage: async (...args) => { calls.push(args); } });
  control(w.render(), "Spatial stage").props.onChange({ target: { value: "gaussian-train" } }); w.choose(30);
  const run = renderedButton(w.render(), "Run spatial stage"); assert.equal(run.props.disabled, true); await run.props.onClick();
  assert.equal(calls.length, 0); assert.match(renderedText(w.render()), /Training and rendering require separately authorized research with a frozen qualification binding\. This workbench does not supply that binding\./); w.runtime.dispose();
});
