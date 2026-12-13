import type { Character, CharacterCastFormV1, ComfyRef, FilmLibraryPicks, Location, Project } from "@/lib/projects/types";
import type { FilmLibraryMeasuredColour, FilmLibraryMeasuredPalette } from "./film-library-palette";
import type { PlanningCastDigest } from "./sources";
import { libraryOverrideRef, type LibraryRecordKind } from "./library-scope";

/**
 * THE FILM'S LIBRARY: the existing places, worlds and characters a Film uses,
 * and the one resolver both the planner and the screen read.
 *
 * Two sources, unioned in this order:
 *
 *   adopted  a Director story the artist adopted cast this record by name
 *            (`libraryId` on an adopted character or location, 2026-11-16)
 *   picked   the artist chose it for this film (`Project.filmLibrary`)
 *
 * A record both adopted and picked is listed once, as adopted, with `picked`
 * true. A pick or binding whose record is no longer in the library is listed
 * under `missing`, never silently dropped. Nothing here accepts, casts or
 * renders: the Film look reads this as material, and the artist still chooses.
 *
 * Pure and client-importable (no Node import). `film-library-server.ts` reads
 * the library and measures each selected place's picture (`palette`, labelled
 * measured).
 */

/**
 * The recorded input of the Film look that holds the artist's picks
 * (`filmLibraryPlanningDigest`). Deliberately NOT a `source.film-*` ref: the
 * synchronous write fences (board, style, proof and place writes) hold every
 * recorded `source.film-*` input to `filmPlanningSourceShas`, which reads the
 * project alone, and this digest reads the location and character libraries
 * and the places' pictures, like `source.cast:` and `source.castable:`. So it
 * sits with those library refs, checked where they are: staleness, admission
 * and `currentFilmStageContext`.
 */
export const FILM_LIBRARY_REF = "source.library-picks:";
/** How many records one film may pick: enough for a world and its places plus a full cast, small enough to measure and to prompt. */
export const FILM_LIBRARY_LIMITS = Object.freeze({ locations: 24, characters: 12 });
const LIBRARY_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type FilmLibrarySource = "adopted" | "picked";

export interface FilmLibraryLocationEntry {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** The world this place belongs to; null for a world, or a place made before worlds existed. */
  readonly parentId: string | null;
  readonly worldName: string | null;
  /** The world's look words (material, light, mood), when its world has them. */
  readonly worldLook: string | null;
  /** "world" is a top-level location that holds places; anything else is a place. */
  readonly kind: "world" | "place";
  readonly image: ComfyRef | null;
  readonly source: FilmLibrarySource;
  /** Whether the artist's picks list it, whatever its source. */
  readonly picked: boolean;
  /**
   * The colours MEASURED from `image` by code (`film-library-palette.ts`):
   * nearest vocabulary names with the vocabulary's hex and an approximate
   * share, largest first. Empty without a readable image; never a model's.
   */
  readonly palette: readonly FilmLibraryMeasuredColour[];
  /** What measured `palette` and from which exact image bytes; null when nothing was measured. */
  readonly paletteMeasurement: { readonly method: "measured"; readonly rule: string; readonly imageSha256: string } | null;
  /** Present when the artist swapped this in for another record (`filmLibrary.overrides`): the id it stands in for. */
  readonly replaces?: string;
}

export interface FilmLibraryCharacterEntry {
  readonly id: string;
  readonly name: string;
  readonly image: ComfyRef | null;
  readonly source: FilmLibrarySource;
  readonly picked: boolean;
  /** Present when the artist swapped this in for another record: the id it stands in for. */
  readonly replaces?: string;
}

/**
 * ONE CHANGE THE ARTIST MADE TO THE FILM'S LIBRARY, resolved: which record
 * (adopted or picked) was swapped or removed, and for what. The adopted story
 * and the picks are untouched; this is the film's own decision.
 */
export interface FilmLibraryChange {
  readonly kind: LibraryRecordKind;
  readonly id: string;
  /** The changed record's name now; null when it is no longer in the library. */
  readonly name: string | null;
  readonly image: ComfyRef | null;
  readonly source: FilmLibrarySource;
  /** The replacement's id, or null: removed from this film. */
  readonly to: string | null;
  readonly toName: string | null;
}

export interface FilmLibrarySelectionV1 {
  readonly version: 1;
  /** The artist's picks exactly as stored (empty when none). */
  readonly picks: FilmLibraryPicks;
  readonly locations: readonly FilmLibraryLocationEntry[];
  readonly characters: readonly FilmLibraryCharacterEntry[];
  /** Picked or adopted ids no longer in the library (and a swap's replacement that is gone). */
  readonly missing: { readonly locationIds: readonly string[]; readonly characterIds: readonly string[] };
  /** The swaps and removals applied (`filmLibrary.overrides`), in the film's order; empty when none. */
  readonly changed: readonly FilmLibraryChange[];
}

/** Library ids an adopted story bound, in its own order. */
export interface FilmLibraryAdoptedBindings {
  readonly characters: readonly { readonly libraryId?: string }[];
  readonly locations: readonly { readonly libraryId?: string }[];
}

/** The stored picks, or none. Never throws on an absent field. */
export function filmLibraryPicks(project: Pick<Project, "filmLibrary">): FilmLibraryPicks {
  const picks = project.filmLibrary;
  const overrides = filmLibraryOverrides(project);
  const locations = Object.keys(overrides.locations).length > 0, characters = Object.keys(overrides.characters).length > 0;
  return {
    locationIds: Array.isArray(picks?.locationIds) ? [...picks.locationIds] : [],
    characterIds: Array.isArray(picks?.characterIds) ? [...picks.characterIds] : [],
    ...(locations || characters ? { overrides: {
      ...(locations ? { locations: { ...overrides.locations } } : {}),
      ...(characters ? { characters: { ...overrides.characters } } : {}),
    } } : {}),
  };
}

/** The film's swaps and removals by kind, as stored; empty records when none. Never throws on an absent or malformed field. */
export function filmLibraryOverrides(project: Pick<Project, "filmLibrary">): { readonly locations: Readonly<Record<string, string | null>>; readonly characters: Readonly<Record<string, string | null>> } {
  const raw = project.filmLibrary?.overrides;
  const read = (value: unknown): Record<string, string | null> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([id, to]) => LIBRARY_ID.test(id) && (to === null || (typeof to === "string" && LIBRARY_ID.test(to) && to !== id)))) as Record<string, string | null>;
  };
  return { locations: read(raw?.locations), characters: read(raw?.characters) };
}

/** The shape a PATCH may write; whether each id names a library record is the server's check (`assertFilmLibraryPicksExist`). */
export function filmLibraryPicksShapeError(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "filmLibrary must be an object with locationIds and characterIds.";
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => key !== "locationIds" && key !== "characterIds" && key !== "overrides") || !Object.hasOwn(raw, "locationIds") || !Object.hasOwn(raw, "characterIds")) {
    return "filmLibrary must have exactly locationIds and characterIds, and may have overrides.";
  }
  if (Object.hasOwn(raw, "overrides")) {
    const problem = filmLibraryOverridesShapeError(raw.overrides);
    if (problem) return problem;
  }
  /* A REMOVED PICK DOES NOT COUNT (owner, 2026-11-16: "lets do what you recommend"). Remove keeps the pick listed with a
     null override, so a look that never used it stays current and Undo restores it; the limit counts the picks the film
     still uses, and the stored list is capped at twice the limit. */
  const overrides = Object.hasOwn(raw, "overrides") ? raw.overrides as Partial<Record<"locations" | "characters", Record<string, unknown>>> : undefined;
  for (const [field, limit, noun, kind] of [["locationIds", FILM_LIBRARY_LIMITS.locations, "places", "locations"], ["characterIds", FILM_LIBRARY_LIMITS.characters, "characters", "characters"]] as const) {
    const ids = raw[field];
    if (!Array.isArray(ids)) return `filmLibrary.${field} must be a list of library ids.`;
    const removed = new Set(Object.entries(overrides?.[kind] ?? {}).filter(([, to]) => to === null).map(([id]) => id));
    const used = ids.filter((id) => !removed.has(id as string)).length;
    if (used > limit) return `A film can use at most ${limit} library ${noun} it picked; this has ${used}.`;
    if (ids.length > limit * 2) return `A film keeps at most ${limit * 2} picked library ${noun}, removed ones included; this list has ${ids.length}.`;
    for (let at = 0; at < ids.length; at += 1) {
      if (!Object.hasOwn(ids, at) || typeof ids[at] !== "string" || !LIBRARY_ID.test(ids[at] as string)) return `filmLibrary.${field}[${at}] must be a library id.`;
    }
    if (new Set(ids).size !== ids.length) return `filmLibrary.${field} names a record twice.`;
  }
  return null;
}

/** The shape of `filmLibrary.overrides` a PATCH may write; whether each id names a record in the film is the server's check. */
export function filmLibraryOverridesShapeError(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "filmLibrary.overrides must be an object with locations and characters.";
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => key !== "locations" && key !== "characters")) return "filmLibrary.overrides may only hold locations and characters.";
  for (const [field, limit, noun] of [["locations", FILM_LIBRARY_LIMITS.locations, "places"], ["characters", FILM_LIBRARY_LIMITS.characters, "characters"]] as const) {
    if (!Object.hasOwn(raw, field)) continue;
    const map = raw[field];
    if (!map || typeof map !== "object" || Array.isArray(map) || Object.getPrototypeOf(map) !== Object.prototype) return `filmLibrary.overrides.${field} must map a library id to its replacement id or null.`;
    const entries = Object.entries(map as Record<string, unknown>);
    if (entries.length > limit * 2) return `A film can change at most ${limit * 2} library ${noun}; this has ${entries.length}.`;
    for (const [id, to] of entries) {
      if (!LIBRARY_ID.test(id)) return `filmLibrary.overrides.${field} names ${JSON.stringify(id)}, which is not a library id.`;
      if (to !== null && (typeof to !== "string" || !LIBRARY_ID.test(to))) return `filmLibrary.overrides.${field}.${id} must be a library id or null.`;
      if (to === id) return `filmLibrary.overrides.${field}.${id} swaps a record for itself.`;
    }
    const replacements = entries.flatMap(([, to]) => typeof to === "string" ? [to] : []);
    if (new Set(replacements).size !== replacements.length) return `filmLibrary.overrides.${field} swaps two records for the same one.`;
  }
  return null;
}

/**
 * WHETHER THE FILM'S SWAPS AND REMOVALS NAME WHAT IS ACTUALLY IN IT: every
 * changed record is adopted by the story or picked, and every replacement is a
 * library record of the same kind that the film does not already use (so no
 * replacement is itself changed, and no record appears twice). The first
 * problem in words, or null.
 */
export function filmLibraryOverridesError(
  picks: FilmLibraryPicks,
  adopted: FilmLibraryAdoptedBindings | null | undefined,
  library: { readonly locationIds: ReadonlySet<string>; readonly characterIds: ReadonlySet<string> },
): string | null {
  const overrides = filmLibraryOverrides({ filmLibrary: picks });
  const adoptedIds = (rows: readonly { readonly libraryId?: string }[] | undefined) => (rows ?? []).flatMap((row) => typeof row.libraryId === "string" && row.libraryId ? [row.libraryId] : []);
  for (const [kind, map, inFilm, exists, noun] of [
    ["location", overrides.locations, new Set([...adoptedIds(adopted?.locations), ...picks.locationIds]), library.locationIds, "place"],
    ["character", overrides.characters, new Set([...adoptedIds(adopted?.characters), ...picks.characterIds]), library.characterIds, "character"],
  ] as const) {
    for (const [id, to] of Object.entries(map)) {
      if (!inFilm.has(id)) return `The ${noun} ${id} is not in this film, so it cannot be swapped or removed. Nothing was saved.`;
      if (to === null) continue;
      if (!exists.has(to)) return `No library ${kind} has the id ${to}. Nothing was saved.`;
      if (inFilm.has(to)) return `That ${noun} is already in this film; swap for one it does not use yet. Nothing was saved.`;
    }
  }
  return null;
}

/**
 * THE ONE OWNER OF WHAT A SWAP OR REMOVAL MEANS FOR THE ADOPTED STORY'S
 * BINDINGS: each adopted row keeps its story words (name, role, design), and
 * the library record that plays it is the replacement, with the replacement's
 * own recorded form (a record, not a draft, owns its identity), or no record
 * at all when removed: the role then stands as a need. The story text and its
 * content hash are untouched; every planning reader of the adopted designs
 * reads them through here (`recordedFilmAdoptedDesigns`, the asset phase).
 */
export function filmEffectiveAdoptedRows<C extends { readonly libraryId?: string; readonly castForm?: CharacterCastFormV1 }, L extends { readonly libraryId?: string }>(
  rows: { readonly characters: readonly C[]; readonly locations: readonly L[] },
  project: Pick<Project, "filmLibrary">,
  characters: readonly { readonly id: string; readonly castForm?: CharacterCastFormV1 | null }[],
): { readonly characters: C[]; readonly locations: L[] } {
  const overrides = filmLibraryOverrides(project);
  const character = (row: C): C => {
    if (!row.libraryId || !Object.hasOwn(overrides.characters, row.libraryId)) return row;
    const to = overrides.characters[row.libraryId];
    const { libraryId: _bound, castForm: _form, ...rest } = row;
    if (to === null) return { ...rest, ...(row.castForm ? { castForm: { ...row.castForm } } : {}) } as unknown as C;
    const record = characters.find((entry) => entry.id === to);
    return { ...rest, ...(record?.castForm ? { castForm: { ...record.castForm } } : {}), libraryId: to } as unknown as C;
  };
  const location = (row: L): L => {
    if (!row.libraryId || !Object.hasOwn(overrides.locations, row.libraryId)) return row;
    const to = overrides.locations[row.libraryId];
    const { libraryId: _bound, ...rest } = row;
    return (to === null ? rest : { ...rest, libraryId: to }) as unknown as L;
  };
  return { characters: rows.characters.map(character), locations: rows.locations.map(location) };
}

/**
 * WHO A FILM MAY CAST AFTER ITS SWAPS AND REMOVALS: the castable digest
 * without the characters this film changed, plus each replacement from the
 * library as casting reads it (id order, the castable digest's own order).
 * `source.castable:` itself stays the digest without them, so a swap stales
 * only what binds the changed character (the override's own input does that).
 */
export function filmEffectiveCastable(castable: PlanningCastDigest, library: PlanningCastDigest, project: Pick<Project, "filmLibrary">): PlanningCastDigest {
  const overrides = filmLibraryOverrides(project).characters;
  if (!Object.keys(overrides).length) return castable;
  const added = new Set(Object.values(overrides).filter((to): to is string => to !== null));
  const kept = castable.characters.filter((row) => !Object.hasOwn(overrides, row.id) && !added.has(row.id));
  const characters = [...kept, ...library.characters.filter((row) => added.has(row.id)).map(({ pieceOf: _piece, ...row }) => row)].sort((a, b) => a.id.localeCompare(b.id));
  return { characters, ...(castable.pieceOnly ? { pieceOnly: true as const } : {}) };
}

/**
 * THE ONE RESOLVER: the union of the adopted story's library bindings and the
 * artist's picks, against the library as it is now, with the film's swaps and
 * removals applied (`overrides: false` reads the union as stored, which is
 * what the picks digest records). `palettes` maps a location id to its
 * measured palette; a location missing from it reads null.
 */
export function filmLibrarySelection(
  project: Pick<Project, "filmLibrary">,
  library: { readonly locations: readonly Pick<Location, "id" | "name" | "description" | "parentId" | "worldLook" | "image">[]; readonly characters: readonly Pick<Character, "id" | "name" | "image">[] },
  adopted?: FilmLibraryAdoptedBindings | null,
  palettes?: ReadonlyMap<string, FilmLibraryMeasuredPalette | null>,
  options: { readonly overrides?: boolean } = {},
): FilmLibrarySelectionV1 {
  const picks = filmLibraryPicks(project);
  const overrides: ReturnType<typeof filmLibraryOverrides> = options.overrides === false ? { locations: {}, characters: {} } : filmLibraryOverrides(project);
  const locationsById = new Map(library.locations.map((location) => [location.id, location]));
  const charactersById = new Map(library.characters.map((character) => [character.id, character]));
  const parents = new Set(library.locations.flatMap((location) => location.parentId ? [location.parentId] : []));
  const ordered = (adoptedIds: readonly string[], pickedIds: readonly string[]) => {
    const rows: { id: string; source: FilmLibrarySource }[] = [];
    for (const id of adoptedIds) if (!rows.some((row) => row.id === id)) rows.push({ id, source: "adopted" });
    for (const id of pickedIds) if (!rows.some((row) => row.id === id)) rows.push({ id, source: "picked" });
    return rows;
  };
  const adoptedIds = (rows: readonly { readonly libraryId?: string }[] | undefined) => (rows ?? []).flatMap((row) => typeof row.libraryId === "string" && row.libraryId ? [row.libraryId] : []);
  const missing = { locationIds: [] as string[], characterIds: [] as string[] };
  const changed: FilmLibraryChange[] = [];
  const locations: FilmLibraryLocationEntry[] = [];
  for (const row of ordered(adoptedIds(adopted?.locations), picks.locationIds)) {
    const swapped = Object.hasOwn(overrides.locations, row.id), to = swapped ? overrides.locations[row.id] : undefined;
    if (swapped) {
      const before = locationsById.get(row.id) ?? null, after = to ? locationsById.get(to) ?? null : null;
      changed.push({ kind: "location", id: row.id, name: before?.name ?? null, image: before?.image ? { ...before.image } : null, source: row.source, to: to ?? null, toName: after?.name ?? null });
      if (to === null) continue;
    }
    const id = to ?? row.id;
    const location = locationsById.get(id);
    if (!location) { missing.locationIds.push(id); continue; }
    const world = location.parentId ? locationsById.get(location.parentId) ?? null : null;
    const measured = palettes?.get(location.id) ?? null;
    locations.push({
      id: location.id, name: location.name, description: location.description,
      parentId: location.parentId ?? null, worldName: world?.name ?? null,
      worldLook: (world ? world.worldLook : location.worldLook) ?? null,
      kind: !location.parentId && parents.has(location.id) ? "world" : "place",
      image: location.image ? { ...location.image } : null,
      source: row.source, picked: picks.locationIds.includes(location.id),
      palette: measured ? measured.colours.map((colour) => ({ ...colour })) : [],
      paletteMeasurement: measured ? { method: "measured", rule: measured.rule, imageSha256: measured.imageSha256 } : null,
      ...(to ? { replaces: row.id } : {}),
    });
  }
  const characters: FilmLibraryCharacterEntry[] = [];
  for (const row of ordered(adoptedIds(adopted?.characters), picks.characterIds)) {
    const swapped = Object.hasOwn(overrides.characters, row.id), to = swapped ? overrides.characters[row.id] : undefined;
    if (swapped) {
      const before = charactersById.get(row.id) ?? null, after = to ? charactersById.get(to) ?? null : null;
      changed.push({ kind: "character", id: row.id, name: before?.name ?? null, image: before?.image ? { ...before.image } : null, source: row.source, to: to ?? null, toName: after?.name ?? null });
      if (to === null) continue;
    }
    const id = to ?? row.id;
    const character = charactersById.get(id);
    if (!character) { missing.characterIds.push(id); continue; }
    characters.push({ id: character.id, name: character.name, image: character.image ? { ...character.image } : null, source: row.source, picked: picks.characterIds.includes(character.id),
      ...(to ? { replaces: row.id } : {}) });
  }
  return { version: 1, picks, locations, characters, missing, changed };
}

/**
 * WHAT EACH SWAP OR REMOVAL RECORDS (`source.library-override:<kind>/<id>><to>`),
 * one input per change: the replacement as the look's prompt carries it (a
 * place's words and measured palette by image hash, a character's id and
 * name), or nothing for a removal. A pass that reads the film's library
 * records every one; only a version that binds the changed record or its
 * replacement goes out of date on it (`planningLibraryScope`).
 */
export function filmLibraryOverrideInputs(selection: FilmLibrarySelectionV1): { readonly ref: string; readonly digest: unknown }[] {
  return selection.changed.map((change) => {
    const ref = libraryOverrideRef(change.kind, change.id, change.to);
    if (change.to === null) return { ref, digest: { version: 1, kind: change.kind, id: change.id, to: null } };
    const place = change.kind === "location" ? selection.locations.find((row) => row.id === change.to && row.replaces === change.id) : undefined;
    const person = change.kind === "character" ? selection.characters.find((row) => row.id === change.to && row.replaces === change.id) : undefined;
    const replacement = place ? libraryPlaceDigest(place) : person ? { id: person.id, name: person.name } : null;
    return { ref, digest: { version: 1, kind: change.kind, id: change.id, to: change.to, replacement } };
  });
}

function libraryPlaceDigest(entry: FilmLibraryLocationEntry) {
  return { id: entry.id, name: entry.name, description: entry.description, world: entry.worldName, worldLook: entry.worldLook, kind: entry.kind,
    palette: entry.paletteMeasurement ? { rule: entry.paletteMeasurement.rule, imageSha256: entry.paletteMeasurement.imageSha256, colours: filmLibraryPromptPalette(entry) } : null };
}

/** The override refs a project declares now, from its stored overrides alone (no library read): what a Film pass records beside its inputs. */
export function filmLibraryOverrideRefs(project: Pick<Project, "filmLibrary">): readonly string[] {
  const overrides = filmLibraryOverrides(project);
  return [
    ...Object.entries(overrides.locations).map(([id, to]) => libraryOverrideRef("location", id, to)),
    ...Object.entries(overrides.characters).map(([id, to]) => libraryOverrideRef("character", id, to)),
  ].sort();
}

/** A place's palette as a prompt reads it: the measured names and shares, nothing a model could mistake for a hex to copy; null when unmeasured. */
export function filmLibraryPromptPalette(entry: Pick<FilmLibraryLocationEntry, "palette" | "paletteMeasurement">): readonly { readonly name: string; readonly share: number }[] | null {
  return entry.paletteMeasurement ? entry.palette.map((colour) => ({ name: colour.name, share: colour.share })) : null;
}

/**
 * WHAT THE FILM LOOK RECORDS FOR THE PICKS (`source.library-picks:`): every
 * picked record as the look's prompt carries it, the measured palette by its
 * image hash, and the picks that no longer resolve. Picks only: a record the
 * adopted story bound is already recorded through the adopted designs.
 *
 * With no picks this is exactly the empty digest a look made before picks
 * existed is held to (`planningAbsentInputDigest`), so such a look stays fresh
 * until the artist picks something, and goes stale when they do.
 */
export function filmLibraryPlanningDigest(selection: FilmLibrarySelectionV1) {
  /* The picks as stored: a swap or removal is its own recorded input, so changing one leaves this digest, and every look held to it, as it was. */
  if (selection.changed.length) throw new Error("The picks digest reads the film's library as stored; resolve it without the film's swaps and removals.");
  const pickedLocations = new Set(selection.picks.locationIds), pickedCharacters = new Set(selection.picks.characterIds);
  return {
    version: 1 as const,
    locations: selection.locations.filter((entry) => pickedLocations.has(entry.id)).map(libraryPlaceDigest),
    characters: selection.characters.filter((entry) => pickedCharacters.has(entry.id)).map((entry) => ({ id: entry.id, name: entry.name })),
    missing: {
      locationIds: selection.missing.locationIds.filter((id) => pickedLocations.has(id)),
      characterIds: selection.missing.characterIds.filter((id) => pickedCharacters.has(id)),
    },
  };
}
