import type { LabRecipe } from "@/lib/lab/lab-recipe";
import { adapterShaFromLoraName } from "@/lib/adapters/adapter-registry";
import { labCompareReceiptSeed } from "@/lib/lab/lab-compare-view";
import { labRetakeMode, labRetakeSecondsWords } from "@/lib/lab/lab-retake";

/**
 * WHAT A TAKE IS, IN QUICK LOOK (owner, 2026-11-16: "we are missing metrics on the modal... the FPS and other
 * things... we improved it but missing data if I am using this to go through the library"). Client-safe and pure.
 *
 * Quick look showed the engine, the seed ASKED for, the status, the render time and the day. Going through the
 * library, the artist also needs what the take actually is, read from its own file and its own receipt:
 *  - the seed that RENDERED, from the receipt, said plainly when the clip QA gate retook it with a fresh one
 *    (MEASURED_REFERENCE §8bl: the asked seed is not always the rendered one);
 *  - its size, frames, rate and length, counted from the file;
 *  - who is in it: the adapter the receipt binds, named as Train names it (subject, save point, finalized), at its
 *    strength;
 *  - the sampling the recipe binds (steps and guidance), when it binds them;
 *  - a retake's stretch and what in it was retaken (2026-11-20), as its receipt binds them;
 *  - an extension's seconds added and context read (2026-11-20), as its receipt binds them;
 *  - the stream's format and the file's SHA-256.
 * A fact neither source recorded is left out, never guessed.
 */

export interface LabTakeFileFacts {
  readonly frames: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly pixelFormat: string | null;
  readonly streamFormat: string | null;
  readonly takeSha256: string;
}

/** An adapter as the Lab's picker lists it, enough to name it. */
export interface LabTakeAdapterName {
  readonly sha256: string;
  readonly subject: string;
  readonly state: string;
  readonly provenance?: { readonly checkpointStep?: number | null } | null;
}

export interface LabTakeFact {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  /** The longer reading, on hover. */
  readonly title?: string;
  /** Something the artist should notice (a retaken seed). */
  readonly notice?: boolean;
}

const bound = (recipe: LabRecipe | null, slot: string) => recipe?.bindings.find((binding) => binding.slot === slot)?.value;
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The adapter a receipt binds, as "Bandwidth · step 2000 · finalized · strength 1", or null when none is bound. */
export function labTakeAdapterWords(recipe: LabRecipe | null, adapters: readonly LabTakeAdapterName[]): { readonly value: string; readonly title: string } | null {
  const sha = adapterShaFromLoraName(bound(recipe, "adapter"));
  if (!sha) return null;
  const strength = num(bound(recipe, "adapterStrength"));
  const adapter = adapters.find((entry) => entry.sha256 === sha) ?? null;
  const step = adapter?.provenance?.checkpointStep ?? null;
  const who = adapter ? `${adapter.subject} · ${step === null ? "final save" : `step ${step}`}${adapter.state === "available" ? " · finalized" : ""}` : `adapter ${sha.slice(0, 12)}`;
  const pull = strength === null ? "" : ` · strength ${strength}${strength === 0 ? " (off)" : ""}`;
  return { value: `${who}${pull}`, title: sha };
}

/**
 * A retake's stretch as its receipt binds it: "1.33 s to 3.33 s · pictures and sound", or null when the recipe binds
 * no stretch. The seconds are the ones the mask node read; which frames those were is the plan's arithmetic
 * (lib/lab/lab-retake.ts), from the source clip, which this reading does not open.
 */
export function labTakeRetakeWords(recipe: LabRecipe | null): { readonly value: string; readonly title: string } | null {
  const start = num(bound(recipe, "startSeconds"));
  const end = num(bound(recipe, "endSeconds"));
  if (start === null || end === null) return null;
  const mode = labRetakeMode(bound(recipe, "retakeMode"));
  return {
    value: `${labRetakeSecondsWords(start)} to ${labRetakeSecondsWords(end)} · ${mode ? mode.label.toLowerCase() : "unrecorded"}`,
    title: `The stretch this take regenerated, as its receipt binds it (startSeconds ${start}, endSeconds ${end}, retakeMode ${String(bound(recipe, "retakeMode"))}); everything else is the source clip's.`,
  };
}

/**
 * An extension as its receipt binds it: "+5 s after the clip, reading its last 3.04 s", or null when the recipe binds
 * no extension. Which frames those were is the plan's arithmetic (lib/lab/lab-extend.ts), from the source clip, which
 * this reading does not open.
 */
export function labTakeExtendWords(recipe: LabRecipe | null): { readonly value: string; readonly title: string } | null {
  const added = num(bound(recipe, "extendSeconds"));
  const context = num(bound(recipe, "contextSeconds"));
  if (added === null || context === null) return null;
  return {
    value: `+${labRetakeSecondsWords(added)} after the clip, reading its last ${labRetakeSecondsWords(context)}`,
    title: `The seconds this take added after its source clip's last frame, and how much of the clip's end it read and held, as its receipt binds them (extendSeconds ${added}, contextSeconds ${context}); the clip's own frames and sound come first.`,
  };
}

export function labTakeFacts(input: {
  readonly askedSeed: number | null;
  readonly file: LabTakeFileFacts | null;
  readonly recipe: LabRecipe | null;
  readonly adapters: readonly LabTakeAdapterName[];
}): readonly LabTakeFact[] {
  const { askedSeed, file, recipe } = input;
  const facts: LabTakeFact[] = [];
  const rendered = recipe ? labCompareReceiptSeed(recipe) : null;
  if (rendered !== null) {
    const same = askedSeed !== null && String(askedSeed) === rendered;
    facts.push(same
      ? { label: "Seed (rendered)", value: `${rendered} · as asked`, mono: true }
      : { label: "Seed (rendered)", value: `${rendered} · retaken`, mono: true, notice: true, title: `Asked ${askedSeed ?? "?"}; the receipt's seed differs. The clip QA gate re-renders with a fresh seed when colour or a face fails its check, and keeps the retake (MEASURED_REFERENCE §8bl).` });
  }
  const width = file?.width || num(bound(recipe, "width"));
  const height = file?.height || num(bound(recipe, "height"));
  if (width && height) facts.push({ label: "Size", value: `${width}×${height}`, mono: true });
  if (file) {
    facts.push({ label: "Frames", value: `${file.frames} · ${Number(file.fps.toFixed(3))} fps · ${(file.frames / file.fps).toFixed(2)} s`, mono: true, title: "Counted from the take's own file" });
  } else {
    const fps = num(bound(recipe, "fps"));
    const seconds = num(bound(recipe, "durationSeconds"));
    if (fps || seconds) facts.push({ label: "Length", value: [seconds ? `${seconds} s` : null, fps ? `${fps} fps` : null].filter(Boolean).join(" · "), mono: true, title: "As the recipe asked; the file is counted once the take is open a moment" });
  }
  const retake = labTakeRetakeWords(recipe);
  if (retake) facts.push({ label: "Retake", value: retake.value, mono: true, title: retake.title });
  const extension = labTakeExtendWords(recipe);
  if (extension) facts.push({ label: "Extend", value: extension.value, mono: true, title: extension.title });
  const adapter = labTakeAdapterWords(recipe, input.adapters);
  if (adapter) facts.push({ label: "Who's in it", value: adapter.value, title: adapter.title });
  const steps = num(bound(recipe, "stage1Steps"));
  const cfg = num(bound(recipe, "stage1VideoCfg"));
  if (steps !== null || cfg !== null) facts.push({ label: "Sampling", value: [steps !== null ? `${steps} steps` : null, cfg !== null ? `CFG ${cfg}` : null].filter(Boolean).join(" · "), mono: true, title: "Stage 1, as the recipe binds it" });
  if (file && (file.streamFormat || file.pixelFormat)) facts.push({ label: "Stream", value: [file.streamFormat, file.pixelFormat].filter(Boolean).join(" · "), mono: true });
  if (file) facts.push({ label: "File", value: file.takeSha256.slice(0, 12), mono: true, title: `SHA-256 ${file.takeSha256}, re-hashed against the receipt` });
  return Object.freeze(facts.map((fact) => Object.freeze(fact)));
}
