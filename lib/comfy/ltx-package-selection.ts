/** Exact graph IDs remain readable for existing pins, Runs and receipts.
 * Artist choices resolve through the capability mapping below. Current graph
 * and adapter evidence: docs/LTX_2_5_REFERENCE.md.
 */
export const LTX_PACKAGE_ID = "ltx25-i2v" as const;

export const LTX_INGREDIENTS_PACKAGE_ID = "ltx25-ingredients" as const;
export { LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID } from "./ltx25-ingredients-reference-only-package";
import { workflowPackageRunsOn, workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID } from "./ltx25-ingredients-reference-only-package";

export const LTX_TWO_STAGE_PACKAGE_ID = "ltx25-i2v-two-stage" as const;

/** Official BF16 distilled two-stage. Spark-only explicit pin; no machine's default (it OOMs on the GB10 beside BF16 Gemma). */
export const LTX_TWO_STAGE_BF16_PACKAGE_ID = "ltx25-i2v-two-stage-bf16" as const;

export const LTX_MSR_PACKAGE_ID = "ltx25-msr-i2v" as const;

export const LTX_MSR_TWO_STAGE_PACKAGE_ID = "ltx25-msr-two-stage" as const;

export const LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID = "ltx25-i2v-two-stage-temporal" as const;

/** The Creative Lab Cinemagraph LoRA on the single-stage I2V graph (2026-09-14). DGX Spark only. */
export const LTX_CINEMAGRAPH_PACKAGE_ID = "ltx25-i2v-cinemagraph" as const;
export const LTX_SPEED_PACKAGE_ID = "ltx25-i2v-speed" as const;
export const LTX_BRIDGE_PACKAGE_ID = "ltx25-i2v-bridge" as const;

/** The song drives the picture: the two-stage graph with the audio latent GIVEN and frozen. DGX Spark only. */
export const LTX_A2V_PACKAGE_ID = "ltx25-a2v" as const;

/*
 * THE SHOT LANE WITH A TRAINED ADAPTER (2026-11-20, #181 Phase 9): `ltx25-i2v-two-stage` plus one registered adapter
 * on both guiders (lib/comfy/ltx25-i2v-two-stage-adapter-package.ts). DGX Spark only. Never a menu choice: its triple
 * is the two-stage lane's and it is listed after it, so `resolveLtxMotionConfiguration` never returns it. A Film shot
 * reaches it through ONE rule, `filmShotAdapterLane` (lib/projects/film-adapter-lane.ts), whose recorded adapter the
 * build pins it from.
 */
export const LTX_TWO_STAGE_ADAPTER_PACKAGE_ID = "ltx25-i2v-two-stage-adapter" as const;

/*
 * THE SPARK MASTER-ENCODE REVISIONS (2026-09-26). Each is its parent's graph
 * byte for byte except SaveVideo, which re-encodes H.264 at CRF 12 instead of
 * leaving `codec: auto` to x264's CRF-23 default. Same lane, same slots, same
 * weights; a different first-generation master. DGX Spark only, and never a
 * menu choice: the host resolver below selects them, and only when the
 * server's encode switch asks (COCKPIT_ENCODE_PROFILE=spark-master). They are
 * NOT the Spark's default: no Spark render has been measured on one yet.
 */
export const LTX_TWO_STAGE_CRF12_PACKAGE_ID = "ltx25-i2v-two-stage-crf12" as const;
export const LTX_BRIDGE_CRF12_PACKAGE_ID = "ltx25-i2v-bridge-crf12" as const;
export const LTX_SPEED_CRF12_PACKAGE_ID = "ltx25-i2v-speed-crf12" as const;
export const LTX_A2V_CRF12_PACKAGE_ID = "ltx25-a2v-crf12" as const;
export const LTX_CINEMAGRAPH_CRF12_PACKAGE_ID = "ltx25-i2v-cinemagraph-crf12" as const;
export const LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID = "ltx25-i2v-two-stage-temporal-crf12" as const;
/* The trained-adapter shot lane's revision (2026-11-20): an adapter shot on the opted-in Spark saves at CRF 12 like its film. */
export const LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID = "ltx25-i2v-two-stage-adapter-crf12" as const;

export const LTX_PACKAGE_IDS = Object.freeze([
  LTX_PACKAGE_ID,
  LTX_INGREDIENTS_PACKAGE_ID,
  LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  LTX_TWO_STAGE_BF16_PACKAGE_ID,
  LTX_MSR_PACKAGE_ID,
  LTX_MSR_TWO_STAGE_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID,
  LTX_CINEMAGRAPH_PACKAGE_ID,
  LTX_SPEED_PACKAGE_ID,
  LTX_BRIDGE_PACKAGE_ID,
  LTX_A2V_PACKAGE_ID,
  /* After the two-stage lane, whose capability triple it shares: no menu can return it. */
  LTX_TWO_STAGE_ADAPTER_PACKAGE_ID,
  /*
   * LAST, and that is load-bearing: `resolveLtxMotionConfiguration` picks with
   * `.find()`, so a revision listed after its parent can never be what a menu
   * saves. A pin names the LANE; `ltxPackageForHost` picks the revision.
   */
  LTX_TWO_STAGE_CRF12_PACKAGE_ID,
  LTX_BRIDGE_CRF12_PACKAGE_ID,
  LTX_SPEED_CRF12_PACKAGE_ID,
  LTX_A2V_CRF12_PACKAGE_ID,
  LTX_CINEMAGRAPH_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID,
] as const);

export type LtxPackageId = (typeof LTX_PACKAGE_IDS)[number];

/** Every master-encode revision, keyed by the lane it re-encodes. */
export const LTX_MASTER_ENCODE_REVISION_BY_LANE = Object.freeze({
  [LTX_TWO_STAGE_PACKAGE_ID]: LTX_TWO_STAGE_CRF12_PACKAGE_ID,
  [LTX_BRIDGE_PACKAGE_ID]: LTX_BRIDGE_CRF12_PACKAGE_ID,
  [LTX_SPEED_PACKAGE_ID]: LTX_SPEED_CRF12_PACKAGE_ID,
  [LTX_A2V_PACKAGE_ID]: LTX_A2V_CRF12_PACKAGE_ID,
  [LTX_CINEMAGRAPH_PACKAGE_ID]: LTX_CINEMAGRAPH_CRF12_PACKAGE_ID,
  [LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID]: LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID,
  [LTX_TWO_STAGE_ADAPTER_PACKAGE_ID]: LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID,
} as const);

export type LtxMasterEncodeLaneId = keyof typeof LTX_MASTER_ENCODE_REVISION_BY_LANE;
export type LtxMasterEncodeRevisionId = (typeof LTX_MASTER_ENCODE_REVISION_BY_LANE)[LtxMasterEncodeLaneId];
/** A package a producer or the Director can pin: every id except the host-selected revisions. */
export type LtxLanePackageId = Exclude<LtxPackageId, LtxMasterEncodeRevisionId>;

/**
 * How a machine saves the clips it renders.
 *
 *   codec-default  SaveVideo `codec: auto`, which leaves libx264 at its own
 *                  CRF 23 / preset medium. What every clip has been until now,
 *                  and what the RTX 5090 keeps.
 *   crf12          The lane's master-encode revision: H.264 High, 8-bit 4:2:0,
 *                  CRF 12. Browsers still play it; CRF 0 would not (x264
 *                  switches to High 4:4:4 Predictive).
 */
export type LtxMasterEncode = "codec-default" | "crf12";

/**
 * What a Run saves when the caller names no encode: `codec-default` on EVERY
 * machine, the DGX Spark included (corrected 2026-09-26). The CRF-12
 * revisions first shipped as the Spark's default before one Spark render had
 * used them; the audit's plan was to measure first. Only the server's switch
 * (lib/system/hardware/encode-profile.ts) can ask for `crf12`, and only on the
 * Spark.
 */
export const LTX_MASTER_ENCODE_DEFAULT: LtxMasterEncode = "codec-default";

/** The lane a package renders: a master-encode revision answers its parent; every other id answers itself. */
export function ltxPackageLane(packageId: LtxPackageId): LtxLanePackageId {
  for (const [lane, revision] of Object.entries(LTX_MASTER_ENCODE_REVISION_BY_LANE)) {
    if (revision === packageId) return lane as LtxLanePackageId;
  }
  return packageId as LtxLanePackageId;
}

export function ltxPackageIsMasterEncodeRevision(packageId: unknown): packageId is LtxMasterEncodeRevisionId {
  return Object.values(LTX_MASTER_ENCODE_REVISION_BY_LANE).includes(packageId as LtxMasterEncodeRevisionId);
}

/**
 * The exact package a Run on this machine executes for a lane.
 *
 * With no machine named this is the identity: every client-side question
 * (which capability, which size, which inputs) is about the LANE, and a
 * revision answers every one of them exactly as its parent does. With a
 * machine named, a lane that has a master-encode revision resolves to it when
 * `masterEncode` asks for CRF 12 and the revision runs there. The RTX 5090
 * never runs one, so its packages are untouched. `masterEncode` is the switch
 * the server passes (COCKPIT_ENCODE_PROFILE); absent means
 * `LTX_MASTER_ENCODE_DEFAULT`, which is the lane.
 *
 * A pin names the LANE even when it spells a revision: a stored
 * `ltx25-i2v-two-stage-crf12` is the two-stage lane, so the switch turns it back
 * to CRF 23 like every other pin, and on the 5090 it renders the 5090's own
 * two-stage package instead of refusing a Spark-only one.
 */
export function ltxPackageForHost(
  packageId: LtxPackageId,
  hardwareProfileId: string | null | undefined,
  masterEncode: LtxMasterEncode = LTX_MASTER_ENCODE_DEFAULT,
): LtxPackageId {
  if (typeof hardwareProfileId !== "string") return packageId;
  const lane = ltxPackageLane(packageId);
  if (masterEncode !== "crf12") return lane;
  const revision = (LTX_MASTER_ENCODE_REVISION_BY_LANE as Readonly<Record<string, LtxPackageId>>)[lane];
  return revision && workflowPackageRunsOn(revision, hardwareProfileId) ? revision : lane;
}

export type LtxMotionCapability = "animate" | "multi-subject" | "reference-sheet" | "reference-only" | "cinemagraph" | "slow-motion" | "bridge" | "audio-to-video";
export type LtxMotionOutputSize = "native" | "upscaled";
export interface LtxMotionConfiguration {
  readonly capability: LtxMotionCapability;
  readonly outputSize: LtxMotionOutputSize;
  readonly temporal2x: boolean;
}

export const LTX_MOTION_CAPABILITIES = Object.freeze([
  { id: "animate", label: "Animate opening image", description: "Animate the adopted still." },
  { id: "multi-subject", label: "Two subject references (experimental)", description: "Animate with two separately frozen cast reference images." },
  { id: "reference-sheet", label: "Reference sheet (advanced experimental)", description: "Animate with a composite sheet of one cast member's reference views." },
  {
    id: "slow-motion",
    label: "Slow motion (DGX Spark)",
    /*
     * The first QUANTITATIVE motion control offered here. Every other method
     * takes words; this one takes a NUMBER, which matters because §8r/§8v
     * measured a camera move's magnitude being ignored and §8bi measured a
     * multishot's timing being ignored. Lightricks trained the speed value in,
     * so the amount arrives as conditioning.
     *
     * The card is explicit that there is NO trigger word and that speed wording
     * must stay OUT of the prompt — the value alone drives it — which is why the
     * description below tells the producer to write an ordinary motion sentence.
     */
    description: "Physical action rendered as high-speed-camera slow motion, while the take keeps its length and normal playback. Currently fixed at five times slow; the amount is not a per-shot dial yet. Write an ordinary motion sentence and do NOT write \"slow motion\" or any speed wording — the trained value drives it, not the words.",
  },
  {
    id: "bridge",
    label: "Bridge to the next shot (DGX Spark)",
    /*
     * THE ONLY MEASURED ANSWER TO MAGNITUDE ON THIS STACK.
     *
     * Every camera finding here says a move is obeyed as a DIRECTION and its
     * AMOUNT is invented (8r, 8v-ii, 8af, 8an). 8at then measured the cure:
     * conditioning the LAST frame on a picture, with no camera words at all,
     * landed a wide at 39px against a 37px target and a close-up at 363px
     * against 376px. Magnitude was never uncontrollable — it was never
     * controllable by LANGUAGE.
     *
     * The end frame is the NEXT SHOT'S KEYFRAME, so the clip lands exactly
     * where the next one opens. That costs no render and no new storage, and it
     * is what makes a cut continuous instead of abrupt.
     */
    description: "The take ends exactly on the next shot's opening image, so the cut is continuous. Needs a following shot in the same scene that already has a keyframe; a scene boundary is a hard cut and is never bridged. This is the only control here that sets HOW FAR the camera travels rather than only which way \u2014 write the action, not the camera.",
  },
  { id: "cinemagraph", label: "Cinemagraph (DGX Spark)", description: "The still stays frozen while one element moves in a seamless loop: water, neon, light, rain. The camera is locked off and no person moves. The motion words must include CINEMAGRAPH_MOTION and say what moves and what stays still." },
  {
    id: "audio-to-video",
    label: "Cut to the song (DGX Spark)",
    /*
     * THE ONE LANE IN WHICH THE MUSIC IS AN INPUT.
     *
     * This is a music-video cockpit, and until now the song reached the
     * timeline, the animatic and the export and never reached a render. The
     * shot's own `audioStart`/`audioEnd` over `Project.song` ARE this lane's
     * slice — no new producer control, no new number to keep in step.
     *
     * The audio is given rather than generated: encoded, concatenated to the
     * video latent and noise-masked to ZERO through both stages, so the model
     * samples picture against fixed sound. The muxed track is the trimmed
     * waveform itself, not a decode of anything the model made.
     *
     * Needs a song on the project and the shot placed on the timeline. A shot
     * with no slice refuses at bind time rather than rendering against the top
     * of the track.
     */
    description: "The take is generated against its own slice of the project's song, so the picture moves with the music instead of being cut to it afterwards. Needs a song attached and this shot placed on the timeline; the shot's own audio range is the slice. The clip carries that slice as its audio, unchanged.",
  },
] as const);

/** The motion methods this machine renders: a method is offered when one of its graphs runs here. */
export function ltxMotionCapabilitiesOn(hardwareProfileId: string | null | undefined): readonly LtxMotionCapability[] {
  return LTX_MOTION_CAPABILITIES
    .filter((method) => LTX_PACKAGE_IDS.some((id) => MOTION_PACKAGE_CONFIGURATIONS[id].capability === method.id
      && ltxPackageRetirementReason(id) === null
      && workflowPackagesHostRefusal(id, [id], hardwareProfileId) === null))
    .map((method) => method.id);
}

/** Retirement affects new choices and Runs; exact historical pins still decode. */
export function ltxPackageRetirementReason(packageId: unknown): string | null {
  return packageId === LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID
    ? "Reference-only Ingredients is a retired experiment. Existing clips and inputs remain available for review. Choose another motion method before generating."
    : null;
}

/** One closed mapping owns menu selection and size changes. No entry means the
 * combination has no supported graph; it must not fall back to another family.
 */
const MOTION_PACKAGE_CONFIGURATIONS: Readonly<Record<LtxPackageId, LtxMotionConfiguration>> = Object.freeze({
  [LTX_SPEED_PACKAGE_ID]: { capability: "slow-motion", outputSize: "upscaled", temporal2x: false },
  [LTX_BRIDGE_PACKAGE_ID]: { capability: "bridge", outputSize: "upscaled", temporal2x: false },
  /*
   * Its OWN capability, and that is not cosmetic. `resolveLtxMotionConfiguration`
   * picks with `LTX_PACKAGE_IDS.find()`, so a lane whose
   * {capability, outputSize, temporal2x} triple repeats one listed earlier is
   * structurally unreachable — `ltx25-i2v-two-stage-bf16` has seven references
   * and cannot be returned by anything, for exactly that reason.
   */
  [LTX_A2V_PACKAGE_ID]: { capability: "audio-to-video", outputSize: "upscaled", temporal2x: false },
  [LTX_PACKAGE_ID]: { capability: "animate", outputSize: "native", temporal2x: false },
  [LTX_TWO_STAGE_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: false },
  [LTX_TWO_STAGE_BF16_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: false },
  /* The two-stage lane's own triple, on purpose: it animates the opening image exactly as that lane does, with one
   * adapter more. Listed after it in LTX_PACKAGE_IDS, so the menu's `.find()` never returns it (the BF16 precedent). */
  [LTX_TWO_STAGE_ADAPTER_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: false },
  [LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: true },
  [LTX_MSR_PACKAGE_ID]: { capability: "multi-subject", outputSize: "native", temporal2x: false },
  [LTX_MSR_TWO_STAGE_PACKAGE_ID]: { capability: "multi-subject", outputSize: "upscaled", temporal2x: false },
  [LTX_INGREDIENTS_PACKAGE_ID]: { capability: "reference-sheet", outputSize: "native", temporal2x: false },
  [LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID]: { capability: "reference-only", outputSize: "native", temporal2x: false },
  [LTX_CINEMAGRAPH_PACKAGE_ID]: { capability: "cinemagraph", outputSize: "native", temporal2x: false },
  /* A master-encode revision IS its lane; only SaveVideo differs. Listed after
   * every parent in LTX_PACKAGE_IDS, so no menu triple can return one. */
  [LTX_TWO_STAGE_CRF12_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: false },
  [LTX_BRIDGE_CRF12_PACKAGE_ID]: { capability: "bridge", outputSize: "upscaled", temporal2x: false },
  [LTX_SPEED_CRF12_PACKAGE_ID]: { capability: "slow-motion", outputSize: "upscaled", temporal2x: false },
  [LTX_A2V_CRF12_PACKAGE_ID]: { capability: "audio-to-video", outputSize: "upscaled", temporal2x: false },
  [LTX_CINEMAGRAPH_CRF12_PACKAGE_ID]: { capability: "cinemagraph", outputSize: "native", temporal2x: false },
  [LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: true },
  [LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID]: { capability: "animate", outputSize: "upscaled", temporal2x: false },
});

/** Decode the exact package. Unknown pins remain unknown at this display seam. */
export function ltxMotionConfigurationForPackage(packageId: unknown): LtxMotionConfiguration | null {
  return isLtxPackageId(packageId) ? { ...MOTION_PACKAGE_CONFIGURATIONS[packageId] } : null;
}

export type LtxMotionConfigurationResolution =
  | { readonly ok: true; readonly packageId: LtxPackageId }
  | { readonly ok: false; readonly reason: string };

export function resolveLtxMotionConfiguration(input: LtxMotionConfiguration): LtxMotionConfigurationResolution {
  if (input.capability === "reference-only") {
    return { ok: false, reason: ltxPackageRetirementReason(LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID)! };
  }
  const packageId = LTX_PACKAGE_IDS.find((id) => {
    const configuration = MOTION_PACKAGE_CONFIGURATIONS[id];
    return configuration.capability === input.capability
      && configuration.outputSize === input.outputSize
      && configuration.temporal2x === input.temporal2x;
  });
  if (packageId) return { ok: true, packageId };
  if (input.capability === "reference-sheet") {
    return { ok: false, reason: "Reference sheet supports Native output without temporal 2x. Change those options explicitly to use this capability." };
  }
  if (input.capability === "cinemagraph") {
    return { ok: false, reason: "Cinemagraph renders at Native size without temporal 2x. Change those options explicitly to use it." };
  }
  if (input.capability === "bridge") {
    /* Upscaled only: the lane is a two-stage fork and the vendor's flf2v applies
     * its two in-place guides to BOTH the empty and the upscaled latent. */
    return { ok: false, reason: "Bridge renders at Upscaled size without temporal 2x. Change those options explicitly to use it." };
  }
  if (input.capability === "audio-to-video") {
    /* Upscaled only, for the parent's reason: this is a two-stage fork and the
     * frozen audio is re-concatenated onto the UPSCALED latent for stage 2. */
    return { ok: false, reason: "Cut to the song renders at Upscaled size without temporal 2x. Change those options explicitly to use it." };
  }
  if (input.capability === "slow-motion") {
    /*
     * Upscaled only, and deliberately. The speed LoRA patches BOTH samplers
     * because stage 2 re-noises the whole clip from sigma 0.85 and would
     * otherwise re-sample the trained motion away; a native single-stage lane
     * has no second sampler to patch and no measured result behind it.
     */
    return { ok: false, reason: "Slow motion renders at Upscaled size without temporal 2x. Change those options explicitly to use it." };
  }
  if (input.capability === "multi-subject" && input.temporal2x) {
    return { ok: false, reason: "Two subject references has no temporal 2x graph. Turn temporal 2x off explicitly to use this capability." };
  }
  if (input.capability === "animate" && input.temporal2x && input.outputSize === "native") {
    return { ok: false, reason: "Temporal 2x requires Upscaled output. Change the output size or turn temporal 2x off explicitly." };
  }
  return { ok: false, reason: "This motion capability and output combination is not supported." };
}

/** Supported internal graphs, not six separate artist-facing choices. */
export const LTX_OFFERED_PACKAGE_IDS = Object.freeze([
  LTX_PACKAGE_ID,
  LTX_INGREDIENTS_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  LTX_MSR_PACKAGE_ID,
  LTX_MSR_TWO_STAGE_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID,
] as const);

export const LTX_PACKAGE_LABELS: Readonly<Record<LtxPackageId, string>> =
  Object.freeze({
    [LTX_PACKAGE_ID]: "LTX 2.5",
    [LTX_INGREDIENTS_PACKAGE_ID]: "LTX 2.5 · Ingredients (candidate)",
    [LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID]: "LTX 2.5 · reference-only Ingredients (retired experiment)",
    [LTX_TWO_STAGE_PACKAGE_ID]: "LTX 2.5 · two-stage (candidate)",
    [LTX_TWO_STAGE_BF16_PACKAGE_ID]: "LTX 2.5 · two-stage BF16 (Spark)",
    [LTX_MSR_PACKAGE_ID]: "LTX 2.5 · multi-subject reference (candidate)",
    [LTX_MSR_TWO_STAGE_PACKAGE_ID]: "LTX 2.5 · multi-subject, two-stage (candidate)",
    [LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID]: "LTX 2.5 · two-stage + temporal 2x (candidate)",
    [LTX_CINEMAGRAPH_PACKAGE_ID]: "LTX 2.5 · Cinemagraph (Spark, candidate)",
    [LTX_SPEED_PACKAGE_ID]: "LTX 2.5 · two-stage + slow motion (Spark, candidate)",
    [LTX_BRIDGE_PACKAGE_ID]: "LTX 2.5 · two-stage + first-and-last frame (Spark, candidate)",
    [LTX_A2V_PACKAGE_ID]: "LTX 2.5 · two-stage + audio-to-video (Spark, candidate)",
    [LTX_TWO_STAGE_ADAPTER_PACKAGE_ID]: "LTX 2.5 · two-stage + trained adapter (Spark, candidate)",
    [LTX_TWO_STAGE_CRF12_PACKAGE_ID]: "LTX 2.5 · two-stage, CRF 12 master (Spark)",
    [LTX_BRIDGE_CRF12_PACKAGE_ID]: "LTX 2.5 · two-stage + first-and-last frame, CRF 12 master (Spark)",
    [LTX_SPEED_CRF12_PACKAGE_ID]: "LTX 2.5 · two-stage + slow motion, CRF 12 master (Spark)",
    [LTX_A2V_CRF12_PACKAGE_ID]: "LTX 2.5 · two-stage + audio-to-video, CRF 12 master (Spark)",
    [LTX_CINEMAGRAPH_CRF12_PACKAGE_ID]: "LTX 2.5 · Cinemagraph, CRF 12 master (Spark)",
    [LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID]: "LTX 2.5 · two-stage + temporal 2x, CRF 12 master (Spark)",
    [LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID]: "LTX 2.5 · two-stage + trained adapter, CRF 12 master (Spark)",
  });

export const LTX_PACKAGE_LABEL = LTX_PACKAGE_LABELS[LTX_PACKAGE_ID];

export function isLtxPackageId(value: unknown): value is LtxPackageId {
  return typeof value === "string"
    && (LTX_PACKAGE_IDS as readonly string[]).includes(value);
}

export function ltxPackageUsesReferenceSheet(packageId: LtxPackageId): boolean {
  return ltxMotionConfigurationForPackage(packageId)?.capability === "reference-sheet";
}

/** This versioned method uses a sheet as its only image input, never frame 0. */
export function ltxPackageUsesReferenceOnly(packageId: string): boolean {
  return packageId === LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID;
}

/** Spatial upscale/refinement topology, including MSR and temporal variants. */
export function ltxPackageIsTwoStage(packageId: string): boolean {
  return ltxMotionConfigurationForPackage(packageId)?.outputSize === "upscaled";
}

/** Does this lane condition on a CLOSING frame as well as an opening one (#172)?
 * Keyed off the capability, like `ltxPackageBindsAudio`, so the bridge lane's
 * master-encode revision answers exactly as the bridge does. */
export function ltxPackageBindsEndImage(packageId: LtxPackageId): boolean {
  return ltxMotionConfigurationForPackage(packageId)?.capability === "bridge";
}

/**
 * Does this lane take a slice of the project's SONG as an input?
 *
 * Mirrors `ltxPackageBindsEndImage`: one lane, one question, asked wherever a
 * caller has to decide whether to stage a second input file and freeze a slice.
 * Keyed off the capability rather than the id so a later A2V variant inherits
 * the answer instead of needing every call site edited.
 */
export function ltxPackageBindsAudio(packageId: LtxPackageId): boolean {
  return ltxMotionConfigurationForPackage(packageId)?.capability === "audio-to-video";
}

/**
 * Does this lane load a trained adapter (a registered LoRA) the Run binds, on node 2201? One lane today, the shot
 * lane's adapter fork, and its CRF-12 master-encode revision, which IS that lane (`ltxPackageLane`): asked wherever a
 * caller must freeze, bind or verify that adapter, so an adapter shot the opted-in Spark saves at CRF 12 is held to
 * exactly the same adapter rules as the lane.
 */
export function ltxPackageBindsAdapter(packageId: unknown): boolean {
  return isLtxPackageId(packageId) && ltxPackageLane(packageId) === LTX_TWO_STAGE_ADAPTER_PACKAGE_ID;
}

export function ltxPackageUsesMsrReferences(packageId: LtxPackageId): boolean {
  return ltxMotionConfigurationForPackage(packageId)?.capability === "multi-subject";
}

/** Compatibility projection for existing Shot editors; new still and motion
 * authoring have separate owners. This does not choose a still recipe.
 */
export function ltxShotUsesSeparatedPrompts(input: {
  readonly motionPrompt?: string | null;
  readonly ltxPackageId: LtxPackageId;
  readonly shotHasCast?: boolean;
}): boolean {
  if (input.motionPrompt !== undefined && input.motionPrompt !== null) return true;
  if (input.shotHasCast) return true;
  return ltxPackageUsesReferenceSheet(input.ltxPackageId) || ltxPackageUsesReferenceOnly(input.ltxPackageId);
}

/** Official BF16 two-stage weights. Spark-only, explicit pin only. */
export function ltxPackageUsesSparkBf16Weights(packageId: string): boolean {
  return packageId === LTX_TWO_STAGE_BF16_PACKAGE_ID;
}

/**
 * Why this package cannot run on this machine, or null when it can.
 *
 * The BF16 package's weights and its 32 GiB unified-memory floor exist only on
 * the DGX Spark. On any other profile its admission forces an unload and then
 * waits for a floor the card can never reach, leaving a VRAM hold behind, so
 * it is refused when pinned and again before admission. An unknown profile is
 * not a Spark. Every other package, explicit INT8 pins included, runs anywhere.
 */
export function ltxPackageHardwareRefusal(
  packageId: unknown,
  hardwareProfileId: string | null | undefined,
): string | null {
  if (typeof packageId !== "string") return null;
  /* Which machines run a package is declared once, in lib/system/hardware/workflow-hosts.json. */
  const label = (LTX_PACKAGE_LABELS as Record<string, string>)[packageId] ?? packageId;
  const refusal = workflowPackagesHostRefusal(label, [packageId], hardwareProfileId);
  return refusal
    ? `${refusal} Choose "${LTX_PACKAGE_LABELS[LTX_TWO_STAGE_PACKAGE_ID]}" or clear the pin to use this machine's default.`
    : null;
}

/** Preserve shot → project → default precedence, including legacy unknown-value
 * fallback. Unpinned shots use INT8 two-stage on every machine.
 *
 * UNPINNED SPARK IS INT8 AGAIN (2026-09-14). It resolved to the official BF16
 * pair, which OOMs on the GB10 under --gpu-only: the BF16 transformer loading
 * beside BF16 Gemma killed ComfyUI on a measured run, and none of the three
 * BF16 clip renders on the Spark ever finished, while every clip it has
 * rendered used INT8 two-stage. BF16 stays pinnable on the Spark.
 *
 * THE MACHINE PICKS THE REVISION (2026-09-26). With `hardwareProfileId` given —
 * which is how every Run-freezing and compiling caller asks — the lane is
 * passed through `ltxPackageForHost`, so on the DGX Spark with the encode
 * switch on (`masterEncode: "crf12"`) a two-stage, bridge, speed, a2v,
 * cinemagraph or temporal lane executes its CRF-12 master-encode revision; with
 * it off, and always on the RTX 5090, it executes exactly what it always did.
 * Without a machine, the answer is the lane, which is what every display
 * question wants.
 */
export function resolveLtxPackageId(input: {
  readonly shotPackageId?: string | null;
  readonly projectPackageId?: string | null;
  /** The project's model weights (`Project.ltxModelWeights`); absent is INT8. See `ltxPackageForWeights`. */
  readonly projectWeights?: unknown;
  readonly hardwareProfileId?: string | null;
  /** The server's encode switch; absent means `LTX_MASTER_ENCODE_DEFAULT`, the lane. */
  readonly masterEncode?: LtxMasterEncode;
}): LtxPackageId {
  const lane = isLtxPackageId(input.shotPackageId)
    ? input.shotPackageId
    : isLtxPackageId(input.projectPackageId)
      ? input.projectPackageId
      : LTX_TWO_STAGE_PACKAGE_ID;
  return ltxPackageForHost(ltxPackageForWeights(lane, input.projectWeights), input.hardwareProfileId, input.masterEncode);
}

/*
 * THE PROJECT'S MODEL WEIGHTS (owner, 2026-12-09): "if DGX then we can support BF16 ... in the project new project
 * this should be a saved setting". A precision axis ON TOP of the lane, not a lane of its own, because a Film's
 * storyboard plan pins every shot to the two-stage lane by name (25 of 25 in The Last Relay), and a project-level
 * package would lose to those pins.
 *
 *   int8  the INT8 transformer + INT8 Gemma every clip has rendered with; every machine's default
 *   bf16  the official BF16 transformer + BF16 Gemma: `ltx25-i2v-two-stage-bf16`, DGX Spark only
 *
 * Only the two-stage lane has a BF16 package, so only a shot on that lane (pinned or inherited) moves; a bridge,
 * slow-motion, trained-adapter or any other lane keeps its INT8 weights and says so where the setting is chosen.
 * A shot pinned to the BF16 package keeps it under either setting: the shot's own pin is the stronger word.
 */
export const LTX_MODEL_WEIGHTS = Object.freeze(["int8", "bf16"] as const);
export type LtxModelWeights = (typeof LTX_MODEL_WEIGHTS)[number];
export const LTX_MODEL_WEIGHTS_DEFAULT: LtxModelWeights = "int8";
export const LTX_MODEL_WEIGHTS_LABELS: Readonly<Record<LtxModelWeights, string>> = Object.freeze({
  int8: "INT8",
  bf16: "BF16",
});

export function isLtxModelWeights(value: unknown): value is LtxModelWeights {
  return (LTX_MODEL_WEIGHTS as readonly unknown[]).includes(value);
}

/** The project's weights, read: anything but a stored "bf16" is the INT8 default. */
export function resolveLtxModelWeights(value: unknown): LtxModelWeights {
  return isLtxModelWeights(value) ? value : LTX_MODEL_WEIGHTS_DEFAULT;
}

/** The package a lane renders under the project's weights: BF16 moves the two-stage lane (or its CRF-12 revision) only. */
export function ltxPackageForWeights(packageId: LtxPackageId, weights: unknown): LtxPackageId {
  return resolveLtxModelWeights(weights) === "bf16" && ltxPackageLane(packageId) === LTX_TWO_STAGE_PACKAGE_ID
    ? LTX_TWO_STAGE_BF16_PACKAGE_ID
    : packageId;
}

/** Which weights a package loads: what a take says it was rendered with, read from the package its Run froze. */
export function ltxPackageModelWeights(packageId: unknown): LtxModelWeights {
  return packageId === LTX_TWO_STAGE_BF16_PACKAGE_ID ? "bf16" : "int8";
}
