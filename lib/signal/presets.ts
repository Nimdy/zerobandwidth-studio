import type { ModeName } from "@/lib/signal/theory";
import type { SectionRole, SignalEnergy, SignalGenre, VoiceId } from "@/lib/signal/types";

/**
 * Genre rails — the curated floor under the generator. Each preset carries a
 * rhythm vocabulary (16-step masks), harmonic vocabulary (progressions as
 * scale degrees), voice choices, and an arrangement arc. The generator picks
 * and mutates from these by seed; it never free-rolls raw randomness.
 */

export interface GroovePreset {
  /** 16-step masks. `x` hit, `.` rest. */
  kick: string;
  snare: string;
  clap: string;
  hatC: string;
  hatO: string;
}

export interface GenrePreset {
  label: string;
  bpmDefault: number;
  bpmRange: [number, number];
  modes: ModeName[];
  /** Progressions as scale degrees (0 = i/I). */
  progressions: number[][];
  grooves: GroovePreset[];
  bassStyle: "offbeat8" | "rolling16" | "subHold" | "euclid";
  /** How the chord lane plays at medium+ energy (low energy always sustains). */
  chordStyle: "stabs" | "pulse" | "sustain";
  /** Reverb character: dense hall (Freeverb) or smooth Dattorro plate. */
  reverb: "hall" | "plate";
  /**
   * Transition FX vocabulary: "riser" = noise sweep + impact (festival
   * genres); "swell" = a deep sub swell only (restrained genres — no
   * swishing); "none" = silence, hand-edit the fx lane yourself.
   */
  fxStyle?: "riser" | "swell" | "none";
  /** Hat metallic-bank base frequency (Hz) — genre voicing. */
  hatTune: number;
  /** Suggested root note (UI applies on genre pick). */
  rootDefault?: string;
  /** Bars per chord (1 = chord changes every bar; 2 = slow-breathing 2-bar changes). */
  barsPerChord?: number;
  /** Per-lane gain overrides (mix identity, e.g. sub-heavy + restrained top). */
  laneGains?: Partial<Record<"drums" | "bass" | "chords" | "lead" | "texture" | "fx", number>>;
  bassVoice: VoiceId;
  padVoice: VoiceId;
  leadVoice: VoiceId;
  /** Base octave lift for lead (semitones above root+24). */
  arc: { role: SectionRole; energy: SignalEnergy; weight: number }[];
  visualWords: string[];
}

export const GENRES: Record<SignalGenre, GenrePreset> = {
  "cyber-techno": {
    label: "Cyberpunk Techno",
    bpmDefault: 128,
    bpmRange: [120, 140],
    modes: ["minor", "phrygian"],
    progressions: [
      [0, 0, 5, 3],
      [0, 3, 4, 3],
      [0, 5, 2, 4],
    ],
    grooves: [
      { kick: "x...x...x...x...", snare: "................", clap: "....x.......x...", hatC: "..x...x...x...x.", hatO: "......x........." },
      { kick: "x...x...x...x..x", snare: "................", clap: "....x.......x...", hatC: "x.x.x.x.x.x.x.x.", hatO: "..............x." },
    ],
    bassStyle: "offbeat8",
    chordStyle: "stabs",
    reverb: "hall",
    hatTune: 40,
    bassVoice: "acidBass",
    padVoice: "sawPad",
    leadVoice: "pluckLead",
    arc: [
      { role: "intro", energy: "low", weight: 1 },
      { role: "groove", energy: "medium", weight: 2 },
      { role: "rise", energy: "high", weight: 1 },
      { role: "drop", energy: "peak", weight: 2 },
      { role: "breakdown", energy: "low", weight: 1 },
      { role: "rise", energy: "high", weight: 1 },
      { role: "drop", energy: "peak", weight: 2 },
      { role: "outro", energy: "low", weight: 1 },
    ],
    visualWords: ["neon alleys", "rain-slick chrome", "holographic signage", "strobing datacenter"],
  },
  synthwave: {
    label: "Synthwave",
    bpmDefault: 100,
    bpmRange: [85, 112],
    modes: ["minor", "dorian"],
    progressions: [
      [0, 5, 3, 4],
      [0, 3, 5, 4],
      [5, 3, 0, 4],
    ],
    grooves: [
      { kick: "x......x..x.....", snare: "....x.......x...", clap: "................", hatC: "x.x.x.x.x.x.x.x.", hatO: "................" },
      { kick: "x.....x...x.....", snare: "....x.......x...", clap: "....x.......x...", hatC: "..x...x...x...x.", hatO: "..............x." },
    ],
    bassStyle: "rolling16",
    chordStyle: "pulse",
    reverb: "plate",
    hatTune: 38,
    bassVoice: "sub",
    padVoice: "sawPad",
    leadVoice: "sineLead",
    arc: [
      { role: "intro", energy: "low", weight: 1 },
      { role: "groove", energy: "medium", weight: 2 },
      { role: "bridge", energy: "medium", weight: 1 },
      { role: "rise", energy: "high", weight: 1 },
      { role: "drop", energy: "peak", weight: 2 },
      { role: "outro", energy: "low", weight: 1 },
    ],
    visualWords: ["sunset gridlines", "chrome coupe", "palm silhouettes", "VHS glow"],
  },
  "ambient-drift": {
    label: "Ambient Drift",
    bpmDefault: 80,
    bpmRange: [60, 95],
    modes: ["dorian", "major"],
    progressions: [
      [0, 3, 5, 4],
      [0, 4, 5, 3],
    ],
    grooves: [
      { kick: "x...............", snare: "................", clap: "................", hatC: "....x.......x...", hatO: "................" },
      { kick: "x.......x.......", snare: "................", clap: "................", hatC: "..x.....x.....x.", hatO: "................" },
    ],
    bassStyle: "subHold",
    chordStyle: "sustain",
    reverb: "plate",
    fxStyle: "swell",
    hatTune: 36,
    bassVoice: "sub",
    padVoice: "softPad",
    leadVoice: "sineLead",
    arc: [
      { role: "intro", energy: "low", weight: 2 },
      { role: "groove", energy: "medium", weight: 3 },
      { role: "bridge", energy: "medium", weight: 2 },
      { role: "outro", energy: "low", weight: 2 },
    ],
    visualWords: ["slow ripples", "bioluminescent depths", "drifting fog", "aurora shimmer"],
  },
  "glitch-trap": {
    label: "Glitch Trap",
    bpmDefault: 140,
    bpmRange: [130, 160],
    modes: ["phrygian", "harmonicMinor"],
    progressions: [
      [0, 0, 3, 1],
      [0, 1, 0, 4],
    ],
    grooves: [
      { kick: "x.....x...x.....", snare: "........x.......", clap: "........x.......", hatC: "x.xxx.x.xx.xx.xx", hatO: ".......x........" },
      { kick: "x..x......x...x.", snare: "........x.......", clap: "................", hatC: "xx.xx.xxx.xx.xxx", hatO: "..............x." },
    ],
    bassStyle: "euclid",
    chordStyle: "stabs",
    reverb: "hall",
    hatTune: 46,
    bassVoice: "sub",
    padVoice: "sawPad",
    leadVoice: "pluckLead",
    arc: [
      { role: "intro", energy: "low", weight: 1 },
      { role: "rise", energy: "high", weight: 1 },
      { role: "drop", energy: "peak", weight: 2 },
      { role: "breakdown", energy: "medium", weight: 1 },
      { role: "drop", energy: "peak", weight: 2 },
      { role: "outro", energy: "low", weight: 1 },
    ],
    visualWords: ["shattered glass loops", "datamosh bursts", "strobe cuts", "graffiti tunnels"],
  },
  "neon-house": {
    label: "Neon House",
    bpmDefault: 124,
    bpmRange: [118, 128],
    modes: ["minor", "dorian"],
    progressions: [
      [0, 5, 3, 4],
      [0, 2, 3, 4],
    ],
    grooves: [
      { kick: "x...x...x...x...", snare: "................", clap: "....x.......x...", hatC: "..x...x...x...x.", hatO: "..x...x...x...x." },
      { kick: "x...x...x...x...", snare: "................", clap: "....x.......x...", hatC: "x.x.x.x.x.x.x.x.", hatO: "......x.......x." },
    ],
    bassStyle: "offbeat8",
    chordStyle: "stabs",
    reverb: "hall",
    hatTune: 42,
    bassVoice: "sub",
    padVoice: "softPad",
    leadVoice: "pluckLead",
    arc: [
      { role: "intro", energy: "low", weight: 1 },
      { role: "groove", energy: "medium", weight: 2 },
      { role: "rise", energy: "high", weight: 1 },
      { role: "drop", energy: "peak", weight: 2 },
      { role: "bridge", energy: "medium", weight: 1 },
      { role: "drop", energy: "peak", weight: 1 },
      { role: "outro", energy: "low", weight: 1 },
    ],
    visualWords: ["rooftop pool lights", "laser fans", "mirrorball streets", "night market glow"],
  },


  "zb-deep-house": {
    label: "ZB Deep House (signature)",
    bpmDefault: 100,
    bpmRange: [94, 106],
    modes: ["minor"],
    rootDefault: "A#",
    // The heartbreak-to-healing loop: i → VI → III → VII (A#m → F# → C# → G#),
    // breathing at two bars per chord.
    progressions: [
      [0, 5, 2, 6],
      [0, 5, 3, 6],
    ],
    barsPerChord: 2,
    grooves: [
      // 909 pulse, half-time weight: kick every beat, clap ONLY on beat 3,
      // shuffled quiet 16th hats, occasional offbeat open hat. Space is the sound.
      { kick: "x...x...x...x...", snare: "................", clap: "........x.......", hatC: "x.xxx.x.x.xxx.x.", hatO: "......x........." },
      { kick: "x...x...x...x...", snare: "................", clap: "........x.......", hatC: "..x...x...x...x.", hatO: "..........x....." },
    ],
    bassStyle: "subHold",
    chordStyle: "sustain",
    reverb: "plate",
    fxStyle: "swell",
    hatTune: 37,
    bassVoice: "sub",
    padVoice: "epKeys",
    leadVoice: "signalPluck",
    // Sub-heavy, restrained top: wins by being deep, not bright.
    laneGains: { drums: 0.9, bass: 1.05, chords: 0.5, lead: 0.32, texture: 0.34, fx: 0.4 },
    // The 5:48 arrangement map: cinematic intro → groove appears → bass enters
    // → main groove → emotional lift → controlled continuation → second lift
    // → breakdown → rebuild → final release → outro. No festival drop — the
    // "drop" is the bass coming back with emotional confidence.
    arc: [
      { role: "intro", energy: "low", weight: 2 },
      { role: "groove", energy: "medium", weight: 2 },
      { role: "rise", energy: "medium", weight: 2 },
      { role: "drop", energy: "high", weight: 6 },
      { role: "drop", energy: "peak", weight: 4 },
      { role: "bridge", energy: "high", weight: 4 },
      { role: "rise", energy: "high", weight: 2 },
      { role: "breakdown", energy: "low", weight: 2 },
      { role: "rise", energy: "medium", weight: 4 },
      { role: "drop", energy: "peak", weight: 4 },
      { role: "outro", energy: "low", weight: 4 },
    ],
    visualWords: ["neon ocean at midnight", "wet beach lights", "cyber-tropical haze", "signal pulsing across dark water"],
  },
};

export const ENERGY_LEVEL: Record<SignalEnergy, number> = {
  low: 0.3,
  medium: 0.6,
  high: 0.85,
  peak: 1,
};
