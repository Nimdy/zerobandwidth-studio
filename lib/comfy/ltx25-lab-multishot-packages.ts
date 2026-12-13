import type { WorkflowDeclaredArtifact, WorkflowDeclaredSlot } from "./workflow-catalog-types";
import { LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS } from "./ltx25-i2v-two-stage-package";
import {
  LTX25_I2V_BRIDGE_DECLARED_SLOTS,
  LTX25_I2V_BRIDGE_MODEL_MANIFEST,
  LTX25_I2V_BRIDGE_PACKAGE_ID,
} from "./ltx25-i2v-bridge-package";
import type { Ltx25LabPackage } from "./ltx25-lab-packages";
import {
  labMultishotImageRole,
  labMultishotImageSlotId,
  labMultishotResizeSlotId,
  labMultishotStage2SlotId,
  labMultishotStartSlotId,
} from "@/lib/lab/lab-multishot";

/**
 * NATIVE MULTI-SHOT (2026-12-09): measured in the Generation Lab (§8ee); since
 * 2026-12-10 also a Film's "Shoot shots N–M as one take" (see below).
 *
 * Owner, 2026-12-09: "let's build native multi-shot into the director". LTX 2.5
 * makes several connected shots in one generation from a paragraph that names
 * its cuts (Lightricks' multi-shot prompting guide: one chronological
 * paragraph, "A hard cut transitions to ...", 2-4 shots per generation). Here
 * that was measured on 2026-09-21:
 *
 *  - the ORDER of the shots is obeyed, the TIMING is not: cuts asked for at 3 s
 *    and 7 s landed 2.5-3 s late (MEASURED_REFERENCE §8bi);
 *  - it holds ONE subject across its own cuts (.91) but chose that subject
 *    itself, not the start picture's (§8bf); a big face survives only while it
 *    stays big (§8bh);
 *  - a PICTURE conditioned at a frame lands there (§8at; the bridge lands its
 *    end picture exactly).
 *
 * So these graphs give each shot its still AT the frame where that shot begins:
 * the paragraph carries the cuts' order and what happens, and the stills carry
 * where each cut falls and who is in each shot. Whether a still at frame k makes
 * the model CUT there (rather than morph toward it), and keeps that shot's
 * people, is what the Lab Runs measured (§8ee, 2026-12-09): the change falls
 * within the 2 s before each still and the person is kept, but 2 of 4 seeds
 * cut there and 2 blended, so a Film's take is split into its shots.
 *
 * ## The graph (scripts/derive-lab-multishot-templates.mjs, never hand-edited)
 *
 * Parent: `ltx25-i2v-bridge` (production's first-and-last graph), whose two
 * `LTXVImgToVideoInplaceKJ` nodes (1017 on the half-size stage-1 latent, 1106 on
 * the upscaled stage-2 latent) write pictures IN PLACE. For N = 2, 3, 4:
 *
 *   1017, 1106   num_images N; image_k <- shot k's preprocessed still; strength
 *                0.8 on every image (the vendor flf2v value the bridge carries);
 *                index_1 0; index_k (k >= 2) a Declared Slot on each node
 *   1000/1010/1018  shot 1's still, resize, preprocess: the parent's own
 *   1200/1210/1218  shot 2's: the bridge's end-picture path, unchanged bytes
 *   1300/1310/1318, 1400/1410/1418  shots 3 and 4: copies of 1200/1210/1218
 *
 * Nothing else moves: sampling, sigmas, guiders, the upscaler, the decode, the
 * save and the five model files are the bridge's (so the parent's manifest).
 *
 * ## Against the vendor's graphs, node by node
 *
 * No multi-picture LTX 2.5 graph exists upstream to copy (read 2026-12-09 on
 * the Spark: ComfyUI-LTXVideo example_workflows/2.5 holds none; ComfyUI's
 * blueprints hold "First & Last Frame to Video (LTX-2.5)", sha256 cfa177e0…ea5ed,
 * and nothing with more pictures). The two references and the differences:
 *
 *  - `video_ltx2_5_flf2v_fast_dev.json` (the bridge's reference): two
 *    LTXVImgToVideoInplaceKJ nodes, `["2", 0.8, 0.8, 0, -1]` on the empty and
 *    the upscaled latent. Here: the same node and both stages, N images instead
 *    of 2, and index_k at the shot's start instead of -1 (no picture pins the
 *    last frame).
 *  - ComfyUI's "First & Last Frame to Video (LTX-2.5)" blueprint: LTXVAddGuide
 *    x2 and LTXVCropGuides, with TextGenerateLTX2Prompt (the prompt enhancer).
 *    Here: in-place inserts, so no guide frames are appended and no crop is
 *    needed between the stages (the bridge's docstring records the 2550-token
 *    refusal the guide route hit), and NO prompt enhancer: the artist's
 *    paragraph binds verbatim.
 *  - Per-shot strengths and compression are literals, not slots: shot 1's
 *    stage-1 hold is the parent's `keyframeStrength` slot and its compression
 *    the parent's `inputCompression`; shots 2-4 carry 0.8 and CRF 18, the
 *    bridge's literals for its second picture.
 *
 * ## Indices
 *
 * `LTXVImgToVideoInplaceKJ` (ComfyUI-KJNodes nodes/ltxv_nodes.py, read on the
 * Spark 2026-12-09) writes each image at latent frame `index // 8`. The Lab
 * binds PIXEL frame indices on the 8-frame grid only (`planLabMultishot`,
 * lib/lab/lab-multishot.ts), so the index the artist chose is the frame the
 * still lands on, with no rounding inside the node. The artist sets
 * `shotKStartFrame` (stage 1); `shotKStartFrameStage2` is derived from it, the
 * same number on 1106, because a slot reaches one node.
 *
 * DGX Spark only (lib/system/hardware/workflow-hosts.json): the Lab's Image →
 * Video mode offers it (engine `ltx-lab-multishot`), and since 2026-12-10 a
 * Film's "Shoot shots N–M as one take" (lib/projects/film-multishot-take-*.ts)
 * runs the same pinned packages as a clip CANDIDATE through the clip candidate
 * ledger, with the §8ee bindings. It is still not a shot lane: nothing in the
 * shot resolver, `CANDIDATE_RECIPES` or `ACCEPTED_LTX_PACKAGE_IDS` names it
 * (tests/lab-package-not-shot-selectable.test.mjs).
 */

export const LTX25_LAB_MULTISHOT_PACKAGE_IDS = Object.freeze({
  2: "ltx25-lab-i2v-multishot-2",
  3: "ltx25-lab-i2v-multishot-3",
  4: "ltx25-lab-i2v-multishot-4",
} as const);

/*
 * SHA-256 of each template's raw bytes and of its parsed graph, as
 * `node scripts/hash-workflow-package.mjs verify ltx25-lab-i2v-multishot-N`
 * checks them; produced from the derived files on the Spark, never hand-edited.
 */
export const LTX25_LAB_MULTISHOT_2_SOURCE_SHA256 =
  "0a40986c5f3d5965c0d953e1f8752adb4264c955ac87908b1995463bb8761d2e";
export const LTX25_LAB_MULTISHOT_3_SOURCE_SHA256 =
  "47c6bf8a6c667c9e5ec18e229314231b0509167e575f1a359c8583e4df79bd48";
export const LTX25_LAB_MULTISHOT_4_SOURCE_SHA256 =
  "3eb149353b7058a8f8389e9f46ea79e7e968fc58d2d6db6b2ad4dfc0995fecf4";
export const LTX25_LAB_MULTISHOT_2_SOURCE_GRAPH_SHA256 =
  "cbeaef5bde697b245097e3945a9e6a4d9cbb0aa0b49e2df699c06ebb00f48313";
export const LTX25_LAB_MULTISHOT_3_SOURCE_GRAPH_SHA256 =
  "ebd1b190f332689743b5d2243112a664087a5d6c2b375eec70f637cc3ca45a24";
export const LTX25_LAB_MULTISHOT_4_SOURCE_GRAPH_SHA256 =
  "1c08b3ea9dfbd87bcafef7f8aaa940570101f4e0f0869f412c85828c3c7677d3";

const HASHES = Object.freeze({
  2: Object.freeze({ raw: LTX25_LAB_MULTISHOT_2_SOURCE_SHA256, graph: LTX25_LAB_MULTISHOT_2_SOURCE_GRAPH_SHA256 }),
  3: Object.freeze({ raw: LTX25_LAB_MULTISHOT_3_SOURCE_SHA256, graph: LTX25_LAB_MULTISHOT_3_SOURCE_GRAPH_SHA256 }),
  4: Object.freeze({ raw: LTX25_LAB_MULTISHOT_4_SOURCE_SHA256, graph: LTX25_LAB_MULTISHOT_4_SOURCE_GRAPH_SHA256 }),
});

/** Shot k's nodes (scripts/derive-lab-multishot-templates.mjs). */
const LOAD = Object.freeze({ 2: "1200", 3: "1300", 4: "1400" } as Record<number, string>);
const RESIZE = Object.freeze({ 2: "1210", 3: "1310", 4: "1410" } as Record<number, string>);
export const LTX25_LAB_MULTISHOT_STAGE1_INSERT = "1017" as const;
export const LTX25_LAB_MULTISHOT_STAGE2_INSERT = "1106" as const;

const slot = (input: WorkflowDeclaredSlot): WorkflowDeclaredSlot => Object.freeze({ ...input, path: Object.freeze([...input.path]) });

/** The bridge's own end-picture slots: the end picture is shot 2's still here, under shot 2's names. */
const BRIDGE_END_SLOTS = new Set(["endImage", "endReferenceLongestSide", "endFrameStrength"]);

function shotSlots(shot: number): readonly WorkflowDeclaredSlot[] {
  return [
    slot({
      id: labMultishotImageSlotId(shot),
      label: `Shot ${shot} still`,
      path: [LOAD[shot], "inputs", "image"],
      valueKind: "text",
      description: `Exact ComfyUI input filename of shot ${shot}'s still, written in place at shot ${shot}'s start frame on both stages (LTXVImgToVideoInplaceKJ 1017 and 1106, image_${shot}).`,
    }),
    slot({
      id: labMultishotResizeSlotId(shot),
      label: `Shot ${shot} still resize`,
      path: [RESIZE[shot], "inputs", "resize_type.longer_size"],
      valueKind: "integer",
      description: `Longest side shot ${shot}'s still is resized to before its JPEG-simulation pass; derived like the start picture's (max(1536, width, height)), so every still enters at the render's own size.`,
    }),
    slot({
      id: labMultishotStartSlotId(shot),
      label: `Shot ${shot} starts at frame`,
      path: [LTX25_LAB_MULTISHOT_STAGE1_INSERT, "inputs", `num_images.index_${shot}`],
      valueKind: "integer",
      description: `The pixel frame where shot ${shot} begins, on the 8-frame grid (the node writes the still at latent frame index // 8): stage 1's index_${shot}.`,
    }),
    slot({
      id: labMultishotStage2SlotId(shot),
      label: `Shot ${shot} starts at frame (stage 2)`,
      path: [LTX25_LAB_MULTISHOT_STAGE2_INSERT, "inputs", `num_images.index_${shot}`],
      valueKind: "integer",
      description: `The same frame on the upscaled stage-2 latent (index_${shot} of 1106), derived from shot ${shot}'s start so the two stages place the still at one frame.`,
    }),
  ];
}

function declaredSlots(count: number): readonly WorkflowDeclaredSlot[] {
  return Object.freeze([
    ...LTX25_I2V_BRIDGE_DECLARED_SLOTS.filter((entry) => !BRIDGE_END_SLOTS.has(entry.id)).map((entry) =>
      entry.id === "referenceImage"
        ? slot({ ...entry, label: "Shot 1 still", description: "Exact ComfyUI input filename of shot 1's still: the take's first frame, written in place at frame 0 on both stages." })
        : entry.id === "prompt"
          ? slot({ ...entry, description: `${entry.description} On a multi-shot take this is the artist's whole paragraph, every shot and cut in order, bound verbatim: nothing is composed or added.` })
          : entry),
    ...[2, 3, 4].filter((shot) => shot <= count).flatMap(shotSlots),
  ]);
}

function declaredArtifacts(count: number): readonly WorkflowDeclaredArtifact[] {
  return Object.freeze([
    ...LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS.map((artifact) =>
      artifact.id === "start-image"
        ? Object.freeze({ ...artifact, description: "Shot 1's still: the take's first frame, written in place at frame 0 on both stages." })
        : artifact.id === "generated-clip"
          ? Object.freeze({
              ...artifact,
              description: `One joint audio/video take of ${count} shots, each shot's still written in place at its start frame: 8-step distilled pass at half resolution, latent 2x spatial upscale, then a 3-step refinement at full resolution, every still re-inserted at each stage.`,
            })
          : artifact),
    ...[2, 3, 4].filter((shot) => shot <= count).map((shot) => Object.freeze({
      id: labMultishotImageRole(shot),
      direction: "input" as const,
      mediaKind: "image",
      cardinality: "one" as const,
      slotId: labMultishotImageSlotId(shot),
      description: `Shot ${shot}'s still, written in place at shot ${shot}'s start frame on both stages.`,
    })),
  ]);
}

const PROVENANCE = (count: number): string =>
  `Repository-pinned API Fork of ${LTX25_I2V_BRIDGE_PACKAGE_ID} for the R&D Lab, derived by scripts/derive-lab-multishot-templates.mjs: LTXVImgToVideoInplaceKJ 1017 and 1106 carry ${count} images (0.8 each), shot 1's still at frame 0 and shots 2-${count}'s at Declared Slot frame indices, shots 3-4 on copies of the bridge's end-picture load/resize/preprocess path; every other node, literal and model file is the bridge's`;

export const LTX25_LAB_MULTISHOT_PACKAGES: readonly Ltx25LabPackage[] = Object.freeze(([2, 3, 4] as const).map((count) => Object.freeze({
  packageId: LTX25_LAB_MULTISHOT_PACKAGE_IDS[count],
  parentPackageId: LTX25_I2V_BRIDGE_PACKAGE_ID,
  displayName: `R&D Lab · LTX 2.5 multi-shot, ${count} shots, two-stage INT8 (Spark)`,
  relativePath: `${LTX25_LAB_MULTISHOT_PACKAGE_IDS[count]}.json`,
  sourceSha256: HASHES[count].raw,
  sourceGraphSha256: HASHES[count].graph,
  modelManifest: LTX25_I2V_BRIDGE_MODEL_MANIFEST,
  declaredSlots: declaredSlots(count),
  declaredArtifacts: declaredArtifacts(count),
  precision: "int8" as const,
  textToVideo: false,
  transformer: "distilled" as const,
  provenanceLabel: PROVENANCE(count),
})));

export const LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST: readonly string[] = Object.freeze(LTX25_LAB_MULTISHOT_PACKAGES.map((entry) => entry.packageId));
