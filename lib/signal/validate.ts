import { GENRES } from "@/lib/signal/presets";
import { MODES, NOTE_NAMES } from "@/lib/signal/theory";
import type { SignalControls } from "@/lib/signal/types";

/**
 * Control validation — the schema gate in front of BOTH the UI and the brain
 * composer. Whatever proposes controls (user, AI, API), only values that
 * survive this reach the generator. Returns a cleaned copy or an error.
 */

const num = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

export function validateControls(
  input: Partial<SignalControls> | null | undefined,
): { controls: SignalControls } | { error: string } {
  const genre = input?.genre && input.genre in GENRES ? input.genre : "cyber-techno";
  const preset = GENRES[genre];
  const mode =
    input?.mode && input.mode in MODES ? input.mode : preset.modes[0];
  const root =
    typeof input?.root === "string" && NOTE_NAMES.includes(input.root as (typeof NOTE_NAMES)[number])
      ? input.root
      : "A";
  const prompt = typeof input?.prompt === "string" ? input.prompt.slice(0, 2000) : "";
  const seed =
    typeof input?.seed === "number" && Number.isFinite(input.seed)
      ? Math.abs(Math.floor(input.seed)) % 2147483647
      : Math.floor(Math.random() * 2147483647);
  return {
    controls: {
      prompt,
      genre,
      mode,
      root,
      bpm: Math.round(num(input?.bpm, preset.bpmRange[0], preset.bpmRange[1], preset.bpmDefault)),
      durationSeconds: Math.round(num(input?.durationSeconds, 15, 360, 60)),
      seed,
      density: num(input?.density, 0, 1, 0.6),
      brightness: num(input?.brightness, 0, 1, 0.5),
      swing: num(input?.swing, 0, 1, genre === "neon-house" ? 0.25 : genre === "zb-deep-house" ? 0.3 : 0.1),
    },
  };
}
