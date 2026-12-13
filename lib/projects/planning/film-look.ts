import { parseFilmLookV1, type FilmLookV1, type FilmPitchV1 } from "./film-look-types";
import type { FilmNotesReadingV1 } from "./film-notes";
import { MEDIUM_CASTS, MEDIUM_SUBSTRATE, mediumPhraseFamilies, mediumSupportsCharacterEmbodiment, pitchStyleWords, productionCastFindings, type PitchMediumFamily } from "./look-types";
import { planningReader as read, type PlanningParse } from "./director-types";
import type { PlanningCastDigest, PlanningStylesDigest } from "./sources";
import type { PlanningFinding, PlanningProseField } from "./planning-findings";
import { planningSha, planningJsonValue } from "./staleness";
import type { FilmAdoptedDesignsV1 } from "./film-adopted-design-source-server";
import { namedColourNames } from "./named-colours";
import { filmLibraryPromptPalette, type FilmLibrarySelectionV1, type FilmLibrarySource } from "./film-library";
import { indoorWordIn } from "./film-shot-render-checks";
import { filmSpanText } from "./film-sources";
import { FILM_SEASONS_CHECKED_FROM, filmStorySeasons, type FilmSeason } from "./film-seasons";

export interface FilmLookMaterial {
  readonly notes: FilmNotesReadingV1;
  readonly castPolicy?: import("./film-visual").FilmCastPolicySourceV1;
  readonly cast: PlanningCastDigest;
  readonly styles: PlanningStylesDigest;
  readonly colourNames: readonly string[];
  readonly adoptedStoryDesigns?: FilmAdoptedDesignsV1;
  /** The film's library (look@6): absent on material read before it existed, and empty when nothing is picked or bound. */
  readonly library?: FilmLookLibraryMaterial;
  /** The media the artist asked for in so many words, or already chose (`filmLookAskedMedia`): offered whoever is in the film. */
  readonly askedMedia?: readonly PitchMediumFamily[];
}

/**
 * THE FILM'S LIBRARY AS THE LOOK READS IT (look@6, 2026-11-16): the existing
 * places and characters the artist picked or the adopted story bound
 * (`filmLibrarySelection`), each place with its world, its quoted description
 * and the colours code MEASURED from its picture. Never a hex: names only.
 */
export interface FilmLookLibraryMaterial {
  readonly places: readonly {
    readonly locationId: string;
    readonly name: string;
    readonly world: string | null;
    readonly worldLook: string | null;
    readonly description: string;
    readonly source: FilmLibrarySource;
    readonly measuredPalette: readonly { readonly name: string; readonly share: number }[] | null;
  }[];
  readonly characters: readonly { readonly characterId: string; readonly name: string; readonly source: FilmLibrarySource }[];
}

/** The library material of one resolved selection, in the selection's order. */
export function filmLookLibraryMaterial(selection: FilmLibrarySelectionV1): FilmLookLibraryMaterial {
  return {
    places: selection.locations.map((entry) => ({ locationId: entry.id, name: entry.name, world: entry.worldName, worldLook: entry.worldLook,
      description: entry.description, source: entry.source, measuredPalette: filmLibraryPromptPalette(entry) })),
    characters: selection.characters.map((entry) => ({ characterId: entry.id, name: entry.name, source: entry.source })),
  };
}

/** Short selectors exist only in this invocation's recorded array. Stored looks keep the original IDs. */
export function filmLookStyleCatalog(library: PlanningStylesDigest) {
  const ids = new Set<string>();
  return library.styles.map((entry, index) => {
    if (ids.has(entry.id)) read.fail("film.styles", "has a duplicate recorded identity");
    ids.add(entry.id);
    const { id: _id, ...words } = entry;
    return { styleRef: `style-${index + 1}`, ...words, recognizedMediumFamilies: mediumPhraseFamilies(pitchStyleWords(entry).phrase) };
  });
}
/* A medium named outright. Never `mediumPhraseFamilies`: in a story "she felt cold" and "curtains drawn" name no medium. */
const ASKED_MEDIA: readonly (readonly [RegExp, PitchMediumFamily])[] = [
  [/\b(?:anime|cartoons?|manga|comic[- ]book|hand[- ]drawn|animated|animation)\b/gi, "drawn"],
  [/\b(?:watercolou?r|gouache|oil painting)\b/gi, "painted"],
  [/\b(?:stop[- ]motion|claymation|clay animation|puppet animation|plasticine)\b/gi, "sculpted"],
];
/** The media the artist's own words ask for; "not a cartoon" asks for none. */
export function filmLookAskedMedia(texts: readonly (string | null | undefined)[]): PitchMediumFamily[] {
  return ASKED_MEDIA.filter(([pattern]) => texts.some((text) => [...(text ?? "").matchAll(pattern)]
    .some((match) => !/\b(?:no|not|never|without|isn't|don't|instead of|rather than)\b[^.,;!?]{0,20}$/i.test(text!.slice(0, match.index))))).map(([, family]) => family);
}
/** The film's own characters (picked by the artist or cast by the adopted story) whose form the library records. */
function filmLookOwnCast(material: Pick<FilmLookMaterial, "cast" | "library">) {
  const own = new Set((material.library?.characters ?? []).map((character) => character.characterId));
  return material.cast.characters.flatMap((character) => own.has(character.id) && character.castForm ? [{ id: character.id, embodiment: character.castForm.embodiment }] : []);
}
/**
 * EVERY LOOK CAN SHOW THE FILM'S OWN CHARACTERS (film-look@8; owner, 2026-12-04, of a felt-and-clay look offered to a film
 * with a photographed woman in it: "this shouldnt have been a option if we are using a human like char"). The prompt asked
 * for it and allowed "state the need" beside it, so two looks of three dropped her. Now the answer cannot name another
 * medium, unless the artist asked for it. Characters no one medium can hold leave every medium open, as before.
 */
export function filmLookMediumFamilies(material: Pick<FilmLookMaterial, "cast" | "library" | "askedMedia">): readonly PitchMediumFamily[] {
  const all = Object.keys(MEDIUM_CASTS) as PitchMediumFamily[], own = filmLookOwnCast(material);
  const fits = all.filter((family) => own.every((character) => mediumSupportsCharacterEmbodiment(family, character.embodiment)));
  return own.length && fits.length ? all.filter((family) => fits.includes(family) || material.askedMedia?.includes(family)) : all;
}
/** The saved styles a look of this film may use: none whose own words name only media it may not. */
export function filmLookStyleOffers(material: Pick<FilmLookMaterial, "cast" | "library" | "askedMedia" | "styles">) {
  const families = filmLookMediumFamilies(material);
  return filmLookStyleCatalog(material.styles).filter((style) => !style.recognizedMediumFamilies.length || style.recognizedMediumFamilies.some((family) => families.includes(family)));
}
/** The artist's own words for the film, which its seasons are read from. */
export const filmLookStoryText = (material: Pick<FilmLookMaterial, "notes">) => `${material.notes.notes.source.treatment ?? ""}\n${material.notes.notes.source.brief ?? ""}`;
/** Only the identities admitted in this invocation can appear in generated ID fields. */
export function filmLookEligibleCastIds(material: FilmLookMaterial): readonly string[] {
  return material.cast.characters.filter(character => character.castForm !== null).map(character => character.id);
}
/** Decoder constraints for new v2 answers only; historical parsers remain the final authority. */
export function filmLookGenerationSchema(material: FilmLookMaterial): Readonly<Record<string,unknown>> {
  const object=(properties:Record<string,unknown>,optional:readonly string[]=[])=>({type:"object",additionalProperties:false,required:Object.keys(properties).filter(key=>!optional.includes(key)),properties});
  // Leave long text limits to the existing parser: large repetition bounds exceed the pinned grammar parser.
  const text=()=>({type:"string",minLength:1});
  const values=(entries:readonly(string|number|null)[])=>({enum:entries});
  const list=(items:Record<string,unknown>,minItems:number,maxItems:number)=>({type:"array",minItems,maxItems,items});
  const nullable=(value:Record<string,unknown>)=>({anyOf:[value,{type:"null"}]});
  const ids=filmLookEligibleCastIds(material),sceneIds=material.notes.notes.scenes.map(scene=>scene.id);
  // A place may name only a library place this film selected; with none selected the field does not exist (look@5's exact shape).
  const libraryPlaceIds=(material.library?.places??[]).map(place=>place.locationId);
  if(!sceneIds.length)throw new Error("The Film look schema needs its exact accepted source scenes.");
  /* A story told in seasons has a key frame and a palette group for each, and a place unless the library has it (film-look@9). */
  const told=filmStorySeasons(filmLookStoryText(material)).length,seasons=told>=FILM_SEASONS_CHECKED_FROM?told:0;
  const cast=[object({needs:text(),why:text()})];
  if(ids.length)cast.push(object({characterId:values(ids),form:text(),why:text()}));
  const frame={title:text(),sceneId:values(sceneIds),placeId:text(),size:values(["wide","medium","close","detail","fill","open"]),words:text()};
  const frames=[object({...frame,presence:values(["none","anonymous"]),characterId:{type:"null"}})];
  if(ids.length)frames.push(object({...frame,presence:values(["cast"]),characterId:values(ids)}));
  if(ids.length>=2)frames.push(object({...frame,presence:values(["ensemble"]),characterId:{type:"null"},characterIds:{...list(values(ids),2,2),uniqueItems:true}}));
  const pitch=object({
    letter:values(["A","B","C"]),title:text(),logline:text(),idea:text(),visualLaw:text(),worldSentence:text(),anchors:list(text(),0,16),
    /* setting (look@7): required of every new place, so the pitch says which of its places is an inside. */
    places:list(object({name:text(),oneLine:text(),kind:values(["built","natural","abstract"]),setting:values(["interior","exterior"]),timeOfDay:text(),paletteGroup:text(),scale:values(["vast","room","close"]),
      ...(libraryPlaceIds.length?{locationId:values(libraryPlaceIds)}:{})},["scale","locationId"]),libraryPlaceIds.length?1:Math.max(1,seasons),32),
    palette:list(object({name:values(namedColourNames()),role:text(),group:text()}),Math.max(1,seasons*2),16),
    medium:object({family:values(filmLookMediumFamilies(material)),phrase:text()}),capture:nullable(text()),
    styleRef:values([null,...filmLookStyleOffers(material).map(style=>style.styleRef)]),castForm:values(["human","drawn","light-being","nobody"]),
    cast:list({anyOf:cast},0,32),story:list(object({sceneId:values(sceneIds),intention:text(),placeIds:list(text(),1,32)}),sceneIds.length,sceneIds.length),
    keyFrames:list({anyOf:frames},Math.max(1,seasons),8),risks:list(object({what:text(),axis:text()}),0,16),
  });
  return object({version:values([2]),pitches:list(pitch,3,3),chosen:{type:"null"}});
}
/** Generation v2 removes opaque style-ID copying. It compiles to the unchanged historical v1 contract. */
function resolveFilmLookStyleSelections(value: unknown, library: PlanningStylesDigest): PlanningParse<unknown> {
  return read.guarded("The Film style selections", () => {
    const raw = read.object(value, "film.look");
    if (raw.version !== 2) return value;
    const catalog = filmLookStyleCatalog(library);
    const pitches = read.list(raw.pitches, "film.look.pitches", (entry, at) => {
      const pitch = read.object(entry, at);
      if (Object.hasOwn(pitch, "styleId") || Object.hasOwn(pitch, "styleName")) read.fail(at, "generation v2 uses styleRef only; do not copy styleId or styleName");
      const styleRef = pitch.styleRef;
      if (styleRef !== null && (typeof styleRef !== "string" || !catalog.some(row => row.styleRef === styleRef))) read.fail(at + ".styleRef", "must be null or one exact selector in this invocation's STYLE_CATALOG_JSON");
      const index = styleRef === null ? -1 : catalog.findIndex(row => row.styleRef === styleRef);
      const { styleRef: _ref, ...rest } = pitch;
      return { ...rest, styleId: index < 0 ? null : library.styles[index].id, styleName: null };
    }, { max: 3 });
    if (Array.isArray(raw.pitches)) for (let at = 0; at < raw.pitches.length; at++) if (!Object.hasOwn(raw.pitches, at)) read.fail("film.look.pitches", "has a missing entry");
    return { ...raw, version: 1, pitches };
  });
}
/** Source scenes are never created, removed or reordered to make a choice fit. No dialogue text is rewritten here. */
export function filmLookSceneError(look: FilmLookV1, notes: FilmNotesReadingV1): string | null {
  const expected = notes.notes.scenes.map((scene) => scene.id);
  if (!expected.length) return "The Film reading has no resolved source scenes. Resolve its scene boundaries before requesting choices.";
  for (const pitch of look.pitches) if (JSON.stringify(pitch.story.map((scene) => scene.sceneId)) !== JSON.stringify(expected)) return `Film pitch ${pitch.letter} must retain every accepted source scene exactly once in its recorded order.`;
  return null;
}
/** Shared style-word owner supplies exact bytes; selected artist words are not rewritten as planner prose. */
export function applyFilmLookStyles(look: FilmLookV1, library: PlanningStylesDigest): PlanningParse<FilmLookV1> {
  const pitches: FilmPitchV1[] = [];
  for (const pitch of look.pitches) {
    if (!pitch.styleId) {
      const substrate = [pitch.medium.phrase, pitch.capture ?? ""].map((text) => MEDIUM_SUBSTRATE.exec(text)?.[0]).find(Boolean);
      if (substrate) return { ok: false, error: `Film pitch ${pitch.letter} names the medium's substrate (${substrate}); name the medium without the physical sheet or support.` };
      pitches.push({ ...pitch, styleName: null }); continue;
    }
    const entry = library.styles.find((entry) => entry.id === pitch.styleId);
    if (!entry) return { ok: false, error: `Film pitch ${pitch.letter} names an unavailable artist style (${pitch.styleId}).` };
    const words = pitchStyleWords(entry);
    if (!words.phrase.trim()) return { ok: false, error: `Film pitch ${pitch.letter}'s artist style has no medium tags.` };
    pitches.push({ ...pitch, medium: { family: pitch.medium.family, phrase: words.phrase }, capture: words.capture, styleId: entry.id, styleName: entry.name });
  }
  // A long style is refused by the contract, never silently shortened.
  return parseFilmLookV1({ ...look, pitches });
}
export function parseFilmLookProposal(value: unknown, material: FilmLookMaterial): PlanningParse<FilmLookV1> {
  const resolved = resolveFilmLookStyleSelections(value, material.styles); if (!resolved.ok) return resolved;
  const parsed = parseFilmLookV1(resolved.value); if (!parsed.ok) return parsed;
  const problem = filmLookSceneError(parsed.value, material.notes); if (problem) return { ok: false, error: problem };
  const styled = applyFilmLookStyles(parsed.value, material.styles);
  const families = filmLookMediumFamilies(material);
  const dropped = styled.ok ? styled.value.pitches.find((pitch) => { const named = mediumPhraseFamilies(pitch.medium.phrase); return !families.includes(pitch.medium.family) || named.length > 0 && !named.some((family) => families.includes(family)); }) : undefined;
  if (dropped) return { ok: false, error: `Film pitch ${dropped.letter} is ${dropped.medium.family} ("${dropped.medium.phrase}"), which cannot show this film's own characters as they are. Use a ${families.join(" or ")} medium.` };
  return styled.ok ? { ok: true, value: { ...filmLookNamesAsForms(styled.value, material.cast), chosen: null } } : styled;
}
/**
 * A PICTURE'S WORDS NAME NOBODY (owner's film, 2026-12-04: three finished looks were written again because they said "Bandwidth",
 * and a picture's words that name someone are refused when it is drawn). The planner's own words for a picture say the
 * character's recorded form instead: "Bandwidth waits" becomes "The woman waits". Exact names only, in a new proposal's
 * picture words only; titles, loglines and the artist's own words keep the name.
 */
export function filmLookNamesAsForms(look: FilmLookV1, cast: PlanningCastDigest): FilmLookV1 {
  const named = cast.characters.flatMap((character) => character.castForm && character.name.trim() ? [{ name: character.name.trim(), form: character.castForm.form.replace(/^(?:an?|the)\s+/i, "") }] : [])
    .sort((a, b) => b.name.length - a.name.length);
  const say = (text: string) => named.reduce((words, { name, form }) => words.replace(new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu"),
    (_match, at: number, whole: string) => `${/(?:^|[.!?]\s+)$/.test(whole.slice(0, at)) ? "The" : "the"} ${form}`), text);
  return { ...look, pitches: look.pitches.map((pitch) => ({ ...pitch, worldSentence: say(pitch.worldSentence),
    places: pitch.places.map((place) => ({ ...place, oneLine: say(place.oneLine) })), keyFrames: pitch.keyFrames.map((frame) => ({ ...frame, words: say(frame.words) })) })) };
}
/** A selected style's strings belong to the artist; the other words belong to this proposal. */
export function filmLookProseFields(look: FilmLookV1, artistStyleWords = false): PlanningProseField[] {
  return look.pitches.flatMap((pitch, index) => {
    const prefix = `pitches[${index}]`, field = (name: string, text: string, renderBound: boolean): PlanningProseField => ({ path: `${prefix}.${name}`, text, renderBound });
    const style = [field("medium.phrase", pitch.medium.phrase, true), field("capture", pitch.capture ?? "", true)];
    if (artistStyleWords) return pitch.styleId ? style : [];
    return [field("title", pitch.title, false), field("logline", pitch.logline, false), field("idea", pitch.idea, false), field("visualLaw", pitch.visualLaw, false), field("worldSentence", pitch.worldSentence, true),
      ...pitch.anchors.map((text, at) => field(`anchors[${at}]`, text, true)),
      ...pitch.places.map((place, at) => field(`places[${at}].oneLine`, place.oneLine, true)),
      ...pitch.story.map((scene, at) => field(`story[${at}].intention`, scene.intention, false)),
      ...pitch.keyFrames.map((frame, at) => field(`keyFrames[${at}].words`, frame.words, true)),
      ...pitch.risks.map((risk, at) => field(`risks[${at}].what`, risk.what, false)), ...(pitch.styleId ? [] : style)];
  });
}
/** Craft remains the artist's decision: exact duplicate designs are caught, semantic novelty is not claimed by a hash. */
export function filmLookFindings(look: FilmLookV1, cast: PlanningCastDigest): { readonly value: FilmLookV1; readonly findings: readonly PlanningFinding[] } {
  const findings: PlanningFinding[] = [];
  const pitches = look.pitches.map((pitch, at) => {
    const checked = productionCastFindings(pitch, cast, `pitches[${at}]`); findings.push(...checked.findings);
    if (!pitch.styleId && pitch.medium.family === "photographic" && pitch.capture !== null) {
      findings.push({ code: "SURFACE-PHOTO", severity: "report", path: `pitches[${at}].capture`, message: "A planner-authored photograph uses its medium and colours; its invented surface line was dropped." });
      return { ...checked.pitch, capture: null };
    }
    if (!pitch.styleId && pitch.medium.family !== "photographic" && !pitch.capture) findings.push({ code: "SURFACE-MISSING", severity: "gate", retake: "once", path: `pitches[${at}].capture`, message: "This made medium needs its own surface description before it can be previewed consistently." });
    return checked.pitch;
  });
  /*
   * EVERY PLACE A PITCH NAMES IS SET IN ONE OF ITS SCENES (Four Seasons take 5, 2026-11-20). Pitch A named eight places and
   * its one story scene listed two; the look was accepted, and the place pass refused the other six for good ("names a
   * scene that the chosen pitch does not set there"), three attempts and three repairs each. Retaken once like a duplicate.
   */
  pitches.forEach((pitch, at) => {
    const unset = pitch.places.filter((place) => !pitch.story.some((scene) => scene.placeIds.includes(place.id)));
    if (unset.length) findings.push({ code: "FILM-PLACE-UNSET", severity: "gate", retake: "once", path: `pitches[${at}].story`,
      message: `Pitch ${pitch.letter} names ${unset.map((place) => `"${place.name}"`).join(", ")} but no scene of its story is set there. List every place in the placeIds of the scene or scenes that happen there.` });
  });
  const signatures = pitches.map((pitch) => planningSha(planningJsonValue({ idea: pitch.idea, visualLaw: pitch.visualLaw, worldSentence: pitch.worldSentence, medium: pitch.medium, capture: pitch.capture, places: pitch.places, keyFrames: pitch.keyFrames })));
  for (let at = 0; at < pitches.length; at++) for (let earlier = 0; earlier < at; earlier++) if (signatures[at] === signatures[earlier]) findings.push({ code: "FILM-DUPLICATE-CHOICE", severity: "gate", retake: "once", path: `pitches[${at}]`, message: `Film pitches ${pitches[earlier].letter} and ${pitches[at].letter} propose the same visual design. Offer a meaningful alternative within the artist's treatment.` });
  return { value: { ...look, pitches, chosen: null }, findings };
}
/** A look that could show the film's own characters and casts none of them: asked again once. */
export function filmLookOwnCastFindings(look: FilmLookV1, material: Pick<FilmLookMaterial, "cast" | "library">): PlanningFinding[] {
  const own = filmLookOwnCast(material);
  return look.pitches.flatMap((pitch, at): PlanningFinding[] => {
    const able = own.filter((character) => mediumSupportsCharacterEmbodiment(pitch.medium.family, character.embodiment));
    return !able.length || pitch.cast.some((entry) => "characterId" in entry && able.some((character) => character.id === entry.characterId)) ? [] : [{ code: "FILM-CAST-LEFT-OUT", severity: "gate", retake: "once", path: `pitches[${at}].cast`,
      message: `Pitch ${pitch.letter} casts none of the film's own characters, and its medium can show them. Cast ${able.map((character) => character.id).join(" or ")} with the recorded form.` }];
  });
}
/**
 * A PITCH PLACE MAY NAME ONLY A LIBRARY PLACE THIS FILM SELECTED (look@6). A
 * `locationId` is a binding to an existing record the artist will build on,
 * so one outside the film's selection (another film's place, a deleted record,
 * an invented id) is refused here, at accept and on an artist edit alike.
 * The first refusal, or null.
 */
export function filmLookLibraryPlaceError(look: FilmLookV1, selectedLocationIds: ReadonlySet<string>): string | null {
  for (const pitch of look.pitches) for (const place of pitch.places) {
    if (place.locationId !== undefined && !selectedLocationIds.has(place.locationId)) {
      return `Film pitch ${pitch.letter} binds ${place.name} to library location ${place.locationId}, which is not one of this film's library places. Bind only a place picked for this film or bound by its adopted story, or leave it a new place.`;
    }
  }
  return null;
}

/**
 * The look's library checks: the binding refusal above as a block per place,
 * and two reports a person reads beside the pitch -- a bound place renamed, and
 * a bound place whose colours share no name with what was measured in its
 * picture. A new place that reuses a library place's name is reported too: it
 * reads as that place and is not bound to it.
 */
export function filmLookLibraryFindings(look: FilmLookV1, library: FilmLookLibraryMaterial | undefined): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  const places = library?.places ?? [], byId = new Map(places.map((place) => [place.locationId, place]));
  const ids = new Set(byId.keys());
  look.pitches.forEach((pitch, p) => pitch.places.forEach((place, at) => {
    const path = `pitches[${p}].places[${at}]`;
    if (place.locationId === undefined) {
      const same = places.find((entry) => entry.name.trim().toLowerCase() === place.name.trim().toLowerCase());
      if (same) findings.push({ code: "LIBRARY-PLACE-UNBOUND", severity: "report", path, message: `Pitch ${pitch.letter}'s ${place.name} has a library place's name but is not bound to it; it is proposed as a new place.` });
      return;
    }
    const problem = filmLookLibraryPlaceError({ ...look, pitches: [{ ...pitch, places: [place] }] }, ids);
    if (problem) { findings.push({ code: "LIBRARY-PLACE", severity: "block", path: `${path}.locationId`, message: problem }); return; }
    const bound = byId.get(place.locationId);
    if (!bound) return;
    if (bound.name !== place.name) findings.push({ code: "LIBRARY-PLACE-NAME", severity: "report", path: `${path}.name`, message: `Pitch ${pitch.letter} calls library place ${bound.name} "${place.name}".` });
    const measured = new Set((bound.measuredPalette ?? []).map((colour) => colour.name));
    const group = pitch.palette.filter((colour) => colour.group === place.paletteGroup).map((colour) => colour.name);
    if (measured.size && !group.some((name) => measured.has(name))) findings.push({ code: "LIBRARY-PALETTE", severity: "report", path: `${path}.paletteGroup`,
      message: `Pitch ${pitch.letter}'s colours for ${bound.name} (${group.join(", ")}) share no name with the colours measured in its picture (${[...measured].join(", ")}).` });
  }));
  return findings;
}

/** How many colours all three looks may have in common before they read as one look. */
export const FILM_LOOK_SHARED_COLOURS_MAX = 1;
/** A colour for each season when the story has them: snow is white in every look. */
export const filmLookSharedColoursMax = (seasons: readonly FilmSeason[]) => Math.max(FILM_LOOK_SHARED_COLOURS_MAX, seasons.length);
/**
 * THREE LOOKS IN THE SAME COLOURS ARE ONE LOOK (film-look@8; owner's new film, 2026-12-04: "all three looks color schemes
 * looked so much alike it didnt feel different"). Until its previews are drawn a look is shown by its colours, and every
 * round of that film gave all three amber, white and gold; told "they all look the same", the next round did it again. The
 * music looks were always held to this (DIVERGE-PALETTE). One retake, then it is recorded; it never stops a choice. Colours
 * measured in the picture of a library place the look is staged in are that place's own, and are not counted.
 */
export function filmLookAlikeFindings(look: FilmLookV1, library: FilmLookLibraryMaterial | undefined, max = FILM_LOOK_SHARED_COLOURS_MAX): PlanningFinding[] {
  const measured = new Map((library?.places ?? []).map((place) => [place.locationId, (place.measuredPalette ?? []).map((colour) => colour.name)]));
  const palettes = look.pitches.map((pitch) => {
    const own = new Set(pitch.places.flatMap((place) => place.locationId === undefined ? [] : measured.get(place.locationId) ?? []));
    return new Set(pitch.palette.map((colour) => colour.name).filter((name) => !own.has(name)));
  });
  const shared = [...(palettes[0] ?? [])].filter((name) => palettes.every((palette) => palette.has(name))).sort();
  return palettes.length < 2 || shared.length <= max ? [] : [{ code: "FILM-LOOKS-ALIKE", severity: "gate", retake: "once", path: "pitches", match: shared.join(", "),
    message: `All three looks use ${shared.join(", ")}, so side by side they read as one look. Give each its own colours and light: at most ${max} colour${max === 1 ? "" : "s"} may be in all three. Where the story names a colour, different looks can carry it with different names from COLOUR_NAMES_JSON.` }];
}

/**
 * PITCH-INSIDE: A STORY THAT GOES INSIDE NEEDS A PLACE THAT IS AN INSIDE (film-look@7, owner decision C, 2026-11-23:
 * "A film can move from outside a farmhouse to inside it ... The Director should understand that a location can contain
 * multiple distinct places or sets"). Four Seasons take 7's story ended "opens the door, and enters the cabin. The
 * warmth inside welcomes her ... from the fireplace and kitchen. She stands in the center of the room", and its four
 * places were all outdoors, so the timing set her inside moments on the hillside: the still drew a doorway around her,
 * the clip turned into a room nobody designed, and two fires burned on the snow (INSIDE-OUT). The pitch is the one
 * moment a place is free to add: after it, a new place plans the style, cast, places, props and views again.
 *
 * So each story row is read in the scene's OWN words (the artist's, never the pitch's intention) with the indoor grammar
 * the shot list uses (`indoorWordIn`: a room, the interior, a kitchen or fireplace, someone standing inside; going in is
 * not read, and nor is a fire). Where they go inside and none of the row's places is an inside, it is a block. A
 * one-scene story holds every place its pitch names, as the place designs read it (`parseFilmPlaceProposal`).
 *
 * A pitch none of whose places states a setting was written before look@7 and says nothing either way (as INSIDE-OUT
 * reads a place designed before `setting`): the stage's check also checks an artist's draft edit of a recorded look, and
 * that edit is checked exactly as before. Every new answer states one (the generation schema requires it).
 */
export function filmLookInteriorFindings(look: FilmLookV1, notes: FilmNotesReadingV1): PlanningFinding[] {
  const scenes = new Map(notes.notes.scenes.map((scene) => [scene.id, scene]));
  return look.pitches.flatMap((pitch, p) => pitch.story.flatMap((row, j): PlanningFinding[] => {
    const scene = scenes.get(row.sceneId);
    if (!scene || !pitch.places.some((place) => place.setting !== undefined)) return [];
    const places = pitch.story.length === 1 ? pitch.places : pitch.places.filter((place) => row.placeIds.includes(place.id));
    if (places.some((place) => place.setting === "interior")) return [];
    /* The pitch's own place names are its vocabulary ("Kitchen Garden" is a garden). */
    const word = indoorWordIn(filmSpanText(notes.notes.source, scene.source), places.map((place) => place.name));
    if (!word) return [];
    const named = places.map((place) => place.name);
    return [{ code: "PITCH-INSIDE", severity: "block", path: `pitches[${p}].story[${j}].placeIds`, match: word,
      message: `Scene ${j + 1} of the story goes inside ("${word}"), but pitch ${pitch.letter} sets it only in ${named.length === 1 ? `${named[0]}, which is` : `${named.join(", ")}, which are`} not an inside. A picture of a place outdoors cannot become the room behind its door: in testing, a doorway and a room nobody designed were drawn around her, and a fire burned on the snow. Give the inside its own place, with setting "interior", and list it in this scene's placeIds; or end the scene at the door.` }];
  }));
}

/** Artist edits keep their words: compare style bindings rather than silently applying new library words to them. */
export function filmLookArtistStyleError(look: FilmLookV1, styles: PlanningStylesDigest): string | null {
  const expected = applyFilmLookStyles(look, styles); if (!expected.ok) return expected.error;
  for (let at = 0; at < look.pitches.length; at++) {
    const got = look.pitches[at], wanted = expected.value.pitches[at];
    if (got.styleId && (got.medium.phrase !== wanted.medium.phrase || got.capture !== wanted.capture || got.styleName !== wanted.styleName)) return `Film pitch ${got.letter} must carry its selected artist style's exact words, or clear styleId to author an independent medium.`;
  }
  return null;
}
