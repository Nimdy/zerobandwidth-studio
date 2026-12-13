import { hashSeed, mulberry32 } from "@/lib/signal/prng";
import { midiToFreq } from "@/lib/signal/theory";
import type { DrumHit, LaneSweep, SampleClip, SignalSpec, VoiceId } from "@/lib/signal/types";

/**
 * Compile a SignalSpec into an absolute-time performance schedule — the
 * "PatternAST → dry-run" stage from the pillar spec. Applies swing, resolves
 * midi → Hz, and LINTS against hard budgets before anything is allowed to
 * reach the DSP engine (or, later, the browser preview): event-count caps,
 * per-lane polyphony caps, sane duration. AI output that survives schema
 * validation still cannot smuggle a note explosion past this.
 */

export interface ScheduledEvent {
  timeSec: number;
  durSec: number;
  vel: number;
  freq?: number;
  hit?: DrumHit;
  /** fx lane: 1 = riser, 2 = sub swell, 0 = impact (generator markers). */
  fxKind?: "riser" | "swell" | "impact";
  /** Stable per-event seed for deterministic noise voices. */
  seed: number;
}

export interface CompiledLane {
  id: string;
  voice: VoiceId;
  gain: number;
  pan: number;
  muted: boolean;
  events: ScheduledEvent[];
}

export interface CompiledSweep extends LaneSweep {
  laneId: string;
  startSec: number;
  endSec: number;
}

export interface CompiledSong {
  durationSec: number;
  sampleRate: number;
  bpm: number;
  /** Reverb character from the genre preset (default hall). */
  reverb: "hall" | "plate";
  /** Hat metallic-bank base frequency (Hz, default 40). */
  hatTune: number;
  /** Root frequency (Hz) — pitches key-aware FX like the sub swell. */
  rootHz: number;
  fadeInSec: number;
  fadeOutSec: number;
  lanes: CompiledLane[];
  sweeps: CompiledSweep[];
  cellFades: { laneId: string; startSec: number; endSec: number; dir: "in" | "out" }[];
  samples: SampleClip[];
  warnings: string[];
}

export const BUDGETS = {
  maxTotalEvents: 40_000,
  maxLaneVoices: { drums: 16, bass: 4, chords: 12, lead: 6, texture: 4, fx: 4 } as const,
  maxDurationSec: 400, // 6-min tracks + headroom
  minDurationSec: 5,
};

export class CompileError extends Error {}

export function compileSpec(spec: SignalSpec, sampleRate = 44100): CompiledSong {
  const stepSec = 60 / spec.bpm / 4;
  const warnings: string[] = [];
  const totalBars = spec.sections.reduce((a, s) => a + s.bars, 0);
  const durationSec = totalBars * spec.stepsPerBar * stepSec;
  if (durationSec > BUDGETS.maxDurationSec || durationSec < BUDGETS.minDurationSec) {
    throw new CompileError(
      `Song is ${Math.round(durationSec)}s, but must be ${BUDGETS.minDurationSec}–${BUDGETS.maxDurationSec}s.`,
    );
  }

  let totalEvents = 0;
  const lanes: CompiledLane[] = spec.lanes.map((lane, laneIdx) => {
    const events: ScheduledEvent[] = [];
    for (const section of spec.sections) {
      if (lane.mutedSections?.includes(section.id)) continue;
      const pattern = lane.patterns[section.id] ?? [];
      const sectionStartSec = section.startBar * spec.stepsPerBar * stepSec;
      const sectionSteps = section.bars * spec.stepsPerBar;
      for (const ev of pattern) {
        if (ev.step < 0 || ev.step >= sectionSteps) {
          warnings.push(`${lane.id}/${section.id}: step ${ev.step} outside section, dropped`);
          continue;
        }
        // Swing: push odd 16ths late by up to half a step.
        const swingOffset = ev.step % 2 === 1 ? spec.swing * 0.5 * stepSec : 0;
        const timeSec = sectionStartSec + ev.step * stepSec + swingOffset;
        const durSec = Math.max(1, ev.len ?? 1) * stepSec;
        events.push({
          timeSec,
          durSec,
          vel: Math.max(0, Math.min(1, ev.vel)),
          freq: ev.note != null && lane.kind !== "fx" ? midiToFreq(ev.note) : undefined,
          hit: ev.hit,
          fxKind:
            lane.kind === "fx"
              ? ev.note === 1
                ? "riser"
                : ev.note === 2
                  ? "swell"
                  : "impact"
              : undefined,
          seed: (laneIdx * 7919 + section.startBar * 131 + ev.step * 17 + 1) >>> 0,
        });
      }
    }
    events.sort((a, b) => a.timeSec - b.timeSec);

    // Correlated micro-timing: human timing error is a bounded random WALK
    // (1/f, Harvard drummer study), not per-note jitter — white noise is the
    // "sloppy yet robotic" tell. Per-instrument bias: kick lands ~4ms late,
    // snare ~6ms early, hats on the grid; tonal lanes drift ±6ms max.
    if (lane.kind === "drums" || lane.kind === "bass" || lane.kind === "lead") {
      const rng = mulberry32(hashSeed(0x7137, laneIdx));
      const gauss = () => {
        const u = Math.max(rng(), 1e-9);
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
      };
      const clampMs = lane.kind === "drums" ? 0.012 : 0.006;
      const sigma = lane.kind === "drums" ? 0.002 : 0.001;
      const walks: Record<string, number> = {};
      for (const ev of events) {
        const key = ev.hit ?? "tone";
        walks[key] = Math.max(-clampMs, Math.min(clampMs, (walks[key] ?? 0) + gauss() * sigma));
        const bias = ev.hit === "kick" ? 0.004 : ev.hit === "snare" ? -0.006 : 0;
        ev.timeSec = Math.max(0, ev.timeSec + walks[key] + bias);
      }
      events.sort((a, b) => a.timeSec - b.timeSec);
    }
    totalEvents += events.length;

    // Polyphony lint: sliding window of overlapping notes.
    const cap = BUDGETS.maxLaneVoices[lane.kind];
    let dropped = 0;
    const active: number[] = [];
    const kept: ScheduledEvent[] = [];
    for (const ev of events) {
      while (active.length && active[0] <= ev.timeSec) active.shift();
      if (active.length >= cap) {
        dropped += 1;
        continue;
      }
      const end = ev.timeSec + ev.durSec;
      let i = 0;
      while (i < active.length && active[i] < end) i += 1;
      active.splice(i, 0, end);
      kept.push(ev);
    }
    if (dropped > 0) warnings.push(`${lane.id}: ${dropped} events over the ${cap}-voice budget, dropped`);

    return { id: lane.id, voice: lane.voice, gain: lane.gain, pan: lane.pan, muted: lane.muted, events: kept };
  });

  if (totalEvents > BUDGETS.maxTotalEvents) {
    throw new CompileError(
      `${totalEvents} events exceeds the ${BUDGETS.maxTotalEvents} budget. Simplify the arrangement.`,
    );
  }

  // Resolve lane automation to absolute-time sweeps (clamped, sane Hz only).
  const sweeps: CompiledSweep[] = [];
  for (const lane of spec.lanes) {
    for (const [sectionId, sweep] of Object.entries(lane.automation ?? {})) {
      const section = spec.sections.find((sec) => sec.id === sectionId);
      if (!section || !sweep || lane.mutedSections?.includes(sectionId)) continue;
      const clampHz = (v: number) => Math.min(16000, Math.max(20, v));
      sweeps.push({
        laneId: lane.id,
        param: sweep.param === "highpass" ? "highpass" : "lowpass",
        fromHz: clampHz(sweep.fromHz),
        toHz: clampHz(sweep.toHz),
        startSec: section.startBar * spec.stepsPerBar * stepSec,
        endSec: (section.startBar + section.bars) * spec.stepsPerBar * stepSec,
      });
    }
  }

  const cellFades: CompiledSong["cellFades"] = [];
  for (const lane of spec.lanes) {
    for (const [sectionId, raw] of Object.entries(lane.cellFades ?? {})) {
      const section = spec.sections.find((sec) => sec.id === sectionId);
      if (!section || lane.mutedSections?.includes(sectionId)) continue;
      const dir = typeof raw === "string" ? raw : raw?.dir;
      if (dir !== "in" && dir !== "out") continue;
      const bars = Math.min(
        section.bars,
        Math.max(1, typeof raw === "object" && raw.bars ? Math.round(raw.bars) : section.bars),
      );
      const barSecs = spec.stepsPerBar * stepSec;
      const secStart = section.startBar * barSecs;
      const secEnd = (section.startBar + section.bars) * barSecs;
      cellFades.push({
        laneId: lane.id,
        dir,
        // fade-in ramps over the FIRST `bars`; fade-out over the LAST `bars`.
        startSec: dir === "in" ? secStart : secEnd - bars * barSecs,
        endSec: dir === "in" ? secStart + bars * barSecs : secEnd,
      });
    }
  }

  return {
    durationSec,
    sampleRate,
    bpm: spec.bpm,
    reverb: spec.reverb ?? "hall",
    hatTune: spec.hatTune ?? 40,
    rootHz: midiToFreq(spec.root),
    fadeInSec: Math.min(15, Math.max(0, spec.fadeInSec ?? 0)),
    fadeOutSec: Math.min(15, Math.max(0, spec.fadeOutSec ?? 0)),
    lanes,
    sweeps,
    cellFades,
    samples: (spec.samples ?? []).slice(0, 8),
    warnings,
  };
}
