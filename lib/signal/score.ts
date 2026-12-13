import { hashSeed } from "@/lib/signal/prng";
import { generateSpec } from "@/lib/signal/generator";
import type { SignalControls, SignalSpec } from "@/lib/signal/types";

/**
 * Seed audition: "sounds good depending on the seed" is a filterable problem.
 * Spec generation costs ~1ms, so Compose can roll N candidate seeds, score
 * each spec structurally, and keep the winner — duds die before they reach
 * your ears. Scores are heuristics for structural sanity (contour, variety,
 * movement, coverage), not taste: they cull the bottom, the genre rails and
 * the DSP carry the top. Fully deterministic: same base seed → same audition
 * → same winner.
 */

export interface SpecScore {
  total: number;
  motif: number;
  drums: number;
  harmony: number;
  arrangement: number;
}

export function scoreSpec(spec: SignalSpec): SpecScore {
  // ── motif/lead: contour variety without wild leaps ──────────────────────────
  const lead = spec.lanes.find((l) => l.id === "lead");
  const leadNotes: number[] = [];
  for (const section of spec.sections) {
    for (const ev of lead?.patterns[section.id] ?? []) {
      if (ev.note != null) leadNotes.push(ev.note);
    }
  }
  let motif = 0;
  if (leadNotes.length >= 6) {
    const distinct = new Set(leadNotes).size;
    motif += Math.min(distinct / 4, 1) * 0.4; // wants ≥4 distinct pitches
    let direction = 0;
    let turns = 0;
    let leaps = 0;
    for (let i = 1; i < leadNotes.length; i += 1) {
      const d = leadNotes[i] - leadNotes[i - 1];
      if (d !== 0 && Math.sign(d) !== direction) {
        if (direction !== 0) turns += 1;
        direction = Math.sign(d);
      }
      if (Math.abs(d) > 9) leaps += 1; // > major 6th = awkward
    }
    motif += Math.min(turns / Math.max(leadNotes.length * 0.25, 1), 1) * 0.4; // contour turns
    motif += Math.max(0, 1 - (leaps / leadNotes.length) * 4) * 0.2; // leap sanity
  }

  // ── drums: hat coverage in a musical band + fills present ──────────────────
  const drums = spec.lanes.find((l) => l.id === "drums");
  let drumsScore = 0;
  if (drums) {
    let hats = 0;
    let kicks = 0;
    let steps = 0;
    for (const section of spec.sections) {
      const evs = drums.patterns[section.id] ?? [];
      steps += section.bars * spec.stepsPerBar;
      for (const ev of evs) {
        if (ev.hit === "hatC" || ev.hit === "hatO") hats += 1;
        if (ev.hit === "kick") kicks += 1;
      }
    }
    const hatDensity = hats / Math.max(steps, 1);
    drumsScore += hatDensity > 0.08 && hatDensity < 0.6 ? 0.5 : 0.15;
    drumsScore += kicks / Math.max(steps / 16, 1) >= 1 ? 0.5 : 0.2; // ≥1 kick/bar avg
  }

  // ── harmony: voicings actually move between bars (no frozen pad) ───────────
  const chords = spec.lanes.find((l) => l.id === "chords");
  let harmony = 0;
  if (chords) {
    let bars = 0;
    let moved = 0;
    for (const section of spec.sections) {
      const byBar = new Map<number, number[]>();
      for (const ev of chords.patterns[section.id] ?? []) {
        if (ev.note == null) continue;
        const bar = Math.floor(ev.step / spec.stepsPerBar);
        const arr = byBar.get(bar) ?? [];
        arr.push(ev.note);
        byBar.set(bar, arr);
      }
      const sorted = [...byBar.entries()].sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < sorted.length; i += 1) {
        bars += 1;
        const a = new Set(sorted[i - 1][1]);
        const b = sorted[i][1];
        if (b.some((n) => !a.has(n))) moved += 1;
      }
    }
    harmony = bars > 0 ? Math.min((moved / bars) * 1.6, 1) : 0;
  }

  // ── arrangement: real energy contrast + sane section count ─────────────────
  const energies = new Set(spec.sections.map((s) => s.energy));
  let arrangement = 0;
  arrangement += energies.has("peak") || energies.has("high") ? 0.5 : 0.2;
  arrangement += energies.size >= 3 ? 0.5 : energies.size >= 2 ? 0.35 : 0.1;

  const total = motif * 0.35 + drumsScore * 0.25 + harmony * 0.2 + arrangement * 0.2;
  return { total, motif, drums: drumsScore, harmony, arrangement };
}

export interface AuditionResult {
  seed: number;
  score: SpecScore;
  spec: SignalSpec;
}

/**
 * Roll `n` candidate seeds (the base seed first, then stable derivations),
 * score each generated spec, return candidates best-first. Deterministic.
 */
export function auditionSeeds(controls: SignalControls, n = 8): AuditionResult[] {
  const seeds = [controls.seed];
  for (let i = 1; i < n; i += 1) seeds.push(hashSeed(controls.seed, 0xa0d1 + i) % 2147483647);
  const results = seeds.map((seed) => {
    const spec = generateSpec({ ...controls, seed });
    return { seed, score: scoreSpec(spec), spec };
  });
  return results.sort((a, b) => b.score.total - a.score.total);
}
