import "server-only";
import { readFile } from "node:fs/promises";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import {
  composeMotionReference,
  MOTION_REFERENCE_HEIGHT,
  MOTION_REFERENCE_WIDTH,
  MotionReferenceError,
  type MotionReferenceBackdrop,
  type MotionReferenceView,
} from "@/lib/projects/character-motion-reference";
import { getCharacter, setCharacterMotionReference } from "@/lib/projects/character-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import type { Character, CharacterMotionReferenceV1, ComfyRef } from "@/lib/projects/types";

/*
 * THE MOTION REFERENCE, MADE (2026-09-15). Measured on the DGX Spark: a clip's
 * reference lane binding the raw full body held identity at 0.16 and 0.10
 * (Zero, Bandwidth); the same shot from the same seed with this composed
 * reference held 0.34 and 0.19, and from a proper still 0.64 and 0.54. The
 * Licon node resizes every reference to the render canvas and pads a portrait
 * one onto white, so a tall view spends most of the canvas on padding.
 *
 * Composing is CPU only and deterministic: the same views give the same bytes.
 * It writes the picture into the character's own library folder and records
 * which views' bytes it was built from, so a view adopted later shows it stale.
 */

export const MOTION_REFERENCE_PANEL_VIEWS: readonly MotionReferenceView[] = ["body", "headshot", "back"];

export class CharacterMotionReferenceError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface MotionReferenceDependencies {
  readonly getCharacter: typeof getCharacter;
  readonly readBytes: (ref: ComfyRef) => Promise<Uint8Array>;
  readonly save: typeof saveOutputFile;
  readonly identify: typeof identifyLocalArtifact;
  readonly store: typeof setCharacterMotionReference;
}

const DEPENDENCIES: MotionReferenceDependencies = {
  getCharacter,
  readBytes: async (ref) => new Uint8Array(await readFile(refToPath(ref))),
  save: saveOutputFile,
  identify: identifyLocalArtifact,
  store: setCharacterMotionReference,
};

/** The views a motion reference would be composed from, in panel order. */
export function motionReferenceViews(character: Pick<Character, "views">): MotionReferenceView[] {
  return MOTION_REFERENCE_PANEL_VIEWS.filter((view) => {
    const ref = character.views?.[view] ?? null;
    return Boolean(ref && typeof ref.filename === "string" && ref.filename.length > 0);
  });
}

/**
 * Whether a recorded motion reference still matches the character's views: the
 * same views, in the same order, with the same bytes. A view adopted since is
 * a different picture, so the reference is stale until composed again.
 */
export async function motionReferenceStale(
  character: Pick<Character, "views" | "motionReference">,
  dependencyOverrides: Partial<MotionReferenceDependencies> = {},
): Promise<{ readonly stale: boolean; readonly reason: string | null }> {
  const deps = { ...DEPENDENCIES, ...dependencyOverrides };
  const record = character.motionReference ?? null;
  if (!record) return { stale: true, reason: "not composed yet" };
  const views = motionReferenceViews(character);
  if (views.join(",") !== record.panels.map((panel) => panel.view).join(",")) {
    return { stale: true, reason: `composed from ${record.panels.map((panel) => panel.view).join(", ") || "nothing"}; the character now has ${views.join(", ") || "no views"}` };
  }
  for (const panel of record.panels) {
    const ref = character.views?.[panel.view] ?? null;
    if (!ref) return { stale: true, reason: `the ${panel.view} view is gone` };
    const identity = await deps.identify(ref).catch(() => null);
    if (!identity || identity.sha256 !== panel.sha256) return { stale: true, reason: `the ${panel.view} view changed since it was composed` };
  }
  return { stale: false, reason: null };
}

/** Compose and record one character's motion reference from its current views. */
export async function composeCharacterMotionReference(
  characterId: string,
  request: { readonly backdrop?: MotionReferenceBackdrop; readonly width?: number; readonly height?: number } = {},
  dependencyOverrides: Partial<MotionReferenceDependencies> = {},
): Promise<{ readonly character: Character; readonly motionReference: CharacterMotionReferenceV1 }> {
  const deps = { ...DEPENDENCIES, ...dependencyOverrides };
  const character = await deps.getCharacter(characterId);
  if (!character) throw new CharacterMotionReferenceError("That character is not in the library.", 404);
  const views = motionReferenceViews(character);
  if (views.length === 0) {
    throw new CharacterMotionReferenceError("This character has no Full Body, Headshot or Back view to compose from. Make a view first.", 409);
  }
  const backdrop = request.backdrop ?? "own";
  const panels: { view: MotionReferenceView; sha256: string }[] = [];
  const inputs: { view: MotionReferenceView; bytes: Uint8Array }[] = [];
  for (const view of views) {
    const ref = character.views![view]!;
    const identity = await deps.identify(ref);
    panels.push({ view, sha256: identity.sha256 });
    inputs.push({ view, bytes: await deps.readBytes(ref) });
  }
  let composed: Awaited<ReturnType<typeof composeMotionReference>>;
  try {
    composed = await composeMotionReference(inputs, { backdrop, ...(request.width ? { width: request.width } : {}), ...(request.height ? { height: request.height } : {}) });
  } catch (error) {
    if (error instanceof MotionReferenceError) throw new CharacterMotionReferenceError(error.message, 400);
    throw error;
  }
  const ref = await deps.save(`character-library/${character.id}`, `motion-reference-${Date.now()}.png`, composed.png);
  const identity = await deps.identify(ref);
  const record: CharacterMotionReferenceV1 = {
    ref,
    artifactId: `sha256:${identity.sha256}`,
    artifactSha256: identity.sha256,
    byteLength: identity.byteLength,
    width: composed.width,
    height: composed.height,
    backdrop,
    panels,
    composedAt: new Date().toISOString(),
  };
  const stored = await deps.store(character.id, record);
  if (!stored) throw new CharacterMotionReferenceError("The character vanished before its motion reference was stored.", 404);
  return { character: stored, motionReference: record };
}

/** What a caller sees about a character's motion reference: the record, the views it would use, and whether it is stale. */
export async function projectCharacterMotionReference(
  characterId: string,
  dependencyOverrides: Partial<MotionReferenceDependencies> = {},
): Promise<{
  readonly motionReference: CharacterMotionReferenceV1 | null;
  readonly views: readonly MotionReferenceView[];
  readonly stale: boolean;
  readonly reason: string | null;
  readonly size: { readonly width: number; readonly height: number };
}> {
  const deps = { ...DEPENDENCIES, ...dependencyOverrides };
  const character = await deps.getCharacter(characterId);
  if (!character) throw new CharacterMotionReferenceError("That character is not in the library.", 404);
  const { stale, reason } = await motionReferenceStale(character, dependencyOverrides);
  return {
    motionReference: character.motionReference ?? null,
    views: motionReferenceViews(character),
    stale,
    reason,
    size: { width: MOTION_REFERENCE_WIDTH, height: MOTION_REFERENCE_HEIGHT },
  };
}
