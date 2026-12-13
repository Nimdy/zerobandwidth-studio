import {
  LTX25_LAB_I2V_BF16_PACKAGE_ID,
  LTX25_LAB_I2V_PACKAGE_ID,
  LTX25_LAB_STAGE2_LADDERS,
  LTX25_LAB_T2V_BF16_PACKAGE_ID,
  LTX25_LAB_T2V_PACKAGE_ID,
} from "@/lib/comfy/ltx25-lab-packages";
import { LTX25_MASTER_ENCODE_CRF } from "@/lib/comfy/ltx25-master-encode-packages";
import {
  LTX25_LAB_I2V_ADAPTER_PACKAGE_ID,
  LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID,
  LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
  LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID,
} from "@/lib/comfy/ltx25-lab-adapter-packages";
import type { LabModeId, LabSlotValue } from "@/lib/lab/lab-modes";

/**
 * A LADDER, AS DATA (lab plan step 7).
 *
 * Owner: "OH I LIKE THAT, how do we reproduce that ... I DO NOT CARE ABOUT
 * SPEED, I CARE ABOUT QUALITY". A ladder is the overnight form of "change one
 * thing": one or more finished Lab Runs (the BASES, one per world), a CONTROL
 * arm that re-runs each base unchanged, and ARMS that each change exactly one
 * knob of it, every arm at the same seeds. It replaces the character-bound
 * Bench, two of whose five axes rendered identical arms, so the rules here
 * are the ones that Bench lacked:
 *
 *  - an arm is a Declared Slot of the base's own package, or its INT8/BF16
 *    package twin, and nothing else. There is no framing or character axis,
 *    and the prompt is the base's bytes in every cell, except in a WORD TEST
 *    (issue #241), whose every arm takes one phrase the artist picked out of
 *    one take's own words and adds nothing (`labWordArmPrompt`).
 *  - the server compiles the control and each arm and diffs the SUBMITTED
 *    graphs (`labLadderGraphDifferences`); an arm is admitted only when
 *    exactly its one binding differs (a dead knob differs in nothing and is
 *    refused, as is a knob that drags another along).
 *  - two seeds per arm by default (MEASURED_REFERENCE §8au: a finding on one
 *    seed can be seed luck). The first seed of each base is the base's own,
 *    so the control there is a Reproduce of the base and doubles as the
 *    determinism check.
 *
 * Cells run in a fixed order, one Run at a time, ARM BY ARM: the control in
 * every world at every seed first, then each arm in turn in every world at
 * every seed, so the last arm (BF16 in the quality ladder) is the last thing
 * a ladder does, whatever the number of worlds. An arm's Run is recorded
 * `variant-of` the control Run at its own seed (exactly one knob differs, and
 * the server refuses anything else); the control at the base's seed is
 * `retry-of` the base, the control at another seed `variant-of` it by seed.
 *
 * Client-safe: plain data and pure functions. The runner is
 * `lib/lab/lab-ladder-server.ts`.
 */

export const LAB_LADDER_MAX_BASES = 4;
export const LAB_LADDER_MAX_ARMS = 12;
export const LAB_LADDER_MAX_SEEDS_PER_ARM = 4;
export const LAB_LADDER_DEFAULT_SEEDS_PER_ARM = 2;
export const LAB_LADDER_MAX_CELLS = 96;
export const LAB_LADDER_NAME_MAX = 120;

/** The control arm's knob: the base, unchanged. */
export const LAB_LADDER_CONTROL_KNOB = "control" as const;
/** The precision arm's knob: the same graph on the base package's INT8/BF16 twin. */
export const LAB_LADDER_PACKAGE_KNOB = "package" as const;
/**
 * A WORD TEST's knob (issue #241, Tier 2): the take's own words with one phrase taken out. It is the Lab Run's
 * `prompt` knob (`labRunKnobDifferences`), so each arm is admitted as an ordinary "change one thing" on the words, and
 * the compiled graphs must differ in the package's `prompt` slot and nothing else.
 */
export const LAB_LADDER_PROMPT_KNOB = "prompt" as const;

export type LabLadderKnob = typeof LAB_LADDER_CONTROL_KNOB | typeof LAB_LADDER_PACKAGE_KNOB | typeof LAB_LADDER_PROMPT_KNOB | `slot:${string}`;

export type LabLadderState = "running" | "stopping" | "completed" | "stopped" | "halted" | "failed";
export const LAB_LADDER_ACTIVE_STATES: readonly LabLadderState[] = Object.freeze(["running", "stopping"]);
export const LAB_LADDER_RESUMABLE_STATES: readonly LabLadderState[] = Object.freeze(["stopped", "halted", "failed"]);

export function isLabLadderActive(state: string): boolean {
  return (LAB_LADDER_ACTIVE_STATES as readonly string[]).includes(state);
}

export function isLabLadderResumable(state: string): boolean {
  return (LAB_LADDER_RESUMABLE_STATES as readonly string[]).includes(state);
}

/**
 * THE PRECISION TWINS: the same graph with BF16 weights where the other has
 * INT8 (the templates differ only in their two loaders' filenames, which the
 * ladder's graph diff checks). Precision is a package, never a slot, so a
 * BF16 Run's receipt names BF16 bytes and the guardian's memory-mode refusal
 * reads exactly that manifest.
 */
export const LAB_PRECISION_TWINS: Readonly<Record<string, string>> = Object.freeze({
  "ltx25-i2v-two-stage": "ltx25-i2v-two-stage-bf16",
  "ltx25-i2v-two-stage-bf16": "ltx25-i2v-two-stage",
  [LTX25_LAB_I2V_PACKAGE_ID]: LTX25_LAB_I2V_BF16_PACKAGE_ID,
  [LTX25_LAB_I2V_BF16_PACKAGE_ID]: LTX25_LAB_I2V_PACKAGE_ID,
  [LTX25_LAB_T2V_PACKAGE_ID]: LTX25_LAB_T2V_BF16_PACKAGE_ID,
  [LTX25_LAB_T2V_BF16_PACKAGE_ID]: LTX25_LAB_T2V_PACKAGE_ID,
  /*
   * The adapter forks' twins (2026-09-28, #181): the same adapter at the same
   * strength on INT8 and on BF16 is one knob apart, which is how T0c reads
   * the INT8 requantization floor against its BF16 control.
   */
  [LTX25_LAB_I2V_ADAPTER_PACKAGE_ID]: LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID,
  [LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID]: LTX25_LAB_I2V_ADAPTER_PACKAGE_ID,
  [LTX25_LAB_T2V_ADAPTER_PACKAGE_ID]: LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID,
  [LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID]: LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
});

export function labPrecisionTwin(packageId: string): string | null {
  return LAB_PRECISION_TWINS[packageId] ?? null;
}

/** One arm as a request names it: a knob and the value it moves to. */
export interface LabLadderArmRequest {
  readonly knob: string;
  /** A slot arm's value, or the twin's package id for the precision arm. */
  readonly value: LabSlotValue;
  /** A template rung's name (R1a, BF16 ...), shown beside the arm. */
  readonly rung?: string;
  readonly label?: string;
}

/** One arm, frozen into a ladder's spec. Arm 0 is always the control. */
export interface LabLadderArm {
  readonly index: number;
  readonly knob: LabLadderKnob;
  /** Null for the control; the slot's literal, or the twin's package id. */
  readonly value: LabSlotValue | null;
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly label: string;
  readonly rung: string | null;
  /** A word arm's exact words: the base's with its phrase (`value`) taken out. Absent on every other arm. */
  readonly prompt?: string;
}

export interface LabLadderBase {
  readonly index: number;
  readonly runId: string;
  readonly seed: number;
  /** The first words of the base's prompt, for the grid. */
  readonly label: string;
}

export interface LabLadderCell {
  readonly ordinal: number;
  readonly base: number;
  readonly arm: number;
  readonly seed: number;
}

/** What the server compiled for one base and one arm: the graph differences from the control. */
export interface LabLadderArmVerification {
  readonly base: number;
  readonly arm: number;
  /** Every counted difference between the control's and the arm's submitted graphs. */
  readonly differences: readonly string[];
  /** Slots that follow another (the keyframe resize follows the size): listed, not counted. */
  readonly derived: readonly string[];
}

/** The frozen plan a ladder runs, stored with its SHA-256. Nothing in it changes after creation. */
export interface LabLadderSpec {
  readonly version: 1;
  readonly mode: LabModeId;
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly templateId: string | null;
  readonly bases: readonly LabLadderBase[];
  readonly arms: readonly LabLadderArm[];
  /** Seeds beyond each base's own, shared by every base. */
  readonly extraSeeds: readonly number[];
  readonly cells: readonly LabLadderCell[];
  readonly verification: readonly LabLadderArmVerification[];
}

/** The seeds every arm of one base runs at: the base's own first, then the shared extras. */
export function labLadderSeedsFor(baseSeed: number, extraSeeds: readonly number[]): readonly number[] {
  return [baseSeed, ...extraSeeds.filter((seed) => seed !== baseSeed)];
}

/**
 * The cells in the order they run, arm by arm: the control in every world at
 * every seed, then each arm in every world at every seed. A refusal of the
 * last arm therefore halts a ladder only after every other arm has rendered
 * in every world.
 */
export function labLadderCells(
  bases: readonly Pick<LabLadderBase, "seed">[],
  armCount: number,
  extraSeeds: readonly number[],
): readonly LabLadderCell[] {
  const cells: LabLadderCell[] = [];
  for (let arm = 0; arm < armCount; arm += 1) {
    bases.forEach((base, baseIndex) => {
      for (const seed of labLadderSeedsFor(base.seed, extraSeeds)) {
        cells.push(Object.freeze({ ordinal: cells.length, base: baseIndex, arm, seed }));
      }
    });
  }
  return Object.freeze(cells);
}

/** The cell a variant is recorded against: the control at the same base and seed (null for a control). */
export function labLadderParentCell(spec: Pick<LabLadderSpec, "cells">, cell: LabLadderCell): LabLadderCell | null {
  if (cell.arm === 0) return null;
  return spec.cells.find((candidate) => candidate.base === cell.base && candidate.arm === 0 && candidate.seed === cell.seed) ?? null;
}

export function labLadderCellLabel(spec: Pick<LabLadderSpec, "arms" | "bases" | "cells">, cell: LabLadderCell): string {
  const arm = spec.arms[cell.arm];
  const world = spec.bases.length > 1 ? `world ${cell.base + 1}, ` : "";
  return `cell ${cell.ordinal + 1} of ${spec.cells.length} (${world}${arm ? arm.label : `arm ${cell.arm}`}, seed ${cell.seed})`;
}

/* ------------------------------------------------------------ templates */

export interface LabLadderTemplate {
  readonly id: string;
  readonly label: string;
  readonly blurb: string;
  readonly mode: LabModeId;
  /** The package a base must have run on: the arms are that package's levers. */
  readonly basePackageId: string;
  readonly seedsPerArm: number;
  readonly arms: readonly LabLadderArmRequest[];
  /** Rungs of the written plan this template cannot express, and why. */
  readonly notExpressed: readonly string[];
}

const ladderSigmas = (id: string): string => {
  const found = LTX25_LAB_STAGE2_LADDERS.find((ladder) => ladder.id === id);
  if (!found) throw new Error(`No stage-2 ladder ${id}`);
  return found.sigmas;
};

/**
 * THE OWNER'S QUALITY LADDER (lab plan step 8), the first built-in template.
 * Built, not run: the lead starts it from a Lab-fork House Run of each world,
 * and the owner's eye on two seeds decides which rung, if any, enters Max.
 * Every arm changes ONE Declared Slot of `ltx25-lab-i2v-two-stage` (or swaps
 * to its BF16 twin) against the control; the BF16 rung is last, so a
 * guardian refusal under `--gpu-only` halts the ladder with every other rung
 * already rendered, which is how the plan says it is "skipped with step 3's
 * refusal shown".
 */
export const LAB_OWNER_QUALITY_LADDER: LabLadderTemplate = Object.freeze({
  id: "owner-quality-ladder-v1",
  label: "The owner's quality ladder",
  blurb: "R0 control (the Lab fork at House), then one lever per rung: a CRF-12 save, a 10-bit save, no start-picture compression, the vendor Python stage-2 ladder, a gentler stage-2 opening, and BF16 last. Two seeds per rung.",
  mode: "i2v",
  basePackageId: LTX25_LAB_I2V_PACKAGE_ID,
  seedsPerArm: LAB_LADDER_DEFAULT_SEEDS_PER_ARM,
  arms: Object.freeze([
    Object.freeze({ rung: "R1a", knob: "slot:saveCrf", value: LTX25_MASTER_ENCODE_CRF, label: "Save at CRF 12 (first generation near-lossless)" }),
    Object.freeze({ rung: "R1b", knob: "slot:bitDepth", value: 10, label: "Save 10-bit (High 10)" }),
    Object.freeze({ rung: "R2", knob: "slot:inputCompression", value: 0, label: "No start-picture compression" }),
    Object.freeze({ rung: "R3", knob: "slot:stage2Ladder", value: ladderSigmas("vendor-python-4"), label: "Stage 2 on the vendor Python ladder (from 0.909)" }),
    Object.freeze({ rung: "R4a", knob: "slot:stage2Ladder", value: ladderSigmas("open-0.725"), label: "Stage 2 opened at 0.725 (repaints less)" }),
    Object.freeze({ rung: "BF16", knob: LAB_LADDER_PACKAGE_KNOB, value: LTX25_LAB_I2V_BF16_PACKAGE_ID, label: "BF16 transformer and Gemma" }),
  ]),
  notExpressed: Object.freeze([
    "R1 as written changes two levers at once (a low-CRF save AND 10-bit); it is split into R1a and R1b so each arm changes one.",
    "R4b (opening at 0.909375) is the vendor Python ladder's own values, so it is R3; it is not run twice.",
    "R0' (a Reproduce of an actual reel clip from its receipt) needs a shot's recipe brought into the Lab; start each world's base from the clip's keyframe and bound prompt instead.",
    "R5 (the export finishing chain against a plain master) is a CPU encode of finished clips, not a Declared Slot of the render; it belongs to the Upscale tool's master encode (plan step 9).",
    "BF16 renders only when ComfyUI runs under d0 or d1; under --gpu-only the guardian refuses it by name and the ladder halts there, after every other rung.",
  ]),
});

export const LAB_LADDER_TEMPLATES: readonly LabLadderTemplate[] = Object.freeze([LAB_OWNER_QUALITY_LADDER]);

export function labLadderTemplate(id: string): LabLadderTemplate | null {
  return LAB_LADDER_TEMPLATES.find((template) => template.id === id) ?? null;
}

/* ------------------------------------------------ the compiled-graph diff */

type Graph = Readonly<Record<string, unknown>>;

interface GraphSide {
  readonly graph: Graph;
  /** The package's Declared Slots: a difference at one of their paths is named by the slot. */
  readonly slots: readonly { readonly id: string; readonly path: readonly (string | number)[] }[];
}

function node(graph: Graph, id: string): { classType: string | null; inputs: Record<string, unknown> } | null {
  const value = graph[id];
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as { class_type?: unknown; inputs?: unknown };
  const inputs = entry.inputs && typeof entry.inputs === "object" && !Array.isArray(entry.inputs)
    ? entry.inputs as Record<string, unknown>
    : {};
  return { classType: typeof entry.class_type === "string" ? entry.class_type : null, inputs };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Every difference between two SUBMITTED graphs, named: `slot:<id>` where the
 * difference sits at a Declared Slot's path (in either package), else
 * `graph:<node>` for a node that is missing or changed class and
 * `graph:<node>.<field>` for a literal no slot explains. Slots in `ignore`
 * (the per-Run output prefix and input-file names) are skipped: they differ
 * between any two Runs and are not choices.
 */
export function labLadderGraphDifferences(a: GraphSide, b: GraphSide, ignore: ReadonlySet<string>): readonly string[] {
  const owners = new Map<string, string>();
  for (const slot of [...a.slots, ...b.slots]) {
    if (slot.path.length >= 3) owners.set(`${slot.path[0]}\0${slot.path[1]}\0${slot.path[2]}`, slot.id);
  }
  const found = new Set<string>();
  const ids = [...new Set([...Object.keys(a.graph), ...Object.keys(b.graph)])];
  for (const id of ids) {
    const left = node(a.graph, id);
    const right = node(b.graph, id);
    if (!left || !right || left.classType !== right.classType) {
      found.add(`graph:${id}`);
      continue;
    }
    for (const field of new Set([...Object.keys(left.inputs), ...Object.keys(right.inputs)])) {
      if (same(left.inputs[field], right.inputs[field])) continue;
      const owner = owners.get(`${id}\0inputs\0${field}`);
      if (owner) {
        if (!ignore.has(owner)) found.add(`slot:${owner}`);
      } else {
        found.add(`graph:${id}.${field}`);
      }
    }
  }
  return Object.freeze([...found].sort());
}

const LOADER = /Loader/;

/**
 * Is this arm exactly one change from the control, as the two compiled graphs
 * show it? A slot arm must differ in its own slot and nothing else (slots
 * derived from it are listed, not counted); the precision arm must differ in
 * weight-loader literals only. Null when it holds, else the refusal.
 */
export function labLadderArmRefusal(input: {
  readonly arm: Pick<LabLadderArm, "knob" | "label">;
  readonly differences: readonly string[];
  readonly derivedSlotIds: ReadonlySet<string>;
  /** Class of each node in the control's graph, for the precision check. */
  readonly classOf: (nodeId: string) => string | null;
}): string | null {
  const { arm } = input;
  const counted = input.differences.filter((difference) =>
    !(difference.startsWith("slot:") && input.derivedSlotIds.has(difference.slice(5))));
  if (counted.length === 0) {
    return `${arm.label}: the compiled graph is identical to the control's, so this arm would measure noise (a knob that reaches nothing is how the Bench lost two of its five axes).`;
  }
  if (arm.knob === LAB_LADDER_PACKAGE_KNOB) {
    const outside = counted.filter((difference) => {
      const match = /^graph:([^.]+)\./.exec(difference);
      return !match || !LOADER.test(input.classOf(match[1]) ?? "");
    });
    return outside.length === 0
      ? null
      : `${arm.label}: the twin package differs from the control in more than its weights (${outside.join(", ")}).`;
  }
  /* A word arm moves the words, which every Lab package binds at its `prompt` slot. */
  const expected = arm.knob === LAB_LADDER_PROMPT_KNOB ? "slot:prompt" : arm.knob;
  if (counted.length === 1 && counted[0] === expected) return null;
  return `${arm.label}: the compiled graphs differ in ${counted.length === 1 ? counted[0] : `${counted.length} places (${counted.join(", ")})`}, not exactly ${expected}.`;
}

/* ------------------------------------------------------------ the Word test */

/** A Word test takes out 1 to 10 phrases, one per arm (issue #241: "1-10 words or phrases in its prompt"). */
export const LAB_WORD_TEST_MAX_PHRASES = 10;
export const LAB_WORD_TEST_PHRASE_MAX = 200;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Every place the phrase stands in the words as whole words, case aside, in order. */
export function labWordOccurrences(prompt: string, phrase: string): { readonly start: number; readonly end: number }[] {
  const needle = phrase.trim();
  if (!needle) return [];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_'’-])${needle.split(/\s+/).map(escapeRegExp).join("\\s+")}(?![\\p{L}\\p{N}_'’-])`, "giu");
  return [...prompt.matchAll(pattern)].map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
}

/**
 * A WORD ARM'S WORDS: the base's own, with every place the phrase stands taken out, each with one space beside it
 * (the one before it, else the one after), so "by the frozen stream, her" reads "by the, her". Nothing else is
 * touched: no word is added, reworded or moved, and the preview shows the result exactly. Refused when the phrase is
 * not there, or when taking it out leaves no words.
 */
export function labWordArmPrompt(prompt: string, phrase: string): { readonly prompt: string; readonly removed: number } | { readonly refusal: string } {
  const places = labWordOccurrences(prompt, phrase);
  if (!places.length) return { refusal: `"${phrase.trim()}" is not in the take's words as whole words.` };
  let out = "";
  let from = 0;
  for (const place of places) {
    let start = place.start;
    let end = place.end;
    if (start > from && /\s/.test(prompt[start - 1])) start -= 1;
    else if (end < prompt.length && /\s/.test(prompt[end])) end += 1;
    out += prompt.slice(from, start);
    from = end;
  }
  out += prompt.slice(from);
  if (!out.trim()) return { refusal: `Taking out "${phrase.trim()}" leaves no words to render.` };
  return { prompt: out, removed: places.length };
}

const wordTokens = (text: string) => [...text.toLowerCase().matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)].map((match) => match[0]);

/**
 * THE WORDS DIFFER IN THEIR PHRASE AND NOTHING ELSE, checked apart from how the arm's words were made: as words, the
 * arm's are the base's with every run of the phrase's words taken out and the phrase is no longer among them; as
 * characters, the arm's are the base's with some taken away and none added. Null when it holds, else the refusal.
 */
export function labWordArmWordsRefusal(basePrompt: string, armPrompt: string, phrase: string): string | null {
  const said = wordTokens(phrase);
  if (!said.length) return `"${phrase}" has no words to take out.`;
  const base = wordTokens(basePrompt);
  const kept: string[] = [];
  for (let index = 0; index < base.length;) {
    if (said.every((word, offset) => base[index + offset] === word)) { index += said.length; continue; }
    kept.push(base[index]);
    index += 1;
  }
  const arm = wordTokens(armPrompt);
  if (kept.length === base.length) return `"${phrase}" is not among the take's words.`;
  if (arm.join(" ") !== kept.join(" ")) return `The words differ from the take's in more than "${phrase}".`;
  if (arm.some((_, index) => said.every((word, offset) => arm[index + offset] === word))) return `"${phrase}" is still in the words.`;
  let at = 0;
  for (const character of armPrompt) {
    at = basePrompt.indexOf(character, at);
    if (at < 0) return `The words carry characters the take's do not: only "${phrase}" may be taken out.`;
    at += character.length;
  }
  return null;
}

/** The arm's label in the grid: what it leaves out. */
export function labWordArmLabel(phrase: string): string {
  return `Without "${phrase.trim()}"`;
}

/** A ladder whose arms each take out a phrase: a Word test. */
export function isLabWordTest(spec: Pick<LabLadderSpec, "arms">): boolean {
  return spec.arms.length > 1 && spec.arms.slice(1).every((arm) => arm.knob === LAB_LADDER_PROMPT_KNOB);
}
