import "server-only";

import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import { kleinStillModelManifest, kleinStillPackageFor } from "./project-keyframe-artist-workflow-package-contract";
import {
  PROJECT_KEYFRAME_DIMENSION_MULTIPLE, PROJECT_KEYFRAME_MAX_DIMENSION, PROJECT_KEYFRAME_MAX_PIXELS, PROJECT_KEYFRAME_MAX_SEED,
  PROJECT_KEYFRAME_MIN_DIMENSION, PROJECT_KEYFRAME_OUTPUT_ROLE,
} from "./project-keyframe-workflow-package-contract";
import { isStillEngine, type StillEngine } from "./still-engine";
import { WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION, parseWorkflowPackageJobPayload, type WorkflowPackageJobPayload } from "./workflow-package-job-contract";
import { WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID } from "./gpu-job-store";
import { badRef } from "./validate";
import type { ComfyRef } from "./types";

/**
 * THE FILM OUTFIT PREVIEW LANE (owner, 2026-12-06: "make a recommendation for the outfit... and show the preview"). One
 * still of a cast person in an outfit at one place of the film, drawn by the same pinned FLUX.2 klein edit packages a
 * Film shot's still draws with (`kleinStillPackageFor`), from the same ordered pictures: the place's picture as Image 1
 * and her reference after it, read from a shot of hers at that place. The words are the preview's own: one line of
 * where she is in frame and the outfit sentence last (`filmStillWords`). It is a preview, never a shot's still: it lands
 * on `Project.filmOutfitPreviews`, and approving the outfit saves it as the picture of a Look on her Canvas.
 *
 * LIBRARY-SCOPED like a Character Look option, because what it proves belongs to her Canvas character until approved:
 * the Run carries the library sentinel, no Shot and no stage, so the ledger's existing insert rules hold it without a
 * schema change; its project, person and place ride in the source snapshot.
 */
export const FILM_OUTFIT_PREVIEW_RESOURCE_TYPE = "film-outfit-preview" as const;
export const FILM_OUTFIT_PREVIEW_RECIPE_ID = "film-outfit-preview" as const;
export const FILM_OUTFIT_PREVIEW_RECIPE_VERSION = "1" as const;
export const FILM_OUTFIT_PREVIEW_EVIDENCE_EPOCH = "generation-receipt-v1:film-outfit-preview:2026-12-06" as const;

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SOURCE_KEYS = ["version", "kind", "projectId", "characterId", "placeId", "previewId", "shotId", "text", "exactInstruction", "inputs", "engine", "seed", "width", "height"] as const;
const INPUT_KEYS = ["ref", "sha256", "byteLength"] as const;
/* Run-input roles and image slots by index, as the artist still names them. */
const INPUT_ROLES = ["source-image", "second-source-image", "third-source-image"] as const;
const IMAGE_SLOTS = ["referenceImage", "secondReferenceImage", "thirdReferenceImage"] as const;

export interface FilmOutfitPreviewInput { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number }
export interface FilmOutfitPreviewSourceSnapshot {
  readonly version: 1;
  readonly kind: "film-outfit-preview";
  readonly projectId: string;
  readonly characterId: string;
  readonly placeId: string;
  readonly previewId: string;
  /** The shot whose pictures the preview starts from: her shot at this place. */
  readonly shotId: string;
  readonly text: string;
  readonly exactInstruction: string;
  readonly inputs: readonly FilmOutfitPreviewInput[];
  readonly engine: StillEngine;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

export class FilmOutfitPreviewContractError extends Error {
  constructor(message: string) { super(message); this.name = "FilmOutfitPreviewContractError"; }
}
function invalid(message: string): never { throw new FilmOutfitPreviewContractError(`Outfit preview contract: ${message}`); }
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");

export function parseFilmOutfitPreviewSourceSnapshot(value: unknown): FilmOutfitPreviewSourceSnapshot {
  const source = record(structuredClone(value));
  if (!source || !exactKeys(source, SOURCE_KEYS) || source.version !== 1 || source.kind !== "film-outfit-preview") invalid("invalid source.");
  for (const key of ["projectId", "characterId", "placeId", "shotId"] as const) {
    if (typeof source[key] !== "string" || !SAFE_ID.test(source[key] as string)) invalid(`invalid ${key}.`);
  }
  if (typeof source.previewId !== "string" || !UUID.test(source.previewId)) invalid("invalid preview id.");
  if (typeof source.text !== "string" || !source.text.trim() || source.text.length > 400 || /[\r\n]/.test(source.text)) invalid("invalid outfit.");
  if (typeof source.exactInstruction !== "string" || !source.exactInstruction.trim() || source.exactInstruction.length > 4000) invalid("invalid words.");
  if (!isStillEngine(source.engine)) invalid("invalid still model.");
  if (!Array.isArray(source.inputs) || source.inputs.length < 1 || source.inputs.length > 3) invalid("a preview starts from one to three pictures.");
  const inputs = source.inputs.map((entry) => {
    const input = record(entry), ref = record(input?.ref);
    if (!input || !exactKeys(input, INPUT_KEYS) || !ref || typeof input.sha256 !== "string" || !SHA256.test(input.sha256)
      || !Number.isSafeInteger(input.byteLength) || (input.byteLength as number) <= 0) invalid("invalid picture.");
    const exact = { filename: ref.filename, subfolder: ref.subfolder, type: ref.type } as ComfyRef;
    if (Object.keys(ref).length !== 3 || badRef(exact)) invalid("invalid picture reference.");
    return Object.freeze({ ref: Object.freeze(exact), sha256: input.sha256 as string, byteLength: input.byteLength as number });
  });
  if (!Number.isSafeInteger(source.seed) || (source.seed as number) < 0 || (source.seed as number) > PROJECT_KEYFRAME_MAX_SEED
    || ![source.width, source.height].every((side) => Number.isSafeInteger(side) && (side as number) >= PROJECT_KEYFRAME_MIN_DIMENSION
      && (side as number) <= PROJECT_KEYFRAME_MAX_DIMENSION && (side as number) % PROJECT_KEYFRAME_DIMENSION_MULTIPLE === 0)
    || (source.width as number) * (source.height as number) > PROJECT_KEYFRAME_MAX_PIXELS) invalid("invalid seed or canvas.");
  return Object.freeze({ version: 1, kind: "film-outfit-preview", projectId: source.projectId as string, characterId: source.characterId as string,
    placeId: source.placeId as string, previewId: source.previewId, shotId: source.shotId as string, text: source.text, exactInstruction: source.exactInstruction,
    inputs: Object.freeze(inputs), engine: source.engine as StillEngine, seed: source.seed as number, width: source.width as number, height: source.height as number });
}

export const filmOutfitPreviewSourceSha256 = (value: unknown): string => stableJsonSha256(parseFilmOutfitPreviewSourceSnapshot(value));
export const filmOutfitPreviewPackageFor = (source: Pick<FilmOutfitPreviewSourceSnapshot, "engine" | "inputs">) => kleinStillPackageFor(source.engine, source.inputs.length);

export function filmOutfitPreviewRunInputPlans(input: { runId: string; source: FilmOutfitPreviewSourceSnapshot }) {
  if (!UUID.test(input.runId)) invalid("Run id must be a canonical UUID v4.");
  return input.source.inputs.map((picture, index) => {
    const extension = picture.ref.filename.split(".").at(-1)?.toLowerCase();
    if (!extension || !["png", "jpg", "jpeg", "webp"].includes(extension)) invalid("a picture must be a still image file.");
    return planWorkflowPackageRunInputLocator({ runId: input.runId, role: INPUT_ROLES[index], ordinal: 0, sha256: picture.sha256, extension });
  });
}
export const filmOutfitPreviewImageSlot = (index: number): string => IMAGE_SLOTS[index];

function exactPayload(source: FilmOutfitPreviewSourceSnapshot, runId: string) {
  const plans = filmOutfitPreviewRunInputPlans({ source, runId });
  return {
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: FILM_OUTFIT_PREVIEW_EVIDENCE_EPOCH,
    resource: { type: FILM_OUTFIT_PREVIEW_RESOURCE_TYPE, id: source.previewId, sourceSnapshot: source, sourceSha256: filmOutfitPreviewSourceSha256(source) },
    intent: { projectId: source.projectId, characterId: source.characterId, placeId: source.placeId, previewId: source.previewId,
      exactInstructionSha256: sha256Hex(source.exactInstruction) },
    recipe: { id: FILM_OUTFIT_PREVIEW_RECIPE_ID, version: FILM_OUTFIT_PREVIEW_RECIPE_VERSION },
    package: filmOutfitPreviewPackageFor(source),
    bindings: [
      { slotId: "referenceImage", value: plans[0].selector },
      { slotId: "prompt", value: source.exactInstruction },
      { slotId: "seed", value: source.seed }, { slotId: "width", value: source.width }, { slotId: "height", value: source.height },
      { slotId: "outputPrefix", value: `film-outfit-preview/projects/${source.projectId}/characters/${source.characterId}/runs/${runId}` },
      ...(plans[1] ? [{ slotId: "secondReferenceImage", value: plans[1].selector }] : []),
      ...(plans[2] ? [{ slotId: "thirdReferenceImage", value: plans[2].selector }] : []),
    ],
    /* klein is a small model: the guardian's z-image family, as a klein shot still is. */
    engine: "z-image" as const,
    output: { role: PROJECT_KEYFRAME_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
    modelManifest: kleinStillModelManifest(source.engine),
  };
}

/** Rebuild the exact payload from the immutable source; anything else is refused. */
export function assertFilmOutfitPreviewPayload(value: unknown, expected?: { runId: string }): WorkflowPackageJobPayload {
  const payload = parseWorkflowPackageJobPayload(value);
  const source = parseFilmOutfitPreviewSourceSnapshot(payload.resource.sourceSnapshot);
  const prefix = payload.bindings.find((binding) => binding.slotId === "outputPrefix")?.value;
  const runId = expected?.runId ?? (typeof prefix === "string" ? prefix.split("/").at(-1) ?? "" : "");
  if (stableJsonSha256(payload) !== stableJsonSha256(exactPayload(source, runId))) invalid("payload differs from its exact source, pictures, package or Run scope.");
  return payload;
}

export function createFilmOutfitPreviewPayload(input: { runId: string; source: FilmOutfitPreviewSourceSnapshot }): WorkflowPackageJobPayload {
  const source = parseFilmOutfitPreviewSourceSnapshot(input.source);
  return assertFilmOutfitPreviewPayload(exactPayload(source, input.runId), { runId: input.runId });
}

export function filmOutfitPreviewSource(payload: WorkflowPackageJobPayload): FilmOutfitPreviewSourceSnapshot {
  return parseFilmOutfitPreviewSourceSnapshot(payload.resource.sourceSnapshot);
}

/** The indexed Run: library scope, no Shot, no stage, and the preview its payload names. */
export function assertFilmOutfitPreviewRunIdentity(payload: WorkflowPackageJobPayload,
  run: { id: string; projectId: string; shotId: string | null; stage: string | null; resourceType: string; resourceId: string }): void {
  if (run.resourceType !== FILM_OUTFIT_PREVIEW_RESOURCE_TYPE || run.projectId !== WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID
    || run.shotId !== null || run.stage !== null || payload.resource.type !== FILM_OUTFIT_PREVIEW_RESOURCE_TYPE || payload.resource.id !== run.resourceId) {
    invalid("indexed Run must use exact library scope and name its preview.");
  }
  assertFilmOutfitPreviewPayload(payload, { runId: run.id });
}
