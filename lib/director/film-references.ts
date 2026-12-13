import type { PlanningStageKeyRow, PlanningStageRow } from "@/lib/api-client";
import type { DirectorAssetReading } from "@/lib/director/asset-development-types";
import type { DirectorStoryContent } from "@/lib/director/story-development-types";
import { FILM_PLACE_VIEWS_OPEN, type FilmPlaceViewsRow } from "@/lib/director/film-angle-pictures";
import { pitchPlaceId } from "@/lib/projects/planning/look-types";

/**
 * THE REFERENCES STAGE, READ AS ONE MAP (owner, 2026-11-17: "the whole flow for References is very confusing for NEW
 * users... it feels all over the place"). References makes four things in order: the cast (who is in it, written by
 * the Director), each place, the props, and then the pictures of anything new, drawn in the film's look. This reads
 * where each of the four is, and every person and place of the adopted story with its own plain state, from the same
 * stage table, versions and asset reading the next-step card reads. It decides nothing and runs nothing: the one
 * button stays on the card.
 */
export type FilmRefTone = "done" | "now" | "attention" | "later";
export interface FilmRefState { readonly tone: FilmRefTone; readonly words: string }
export type FilmRefPartId = "cast" | "places" | "props" | "angles" | "pictures";
export interface FilmRefPart extends FilmRefState {
  readonly id: FilmRefPartId;
  readonly name: string;
  readonly what: string;
  /** The Director is writing this part now: the card shows its progress, and there is nothing to press. */
  readonly working?: boolean;
}
export interface FilmRefItem {
  readonly kind: "person" | "place";
  readonly key: string;
  readonly name: string;
  /** The story's own line for it: a person's role, a place's description. */
  readonly line: string;
  /** The Canvas record the story cast by name; null for one the film designs new. */
  readonly libraryId: string | null;
  /** A place's library location as its written version binds it (the artist's choice or the story's own), else null. */
  readonly locationId?: string | null;
  readonly state: FilmRefState;
}
export interface FilmReferencesView {
  readonly parts: readonly FilmRefPart[];
  readonly people: readonly FilmRefItem[];
  readonly places: readonly FilmRefItem[];
  /** Things the cast plays that are not people (an artifact, a creature), by name, with how they are drawn. */
  readonly things: readonly { readonly name: string; readonly line: string }[];
}

type KeyState = "accepted" | "stale-accepted" | "stale-draft" | "draft" | "working" | "failed" | "ready" | "waiting" | "none";

/** A place's planning key from its story name ("LTX 2.5 Chamber" → "ltx-2-5-chamber"). */
export function filmPlaceKey(name: string): string {
  /* "Hvervárgata Crag" is the place "hvervargata-crag" (owner's film, 2026-12-04). */
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function keyState(key: PlanningStageKeyRow | undefined, staleDrafts: ReadonlySet<string>): KeyState {
  if (!key) return "none";
  if (key.status === "running" || key.status === "queued" || key.jobs.some((job) => job.status === "running" || job.status === "queued")) return "working";
  if (key.acceptedId && !key.stale && !key.inputsError && key.status === "accepted") return "accepted";
  if (key.status === "failed") return "failed";
  /* Written again beside an accepted version: it waits to be read. It said "Out of date" of two places that were ready (2026-12-04). */
  if (key.status === "draft" && key.draftIds.some((id) => !staleDrafts.has(id))) return "draft";
  if (key.acceptedId) return "stale-accepted";
  if (key.draftIds.length > 0) return key.draftIds.every((id) => staleDrafts.has(id)) ? "stale-draft" : "draft";
  if (key.status === "ready") return "ready";
  return "waiting";
}

/** The worst of several keys' states, so a part reads as its least-finished place. */
const ORDER: readonly KeyState[] = ["failed", "stale-draft", "stale-accepted", "working", "draft", "ready", "waiting", "none", "accepted"];
const worst = (states: readonly KeyState[]): KeyState => states.length ? [...states].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[0] : "none";

const PART_WORDS: Readonly<Record<KeyState, FilmRefState>> = {
  accepted: { tone: "done", words: "Accepted" },
  "stale-accepted": { tone: "attention", words: "Out of date: written before a change" },
  "stale-draft": { tone: "attention", words: "Out of date: written before a change" },
  draft: { tone: "now", words: "Written, waiting for you to read it" },
  working: { tone: "now", words: "The Director is writing it" },
  failed: { tone: "attention", words: "Didn't finish" },
  ready: { tone: "later", words: "Ready to write" },
  waiting: { tone: "later", words: "Waits on the step before" },
  none: { tone: "later", words: "Not started" },
};

export function filmReferencesView(input: {
  readonly story: DirectorStoryContent | null | undefined;
  readonly stages: readonly PlanningStageRow[] | null | undefined;
  readonly artifacts: readonly { readonly id: string; readonly kind: string; readonly status: string; readonly stale?: boolean; readonly version?: number; readonly content: unknown }[] | null | undefined;
  readonly assets: DirectorAssetReading | null | undefined;
  /** Library location names by id, to say which location a place is kept as. */
  readonly locationNames?: Readonly<Record<string, string>>;
  /** Each planned place's views and where they stand (`filmPlaceViews`); null while unread. */
  readonly placeViews?: readonly FilmPlaceViewsRow[] | null;
}): FilmReferencesView | null {
  const story = input.story;
  if (!story || !input.stages) return null;
  const row = (stage: string) => input.stages!.find((entry) => entry.stage === stage && entry.applicable !== false);
  const live = (stage: string) => (row(stage)?.keys ?? []).filter((key) => !key.orphaned);
  const staleDrafts = new Set((input.artifacts ?? []).filter((entry) => entry.status === "draft" && entry.stale).map((entry) => entry.id));

  const castKey = live("film-design-presence")[0];
  const cast = keyState(castKey, staleDrafts);
  const placeKeys = live("film-design-place");
  const placeStates = placeKeys.map((key) => keyState(key, staleDrafts));
  const places = placeKeys.length ? worst(placeStates) : "none";
  const props = keyState(live("film-design-props")[0], staleDrafts);
  /* THE LOCATIONS PLAN (owner, 2026-11-17): each place's views beyond its wide picture, planned before anything is drawn. */
  const angles = keyState(live("film-design-angles")[0], staleDrafts);
  /* NOTHING NEW TO DRAW (owner's film, 2026-11-17: Pictures said "Drawn: pick one of each · Its button is on the card
     above" while the card was on scene timing; the drawings were from an earlier look, and both places were kept as
     library locations with Bandwidth as in the library). Drawings read only from a current asset reading, and a film
     whose every person and place comes from the library has nothing for this part to draw. */
  const current = input.assets && !input.assets.error ? input.assets : null;
  const fromLibrary = story.characters.every((person) => !!person.libraryId) && !(current?.variants ?? []).some((variant) => !variant.officialId)
    && story.locations.every((place) => !!place.libraryId || !!boundLocation(input.artifacts, placeKeys.find((key) => key.key === filmPlaceKey(place.name))));
  const pictures = withViews(picturesState(input.assets, current, [cast, places, props, angles].every((state) => state === "accepted"), fromLibrary), input.placeViews);

  /* The parts in order. The first that is not done is the one in hand; a later one that has not begun says what it
     follows. One that needs attention, or already holds the Director's work, says so wherever it is. */
  const raw: { id: FilmRefPartId; name: string; what: string; state: FilmRefState; working: boolean }[] = [
    { id: "cast", name: "Cast", what: "Who is in the film and how each is drawn. Written by the Director · no GPU", state: PART_WORDS[cast], working: cast === "working" },
    { id: "places", name: "Places", what: "Each place's look, furniture and light. Written by the Director · no GPU", state: placesWords(places, placeStates), working: placeStates.includes("working") },
    { id: "props", name: "Props", what: "The objects that recur, and where they belong. Written by the Director · no GPU", state: PART_WORDS[props], working: props === "working" },
    { id: "angles", name: "New angles", what: "Which new pictures each place gets, from other angles. Planned by the Director · no GPU", state: PART_WORDS[angles], working: angles === "working" },
    { id: "pictures", name: "Pictures", what: "Anyone or anywhere new is drawn in your look, and you pick one · GPU", state: pictures, working: false },
  ];
  const lead = raw.findIndex((part) => part.state.tone !== "done");
  const parts: FilmRefPart[] = raw.map((part, index) => {
    const shown: FilmRefState = part.state.tone === "done" || part.state.tone === "attention" ? part.state
      : index === lead ? { tone: "now", words: part.state.words }
      : part.state.tone === "later" ? { tone: "later", words: `After the ${raw[index - 1].name.toLowerCase()}` }
      : part.state;
    return { id: part.id, name: part.name, what: part.what, ...shown, ...(part.working ? { working: true } : {}) };
  });

  const content = presenceContent(input.artifacts, castKey);
  const people: FilmRefItem[] = story.characters.map((person) => ({
    kind: "person", key: person.libraryId ?? person.name, name: person.name, line: person.role, libraryId: person.libraryId ?? null,
    state: personState(cast, person.libraryId ?? null, content, input.assets),
  }));
  /* THE PLACES THE FILM IS MADE IN ARE THE LOOK'S (owner, 2026-12-04: "shouldnt there be 4 spring summer fall winter places"). A story
     told in seasons names two spots and the look makes four places of them; this listed the two, matched to nothing. */
  const look = (input.artifacts ?? []).find((entry) => entry.kind === "film.look" && entry.status === "accepted");
  /* Read plainly: the look's own parser is the server's. */
  const chosen = look?.content as { chosen?: unknown; pitches?: readonly { letter: string; places: readonly { id: string; name: string; oneLine: string; locationId?: string }[] }[] } | undefined;
  const pitch = chosen?.pitches?.find((entry) => entry.letter === chosen.chosen) ?? null;
  const filmed = pitch && story.locations.some((place) => !pitch.places.some((entry) => entry.id === pitchPlaceId(place.name)))
    ? pitch.places.map((place) => ({ name: place.name, description: place.oneLine, libraryId: place.locationId, key: place.id }))
    : story.locations.map((place) => ({ ...place, key: filmPlaceKey(place.name) }));
  const placeItems: FilmRefItem[] = filmed.map((place) => {
    const keyName = place.key;
    const key = placeKeys.find((entry) => entry.key === keyName);
    const locationId = boundLocation(input.artifacts, key);
    return { kind: "place", key: keyName, name: place.name, line: place.description, libraryId: place.libraryId ?? null, locationId,
      state: placeState(keyState(key, staleDrafts), cast, place.libraryId ?? null, place.name, input.assets, locationId ? input.locationNames?.[locationId] ?? null : null, !!locationId) };
  });
  const things = (content?.nonPerson ?? []).map((thing) => ({ name: thing.name,
    line: thing.renderedAs ? `Drawn as ${/^(a|an|the)\s/i.test(thing.renderedAs.trim()) ? thing.renderedAs.trim() : `a ${thing.renderedAs.trim()}`}` : "An object, not a person" }));
  return { parts, people, places: placeItems, things };
}

const REST_WORDS: Partial<Record<KeyState, string>> = { working: "the Director is writing the next", draft: "the next waits for you to read it",
  ready: "the next is ready to write", failed: "the next didn't finish", "stale-draft": "one is out of date", "stale-accepted": "one is out of date" };
function placesWords(state: KeyState, states: readonly KeyState[]): FilmRefState {
  const done = states.filter((entry) => entry === "accepted").length;
  if (states.length > 1 && done > 0 && done < states.length) return { tone: PART_WORDS[state].tone, words: `${done} of ${states.length} accepted · ${REST_WORDS[state] ?? PART_WORDS[state].words.toLowerCase()}` };
  return PART_WORDS[state];
}

/** The library location a place's version binds (its accepted version, else its newest draft); null when none is chosen. */
function boundLocation(artifacts: Parameters<typeof filmReferencesView>[0]["artifacts"], key: PlanningStageKeyRow | undefined): string | null {
  if (!key) return null;
  const ids = key.acceptedId ? [key.acceptedId] : [...key.draftIds];
  const found = (artifacts ?? []).filter((entry) => entry.kind === "film.design.place" && ids.includes(entry.id)).sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
  const id = (found?.content as { locationId?: unknown } | null | undefined)?.locationId;
  return typeof id === "string" && id ? id : null;
}

/**
 * THE PLANNED VIEWS ARE PICTURES TOO (owner's film, 2026-11-18: Pictures said "Nothing new to draw: all from your
 * library" while four planned views waited to be drawn). Once the people and places need nothing, the part is the views:
 * done when every planned place has at least one view in the film beyond its wide (2026-11-18).
 */
function withViews(state: FilmRefState, rows: readonly FilmPlaceViewsRow[] | null | undefined): FilmRefState {
  const open = (rows ?? []).filter((row) => FILM_PLACE_VIEWS_OPEN.has(row.state));
  if (state.tone !== "done" || !open.length) return state;
  /* A place's own picture comes before its views (2026-11-19). */
  const unpictured = open.filter((row) => row.state === "picture").length;
  if (unpictured) return { tone: "now", words: `${unpictured} place${unpictured === 1 ? " needs its picture" : "s need their pictures"} drawn` };
  if (open.some((row) => row.state === "picture-drawing")) return { tone: "now", words: "Drawing your places' pictures" };
  if (open.some((row) => row.state === "drawing")) return { tone: "now", words: "Drawing more angles of your places" };
  const toDraw = open.filter((row) => row.state === "draw").length;
  if (toDraw) return { tone: "now", words: `${toDraw} place${toDraw === 1 ? "" : "s"} need${toDraw === 1 ? "s" : ""} views drawn` };
  return { tone: "now", words: "Drawn: pick the views for your film" };
}

function picturesState(reading: DirectorAssetReading | null | undefined, assets: DirectorAssetReading | null, written: boolean, fromLibrary: boolean): FilmRefState {
  if (reading?.carryForwardArtifactId || reading?.completedHandoff) return { tone: "done", words: "Picked and kept" };
  if (!written) return { tone: "later", words: "After the new angles" };
  if (fromLibrary) return { tone: "done", words: "Nothing new to draw: all from your library" };
  const asked = [...(assets?.cards ?? []).flatMap((card) => card.candidates), ...(assets?.variants ?? []).flatMap((variant) => variant.candidates)];
  if (asked.some((row) => row.status === "queued" || row.status === "rendering")) return { tone: "now", words: "Being drawn" };
  if (asked.some((row) => row.status === "completed")) return { tone: "now", words: "Drawn: pick one of each" };
  return { tone: "now", words: "Ready to draw" };
}

interface PresenceContent { readonly people?: readonly { readonly characterId?: string | null; readonly form?: string }[]; readonly nonPerson?: readonly { readonly name: string; readonly renderedAs?: string }[] }
/** The cast this key holds now: its accepted version, else its newest draft. */
function presenceContent(artifacts: Parameters<typeof filmReferencesView>[0]["artifacts"], key: PlanningStageKeyRow | undefined): PresenceContent | null {
  if (!key) return null;
  const ids = key.acceptedId ? [key.acceptedId] : [...key.draftIds];
  const found = (artifacts ?? []).filter((entry) => entry.kind === "film.design.presence" && ids.includes(entry.id)).sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
  const content = found?.content;
  return content && typeof content === "object" ? content as PresenceContent : null;
}

function personState(cast: KeyState, libraryId: string | null, content: PresenceContent | null, assets: DirectorAssetReading | null | undefined): FilmRefState {
  const variant = libraryId ? (assets?.variants ?? []).find((entry) => entry.sourceCharacterId === libraryId) : undefined;
  const current = !assets?.error;
  if (variant && current) {
    if (variant.officialId) return { tone: "done", words: `Drawn version picked: ${variant.name}` };
    if (variant.candidates.some((row) => row.status === "queued" || row.status === "rendering")) return { tone: "now", words: `Being drawn as ${variant.name}` };
    if (variant.candidates.some((row) => row.status === "completed")) return { tone: "now", words: "Drawn: pick one" };
    return { tone: "now", words: `Needs a ${variant.family} version for this look` };
  }
  if (cast === "accepted") return { tone: "done", words: libraryId ? "In the cast, as in your library" : "In the cast" };
  if (cast === "working") return { tone: "now", words: "The Director is writing the cast" };
  if (cast === "draft") return { tone: "now", words: "In the cast draft: read it above" };
  if (cast === "stale-draft" || cast === "stale-accepted") return { tone: "attention", words: "The cast is out of date: write it again above" };
  const named = content?.people?.some((entry) => entry.characterId === libraryId);
  return { tone: "later", words: named ? "Named in the cast" : libraryId ? "From your library; the cast is written next" : "The cast is written next" };
}

function placeState(state: KeyState, cast: KeyState, libraryId: string | null, name: string, assets: DirectorAssetReading | null | undefined, keptAs: string | null, bound: boolean): FilmRefState {
  const card = !assets?.error ? (assets?.cards ?? []).find((entry) => entry.kind === "place" && entry.name.trim().toLowerCase() === name.trim().toLowerCase()) : undefined;
  if (card?.officialId) return { tone: "done", words: "Picture picked" };
  if (card && card.candidates.some((row) => row.status === "queued" || row.status === "rendering")) return { tone: "now", words: "Being drawn" };
  if (card && card.candidates.some((row) => row.status === "completed")) return { tone: "now", words: "Drawn: pick one" };
  if (state === "accepted") return { tone: "done", words: bound ? `Written · kept as ${keptAs ?? "a location in your library"}` : libraryId ? "Written, on your library place" : "Written; drawn after the props" };
  if (state === "working") return { tone: "now", words: "The Director is writing it" };
  if (state === "draft") return { tone: "now", words: "Written, waiting for you to read it" };
  if (state === "stale-draft" || state === "stale-accepted") return { tone: "attention", words: "Out of date: written again after the cast" };
  if (state === "failed") return { tone: "attention", words: "Didn't finish" };
  if (cast !== "accepted") return { tone: "later", words: libraryId ? "From your library; written after the cast" : "New to this film; written after the cast" };
  return { tone: "later", words: libraryId ? "From your library; ready to write" : "New to this film; ready to write" };
}
