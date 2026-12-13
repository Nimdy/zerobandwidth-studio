import "server-only";

import { createHash } from "node:crypto";
import path from "node:path";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { deleteLocationFiles } from "@/lib/comfy/storage";
import { wordsStillPackageOn, type WordsStillPackage } from "@/lib/comfy/words-still-package";
import { storeLabImageBytes } from "@/lib/lab/lab-inputs-server";
import { LAB_MAX_SEED } from "@/lib/lab/lab-modes";
import { labModeOffers, type LabModeOffer } from "@/lib/lab/lab-package-bindings";
import { parseLabRunRequest } from "@/lib/lab/lab-run-contract";
import { admitLabRuns } from "@/lib/lab/lab-run-server";
import { LAB_TAG_MAX, readLabRun, type LabRunListing } from "@/lib/lab/lab-store";
import { labRunsHref } from "@/lib/lab/lab-take-url";
import { DestructiveMaintenanceBusyError, withLibrarySourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { LocationInputError } from "@/lib/projects/location-input";
import {
  LocationPlaceError,
  adoptPromotedLocationPicture,
  applyLocationCoverage,
  createLocation,
  deleteLocation,
  getLocation,
  recordLocationAngleDraw,
  recordLocationAnglePick,
} from "@/lib/projects/location-store";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { randomSeed } from "@/lib/utils";
import { LOCATION_ANGLE, LOCATION_ANGLE_KINDS, locationAngleProblem, type LocationAngleKind, type LocationAngleSetting, type LocationAngleSide } from "./location-angles";
import { composeLocationAngleWords, locationAngleEditSize, locationAnglePlaceWords } from "./location-angle-prompt";
import { LOCATION_ANGLE_DRAW_COUNT_MAX, locationWordPhrases, promotedLocationDescription } from "./location-coverage";
import {
  LOCATION_ESTABLISHING_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH,
  compilePlaceEstablishingPrompt,
} from "./location-establishing-recipe";
import type {
  ComfyRef,
  Location,
  LocationAngleCandidate,
  LocationAngleDraw,
  LocationAngleDrawing,
  LocationAngleLane,
  LocationAngleProgress,
  LocationAngleReading,
  LocationAngleSlot,
  LocationAngleView,
  LocationCoverageReadingEntry,
  LocationCoverageView,
  LocationPictureNeed,
  LocationPromotionProvenance,
  LocationViewProvenance,
} from "./types";

export type { LocationAngleCandidate, LocationAngleLane, LocationAngleReading, LocationAngleSlot };

/**
 * A LIBRARY LOCATION'S ANGLES, DRAWN, PICKED AND KEPT (2026-11-17, the owner: every shot of a place started from its
 * one picture, so a film's shots of it looked alike; 2026-11-18: "what if I want them all... and maybe more?").
 *
 * The words are the vocabulary's (lib/projects/location-angles.ts, through lib/projects/location-angle-prompt.ts);
 * this module only draws them, the way they already exist:
 *
 *   side, closer  an IMAGE EDIT of the location's own picture with FLUX.2 klein base and one input
 *                 (`flux2-klein-base-4b-edit`, the package MEASURED_REFERENCE §8cm measured and the cast variant's
 *                 drawn character uses). The library hands the Lab the picture: its exact bytes are copied into the
 *                 Lab's content-addressed input store, so the Run binds the picture BY ITS DIGEST, recorded here.
 *   reverse       DRAWN by the place lane's own package on this machine (`wordsStillPackageOn`: klein base on the
 *                 Spark, Z-Image Turbo elsewhere) from the place's words and its world's look, the clause appended.
 *
 * Each drawing is ONE Lab Run admitted by the Lab's own saga (`admitLabRuns`): the host declaration, the pinned
 * revision, the receipt, the guarded worker and the residency guardian, in queue order. A press may admit up to
 * `LOCATION_ANGLE_DRAW_COUNT_MAX` of the same intent, one admission each, each with its own seed. Nothing here submits
 * to ComfyUI, picks another engine when one is missing, or adds a word. The Lab never reads the library
 * (tests/lab-purity.test.mjs).
 *
 * A drawing is a CANDIDATE until the artist keeps it. Kept views are the location's `coverage`, an ordered list, any
 * number of each kind: the drawing's exact output bytes, checked against the digest its Run recorded, are copied under
 * the location's own folder and appended with what they were made from. A slot view kept before (`views[slot]`, with
 * `viewProvenance[slot]`) reads beside them, as stored.
 *
 * PICKS ARE NEVER BLOCKED BY THE GPU. The coverage list is a library source, so changing it waits for the library's
 * source-mutation fence (no GPU job active anywhere), exactly as Keep always has. A pick is something else: it is
 * recorded on the drawing at once (`picked`, a field no render reads), and applied — copied into coverage, or taken out
 * of it for an un-pick — by the next read, pick or keep that finds the GPU free (`applyLocationAnglePicks`). The Lab
 * has no hook into the library to sweep when a drawing finishes (its purity test forbids one), so the studio's own
 * reads are the sweep: the reading says how many picks wait (`pendingPicks`).
 */

export class LocationAngleError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "LocationAngleError";
    this.status = status;
  }
}

/** The package an edit of one picture draws with (§8cm): the card revision, whose close-ups look like photographs (owner's film, 2026-12-04). */
export const LOCATION_ANGLE_EDIT_PACKAGE = "flux2-klein-base-4b-card-edit";
/** The package another part of a place is drawn with from its words, where this machine offers it. */
export const LOCATION_ANGLE_DRAW_PACKAGE = "flux2-klein-base-4b-card";

export interface LocationAngleRequest {
  readonly kind: LocationAngleKind;
  readonly toward: string;
  readonly from: LocationAngleSide | null;
  /** Where the viewpoint stands, as the caller states it (`LOCATION_ANGLE_SETTINGS`); null is the measured room wording. */
  readonly setting: LocationAngleSetting | null;
  readonly seed: number | null;
  /** How many drawings of this intent, one Lab Run each (1 to `LOCATION_ANGLE_DRAW_COUNT_MAX`). */
  readonly count: number;
  /** The artist's own words for this drawing, in place of the composed ones (owner, 2026-12-05: "we need to be able to change whatever the input is asking"). */
  readonly words: string | null;
}

export interface LocationAngleDependencies {
  getLocation: typeof getLocation;
  recordDraw: typeof recordLocationAngleDraw;
  recordPick: typeof recordLocationAnglePick;
  applyCoverage: typeof applyLocationCoverage;
  createLocation: typeof createLocation;
  adoptPromoted: typeof adoptPromotedLocationPicture;
  /** Undo a promotion that could not be given its picture: the record it just created, and its folder. */
  removeLocation(id: string): Promise<void>;
  /** The library's source-mutation fence: refuses with `DestructiveMaintenanceBusyError` while any GPU job is active. */
  fence<T>(locationId: string, label: string, action: () => Promise<T>): Promise<T>;
  offers(): readonly LabModeOffer[];
  wordsPackage(): WordsStillPackage;
  /** Copy a picture's exact bytes into the Lab's input store, by its own digest. */
  stagePicture(ref: ComfyRef): Promise<{ readonly sha256: string; readonly byteLength: number; readonly width: number; readonly height: number }>;
  admitLab(request: unknown, tags: readonly string[]): Promise<{ readonly runId: string; readonly seed: number }>;
  labRun(runId: string): LabRunListing | null;
  /** The things a place's picture shows, as the AI that looked at it listed them; none when it has not been listed. */
  pictureThings(pictureSha256: string): Promise<readonly string[]>;
  identify: typeof identifyLocalArtifact;
  readExact: typeof readExactLocalArtifactBytes;
  saveOutput: typeof saveOutputFile;
  seed(): number;
  now(): Date;
}

const MIME: Readonly<Record<string, string>> = Object.freeze({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" });

async function stageLocationPicture(ref: ComfyRef) {
  const mime = MIME[path.extname(ref.filename).toLowerCase()];
  if (!mime) throw new LocationAngleError("This place's picture is not a PNG, JPEG or WebP, so it cannot be edited.", 409);
  const identity = await identifyLocalArtifact(ref).catch(() => null);
  if (!identity) throw new LocationAngleError("This place's picture is not on disk, so it cannot be edited.", 409);
  const exact = await readExactLocalArtifactBytes(ref, identity).catch(() => null);
  if (!exact) throw new LocationAngleError("This place's picture changed while it was read; nothing was drawn.", 409);
  const input = await storeLabImageBytes(exact.bytes, mime);
  if (input.sha256 !== identity.sha256) throw new LocationAngleError("This place's picture was not copied byte for byte; nothing was drawn.", 409);
  return { sha256: input.sha256, byteLength: input.byteLength, width: input.width ?? 0, height: input.height ?? 0 };
}

const DEFAULTS: LocationAngleDependencies = {
  getLocation,
  recordDraw: recordLocationAngleDraw,
  recordPick: recordLocationAnglePick,
  applyCoverage: applyLocationCoverage,
  createLocation,
  adoptPromoted: adoptPromotedLocationPicture,
  removeLocation: async (id) => {
    await deleteLocation(id).catch(() => false);
    await deleteLocationFiles(id).catch(() => undefined);
  },
  fence: withLibrarySourceMutationMaintenance,
  offers: () => labModeOffers(currentRuntimePolicy().id),
  wordsPackage: () => wordsStillPackageOn(currentRuntimePolicy().id),
  stagePicture: stageLocationPicture,
  admitLab: async (request, tags) => {
    const runs = await admitLabRuns(parseLabRunRequest(request), {}, {}, { tags });
    if (runs.length !== 1) throw new LocationAngleError("One Lab Run was expected.", 500);
    return { runId: runs[0].runId, seed: runs[0].seed };
  },
  labRun: readLabRun,
  pictureThings: async (pictureSha256) => ((await import("@/lib/projects/planning/film-place-inventory-server")).filmPlaceInventoryNamesForPicture(pictureSha256) ?? []).map((thing) => thing.name),
  identify: identifyLocalArtifact,
  readExact: readExactLocalArtifactBytes,
  saveOutput: saveOutputFile,
  seed: () => randomSeed() % (LAB_MAX_SEED + 1),
  now: () => new Date(),
};

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const SHA256 = /^[a-f0-9]{64}$/;
const DRAWING = new Set(["admitting", "queued", "claimed", "running", "stopping"]);
const ON_THE_GPU = new Set(["claimed", "running", "stopping"]);

function lane(offers: readonly LabModeOffer[], packageId: string, label: string, revision?: string): LocationAngleLane {
  const image = offers.find((offer) => offer.mode === "image");
  for (const engine of image?.engines ?? []) {
    const target = engine.packages.find((entry) => entry?.packageId === packageId);
    if (!target) continue;
    if (!engine.offeredHere) {
      return { offered: false, label: engine.label, packageId, revisionId: target.revisionId,
        refusal: `${engine.refusal ?? `${engine.label} is not offered on this machine.`} Nothing was substituted.` };
    }
    if (revision && target.revisionId !== revision) {
      return { offered: false, label: engine.label, packageId, revisionId: target.revisionId,
        refusal: `The Lab pins ${packageId} at ${target.revisionId}, not the place lane's ${revision}. Nothing was substituted.` };
    }
    return { offered: true, label: engine.label, packageId, revisionId: target.revisionId, refusal: null };
  }
  return { offered: false, label, packageId: null, revisionId: null, refusal: `This machine has no ${label} lane. Nothing was substituted.` };
}

/** What this machine can draw an angle with: the edit for side and closer, the place lane for reverse. */
export function locationAngleLanes(
  offers: readonly LabModeOffer[] = DEFAULTS.offers(),
  words: WordsStillPackage = DEFAULTS.wordsPackage(),
): { readonly edit: LocationAngleLane; readonly draw: LocationAngleLane } {
  return {
    edit: lane(offers, LOCATION_ANGLE_EDIT_PACKAGE, "FLUX.2 klein base image edit"),
    /* Drawn on the card revision where it is offered: the words package draws a place soft and rendered (owner, 2026-12-05). */
    draw: offers.some((offer) => offer.mode === "image" && offer.engines.some((engine) => engine.offeredHere && engine.packages.some((entry) => entry?.packageId === LOCATION_ANGLE_DRAW_PACKAGE)))
      ? lane(offers, LOCATION_ANGLE_DRAW_PACKAGE, "place") : lane(offers, words.packageId, "place", words.packageRevision),
  };
}

const REQUEST_KEYS = new Set(["kind", "toward", "from", "setting", "seed", "count", "words"]);
const ANGLE_WORDS_MAX = 1500;

/**
 * The closed request: kind, toward, from (side only), an optional setting (interior or exterior, stated by the caller
 * and never guessed), an optional seed and an optional count. Unknown keys are refused by name.
 */
export function parseLocationAngleRequest(value: unknown): LocationAngleRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocationAngleError("Send { kind, toward, from, setting?, seed?, count?, words? } as JSON.", 400);
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).filter((key) => !REQUEST_KEYS.has(key));
  if (unknown.length) throw new LocationAngleError(`An angle is { kind, toward, from, setting?, seed?, count?, words? }; it has no field for ${unknown.join(", ")}.`, 400);
  const from = body.from === undefined ? null : body.from;
  const setting = body.setting === undefined ? null : body.setting;
  const problem = locationAngleProblem({ kind: body.kind, toward: body.toward, from, setting, words: body.words });
  if (problem) throw new LocationAngleError(problem, 400);
  const seed = body.seed === undefined || body.seed === null ? null : body.seed;
  if (seed !== null && (!Number.isSafeInteger(seed) || (seed as number) < 0 || (seed as number) > LAB_MAX_SEED)) {
    throw new LocationAngleError(`seed must be an integer from 0 to ${LAB_MAX_SEED}.`, 400);
  }
  if (body.words !== undefined && (typeof body.words !== "string" || body.words.length > ANGLE_WORDS_MAX)) throw new LocationAngleError(`words is the drawing's own words, under ${ANGLE_WORDS_MAX} characters.`, 400);
  const count = body.count === undefined || body.count === null ? 1 : body.count;
  if (!Number.isSafeInteger(count) || (count as number) < 1 || (count as number) > LOCATION_ANGLE_DRAW_COUNT_MAX) {
    throw new LocationAngleError(`count must be a whole number from 1 to ${LOCATION_ANGLE_DRAW_COUNT_MAX}: one Lab Run each.`, 400);
  }
  return Object.freeze({
    kind: body.kind as LocationAngleKind,
    toward: (body.toward as string).trim(),
    from: from as LocationAngleSide | null,
    setting: setting as LocationAngleSetting | null,
    seed: seed as number | null,
    count: count as number,
    words: typeof body.words === "string" && body.words.trim() ? body.words.trim() : null,
  });
}

async function parentOf(location: Location, deps: LocationAngleDependencies): Promise<Location | null> {
  return location.parentId ? deps.getLocation(location.parentId) : null;
}

/** The place lane's words for this record now, or null when they do not fit the slot. */
function currentPlaceWords(location: Location, parent: Location | null): string | null {
  try {
    return locationAnglePlaceWords(location, parent);
  } catch {
    return null;
  }
}

async function currentPictureSha256(location: Location, deps: LocationAngleDependencies): Promise<string | null> {
  if (!location.image) return null;
  return (await deps.identify(location.image).catch(() => null))?.sha256 ?? null;
}

/** Why a draw or kept angle no longer matches what the location is now, or null. */
function staleness(made: Pick<LocationAngleDraw, "method" | "picture" | "wordsSha256">, pictureSha: string | null, wordsSha: string | null): string | null {
  if (made.method === "edit") {
    return made.picture && made.picture.sha256 === pictureSha ? null : "Drawn from an earlier picture of this place.";
  }
  return made.wordsSha256 && made.wordsSha256 === wordsSha ? null : "Drawn from earlier words of this place or its world's look.";
}

/** What the location is now, as staleness reads it: its picture's digest and its place words' digest. */
async function currentSources(location: Location, deps: LocationAngleDependencies) {
  const parent = await parentOf(location, deps);
  const draws = location.angleDraws ?? [];
  const needsPicture = draws.some((draw) => draw.method === "edit")
    || Object.values(location.viewProvenance ?? {}).some((entry) => entry?.method === "edit")
    || (location.coverage ?? []).some((entry) => entry.provenance.method === "edit");
  const pictureSha = needsPicture ? await currentPictureSha256(location, deps) : null;
  const words = currentPlaceWords(location, parent);
  return { parent, pictureSha, wordsSha: words === null ? null : sha256(words) };
}

/** The drawing's run ids that are this location's kept views: coverage, and the slot views kept from a drawing. */
function keptRunIds(location: Location): Set<string> {
  return new Set([
    ...(location.coverage ?? []).map((entry) => entry.id),
    ...Object.values(location.viewProvenance ?? {}).flatMap((entry) => (entry?.runId ? [entry.runId] : [])),
  ]);
}

function candidateOf(draw: LocationAngleDraw, kept: boolean, run: LabRunListing | null, stale: string | null): LocationAngleCandidate {
  let status: LocationAngleCandidate["status"];
  let keepRefusal: string | null = null;
  if (!run || run.purgedAt) {
    status = "gone";
    keepRefusal = "This drawing was deleted in the Lab.";
  } else if (run.status === "succeeded" && run.output) {
    status = "drawn";
    if (run.trashedAt) keepRefusal = "This drawing is in the Lab's trash; restore it there to keep it.";
    else if (stale) keepRefusal = `${stale} Draw it again from this one.`;
  } else if (DRAWING.has(run.status)) {
    status = "drawing";
    keepRefusal = "Still drawing.";
  } else {
    status = "failed";
    keepRefusal = "This drawing did not finish.";
  }
  return {
    runId: draw.runId,
    kind: draw.kind,
    toward: draw.toward,
    from: draw.from,
    ...(draw.setting ? { setting: draw.setting } : {}),
    view: draw.view,
    method: draw.method,
    prompt: draw.prompt,
    seed: draw.seed,
    packageId: draw.packageId,
    width: draw.width,
    height: draw.height,
    createdAt: draw.createdAt,
    status,
    error: status === "failed" ? run?.lastError ?? `The Lab Run ${run?.status ?? "ended"}.` : null,
    output: status === "drawn" && run?.output ? { ref: { ...run.output.ref }, sha256: run.output.sha256, byteLength: run.output.byteLength } : null,
    kept,
    keepRefusal: kept ? null : keepRefusal,
    receiptPath: `/runs/${encodeURIComponent(draw.runId)}`,
    labHref: labRunsHref({ take: draw.runId }),
  };
}

/** Why this drawing's picture cannot go into coverage now, for any reason but a busy GPU; null when it can. */
function pickProblem(draw: LocationAngleDraw, run: LabRunListing | null, stale: string | null, sha?: string): string | null {
  if (!run || run.purgedAt) return "That drawing was deleted in the Lab.";
  if (run.trashedAt) return "That drawing is in the Lab's trash; restore it there to keep it.";
  if (run.status !== "succeeded" || !run.output) return DRAWING.has(run.status) ? "That drawing has not finished." : "That drawing did not finish, so there is nothing to keep.";
  const shown = sha ?? draw.pickedSha256;
  if (shown && run.output.sha256 !== shown) return "The picture you picked is not that drawing's output. Reload the views.";
  if (stale) return `${stale} Draw it again from this one; nothing was kept.`;
  return null;
}

/* ─── Applying picks: only when the GPU is free ──────────────────────────────────────────────────────────────────── */

/** What one sweep of a location's picks did. */
export interface LocationPickSweep {
  /**
   * nothing: no pick waited; applied: it ran (possibly changing nothing); waiting: the GPU is busy; failed: it could
   * not run (the picks stay recorded for the next sweep); missing: no location.
   */
  readonly outcome: "nothing" | "applied" | "waiting" | "failed" | "missing";
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** Picks that cannot be applied for a reason other than a busy GPU, by the drawing's Run. */
  readonly refusals: Readonly<Record<string, string>>;
  /** Why it waits (the fence's own words); null when it does not. */
  readonly waitReason: string | null;
}

/** The picks and un-picks a location's coverage has not caught up with. */
function pendingChanges(location: Location) {
  const inCoverage = new Set((location.coverage ?? []).map((entry) => entry.id));
  const kept = keptRunIds(location);
  const draws = location.angleDraws ?? [];
  const unpicked = new Set(draws.filter((draw) => draw.picked === false).map((draw) => draw.runId));
  return {
    add: draws.filter((draw) => draw.picked === true && !kept.has(draw.runId)),
    remove: draws.filter((draw) => draw.picked === false && inCoverage.has(draw.runId)).map((draw) => draw.runId),
    removeSlots: (Object.entries(location.viewProvenance ?? {}) as [LocationAngleView, { runId?: string } | null | undefined][])
      .flatMap(([view, made]) => made?.runId && unpicked.has(made.runId) ? [{ view, runId: made.runId }] : []),
  };
}

/**
 * Copy one finished drawing's exact bytes under the location's own folder and describe them as a kept view. The
 * picture must be the Run's recorded output, still those bytes on disk; the copy is hashed again. A copy already in
 * place with exactly those bytes is used as it is, never written over.
 */
async function copyKeptView(location: Location, draw: LocationAngleDraw, run: LabRunListing, deps: LocationAngleDependencies, keptAt: string): Promise<LocationCoverageView> {
  const output = run.output!;
  const identity = await deps.identify(output.ref).catch(() => null);
  if (!identity || identity.sha256 !== output.sha256 || identity.byteLength !== output.byteLength) {
    throw new LocationAngleError("That drawing's picture changed on disk since its Run recorded it, so it is not kept.", 409);
  }
  const extension = path.extname(output.ref.filename).toLowerCase() || ".png";
  const subfolder = `location-library/${location.id}/angles`;
  const filename = `${draw.view}-${draw.runId}${extension}`;
  const existing = await deps.identify({ filename, subfolder, type: "output" }).catch(() => null);
  let ref: ComfyRef = { filename, subfolder, type: "output" };
  if (!existing || existing.sha256 !== output.sha256 || existing.byteLength !== output.byteLength) {
    const exact = await deps.readExact(output.ref, identity).catch(() => null);
    if (!exact) throw new LocationAngleError("That drawing's picture changed while it was read, so it is not kept.", 409);
    ref = await deps.saveOutput(subfolder, filename, exact.bytes);
    const copied = await deps.identify(ref).catch(() => null);
    if (!copied || copied.sha256 !== output.sha256 || copied.byteLength !== output.byteLength) {
      throw new LocationAngleError("The kept copy does not match the drawing's bytes; nothing was kept.", 500);
    }
  }
  const { createdAt, picked: _picked, pickedAt: _pickedAt, pickedSha256: _pickedSha, ...made } = draw;
  const provenance: LocationViewProvenance = {
    schema: "location-angle-keep-v1",
    ...made,
    artifactSha256: output.sha256,
    byteLength: output.byteLength,
    drawnAt: createdAt,
    keptAt,
  };
  return { id: draw.runId, kind: draw.kind, toward: draw.toward, from: draw.from, ref, artifactSha256: output.sha256, byteLength: output.byteLength, keptAt, provenance };
}

/** Apply every waiting pick and un-pick of one location. The caller holds the fence. */
async function applyPicksNow(locationId: string, deps: LocationAngleDependencies): Promise<LocationPickSweep> {
  const location = await deps.getLocation(locationId);
  if (!location) return { outcome: "missing", added: [], removed: [], refusals: {}, waitReason: null };
  const pending = pendingChanges(location);
  if (!pending.add.length && !pending.remove.length && !pending.removeSlots.length) return { outcome: "nothing", added: [], removed: [], refusals: {}, waitReason: null };
  const { parent, pictureSha, wordsSha } = await currentSources(location, deps);
  const refusals: Record<string, string> = {};
  const add: LocationCoverageView[] = [];
  const keptAt = deps.now().toISOString();
  for (const draw of pending.add) {
    const run = deps.labRun(draw.runId);
    const problem = pickProblem(draw, run, staleness(draw, pictureSha, wordsSha));
    if (problem) { refusals[draw.runId] = problem; continue; }
    try {
      add.push(await copyKeptView(location, draw, run!, deps, keptAt));
    } catch (error) {
      if (!(error instanceof LocationAngleError)) throw error;
      refusals[draw.runId] = error.message;
    }
  }
  if (!add.length && !pending.remove.length && !pending.removeSlots.length) return { outcome: "applied", added: [], removed: [], refusals, waitReason: null };
  const result = await deps.applyCoverage(location.id, {
    add,
    remove: pending.remove,
    removeSlots: pending.removeSlots,
    expected: { image: location.image, description: location.description, worldLook: parent?.worldLook ?? null },
  });
  for (const [runId, outcome] of Object.entries(result.added)) {
    if (outcome === "diverged") refusals[runId] = "This place changed while its views were being kept; read it again.";
  }
  return {
    outcome: result.outcome === "missing" ? "missing" : "applied",
    added: Object.entries(result.added).filter(([, outcome]) => outcome === "added").map(([runId]) => runId),
    removed: result.removed,
    refusals,
    waitReason: null,
  };
}

/* One sweep at a time per location in this process, so two reads never copy the same pick twice. */
const sweeps = new Map<string, Promise<unknown>>();

/**
 * APPLY A LOCATION'S WAITING PICKS WHEN THE GPU IS FREE. Copies every picked drawing that is not in coverage yet, and
 * takes every un-picked one out, inside the library's source-mutation fence — the same fence Keep has always used, not
 * weakened: while any GPU job is active nothing changes and the sweep says it waits. Nothing to apply costs no fence.
 * Called by every read, pick and keep of the location's views.
 */
export async function applyLocationAnglePicks(
  locationId: string,
  overrides: Partial<LocationAngleDependencies> = {},
): Promise<LocationPickSweep> {
  const deps = { ...DEFAULTS, ...overrides };
  const run = async (): Promise<LocationPickSweep> => {
    const location = await deps.getLocation(locationId);
    if (!location) return { outcome: "missing", added: [], removed: [], refusals: {}, waitReason: null };
    const pending = pendingChanges(location);
    if (!pending.add.length && !pending.remove.length && !pending.removeSlots.length) return { outcome: "nothing", added: [], removed: [], refusals: {}, waitReason: null };
    try {
      return await deps.fence(locationId, "Keep picked location views", () => applyPicksNow(locationId, deps));
    } catch (error) {
      if (error instanceof DestructiveMaintenanceBusyError) return { outcome: "waiting", added: [], removed: [], refusals: {}, waitReason: error.message };
      /* The picks stay recorded and the next sweep tries again; a read or a pick is never lost to a failed copy. */
      return { outcome: "failed", added: [], removed: [], refusals: {}, waitReason: error instanceof Error ? error.message : "The picks could not be applied." };
    }
  };
  const previous = sweeps.get(locationId) ?? Promise.resolve();
  const next = previous.then(run, run);
  sweeps.set(locationId, next);
  try {
    return await next;
  } finally {
    if (sweeps.get(locationId) === next) sweeps.delete(locationId);
  }
}

/* ─── The reading ────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The location's views as a studio needs them, in one call: its wide and words, every kept view (legacy slot pictures
 * marked as such, then coverage), every drawing newest first with its pick, what waits for the GPU, the drawing on the
 * GPU now, and — for the References card — each kind's newest kept picture and drawings. A read; `sweep` is what the
 * caller's own sweep just did, so a pick it could not apply says why.
 */
export async function readLocationAngles(
  locationId: string,
  overrides: Partial<LocationAngleDependencies> = {},
  sweep: LocationPickSweep | null = null,
): Promise<LocationAngleReading | null> {
  const deps = { ...DEFAULTS, ...overrides };
  const location = await deps.getLocation(locationId);
  if (!location) return null;
  const { parent, pictureSha, wordsSha } = await currentSources(location, deps);
  /* What to look toward is picked from what the picture shows, never typed from memory (owner, 2026-12-04). */
  const shown = pictureSha ?? await currentPictureSha256(location, deps), things = shown ? await deps.pictureThings(shown).catch(() => []) : [];
  /* The words its main picture was drawn from (a kept draw's), else its description: the picture's ideas come from what it shows. */
  const keptWords = (location.pictureDraws ?? []).find((draw) => draw.runId === location.pictureDrawRunId)?.prompt?.trim();
  const pictureWords = keptWords || location.description;
  const draws = location.angleDraws ?? [];
  const runs = new Map(draws.map((draw) => [draw.runId, deps.labRun(draw.runId)] as const));
  const provenance = location.viewProvenance ?? {};
  const kept = keptRunIds(location);
  const inCoverage = new Set((location.coverage ?? []).map((entry) => entry.id));

  const legacy: LocationCoverageReadingEntry[] = LOCATION_ANGLE_KINDS.flatMap((kind) => {
    const angle = LOCATION_ANGLE[kind];
    const ref = location.views?.[angle.view] ?? null;
    if (!ref) return [];
    const made = provenance[angle.view] ?? null;
    return [{
      id: angle.view, legacy: true, kind, view: angle.view, method: angle.method,
      toward: made?.toward ?? null, from: made?.from ?? null, ref: { ...ref },
      artifactSha256: made?.artifactSha256 ?? null, byteLength: made?.byteLength ?? null, keptAt: made?.keptAt ?? null,
      runId: made?.runId ?? null, stale: made ? staleness(made, pictureSha, wordsSha) : null, provenance: made,
      receiptPath: made?.runId ? `/runs/${encodeURIComponent(made.runId)}` : null,
    }];
  });
  const coverage: LocationCoverageReadingEntry[] = [...legacy, ...(location.coverage ?? []).map((entry): LocationCoverageReadingEntry => ({
    id: entry.id, legacy: false, kind: entry.kind, view: LOCATION_ANGLE[entry.kind].view, method: entry.provenance.method,
    toward: entry.toward, from: entry.from, ref: { ...entry.ref }, artifactSha256: entry.artifactSha256, byteLength: entry.byteLength,
    keptAt: entry.keptAt, runId: entry.provenance.runId, stale: staleness(entry.provenance, pictureSha, wordsSha), provenance: entry.provenance,
    receiptPath: `/runs/${encodeURIComponent(entry.provenance.runId)}`,
  }))];

  let pendingPicks = 0;
  let pendingUnpicks = 0;
  /* A drawing the artist removed is in the Lab's Trash, where it can be brought back; it is not offered here. */
  const drawings: LocationAngleDrawing[] = draws.filter((draw) => !runs.get(draw.runId)?.trashedAt || kept.has(draw.runId) || draw.picked).reverse().map((draw) => {
    const run = runs.get(draw.runId) ?? null;
    const stale = staleness(draw, pictureSha, wordsSha);
    const candidate = candidateOf(draw, kept.has(draw.runId), run, stale);
    const picked = draw.picked === true;
    const covered = kept.has(draw.runId);
    let pickRefusal: string | null = sweep?.refusals[draw.runId]
      ?? (sweep?.outcome === "failed" && picked && !covered ? `Keeping it failed (${sweep.waitReason}); the next read tries again.` : null);
    if (!pickRefusal && !covered) pickRefusal = pickProblem(draw, run, stale, picked ? undefined : run?.output?.sha256);
    const pickWaiting = picked && !covered && pickRefusal === null;
    if (pickWaiting) pendingPicks += 1;
    if (draw.picked === false && covered) pendingUnpicks += 1;
    return {
      runId: draw.runId, kind: draw.kind, toward: draw.toward, from: draw.from, ...(draw.setting ? { setting: draw.setting } : {}), view: draw.view, method: draw.method, prompt: draw.prompt,
      seed: draw.seed, packageId: draw.packageId, width: draw.width, height: draw.height, createdAt: draw.createdAt,
      status: candidate.status, runStatus: run?.status ?? null, error: candidate.error, output: candidate.output,
      picked, inCoverage: covered, pickWaiting, unpickWaiting: draw.picked === false && covered, pickRefusal: covered ? null : pickRefusal, stale,
      receiptPath: candidate.receiptPath, labHref: candidate.labHref,
    };
  });

  const onGpu = draws.map((draw) => ({ draw, run: runs.get(draw.runId) ?? null })).find(({ run }) => !!run && ON_THE_GPU.has(run.status));
  const progress: LocationAngleProgress | null = onGpu ? { runId: onGpu.draw.runId, status: onGpu.run!.status, startedAt: onGpu.run!.startedAt } : null;

  const angles = LOCATION_ANGLE_KINDS.map((kind): LocationAngleSlot => {
    const angle = LOCATION_ANGLE[kind];
    const candidates = draws.filter((draw) => draw.view === angle.view).reverse()
      .map((draw) => candidateOf(draw, kept.has(draw.runId), runs.get(draw.runId) ?? null, staleness(draw, pictureSha, wordsSha)));
    /* The kind's newest kept picture that still matches the place, else its newest, else the slot view kept before. */
    const ofKind = [...coverage.filter((entry) => !entry.legacy && entry.kind === kind).reverse(), ...coverage.filter((entry) => entry.legacy && entry.kind === kind)];
    const shown = ofKind.find((entry) => !entry.stale) ?? ofKind[0] ?? null;
    return {
      kind,
      label: angle.label,
      plain: angle.plain,
      view: angle.view,
      method: angle.method,
      kept: shown ? { ref: { ...shown.ref }, provenance: shown.provenance, stale: shown.stale } : null,
      candidates,
      drawing: candidates.some((candidate) => candidate.status === "drawing"),
    };
  });
  return {
    locationId: location.id,
    name: location.name,
    wide: location.image ?? location.views?.establishing ?? null,
    words: [...new Set([...things, ...locationWordPhrases(pictureWords)])],
    pictureWords,
    coverage,
    drawings,
    pendingPicks,
    pendingUnpicks,
    waitingForGpu: (pendingPicks > 0 || pendingUnpicks > 0) && sweep?.outcome === "waiting",
    progress,
    angles,
    lanes: locationAngleLanes(deps.offers(), deps.wordsPackage()),
    picture: location.image ? null : locationPictureNeed(location, parent, deps.wordsPackage()),
    placeWords: currentPlaceWords(location, parent),
    wideMade: await wideMade(location),
  };
}

/**
 * A LOCATION WITH NO PICTURE YET (owner's film, 2026-11-19). Every Film place is kept as a library location made
 * without an image, and its side and closer views are edits of that image, so the views press was refused until the
 * artist found Canvas › Locations. What drawing it takes is read here, from the owners Canvas already uses: the request
 * is the studio's default for this record (the place's words, then its world's look, `compilePlaceEstablishingPrompt`)
 * at the size the place lane draws a place on this machine, sent to the same establishing route. Nothing is drawn here.
 */
function locationPictureNeed(location: Location, parent: Location | null, words: WordsStillPackage): LocationPictureNeed {
  const drawing = !!location.promptId && location.promptId === location.lastRenderRunId;
  const error = !drawing && location.renderError ? location.renderError : null;
  try {
    const prompt = compilePlaceEstablishingPrompt(location.description, parent?.worldLook);
    return { drawing, request: { prompt, ...placeLaneSize(words) }, refusal: null, error };
  } catch (cause) {
    return { drawing, request: null, error,
      refusal: `Its words do not fit a picture's prompt (${cause instanceof Error ? cause.message : "unknown"}). Shorten them, or draw or upload its picture in Canvas › Locations.` };
  }
}

/** The size the place lane draws a place at on this machine: 1 MP on the Spark (§8cl), the Recipe default elsewhere. */
function placeLaneSize(words: WordsStillPackage): { readonly width: number; readonly height: number } {
  return words.engine === "flux2-klein-base"
    ? { width: LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH, height: LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT }
    : { width: LOCATION_ESTABLISHING_DEFAULT_WIDTH, height: LOCATION_ESTABLISHING_DEFAULT_HEIGHT };
}

/* ─── Drawing ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** `count` seeds for one press: the asked seed and the ones after it, else fresh seeds, never the same twice. */
function seedsFor(request: LocationAngleRequest, deps: LocationAngleDependencies): number[] {
  if (request.seed !== null) return Array.from({ length: request.count }, (_, at) => (request.seed! + at) % (LAB_MAX_SEED + 1));
  const seeds: number[] = [];
  for (let tries = 0; seeds.length < request.count && tries < request.count * 20; tries += 1) {
    const seed = deps.seed();
    if (!seeds.includes(seed)) seeds.push(seed);
  }
  if (seeds.length < request.count) throw new LocationAngleError("Fresh seeds could not be chosen; nothing was drawn.", 500);
  return seeds;
}

/**
 * Draw one intent of a library location `count` times: one Lab Run each, admitted in order with its own seed, each
 * recorded on the location as a candidate. Refused, with the reason, for an angle the vocabulary refuses, a lane this
 * machine does not offer, an edit of a place with no picture, and a second press of the same slot while one of its
 * drawings is in the queue. When a later admission is refused, the drawings already admitted stand and the refusal is
 * returned beside them.
 */
export async function drawLocationAngle(
  locationId: string,
  body: unknown,
  overrides: Partial<LocationAngleDependencies> = {},
): Promise<{ readonly location: Location; readonly draw: LocationAngleCandidate; readonly draws: readonly LocationAngleCandidate[]; readonly refused: string | null }> {
  const deps = { ...DEFAULTS, ...overrides };
  const request = parseLocationAngleRequest(body);
  const location = await deps.getLocation(locationId);
  if (!location) throw new LocationAngleError("Location not found.", 404);
  const parent = await parentOf(location, deps);
  const angle = LOCATION_ANGLE[request.kind];
  /* The same angle, not every angle of its kind: a place planned with two side angles had its second refused (owner's film, 2026-12-04). */
  const sameThing = (toward: string) => toward.trim().toLowerCase();
  const busy = (location.angleDraws ?? []).find((draw) => draw.kind === request.kind && sameThing(draw.toward) === sameThing(request.toward) && (draw.from ?? null) === (request.from ?? null) && DRAWING.has(deps.labRun(draw.runId)?.status ?? ""));
  if (busy) throw new LocationAngleError(`${angle.label} is already being drawn (toward ${busy.toward}); it is in the queue.`, 409);

  let words;
  try {
    words = composeLocationAngleWords(request, location, parent);
  } catch (error) {
    throw new LocationAngleError(error instanceof Error ? error.message : "This angle cannot be drawn from this place's words.", 409);
  }
  const prompt = request.words ?? words.prompt;
  const lanes = locationAngleLanes(deps.offers(), deps.wordsPackage());
  const target = words.method === "edit" ? lanes.edit : lanes.draw;
  if (!target.offered || !target.packageId || !target.revisionId) throw new LocationAngleError(target.refusal ?? "This machine cannot draw this angle. Nothing was substituted.", 409);
  const packageId = target.packageId;
  const revisionId = target.revisionId;

  let picture: LocationAngleDraw["picture"] = null;
  let inputs: string[] = [];
  let size: { width: number; height: number };
  if (words.method === "edit") {
    if (!location.image) throw new LocationAngleError(`${location.name} has no picture to edit yet. Draw or upload its picture first.`, 409);
    let staged;
    try {
      staged = await deps.stagePicture(location.image);
    } catch (error) {
      if (error instanceof LocationAngleError) throw error;
      throw new LocationAngleError(`This place's picture could not be handed to the Lab (${error instanceof Error ? error.message : "unknown error"}); nothing was drawn.`, 409);
    }
    picture = { sha256: staged.sha256, byteLength: staged.byteLength, imageRunId: location.imageRunId };
    inputs = [staged.sha256];
    size = locationAngleEditSize(staged.width, staged.height);
  } else {
    size = { ...placeLaneSize(deps.wordsPackage()) };
  }
  const tags = ["Canvas", "location angle", location.name.trim().slice(0, LAB_TAG_MAX) || "location", angle.label];
  const drawn: LocationAngleCandidate[] = [];
  let recorded: Location = location;
  let refused: string | null = null;
  for (const seed of seedsFor(request, deps)) {
    const labRequest = {
      mode: "image",
      packageId,
      expectedRevision: revisionId,
      prompt,
      negativePrompt: null,
      inputs,
      slotValues: { width: size.width, height: size.height },
      seeds: [seed],
    };
    let admitted;
    try {
      admitted = await deps.admitLab(labRequest, tags);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The Lab refused the drawing; nothing was substituted.";
      if (drawn.length === 0) {
        const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 409;
        throw new LocationAngleError(message, status >= 400 && status < 600 ? status : 409);
      }
      refused = `${drawn.length} of ${request.count} were admitted; the Lab refused the next: ${message}`;
      break;
    }
    const draw: LocationAngleDraw = {
      runId: admitted.runId,
      kind: request.kind,
      toward: request.toward,
      from: request.from,
      ...(request.setting ? { setting: request.setting } : {}),
      view: words.view,
      method: words.method,
      prompt,
      seed: admitted.seed,
      packageId,
      revisionId,
      width: size.width,
      height: size.height,
      picture,
      wordsSha256: words.placeWords === null ? null : sha256(words.placeWords),
      createdAt: deps.now().toISOString(),
    };
    const stored = await deps.recordDraw(location.id, draw);
    if (!stored) throw new LocationAngleError(`The location was deleted while its angle was admitted; the drawing (Lab Run ${admitted.runId}) is in the Lab.`, 404);
    recorded = stored;
    drawn.push(candidateOf(draw, false, deps.labRun(draw.runId), null));
  }
  return { location: recorded, draw: drawn[0], draws: drawn, refused };
}

/* ─── Keep, pick and promote ─────────────────────────────────────────────────────────────────────────────────────── */

/** The closed keep request: the drawing's Lab Run and the digest of the picture the artist pressed Keep on. */
export function parseLocationAngleKeep(value: unknown): { readonly runId: string; readonly sha256: string } {
  const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body || Object.keys(body).sort().join(",") !== "runId,sha256" || typeof body.runId !== "string" || !body.runId || body.runId.length > 128
    || typeof body.sha256 !== "string" || !SHA256.test(body.sha256)) {
    throw new LocationAngleError("Send exactly { runId, sha256 }: the drawing and the digest of the picture shown.", 400);
  }
  return { runId: body.runId, sha256: body.sha256 };
}

/** A finished drawing of this location, its Run, and whether it still matches the place: the checks Keep, pick and promote share. */
async function finishedDrawing(location: Location, runId: string, shown: string, deps: LocationAngleDependencies) {
  const draw = (location.angleDraws ?? []).find((entry) => entry.runId === runId);
  if (!draw) throw new LocationAngleError("That drawing is not one of this location's angles.", 404);
  const run = deps.labRun(draw.runId);
  const { parent, pictureSha, wordsSha } = await currentSources(location, deps);
  const problem = pickProblem(draw, run, staleness(draw, pictureSha, wordsSha), shown);
  if (problem) throw new LocationAngleError(problem, 409);
  return { draw, run: run!, parent };
}

/**
 * Keep one drawn angle as one of the location's views: an artist's press, never automatic. Refused unless the drawing
 * is this location's, finished, its output is the picture the artist was shown (`sha256`) and still the bytes its Run
 * recorded, and it was made from what the location is now. The bytes are copied under the location's folder and
 * APPENDED to its coverage (any number of each kind); a slot view kept before stays as it is. The caller holds the
 * library's fence, so the location's other waiting picks are applied in the same press.
 */
export async function keepLocationAngle(
  locationId: string,
  body: unknown,
  overrides: Partial<LocationAngleDependencies> = {},
): Promise<{ readonly location: Location; readonly view: LocationAngleView; readonly outcome: "kept" | "already-kept"; readonly coverageId: string }> {
  const deps = { ...DEFAULTS, ...overrides };
  const keep = parseLocationAngleKeep(body);
  const location = await deps.getLocation(locationId);
  if (!location) throw new LocationAngleError("Location not found.", 404);
  if (keptRunIds(location).has(keep.runId)) {
    const draw = (location.angleDraws ?? []).find((entry) => entry.runId === keep.runId);
    if (draw) {
      /* Kept, and un-picked since: Keep is a pick again, so the waiting un-pick does not take it out. */
      const recorded = draw.picked === false
        ? (await deps.recordPick(location.id, { runId: draw.runId, picked: true, sha256: keep.sha256, at: deps.now().toISOString() })).location
        : null;
      return { location: recorded ?? location, view: draw.view, outcome: "already-kept", coverageId: draw.runId };
    }
  }
  const { draw, run, parent } = await finishedDrawing(location, keep.runId, keep.sha256, deps);
  const at = deps.now().toISOString();
  const entry = await copyKeptView(location, draw, run, deps, at);
  const result = await deps.applyCoverage(location.id, {
    add: [entry],
    remove: [],
    expected: { image: location.image, description: location.description, worldLook: parent?.worldLook ?? null },
    explicit: { at, sha256: keep.sha256 },
  });
  if (result.outcome === "missing") throw new LocationAngleError("Location not found.", 404);
  const outcome = result.added[entry.id];
  if (outcome === "not-drawn") throw new LocationAngleError("That drawing is not one of this location's angles.", 404);
  if (outcome === "diverged") throw new LocationAngleError("This place changed while the angle was being kept; nothing was kept. Reload it.", 409);
  /* The kept view stands; another pick that cannot be copied now waits for the next sweep. */
  await applyPicksNow(location.id, deps).catch(() => undefined);
  const after = (await deps.getLocation(location.id)) ?? result.location!;
  return { location: after, view: draw.view, outcome: outcome === "added" ? "kept" : "already-kept", coverageId: entry.id };
}

const PICK_KEYS = "picked,runId,sha256";

/** The closed pick request: the drawing, the digest of the picture shown, and whether it is picked. */
export function parseLocationAnglePick(value: unknown): { readonly runId: string; readonly sha256: string; readonly picked: boolean } {
  const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body || Object.keys(body).sort().join(",") !== PICK_KEYS || typeof body.runId !== "string" || !body.runId || body.runId.length > 128
    || typeof body.sha256 !== "string" || !SHA256.test(body.sha256) || typeof body.picked !== "boolean") {
    throw new LocationAngleError("Send exactly { runId, sha256, picked }: the drawing, the digest of the picture shown, and true or false.", 400);
  }
  return { runId: body.runId, sha256: body.sha256, picked: body.picked };
}

export interface LocationAnglePickResult {
  readonly outcome: "picked" | "unpicked" | "unchanged";
  readonly runId: string;
  readonly picked: boolean;
  /** The drawing is one of the location's kept views now. */
  readonly inCoverage: boolean;
  /** The pick is recorded and waits for the GPU to be free before coverage follows it. */
  readonly waitingForGpu: boolean;
  readonly reading: LocationAngleReading;
}

/**
 * THE ARTIST'S PICK, NEVER BLOCKED BY THE GPU. Recorded on the drawing at once — the same checks as Keep (this
 * location's drawing, finished, the picture shown, made from what the location is now), none of which waits for the
 * GPU — and then applied to coverage in the same call when the GPU is free, or by the next read or pick that finds it
 * free. An un-pick takes the drawing out of coverage the same way; a slot view kept before a location held many is
 * never rewritten, so it cannot be un-picked.
 */
export async function pickLocationAngle(
  locationId: string,
  body: unknown,
  overrides: Partial<LocationAngleDependencies> = {},
): Promise<LocationAnglePickResult> {
  const deps = { ...DEFAULTS, ...overrides };
  const pick = parseLocationAnglePick(body);
  const location = await deps.getLocation(locationId);
  if (!location) throw new LocationAngleError("Location not found.", 404);
  const draw = (location.angleDraws ?? []).find((entry) => entry.runId === pick.runId);
  if (!draw) throw new LocationAngleError("That drawing is not one of this location's angles.", 404);
  const inCoverage = (location.coverage ?? []).find((entry) => entry.id === pick.runId) ?? null;
  const legacy = Object.values(location.viewProvenance ?? {}).some((entry) => entry?.runId === pick.runId);
  if (pick.picked) {
    /* Picking an old slot view again cancels its waiting un-pick; while it is simply kept, there is nothing to add. */
    if (legacy && !inCoverage && draw.picked !== false) throw new LocationAngleError("This drawing is already kept: it is the view kept before a location held many.", 409);
    if (legacy && !inCoverage) { /* its kept copy stands; recording the pick is all */ }
    else if (!inCoverage) await finishedDrawing(location, pick.runId, pick.sha256, deps);
    else if (inCoverage.artifactSha256 !== pick.sha256) throw new LocationAngleError("The picture you picked is not that drawing's output. Reload the views.", 409);
  } else {
    /* A slot view kept before a place held many can be taken out of the film like any other (owner's film, 2026-11-18:
       a side view with a garbled sign was kept that way and could not be un-ticked). */
    const slotMade = Object.values(location.viewProvenance ?? {}).find((entry) => entry?.runId === pick.runId);
    const shown = [draw.pickedSha256, inCoverage?.artifactSha256, slotMade?.artifactSha256, deps.labRun(draw.runId)?.output?.sha256];
    if (!shown.includes(pick.sha256)) throw new LocationAngleError("The picture you un-picked is not that drawing's. Reload the views.", 409);
  }
  const recorded = await deps.recordPick(location.id, { runId: pick.runId, picked: pick.picked, sha256: pick.sha256, at: deps.now().toISOString() });
  if (recorded.outcome === "missing") throw new LocationAngleError("Location not found.", 404);
  if (recorded.outcome === "not-drawn") throw new LocationAngleError("That drawing is not one of this location's angles.", 404);
  const sweep = await applyLocationAnglePicks(location.id, deps);
  const reading = await readLocationAngles(location.id, deps, sweep);
  if (!reading) throw new LocationAngleError("Location not found.", 404);
  const row = reading.drawings.find((entry) => entry.runId === pick.runId);
  const covered = !!row?.inCoverage;
  return {
    outcome: recorded.outcome,
    runId: pick.runId,
    picked: pick.picked,
    inCoverage: covered,
    waitingForGpu: sweep.outcome === "waiting" && covered !== pick.picked,
    reading,
  };
}

/** The closed promote request: the drawing, the digest of the picture shown, and the new place's name. */
export function parseLocationAnglePromote(value: unknown): { readonly runId: string; readonly sha256: string; readonly name: string } {
  const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body || Object.keys(body).sort().join(",") !== "name,runId,sha256" || typeof body.runId !== "string" || !body.runId || body.runId.length > 128
    || typeof body.sha256 !== "string" || !SHA256.test(body.sha256) || typeof body.name !== "string") {
    throw new LocationAngleError("Send exactly { runId, sha256, name }: the drawing, the digest of the picture shown, and the new place's name.", 400);
  }
  if (!body.name.trim()) throw new LocationAngleError("Name the new place.", 400);
  return { runId: body.runId, sha256: body.sha256, name: body.name.trim() };
}

/**
 * MAKE A VIEW ITS OWN PLACE. A NEW library location whose picture is one finished drawing of this one: created by the
 * library's own creation owner in the same world (its `parentId` is this location's, so a place's view is a place of
 * the same world and a stand-alone location's view stands alone), its words the thing the view looks toward and then
 * this location's words (`promotedLocationDescription`), its picture the drawing's exact bytes copied under its own
 * folder and hashed again, with where they came from (`promotedFrom`). The drawing is held to Keep's checks, including
 * that it was made from what this location is now, so the new place's words describe the picture they sit beside.
 * This location is only read. It writes no record a render binds (the location is new), so it does not wait for the GPU.
 */
export async function promoteLocationAngle(
  locationId: string,
  body: unknown,
  overrides: Partial<LocationAngleDependencies> = {},
): Promise<{ readonly location: Location; readonly from: { readonly locationId: string; readonly runId: string } }> {
  const deps = { ...DEFAULTS, ...overrides };
  const promote = parseLocationAnglePromote(body);
  const source = await deps.getLocation(locationId);
  if (!source) throw new LocationAngleError("Location not found.", 404);
  const { draw, run } = await finishedDrawing(source, promote.runId, promote.sha256, deps);
  const output = run.output!;
  const identity = await deps.identify(output.ref).catch(() => null);
  if (!identity || identity.sha256 !== output.sha256 || identity.byteLength !== output.byteLength) {
    throw new LocationAngleError("That drawing's picture changed on disk since its Run recorded it, so no place was made.", 409);
  }
  const exact = await deps.readExact(output.ref, identity).catch(() => null);
  if (!exact) throw new LocationAngleError("That drawing's picture changed while it was read, so no place was made.", 409);
  const description = promotedLocationDescription(source.description, draw.toward, LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH);
  let created: Location;
  try {
    created = await deps.createLocation({ name: promote.name, description, parentId: source.parentId ?? null });
  } catch (error) {
    if (error instanceof LocationInputError) throw new LocationAngleError(error.message, 400);
    if (error instanceof LocationPlaceError) throw new LocationAngleError(error.message, error.status);
    throw error;
  }
  try {
    const extension = path.extname(output.ref.filename).toLowerCase() || ".png";
    const ref = await deps.saveOutput(`location-library/${created.id}`, `promoted-${draw.runId}${extension}`, exact.bytes);
    const copied = await deps.identify(ref).catch(() => null);
    if (!copied || copied.sha256 !== output.sha256 || copied.byteLength !== output.byteLength) {
      throw new LocationAngleError("The new place's copy does not match the drawing's bytes; no place was made.", 500);
    }
    const { createdAt, picked: _picked, pickedAt: _pickedAt, pickedSha256: _pickedSha, ...made } = draw;
    const promotedFrom: LocationPromotionProvenance = {
      schema: "location-view-promote-v1",
      ...made,
      locationId: source.id,
      locationName: source.name,
      artifactSha256: output.sha256,
      byteLength: output.byteLength,
      drawnAt: createdAt,
      promotedAt: deps.now().toISOString(),
    };
    const adopted = await deps.adoptPromoted(created.id, { image: ref, promotedFrom });
    if (!adopted) throw new LocationAngleError("The new place changed before it was given its picture; no place was made.", 409);
    return { location: adopted, from: { locationId: source.id, runId: draw.runId } };
  } catch (error) {
    await deps.removeLocation(created.id);
    throw error;
  }
}

/** How a location's own picture was made, for its viewer: the Lab take it was chosen from, else the Run that drew it, else its look's. */
async function wideMade(location: Location): Promise<{ readonly labRun: string | null; readonly receipt: string | null } | null> {
  if (!location.image) return null;
  if (location.pictureDrawRunId) return { labRun: location.pictureDrawRunId, receipt: `/runs/${encodeURIComponent(location.pictureDrawRunId)}` };
  if (location.imageRunId) return { labRun: null, receipt: `/runs/${encodeURIComponent(location.imageRunId)}` };
  if (!location.filmPlace) return null;
  try {
    const project = await (await import("@/lib/projects/store")).getProjectReadOnly(location.filmPlace.projectId);
    const concept = project?.storyboardBoard?.concepts?.find((entry) => entry.id === location.filmPlace!.conceptId);
    const runId = concept?.art?.runId ?? concept?.lastRunId ?? null;
    return runId ? { labRun: null, receipt: `/runs/${encodeURIComponent(runId)}` } : null;
  } catch { return null; }
}
