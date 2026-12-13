/** Client-safe, planning-only direction carried beside a Shot's render inputs. */
export interface ShotBeatV1 {
  id: string;
  order: number;
  timing: {
    basis: "shot-fraction";
    start: number;
    end: number;
  };
  actionText: string;
  cameraText: string;
  moodText: string;
}

export interface ShotDirectionV1 {
  version: 1;
  source: "markdown-storyboard" | "song-storyboard" | "scene-builder" | "manual";
  beats: ShotBeatV1[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length
    && actual.every((key, index) => key === wanted[index]);
}

/** Runtime boundary for persisted/transported direction data. Unsupported versions stay inert. */
export function readShotDirectionV1(value: unknown): ShotDirectionV1 | null {
  if (!record(value) || value.version !== 1) return null;
  if (!exactKeys(value, ["version", "source", "beats"])) return null;
  if (
    value.source !== "markdown-storyboard"
    && value.source !== "song-storyboard"
    && value.source !== "scene-builder"
    && value.source !== "manual"
  ) return null;
  if (!Array.isArray(value.beats) || value.beats.length === 0) return null;
  const ids = new Set<string>();
  let priorEnd = 0;
  for (const [index, beat] of value.beats.entries()) {
    if (!record(beat) || typeof beat.id !== "string" || !beat.id.trim()) return null;
    if (
      !exactKeys(beat, [
        "id",
        "order",
        "timing",
        "actionText",
        "cameraText",
        "moodText",
      ])
      || ids.has(beat.id)
      || beat.order !== index + 1
    ) {
      return null;
    }
    ids.add(beat.id);
    if (
      typeof beat.actionText !== "string" ||
      typeof beat.cameraText !== "string" ||
      typeof beat.moodText !== "string" ||
      !record(beat.timing) ||
      !exactKeys(beat.timing, ["basis", "start", "end"]) ||
      beat.timing.basis !== "shot-fraction" ||
      typeof beat.timing.start !== "number" ||
      typeof beat.timing.end !== "number" ||
      !Number.isFinite(beat.timing.start) ||
      !Number.isFinite(beat.timing.end) ||
      beat.timing.start < 0 ||
      beat.timing.end > 1 ||
      beat.timing.start >= beat.timing.end ||
      beat.timing.start < priorEnd ||
      ![beat.actionText, beat.cameraText, beat.moodText].some((text) => text.trim())
    ) {
      return null;
    }
    priorEnd = beat.timing.end;
  }
  return value as unknown as ShotDirectionV1;
}

/** One imported timeline block currently maps to one whole-shot planning beat. */
export function storyboardShotDirection(input: {
  actionText: string;
  cameraText: string;
  moodText: string;
}): ShotDirectionV1 {
  return {
    version: 1,
    source: "markdown-storyboard",
    beats: [
      {
        id: "beat-1",
        order: 1,
        timing: { basis: "shot-fraction", start: 0, end: 1 },
        actionText: input.actionText,
        cameraText: input.cameraText,
        moodText: input.moodText,
      },
    ],
  };
}

/** Ordered Scene Builder microbeats inside one continuous sovereign LTX take. */
export function sceneBuilderShotDirection(input: {
  motionBeats: string[];
  cameraText: string;
  moodText: string;
  endState: string;
}): ShotDirectionV1 {
  const count = input.motionBeats.length;
  return {
    version: 1,
    source: "scene-builder",
    beats: input.motionBeats.map((actionText, index) => ({
      id: `beat-${index + 1}`,
      order: index + 1,
      timing: {
        basis: "shot-fraction",
        start: index / count,
        end: (index + 1) / count,
      },
      actionText: index === count - 1
        ? `${actionText.replace(/[.\s]+$/, "")}. End frame: ${input.endState}`
        : actionText,
      cameraText: index === 0 ? input.cameraText : "",
      moodText: index === 0 ? input.moodText : "",
    })),
  };
}
