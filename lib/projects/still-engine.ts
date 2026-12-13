/**
 * WHICH MODEL DRAWS A SHOT'S STILL (#165, 2026-09-14). A still direction says
 * what the picture is: the exact instruction and the ordered images. The model
 * that draws it is a separate, per-shot choice, so the same accepted direction
 * can be drawn by two families and compared with nothing else changed.
 *
 * Absent is the default every machine has always used: Qwen-Image-Edit when
 * the direction has images, Z-Image Turbo when it has words only. The FLUX.2
 * [klein] 4B choices draw the same direction with klein's multi-reference edit
 * (or its text-to-image graph for words only); their weights exist only on the
 * DGX Spark, so they are offered, saved and admitted only there. The owner's
 * comparison decides whether either stays.
 */
import { workflowPackagesHostRefusal, workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";

export type StillEngine = "flux2-klein" | "flux2-klein-base" | "flux2-klein-base-card";

export const STILL_ENGINES: readonly {
  readonly id: StillEngine;
  readonly label: string;
  readonly hint: string;
  /** The packages this model draws a still with, by image count (0, 1, 2, 3); their machines are declared in workflow-hosts.json. */
  readonly packages: readonly string[];
}[] = Object.freeze([
  {
    id: "flux2-klein",
    label: "FLUX.2 klein 4B",
    hint: "Distilled, 4 steps. Image 1 and Image 2 are conditioned in order; the words are the accepted instruction. DGX Spark only, for the still comparison.",
    packages: ["flux2-klein-4b", "flux2-klein-4b-edit", "flux2-klein-4b-edit-two-reference", "flux2-klein-4b-edit-three-reference"],
  },
  {
    id: "flux2-klein-base",
    label: "FLUX.2 klein base 4B",
    hint: "Base, 20 steps with real guidance. Image 1 and Image 2 are conditioned in order; the words are the accepted instruction. DGX Spark only, for the still comparison.",
    packages: ["flux2-klein-base-4b", "flux2-klein-base-4b-edit", "flux2-klein-base-4b-edit-two-reference", "flux2-klein-base-4b-edit-three-reference"],
  },
  /*
   * THE SAME MODEL AT ITS MODEL CARD'S SETTINGS (2026-09-26). klein base drew
   * every new Spark still at Comfy-Org's 20 steps and CFG 5, and point-sampled
   * every reference to one megapixel with nearest-exact. The FLUX.2-klein-base-4B
   * card says 50 steps and guidance 4, and the vendor's diffusers pipeline
   * resamples references with lanczos. Nothing measured the old values; nothing
   * has measured these either.
   *
   * A NEW ENGINE, NOT NEW PACKAGES UNDER THE OLD ONE: the engine is hashed into
   * the artist source snapshot, so re-pointing `flux2-klein-base` would silently
   * change what every accepted shot born on it draws. Offered wherever its
   * packages run (the Spark), and deliberately NOT what `defaultStillEngineOn`
   * picks: the default changes only after the owner has seen the side-by-side,
   * decided per consumer (shots, looks, panels, Director stills).
   */
  {
    id: "flux2-klein-base-card",
    label: "FLUX.2 klein base 4B · card settings",
    hint: "Base at the model card's settings: 50 steps with guidance 4 instead of 20 with 5, and Image 1, 2 and 3 resampled with lanczos like the vendor pipeline instead of nearest-neighbour. Slower; the same weights, instruction and images. DGX Spark only, not yet the default: compare it against klein base on the same direction and seed.",
    packages: ["flux2-klein-base-4b-card", "flux2-klein-base-4b-card-edit", "flux2-klein-base-4b-card-edit-two-reference", "flux2-klein-base-4b-card-edit-three-reference"],
  },
]);

/**
 * THE ABSENT ENGINE'S PACKAGES, BY IMAGE COUNT (0, 1, 2).
 *
 * Mirrors `DEFAULT_STILL_PACKAGES` in the artist contract, which is server-side;
 * these are the same ids as plain strings so a picker can host-check the DEFAULT
 * the way it already host-checks klein. Held in agreement by
 * `tests/hardware-workflow-conformance.test.mjs`.
 */
export const DEFAULT_STILL_ENGINE_PACKAGES: readonly string[] = Object.freeze([
  "z-image-turbo",
  "qwen-image-edit-2511-project-keyframe",
  "qwen-image-edit-2511-project-keyframe-two-reference",
]);

/**
 * WHAT "THIS MACHINE'S DEFAULT" ACTUALLY IS, ON THIS MACHINE.
 *
 * This was the frozen string "Qwen Image Edit (Z-Image for words only)", printed
 * unconditionally as the empty option in the still-model picker. After the owner
 * scoped every Qwen package off the DGX Spark on 2026-09-23, the Spark went on
 * offering Qwen by name as its own default -- on the one machine forbidden to
 * run it -- and choosing it wrote `stillEngine: null`, which passed the
 * admission's engine gate because an absent engine is not an unknown engine.
 *
 * A machine that cannot run the Qwen half still draws words-only stills on
 * Z-Image perfectly well, so the default is not dead there; it is narrower, and
 * saying so is the whole job of this label.
 */
export function stillEngineDefaultLabel(hardwareProfileId: string | null | undefined): string {
  const [words, ...withImages] = DEFAULT_STILL_ENGINE_PACKAGES;
  const imagesRefused = withImages.some((packageId) => !workflowPackageRunsOn(packageId, hardwareProfileId));
  if (!imagesRefused) return "Qwen Image Edit (Z-Image for words only)";
  return workflowPackageRunsOn(words, hardwareProfileId)
    ? "Z-Image (words only on this machine)"
    : "This machine has no default still model";
}

/** The sentence under the picker when no model is chosen, true on this machine. */
export function stillEngineDefaultHint(hardwareProfileId: string | null | undefined): string {
  const [words, ...withImages] = DEFAULT_STILL_ENGINE_PACKAGES;
  if (!withImages.some((packageId) => !workflowPackageRunsOn(packageId, hardwareProfileId))) {
    return "The same accepted instruction and images, drawn by this machine's default model.";
  }
  return workflowPackageRunsOn(words, hardwareProfileId)
    ? "This machine's default draws from words only. A direction that carries images is refused until a still model is chosen."
    : "This machine runs none of the default still packages. Choose a still model.";
}

export function isStillEngine(value: unknown): value is StillEngine {
  return STILL_ENGINES.some((entry) => entry.id === value);
}

/** Why this machine cannot draw a still with the engine, or null when it can. Null and absent are the default, which every machine draws. */
export function stillEngineHardwareRefusal(
  engine: unknown,
  hardwareProfileId: string | null | undefined,
): string | null {
  const entry = STILL_ENGINES.find((candidate) => candidate.id === engine);
  if (!entry) return null;
  const refusal = workflowPackagesHostRefusal(entry.label, entry.packages, hardwareProfileId);
  return refusal ? `${refusal} Clear the still model to use this machine's default.` : null;
}

/** The still engines this machine can draw with, beyond the default. */
export function stillEnginesOn(hardwareProfileId: string | null | undefined): readonly StillEngine[] {
  return STILL_ENGINES.filter((entry) => stillEngineHardwareRefusal(entry.id, hardwareProfileId) === null).map((entry) => entry.id);
}

/**
 * THE ENGINE A NEW SHOT IS BORN WITH ON THIS MACHINE.
 *
 * Absent has always meant Qwen-Image-Edit, and on the Spark that default cost
 * real hours: `stillEngine` lives on the Shot with no project or machine default,
 * so every shot fell through to Qwen even where klein is installed and better.
 * On 2026-09-19 thirty-odd keyframes across five arms were rendered on Qwen
 * before anyone noticed which engine was drawing them.
 *
 * MEASURED on the Spark, same shot, same accepted direction, same location
 * binding: Qwen **13.2 min** a keyframe (40 steps at cfg 4, from a five-shot
 * batch that took 65.9 minutes) against klein base **4 min 21 s** — three times
 * faster, with better skin texture and a truer depth of field. The owner's
 * verdict on the comparison, which this waited on, is that klein wins.
 *
 * Applied at SHOT CREATION, never at render time. The engine is part of the
 * artist source snapshot that `projectKeyframeArtistSourceSha256` hashes, so
 * defaulting it during admission would silently change what an ALREADY ACCEPTED
 * shot renders. A shot carries the engine it was born with, visibly, and the
 * producer can change it.
 *
 * Machines that cannot draw with klein get null, which is the historical default
 * and the only correct answer there: the klein weights exist only on the Spark.
 *
 * `flux2-klein-base-card` is offered on the Spark too and is NOT returned here
 * on purpose. Flipping this default is the one-line switch once the owner has
 * judged the card settings against the 20-step graphs on the same direction and
 * two receipt-read seeds; until then a shot opts in through the picker.
 */
export function defaultStillEngineOn(hardwareProfileId: string | null | undefined): StillEngine | null {
  const offered = stillEnginesOn(hardwareProfileId);
  return offered.includes("flux2-klein-base") ? "flux2-klein-base" : null;
}

export function stillEngineLabel(engine: StillEngine | null | undefined, hasImages: boolean): string {
  const entry = STILL_ENGINES.find((candidate) => candidate.id === engine);
  if (entry) return entry.label;
  return hasImages ? "Qwen Image Edit" : "Z-Image";
}
