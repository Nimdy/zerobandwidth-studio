import PLANNING_VOCABULARY from "./planning-vocabulary.json" with { type: "json" };
import { planningReader as read, type PlanningParse } from "./director-types";
import { contentNgrams, contentWords, planningWords } from "./leak-check";
import { namedColour, namedColourNames } from "./named-colours";
import type { PlanningFinding, PlanningProseField } from "./planning-findings";
import type { PlanningCastDigest, PlanningStyleEntry, PlanningStylesDigest } from "./sources";
import type { StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
import type { CharacterCastFormV1 } from "@/lib/projects/types";

/**
 * THE LOOK: THREE PITCHES, ONE CHOSEN (ARTIST_DIRECTOR_DESIGN §4.6, §4.7; the
 * parent's deviation from the first slice, on measured evidence).
 *
 * The first slice specified one look card. Measured 2026-09-24 on the 35B: one
 * Visual Bible call wrote a coherent, safe, tasteful-corporate world; one call
 * asked for THREE radically different pitches wrote three genuinely different
 * worlds in 589 s (the design review's probe, `vb_pitch.md`). So the look stage writes three
 * pitches in one call and the artist chooses one. The seeded sampler and atoms
 * remain Slice 9: a pitch here is `PitchV1` without its seed fields.
 *
 * PROOFS ARE DRAWN FROM THE PITCH'S OWN WORDS (design §4.8, S7; 2026-09-25):
 * `pitchProofBlocks` is the reduced compiler -- the medium, the capture, the
 * palette names of the frame's place and the key frame's words, nothing else
 * -- and the concept lane draws each block set on the artist's button. No
 * fingerprint gate yet, and the lane is its own (Z-Image, or FLUX.2 klein 4B
 * where its weights are), not the "klein base" §4.8 names.
 *
 * CAST FOLLOWS THE LOOK (the owner, 2026-09-24): a photoreal or cinema look
 * casts the human characters, an anime or cartoon look casts drawn ones, a
 * light-being look casts the light beings. Each pitch declares the form its
 * cast takes with its medium, and casts only library characters whose
 * RECORDED form matches; where the library has no such character the pitch
 * says what it needs ("a drawn version of ...") instead of casting a
 * reference of the wrong form. A photographic reference is never cast into a
 * drawn look: its pixels would be bound as identity into a drawing.
 *
 * COLOURS BY NAME. The brain picks names from `named-colours.json`; code adds
 * the hex (W9: a hex in words is characters, not a colour).
 *
 * Pure and client-importable: the planning card reads these shapes.
 */

export const PITCH_LETTERS = ["A", "B", "C"] as const;
export type PitchLetter = (typeof PITCH_LETTERS)[number];

export type PitchMediumFamily = "photographic" | "drawn" | "painted" | "sculpted" | "abstract";
const MEDIUM_FAMILIES: readonly PitchMediumFamily[] = ["photographic", "drawn", "painted", "sculpted", "abstract"];

/** What the cast IS in this look. "nobody": the piece casts no one. */
export type PitchCastForm = "human" | "drawn" | "light-being" | "nobody";
const CAST_FORMS: readonly PitchCastForm[] = ["human", "drawn", "light-being", "nobody"];

/**
 * WHAT EACH MEDIUM MAY CAST (the owner, 2026-09-24: photoreal or cinema casts
 * the humans, anime or cartoon casts drawn characters, a light-being look
 * casts the light beings). A photographic film may carry a being of light
 * beside its people; a drawn, painted or sculpted one carries only a drawn
 * character, because a photograph or a rendered reference bound as identity
 * into a hand-made picture is the wrong pixels; an abstract one carries only
 * light. Any look may cast nobody.
 */
export const MEDIUM_CASTS: Readonly<Record<PitchMediumFamily, readonly PitchCastForm[]>> = Object.freeze({
  photographic: ["human", "light-being", "nobody"],
  drawn: ["drawn", "nobody"],
  painted: ["drawn", "nobody"],
  sculpted: ["drawn", "nobody"],
  abstract: ["light-being", "nobody"],
});

/** A reviewed character's embodiment is distinct from the pitch's default.
 * Photographic sources may depict a physical nonhuman character recorded as
 * `other`; that does not qualify its pixels for a hand-made or abstract look. */
export function mediumSupportsCharacterEmbodiment(family: PitchMediumFamily, embodiment: CharacterCastFormV1["embodiment"]): boolean {
  return embodiment === "other" ? family === "photographic" : MEDIUM_CASTS[family].some(form => form === embodiment);
}

/**
 * THE MEDIUM AS WRITTEN, against the family declared: a pitch that calls
 * "hand-inked anime cels" photographic would cast photographs into a drawing
 * through its own label. Only unambiguous technique words; a phrase with none
 * of them is taken at the family it declares.
 */
const MEDIUM_WORDS: readonly (readonly [RegExp, PitchMediumFamily])[] = [
  [/\b(?:photograph(?:s|ic|y)?|photo|film still|35 ?mm|16 ?mm|cinema(?:tic)?|live[- ]action|documentary footage)\b/i, "photographic"],
  [/\b(?:anime|cel|cels|cel-shaded|ink(?:ed)?|manga|cartoon|comic|line art|pencil|charcoal|drawing|drawn|sketch(?:ed)?)\b/i, "drawn"],
  [/\b(?:gouache|watercolou?r|oil paint(?:ing)?|oils|acrylic|tempera|painted|painting|fresco|brushwork)\b/i, "painted"],
  [/\b(?:clay|claymation|stop[- ]motion|plasticine|puppet(?:s)?|sculpted|carved|papier[- ]m[aâ]ch[eé]|felt)\b/i, "sculpted"],
];

/** The families a medium phrase's own words name, in the order above. */
export function mediumPhraseFamilies(phrase: string): PitchMediumFamily[] {
  return MEDIUM_WORDS.filter(([pattern]) => pattern.test(phrase)).map(([, family]) => family);
}

const HAND_MADE: ReadonlySet<PitchMediumFamily> = new Set(["drawn", "painted", "sculpted"]);

export type PitchPlaceKind = "built" | "natural" | "abstract";
export type PitchKeyFrameSize = "wide" | "medium" | "close" | "detail" | "fill" | "open";
const KEY_FRAME_SIZES: readonly PitchKeyFrameSize[] = ["wide", "medium", "close", "detail", "fill", "open"];

/**
 * HOW BIG A PLACE IS (the set-piece design, 2026-09-26): "vast" (a harbour, a
 * plain, a skyline, a canyon), "room" (a hall, a studio, a street) or "close"
 * (a bench, a doorway, one thing). The Worlds that read as WOW were vast, and
 * Love Has a Shape put 30 of its 43 shots in one room: a pitch needs at least
 * one vast place and two scales (PLACE-SCALE). Optional on read.
 */
export type PitchPlaceScale = "vast" | "room" | "close";
export const PITCH_PLACE_SCALES: readonly PitchPlaceScale[] = ["vast", "room", "close"];

export interface PitchPlaceV1 {
  /** Code-assigned from the name; the key of the place's own design pass (`design.place:<id>`). */
  readonly id: string;
  readonly name: string;
  readonly oneLine: string;
  readonly kind: PitchPlaceKind;
  readonly timeOfDay: string;
  /** A palette group id of this pitch. */
  readonly paletteGroup: string;
  readonly scale?: PitchPlaceScale;
  /**
   * THE LIBRARY PLACE THIS IS (Film look@6, 2026-11-16): the id of an existing
   * library location from the film's selection (`filmLibrarySelection`), when
   * the pitch stages a scene in a place the artist already made. Absent on a
   * new place, and on every pitch written before it existed. The Film look's
   * checks refuse an id outside the film's selection; the Film place design
   * starts from it as a draft link the artist still accepts.
   */
  readonly locationId?: string;
  /**
   * UNDER OPEN SKY OR INSIDE WALLS (Film look@7, 2026-11-23, owner decision C: "A film can move from outside a farmhouse
   * to inside it"). The pitch is the one moment a place is free to add, so it says which of its places are an inside: a
   * building the story goes into is two places, its exterior and the room it is entered by, each with its own picture.
   * The Film place design keeps it (`film-design-place@8`). Absent on every pitch written before, which reads as recorded.
   */
  readonly setting?: "interior" | "exterior";
}

export interface PitchPaletteEntryV1 {
  /** A name from the named colour vocabulary. */
  readonly name: string;
  /** Looked up by code; never written by the brain. */
  readonly hex: string;
  readonly role: string;
  /** The palette group this colour belongs to. */
  readonly group: string;
}

export type PitchCastV1 =
  | { readonly characterId: string; readonly form: string; readonly why: string }
  | { readonly needs: string; readonly why: string };

export interface PitchKeyFrameV1 {
  readonly title: string;
  readonly sectionIndex: number;
  readonly placeId: string;
  readonly presence: "none" | "anonymous" | "cast";
  /** Who, when the presence is cast: one of the pitch's cast. */
  readonly characterId: string | null;
  readonly size: PitchKeyFrameSize;
  /** Shot-Spec-like words, 20-60 words: form and pronoun, never a name. */
  readonly words: string;
}

/**
 * A SET PIECE (the Worlds recipe, 2026-09-25/26): ONE event that happens TO a
 * thing already in a place -- its SUBSTRATE -- in the section it belongs to.
 * It is rendered the one way measured to transform in place: an opening
 * still, a klein plate edit of that still with the change ("<thing> is now
 * <state> ... <everything else> stays exactly as it is"), and an 8 s bridge
 * between them (24/24 continuous on the Worlds night; §8bw).
 *
 * THE RECIPE'S EIGHT KINDS, each an event that ADDS (a removal is ignored):
 *
 *   gather     things stream together into a form (sparks into a bird)
 *   burst      the thing breaks outward (shards, a column of light)
 *   rise       something rises out of it or over it (a creature, a tide, a tower)
 *   ignite     light or fire kindles in it and spreads (a furnace, a field)
 *   transform  the thing becomes another form or material (water to glass)
 *   leave      something lifts away from it, leaving it changed (birds, a sail)
 *   reframe    the world around it changes scale or shape (a second city overhead)
 *   return     scattered pieces rush back and lock together
 */
export type PitchSetPieceKind = "gather" | "burst" | "rise" | "ignite" | "transform" | "leave" | "reframe" | "return";
export const PITCH_SET_PIECE_KINDS: readonly PitchSetPieceKind[] = ["gather", "burst", "rise", "ignite", "transform", "leave", "reframe", "return"];

export interface PitchSetPieceV1 {
  readonly sectionIndex: number;
  /** A few words: what the card calls it. Never drawn. */
  readonly name: string;
  /** One of this pitch's places (written by name, stored by id, as a key frame's is). */
  readonly placeId: string;
  /** The thing already in that place the event happens to ("the round brick furnace"). */
  readonly substrate: string;
  /** ONE sentence of picture words, "<thing> is now <state>" or "<a thing> now bursts out of <the thing>". */
  readonly change: string;
  readonly kind: PitchSetPieceKind;
}

/** What one measured layer, or one voice, IS on screen: a visible thing with a size and a surface, never a timing. */
export interface PitchLayerVisibleV1 {
  /** A measured layer ("drums", "lowHits", "sub") or a voice as the song notes name it. */
  readonly layer: string;
  readonly thing: string;
}

/** How the film escalates: its scale ladder, its colour arc (the harmonic turn a visible change of light), its cut rate. */
export interface PitchEscalationV1 {
  readonly scale: string;
  readonly colour: string;
  readonly cutRate: string;
}

export interface PitchV1 {
  readonly letter: PitchLetter;
  readonly title: string;
  readonly logline: string;
  readonly idea: string;
  readonly visualLaw: string;
  readonly structure: { readonly name: string; readonly meaning: string };
  readonly voice: { readonly family: string; readonly phrase: string; readonly sizeAnchor: string; readonly behaviour: string } | null;
  readonly worldSentence: string;
  readonly anchors: readonly string[];
  readonly places: readonly PitchPlaceV1[];
  readonly palette: readonly PitchPaletteEntryV1[];
  readonly paletteArc: readonly { readonly sectionIndex: number; readonly group: string }[];
  readonly medium: { readonly family: PitchMediumFamily; readonly phrase: string };
  /**
   * THE SURFACE LINE (2026-09-26): three to five material properties of a
   * drawn, painted, sculpted or abstract medium's surface, in positive words;
   * null for the Director's own photograph, finished by its medium phrase and
   * its colours alone (`pitchFinishSentence`; the Worlds night's 24
   * photographic stills carried no surface words). It was "grain, contrast,
   * texture", and grain words then reached every still. A pitch committed to
   * the artist's style carries that entry's style tags here, whatever its
   * family.
   */
  readonly capture: string | null;
  /**
   * THE ARTIST'S STYLE THIS PITCH COMMITS TO, by its Style Playground id, or
   * null. Code copies the entry's tags into `medium.phrase` and its style tags
   * into `capture` byte for byte (`applyPitchStyles`), and its name into
   * `styleName`, so the pitch is drawn in the words that drew the proof.
   * Optional on read: a pitch stored before it had none.
   */
  readonly styleId?: string | null;
  readonly styleName?: string;
  readonly castForm: PitchCastForm;
  readonly cast: readonly PitchCastV1[];
  readonly keyFrames: readonly PitchKeyFrameV1[];
  readonly risks: readonly { readonly what: string; readonly axis: string }[];
  /*
   * WHAT THE MUSIC DOES TO THE PICTURE (the wow lab, 2026-09-25). OPTIONAL ON
   * READ: a pitch stored before these existed reads as it was; the look pass
   * asks for them on every new pitch (`lookSpectacleFindings`).
   */
  /** Three to five set pieces; every section at the song's top two energy ranks hosts one. */
  readonly setPieces?: readonly PitchSetPieceV1[];
  /** Each measured layer and each voice, as a visible thing. */
  readonly layersVisible?: readonly PitchLayerVisibleV1[];
  readonly escalation?: PitchEscalationV1 | null;
}

export interface LookV1 {
  readonly version: 1;
  readonly pitches: readonly PitchV1[];
  /** The artist's choice; null on the brain's draft. */
  readonly chosen: PitchLetter | null;
}

/** A place id from its name: lower-case words joined by "-", at most 48 characters. */
export function pitchPlaceId(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (slug || "place").slice(0, 48).replace(/-+$/g, "");
}

function readPitch(value: unknown, path: string, letter: PitchLetter): PitchV1 {
  const raw = read.object(value, path);
  const t = (key: string, max: number, allowEmpty = false) =>
    read.text(raw[key], `${path}.${key}`, { max, allowEmpty }).trim();
  if (raw.letter !== undefined && raw.letter !== letter) read.fail(`${path}.letter`, `must be "${letter}", its position`);

  const palette = read.list(raw.palette, `${path}.palette`, (entry, at) => {
    const row = read.object(entry, at);
    const name = read.text(row.name, `${at}.name`, { max: 60 }).trim();
    const colour = namedColour(name);
    if (!colour) return read.fail(`${at}.name`, `"${name}" is not a colour in the named vocabulary (name one of them; a hex is never written)`);
    /* The stored look carries the hex code looked up; any other hex is a colour nobody named. */
    if (row.hex !== undefined && (typeof row.hex !== "string" || row.hex.toUpperCase() !== colour.hex)) {
      read.fail(`${at}.hex`, "is looked up by code; write the colour's name only");
    }
    return {
      name: colour.name,
      hex: colour.hex,
      role: read.text(row.role, `${at}.role`, { max: 160 }).trim(),
      group: read.id(row.group, `${at}.group`),
    };
  }, { nonEmpty: true, max: 7 });
  if (palette.length < 2) read.fail(`${path}.palette`, "names fewer than two colours");
  const groups = new Set(palette.map((entry) => entry.group));

  const seenIds = new Set<string>();
  const places = read.list(raw.places, `${path}.places`, (entry, at) => {
    const row = read.object(entry, at);
    const name = read.text(row.name, `${at}.name`, { max: 80 }).trim();
    let placeId = pitchPlaceId(name);
    for (let n = 2; seenIds.has(placeId); n += 1) placeId = `${pitchPlaceId(name).slice(0, 44)}-${n}`;
    seenIds.add(placeId);
    const paletteGroup = read.id(row.paletteGroup, `${at}.paletteGroup`);
    if (!groups.has(paletteGroup)) read.fail(`${at}.paletteGroup`, `"${paletteGroup}" is not one of this pitch's palette groups (${[...groups].join(", ")})`);
    return {
      id: placeId,
      name,
      oneLine: read.text(row.oneLine, `${at}.oneLine`, { max: 400 }).trim(),
      kind: read.oneOf(row.kind, `${at}.kind`, ["built", "natural", "abstract"] as const),
      timeOfDay: read.text(row.timeOfDay, `${at}.timeOfDay`, { max: 40 }).trim(),
      paletteGroup,
      ...(row.scale !== undefined && row.scale !== null ? { scale: read.oneOf(row.scale, `${at}.scale`, PITCH_PLACE_SCALES) } : {}),
    };
  }, { nonEmpty: true, max: 6 });
  if (places.length < 3) read.fail(`${path}.places`, "names fewer than three places");
  const placeIds = new Set(places.map((place) => place.id));
  const placeByName = new Map(places.map((place) => [place.name.toLowerCase(), place.id]));

  const castForm = read.oneOf(raw.castForm, `${path}.castForm`, CAST_FORMS);
  const cast = read.list(raw.cast ?? [], `${path}.cast`, (entry, at): PitchCastV1 => {
    const row = read.object(entry, at);
    const why = read.text(row.why ?? "", `${at}.why`, { allowEmpty: true, max: 300 }).trim();
    if (row.needs !== undefined && row.needs !== null) {
      return { needs: read.text(row.needs, `${at}.needs`, { max: 160 }).trim(), why };
    }
    return {
      characterId: read.text(row.characterId, `${at}.characterId`, { max: 128 }).trim(),
      form: read.text(row.form ?? "", `${at}.form`, { allowEmpty: true, max: 80 }).trim(),
      why,
    };
  }, { max: 8 });
  if (castForm === "nobody" && cast.length > 0) read.fail(`${path}.cast`, "casts someone in a look whose cast form is \"nobody\"");
  const castIds = new Set(cast.flatMap((entry) => ("characterId" in entry ? [entry.characterId] : [])));

  const keyFrames = read.list(raw.keyFrames, `${path}.keyFrames`, (entry, at) => {
    const row = read.object(entry, at);
    const placeRaw = read.text(row.placeId ?? row.place, `${at}.placeId`, { max: 80 }).trim();
    const placeId = placeIds.has(placeRaw) ? placeRaw : placeByName.get(placeRaw.toLowerCase()) ?? pitchPlaceId(placeRaw);
    if (!placeIds.has(placeId)) read.fail(`${at}.placeId`, `"${placeRaw}" is not one of this pitch's places`);
    const presence = read.oneOf(row.presence, `${at}.presence`, ["none", "anonymous", "cast"] as const);
    const characterId = presence === "cast" ? read.text(row.characterId, `${at}.characterId`, { max: 128 }).trim() : null;
    if (characterId !== null && !castIds.has(characterId)) read.fail(`${at}.characterId`, "is not one of this pitch's cast");
    return {
      title: read.text(row.title, `${at}.title`, { max: 80 }).trim(),
      sectionIndex: read.number(row.sectionIndex, `${at}.sectionIndex`, { integer: true, min: 0 }),
      placeId,
      presence,
      characterId,
      size: read.oneOf(row.size, `${at}.size`, KEY_FRAME_SIZES),
      words: read.text(row.words, `${at}.words`, { max: 600 }).trim(),
    };
  }, { nonEmpty: true, max: 4 });
  if (keyFrames.length !== 4) read.fail(`${path}.keyFrames`, `holds ${keyFrames.length}; a pitch shows exactly four`);

  const voice = raw.voice === null || raw.voice === undefined ? null : (() => {
    const row = read.object(raw.voice, `${path}.voice`);
    return {
      family: read.text(row.family, `${path}.voice.family`, { max: 80 }).trim(),
      phrase: read.text(row.phrase, `${path}.voice.phrase`, { max: 300 }).trim(),
      sizeAnchor: read.text(row.sizeAnchor ?? "", `${path}.voice.sizeAnchor`, { allowEmpty: true, max: 160 }).trim(),
      behaviour: read.text(row.behaviour ?? "", `${path}.voice.behaviour`, { allowEmpty: true, max: 300 }).trim(),
    };
  })();
  /* Optional on read (a pitch stored before them has none); malformed when present is refused like any field. */
  const setPieces = raw.setPieces === undefined || raw.setPieces === null ? undefined : read.list(raw.setPieces, `${path}.setPieces`, (entry, at) => {
    const row = read.object(entry, at);
    const placeRaw = read.text(row.placeName ?? row.placeId ?? row.place, `${at}.placeName`, { max: 80 }).trim();
    const placeId = placeIds.has(placeRaw) ? placeRaw : placeByName.get(placeRaw.toLowerCase()) ?? pitchPlaceId(placeRaw);
    if (!placeIds.has(placeId)) read.fail(`${at}.placeName`, `"${placeRaw}" is not one of this pitch's places`);
    return {
      sectionIndex: read.number(row.sectionIndex, `${at}.sectionIndex`, { integer: true, min: 0 }),
      name: read.text(row.name, `${at}.name`, { max: 80 }).trim(),
      placeId,
      substrate: read.text(row.substrate, `${at}.substrate`, { max: 160 }).trim(),
      change: read.text(row.change, `${at}.change`, { max: 400 }).trim(),
      kind: read.oneOf(row.kind, `${at}.kind`, PITCH_SET_PIECE_KINDS),
    };
  }, { max: 8 });
  const layersVisible = raw.layersVisible === undefined || raw.layersVisible === null ? undefined : readLayersVisible(raw.layersVisible, `${path}.layersVisible`);
  const escalation = raw.escalation === undefined ? undefined : raw.escalation === null ? null : (() => {
    const row = read.object(raw.escalation, `${path}.escalation`);
    return {
      scale: read.text(row.scale ?? "", `${path}.escalation.scale`, { allowEmpty: true, max: 400 }).trim(),
      colour: read.text(row.colour ?? row.color ?? "", `${path}.escalation.colour`, { allowEmpty: true, max: 400 }).trim(),
      cutRate: read.text(row.cutRate ?? "", `${path}.escalation.cutRate`, { allowEmpty: true, max: 400 }).trim(),
    };
  })();
  const medium = read.object(raw.medium, `${path}.medium`);
  const structure = read.object(raw.structure, `${path}.structure`);
  const styleId = raw.styleId === undefined ? undefined : raw.styleId === null ? null : read.text(raw.styleId, `${path}.styleId`, { allowEmpty: true, max: 128 }).trim() || null;
  const styleName = styleId && raw.styleName !== undefined && raw.styleName !== null ? read.text(raw.styleName, `${path}.styleName`, { allowEmpty: true, max: 120 }).trim() : undefined;
  const anchors = read.texts(raw.anchors, `${path}.anchors`, 60).map((anchor) => anchor.trim());
  if (anchors.length < 2 || anchors.length > 4) read.fail(`${path}.anchors`, "must name two to four concrete things");
  return {
    letter,
    title: t("title", 80),
    logline: t("logline", 300),
    idea: t("idea", 1500),
    visualLaw: t("visualLaw", 300),
    structure: {
      name: read.text(structure.name, `${path}.structure.name`, { max: 80 }).trim(),
      meaning: read.text(structure.meaning, `${path}.structure.meaning`, { max: 400 }).trim(),
    },
    voice,
    worldSentence: t("worldSentence", 400),
    anchors,
    places,
    palette,
    paletteArc: read.list(raw.paletteArc ?? [], `${path}.paletteArc`, (entry, at) => {
      const row = read.object(entry, at);
      const group = read.id(row.group, `${at}.group`);
      if (!groups.has(group)) read.fail(`${at}.group`, `"${group}" is not one of this pitch's palette groups`);
      return { sectionIndex: read.number(row.sectionIndex, `${at}.sectionIndex`, { integer: true, min: 0 }), group };
    }, { max: 256 }),
    medium: {
      family: read.oneOf(medium.family, `${path}.medium.family`, MEDIUM_FAMILIES),
      phrase: read.text(medium.phrase, `${path}.medium.phrase`, { max: 300 }).trim(),
    },
    capture: read.nullableText(raw.capture, `${path}.capture`, { max: 300 })?.trim() || null,
    castForm,
    cast,
    keyFrames,
    risks: read.list(raw.risks ?? [], `${path}.risks`, (entry, at) => {
      const row = read.object(entry, at);
      return { what: read.text(row.what, `${at}.what`, { max: 400 }).trim(), axis: read.text(row.axis ?? "", `${at}.axis`, { allowEmpty: true, max: 60 }).trim() };
    }, { max: 8 }),
    ...(setPieces !== undefined ? { setPieces } : {}),
    ...(layersVisible !== undefined ? { layersVisible } : {}),
    ...(escalation !== undefined ? { escalation } : {}),
    ...(styleId !== undefined ? { styleId } : {}),
    ...(styleName ? { styleName } : {}),
  };
}

/*
 * THE LAYERS AS THE BRAIN WRITES THEM: a list of {layer, thing}, or the map
 * the lab's own note used ({"drums": "...", "sub": "..."}). Both are one
 * record; the stored shape is the list.
 */
function readLayersVisible(value: unknown, path: string): PitchLayerVisibleV1[] {
  if (Array.isArray(value)) {
    return read.list(value, path, (entry, at) => {
      const row = read.object(entry, at);
      return {
        layer: read.text(row.layer, `${at}.layer`, { max: 80 }).trim(),
        thing: read.text(row.thing, `${at}.thing`, { max: 300 }).trim(),
      };
    }, { max: 16 });
  }
  const map = read.object(value, path);
  const entries = Object.entries(map);
  if (entries.length > 16) read.fail(path, `holds ${entries.length}; the limit is 16`);
  return entries.map(([layer, thing]) => ({
    layer: read.text(layer, `${path} key`, { max: 80 }).trim(),
    thing: read.text(thing, `${path}.${layer}`, { max: 300 }).trim(),
  }));
}

function readLook(value: unknown, path: string): LookV1 {
  const raw = read.object(value, path);
  const pitchesRaw = raw.pitches;
  if (!Array.isArray(pitchesRaw) || pitchesRaw.length !== 3) return read.fail(`${path}.pitches`, "must hold exactly three pitches (A, B and C)");
  /*
   * A pitch reads nothing outside itself, and nothing across pitches is checked
   * here, so each pitch's first error is reported together: three pitches that
   * each slipped once are ONE refusal, repaired in one call (stage-kit
   * convention 8). Inside a pitch the first error still ends its read.
   */
  const pitches = read.independent(pitchesRaw, (entry, index) => readPitch(entry, `${path}.pitches[${index}]`, PITCH_LETTERS[index]));
  const chosen = raw.chosen === null || raw.chosen === undefined ? null : read.oneOf(raw.chosen, `${path}.chosen`, PITCH_LETTERS);
  return { version: 1, pitches, chosen };
}

export function parseLookV1(value: unknown): PlanningParse<LookV1> {
  return read.guarded("The look", () => readLook(value, "look"));
}

/* ------------------------------------------------------------ the style -- */

/*
 * WHAT A MEDIUM IS MADE ON IS DRAWN (2026-09-27). "gouache on toned paper",
 * the Director's own exemplar medium, put a sheet of paper with a cream border
 * and a signature around the picture in 4 of 35 stills of 5e658fe5. Reproduced
 * pixel for pixel in the Lab, the same cell with only "on toned paper" removed
 * came back full-bleed. Only the Director's own medium is refused; an artist's
 * library style keeps its words (applyPitchStyles copies them byte for byte).
 */
export const MEDIUM_SUBSTRATE = /\b(?:on|upon)\s+(?:[a-z-]+\s+){0,2}?(?:paper|canvas|board|cardboard|card|parchment|vellum|linen|newsprint|panel|silk)\b/i;

/**
 * A PITCH COMMITTED TO ONE OF THE ARTIST'S STYLES (2026-09-26). The
 * Playground's renders look the way they do because they name a medium and a
 * material [Style] line, and projects said "cinematic photograph"
 * (style-vs-projects REPORT, cause 2). A pitch that sets `styleId` carries
 * that entry's words BYTE FOR BYTE: its tags become the medium phrase and its
 * style tags the surface line, whatever the brain wrote there, and its name is
 * recorded beside the id. An id the library does not hold is refused, as a
 * retake: a pitch that claims a style it cannot carry is not that style.
 */
export function applyPitchStyles(look: LookV1, library: PlanningStylesDigest): PlanningParse<LookV1> {
  const pitches: PitchV1[] = [];
  for (const pitch of look.pitches) {
    if (!pitch.styleId) {
      const substrate = [pitch.medium.phrase, pitch.capture ?? ""].map((text) => MEDIUM_SUBSTRATE.exec(text)?.[0]).find(Boolean);
      if (substrate) {
        return { ok: false, error: `Pitch ${pitch.letter}: its medium names what it is made on ("${substrate}"), and the still draws that as a thing: a sheet with a border around the picture. Name the medium and its surface without it ("gouache, flat opaque colour, visible brush edges").` };
      }
      const { styleName: _name, ...plain } = pitch;
      pitches.push(plain);
      continue;
    }
    const entry = library.styles.find((candidate) => candidate.id === pitch.styleId);
    if (!entry) {
      return { ok: false, error: `Pitch ${pitch.letter}: styleId "${pitch.styleId}" is not one of the artist's styles. Choose an id from the style library, or write null and your own medium.` };
    }
    const words = pitchStyleWords(entry);
    if (!words.phrase) return { ok: false, error: `Pitch ${pitch.letter}: the style "${entry.name}" has no tags to be a medium. Choose another, or write null and your own medium.` };
    pitches.push({ ...pitch, medium: { family: pitch.medium.family, phrase: words.phrase }, capture: words.capture, styleId: entry.id, styleName: entry.name });
  }
  return { ok: true, value: { ...look, pitches } };
}

/**
 * WHAT A PITCH THAT COMMITS TO AN ENTRY CARRIES, byte for byte: its tags are
 * the medium phrase and its style tags the surface line, joined as the
 * Playground joins them when it renders the proof (`stylePreviewSourceSnapshot`).
 */
export function pitchStyleWords(entry: Pick<PlanningStyleEntry, "tags" | "styleTags">): { readonly phrase: string; readonly capture: string | null } {
  const capture = entry.styleTags.join(", ");
  return { phrase: entry.tags.join(", "), capture: capture.length > 0 ? capture : null };
}

/**
 * THE FINISH EVERY STILL OF ONE PALETTE GROUP CARRIES, composed by code from
 * the chosen pitch (design-style@2, 2026-09-26), never written by the brain:
 *
 *   the artist's style:  "<its tags>, <its style tags>, in <the group's
 *                  colours>", whatever its family, byte for byte: a pitch
 *                  committed to a Playground entry is drawn in the words that
 *                  drew its proof (`pitchProofBlocks`), a photographic entry
 *                  as much as a painted one;
 *   the Director's own photograph:  "<medium phrase>, in <the group's
 *                  colours>", with NO surface line -- every capture the brain
 *                  wrote for a photograph was grain and crushed blacks;
 *   otherwise:     "<medium phrase>, <surface line>, in <the group's colours>",
 *                  the Playground's own [Tags] + [Style] shape.
 *
 * A PHOTOGRAPH IS NOT FINISHED WITH NOTHING (review of 8d9d8c5a). An empty
 * finish was taken from the Worlds night, whose 24 photographic stills were
 * klein TEXT-TO-IMAGE with no input image; a Director still is a klein EDIT
 * whose Image 1 is the board's drawing, and with no finish no word of it
 * leaves the drawing's medium. The one measured drawing-edit arm without
 * grain (the look lab's E2, 2026-09-26) kept the medium phrase and the
 * colours and dropped only the grain, which is what this composes. An empty
 * finish on a drawing is unmeasured.
 *
 * `names` stands in for the group's colours when the pitch's palette has no
 * such group (a style that added one).
 */
export function pitchFinishSentence(
  pitch: Pick<PitchV1, "medium" | "capture" | "palette" | "styleId">,
  groupId: string,
  names: readonly string[] = [],
): string {
  const own = pitch.palette.filter((entry) => entry.group === groupId).map((entry) => entry.name);
  const colours = [...new Set(own.length > 0 ? own : names)];
  const clean = (text: string | null | undefined) => (text ?? "").trim().replace(/[.]+$/, "").trim();
  /* The artist's style keeps its style tags whatever its family; only the Director's own photograph has no surface line. */
  const surface = pitch.styleId || pitch.medium.family !== "photographic" ? clean(pitch.capture) : "";
  return [clean(pitch.medium.phrase), surface, colours.length > 0 ? `in ${spokenList(colours)}` : ""]
    .filter((part) => part.length > 0)
    .join(", ");
}

/** The surface line's size, in comma-separated properties (design, 2026-09-26). */
export const PITCH_SURFACE_PROPERTIES = { min: 3, max: 5 } as const;

/**
 * THE SURFACE LINE IS A MADE MEDIUM'S, AND A PHOTOGRAPH HAS NONE. A
 * photographic pitch's capture is dropped and said: its finish is its medium
 * phrase and its colours, and every capture a photograph was given was grain
 * and crushed blacks. A
 * drawn, painted, sculpted or abstract pitch with none is asked once for three
 * to five material properties. A pitch committed to the artist's style carries
 * the entry's words and is not held to either.
 */
export function lookSurfaceFindings(look: LookV1): { readonly look: LookV1; readonly findings: readonly PlanningFinding[] } {
  const findings: PlanningFinding[] = [];
  const pitches = look.pitches.map((pitch, index) => {
    if (pitch.styleId) return pitch;
    const path = `pitches[${index}].capture`;
    if (pitch.medium.family === "photographic") {
      if (pitch.capture === null) return pitch;
      findings.push({
        code: "SURFACE-PHOTO", severity: "report", path, match: pitch.capture,
        message: `Pitch ${pitch.letter} is a photograph, so it has no surface line: "${pitch.capture}" is dropped. A photograph is finished by its medium phrase and its colours.`,
        measuredRef: "the Worlds night 2026-09-25: 24 of 24 photographic stills carried no surface words",
      });
      return { ...pitch, capture: null };
    }
    const parts = commaParts(pitch.capture);
    if (parts.length === 0) {
      findings.push({
        code: "SURFACE-MISSING", severity: "gate", retake: "once", path,
        message: `Pitch ${pitch.letter} is ${pitch.medium.family} and has no surface line. Write capture as ${PITCH_SURFACE_PROPERTIES.min} to ${PITCH_SURFACE_PROPERTIES.max} material properties of its surface, comma-separated, in positive words ("soft graphite shading, rough paper tooth, smudged edges"). It is how every still of the piece is finished.`,
        measuredRef: "style-vs-projects REPORT 2026-09-26, cause 2: the Playground names a medium and a material line",
      });
    } else if (parts.length < PITCH_SURFACE_PROPERTIES.min || parts.length > PITCH_SURFACE_PROPERTIES.max) {
      findings.push({
        code: "SURFACE-COUNT", severity: "report", path, match: pitch.capture ?? "",
        message: `Pitch ${pitch.letter}'s surface line names ${parts.length} propert${parts.length === 1 ? "y" : "ies"}; the target is ${PITCH_SURFACE_PROPERTIES.min} to ${PITCH_SURFACE_PROPERTIES.max}. (Unmeasured.)`,
      });
    }
    return pitch;
  });
  return { look: { ...look, pitches }, findings };
}

/** The chosen pitch of an accepted look, or null when none is chosen (or the content is not a look). */
export function chosenPitch(value: unknown): PitchV1 | null {
  const parsed = parseLookV1(value);
  if (!parsed.ok || !parsed.value.chosen) return null;
  return parsed.value.pitches.find((pitch) => pitch.letter === parsed.value.chosen) ?? null;
}

/* ------------------------------------------------------------ cast rules -- */

/**
 * Cast follows the look, checked against the library as recorded. Each
 * problem is a BLOCK: a cast of the wrong form binds the wrong pixels as
 * identity, and no retake count makes that acceptable. Returns the look with
 * each cast member's form taken from the library (the library records it; the
 * brain only restates it), and the findings.
 */
export type ProductionCastPitch = Pick<PitchV1, "letter" | "medium" | "castForm" | "cast">;
/** One cast authority for music and Film production design; no song fields are read. */
export function productionCastFindings<T extends ProductionCastPitch>(pitch: T, library: PlanningCastDigest, at = "pitch"): { readonly pitch: T; readonly findings: readonly PlanningFinding[] } {
  const findings: PlanningFinding[] = [];
  const byId = new Map(library.characters.map((character) => [character.id, character]));
  const block = (path: string, message: string, match?: string) => findings.push({
    code: "CAST", severity: "block", path, message, ...(match ? { match } : {}),
    measuredRef: "owner 2026-09-24: cast follows the look; D9 never cast by default",
  });
  const family = pitch.medium.family;
    const named = mediumPhraseFamilies(pitch.medium.phrase);
    /* A photograph named alongside a hand-made technique ("ink on a photograph") is a mixed medium; only a phrase naming none of its declared family is a contradiction. */
    const contradicts = named.length > 0 && !named.includes(family) && !(HAND_MADE.has(family) && named.some((word) => HAND_MADE.has(word)));
    if (contradicts) {
      block(`${at}.medium`, `Pitch ${pitch.letter} declares a ${family} medium and describes it as "${pitch.medium.phrase}", which is ${named.join(" or ")}. The cast follows what the picture is: make the family and the phrase agree.`, pitch.medium.phrase);
    }
    if (!MEDIUM_CASTS[family].includes(pitch.castForm)) {
      block(`${at}.castForm`, `Pitch ${pitch.letter} is ${family} and casts ${pitch.castForm} characters. A ${family} look casts ${MEDIUM_CASTS[family].filter((form) => form !== "nobody").join(" or ")} characters (or nobody): ${pitch.castForm === "human" ? `a photographic reference is never cast into a ${family} look` : "the reference would be bound as identity into the wrong kind of picture"}. Cast what the look can carry, or say which version is needed.`);
    }
    if (pitch.castForm === "nobody" && pitch.cast.length) block(`${at}.cast`, `Pitch ${pitch.letter} casts nobody; it cannot bind a character or an unmet need.`);
    const cast = pitch.cast.map((entry, c) => {
      if (!("characterId" in entry)) return entry;
      const character = byId.get(entry.characterId);
      if (!character) {
        block(
          `${at}.cast[${c}].characterId`,
          library.pieceOnly
            /* The id may well be in the library; the artist turned the library off for this piece (`planningCastableDigest`). */
            ? `Pitch ${pitch.letter} casts "${entry.characterId}", which is not a character made for this piece. The library is off for this piece: cast one made or picked for it, cast by need, or cast nobody.`
            : `Pitch ${pitch.letter} casts "${entry.characterId}", which is not in the character library.`,
          entry.characterId,
        );
        return entry;
      }
      if (!character.castForm) {
        block(`${at}.cast[${c}]`, `Pitch ${pitch.letter} casts ${character.name}, whose form the library does not record, so nothing says it matches this look. Record the character's form first, or cast by need.`, character.name);
        return entry;
      }
      if (!mediumSupportsCharacterEmbodiment(family, character.castForm.embodiment)) {
        block(`${at}.cast[${c}]`, `Pitch ${pitch.letter}'s ${family} medium cannot cast ${character.name}'s recorded ${character.castForm.embodiment} form. Cast a form this medium supports, or say which version is needed.`, character.name);
      }
      return { characterId: entry.characterId, form: character.castForm.form, why: entry.why };
    });
  return { pitch: { ...pitch, cast }, findings };
}
export function lookCastFindings(look: LookV1, library: PlanningCastDigest): { readonly look: LookV1; readonly findings: readonly PlanningFinding[] } {
  const checked = look.pitches.map((pitch, at) => productionCastFindings(pitch, library, `pitches[${at}]`));
  return { look: { ...look, pitches: checked.map((item) => item.pitch) }, findings: checked.flatMap((item) => item.findings) };
}

/* ------------------------------------------------------------ divergence -- */

const GENERIC: ReadonlySet<string> = new Set(PLANNING_VOCABULARY.genericWorldWords.words);
const COLOUR_WORDS: ReadonlySet<string> = new Set(namedColourNames().flatMap((name) => planningWords(name)));

/* A plural and its singular are one noun here ("channels", "channel"). */
function stem(word: string): string {
  return word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

/** The words that describe a pitch's WORLD: what it is made of, not how it is argued. */
function worldText(pitch: PitchV1): string {
  return [
    pitch.worldSentence,
    ...pitch.anchors,
    ...pitch.places.flatMap((place) => [place.name, place.oneLine]),
    pitch.voice?.phrase ?? "",
    pitch.medium.phrase,
    ...pitch.keyFrames.map((frame) => frame.words),
  ].join(" \n ");
}

function allProse(pitch: PitchV1): string {
  return [
    pitch.title, pitch.logline, pitch.idea, pitch.visualLaw, pitch.structure.meaning, worldText(pitch),
    pitch.voice?.behaviour ?? "", pitch.capture ?? "", ...pitch.risks.map((risk) => risk.what),
  ].join(" \n ");
}

function contentGramsByLine(text: string, n: number): Set<string> {
  const out = new Set<string>();
  /* Within a line only: a run across two fields is not a sentence anyone wrote. */
  for (const line of text.split("\n")) for (const gram of contentNgrams(line, n)) out.add(gram);
  return out;
}

/**
 * THE DIVERGENCE CHECK (design §4.7 items 2 and 3): three pitches that share a
 * content noun in their worlds ("liquid" in all three, `vb_pitch.md`) or a
 * sentence of five words ("As the chord shifts to B-flat major") are one idea
 * wearing three coats. Retaken ONCE (the parent's rule for this slice) and
 * then recorded, so the artist sees it rather than a fourth answer.
 */
export function lookDivergenceFindings(look: LookV1, own: LookOwnWords = {}): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  /*
   * THE PIECE'S OWN MATERIAL IS NOT CONVERGENCE. Every pitch is told to obey
   * the artist's words, so a noun from the treatment, the lyrics or the
   * notes' quotes in all three is the brief being honoured, and a person noun
   * or a cast form in all three is the same cast; retaking over either told
   * the brain to drop the artist's motif (review 2026-09-24).
   */
  const excluded = new Set([
    ...(own.texts ?? []).flatMap((text) => contentWords(text).map(stem)),
    ...(own.castForms ?? []).flatMap((text) => contentWords(text).map(stem)),
    ...PERSON_WORDS,
  ]);
  const nounSets = look.pitches.map((pitch) => new Set(
    contentWords(worldText(pitch)).map(stem).filter((word) => word.length >= 4 && !GENERIC.has(word) && !COLOUR_WORDS.has(word) && !excluded.has(word)),
  ));
  const shared = [...nounSets[0]].filter((word) => nounSets.every((set) => set.has(word))).sort();
  if (shared.length > 0) {
    findings.push({
      code: "DIVERGE-MOTIF",
      severity: "gate",
      retake: "once",
      path: "pitches",
      match: shared.join(", "),
      message: `All three pitches build their worlds from ${shared.map((word) => `"${word}"`).join(", ")}. Three pitches that share a material are one idea three times; each world must be made of its own things.`,
      measuredRef: "design §4.7 item 2 (convergent motif); vb_pitch.md: all three 35B pitches 'liquid' (2026-09-24)",
    });
  }
  /*
   * CONTENT WORDS ONLY. Counted over every word, three pitches that each obeyed
   * the fill rule ("fills the entire frame from edge to edge at very close
   * range") or placed someone "in profile at the right third" shared a
   * "template" and were retaken off the wording the craft rules require
   * (review 2026-09-24). Grammar and the composer's mechanics are dropped
   * first, as the leak check drops them.
   */
  const grams = look.pitches.map((pitch) => contentGramsByLine(allProse(pitch), 5));
  const template = [...grams[0]].filter((gram) => grams.every((set) => set.has(gram))).sort();
  if (template.length > 0) {
    findings.push({
      code: "DIVERGE-TEMPLATE",
      severity: "gate",
      retake: "once",
      path: "pitches",
      match: template.slice(0, 3).join(" | "),
      message: `All three pitches share the sentence "${template[0]}". A template sentence means the three were written as one; write each in its own words.`,
      measuredRef: "design §4.7 item 3 (template sentence); vb_pitch.md 'As the chord shifts to B-flat major' in all three (2026-09-24)",
    });
  }
  /*
   * THE SAME MEDIUM OR THE SAME PALETTE THREE TIMES. The prompt asks the three
   * to differ in medium and palette, and the nouns above never see either:
   * three photographic pitches in one violet, cyan and amber were one look
   * (review 2026-09-24; that palette is the house convergence the owner
   * guards against). Once, then recorded.
   */
  const families = new Set(look.pitches.map((pitch) => pitch.medium.family));
  if (families.size === 1) {
    findings.push({
      code: "DIVERGE-MEDIUM", severity: "gate", retake: "once", path: "pitches", match: [...families][0],
      message: `All three pitches are ${[...families][0]}. Three pitches differ in medium and finish; make at least one of them something else.`,
      measuredRef: "design §4.7 (divergence); the look prompt's own 'differ in everything'",
    });
  }
  const paletteSets = look.pitches.map((pitch) => new Set(pitch.palette.map((entry) => entry.name.toLowerCase())));
  const sharedColours = [...paletteSets[0]].filter((name) => paletteSets.every((set) => set.has(name))).sort();
  if (sharedColours.length > 0) {
    findings.push({
      code: "DIVERGE-PALETTE", severity: "gate", retake: "once", path: "pitches", match: sharedColours.join(", "),
      message: `All three palettes use ${sharedColours.join(", ")}. Three pitches with a colour in common drift toward one look; give each its own colours.`,
      measuredRef: "design §4.7 (divergence)",
    });
  }
  return findings;
}

/** This piece's own words (treatment, brief, lyrics, the notes' quotes) and its cast forms: never counted as convergence. */
export interface LookOwnWords {
  readonly texts?: readonly string[];
  readonly castForms?: readonly string[];
}

/* Nouns for a person: a pitch casting one form three times is one cast, not one idea. */
const PERSON_WORDS: readonly string[] = [
  "man", "woman", "person", "people", "figure", "child", "girl", "boy", "keeper", "being", "someone", "stranger", "singer", "dancer", "watcher",
];

/* ------------------------------------------------------------ prose -- */

/**
 * Every field of a look that is words, for the prose checks and the leak
 * check. Render-bound fields are the ones a proof, a place pass or a sketch
 * will compose: the world sentence, the places' lines, the key frames' words,
 * the medium and capture, the voice as it is drawn.
 *
 * A pitch committed to the artist's style carries that entry's words as its
 * medium and capture: they are not the brain's, so they are not here (not
 * linted as the brain's, never a leak of another piece that used the same
 * entry) but in `lookStyleWordFields`.
 */
export function lookProseFields(look: LookV1): PlanningProseField[] {
  return look.pitches.flatMap((pitch, p) => {
    const at = `pitches[${p}]`;
    const own = !pitch.styleId;
    return [
      { path: `${at}.title`, text: pitch.title, renderBound: false },
      { path: `${at}.logline`, text: pitch.logline, renderBound: false },
      { path: `${at}.idea`, text: pitch.idea, renderBound: false },
      { path: `${at}.visualLaw`, text: pitch.visualLaw, renderBound: false },
      { path: `${at}.structure.meaning`, text: pitch.structure.meaning, renderBound: false },
      { path: `${at}.worldSentence`, text: pitch.worldSentence, renderBound: true },
      { path: `${at}.anchors`, text: pitch.anchors.join(", "), renderBound: true },
      ...(own
        ? [
          { path: `${at}.medium.phrase`, text: pitch.medium.phrase, renderBound: true },
          { path: `${at}.capture`, text: pitch.capture ?? "", renderBound: true },
        ]
        : []),
      { path: `${at}.voice.phrase`, text: pitch.voice?.phrase ?? "", renderBound: true },
      { path: `${at}.voice.behaviour`, text: pitch.voice?.behaviour ?? "", renderBound: false },
      ...pitch.places.map((place, i) => ({ path: `${at}.places[${i}].oneLine`, text: place.oneLine, renderBound: true })),
      ...pitch.keyFrames.map((frame, i) => ({ path: `${at}.keyFrames[${i}].words`, text: frame.words, renderBound: true })),
      ...pitch.risks.map((risk, i) => ({ path: `${at}.risks[${i}].what`, text: risk.what, renderBound: false })),
      /* A set piece's opening and change are drawn (the opening's still and its one-change edit); its name is a caption. */
      ...(pitch.setPieces ?? []).flatMap((piece, i) => [
        { path: `${at}.setPieces[${i}].name`, text: piece.name, renderBound: false },
        { path: `${at}.setPieces[${i}].substrate`, text: piece.substrate, renderBound: true },
        { path: `${at}.setPieces[${i}].change`, text: piece.change, renderBound: true },
      ]),
      ...(pitch.layersVisible ?? []).map((row, i) => ({ path: `${at}.layersVisible[${i}].thing`, text: row.thing, renderBound: true })),
      ...(pitch.escalation
        ? [
          { path: `${at}.escalation.scale`, text: pitch.escalation.scale, renderBound: false },
          { path: `${at}.escalation.colour`, text: pitch.escalation.colour, renderBound: false },
          { path: `${at}.escalation.cutRate`, text: pitch.escalation.cutRate, renderBound: false },
        ]
        : []),
    ];
  });
}

/** The artist's style words a committed pitch carries: render-bound, and the artist's (`lintPlanningProse` `artistWords`). */
export function lookStyleWordFields(look: LookV1): PlanningProseField[] {
  return look.pitches.flatMap((pitch, p) => (pitch.styleId
    ? [
      { path: `pitches[${p}].medium.phrase`, text: pitch.medium.phrase, renderBound: true },
      { path: `pitches[${p}].capture`, text: pitch.capture ?? "", renderBound: true },
    ]
    : []));
}

/** The option letters of a look, for the accept route's choice. */
export function lookOptions(value: unknown): PitchLetter[] {
  const parsed = parseLookV1(value);
  return parsed.ok ? parsed.value.pitches.map((pitch) => pitch.letter) : [];
}

/* ------------------------------------------------------------ proofs -- */

/** One key frame's proof as the concept lane composes it: the four blocks, and a title for the card that is never composed. */
export interface PitchProofBlocks {
  readonly title: string;
  readonly tags: readonly string[];
  readonly target: readonly string[];
  readonly design: string;
  readonly style: readonly string[];
}

const PROOF_MAX_TAGS = 8;

function commaParts(text: string | null): string[] {
  return (text ?? "").split(",").map((part) => part.trim().replace(/\s+/g, " ").replace(/[.]+$/, "")).filter(Boolean);
}

/** "magenta", "magenta and cyan", "magenta, terracotta and midnight blue". */
function spokenList(names: readonly string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The palette entries a key frame is lit by: its place's group, in palette order. */
export function pitchFrameColours(pitch: PitchV1, frameIndex: number): readonly PitchPaletteEntryV1[] {
  const frame = pitch.keyFrames[frameIndex];
  const place = frame ? pitch.places.find((candidate) => candidate.id === frame.placeId) : undefined;
  return place ? pitch.palette.filter((entry) => entry.group === place.paletteGroup) : [];
}

/**
 * THE REDUCED COMPILER (design §4.8, S7): a pitch key frame as the concept
 * lane draws it, from the pitch's own fields only.
 *
 *   [Tags]    the medium phrase, split at its commas
 *   [Target]  the frame's title (the fallback #167's frames used)
 *   [Design]  the frame's words, verbatim: they are the artist's to edit
 *   [Style]   the capture, split at its commas, and ONE colour clause naming
 *             the colours of the frame's place's palette group, by name
 *
 * Never a hex (W9: characters to the model), never a colour's role ("the
 * neon tubes over the wheel" is a thing to draw), never the logline, the idea
 * or the visual law, never a name. "palette of" makes the names read as
 * colours; bone, pearl and oyster are also objects (§8ag: the model ADDS).
 * Proofs test whether the MEDIUM lands, not identity: a cast frame is drawn
 * from its form words alone and no reference is bound.
 */
export function pitchProofBlocks(pitch: PitchV1, frameIndex: number): PitchProofBlocks {
  const frame = pitch.keyFrames[frameIndex];
  if (!frame) throw new Error(`Pitch ${pitch.letter} has no key frame ${frameIndex + 1}.`);
  const colours = [...new Set(pitchFrameColours(pitch, frameIndex).map((entry) => entry.name))];
  return {
    title: `${pitch.letter} · ${frame.title}`.slice(0, 80),
    tags: commaParts(pitch.medium.phrase).slice(0, PROOF_MAX_TAGS),
    target: [frame.title],
    design: frame.words,
    style: [...commaParts(pitch.capture), ...(colours.length > 0 ? [`palette of ${spokenList(colours)}`] : [])],
  };
}

type ProofConcept = Pick<StoryboardConceptV1, "id" | "role" | "pitchLetter" | "pitchFrameIndex" | "tags" | "target" | "design" | "style" | "art" | "artRunId" | "updatedAt">;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/** Whether a board concept is the proof of this letter's key frame, drawn from exactly these blocks. */
export function pitchProofConceptMatches(concept: ProofConcept, letter: string, frameIndex: number, blocks: PitchProofBlocks, role: "pitch" | "film-pitch" = "pitch"): boolean {
  return concept.role === role
    && concept.pitchLetter === letter
    && concept.pitchFrameIndex === frameIndex
    && sameList(concept.tags, blocks.tags)
    && sameList(concept.target, blocks.target)
    && concept.design === blocks.design
    && sameList(concept.style, blocks.style);
}

/**
 * The proof of a pitch's key frame on the board, or null. Matched by the
 * composed blocks, so words the artist edited never show a picture drawn from
 * the old words, and the proof survives the choice (the accepted version
 * carries the same pitch words). A drawn one first, then one in flight.
 */
export function pitchProofConcept<T extends ProofConcept>(concepts: readonly T[] | null | undefined, pitch: PitchV1, frameIndex: number): T | null {
  const blocks = pitchProofBlocks(pitch, frameIndex);
  const matches = (concepts ?? []).filter((concept) => pitchProofConceptMatches(concept, pitch.letter, frameIndex, blocks));
  const rank = (concept: T) => (concept.art ? 2 : concept.artRunId !== null ? 1 : 0);
  return [...matches].sort((a, b) => rank(b) - rank(a) || b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

/** One section of the song as a pitch colours it: its group's colours, and the key frames that fall in it. */
export interface PitchColourScriptCell {
  readonly sectionIndex: number;
  /** The palette group the arc names for this section; null when only a key frame names the section. */
  readonly group: string | null;
  /** The group's colours in palette order, with the hex code looked up: for the swatch, never for a prompt. */
  readonly colours: readonly { readonly name: string; readonly hex: string }[];
  /** Indexes into `keyFrames` of the frames set in this section. */
  readonly keyFrames: readonly number[];
}

/**
 * THE COLOUR SCRIPT ACROSS THE SONG: one cell per section the palette arc
 * colours, in song order, each with its group's colours, and each key frame
 * marked in its section. A section that only a key frame names is a cell with
 * no colour, so no key frame drops off the script. Pure: the swatches the
 * card paints are the named vocabulary's.
 */
export function pitchColourScript(pitch: PitchV1): readonly PitchColourScriptCell[] {
  const bySection = new Map<number, string>();
  for (const entry of pitch.paletteArc) bySection.set(entry.sectionIndex, entry.group);
  const sections = [...new Set([...bySection.keys(), ...pitch.keyFrames.map((frame) => frame.sectionIndex)])].sort((a, b) => a - b);
  return sections.map((sectionIndex) => {
    const group = bySection.get(sectionIndex) ?? null;
    return {
      sectionIndex,
      group,
      colours: group ? pitch.palette.filter((entry) => entry.group === group).map((entry) => ({ name: entry.name, hex: entry.hex })) : [],
      keyFrames: pitch.keyFrames.flatMap((frame, index) => (frame.sectionIndex === sectionIndex ? [index] : [])),
    };
  });
}
