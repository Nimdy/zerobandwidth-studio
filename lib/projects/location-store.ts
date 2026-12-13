import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveStoreDataDir } from "./store-data-dir";
import { randomUUID } from "node:crypto";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  parseLocationCreateInput,
  parseLocationPatchInput,
} from "./location-input";
import type {
  ComfyRef,
  Location,
  LocationAngleDraw,
  LocationAngleView,
  LocationCoverageView,
  LocationEstablishingSourceSnapshot,
  LocationLook,
  LocationPictureDraw,
  LocationPromotionProvenance,
  LocationView,
  LocationViewProvenance,
  LocationViews,
} from "./types";

/**
 * Global location library — reusable settings (Night Hotel Room, Coastal Road…)
 * generated once and referenced across projects. Own store + lock, mirroring
 * the character library.
 */
const DATA_DIR = resolveStoreDataDir();
const FILE = path.join(DATA_DIR, "locations.json");

interface Db {
  locations: Location[];
}

let writeChain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.then(() => undefined, () => undefined);
  return run;
}

async function readDb(): Promise<Db> {
  try {
    const parsed = JSON.parse(await fs.readFile(FILE, "utf8")) as Db;
    if (!parsed || !Array.isArray(parsed.locations)) return { locations: [] };
    return { locations: parsed.locations.map(normalizeLocation) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { locations: [] };
    throw error;
  }
}

async function writeDb(db: Db, assertLive?: () => void): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  assertLive?.();
  const tmp = path.join(DATA_DIR, `.locations.${randomUUID()}.tmp`);
  let committed = false;
  try {
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
    assertLive?.();
    const rename = fs.rename(tmp, FILE);
    await rename;
    committed = true;
  } finally {
    if (!committed) await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

const now = () => new Date().toISOString();

function normalizeLocation(location: Location): Location {
  return {
    ...location,
    image: location.image ?? null,
    promptId: typeof location.promptId === "string" ? location.promptId : null,
    lastRenderRunId:
      typeof location.lastRenderRunId === "string" ? location.lastRenderRunId : null,
    imageRunId: typeof location.imageRunId === "string" ? location.imageRunId : null,
    renderError: typeof location.renderError === "string" ? location.renderError : null,
  };
}

/** Freeze exactly the user-owned facts that define one establishing render. */
export function locationEstablishingSourceSnapshot(
  location: Pick<Location, "id" | "name" | "description" | "config">,
): LocationEstablishingSourceSnapshot {
  const config = location.config
    ? Object.freeze(structuredClone(location.config))
    : null;
  return Object.freeze({
    id: location.id,
    name: location.name,
    description: location.description,
    config,
  });
}

/** Content identity for the exact establishing source, independent of key order. */
export function locationEstablishingSourceSha256(
  snapshot: LocationEstablishingSourceSnapshot,
): string {
  return stableJsonSha256(snapshot);
}

export interface LocationEstablishingClaimResult {
  readonly outcome: "claimed" | "already-owned" | "busy" | "diverged" | "missing";
  readonly location: Location | null;
}

export interface LocationEstablishingAdoptionResult {
  readonly outcome: "adopted" | "already-adopted" | "stale" | "diverged" | "missing";
  readonly location: Location | null;
}

export interface LocationEstablishingFailureResult {
  readonly outcome: "failed" | "already-failed" | "stale" | "missing";
  readonly location: Location | null;
}

/*
 * Reads parse the file once per version of it (take 4, 2026-11-20: the Director's polled read re-read and re-parsed
 * locations.json for every lookup). Keyed by the file's identity: every write renames a new file into place. Writers
 * still read fresh under the lock, and a reader gets a clone.
 */
let readCache: { readonly key: string; readonly db: Db } | null = null;
async function readDbForRead(): Promise<Db> {
  const stat = await fs.stat(FILE, { bigint: true }).catch(() => null);
  if (!stat) return readDb();
  const key = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`;
  if (readCache?.key === key) return readCache.db;
  const db = await readDb();
  readCache = { key, db };
  return db;
}

/** The library file's identity as it stands now, or null when there is none: the same key the read cache above uses. */
export async function locationLibraryMarker(): Promise<string | null> {
  const stat = await fs.stat(FILE, { bigint: true }).catch(() => null);
  return stat ? `${FILE}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}` : null;
}

export async function listLocations(): Promise<Location[]> {
  const db = await readDbForRead();
  return structuredClone(db.locations).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getLocation(id: string): Promise<Location | null> {
  const db = await readDbForRead();
  const location = db.locations.find((l) => l.id === id);
  return location ? structuredClone(location) : null;
}

/**
 * A place refused inside a world (2026-09-29): the world is missing, or is
 * itself a place. One level only, so the library is worlds and their places.
 */
export class LocationPlaceError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "LocationPlaceError";
    this.status = status;
  }
}

export async function createLocation(input: {
  name: string;
  description: string;
  config?: Location["config"];
  parentId?: string | null;
}): Promise<Location> {
  const source = parseLocationCreateInput(input);
  return withLock(async () => {
    const db = await readDb();
    if (source.parentId) {
      const parent = db.locations.find((candidate) => candidate.id === source.parentId);
      if (!parent) throw new LocationPlaceError("The world this place belongs to no longer exists.", 404);
      if (parent.parentId) {
        throw new LocationPlaceError(`“${parent.name}” is itself a place in a world; add the new place to that world instead.`, 400);
      }
    }
    const ts = now();
    const location: Location = {
      id: randomUUID(),
      name: source.name || "Untitled location",
      description: source.description,
      config: source.config,
      /* Written only for a place, so a world's record is byte-identical to before. */
      ...(source.parentId ? { parentId: source.parentId } : {}),
      image: null,
      promptId: null,
      lastRenderRunId: null,
      imageRunId: null,
      renderError: null,
      createdAt: ts,
      updatedAt: ts,
    };
    db.locations.push(location);
    await writeDb(db);
    return location;
  });
}

export async function updateLocation(
  id: string,
  patch: Partial<
    Pick<
      Location,
      | "name"
      | "description"
      | "image"
      | "promptId"
      | "lastRenderRunId"
      | "imageRunId"
      | "renderError"
      | "config"
      | "views"
      | "pending"
      | "looks"
      | "worldLook"
    >
  >,
): Promise<Location | null> {
  const sourcePatch: Record<string, unknown> = {};
  for (const key of ["name", "description", "config", "worldLook"] as const) {
    if (Object.hasOwn(patch, key)) sourcePatch[key] = patch[key];
  }
  const admittedSourcePatch = parseLocationPatchInput(sourcePatch);
  const { worldLook, ...admittedPatch } = { ...patch, ...admittedSourcePatch };
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((l) => l.id === id);
    if (!location) return null;
    /* A look belongs to a world; a place carries its world's (2026-09-29). */
    if (worldLook !== undefined && location.parentId) {
      throw new LocationPlaceError(
        `“${location.name}” is a place in a world; set the look on its world, and every place inside carries it.`,
        400,
      );
    }
    Object.assign(location, admittedPatch);
    if (worldLook !== undefined) {
      if (worldLook === null) delete location.worldLook;
      else location.worldLook = worldLook;
    }
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

/** Atomically bind one durable Run while preserving the last good image. */
export async function claimLocationEstablishingRender(
  id: string,
  runId: string,
  expectedSourceSha256: string,
): Promise<LocationEstablishingClaimResult> {
  assertRunId(runId);
  assertSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location };
    if (location.promptId !== null && location.promptId !== runId) {
      return { outcome: "busy", location };
    }
    const observedSourceSha256 = locationEstablishingSourceSha256(
      locationEstablishingSourceSnapshot(location),
    );
    if (observedSourceSha256 !== expectedSourceSha256) {
      return { outcome: "diverged", location };
    }
    if (location.promptId === runId) {
      return { outcome: "already-owned", location };
    }

    location.promptId = runId;
    location.lastRenderRunId = runId;
    location.renderError = null;
    location.updatedAt = now();
    await writeDb(db);
    return { outcome: "claimed", location };
  });
}

/** Adopt verified bytes only while the exact Run and frozen source still agree. */
export async function adoptLocationEstablishingRender(
  id: string,
  runId: string,
  expectedSourceSha256: string,
  image: ComfyRef,
  assertLive?: () => void,
): Promise<LocationEstablishingAdoptionResult> {
  assertRunId(runId);
  assertSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location };
    const observedSourceSha256 = locationEstablishingSourceSha256(
      locationEstablishingSourceSnapshot(location),
    );
    if (observedSourceSha256 !== expectedSourceSha256) {
      return { outcome: "diverged", location };
    }
    if (
      location.promptId === null
      && location.imageRunId === runId
      && sameComfyRef(location.image, image)
    ) {
      return { outcome: "already-adopted", location };
    }
    if (location.promptId !== runId) {
      return { outcome: "stale", location };
    }

    location.image = image;
    location.imageRunId = runId;
    location.promptId = null;
    location.renderError = null;
    location.updatedAt = now();
    await writeDb(db, assertLive);
    return { outcome: "adopted", location };
  });
}

export type LocationChooseRenderOutcome = "used" | "already-current" | "missing" | "busy" | "diverged";

/**
 * Make an EARLIER settled render this location's image again (2026-09-29). The
 * caller has already proved the Run is this location's, succeeded, and that
 * its output bytes still match the digest the worker recorded. Here, under the
 * lock: nothing may be rendering, and the render must have been made from the
 * record's CURRENT words (source hash), exactly the check the worker's own
 * adoption makes, so an image never sits beside words it was not drawn from.
 */
export async function chooseLocationRender(
  id: string,
  runId: string,
  expectedSourceSha256: string,
  image: ComfyRef,
): Promise<{ outcome: LocationChooseRenderOutcome; location: Location | null }> {
  assertRunId(runId);
  assertSourceSha256(expectedSourceSha256);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location };
    if (location.promptId !== null) return { outcome: "busy", location };
    if (locationEstablishingSourceSha256(locationEstablishingSourceSnapshot(location)) !== expectedSourceSha256) {
      return { outcome: "diverged", location };
    }
    if (location.imageRunId === runId && sameComfyRef(location.image, image)) {
      return { outcome: "already-current", location };
    }
    location.image = image;
    location.imageRunId = runId;
    location.renderError = null;
    location.updatedAt = now();
    await writeDb(db);
    return { outcome: "used", location };
  });
}

/** Fail only the matching owner and leave the last good image untouched. */
export async function failLocationEstablishingRender(
  id: string,
  runId: string,
  error: string,
  assertLive?: () => void,
): Promise<LocationEstablishingFailureResult> {
  assertRunId(runId);
  return withLock(async () => {
    const db = await readDb();
    assertLive?.();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location };
    if (
      location.promptId === null
      && location.lastRenderRunId === runId
      && location.renderError !== null
    ) {
      return { outcome: "already-failed", location };
    }
    if (location.promptId !== runId) {
      return { outcome: "stale", location };
    }

    location.promptId = null;
    location.renderError = error;
    location.updatedAt = now();
    await writeDb(db, assertLive);
    return { outcome: "failed", location };
  });
}

// ── Looks (lighting/time-of-day variants) ─────────────────────────────────────

/**
 * Finalize a look's in-flight render — no-op unless `promptId` is still the look's
 * current one, so a stale poll can't clobber a re-queued render. Mirrors settleItemRender.
 */
export async function settleLookRender(
  id: string,
  lookId: string,
  promptId: string,
  image: ComfyRef | null,
): Promise<Location | null> {
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((l) => l.id === id);
    if (!location) return null;
    const look = location.looks?.find((l) => l.id === lookId);
    if (!look || look.promptId !== promptId) return location;
    look.promptId = null;
    if (image) look.image = image;
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

/**
 * Finalize the location's own (single-image) render — no-op unless `promptId` still
 * matches, so a stale poll can't overwrite a re-queued render's tracking or image.
 */
export async function settleLocationRender(
  id: string,
  promptId: string,
  image: ComfyRef | null,
): Promise<Location | null> {
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((l) => l.id === id);
    if (!location || location.promptId !== promptId) return location ?? null;
    location.promptId = null;
    location.lastRenderRunId = null;
    location.renderError = null;
    if (image) {
      location.image = image;
      location.imageRunId = null;
    }
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

/**
 * Finalize a multi-view render poll — applies the resolved views/pending ONLY if the
 * pending set is unchanged since the caller snapshotted it (guards the stale-poll
 * clobber that would orphan a concurrent re-queue). Mirrors character settleViewRenders.
 */
export async function settleViewRenders(
  id: string,
  polledPromptIds: string[],
  result: {
    views: LocationViews;
    stillPending: { view: LocationView; promptId: string }[];
    done: boolean;
    image: ComfyRef | null;
  },
): Promise<Location | null> {
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((l) => l.id === id);
    if (!location) return null;
    const currentIds = (location.pending ?? []).map((p) => p.promptId);
    const polled = new Set(polledPromptIds);
    const unchanged = currentIds.length === polled.size && currentIds.every((x) => polled.has(x));
    if (!unchanged) return location; // stale poll — a newer render owns `pending` now
    location.views = result.views;
    location.pending = result.stillPending;
    if (result.done && result.image) location.image = result.image;
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

// ── Angles (2026-11-17): drawn as candidates, kept only on the artist's press ─

/* The newest draws a location remembers; an older one no kept view came from is let go (its Run stays in the Lab). */
const LOCATION_ANGLE_DRAWS_REMEMBERED = 60;

/**
 * Record one admitted angle draw on its location: a CANDIDATE, never a view.
 * Null when the location no longer exists.
 */
export async function recordLocationAngleDraw(id: string, draw: LocationAngleDraw): Promise<Location | null> {
  assertRunId(draw.runId);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id);
    if (!location) return null;
    const draws = [...(location.angleDraws ?? []).filter((entry) => entry.runId !== draw.runId), draw];
    /* A drawing a kept view came from, or one the artist picked, is never let go. */
    const kept = new Set([
      ...Object.values(location.viewProvenance ?? {}).map((entry) => entry?.runId),
      ...(location.coverage ?? []).map((entry) => entry.id),
      ...draws.filter((entry) => entry.picked === true).map((entry) => entry.runId),
    ]);
    while (draws.length > LOCATION_ANGLE_DRAWS_REMEMBERED) {
      const oldest = draws.findIndex((entry) => !kept.has(entry.runId));
      if (oldest < 0) break;
      draws.splice(oldest, 1);
    }
    location.angleDraws = draws;
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

export type LocationAngleKeepOutcome = "kept" | "already-kept" | "missing" | "not-drawn" | "diverged";

/**
 * Keep one drawn angle as the location's view in its slot, with what it was
 * made from. The caller has proved the Run succeeded, its output bytes are the
 * ones the artist was shown, and copied them under the location's own folder.
 * Here, under the lock: the draw is this location's, and what it was drawn
 * from is still the location's (its picture for an edit; its words and its
 * world's look for a drawing), so a kept angle never sits beside a picture or
 * words it was not made from. A view stored before angles existed is replaced
 * only by this press.
 *
 * THE SLOT WRITER OF 2026-11-17, KEPT FOR ITS RECORDS. Since 2026-11-18 the
 * angles route keeps a drawing by appending it to `coverage`
 * (`applyLocationCoverage`) and no route writes a slot view any more; the
 * slot views this wrote stay readable exactly as stored.
 */
export async function keepLocationAngleView(
  id: string,
  input: {
    readonly view: LocationAngleView;
    readonly ref: ComfyRef;
    readonly provenance: LocationViewProvenance;
    readonly expected: { readonly image: ComfyRef | null; readonly description: string; readonly worldLook: string | null };
  },
): Promise<{ outcome: LocationAngleKeepOutcome; location: Location | null }> {
  assertRunId(input.provenance.runId);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location };
    const draw = (location.angleDraws ?? []).find((entry) => entry.runId === input.provenance.runId);
    if (!draw || draw.view !== input.view) return { outcome: "not-drawn", location };
    const parent = location.parentId ? db.locations.find((candidate) => candidate.id === location.parentId) ?? null : null;
    const current = draw.method === "edit"
      ? (location.image === null ? input.expected.image === null : input.expected.image !== null && sameComfyRef(location.image, input.expected.image))
      : location.description === input.expected.description && (parent?.worldLook ?? null) === input.expected.worldLook;
    if (!current) return { outcome: "diverged", location };
    const kept = location.views?.[input.view] ?? null;
    if (kept && sameComfyRef(kept, input.ref) && location.viewProvenance?.[input.view]?.runId === input.provenance.runId) {
      return { outcome: "already-kept", location };
    }
    location.views = { ...(location.views ?? {}), [input.view]: input.ref };
    location.viewProvenance = { ...(location.viewProvenance ?? {}), [input.view]: input.provenance };
    location.updatedAt = now();
    await writeDb(db);
    return { outcome: "kept", location };
  });
}

// ── Coverage (2026-11-18): many kept views; a pick is recorded now and applied when the GPU is free ──

export type LocationAnglePickOutcome = "picked" | "unpicked" | "unchanged" | "missing" | "not-drawn";

/**
 * Record the artist's pick (or un-pick) of one drawing, on the drawing's own
 * record and nowhere else. No render reads `picked`, so this is written while
 * anything renders; copying the picture into `coverage` is a separate write
 * (`applyLocationCoverage`) that waits for the GPU to be free.
 */
export async function recordLocationAnglePick(
  id: string,
  input: { readonly runId: string; readonly picked: boolean; readonly sha256: string; readonly at: string },
): Promise<{ outcome: LocationAnglePickOutcome; location: Location | null }> {
  assertRunId(input.runId);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location };
    const draws = location.angleDraws ?? [];
    const index = draws.findIndex((entry) => entry.runId === input.runId);
    if (index < 0) return { outcome: "not-drawn", location };
    const draw = draws[index];
    /* An un-pick is recorded as the artist's press even on a drawing never picked here: a view kept before a place held
       many has no pick, and taking it out of the film is exactly this press (owner's film, 2026-11-18). */
    if (input.picked ? draw.picked === true && draw.pickedSha256 === input.sha256 : draw.picked === false) {
      return { outcome: "unchanged", location };
    }
    const { pickedSha256: _previous, ...rest } = draw;
    const next: LocationAngleDraw = input.picked
      ? { ...rest, picked: true, pickedAt: input.at, pickedSha256: input.sha256 }
      : { ...rest, picked: false, pickedAt: input.at };
    location.angleDraws = draws.map((entry, at) => (at === index ? next : entry));
    location.updatedAt = now();
    await writeDb(db);
    return { outcome: input.picked ? "picked" : "unpicked", location };
  });
}

export type LocationCoverageEntryOutcome = "added" | "already-kept" | "not-drawn" | "not-picked" | "diverged";

/**
 * Change a location's kept views: append these entries, remove those ids. The
 * caller holds the library's source-mutation fence (no GPU job is active), has
 * proved each added picture is its drawing's recorded output, and copied its
 * exact bytes under the location's folder. Here, under the lock, for each one:
 * the drawing is this location's; it is still picked (an un-pick pressed since
 * wins), unless `explicit` (the artist's Keep, which picks it in the same
 * write); and what it was drawn from is still the location's, exactly as a
 * slot view was kept (`keepLocationAngleView`). A removal happens only while
 * the drawing stays un-picked. Slot views (`views`) are never touched.
 */
export async function applyLocationCoverage(
  id: string,
  input: {
    readonly add: readonly LocationCoverageView[];
    readonly remove: readonly string[];
    /** Slot views kept before a place held many, whose drawing the artist has since un-picked: taken out of the slot. */
    readonly removeSlots?: readonly { readonly view: LocationAngleView; readonly runId: string }[];
    readonly expected: { readonly image: ComfyRef | null; readonly description: string; readonly worldLook: string | null };
    readonly explicit?: { readonly at: string; readonly sha256: string };
  },
): Promise<{
  outcome: "applied" | "unchanged" | "missing";
  location: Location | null;
  added: Readonly<Record<string, LocationCoverageEntryOutcome>>;
  removed: readonly string[];
}> {
  for (const entry of input.add) assertRunId(entry.id);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location) return { outcome: "missing", location, added: {}, removed: [] };
    const parent = location.parentId ? db.locations.find((candidate) => candidate.id === location.parentId) ?? null : null;
    let draws = location.angleDraws ?? [];
    let coverage = [...(location.coverage ?? [])];
    const added: Record<string, LocationCoverageEntryOutcome> = {};
    let changed = false;
    for (const entry of input.add) {
      const index = draws.findIndex((draw) => draw.runId === entry.id);
      const draw = index < 0 ? null : draws[index];
      if (!draw || draw.view !== entry.provenance.view || draw.kind !== entry.kind) { added[entry.id] = "not-drawn"; continue; }
      if (!input.explicit && draw.picked !== true) { added[entry.id] = "not-picked"; continue; }
      if (coverage.some((kept) => kept.id === entry.id)) { added[entry.id] = "already-kept"; continue; }
      const current = draw.method === "edit"
        ? (location.image === null ? input.expected.image === null : input.expected.image !== null && sameComfyRef(location.image, input.expected.image))
        : location.description === input.expected.description && (parent?.worldLook ?? null) === input.expected.worldLook;
      if (!current) { added[entry.id] = "diverged"; continue; }
      coverage.push(entry);
      if (input.explicit && draw.picked !== true) {
        const { pickedSha256: _previous, ...rest } = draw;
        draws = draws.map((each, at) => (at === index ? { ...rest, picked: true, pickedAt: input.explicit!.at, pickedSha256: input.explicit!.sha256 } : each));
      }
      added[entry.id] = "added";
      changed = true;
    }
    const removed: string[] = [];
    for (const runId of input.remove) {
      const draw = draws.find((entry) => entry.runId === runId);
      if (!draw || draw.picked === true || !coverage.some((kept) => kept.id === runId)) continue;
      coverage = coverage.filter((kept) => kept.id !== runId);
      removed.push(runId);
      changed = true;
    }
    /* A slot view leaves only while its drawing stays un-picked and the slot still holds that drawing. Projects that froze
       it keep their own copy (a frozen descriptor is never replaced), so nothing already accepted changes. */
    for (const slot of input.removeSlots ?? []) {
      const draw = draws.find((entry) => entry.runId === slot.runId);
      if (!draw || draw.picked !== false || location.viewProvenance?.[slot.view]?.runId !== slot.runId) continue;
      const { [slot.view]: _view, ...views } = location.views ?? {};
      const { [slot.view]: _made, ...made } = location.viewProvenance ?? {};
      location.views = views;
      location.viewProvenance = made;
      removed.push(slot.runId);
      changed = true;
    }
    if (!changed) return { outcome: "unchanged", location, added, removed };
    location.angleDraws = draws;
    location.coverage = coverage;
    location.updatedAt = now();
    await writeDb(db);
    return { outcome: "applied", location, added, removed };
  });
}

/**
 * Give a location made from another location's drawing its picture: the copied
 * bytes and where they came from. Only a location that has never held a
 * picture, is not rendering and was not promoted before takes one, so a
 * promotion never replaces anything. Null when the location is gone or already
 * holds a picture.
 */
export async function adoptPromotedLocationPicture(
  id: string,
  input: { readonly image: ComfyRef; readonly promotedFrom: LocationPromotionProvenance },
): Promise<Location | null> {
  assertRunId(input.promotedFrom.runId);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location || location.image !== null || location.promptId !== null || location.promotedFrom) return null;
    location.image = input.image;
    location.imageRunId = null;
    location.renderError = null;
    location.promotedFrom = input.promotedFrom;
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

/**
 * A FILM PLACE'S PICTURE FROM ITS LOOK (2026-12-04): the picture the artist chose the look by becomes the location's own, with
 * the look's words for it. A record being drawn is left alone (null). `siblings` are the film's other places: none of them is
 * a world this one lives in.
 */
export async function adoptFilmPlacePicture(id: string, input: { readonly image: ComfyRef; readonly description: string; readonly filmPlace: NonNullable<Location["filmPlace"]>; readonly siblings: readonly string[] }): Promise<Location | null> {
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location || location.promptId !== null) return null;
    Object.assign(location, { image: input.image, description: input.description, lastRenderRunId: null, imageRunId: null, renderError: null, filmPlace: input.filmPlace, updatedAt: now() });
    if (location.parentId && input.siblings.includes(location.parentId)) delete location.parentId;
    await writeDb(db);
    return location;
  });
}

/**
 * Delete one Location. A world that still holds places is refused, under the
 * same lock that creates places, so a place cannot be orphaned by a delete
 * racing its creation. Its places go first, each by its own delete.
 */
export async function deleteLocation(id: string): Promise<boolean> {
  return withLock(async () => {
    const db = await readDb();
    const places = db.locations.filter((candidate) => candidate.parentId === id);
    if (places.length > 0) {
      throw new LocationPlaceError(
        `This world still holds ${places.length === 1 ? "a place" : `${places.length} places`} (${places.slice(0, 3).map((place) => `“${place.name}”`).join(", ")}${places.length > 3 ? ", …" : ""}). Delete ${places.length === 1 ? "it" : "them"} first.`,
        409,
      );
    }
    const before = db.locations.length;
    db.locations = db.locations.filter((l) => l.id !== id);
    if (db.locations.length === before) return false;
    await writeDb(db);
    return true;
  });
}

function assertRunId(runId: string): void {
  if (typeof runId !== "string" || runId.trim().length === 0) {
    throw new Error("Location render Run id must be a non-empty string.");
  }
}

function assertSourceSha256(sourceSha256: string): void {
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) {
    throw new Error("Location render source SHA-256 must be 64 lowercase hexadecimal characters.");
  }
}

function sameComfyRef(left: ComfyRef | null, right: ComfyRef): boolean {
  return (
    left !== null
    && left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type
  );
}

const LOCATION_PICTURE_DRAWS_REMEMBERED = 24;
/** Remembers one new main picture drawn for a location; the oldest are let go, never the one it uses. */
export async function recordLocationPictureDraw(id: string, draw: LocationPictureDraw): Promise<Location | null> {
  assertRunId(draw.runId);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id);
    if (!location) return null;
    const draws = [...(location.pictureDraws ?? []).filter((entry) => entry.runId !== draw.runId), draw];
    while (draws.length > LOCATION_PICTURE_DRAWS_REMEMBERED) {
      const oldest = draws.findIndex((entry) => entry.runId !== location.pictureDrawRunId);
      if (oldest < 0) break;
      draws.splice(oldest, 1);
    }
    location.pictureDraws = draws;
    location.updatedAt = now();
    await writeDb(db);
    return location;
  });
}

/** Makes one of its drawn pictures the location's own, already copied under its folder. Null while it is being drawn. */
export async function useLocationPictureDraw(id: string, input: { readonly image: ComfyRef; readonly runId: string }): Promise<Location | null> {
  assertRunId(input.runId);
  return withLock(async () => {
    const db = await readDb();
    const location = db.locations.find((candidate) => candidate.id === id) ?? null;
    if (!location || location.promptId !== null || !(location.pictureDraws ?? []).some((entry) => entry.runId === input.runId)) return null;
    Object.assign(location, { image: input.image, lastRenderRunId: null, imageRunId: null, renderError: null, pictureDrawRunId: input.runId, updatedAt: now() });
    await writeDb(db);
    return location;
  });
}
