import { test } from "node:test";
import assert from "node:assert/strict";

import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";

test("the conditioned project-keyframe Qwen Fork is sovereign with six exact slots", async () => {
  const source = await readWorkflowCatalogSource(
    "qwen-image-edit-2511-project-keyframe",
  );

  assert.equal(source.format, "api");
  assert.equal(source.manifest.provenanceClass, "fork");
  assert.equal(source.manifest.operationalStatus, "sovereign");
  assert.equal(source.manifest.publicationTarget, null);
  assert.deepEqual(
    source.manifest.declaredSlots.map((slot) => slot.id),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.deepEqual(
    source.declaredArtifacts.map((artifact) => artifact.id),
    ["source-image", "generated-image"],
  );
});

test("the project-keyframe Fork changes only the sampler latent from official-full", async () => {
  const [projectKeyframe, officialFull] = await Promise.all([
    readWorkflowCatalogSource("qwen-image-edit-2511-project-keyframe"),
    readWorkflowCatalogSource("qwen-image-edit-2511-official-full"),
  ]);
  const projectGraph = structuredClone(projectKeyframe.parsed);
  const officialGraph = structuredClone(officialFull.parsed);
  const projectLatent = projectGraph["12"];
  const officialLatent = officialGraph["12"];
  delete projectGraph["12"];
  delete officialGraph["12"];

  assert.deepEqual(projectGraph, officialGraph);
  assert.equal(officialLatent.class_type, "VAEEncode");
  assert.deepEqual(projectLatent, {
    class_type: "EmptySD3LatentImage",
    inputs: { width: 1536, height: 864, batch_size: 1 },
    _meta: { title: "Declared Project-Keyframe Raster" },
  });
});

test("the Qwen Fork has one direct decode/save path and a workflow-owned blank negative", async () => {
  const source = await readWorkflowCatalogSource(
    "qwen-image-edit-2511-project-keyframe",
  );
  const graph = source.parsed;
  const classTypes = Object.values(graph).map((node) => node.class_type);

  assert.equal(classTypes.includes("VAEEncode"), false);
  assert.equal(classTypes.some((classType) => /z.?image/i.test(classType)), false);
  assert.equal(graph["10"].inputs.prompt, "");
  assert.deepEqual(graph["13"].inputs.latent_image, ["12", 0]);
  assert.deepEqual(graph["14"].inputs.samples, ["13", 0]);
  assert.deepEqual(graph["15"].inputs.images, ["14", 0]);
  assert.equal(
    source.manifest.declaredSlots.some(
      (slot) => slot.path.join(".") === "10.inputs.prompt",
    ),
    false,
  );
});

test("the Qwen Fork pins its raw, structural, and exact local model identities", async () => {
  const source = await readWorkflowCatalogSource(
    "qwen-image-edit-2511-project-keyframe",
  );

  assert.equal(source.rawSha256, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256);
  assert.equal(
    source.structuralSha256,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  );
  assert.equal(
    source.modelManifest?.manifestSha256,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  );
  assert.deepEqual(
    source.modelManifest?.artifacts.map((artifact) => ({
      role: artifact.role,
      locator: artifact.locator,
      use: artifact.uses[0],
    })),
    [
      {
        role: "diffusion-model",
        locator: "diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors",
        use: { nodeId: "3", classType: "UNETLoader", input: "unet_name" },
      },
      {
        role: "text-encoder",
        locator: "text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
        use: { nodeId: "4", classType: "CLIPLoader", input: "clip_name" },
      },
      {
        role: "vae",
        locator: "vae/qwen_image_vae.safetensors",
        use: { nodeId: "5", classType: "VAELoader", input: "vae_name" },
      },
    ],
  );
});

test("the guarded compiler changes exactly the six conditioned-keyframe slots", async () => {
  const compiled = await compileWorkflowPackage({
    artifactId: "qwen-image-edit-2511-project-keyframe",
    expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
    bindings: [
      { slotId: "referenceImage", value: "workflow-inputs/run/source.png" },
      { slotId: "prompt", value: "The exact woman stands in the rehearsal hall." },
      { slotId: "seed", value: 43 },
      { slotId: "width", value: 1024 },
      { slotId: "height", value: 576 },
      { slotId: "outputPrefix", value: "projects/keyframes/run" },
    ],
  });

  assert.equal(compiled.revisionId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION);
  assert.deepEqual(
    compiled.receipt.slots.map((slot) => slot.name),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.equal(compiled.workflow["1"].inputs.image, "workflow-inputs/run/source.png");
  assert.equal(
    compiled.workflow["8"].inputs.prompt,
    "The exact woman stands in the rehearsal hall.",
  );
  assert.equal(compiled.workflow["13"].inputs.seed, 43);
  assert.equal(compiled.workflow["12"].inputs.width, 1024);
  assert.equal(compiled.workflow["12"].inputs.height, 576);
  assert.equal(compiled.workflow["15"].inputs.filename_prefix, "projects/keyframes/run");
  assert.equal(compiled.workflow["10"].inputs.prompt, "");
  assert.equal(compiled.sourceWorkflow["12"].inputs.width, 1536);
  assert.equal(compiled.sourceWorkflow["12"].inputs.height, 864);
  assert.equal(
    compiled.modelManifest?.manifestSha256,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  );
});

/*
 * THE TWO-CHARACTER FORK (#69).
 *
 * `project-keyframe-conditioned-policy.ts` refuses a Shot resolving two cast
 * members with `cast-count`, which is honest for a Recipe that binds ONE Source
 * Artifact -- and it made the only image-conditioned lane unusable on the films
 * it was built for. This package binds two.
 */
test("the two-character Fork shares its slot paths with the one-reference Fork, and both resolve", async () => {
  const [one, two] = await Promise.all([
    readWorkflowCatalogSource("qwen-image-edit-2511-project-keyframe"),
    readWorkflowCatalogSource("qwen-image-edit-2511-project-keyframe-two-reference"),
  ]);

  assert.equal(two.format, "api");
  assert.equal(two.manifest.provenanceClass, "fork");
  assert.equal(two.manifest.operationalStatus, "sovereign");
  assert.equal(two.manifest.publicationTarget, null);
  assert.deepEqual(
    two.manifest.declaredSlots.map((slot) => slot.id),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix", "secondReferenceImage"],
    "the two-character Fork declares the one-reference slots plus the second Source Artifact",
  );
  assert.deepEqual(
    two.manifest.declaredSlots.slice(0, -1).map((slot) => slot.id),
    one.manifest.declaredSlots.map((slot) => slot.id),
    "the shared prefix must stay identical to the one-reference Fork's, in order",
  );

  /*
   * The slot map is DERIVED from the one-reference one rather than re-typed,
   * which is only safe while both graphs really do carry the same node ids.
   * Assert that against the actual template bytes, in both directions: every
   * shared path must resolve in BOTH graphs, so a future re-fork that renumbers
   * a node fails here instead of at submission time.
   */
  const resolve = (graph, path) => {
    let node = graph.nodes ?? graph;
    for (const key of path) {
      if (node === null || typeof node !== "object" || !(key in node)) return undefined;
      node = node[key];
    }
    return node;
  };
  const shared = one.manifest.declaredSlots;
  assert.ok(shared.length >= 6, "the one-reference Fork must still declare its slots");
  for (const slot of shared) {
    assert.notEqual(
      resolve(one.parsed, slot.path), undefined,
      `one-reference: slot ${slot.id} must resolve at ${slot.path.join("/")}`,
    );
    assert.notEqual(
      resolve(two.parsed, slot.path), undefined,
      `two-character: shared slot ${slot.id} must resolve at ${slot.path.join("/")}`,
    );
  }
  const second = two.manifest.declaredSlots.find((s) => s.id === "secondReferenceImage");
  assert.notEqual(resolve(two.parsed, second.path), undefined);
  assert.equal(
    resolve(one.parsed, second.path), undefined,
    "the second reference must NOT resolve in the one-reference graph, or the fork is not a fork",
  );

  // The project raster is what makes this a PROJECT keyframe rather than the
  // character-library Fork it descends from: the output size is the Shot's, not
  // the first reference's.
  const nodes = two.parsed.nodes ?? two.parsed;
  assert.equal(nodes["12"].class_type, "EmptySD3LatentImage");
  assert.equal(nodes["13"].inputs.latent_image[0], "12");
  assert.equal(nodes["16"].class_type, "LoadImage");
  assert.equal(nodes["8"].inputs.image2[0], "17");
  assert.match(nodes["8"].inputs.prompt, /second character/i);
});
