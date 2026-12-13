import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  LTX25_I2V_DECLARED_ARTIFACTS,
  LTX25_I2V_DECLARED_SLOTS,
  LTX25_I2V_MODEL_MANIFEST,
  LTX25_I2V_SLOT_PATHS,
  LTX25_I2V_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-package";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import {
  getWorkflowCatalog,
  readWorkflowCatalogSource,
} from "@/lib/comfy/workflow-catalog";
import { assertWorkflowModelManifestMatchesGraph } from "@/lib/comfy/workflow-model-dependencies";

test("LTX I2V remains sovereign and pinned beside the promoted execution lanes", async () => {
  const catalog = await getWorkflowCatalog();
  const sovereign = catalog.artifacts.filter(
    (artifact) => artifact.operationalStatus === "sovereign",
  );
  const ltx = sovereign.find((artifact) => artifact.id === "ltx25-i2v");

  assert.deepEqual(
    sovereign.map((artifact) => artifact.id).sort(),
    [
      // Sovereign asserts the package is byte-exact, slot-declared and
      // manifest-matched — all mechanically verified. It is NOT a quality claim:
      // ltx25-i2v still has no control Run, receipt or Human Review, so its takes
      // are Bounded Candidates; there is one lane now.
      // The DGX Spark sketch comparison arms (#165, 2026-09-14): sovereign in the same mechanical sense, Spark-only by host scope.
      // The first-and-last-frame BRIDGE (#172, 2026-09-21): sovereign in the same
      // mechanical sense and Spark-only by host scope, selectable by nothing until
      // the 5090 measurement #172 requires exists.
      "flux2-klein-4b",
      "flux2-klein-4b-edit",
      "flux2-klein-4b-edit-three-reference",
      "flux2-klein-4b-edit-two-reference",
      "flux2-klein-base-4b",
      // The klein-base CARD graphs (2026-09-26): the pinned base graphs at the
      // model card's 50 steps and CFG 4, with lanczos reference resampling.
      // Sovereign in the same mechanical sense, Spark-only by host scope, and
      // selected only by the flux2-klein-base-card still engine.
      "flux2-klein-base-4b-card",
      "flux2-klein-base-4b-card-edit",
      "flux2-klein-base-4b-card-edit-three-reference",
      "flux2-klein-base-4b-card-edit-two-reference",
      "flux2-klein-base-4b-edit",
      "flux2-klein-base-4b-edit-three-reference",
      "flux2-klein-base-4b-edit-two-reference",
      "ltx25-a2v",
      // The DGX Spark's CRF-12 master-encode revisions (2026-09-26): each lane's
      // graph with only SaveVideo's codec changed. Sovereign in the same
      // mechanical sense as its parent, Spark-only by host scope.
      "ltx25-a2v-crf12",
      // A shot's longer take (2026-12-06): the Lab Extend graph with only its
      // default prefix changed; Spark-only by host scope.
      "ltx25-extend",
      "ltx25-i2v",
      "ltx25-i2v-bridge",
      "ltx25-i2v-bridge-crf12",
      // The Creative Lab Cinemagraph LoRA on ltx25-i2v (2026-09-14, Spark only).
      "ltx25-i2v-cinemagraph",
      "ltx25-i2v-cinemagraph-crf12",
      // The Slow Motion Control LoRA on ltx25-i2v-two-stage (2026-09-21, Spark
      // only). Sovereign in the same mechanical sense as every entry here: the
      // bytes are pinned, the slots resolve, the LoRA is manifest-matched. It has
      // rendered NOTHING yet, and no row in this list has ever asserted otherwise.
      "ltx25-i2v-speed",
      "ltx25-i2v-speed-crf12",
      // The same producer contract as ltx25-i2v, restructured into the vendor's
      // own two-stage topology: half-resolution sampling, a latent 2x spatial
      // upscale, then a short refinement pass. Registered BESIDE the sovereign
      // lane rather than replacing its bytes, because a template edit moves the
      // package SHA that stored receipts are re-read against.
      "ltx25-i2v-two-stage",
      // The shot lane with one trained adapter on both guiders (2026-11-20, #181 Phase 9, Spark only): sovereign in the
      // same mechanical sense; its adapter's row is composed onto its manifest per Run, and no clip has rendered.
      "ltx25-i2v-two-stage-adapter",
      // Its CRF-12 master-encode revision, what the opted-in Spark executes for an adapter shot.
      "ltx25-i2v-two-stage-adapter-crf12",
      "ltx25-i2v-two-stage-bf16",
      "ltx25-i2v-two-stage-crf12",
      // The two-stage graph plus the vendor's latent TEMPORAL upsampler before
      // the decode (#75, 2026-09-02): registered to be measured, not offered.
      "ltx25-i2v-two-stage-temporal",
      "ltx25-i2v-two-stage-temporal-crf12",
      // The LTX 2.5 Creative Lab clip effects (2026-09-14): the official V2V IC-LoRA graph, one per adapter, Spark-only by host scope.
      "ltx25-ic-lora-clean-plate",
      "ltx25-ic-lora-clean-plate-crf12",
      "ltx25-ic-lora-colorization",
      "ltx25-ic-lora-colorization-crf12",
      "ltx25-ic-lora-day-to-night",
      "ltx25-ic-lora-day-to-night-crf12",
      "ltx25-ic-lora-deblur",
      "ltx25-ic-lora-deblur-crf12",
      "ltx25-ic-lora-decompression",
      "ltx25-ic-lora-decompression-crf12",
      "ltx25-ic-lora-pixel-upscaler-x2",
      "ltx25-ic-lora-pixel-upscaler-x2-crf12",
      "ltx25-ic-lora-water-simulation",
      "ltx25-ic-lora-water-simulation-crf12",
      // The same 2.5 graph with Lightricks' 2.3 Ingredients IC-LoRA grafted in for
      // reference-sheet identity. Sovereign in the same mechanical sense and
      // nothing more — and here the caveat is sharper than usual, because the
      // adapter is cross-version. Lightricks says most 2.3 IC-LoRAs carry to 2.5
      // and asks that each be validated first, so this lane exists to make that
      // validation runnable through the orchestrator with a receipt.
      "ltx25-ingredients",
      // The R&D Lab's LTX family (2026-09-26): the two-stage graph forked once
      // with its quality levers as Declared Slots, plus the vendor's
      // text-to-video switch, INT8 and BF16 twins. Sovereign in the same
      // mechanical sense, Spark-only by host scope, and offered only by the
      // Lab's mode registry (never a shot lane). The dev (guided) pair
      // (2026-09-26) is the INT8 forks on the dev transformer with the
      // distilled LoRA, matching the vendor's dev two-stage graph; built,
      // unmeasured. (Sorted ahead of the image forks.) The two audio-to-video
      // forks (2026-11-23, lip-sync U4/U5): ltx25-a2v with one registered
      // adapter, and ltx25-a2v with Lightricks' stage-1 modality guidance;
      // built, unmeasured, Spark-only, offered by the Lab alone.
      "ltx25-lab-a2v-adapter",
      "ltx25-lab-a2v-modality",
      "ltx25-lab-dev-i2v-two-stage",
      "ltx25-lab-dev-t2v-two-stage",
      "ltx25-lab-dev-t2v-two-stage-adapter",
      // The R&D Lab's extend (2026-11-20): Lightricks' long-video carry from
      // installed nodes, new seconds after a clip's last frame. Sovereign in the
      // same mechanical sense, Spark-only by host scope, offered by the Lab's
      // extend mode alone.
      "ltx25-lab-extend",
      // Native multi-shot (2026-12-09, phase 1): the production bridge with 2-4 stills written in
      // place at artist-given frames on both stages. Sovereign in the same mechanical sense,
      // Spark-only by host scope, offered by the Lab's i2v multi-shot engine alone; unmeasured.
      "ltx25-lab-i2v-multishot-2",
      "ltx25-lab-i2v-multishot-3",
      "ltx25-lab-i2v-multishot-4",
      "ltx25-lab-i2v-two-stage",
      // The adapter-capable forks (2026-09-28, #181 Phase 3): each Lab fork with
      // one LoraLoaderModelOnly whose lora_name a Run binds to a registered
      // adapter, composed into that Run's manifest. Sovereign in the same
      // mechanical sense, Spark-only, offered by the Lab alone; nothing has
      // rendered through them yet.
      "ltx25-lab-i2v-two-stage-adapter",
      "ltx25-lab-i2v-two-stage-bf16",
      "ltx25-lab-i2v-two-stage-bf16-adapter",
      // The R&D Lab's x2 upscaler with 10-bit windows (2026-09-26): offered by
      // the Lab's mode registry alone, Spark-only by host scope, in no shot lane.
      // (Sorted between the LTX family's image and text forks.)
      "ltx25-lab-pixel-upscaler-x2",
      // The Counterfactual Prism (2026-09-27): the image fork and the a2v lane
      // with cockpit-taps' observers in place of their guiders, and the fork's
      // break-test twin, and the a2v lane's own break-test. Sovereign in the same mechanical sense, Spark-only,
      // offered by the Lab's mode registry alone. Whether a tapped take decodes
      // to its twin's pixels is the parity gate's to say, not this list's.
      "ltx25-lab-prism-a2v",
      "ltx25-lab-prism-a2v-breaktest",
      "ltx25-lab-prism-attention-t2v-adapter-v1",
      "ltx25-lab-prism-attention-t2v-adapter-v1-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v2",
      "ltx25-lab-prism-attention-t2v-adapter-v2-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v3",
      "ltx25-lab-prism-attention-t2v-adapter-v3-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v4",
      "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045",
      "ltx25-lab-prism-i2v-two-stage",
      "ltx25-lab-prism-i2v-two-stage-breaktest",
      "ltx25-lab-prism-t2v-two-stage",
      "ltx25-lab-prism-t2v-two-stage-adapter",
      "ltx25-lab-prism-t2v-two-stage-adapter-breaktest",
      "ltx25-lab-prism-t2v-two-stage-breaktest",
      // The R&D Lab's retake (2026-11-20): Lightricks' RetakePipeline from installed
      // nodes, one stretch of a clip regenerated. Sovereign in the same mechanical
      // sense, Spark-only by host scope, offered by the Lab's retake mode alone.
      "ltx25-lab-retake",
      "ltx25-lab-t2v-two-stage",
      "ltx25-lab-t2v-two-stage-adapter",
      "ltx25-lab-t2v-two-stage-bf16",
      "ltx25-lab-t2v-two-stage-bf16-adapter",
      // Multi-subject reference identity, carried through the whole take (2026-08-27).
      "ltx25-msr-i2v",
      "ltx25-msr-two-stage",
      // A stretch of a shot's take retaken (2026-12-08): the Lab Retake graph with only its
      // default prefix changed, bound pictures only; Spark-only by host scope.
      "ltx25-retake",
      "qwen-image-edit-2511-official-full",
      "qwen-image-edit-2511-official-full-three-reference",
      "qwen-image-edit-2511-official-full-two-reference",
      "qwen-image-edit-2511-project-keyframe",
      // The two-CHARACTER conditioned project keyframe (#69). The one-reference
      // Recipe declares one character, so the only image-conditioned lane
      // refused a Shot with two cast members -- on a storyboard whose panels
      // show two people together, that is nearly every panel.
      "qwen-image-edit-2511-project-keyframe-two-reference",
      "z-image-base",
      "z-image-turbo",
    ],
  );
  assert.ok(ltx);
  assert.equal(ltx.format, "api");
  assert.equal(ltx.artifactRole, "execution");
  assert.equal(ltx.rawSha256, LTX25_I2V_SOURCE_SHA256);
  assert.equal(
    ltx.revisionId,
    `ltx25-i2v@sha256:${LTX25_I2V_SOURCE_SHA256}`,
  );

  const source = await readWorkflowCatalogSource("ltx25-i2v");
  assert.equal(source.manifest.expectedRawSha256, LTX25_I2V_SOURCE_SHA256);
  assert.equal(source.rawSha256, LTX25_I2V_SOURCE_SHA256);
});

test("the sovereign LTX revision declares every slot the package owns", () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((artifact) => artifact.id === "ltx25-i2v");
  assert.ok(entry);
  // This asserted "exactly the four reference-lane slots" — prompt, reference
  // image, seed and output prefix — because that is all the LTX 2.3 graph had.
  // The 2.5 package declares twelve, and the lane binds eleven of them; a
  // four-slot expectation here would re-assert the limit the 2.3 lane imposed.
  assert.deepEqual(
    entry.declaredSlots.map((slot) => slot.id),
    LTX25_I2V_DECLARED_SLOTS.map((slot) => slot.id),
    "the catalog entry must declare exactly what the package declares",
  );
  assert.deepEqual(entry.declaredSlots, [...LTX25_I2V_DECLARED_SLOTS]);
  assert.deepEqual(
    WORKFLOW_CATALOG_MANIFEST
      .filter(
        (artifact) =>
          artifact.operationalStatus === "sovereign"
          && artifact.declaredSlots.length > 0,
      )
      .map((artifact) => artifact.id),
    [
      "ltx25-i2v",
      "ltx25-ingredients",
      // Multi-subject reference identity, carried through the whole take (2026-08-27).
      "ltx25-msr-i2v",
      "ltx25-msr-two-stage",
      "ltx25-i2v-two-stage",
      "ltx25-i2v-two-stage-bf16",
      "ltx25-i2v-two-stage-temporal",
      // First-and-last-frame bridge (#172): declares the parent's slots with
      // keyframeStrength REBOUND onto the two-image node, plus endImage and
      // endFrameStrength.
      "ltx25-i2v-bridge",
      // Audio-to-video: declares the parent's slots, with durationSeconds
      // REDESCRIBED (it sets the song slice too) plus audioReference and
      // audioStartSeconds.
      "ltx25-a2v",
      "qwen-image-edit-2511-official-full",
      "qwen-image-edit-2511-official-full-two-reference",
      "qwen-image-edit-2511-official-full-three-reference",
      "qwen-image-edit-2511-project-keyframe",
      "qwen-image-edit-2511-project-keyframe-two-reference",
      "z-image-turbo",
      "flux2-klein-4b",
      "flux2-klein-base-4b",
      "flux2-klein-4b-edit",
      "flux2-klein-4b-edit-two-reference",
      "flux2-klein-base-4b-edit",
      "flux2-klein-base-4b-edit-two-reference",
      "flux2-klein-4b-edit-three-reference",
      "flux2-klein-base-4b-edit-three-reference",
      "flux2-klein-base-4b-card",
      "flux2-klein-base-4b-card-edit",
      "flux2-klein-base-4b-card-edit-two-reference",
      "flux2-klein-base-4b-card-edit-three-reference",
      "z-image-base",
      "ltx25-i2v-cinemagraph",
      "ltx25-i2v-speed",
      // The shot lane with one trained adapter (2026-11-20, #181 Phase 9): the parent's slots, then adapter and adapterStrength.
      "ltx25-i2v-two-stage-adapter",
      "ltx25-ic-lora-deblur",
      "ltx25-ic-lora-decompression",
      "ltx25-ic-lora-colorization",
      "ltx25-ic-lora-day-to-night",
      "ltx25-ic-lora-clean-plate",
      "ltx25-ic-lora-water-simulation",
      "ltx25-ic-lora-pixel-upscaler-x2",
      // The DGX Spark's CRF-12 master-encode revisions, in catalog order: they
      // declare their parents' slots and artifacts unchanged.
      "ltx25-i2v-two-stage-crf12",
      "ltx25-i2v-bridge-crf12",
      "ltx25-i2v-speed-crf12",
      "ltx25-a2v-crf12",
      "ltx25-i2v-cinemagraph-crf12",
      "ltx25-i2v-two-stage-temporal-crf12",
      "ltx25-i2v-two-stage-adapter-crf12",
      "ltx25-ic-lora-deblur-crf12",
      "ltx25-ic-lora-decompression-crf12",
      "ltx25-ic-lora-colorization-crf12",
      "ltx25-ic-lora-day-to-night-crf12",
      "ltx25-ic-lora-clean-plate-crf12",
      "ltx25-ic-lora-water-simulation-crf12",
      "ltx25-ic-lora-pixel-upscaler-x2-crf12",
      // The R&D Lab's LTX family, in catalog order: every production slot plus
      // the stage-2 and save levers (T2V declares only what bypass leaves live).
      "ltx25-lab-i2v-two-stage",
      "ltx25-lab-i2v-two-stage-bf16",
      "ltx25-lab-t2v-two-stage",
      "ltx25-lab-t2v-two-stage-bf16",
      // The Lab's dev (guided) pair: the forks' slots with a live negative, plus
      // steps, both stage-1 CFG scales, the LoRA strength and the STG scale.
      "ltx25-lab-dev-i2v-two-stage",
      "ltx25-lab-dev-t2v-two-stage",
      // The a2v lane's slots plus the stage-1 modality guidance scale (2026-11-23).
      "ltx25-lab-a2v-modality",
      // Native multi-shot (2026-12-09, phase 1): the bridge's slots and artifacts, the end picture
      // renamed shot 2's, plus each later shot's still, resize and start frame on both inserts.
      "ltx25-lab-i2v-multishot-2",
      "ltx25-lab-i2v-multishot-3",
      "ltx25-lab-i2v-multishot-4",
      // Text-only Prism lanes preserve the parent and selected adapter contracts.
      "ltx25-lab-prism-t2v-two-stage",
      "ltx25-lab-prism-t2v-two-stage-breaktest",
      "ltx25-lab-prism-t2v-two-stage-adapter",
      "ltx25-lab-prism-t2v-two-stage-adapter-breaktest",
      // The Prism's four: each parent's slots plus the five arm switches.
      "ltx25-lab-prism-i2v-two-stage",
      "ltx25-lab-prism-i2v-two-stage-breaktest",
      "ltx25-lab-prism-a2v",
      "ltx25-lab-prism-a2v-breaktest",
      // The adapter-capable forks (#181 Phase 3): each parent's slots plus the adapter's locator and strength.
      "ltx25-lab-i2v-two-stage-adapter",
      "ltx25-lab-i2v-two-stage-bf16-adapter",
      "ltx25-lab-t2v-two-stage-adapter",
      "ltx25-lab-t2v-two-stage-bf16-adapter",
      "ltx25-lab-dev-t2v-two-stage-adapter",
      // The a2v adapter fork (2026-11-23): the a2v lane's slots and artifacts plus the adapter's locator and strength.
      "ltx25-lab-a2v-adapter",
      "ltx25-lab-prism-attention-t2v-adapter-v1",
      "ltx25-lab-prism-attention-t2v-adapter-v2",
      "ltx25-lab-prism-attention-t2v-adapter-v3",
      "ltx25-lab-prism-attention-t2v-adapter-v4",
      // Their ComfyUI v0.45.0 runtime revisions (2026-11-11): the frozen graphs' slots and artifacts.
      "ltx25-lab-prism-attention-t2v-adapter-v1-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v2-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v3-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045",
      // The R&D Lab's x2 upscaler: the pixel upscaler's slots and artifacts, unchanged.
      "ltx25-lab-pixel-upscaler-x2",
      // The R&D Lab's retake: its own slots (the stretch, the mode, the sampler, the save) and artifacts.
      "ltx25-lab-retake",
      // The R&D Lab's extend: its own slots (the context, the seconds added, the sampler, the save) and artifacts.
      "ltx25-lab-extend",
      // A shot's longer take: the Lab extend's slots, only the output prefix described for shots.
      "ltx25-extend",
      // A shot's retake: the Lab retake's slots, only the output prefix described for shots.
      "ltx25-retake",
    ],
  );
});

test("the sovereign LTX revision binds every graph model use to exact artifact bytes", async () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find(
    (artifact) => artifact.id === "ltx25-i2v",
  );
  assert.ok(entry);
  assert.ok(entry.modelManifest);

  const source = await readWorkflowCatalogSource("ltx25-i2v");
  assert.deepEqual(
    assertWorkflowModelManifestMatchesGraph(entry.modelManifest, source.parsed),
    entry.modelManifest,
  );
  assert.deepEqual(
    entry.modelManifest.artifacts.map(
      ({ role, locator, byteLength, sha256, uses }) => ({
        role,
        locator,
        byteLength,
        sha256,
        uses,
      }),
    ),
    [...LTX25_I2V_MODEL_MANIFEST.artifacts].map((artifact) => ({
      role: artifact.role,
      locator: artifact.locator,
      byteLength: artifact.byteLength,
      sha256: artifact.sha256,
      uses: artifact.uses,
    })),
  );
});

test("the sovereign LTX package exposes immutable declared input and output artifacts", async () => {
  // Against the package's own declaration rather than a hand-copied table: the
  // catalog entry and the package must agree, and a second copy here just drifts.
  const expected = [...LTX25_I2V_DECLARED_ARTIFACTS];
  const manifestEntry = WORKFLOW_CATALOG_MANIFEST.find(
    (artifact) => artifact.id === "ltx25-i2v",
  );
  assert.ok(manifestEntry);
  assert.deepEqual(manifestEntry.declaredArtifacts, expected);
  assert.ok(Object.isFrozen(manifestEntry.declaredArtifacts));
  assert.ok(manifestEntry.declaredArtifacts.every(Object.isFrozen));
  assert.deepEqual(
    WORKFLOW_CATALOG_MANIFEST
      .filter(
        (artifact) =>
          artifact.operationalStatus === "sovereign"
          && artifact.declaredArtifacts.length > 0,
      )
      .map((artifact) => artifact.id),
    [
      "ltx25-i2v",
      "ltx25-ingredients",
      // Multi-subject reference identity, carried through the whole take (2026-08-27).
      "ltx25-msr-i2v",
      "ltx25-msr-two-stage",
      "ltx25-i2v-two-stage",
      "ltx25-i2v-two-stage-bf16",
      "ltx25-i2v-two-stage-temporal",
      // First-and-last-frame bridge (#172): declares the parent's slots with
      // keyframeStrength REBOUND onto the two-image node, plus endImage and
      // endFrameStrength.
      "ltx25-i2v-bridge",
      // Audio-to-video: declares the parent's slots, with durationSeconds
      // REDESCRIBED (it sets the song slice too) plus audioReference and
      // audioStartSeconds.
      "ltx25-a2v",
      "qwen-image-edit-2511-official-full",
      "qwen-image-edit-2511-official-full-two-reference",
      "qwen-image-edit-2511-official-full-three-reference",
      "qwen-image-edit-2511-project-keyframe",
      "qwen-image-edit-2511-project-keyframe-two-reference",
      "z-image-turbo",
      "flux2-klein-4b",
      "flux2-klein-base-4b",
      "flux2-klein-4b-edit",
      "flux2-klein-4b-edit-two-reference",
      "flux2-klein-base-4b-edit",
      "flux2-klein-base-4b-edit-two-reference",
      "flux2-klein-4b-edit-three-reference",
      "flux2-klein-base-4b-edit-three-reference",
      "flux2-klein-base-4b-card",
      "flux2-klein-base-4b-card-edit",
      "flux2-klein-base-4b-card-edit-two-reference",
      "flux2-klein-base-4b-card-edit-three-reference",
      "z-image-base",
      "ltx25-i2v-cinemagraph",
      "ltx25-i2v-speed",
      // The shot lane with one trained adapter (2026-11-20, #181 Phase 9): the parent's slots, then adapter and adapterStrength.
      "ltx25-i2v-two-stage-adapter",
      "ltx25-ic-lora-deblur",
      "ltx25-ic-lora-decompression",
      "ltx25-ic-lora-colorization",
      "ltx25-ic-lora-day-to-night",
      "ltx25-ic-lora-clean-plate",
      "ltx25-ic-lora-water-simulation",
      "ltx25-ic-lora-pixel-upscaler-x2",
      // The DGX Spark's CRF-12 master-encode revisions, in catalog order: they
      // declare their parents' slots and artifacts unchanged.
      "ltx25-i2v-two-stage-crf12",
      "ltx25-i2v-bridge-crf12",
      "ltx25-i2v-speed-crf12",
      "ltx25-a2v-crf12",
      "ltx25-i2v-cinemagraph-crf12",
      "ltx25-i2v-two-stage-temporal-crf12",
      "ltx25-i2v-two-stage-adapter-crf12",
      "ltx25-ic-lora-deblur-crf12",
      "ltx25-ic-lora-decompression-crf12",
      "ltx25-ic-lora-colorization-crf12",
      "ltx25-ic-lora-day-to-night-crf12",
      "ltx25-ic-lora-clean-plate-crf12",
      "ltx25-ic-lora-water-simulation-crf12",
      "ltx25-ic-lora-pixel-upscaler-x2-crf12",
      // The R&D Lab's LTX family: the image forks keep the parent's start-image
      // input; the text-to-video forks declare only the clip they make.
      "ltx25-lab-i2v-two-stage",
      "ltx25-lab-i2v-two-stage-bf16",
      "ltx25-lab-t2v-two-stage",
      "ltx25-lab-t2v-two-stage-bf16",
      // The Lab's dev (guided) pair: the image package keeps the start-image input;
      // the text package declares only the clip it makes.
      "ltx25-lab-dev-i2v-two-stage",
      "ltx25-lab-dev-t2v-two-stage",
      // The a2v modality fork (2026-11-23): the a2v lane's start picture and song, its clip's description naming the guidance.
      "ltx25-lab-a2v-modality",
      // Native multi-shot (2026-12-09, phase 1): the bridge's slots and artifacts, the end picture
      // renamed shot 2's, plus each later shot's still, resize and start frame on both inserts.
      "ltx25-lab-i2v-multishot-2",
      "ltx25-lab-i2v-multishot-3",
      "ltx25-lab-i2v-multishot-4",
      // Text-only Prism lanes preserve the parent and selected adapter contracts.
      "ltx25-lab-prism-t2v-two-stage",
      "ltx25-lab-prism-t2v-two-stage-breaktest",
      "ltx25-lab-prism-t2v-two-stage-adapter",
      "ltx25-lab-prism-t2v-two-stage-adapter-breaktest",
      // The Prism's four: each parent's artifacts, the clip's description naming the taps.
      "ltx25-lab-prism-i2v-two-stage",
      "ltx25-lab-prism-i2v-two-stage-breaktest",
      "ltx25-lab-prism-a2v",
      "ltx25-lab-prism-a2v-breaktest",
      // The adapter-capable forks (#181 Phase 3): each parent's declared artifacts, unchanged.
      "ltx25-lab-i2v-two-stage-adapter",
      "ltx25-lab-i2v-two-stage-bf16-adapter",
      "ltx25-lab-t2v-two-stage-adapter",
      "ltx25-lab-t2v-two-stage-bf16-adapter",
      "ltx25-lab-dev-t2v-two-stage-adapter",
      // The a2v adapter fork (2026-11-23): the a2v lane's slots and artifacts plus the adapter's locator and strength.
      "ltx25-lab-a2v-adapter",
      "ltx25-lab-prism-attention-t2v-adapter-v1",
      "ltx25-lab-prism-attention-t2v-adapter-v2",
      "ltx25-lab-prism-attention-t2v-adapter-v3",
      "ltx25-lab-prism-attention-t2v-adapter-v4",
      // Their ComfyUI v0.45.0 runtime revisions (2026-11-11): the frozen graphs' slots and artifacts.
      "ltx25-lab-prism-attention-t2v-adapter-v1-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v2-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v3-comfy-v045",
      "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045",
      // The R&D Lab's x2 upscaler: the pixel upscaler's slots and artifacts, unchanged.
      "ltx25-lab-pixel-upscaler-x2",
      // The R&D Lab's retake: its own slots (the stretch, the mode, the sampler, the save) and artifacts.
      "ltx25-lab-retake",
      // The R&D Lab's extend: its own slots (the context, the seconds added, the sampler, the save) and artifacts.
      "ltx25-lab-extend",
      // A shot's longer take: the Lab extend's artifacts, unchanged.
      "ltx25-extend",
      // A shot's retake: the Lab retake's artifacts, unchanged.
      "ltx25-retake",
    ],
  );

  const [catalog, source] = await Promise.all([
    getWorkflowCatalog(),
    readWorkflowCatalogSource("ltx25-i2v"),
  ]);
  assert.deepEqual(
    catalog.artifacts.find((artifact) => artifact.id === "ltx25-i2v")?.declaredArtifacts,
    expected,
  );
  assert.deepEqual(source.declaredArtifacts, expected);
  assert.notStrictEqual(source.declaredArtifacts, manifestEntry.declaredArtifacts);
  assert.ok(Object.isFrozen(source.declaredArtifacts));
  assert.ok(source.declaredArtifacts.every(Object.isFrozen));
});


test("the catalog does not assert an API/UI equivalence or pairing", () => {
  for (const entry of WORKFLOW_CATALOG_MANIFEST) {
    assert.equal("pairedArtifactId" in entry, false);
    assert.equal("equivalentArtifactId" in entry, false);
    assert.equal("workflowPackageId" in entry, false);
  }
});

test("guarded compilation resolves the sovereign source and settlement replays receipt-bound evidence", async () => {
  const [renderStage, renderJob] = await Promise.all([
    readFile(new URL("../lib/projects/render-stage-server.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/projects/render-job-server.ts", import.meta.url), "utf8"),
  ]);

  // The lane must resolve its source through the CATALOG (hash-checked) rather than
  // a raw template read — that is the guarantee. It must no longer hardcode WHICH
  // package: the source id now follows the producer's Render lane selection, so a
  // The lane resolves its source through the catalog, hash-checked.
  assert.match(renderStage, /readWorkflowCatalogSource\(referencePackageId\)/);
  // Restored 2026-08-16 to match this block's own comment, which had described a
  // resolver while the assertion pinned the hardcode. `Shot.ltxPackageId` was
  // stored, editable and allowlisted for PATCH with nothing reading it.
  // Through the RUN resolver since 2026-09-26: resolveLtxPackageId with the
  // machine and its encode named, shared with admission so the two agree.
  assert.match(renderStage, /const referencePackageId = resolveRunLtxPackageId\(\{/);
  assert.match(renderStage, /shotPackageId: shot\.ltxPackageId/);
  assert.doesNotMatch(renderStage, /readWorkflowCatalogSource\("ltx-i2v"\)/);
  assert.doesNotMatch(renderStage, /getTemplateSource\("ltx-i2v"\)/);
  assert.match(renderStage, /sourceWorkflow = source\.parsed/);
  assert.match(renderStage, /sourceRevisionId/);
  assert.doesNotMatch(renderJob, /readWorkflowCatalogSource\("ltx-i2v"\)/);
  assert.doesNotMatch(renderJob, /getTemplateSource\("ltx-i2v"\)/);
  assert.match(renderJob, /readLtxReferenceSettlementCheckpoint/);
  assert.match(renderJob, /acceptedWorkflow: checkpoint\.acceptedGraph/);
  assert.match(renderJob, /verifyAcceptedLtxI2vHistoryParity/);
});


test("retired Ingredients retains its exact readable graph, slots and artifact declarations", async () => {
  const packageId = "ltx25-ingredients-reference-only";
  const source = await readWorkflowCatalogSource(packageId);
  const catalog = await getWorkflowCatalog();
  const artifact = catalog.artifacts.find(entry => entry.id === packageId);
  assert.ok(artifact);
  assert.equal(artifact.operationalStatus, "retired");
  assert.equal(artifact.registered, true);
  assert.equal(artifact.revisionVerified, true);
  assert.equal(artifact.rawSha256, source.manifest.expectedRawSha256);
  assert.equal(source.rawSha256, source.manifest.expectedRawSha256);
  assert.deepEqual(artifact.declaredSlots, source.manifest.declaredSlots);
  assert.deepEqual(artifact.declaredArtifacts, source.declaredArtifacts);
  assert.equal(source.parsed["2000"].class_type, "LoadImage");
  assert.equal(source.parsed["1007"].class_type, "CLIPTextEncode");
});


test("the attention research catalog revision declares exact selection paths and only a video output", async () => {
  const source = await readWorkflowCatalogSource("ltx25-lab-prism-attention-t2v-adapter-v1");
  assert.equal(source.rawSha256, "e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476");
  assert.equal(source.structuralSha256, "a59f4fded96d60bb9e6d9e701af2756dee3706b1c9940d9c9dfdc023cf494039");
  assert.equal(source.manifest.operationalStatus, "sovereign");
  assert.equal(source.manifest.artifactRole, "execution");
  assert.equal(source.manifest.provenanceClass, "fork");
  assert.equal(source.manifest.declaredSlots.length, 27);
  assert.deepEqual(source.manifest.declaredSlots.filter((slot) => slot.id.startsWith("attention")).map(({ id, path, valueKind }) => ({ id, path, valueKind })), [
    { id: "attentionSpans", path: ["1007", "inputs", "spans_json"], valueKind: "text" },
    { id: "attentionStage1Block", path: ["1022", "inputs", "block_index"], valueKind: "integer" },
    { id: "attentionStage1Callback", path: ["1022", "inputs", "callback_index"], valueKind: "integer" },
    { id: "attentionStage1Rows", path: ["1022", "inputs", "query_rows_json"], valueKind: "text" },
    { id: "attentionStage2Block", path: ["1110", "inputs", "block_index"], valueKind: "integer" },
    { id: "attentionStage2Callback", path: ["1110", "inputs", "callback_index"], valueKind: "integer" },
    { id: "attentionStage2Rows", path: ["1110", "inputs", "query_rows_json"], valueKind: "text" },
  ]);
  assert.deepEqual(source.declaredArtifacts.map(({ id, direction, mediaKind, cardinality }) => ({ id, direction, mediaKind, cardinality })), [
    { id: "generated-clip", direction: "output", mediaKind: "video", cardinality: "one" },
  ]);
  assert.equal(source.parsed["1007"].class_type, "CockpitAttentionEncodeV1");
  assert.equal(source.parsed["1006"].class_type, "CockpitAttentionConditioningV1");
  assert.equal(source.parsed["1022"].class_type, "CockpitAttentionGuiderV1");
  assert.equal(source.parsed["1110"].class_type, "CockpitAttentionGuiderV1");
  assert.equal(source.parsed["1230"].class_type, "CockpitAttentionManifestV1");
  assert.equal(source.parsed["1230"].inputs.expected_sidecar_sha256, "d73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd");
  assert.equal(source.parsed["1230"].inputs.expected_parent_sha256, "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8");
});
