import { test } from "node:test";
import assert from "node:assert/strict";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { decideRecoveryRenderLane } from "@/lib/projects/ltx-recovery-lane";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { LTX_PACKAGE_IDS, ltxPackageUsesMsrReferences } from "@/lib/comfy/ltx-package-selection";
import { projectLtxShotConfiguration, ltxShotPackageMetadata } from "@/lib/projects/ltx-shot-configuration";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { buildLtxReference } from "@/lib/comfy/ltx-reference-lane";
import { ltxClipDims } from "@/lib/comfy/clip-dims";

function bindingInput() {
  return {
    projectSlug: "negative-control", shotLabel: "One", prompt: "  Ribbons drift.\n  ",
    seed: 43, keyframe: ref(),
    ltx25: {
      renderWidth: 1920, renderHeight: 1088, canvasWidth: 1920, canvasHeight: 1088,
      fps: 24, durationSeconds: 4, negativePrompt: "  no legs\n  ",
      keyframeStrength: 0.7, inputCompression: 18, referenceLongestSide: 1920,
    },
  };
}

test("the unpinned admission contract describes the selected two-stage package and render size", async () => {
  const shot = mkShot({ keyframe: ref(), width: 1920, height: 1088, fps: 24 });
  const decision = decideRecoveryRenderLane({ project: mkProject([shot]), shot, stage: "clip" });
  const source = await readWorkflowCatalogSource("ltx25-i2v-two-stage");
  assert.equal(decision.contract.templateId, source.manifest.id);
  assert.equal(decision.contract.samplingStages, 2);
  assert.equal(decision.contract.width, 1920);
  assert.equal(decision.contract.height, 1088);
  assert.equal(decision.contract.fps, 24);
  assert.deepEqual([...decision.contract.mutableSlots].sort(), source.manifest.declaredSlots.map(slot => slot.id).sort());
});

test("temporal package metadata distinguishes its submitted generation rate from the graph's doubled output rate", async () => {
  const shot = { ...mkShot({ keyframe: ref(), fps: 24 }), ltxPackageId: "ltx25-i2v-two-stage-temporal" };
  const decision = decideRecoveryRenderLane({ project: mkProject([shot]), shot, stage: "clip" });
  const { parsed: g } = await readWorkflowCatalogSource(shot.ltxPackageId);
  const muxer = Object.values(g).find(node => node.class_type === "CreateVideo");
  const outputRate = g[muxer.inputs.fps[0]];
  assert.equal(outputRate.inputs.expression, "a*2", "this package doubles the generation rate at the muxer");
  assert.equal(decision.contract.fps, 24, "the fps declared slot stays the generation rate");
  assert.equal(decision.contract.outputFps, 48);
  assert.match(decision.notice, /24fps generation, 48fps output/);
});

test("real durable admission reports its own frozen package, final geometry and unchanged prompt bindings", async () => {
  const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
  const { getJob } = await import("@/lib/projects/gpu-job-store");
  const cases = [
    { id: "metadata-default", projectPin: null, shotPin: null, budget: "upscaled-2x", expected: "ltx25-i2v-two-stage" },
    { id: "metadata-project", projectPin: "ltx25-i2v", shotPin: null, budget: "native", expected: "ltx25-i2v" },
    { id: "metadata-shot", projectPin: "ltx25-i2v", shotPin: "ltx25-i2v-two-stage-temporal", budget: "upscaled-2x", expected: "ltx25-i2v-two-stage-temporal" },
  ];
  const projects = cases.map(item => mkProject([{
    ...mkShot({ keyframe: ref("source.png", "keyframes"), width: 1920, height: 1088 }),
    ltxPackageId: item.shotPin, motionPrompt: bindingInput().prompt,
    useProjectNegative: false, negativeOverride: bindingInput().ltx25.negativePrompt,
  }], { id: item.id, slug: item.id, ltxPackageId: item.projectPin, ltxRenderBudgetId: item.budget }));
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects, __itemsMigrated: true }));
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, "keyframes"), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, "keyframes/source.png"), "metadata test source bytes");
  for (const item of cases) {
    let workerStarts = 0;
    const response = await enqueueRenderStageJob({ projectId: item.id, shotId: "s1", stage: "clip" }, { startGpuWorker: () => { workerStarts += 1; } });
    assert.equal(workerStarts, 1, "only the test seam starts, with no GPU work");
    const snapshot = getJob(response.jobId).payload.referenceSnapshot;
    const admittedPackage = snapshot.intent.runEvidence.currentInputs.workflowPackage.artifactId;
    assert.equal(admittedPackage, item.expected);
    assert.equal(response.templateContract.templateId, admittedPackage, "response and frozen execution intent must name the same package");
    const source = await readWorkflowCatalogSource(admittedPackage);
    const dims = ltxClipDims(snapshot.timeline.width, snapshot.timeline.height, snapshot.timeline.targetPixels);
    assert.equal(response.templateContract.width, dims.width);
    assert.equal(response.templateContract.height, dims.height);
    const compiled = buildLtxReference(source.parsed, source.rawSha256, {
      prompt: snapshot.rawPrompt, negativePrompt: snapshot.negativePrompt,
      referenceImageName: snapshot.frozenKeyframe.filename, seed: snapshot.seed,
      outputPrefix: snapshot.outputPrefix,
    }, { ...dims, fps: snapshot.timeline.fps, durationSeconds: snapshot.timeline.requestedDurationSeconds }, snapshot.craft, admittedPackage);
    const g = compiled.workflow;
    assert.equal(g["1007"].inputs.text, bindingInput().prompt, "positive prompt bytes survive unchanged");
    assert.equal(g["1008"].inputs.text, bindingInput().ltx25.negativePrompt, "inert negative is still bound unchanged");
    assert.equal(response.templateContract.negativePromptEffect.state, "recorded-only");
  }
});

test("each selected package records the negative unchanged and explains its actual sampler guidance", async () => {
  const packages = await readLtxShotWorkflowPackages();
  for (const packageId of LTX_PACKAGE_IDS) {
    const source = await readWorkflowCatalogSource(packageId);
    const samplers = Object.values(source.parsed).filter(node => node.class_type === "SamplerCustomAdvanced");
    const guiders = samplers.map(node => source.parsed[node.inputs.guider[0]]);
    assert.ok(guiders.length > 0, packageId);
    assert.ok(guiders.every(node => node.class_type === "CFGGuider" && node.inputs.cfg === 1), packageId);
    const shot = { ...mkShot({ keyframe: ref() }), ltxPackageId: packageId };
    const decision = decideRecoveryRenderLane({ project: mkProject([shot]), shot, stage: "clip" });
    assert.equal(decision.contract.templateId, packageId);
    assert.deepEqual([...decision.contract.mutableSlots].sort(), source.manifest.declaredSlots.map(slot => slot.id).sort(), packageId);
    assert.equal(decision.contract.samplingStages, guiders.length, packageId);
    const effect = ltxShotPackageMetadata(packageId).negativePromptEffect;
    assert.deepEqual(effect, decision.contract.negativePromptEffect, packageId);
    assert.equal(effect.state, "recorded-only", packageId);
    assert.equal(effect.guidance, 1, packageId);
    assert.match(effect.explanation, /not applied/i, packageId);
    assert.match(effect.explanation, guiders.length === 2 ? /both sampling stages/ : /single sampling stage/, packageId);
    assert.doesNotMatch(decision.notice, /negative prompt (?:is|are) package-owned/, packageId);
    assert.ok(decision.notice.includes(effect.explanation), packageId);
    const configuration = projectLtxShotConfiguration(packages[packageId], bindingInput());
    if (ltxPackageUsesMsrReferences(packageId)) {
      // This fixture supplies no cast references. Their projection is visible,
      // but a metadata-only read must not invent queueable subject bindings.
      assert.equal(configuration.state, "ready", packageId);
      assert.equal(configuration.readyToQueue, false, packageId);
      assert.ok(configuration.slots.filter(slot => slot.id.startsWith("msrReference"))
        .every(slot => slot.binding.mode === "system" && !slot.binding.ready));
      continue;
    }
    assert.equal(configuration.state, "ready", `${packageId}: ${configuration.message}`);
    assert.deepEqual(configuration.negativePromptEffect, effect, packageId);
    assert.equal(configuration.slots.find(slot => slot.id === "negativePrompt").binding.value, bindingInput().ltx25.negativePrompt);
    assert.equal(configuration.slots.find(slot => slot.id === "prompt").binding.value, bindingInput().prompt);
  }
});

test("the rendered negative control uses the selected package explanation and preserves its editing callbacks", async () => {
  const runtime = await componentRuntime();
  const { LtxShotConfigurationPanel } = await runtime.load("@/components/ltx-shot-configuration");
  const packages = await readLtxShotWorkflowPackages();
  for (const packageId of ["ltx25-i2v", "ltx25-ingredients", "ltx25-i2v-two-stage", "ltx25-i2v-two-stage-temporal"]) {
    const configuration = projectLtxShotConfiguration(packages[packageId], bindingInput());
    const edits = [];
    const props = {
      configuration, violations: [], showLint: false, onToggleLint() {}, onPromptChange() {},
      onSeedChange() {}, onRerollSeed() {}, negativeIsProjectDefault: false, negativeFightsCast: false,
      onNegativePromptChange: value => edits.push(value), onUseProjectNegativeChange: value => edits.push(value),
      projectId: "project", shotId: "shot", exactPrompt: bindingInput().prompt,
      keyframePrompt: "Opening frame", separatedPromptStages: false, sceneBuilderAuthored: false,
      referenceSheetLane: packageId === "ltx25-ingredients", keyframe: ref(), hasUnsavedDraft: false,
      sourceRevisionKey: "revision", onGuidedPromptAccepted() {}, onKeyframePromptChange() {},
    };
    const tree = runtime.render(LtxShotConfigurationPanel, props);
    const text = renderedText(tree).replace(/\s+/g, " ");
    assert.ok(text.includes(configuration.negativePromptEffect.explanation), packageId);
    const negative = renderedNodes(tree, node => node.type === "textarea" && node.props.value === bindingInput().ltx25.negativePrompt);
    assert.equal(negative.length, 1);
    negative[0].props.onChange({ target: { value: "  artist words\n " } });
    const inherit = renderedNodes(tree, node => node.type === "input" && node.props.type === "checkbox");
    assert.equal(inherit.length, 1);
    inherit[0].props.onChange({ target: { checked: true } });
    assert.deepEqual(edits, ["  artist words\n ", true]);
    const inherited = runtime.render(LtxShotConfigurationPanel, { ...props, negativeIsProjectDefault: true });
    assert.equal(renderedNodes(inherited, node => node.type === "textarea" && node.props.value === bindingInput().ltx25.negativePrompt)[0].props.disabled, true);
  }
});
