/**
 * WHAT A PLANNING VERSION BINDS FROM THE FILM'S LIBRARY, AND WHICH PART OF THE
 * FILM LOOK EACH LATER STAGE TRULY READS (owner, 2026-11-16: "what happens if we
 * need to delete something does it need to redo it again... make sure it doesnt
 * impact anything down the road").
 *
 * Pure and dependency-free (staleness imports it, so it imports nothing that
 * imports staleness). Two readings, both from the version's OWN content, so an
 * old version is read exactly as a new one and no recorded input is rewritten:
 *
 *   1. THE LIBRARY RECORDS A VERSION BINDS (`planningLibraryScope`). A swap or
 *      removal in Your world is recorded as one input per change
 *      (`source.library-override:<kind>/<id>><replacement>`), and only a version
 *      that binds the changed record (or its replacement) goes out of date on
 *      it: the look by its chosen pitch's places, cast and key frames (every
 *      pitch while none is chosen), the cast design by its people, a place
 *      design by its linked location. A version that binds no library record
 *      (style, props, scenes, shots) is never out of date on one.
 *
 *   2. WHAT OF THE LOOK A LATER STAGE READS (`filmLookBindingProjection`). The
 *      chosen pitch splits into its binding-free words (everything but which
 *      library record plays a role or backs a place), its cast bindings, and
 *      each place's library binding. A later version is held to the look only
 *      through the parts it reads (`FILM_LOOK_READS`): the style and props read
 *      the binding-free words, the cast design also the cast, a place design
 *      also its own place's binding. So a look carried forward with only a
 *      binding replaced leaves the style, the props and every other place
 *      current, and stales exactly what used the record. A different chosen
 *      letter, palette, rule, place or frame changes the binding-free words and
 *      stales them all, as before.
 */

/** The recorded input kind of one swap or removal in the film's library. */
export const LIBRARY_OVERRIDE_KIND = "source.library-override";
export type LibraryRecordKind = "character" | "location";
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** `source.library-override:<kind>/<id>><replacement>`; an empty replacement is a removal. Ids never hold "/" or ">". */
export function libraryOverrideRef(kind: LibraryRecordKind, id: string, to: string | null): string {
  if (!ID.test(id) || (to !== null && !ID.test(to))) throw new Error("A library override names library ids.");
  return `${LIBRARY_OVERRIDE_KIND}:${kind}/${id}>${to ?? ""}`;
}

export function parseLibraryOverrideRef(ref: string): { readonly kind: LibraryRecordKind; readonly id: string; readonly to: string | null } | null {
  const prefix = `${LIBRARY_OVERRIDE_KIND}:`;
  if (!ref.startsWith(prefix)) return null;
  const match = /^(character|location)\/([A-Za-z0-9_-]{1,128})>([A-Za-z0-9_-]{0,128})$/.exec(ref.slice(prefix.length));
  return match ? { kind: match[1] as LibraryRecordKind, id: match[2], to: match[3] || null } : null;
}

export function isLibraryOverrideRef(ref: string): boolean {
  return ref.startsWith(`${LIBRARY_OVERRIDE_KIND}:`);
}

export interface PlanningLibraryScope {
  readonly characters: ReadonlySet<string>;
  readonly locations: ReadonlySet<string>;
}

type Loose = Record<string, unknown>;
const object = (value: unknown): Loose | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Loose : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const id = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/** The chosen pitch of a Film look, or every pitch while none is chosen (a draft's three all read the library). */
function lookPitches(content: unknown): Loose[] {
  const look = object(content);
  if (!look) return [];
  const pitches = list(look.pitches).map(object).filter((pitch): pitch is Loose => pitch !== null);
  const chosen = typeof look.chosen === "string" ? pitches.find((pitch) => pitch.letter === look.chosen) : undefined;
  return chosen ? [chosen] : pitches;
}

/**
 * The library records a version binds, or null for a kind that binds none (it
 * is never out of date on a library override). Read loosely from the stored
 * content: an unparseable version binds nothing it can be held to here, and its
 * own validation refuses it everywhere else.
 */
export function planningLibraryScope(kind: string | undefined, content: unknown): PlanningLibraryScope | null {
  const characters = new Set<string>(), locations = new Set<string>();
  if (kind === "film.look") {
    for (const pitch of lookPitches(content)) {
      for (const place of list(pitch.places)) { const bound = id(object(place)?.locationId); if (bound) locations.add(bound); }
      for (const member of list(pitch.cast)) { const bound = id(object(member)?.characterId); if (bound) characters.add(bound); }
      for (const frame of list(pitch.keyFrames)) {
        const row = object(frame); const one = id(row?.characterId); if (one) characters.add(one);
        for (const each of list(row?.characterIds)) { const bound = id(each); if (bound) characters.add(bound); }
      }
    }
    return { characters, locations };
  }
  if (kind === "film.design.presence") {
    for (const person of list(object(content)?.people)) { const bound = id(object(person)?.characterId); if (bound) characters.add(bound); }
    return { characters, locations };
  }
  if (kind === "film.design.place") {
    const bound = id(object(content)?.locationId); if (bound) locations.add(bound);
    return { characters, locations };
  }
  return null;
}

/** Whether a recorded or current override touches a scope: the changed record, or the record that replaced it. */
export function libraryOverrideTouches(scope: PlanningLibraryScope, ref: string): boolean {
  const parsed = parseLibraryOverrideRef(ref);
  if (!parsed) return true;
  const set = parsed.kind === "character" ? scope.characters : scope.locations;
  return set.has(parsed.id) || (parsed.to !== null && set.has(parsed.to));
}

/* ------------------------------------------------------- the look's parts */

export type FilmLookPart = "free" | "cast" | "place";

/**
 * Which parts of the accepted Film look a later version reads. Absent: every
 * part, so any change to the look stales it (scenes, shots and anything not
 * listed keep their exact old reading).
 */
export const FILM_LOOK_READS: Readonly<Record<string, readonly FilmLookPart[]>> = Object.freeze({
  "film.design.style": Object.freeze(["free"] as const),
  "film.design.props": Object.freeze(["free"] as const),
  "film.design.presence": Object.freeze(["free", "cast"] as const),
  "film.design.place": Object.freeze(["free", "place"] as const),
  /* One plan over every place: it follows the places through their own designs, as the props do, never the look's per-place binding. */
  "film.design.angles": Object.freeze(["free"] as const),
});

/**
 * THE SAME FOR THE CAST DESIGN: the props read who is present and how big, never which library record plays each
 * person, so a cast design carried forward with a person's record replaced leaves the props current. The scene timing
 * and shot lists cast people, so they read all of it (absent here).
 */
export const FILM_PRESENCE_READS: Readonly<Record<string, readonly FilmLookPart[]>> = Object.freeze({
  "film.design.props": Object.freeze(["free"] as const),
});

/** Every input read by parts, and who reads which part of it. */
export const FILM_PART_READS: Readonly<Record<string, Readonly<Record<string, readonly FilmLookPart[]>>>> = Object.freeze({
  "film.look:": FILM_LOOK_READS,
  "film.design.presence:": FILM_PRESENCE_READS,
});

/**
 * The binding-free part of an accepted Film cast design: its embodiment, its non-person presences, and each person's
 * place, scale and embodiment, without which library record plays them (id, recorded form, pronoun, wardrobe words).
 */
export function filmPresenceBindingProjection(content: unknown): { readonly free: unknown } | null {
  const presence = object(content);
  if (!presence || !Array.isArray(presence.people)) return null;
  return { free: { embodiment: presence.embodiment ?? null, nonPerson: presence.nonPerson ?? null,
    people: list(presence.people).map(object).map((row) => ({ relativeScale: row?.relativeScale ?? null, embodiment: row?.embodiment ?? null, sections: row?.sections ?? null })) } };
}

export interface FilmLookBindingProjection {
  readonly chosen: string;
  /** The chosen pitch with every library binding taken out: what the style and props read. */
  readonly free: unknown;
  /** The chosen pitch's cast and its key frames' presence: who plays which role. */
  readonly cast: unknown;
  /** Each chosen place's library location, by the place's id; null for a new place. */
  readonly places: Readonly<Record<string, string | null>>;
}

/**
 * The parts of an ACCEPTED look's chosen pitch, or null for a look with no
 * chosen pitch (nothing downstream reads one). The binding-free part keeps
 * every word, colour, place and frame; it drops only which library record
 * plays a cast role (its id, recorded form, or the need left in its place) and
 * which record backs a place, and a frame's presence and bound ids.
 */
export function filmLookBindingProjection(content: unknown): FilmLookBindingProjection | null {
  const look = object(content);
  if (!look || typeof look.chosen !== "string") return null;
  const pitch = list(look.pitches).map(object).find((row) => row?.letter === look.chosen);
  if (!pitch) return null;
  const places = list(pitch.places).map(object).filter((row): row is Loose => row !== null);
  const cast = list(pitch.cast).map(object).filter((row): row is Loose => row !== null);
  const frames = list(pitch.keyFrames).map(object).filter((row): row is Loose => row !== null);
  const without = (row: Loose, keys: readonly string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
  return {
    chosen: look.chosen,
    free: { ...pitch, places: places.map((row) => without(row, ["locationId"])), cast: cast.map((row) => ({ why: row.why ?? null })),
      keyFrames: frames.map((row) => without(row, ["presence", "characterId", "characterIds"])) },
    cast: { cast, frames: frames.map((row) => ({ presence: row.presence ?? null, characterId: row.characterId ?? null, characterIds: row.characterIds ?? null })) },
    places: Object.fromEntries(places.flatMap((row) => typeof row.id === "string" ? [[row.id, id(row.locationId)]] : [])),
  };
}

/**
 * THE CURRENT-INPUTS ENTRY THAT CARRIES ONE LOOK VERSION'S PARTS (their shas,
 * computed by the server from the stored content). The key starts with a
 * character no planning kind can (\u0001), so it is never read as an input.
 */
export function planningLookPartsKey(ref: string, contentSha: string): string {
  return `\u0001${ref}\u0001${contentSha}`;
}

export interface FilmLookPartShas {
  readonly free: string;
  readonly cast: string;
  readonly places: Readonly<Record<string, string | null>>;
}

export function parseFilmLookPartShas(value: string | undefined): FilmLookPartShas | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as FilmLookPartShas;
    return typeof parsed?.free === "string" && typeof parsed.cast === "string" && object(parsed.places) ? parsed : null;
  } catch { return null; }
}

/**
 * Whether a version of `kind:key` that recorded `recorded` of an input read by parts (the look, the cast design)
 * reads the same thing from `current`: every part it reads is equal. Unknown parts (a version whose content is not on
 * record, or a reader not in `FILM_PART_READS`) are never equal.
 */
export function filmPartsHeld(input: string, kind: string | undefined, key: string | undefined, recorded: FilmLookPartShas | null, current: FilmLookPartShas | null): boolean {
  const reads = kind ? FILM_PART_READS[input]?.[kind] : undefined;
  if (!reads || !recorded || !current) return false;
  return reads.every((part) => part === "free" ? recorded.free === current.free
    : part === "cast" ? recorded.cast === current.cast
      : key !== undefined && Object.hasOwn(recorded.places, key) && Object.hasOwn(current.places, key) && recorded.places[key] === current.places[key]);
}
