import "server-only";
import { brainChat } from "@/lib/brain/client";
import { extractJson } from "@/lib/brain/prompts";
import { GENRES } from "@/lib/signal/presets";
import { validateControls } from "@/lib/signal/validate";
import type { SignalControls, SignalSpec, SignalTrack } from "@/lib/signal/types";

/**
 * Phase 4 — the AI composer. The brain NEVER emits playable material: it
 * proposes controls/ops JSON, which passes the same validateControls gate and
 * budget-linting compiler as every other input. Invalid JSON gets a repair
 * round with the exact parse error; total failure falls back to the
 * deterministic path — the brain being down never blocks composing.
 */

const GENRE_LIST = Object.entries(GENRES)
  .map(([id, g]) => `"${id}" (${g.label}, ${g.bpmRange[0]}-${g.bpmRange[1]} bpm)`)
  .join(", ");

const COMPOSE_SYSTEM = `You are the Signal Lab composer for a local music-video cockpit.
Given a vibe brief, choose musical controls. Reply with ONLY a JSON object, no prose:
{"genre": one of [${GENRE_LIST}],
 "bpm": number in the genre's range,
 "root": note name like "A" or "F#",
 "mode": "minor"|"dorian"|"phrygian"|"major"|"harmonicMinor",
 "density": 0..1, "brightness": 0..1, "swing": 0..1,
 "name": short evocative track title (<=40 chars),
 "sectionHints": 4-8 short visual scene phrases matching the vibe (for the music video)}
Dark/tense briefs suit minor/phrygian; dreamy suits dorian; hopeful suits major.
High energy → higher density; airy/bright → higher brightness; groovy/loose → more swing.`;

export interface BrainComposition {
  controls: SignalControls;
  name: string | null;
  sectionHints: string[];
}

/** Prompt → validated controls. Returns null when the brain can't deliver. */
export async function composeControlsWithBrain(
  vibe: string,
  base: SignalControls,
): Promise<BrainComposition | null> {
  const user = `Vibe brief: ${vibe}\nTarget length: ${base.durationSeconds}s (fixed, do not change).`;
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let text: string;
    try {
      text = await brainChat(
        [
          { role: "system", content: COMPOSE_SYSTEM },
          ...(lastError
            ? [{ role: "user" as const, content: `${user}\nYour previous reply failed: ${lastError}. Reply with ONLY the JSON object.` }]
            : [{ role: "user" as const, content: user }]),
        ],
        { maxTokens: 500, timeoutMs: 45_000 },
      );
    } catch {
      return null; // brain offline — deterministic fallback
    }
    try {
      const raw = extractJson<Record<string, unknown>>(text);
      const validated = validateControls({
        ...base,
        genre: raw.genre as SignalControls["genre"],
        bpm: raw.bpm as number,
        root: raw.root as string,
        mode: raw.mode as SignalControls["mode"],
        density: raw.density as number,
        brightness: raw.brightness as number,
        swing: raw.swing as number,
        durationSeconds: base.durationSeconds, // user's length is law
        seed: base.seed,
        prompt: vibe,
      });
      if ("error" in validated) {
        lastError = validated.error;
        continue;
      }
      const hints = Array.isArray(raw.sectionHints)
        ? raw.sectionHints.filter((h): h is string => typeof h === "string" && h.length > 2).slice(0, 8)
        : [];
      return {
        controls: validated.controls,
        name: typeof raw.name === "string" ? raw.name.slice(0, 60) : null,
        sectionHints: hints,
      };
    } catch (e) {
      lastError = e instanceof Error ? e.message.slice(0, 200) : "invalid JSON";
    }
  }
  return null;
}

/** Weave brain visual hints into the generated sections (video-sync fuel). */
export function applySectionHints(spec: SignalSpec, hints: string[]): SignalSpec {
  if (hints.length === 0) return spec;
  return {
    ...spec,
    sections: spec.sections.map((s, i) => ({
      ...s,
      visualHint: hints[i % hints.length],
    })),
  };
}

// ── director-style tweak commands ("make the drop harder") ───────────────────

const DIRECT_SYSTEM = `You adjust a generated music track based on one instruction.
The track has lanes: drums, bass, chords (pads), lead, texture, fx, each with gain 0..1.5 and mute.
Global controls: density 0..1 (event busyness), brightness 0..1, swing 0..1, bpm.
Reply with ONLY JSON:
{"controls": {optional subset of density/brightness/swing/bpm},
 "lanes": [{"id": laneId, "gain": optional 0..1.5, "muted": optional bool, "regenerate": optional bool}],
 "note": one short sentence saying what you changed and why}
Examples: "make the drop harder" → raise density, raise drums/bass gain slightly.
"less melody, more pulse" → lower lead gain or mute it, raise density, regenerate bass.
Change only what the instruction implies. Small moves (±0.1-0.2) beat big ones.`;

export interface DirectOps {
  controls: Partial<Pick<SignalControls, "density" | "brightness" | "swing" | "bpm">>;
  lanes: { id: string; gain?: number; muted?: boolean; regenerate?: boolean }[];
  note: string;
}

export async function directWithBrain(
  instruction: string,
  track: SignalTrack,
): Promise<DirectOps | null> {
  const laneState = track.spec.lanes
    .map((l) => `${l.id}: gain ${l.gain}${l.muted ? " (muted)" : ""}${l.locked ? " (locked)" : ""}`)
    .join("; ");
  const user = `Track: ${track.controls.genre} @ ${track.controls.bpm}bpm, density ${track.controls.density}, brightness ${track.controls.brightness}, swing ${track.controls.swing}.
Lanes: ${laneState}
Instruction: ${instruction}`;
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let text: string;
    try {
      text = await brainChat(
        [
          { role: "system", content: DIRECT_SYSTEM },
          { role: "user", content: lastError ? `${user}\nPrevious reply failed: ${lastError}. ONLY JSON.` : user },
        ],
        { maxTokens: 350, timeoutMs: 45_000 },
      );
    } catch {
      return null;
    }
    try {
      const raw = extractJson<Partial<DirectOps>>(text);
      const clamp = (v: unknown, lo: number, hi: number) =>
        typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;
      const controls: DirectOps["controls"] = {};
      const rc = (raw.controls ?? {}) as Record<string, unknown>;
      const density = clamp(rc.density, 0, 1);
      const brightness = clamp(rc.brightness, 0, 1);
      const swing = clamp(rc.swing, 0, 1);
      const bpm = clamp(rc.bpm, 60, 200);
      if (density !== undefined) controls.density = density;
      if (brightness !== undefined) controls.brightness = brightness;
      if (swing !== undefined) controls.swing = swing;
      if (bpm !== undefined) controls.bpm = Math.round(bpm);
      const laneIds = new Set(track.spec.lanes.map((l) => l.id));
      const lanes = (Array.isArray(raw.lanes) ? raw.lanes : [])
        .filter((l): l is DirectOps["lanes"][number] => !!l && typeof l === "object" && laneIds.has((l as { id?: string }).id ?? ""))
        .map((l) => ({
          id: l.id,
          gain: clamp(l.gain, 0, 1.5),
          muted: typeof l.muted === "boolean" ? l.muted : undefined,
          regenerate: l.regenerate === true,
        }))
        .slice(0, 6);
      return {
        controls,
        lanes,
        note: typeof raw.note === "string" ? raw.note.slice(0, 200) : "Adjusted.",
      };
    } catch (e) {
      lastError = e instanceof Error ? e.message.slice(0, 200) : "invalid JSON";
    }
  }
  return null;
}
