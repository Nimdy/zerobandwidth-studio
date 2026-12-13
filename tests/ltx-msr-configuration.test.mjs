import { test } from "node:test";
import assert from "node:assert/strict";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { projectLtxShotConfiguration } from "@/lib/projects/ltx-shot-configuration";
import { msrCastReferences } from "@/lib/projects/ingredients-plan";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const packages = await readLtxShotWorkflowPackages();
const ids = ["ltx25-msr-i2v", "ltx25-msr-two-stage"];
function fixture() {
  const shot = { ...mkShot({ keyframe: ref("opening.png"), width: 1920, height: 1088 }),
    castMemberIds: ["second", "first"], conditionedReferenceView: "body",
    motionPrompt: "Two ribbons drift through the rings.", ltxPackageId: "ltx25-i2v-two-stage",
  };
  const project = mkProject([shot], { castPolicy: "ensemble", castDescriptors: {
    first: { name: "First being", image: ref("wrong-first-fallback.png"),
      sourceArtifact: { ref: ref("first-source.png", "cast"), sha256: "a".repeat(64), byteLength: 20 },
      views: { body: ref("wrong-first-body.png") } },
    second: { name: "Second being", image: ref("wrong-second-fallback.png"),
      sourceArtifact: { ref: ref("second-source.png", "cast"), sha256: "b".repeat(64), byteLength: 20 },
      views: { body: ref("wrong-second-body.png") } },
  } });
  return { project, shot };
}
function input(project, shot) {
  return {
    projectSlug: project.slug, shotLabel: shot.label, prompt: shot.motionPrompt,
    seed: shot.seed, keyframe: shot.keyframe, msrReferences: msrCastReferences(project, shot),
    ltx25: { renderWidth: 1920, renderHeight: 1088, canvasWidth: 1920, canvasHeight: 1088,
      fps: 24, durationSeconds: 5, negativePrompt: "", keyframeStrength: 0.7,
      inputCompression: 18, referenceLongestSide: 1920 },
  };
}

test("both MSR packages project the server's exact saved sources in cast slot order", () => {
  const { project, shot } = fixture();
  for (const id of ids) {
    const configuration = projectLtxShotConfiguration(packages[id], input(project, shot));
    assert.equal(configuration.state, "ready", configuration.message);
    const slots = configuration.slots.filter(slot => slot.id.startsWith("msrReference"));
    assert.deepEqual(slots.map(slot => [slot.id, slot.binding.mode, slot.binding.source, slot.binding.value, slot.binding.ready]), [
      ["msrReference1", "system", "cast-reference", "output:cast/second-source.png", true],
      ["msrReference2", "system", "cast-reference", "output:cast/first-source.png", true],
    ], "Source Artifact wins over legacy image and still Full Body choice; cast order owns the slots");
    assert.equal(configuration.readyToQueue, true);
    assert.match(slots[0].binding.note, /Second being/);
    assert.match(slots[0].binding.note, /saved Source Artifact/);
    assert.match(slots[0].binding.note, /staged when the Run starts/);
    assert.doesNotMatch(slots.map(slot => slot.binding.note).join(" "), /hash-bound|byte-verified|Run-frozen|Run-owned/);
  }
});

test("missing MSR references stay visibly unready while the remaining configuration remains editable", () => {
  const { project, shot } = fixture();
  delete project.castDescriptors.first;
  for (const id of ids) {
    const configuration = projectLtxShotConfiguration(packages[id], input(project, shot));
    assert.equal(configuration.state, "ready", configuration.message);
    assert.equal(configuration.readyToQueue, false);
    const slots = configuration.slots.filter(slot => slot.id.startsWith("msrReference"));
    assert.equal(slots[0].binding.ready, true);
    assert.equal(slots[1].binding.ready, false);
    assert.match(slots[1].binding.note, /Cast two characters.*saved reference/i);
    assert.equal(configuration.slots.find(slot => slot.id === "prompt").binding.mode, "editable");
    const missing = projectLtxShotConfiguration(packages[id], { ...input(project, shot), msrReferences: undefined });
    assert.equal(missing.state, "ready");
    assert.equal(missing.readyToQueue, false, "an omitted projection input cannot invent a ready reference");
  }
});

test("legacy project image fallback is displayed as legacy, matching the existing worker resolver", () => {
  const { project, shot } = fixture();
  delete project.castDescriptors.second.sourceArtifact;
  const configuration = projectLtxShotConfiguration(packages[ids[1]], input(project, shot));
  assert.equal(configuration.state, "ready", configuration.message);
  const reference = configuration.slots.find(slot => slot.id === "msrReference1").binding;
  assert.equal(reference.value, "output:x/wrong-second-fallback.png");
  assert.equal(reference.ready, true);
  assert.match(reference.note, /legacy saved image/);
  assert.doesNotMatch(reference.note, /saved Source Artifact/);
});

test("MSR projection still refuses a verified package with a moved reference slot", () => {
  const { project, shot } = fixture();
  for (const id of ids) {
    const moved = { ...packages[id], declaredSlots: packages[id].declaredSlots.map(slot => slot.id === "msrReference1"
      ? { ...slot, path: ["wrong-node", "inputs", "image"] } : slot) };
    const configuration = projectLtxShotConfiguration(moved, input(project, shot));
    assert.equal(configuration.state, "invalid");
    assert.match(configuration.message, /wrong graph path for msrReference1/);
  }
});

test("MSR capability metadata follows each selected graph and states the measured two-stage limit", async () => {
  const { project, shot } = fixture();
  for (const id of ids) {
    const source = await readWorkflowCatalogSource(id);
    const stages = Object.values(source.parsed).filter(node => node.class_type === "SamplerCustomAdvanced").length;
    const configuration = projectLtxShotConfiguration(packages[id], input(project, shot));
    assert.equal(configuration.state, "ready", configuration.message);
    const geometry = configuration.capabilityAudit.find(item => item.id === "output-geometry");
    const upscale = configuration.capabilityAudit.find(item => item.id === "spatial-temporal-upscale");
    const identity = configuration.capabilityAudit.find(item => item.id === "id-lora");
    assert.doesNotMatch(identity.evidence, /zero runs/i);
    if (stages === 2) {
      assert.match(geometry.evidence, /FINAL dimensions/);
      assert.equal(upscale.state, "workflow-owned");
      assert.match(upscale.evidence, /stage 1.*half.*stage 2.*2x/i);
      assert.match(identity.evidence, /2026-08-26/);
      assert.match(identity.evidence, /one performer.*other/i);
      assert.match(identity.evidence, /unqualified/i);
    } else {
      assert.match(geometry.evidence, /Single-stage/);
      assert.equal(upscale.state, "not-declared");
    }
  }
});

test("ShotCard package selection renders the same saved MSR inputs and missing-reference refusal", async (context) => {
  context.mock.method(globalThis, "fetch", () => { assert.fail("configuring MSR must not submit a request"); });
  for (const id of ids) {
    const { project, shot } = fixture();
    const runtime = await componentRuntime({ memoizeHooks: true });
    const { ShotCard } = await runtime.load("@/components/shot-card");
    const props = { project, shot, ltxWorkflowPackages: packages, onUpdated() {}, onDeleted() {}, onProjectUpdated() {} };
    let tree = runtime.render(ShotCard, props);
    await clickRendered(renderedNodes(tree, node => node.props["aria-label"] === "Expand")[0]);
    tree = runtime.render(ShotCard, props);
    await clickRendered(renderedButton(tree, "▶ Animate"));
    tree = runtime.render(ShotCard, props);
    const [picker] = renderedNodes(tree, node => node.type === "select" && node.props["aria-label"] === "LTX workflow package");
    assert.ok(picker, "the mounted package selector must drive this projection");
    picker.props.onChange({ target: { value: id } });
    tree = runtime.render(ShotCard, props);
    const text = renderedText(tree);
    assert.match(text, /output:cast\/second-source.png/);
    assert.match(text, /output:cast\/first-source.png/);
    assert.ok(text.indexOf("output:cast/second-source.png") < text.indexOf("output:cast/first-source.png"));
    assert.ok(text.includes(JSON.stringify(packages[id].declaredSlots.find(slot => slot.id === "msrReference1").path)),
      "the live package picker must project its own graph path");
    assert.equal(renderedButton(tree, "▶ Start render").props.disabled, false,
      `${id}: ${renderedButton(tree, "▶ Start render").props.title}`);
    const refreshed = { ...project, castDescriptors: { ...project.castDescriptors,
      second: { ...project.castDescriptors.second, sourceArtifact: { ref: ref("updated-source.png", "cast") } }, first: undefined,
    } };
    tree = runtime.render(ShotCard, { ...props, project: refreshed });
    assert.match(renderedText(tree), /output:cast\/updated-source.png/, "project refresh must update the displayed authority");
    assert.equal(renderedButton(tree, "▶ Start render").props.disabled, true);
    assert.match(renderedButton(tree, "▶ Start render").props.title, /Subject reference 2.*Cast two characters/i);
  }
});

function packagePicker(tree) {
  const [picker] = renderedNodes(tree, node => node.type === "select" && node.props["aria-label"] === "LTX workflow package");
  assert.ok(picker, "the actual package selector is mounted");
  return picker;
}
function budgetPicker(tree) {
  const [picker] = renderedNodes(tree, node => node.type === "select"
    && renderedNodes(node, child => child.type === "option").some(option => option.props.value === "native"));
  assert.ok(picker, "the actual render-resolution selector is mounted");
  return picker;
}
function assertMsrReady(tree, id) {
  assert.equal(packagePicker(tree).props.value, id);
  const text = renderedText(tree);
  assert.match(text, /output:cast\/second-source.png/);
  assert.match(text, /output:cast\/first-source.png/);
  assert.ok(text.includes(JSON.stringify(packages[id].declaredSlots.find(slot => slot.id === "msrReference1").path)));
  assert.equal(renderedButton(tree, "▶ Start render").props.disabled, false,
    renderedButton(tree, "▶ Start render").props.title);
}
async function openShotCard(project, shot, onUpdated) {
  const runtime = await componentRuntime({ memoizeHooks: true });
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const props = { project, shot, ltxWorkflowPackages: packages, onUpdated, onDeleted() {}, onProjectUpdated() {} };
  const render = () => runtime.render(ShotCard, props);
  let tree = render();
  await clickRendered(renderedNodes(tree, node => node.props["aria-label"] === "Expand")[0]);
  tree = render();
  await clickRendered(renderedButton(tree, "▶ Animate"));
  return { render, props };
}

test("ShotCard choosing two-stage MSR carries a native draft to its compatible size and saves both", async (context) => {
  const { project, shot } = fixture();
  shot.ltxPackageId = ids[0];
  shot.ltxRenderBudgetId = "native";
  const requests = [];
  const saved = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `/api/projects/${project.id}/shots/${shot.id}`);
    assert.equal(options.method, "PATCH", "configuring and saving must not queue GPU work");
    const patch = JSON.parse(options.body);
    requests.push(patch);
    return Response.json({ shot: { ...shot, ...patch } });
  });
  const { render } = await openShotCard(project, shot, value => saved.push(value));
  packagePicker(render()).props.onChange({ target: { value: ids[1] } });
  const tree = render();
  assert.equal(budgetPicker(tree).props.value, "upscaled-2x", "the MSR two-stage graph cannot use native height 544");
  assertMsrReady(tree, ids[1]);
  await clickRendered(renderedButton(tree, "Save changes"));
  assert.deepEqual(requests, [{ ltxPackageId: ids[1], ltxRenderBudgetId: "upscaled-2x" }]);
  assert.equal(saved[0].ltxPackageId, ids[1]);
  assert.equal(saved[0].ltxRenderBudgetId, "upscaled-2x");
});

test("ShotCard choosing single-stage MSR carries an upscaled draft to native and saves both", async (context) => {
  const { project, shot } = fixture();
  shot.ltxPackageId = ids[1];
  shot.ltxRenderBudgetId = "upscaled-2x";
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `/api/projects/${project.id}/shots/${shot.id}`);
    assert.equal(options.method, "PATCH");
    const patch = JSON.parse(options.body);
    requests.push(patch);
    return Response.json({ shot: { ...shot, ...patch } });
  });
  const { render } = await openShotCard(project, shot, () => {});
  packagePicker(render()).props.onChange({ target: { value: ids[0] } });
  const tree = render();
  assert.equal(budgetPicker(tree).props.value, "native");
  assertMsrReady(tree, ids[0]);
  await clickRendered(renderedButton(tree, "Save changes"));
  assert.deepEqual(requests, [{ ltxPackageId: ids[0], ltxRenderBudgetId: "native" }]);
});

test("ShotCard size changes save the matching MSR package and keep both subject inputs", async (context) => {
  let expectedUrl;
  let base;
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, expectedUrl);
    assert.equal(options.method, "PATCH");
    const patch = JSON.parse(options.body);
    requests.push(patch);
    return Response.json({ shot: { ...base, ...patch } });
  });
  for (const [from, initialBudget, to, nextBudget] of [
    [ids[0], "native", ids[1], "upscaled-2x"],
    [ids[1], "upscaled-2x", ids[0], "native"],
  ]) {
    const { project, shot } = fixture();
    shot.ltxPackageId = from;
    shot.ltxRenderBudgetId = initialBudget;
    base = shot;
    expectedUrl = `/api/projects/${project.id}/shots/${shot.id}`;
    const saved = [];
    const { render } = await openShotCard(project, shot, value => saved.push(value));
    budgetPicker(render()).props.onChange({ target: { value: nextBudget } });
    const tree = render();
    assert.equal(budgetPicker(tree).props.value, nextBudget);
    assertMsrReady(tree, to);
    await clickRendered(renderedButton(tree, "Save changes"));
    assert.deepEqual(requests.at(-1), { ltxRenderBudgetId: nextBudget, ltxPackageId: to });
    const refreshed = await openShotCard({ ...project, shots: saved }, saved[0], () => {});
    assertMsrReady(refreshed.render(), to);
    assert.equal(budgetPicker(refreshed.render()).props.value, nextBudget, "the saved pair survives a fresh mount");
  }
  assert.equal(requests.length, 2);
});

test("ShotCard clearing an MSR size override saves inherit without rewriting the package", async (context) => {
  const { project, shot } = fixture();
  shot.ltxPackageId = ids[1];
  shot.ltxRenderBudgetId = "upscaled-2x";
  project.ltxRenderBudgetId = "upscaled-2x";
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `/api/projects/${project.id}/shots/${shot.id}`);
    assert.equal(options.method, "PATCH");
    const patch = JSON.parse(options.body);
    requests.push(patch);
    return Response.json({ shot: { ...shot, ...patch } });
  });
  const { render } = await openShotCard(project, shot, () => {});
  budgetPicker(render()).props.onChange({ target: { value: "" } });
  assert.equal(budgetPicker(render()).props.value, "");
  assertMsrReady(render(), ids[1]);
  await clickRendered(renderedButton(render(), "Save changes"));
  assert.deepEqual(requests, [{ ltxRenderBudgetId: null }]);
});

test("Artist project default size PATCH keeps the MSR family for unpinned shots in both directions", async (context) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "workshop" } });
  let current;
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `/api/projects/${current.id}`);
    assert.equal(options.method, "PATCH", "a default-size change cannot admit work");
    const patch = JSON.parse(options.body);
    requests.push(patch);
    current = { ...current, ...patch };
    return Response.json({ project: current });
  });
  try {
    for (const [from, initialBudget, to, nextBudget] of [
      [ids[0], "native", ids[1], "upscaled-2x"],
      [ids[1], "upscaled-2x", ids[0], "native"],
    ]) {
      const { project, shot } = fixture();
      shot.ltxPackageId = null;
      shot.ltxRenderBudgetId = null;
      project.ltxPackageId = from;
      project.ltxRenderBudgetId = initialBudget;
      current = project;
      const runtime = await componentRuntime();
      const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
      const props = { initialProject: project, ltxWorkflowPackages: packages };
      const render = () => runtime.render(ProjectWorkspace, props);
      await clickRendered(renderedButton(render(), "Project settings"));
      const [picker] = renderedNodes(render(), node => node.type === "select" && node.props.id === "project-render-budget");
      assert.ok(picker);
      assert.equal(picker.props.value, initialBudget);
      picker.props.onChange({ target: { value: nextBudget } });
      for (let tick = 0; tick < 8; tick += 1) await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(requests.at(-1), { ltxRenderBudgetId: nextBudget, ltxPackageId: to });
      const [updated] = renderedNodes(render(), node => node.type === "select" && node.props.id === "project-render-budget");
      assert.equal(updated.props.value, nextBudget, "the returned project updates the visible default");
      assert.equal(updated.props.disabled, false);
      const inherited = await openShotCard(current, current.shots[0], () => {});
      const text = renderedText(inherited.render());
      assert.match(text, /output:cast\/second-source.png/);
      assert.match(text, /output:cast\/first-source.png/);
      assert.ok(text.includes(JSON.stringify(packages[to].declaredSlots.find(slot => slot.id === "msrReference1").path)),
        "an unpinned shot follows the saved project's MSR variant");
      assert.equal(renderedButton(inherited.render(), "▶ Start render").props.disabled, false);
    }
    assert.equal(requests.length, 2);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});
