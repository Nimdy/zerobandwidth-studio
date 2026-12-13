import type { SceneBuilderSceneV1 } from "./scene-builder-types";

const MAX_TEXT = 900;
const MAX_SCENES = 80;

export interface SceneBuilderExtraction {
  concept: string;
  visualStyle: string;
  motifs: string[];
  scenes: SceneBuilderSceneV1[];
  warnings: string[];
}

export type SceneBuilderScope =
  | { kind: "project" }
  | { kind: "scene"; sceneNumber: number; start: number; end: number };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function clock(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const match = /^(\d{1,3}):(\d{2})(?:\.(\d+))?$/.exec(raw);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] ?? 0}`);
}

function confidence(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0.5;
}

function jsonObject(raw: string): Record<string, unknown> {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? raw.match(/\{[\s\S]*\}/)?.[0] ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new Error("The vision model returned malformed scene JSON.");
  }
  if (!record(parsed)) throw new Error("The vision model did not return a scene object.");
  return parsed;
}

/**
 * Strictly normalize local-VLM output. A full board must provide readable,
 * ordered timing; a single-Scene source inherits the Scene's existing range.
 */
export function parseSceneBuilderVisionJson(
  raw: string,
  scope: SceneBuilderScope,
): SceneBuilderExtraction {
  const parsed = jsonObject(raw);
  const inputScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, MAX_SCENES) : [];
  if (!inputScenes.length) {
    throw new Error("The uploaded image did not yield any reviewable Scenes.");
  }

  const warnings: string[] = [];
  const scenes: SceneBuilderSceneV1[] = [];
  for (const [index, value] of inputScenes.entries()) {
    if (!record(value)) continue;
    const sceneNumber = scope.kind === "scene"
      ? scope.sceneNumber
      : Math.max(1, Math.round(Number(value.sceneNumber ?? value.number ?? index + 1)) || index + 1);
    const start = scope.kind === "scene"
      ? scope.start
      : clock(value.startSeconds ?? value.start);
    const end = scope.kind === "scene"
      ? scope.end
      : clock(value.endSeconds ?? value.end);
    const description = text(value.description ?? value.action ?? value.prompt);
    if (start == null || end == null || end <= start || !description) {
      warnings.push(`Scene ${sceneNumber} was omitted because its timing or description was unreadable.`);
      continue;
    }
    scenes.push({
      sceneNumber,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      title: text(value.title, 120) || `Scene ${sceneNumber}`,
      description,
      camera: text(value.camera, 240),
      mood: text(value.mood, 180),
      color: text(value.color ?? value.colorPalette, 240),
      confidence: confidence(value.confidence),
    });
    if (scope.kind === "scene") break;
  }
  if (!scenes.length) {
    throw new Error("The uploaded image did not contain usable Scene timing and descriptions.");
  }

  scenes.sort((a, b) => a.start - b.start || a.sceneNumber - b.sceneNumber);
  if (scope.kind === "project") {
    const sceneNumbers = new Set<number>();
    for (const scene of scenes) {
      if (sceneNumbers.has(scene.sceneNumber)) {
        throw new Error(`Scene ${scene.sceneNumber} appears more than once in the extracted board.`);
      }
      sceneNumbers.add(scene.sceneNumber);
    }
    for (let i = 1; i < scenes.length; i += 1) {
      if (scenes[i].start < scenes[i - 1].end) {
        throw new Error(
          `Scene ${scenes[i].sceneNumber} overlaps Scene ${scenes[i - 1].sceneNumber}. Review the source or retry analysis.`,
        );
      }
      if (scenes[i].start > scenes[i - 1].end + 0.01) {
        warnings.push(
          `There is a ${Math.round((scenes[i].start - scenes[i - 1].end) * 10) / 10}s timeline gap before Scene ${scenes[i].sceneNumber}.`,
        );
      }
    }
  }
  for (const scene of scenes) {
    if (scene.confidence === 0) {
      warnings.push(`Scene ${scene.sceneNumber} needs human verification; the analyzer did not supply confidence.`);
    } else if (scene.confidence < 0.6) {
      warnings.push(`Scene ${scene.sceneNumber} has low extraction confidence (${Math.round(scene.confidence * 100)}%).`);
    }
  }

  return {
    concept: text(parsed.concept, 600),
    visualStyle: text(parsed.visualStyle ?? parsed.style, 400),
    motifs: Array.isArray(parsed.motifs)
      ? parsed.motifs.map((value) => text(value, 80)).filter(Boolean).slice(0, 14)
      : [],
    scenes,
    warnings,
  };
}

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Compile extracted Scenes into the existing preview/build storyboard dialect. */
export function compileSceneBuilderStoryboard(extraction: SceneBuilderExtraction): string {
  const sections: string[] = [];
  if (extraction.concept) sections.push(`# Core Concept\n${extraction.concept}`);
  if (extraction.visualStyle) sections.push(`## Visual Style\n${extraction.visualStyle}`);

  const colored = extraction.scenes.filter((scene) => scene.color);
  if (colored.length) {
    sections.push(
      `## Color Arc\n${colored
        .map((scene) => `**${formatTime(scene.start)}–${formatTime(scene.end)}:** ${scene.color}`)
        .join("\n")}`,
    );
  }
  if (extraction.motifs.length) {
    sections.push(`# Recurring Motifs\n${extraction.motifs.map((motif) => `- ${motif}`).join("\n")}`);
  }
  for (const scene of extraction.scenes) {
    const lines = [
      `# Scene ${scene.sceneNumber} - ${scene.title}`,
      `## ${formatTime(scene.start)}-${formatTime(scene.end)} - ${scene.title}`,
      scene.description,
    ];
    if (scene.camera) lines.push(`Camera: ${scene.camera}`);
    if (scene.mood) lines.push(`Mood: ${scene.mood}`);
    sections.push(lines.join("\n"));
  }
  return `${sections.join("\n\n").trim()}\n`;
}

const IMAGE_TYPES = {
  "image/png": {
    extension: "png",
    matches: (bytes: Uint8Array) => at(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  "image/jpeg": {
    extension: "jpg",
    matches: (bytes: Uint8Array) => at(bytes, 0, [0xff, 0xd8, 0xff]),
  },
  "image/webp": {
    extension: "webp",
    matches: (bytes: Uint8Array) => at(bytes, 0, [0x52, 0x49, 0x46, 0x46])
      && at(bytes, 8, [0x57, 0x45, 0x42, 0x50]),
  },
} as const;

function at(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  return bytes.length >= offset + signature.length
    && signature.every((value, index) => bytes[offset + index] === value);
}

/** A Production Bible image whose type or bytes are refused; its message is written for the person uploading. */
export class SceneBuilderImageTypeError extends Error {
  constructor(message: string) { super(message); this.name = "SceneBuilderImageTypeError"; }
}

export function sceneBuilderImageExtension(
  mediaType: string,
  bytes: Uint8Array,
): "png" | "jpg" | "webp" {
  const imageType = IMAGE_TYPES[mediaType as keyof typeof IMAGE_TYPES];
  if (!imageType) throw new SceneBuilderImageTypeError("Storyboard source must be a PNG, JPEG, or WebP image.");
  if (!imageType.matches(bytes)) {
    throw new SceneBuilderImageTypeError(`Uploaded file does not match the declared ${mediaType} image type.`);
  }
  return imageType.extension;
}
