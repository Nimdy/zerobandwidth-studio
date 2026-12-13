/**
 * WHAT A CORRECTION CHANGED, AND WHETHER IT WAS ASKED FOR (wave 2 corr-2, 2026-11-24; the owner's emphasis: "Director
 * corrections stay scoped to what the artist asked for, and the artist can see exactly what changed").
 *
 * The evaluation of 2026-11-23 counted each correction's reach by hand, with an index-path leaf diff of `content`. That
 * count includes what code derives (a shot list's 923 leaves hold its composed `preview`), shifts every later element
 * when one is removed, cannot see a sentence inside a paragraph and does not know what was asked. This is the one owner
 * of that question, and what it returns is SHOWN TO THE ARTIST, so two rules hold throughout:
 *
 * - THE ARTIST NEVER SEES AN INTERNAL ID, SLUG, KEY OR ENUM VALUE. Every field is read through one closed table of
 *   artist words per stage (`STAGE_TABLES`): its label, and how its value can be said. An id is said through a name
 *   (a person's, a place's, a facet's, a library location's) or, when no name resolves, as what kind of thing changed
 *   ("a different place was chosen"). A field the table does not know is "another detail", and its value is not shown.
 * - UNSURE IS "UNKNOWN", NEVER A FALSE "NOT ASKED FOR". Only a correction (a pass that recorded the version it revised,
 *   which every Director correction has done since corr-1) gets asked-for marks, and only when its note's target can be
 *   read: a Fix's checks placed in the version, or the shots, scenes, places, people, props and looks a typed note names.
 *   A pass that read no version (a continuation, a stale refresh, an earlier correction the record cannot tell from
 *   one), Update's carry-forward and a note naming nothing carry no marks.
 *
 * What code derives is never counted, each exclusion cited to its type's own documentation; list elements are aligned
 * by identity, never by index; text is read sentence by sentence. Pure and client-safe: the server's question, the card,
 * the panel and the GET-only replay (`scripts/revision-scope.mjs`) read these functions.
 */
import { FILM_FIX_NOTE_HEAD } from "@/lib/projects/planning/film-fix-note";
import { storyboardSketchSettingLabel } from "@/lib/projects/storyboard-board-types";

export interface RevisionCount { readonly changed: number; readonly total: number }
/** How a change is shown: a word diff of `before`/`after`, `before` → `after`, or only that it changed (`note`). */
export type RevisionShow = "words" | "value" | "changed";
export interface RevisionChange {
  /** The aligned path from the version's root: internal, for tests and the replay, never shown. */
  readonly path: string;
  /** The field in the artist's words ("Set-up 1A · looks toward"); "" when the part itself is the field. */
  readonly label: string;
  readonly show: RevisionShow;
  /** Words the artist can read, for `words` and `value`; null otherwise. */
  readonly before: string | null;
  readonly after: string | null;
  /** For `changed`: what changed, in plain words ("a different place was chosen"). */
  readonly note: string | null;
  /** Asked for, not asked for, or null when there is no readable target (or nothing was asked). */
  readonly inTarget: boolean | null;
}
export interface RevisionUnit {
  /** Internal ("shots:4", "scenes:s1|hall", "field:paragraph"), never shown. */
  readonly id: string;
  /** In the artist's words: "Shot 5", "Scene 2 · Lake Jetty", "Facet · the steel door", "The place's words". */
  readonly label: string;
  /** The same inside a sentence: lower case, a name excepted ("shot 5", "the place's words", "Mara"). */
  readonly phrase: string;
  /** All its changes asked for (true), any of them not (false), or null. */
  readonly inTarget: boolean | null;
  readonly changes: readonly RevisionChange[];
  /** Changes of this part left off by `capRevisionScope`. */
  readonly moreChanges: number;
  /** Sentences of its changed text fields (ids and enums never count). */
  readonly sentences: RevisionCount;
}
/**
 * What kind of pass wrote the version: a `correction` (it recorded the version it revised), the artist's `edit`, Update's
 * `carried` forward copy, or a `fresh` pass that read no earlier version. Only a correction is read against a target.
 */
export type RevisionPass = "correction" | "edit" | "carried" | "fresh";
export interface RevisionScope {
  readonly schema: "revision-scope-v2";
  readonly stage: string;
  readonly pass: RevisionPass;
  /**
   * `fix`: the Director's Fix, targeted by its own checks. `named`: a typed note's named parts. `edit`: the artist's own
   * edit, every change of which is theirs. `none`: not a correction, nothing was asked. `unknown`: a correction whose
   * target cannot be read.
   */
  readonly target: { readonly kind: "fix" | "named" | "edit" | "none" | "unknown"; readonly units: readonly string[] };
  /** The units that changed: the ones not asked for first, then unknown, then asked for. */
  readonly units: readonly RevisionUnit[];
  /** Changed units left off by `capRevisionScope`. */
  readonly moreUnits: number;
  readonly counts: {
    readonly fields: RevisionCount;
    readonly sentences: RevisionCount;
    readonly units: RevisionCount;
    /** Changed units outside the target; null unless the target was read (and 0 for the artist's own edit). */
    readonly outsideTarget: number | null;
  };
  /** Furniture the earlier version's words named that no sentence of this version names. */
  readonly lostFurniture: readonly string[];
  /** Blocking set-ups that were anchored to a part of the place and no longer are. */
  readonly unanchoredSetups: readonly string[];
}
/** Names an id is said through. Every map is optional: an id with no name is said as what kind of thing it is. */
export interface RevisionNames {
  /** Planning place key → the place's name. */
  readonly places?: Readonly<Record<string, string>>;
  /** Character id → the person's name. */
  readonly cast?: Readonly<Record<string, string>>;
  /** `${placeKey}${FACET_PART}${facetId}` (and the facet id alone when only one place has it) → what the facet shows. */
  readonly facets?: Readonly<Record<string, string>>;
  /** Library location id → its name. */
  readonly locations?: Readonly<Record<string, string>>;
  /** Palette group id → its colours. */
  readonly palettes?: Readonly<Record<string, string>>;
  /** Prop id → its words. */
  readonly props?: Readonly<Record<string, string>>;
  /** Dialogue line id → its words. */
  readonly lines?: Readonly<Record<string, string>>;
  /** The zones a place's things stand in, by their furniture phrase (a zone's id is that phrase); read from the versions themselves. */
  readonly zones?: readonly string[];
}
export interface RevisionScopeOptions {
  /** The note of the pass that wrote the proposal (the Fix's own note, or the artist's words). */
  readonly note?: string | null;
  /** Default `correction`. */
  readonly pass?: RevisionPass;
  /** The findings recorded on the version being revised: a Fix's target is what they found. */
  readonly findings?: readonly unknown[] | null;
  readonly names?: RevisionNames;
}

type Json = Record<string, unknown>;
const object = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const FACET_PART = "\u001f";

/* ── identity ─────────────────────────────────────────────────────────────── */

/**
 * The identity of a list element: the first of these keys it has. A blocking scene is one place of a Director scene,
 * and a Director scene that spans two places is listed once per place (takes 4 and 6), so a scene with a place is its
 * Director scene AT that place. When the first key still repeats in a list, the next key the element has is added; a
 * list whose elements are still not unique is aligned by position. A timing's scenes are keyed by `sceneId`, a
 * blocking zone by its furniture (its id is the furniture phrase itself, `FilmBlockingZoneV1`).
 */
const IDENTITY_KEYS = ["slot", "directorSceneId", "sceneId", "characterId", "placeId", "letter", "id", "name", "furniture"] as const;
/** The evaluation's own alignment (`revisionEvaluationCounts`), unchanged since its counts were reproduced. */
const EVALUATION_IDENTITY_KEYS = ["slot", "directorSceneId", "characterId", "placeId", "letter", "id", "name"] as const;
const PART = "\u001f";
const present = (value: Json, key: string) => typeof value[key] === "string" || typeof value[key] === "number";
function identityOf(value: unknown, keysOrder: readonly string[], width = 1): string | null {
  if (!object(value)) return null;
  const first = keysOrder.find((key) => present(value, key));
  if (!first) return null;
  const keys: string[] = first === "directorSceneId" && typeof value.placeId === "string" ? [first, "placeId"] : [first];
  const next = width > keys.length ? keysOrder.find((key) => !keys.includes(key) && present(value, key)) : undefined;
  if (next) keys.push(next);
  return keys.map((key) => `${key}=${value[key]}`).join(PART);
}
function listKeys(list: readonly unknown[], keysOrder: readonly string[] = IDENTITY_KEYS): string[] | null {
  for (const width of [1, 2]) {
    const keys = list.map((entry) => identityOf(entry, keysOrder, width));
    if (keys.every((key) => key !== null) && new Set(keys).size === keys.length) return keys as string[];
  }
  return null;
}
/** "directorSceneId=s1<PART>placeId=hall" → "s1|hall": a unit's own key. */
const unitKey = (identity: string) => identity.split(PART).map((part) => part.slice(part.indexOf("=") + 1)).join("|");
function listUnits(name: string, list: readonly unknown[], keysOrder: readonly string[] = IDENTITY_KEYS): string[] {
  const keys = listKeys(list, keysOrder);
  return list.map((_entry, index) => keys ? `${name}:${unitKey(keys[index])}` : `field:${name}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/* ── sentences ────────────────────────────────────────────────────────────── */

export function revisionSentences(text: string): string[] {
  const flat = text.trim();
  return flat ? flat.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.trim()) : [];
}
function commonLength(a: readonly string[], b: readonly string[]): number {
  const row = new Array<number>(b.length + 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    let diagonal = 0;
    for (let j = 0; j < b.length; j++) {
      const above = row[j + 1];
      row[j + 1] = a[i] === b[j] ? diagonal + 1 : Math.max(row[j + 1], row[j]);
      diagonal = above;
    }
  }
  return row[b.length];
}
function sentenceChange(before: unknown, after: unknown): RevisionCount {
  if (typeof before !== "string" && typeof after !== "string") return { changed: 0, total: 0 };
  const a = typeof before === "string" ? revisionSentences(before) : [], b = typeof after === "string" ? revisionSentences(after) : [];
  const total = Math.max(a.length, b.length);
  return { changed: total - commonLength(a, b), total };
}

/* ── the closed table of artist words ─────────────────────────────────────── */

/**
 * How a field's value can be said. `text` is prose (word diff, sentences counted, a Fix's flagged word is looked for in
 * it); `phrase` and `list` are short words (word diff, flagged words looked for, no sentence count); every other kind is
 * said through a name or a word table, or only as changed. `hidden` is never shown, only that it changed.
 */
type Kind = "text" | "phrase" | "list" | "number" | "flag" | "enum" | "letter" | "setup" | "place" | "places" | "cast" | "casts"
  | "facet" | "location" | "palette" | "props" | "lines" | "zone" | "prop" | "zoneOrCast" | "zoneCastOrProp" | "hidden";
interface Spec { readonly label: string; readonly kind: Kind; readonly values?: Readonly<Record<string, string>> }
const DERIVED = "derived" as const;
/** `rest`: what an unlisted field inside this object is called; `group`: what the object itself is called. */
type Entry = Spec | typeof DERIVED | { readonly rest: Spec; readonly group: string };
interface Ctx { readonly names: RevisionNames; readonly index: number }
type Namer = (element: Json, ctx: Ctx) => string;
interface Table {
  /** The path every unit lives under ("plan." for a shot list). */
  readonly root: string;
  /** By shape: the path with every list element written `[]` ("scenes[].setups[].toward"). */
  readonly fields: ReadonlyMap<string, Entry>;
  /** Code's whole subtrees, by shape. */
  readonly derived: readonly RegExp[];
  /** A unit's name, by its top-level list's shape ("scenes[]"). */
  readonly units: ReadonlyMap<string, Namer>;
  /** A nested element's name, by its list's shape ("scenes[].setups[]"). */
  readonly elements: ReadonlyMap<string, Namer>;
}
const ANOTHER: Spec = { label: "another detail", kind: "hidden" };
const s = (label: string, kind: Kind, values?: Readonly<Record<string, string>>): Spec => values ? { label, kind, values } : { label, kind };
const rest = (label: string, group = label): { readonly rest: Spec; readonly group: string } => ({ rest: s(label, "hidden"), group });
function table(root: string, fields: Readonly<Record<string, Entry>>, units: Readonly<Record<string, Namer>> = {}, elements: Readonly<Record<string, Namer>> = {},
  derived: readonly RegExp[] = []): Table {
  return { root, fields: new Map(Object.entries(fields)), derived, units: new Map(Object.entries(units)), elements: new Map(Object.entries(elements)) };
}
const named = (map: Readonly<Record<string, string>> | undefined, id: unknown) => typeof id === "string" || typeof id === "number" ? map?.[String(id)] ?? null : null;
const SIDE = { left: "from the left", right: "from the right" } as const;
const SETTING = { interior: "inside", exterior: "outside" } as const;
const PRESENCE = { none: "nobody", anonymous: "someone unnamed", cast: "one of the cast", ensemble: "several of the cast" } as const;
const SIZE = { wide: "wide", medium: "medium", close: "close", detail: "detail", fill: "fill", open: "open", overhead: "overhead" } as const;
const sketchValues = (setting: "medium" | "engine" | "fidelity" | "figures", ids: readonly string[]) =>
  Object.fromEntries(ids.flatMap((id) => { const label = storyboardSketchSettingLabel(setting, id); return label ? [[id, label]] : []; }));

/**
 * The place's design (`PlaceV1`, director-types.ts; `FilmPlaceV1` drops `allowedSections` and adds `allowedSceneIds`). Its
 * `id`, `kind` and the scenes it is allowed in are bookkeeping, not parts the artist revises (fix round, finding 7).
 */
const PLACE = table("", {
  id: DERIVED, kind: DERIVED, allowedSceneIds: DERIVED, allowedSections: DERIVED,
  name: s("name", "phrase"), paragraph: s("the place's words", "text"), practicalLights: s("lights in the picture", "list"),
  furniture: s("furniture", "list"), timeOfDay: s("time of day", "phrase"), paletteGroupId: s("palette", "palette"),
  surfaces: s("ground", "list"), locationId: s("library location", "location"), setting: s("inside or outside", "enum", SETTING),
  "facets[].id": DERIVED, "facets[].subject": s("what it shows", "phrase"), "facets[].paragraph": s("its words", "text"),
  "passages[].placeId": DERIVED, "passages[].through": s("through", "phrase"),
}, {
  "facets[]": (facet, ctx) => `Facet · ${typeof facet.subject === "string" && facet.subject.trim() ? facet.subject.trim() : `part ${ctx.index + 1}`}`,
  "passages[]": (passage, ctx) => named(ctx.names.places, passage.placeId) ? `The way through to ${named(ctx.names.places, passage.placeId)}` : `A way through to another place`,
});

/** The style (`DesignStyleV1`, director-types.ts). Piece rules other than those named are "another rule". */
const STYLE = table("", {
  world: s("the world", "text"), lightLaw: s("the light", "text"), grade: s("the grade", "text"), formatTags: s("format words", "phrase"),
  treatment: s("treatment", "phrase"), styleName: s("the look's name", "phrase"),
  "paletteGroups[].id": DERIVED, "paletteGroups[].names": s("colours", "list"), "paletteGroups[].groupPhrase": s("its colours in words", "text"),
  "paletteGroups[].finishSentence": s("its finish", "text"),
  pieceRules: rest("another rule", "piece rules"), "pieceRules.maxPeoplePerShot": s("people in a shot, at most", "number"),
  "pieceRules.allowLettering": s("lettering allowed", "flag"), "pieceRules.actionsAllowed": s("actions allowed", "list"),
  "pieceRules.actionsForbidden": s("actions ruled out", "list"), "pieceRules.moodsForbidden": s("moods ruled out", "list"),
  "pieceRules.imageryForbidden": s("imagery ruled out", "list"),
  sketch: rest("another sketch setting", "the sketch"),
  "sketch.medium": s("medium", "enum", sketchValues("medium", ["graphite", "graphite-spot-colour", "luminous-line", "colour-illustration", "zb-filament", "storyboard-pencil", "ink-marker", "blue-line-rough", "charcoal-thumbnail"])),
  "sketch.engine": s("sketch engine", "enum", sketchValues("engine", ["quick", "reference", "flux2-klein", "flux2-klein-base", "z-image-base"])),
  "sketch.fidelity": s("detail", "enum", sketchValues("fidelity", ["loose", "drawn", "rendered"])),
  "sketch.figures": s("figures", "enum", sketchValues("figures", ["people", "silhouettes", "wisps"])),
  pacing: rest("pacing"), lightArc: rest("the light arc"),
}, {
  "paletteGroups[]": (group, ctx) => `Palette · ${Array.isArray(group.names) && group.names.length ? group.names.join(", ") : `group ${ctx.index + 1}`}`,
});

/**
 * The cast design (`PresenceV1`, director-types.ts). A wardrobe's `origin` and confirmation say who wrote and checked it
 * (`PresenceWardrobeV1`): bookkeeping, not the wardrobe.
 */
const PRESENCE_TABLE = table("", {
  embodiment: s("how the cast is drawn", "hidden"),
  "people[].characterId": DERIVED, "people[].pronoun": s("pronoun", "enum", { he: "he", she: "she", they: "they", it: "it" }),
  "people[].form": s("drawn as", "phrase"), "people[].wardrobe": rest("wardrobe"),
  "people[].wardrobe.text.upper": s("wardrobe, upper body", "text"), "people[].wardrobe.text.full": s("wardrobe, full figure", "text"),
  "people[].wardrobe.text.hand": s("wardrobe, hands", "text"), "people[].wardrobe.text.back": s("wardrobe, from behind", "text"),
  "people[].wardrobe.origin": DERIVED, "people[].wardrobe.confirmedBy": DERIVED, "people[].relativeScale": s("height", "phrase"),
  "people[].sections": DERIVED, "people[].embodiment": s("how they are drawn", "hidden"),
  "nonPerson[].name": DERIVED, "nonPerson[].renderedAs": s("drawn as", "phrase"), "nonPerson[].phrases": s("its words", "list"),
}, {
  "people[]": (person, ctx) => named(ctx.names.cast, person.characterId) ?? `Person ${ctx.index + 1}`,
  "nonPerson[]": (thing, ctx) => typeof thing.name === "string" && thing.name.trim() ? thing.name.trim() : `Figure ${ctx.index + 1}`,
});

/** The recurring props (`PropV1`, director-types.ts). */
const PROPS = table("", {
  "props[].id": DERIVED, "props[].phrase": s("its words", "phrase"), "props[].sizeAnchor": s("its size", "phrase"),
  "props[].allowedPlaceIds": s("where it may appear", "places"), "props[].maxShare": s("how often, at most", "number"),
  "props[].kind": s("kind", "enum", { object: "an object", light: "a light" }),
  "props[].nearHead": s("near a face", "enum", { never: "never near a face", allowed: "may be near a face" }),
  "props[].carried": s("carried by a person", "flag"),
}, { "props[]": (prop, ctx) => typeof prop.phrase === "string" && prop.phrase.trim() ? capital(prop.phrase.trim()) : `Prop ${ctx.index + 1}` });

/**
 * The location angles (`FilmAnglesV1`, film-angles.ts). An angle's `instruction` is "Composed by code from the measured
 * wording, never written by the planner"; its id is its place and kind.
 */
const ANGLE_KIND = { side: "side view", closer: "closer view", reverse: "reverse view", wide: "wide view" } as const;
const ANGLES = table("", {
  version: DERIVED, "places[].placeId": DERIVED, "places[].angles[].id": DERIVED, "places[].angles[].instruction": DERIVED,
  "places[].angles[].kind": s("kind", "enum", ANGLE_KIND), "places[].angles[].toward": s("looks toward", "phrase"),
  "places[].angles[].from": s("from", "enum", SIDE), "places[].angles[].facetId": s("part of the place", "facet"),
  "places[].angles[].why": s("why", "text"), "places[].recommended.shots": s("the Director's count of shots here", "number"),
  "places[].recommended.views": s("the views it needs", "number"), "places[].recommended.why": s("why that count", "text"),
}, { "places[]": (place, ctx) => named(ctx.names.places, place.placeId) ?? `Place ${ctx.index + 1}` }, {
  "places[].angles[]": (angle, ctx) => `${ANGLE_KIND[angle.kind as keyof typeof ANGLE_KIND] ?? `view ${ctx.index + 1}`}${SIDE[angle.from as keyof typeof SIDE] ? ` ${SIDE[angle.from as keyof typeof SIDE]}` : ""}`,
});

/**
 * The look (`FilmLookV1`, film-look-types.ts; `PitchPlaceV1` and `PitchPaletteEntryV1`, look-types.ts): a pitch place's
 * `id` is "Code-assigned from the name", a palette colour's `hex` is "Looked up by code; never written by the brain".
 */
const LOOK = table("", {
  version: DERIVED, chosen: s("the chosen look", "letter"), "pitches[].letter": DERIVED,
  "pitches[].title": s("title", "phrase"), "pitches[].logline": s("logline", "text"), "pitches[].idea": s("idea", "text"),
  "pitches[].visualLaw": s("visual rule", "text"), "pitches[].worldSentence": s("world", "text"), "pitches[].anchors": s("anchors", "list"),
  "pitches[].places[].id": DERIVED, "pitches[].places[].name": s("name", "phrase"), "pitches[].places[].oneLine": s("in one line", "text"),
  "pitches[].places[].kind": s("kind", "hidden"), "pitches[].places[].timeOfDay": s("time of day", "phrase"),
  "pitches[].places[].paletteGroup": s("palette", "hidden"), "pitches[].places[].scale": s("scale", "hidden"),
  "pitches[].places[].locationId": s("library location", "location"), "pitches[].places[].setting": s("inside or outside", "enum", SETTING),
  "pitches[].palette[].name": DERIVED, "pitches[].palette[].hex": DERIVED, "pitches[].palette[].role": s("role", "phrase"),
  "pitches[].palette[].group": s("palette group", "hidden"), "pitches[].medium.family": s("kind of medium", "hidden"),
  "pitches[].medium.phrase": s("medium", "phrase"), "pitches[].capture": s("capture", "phrase"), "pitches[].styleId": s("library style", "hidden"),
  "pitches[].styleName": s("style name", "phrase"), "pitches[].castForm": s("how the cast appears", "hidden"),
  "pitches[].cast[].characterId": s("who", "cast"), "pitches[].cast[].form": s("drawn as", "phrase"), "pitches[].cast[].why": s("why", "text"),
  "pitches[].cast[].needs": s("needs", "phrase"),
  "pitches[].story[].sceneId": DERIVED, "pitches[].story[].intention": s("intention", "text"), "pitches[].story[].placeIds": s("places", "places"),
  "pitches[].keyFrames[].title": s("title", "phrase"), "pitches[].keyFrames[].sceneId": DERIVED, "pitches[].keyFrames[].sectionIndex": DERIVED,
  "pitches[].keyFrames[].placeId": s("place", "place"), "pitches[].keyFrames[].presence": s("who is in it", "enum", PRESENCE),
  "pitches[].keyFrames[].characterId": s("who", "cast"), "pitches[].keyFrames[].characterIds": s("who", "casts"),
  "pitches[].keyFrames[].size": s("size", "enum", SIZE), "pitches[].keyFrames[].words": s("its words", "text"),
  "pitches[].risks[].what": s("what", "text"), "pitches[].risks[].axis": s("kind of risk", "hidden"),
}, { "pitches[]": (pitch) => `Look ${typeof pitch.letter === "string" ? pitch.letter : ""}`.trim() }, {
  "pitches[].places[]": (place, ctx) => typeof place.name === "string" && place.name.trim() ? place.name.trim() : `place ${ctx.index + 1}`,
  "pitches[].palette[]": (entry, ctx) => typeof entry.name === "string" && entry.name.trim() ? `the colour ${entry.name.trim()}` : `colour ${ctx.index + 1}`,
  "pitches[].cast[]": (member, ctx) => named(ctx.names.cast, member.characterId) ?? (typeof member.needs === "string" && member.needs.trim() ? member.needs.trim() : `person ${ctx.index + 1}`),
  "pitches[].story[]": (_story, ctx) => `scene ${ctx.index + 1}`,
  "pitches[].keyFrames[]": (_frame, ctx) => `key frame ${ctx.index + 1}`,
  "pitches[].risks[]": (_risk, ctx) => `risk ${ctx.index + 1}`,
});

/**
 * The Film notes (`FilmNotesV1`, film-types.ts): the "Immutable raw source", its hash and every source span are the
 * reading's bookkeeping; what the Director reads is the scenes, who speaks each line and what is unresolved.
 */
const NOTES = table("", {
  version: DERIVED, source: DERIVED, "scenes[].id": DERIVED, "scenes[].order": DERIVED, "scenes[].source": DERIVED, "scenes[].heading": DERIVED,
  "scenes[].duration": rest("its declared length"), "scenes[].dialogue[].id": DERIVED, "scenes[].dialogue[].sceneId": DERIVED,
  "scenes[].dialogue[].speaker": DERIVED, "scenes[].dialogue[].spoken": DERIVED, "scenes[].dialogue[].speakerText": s("speaker", "phrase"),
  "scenes[].dialogue[].text": s("words", "phrase"), "scenes[].dialogue[].characterId": s("spoken by", "cast"),
  "ambiguities[].id": DERIVED, "ambiguities[].status": DERIVED, "ambiguities[].spans": DERIVED, "ambiguities[].code": s("kind", "hidden"),
  "ambiguities[].reason": s("why", "text"),
}, {
  "scenes[]": (scene, ctx) => `Scene ${typeof scene.order === "number" ? scene.order : ctx.index + 1}`,
  "ambiguities[]": (_question, ctx) => `Open question ${ctx.index + 1}`,
}, { "scenes[].dialogue[]": (_line, ctx) => `line ${ctx.index + 1}` });

/**
 * The scene timing (`FilmScenePlanV1`, film-plan.ts). `planResult` derives the totals, each scene's number, start and
 * frames, each shot's start, the status and the conflicts, and binds the clock, cast policy and target; a scene's
 * `sequences` take their first shot from the counts before them and their id from code (`FilmPlanSequenceV1`). The
 * Director answers each scene's timing, intention and shots (their frames, place and intention) and its sequences.
 */
const SCENES = table("", {
  version: DERIVED, clock: DERIVED, castPolicy: DERIVED, target: DERIVED, totalFrames: DERIVED, status: DERIVED, conflicts: DERIVED,
  "scenes[].sceneId": DERIVED, "scenes[].sceneNumber": DERIVED, "scenes[].startFrame": DERIVED, "scenes[].durationFrames": DERIVED,
  "scenes[].timing.origin": s("where its length comes from", "enum", { declared: "your story", proposed: "the Director's proposal", unresolved: "not set" }),
  "scenes[].timing.durationFrames": s("length in frames", "number"), "scenes[].timing.reason": s("why that length", "text"),
  "scenes[].timing.conversion": DERIVED, "scenes[].intention": s("intention", "text"),
  "scenes[].slots[].slot": DERIVED, "scenes[].slots[].startFrame": DERIVED, "scenes[].slots[].durationFrames": s("frames", "number"),
  "scenes[].slots[].placeId": s("place", "place"), "scenes[].slots[].intention": s("intention", "text"),
  "scenes[].sequences[].id": DERIVED, "scenes[].sequences[].firstSlot": DERIVED, "scenes[].sequences[].title": s("title", "phrase"),
  "scenes[].sequences[].intention": s("intention", "text"), "scenes[].sequences[].slotCount": s("shots", "number"),
}, {
  "scenes[]": (scene, ctx) => {
    const places = [...new Set((Array.isArray(scene.slots) ? scene.slots : []).flatMap((slot) => object(slot) ? [named(ctx.names.places, slot.placeId)] : []).filter((name): name is string => !!name))];
    return `Scene ${ctx.index + 1}${places.length ? ` · ${places.join(", ")}` : ""}`;
  },
}, {
  "scenes[].slots[]": (slot, ctx) => `its shot ${typeof slot.slot === "number" ? slot.slot + 1 : ctx.index + 1}`,
  "scenes[].sequences[]": (_sequence, ctx) => `part ${ctx.index + 1}`,
});

/**
 * The blocking (`FilmSceneBlockingV1`/`V2`, film-continuity.ts): "Code derives the scene, the place, its slots, its library
 * location and its time of day from the accepted timing and design"; a set-up's id is "Code's"; version 2's `reading`
 * and `unseen` are "Code's", and its zones are "measured, not invented" (derived from the reading). Version 1's zones
 * were the Director's own.
 */
function blockingTable(version: unknown): Table {
  const v2 = version === 2;
  return table("", {
    version: DERIVED, sceneId: DERIVED,
    "scenes[].directorSceneId": DERIVED, "scenes[].placeId": DERIVED, "scenes[].locationId": DERIVED, "scenes[].timeOfDay": DERIVED,
    "scenes[].firstSlot": DERIVED, "scenes[].slotCount": DERIVED, "scenes[].reading": DERIVED, "scenes[].unseen": DERIVED,
    ...(v2 ? { "scenes[].zones": DERIVED } : { "scenes[].zones[].furniture": DERIVED, "scenes[].zones[].x": s("across", "number"), "scenes[].zones[].depth": s("depth", "number") }),
    "scenes[].axis.a": s("the line, one end", "zoneOrCast"), "scenes[].axis.b": s("the line, other end", "zoneOrCast"),
    "scenes[].cameraSide": s("the side the views keep", "enum", { near: "the near side", far: "the far side" }),
    "scenes[].setups[].id": DERIVED, "scenes[].setups[].kind": s("kind", "enum", { wide: "wide view", side: "side view", closer: "closer view" }),
    "scenes[].setups[].from": s("from", "enum", SIDE), "scenes[].setups[].toward": s("looks toward", "zone"),
    "scenes[].setups[].facetId": s("part of the place", "facet"),
    "scenes[].cast[].characterId": DERIVED, "scenes[].cast[].entry": s("comes in by", "zone"), "scenes[].cast[].exit": s("leaves by", "zone"),
    "scenes[].cast[].entryView": s("as they come in", "enum", { toward: "toward the view", away: "away from the view" }),
    "scenes[].cast[].exitView": s("as they leave", "enum", { toward: "toward the view", away: "away from the view" }),
    "scenes[].cast[].path[].slot": DERIVED, "scenes[].cast[].path[].zone": s("where they are", "zone"),
  }, {
    "scenes[]": (scene, ctx) => `Scene ${ctx.index + 1}${named(ctx.names.places, scene.placeId) ? ` · ${named(ctx.names.places, scene.placeId)}` : ""}`,
  }, {
    "scenes[].setups[]": (setup, ctx) => typeof setup.id === "string" && setup.id ? `set-up ${setup.id}` : `set-up ${ctx.index + 1}`,
    "scenes[].cast[]": (person, ctx) => named(ctx.names.cast, person.characterId) ?? `person ${ctx.index + 1}`,
    /* A path step is "by the end of shot `slot`" (`FilmBlockingPathStepV1`), numbered from 1 as the card says it. */
    "scenes[].cast[].path[]": (step, ctx) => `by shot ${typeof step.slot === "number" ? step.slot + 1 : ctx.index + 1}`,
    "scenes[].zones[]": (zone, ctx) => typeof zone.furniture === "string" && zone.furniture ? `the ${zone.furniture}` : `zone ${ctx.index + 1}`,
  });
}

/**
 * The shot list (`FilmShotProposalV1`: `{ version, plan: FilmShotPlanV1, preview }`, film-plan.ts). The `preview` is
 * composed by code; every plan field but its shots is the timing's, the blocking's or a hash; a shot's id, scene, slot,
 * start and frames are derived ("derived from its story unit and its slot", the timing's frames). Each owned line is a
 * copy of the accepted source line (`FilmPlannedDialogueV1`): the Director's answer is which lines it owns
 * (`filmShotProposalRow`'s `dialogueLineIds`), said here through the lines' own words. VERSION 2 derives from the
 * continuity "the placement, the presence, the part of the place and the camera's destination" and the place is the
 * slot's; in VERSION 1 those visual fields are the planner's answer (`filmShotProposalRow(shot, 1)` returns the visual
 * whole), so they count.
 */
function shotsTable(planVersion: unknown): Table {
  const v2 = planVersion === 2;
  const visual: Record<string, Entry> = v2
    ? { "plan.shots[].visual.placeId": DERIVED, "plan.shots[].visual.facetId": DERIVED, "plan.shots[].visual.placement": DERIVED,
      "plan.shots[].visual.presence": DERIVED, "plan.shots[].visual.motion.destination": DERIVED }
    : { "plan.shots[].visual.placeId": s("place", "place"), "plan.shots[].visual.facetId": s("part of the place", "facet"),
      "plan.shots[].visual.placement": s("where they stand in frame", "enum", { left: "left", right: "right", centre: "centre", unset: "not set" }),
      "plan.shots[].visual.presence": rest("who is in frame"), "plan.shots[].visual.presence.kind": s("who is in frame", "enum", PRESENCE),
      "plan.shots[].visual.presence.characterId": s("who", "cast"), "plan.shots[].visual.presence.characterIds": s("who", "casts"),
      "plan.shots[].visual.motion.destination": s("where the view ends", "phrase") };
  const state = (at: "start" | "end", word: string): Record<string, Entry> => ({
    [`plan.shots[].continuity.cast[].${at}.zone`]: s(`${word} at`, "zone"), [`plan.shots[].continuity.cast[].${at}.facing`]: s(`${word} facing`, "zoneOrCast"),
    [`plan.shots[].continuity.cast[].${at}.holding`]: s(`${word} holding`, "prop"), [`plan.shots[].continuity.cast[].${at}.eyeline`]: s(`${word} looking at`, "zoneCastOrProp") });
  return table("plan.", {
    "plan.shots[].id": DERIVED, "plan.shots[].sceneId": DERIVED, "plan.shots[].slot": DERIVED, "plan.shots[].startFrame": DERIVED,
    "plan.shots[].durationFrames": DERIVED, "plan.shots[].dialogue": DERIVED, "plan.shots[].title": s("title", "phrase"),
    "plan.shots[].lines": s("the lines it carries", "lines"), "plan.shots[].coverageLineIds": s("the lines it also covers", "lines"),
    "plan.shots[].visual.words": s("the picture's words", "text"), "plan.shots[].visual.action": s("what happens", "phrase"),
    "plan.shots[].visual.gazeTarget": s("where they look", "phrase"), "plan.shots[].visual.head": s("head turn", "hidden"),
    "plan.shots[].visual.frame": rest("framing"), "plan.shots[].visual.props": s("props", "props"),
    "plan.shots[].visual.motion.subject": s("what moves", "text"), "plan.shots[].visual.motion.envStems": s("what else moves", "list"),
    "plan.shots[].visual.motion.move": s("the camera's move", "text"), "plan.shots[].visual.lane": s("motion lane", "hidden"),
    "plan.shots[].visual.endFraming": rest("end framing"), ...visual,
    "plan.shots[].continuity.purpose": s("what the shot is for", "enum", { establish: "establishing", action: "action", reaction: "reaction", insert: "insert", pov: "point of view" }),
    "plan.shots[].continuity.cut": s("how it cuts", "enum", { "scene-start": "starts the scene", continuous: "continuous", "match-on-action": "match on action",
      eyeline: "on an eyeline", "cut-in": "cut in", "cut-out": "cut out", reaction: "to a reaction", "time-cut": "across time" }),
    "plan.shots[].continuity.setupId": s("set-up", "setup"), "plan.shots[].continuity.cast[].characterId": DERIVED,
    "plan.shots[].continuity.cast[].inFrame": s("in frame", "flag"), ...state("start", "starts"), ...state("end", "ends"),
  }, { "shots[]": (shot, ctx) => `Shot ${typeof shot.slot === "number" ? shot.slot + 1 : ctx.index + 1}` }, {
    "plan.shots[].continuity.cast[]": (person, ctx) => named(ctx.names.cast, person.characterId) ?? `person ${ctx.index + 1}`,
  }, [/^preview(?:\.|\[|$)/, /^version$/, /^plan\.(?!shots(?:\[|$))/]);
}

/** A story draft (`revise-story`): its title, its story, each person and place by name. */
const STORY = table("", {
  title: s("the title", "phrase"), outline: s("the story", "text"),
  "characters[].name": DERIVED, "characters[].role": s("role", "phrase"), "characters[].design": s("design", "text"),
  "locations[].name": DERIVED, "locations[].description": s("description", "text"),
}, {
  "characters[]": (person, ctx) => typeof person.name === "string" ? person.name : `Person ${ctx.index + 1}`,
  "locations[]": (place, ctx) => typeof place.name === "string" ? place.name : `Place ${ctx.index + 1}`,
});

const EMPTY = table("", {});
function tableFor(stage: string, content: unknown): Table {
  switch (stage) {
    case "film-design-place": return PLACE;
    case "film-design-style": return STYLE;
    case "film-design-presence": return PRESENCE_TABLE;
    case "film-design-props": return PROPS;
    case "film-design-angles": return ANGLES;
    case "film-look": return LOOK;
    case "film-notes": return NOTES;
    case "film-scenes": return SCENES;
    case "film-blocking": return blockingTable(object(content) ? content.version : undefined);
    case "film-shots": return shotsTable(object(content) && object(content.plan) ? content.plan.version : undefined);
    case "story": return STORY;
    default: return EMPTY;
  }
}

/** A shape's entry: its own, else the nearest enclosing `rest` or derived subtree; else "another detail". */
const parentShape = (shape: string) => shape.endsWith("[]") ? shape.slice(0, -2) : shape.includes(".") ? shape.slice(0, shape.lastIndexOf(".")) : "";
function resolve(table: Table, shape: string): Spec | typeof DERIVED {
  if (/sha256/i.test(shape) || table.derived.some((pattern) => pattern.test(shape))) return DERIVED;
  const own = table.fields.get(shape);
  if (own) return own === DERIVED ? DERIVED : "rest" in own ? own.rest : own;
  for (let at = parentShape(shape); at; at = parentShape(at)) {
    const entry = table.fields.get(at);
    if (entry === DERIVED) return DERIVED;
    if (entry && "rest" in entry) return entry.rest;
  }
  return ANOTHER;
}
const LIST_KINDS: ReadonlySet<Kind> = new Set(["list", "places", "casts", "props", "lines"]);

/* ── the artist's view of a version ───────────────────────────────────────── */

interface Leaf { readonly value: unknown; readonly shape: string }
interface View { readonly leaves: Map<string, Leaf>; readonly objects: Map<string, Json>; readonly indexes: Map<string, number> }
/**
 * A shot list's lines, as the Director answered them: the ids of the lines each shot owns (`filmShotProposalRow`), read
 * as words through the lines the list itself carries.
 */
function prepared(stage: string, content: unknown): unknown {
  if (stage !== "film-shots" || !object(content) || !object(content.plan) || !Array.isArray(content.plan.shots)) return content;
  return { ...content, plan: { ...content.plan, shots: content.plan.shots.map((shot) => object(shot) && Array.isArray(shot.dialogue)
    ? { ...shot, lines: shot.dialogue.flatMap((entry) => object(entry) && object(entry.line) && typeof entry.line.id === "string" ? [entry.line.id] : []) } : shot) } };
}
function ownLines(stage: string, content: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (stage !== "film-shots" || !object(content) || !object(content.plan) || !Array.isArray(content.plan.shots)) return out;
  for (const shot of content.plan.shots) for (const entry of object(shot) && Array.isArray(shot.dialogue) ? shot.dialogue : []) {
    if (object(entry) && object(entry.line) && typeof entry.line.id === "string" && typeof entry.line.text === "string") out[entry.line.id] = entry.line.text;
  }
  return out;
}
function viewOf(stage: string, table: Table, content: unknown): View {
  const view: View = { leaves: new Map(), objects: new Map(), indexes: new Map() };
  const walk = (value: unknown, path: string, shape: string, index: number): void => {
    if (shape && resolve(table, shape) === DERIVED) return;
    if (Array.isArray(value)) {
      const spec = resolve(table, shape);
      if (spec !== DERIVED && (LIST_KINDS.has(spec.kind) || value.every((entry) => !object(entry) && !Array.isArray(entry)) && value.length)) {
        view.leaves.set(path, { value, shape });
        return;
      }
      const keys = listKeys(value);
      value.forEach((entry, at) => walk(entry, `${path}[${keys ? keys[at] : `#${at}`}]`, `${shape}[]`, at));
    } else if (object(value)) {
      view.objects.set(path, value);
      if (index >= 0) view.indexes.set(path, index);
      for (const [key, entry] of Object.entries(value)) walk(entry, path ? `${path}.${key}` : key, shape ? `${shape}.${key}` : key, -1);
    } else if (shape) view.leaves.set(path, { value: value ?? null, shape });
  };
  walk(prepared(stage, content), "", "", -1);
  return view;
}

/** "plan.shots[slot=4].visual.words" → unit "shots:4"; its element path "plan.shots[slot=4]"; its list shape "shots[]". */
function unitOf(table: Table, path: string): { readonly id: string; readonly element: string | null; readonly listShape: string | null; readonly field: string } {
  const rest = table.root && path.startsWith(table.root) ? path.slice(table.root.length) : path;
  const match = /^([^.[]+)(?:\[([^\]]*)\])?(?:\.(.*)|(\[.*))?$/.exec(rest);
  if (!match) return { id: `field:${rest}`, element: null, listShape: null, field: "" };
  const [, name, key, tail, more] = match;
  if (key !== undefined && key.includes("=")) return { id: `${name}:${unitKey(key)}`, element: `${table.root}${name}[${key}]`, listShape: `${name}[]`, field: tail ?? more ?? "" };
  return { id: `field:${name}`, element: null, listShape: null, field: rest.slice(name.length).replace(/^\./, "") };
}

/* ── saying a value ───────────────────────────────────────────────────────── */

const join = (parts: readonly string[]) => parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
interface Said { readonly text: string }
function sayValue(spec: Spec, value: unknown, names: RevisionNames, placeId: string | null): Said | null {
  if (value === null || value === undefined) return { text: "" };
  const all = (ids: unknown, map: Readonly<Record<string, string>> | undefined): Said | null => {
    if (!Array.isArray(ids)) return null;
    const said = ids.map((id) => named(map, id));
    return said.every((name): name is string => !!name) ? { text: said.join(", ") } : null;
  };
  switch (spec.kind) {
    case "text": case "phrase": return typeof value === "string" ? { text: value.trim() } : null;
    case "list": return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? { text: (value as string[]).join(", ") } : null;
    case "number": return typeof value === "number" && Number.isFinite(value) ? { text: String(value) } : null;
    case "flag": return typeof value === "boolean" ? { text: value ? "yes" : "no" } : null;
    case "enum": return typeof value === "string" && spec.values?.[value] ? { text: spec.values[value] } : null;
    case "letter": return typeof value === "string" && /^[A-Z]$/.test(value) ? { text: `look ${value}` } : null;
    case "setup": return typeof value === "string" && /^\d+[A-Z]$/.test(value) ? { text: `set-up ${value}` } : null;
    case "place": { const name = named(names.places, value); return name ? { text: name } : null; }
    case "places": return all(value, names.places);
    case "cast": { const name = named(names.cast, value); return name ? { text: name } : null; }
    case "casts": return all(value, names.cast);
    case "facet": { const name = (placeId ? named(names.facets, `${placeId}${FACET_PART}${value}`) : null) ?? named(names.facets, value); return name ? { text: name } : null; }
    case "location": { const name = named(names.locations, value); return name ? { text: name } : null; }
    case "palette": { const name = named(names.palettes, value); return name ? { text: name } : null; }
    case "props": return all(value, names.props);
    case "lines": {
      if (!Array.isArray(value)) return null;
      const said = value.map((id) => named(names.lines, id));
      return said.every((line): line is string => !!line) ? { text: said.map((line) => `“${line}”`).join(" ") } : null;
    }
    /*
     * BY SCHEMA, NEVER BY SHAPE (fix round 3, part 1 item 1): a zone is the furniture phrase it stands for
     * (`FilmBlockingZoneV1`: "Its id is the furniture phrase itself"), said only when the version's own zones hold it; a
     * held thing is a prop id (`castState`: holding is one of the place's props); facing and the line are a zone or a
     * person, and an eyeline a zone, a person or a prop. Each is said through the table its schema names, or by kind.
     */
    case "zone": return typeof value === "string" && names.zones?.includes(value) ? { text: value } : null;
    case "prop": { const name = named(names.props, value); return name ? { text: name } : null; }
    case "zoneOrCast": case "zoneCastOrProp": {
      if (typeof value !== "string") return null;
      if (names.zones?.includes(value)) return { text: value };
      const name = named(names.cast, value) ?? (spec.kind === "zoneCastOrProp" ? named(names.props, value) : null);
      return name ? { text: name } : null;
    }
    default: return null;
  }
}
const KIND_WORDS: Partial<Record<Kind, string>> = { place: "place", cast: "person", facet: "part of the place", palette: "palette", zone: "part of the place",
  prop: "prop", zoneOrCast: "person or part of the place", zoneCastOrProp: "person, prop or part of the place" };
/** What changed, said without the value: "a different place was chosen", "a library location was linked". */
function changedNote(spec: Spec, before: unknown, after: unknown): string {
  const empty = (value: unknown) => value === null || value === undefined || Array.isArray(value) && !value.length;
  if (spec.kind === "location") return empty(before) ? "a library location was linked" : empty(after) ? "the library location link was removed" : "a different library location was linked";
  if (LIST_KINDS.has(spec.kind)) return empty(before) ? "added" : empty(after) ? "removed" : "changed";
  const thing = KIND_WORDS[spec.kind];
  if (thing) return empty(before) ? `a ${thing} was set` : empty(after) ? `the ${thing} was cleared` : `a different ${thing} was chosen`;
  return "changed";
}

/* ── the target ───────────────────────────────────────────────────────────── */

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const holds = (text: string, phrase: string) => !!phrase.trim() && new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase.trim())}(?![\\p{L}\\p{N}])`, "iu").test(text);
/* The words a flagged word or a named piece of furniture is looked for in: text and phrases, never a list of furniture
   (the list names it whether or not any sentence does) and never an id, an enum or a code field. */
const PROSE_KINDS: ReadonlySet<Kind> = new Set(["text", "phrase"]);

/** The unit an index path of the version being revised points into ("shots[1].visual.words", "facets[0].paragraph"). */
function unitAtIndexPath(table: Table, content: unknown, path: string): string | null {
  const steps = [...path.matchAll(/([A-Za-z_]\w*)|\[(\d+)\]/g)].map((match) => match[1] ?? Number(match[2]));
  const roots = table.root ? [table.root.replace(/\.$/, "").split("."), []] : [[]];
  for (const prefix of roots) {
    let at: unknown = content;
    for (const step of prefix) at = object(at) ? at[step] : undefined;
    let name: string | null = null;
    for (const [index, step] of steps.entries()) {
      if (typeof step === "number") {
        if (!Array.isArray(at) || name === null) break;
        return listUnits(name, at)[step] ?? `field:${name}`;
      }
      if (index === 0) { if (!object(at) || !(step in at)) break; }
      if (!object(at)) break;
      name ??= step;
      at = at[step];
      if (index === steps.length - 1 || typeof steps[index + 1] !== "number") return `field:${name}`;
    }
  }
  return null;
}
/**
 * The zones a version lays out, by their furniture phrase (`FilmBlockingZoneV1`, whose id is the phrase), with the
 * furniture its picture does not show (`unseen`) and a place's own furniture: what a zone field may name. A blocking's
 * own scenes hold them, and a shot list carries the blocking it was planned from (`plan.blocking`). Never a line's ends,
 * which may be people.
 */
function zonesOf(content: unknown): string[] {
  const out = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { for (const entry of value) walk(entry); return; }
    if (!object(value)) return;
    if (Array.isArray(value.zones)) for (const zone of value.zones) if (object(zone) && typeof zone.furniture === "string" && zone.furniture.trim()) out.add(zone.furniture);
    for (const key of ["unseen", "furniture"] as const) if (Array.isArray(value[key])) for (const piece of value[key] as unknown[]) if (typeof piece === "string" && piece.trim()) out.add(piece);
    for (const entry of Object.values(value)) walk(entry);
  };
  walk(content);
  return [...out];
}
/** Furniture names a version holds: a place's furniture and lights, a blocking's zones (never a line's ends, which may be people). */
function furnitureOf(content: unknown): string[] {
  const out = new Set<string>();
  const add = (value: unknown) => { if (typeof value === "string" && value.trim()) out.add(value.trim()); };
  const walk = (value: unknown, key: string | null): void => {
    if (Array.isArray(value)) { for (const entry of value) { if (key === "furniture" || key === "practicalLights") add(entry); walk(entry, null); } return; }
    if (!object(value)) return;
    if (typeof value.furniture === "string") add(value.furniture);
    for (const [name, entry] of Object.entries(value)) walk(entry, name);
  };
  walk(content, null);
  return [...out];
}
/** The words of a version, by unit: its prose leaves only (never an id, an enum or a code field). */
function proseByUnit(table: Table, view: View): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [path, leaf] of view.leaves) {
    const spec = resolve(table, leaf.shape);
    if (spec === DERIVED || !PROSE_KINDS.has(spec.kind)) continue;
    const words = typeof leaf.value === "string" ? [leaf.value] : Array.isArray(leaf.value) ? leaf.value.filter((entry): entry is string => typeof entry === "string") : [];
    if (!words.length) continue;
    const unit = unitOf(table, path).id;
    out.set(unit, [...(out.get(unit) ?? []), ...words]);
  }
  return out;
}

const EVERY = /\b(?:every|each|all(?:\s+the)?|all\s+of\s+the)\s+shots?\b/i;
/**
 * Shot numbers a note names: lists and ranges together ("shots 2 to 4 and 6", "shots 2, 3 and 4-6"), and open-ended
 * ones read against the list's last shot ("from shot 4 to the end", "shots 4 onwards", "from shot 4 on", "after shot 4",
 * "the last 3 shots"). A shot number beside a range word this does not read ("until", "through", "before", "first",
 * "last", "end", "after") makes the reading `unknown`, never a partial target (fix round 3, part 1 item 3); so does an
 * open-ended range when the last shot is not known.
 */
export function revisionNamedShots(note: string, last?: number | null): { readonly shots: readonly number[]; readonly unknown: boolean } {
  const out: number[] = [];
  let text = note, unknown = false;
  const span = (from: number, to: number) => { for (let n = from; n <= to && n - from < 256; n++) out.push(n); };
  const open = (from: number) => { if (last === undefined || last === null) unknown = true; else span(from, last); };
  const consume = (pattern: RegExp, read: (number: number) => void) => { text = text.replace(pattern, (_whole: string, number: string) => { read(Number(number)); return " "; }); };
  consume(/\bthe\s+last\s+(\d+)\s+shots?\b/gi, (count) => { if (last === undefined || last === null) unknown = true; else span(Math.max(1, last - count + 1), last); });
  consume(/\b(?:from\s+)?shots?\s+(\d+)\s+(?:to|through|until|till)\s+the\s+end\b/gi, (from) => open(from));
  consume(/\b(?:from\s+)?shots?\s+(\d+)\s+onwards?\b/gi, (from) => open(from));
  consume(/\bfrom\s+shots?\s+(\d+)\s+on\b/gi, (from) => open(from));
  consume(/\bafter\s+shot\s+(\d+)\b/gi, (after) => open(after + 1));
  /* A count of shots beside a range word ("the first 3 shots") is a range this does not read. */
  if (/\b(?:first|last|next|previous|final)\s+\d+\s+shots?\b/i.test(text)) unknown = true;
  const RANGE_BEFORE = /\b(?:until|till|through|before|after|first|last|from|up\s+to)\s+(?:the\s+)?$/i;
  const RANGE_AFTER = /^\s*,?\s*(?:onwards?\b|until\b|till\b|through\b|before\b|after\b|to\s+the\s+end\b|and\s+(?:after|beyond|later|on)\b|or\s+later\b|end\b|first\b|last\b)/i;
  for (const match of text.matchAll(/\bshots?\s+(\d+(?:\s*(?:,|\band\b|&|\bor\b|\bto\b|\bthrough\b|-|–)\s*\d+)*)/gi)) {
    const at = match.index ?? 0;
    if (RANGE_BEFORE.test(text.slice(0, at)) || RANGE_AFTER.test(text.slice(at + match[0].length))) unknown = true;
    for (const item of match[1].split(/\s*(?:,|\band\b|&|\bor\b)\s*/i)) {
      const range = /^(\d+)\s*(?:to|through|-|–)\s*(\d+)$/i.exec(item.trim());
      if (range) span(Number(range[1]), Number(range[2]));
      else if (/^\d+$/.test(item.trim())) out.push(Number(item.trim()));
    }
  }
  return { shots: [...new Set(out)].filter((n) => n > 0), unknown };
}
const KEPT_WORDS = /\b(?:keep(?:ing)?|use|using)\s+(?:these|the)\s+(?:exact\s+)?words\s*:/i;
/*
 * A note that names a part of a blocking scene asks for that part of the scenes it names, and no other: where someone
 * goes (entries, paths and exits together) or the set-ups and the line they keep to.
 */
const BLOCKING_PARTS: readonly (readonly [RegExp, RegExp])[] = [
  [/\b(?:exits?|leaves?|leaving|entr(?:y|ies|ance|ances)|enters?|entering|arrives?|arriving|starts?\s+(?:at|from|by|in|on)|comes?|coming|walks?|walking|goes|going|climbs?|climbing|stops?|stands?|moves?|crosses|path)\b/i,
    /\.cast\[[^\]]+\](?:\.|$)/],
  [/\b(?:set-?ups?|camera|views?|angles?|line|side)\b/i, /\.(?:setups|axis|cameraSide)(?:\.|\[|$)/],
];
type Target = { readonly kind: RevisionScope["target"]["kind"]; readonly units: Set<string>; readonly fields?: readonly RegExp[] };
function revisionTarget(stage: string, table: Table, before: unknown, after: unknown, views: readonly [View, View], options: RevisionScopeOptions): Target {
  const pass = options.pass ?? "correction";
  if (pass === "edit") return { kind: "edit", units: new Set() };
  if (pass !== "correction") return { kind: "none", units: new Set() };
  const unknown: Target = { kind: "unknown", units: new Set() };
  const note = (options.note?.trim() ?? "").split(KEPT_WORDS)[0].trim();
  const units = new Set<string>(), names = options.names ?? {};
  const prose = [proseByUnit(table, views[0]), proseByUnit(table, views[1])];
  const unitsHolding = (phrase: string) => {
    let found = false;
    for (const map of prose) for (const [unit, texts] of map) if (texts.some((text) => holds(text, phrase))) { units.add(unit); found = true; }
    return found;
  };
  /* Whether a word stands only in a field that names a thing of the plan (a zone, a prop, a set-up, a person), not in its words. */
  const inNamesOnly = (phrase: string) => [views[0], views[1]].some((view) => [...view.leaves.values()].some((leaf) => {
    const spec = resolve(table, leaf.shape);
    return spec !== DERIVED && !PROSE_KINDS.has(spec.kind) && typeof leaf.value === "string" && holds(leaf.value, phrase);
  }));
  if (note.startsWith(FILM_FIX_NOTE_HEAD)) {
    let placed = true;
    for (const entry of options.findings ?? []) {
      if (!object(entry) || (entry.severity !== "block" && entry.severity !== "gate")) continue;
      const unit = typeof entry.path === "string" ? unitAtIndexPath(table, before, entry.path) : null;
      if (unit) units.add(unit);
      /* A flagged word is looked for in prose only: a code field that holds it (a set-up id) is not what the check read. */
      const held = typeof entry.match === "string" && unitsHolding(entry.match);
      /* A check that names no part of the version (a style's checks name "style") could be about any part of it. */
      if (!unit && !held) placed = false;
      /*
       * A flagged word found only in fields that name things of the plan (a continuity zone, a held prop, a set-up) says
       * nothing about which words the check read: its reach is unknown (fix round 3, part 1 item 4: a CONT-STATE finding
       * naming a zone put all 64 shots in a Fix's target).
       */
      if (typeof entry.match === "string" && !held && inNamesOnly(entry.match)) placed = false;
    }
    return placed && units.size ? { kind: "fix", units } : unknown;
  }
  if (!note) return unknown;
  const listOf = (value: unknown, key: string, nested?: string) => {
    const holder = nested ? (object(value) && object(value[nested]) ? value[nested] : null) : value;
    return (object(holder) && Array.isArray(holder[key]) ? holder[key] : []) as unknown[];
  };
  /* The last shot an open-ended range runs to: the shot list's last slot, or the blocking's last scene's last slot. */
  const lastShot = stage === "film-shots"
    ? Math.max(0, ...[before, after].flatMap((value) => listOf(value, "shots", "plan").flatMap((shot) => object(shot) && typeof shot.slot === "number" ? [shot.slot + 1] : [])))
    : stage === "film-blocking"
      ? Math.max(0, ...[before, after].flatMap((value) => listOf(value, "scenes").flatMap((scene) => object(scene) && typeof scene.firstSlot === "number" && typeof scene.slotCount === "number" ? [scene.firstSlot + scene.slotCount] : [])))
      : 0;
  const shotNumbers = revisionNamedShots(note, lastShot || null), shots = shotNumbers.shots;
  if (shotNumbers.unknown) return unknown;
  if (stage === "film-shots") {
    /* A shot number names a shot of this list only when the list has that slot; any other is not this list's numbering. */
    const slots = new Set([before, after].flatMap((value) => listOf(value, "shots", "plan").flatMap((shot) => object(shot) && typeof shot.slot === "number" ? [shot.slot] : [])));
    if (shots.some((n) => !slots.has(n - 1))) return unknown;
    for (const n of shots) units.add(`shots:${n - 1}`);
  }
  if (stage === "film-blocking") {
    const everyScene = /\b(?:each|every|all(?:\s+the)?)\s+(?:place|scene)s?\b/i.test(note);
    const scenes = [before, after].map((value) => listOf(value, "scenes"));
    const inScene = (n: number) => scenes.flat().some((scene) => object(scene) && typeof scene.firstSlot === "number" && typeof scene.slotCount === "number"
      && n - 1 >= scene.firstSlot && n - 1 < scene.firstSlot + scene.slotCount);
    if (shots.some((n) => !inScene(n))) return unknown;
    for (const list of scenes) {
      const ids = listUnits("scenes", list);
      list.forEach((scene, index) => {
        if (!object(scene)) return;
        const first = typeof scene.firstSlot === "number" ? scene.firstSlot : null, count = typeof scene.slotCount === "number" ? scene.slotCount : 0;
        if (first !== null && shots.some((n) => n - 1 >= first && n - 1 < first + count)) units.add(ids[index]);
        const place = named(names.places, scene.placeId);
        if (everyScene || place && holds(note, place)) units.add(ids[index]);
      });
    }
  }
  if (stage === "film-scenes") {
    /* "scene 2" is the second scene of either version; a number neither has is not this timing's numbering. */
    const lists = [before, after].map((value) => listUnits("scenes", listOf(value, "scenes")));
    for (const match of note.matchAll(/\bscenes?\s+(\d+)\b/gi)) {
      const at = Number(match[1]) - 1, ids = lists.flatMap((list) => list[at] ? [list[at]] : []);
      if (!ids.length) return unknown;
      for (const id of ids) units.add(id);
    }
  }
  if (stage === "film-design-presence") {
    for (const list of [before, after].map((value) => listOf(value, "people"))) {
      const ids = listUnits("people", list);
      list.forEach((person, index) => { const name = object(person) ? named(names.cast, person.characterId) : null; if (name && holds(note, name)) units.add(ids[index]); });
    }
  }
  if (stage === "film-design-angles") {
    for (const list of [before, after].map((value) => listOf(value, "places"))) {
      const ids = listUnits("places", list);
      list.forEach((place, index) => { const name = object(place) ? named(names.places, place.placeId) : null; if (name && holds(note, name)) units.add(ids[index]); });
    }
  }
  if (stage === "film-design-props") {
    for (const list of [before, after].map((value) => listOf(value, "props"))) {
      const ids = listUnits("props", list);
      list.forEach((prop, index) => { if (object(prop) && typeof prop.phrase === "string" && holds(note, prop.phrase)) units.add(ids[index]); });
    }
  }
  if (stage === "film-look") for (const match of note.matchAll(/\b(?:look|pitch|direction)\s+([A-C])\b/g)) units.add(`pitches:${match[1]}`);
  if (stage === "story") {
    for (const kind of ["characters", "locations"] as const) for (const value of [before, after]) {
      for (const entry of listOf(value, kind)) if (object(entry) && typeof entry.name === "string" && holds(note, entry.name)) units.add(`${kind}:${entry.name}`);
    }
    if (/\b(?:ending|end|opening|beginning|sentences?|outline|story)\b/i.test(note)) units.add("field:outline");
    if (/\btitle\b/i.test(note)) units.add("field:title");
  }
  /* A named shot, scene, place, person, prop or look is the target; furniture the note names targets the parts whose words
     hold it only when the note names none of those ("In shot 5 she stands on the path" asks about shot 5). */
  if (!units.size) for (const piece of [...new Set([...furnitureOf(before), ...furnitureOf(after)])]) if (holds(note, piece)) unitsHolding(piece);
  if (!units.size || EVERY.test(note) && !shots.length) return unknown;
  const fields = stage === "film-blocking" ? BLOCKING_PARTS.flatMap(([asked, field]) => asked.test(note) ? [field] : []) : [];
  return { kind: "named", units, ...(fields.length ? { fields } : {}) };
}

/* ── the scope ────────────────────────────────────────────────────────────── */

const order = (unit: RevisionUnit) => (unit.inTarget === false ? 0 : unit.inTarget === null ? 1 : 2);
function scope(stage: string, before: unknown, after: unknown, options: RevisionScopeOptions): RevisionScope {
  const table = tableFor(stage, after ?? before), pass = options.pass ?? "correction";
  const names: RevisionNames = { ...options.names, lines: { ...ownLines(stage, before), ...ownLines(stage, after), ...options.names?.lines },
    zones: [...new Set([...zonesOf(before), ...zonesOf(after), ...(options.names?.zones ?? [])])] };
  const views = [viewOf(stage, table, before), viewOf(stage, table, after)] as const;
  const target = revisionTarget(stage, table, before, after, views, { ...options, names });
  const paths = [...new Set([...views[0].leaves.keys(), ...views[1].leaves.keys()])];
  const byUnit = new Map<string, RevisionChange[]>(), allUnits = new Set<string>(), sentencesByUnit = new Map<string, RevisionCount>();
  let changedFields = 0, sentencesChanged = 0, sentencesTotal = 0;
  const objectAt = (path: string) => views[1].objects.get(path) ?? views[0].objects.get(path), elementOf = new Map<string, string | null>();
  const indexAt = (path: string) => views[1].indexes.get(path) ?? views[0].indexes.get(path) ?? 0;
  for (const path of paths) {
    const leaf = views[1].leaves.get(path) ?? views[0].leaves.get(path)!, spec = resolve(table, leaf.shape);
    if (spec === DERIVED) continue;
    const unit = unitOf(table, path);
    allUnits.add(unit.id);
    if (!elementOf.has(unit.id)) elementOf.set(unit.id, unit.element);
    const was = views[0].leaves.get(path)?.value ?? null, now = views[1].leaves.get(path)?.value ?? null;
    if (same(was, now)) continue;
    changedFields++;
    /* The labels of the elements between the unit and the field ("set-up 1A", "Bandwidth · by shot 2"), then the field's. */
    const parts: string[] = [];
    let placeId: string | null = null;
    const steps = [...path.matchAll(/\[[^\]]*\]/g)].map((match) => path.slice(0, (match.index ?? 0) + match[0].length));
    for (const elementPath of steps) {
      const element = objectAt(elementPath);
      if (!element) continue;
      if (typeof element.placeId === "string") placeId = element.placeId;
      if (object(element.visual) && typeof element.visual.placeId === "string") placeId = element.visual.placeId;
      if (elementPath === unit.element) continue;
      const elementShape = elementPath.replace(/\[[^\]]*\]/g, "[]"), namer = table.elements.get(elementShape);
      if (namer) parts.push(namer(element, { names, index: indexAt(elementPath) }));
    }
    /* A part that is the field itself ("The place's words") needs no second label. */
    if (unit.element || unit.field !== "") parts.push(spec.label);
    const label = parts.filter(Boolean).map((part, at) => at === 0 ? capital(part) : part).join(" · ");
    const words = spec.kind === "text" || spec.kind === "phrase" || spec.kind === "list" || spec.kind === "zone";
    const b = sayValue(spec, was, names, placeId), a = sayValue(spec, now, names, placeId);
    const show: RevisionShow = words && b && a ? "words" : b && a ? "value" : "changed";
    if (spec.kind === "text") {
      const sentences = sentenceChange(was, now), prior = sentencesByUnit.get(unit.id) ?? { changed: 0, total: 0 };
      sentencesByUnit.set(unit.id, { changed: prior.changed + sentences.changed, total: prior.total + sentences.total });
      sentencesChanged += sentences.changed; sentencesTotal += sentences.total;
    }
    const inTarget = target.kind === "edit" ? true : target.kind === "fix" || target.kind === "named"
      ? target.units.has(unit.id) && (!target.fields || target.fields.some((pattern) => pattern.test(path))) : null;
    byUnit.set(unit.id, [...(byUnit.get(unit.id) ?? []), { path, label, show, before: show === "changed" ? null : b!.text, after: show === "changed" ? null : a!.text,
      note: show === "changed" ? changedNote(spec, was, now) : null, inTarget }]);
  }
  const marked = target.kind === "fix" || target.kind === "named" || target.kind === "edit";
  const units: RevisionUnit[] = [...byUnit].map(([id, changes]) => ({ id, ...unitLabel(table, id, elementOf.get(id) ?? null, views, names), changes, moreChanges: 0,
    inTarget: marked ? changes.every((change) => change.inTarget === true) : null, sentences: sentencesByUnit.get(id) ?? { changed: 0, total: 0 } }));
  units.sort((x, y) => order(x) - order(y));
  /* Furniture the earlier words said that no sentence says now (the list itself may still hold it). */
  const proseBefore = [...proseByUnit(table, views[0]).values()].flat(), proseAfter = [...proseByUnit(table, views[1]).values()].flat();
  const lostFurniture = furnitureOf(before).filter((piece) => proseBefore.some((text) => holds(text, piece)) && !proseAfter.some((text) => holds(text, piece)));
  const unanchoredSetups = stage !== "film-blocking" ? [] : [...views[0].leaves].flatMap(([path, leaf]) => {
    const setup = /^scenes\[[^\]]+\]\.setups\[id=([^\]]+)\]\.facetId$/.exec(path);
    return setup && typeof leaf.value === "string" && leaf.value && (views[1].leaves.get(path)?.value ?? null) === null ? [setup[1]] : [];
  });
  return { schema: "revision-scope-v2", stage, pass, target: { kind: target.kind, units: [...target.units] }, units, moreUnits: 0,
    counts: { fields: { changed: changedFields, total: paths.length },
      sentences: { changed: sentencesChanged, total: sentencesTotal }, units: { changed: units.length, total: allUnits.size },
      outsideTarget: target.kind === "edit" ? 0 : target.kind === "fix" || target.kind === "named" ? units.filter((unit) => unit.inTarget === false).length : null },
    lostFurniture, unanchoredSetups };
}
/* The parts whose label is a name when it is not a numbered stand-in ("Person 2"): it keeps its capital inside a sentence. */
const NAMED_UNITS: ReadonlySet<string> = new Set(["people", "places", "nonPerson", "characters", "locations"]);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
function unitLabel(table: Table, id: string, element: string | null, views: readonly [View, View], names: RevisionNames): { readonly label: string; readonly phrase: string } {
  const [kind, ...rest] = id.split(":");
  const as = (label: string, name = false) => ({ label, phrase: name ? label : lower(label) });
  if (kind === "field") {
    const name = rest.join(":"), entry = table.fields.get(name);
    if (entry && entry !== DERIVED && "group" in entry) return as(capital(entry.group));
    const spec = resolve(table, name);
    return as(capital(spec === DERIVED ? ANOTHER.label : spec.label));
  }
  const namer = table.units.get(`${kind}[]`);
  /* The element as this version holds it, or, for a part this version removed, as the earlier one did (with its place). */
  for (const view of [views[1], views[0]]) {
    const held = element ? view.objects.get(element) : undefined;
    if (held && element) {
      if (!namer) return as(capital(ANOTHER.label));
      const label = capital(namer(held, { names, index: view.indexes.get(element) ?? 0 }));
      return as(label, NAMED_UNITS.has(kind) && !/^(?:Person|Place|Figure) \d+$/.test(label));
    }
  }
  return as(capital(ANOTHER.label));
}

/**
 * A Film notes version as the notes table reads it. The planner stores the notes' READING (`{ coverage, notes }`,
 * `FilmNotesReadingV1`), while the table is the notes' own (`FilmNotesV1`): read whole, every change of a stored version
 * (a new open question, a reworded line) was "another detail" (records answers review, 2026-11-25). The notes themselves
 * pass through unchanged.
 */
export function revisionNotesContent(content: unknown): unknown {
  return object(content) && "coverage" in content && object(content.notes) ? content.notes : content;
}
/** A planning version against the version it revised. `stage` is the planning stage ("film-shots", "film-design-place", …). */
export function planningRevisionScope(stage: string, base: unknown, proposal: unknown, options: RevisionScopeOptions = {}): RevisionScope {
  return stage === "film-notes" ? scope(stage, revisionNotesContent(base), revisionNotesContent(proposal), options) : scope(stage, base, proposal, options);
}
/** A story draft against the draft it revised (a `revise-story` the artist asked for): its title, story, people and places. */
export function storyRevisionScope(before: unknown, after: unknown, note?: string | null): RevisionScope {
  return scope("story", before, after, { note: note ?? null, pass: "correction" });
}

/**
 * THE SCOPE A QUESTION CARRIES, BOUNDED (fix round, finding 13): at most `units` changed parts and `changes` changes per
 * part, the ones not asked for first; what is left off is counted (`moreUnits`, `moreChanges`), never dropped silently.
 * The counts are the whole version's.
 */
export function capRevisionScope(value: RevisionScope, limits: { readonly units?: number; readonly changes?: number } = {}): RevisionScope {
  const maxUnits = limits.units ?? 24, maxChanges = limits.changes ?? 8;
  const units = value.units.slice(0, maxUnits).map((unit) => unit.changes.length > maxChanges
    ? { ...unit, changes: unit.changes.slice(0, maxChanges), moreChanges: unit.moreChanges + unit.changes.length - maxChanges } : unit);
  return { ...value, units, moreUnits: value.moreUnits + Math.max(0, value.units.length - maxUnits) };
}

/* ── names from the recorded versions ─────────────────────────────────────── */

/**
 * The names a project's own recorded planning versions give (the latest current version of each): each place's name
 * and its facets, the style's palettes, the props, the accepted notes' lines, and the chosen look's places. The server
 * adds the cast and the library locations, which live outside the planning record.
 */
export function revisionNamesFromVersions(versions: readonly { readonly kind: string; readonly key: string; readonly version: number; readonly status?: string; readonly content: unknown }[]): RevisionNames {
  const latest = new Map<string, (typeof versions)[number]>();
  for (const row of versions) {
    if (row.status && row.status !== "draft" && row.status !== "accepted") continue;
    const at = `${row.kind}\u0000${row.key}`, held = latest.get(at);
    if (!held || held.version < row.version) latest.set(at, row);
  }
  const places: Record<string, string> = {}, facets: Record<string, string> = {}, palettes: Record<string, string> = {}, props: Record<string, string> = {}, lines: Record<string, string> = {};
  const facetPlaces = new Map<string, number>();
  for (const row of latest.values()) {
    const content = row.kind === "film.notes" ? revisionNotesContent(row.content) : row.content;
    if (!object(content)) continue;
    if (row.kind === "film.design.place") {
      if (typeof content.name === "string") places[row.key] = content.name;
      for (const facet of Array.isArray(content.facets) ? content.facets : []) if (object(facet) && typeof facet.id === "string" && typeof facet.subject === "string") {
        facets[`${row.key}${FACET_PART}${facet.id}`] = facet.subject;
        facetPlaces.set(facet.id, (facetPlaces.get(facet.id) ?? 0) + 1);
        facets[facet.id] = facet.subject;
      }
    }
    if (row.kind === "film.design.style") for (const group of Array.isArray(content.paletteGroups) ? content.paletteGroups : []) {
      if (object(group) && typeof group.id === "string" && Array.isArray(group.names) && group.names.length) palettes[group.id] = group.names.join(", ");
    }
    if (row.kind === "film.design.props") for (const prop of Array.isArray(content.props) ? content.props : []) {
      if (object(prop) && typeof prop.id === "string" && typeof prop.phrase === "string") props[prop.id] = prop.phrase;
    }
    if (row.kind === "film.notes") for (const scene of Array.isArray(content.scenes) ? content.scenes : []) for (const line of object(scene) && Array.isArray(scene.dialogue) ? scene.dialogue : []) {
      if (object(line) && typeof line.id === "string" && typeof line.text === "string") lines[line.id] = line.text;
    }
    if (row.kind === "film.look") for (const pitch of Array.isArray(content.pitches) ? content.pitches : []) for (const place of object(pitch) && Array.isArray(pitch.places) ? pitch.places : []) {
      if (object(place) && typeof place.id === "string" && typeof place.name === "string") places[place.id] ??= place.name;
    }
  }
  /* A facet id more than one place has is said only with its place. */
  for (const [id, count] of facetPlaces) if (count > 1) delete facets[id];
  return { places, facets, palettes, props, lines };
}

/* ── which version a version revised ──────────────────────────────────────── */

/** The fields of a recorded planning version this reads (`PlanningArtifact`); client-safe. */
export interface RevisionVersion {
  readonly id: string; readonly projectId?: string; readonly kind: string; readonly key: string; readonly version: number;
  readonly inputs: Readonly<Record<string, unknown>>; readonly origin?: string; readonly metrics?: Readonly<Record<string, unknown>>;
}
export interface RevisionPair<V extends RevisionVersion> {
  readonly base: V;
  /** True when the version read (or is built from) the one it is compared with; false for a fresh pass. */
  readonly readBase: boolean;
  /**
   * `base`: a correction that recorded the version it revised (`source.planning-base:<id>`, written from the job's
   * `baseArtifactId`). `edit`: the artist's edit of `metrics.editedFrom`. `carried`: Update's carry-forward, which code
   * built from `metrics.editedFrom` (origin "code", film-library-carry-forward-server.ts). `guidance`: a pass that read
   * no earlier version (a continuation or stale refresh queued with the accepted guidance, or a correction recorded
   * before corrections named their base), compared with the version before it and never read as a correction.
   */
  readonly how: "base" | "edit" | "carried" | "guidance";
}
const BASE_REF = "source.planning-base:", GUIDANCE_REF = "source.planning-guidance:";
/** What a version revised, or null for a first version and a fresh take with no guidance (no base, no edit). */
export function revisionPairOf<V extends RevisionVersion>(version: V, versions: readonly V[]): RevisionPair<V> | null {
  const sameStage = (row: V) => row.kind === version.kind && row.key === version.key && (row.projectId ?? null) === (version.projectId ?? null) && row.id !== version.id;
  const from = typeof version.metrics?.editedFrom === "string" ? versions.find((row) => sameStage(row) && row.id === version.metrics!.editedFrom) : undefined;
  if (from && version.origin === "artist-edit") return { base: from, readBase: true, how: "edit" };
  if (from && version.origin === "code") return { base: from, readBase: true, how: "carried" };
  const baseRef = Object.keys(version.inputs).find((ref) => ref.startsWith(BASE_REF));
  const based = baseRef ? versions.find((row) => sameStage(row) && row.id === baseRef.slice(BASE_REF.length)) : undefined;
  if (based) return { base: based, readBase: true, how: "base" };
  if (!Object.keys(version.inputs).some((ref) => ref.startsWith(GUIDANCE_REF))) return null;
  const previous = versions.filter((row) => sameStage(row) && row.version < version.version).sort((x, y) => y.version - x.version)[0];
  return previous ? { base: previous, readBase: false, how: "guidance" } : null;
}
/** The pass a pair's version is (`RevisionScopeOptions.pass`). */
export const revisionPassOf = (how: RevisionPair<RevisionVersion>["how"] | "story"): RevisionPass =>
  how === "base" || how === "story" ? "correction" : how === "edit" ? "edit" : how === "carried" ? "carried" : "fresh";

/**
 * The plain sentence of a scope: what changed, and what was kept exactly as the earlier version had it. Read by the
 * Planner's result line and the card's heading, so both say one thing.
 */
export function revisionScopeSentence(scope: RevisionScope, baseVersion: number): string {
  const { changed, total } = scope.counts.units;
  const noun = scope.stage === "film-shots" ? ["shot", "shots"] : scope.stage === "film-blocking" ? ["scene", "scenes"] : ["part", "parts"];
  const name = (count: number) => `${count} ${count === 1 ? noun[0] : noun[1]}`;
  /* Inside a sentence a label reads in lower case, a name excepted ("the place's words", "shot 5", "Mara"). */
  const listed = scope.units.slice(0, 3).map((unit) => unit.phrase);
  const what = changed <= 3 && listed.length === changed ? join(listed) : name(changed);
  /* A pass that read no version is neither scolded nor called a correction: it simply did not revise version N. */
  if (scope.pass === "fresh") return changed ? `A new pass; it did not revise version ${baseVersion}, and ${changed} of ${name(total)} ${changed === 1 ? "differs" : "differ"} from it.`
    : `A new pass; it did not revise version ${baseVersion}, and it is word for word the same.`;
  if (scope.pass === "carried") return changed ? `Update carried version ${baseVersion} forward: it changed ${what}, and everything else is version ${baseVersion} word for word.`
    : `Update carried version ${baseVersion} forward word for word.`;
  if (!changed) return `It is word for word version ${baseVersion}.`;
  const kept = total - changed, who = scope.pass === "edit" ? "Your edit" : "It";
  const outside = scope.counts.outsideTarget ? ` ${scope.counts.outsideTarget} of the changed ${noun[1]} ${scope.counts.outsideTarget === 1 ? "was" : "were"} not asked for.` : "";
  if (kept) return `${who} changed ${what}; the other ${name(kept)} ${kept === 1 ? "is" : "are"} exactly as version ${baseVersion} had ${kept === 1 ? "it" : "them"}.${outside}`;
  /*
   * EVERY PART CHANGED (fix round 3, part 1 item 2): "nothing was kept" only when every field changed. A single part says
   * what changed inside it; several say how many of their fields changed and that the rest was kept.
   */
  const { changed: fields, total: fieldTotal } = scope.counts.fields;
  if (fields === fieldTotal) return `${who} changed ${what}; nothing of version ${baseVersion} was kept as it was.${outside}`;
  const many = (count: number) => `${count} ${count === 1 ? "field" : "fields"}`;
  if (total === 1) return `${who} changed ${many(fields)} of the ${fieldTotal} in ${what}; the rest of it is exactly as version ${baseVersion} had it.${outside}`;
  return `${who} changed ${many(fields)} of the ${fieldTotal} across all ${name(total)}; the rest is exactly as version ${baseVersion} had it.${outside}`;
}

/* ── the evaluation's own counts ──────────────────────────────────────────── */

type Leaves = Map<string, unknown>;
function flattenForEvaluation(value: unknown, aligned: boolean, path = "", out: Leaves = new Map()): Leaves {
  if (Array.isArray(value)) {
    const keys = aligned ? listKeys(value, EVALUATION_IDENTITY_KEYS) : null;
    value.forEach((entry, index) => flattenForEvaluation(entry, aligned, `${path}[${keys ? keys[index] : index}]`, out));
  } else if (object(value)) {
    for (const [key, entry] of Object.entries(value)) flattenForEvaluation(entry, aligned, path ? `${path}.${key}` : key, out);
  } else out.set(path, value ?? null);
  return out;
}
/**
 * The evaluation's own count (its vdiff.py): every leaf of `content` by index path, a missing leaf equal to null. Kept so
 * `--check-eval` can reproduce the numbers this instrument is measured against; never the artist's reading.
 */
export function revisionIndexLeaves(before: unknown, after: unknown): RevisionCount {
  const a = flattenForEvaluation(before, false), b = flattenForEvaluation(after, false), keys = new Set([...a.keys(), ...b.keys()]);
  let changed = 0;
  for (const key of keys) if (!same(a.get(key), b.get(key))) changed++;
  return { changed, total: keys.size };
}
const EVALUATION_DERIVED: Readonly<Record<string, readonly RegExp[]>> = {
  "film-shots": [/^preview(?:\.|\[|$)/, /^version$/, /^plan\.(?!shots\[)/, /^plan\.shots\[[^\]]+\]\.(?:id|slot|sceneId|startFrame|durationFrames|fps)$/,
    /^plan\.shots\[[^\]]+\]\.visual\.(?:placeId|facetId|placement|presence(?:\.|\[|$)|motion\.destination$)/],
  "film-blocking": [/\.reading(?:\.|\[|$)/, /\.zones(?:\.|\[|$)/],
};
/**
 * THE COUNTS THE EVALUATION IS CHECKED AGAINST, BY THE METHOD THAT REPRODUCED THEM (2026-11-24, check-eval-r4 … r7): its
 * aligned fields, parts and sentences, frozen so `--check-eval` keeps testing the same method while the artist's reading
 * above improves. Not the artist's reading: it counts ids, enums and every key the evaluation counted.
 */
export function revisionEvaluationCounts(stage: string, before: unknown, after: unknown): { readonly fields: RevisionCount; readonly sentences: RevisionCount; readonly units: RevisionCount; readonly unitIds: readonly string[] } {
  const derived = EVALUATION_DERIVED[stage] ?? [], root = stage === "film-shots" ? "plan." : "";
  const counted = (path: string) => !/sha256/i.test(path) && !derived.some((pattern) => pattern.test(path));
  const unit = (path: string) => {
    const rest = root && path.startsWith(root) ? path.slice(root.length) : path;
    const match = /^([^.[]+)(?:\[([^\]]*)\])?/.exec(rest);
    if (!match) return `field:${rest}`;
    return match[2] !== undefined && match[2].includes("=") ? `${match[1]}:${unitKey(match[2])}` : `field:${match[1]}`;
  };
  const a = flattenForEvaluation(before, true), b = flattenForEvaluation(after, true);
  const paths = [...new Set([...a.keys(), ...b.keys()])].filter(counted);
  const all = new Set<string>(), changedUnits: string[] = [];
  let fields = 0, sentencesChanged = 0, sentencesTotal = 0;
  for (const path of paths) {
    const id = unit(path);
    all.add(id);
    if (same(a.get(path), b.get(path))) continue;
    fields++;
    const sentences = sentenceChange(a.get(path) ?? null, b.get(path) ?? null);
    sentencesChanged += sentences.changed; sentencesTotal += sentences.total;
    if (!changedUnits.includes(id)) changedUnits.push(id);
  }
  return { fields: { changed: fields, total: paths.length }, sentences: { changed: sentencesChanged, total: sentencesTotal }, units: { changed: changedUnits.length, total: all.size }, unitIds: changedUnits };
}
