import {
  LAB_LADDER_PACKAGE_KNOB,
  labLadderSeedsFor,
  labPrecisionTwin,
  type LabLadderArmRequest,
  type LabLadderSpec,
} from "@/lib/lab/lab-ladder-plan";
import { adapterLoraName, adapterShaFromLoraName, type AdapterRecord } from "@/lib/adapters/adapter-registry";
import type { LabSlotRule, LabSlotValue } from "@/lib/lab/lab-modes";
import type { LabModeOffer, LabOfferedSlot } from "@/lib/lab/lab-package-bindings";

/** The artist-settable slots the server offers for one exact package, wherever it is offered. */
export function labOfferedSlotsFor(offers: readonly LabModeOffer[], packageId: string): readonly LabOfferedSlot[] {
  for (const offer of offers) {
    for (const engine of offer.engines) {
      const found = engine.packages.find((entry) => entry?.packageId === packageId);
      if (found) return found.slots;
    }
  }
  return [];
}

/**
 * THE LADDERS TAB'S FORM AND GRID, as pure functions (client-safe), so the
 * arms the page sends and the grid it draws are tested as values. The server
 * re-checks everything: an arm this builds is still compiled beside its
 * control and refused unless exactly its one binding differs.
 */

/** A knob the form can step: a slot of the base's package, or its precision twin. */
export interface LabLadderKnobChoice {
  readonly knob: string;
  readonly label: string;
  readonly rule: LabSlotRule | null;
}

export function labLadderKnobChoices(
  packageId: string,
  slots: readonly { readonly id: string; readonly rule: LabSlotRule }[],
): readonly LabLadderKnobChoice[] {
  /*
   * An adapter's NAME is not a ladder knob on this form (swapping who is in the
   * take is a new Render, where its trigger is checked); its strength is, and
   * the server still admits a `slot:adapter` arm only through the same checks.
   */
  const choices: LabLadderKnobChoice[] = slots
    .filter((slot) => slot.rule.valueKind !== "adapter")
    .map((slot) => ({ knob: `slot:${slot.id}`, label: slot.rule.label, rule: slot.rule }));
  const twin = labPrecisionTwin(packageId);
  if (twin) choices.push({ knob: LAB_LADDER_PACKAGE_KNOB, label: `Precision: the same graph on ${twin}`, rule: null });
  return Object.freeze(choices);
}

/**
 * The arms a knob and the typed values make: one arm per value, in the order
 * given, without repeats and without the base's own value (that arm would
 * equal the control). Null with a reason when a value does not parse.
 */
export function labLadderArmsFromForm(input: {
  readonly choice: LabLadderKnobChoice;
  readonly packageId: string;
  /** Enum knobs: the option values ticked. */
  readonly picked: readonly LabSlotValue[];
  /** Numbers: commas/spaces. Typed attention JSON: one complete array per line, retained verbatim. */
  readonly typed: string;
  /** The base's current value of the knob (left out of the arms). */
  readonly baseValue: LabSlotValue | undefined;
}): { readonly arms: readonly LabLadderArmRequest[] } | { readonly refusal: string } {
  const { choice } = input;
  if (choice.knob === LAB_LADDER_PACKAGE_KNOB) {
    const twin = labPrecisionTwin(input.packageId);
    return twin ? { arms: [{ knob: choice.knob, value: twin }] } : { refusal: "This package has no precision twin." };
  }
  let values: LabSlotValue[];
  if (choice.rule?.valueKind === "enum" || choice.rule?.valueKind === "adapter") {
    values = [...input.picked];
  } else if (choice.rule?.valueKind === "attention-spans" || choice.rule?.valueKind === "attention-rows") {
    const lines = input.typed.split(/\r?\n/).filter(line => line.trim().length > 0);
    const max = choice.rule.valueKind === "attention-spans" ? 16384 : 4096;
    for (const line of lines) {
      try { if (line.length > max || !Array.isArray(JSON.parse(line))) return {refusal: "Each attention value must be one bounded JSON array on its own line."}; }
      catch { return {refusal: "Each attention value must be one bounded JSON array on its own line."}; }
    }
    values = lines;
  } else {
    const tokens = input.typed.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean);
    const parsed = tokens.map(Number);
    const bad = tokens.find((_, index) => !Number.isFinite(parsed[index]));
    if (bad !== undefined) return { refusal: `${bad} is not a number.` };
    values = parsed;
  }
  const unique = [...new Set(values)].filter((value) => value !== input.baseValue);
  if (unique.length === 0) return { refusal: "Give at least one value that is not the base's own." };
  return { arms: Object.freeze(unique.map((value) => Object.freeze({ knob: choice.knob, value }))) };
}

/** One row of a world's grid: an arm, and its cell at each seed (null where the seed dedupes away). */
export interface LabLadderGridRow {
  readonly arm: number;
  readonly cells: readonly (number | null)[];
}

export interface LabLadderGridWorld {
  readonly base: number;
  readonly seeds: readonly number[];
  readonly rows: readonly LabLadderGridRow[];
}

/** The arms x seeds grid for each world, as cell ordinals into the spec. */
export function labLadderGrid(spec: Pick<LabLadderSpec, "bases" | "arms" | "cells" | "extraSeeds">): readonly LabLadderGridWorld[] {
  return spec.bases.map((base) => {
    const seeds = labLadderSeedsFor(base.seed, spec.extraSeeds);
    return Object.freeze({
      base: base.index,
      seeds,
      rows: Object.freeze(spec.arms.map((arm) => Object.freeze({
        arm: arm.index,
        cells: Object.freeze(seeds.map((seed) =>
          spec.cells.find((cell) => cell.base === base.index && cell.arm === arm.index && cell.seed === seed)?.ordinal ?? null)),
      }))),
    });
  });
}

/**
 * What Compare opens for one arm of one world: the control and the arm at
 * each seed, control first (A is the reference), at most four takes.
 */
export function labLadderCompareRuns(
  world: LabLadderGridWorld,
  arm: number,
  runOf: (ordinal: number) => string | null,
): readonly string[] {
  const control = world.rows.find((row) => row.arm === 0);
  const row = world.rows.find((candidate) => candidate.arm === arm);
  if (!control || !row) return [];
  const pairs = world.seeds.flatMap((_, index) => [control.cells[index], row.cells[index]]);
  return pairs
    .map((ordinal) => (ordinal === null ? null : runOf(ordinal)))
    .filter((runId): runId is string => runId !== null)
    .slice(0, 4);
}

/*
 * THE PAGE'S PLAIN WORDS (2026-11-15, owner: "a lot of power here and we aren't using it ... it needs to be user
 * friendly for those that do not understand this"). The form asks what the artist wants to find out, and each answer
 * is one of the knobs above: a training run's other save points, the adapter's strength, the quality template, the
 * precision twin, or any other setting. Nothing here widens what a ladder may change; the server still compiles
 * every arm beside its control and refuses any that differs in more than its one binding.
 */

/** One save point of the base take's training run, as "Which save point looks best?" offers it. */
export interface LabLadderCheckpoint {
  /** What the adapter slot binds (`cockpit/<sha256>.safetensors`). */
  readonly value: string;
  readonly sha256: string;
  readonly step: number | null;
  /** "step 800", or the file's SHA prefix when its import recorded no step. */
  readonly label: string;
}

export interface LabLadderCheckpointGoal {
  readonly subject: string;
  /** "run 93b8d96b". */
  readonly runLabel: string;
  /** The base take's own save point ("step 1000"). */
  readonly baseLabel: string;
  /** The run's other registered save points, the most trained first. */
  readonly others: readonly LabLadderCheckpoint[];
  /** The ones ticked to begin with: up to three, spread across the later half of the run. */
  readonly suggested: readonly string[];
}

function shortRun(trainingRunId: string): string {
  return `run ${/^[0-9a-f]{8}-/.test(trainingRunId) ? trainingRunId.slice(0, 8) : trainingRunId}`;
}

/**
 * "Which save point looks best?": the OTHER checkpoints of the same training run as the base take's adapter. Same
 * subject, same trigger, same engine family, so the base's words still carry the trigger and only the weights change;
 * that is why this one adapter change is offered when "who is in it" is not (a different person is a new Render,
 * where its trigger is checked). Null when the base has no adapter, its adapter recorded no training run, or the run
 * has no other save point the picker lists.
 */
export function labLadderCheckpointGoal(baseAdapter: LabSlotValue | undefined, adapters: readonly AdapterRecord[]): LabLadderCheckpointGoal | null {
  const sha256 = adapterShaFromLoraName(baseAdapter);
  if (!sha256) return null;
  const base = adapters.find((adapter) => adapter.sha256 === sha256);
  const runId = base?.provenance.trainingRunId ?? null;
  if (!base || !runId) return null;
  const others = adapters
    .filter((adapter) => adapter.sha256 !== sha256
      && adapter.provenance.trainingRunId === runId
      && adapter.subject === base.subject
      && adapter.trigger === base.trigger
      && adapter.engineFamily === base.engineFamily)
    .sort((a, b) => (b.provenance.checkpointStep ?? -1) - (a.provenance.checkpointStep ?? -1))
    .map((adapter) => Object.freeze({
      value: adapterLoraName(adapter.sha256),
      sha256: adapter.sha256,
      step: adapter.provenance.checkpointStep,
      label: adapter.provenance.checkpointStep !== null ? `step ${adapter.provenance.checkpointStep}` : adapter.sha256.slice(0, 12),
    }));
  if (others.length === 0) return null;
  const steps = [base.provenance.checkpointStep, ...others.map((other) => other.step)].filter((step): step is number => step !== null);
  const half = steps.length ? Math.max(...steps) / 2 : 0;
  const later = others.filter((other) => other.step === null || other.step >= half);
  const pool = later.length ? later : others;
  const suggested = pool.length <= 3 ? pool : [0, Math.round((pool.length - 1) / 2), pool.length - 1].map((index) => pool[index]);
  return Object.freeze({
    subject: base.subject,
    runLabel: shortRun(runId),
    baseLabel: base.provenance.checkpointStep !== null ? `step ${base.provenance.checkpointStep}` : "this take's save point",
    others: Object.freeze(others),
    suggested: Object.freeze(suggested.map((other) => other.value)),
  });
}

/** Three adapter strengths around the base's own (its own left out), to start "How strongly should it apply?". */
export function labLadderStrengthSuggestions(baseStrength: LabSlotValue | undefined): readonly number[] {
  const base = typeof baseStrength === "number" ? baseStrength : 1;
  return Object.freeze([0.5, 0.75, 1, 1.25, 1.5]
    .filter((value) => value !== base)
    .sort((a, b) => Math.abs(a - base) - Math.abs(b - base) || a - b)
    .slice(0, 3)
    .sort((a, b) => a - b));
}

/** How many Runs a ladder admits: every take, at every seed, for the take unchanged and each change. */
export function labLadderRunCount(takes: number, changes: number, seedsPerArm: number): number {
  return takes * (changes + 1) * seedsPerArm;
}

/** A ladder's state as the page says it. */
export const LAB_LADDER_STATE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  running: "rendering",
  stopping: "stopping",
  completed: "done",
  stopped: "stopped",
  halted: "paused: needs you",
  failed: "failed",
});

/** "about 25 min", from one take's own render time; null when that time is unknown. */
export function labLadderDuration(runs: number, secondsEach: number | null): string | null {
  if (secondsEach === null || !Number.isFinite(secondsEach) || secondsEach <= 0) return null;
  const minutes = Math.round((runs * secondsEach) / 60);
  if (minutes < 1) return "under a minute";
  if (minutes < 90) return `about ${minutes} min`;
  const hours = Math.round((minutes / 60) * 2) / 2;
  return `about ${hours} hours`;
}
