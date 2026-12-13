import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  LTX_OFFICIAL_WORKFLOW_UPSTREAM_REVISION,
  WORKFLOW_CATALOG_MANIFEST,
} from "@/lib/comfy/workflow-catalog-manifest";
import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  WorkflowCatalogReadError,
  getWorkflowCatalog,
  readWorkflowCatalogSource,
  scanWorkflowCatalog,
} from "@/lib/comfy/workflow-catalog";

test("catalog inventories every cataloged artifact (86 since 2026-11-23) on four independent axes", async () => {
  const catalog = await getWorkflowCatalog();

  /*
   * 33: the first-and-last-frame BRIDGE (#172, 2026-09-21, Spark only). The
   * vendor's flf2v conditioning on our own two-stage bytes: both in-place
   * nodes become LTXVImgToVideoInplaceKJ carrying two images at frame indices
   * 0 and -1. It adds NO model, which is why only the api/fork/sovereign/
   * execution axes move and the manifest count does not.
   * 32: the two FLUX.2 klein 4B edit THREE-image graphs, distilled and base
   * (2026-09-19, Spark only). Added because the two-image ceiling was ours and
   * not the model's: the same graph run in raw ComfyUI carried a location plate
   * AND two characters and beat the two-reference pipeline on both faces
   * (.804/.772 against .699/.598, MEASURED_REFERENCE 8o). A graph per image
   * count is forced by ComfyUI's static graphs plus submitted-graph parity.
   * 30: the Creative Lab Cinemagraph I2V fork (2026-09-14, Spark only).
   * 29: the seven LTX 2.5 Creative Lab IC-LoRA clip effects (2026-09-14), API
   * Forks of the official V2V workflow, sovereign and Spark-only.
   * 22: the four FLUX.2 klein 4B edit graphs (distilled and base, one and two
   * images), the still arm of the same comparison (#165). 18: FLUX.2 klein 4B
   * distilled and base, and Z-Image Base, the DGX Spark sketch comparison arms
   * (#165, 2026-09-14). 15: the Spark BF16 two-stage pin.
   * 14: the reference-only Ingredients API Fork (2026-09-08).
   * 13: the two-stage + temporal lane (2026-09-02, #75). 12: the MSR multi-subject clip Fork and its two-stage sibling (2026-08-27). Was 10, and 10 again
   * for a different reason before that. It was 10 before the LTX 2.3 purge,
   * fell to 9 when that purge removed 26 and this project added its own, and is
   * back at 10 with the two-CHARACTER conditioned project keyframe (#69) -- the
   * fork that lets the only image-conditioned lane run on a Shot with two cast
   * members instead of refusing it.
   *
   * The purge (2026-08-18) removed 26 entries: the
   * seven 2.3 IC-LoRA effect graphs, both WAN, both SAM3, the SAM3 and plain
   * Z-Image inpaint stages, Z-Image pose, the 2.3 Ingredients fork, the retired
   * union-control clip candidate, and all twelve `example_workflows/LTX-2.3_*`
   * visual references. Every one named a file that is no longer in the tree, so
   * each would now surface as a catalog issue rather than an inventory row.
   *
   * That is why `ui`, `reference` and `visual-editor` are all zero now: those
   * three axes counted the same twelve upstream 2.3 Visual documents.
   *
   * These stay as SEPARATE tallies rather than one total for the reason they
   * always were: an entry moves a known set of counts, and a count that shifts
   * on an axis it does not touch means something else changed in the same edit.
   */
  /*
   * 33 -> 34 on 2026-09-21: `ltx25-i2v-speed`, the Slow Motion Control lane.
   * An api/fork/sovereign/execution row. It moves exactly four counts — the
   * total, api, fork and sovereign — which is the point of keeping these as
   * separate tallies: a count shifting on an axis this entry does not touch
   * would mean something else changed in the same edit.
   *
   * 34 -> 35 on 2026-09-22: `ltx25-a2v`, the audio-to-video lane. The same
   * four counts and no others — in particular it adds NO model dependency,
   * because the audio VAE was already the two-stage parent's node 1003.
   *
   * 35 -> 48 on 2026-09-26: the DGX Spark's CRF-12 master-encode revisions,
   * six clip lanes and seven Creative Lab effects. Thirteen api/fork/sovereign/
   * execution/repository-pinned rows and no others: each carries its parent's
   * manifest, so no model dependency moves either.
   *
   * 48 -> 52 on 2026-09-26: the four klein-base CARD graphs (text-to-image and
   * one-, two- and three-image edit), the pinned base graphs at the model
   * card's 50 steps and CFG 4 with lanczos reference resampling, Spark only.
   * The same four counts per entry and no others: they reuse klein base's
   * manifest, so no model dependency is added.
   *
   * 52 -> 56 on 2026-09-26: the R&D Lab's LTX family (image-to-video and
   * text-to-video forks of the two-stage graph, INT8 and BF16), Spark only.
   * The same four counts per entry and no others: each carries its parent's
   * manifest, so no model dependency is added.
   *
   * 56 -> 57 on 2026-09-26 (merged beside the LTX family; 52 -> 53 on its own
   * branch): `ltx25-lab-pixel-upscaler-x2`, the R&D Lab's x2 upscaler with
   * 10-bit windows (Spark only, offered by the Lab alone). One
   * api/fork/sovereign/execution/repository-pinned row; it carries the pixel
   * upscaler's own manifest, so no model dependency moves.
   *
   * 57 -> 59 on 2026-09-26: the R&D Lab's dev (guided) pair,
   * `ltx25-lab-dev-i2v-two-stage` and `ltx25-lab-dev-t2v-two-stage` (Spark
   * only, offered by the Lab alone, built and unmeasured). Two
   * api/fork/sovereign/execution/repository-pinned rows and no others. Unlike
   * every entry since the purge they DO add model dependencies, two of them,
   * shared by both packages: the dev INT8 transformer and the distilled LoRA
   * (scripts/spark/models.tsv group `ltx25-dev`).
   *
   * 59 -> 62 on 2026-09-27: the Counterfactual Prism's three
   * (lib/comfy/ltx25-lab-prism-packages.ts): the image-to-video Lab fork and
   * the audio-to-video lane with cockpit-taps' observers in place of their
   * guiders, and the fork's break-test twin (Spark only, offered by the Lab
   * alone). Three api/fork/sovereign/execution/repository-pinned rows and no
   * others: each carries its parent's manifest, so no model dependency moves.
   *
   * 62 -> 63 the same day: the a2v lane's own break-test
   * (ltx25-lab-prism-a2v-breaktest), because each lane's parity gate is its
   * own. One more row of the same kind; ltx25-a2v's manifest, nothing new.
   *
   * 63 -> 67 on 2026-09-28 (#181 Phase 3): the four adapter-capable Lab forks
   * (lib/comfy/ltx25-lab-adapter-packages.ts), the INT8 and BF16 image and
   * text forks each with one declared adapter slot. Four
   * api/fork/sovereign/execution/repository-pinned rows and no others: each
   * carries its parent's manifest, and an adapter's bytes are composed into a
   * Run's manifest at compile, never pinned in the catalog, so no model
   * dependency moves.
   *
   * 67 -> 71 on 2026-09-30: text-only Prism and break-test siblings for the
   * plain and adapter-capable Lab lanes. Four api/fork/sovereign/execution/
   * repository-pinned rows; selected adapters remain Run-bound dependencies.
   *
   * 71 -> 72: one independently versioned sparse-attention research adapter
   * fork. API/fork/sovereign/execution/repository-pinned; no quality or parity
   * claim, and no new static model dependency.
   */
  // 72 -> 73: additive attention-v2; the historical v1 artifact is retained.
  // 73 -> 74: additive attention-v3; both historical attention artifacts remain.
  // 74 -> 75: additive attention-v4; all three historical attention artifacts remain.
  // 75 -> 79 (2026-11-11): the ComfyUI v0.45.0 runtime revisions of attention v1-v4; all four
  // v0.34.0-era attention artifacts remain for their recorded Runs and a v0.34.0 rollback.
  // 79 -> 80 (2026-11-13): the dev (guided) text-to-video adapter fork, where an adapter trained on dev is judged.
  // 80 -> 81 (2026-11-20, #181 Phase 9): the shot lane with a trained adapter, ltx25-i2v-two-stage plus node 2201. One
  // api/fork/sovereign/execution/repository-pinned row: it pins its parent's manifest, and a Run's adapter is composed.
  // 81 -> 82 the same day: that lane's CRF-12 master-encode revision, one more row of exactly the same kind.
  // 82 -> 83 the same day: ltx25-lab-retake, the R&D Lab's Retake built from installed nodes. One
  // api/fork/sovereign/execution/repository-pinned row; its manifest names the four files every distilled Lab package
  // loads, so no model dependency is added.
  // 83 -> 84 the same day: ltx25-lab-extend, the R&D Lab's Extend built from installed nodes. One
  // api/fork/sovereign/execution/repository-pinned row; its manifest names the same four files, so no model dependency
  // is added.
  // 84 -> 86 (2026-11-23, lip-sync U4/U5): two R&D Lab forks of the audio-to-video lane, ltx25-lab-a2v-modality
  // (Lightricks' stage-1 cross-modal guidance) and ltx25-lab-a2v-adapter (one registered adapter). Two
  // api/fork/sovereign/execution/repository-pinned rows; each pins ltx25-a2v's manifest, and an adapter is composed per
  // Run, so no model dependency is added.
  // 86 -> 87 (2026-12-06): ltx25-extend, a shot's longer take; the Lab Extend graph with its default prefix changed.
  // One api/fork/sovereign/execution/repository-pinned row; it pins the Lab manifest, so no model dependency is added.
  // 87 -> 88 (2026-12-08): ltx25-retake, a stretch of a shot's take retaken; the Lab Retake graph with its default prefix
  // changed. One api/fork/sovereign/execution/repository-pinned row; it pins the Lab manifest, so no model dependency is added.
  // 88 -> 91 (2026-12-09, native multi-shot phase 1): ltx25-lab-i2v-multishot-2/3/4, the bridge with 2-4 stills written
  // in place at artist-given frames. Three api/fork/sovereign/execution/repository-pinned rows; each pins the bridge's
  // manifest (no new model file), so no model dependency is added.
  assert.equal(WORKFLOW_CATALOG_MANIFEST.length, 91);
  assert.equal(catalog.artifacts.length, 91);
  assert.equal(catalog.issues.length, 0);
  assert.deepEqual(catalog.summary.byFormat, {
    api: 91,
    ui: 0,
    wrapper: 0,
    invalid: 0,
  });
  assert.deepEqual(catalog.summary.byProvenanceClass, {
    canonical: 2,
    fork: 89,
    reference: 0,
  });
  assert.deepEqual(catalog.summary.byOperationalStatus, {
    sovereign: 89,
    // One, not two: ltx25-i2v-speed was registered `unverified` on 2026-09-21 and
    // promoted the same day. `unverified` makes a package UNROUTABLE, so the
    // qualification render meant to judge it could never have been pinned to a
    // shot — the status was gating craft on an axis that only carries wiring.
    // The human verdict lives in the Run's receipt, as it does for every lane.
    unverified: 1,
    quarantined: 0,
    retired: 1,
  });
  assert.deepEqual(catalog.summary.byArtifactRole, {
    execution: 91,
    "visual-editor": 0,
    "training-wrapper": 0,
    "supporting-evidence": 0,
  });
  assert.ok(catalog.artifacts.every((artifact) => artifact.revisionVerified));
  assert.ok(
    catalog.artifacts.every(
      (artifact) => artifact.revisionId === `${artifact.id}@sha256:${artifact.rawSha256}`,
    ),
  );
  assert.equal(
    catalog.artifacts.filter(
      (artifact) => artifact.sourceProvenance.verification === "repository-pinned",
    ).length,
    /* 33 -> 34: the speed lane is a repository-pinned fork like every other.
     * 34 -> 35: so is the audio lane. 35 -> 48: so are the thirteen CRF-12 revisions.
     * 48 -> 52: so are the klein-base card graphs. 52 -> 56: so are the Lab's LTX forks.
     * 56 -> 57: so is the Lab upscaler. 57 -> 59: so is the Lab's dev (guided) pair.
     * 59 -> 62: so are the Prism's three. 62 -> 63: so is the a2v lane's break-test.
     * 63 -> 67: so are the four adapter-capable Lab forks.
     * 67 -> 71: so are the four text-only Prism forks.
     * 71 -> 72: so is the separate attention research adapter fork.
     * 75 -> 79: so are attention v1-v4's ComfyUI v0.45.0 runtime revisions.
     * 79 -> 80: so is the dev (guided) text-to-video adapter fork.
     * 80 -> 81: so is the shot lane's trained-adapter fork. 81 -> 82: so is its CRF-12 revision.
     * 82 -> 83: so is the Lab's retake. 83 -> 84: so is the Lab's extend.
     * 84 -> 86: so are the Lab's two a2v forks (modality guidance, adapter).
     * 86 -> 87: so is a shot's longer take (the Lab extend graph, its default prefix changed).
     * 87 -> 88: so is a shot's retake (the Lab retake graph, its default prefix changed).
     * 88 -> 91: so are the Lab's three native multi-shot forks of the bridge (2, 3 and 4 stills). */
    91,
  );
  assert.equal(
    catalog.artifacts.filter(
      (artifact) => artifact.sourceProvenance.verification === "upstream-exact",
    ).length,
    0,
  );
  assert.equal(
    catalog.artifacts.filter(
      (artifact) => artifact.sourceProvenance.verification === "local-only",
    ).length,
    0,
  );
  assert.ok(
    catalog.artifacts
      .filter((artifact) => artifact.sourceProvenance.verification === "upstream-exact")
      .every(
        (artifact) =>
          artifact.sourceProvenance.upstreamRevision ===
          LTX_OFFICIAL_WORKFLOW_UPSTREAM_REVISION,
      ),
  );
});

/*
 * THIRD-PARTY LINEAGE IS NAMED, NOT CLAIMED (2026-11-23). z-image-turbo is an API export of ComfyOrg's MIT
 * image_z_image_turbo.json and ltx25-i2v a conversion of Lightricks' LTX-2.5_T2V_I2V_Single_Stage_Distilled.json,
 * yet both carried the "ZeroBandwidth repository artifact" label that the workflow browser shows and every new LTX
 * receipt freezes. This holds the corrected provenance as values -- where each came from, with no revision invented
 * where none was recorded -- and holds that correcting it moved nothing else: the bytes, the revision identity and
 * the provenance class are the frozen ones (tests/rtx5090-lane-frozen.test.mjs pins both files' sha256 as well).
 */
test("the two graphs taken from upstream workflows name their upstream file, and nothing else about them moved", async () => {
  const catalog = await getWorkflowCatalog();
  const expected = {
    "z-image-turbo": {
      upstreamUrl: "https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_z_image_turbo.json",
      rawSha256: "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4",
      provenanceClass: "canonical",
    },
    "ltx25-i2v": {
      upstreamUrl: "https://github.com/Lightricks/ComfyUI-LTXVideo/blob/master/example_workflows/2.5/LTX-2.5_T2V_I2V_Single_Stage_Distilled.json",
      rawSha256: "f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37",
      provenanceClass: "fork",
    },
  };
  for (const [id, want] of Object.entries(expected)) {
    const artifact = catalog.artifacts.find((candidate) => candidate.id === id);
    assert.ok(artifact, id);
    assert.equal(artifact.sourceProvenance.upstreamUrl, want.upstreamUrl, id);
    assert.equal(artifact.sourceProvenance.upstreamRevision, null, `${id}: no revision was recorded, so none is claimed`);
    assert.equal(artifact.sourceProvenance.verification, "repository-pinned", id);
    assert.notEqual(artifact.sourceProvenance.label, "ZeroBandwidth repository artifact", id);
    assert.equal(artifact.rawSha256, want.rawSha256, `${id}: the label moved, the bytes did not`);
    assert.equal(artifact.revisionId, `${id}@sha256:${want.rawSha256}`, id);
    assert.equal(artifact.provenanceClass, want.provenanceClass, id);
    assert.equal(artifact.operationalStatus, "sovereign", id);
  }
  /* The repository-built Qwen graph keeps the repository label; it has no upstream to name. */
  const repositoryBuilt = catalog.artifacts.filter((artifact) => artifact.sourceProvenance.label === "ZeroBandwidth repository artifact");
  assert.deepEqual(repositoryBuilt.map((artifact) => artifact.id), ["qwen-image-edit"]);
});

test("official-full Qwen API Fork is exact, declared, and execution-sovereign", async () => {
  const source = await readWorkflowCatalogSource(
    "qwen-image-edit-2511-official-full",
  );

  assert.equal(source.rawSha256, "14aafed3e72330601e904423bba13afaa2201d91a6a80767172b5cb65897a55a");
  assert.equal(source.format, "api");
  assert.equal(source.nodeCount, 15);
  assert.equal(source.manifest.provenanceClass, "fork");
  // This status qualifies exact graph/model/guard execution only. Character
  // Side output quality remains a candidate Experiment pending Human Verdict.
  assert.equal(source.manifest.operationalStatus, "sovereign");
  assert.equal(source.manifest.publicationTarget, null);
  assert.match(
    source.manifest.sourceProvenance.label,
    /no Visual\/API equivalence claim/i,
  );
  assert.deepEqual(
    source.manifest.declaredSlots.map((slot) => slot.id),
    ["referenceImage", "prompt", "seed", "outputPrefix"],
  );
  assert.deepEqual(
    source.manifest.declaredArtifacts.map((artifact) => artifact.id),
    ["source-image", "generated-image"],
  );
  assert.equal(
    source.modelManifest?.manifestSha256,
    QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
  assert.notStrictEqual(source.modelManifest, source.manifest.modelManifest);
  assert.deepEqual(
    source.modelManifest?.artifacts.map((artifact) => ({
      role: artifact.role,
      locator: artifact.locator,
      uses: artifact.uses,
    })),
    [
      {
        role: "diffusion-model",
        locator: "diffusion_models/qwen_image_edit_2511_fp8mixed.safetensors",
        uses: [{ nodeId: "3", classType: "UNETLoader", input: "unet_name" }],
      },
      {
        role: "text-encoder",
        locator: "text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
        uses: [{ nodeId: "4", classType: "CLIPLoader", input: "clip_name" }],
      },
      {
        role: "vae",
        locator: "vae/qwen_image_vae.safetensors",
        uses: [{ nodeId: "5", classType: "VAELoader", input: "vae_name" }],
      },
    ],
  );

  const { compileWorkflowPackage } = await import(
    "@/lib/comfy/workflow-package-server"
  );
  const compilation = await compileWorkflowPackage({
    artifactId: source.manifest.id,
    expectedRevisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
    bindings: [
      { slotId: "referenceImage", value: "source.png" },
      { slotId: "prompt", value: "Show the same person in profile." },
      { slotId: "seed", value: 424242 },
      { slotId: "outputPrefix", value: "character-library/test" },
    ],
  });
  assert.equal(compilation.artifactId, source.manifest.id);
  assert.equal(
    compilation.revisionId,
    `${source.manifest.id}@sha256:${source.rawSha256}`,
  );
  assert.equal(
    compilation.modelManifest?.manifestSha256,
    QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
});

test("two-reference Qwen Fork binds identity and wardrobe as separate exact inputs", async () => {
  const source = await readWorkflowCatalogSource(
    "qwen-image-edit-2511-official-full-two-reference",
  );
  assert.equal(
    source.rawSha256,
    "badce7e8a099156878bddf192fbdbbc5a8913dead8ca58671346066ae897aad1",
  );
  assert.equal(source.structuralSha256,
    "59c4875754e3738a56b72f6a2ebb647a5a50a2a94be68b5dd20a993568b6bfcc");
  assert.equal(source.manifest.operationalStatus, "sovereign");
  assert.deepEqual(
    source.manifest.declaredSlots.map((slot) => slot.id),
    ["referenceImage", "wardrobeImage", "prompt", "seed", "outputPrefix"],
  );
  assert.deepEqual(
    source.manifest.declaredArtifacts.map((artifact) => artifact.id),
    ["source-image", "wardrobe-image", "generated-image"],
  );

  const { compileWorkflowPackage } = await import(
    "@/lib/comfy/workflow-package-server"
  );
  const compilation = await compileWorkflowPackage({
    artifactId: source.manifest.id,
    expectedRevisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
    bindings: [
      { slotId: "referenceImage", value: "identity.png" },
      { slotId: "wardrobeImage", value: "wardrobe.png" },
      { slotId: "prompt", value: "Use Image 1 for identity and Image 2 for wardrobe." },
      { slotId: "seed", value: 424242 },
      { slotId: "outputPrefix", value: "character-library/test-two-reference" },
    ],
  });
  assert.equal(compilation.workflow["1"].inputs.image, "identity.png");
  assert.equal(compilation.workflow["16"].inputs.image, "wardrobe.png");
  assert.equal(compilation.workflow["8"].inputs.image1[0], "2");
  assert.equal(compilation.workflow["8"].inputs.image2[0], "17");
});

test("three-reference Qwen Fork binds identity, rear view, and wardrobe as separate exact inputs", async () => {
  const source = await readWorkflowCatalogSource(
    QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
  );
  assert.equal(source.rawSha256, QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256);
  assert.equal(
    source.structuralSha256,
    QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256,
  );
  assert.equal(source.manifest.operationalStatus, "sovereign");
  assert.deepEqual(
    source.manifest.declaredSlots.map((slot) => slot.id),
    [
      "referenceImage",
      "rearViewImage",
      "wardrobeImage",
      "prompt",
      "seed",
      "outputPrefix",
    ],
  );
  assert.deepEqual(
    source.manifest.declaredArtifacts.map((artifact) => artifact.id),
    ["source-image", "rear-view-image", "wardrobe-image", "generated-image"],
  );

  const { compileWorkflowPackage } = await import(
    "@/lib/comfy/workflow-package-server"
  );
  const compilation = await compileWorkflowPackage({
    artifactId: source.manifest.id,
    expectedRevisionId: `${source.manifest.id}@sha256:${source.rawSha256}`,
    bindings: [
      { slotId: "referenceImage", value: "identity.png" },
      { slotId: "rearViewImage", value: "rear.png" },
      { slotId: "wardrobeImage", value: "wardrobe.png" },
      {
        slotId: "prompt",
        value: "Use Image 1 for identity, Image 2 for rear view, and Image 3 for wardrobe.",
      },
      { slotId: "seed", value: 424242 },
      { slotId: "outputPrefix", value: "character-library/test-three-reference" },
    ],
  });
  assert.equal(compilation.workflow["1"].inputs.image, "identity.png");
  assert.equal(compilation.workflow["16"].inputs.image, "rear.png");
  assert.equal(compilation.workflow["18"].inputs.image, "wardrobe.png");
  assert.equal(compilation.workflow["8"].inputs.image1[0], "2");
  assert.equal(compilation.workflow["8"].inputs.image2[0], "17");
  assert.equal(compilation.workflow["8"].inputs.image3[0], "19");
});

test("catalog quarantines a graph whose exact model use drifts from its manifest", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-model-manifest-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const raw =
    '{"model":{"class_type":"UNETLoader","inputs":{"unet_name":"other.safetensors"}}}\n';
  await writeFile(path.join(root, "known.json"), raw);
  const content = {
    version: 1,
    artifacts: [{
      role: "diffusion-model",
      locator: "diffusion_models/expected.safetensors",
      byteLength: 4,
      sha256: "0".repeat(64),
      uses: [{ nodeId: "model", classType: "UNETLoader", input: "unet_name" }],
    }],
  };
  const entry = {
    ...manifestEntry("known", "known.json", sha256Hex(raw)),
    operationalStatus: "sovereign",
    modelManifest: { ...content, manifestSha256: stableJsonSha256(content) },
  };

  const catalog = await scanWorkflowCatalog({ templatesRoot: root, manifest: [entry] });
  assert.equal(catalog.artifacts[0].revisionVerified, false);
  assert.equal(catalog.artifacts[0].operationalStatus, "quarantined");
  assert.ok(catalog.issues.some((issue) => issue.code === "model-manifest-invalid"));
  await assert.rejects(
    () => readWorkflowCatalogSource("known", { templatesRoot: root, manifest: [entry] }),
    (error) =>
      error instanceof WorkflowCatalogReadError
      && error.code === "model-manifest-invalid",
  );
});


test("exact source reads preserve raw bytes and report a separate structural hash", async () => {
  /*
   * This read `official-ltx-23-t2v-i2v-two-stage-distilled`, an upstream 2.3
   * Visual document deleted with the rest of `example_workflows/`. The property
   * it proves is not about that file: an exact source read must hand back the
   * bytes on disk untouched, and must report the structural hash SEPARATELY —
   * because a Visual/API reformat changes the raw hash while leaving the graph
   * identical, and a receipt that conflated the two would call a re-serialised
   * file a different workflow. Re-pointed at the live sovereign package.
   */
  const source = await readWorkflowCatalogSource("ltx25-i2v");
  const expected = await readFile(
    new URL("../templates/ltx25-i2v.json", import.meta.url),
  );

  assert.deepEqual(Buffer.from(source.rawBytes), expected);
  assert.equal(source.rawText, expected.toString("utf8"));
  assert.equal(source.rawSha256, sha256Hex(expected));
  assert.equal(source.structuralSha256, stableJsonSha256(JSON.parse(source.rawText)));
  assert.notEqual(source.rawSha256, source.structuralSha256);
  assert.equal(source.format, "api");
  assert.ok(source.nodeCount > 0);
});

test("no wrapper artifact remains in the catalog", async () => {
  /*
   * This read `z-image-lora-train`, the one `wrapper`-format artifact: a
   * quarantined LoRA training graph, separately typed so it could never be
   * mistaken for an execution package. The whole training stack was deleted on
   * 2026-08-18 — fenced by TRAINING_MUTATION_ENABLED, unreachable from the nav,
   * six empty tables — and the template went with it.
   *
   * The separation it proved still matters, so it is asserted at the type level
   * rather than through an artifact that no longer exists: nothing in the catalog
   * claims the wrapper format, and no artifact takes the training role.
   */
  const catalog = await getWorkflowCatalog();
  assert.equal(catalog.summary.byFormat.wrapper, 0);
  assert.equal(catalog.summary.byArtifactRole["training-wrapper"], 0);
  assert.equal(catalog.summary.byOperationalStatus.quarantined, 0);
});

test("recursive scanner exposes unregistered JSON and ignores every .versions directory", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const knownRaw = '{"node":{"class_type":"Known","inputs":{}}}\n';
  await writeFile(path.join(root, "known.json"), knownRaw);
  await mkdir(path.join(root, "nested", ".versions"), { recursive: true });
  await writeFile(
    path.join(root, "nested", "extra.json"),
    '{"node":{"class_type":"Extra","inputs":{}}}\n',
  );
  await writeFile(path.join(root, "nested", ".versions", "hidden.json"), "{}\n");

  const manifest = [manifestEntry("known", "known.json", sha256Hex(knownRaw))];
  const catalog = await scanWorkflowCatalog({ templatesRoot: root, manifest });

  assert.deepEqual(
    catalog.artifacts.map((artifact) => artifact.relativePath),
    ["known.json", "nested/extra.json"],
  );
  const extra = catalog.artifacts.find((artifact) => artifact.relativePath === "nested/extra.json");
  assert.ok(extra);
  assert.equal(extra.registered, false);
  assert.equal(extra.provenanceClass, "reference");
  assert.equal(extra.operationalStatus, "quarantined");
  assert.equal(extra.artifactRole, "supporting-evidence");
  assert.equal(extra.format, "api");
  assert.deepEqual(catalog.issues.map((entry) => entry.code), ["unregistered-artifact"]);
});

test("scanner surfaces registered paths that have disappeared", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-missing-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = [manifestEntry("missing", "missing.json", "0".repeat(64))];

  const catalog = await scanWorkflowCatalog({ templatesRoot: root, manifest });

  assert.equal(catalog.artifacts.length, 1);
  assert.equal(catalog.artifacts[0].revisionVerified, false);
  assert.equal(catalog.artifacts[0].format, "invalid");
  assert.deepEqual(catalog.issues.map((entry) => entry.code), ["missing-registered-artifact"]);
});

test("invalid JSON keeps its raw evidence while remaining non-executable", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-invalid-json-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const raw = "{ definitely-not-json\n";
  await writeFile(path.join(root, "broken.json"), raw);

  const catalog = await scanWorkflowCatalog({ templatesRoot: root, manifest: [] });
  assert.equal(catalog.artifacts.length, 1);
  const artifact = catalog.artifacts[0];
  assert.equal(artifact.format, "invalid");
  assert.equal(artifact.rawSha256, sha256Hex(raw));
  assert.equal(artifact.byteLength, Buffer.byteLength(raw));
  assert.ok(artifact.updatedAt);
  assert.equal(artifact.structuralSha256, null);
  assert.equal(artifact.revisionId, `${artifact.id}@sha256:${artifact.rawSha256}`);
  assert.deepEqual(
    catalog.issues.map((entry) => entry.code).sort(),
    ["invalid-json", "unregistered-artifact"],
  );
});

test("a broken Declared Slot contract invalidates the pinned revision", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-slot-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const raw = '{"node":{"class_type":"Known","inputs":{"seed":7}}}\n';
  await writeFile(path.join(root, "known.json"), raw);
  const entry = {
    ...manifestEntry("known", "known.json", sha256Hex(raw)),
    operationalStatus: "sovereign",
    declaredSlots: [
      {
        id: "seed",
        label: "Seed",
        path: ["node", "inputs", "missing"],
        valueKind: "integer",
        description: "A deliberately broken test slot.",
      },
    ],
  };

  const catalog = await scanWorkflowCatalog({ templatesRoot: root, manifest: [entry] });
  assert.equal(catalog.artifacts[0].revisionVerified, false);
  assert.equal(catalog.artifacts[0].operationalStatus, "quarantined");
  assert.equal(catalog.summary.byOperationalStatus.sovereign, 0);
  assert.ok(catalog.issues.some((issue) => issue.code === "declared-slot-invalid"));
  await assert.rejects(
    () => readWorkflowCatalogSource("known", { templatesRoot: root, manifest: [entry] }),
    (error) =>
      error instanceof WorkflowCatalogReadError && error.code === "declared-slot-invalid",
  );
});

test("a package cannot declare the same artifact role twice", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-artifacts-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const raw = '{"node":{"class_type":"Known","inputs":{}}}\n';
  await writeFile(path.join(root, "known.json"), raw);
  const role = {
    id: "source-image",
    direction: "input",
    mediaKind: "image",
    cardinality: "one",
    description: "Source image consumed by the package.",
  };
  const entry = {
    ...manifestEntry("known", "known.json", sha256Hex(raw)),
    declaredArtifacts: [role, { ...role }],
  };

  await assert.rejects(
    () => readWorkflowCatalogSource("known", { templatesRoot: root, manifest: [entry] }),
    (error) =>
      error instanceof WorkflowCatalogReadError && error.code === "invalid-manifest-entry",
  );
});

test("every current input artifact maps one-to-one to an exact text Declared Slot", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-input-slots-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const raw =
    '{"node":{"class_type":"Known","inputs":{"source":"template.png","seed":7}}}\n';
  await writeFile(path.join(root, "known.json"), raw);
  const slots = [
    {
      id: "referenceImage",
      label: "Source image",
      path: ["node", "inputs", "source"],
      valueKind: "text",
      description: "Exact ComfyUI input selector.",
    },
    {
      id: "seed",
      label: "Seed",
      path: ["node", "inputs", "seed"],
      valueKind: "integer",
      description: "Exact seed.",
    },
  ];
  const input = {
    id: "source-image",
    direction: "input",
    mediaKind: "image",
    cardinality: "one",
    slotId: "referenceImage",
    description: "Source image consumed by the package.",
  };
  const output = {
    id: "generated-image",
    direction: "output",
    mediaKind: "image",
    cardinality: "one",
    description: "Generated image emitted by the package.",
  };
  const base = {
    ...manifestEntry("known", "known.json", sha256Hex(raw)),
    declaredSlots: slots,
  };

  const valid = await readWorkflowCatalogSource("known", {
    templatesRoot: root,
    manifest: [{ ...base, declaredArtifacts: [input, output] }],
  });
  assert.equal(valid.declaredArtifacts[0].slotId, "referenceImage");

  const cases = [
    { name: "missing input slot", artifacts: [{ ...input, slotId: undefined }, output] },
    { name: "unknown input slot", artifacts: [{ ...input, slotId: "missing" }, output] },
    { name: "non-text input slot", artifacts: [{ ...input, slotId: "seed" }, output] },
    { name: "unsupported many input", artifacts: [{ ...input, cardinality: "many" }, output] },
    {
      name: "duplicate input slot mapping",
      artifacts: [input, { ...input, id: "mask-image" }, output],
    },
    { name: "output carrying input slot", artifacts: [input, { ...output, slotId: "referenceImage" }] },
  ];
  for (const candidate of cases) {
    await t.test(candidate.name, async () => {
      await assert.rejects(
        () => readWorkflowCatalogSource("known", {
          templatesRoot: root,
          manifest: [{ ...base, declaredArtifacts: candidate.artifacts }],
        }),
        (error) =>
          error instanceof WorkflowCatalogReadError
          && error.code === "invalid-manifest-entry",
      );
    });
  }
});

test("declared artifact roles require complete typed metadata", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-artifact-fields-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const raw = '{"node":{"class_type":"Known","inputs":{}}}\n';
  await writeFile(path.join(root, "known.json"), raw);
  const valid = {
    id: "source-image",
    direction: "input",
    mediaKind: "image",
    cardinality: "one",
    description: "Source image consumed by the package.",
  };
  const cases = [
    { name: "empty id", role: { ...valid, id: " " } },
    { name: "non-machine id", role: { ...valid, id: "Source Image" } },
    { name: "invalid direction", role: { ...valid, direction: "sideways" } },
    { name: "empty media kind", role: { ...valid, mediaKind: " " } },
    { name: "invalid cardinality", role: { ...valid, cardinality: "optional" } },
    { name: "empty description", role: { ...valid, description: " " } },
    { name: "non-object", role: null },
  ];

  for (const candidate of cases) {
    await t.test(candidate.name, async () => {
      const entry = {
        ...manifestEntry("known", "known.json", sha256Hex(raw)),
        declaredArtifacts: [candidate.role],
      };
      await assert.rejects(
        () => readWorkflowCatalogSource("known", { templatesRoot: root, manifest: [entry] }),
        (error) =>
          error instanceof WorkflowCatalogReadError &&
          error.code === "invalid-manifest-entry",
      );
    });
  }
});

test("exact source reader rejects traversal and symlink escape", async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-containment-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "templates");
  await mkdir(root);
  const outsidePath = path.join(parent, "outside.json");
  const outsideRaw = '{"node":{"class_type":"Outside","inputs":{}}}\n';
  await writeFile(outsidePath, outsideRaw);
  await symlink(outsidePath, path.join(root, "escape.json"));

  const unsafe = manifestEntry("unsafe", "../outside.json", sha256Hex(outsideRaw));
  await assert.rejects(
    () => readWorkflowCatalogSource("unsafe", { templatesRoot: root, manifest: [unsafe] }),
    (error) => error instanceof WorkflowCatalogReadError && error.code === "invalid-manifest-entry",
  );

  const escaped = manifestEntry("escaped", "escape.json", sha256Hex(outsideRaw));
  await assert.rejects(
    () => readWorkflowCatalogSource("escaped", { templatesRoot: root, manifest: [escaped] }),
    (error) => error instanceof WorkflowCatalogReadError && error.code === "path-escape",
  );
});

test("two Visual revisions cannot claim the same ComfyUI publication target", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-catalog-publication-target-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const rawA = '{"last_node_id":1,"last_link_id":0,"nodes":[{"id":1}],"links":[]}\n';
  const rawB = '{"last_node_id":2,"last_link_id":0,"nodes":[{"id":2}],"links":[]}\n';
  await writeFile(path.join(root, "a.json"), rawA);
  await writeFile(path.join(root, "b.json"), rawB);
  const publicationTarget = "ZeroBandwidth Baselines/Test/shared.json";
  const visualEntry = (id, relativePath, raw) => ({
    ...manifestEntry(id, relativePath, sha256Hex(raw)),
    provenanceClass: "reference",
    format: "ui",
    artifactRole: "visual-editor",
    publicationTarget,
  });

  const catalog = await scanWorkflowCatalog({
    templatesRoot: root,
    manifest: [visualEntry("a", "a.json", rawA), visualEntry("b", "b.json", rawB)],
  });

  assert.ok(
    catalog.issues.some((issue) => issue.code === "duplicate-manifest-publication-target"),
  );
  assert.equal(catalog.artifacts.find((artifact) => artifact.id === "a")?.registered, true);
  assert.equal(
    catalog.artifacts.find((artifact) => artifact.relativePath === "b.json")?.registered,
    false,
  );
});

function manifestEntry(id, relativePath, expectedRawSha256) {
  return {
    id,
    displayName: id,
    relativePath,
    expectedRawSha256,
    provenanceClass: "canonical",
    format: "api",
    operationalStatus: "unverified",
    artifactRole: "execution",
    declaredSlots: [],
    declaredArtifacts: [],
    sourceProvenance: {
      label: "Test repository artifact",
      verification: "repository-pinned",
      upstreamUrl: null,
      upstreamRevision: null,
    },
    publicationTarget: null,
  };
}
