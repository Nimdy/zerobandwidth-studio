/**
 * CLIP EFFECTS (2026-09-14): the LTX 2.5 Creative Lab IC-LoRAs, run on a Shot's
 * current clip. An effect regenerates the clip with the clip itself attached as
 * the guide, so subject, framing and motion stay while one quality changes:
 * focus, compression, colour, time of day, the people in it, water, or size.
 *
 * The result is a candidate beside the Shot, never a silent replacement: the
 * artist compares it with the clip and chooses to use it, and the clip it
 * replaces moves into the Shot's past takes.
 *
 * Each effect's instruction draft follows its model card's trained convention
 * with the Shot's own words as the scene. The draft is only a starting point
 * the artist reads and edits; the exact accepted text is what the Run binds,
 * and nothing is added at queue time.
 *
 * Every effect runs on the DGX Spark only (its LoRAs are installed there), as
 * declared in lib/system/hardware/workflow-hosts.json.
 */
import { workflowPackageRunsOn, workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { LTX_MASTER_ENCODE_DEFAULT, type LtxMasterEncode } from "@/lib/comfy/ltx-package-selection";

export type ClipEffectId =
  | "deblur"
  | "decompression"
  | "colorization"
  | "day-to-night"
  | "clean-plate"
  | "water-simulation"
  | "pixel-upscaler-x2";

/** Left in a draft where only the artist can say what belongs there; admission refuses an instruction that still holds it. */
export const CLIP_EFFECT_DRAFT_BLANK = "[describe this]";

export interface ClipEffect {
  readonly id: ClipEffectId;
  readonly label: string;
  /** What it is for and what it is not, from the model card. */
  readonly hint: string;
  readonly packageId: string;
  /** Generation sizes (the shorter side, in pixels) this effect offers; the first is its model card's trained or recommended size. A panel starts at the clip's own size, not at the first (clipEffectDefaultSize, clip-effect-windows.ts). */
  readonly sizes: readonly number[];
  /** The result is twice the clip it reads (Upscale x2), so its starting size aims at twice the clip and both latent sides must be even. */
  readonly doubles?: boolean;
  readonly sizeHint: string;
  /** The model card's trained instruction convention, with the scene filled from the Shot. */
  draft(scene: string): string;
}

function sceneWords(scene: string): string {
  const words = scene.trim().replace(/\s+/g, " ").replace(/[.!\s]+$/, "");
  if (!words) return CLIP_EFFECT_DRAFT_BLANK;
  /* Mid-sentence, an opening article reads lower case; a name ("Bandwidth walks…") keeps its capital. */
  return /^(A|An|The)\b/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words;
}

export const CLIP_EFFECTS: readonly ClipEffect[] = Object.freeze([
  {
    id: "deblur",
    label: "Deblur",
    hint: "Restores sharpness to out-of-focus footage while keeping subject, framing and background geometry. Not for motion blur, compression artifacts or upscaling sharp footage.",
    packageId: "ltx25-ic-lora-deblur",
    sizes: [544, 704, 1088],
    sizeHint: "Trained at 544; generates well up to 1088. If the effect looks weak at 1088, go smaller.",
    draft: (scene) => {
      const s = sceneWords(scene);
      return `Reference shows ${s}, heavily out of focus, soft and smeared, its edges dissolved. Edited shows the same scene in sharp focus with crisp detail and clean edges. DEBLUR ${s}. Subject identity, framing, and background geometry are identical to the reference; only focus and sharpness differ between reference and edited.`;
    },
  },
  {
    id: "decompression",
    label: "Remove compression",
    hint: "Removes macroblocking, chroma bleed, ringing and banding from low-bit-rate footage. Not for blur, noise, upscaling or colour.",
    packageId: "ltx25-ic-lora-decompression",
    sizes: [544, 704, 1088],
    sizeHint: "Trained at 544; far above it can weaken artifact removal.",
    draft: (scene) => {
      const s = sceneWords(scene);
      return `Reference shows ${s}, heavily compressed with visible macroblocking, chroma bleed, and ringing artifacts. Edited shows the same scene restored to high quality with sharp detail, clean edges and smooth even gradients. ENHANCE QUALITY ${s}. Subject identity, framing, and background geometry are identical to the reference; only compression artifacts and image quality differ between reference and edited.`;
    },
  },
  {
    id: "colorization",
    label: "Colorize",
    hint: "Restores plausible colour to black-and-white, monochrome or desaturated footage. Describe the colours you want after COLORIZE.",
    packageId: "ltx25-ic-lora-colorization",
    sizes: [544, 704, 1088],
    sizeHint: "Trained at 544; far above it can wash colour out.",
    draft: (scene) => {
      const s = sceneWords(scene);
      return `Reference shows ${s}. Edited shows the same scene with natural colors restored. COLORIZE ${s}, ${CLIP_EFFECT_DRAFT_BLANK}. Subject identity, framing, and background geometry are identical to the reference; only color information differs between reference and edited.`;
    },
  },
  {
    id: "day-to-night",
    label: "Day to night",
    hint: "Relights a daytime shot as night, keeping motion and layout. The words steer the night: moonlight, colour temperature, brightness. Best on clips of about four seconds.",
    packageId: "ltx25-ic-lora-day-to-night",
    sizes: [448, 544, 704],
    sizeHint: "Trained at 448 with 97 frames; longer clips can drift toward the end.",
    draft: (scene) => {
      const s = sceneWords(scene);
      return `A nighttime scene of ${s}, ${CLIP_EFFECT_DRAFT_BLANK}. Only the lighting changes from day to night; identical composition, framing, camera movement and motion.`;
    },
  },
  {
    id: "clean-plate",
    label: "Clean plate",
    hint: "Removes people and vehicles and keeps the place: a background plate for compositing. Describe the empty place, not a removal command. Struggles when a figure fills most of the frame.",
    packageId: "ltx25-ic-lora-clean-plate",
    sizes: [576, 1088],
    sizeHint: "Trained at 576; validated at 1088.",
    /*
     * STATED POSITIVELY, measured 2026-09-21. This draft used to read "...with
     * no people, no humans, no figures, and no body parts such as arms, hands
     * or legs anywhere in the frame" — five negations and a list of body-part
     * nouns, on a stack where cfg is 1 and a negation is simply the word,
     * present (§8w, §8ad).
     *
     * Measured on a still through the same adapter, one variable, same seed:
     * the negated wording put a figure walking down the tunnel; the positive
     * wording came back genuinely deserted. The effect's own hint already said
     * "Describe the empty place, not a removal command" — the draft was
     * contradicting the hint directly above it.
     */
    draft: () =>
      `An empty clean plate of the exact same location: identical background, environment, structures and lighting as the source video, the ground bare and continuous where the subject stood, and the place carrying on uninterrupted behind it.`,
  },
  {
    id: "water-simulation",
    label: "Add water",
    hint: "Adds naturally moving water that meets what moves in the shot, while camera, subjects and framing stay. Say what the water is and does after ADD WATER.",
    packageId: "ltx25-ic-lora-water-simulation",
    sizes: [1088, 544],
    sizeHint: "Recommended at 1088 (native 1920x1088).",
    draft: (scene) => {
      const s = sceneWords(scene);
      return `Reference shows ${s}. Edited shows the same scene with water added. ADD WATER ${CLIP_EFFECT_DRAFT_BLANK}. Subject identity, clothing, framing, and background geometry are identical to the reference; only water-related elements differ between reference and edited.`;
    },
  },
  {
    id: "pixel-upscaler-x2",
    label: "Upscale x2",
    hint: "Re-renders a low-resolution clip at twice the size, inventing fine detail rather than interpolating. A creative step for a small draft, not a faithful refiner.",
    packageId: "ltx25-ic-lora-pixel-upscaler-x2",
    /*
     * 544 IS GONE, AND IT COULD NEVER HAVE WORKED (measured 2026-09-21).
     *
     * Submitted at 544 this adapter crashes inside the model every time:
     *
     *   Error while processing rearrange-reduction pattern
     *   "b c (d p1) (h p2) (w p3) -> b (c p1 p2 p3) d h w"
     *   Input tensor shape: torch.Size([1, 1024, 2, 17, 30])
     *
     * The x2 rearrange halves each spatial latent dimension, so both must be
     * EVEN. LTX's latent grid is /32, and 544/32 = 17 — odd. 704/32 = 22 and
     * 1088/32 = 34 are both even and both run; 704 was rendered to confirm it
     * rather than inferred from the arithmetic alone.
     *
     * So this was a menu entry that could only ever fail, offered beside two
     * that work. The other adapters keep their 544 because they do not rearrange
     * the latent; this constraint belongs to the x2 upscaler alone.
     */
    sizes: [1088, 704],
    doubles: true,
    sizeHint: "The size is the OUTPUT; the clip is read at half of it. Draft small, then upscale. 544 is not offered here: the x2 rearrange needs an even latent and 544/32 is 17.",
    draft: (scene) => `${sceneWords(scene)}.`,
  },
]);

export const CLIP_EFFECT_DEFAULT_STRENGTH = 1;
export const CLIP_EFFECT_MIN_STRENGTH = 0.5;
export const CLIP_EFFECT_MAX_STRENGTH = 1.5;
export const CLIP_EFFECT_MAX_INSTRUCTION = 4000;

export function isClipEffectId(value: unknown): value is ClipEffectId {
  return CLIP_EFFECTS.some((effect) => effect.id === value);
}

export function clipEffect(id: unknown): ClipEffect | null {
  return CLIP_EFFECTS.find((effect) => effect.id === id) ?? null;
}

/*
 * THE MASTER-ENCODE REVISION (2026-09-26). Every effect graph also ships as
 * `<packageId>-crf12`: the same graph with SaveVideo re-encoding H.264 at CRF 12
 * instead of x264's CRF-23 default (lib/comfy/ltx25-ic-lora-packages.ts). A NEW
 * Run on the DGX Spark executes it when the encode switch asks
 * (COCKPIT_ENCODE_PROFILE=spark-master); a Run already admitted keeps the
 * package its snapshot names, so both ids stay valid in a snapshot for as long
 * as Runs exist.
 */
export function clipEffectMasterEncodePackageId(effect: ClipEffect): string {
  return `${effect.packageId}-crf12`;
}

/** Every package a clip effect Run may name: the effect's first graph and its CRF-12 revision. */
export function clipEffectPackageIds(effect: ClipEffect): readonly string[] {
  return [effect.packageId, clipEffectMasterEncodePackageId(effect)];
}

/**
 * The package a NEW Run of this effect executes here. `masterEncode` is the
 * server's switch (COCKPIT_ENCODE_PROFILE); absent means
 * `LTX_MASTER_ENCODE_DEFAULT`, the effect's first graph, on every machine. The
 * revision needs `crf12` AND a machine it runs on (the DGX Spark). Null for an
 * unknown effect.
 */
export function clipEffectRunPackageId(
  effectId: unknown,
  hardwareProfileId: string | null | undefined,
  masterEncode: LtxMasterEncode = LTX_MASTER_ENCODE_DEFAULT,
): string | null {
  const effect = clipEffect(effectId);
  if (!effect) return null;
  const revision = clipEffectMasterEncodePackageId(effect);
  return masterEncode === "crf12" && workflowPackageRunsOn(revision, hardwareProfileId)
    ? revision
    : effect.packageId;
}

/** Why this machine cannot run the effect, or null when it can. An unknown effect is refused by name. */
export function clipEffectHardwareRefusal(
  effectId: unknown,
  hardwareProfileId: string | null | undefined,
): string | null {
  const effect = clipEffect(effectId);
  if (!effect) return "That clip effect does not exist.";
  return workflowPackagesHostRefusal(effect.label, [effect.packageId], hardwareProfileId);
}

/** The clip effects this machine runs, in table order. */
export function clipEffectsOn(hardwareProfileId: string | null | undefined): readonly ClipEffectId[] {
  return CLIP_EFFECTS.filter((effect) => clipEffectHardwareRefusal(effect.id, hardwareProfileId) === null).map((effect) => effect.id);
}

/** The Shot's own words an instruction draft starts from: what the clip was made from. */
export function clipEffectScene(shot: { readonly prompt?: string | null; readonly motionPrompt?: string | null }): string {
  const motion = shot.motionPrompt?.trim();
  return motion ? motion : (shot.prompt ?? "").trim();
}
