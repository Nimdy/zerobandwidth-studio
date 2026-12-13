import { LOCATION_ANGLE } from "@/lib/projects/location-angles";
import type { LocationAngleDrawing, LocationAngleReading, LocationCoverageReadingEntry, LocationPictureNeed } from "@/lib/projects/types";

/**
 * EACH PLANNED PLACE'S VIEWS, PICKED IN REFERENCES (owner, 2026-11-17: "make sure locations are settled before hand ...
 * it needs to be completed in the references step"; 2026-11-18: "keep this one? what if I want them all... and maybe
 * more?"). The Director's accepted locations plan names, for each place, about how many views it needs from the film's
 * length (`recommended`, a suggestion, never a floor) and the views it suggests drawing. Each place is a library
 * location with a views studio (`/api/locations/[id]/angles`): any number of drawings, any number of them picked into
 * the film. This reads, from the accepted plan, the place versions and each location's reading, where every planned
 * place stands. It decides nothing and draws nothing.
 *
 * A place is done once it has at least ONE view in the film beyond its wide picture: kept and still made from what
 * the place is now, or picked and waiting for the GPU to be free before it is kept. When the plan names views for a
 * place, that view has to be this film's own (`locationViewsForFilm`): a place reused from the library is not done
 * merely because an earlier film kept views of it (owner, 2026-11-20).
 *
 * A PLACE WITH NO PICTURE DRAWS ITS PICTURE FIRST (owner's film, 2026-11-19: the views press was refused "stone-farmhouse
 * has no picture to edit yet", because a place this machine could draw a reverse of read as "draw" while every view the
 * Director suggested was an edit of its picture). `picture` while its own picture is still to draw, `picture-drawing`
 * while it is on its way; a suggested view is drawn only by the lane that can draw it now.
 */
export type FilmPlaceViewsState = "done" | "drawing" | "pick" | "draw" | "picture" | "picture-drawing" | "no-location" | "unavailable";
/** The states that hold the Board back: a picture or views to draw, on their way, or to pick. */
export const FILM_PLACE_VIEWS_OPEN: ReadonlySet<FilmPlaceViewsState> = new Set(["draw", "drawing", "pick", "picture", "picture-drawing"]);
export type FilmAngleKind = "side" | "closer" | "reverse";

/** One of the Director's suggested draws for a place, with how many drawings of exactly it exist. */
export interface FilmAngleSuggestion {
  readonly id: string;
  readonly kind: FilmAngleKind;
  readonly label: string;
  readonly toward: string;
  readonly from: "left" | "right" | null;
  /** The place's stated setting (`PlaceV1.setting`), which the view's words follow; absent when its design states none. */
  readonly setting?: "interior" | "exterior";
  /** For the artist, never rendered: the story moment that needs it. */
  readonly why: string;
  /** Drawings of exactly this kind, thing and wall at the place's location. */
  readonly drawn: number;
  /** This machine can draw it now: an edit needs the location's picture and the edit lane, a reverse the place lane. */
  readonly drawable: boolean;
}

/** The Director's count for one place: about how many shots happen there, and the views to have, counting the wide. */
export interface FilmPlaceViewsAdvice { readonly shots: number; readonly views: number; readonly why: string }

export interface FilmPlaceViewsRow {
  readonly placeKey: string;
  readonly placeName: string;
  readonly locationId: string | null;
  readonly recommended: FilmPlaceViewsAdvice | null;
  readonly suggestions: readonly FilmAngleSuggestion[];
  /** The place's stated setting (`PlaceV1.setting`), which its studio's own angles start from; absent when its design states none. */
  readonly setting?: "interior" | "exterior";
  /** The views beyond the wide the Director suggests: its count less the wide, else its suggested draws. */
  readonly suggested: number;
  /** Views in the film beyond the wide: kept and current, or picked and waiting for the GPU. */
  readonly inFilm: number;
  /** Of those, this film's own (`locationViewsForFilm`): what settles the place's step. Absent on a row from before. */
  readonly forFilm?: number;
  /** When this film first planned its views, when the plan names views for this place; its studio counts from it too. */
  readonly forFilmSince?: string | null;
  /** Drawings in the queue or on the GPU. */
  readonly drawing: number;
  /** Finished drawings that can be picked and are not in the film. */
  readonly toPick: number;
  /** Those drawings, as the artist's one press on all of them picks them. */
  readonly picks?: readonly { readonly kind: FilmAngleKind; readonly runId: string; readonly sha256: string }[];
  readonly state: FilmPlaceViewsState;
  /** For a place with no library location, an unread one, or one this machine cannot draw: why, in plain words. */
  readonly note: string | null;
  /** While its own picture is still to draw (`picture`, `picture-drawing`): what drawing it takes, from the reading. */
  readonly picture?: LocationPictureNeed | null;
  /** Read before the locations plan exists: only its picture is asked about yet (`filmPlaceViews`). */
  readonly early?: true;
}

interface ArtifactRow { readonly id: string; readonly kind: string; readonly key?: string | null; readonly status: string; readonly stale?: boolean; readonly version?: number; readonly createdAt?: string; readonly content?: unknown }
interface PlannedAngle { readonly id: string; readonly kind: FilmAngleKind; readonly toward: string; readonly from: "left" | "right" | null; readonly why: string }
interface PlannedPlace { readonly placeId: string; readonly angles: readonly PlannedAngle[]; readonly recommended?: FilmPlaceViewsAdvice }

const LABEL: Readonly<Record<FilmAngleKind, string>> = { side: "Side", closer: "Closer", reverse: "Reverse" };

/** The accepted, current locations plan, or null. */
export function filmAcceptedAnglesPlan(artifacts: readonly ArtifactRow[] | null | undefined): readonly PlannedPlace[] | null {
  const row = (artifacts ?? []).find((entry) => entry.kind === "film.design.angles" && entry.status === "accepted" && !entry.stale);
  const places = (row?.content as { places?: unknown } | null | undefined)?.places;
  return Array.isArray(places) ? places as PlannedPlace[] : null;
}

/** A place the plan gives views beyond its wide: suggested draws, or a count above the wide alone. */
const planned = (place: PlannedPlace) => place.angles.length > 0 || (place.recommended?.views ?? 0) > 1;

/** The library location each place's accepted, current version is kept as. */
function placeLocations(artifacts: readonly ArtifactRow[] | null | undefined): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const row of artifacts ?? []) {
    if (row.kind !== "film.design.place" || row.status !== "accepted" || row.stale) continue;
    const id = (row.content as { locationId?: unknown } | null | undefined)?.locationId;
    if (typeof id === "string" && id && row.key) out.set(row.key, id);
  }
  return out;
}

/** Each accepted, current place's stated setting, by place key. A place designed before it existed states none. */
function placeSettings(artifacts: readonly ArtifactRow[] | null | undefined): ReadonlyMap<string, "interior" | "exterior"> {
  const out = new Map<string, "interior" | "exterior">();
  for (const row of artifacts ?? []) {
    if (row.kind !== "film.design.place" || row.status !== "accepted" || row.stale || !row.key) continue;
    const setting = (row.content as { setting?: unknown } | null | undefined)?.setting;
    if (setting === "interior" || setting === "exterior") out.set(row.key, setting);
  }
  return out;
}

/** The library locations whose readings the plan needs (for the shared reader). */
export function filmAngleLocationIds(artifacts: readonly ArtifactRow[] | null | undefined): readonly string[] {
  const plan = filmAcceptedAnglesPlan(artifacts);
  if (!plan) return [...new Set(placeLocations(artifacts).values())].sort();
  const where = placeLocations(artifacts);
  return [...new Set(plan.filter(planned).flatMap((place) => where.get(place.placeId) ?? []))].sort();
}

/** Every film place's library location by planning key, planned views or not: the scene cards show each one's own pictures. */
export function filmPlaceLocations(artifacts: readonly ArtifactRow[] | null | undefined): Readonly<Record<string, string>> {
  return Object.fromEntries(placeLocations(artifacts));
}

const same = (drawing: Pick<LocationAngleDrawing, "kind" | "toward" | "from">, angle: Pick<PlannedAngle, "kind" | "toward" | "from">) =>
  drawing.kind === angle.kind && drawing.toward.trim().toLowerCase() === angle.toward.trim().toLowerCase() && (drawing.from ?? null) === (angle.from ?? null);

/**
 * HOW MANY OF A LOCATION'S VIEWS ARE IN THE FILM, beyond its wide: every kept view still made from what the location is
 * now (legacy slot views included), every pick waiting for the GPU to be free, less the un-picks waiting to leave.
 */
export function locationViewsInFilm(reading: LocationAngleReading | null | undefined): number {
  if (!reading) return 0;
  const kept = (reading.coverage ?? []).filter((entry) => !entry.stale).length;
  const waiting = (reading.drawings ?? []).filter((drawing) => drawing.pickWaiting).length;
  return Math.max(0, kept + waiting - (reading.pendingUnpicks ?? 0));
}

/** The views of a location its shots can start from, in the order they were kept: current, and not on their way out. */
export function filmPlaceKeptViews(reading: LocationAngleReading | null | undefined): readonly LocationCoverageReadingEntry[] {
  if (!reading) return [];
  const leaving = new Set((reading.drawings ?? []).filter((drawing) => drawing.unpickWaiting).map((drawing) => drawing.runId));
  return (reading.coverage ?? []).filter((entry) => !entry.stale && !(entry.runId && leaving.has(entry.runId)));
}

/**
 * WHEN THIS FILM FIRST PLANNED ITS VIEWS: the earliest locations plan it wrote, accepted or not. Null when no row carries
 * its time (a reading from before rows did), and then every kept view counts, as before.
 */
export function filmViewsPlannedSince(artifacts: readonly ArtifactRow[] | null | undefined): string | null {
  const times = (artifacts ?? []).flatMap((row) => row.kind === "film.design.angles" && typeof row.createdAt === "string" && row.createdAt ? [row.createdAt] : []).sort();
  return times[0] ?? null;
}

/**
 * HOW MANY OF A LOCATION'S VIEWS ARE THIS FILM'S (owner, 2026-11-20: a place reused from the library "should get a
 * views step"). Four Seasons takes 3 and 4 reused places whose views an earlier film had kept, so each read done at
 * once, the plan's own suggestions (a closer view of the bridge) were never offered, and she never stood on the bridge.
 * A kept view is this film's when it was kept after the film first planned its views, or when it is exactly a view
 * this plan suggests (the same kind, thing and side, so a view an earlier film already drew is not drawn again); a
 * pick waiting for the GPU is this film's too. An earlier film's other views stay kept and usable; they only stop
 * settling this film's step. With no plan time, every kept view counts (`locationViewsInFilm`).
 */
export function locationViewsForFilm(reading: LocationAngleReading | null | undefined, since: string | null,
  asked: readonly Pick<PlannedAngle, "kind" | "toward" | "from">[]): number {
  if (!reading) return 0;
  if (!since) return locationViewsInFilm(reading);
  const leaving = new Set((reading.drawings ?? []).filter((drawing) => drawing.unpickWaiting).map((drawing) => drawing.runId));
  const kept = (reading.coverage ?? []).filter((entry) => !entry.stale && !(entry.runId && leaving.has(entry.runId))
    && ((entry.keptAt !== null && entry.keptAt >= since)
      || (entry.toward !== null && asked.some((angle) => same({ kind: entry.kind, toward: entry.toward!, from: entry.from }, angle))))).length;
  const waiting = (reading.drawings ?? []).filter((drawing) => drawing.pickWaiting).length;
  return kept + waiting;
}

/**
 * THE DRAWINGS ON THEIR WAY, EACH LOCATION COUNTED ONCE (Four Seasons take 5, 2026-11-20: the card said "9 drawings on
 * the way" while 7 were drawn). Two places of one film can be kept as one library location (Snowy Hill and Cabin, both
 * Snowy Hill Cabin), and each place's row counts every drawing at its location, so a sum over the rows counted that
 * location's drawings once per place.
 */
export function filmPlaceViewsDrawing(rows: readonly FilmPlaceViewsRow[]): number {
  const byLocation = new Map<string, number>();
  for (const row of rows) if (row.locationId) byLocation.set(row.locationId, row.drawing);
  return [...byLocation.values()].reduce((sum, drawing) => sum + drawing, 0);
}

/**
 * Every planned place and where its views stand. Null while the plan is not accepted or a needed reading has not
 * arrived, so nothing is offered from a half-read state.
 */
export function filmPlaceViews(input: {
  readonly artifacts: readonly ArtifactRow[] | null | undefined;
  readonly placeNames?: Readonly<Record<string, string>>;
  readonly readings: Readonly<Record<string, LocationAngleReading | null | undefined>> | null | undefined;
}): FilmPlaceViewsRow[] | null {
  const plan = filmAcceptedAnglesPlan(input.artifacts);
  if (!input.readings) return null;
  const where = placeLocations(input.artifacts), settings = placeSettings(input.artifacts), since = filmViewsPlannedSince(input.artifacts);
  const rows: FilmPlaceViewsRow[] = [];
  /*
   * A PLACE'S PICTURE DOES NOT WAIT FOR ITS PLAN (owner, 2026-12-04, on Canvas › Locations with "no image yet" on every place:
   * "are they being created correctly?"). Until the locations plan exists, each accepted place is read for its picture alone.
   */
  const early = !plan, asked: readonly PlannedPlace[] = plan ?? [...where.keys()].sort().map((placeId) => ({ placeId, angles: [] }));
  for (const place of asked) {
    /* A place whose wide picture is enough has nothing to read or draw. */
    if (!early && !planned(place)) continue;
    const locationId = where.get(place.placeId) ?? null;
    const reading = locationId ? input.readings[locationId] : null;
    if (locationId && reading === undefined) return null;
    const drawings = reading?.drawings ?? [];
    /* An edit needs the location's own picture and the edit lane; a reverse needs the draw lane. A reading from before
       `picture` existed knows the picture only as its wide. */
    const pictured = reading ? (reading.picture === undefined ? !!reading.wide : reading.picture === null) : false;
    const edits = !!reading && reading.lanes.edit.offered && pictured;
    const draws = !!reading && reading.lanes.draw.offered;
    const can = (kind: FilmAngleKind) => LOCATION_ANGLE[kind].method === "edit" ? edits : draws;
    const suggestions = place.angles.map((angle): FilmAngleSuggestion => ({ id: angle.id, kind: angle.kind, label: LABEL[angle.kind], toward: angle.toward,
      from: angle.from ?? null, ...(settings.has(place.placeId) ? { setting: settings.get(place.placeId)! } : {}), why: angle.why, drawn: drawings.filter((drawing) => same(drawing, angle)).length, drawable: can(angle.kind) }));
    const recommended = place.recommended && typeof place.recommended.views === "number" ? place.recommended : null;
    const base = { placeKey: place.placeId, placeName: input.placeNames?.[place.placeId] ?? place.placeId, locationId, recommended, suggestions,
      ...(settings.has(place.placeId) ? { setting: settings.get(place.placeId)! } : {}), suggested: recommended ? Math.max(0, recommended.views - 1) : suggestions.length };
    if (!locationId) {
      rows.push({ ...base, inFilm: 0, drawing: 0, toPick: 0, state: "no-location", note: "Its place has no library picture yet, so there is nothing to draw its views from." });
      continue;
    }
    if (!reading) {
      rows.push({ ...base, inFilm: 0, drawing: 0, toPick: 0, state: "unavailable", note: "The location's views could not be read." });
      continue;
    }
    const inFilm = locationViewsInFilm(reading);
    /* A plan that names views settles only on this film's own; one that only counts them takes any kept view, as before. */
    const own = place.angles.length > 0 ? since : null;
    const forFilm = own ? locationViewsForFilm(reading, own, place.angles) : inFilm;
    const drawing = drawings.filter((entry) => entry.status === "drawing").length;
    /* To pick for this film: its own drawings. An earlier film's unpicked drawings stay in the studio, to pick there. */
    const pickable = drawings.filter((entry) => entry.status === "drawn" && entry.output && !entry.inCoverage && !entry.picked && !entry.pickRefusal
      && (!own || entry.createdAt >= own)), toPick = pickable.length;
    /*
     * The picture comes first whenever this place has none and it can be drawn: its stills start from it, whatever its
     * views are. Four Seasons take 2 (2026-11-19): a forest path whose only suggestion was a reverse (drawn from words)
     * was never given its picture, while its studio said "the card's first press draws it". With no picture to draw,
     * the old rule stands: wait for it when a suggested view is an edit of it (or, with none suggested, when only an
     * edit could draw).
     */
    const need = reading.picture ?? null;
    const waitsForPicture = !pictured && (need?.request || need?.drawing ? true
      : reading.lanes.edit.offered && (place.angles.length ? place.angles.some((angle) => LOCATION_ANGLE[angle.kind].method === "edit") : !draws));
    /* A picture that can be drawn comes before "done" too: views in the film do not give the place the picture its stills
       start from (take 2: the forest path's picked reverse read "done", and its picture was never offered). */
    const pictureFirst = !pictured && !!(need?.request || need?.drawing);
    const state: FilmPlaceViewsState = pictureFirst ? (need?.drawing ? "picture-drawing" : "picture")
      : forFilm > 0 ? "done" : drawing > 0 ? "drawing" : toPick > 0 ? "pick"
      : waitsForPicture ? (need?.drawing ? "picture-drawing" : need?.request ? "picture" : "unavailable")
        : suggestions.some((angle) => angle.drawable) || (!place.angles.length && (edits || draws)) ? "draw" : "unavailable";
    const note = state === "unavailable"
      ? (waitsForPicture ? need?.refusal ?? "This location has no picture to draw its views from yet. Draw or upload it in Canvas › Locations."
        : reading.lanes.edit.refusal ?? reading.lanes.draw.refusal ?? "This machine cannot draw this place's views.")
      : state === "picture" ? need?.error ?? null : null;
    if (early && state !== "picture" && state !== "picture-drawing") continue;
    rows.push({ ...base, ...(early ? { early } : {}), inFilm, forFilm, forFilmSince: own, drawing, toPick, ...(toPick ? { picks: pickable.map((entry) => ({ kind: entry.kind, runId: entry.runId, sha256: entry.output!.sha256 })) } : {}), state, note, ...(state === "picture" || state === "picture-drawing" ? { picture: need } : {}) });
  }
  return early && !rows.length ? null : rows;
}

/** One view to draw at its place, as the drawing owner takes it. */
export interface FilmAngleDraw { readonly locationId: string; readonly kind: FilmAngleKind; readonly toward: string; readonly from: "left" | "right" | null; readonly setting?: "interior" | "exterior" | null; readonly count?: number }
/** Every planned view still to draw: those of the places with nothing drawn yet, which this machine can draw. */
export function filmAngleDraws(rows: readonly FilmPlaceViewsRow[]): FilmAngleDraw[] {
  return rows.filter((row) => row.state === "draw" && row.locationId)
    .flatMap((row) => row.suggestions.filter((angle) => angle.drawable !== false).map((angle) => ({ locationId: row.locationId!, kind: angle.kind, toward: angle.toward, from: angle.from, ...(angle.setting ? { setting: angle.setting } : {}) })));
}
