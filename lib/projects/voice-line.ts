/**
 * A SHOT THAT SPEAKS A LINE — the rules every caller shares (2026-09-29).
 *
 * Measured before it was built (MEASURED_REFERENCE §8ck): on the production
 * audio-to-video lane a supplied voice line drives the mouth. Silence closed it
 * for every frame under words that said she talks, and every voiced take's
 * mouth followed the line it heard better than one it did not, 5 of 5. So the
 * line is an INPUT held fixed through sampling, exactly as the song is on the
 * same lane, and nothing is composed into the artist's words (quoting the line
 * in them changed nothing measurable).
 *
 * Client-safe and pure: the shot card, the route, render admission and the
 * export all read these.
 */
import type { Shot, ShotVoiceLine } from "@/lib/projects/types";

/** Where a new line starts in its take: a breath before the first word. */
export const VOICE_LINE_DEFAULT_OFFSET_SECONDS = 0.3;
/** No take is this long; a larger offset is a typo, not a choice. */
export const VOICE_LINE_MAX_OFFSET_SECONDS = 60;
/** How many admitted Runs a line remembers; older ones cannot be the live clip's. */
export const VOICE_LINE_RUN_MEMORY = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Why a stored voice line is malformed, or null. The shot patch validator's check. */
export function voiceLineShapeError(value: unknown): string | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "voiceLine must be an object or null.";
  const line = value as Record<string, unknown>;
  const keys = Object.keys(line).sort().join(",");
  if (keys !== "offsetSeconds,priorLtxPackageId,runIds,voiceId") {
    return "voiceLine carries exactly voiceId, offsetSeconds, priorLtxPackageId and runIds.";
  }
  if (typeof line.voiceId !== "string" || !UUID.test(line.voiceId)) return "voiceLine.voiceId must be a Voice Library id.";
  if (typeof line.offsetSeconds !== "number" || !Number.isFinite(line.offsetSeconds)
    || line.offsetSeconds < 0 || line.offsetSeconds > VOICE_LINE_MAX_OFFSET_SECONDS) {
    return `voiceLine.offsetSeconds must be between 0 and ${VOICE_LINE_MAX_OFFSET_SECONDS} seconds.`;
  }
  if (line.priorLtxPackageId !== null && typeof line.priorLtxPackageId !== "string") {
    return "voiceLine.priorLtxPackageId must be a package id or null.";
  }
  if (!Array.isArray(line.runIds) || line.runIds.length > VOICE_LINE_RUN_MEMORY
    || line.runIds.some((id) => typeof id !== "string" || !UUID.test(id))) {
    return `voiceLine.runIds must be at most ${VOICE_LINE_RUN_MEMORY} Run ids.`;
  }
  return null;
}

/**
 * Why this line cannot be spoken in this take, or null.
 *
 * The lane trims its audio to the take the graph renders and never pads
 * (`TrimAudioDuration` clamps), and a line cut off mid-word is a worse take than
 * a refusal. So a line must END inside the take. `takeSeconds` is the length the
 * GRAPH renders (`ltx25Frames(...) / fps`), not the length that was asked for.
 */
export function voiceLineTimingRefusal(input: {
  readonly shotLabel: string;
  readonly offsetSeconds: number;
  readonly lineSeconds: number;
  readonly takeSeconds: number;
}): string | null {
  const { shotLabel, offsetSeconds, lineSeconds, takeSeconds } = input;
  if (!Number.isFinite(lineSeconds) || lineSeconds <= 0) return `The line for “${shotLabel}” has no measurable length.`;
  const end = offsetSeconds + lineSeconds;
  if (end > takeSeconds + 1e-6) {
    return `The line for “${shotLabel}” runs ${lineSeconds.toFixed(2)} s from ${offsetSeconds.toFixed(2)} s, so it ends at ${end.toFixed(2)} s, `
      + `and the take is ${takeSeconds.toFixed(2)} s. Lengthen the shot, start the line earlier, or use a shorter line.`;
  }
  return null;
}

/** The line with this Run remembered as having spoken it (newest last, bounded). */
export function voiceLineWithRun(line: ShotVoiceLine, runId: string): ShotVoiceLine {
  const runIds = [...line.runIds.filter((id) => id !== runId), runId].slice(-VOICE_LINE_RUN_MEMORY);
  return { ...line, runIds };
}

/**
 * Does this shot's CURRENT clip speak its line? Only when the clip came from a
 * Run admitted with this very line: a clip rendered before the line was set
 * carries audio the model invented, and a clip from an earlier line says other
 * words.
 */
export function shotClipSpeaksLine(shot: Pick<Shot, "voiceLine" | "clip" | "clipRunId">): boolean {
  const line = shot.voiceLine;
  return !!line && !!shot.clip && typeof shot.clipRunId === "string" && line.runIds.includes(shot.clipRunId);
}
