import type { ModeName } from "@/lib/signal/theory";

/**
 * Signal Lab domain model. Two layers of truth, per the pillar spec:
 * the STRUCTURED SignalSpec is the editable source of truth; pattern code is
 * a derived display artifact (emit.ts); PCM is derived from the spec by the
 * isomorphic DSP core. AI (when enabled) only ever proposes control/spec
 * JSON that is schema-validated — generated text never becomes executable.
 */

export type SignalGenre =
  | "cyber-techno"
  | "synthwave"
  | "ambient-drift"
  | "glitch-trap"
  | "neon-house"
  | "zb-deep-house";

export type SectionRole =
  | "intro"
  | "groove"
  | "rise"
  | "drop"
  | "breakdown"
  | "bridge"
  | "outro";

export type SignalEnergy = "low" | "medium" | "high" | "peak";

export type LaneKind = "drums" | "bass" | "chords" | "lead" | "texture" | "fx";

export type DrumHit = "kick" | "snare" | "clap" | "hatC" | "hatO";

export type VoiceId =
  | "drumkit"
  | "sub"
  | "acidBass"
  | "softPad"
  | "sawPad"
  | "pluckLead"
  | "sineLead"
  | "fmBass"
  | "fmBell"
  | "epKeys"
  | "signalPluck"
  | "wtPad"
  | "noiseSwell"
  | "grainCloud"
  | "fxRiser";

/** Voices each lane kind may play (drums/texture/fx are fixed voices). */
export const LANE_VOICES: Record<LaneKind, VoiceId[]> = {
  drums: ["drumkit"],
  bass: ["sub", "acidBass", "fmBass"],
  chords: ["softPad", "sawPad", "wtPad", "epKeys"],
  lead: ["pluckLead", "sineLead", "fmBell", "signalPluck"],
  texture: ["noiseSwell", "grainCloud"],
  fx: ["fxRiser"],
};

/** The user-facing knobs. The deterministic generator consumes exactly this. */
export interface SignalControls {
  prompt: string;
  genre: SignalGenre;
  bpm: number;
  /** Note name (e.g. "A", "F#") — resolved to a midi root internally. */
  root: string;
  mode: ModeName;
  durationSeconds: number;
  seed: number;
  /** 0..1 — event density across lanes. */
  density: number;
  /** 0..1 — filter openness / octave lift. */
  brightness: number;
  /** 0..1 — 16th-note swing. */
  swing: number;
}

/** One step event on a 16th-note grid within a section. */
export interface StepEvent {
  step: number;
  /** Velocity 0..1. */
  vel: number;
  /** Drum lanes: which hit. */
  hit?: DrumHit;
  /** Tonal lanes: midi note. */
  note?: number;
  /** Note length in steps (tonal lanes). */
  len?: number;
}

export interface SectionSpec {
  id: string;
  role: SectionRole;
  label: string;
  energy: SignalEnergy;
  startBar: number;
  bars: number;
  /** Chord per bar (midi notes), cycled from the section's progression. */
  chords: number[][];
  /** Hint handed to the video pipeline when sections seed a storyboard. */
  visualHint: string;
}

/** A per-section filter sweep on a lane — the automation primitive. */
export interface LaneSweep {
  param: "lowpass" | "highpass";
  fromHz: number;
  toHz: number;
}

export interface LaneSpec {
  id: string;
  kind: LaneKind;
  name: string;
  voice: VoiceId;
  locked: boolean;
  muted: boolean;
  /** 0..1.5 linear gain. */
  gain: number;
  /** -1..1 stereo position. */
  pan: number;
  /** sectionId → step events. */
  patterns: Record<string, StepEvent[]>;
  /** sectionId → filter sweep across that section (build/opening moves). */
  automation?: Record<string, LaneSweep>;
  /** Sections where this lane is switched off (arrangement matrix cells). */
  mutedSections?: string[];
  /**
   * sectionId → gradual entrance/exit. `bars` limits the ramp to the first
   * (in) / last (out) N bars; omitted = the whole section. Legacy string
   * values ("in"/"out") are read as whole-section fades.
   */
  cellFades?: Record<string, "in" | "out" | { dir: "in" | "out"; bars?: number }>;
}

/**
 * A real audio layer inside a Signal track — the artist's recorded stems
 * (vocals, live drums, anything) mixed by the engine alongside synthesized
 * lanes. Sources are decoded server-side at render; the preview streams the
 * rendered WAV.
 */
export interface SampleClip {
  id: string;
  name: string;
  source:
    | { kind: "public"; path: string }
    | { kind: "input"; filename: string };
  gain: number;
  pan: number;
  muted: boolean;
  /** Duck under the kick like the synth lanes (off for vocals). */
  duck: boolean;
  /** Start offset on the timeline (seconds). */
  offsetSec: number;
}

export interface SignalSpec {
  bpm: number;
  /** Midi root note (e.g. 45 = A2). */
  root: number;
  mode: ModeName;
  swing: number;
  stepsPerBar: 16;
  /** Reverb character (genre preset): dense hall (Freeverb) or Dattorro plate. */
  reverb?: "hall" | "plate";
  /** Hat metallic-bank base frequency in Hz (genre voicing; default 40). */
  hatTune?: number;
  /** Track fade-in/out (seconds, 0-15). Applied pre-master at render. */
  fadeInSec?: number;
  fadeOutSec?: number;
  sections: SectionSpec[];
  lanes: LaneSpec[];
  /** Audio layers (recorded stems) mixed with the synth lanes. */
  samples?: SampleClip[];
}

export interface SignalRender {
  /** Bare filename inside ComfyUI's input dir (upload-audio convention). */
  filename: string;
  durationSeconds: number;
  sampleRate: number;
  renderedAt: string;
  /** Waveform min/max column pairs (×100 ints) for the transport strip. */
  peaks?: number[];
  /** Per-column high-band share 0..100 (frequency coloring). */
  bands?: number[];
  /** Per-column low-band share 0..100. */
  bandsLow?: number[];
  /** Scrolling detail strip (beat-grid view). */
  detail?: import("@/lib/signal/peaks").WaveDetail;
  /** The spec changed after this render — audio is playable but outdated. */
  stale?: boolean;
}

export interface SignalTrack {
  id: string;
  name: string;
  controls: SignalControls;
  spec: SignalSpec;
  /** laneId → emitted pattern code (display artifact, never evaluated). */
  code: Record<string, string>;
  render: SignalRender | null;
  /** Video project this track was attached to (if any). */
  attachedProjectId: string | null;
  /** "deterministic" or "brain" — how the spec was composed. */
  composedBy: "deterministic" | "brain";
  createdAt: string;
  updatedAt: string;
}
