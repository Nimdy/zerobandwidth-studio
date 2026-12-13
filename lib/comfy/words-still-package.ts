import "server-only";

import {
  Z_IMAGE_TURBO_MODEL_MANIFEST,
  Z_IMAGE_TURBO_PACKAGE_ID,
  Z_IMAGE_TURBO_PACKAGE_REVISION,
} from "./z-image-turbo";
import {
  FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION,
} from "./flux2-klein-4b";
import type { WorkflowModelDependencyManifest } from "./workflow-catalog-types";
import { workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";

/**
 * THE WORDS-ONLY STILL, PER MACHINE (2026-09-28).
 *
 * Three library lanes draw a picture from words alone: a Canvas location
 * plate, an item, and a character's text-drawn reference. Each pinned
 * `z-image-turbo`, the RTX 5090's words model, on every machine. On the DGX
 * Spark that meant Z-Image drew every location plate (10 of 10), the items
 * and the text-lane characters, while the film's stills there are FLUX.2
 * klein base; 281 klein keyframes then edited a Z-Image location plate as
 * their Image 1.
 *
 * The Style Playground is NOT one of them, on purpose: its pinned model and
 * raster are its measuring stick (43 probes at 1344x768, and the Lab's "Start
 * from a style" redraws a proof on exactly that recipe), so moving it is the
 * owner's call about the style library, not a default to flip here.
 *
 * UNMEASURED ON KLEIN (2026-09-28, no renders: the owner had stopped test
 * generations). The words are the lanes' own, and two carry positive-side
 * negations that were tuned on Z-Image: the location plate's "unpopulated, no
 * people, no person, no figures" and the text lane's "no text, no watermark,
 * no logo". On a model that draws what it reads, a negation can inject the
 * word (AGENTS.md). The first Spark plate and item must be opened for people
 * and lettering before these lanes are trusted.
 *
 * `flux2-klein-base-4b` declares exactly z-image-turbo's slots (prompt, seed,
 * width, height, outputPrefix) and reads the same words (the sketch lane has
 * drawn 402 panels on it from the words the quick sketch reads). So each lane
 * keeps its words, its bindings and its evidence epoch, and the machine picks
 * the package: klein base where it runs (the Spark), Z-Image Turbo everywhere
 * else, the 5090 byte for byte. The package is a Recipe fact, so a klein Run
 * names its own Recipe id (the lane's id plus `-klein`, same version), the
 * version ceremony's "bump for a package", and a reader decides the package
 * from the Recipe id a payload carries, never from the machine reading it:
 * a Z-Image Run on the Spark and a klein Run on the 5090 both still read.
 */
export type WordsStillEngine = "z-image-turbo" | "flux2-klein-base";

export interface WordsStillPackage {
  readonly engine: WordsStillEngine;
  readonly packageId: string;
  readonly packageRevision: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
  /** Appended to the lane's Recipe id; the 5090's Z-Image Recipe ids are unchanged. */
  readonly recipeIdSuffix: "" | "-klein";
}

export const Z_IMAGE_TURBO_WORDS_STILL: WordsStillPackage = Object.freeze({
  engine: "z-image-turbo",
  packageId: Z_IMAGE_TURBO_PACKAGE_ID,
  packageRevision: Z_IMAGE_TURBO_PACKAGE_REVISION,
  modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST,
  recipeIdSuffix: "",
});

export const FLUX2_KLEIN_BASE_WORDS_STILL: WordsStillPackage = Object.freeze({
  engine: "flux2-klein-base",
  packageId: FLUX2_KLEIN_BASE_4B_PACKAGE_ID,
  packageRevision: FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION,
  modelManifest: FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
  recipeIdSuffix: "-klein",
});

const WORDS_STILLS: readonly WordsStillPackage[] = Object.freeze([
  Z_IMAGE_TURBO_WORDS_STILL,
  FLUX2_KLEIN_BASE_WORDS_STILL,
]);

/** klein base where it runs (the DGX Spark, per workflow-hosts.json), Z-Image Turbo everywhere else. */
export function wordsStillPackageOn(hardwareProfileId: string | null | undefined): WordsStillPackage {
  return workflowPackageRunsOn(FLUX2_KLEIN_BASE_WORDS_STILL.packageId, hardwareProfileId)
    ? FLUX2_KLEIN_BASE_WORDS_STILL
    : Z_IMAGE_TURBO_WORDS_STILL;
}

/** The package a lane Recipe id names: the lane's own id is Z-Image, its `-klein` twin is klein base; anything else is none. */
export function wordsStillPackageForRecipe(
  baseRecipeId: string,
  recipeId: unknown,
): WordsStillPackage | null {
  return WORDS_STILLS.find((variant) => recipeId === `${baseRecipeId}${variant.recipeIdSuffix}`) ?? null;
}

/** The Recipe id a lane's Run carries on this package. */
export function wordsStillRecipeId(baseRecipeId: string, variant: WordsStillPackage): string {
  return `${baseRecipeId}${variant.recipeIdSuffix}`;
}
