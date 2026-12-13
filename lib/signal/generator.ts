import { ENERGY_LEVEL, GENRES } from "@/lib/signal/presets";
import { chance, hashSeed, mulberry32, pick, rangeInt, type Rng } from "@/lib/signal/prng";
import { degreeToMidi, euclid, noteNameToMidi } from "@/lib/signal/theory";
import type {
  DrumHit,
  LaneSpec,
  SectionRole,
  SectionSpec,
  SignalControls,
  SignalSpec,
  StepEvent,
} from "@/lib/signal/types";

/**
 * Deterministic composer: (controls, seed) → SignalSpec. This is the
 * fallback-grade generator the pillar spec demands ("coherent 60s track
 * without the local brain") and the substrate the brain composer mutates.
 * Same seed → identical spec, always. All randomness flows from mulberry32;
 * per-lane/section choices use hashSeed sub-streams so regenerating one lane
 * never reshuffles the others.
 */

const STEPS = 16;

function mask(s: string): boolean[] {
  return [...s].map((c) => c === "x");
}

/** Allocate the genre's arc over the requested duration in 4-bar blocks. */
function planSections(controls: SignalControls, rng: Rng): SectionSpec[] {
  const genre = GENRES[controls.genre];
  const barSec = (60 / controls.bpm) * 4;
  const totalBars = Math.max(8, Math.round(controls.durationSeconds / barSec / 4) * 4);
  const weightSum = genre.arc.reduce((a, s) => a + s.weight, 0);
  // Give every arc step at least 4 bars, distribute the rest by weight.
  const base = genre.arc.map(() => 4);
  let remaining = totalBars - 4 * genre.arc.length;
  if (remaining < 0) {
    // Short track: trim the arc from the middle outward until it fits.
    const arc = [...genre.arc];
    while (arc.length > 2 && totalBars < 4 * arc.length) arc.splice(Math.floor(arc.length / 2), 1);
    return planFromArc(arc, totalBars, controls, rng);
  }
  const order = genre.arc
    .map((s, i) => ({ i, w: s.weight }))
    .sort((a, b) => b.w - a.w);
  while (remaining > 0) {
    for (const { i, w } of order) {
      const add = Math.min(remaining, 4 * Math.max(1, Math.round(w / 2)));
      base[i] += add;
      remaining -= add;
      if (remaining <= 0) break;
    }
  }
  return planFromArc(
    genre.arc.map((s, i) => ({ ...s, weight: base[i] })),
    totalBars,
    controls,
    rng,
  );
}

function planFromArc(
  arc: { role: SectionRole; energy: SectionSpec["energy"]; weight: number }[],
  totalBars: number,
  controls: SignalControls,
  rng: Rng,
): SectionSpec[] {
  const genre = GENRES[controls.genre];
  const root = noteNameToMidi(controls.root, 2);
  const sections: SectionSpec[] = [];
  let startBar = 0;
  let counter: Partial<Record<SectionRole, number>> = {};
  for (const step of arc) {
    const bars = Math.max(4, Math.min(step.weight, totalBars - startBar));
    if (startBar >= totalBars) break;
    const progression = pick(rng, genre.progressions);
    // 7th chords minimum (root-position bare triads are the amateur tell);
    // 9ths arrive with energy. Degrees stack diatonically: 1-3-5-7(-9).
    const rich = step.energy === "high" || step.energy === "peak";
    const bpc = Math.max(1, genre.barsPerChord ?? 1); // slow-breathing chords
    const chords = Array.from({ length: bars }, (_, bar) => {
      const deg = progression[Math.floor(bar / bpc) % progression.length];
      const stack = rich ? [0, 2, 4, 6, 8] : [0, 2, 4, 6];
      return stack.map((o) => degreeToMidi(root, controls.mode, deg + o));
    });
    counter[step.role] = (counter[step.role] ?? 0) + 1;
    const n = counter[step.role]!;
    sections.push({
      id: `sec-${sections.length}`,
      role: step.role,
      label: n > 1 ? `${step.role} ${n}` : step.role,
      energy: step.energy,
      startBar,
      bars,
      chords,
      // Pure imagery — energy/role live in their own fields; labels in the
      // hint end up typeset into rendered frames downstream.
      visualHint: pick(rng, genre.visualWords),
    });
    startBar += bars;
  }
  return sections;
}

// ── per-lane pattern builders ─────────────────────────────────────────────────

function drumPattern(
  controls: SignalControls,
  section: SectionSpec,
  rng: Rng,
): StepEvent[] {
  const genre = GENRES[controls.genre];
  const groove = pick(rng, genre.grooves);
  const level = ENERGY_LEVEL[section.energy];
  const density = controls.density * level;
  const events: StepEvent[] = [];
  const lanes: [DrumHit, boolean[], number][] = [
    ["kick", mask(groove.kick), 1],
    ["snare", mask(groove.snare), 0.9],
    ["clap", mask(groove.clap), 0.85],
    ["hatC", mask(groove.hatC), 0.5 + 0.3 * level],
    ["hatO", mask(groove.hatO), 0.55],
  ];
  for (let bar = 0; bar < section.bars; bar += 1) {
    const isFill = (bar + 1) % 8 === 0 || bar === section.bars - 1;
    for (const [hit, m, vel] of lanes) {
      // Strong/weak hand alternation ("CAT-er-pil-lar"): the accent grid is
      // structural — equal velocities are the machine-gun tell.
      const HAT_GRID = [0.92, 0.66, 0.8, 0.68];
      for (let s = 0; s < STEPS; s += 1) {
        let on = m[s];
        // Energy scales hats: low sections thin them, peaks densify.
        if (hit === "hatC" && on && level < 0.5 && s % 4 !== 2) on = chance(rng, 0.5);
        if (hit === "hatC" && !on && density > 0.75 && s % 2 === 1) on = chance(rng, 0.25);
        // Intro/outro drop the backbeat entirely at low energy.
        if ((hit === "snare" || hit === "clap") && level <= 0.31) on = false;
        if (!on) continue;
        const accent =
          hit === "hatC" || hit === "hatO"
            ? HAT_GRID[s % 4] + (rng() - 0.5) * 0.08
            : s % 4 === 0
              ? 1
              : 0.86 + (rng() - 0.5) * 0.06;
        events.push({ step: bar * STEPS + s, vel: Math.min(1, vel * accent), hit });
      }
      // Ghost snares on the 16th before the backbeats (vel 0.3-0.45) — the
      // realism cue that fills the space between hits (funk/R&B practice).
      if (hit === "snare" && level > 0.45 && !isFill) {
        for (const s of [3, 11]) {
          if (chance(rng, 0.5)) {
            events.push({ step: bar * STEPS + s, vel: 0.3 + rng() * 0.15, hit });
          }
        }
      }
      // Fill: last half-bar snare/kick roll into the next section.
      if (isFill && (hit === "snare" || hit === "kick") && level > 0.31) {
        const rolls = hit === "snare" ? [10, 12, 13, 14, 15] : [8, 12];
        for (const s of rolls) {
          if (chance(rng, hit === "snare" ? 0.7 : 0.5)) {
            events.push({ step: bar * STEPS + s, vel: 0.55 + rng() * 0.3, hit });
          }
        }
      }
    }
  }
  return events;
}

function bassPattern(controls: SignalControls, section: SectionSpec, rng: Rng): StepEvent[] {
  const genre = GENRES[controls.genre];
  const level = ENERGY_LEVEL[section.energy];
  const events: StepEvent[] = [];
  for (let bar = 0; bar < section.bars; bar += 1) {
    const rootNote = section.chords[bar][0] - 12; // one octave below the chord
    switch (genre.bassStyle) {
      case "offbeat8":
        // Bass fills the gaps the kick leaves; gate to one 16th so the note
        // releases before the next kick (the four-on-the-floor low-end rule).
        for (let s = 2; s < STEPS; s += 4) {
          events.push({ step: bar * STEPS + s, vel: 0.88 + rng() * 0.08, note: rootNote, len: 1 });
        }
        break;
      case "rolling16": {
        const octaveUp = chance(rng, 0.3);
        for (let s = 0; s < STEPS; s += 2) {
          const lift = octaveUp && s % 8 === 6 ? 12 : 0;
          events.push({
            step: bar * STEPS + s,
            vel: (s % 4 === 0 ? 0.95 : 0.68) + (rng() - 0.5) * 0.06,
            note: rootNote + lift,
            len: 2,
          });
        }
        break;
      }
      case "subHold":
        events.push({ step: bar * STEPS, vel: 0.9, note: rootNote, len: STEPS });
        break;
      case "euclid": {
        const pulses = Math.max(3, Math.round(3 + level * 4));
        const m = euclid(pulses, STEPS, rangeInt(rng, 0, 3));
        m.forEach((on, s) => {
          if (on) events.push({ step: bar * STEPS + s, vel: 0.85, note: rootNote, len: 2 });
        });
        break;
      }
    }
  }
  // Thin the bass at low energy.
  return ENERGY_LEVEL[section.energy] <= 0.31
    ? events.filter((_, i) => i % 2 === 0)
    : events;
}

/**
 * Voice-lead the chord lane: each bar's voicing moves minimally from the
 * previous one (common tones held, small steps elsewhere) inside a spread
 * C3-ish register window — the cure for both "blocky" and "muddy" chords.
 */
function chordPattern(controls: SignalControls, section: SectionSpec, rng: Rng): StepEvent[] {
  const genre = GENRES[controls.genre];
  const level = ENERGY_LEVEL[section.energy];
  const LOW = 52; // no close intervals below ~E3 — low clusters read as mud
  const HIGH = 79;
  const events: StepEvent[] = [];
  let prev: number[] | null = null;
  const voicings: number[][] = [];
  for (let bar = 0; bar < section.bars; bar += 1) {
    const raw = section.chords[bar];
    let voiced: number[];
    if (!prev) {
      voiced = raw.map((n) => {
        let v = n;
        while (v < LOW + 4) v += 12;
        while (v > HIGH) v -= 12;
        return v;
      });
    } else {
      const targets = [...prev].sort((a, b) => a - b);
      voiced = raw.map((n, i) => {
        const target = targets[Math.min(i, targets.length - 1)];
        let best = n;
        let bestDist = Infinity;
        for (const oct of [-24, -12, 0, 12, 24]) {
          const cand = n + oct;
          if (cand < LOW || cand > HIGH) continue;
          const d = Math.abs(cand - target);
          if (d < bestDist) {
            bestDist = d;
            best = cand;
          }
        }
        return best;
      });
    }
    voiced = [...new Set(voiced)].sort((a, b) => a - b);
    prev = voiced;
    voicings.push(level >= 0.85 ? [...voiced, voiced[voiced.length - 1] + 12] : voiced);
  }

  const style = level < 0.5 ? "sustain" : genre.chordStyle;
  for (let bar = 0; bar < section.bars; bar += 1) {
    const notes = voicings[bar];
    if (style === "stabs") {
      // Offbeat chord stabs — the house/techno engine room.
      for (const s of [2, 6, 10, 14]) {
        for (const note of notes) {
          events.push({ step: bar * STEPS + s, vel: (s === 6 ? 0.72 : 0.6) + rng() * 0.06, note, len: 2 });
        }
      }
    } else if (style === "pulse") {
      for (const s of [0, 8]) {
        for (const note of notes) {
          events.push({ step: bar * STEPS + s, vel: 0.66 + rng() * 0.06, note, len: 8 });
        }
      }
    } else {
      for (const note of notes) {
        events.push({ step: bar * STEPS, vel: 0.68, note, len: STEPS });
      }
    }
  }
  return events;
}

/** Song-level motif (1 bar of lead cells) reused with variation per section. */
function makeMotif(controls: SignalControls, rng: Rng): { step: number; degree: number; len: number }[] {
  // Quality gate: roll up to 8 candidates and keep the first that has real
  // contour (≥3 distinct degrees, direction changes, no giant leaps) — flat
  // or leapy motifs are the "bad seed" tell, so they die here, deterministically.
  let fallback: { step: number; degree: number; len: number }[] | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const cells = [0, 2, 4, 6, 8, 10, 12, 14].filter(() => chance(rng, 0.55));
    if (cells.length < 3) cells.push(0, 6, 10);
    // Pentatonic-ish degrees stay consonant over any diatonic triad.
    const degrees = [0, 2, 4, 6, 7];
    const motif = cells.sort((a, b) => a - b).map((step) => ({
      step,
      degree: pick(rng, degrees),
      len: chance(rng, 0.3) ? 4 : 2,
    }));
    fallback ??= motif;
    const uniq = new Set(motif.map((m) => m.degree)).size;
    let turns = 0;
    let dir = 0;
    let maxLeap = 0;
    for (let i = 1; i < motif.length; i += 1) {
      const d = motif[i].degree - motif[i - 1].degree;
      maxLeap = Math.max(maxLeap, Math.abs(d));
      if (d !== 0 && Math.sign(d) !== dir) {
        if (dir !== 0) turns += 1;
        dir = Math.sign(d);
      }
    }
    if (uniq >= 3 && turns >= 1 && maxLeap <= 5) return motif;
  }
  return fallback!;
}

function leadPattern(
  controls: SignalControls,
  section: SectionSpec,
  motif: { step: number; degree: number; len: number }[],
  rng: Rng,
): StepEvent[] {
  const level = ENERGY_LEVEL[section.energy];
  if (level <= 0.31 && section.role !== "intro") return [];
  const root = noteNameToMidi(controls.root, 2);
  const octave = 24 + (controls.brightness > 0.6 ? 12 : 0);
  const events: StepEvent[] = [];
  const nearest = (set: number[], d: number) =>
    set.reduce((best, x) => (Math.abs(x - d) < Math.abs(best - d) ? x : best), set[0]);
  for (let bar = 0; bar < section.bars; bar += 1) {
    // Antecedent/consequent phrasing: the CALL ends on an unstable degree
    // (2nd/4th/7th — a musical question), the next appearance ANSWERS on a
    // stable one (1/3/5) — the classical trick that makes phrases intentional.
    if (bar % 2 === 0) {
      const isCall = bar % 4 === 0;
      const endSet = isCall ? [1, 3, 6] : [0, 2, 4];
      motif.forEach((m, i) => {
        const degree = i === motif.length - 1 ? nearest(endSet, m.degree) : m.degree;
        events.push({
          step: bar * STEPS + m.step,
          vel: 0.62 + 0.2 * level + (rng() - 0.5) * 0.06,
          note: degreeToMidi(root + octave, controls.mode, degree),
          len: m.len,
        });
      });
    } else if (level >= 0.85 && chance(rng, 0.6)) {
      const m = pick(rng, motif);
      events.push({
        step: bar * STEPS + Math.min(12, m.step + 4),
        vel: 0.6,
        note: degreeToMidi(root + octave, controls.mode, nearest([0, 2, 4], m.degree + 2)),
        len: 2,
      });
    }
  }
  return events;
}

function texturePattern(section: SectionSpec): StepEvent[] {
  // One long swell per 4 bars — body/air under everything.
  const events: StepEvent[] = [];
  for (let bar = 0; bar < section.bars; bar += 4) {
    events.push({ step: bar * STEPS, vel: 0.5, len: Math.min(4, section.bars - bar) * STEPS });
  }
  return events;
}

function fxPattern(
  sections: SectionSpec[],
  index: number,
  style: "riser" | "swell" | "none",
): StepEvent[] {
  if (style === "none") return [];
  const section = sections[index];
  const next = sections[index + 1];
  const events: StepEvent[] = [];
  const rising = next && ENERGY_LEVEL[next.energy] > ENERGY_LEVEL[section.energy];
  if (rising) {
    const bars = Math.min(2, section.bars);
    events.push({
      step: (section.bars - bars) * STEPS,
      vel: style === "swell" ? 0.6 : 0.7,
      len: bars * STEPS,
      hit: undefined,
      // fx markers: 1 = noise riser, 2 = deep sub swell (no swish)
      note: style === "swell" ? 2 : 1,
    });
  }
  // Impacts are a festival move — restrained genres skip them: the "drop"
  // is the bass coming back, not a boom.
  if (style === "riser" && section.role === "drop") {
    events.push({ step: 0, vel: 1, note: 0, len: STEPS });
  }
  return events;
}

// ── assembly ──────────────────────────────────────────────────────────────────

export function generateSpec(controls: SignalControls): SignalSpec {
  const genre = GENRES[controls.genre];
  const rng = mulberry32(controls.seed);
  const sections = planSections(controls, rng);
  const motif = makeMotif(controls, mulberry32(hashSeed(controls.seed, 7)));

  // Kick-referenced gain staging (mix research): pads well under the drums,
  // lead between, texture as air. The master normalizes overall loudness.
  const laneDefs = [
    { id: "drums", kind: "drums" as const, name: "Drums", voice: "drumkit" as const, gain: 1, pan: 0 },
    { id: "bass", kind: "bass" as const, name: "Bass", voice: genre.bassVoice, gain: 0.85, pan: 0 },
    { id: "chords", kind: "chords" as const, name: "Pads", voice: genre.padVoice, gain: 0.42, pan: -0.1 },
    { id: "lead", kind: "lead" as const, name: "Lead", voice: genre.leadVoice, gain: 0.5, pan: 0.12 },
    { id: "texture", kind: "texture" as const, name: "Texture", voice: "noiseSwell" as const, gain: 0.3, pan: 0 },
    { id: "fx", kind: "fx" as const, name: "FX", voice: "fxRiser" as const, gain: 0.55, pan: 0 },
  ];

  // Automation the pros reach for automatically: rises strip the lows out of
  // pads+bass into the drop; intros open a lowpass on the pads.
  const autoSweeps = (laneId: string): Record<string, import("@/lib/signal/types").LaneSweep> => {
    const out: Record<string, import("@/lib/signal/types").LaneSweep> = {};
    sections.forEach((section, i) => {
      const next = sections[i + 1];
      const rising = next && ENERGY_LEVEL[next.energy] > ENERGY_LEVEL[section.energy] && section.role === "rise";
      if (rising && laneId === "chords") out[section.id] = { param: "highpass", fromHz: 130, toHz: 900 };
      if (rising && laneId === "bass") out[section.id] = { param: "highpass", fromHz: 30, toHz: 320 };
      if (section.role === "intro" && laneId === "chords") out[section.id] = { param: "lowpass", fromHz: 450, toHz: 3200 };
    });
    return out;
  };

  const lanes: LaneSpec[] = laneDefs
    .map((def) => ({ ...def, gain: genre.laneGains?.[def.id as keyof typeof genre.laneGains] ?? def.gain }))
    .map((def, laneIdx) => {
    const patterns: Record<string, StepEvent[]> = {};
    sections.forEach((section, secIdx) => {
      const laneRng = mulberry32(hashSeed(controls.seed, laneIdx + 1, secIdx + 1));
      switch (def.kind) {
        case "drums":
          patterns[section.id] = drumPattern(controls, section, laneRng);
          break;
        case "bass":
          patterns[section.id] = bassPattern(controls, section, laneRng);
          break;
        case "chords":
          patterns[section.id] = chordPattern(controls, section, laneRng);
          break;
        case "lead":
          patterns[section.id] = leadPattern(controls, section, motif, laneRng);
          break;
        case "texture":
          patterns[section.id] = texturePattern(section);
          break;
        case "fx":
          patterns[section.id] = fxPattern(sections, secIdx, genre.fxStyle ?? "riser");
          break;
      }
    });
    const automation = autoSweeps(def.id);
    return {
      ...def,
      locked: false,
      muted: false,
      patterns,
      ...(Object.keys(automation).length ? { automation } : {}),
    };
  });

  return {
    bpm: controls.bpm,
    root: noteNameToMidi(controls.root, 2),
    mode: controls.mode,
    swing: controls.swing,
    stepsPerBar: STEPS,
    reverb: genre.reverb,
    hatTune: genre.hatTune,
    sections,
    lanes,
  };
}

/** Regenerate a single lane's patterns (fresh sub-seed), respecting locks. */
export function regenerateLane(
  controls: SignalControls,
  spec: SignalSpec,
  laneId: string,
  variation: number,
): SignalSpec {
  const bumped: SignalControls = { ...controls, seed: hashSeed(controls.seed, 1000 + variation) };
  const fresh = generateSpec(bumped);
  const freshLane = fresh.lanes.find((l) => l.id === laneId);
  if (!freshLane) return spec;
  return {
    ...spec,
    lanes: spec.lanes.map((lane) =>
      lane.id === laneId && !lane.locked
        ? { ...freshLane, locked: lane.locked, muted: lane.muted, gain: lane.gain, pan: lane.pan, automation: lane.automation, mutedSections: lane.mutedSections, cellFades: lane.cellFades }
        : lane,
    ),
  };
}
