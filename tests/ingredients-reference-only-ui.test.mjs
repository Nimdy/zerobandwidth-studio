import assert from "node:assert/strict";
import { test } from "node:test";
import { ltxMotionConfigurationForPackage, resolveLtxMotionConfiguration } from "@/lib/comfy/ltx-package-selection";
import { artistResumeStage } from "@/lib/projects/artist-workspace-stage";
import { shotReadiness } from "@/lib/projects/shot-readiness";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { projectLtxShotConfiguration } from "@/lib/projects/ltx-shot-configuration";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { viewUrl } from "@/lib/api-client";

const PACKAGE = "ltx25-ingredients-reference-only";
const sheet = { version: 1, ref: ref("reviewed-sheet.png", "reference-sheet"), sha256: "a".repeat(64), byteLength: 100, width: 960, height: 544 };
const makeShot = (patch = {}) => ({ ...mkShot({ width: 960, height: 544, keyframe: null }), ltxPackageId: PACKAGE, ltxRenderBudgetId: "native", motionPrompt: "The two figures turn toward the window. Soft room tone.", ingredientsReferenceSheet: sheet, ...patch });

async function card(t, { shot = makeShot(), artistMotionOnly = true } = {}) {
  const packages = await readLtxShotWorkflowPackages(); const calls = [];
  const props = { shot, project: mkProject([shot]), artistMotionOnly, ltxWorkflowPackages: packages, onUpdated(next) { props.shot = next; props.project = { ...props.project, shots: [next] }; }, onProjectUpdated() {}, onDeleted() {} };
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : undefined }; calls.push(call);
    if (call.method === "PATCH") return Response.json({ shot: { ...props.shot, ...call.body } });
    if (url.endsWith("/render")) return Response.json({ promptId: "unexpected-run" });
    throw new Error(`Unexpected request ${url}`);
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/ltx-motion-capabilities", "@/components/ingredients-reference-sheet", "@/components/video-preview"] }); t.after(() => runtime.dispose());
  const { ShotCard } = await runtime.load("@/components/shot-card");
  return { props, calls, draw: () => runtime.render(ShotCard, props) };
}

function control(tree, label) {
  const nodes = renderedNodes(tree, n => n.props["aria-label"] === label);
  assert.equal(nodes.length, 1, label); return nodes[0];
}

test("retired reference-only pins remain decodable and open Motion for inspection, while new selection is refused", () => {
  const configuration = { capability: "reference-only", outputSize: "native", temporal2x: false };
  assert.deepEqual(ltxMotionConfigurationForPackage(PACKAGE), configuration);
  assert.equal(resolveLtxMotionConfiguration(configuration).ok, false);
  assert.match(resolveLtxMotionConfiguration(configuration).reason, /retired experiment/);
  const shot = makeShot(); const project = mkProject([shot]);
  assert.equal(artistResumeStage(project), "motion");
  assert.equal(shotReadiness(project, shot).state, "blocked");
  assert.match(shotReadiness(project, shot).message, /retired experiment/);
  const missing = makeShot({ ingredientsReferenceSheet: undefined });
  assert.equal(artistResumeStage(mkProject([missing])), "motion");
  assert.match(shotReadiness(mkProject([missing]), missing).message, /retired experiment/);
  const ordinary = { ...shot, ltxPackageId: "ltx25-i2v-two-stage" };
  assert.equal(artistResumeStage(mkProject([ordinary])), "still");
  assert.equal(shotReadiness(mkProject([ordinary]), ordinary).code, "still-direction-required");
});

test("mounted retired Motion preserves exact instruction, sheet, clip and receipt without upload or retake authority", async t => {
  const clip = ref("failed-experiment.mp4"); const opening = ref("historical-opening.png"); const runId = "retired-clip-run";
  const { draw, calls, props } = await card(t, { shot: makeShot({ keyframe: opening, clip, clipRunId: runId, status: "completed", stage: "done" }) });
  const before = structuredClone(props.shot); const tree = draw();
  const method = control(tree, "Motion method"); assert.equal(method.props.value, "");
  assert.equal(renderedNodes(method, n => n.type === "option" && n.props.value === "reference-only").length, 0);
  assert.match(renderedText(tree), /retired experiment/);
  assert.ok(renderedText(tree).includes(before.motionPrompt));
  assert.equal(renderedNodes(tree, n => n.type === "textarea" && n.props.value === before.motionPrompt).length, 0, "saved execution text is read-only");
  assert.equal(renderedNodes(tree, n => n.type === "img" && n.props.alt === "Reference sheet")[0].props.src, viewUrl(sheet.ref));
  assert.ok(renderedNodes(tree, n => n.type === "a" && n.props.href === viewUrl(sheet.ref)).length);
  assert.ok(renderedNodes(tree, n => n.type === "video" && n.props.src === viewUrl(clip)).length);
  assert.ok(renderedNodes(tree, n => n.type === "a" && n.props.href === `/runs/${runId}`).length);
  assert.equal(renderedNodes(tree, n => n.type === "input" && n.props.type === "file").length, 0);
  assert.doesNotMatch(renderedText(tree), /Remove reference sheet|Replace reference sheet|Upload reference sheet/);
  assert.match(renderedText(tree), /Existing still \(not used\)/);
  const retake = renderedButton(tree, "▶ Generate another take"); assert.equal(retake.props.disabled, true);
  await retake.props.onClick();
  assert.equal(renderedNodes(draw(), n => n.type === "button" && renderedText(n) === "▶ Start render").length, 0);
  assert.equal(calls.length, 0); assert.deepEqual(props.shot, before);
});

test("retired shots without a clip or valid sheet cannot arm a generation callback", async t => {
  for (const input of [undefined, sheet, { ...sheet, width: 1920 }]) {
    const { draw, calls } = await card(t, { shot: makeShot({ ingredientsReferenceSheet: input }) });
    const generate = renderedButton(draw(), "▶ Generate video");
    assert.equal(generate.props.disabled, true);
    await generate.props.onClick();
    assert.equal(calls.length, 0);
    assert.equal(renderedNodes(draw(), n => n.type === "button" && renderedText(n) === "▶ Start render").length, 0);
    assert.match(renderedText(draw()), /retired experiment/);
  }
});

test("explicitly leaving the retired method saves only the chosen method and size while preserving recorded media and input", async t => {
  const { draw, calls, props } = await card(t, { shot: makeShot({ keyframe: ref("opening.png"), clip: ref("saved.mp4"), clipRunId: "prior-run", status: "completed", stage: "done" }) });
  const before = structuredClone(props.shot);
  control(draw(), "Motion method").props.onChange({ target: { value: "animate" } });
  assert.equal(control(draw(), "Motion method").props.value, "animate");
  await clickRendered(renderedButton(draw(), "Save changes"));
  assert.deepEqual(calls.map(c => c.method), ["PATCH"]);
  assert.deepEqual(calls[0].body, { ltxPackageId: "ltx25-i2v", ltxRenderBudgetId: "native" });
  for (const key of ["keyframe", "clip", "clipRunId", "motionPrompt", "ingredientsReferenceSheet"]) assert.deepEqual(props.shot[key], before[key], key);
  assert.equal(renderedButton(draw(), "▶ New variation").props.disabled, false, "the artist's Motion names a new take with a new seed (2026-12-01)");
});

test("the ordinary Shot card can explicitly leave a retired pin without arming a render", async t => {
  const { draw, calls, props } = await card(t, { artistMotionOnly: false, shot: makeShot({ keyframe: ref("opening.png"), clip: ref("saved.mp4"), clipRunId: "prior-run", status: "completed", stage: "done" }) });
  const before = structuredClone(props.shot);
  await control(draw(), "Expand").props.onClick();
  const retired = renderedButton(draw(), "▶ Generate another take");
  assert.equal(retired.props.disabled, true); await retired.props.onClick();
  assert.equal(control(draw(), "Motion method").props.value, "");
  control(draw(), "Motion method").props.onChange({ target: { value: "animate" } });
  await clickRendered(renderedButton(draw(), "Save changes"));
  assert.deepEqual(calls.map(c => c.method), ["PATCH"]);
  assert.deepEqual(calls[0].body, { ltxPackageId: "ltx25-i2v", ltxRenderBudgetId: "native" });
  for (const key of ["keyframe", "clip", "clipRunId", "motionPrompt", "ingredientsReferenceSheet"]) assert.deepEqual(props.shot[key], before[key], key);
  assert.equal(renderedButton(draw(), "▶ Re-animate").props.disabled, false);
});

test("retired reference-only review preserves graph and exact binding evidence but cannot queue", async () => {
  const packages = await readLtxShotWorkflowPackages();
  const input = { projectSlug: "experiment", shotLabel: "A", prompt: "Keep my precise words.", seed: 44, keyframe: null, ingredientsReferenceSheet: sheet,
    ltx25: { renderWidth: 960, renderHeight: 544, canvasWidth: 960, canvasHeight: 544, fps: 24, durationSeconds: 5, negativePrompt: "", keyframeStrength: .7, inputCompression: 18, referenceLongestSide: 1536 } };
  const review = projectLtxShotConfiguration(packages[PACKAGE], input);
  assert.equal(review.state, "ready", review.message);
  assert.equal(review.readyToQueue, false);
  assert.equal(review.slots.find(s => s.id === "prompt").binding.value, input.prompt);
  assert.match(review.slots.find(s => s.id === "referenceSheet").binding.value, /reviewed-sheet.png/);
  assert.equal(review.slots.some(s => ["referenceImage", "keyframeStrength", "inputCompression"].includes(s.id)), false);
  const graph = (await readWorkflowCatalogSource(PACKAGE)).parsed;
  assert.equal(Number(review.slots.find(s => s.id === "icLoraStrength").binding.value), graph["2001"].inputs.strength_model);
  assert.ok(review.graphFacts.includes(`reference adapter strength fixed at ${graph["2001"].inputs.strength_model}; guide strength fixed at ${graph["2002"].inputs.strength}; Native output without temporal 2x`));
  const historical = projectLtxShotConfiguration(packages["ltx25-ingredients"], { ...input, keyframe: ref("opening.png") });
  assert.equal(historical.slots.find(s => s.id === "icLoraStrength").binding.value, "1.0");
});

test("the mounted retired project offers Motion inspection and explains its preserved Still state", async t => {
  const project = mkProject([makeShot()]); const packages = await readLtxShotWorkflowPackages();
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const draw = () => runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: packages });
  assert.equal(renderedNodes(draw(), n => n.props["data-stage"] === "motion").length, 1);
  assert.doesNotMatch(renderedText(draw()), /The accepted image sets the opening|Keyframe hold|Keyframe softening/);
  await clickRendered(renderedButton(draw(), "Still"));
  assert.match(renderedText(draw()), /Retired reference-only experiment/);
  assert.doesNotMatch(renderedText(draw()), /Upload its reference sheet/);
  assert.equal(renderedNodes(draw(), n => n.props.component === "@/components/shot-creative-editor:ShotCreativeEditor").length, 0);
  await clickRendered(renderedButton(draw(), "Open Motion"));
  assert.equal(renderedNodes(draw(), n => n.props["data-stage"] === "motion").length, 1);
});

test("retired sheet text avoids an opening-still warning while ordinary I2V retains its advisory", async t => {
  for (const referenceOnly of [true, false]) {
    const { draw, props } = await card(t, { shot: makeShot({ motionPrompt: "Reference sheet: Bandwidth appears in the left and center panels. Generated video: Bandwidth turns toward the fountain.", ...(referenceOnly ? {} : { ltxPackageId: "ltx25-i2v", keyframe: ref("opening.png") }) }) });
    props.project = { ...props.project, castDescriptors: { bandwidth: { name: "Bandwidth" } } };
    const tree = draw(); const text = renderedText(tree);
    if (referenceOnly) { assert.ok(text.includes(props.shot.motionPrompt)); assert.doesNotMatch(text, /Identity already comes from the still|Keep the name in the keyframe text/); }
    else { assert.ok(renderedNodes(tree, n => n.type === "textarea" && n.props.value === props.shot.motionPrompt).length); assert.match(text, /Identity already comes from the still/); }
  }
});
