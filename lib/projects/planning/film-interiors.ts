/**
 * INSIDE AND OUTSIDE, AND THE WAYS BETWEEN THEM (owner decision C, 2026-11-23: "Support indoor scenes as a normal part
 * of filmmaking. A film can move from outside a farmhouse to inside it ... The Director should understand entry and exit
 * transitions, room boundaries, lighting, character position, and where the camera is located").
 *
 * A Film place is one set: its own picture, its own words, its setting (under open sky, or inside walls), and since
 * `film-design-place@8` its passages, the furniture a person goes through into another place of the film. This module
 * is the one reader of those passages for every stage after the place designs: the scene timing (SCENE-INSIDE-OUT,
 * SCENE-PASSAGE), the blocking (BLOCK-PASSAGE), the shot list (INSIDE-OUT's message), the next-step card and the
 * Director's facts. Pure and client-safe: no store, no hash, no model. Planning only: nothing here reaches a picture's
 * words.
 */

/** A place as the passages are read from it: any recorded Film place design (`FilmPlaceV1`) fits. */
export interface FilmPassagePlace {
  readonly id: string;
  readonly name: string;
  readonly setting?: "interior" | "exterior";
  readonly furniture: readonly string[];
  readonly practicalLights?: readonly string[];
  readonly passages?: readonly { readonly placeId: string; readonly through: string }[];
}

/**
 * The recorded ways between places `a` and `b`, in both directions: `out` goes through `a`'s furniture into `b`, `in`
 * through `b`'s furniture into `a`. A passage either place records connects them; the other side of a door may be named
 * on one place only.
 */
export function filmPassagesBetween(places: readonly FilmPassagePlace[], a: string, b: string): { readonly out: readonly string[]; readonly in: readonly string[] } {
  const from = places.find((place) => place.id === a), to = places.find((place) => place.id === b);
  return {
    out: (from?.passages ?? []).filter((row) => row.placeId === b).map((row) => row.through),
    in: (to?.passages ?? []).filter((row) => row.placeId === a).map((row) => row.through),
  };
}

/** Whether any recorded passage joins `a` and `b`, either way. */
export function filmPlacesConnected(places: readonly FilmPassagePlace[], a: string, b: string): boolean {
  const between = filmPassagesBetween(places, a, b);
  return between.out.length > 0 || between.in.length > 0;
}

/**
 * The insides a place leads into, or is led into from, by a recorded passage: each with the furniture of `placeId` the
 * passage goes through (its own door, seen from where it is), else the inside's furniture it is entered from. In the
 * order the film's places are listed.
 */
export function filmConnectedInteriors(places: readonly FilmPassagePlace[], placeId: string): { readonly place: FilmPassagePlace; readonly through: string }[] {
  return places.filter((place) => place.id !== placeId && place.setting === "interior").flatMap((place) => {
    const between = filmPassagesBetween(places, placeId, place.id);
    const through = between.out[0] ?? between.in[0];
    return through === undefined ? [] : [{ place, through }];
  });
}

/** "the heavy wooden door" for a furniture phrase, unless it already starts with a determiner. */
export function filmFurnitureWords(thing: string): string {
  const words = thing.trim();
  return /^(the|a|an|its|his|her|their)\s/i.test(words) ? words : `the ${words}`;
}

/**
 * A place's passages in plain words, for the Director's facts and the card: "through the heavy wooden door into Cabin
 * Room", one per passage, and each passage another place records into this one ("from Stone Farmhouse through its
 * heavy wooden door"). Empty when it has none.
 */
export function filmPassageWords(places: readonly FilmPassagePlace[], placeId: string): string[] {
  const place = places.find((row) => row.id === placeId);
  if (!place) return [];
  const name = (id: string) => places.find((row) => row.id === id)?.name ?? id;
  const out = (place.passages ?? []).map((row) => `through ${filmFurnitureWords(row.through)} into ${name(row.placeId)}`);
  const into = places.filter((row) => row.id !== placeId).flatMap((other) => (other.passages ?? []).filter((row) => row.placeId === placeId)
    .filter((row) => !(place.passages ?? []).some((own) => own.placeId === other.id))
    .map((row) => `from ${other.name} through its ${row.through.replace(/^(the|a|an)\s+/i, "")}`));
  return [...out, ...into];
}
