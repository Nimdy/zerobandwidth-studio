/**
 * THE SET'S COVERAGE, ITS READINESS AND ITS ADVISORIES (Training Studio §5.3,
 * issue #181). Client-safe and pure.
 *
 * Counts only, from the set's own records: the artist's coverage tags (an
 * angle or a framing an instrument proposed stays marked as proposed until the
 * artist confirms it), each item's lineage (its world is its lineage root, the
 * t2v Run that drew the world), its kind and who made it. The readiness line
 * is facts, never a green tick; a gap is a fact ("no back view"), never a
 * prompt; an advisory is advice and never a gate: nothing here refuses,
 * reorders or rewrites an item.
 *
 * Not in this pass (the CPU measure pass, spec B11, is not built): a face's
 * size at the training bucket, letterbox rows, and the light scatter. The
 * board says so instead of drawing an empty measurement.
 */

import {
  TRAINING_ANGLES,
  TRAINING_FRAMINGS,
  captionCarriesTrigger,
  type CaptionLintFinding,
  type TrainingItemView,
  type TrainingRole,
} from "@/lib/training/training-contract";

export type TrainingAngle = (typeof TRAINING_ANGLES)[number];
export type TrainingFraming = (typeof TRAINING_FRAMINGS)[number];

export const ANGLE_LABELS: Readonly<Record<TrainingAngle, string>> = Object.freeze({
  front: "front",
  "three-quarter-left": "¾ L",
  "three-quarter-right": "¾ R",
  "profile-left": "profile L",
  "profile-right": "profile R",
  back: "back",
});

export const FRAMING_LABELS: Readonly<Record<TrainingFraming, string>> = Object.freeze({
  close: "close",
  chest: "chest",
  waist: "waist",
  knees: "knees",
  full: "full",
  wide: "wide",
});

/** A world holding more than this share of the kept items is flagged: whatever is the same in every picture becomes her (PLAN T13). */
export const WORLD_SHARE_FLAG = 0.25;
/** Two frames of one take this close are near-duplicates. */
export const NEAR_DUPLICATE_FRAMES = 24;

export interface CoverageWorld {
  readonly key: string;
  /** The artist's world label on any of its items, else the root Run's words, cut. */
  readonly label: string;
  readonly rootRunId: string | null;
  readonly count: number;
  readonly share: number;
  readonly flagged: boolean;
}

export interface CoverageBoard {
  readonly angle: { readonly counts: Readonly<Record<TrainingAngle, number>>; readonly proposed: number; readonly untagged: number };
  readonly framing: { readonly counts: Readonly<Record<TrainingFraming, number>>; readonly proposed: number; readonly untagged: number };
  readonly worlds: readonly CoverageWorld[];
  readonly light: readonly { readonly tag: string; readonly count: number }[];
  readonly kinds: { readonly stills: number; readonly clips: number };
  /** canvas: the subject's own Canvas pictures (character-view items), neither LTX-carried nor LTX-drawn. */
  readonly madeBy: { readonly carried: number; readonly drawn: number; readonly canvas: number; readonly unknown: number };
}

export type CoverageFilter =
  | { readonly axis: "angle"; readonly value: TrainingAngle }
  | { readonly axis: "framing"; readonly value: TrainingFraming }
  | { readonly axis: "world"; readonly value: string }
  | { readonly axis: "light"; readonly value: string }
  | { readonly axis: "kind"; readonly value: "still" | "clip" }
  | { readonly axis: "made-by"; readonly value: "ltx-carried" | "ltx-drawn" | "canvas" | "unknown" }
  | { readonly axis: "role"; readonly value: TrainingRole };

function kept(items: readonly TrainingItemView[]): TrainingItemView[] {
  return items.filter((item) => item.role !== "dropped");
}

/** A character-view item's world is the character's Canvas: studio pictures on one plain ground, which binds to her unless captions name it (§8ci). */
export function worldKey(item: TrainingItemView): string {
  if (item.kind === "character-view") return `canvas:${item.source.characterId}`;
  return item.lineage?.rootRunId ?? `unknown:${item.source.runId}`;
}

/** Where an item was made, for the made-by cells and filter. */
export function madeByOf(item: TrainingItemView): "ltx-carried" | "ltx-drawn" | "canvas" | "unknown" {
  if (item.kind === "character-view") return "canvas";
  return item.lineage?.madeBy === "ltx-carried" || item.lineage?.madeBy === "ltx-drawn" ? item.lineage.madeBy : "unknown";
}

function cut(text: string, max = 28): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function coverageBoard(items: readonly TrainingItemView[]): CoverageBoard {
  const keep = kept(items);
  const angle = Object.fromEntries(TRAINING_ANGLES.map((value) => [value, 0])) as Record<TrainingAngle, number>;
  const framing = Object.fromEntries(TRAINING_FRAMINGS.map((value) => [value, 0])) as Record<TrainingFraming, number>;
  let angleProposed = 0;
  let angleUntagged = 0;
  let framingProposed = 0;
  let framingUntagged = 0;
  const worlds = new Map<string, { label: string | null; rootRunId: string | null; rootPrompt: string; count: number }>();
  const light = new Map<string, number>();
  let stills = 0;
  let clips = 0;
  const madeBy = { carried: 0, drawn: 0, canvas: 0, unknown: 0 };
  for (const item of keep) {
    if (item.tags.angle) {
      angle[item.tags.angle.value] += 1;
      if (item.tags.angle.by === "instrument") angleProposed += 1;
    } else angleUntagged += 1;
    if (item.tags.framing) {
      framing[item.tags.framing.value] += 1;
      if (item.tags.framing.by === "instrument") framingProposed += 1;
    } else framingUntagged += 1;
    const key = worldKey(item);
    const world = worlds.get(key) ?? { label: item.kind === "character-view" ? "the Canvas pictures (plain ground)" : null, rootRunId: item.lineage?.rootRunId ?? null, rootPrompt: item.lineage?.rootPrompt ?? "", count: 0 };
    world.count += 1;
    if (!world.label && item.tags.worldLabel) world.label = item.tags.worldLabel;
    worlds.set(key, world);
    for (const tag of item.tags.light ?? []) light.set(tag, (light.get(tag) ?? 0) + 1);
    if (item.kind === "take-clip") clips += 1;
    else stills += 1;
    const made = madeByOf(item);
    if (made === "ltx-carried") madeBy.carried += 1;
    else if (made === "ltx-drawn") madeBy.drawn += 1;
    else if (made === "canvas") madeBy.canvas += 1;
    else madeBy.unknown += 1;
  }
  const total = keep.length;
  return Object.freeze({
    angle: Object.freeze({ counts: Object.freeze(angle), proposed: angleProposed, untagged: angleUntagged }),
    framing: Object.freeze({ counts: Object.freeze(framing), proposed: framingProposed, untagged: framingUntagged }),
    worlds: Object.freeze([...worlds.entries()].map(([key, world]) => {
      const share = total ? world.count / total : 0;
      return Object.freeze({
        key,
        label: world.label ?? (world.rootPrompt ? cut(world.rootPrompt) : world.rootRunId ? `world ${world.rootRunId.slice(0, 8)}` : "lineage unknown"),
        rootRunId: world.rootRunId,
        count: world.count,
        share,
        flagged: total >= 4 && share > WORLD_SHARE_FLAG,
      });
    }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))),
    light: Object.freeze([...light.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))),
    kinds: Object.freeze({ stills, clips }),
    madeBy: Object.freeze(madeBy),
  });
}

export interface ReadinessFacts {
  readonly kept: number;
  readonly train: number;
  readonly heldOut: number;
  readonly dropped: number;
  readonly stills: number;
  readonly clips: number;
  readonly worlds: number;
  readonly carried: number;
  readonly drawn: number;
  readonly canvas: number;
  readonly trainWithTrigger: number;
  /** Each train item is drawn about this many times in `steps` steps at batch size 1 (arithmetic: steps / train items). */
  readonly seenEach: number | null;
  readonly steps: number;
}

export function readinessFacts(items: readonly TrainingItemView[], trigger: string, steps: number): ReadinessFacts {
  const board = coverageBoard(items);
  const train = items.filter((item) => item.role === "train");
  return Object.freeze({
    kept: items.filter((item) => item.role !== "dropped").length,
    train: train.length,
    heldOut: items.filter((item) => item.role === "held-out").length,
    dropped: items.filter((item) => item.role === "dropped").length,
    stills: board.kinds.stills,
    clips: board.kinds.clips,
    worlds: board.worlds.length,
    carried: board.madeBy.carried,
    drawn: board.madeBy.drawn,
    canvas: board.madeBy.canvas,
    trainWithTrigger: train.filter((item) => captionCarriesTrigger(item.caption, trigger)).length,
    seenEach: train.length ? steps / train.length : null,
    steps,
  });
}

/** The gaps, as facts: an axis the artist has tagged with a value at zero, and a world past its share. Never a prompt. */
export function coverageGaps(board: CoverageBoard): string[] {
  const out: string[] = [];
  const angleTagged = Object.values(board.angle.counts).some((count) => count > 0);
  if (angleTagged) {
    for (const value of TRAINING_ANGLES) if (board.angle.counts[value] === 0) out.push(`no ${ANGLE_LABELS[value]} view`);
  }
  const framingTagged = Object.values(board.framing.counts).some((count) => count > 0);
  if (framingTagged) {
    for (const value of ["close", "wide"] as const) if (board.framing.counts[value] === 0) out.push(`no ${FRAMING_LABELS[value]}`);
  }
  for (const world of board.worlds) if (world.flagged) out.push(`${world.label} is ${Math.round(world.share * 100)}%`);
  return out;
}

export type AdvisoryKind = "hands" | "world-share" | "near-duplicate" | "judging-world" | "lint" | "trigger-missing";

export interface ItemAdvisory {
  readonly kind: AdvisoryKind;
  readonly words: string;
}

export interface AdvisoryContext {
  readonly items: readonly TrainingItemView[];
  readonly trigger: string;
  /** "human" draws the hands advisory on every item (a human's hands are the hardest thing drawn). */
  readonly embodiment: string | null;
  /** The lineage roots of the takes the judging words and the before reel came from: a train item from one of them is a judged world. */
  readonly judgingRoots: ReadonlySet<string>;
}

/** The advisories on one item, in a fixed order. Advice only: nothing is refused on them. */
export function itemAdvisories(item: TrainingItemView, context: AdvisoryContext): ItemAdvisory[] {
  const out: ItemAdvisory[] = [];
  if (item.role === "dropped") return out;
  if (context.embodiment === "human") out.push({ kind: "hands", words: "check the hands" });
  const board = coverageBoard(context.items);
  const world = board.worlds.find((entry) => entry.key === worldKey(item));
  if (world?.flagged) out.push({ kind: "world-share", words: `${world.label} is ${Math.round(world.share * 100)}% of the set` });
  const duplicate = context.items.find((other) => other.itemId !== item.itemId && other.role !== "dropped" && (
    other.bytesSha256 === item.bytesSha256
    || (other.kind === "take-frame" && item.kind === "take-frame" && other.source.runId === item.source.runId && typeof other.source.frame === "number" && typeof item.source.frame === "number" && Math.abs(other.source.frame - item.source.frame) <= NEAR_DUPLICATE_FRAMES)
  ));
  if (duplicate) out.push({ kind: "near-duplicate", words: duplicate.bytesSha256 === item.bytesSha256 ? `the same bytes as item ${duplicate.position}` : `within ${NEAR_DUPLICATE_FRAMES} frames of item ${duplicate.position}` });
  if (item.role === "train" && item.lineage && context.judgingRoots.has(item.lineage.rootRunId)) out.push({ kind: "judging-world", words: "a judging world, trained on: the previews there will not show a held-out world" });
  const lint = item.lint.filter((finding: CaptionLintFinding) => finding.kind !== "trigger-missing");
  if (lint.length) out.push({ kind: "lint", words: `${lint.length} underline${lint.length === 1 ? "" : "s"} in the caption` });
  if (!captionCarriesTrigger(item.caption, context.trigger)) out.push({ kind: "trigger-missing", words: item.role === "train" ? "no trigger (a train caption is refused without it)" : "no trigger" });
  return out;
}

export function itemMatches(item: TrainingItemView, filter: CoverageFilter | null): boolean {
  if (!filter) return true;
  switch (filter.axis) {
    case "angle": return item.tags.angle?.value === filter.value;
    case "framing": return item.tags.framing?.value === filter.value;
    case "world": return worldKey(item) === filter.value;
    case "light": return (item.tags.light ?? []).includes(filter.value);
    case "kind": return filter.value === "clip" ? item.kind === "take-clip" : item.kind !== "take-clip";
    case "made-by": return madeByOf(item) === filter.value;
    case "role": return item.role === filter.value;
  }
}
