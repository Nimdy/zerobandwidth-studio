/**
 * Music-theory rails: scales, chords, note math. These are standard musical
 * facts implemented from scratch (no library). Midi note 69 = A4 = 440Hz.
 */

export const MODES = {
  minor: [0, 2, 3, 5, 7, 8, 10], // natural minor / aeolian
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
} as const;
export type ModeName = keyof typeof MODES;

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export function noteNameToMidi(name: string, octave = 2): number {
  const i = NOTE_NAMES.indexOf(name as (typeof NOTE_NAMES)[number]);
  return (i === -1 ? 9 : i) + (octave + 1) * 12; // default A
}

export const midiToFreq = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/** Scale degree (0-based, any octave offset) → midi, within root+mode. */
export function degreeToMidi(root: number, mode: ModeName, degree: number): number {
  const scale = MODES[mode];
  const oct = Math.floor(degree / scale.length);
  const idx = ((degree % scale.length) + scale.length) % scale.length;
  return root + oct * 12 + scale[idx];
}

/** Diatonic triad on a scale degree (root position, midi notes). */
export function triad(root: number, mode: ModeName, degree: number): number[] {
  return [degree, degree + 2, degree + 4].map((d) => degreeToMidi(root, mode, d));
}

/**
 * Bjorklund/euclidean rhythm: distribute k pulses as evenly as possible over
 * n steps — the backbone of an enormous range of world/electronic grooves.
 */
export function euclid(pulses: number, steps: number, rotate = 0): boolean[] {
  const out: boolean[] = [];
  let bucket = 0;
  for (let i = 0; i < steps; i += 1) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      out.push(true);
    } else {
      out.push(false);
    }
  }
  const r = ((rotate % steps) + steps) % steps;
  return out.map((_, i) => out[(i + r) % steps]);
}
