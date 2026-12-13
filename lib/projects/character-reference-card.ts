/**
 * WHAT THE CHARACTER CARD SAYS ABOUT ONE PICTURE (2026-11-16, owner: "rework the character canvas modal ... it needs
 * to have more data and look cutting edge ... users will be here a lot and showing off their characters").
 *
 * The card (CharacterReferenceDetail, components/cast/reference-pack.tsx) shows every fact the record keeps about a
 * reference picture, and only those. Each one is read from where it was written:
 *
 *   - when an upload arrived: its file name, which the upload route writes as `upload-<view>-<Date.now()>.<ext>`;
 *   - the bytes recorded for it: the reviewed adoption (`viewProvenance[view]`) and the identity source
 *     (`sourceArtifact`), each with the moment it was recorded;
 *   - how a generated picture was made: the adopted Run's own receipt, whose workflow-package event carries the
 *     accepted candidate (`resource.sourceSnapshot.candidate`: the Recipe, the seed it bound, the exact words and
 *     the picture it was drawn from), the same place `characterManagedReferenceReceiptWords` reads;
 *   - what binds it: the identity source and the motion reference's panels, which name their bytes;
 *   - the character's trained adapter: the adapter registry's finalized records whose training run is this
 *     character's, the link Train → Use reads (`provenance.trainingRunId` against the run's `subjectId`).
 *
 * Nothing here scores a likeness or describes what the character looks like (AGENTS.md: identity comes from the
 * hash-bound source, and a stored description beats the picture). Where the record keeps nothing, the card says so.
 * Client-safe and pure.
 */
import {
  CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS,
  CHARACTER_MANAGED_REFERENCE_ENGINE_PACKAGE_IDS,
  characterManagedReferenceEngine,
  characterManagedReferenceRecipeForIdentity,
} from "@/lib/projects/character-managed-reference-recipe";
import { CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN } from "@/lib/projects/character-managed-reference-words";
import { sameComfyRef } from "@/lib/projects/character-source";
import type {
  Character,
  CharacterCastFormV1,
  CharacterManagedReferenceProvenance,
  CharacterReferenceView,
  ComfyRef,
} from "@/lib/projects/types";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const integer = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) ? value : null);

/**
 * When an uploaded picture arrived, from its own file name: the upload route names every upload
 * `upload-<view>-<Date.now()>.<ext>` (app/api/characters/[id]/upload/route.ts), and a restore keeps the name.
 * Null for any other name, so a generated picture is never given an upload time.
 */
export function characterReferenceUploadedAt(filename: string): string | null {
  const match = /^upload-.+-(\d{12,14})\.[a-z0-9]+$/i.exec(filename);
  if (!match) return null;
  const at = new Date(Number(match[1]));
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

/** The picture's format, read from its first bytes (the file's own signature, not its name). */
export function characterReferencePictureFormat(bytes: Uint8Array): string | null {
  const starts = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "PNG";
  if (starts(0xff, 0xd8, 0xff)) return "JPEG";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "WebP";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "GIF";
  return null;
}

/** A file size as a person reads it ("2.13 MB", "412 KB"); the exact count belongs in a title. */
export function characterReferenceByteSize(byteLength: number): string {
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${Math.round(byteLength / 1024)} KB`;
  return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`;
}

/** Hex of a digest. */
export function characterReferenceHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (value) => value.toString(16).padStart(2, "0")).join("");
}

/** Bytes the record wrote down for a picture, where, and when. */
export interface CharacterReferenceRecordedBytes {
  readonly sha256: string;
  readonly byteLength: number;
  /** "the reviewed adoption", "the identity source". */
  readonly where: string;
  readonly at: string;
}

/**
 * The bytes the record keeps for the picture in `view`: the reviewed adoption's, and the identity source's when this
 * very file is the selected source. An upload that was never selected has none; the card then reads the file.
 */
export function characterReferenceRecordedBytes(
  character: Pick<Character, "sourceArtifact">,
  view: CharacterReferenceView,
  image: ComfyRef,
  provenance: CharacterManagedReferenceProvenance | null | undefined,
): readonly CharacterReferenceRecordedBytes[] {
  const recorded: CharacterReferenceRecordedBytes[] = [];
  if (provenance) {
    recorded.push({ sha256: provenance.artifactSha256, byteLength: provenance.byteLength, where: "the reviewed adoption", at: provenance.adoptedAt });
  }
  const source = character.sourceArtifact;
  if (source && source.selectedFrom.view === view && sameComfyRef(source.ref, image)) {
    recorded.push({ sha256: source.artifactSha256, byteLength: source.byteLength, where: "the identity source", at: source.selectedAt });
  }
  return recorded;
}

/** One thing in the character's record that binds the picture. */
export interface CharacterReferenceUse {
  readonly label: string;
  readonly detail: string;
  readonly tone: "good" | "warm" | "muted";
}

/**
 * What in this character's record binds the picture: the identity source, and the motion reference's panels (each
 * names its bytes, so a panel composed from an earlier picture says so when this file's bytes are known). Projects are
 * not read: a shot freezes its panels when it is cast.
 */
export function characterReferenceUses(
  character: Pick<Character, "sourceArtifact" | "motionReference">,
  view: CharacterReferenceView,
  image: ComfyRef,
  sha256: string | null,
): readonly CharacterReferenceUse[] {
  const uses: CharacterReferenceUse[] = [];
  const source = character.sourceArtifact;
  if (source && source.selectedFrom.view === view && sameComfyRef(source.ref, image)) {
    uses.push({
      label: "Identity source",
      detail: `Selected ${source.selectedAt.slice(0, 10)} as this character's hash-bound identity source.`,
      tone: "good",
    });
  }
  const motion = character.motionReference;
  if (motion) {
    const panels = motion.panels;
    panels.forEach((panel, index) => {
      if (panel.view !== view) return;
      const where = `Panel ${index + 1} of ${panels.length} in the motion reference, composed ${motion.composedAt.slice(0, 10)}`;
      if (sha256 === null) uses.push({ label: "Motion reference", detail: `${where}.`, tone: "muted" });
      else if (panel.sha256 === sha256) uses.push({ label: "Motion reference", detail: `${where}, from these exact bytes.`, tone: "good" });
      else uses.push({ label: "Motion reference", detail: `${where}, from an earlier picture: compose it again to carry this one.`, tone: "warm" });
    });
  }
  return uses;
}

/** What the adopted Run's receipt records about how the picture was made. */
export interface CharacterReferenceRunFacts {
  readonly status: string | null;
  readonly createdAt: string | null;
  readonly finishedAt: string | null;
  readonly packageId: string | null;
  readonly recipe: { readonly id: string; readonly version: string } | null;
  /** The model, in the studio's words ("FLUX.2 klein"), from the Recipe the candidate names, else its package. */
  readonly engine: string | null;
  readonly seed: number | null;
  readonly words: { readonly text: string; readonly sha256: string | null; readonly origin: "Your words" | "Recipe default" } | null;
  /** Image 1: the picture it was drawn from. */
  readonly drawnFrom: { readonly view: string; readonly sha256: string | null } | null;
}

/**
 * Read the receipt (`GET /api/receipts/<runId>`) of the Run a view was adopted from. The candidate is the one the
 * receipt's workflow-package event recorded at admission; nothing is inferred from the current Recipe. Null when the
 * receipt carries no candidate (a legacy or unavailable receipt).
 */
export function characterReferenceRunFacts(receipt: unknown): CharacterReferenceRunFacts | null {
  const body = object(receipt);
  const run = object(body?.run);
  const links = object(body?.links);
  const event = object(object(links?.["workflow-package"])?.latestEvent);
  const payload = object(event?.payload);
  const candidate = object(object(object(payload?.resource)?.sourceSnapshot)?.candidate);
  if (!candidate) return null;
  const recipe = object(candidate.recipe);
  const intent = object(candidate.intent);
  const recipeId = text(recipe?.id);
  const recipeVersion = text(recipe?.version);
  const definition = recipeId && recipeVersion ? characterManagedReferenceRecipeForIdentity({ id: recipeId, version: recipeVersion }) : null;
  const packageId = text(payload?.packageId);
  const packageEngine = (Object.entries(CHARACTER_MANAGED_REFERENCE_ENGINE_PACKAGE_IDS) as [keyof typeof CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS, string][])
    .find(([, id]) => id === packageId)?.[0];
  const engine = definition
    ? CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[characterManagedReferenceEngine(definition)]
    : packageEngine ? CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[packageEngine] : packageId;
  const exactPrompt = text(intent?.exactPrompt);
  const source = object(candidate.sourceArtifact);
  const selectedFrom = object(source?.selectedFrom);
  return Object.freeze({
    status: text(run?.status),
    createdAt: text(run?.createdAt),
    finishedAt: text(run?.finishedAt),
    packageId,
    recipe: recipeId && recipeVersion ? Object.freeze({ id: recipeId, version: recipeVersion }) : null,
    engine,
    seed: integer(intent?.seed),
    words: exactPrompt
      ? Object.freeze({
          text: exactPrompt,
          sha256: text(intent?.exactPromptSha256),
          origin: recipe?.promptOrigin === CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN ? "Your words" as const : "Recipe default" as const,
        })
      : null,
    drawnFrom: text(selectedFrom?.view) ? Object.freeze({ view: selectedFrom!.view as string, sha256: text(source?.artifactSha256) }) : null,
  });
}

/** The registry read the card makes: only finalized adapters (a candidate is a test checkpoint). */
export const CHARACTER_FINALIZED_ADAPTERS_URL = "/api/adapters?state=available";
/** The training runs, read only when the registry lists a finalized adapter, for the run each was trained by. */
export const CHARACTER_TRAINING_RUNS_URL = "/api/training/runs";

/** A finalized adapter as the card names it. */
export interface CharacterAdapterLine {
  readonly sha256: string;
  /** "Bandwidth · step 2000 · finalized", as Train and the Lab's take facts name it. */
  readonly name: string;
  readonly trigger: string;
  readonly reason: string | null;
}

/** "<subject> · step <n> · finalized" (or "final save" when its import recorded no step). */
export function characterAdapterName(adapter: { readonly subject: string; readonly provenance: { readonly checkpointStep: number | null } }): string {
  const step = adapter.provenance.checkpointStep;
  return `${adapter.subject} · ${step === null ? "final save" : `step ${step}`} · finalized`;
}

/**
 * The character's finalized adapters: the registry's `available` records whose training run was this character's
 * (`GET /api/adapters?state=available` against `GET /api/training/runs`, the link Train → Use reads). A candidate
 * is a test checkpoint and is never named here.
 */
export function characterFinalizedAdapters(adaptersBody: unknown, runsBody: unknown, characterId: string): readonly CharacterAdapterLine[] {
  const runs = object(runsBody)?.runs;
  const ownRuns = new Set(
    (Array.isArray(runs) ? runs : [])
      .map((entry) => object(object(entry)?.run))
      .filter((run) => run?.subjectId === characterId)
      .map((run) => text(run?.runId))
      .filter((id): id is string => id !== null),
  );
  const adapters = object(adaptersBody)?.adapters;
  return Object.freeze((Array.isArray(adapters) ? adapters : []).flatMap((entry) => {
    const adapter = object(entry);
    const provenance = object(adapter?.provenance);
    const sha256 = text(adapter?.sha256);
    const subject = text(adapter?.subject);
    const runId = text(provenance?.trainingRunId);
    if (!adapter || adapter.state !== "available" || !sha256 || !subject || !runId || !ownRuns.has(runId)) return [];
    const checkpointStep = integer(provenance?.checkpointStep);
    return [Object.freeze({
      sha256,
      name: characterAdapterName({ subject, provenance: { checkpointStep } }),
      trigger: text(adapter.trigger) ?? "",
      reason: text(adapter.stateReason),
    })];
  }));
}

/** "she · a woman · human", the cast form as the artist recorded it; null when none is recorded. */
export function characterCastFormLine(castForm: CharacterCastFormV1 | null | undefined): string | null {
  if (!castForm) return null;
  return [castForm.pronoun, castForm.form, castForm.embodiment].filter(Boolean).join(" · ");
}

/**
 * Where a press on a picture shown fitted (object-contain) lands in the picture itself, from 0 to 1 on each axis, so
 * 1:1 opens on the spot that was pressed: the letterbox around the picture is taken off first.
 */
export function characterReferenceZoomPoint(
  box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  natural: { readonly width: number; readonly height: number },
  at: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  const clamp = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5);
  if (!(natural.width > 0) || !(natural.height > 0) || !(box.width > 0) || !(box.height > 0)) return { x: 0.5, y: 0.5 };
  const scale = Math.min(box.width / natural.width, box.height / natural.height);
  const drawnWidth = natural.width * scale;
  const drawnHeight = natural.height * scale;
  return {
    x: clamp((at.x - box.left - (box.width - drawnWidth) / 2) / drawnWidth),
    y: clamp((at.y - box.top - (box.height - drawnHeight) / 2) / drawnHeight),
  };
}
