import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import { STORYBOARD_MIN_HOLD_SECONDS } from "@/lib/projects/storyboard-board-types";
import type { PacingClass, PacingV1, SectionPlanSlotV1 } from "./director-types";
import { phraseBankSeeded } from "./phrase-bank";

/**
 * CODE OWNS TIME (ARTIST_DIRECTOR_DESIGN §5.7, §7.1; T1-T6).
 *
 * The section plan's brain says what each section is FOR -- its places, its
 * energy, how many cuts it wants -- and this module decides how long each cut
 * holds. A section's slots always add up to the section, exactly, so every
 * section ends on its measured boundary and the board ends with the song; no
 * slot is shorter than a take can be (1 s) or longer than the longest take
 * measured (16.04 s, `ltx-timing.ts`). The brain's own slot lengths are taken
 * when they already obey that, and otherwise drawn from the piece's pacing
 * grammar with the run seed, so a rerun repeats itself.
 *
 * WHY THE BARS ARE NOT THE READING'S ROUNDED BARS. The reading rounds each
 * section's bar count to 0.01 (`song-reading.ts`); at 175 BPM that is up to
 * seven milliseconds a section, and thirteen sections of it put the last cut
 * past half a frame (T3). A section's bars here are its measured seconds over
 * the bar length, unrounded, so bars x bar length gives back the seconds.
 *
 * A FRACTION OF A BAR rides on the slot at the end it belongs to, so every
 * interior cut stays on a bar line (the design's `fractionalEnds`): a PICKUP
 * before the section's first downbeat (`leadBars`) on the FIRST slot, a
 * section that ends off the grid on the LAST. Before 2026-09-24 both rode on
 * the last slot, which put every cut of a section with a pickup one pickup
 * early -- half a second before each downbeat on the proving song.
 *
 * THE BRAIN'S OWN LENGTHS SURVIVE THE ROUNDING IT WAS SHOWN. The section
 * plan's prompt shows each section's bars to 0.01, and the section's real
 * length is its measured seconds over the bar; a brain that wrote
 * [1,1,2,...,1] for a section shown as 16 bars that is 16.0001 had its whole
 * rhythm thrown away and redrawn by the grammar (10 of 12 PACE notes on the
 * Spark's plan, 2026-09-25). Its lengths are now walked as cut points: each
 * interior cut within `BRAIN_SNAP_BARS` of a bar line is put on it, and the
 * LAST slot takes the section's remainder -- never the first, because every
 * interior cut is a running sum and a residual folded into the first slot
 * would move every cut after it off its bar line.
 *
 * A SET PIECE'S TWO SLOTS COME FIRST (the set-piece design, 2026-09-26). A
 * section with a set piece opens on its bridge, whose hold is the whole bars
 * nearest 8 s within 6-12 s -- the length every Worlds bridge and E3 ran at,
 * 24/24 continuous -- falling back to anything from 4.1 s to 16.04 s; then its
 * landing, at least a take long, drawn from the pacing; then the rest of the
 * section from the pacing, as before. At 116 BPM the bridge is 4 bars
 * (8.28 s). A section that cannot hold a 4.1 s bridge and a landing drops its
 * set piece, and the caller says so (SETPIECE-SHORT).
 *
 * Pure: no clock, no store, no model. The same inputs partition the same way.
 */

export interface PartitionBarsInput {
  /** The section's length in bars, possibly fractional. */
  readonly bars: number;
  readonly barSeconds: number;
  readonly energyRole: PacingClass;
  /** The piece's pacing grammar; absent means an even two-or-four-bar default. */
  readonly pacing: PacingV1 | null;
  /** How many cuts the brain asked for, or null to let the grammar decide. */
  readonly slotCount: number | null;
  /** The brain's own slot lengths, used when they already add up and every one is a take that can render. */
  readonly slotBars: readonly number[] | null;
  readonly runSeed: number;
  /** A stable key for this section's draws ("section|3"). */
  readonly key: string;
  /**
   * How far the section's first downbeat is from its start, in bars (0 to
   * under 1). Absent or 0: the section starts on a bar line, and any fraction
   * is at its end.
   */
  readonly leadBars?: number;
  /**
   * Reserve a set piece's two slots first: its bridge (slot 0) and its landing
   * (slot 1). `bridgeBars` asks for the bridge's whole bars; absent, code
   * chooses the hold nearest 8 s.
   */
  readonly setPiece?: { readonly bridgeBars?: number } | null;
}

export type PartitionBarsResult =
  | {
    readonly ok: true;
    readonly slots: readonly SectionPlanSlotV1[];
    /** Where the answer came from: the brain's lengths as given, or drawn by code. */
    readonly source: "brain" | "grammar";
    /** Said, never refusing: a slot count code had to move to make the section fit. */
    readonly notes: readonly string[];
    /** The set piece's opening slot (its landing is the next), or null: none asked, or dropped (`setPieceDropped`). */
    readonly setPieceSlot?: number | null;
    /** Why an asked-for set piece could not be held: the section is too short for a bridge and its landing. */
    readonly setPieceDropped?: string;
  }
  | { readonly ok: false; readonly error: string };

/*
 * WITH NO GRAMMAR SET: two- and four-bar cuts where the song builds or is full,
 * four- and eight-bar holds where it is sparse or stops (the set-piece design,
 * 2026-09-26: 37 of Love Has a Shape's 43 shots were exactly two bars, the
 * quiet sections cut as fast as the chorus).
 */
const FALLBACK_PACING: Readonly<Record<PacingClass, PacingV1["byClass"][PacingClass]>> = Object.freeze({
  sparse: { barsPerCut: [4, 8], weights: [1, 1] },
  build: { barsPerCut: [2, 4], weights: [1, 1] },
  full: { barsPerCut: [2, 4], weights: [1, 1] },
  stop: { barsPerCut: [4, 8], weights: [1, 1] },
});

/** The set piece's bridge: the hold it aims for, the band it prefers, and the band it accepts. */
export const SET_PIECE_BRIDGE_SECONDS = Object.freeze({ target: 8, preferred: [6, 12] as const, accepted: [4.1, LTX25_MEASURED_SAFE_SECONDS] as const });
/* Bars are compared to a millionth: far under a frame at any tempo a song has. */
const EPSILON = 1e-6;
/*
 * How far the brain's lengths may miss a bar line, or the section's total,
 * and still be its rhythm: twice the 0.01 the section plan's bars are shown
 * to. At 175 BPM that is 27 ms; a cut this near a bar line was meant for it.
 */
export const BRAIN_SNAP_BARS = 0.02;

/** The longest hold in whole bars and the shortest, at this bar length. */
export function slotBarBounds(barSeconds: number): { readonly minBars: number; readonly maxBars: number } {
  return {
    minBars: Math.max(1, Math.ceil(STORYBOARD_MIN_HOLD_SECONDS / barSeconds - EPSILON)),
    maxBars: Math.floor(LTX25_MEASURED_SAFE_SECONDS / barSeconds + EPSILON),
  };
}

function holdOk(bars: number, barSeconds: number): boolean {
  const seconds = bars * barSeconds;
  return seconds >= STORYBOARD_MIN_HOLD_SECONDS - 1e-9 && seconds <= LTX25_MEASURED_SAFE_SECONDS + 1e-9;
}

function weighted(row: PacingV1["byClass"][PacingClass], draw: number): number {
  const total = row.weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  let at = draw * total;
  for (let index = 0; index < row.barsPerCut.length; index += 1) {
    at -= Math.max(0, row.weights[index]);
    if (at < 0) return row.barsPerCut[index];
  }
  return row.barsPerCut[row.barsPerCut.length - 1];
}

/** Whole-bar lengths nudged, one bar at a time, until they add up to `whole` and each is in bounds. */
function fitWhole(lengths: number[], whole: number, minBars: number, maxBars: number): number[] {
  const out = lengths.map((bars) => Math.min(maxBars, Math.max(minBars, Math.round(bars))));
  let diff = whole - out.reduce((sum, bars) => sum + bars, 0);
  while (diff > 0) {
    let at = -1;
    for (let index = out.length - 1; index >= 0; index -= 1) if (out[index] < maxBars && (at < 0 || out[index] < out[at])) at = index;
    if (at < 0) break;
    out[at] += 1;
    diff -= 1;
  }
  while (diff < 0) {
    let at = -1;
    for (let index = 0; index < out.length; index += 1) if (out[index] > minBars && (at < 0 || out[index] > out[at])) at = index;
    if (at < 0) break;
    out[at] -= 1;
    diff += 1;
  }
  return out;
}

/**
 * Cut one section into slots. Refuses only when no cut can exist: a section
 * shorter than one take (merge it with a neighbour in the song reading).
 */
export function partitionBars(input: PartitionBarsInput): PartitionBarsResult {
  if (input.setPiece) {
    const held = partitionSetPiece(input, input.setPiece);
    if (held.ok) return held.result;
    if (held.dropped === undefined) return { ok: false, error: held.error };
    /* Too short for a set piece: the section is cut as any other, and the caller says the set piece was dropped. */
    const rest = partitionBars({ ...input, setPiece: null });
    return rest.ok ? { ...rest, setPieceSlot: null, setPieceDropped: held.dropped } : rest;
  }
  const { bars, barSeconds } = input;
  if (!(bars > 0) || !(barSeconds > 0)) return { ok: false, error: "The section has no length." };
  const seconds = bars * barSeconds;
  if (seconds < STORYBOARD_MIN_HOLD_SECONDS - 1e-9) {
    return {
      ok: false,
      error: `The section lasts ${seconds.toFixed(3)} s, shorter than any take (${STORYBOARD_MIN_HOLD_SECONDS} s). Merge it with its neighbour in the song reading.`,
    };
  }

  /* The brain's own lengths, when they are a plan already: they fill the section, render, and cut on bar lines. */
  const leadIn = input.leadBars && input.leadBars > EPSILON && input.leadBars < 1 - EPSILON ? input.leadBars : 0;
  const snapped = input.slotBars && input.slotBars.length > 0 ? snapBrainBars(input.slotBars, bars, leadIn) : null;
  if (snapped && snapped.every((slot) => slot > 0 && holdOk(slot, barSeconds))) {
    return { ok: true, slots: snapped.map((slot) => ({ bars: slot })), source: "brain", notes: [] };
  }

  const notes: string[] = [];
  if (input.slotBars && input.slotBars.length > 0) {
    notes.push(`The lengths asked for (${input.slotBars.join(", ")} bars) do not make ${Number(bars.toFixed(4))} bars of takes that can render, so code drew them from the pacing.`);
  }
  if (holdOk(bars, barSeconds) && (input.slotCount === 1 || bars < 1 - EPSILON)) {
    return { ok: true, slots: [{ bars }], source: "grammar", notes };
  }

  const { minBars, maxBars } = slotBarBounds(barSeconds);
  if (maxBars < minBars) return { ok: false, error: `At ${barSeconds.toFixed(3)} s a bar, no whole number of bars is a take that can render.` };
  const lead = leadIn < bars ? leadIn : 0;
  const whole = Math.floor(bars - lead + EPSILON);
  let fraction = bars - lead - whole;
  if (fraction < EPSILON) fraction = 0;
  if (whole < minBars) {
    /* Less than one take of whole bars: one slot, pickup, fraction and all (its seconds were checked above). */
    return holdOk(bars, barSeconds)
      ? { ok: true, slots: [{ bars }], source: "grammar", notes }
      : { ok: false, error: `The section's ${Number(bars.toFixed(4))} bars cannot be cut into takes that render.` };
  }

  const row = input.pacing?.byClass[input.energyRole] ?? FALLBACK_PACING[input.energyRole];
  const draw = (index: number) => phraseBankSeeded(input.runSeed, `${input.key}|${index}`, 1_000_000) / 1_000_000;
  const nMin = Math.ceil(whole / maxBars);
  const nMax = Math.max(1, Math.floor(whole / minBars));
  let lengths: number[];
  if (input.slotCount !== null && Number.isInteger(input.slotCount) && input.slotCount > 0) {
    const n = Math.min(nMax, Math.max(nMin, input.slotCount));
    if (n !== input.slotCount) notes.push(`${input.slotCount} cuts cannot fill ${Number(bars.toFixed(4))} bars with takes that render; code made ${n}.`);
    lengths = Array.from({ length: n }, (_, index) => weighted(row, draw(index)));
  } else {
    lengths = [];
    while (lengths.reduce((sum, length) => sum + length, 0) < whole && lengths.length < nMax) lengths.push(weighted(row, draw(lengths.length)));
    if (lengths.length < nMin) lengths.push(...Array.from({ length: nMin - lengths.length }, () => maxBars));
  }
  const fitted = fitWhole(lengths, whole, minBars, maxBars);
  if (fitted.reduce((sum, length) => sum + length, 0) !== whole) {
    return { ok: false, error: `The section's ${whole} whole bars could not be cut into ${fitted.length} takes of ${minBars}-${maxBars} bars.` };
  }

  const slots: number[] = [...fitted];
  /* The pickup rides on the first slot; failing that, it is a slot of its own, or takes a bar from the first slot. */
  if (lead > 0) {
    if (holdOk(slots[0] + lead, barSeconds)) slots[0] += lead;
    else if (holdOk(lead, barSeconds)) slots.unshift(lead);
    else if (slots[0] - 1 >= minBars && holdOk(1 + lead, barSeconds)) {
      slots[0] -= 1;
      slots.unshift(1 + lead);
    } else {
      return { ok: false, error: `The section's first ${lead.toFixed(4)} of a bar has no take to ride on.` };
    }
  }
  /* The fraction rides on the last slot that can hold it; failing that, it takes a bar from the last slot and makes one of its own. */
  if (fraction > 0) {
    let at = -1;
    for (let index = slots.length - 1; index >= 0; index -= 1) {
      if (holdOk(slots[index] + fraction, barSeconds)) {
        at = index;
        break;
      }
    }
    if (at >= 0) slots[at] += fraction;
    else if (holdOk(fraction, barSeconds)) slots.push(fraction);
    else if (slots[slots.length - 1] - 1 >= minBars && holdOk(1 + fraction, barSeconds)) {
      slots[slots.length - 1] -= 1;
      slots.push(1 + fraction);
    } else {
      return { ok: false, error: `The section's last ${fraction.toFixed(4)} of a bar has no take to ride on.` };
    }
  }
  /* The exact section, whatever floating point did: the last slot takes the remainder. */
  const drift = bars - slots.reduce((sum, length) => sum + length, 0);
  slots[slots.length - 1] += drift;
  if (!slots.every((slot) => holdOk(slot, barSeconds))) {
    return { ok: false, error: `The section's ${Number(bars.toFixed(4))} bars could not be cut into takes that render.` };
  }
  return { ok: true, slots: slots.map((slot) => ({ bars: slot })), source: "grammar", notes };
}

type SetPieceCut =
  | { readonly ok: true; readonly result: Extract<PartitionBarsResult, { ok: true }> }
  | { readonly ok: false; readonly dropped: string; readonly error?: undefined }
  | { readonly ok: false; readonly dropped?: undefined; readonly error: string };

/**
 * A SECTION WITH A SET PIECE: the bridge (slot 0), the landing (slot 1), then
 * the rest from the pacing. The pickup rides on the bridge and a fraction on
 * the last slot that can hold it, so every interior cut is on a bar line, and
 * the slots add up to the section exactly (T4).
 */
function partitionSetPiece(input: PartitionBarsInput, setPiece: { readonly bridgeBars?: number }): SetPieceCut {
  const { bars, barSeconds } = input;
  if (!(bars > 0) || !(barSeconds > 0)) return { ok: false, error: "The section has no length." };
  const { minBars, maxBars } = slotBarBounds(barSeconds);
  const leadIn = input.leadBars && input.leadBars > EPSILON && input.leadBars < 1 - EPSILON ? input.leadBars : 0;
  const whole = Math.floor(bars - leadIn + EPSILON);
  let fraction = bars - leadIn - whole;
  if (fraction < EPSILON) fraction = 0;
  const hold = (wholeBars: number) => (wholeBars + leadIn) * barSeconds;
  const within = (seconds: number, [low, high]: readonly [number, number]) => seconds >= low - 1e-9 && seconds <= high + 1e-9;
  /* The bridge leaves at least one take of whole bars for its landing. */
  const candidates = Array.from({ length: Math.max(0, whole - minBars) }, (_, index) => index + 1)
    .filter((wholeBars) => within(hold(wholeBars), SET_PIECE_BRIDGE_SECONDS.accepted));
  const nearest = (list: readonly number[]) => [...list].sort((a, b) => Math.abs(hold(a) - SET_PIECE_BRIDGE_SECONDS.target) - Math.abs(hold(b) - SET_PIECE_BRIDGE_SECONDS.target) || a - b)[0];
  const asked = setPiece.bridgeBars !== undefined && candidates.includes(setPiece.bridgeBars) ? setPiece.bridgeBars : undefined;
  const preferred = candidates.filter((wholeBars) => within(hold(wholeBars), SET_PIECE_BRIDGE_SECONDS.preferred));
  const bridge = asked ?? (preferred.length ? nearest(preferred) : candidates.length ? nearest(candidates) : undefined);
  if (bridge === undefined) {
    return {
      ok: false,
      dropped: `The section lasts ${(bars * barSeconds).toFixed(2)} s, too short to hold a set piece: its bridge needs at least ${SET_PIECE_BRIDGE_SECONDS.accepted[0]} s of whole bars and its landing a take of its own.`,
    };
  }
  const notes: string[] = [];
  if (input.slotBars && input.slotBars.length > 0) notes.push(`A set piece's section is cut by code, its bridge first: the lengths asked for (${input.slotBars.join(", ")} bars) were not used.`);
  const row = input.pacing?.byClass[input.energyRole] ?? FALLBACK_PACING[input.energyRole];
  const draw = (label: string) => phraseBankSeeded(input.runSeed, `${input.key}|${label}`, 1_000_000) / 1_000_000;
  const left = whole - bridge;
  const landingMax = Math.min(maxBars, left);
  /* Two cuts asked for: the landing holds the rest of the section, as far as a take can. */
  const wantedRest = input.slotCount !== null && Number.isInteger(input.slotCount) && input.slotCount >= 2 ? input.slotCount - 2 : null;
  let landing = wantedRest === 0 ? landingMax : Math.min(landingMax, Math.max(minBars, weighted(row, draw("landing"))));
  let rest = left - landing;
  /* A rest too short for a take of its own rides on the landing, or the landing takes it whole. */
  if (rest > 0 && rest < minBars) {
    if (landing + rest <= maxBars) {
      landing += rest;
      rest = 0;
    } else {
      landing -= minBars - rest;
      rest = minBars;
    }
  }
  const slots: number[] = [bridge + leadIn, landing];
  if (rest > 0) {
    const nMin = Math.ceil(rest / maxBars);
    const nMax = Math.max(1, Math.floor(rest / minBars));
    const wanted = wantedRest !== null && wantedRest > 0 ? wantedRest : null;
    if (wantedRest === 0) notes.push(`2 cuts cannot fill the section around its set piece with takes that render; code made more.`);
    let lengths: number[];
    if (wanted !== null) {
      const n = Math.min(nMax, Math.max(nMin, wanted));
      if (n !== wanted) notes.push(`${input.slotCount} cuts cannot fill the section around its set piece with takes that render; code made ${n + 2}.`);
      lengths = Array.from({ length: n }, (_, index) => weighted(row, draw(`rest|${index}`)));
    } else {
      lengths = [];
      while (lengths.reduce((sum, length) => sum + length, 0) < rest && lengths.length < nMax) lengths.push(weighted(row, draw(`rest|${lengths.length}`)));
      if (lengths.length < nMin) lengths.push(...Array.from({ length: nMin - lengths.length }, () => maxBars));
    }
    const fitted = fitWhole(lengths, rest, minBars, maxBars);
    if (fitted.reduce((sum, length) => sum + length, 0) !== rest) {
      return { ok: false, error: `The section's ${rest} bars after its set piece could not be cut into takes of ${minBars}-${maxBars} bars.` };
    }
    slots.push(...fitted);
  }
  /* The fraction rides on the last slot that can hold it, never the bridge while another can. */
  if (fraction > 0) {
    let at = -1;
    for (let index = slots.length - 1; index >= 1; index -= 1) {
      if (holdOk(slots[index] + fraction, barSeconds)) {
        at = index;
        break;
      }
    }
    if (at >= 0) slots[at] += fraction;
    else if (holdOk(fraction, barSeconds)) slots.push(fraction);
    else return { ok: false, dropped: `The section's last ${fraction.toFixed(4)} of a bar has no take to ride on beside its set piece.` };
  }
  const drift = bars - slots.reduce((sum, length) => sum + length, 0);
  slots[slots.length - 1] += drift;
  if (!slots.every((slot) => holdOk(slot, barSeconds)) || !within(slots[0] * barSeconds, SET_PIECE_BRIDGE_SECONDS.accepted)) {
    return { ok: false, dropped: `The section's ${Number(bars.toFixed(4))} bars could not be cut around a set piece into takes that render.` };
  }
  return { ok: true, result: { ok: true, slots: slots.map((slot) => ({ bars: slot })), source: "grammar", notes, setPieceSlot: 0 } };
}

/**
 * The brain's lengths as cut points on the section's bar lines, or null when
 * they are not its rhythm: an interior cut more than `BRAIN_SNAP_BARS` from a
 * bar line (counted from the pickup), or lengths that miss the section's
 * total by more than that. Each interior cut goes on its bar line and the
 * last slot takes exactly what is left, so the slots add up to the section.
 */
function snapBrainBars(slotBars: readonly number[], bars: number, leadIn: number): number[] | null {
  if (!slotBars.every((slot) => Number.isFinite(slot) && slot > 0)) return null;
  const sum = slotBars.reduce((total, slot) => total + slot, 0);
  if (Math.abs(sum - bars) > BRAIN_SNAP_BARS) return null;
  const cuts: number[] = [];
  let at = 0;
  for (const length of slotBars.slice(0, -1)) {
    at += length;
    const line = leadIn + Math.round(at - leadIn);
    if (Math.abs(at - line) > BRAIN_SNAP_BARS) return null;
    cuts.push(line);
  }
  const slots: number[] = [];
  let from = 0;
  for (const cut of cuts) {
    slots.push(cut - from);
    from = cut;
  }
  slots.push(bars - from);
  return slots;
}

/** A run seed from the project's id: stable for a project, different between projects, recorded in the plan. */
export function directorRunSeed(projectId: string): number {
  return phraseBankSeeded(0, `director-run|${projectId}`, 2 ** 31 - 1);
}
