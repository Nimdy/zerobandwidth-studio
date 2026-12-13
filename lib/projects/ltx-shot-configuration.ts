import { LTX25_I2V_SPEED_SOURCE_SLOT_VALUES } from "@/lib/comfy/ltx25-i2v-speed-package";
import { LTX25_I2V_BRIDGE_BLUEPRINT_DEFAULTS } from "@/lib/comfy/ltx25-i2v-bridge-package";
import { LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES } from "@/lib/comfy/ltx25-ingredients-reference-only-package";
import type { WorkflowDeclaredSlot } from "@/lib/comfy/workflow-catalog-types";
import {
  ltxMotionConfigurationForPackage, ltxPackageIsTwoStage, ltxPackageUsesReferenceOnly, ltxPackageRetirementReason, LTX_MASTER_ENCODE_REVISION_BY_LANE, LTX_PACKAGE_ID, type LtxLanePackageId, type LtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { LTX25_MASTER_ENCODE_CRF } from "@/lib/comfy/ltx25-master-encode-packages";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { ltxTwoStageGeometryRefusal } from "@/lib/comfy/clip-dims";
import type { ComfyRef, Shot } from "@/lib/projects/types";
import type { msrCastReferences } from "@/lib/projects/ingredients-plan";

/*
 * A MASTER-ENCODE REVISION IS ITS LANE (2026-09-26). The tables below are
 * written once per lane and every CRF-12 revision inherits its lane's row,
 * because its graph is the lane's graph with only SaveVideo's codec changed.
 * Typed over `LtxLanePackageId` so a new LANE still has to be written out by
 * hand, and a revision can never silently miss a row.
 */
function withMasterEncodeRevisions<T>(
  byLane: Record<LtxLanePackageId, T>,
  revise: (laneValue: T) => T = (laneValue) => laneValue,
): Record<LtxPackageId, T> {
  const out = { ...byLane } as Record<LtxPackageId, T>;
  for (const [lane, revision] of Object.entries(LTX_MASTER_ENCODE_REVISION_BY_LANE) as [LtxLanePackageId, LtxPackageId][]) {
    out[revision] = revise(byLane[lane]);
  }
  return out;
}

export const LTX25_I2V_SHOT_PACKAGE_ID = "ltx25-i2v" as const;
export const LTX_SHOT_PACKAGE_IDS = [LTX_PACKAGE_ID] as const;

export type LtxCapabilityState =
  | "declared-slot"
  | "workflow-owned"
  | "app-planning"
  | "reference-only"
  | "not-declared";

export interface LtxCapabilityAuditItem {
  id: string;
  label: string;
  state: LtxCapabilityState;
  evidence: string;
}


/**
 * The same audit for LTX 2.5. Not a relabelling of the 2.3 list: several rows
 * genuinely change state because the package declares slots 2.3 never had, and a
 * few that read as limitations on 2.3 are simply no longer true.
 *
 * This list is deliberately about THIS package's declared surface, not about
 * what LTX 2.5 can do in general. A capability the blueprint supports but this
 * lane does not declare is "not declared" here, however good it looks in a demo
 * — the panel's job is to describe the render the producer is about to queue.
 */
export const LTX_25_SHOT_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] = Object.freeze([
  Object.freeze({
    id: "i2v-start-frame",
    label: "I2V start-frame conditioning",
    state: "declared-slot" as const,
    evidence: "Declares referenceImage, and additionally keyframeStrength (hold) and inputCompression (softening). How firmly the start frame governs the take is a producer control here, not a fixed graph value.",
  }),
  Object.freeze({
    id: "exact-motion-prompt",
    label: "Exact LTX motion prompt",
    state: "declared-slot" as const,
    evidence: "Declares the exact positive motion prompt, without an enhancer rewrite. The negative prompt is recorded separately; its sampling effect is explained beside that slot.",
  }),
  Object.freeze({
    id: "output-geometry",
    label: "Output geometry",
    state: "declared-slot" as const,
    evidence: "Declares width and height as real slots. Single-stage: the latent decodes 1:1, so these are the output dimensions. The Cockpit scales the shot canvas into the render budget rather than sending it raw.",
  }),
  Object.freeze({
    id: "take-length",
    label: "Take length and frame rate",
    state: "declared-slot" as const,
    evidence: "Declares durationSeconds and fps. The graph derives its own 8n+1 frame count in-graph (ComfyMathExpression#1013), so the app never sends a frame count.",
  }),
  Object.freeze({
    id: "joint-audio",
    label: "Joint audio graph",
    state: "workflow-owned" as const,
    evidence: "The graph generates joint audio and video; no uploaded-audio conditioning slot is declared. Export keeps clip audio without a song, or optionally mixes selected clip ambience under a song.",
  }),
  Object.freeze({
    id: "sampler-recipe",
    label: "Sampler ladder and CFG",
    state: "workflow-owned" as const,
    evidence: "The distilled sigma ladder and guidance are the package's identity, not runtime controls. Exposing them would make two Runs with the same receipt incomparable.",
  }),
  Object.freeze({
    id: "semantic-subshots",
    label: "Semantic Shot splitting",
    state: "app-planning" as const,
    evidence: "Scene Builder divides long scenes into takes before rendering. With duration a real slot, the split is a storytelling decision rather than a workaround for a fixed take length.",
  }),
  Object.freeze({
    id: "v2v-union-control",
    label: "V2V / IC-LoRA controls",
    state: "reference-only" as const,
    evidence: "The 2.3 IC-LoRA weights load against 2.5 (verified by tensor-header diff: 4348 keys, 0 shape mismatches), but this shot lane declares no source-video, depth, pose or edge slot. Reference, not yet an admission.",
  }),
  Object.freeze({
    id: "first-last-frame",
    label: "First/last-frame video",
    state: "not-declared" as const,
    evidence: "This package declares one start image only. No end-frame slot is available on this lane.",
  }),
  Object.freeze({
    id: "id-lora",
    label: "ID-LoRA personalization",
    state: "not-declared" as const,
    evidence: "No ID-LoRA artifact or identity slot is declared by this package.",
  }),
  Object.freeze({
    id: "spatial-temporal-upscale",
    label: "Spatial/temporal upscaling layers",
    state: "not-declared" as const,
    evidence: "2.5 ships latent upscale models and this lane deliberately does not use them: it is single-stage, so what the latent holds is what is decoded. A two-stage lane would be a separate package with its own evidence.",
  }),
]);

/**
 * The Ingredients lane differs from plain 2.5 in exactly one capability, and
 * that difference is the whole reason the package exists: the IC-LoRA guide is
 * a declared slot here rather than "reference, not yet an admission".
 */
const LTX_25_INGREDIENTS_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] =
  Object.freeze([
    ...LTX_25_SHOT_CAPABILITY_AUDIT.filter(
      (item) => item.id !== "v2v-union-control" && item.id !== "id-lora",
    ),
    Object.freeze({
      id: "v2v-union-control",
      label: "V2V / IC-LoRA controls",
      state: "declared-slot" as const,
      evidence: "Declares referenceSheet, bound into LTXAddVideoICLoRAGuide via the 2.3 Ingredients IC-LoRA. The sheet reaches the guide from LoadImage with no resize between them, so its native pixels are the guide latent's geometry. Size the sheet to the output.",
    }),
    Object.freeze({
      id: "id-lora",
      label: "ID-LoRA personalization",
      state: "declared-slot" as const,
      evidence: "Identity comes from the composite reference sheet, not a trained adapter. The Ingredients card states plainly that no per-character LoRA training is required, and multiple characters in one sheet is the ordinary case rather than an extension.",
    }),
  ]);

/**
 * The two-stage lane overrides exactly the two rows that describe its topology.
 *
 * It used to ALIAS `LTX_25_SHOT_CAPABILITY_AUDIT` on the reasoning that the two
 * lanes make the same capability claims. They do, for every row but these, and
 * the two exceptions are the ones a producer reads to understand what they just
 * chose. The panel therefore contradicted itself on one screen: the fixed-facts
 * box said "TWO-STAGE decode: sampled at half the requested size, then upscaled
 * 2x and refined", while the audit directly under it said the geometry is
 * "Single-stage: the latent decodes 1:1" and that upscaling layers are "not
 * declared" because "it is single-stage ... A two-stage lane would be a separate
 * package with its own evidence."
 *
 * It IS that separate package, and this is its own evidence.
 */
const LTX_25_TWO_STAGE_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] =
  Object.freeze([
    ...LTX_25_SHOT_CAPABILITY_AUDIT.filter(
      (item) => item.id !== "output-geometry" && item.id !== "spatial-temporal-upscale",
    ),
    Object.freeze({
      id: "output-geometry",
      label: "Output geometry",
      state: "declared-slot" as const,
      evidence: "Declares width and height as real slots, and they are the FINAL dimensions. Two-stage: the graph samples at half of each axis and upscales x2, so both must be multiples of 64 rather than 32. The Cockpit scales the shot canvas into the render budget rather than sending it raw.",
    }),
    Object.freeze({
      id: "spatial-temporal-upscale",
      label: "Spatial/temporal upscaling layers",
      state: "workflow-owned" as const,
      evidence: "This lane USES them: stage 1 samples at half size, stage 2 upscales x2 and refines. The ladder and the stage-2 denoise are the package's identity, not runtime controls. Measured on shot 1b against the single-stage lane at identical framing: face 70px to 452px, identity_anchor 0.1463 to 0.5501, at 27.0-27.7 GiB peak.",
    }),
  ]);

function msrCapabilityAudit(twoStage: boolean): readonly LtxCapabilityAuditItem[] {
  const base = twoStage ? LTX_25_TWO_STAGE_CAPABILITY_AUDIT : LTX_25_SHOT_CAPABILITY_AUDIT;
  return Object.freeze([
    ...base.filter(
      (item) => item.id !== "id-lora" && item.id !== "first-last-frame",
    ).map((item) => twoStage && item.id === "spatial-temporal-upscale"
      ? Object.freeze({ ...item, evidence: "Stage 1 samples at half size; stage 2 upscales 2x and refines. Both stages bind the subject references, and each crops its guide slots before the latent moves on. The sampler ladders and adapter strength belong to this package." })
      : item),
    Object.freeze({
      id: "id-lora",
      label: "ID-LoRA personalization",
      state: "workflow-owned" as const,
      evidence: "This lane loads the LiconStudio MSR adapter and binds two per-subject reference images. Each is VAE-encoded into the video latent at a negative temporal position with a learned slot embedding, so every frame can retrieve it through self-attention rather than inheriting identity from frame 0 alone. Third-party candidate; revalidate on base-model changes. "
        + (twoStage
          ? "A matched two-stage test on 2026-08-26 improved one performer's identity score and left the other effectively unchanged. Two-wisp identity remains unqualified."
          : "This single-stage package remains unqualified; the matched identity measurement belongs to the separate two-stage variant."),
    }),
    Object.freeze({
      id: "first-last-frame",
      label: "First/last-frame video",
      state: "not-declared" as const,
      evidence: "This package declares one start image plus the subject references. No end-frame slot is available on this lane.",
    }),
  ]);
}

const LTX_25_MSR_CAPABILITY_AUDIT = msrCapabilityAudit(false);
const LTX_25_MSR_TWO_STAGE_CAPABILITY_AUDIT = msrCapabilityAudit(true);

/** The two-stage audit with the upscale row telling the whole truth: spatial between the stages, temporal before decode. */
const LTX_25_TWO_STAGE_TEMPORAL_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] =
  Object.freeze([
    ...LTX_25_TWO_STAGE_CAPABILITY_AUDIT.filter((item) => item.id !== "spatial-temporal-upscale"),
    Object.freeze({
      id: "spatial-temporal-upscale",
      label: "Spatial/temporal upscaling layers",
      state: "workflow-owned" as const,
      evidence: "This lane USES BOTH: stage 1 samples at half size, stage 2 upscales x2 and refines, then the latent TEMPORAL upsampler doubles the frames before decode -- 24 fps generated, 48 fps assembled, the same seconds. Measured 2026-09-02 at 1920x1088 against the parent, same keyframe and seed: 25,391 MB VRAM peak vs 25,205-25,991 MB, 207 s vs 187-224 s, 289 frames at 48 fps vs 145 at 24. No VRAM cost; n=1.",
    }),
  ]);

/*
 * The two-stage audit plus the one line that makes this lane different. Every
 * claim here is checked against the template's BYTES by
 * tests/ltx-graph-facts-are-true.test.mjs, so "two-pass sampling", "joint audio",
 * "latent 2x upscale", "frame count derived in-graph" and "CFG 1" all have to
 * hold of ltx25-i2v-speed.json, and they do: it is the two-stage graph plus
 * three nodes.
 */
const LTX_25_SPEED_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] = Object.freeze([
  ...LTX_25_TWO_STAGE_CAPABILITY_AUDIT,
  Object.freeze({
    id: "motion-speed",
    label: "Motion speed",
    state: "declared-slot" as const,
    evidence:
      "A real slot, and the only reason this lane exists. The Slow Motion Control LoRA runs on BOTH guiders and the graph conditions the model at fps / speed (ComfyMathExpression#2203) while playback, the audio latent and the frame count all stay on the real fps. The take keeps its length and plays normally; the action inside it slows. 1.0 is real time, 0.2 is five times slow. Speed wording in the prompt does nothing \u2014 the model card asks for none.",
  }),
]);

/*
 * The two-stage audit with its `id-lora` row REPLACED (2026-11-20, #181 Phase 9): that row reads "No ID-LoRA artifact
 * or identity slot is declared by this package", which is exactly what this lane exists to stop being true.
 */
const LTX_25_TWO_STAGE_ADAPTER_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] = Object.freeze([
  ...LTX_25_TWO_STAGE_CAPABILITY_AUDIT.filter((item) => item.id !== "id-lora"),
  Object.freeze({
    id: "id-lora",
    label: "Trained adapter (LoRA)",
    state: "declared-slot" as const,
    evidence:
      "Declares adapter and adapterStrength at LoraLoaderModelOnly#2201, between the transformer and BOTH guiders: a cast member's adapter trained and registered here, bound per Run at strength 1 and composed into that Run's model manifest. A Film shot of one cast member with an available adapter renders here, its motion words naming her by the adapter's trigger. Measured on the Lab's i2v fork (§8cp): at strength 1 her adapter held her face through a turn from behind (.59, .56 against her headshot); at 0 a stranger turned round.",
  }),
]);

/*
 * The two-stage audit with its `first-last-frame` row REPLACED rather than
 * appended. That row reads "This package declares one start image only. No
 * end-frame slot is available on this lane." — which is exactly what this lane
 * exists to stop being true, and leaving both would have the panel contradict
 * itself on one screen, the defect LTX_25_TWO_STAGE_CAPABILITY_AUDIT was itself
 * written to fix.
 */
const LTX_25_BRIDGE_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] = Object.freeze([
  ...LTX_25_TWO_STAGE_CAPABILITY_AUDIT.filter((item) => item.id !== "first-last-frame"),
  Object.freeze({
    id: "first-last-frame",
    label: "First/last-frame video",
    state: "declared-slot" as const,
    evidence:
      "Declares endImage and endFrameStrength. Both LTXVImgToVideoInplaceKJ nodes carry TWO images at frame 0 and -1, on the empty latent and again on the upscaled one, which is the vendor's own flf2v topology. The end frame is the NEXT SHOT'S KEYFRAME, so the take lands exactly where the next one opens. \u00a78at measured this route hitting both endpoints inside 6% with no camera words in the prompt at all \u2014 it is the only control here that sets HOW FAR the camera travels.",
  }),
]);

/*
 * The two-stage audit with its `joint-audio` row REPLACED rather than appended,
 * for the reason the bridge replaces `first-last-frame`. That row says "The
 * graph generates joint audio and video; no uploaded-audio conditioning slot is
 * declared." — the exact sentence this lane exists to stop being true — and
 * leaving both would have the panel contradict itself on one screen.
 *
 * Every claim here is checked against the template's BYTES by
 * tests/ltx-graph-facts-are-true.test.mjs, which is why the replacement matters
 * mechanically and not only editorially: that test's "joint audio" check
 * requires an LTXVEmptyLatentAudio AND an LTXVAudioVAEDecode, and this graph has
 * NEITHER. A copied row would fail it, loudly, which is the check working.
 */
const LTX_25_A2V_CAPABILITY_AUDIT: readonly LtxCapabilityAuditItem[] = Object.freeze([
  ...LTX_25_TWO_STAGE_CAPABILITY_AUDIT.filter((item) => item.id !== "joint-audio"),
  Object.freeze({
    id: "joint-audio",
    label: "Joint audio graph",
    state: "declared-slot" as const,
    evidence:
      "Given audio, not generated audio. This lane declares audioReference and audioStartSeconds: the project's song is encoded through the audio VAE, concatenated to the video latent and noise-masked to ZERO through both stages, so the model samples picture against fixed sound instead of inventing a soundtrack. The clip's audio is the trimmed waveform itself, muxed unchanged — there is no audio decode in this graph at all. The slice is where this shot sits in the CUT \u2014 the same running-cursor rule the timeline draws \u2014 so the seconds a take hears are the seconds the artist was looking at, and not a second number to keep in step.",
  }),
]);

const CAPABILITY_AUDIT_BY_PACKAGE: Record<LtxPackageId, readonly LtxCapabilityAuditItem[]> = withMasterEncodeRevisions<readonly LtxCapabilityAuditItem[]>({
  "ltx25-a2v": LTX_25_A2V_CAPABILITY_AUDIT,
  "ltx25-ingredients-reference-only": Object.freeze([
    ...LTX_25_SHOT_CAPABILITY_AUDIT.filter(item => !["i2v-start-frame", "v2v-union-control", "id-lora", "first-last-frame"].includes(item.id)),
    { id: "ingredients-reference-only", label: "Uploaded reference sheet", state: "declared-slot" as const, evidence: "The saved composite sheet guides the whole take through the Ingredients adapter. No opening image is bound. The exact instruction defines composition, subjects, action and treatment." },
  ]),
  "ltx25-i2v": LTX_25_SHOT_CAPABILITY_AUDIT,
  "ltx25-ingredients": LTX_25_INGREDIENTS_CAPABILITY_AUDIT,
  "ltx25-i2v-two-stage": LTX_25_TWO_STAGE_CAPABILITY_AUDIT,
  "ltx25-i2v-two-stage-bf16": LTX_25_TWO_STAGE_CAPABILITY_AUDIT,
  "ltx25-i2v-cinemagraph": LTX_25_SHOT_CAPABILITY_AUDIT,
  "ltx25-i2v-speed": LTX_25_SPEED_CAPABILITY_AUDIT,
  "ltx25-i2v-two-stage-adapter": LTX_25_TWO_STAGE_ADAPTER_CAPABILITY_AUDIT,
  "ltx25-i2v-bridge": LTX_25_BRIDGE_CAPABILITY_AUDIT,
  "ltx25-msr-i2v": LTX_25_MSR_CAPABILITY_AUDIT,
  "ltx25-msr-two-stage": LTX_25_MSR_TWO_STAGE_CAPABILITY_AUDIT,
  "ltx25-i2v-two-stage-temporal": LTX_25_TWO_STAGE_TEMPORAL_CAPABILITY_AUDIT,
});

export function ltxShotCapabilityAudit(
  packageId: LtxPackageId,
): readonly LtxCapabilityAuditItem[] {
  return CAPABILITY_AUDIT_BY_PACKAGE[packageId];
}

/**
 * What the graph owns outright on each lane, phrased for a producer.
 *
 * The panel used to render the 2.3 contract unconditionally — "960x544 - 121
 * frames ... these are visible facts, not editable Shot controls" — on
 * every shot, including 2.5 ones where the producer's geometry and duration are
 * submitted. Making it a per-package list keeps the panel's claim true.
 */
export const LTX_SHOT_GRAPH_FACTS: Record<LtxPackageId, readonly string[]> = withMasterEncodeRevisions<readonly string[]>({
  "ltx25-ingredients-reference-only": Object.freeze([
    "reference-only video: no opening still or I2V conditioning",
    "uploaded sheet repeated to the shared video/audio frame count as an Ingredients guide",
    "single-stage sampling and tiled decode, with guide frames removed before output",
    "joint audio; exact positive instruction; distilled sampler ladder and CFG 1",
    `reference adapter strength fixed at ${LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES.icLoraStrength}; guide strength fixed at 1; Native output without temporal 2x`,
  ]),
  "ltx25-msr-two-stage": Object.freeze([
    "two-pass sampling: half-resolution, latent 2x upscale, refinement",
    "frame count derived in-graph from length x fps",
    "joint audio",
    "distilled sampler ladder and guidance",
    "two per-subject reference images, conditioned on BOTH stages",
    "reference slots cropped out before each stage moves on",
  ]),
  "ltx25-msr-i2v": Object.freeze([
    "single-stage decode (latent size is output size)",
    "frame count derived in-graph from length x fps",
    "joint audio",
    "distilled sampler ladder and guidance",
    "two per-subject reference images, conditioned for the WHOLE take",
    "reference slots cropped out before decode, so they never appear as frames",
  ]),
  "ltx25-i2v-cinemagraph": Object.freeze([
    "single-stage decode (latent size is output size), the ltx25-i2v graph",
    "Cinemagraph LoRA at strength 1.0 between transformer and guider (DGX Spark)",
    "frame count derived in-graph from length x fps",
    "joint audio",
    "distilled sampler ladder and guidance",
    "the motion words must carry CINEMAGRAPH_MOTION; the card asks for a locked-off camera and one moving element",
  ]),
  "ltx25-i2v": Object.freeze([
    "single-stage decode (latent size is output size)",
    "frame count derived in-graph from length x fps",
    "joint audio",
    "distilled sampler ladder and guidance",
  ]),
  "ltx25-ingredients": Object.freeze([
    "single-stage decode (latent size is output size)",
    "frame count derived in-graph from length x fps",
    "joint audio",
    "distilled sampler ladder and guidance",
    // CORRECTED 2026-08-19. This line read "reference sheet looped to output
    // length as the IC-LoRA guide" and was false, under a header that calls
    // these "Workflow-owned fixed facts" and a caption that calls them
    // "visible facts". `templates/ltx25-ingredients.json` contains no
    // RepeatImageBatch, so `LTXAddVideoICLoRAGuide` receives a batch of ONE and
    // `iclora.py` truncates to ((1-1)//8)*8+1 = 1 — a single guide frame. The
    // vendor's own 2.5 blueprint DOES repeat it across the take
    // (RepeatImageBatch id 9012, verified on disk), and so did the deleted 2.3
    // template; we dropped it in the port. Restoring it changes the template
    // bytes and therefore the source SHA, so it is a sized unit, not a tweak —
    // see docs/CHARACTER_SHEET_STANDARD.md §6 unit 7. Until then this states
    // what the graph DOES.
    "reference sheet enters as ONE guide frame at frame 0 (not looped)",
    "guide strength and frame_idx are the node's own defaults (1 and 0)",
  ]),
  "ltx25-i2v-two-stage": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    "joint audio, generated once in stage 1 and carried into stage 2",
    "distilled sampler ladder and guidance on both stages",
    "stage-2 keyframe hold is fixed at 1 by the blueprint",
  ]),
  "ltx25-a2v": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    /* NOT "joint audio": nothing here generates any. Both halves of this line
     * are checked by tests/ltx-graph-facts-are-true.test.mjs. */
    "given audio: the song slice is encoded and frozen through both stages, never generated",
    "the take's audio is the trimmed waveform itself, muxed unchanged",
    "the trim length is derived back out of the frame count, so picture and sound are the same length",
    "distilled sampler ladder and guidance on both stages",
    "stage-2 keyframe hold is fixed at 1 by the blueprint",
  ]),
  "ltx25-i2v-speed": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    "joint audio, generated once in stage 1 and carried into stage 2",
    "distilled sampler ladder and guidance on both stages",
    "SLOW MOTION: the model is conditioned at fps / speed while playback stays at fps",
    "the Slow Motion Control LoRA patches BOTH guiders, since stage 2 re-samples",
  ]),
  "ltx25-i2v-two-stage-adapter": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    "joint audio, generated once in stage 1 and carried into stage 2",
    "distilled sampler ladder and guidance on both stages",
    "stage-2 keyframe hold is fixed at 1 by the blueprint",
    "TRAINED ADAPTER: one registered LoRA patches BOTH guiders, at strength 1 (DGX Spark)",
  ]),
  "ltx25-i2v-bridge": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    "joint audio, generated once in stage 1 and carried into stage 2",
    "distilled sampler ladder and guidance on both stages",
    "FIRST AND LAST FRAME: two images at frame 0 and -1, in place, on both latents",
    "the end frame is the next shot's keyframe; a scene boundary is never bridged",
  ]),
  "ltx25-i2v-two-stage-bf16": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "official BF16 distilled transformer and Gemma 4 (Spark/DGX)",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    "joint audio, generated once in stage 1 and carried into stage 2",
    "distilled sampler ladder and guidance on both stages",
    "stage-2 keyframe hold is fixed at 1 by the blueprint",
  ]),
  "ltx25-i2v-two-stage-temporal": Object.freeze([
    "TWO-STAGE decode: sampled at half the requested size, then upscaled 2x and refined",
    "then the latent TEMPORAL upsampler doubles the frames before decode: generated at the declared fps, assembled at twice it",
    "width and height must be multiples of 64, because half of each still has to be /32",
    "frame count derived in-graph from length x fps",
    "joint audio, generated once in stage 1, carried into stage 2, decoded at the generation rate",
    "distilled sampler ladder and guidance on both stages",
    "stage-2 keyframe hold is fixed at 1 by the blueprint",
  ]),
}, (laneFacts) => Object.freeze([
  ...laneFacts,
  /* Checked against the template's own SaveVideo and CreateVideo by tests/ltx-graph-facts-are-true.test.mjs. */
  `saved as H.264 High, 8-bit 4:2:0, at CRF ${LTX25_MASTER_ENCODE_CRF} (the DGX Spark master encode; the lane's first revision leaves x264 at its CRF 23 default)`,
]));

/** Serializable, verified Workflow Package metadata passed across the RSC seam. */
export type LtxShotWorkflowPackage =
  | {
      state: "verified";
      id: LtxPackageId;
      displayName: string;
      revisionId: string;
      rawSha256: string;
      declaredSlots: readonly WorkflowDeclaredSlot[];
      capabilityAudit: readonly LtxCapabilityAuditItem[];
    }
  | {
      state: "unavailable";
      id: LtxPackageId;
      message: string;
    };

/** Both lanes' verified metadata, resolved once per page and selected per shot. */
export type LtxShotWorkflowPackages = Record<LtxPackageId, LtxShotWorkflowPackage>;

export type LtxEditableSlotControl =
  | "prompt"
  | "negativePrompt"
  | "seed"
  | "keyframeStrength"
  | "inputCompression"
  // Slow Motion Control only. Every other package declares no speed slot, so
  // this control never reaches their panels.
  | "speed";
export type LtxSystemSlotSource =
  | "current-keyframe"
  /**
   * The NEXT shot's keyframe, resolved by `journeySuccessor` (#172).
   *
   * Its own source rather than `current-keyframe` because it belongs to a
   * DIFFERENT shot, and a panel that called it "the keyframe" would have a
   * producer looking at the wrong picture when the bridge lands somewhere they
   * did not expect.
   */
  | "next-shot-keyframe"
  /**
   * The PROJECT'S SONG, and the seconds of it this shot sits over.
   *
   * Its own source rather than `shot-timeline` because the value is a FILE the
   * render conditions on, not a number the timeline computed — a producer
   * reading the panel needs to see which track is in the take.
   */
  | "project-song"
  | "cast-reference"
  | "run-output-prefix"
  | "render-geometry"
  | "shot-timeline"
  | "resolved-negative"
  | "package-default"
  /**
   * Composed by the lane when the render is admitted, from the Run's own
   * snapshot — not a value any client holds. Distinct from `package-default`
   * because the producer's cast, items and location DO determine it; it is
   * simply resolved later and elsewhere.
   */
  | "reference-sheet"
  | "uploaded-reference-sheet"
  /**
   * The cast member's TRAINED ADAPTER, recorded beside the Film shot's composed motion words (2026-11-20). Its own
   * source: a file the render loads, chosen by the shot's adapter rule (`filmShotAdapterLane`), not a dial.
   */
  | "trained-adapter"
  /*
   * The PREVIOUS clip's final frame, extracted by the lane when the render is
   * admitted. Same shape as `reference-sheet`: real, determined by the
   * producer's own choice, and simply resolved later than the panel paints.
   *
   * Added 2026-08-21. `referenceImage` bound `ready: input.keyframe !== null`,
   * so a `continue-from-last-frame` shot - which needs no keyframe, because the
   * handoff supplies its start frame and WINS over one if both exist - reported
   * an unfilled slot and `readyToQueue: false`. The producer got "Complete every
   * declared LTX slot before starting the Run" for a slot the server fills
   * itself at admission.
   */
  | "previous-clip-final-frame";

export interface LtxProjectedSlot {
  id: string;
  label: string;
  path: readonly (string | number)[];
  valueKind: WorkflowDeclaredSlot["valueKind"];
  description: string;
  binding:
    | {
        mode: "editable";
        control: LtxEditableSlotControl;
        value: string | number;
        ready: boolean;
        /**
         * OPTIONAL, and only on controls that carry a warning the label cannot.
         * The system variant has always had one; an editable dial usually needs
         * none. The speed knob does: its model card forbids speed wording in the
         * prompt, and its measured mapping is not the multiplier the number
         * looks like, so a bare "0.2" would mislead a producer twice over.
         */
        note?: string;
      }
    | {
        mode: "system";
        source: LtxSystemSlotSource;
        value: string;
        ready: boolean;
        note: string;
      };
}

export type LtxShotConfiguration =
  | {
      state: "ready";
      package: Extract<LtxShotWorkflowPackage, { state: "verified" }>;
      slots: readonly LtxProjectedSlot[];
      capabilityAudit: readonly LtxCapabilityAuditItem[];
      /** What this package's graph owns outright, phrased for a producer. */
      graphFacts: readonly string[];
      negativePromptEffect: ReturnType<typeof ltxShotPackageMetadata>["negativePromptEffect"];
      readyToQueue: boolean;
    }
  | {
      state: "unavailable" | "invalid";
      message: string;
      package: LtxShotWorkflowPackage;
    };

interface LtxShotBindingInput {
  projectSlug: string;
  shotLabel: string;
  prompt: string;
  seed: number;
  keyframe: ComfyRef | null;
  ingredientsReferenceSheet?: Shot["ingredientsReferenceSheet"];
  /** Current saved project references, resolved by the same rule as the worker. */
  msrReferences?: ReturnType<typeof msrCastReferences>;
  /**
   * The picture this take must END on: the next shot's keyframe (#172).
   *
   * Resolved by the CALLER with `journeySuccessor`, exactly as `msrReferences`
   * is resolved with `msrCastReferences` — this projection is deliberately not
   * given the project, so it cannot disagree with the worker about which shot
   * comes next.
   */
  endImage?: ComfyRef | null;
  /**
   * The song this take is cut to, and where on it the shot sits (`ltx25-a2v`).
   *
   * Resolved by the CALLER — `project.song` plus `shotSongSlice` over the
   * ordered shots — for exactly the reason `endImage` and `msrReferences` are:
   * this projection is not given the project, so it cannot disagree with the
   * worker about which seconds the render will actually read.
   *
   * `refusal` is the admission guard's own sentence (`ltxAudioSliceRefusal`),
   * passed in rather than re-derived, so the panel says the same thing the
   * enqueue will say instead of a second opinion about the same shot.
   */
  audioSlice?: {
    songName: string;
    startSeconds: number;
    endSeconds: number;
    refusal: string | null;
  } | null;
  /**
   * Does this shot open on the PREVIOUS clip's final frame?
   *
   * Optional and defaulting to false, so every existing caller is unchanged. The
   * caller decides it with `shouldUseJourneyHandoff` + `journeyPredecessor`,
   * which is what `prepareJourneyReference` asks at admission - so the panel and
   * the lane cannot disagree about whether a start frame exists.
   */
  opensFromPreviousClip?: boolean;
  /**
   * The trained adapter this shot's recorded words were composed for (`shot.film.draftInstructions.adapter`), for the
   * lane that loads one. Resolved by the CALLER for the reason `endImage` is: this projection is not given the project
   * or the registry. Absent or null on every other lane and shot.
   */
  adapter?: { readonly sha256: string; readonly subject: string; readonly trigger: string; readonly strength: number } | null;
  /**
   * Values only the 2.5 lane declares slots for. Required whenever the 2.5
   * package is projected: a missing one is a caller bug, and the projection
   * fails closed rather than showing the producer a value the render would not
   * receive.
   */
  ltx25?: {
    /** Post-budget render size — what the graph is actually sent, not the canvas. */
    renderWidth: number;
    renderHeight: number;
    canvasWidth: number;
    canvasHeight: number;
    fps: number;
    durationSeconds: number;
    negativePrompt: string;
    keyframeStrength: number;
    inputCompression: number;
    referenceLongestSide: number;
    /** Slow Motion Control only; absent means the package's own value. */
    speed?: number | null;
  };
}

type SlotSpec = {
  valueKind: WorkflowDeclaredSlot["valueKind"];
  path: readonly (string | number)[];
};

/**
 * The slot set each package must present, restated here independently of the
 * package module.
 *
 * This duplication is the point. The catalog manifest says what the package
 * declares; this says what the Cockpit is prepared to bind. If a package file is
 * edited and its slots move, the two disagree and the lane disables itself
 * instead of binding a value into a node that no longer means what it did.
 * Deriving these from the package would make the check agree with itself.
 */
/*
 * EXPORTED so a test can hold it against what each package actually declares.
 * The duplication is deliberate (see the note above); a silent divergence
 * between the two rosters disables a lane at render time, which is far too late
 * and far too quiet.
 */
export const EXPECTED_SLOT_SPECS_BY_PACKAGE: Record<LtxPackageId, Record<string, SlotSpec>> = withMasterEncodeRevisions<Record<string, SlotSpec>>({
  /*
   * Restated by hand like every other entry. The two-stage parent's roster plus
   * the two the song needs, at nodes the parent does not have — a fresh id band
   * rather than a rebind, because this fork ADDS an audio chain instead of
   * changing what an existing node means.
   */
  "ltx25-a2v": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    /*
     * On this lane `durationSeconds` sets the audio slice as well as the take:
     * ComfyMathExpression#1013 turns it into the frame count and #1302 derives
     * the trim back out of that, so there is deliberately NO second duration
     * slot for the song. Two numbers that must agree are two numbers that can
     * disagree.
     */
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    audioReference: { valueKind: "text", path: ["1300", "inputs", "audio"] },
    audioStartSeconds: { valueKind: "number", path: ["1301", "inputs", "start_index"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  "ltx25-ingredients-reference-only": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceSheet: { valueKind: "text", path: ["2000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1016", "inputs", "width"] },
    height: { valueKind: "integer", path: ["1016", "inputs", "height"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    icLoraStrength: { valueKind: "number", path: ["2001", "inputs", "strength_model"] },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  /*
   * Restated by hand like every other entry -- see the note above. The two
   * `msrReference*` paths are what make this lane different from every other
   * clip package: they bind PER-SUBJECT images that condition the whole take,
   * where `referenceImage` conditions frame 0 only.
   */
  "ltx25-msr-i2v": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    msrReference1: { valueKind: "text", path: ["1042", "inputs", "image"] },
    msrReference2: { valueKind: "text", path: ["1043", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1016", "inputs", "width"] },
    height: { valueKind: "integer", path: ["1016", "inputs", "height"] },
    /*
     * The fork kept every node from ltx25-i2v, so it keeps every one of its
     * slots too. Declaring only the ones the MSR mechanism adds left this roster
     * at nine while the package declared fourteen, and the lane correctly
     * disabled itself: "unexpected durationSeconds, fps, keyframeStrength,
     * inputCompression, referenceLongestSide". That disagreement is the whole
     * point of restating these by hand -- it caught a real omission the same day
     * it was introduced.
     */
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "number", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "number",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  "ltx25-msr-two-stage": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    msrReference1: { valueKind: "text", path: ["1142", "inputs", "image"] },
    msrReference2: { valueKind: "text", path: ["1143", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    /*
     * The fork kept every node from ltx25-i2v, so it keeps every one of its
     * slots too. Declaring only the ones the MSR mechanism adds left this roster
     * at nine while the package declared fourteen, and the lane correctly
     * disabled itself: "unexpected durationSeconds, fps, keyframeStrength,
     * inputCompression, referenceLongestSide". That disagreement is the whole
     * point of restating these by hand -- it caught a real omission the same day
     * it was introduced.
     */
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "number", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "number",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  // Restated by hand, deliberately — see the note above. width/height are the
  // The temporal lane keeps every bound node of its two-stage parent.
  "ltx25-i2v-two-stage-temporal": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  // ONLY paths that differ from ltx25-i2v: they bind the final-output primitives
  // because node 1016 holds this lane's half-resolution stage-1 latent.
  "ltx25-i2v-two-stage-bf16": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  "ltx25-i2v-two-stage": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  "ltx25-i2v-speed": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    /* The knob. 1.0 real time, 0.2 five times slow. */
    speed: { valueKind: "number", path: ["2202", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  /* Restated by hand like every other entry: the two-stage roster, then the adapter's two at node 2201. */
  "ltx25-i2v-two-stage-adapter": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
    adapter: { valueKind: "text", path: ["2201", "inputs", "lora_name"] },
    adapterStrength: { valueKind: "number", path: ["2201", "inputs", "strength_model"] },
  }),
  "ltx25-i2v-bridge": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1100", "inputs", "value"] },
    height: { valueKind: "integer", path: ["1101", "inputs", "value"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    /*
     * THE END FRAME, and the strengths that go with it. Both in-place nodes
     * carry two images, so `keyframeStrength` lives at a DIFFERENT path here
     * (`num_images.strength_1`) than on the two-stage parent, and the vendor's
     * flf2v uses 0.8 on each rather than the single-image lane's 0.7.
     */
    endImage: { valueKind: "text", path: ["1200", "inputs", "image"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "num_images.strength_1"] },
    endFrameStrength: { valueKind: "number", path: ["1017", "inputs", "num_images.strength_2"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    /*
     * AND THE END FRAME'S RESIZE, which is a SEPARATE node on this lane.
     * The template carries the vendor's 1536 on both 1010 and 1210 and the
     * vendor's flf2v treats the two images identically; binding only 1010 left
     * the frame the clip LANDS on downsampled, JPEG-simulated small and
     * upsampled back, so the landing read softer than the opening.
     */
    endReferenceLongestSide: {
      valueKind: "integer",
      path: ["1210", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  "ltx25-i2v": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1016", "inputs", "width"] },
    height: { valueKind: "integer", path: ["1016", "inputs", "height"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  "ltx25-i2v-cinemagraph": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1016", "inputs", "width"] },
    height: { valueKind: "integer", path: ["1016", "inputs", "height"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  // Restated independently of the package module, on purpose — see above. 1007
  // is positive and 1008 negative, identifiable only by which LTXVConditioning
  // port (node 1006) consumes them; binding them backwards still renders.
  "ltx25-ingredients": Object.freeze({
    prompt: { valueKind: "text", path: ["1007", "inputs", "text"] },
    negativePrompt: { valueKind: "text", path: ["1008", "inputs", "text"] },
    referenceSheet: { valueKind: "text", path: ["2000", "inputs", "image"] },
    referenceImage: { valueKind: "text", path: ["1000", "inputs", "image"] },
    seed: { valueKind: "integer", path: ["1025", "inputs", "noise_seed"] },
    width: { valueKind: "integer", path: ["1016", "inputs", "width"] },
    height: { valueKind: "integer", path: ["1016", "inputs", "height"] },
    durationSeconds: { valueKind: "number", path: ["1015", "inputs", "value"] },
    fps: { valueKind: "number", path: ["1014", "inputs", "value"] },
    icLoraStrength: {
      valueKind: "number",
      path: ["2001", "inputs", "strength_model"],
    },
    referenceLongestSide: {
      valueKind: "integer",
      path: ["1010", "inputs", "resize_type.longer_size"],
    },
    // Added in the SAME commit as the package declaration, and mandatory there.
    // This table is a shape check that runs BEFORE the binding try/catch: a
    // package declaring a slot this record omits fails with "the verified
    // Workflow Package no longer matches the 11-slot ltx25-ingredients Recipe",
    // which disables rendering rather than degrading it. Measured by probe, not
    // assumed. The two paths are the template's own, identical to ltx25-i2v's.
    keyframeStrength: { valueKind: "number", path: ["1017", "inputs", "strength"] },
    inputCompression: { valueKind: "integer", path: ["1018", "inputs", "img_compression"] },
    outputPrefix: { valueKind: "text", path: ["1001", "inputs", "filename_prefix"] },
  }),
  /*
   * The CRF-12 master-encode revisions inherit their lane's roster by
   * `withMasterEncodeRevisions`. That still checks something real: each
   * revision's package module declares its slots from its PARENT's module, and
   * this restated roster is held against them, so a revision whose template
   * moved a bound node would disagree here exactly as a lane would.
   */
});

/** Display metadata only; never part of a graph, source snapshot or receipt hash. */
export function ltxShotPackageMetadata(packageId: LtxPackageId) {
  const samplingStages = ltxPackageIsTwoStage(packageId) ? 2 : 1;
  return {
    mutableSlots: Object.keys(EXPECTED_SLOT_SPECS_BY_PACKAGE[packageId]),
    samplingStages,
    /* From the lane's configuration, so the temporal lane's CRF-12 revision doubles too. */
    outputFrameRateMultiplier: ltxMotionConfigurationForPackage(packageId)?.temporal2x ? 2 : 1,
    // Every currently registered package uses CFGGuider at 1. Tests compare
    // this display claim against each package's actual sampler connections.
    // A declared text slot proves binding, not effective negative guidance.
    negativePromptEffect: {
      state: "recorded-only" as const,
      guidance: 1,
      explanation: `Recorded with the Run, but not applied: guidance is fixed at 1 in ${samplingStages === 2 ? "both sampling stages" : "the single sampling stage"}, so the negative branch is dropped. Describe the shape and motion you want in the positive prompt.`,
    },
  };
}

function samePath(
  left: readonly (string | number)[],
  right: readonly (string | number)[],
): boolean {
  return left.length === right.length && left.every((part, index) => part === right[index]);
}

function displayRef(ref: ComfyRef): string {
  const relative = [ref.subfolder, ref.filename].filter(Boolean).join("/");
  return `${ref.type || "output"}:${relative}`;
}

function bindingFor(
  slot: WorkflowDeclaredSlot,
  input: LtxShotBindingInput,
  packageId: LtxPackageId,
): LtxProjectedSlot["binding"] {
  switch (slot.id) {
    case "msrReference1":
    case "msrReference2": {
      const index = slot.id === "msrReference1" ? 0 : 1;
      const reference = input.msrReferences?.[index];
      return {
        mode: "system",
        source: "cast-reference",
        value: reference ? displayRef(reference.ref) : "No saved subject reference",
        ready: !!reference,
        // These are saved PROJECT references. The worker stages them later;
        // the MSR receipt currently records filenames, not subject-image bytes.
        note: reference
          ? `${reference.descriptor?.name || reference.characterId}: ${reference.descriptor?.sourceArtifact?.ref ? "saved Source Artifact" : "legacy saved image"}, in cast slot ${index + 1}. This reference is staged when the Run starts. Recast the character to update the saved reference.`
          : "Cast two characters with saved reference images, or choose another clip lane. Recast a character to refresh a missing project reference.",
      };
    }
    case "prompt":
      return {
        mode: "editable",
        control: "prompt",
        value: input.prompt,
        ready: validatePromptText(input.prompt, "executable") === null,
      };
    case "referenceImage":
      if (!input.keyframe && input.opensFromPreviousClip) {
        return {
          mode: "system",
          source: "previous-clip-final-frame",
          value: "extracted at render time",
          ready: true,
          note: "This shot opens on the previous clip's final frame, so it needs no keyframe of its own. The lane extracts that frame when the render is admitted and freezes it as the Run's own input, with its SHA-256 and byte length, exactly as it would a keyframe.",
        };
      }
      return {
        mode: "system",
        source: "current-keyframe",
        value: input.keyframe ? displayRef(input.keyframe) : "No keyframe selected",
        ready: input.keyframe !== null,
        note: input.keyframe
          ? "This is the current keyframe candidate. Enqueue freezes a Run-owned input copy plus its SHA-256 and byte length; the worker rechecks those exact bytes before submission and adoption."
          : "Generate or select a keyframe before animation. The Cockpit binds it without exposing a filename text field.",
      };
    case "seed":
      return {
        mode: "editable",
        control: "seed",
        value: input.seed,
        ready:
          Number.isInteger(input.seed) && input.seed >= 0 && input.seed <= 2_147_483_647,
      };
    case "outputPrefix":
      return {
        mode: "system",
        source: "run-output-prefix",
        value: ltxReferenceOutputPrefix(
          { slug: input.projectSlug },
          { label: input.shotLabel },
        ),
        ready: input.projectSlug.length > 0 && input.shotLabel.trim().length > 0,
        note: "Derived from the project slug and saved shot label, then frozen into the Run snapshot.",
      };
    default:
      return ltx25BindingFor(slot, input, packageId);
  }
}

/** Slots only the 2.5 package declares. */
function ltx25BindingFor(
  slot: WorkflowDeclaredSlot,
  input: LtxShotBindingInput,
  packageId: LtxPackageId,
): LtxProjectedSlot["binding"] {
  const v = input.ltx25;
  if (!v) {
    throw new Error(
      `Declared Slot ${slot.id} needs LTX 2.5 render values the caller did not supply.`,
    );
  }
  switch (slot.id) {
    case "negativePrompt":
      // EDITABLE, not system-resolved.
      //
      // This was presented as a read-only system value whose note promised the
      // producer that "any shot override" reached the render — while the only
      // control that could set an override lived behind
      // PUBLIC_ALPHA_LEGACY_MOTION_ENABLED, a hardcoded `false`. So the slot was
      // bound, submitted, and permanently frozen at whatever the project preset
      // said when the shot was made. On 2.3 that was almost defensible: the
      // negative was baked into the graph and nothing a producer typed could
      // change it. On 2.5 it is a declared slot, so a per-shot negative is a
      // capability the model has and the panel simply did not offer.
      return {
        mode: "editable",
        control: "negativePrompt",
        value: v.negativePrompt,
        // A blank negative is legitimate — it means "no exclusions" — so this is
        // ready whatever the text, unlike the positive prompt which must be
        // executable.
        ready: true,
      };
    case "width":
    case "height": {
      const scaled =
        v.renderWidth !== v.canvasWidth || v.renderHeight !== v.canvasHeight;
      return {
        mode: "system",
        source: "render-geometry",
        value: String(slot.id === "width" ? v.renderWidth : v.renderHeight),
        ready: true,
        note: scaled
          ? `Scaled from the ${v.canvasWidth}x${v.canvasHeight} shot canvas to fit the render budget at the same aspect, then rounded to the multiple of 32 the latent requires. The canvas stays your framing reference; this is what the graph receives.`
          : "The shot canvas already fits the render budget, so it is sent unchanged.",
      };
    }
    case "durationSeconds":
      return {
        mode: "system",
        source: "shot-timeline",
        value: `${v.durationSeconds}s`,
        ready: v.durationSeconds > 0,
        note: "Your timeline duration, submitted to the graph. The frame count is derived in-graph from this and the frame rate.",
      };
    case "fps":
      return {
        mode: "system",
        source: "shot-timeline",
        value: `${v.fps}fps`,
        ready: v.fps > 0,
        note: "Drives conditioning, the video muxer and the frame-count expression together.",
      };
    case "keyframeStrength":
      return {
        mode: "editable",
        control: "keyframeStrength",
        value: v.keyframeStrength,
        ready: v.keyframeStrength >= 0 && v.keyframeStrength <= 1,
      };
    case "inputCompression":
      return {
        mode: "editable",
        control: "inputCompression",
        value: v.inputCompression,
        ready: Number.isInteger(v.inputCompression) && v.inputCompression >= 0,
      };
    case "referenceLongestSide":
      return {
        mode: "system",
        /*
         * "render-geometry", not "package-default", reusing the member the
         * width/height slots already carry. The lane binds
         * `max(1536, renderWidth, renderHeight)`, so this FOLLOWS the geometry
         * and only coincides with the blueprint constant at small budgets.
         * Reading it as a package default was how the panel came to print 1536
         * for renders that submit 1920.
         */
        source: "render-geometry",
        value: String(v.referenceLongestSide),
        ready: v.referenceLongestSide > 0,
        note: "Longest-side resize applied to the keyframe before conditioning. Follows the render geometry, with 1536 as a floor. Not a per-shot control.",
      };
    case "endReferenceLongestSide":
      /*
       * THE SAME VALUE AS THE START FRAME'S, deliberately reading the same
       * member rather than recomputing it. The bridge lane bound only the start
       * frame's resize, so the frame the clip LANDS on stayed at the template's
       * 1536: downsampled, JPEG-simulated small and upsampled back, arriving at
       * the right composition and visibly softer than the opening. Two
       * expressions that must agree are two expressions that can drift; one
       * member cannot.
       */
      return {
        mode: "system",
        source: "render-geometry",
        value: String(v.referenceLongestSide),
        ready: v.referenceLongestSide > 0,
        note: "Longest-side resize applied to the END frame, bound to the same value as the start frame's so the landing is as sharp as the opening. Not a per-shot control.",
      };
    case "referenceSheet":
      if (ltxPackageUsesReferenceOnly(packageId)) {
        const sheet = input.ingredientsReferenceSheet;
        const valid = !!sheet && sheet.version === 1 && /^[a-f0-9]{64}$/.test(sheet.sha256) && sheet.byteLength > 0
          && sheet.width === input.ltx25?.renderWidth && sheet.height === input.ltx25?.renderHeight;
        return {
          mode: "system", source: "uploaded-reference-sheet",
          value: sheet ? displayRef(sheet.ref) : "No saved reference sheet", ready: valid,
          note: !sheet ? "No reference sheet is saved for this retired experiment."
            : !valid ? "The saved sheet metadata does not match this Shot's geometry. Inspect the original Run receipt for the input used by that take."
              : `${sheet.width}×${sheet.height} saved sheet. The original Run receipt identifies the exact input used by that take.`,
        };
      }
      /*
       * RENDER-TIME SOURCED, AND DELIBERATELY NOT PREDICTED HERE.
       *
       * The sheet is not a file the producer picks. It is composed server-side at
       * admission by `buildSheetPanels` — the character's settled source image
       * first (panel 0 gets the hero region, which is what carried the face),
       * then its turnarounds, then item panels, then location panels, capped at
       * MAX_PANELS — and written under a name derived from the Run's own output
       * prefix by `ltxReferenceSheetInputName`. No value the client holds can
       * name that file.
       *
       * `ready: true` is a claim about the BINDING, not about the sheet: the slot
       * is bound, by the lane, from the Run's own snapshot. Whether the shot has
       * panels to compose is checked at admission with the resolved cast, the
       * settled character source and the location — none of which this projection
       * is given. Reporting a readiness flag from less information than the check
       * that actually decides is how a panel starts lying, which is the entire
       * class of bug this file has been correcting.
       */
      return {
        mode: "system",
        source: "reference-sheet",
        value: "composed at render time",
        ready: true,
        note: "This package conditions on a composite reference sheet rather than a single start frame. The lane builds it when the render is admitted, from the character's settled source and turnarounds first, then items, then the location, and refuses there if the shot resolves no panels.",
      };
    case "icLoraStrength":
      /*
       * DECLARED, AND HELD AT THE TEMPLATE'S OWN VALUE.
       *
       * Shown rather than hidden because the package declares it, and a declared
       * slot the panel omits is how a producer ends up believing a dial exists
       * somewhere else. It is NOT editable: there is no Shot field, no PATCH
       * allowlist entry, and the snapshot's craft parser is a closed two-key
       * whitelist, so making it a real control is a snapshot-schema change rather
       * than a UI one.
       *
       * The Ingredients card recommends starting at 1.0 and adjusting toward
       * ~1.4. We run the template's 1.0. That gap is stated in the note instead of
       * being silently implied by an inert control.
       */
      if (ltxPackageUsesReferenceOnly(packageId)) return {
        mode: "system",
        source: "package-default",
        value: String(LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES.icLoraStrength),
        ready: true,
        note: "Adapter strength held at this verified package’s value. Guide strength is separately fixed at 1.",
      };
      return {
        mode: "system",
        source: "package-default",
        value: "1.0",
        ready: true,
        note: "Reference-sheet adapter strength, held at the blueprint's value. The adapter card suggests starting here and adjusting toward ~1.4; making it a per-shot control needs a stored Shot field, not just a slider.",
      };
    case "endImage": {
      /*
       * THE END FRAME, and the reason this lane exists (§8at).
       *
       * `ready: false` when there is no successor, and the note says why in the
       * producer's terms rather than the resolver's. The two ways to have none
       * are a shot that is last in its scene and a next shot that has not been
       * keyframed yet, and they are different problems with different fixes, so
       * the message names both rather than saying "not available".
       */
      const end = input.endImage ?? null;
      return {
        mode: "system",
        source: "next-shot-keyframe",
        value: end ? end.filename : "no following shot to land on",
        ready: !!end,
        note: end
          ? "This take ends exactly on the next shot's opening image, so the cut is continuous. Conditioning both endpoints is the only measured way to set HOW FAR the camera travels (MEASURED_REFERENCE \u00a78at); write the action and leave the camera out of the words."
          : "Nothing to land on. A bridge needs a FOLLOWING shot in the same scene that already has a keyframe \u2014 either this is the last shot of its scene, or the next shot has not been keyframed yet. A scene boundary is a hard cut and is never bridged.",
      };
    }
    case "endFrameStrength":
      /*
       * Held at the vendor's flf2v value, like `icLoraStrength` above and for
       * the same reason: it is declared, so hiding it would have a producer
       * believe the dial lives elsewhere, and it is not editable, because there
       * is no Shot field and the snapshot craft parser is a closed whitelist.
       *
       * 0.8 on BOTH frames is the vendor's number, not the single-image lane's
       * 0.7 — the reference flf2v graph carries ["2", 0.8, 0.8, 0, -1].
       */
      return {
        mode: "system",
        source: "package-default",
        value: String(LTX25_I2V_BRIDGE_BLUEPRINT_DEFAULTS.endFrameStrength),
        ready: true,
        note: "How firmly the END frame governs the take, held at the vendor's first-and-last-frame value of 0.8 on both endpoints. The opening frame carries the same 0.8 here rather than the single-image lane's 0.7.",
      };
    case "audioReference": {
      /*
       * THE SONG, and the one row on this panel that can say a shot is not
       * renderable yet. `ready: false` carries the ADMISSION GUARD'S OWN
       * sentence, so a producer reads the same words here that the enqueue
       * would have thrown — the bridge's row invented its own phrasing and the
       * two have drifted ever since.
       */
      const audio = input.audioSlice ?? null;
      return {
        mode: "system",
        source: "project-song",
        value: audio && !audio.refusal ? audio.songName : "no song slice to cut to",
        ready: !!audio && !audio.refusal,
        note: audio && !audio.refusal
          ? `This take is generated against “${audio.songName}”, frozen through both stages, and carries that slice as its audio unchanged. The picture moves with the music rather than being cut to it afterwards.`
          : audio?.refusal
            ?? "No song slice. Attach a song to the project and place this shot on the timeline, or choose another motion method.",
      };
    }
    case "audioStartSeconds": {
      /*
       * Seconds, shown as a range rather than a start, because a start alone
       * tells a producer nothing about which bar they are on. The END is
       * derived — the graph snaps the frame count to 8k+1 and takes the trim
       * back out of it — so this is what will be READ, not what was asked for.
       */
      const audio = input.audioSlice ?? null;
      return {
        mode: "system",
        source: "project-song",
        value: audio ? `${audio.startSeconds.toFixed(2)}s – ${audio.endSeconds.toFixed(2)}s` : "—",
        ready: !!audio && !audio.refusal,
        note: audio
          ? "Where this shot sits on the track, from the cut itself — the same running-cursor rule the timeline draws. The end is derived from the rendered frame count, so the sound and the picture are the same length."
          : "This shot has no place on the timeline, so there is nothing to cut to.",
      };
    }
    case "speed": {
      /*
       * EDITABLE SINCE 2026-09-22, and only after a render proved the control
       * does something (8bk: 0.49/0.46 displacement against an asked 0.20, two
       * seeds, two instruments). Before that it was held at the package value on
       * purpose — a dial for an unmeasured amount is worse than no dial.
       *
       * What is still NOT established is the MAPPING. 0.2 is the only value with
       * a render behind it, so whether this knob is proportional or a single slow
       * mode that any value triggers is open, and the note says so rather than
       * implying a linear scale the measurements do not support.
       */
      const fallback = Number(LTX25_I2V_SPEED_SOURCE_SLOT_VALUES.speed);
      const value = v.speed ?? fallback;
      return {
        mode: "editable",
        control: "speed",
        value,
        ready: value > 0 && value <= 1,
        note: v.speed == null
          ? "Held at this package's value. The model's motion rate is fps / speed, and only the conditioning sees it: the take keeps its stated length and normal playback. Do NOT write \"slow motion\" or any speed wording in the motion prompt — the trained value alone drives it."
          : "The model's motion rate is fps / speed, and only the conditioning sees it: the take keeps its stated length and normal playback. Measured at 0.2 this lane delivers about half speed rather than a fifth (8bk), and no other value has been rendered, so treat the number as a direction rather than a multiplier. Do NOT write \"slow motion\" or any speed wording in the motion prompt.",
      };
    }
    case "adapter": {
      /*
       * THE TRAINED ADAPTER (2026-11-20). `ready: false` with the reason when the shot carries none: this lane renders
       * only the adapter a Film shot's words were composed for, and admission refuses it without one.
       */
      const adapter = input.adapter ?? null;
      return {
        mode: "system",
        source: "trained-adapter",
        value: adapter ? `${adapter.subject} · “${adapter.trigger}” · ${adapter.sha256.slice(0, 12)}` : "no trained adapter recorded",
        ready: !!adapter,
        note: adapter
          ? `Renders with ${adapter.subject}'s trained LoRA (cockpit/${adapter.sha256}.safetensors). Its trigger “${adapter.trigger}” is the subject of these motion words, put there when the Director composed them; nothing is added at queue time. Admission checks the adapter is still available; if it was retired, revoked or replaced, the shot's words must be proposed again.`
          : "This lane renders only a Film shot whose words were composed for a cast member's trained adapter. Propose the shot again, or render it on the two-stage lane.",
      };
    }
    case "adapterStrength": {
      const adapter = input.adapter ?? null;
      return {
        mode: "system",
        source: "trained-adapter",
        value: adapter ? String(adapter.strength) : "—",
        ready: !!adapter,
        note: "The adapter's strength on both stages, held at 1: the strength her adapter was measured at (MEASURED_REFERENCE §8cp). Not a per-shot dial.",
      };
    }
    default:
      throw new Error(`The LTX Recipe has no binding for Declared Slot ${slot.id}.`);
  }
}

/**
 * Bind the exact sovereign package slots to the current shot Recipe. The
 * package owns which slots exist and their order; this adapter owns where each
 * value comes from. Any mismatch disables the lane instead of hiding a delta.
 */
export function projectLtxShotConfiguration(
  workflowPackage: LtxShotWorkflowPackage,
  input: LtxShotBindingInput,
): LtxShotConfiguration {
  if (workflowPackage.state !== "verified") {
    return {
      state: "unavailable",
      message: workflowPackage.message,
      package: workflowPackage,
    };
  }

  const specs = EXPECTED_SLOT_SPECS_BY_PACKAGE[workflowPackage.id];
  if (!specs) {
    return {
      state: "invalid",
      message: `No Cockpit binding Recipe is registered for Workflow Package "${workflowPackage.id}".`,
      package: workflowPackage,
    };
  }
  const expectedIds = Object.keys(specs);
  const observedIds = workflowPackage.declaredSlots.map((slot) => slot.id);
  const uniqueIds = new Set(observedIds);
  const missing = expectedIds.filter((id) => !uniqueIds.has(id));
  const unexpected = observedIds.filter((id) => !(id in specs));
  const duplicates = observedIds.filter((id, index) => observedIds.indexOf(id) !== index);
  const wrongKinds = workflowPackage.declaredSlots.filter(
    (slot) => slot.id in specs && slot.valueKind !== specs[slot.id].valueKind,
  );
  const wrongPaths = workflowPackage.declaredSlots.filter(
    (slot) => slot.id in specs && !samePath(slot.path, specs[slot.id].path),
  );

  if (
    workflowPackage.declaredSlots.length !== expectedIds.length ||
    missing.length > 0 ||
    unexpected.length > 0 ||
    duplicates.length > 0 ||
    wrongKinds.length > 0 ||
    wrongPaths.length > 0
  ) {
    const reasons = [
      missing.length ? `missing ${missing.join(", ")}` : "",
      unexpected.length ? `unexpected ${unexpected.join(", ")}` : "",
      duplicates.length ? `duplicated ${[...new Set(duplicates)].join(", ")}` : "",
      wrongKinds.length
        ? `wrong value kind for ${wrongKinds.map((slot) => slot.id).join(", ")}`
        : "",
      wrongPaths.length
        ? `wrong graph path for ${wrongPaths.map((slot) => slot.id).join(", ")}`
        : "",
    ].filter(Boolean);
    return {
      state: "invalid",
      message: `The verified Workflow Package no longer matches the ${expectedIds.length}-slot ${workflowPackage.id} Recipe${
        reasons.length ? `: ${reasons.join("; ")}` : ""
      }. Rendering is disabled until the Recipe is updated deliberately.`,
      package: workflowPackage,
    };
  }

  try {
    /*
     * The two-stage lane's /64 rule, surfaced BEFORE the producer presses Start
     * render rather than as a 409 afterwards. Same rule the lane enforces
     * (`render-stage-server.ts`), from the same pure function, so the panel and
     * the refusal cannot disagree.
     */
    const twoStageRefusal =
      ltxPackageIsTwoStage(workflowPackage.id) && input.ltx25
        ? ltxTwoStageGeometryRefusal(input.ltx25.renderWidth, input.ltx25.renderHeight, {
            width: input.ltx25.canvasWidth,
            height: input.ltx25.canvasHeight,
          })
        : null;
    const slots = workflowPackage.declaredSlots.map((slot) => {
      const binding = bindingFor(slot, input, workflowPackage.id);
      // Mark the two geometry slots as the thing standing in the way, so the
      // panel points at the field a producer can actually change.
      return twoStageRefusal && (slot.id === "width" || slot.id === "height")
        ? { ...slot, path: [...slot.path], binding: { ...binding, ready: false, note: twoStageRefusal } }
        : { ...slot, path: [...slot.path], binding };
    });
    return {
      state: "ready",
      package: workflowPackage,
      slots,
      capabilityAudit: ltxShotCapabilityAudit(workflowPackage.id),
      graphFacts: LTX_SHOT_GRAPH_FACTS[workflowPackage.id],
      negativePromptEffect: ltxShotPackageMetadata(workflowPackage.id).negativePromptEffect,
      readyToQueue: !ltxPackageRetirementReason(workflowPackage.id) && slots.every((slot) => slot.binding.ready),
    };
  } catch (error) {
    return {
      state: "invalid",
      message: error instanceof Error ? error.message : "The LTX Recipe is invalid.",
      package: workflowPackage,
    };
  }
}
