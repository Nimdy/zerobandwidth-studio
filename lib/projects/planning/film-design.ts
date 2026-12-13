import type { StoryboardSketchEngine } from "@/lib/projects/storyboard-board-types";
import { planningReader as read, parseDesignStyleV1, parsePresenceV1, parsePlaceV1, parseDesignPropsV1, presenceWardrobeConfirmed,
  type DesignStyleV1, type PresenceV1, type PlaceV1, type PropV1, type PlanningParse } from "./director-types";
import type { FilmPitchV1 } from "./film-look-types";
import { mediumPhraseFamilies, pitchFinishSentence, productionCastFindings } from "./look-types";
import type { PlanningCastDigest } from "./sources";
import type { PlanningFinding } from "./planning-findings";

/** These shared schemas carry visual design only. Film pacing belongs to the frame timeline. */
export type FilmDesignStyleV1 = Omit<DesignStyleV1, "pacing" | "lightArc">;
export type FilmPlaceV1 = Omit<PlaceV1, "allowedSections"> & { readonly allowedSceneIds: readonly string[] };
export type FilmPropsV1 = { readonly props: readonly PropV1[] };
function refusal<T>(error: string): PlanningParse<T> { return { ok: false, error }; }
function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function allDense(value: unknown, ancestors = new Set<object>(), depth = 0): boolean {
  if (value === null || typeof value !== "object") return true;
  if (depth > 64 || ancestors.has(value)) return false;
  ancestors.add(value);
  const complete = (!Array.isArray(value) || Array.from({ length: value.length }, (_, at) => Object.hasOwn(value, at)).every(Boolean))
    && Object.values(value).every((child) => allDense(child, ancestors, depth + 1));
  ancestors.delete(value); return complete;
}
export function parseFilmDesignStyleV1(value: unknown): PlanningParse<FilmDesignStyleV1> {
  if (!allDense(value)) return refusal("The Film style has a missing array entry.");
  if (record(value) && ("pacing" in value || "lightArc" in value)) return refusal("Film style cannot carry bars-per-cut or a song light arc; timing belongs to its scene plan.");
  return parseDesignStyleV1(value);
}
/** Generation owns only these fields; historical/artistic readers remain unchanged. */
function proposalKeys(raw: Record<string, unknown>, required: readonly string[], optional: readonly string[], path: string): void {
  for (const key of Object.keys(raw)) if (![...required, ...optional].includes(key)) read.fail(`${path}.${key}`, "is not a supported proposal field");
  for (const key of required) if (!Object.hasOwn(raw, key)) read.fail(`${path}.${key}`, "is required in the proposal");
}
const FILM_STYLE_RULE_KEYS = ["maxPeoplePerShot", "figurelessShare", "castSizeFloor", "headAngles", "toCameraShare", "placementMix", "inFrameGazeShare", "actionsAllowed", "actionsForbidden", "moodsForbidden", "imageryForbidden", "allowLettering", "hard"] as const;
const FILM_STYLE_OPTIONAL_RULE_KEYS = ["facePixelBand", "sizeMix", "onePointMaxShare", "motifMaxShare", "compositionClusterMaxShare", "placeMaxShare", "placeMaxConsecutive", "screenTime", "source"] as const;
function compileFilmStyleProposal(value: unknown, pitch: FilmPitchV1): PlanningParse<Record<string, unknown> & { readonly formatTags: string }> {
  return read.guarded("The Film style proposal", () => {
    if (!allDense(value)) read.fail("style", "has a missing array entry or cyclic value");
    const raw = read.object(value, "style");
    proposalKeys(raw, ["world", "lightLaw", "grade", "treatment", "paletteGroups", "sketch", "pieceRules"], ["styleName", "formatTags"], "style");
    // Historical proposals without this field keep their exact accepted finish.
    // A new global phrase is proposed explicitly; the accepted direction is never edited.
    const formatTags = Object.hasOwn(raw, "formatTags") ? read.text(raw.formatTags, "style.formatTags", { max: 1000 }) : pitch.medium.phrase;
    if (formatTags !== pitch.medium.phrase) {
      if (pitch.styleId) read.fail("style.formatTags", "must preserve the exact bound artist style; the planner cannot replace it");
      const families = mediumPhraseFamilies(formatTags);
      if (families.length !== 1 || families[0] !== pitch.medium.family) read.fail("style.formatTags", "must unambiguously preserve the accepted medium family");
    }
    const sketch = read.object(raw.sketch, "style.sketch");
    proposalKeys(sketch, ["medium", "engine", "fidelity", "figures"], [], "style.sketch");
    const rules = read.object(raw.pieceRules, "style.pieceRules");
    proposalKeys(rules, FILM_STYLE_RULE_KEYS, FILM_STYLE_OPTIONAL_RULE_KEYS, "style.pieceRules");
    for (const [key, keys] of [["figurelessShare", ["min", "max"]], ["placementMix", ["left", "right", "centre"]], ["facePixelBand", ["minPx", "maxPx"]], ["screenTime", ["cast", "presence", "world"]]] as const) {
      if ((key === "figurelessShare" && rules[key] === null) || rules[key] === undefined) continue;
      proposalKeys(read.object(rules[key], `style.pieceRules.${key}`), keys, [], `style.pieceRules.${key}`);
    }
    read.list(rules.headAngles, "style.pieceRules.headAngles", (entry, at) => {
      proposalKeys(read.object(entry, at), ["turn", "weight"], [], at); return entry;
    }, { max: 12 });
    const paletteGroups = read.list(raw.paletteGroups, "style.paletteGroups", (entry, at) => {
      const group = read.object(entry, at);
      proposalKeys(group, ["id", "names"], ["groupPhrase", "finishSentence"], at);
      // Code-owned finish is completed from validated groups below, never model prose.
      return { ...group, finishSentence: "" };
    }, { nonEmpty: true, max: 16 });
    // Canonical validation now sees the compiler's fields. Creative values remain unmodified.
    return { ...raw, formatTags, paletteGroups, pieceRules: { ...rules, source: {} } };
  });
}
export function parseFilmStyleProposal(value: unknown, pitch: FilmPitchV1, engines: readonly StoryboardSketchEngine[]): PlanningParse<FilmDesignStyleV1> {
  const compiled = compileFilmStyleProposal(value, pitch);
  if (!compiled.ok) return compiled;
  const parsed = parseFilmDesignStyleV1(compiled.value);
  if (!parsed.ok) return parsed;
  const style = parsed.value;
  const formatTags = compiled.value.formatTags;
  if (!style.world || !style.sketch || !style.pieceRules) return refusal("The Film style must propose its world, sketch settings and piece rules explicitly.");
  if (style.sketch.figures === "wisps" && pitch.castForm !== "light-being") return refusal("The Film sketch figures must agree with the chosen cast form.");
  if (!engines.includes(style.sketch.engine)) return refusal("The Film style's sketch engine is not offered on this host.");
  const groups = [...new Set(pitch.palette.map((entry) => entry.group))];
  if (style.paletteGroups.length !== groups.length || groups.some((id) => !style.paletteGroups.some((group) => group.id === id))) return refusal("The Film style must preserve exactly the chosen pitch's palette groups.");
  for (const group of style.paletteGroups) {
    const names = [...new Set(pitch.palette.filter((entry) => entry.group === group.id).map((entry) => entry.name))].sort();
    if (JSON.stringify([...group.names].sort()) !== JSON.stringify(names)) return refusal(`Film palette ${group.id} must preserve the chosen pitch's colours.`);
  }
  const source = Object.fromEntries(Object.keys(style.pieceRules).filter((key) => key !== "source" && key !== "hard").map((key) => [key, "brain" as const]));
  const executionFinish = { ...pitch, medium: { ...pitch.medium, phrase: formatTags } };
  return { ok: true, value: { ...style, formatTags,
    paletteGroups: style.paletteGroups.map((group) => ({ ...group, finishSentence: pitchFinishSentence(executionFinish, group.id, group.names) })),
    pieceRules: { ...style.pieceRules, source } } };
}
export function parseFilmPresenceV1(value: unknown): PlanningParse<PresenceV1> {
  if (!allDense(value)) return refusal("The Film presence has a missing array entry.");
  if (record(value) && Array.isArray(value.people) && value.people.some((person) => record(person) && "sections" in person)) return refusal("Film presence does not use song section indices.");
  const parsed = parsePresenceV1(value);
  if (!parsed.ok) return parsed;
  for (const person of parsed.value.people) if (person.wardrobe !== null && !presenceWardrobeConfirmed(person.wardrobe, null) && person.wardrobe.confirmedBy === undefined) {
    return refusal("Wardrobe comes from the artist, an exact bible quote, or a confirmed adopted reference.");
  }
  return parsed;
}
export function parseFilmPresenceProposal(value: unknown): PlanningParse<PresenceV1> {
  if (record(value) && Array.isArray(value.people) && value.people.some((person) => record(person) && person.wardrobe != null)) return refusal("The planner cannot invent wardrobe. Write null; the artist owns those words.");
  return parseFilmPresenceV1(value);
}
/** A name as the cast check compares it: case, a leading "the" and spacing do not make a place something else. */
function filmPresenceKey(name: string): string {
  return name.trim().toLowerCase().replace(/^the\s+/, "").replace(/\s+/g, " ");
}
export function filmPresenceFindings(presence: PresenceV1, pitch: FilmPitchV1, library: PlanningCastDigest): { readonly value: PresenceV1; readonly findings: readonly PlanningFinding[] } {
  const findings: PlanningFinding[] = [...productionCastFindings(pitch, library).findings];
  const wanted = pitch.cast.flatMap((entry) => "characterId" in entry ? [entry.characterId] : []), got = presence.people.map((person) => person.characterId);
  if (got.length !== wanted.length || new Set(got).size !== got.length || wanted.some((id) => !got.includes(id))) findings.push({ code: "CAST", severity: "block", path: "people", message: "Film presence must name exactly the chosen pitch's cast; it cannot substitute a character for an unmet need." });
  const byId = new Map(library.characters.map((person) => [person.id, person]));
  const people = presence.people.map((person, at) => {
    const form = byId.get(person.characterId)?.castForm;
    if (!form) return person;
    if (person.form !== form.form || person.pronoun !== form.pronoun) findings.push({ code: "FORM", severity: "report", path: `people[${at}]`, message: "The library's recorded form and pronoun are kept." });
    return { ...person, form: form.form, pronoun: form.pronoun };
  });
  for (const entry of pitch.cast) if ("needs" in entry) findings.push({ code: "NEEDS", severity: "report", path: "people", message: `The chosen Film pitch needs ${entry.needs}; no other reference stands in for it.` });
  /* THE LOOK IS NOT SOMEONE IN THE FILM (Four Seasons take 2, 2026-11-19): the chosen look was titled "Seasonal Passage"
     and the cast pass made "Seasonal Passage" a non-person presence, "rendered as four distinct photographic sequences". */
  const look = [pitch.title, pitch.styleName].filter((name): name is string => !!name?.trim()).map((name) => name.trim().toLowerCase());
  /* NOR IS A PLACE (Four Seasons takes 5 and 6, 2026-11-20/21): both cast passes listed the film's own places as
     non-person presences, all eight in take 5 and six of seven in take 6, by their exact names ("Stone Farmhouse",
     "Golden Wheat Field", "Twilight Lake"...), and nothing flagged them, so every new artist spent a correction on it. */
  const places = new Map(pitch.places.map((place) => [filmPresenceKey(place.name), place.name]));
  presence.nonPerson.forEach((entry, at) => {
    if (look.includes(entry.name.trim().toLowerCase())) findings.push({ code: "CAST", severity: "block", path: `nonPerson[${at}].name`,
      message: `"${entry.name}" is the name of the chosen look, not something in the film. A non-person presence is a thing the camera sees that the story names, such as an animal or a machine; remove it unless the story names one.` });
    else if (places.has(filmPresenceKey(entry.name))) findings.push({ code: "CAST", severity: "block", path: `nonPerson[${at}].name`,
      message: `"${entry.name}" is one of this film's places, not something in it; places are designed on their own step. A non-person presence is a thing the camera sees that the story names, such as an animal or a machine; remove it.` });
  });
  return { value: { ...presence, embodiment: pitch.castForm === "nobody" ? "other" : pitch.castForm, people }, findings };
}
export function parseFilmPlaceV1(value: unknown): PlanningParse<FilmPlaceV1> {
  if (!record(value) || !allDense(value)) return refusal("The Film place must be an object with complete arrays.");
  if ("allowedSections" in value) return refusal("Film places name allowedSceneIds, not song sections.");
  const ids = value.allowedSceneIds;
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== "string" || !id || id.length > 200) || new Set(ids).size !== ids.length) return refusal("Film place allowedSceneIds must contain distinct source scene IDs.");
  const parsed = parsePlaceV1({ ...value, allowedSections: [] });
  if (!parsed.ok) return parsed;
  const { allowedSections: _unused, ...place } = parsed.value;
  return { ok: true, value: { ...place, allowedSceneIds: [...ids] } };
}
export function parseFilmPlaceProposal(value: unknown, pitch: FilmPitchV1, placeId: string, style: FilmDesignStyleV1): PlanningParse<FilmPlaceV1> {
  const requested = pitch.places.find((place) => place.id === placeId);
  if (!requested || !record(value)) return refusal("The chosen Film pitch does not name this place.");
  /*
   * THE PITCH SAYS WHERE A PLACE IS (look@7, film-design-place@8): code keeps its setting as it keeps its id and name, and
   * a design that puts it on the other side of the walls is refused. A pitch written before look@7 states none, and
   * every place designed from it reads as it was.
   */
  if (requested.setting && value.setting !== undefined && value.setting !== requested.setting) {
    return refusal(`The chosen pitch has ${requested.name} ${requested.setting === "interior" ? "inside walls under a ceiling" : "under open sky"} (setting "${requested.setting}"), and a place design keeps its pitch's setting.`);
  }
  const parsed = parseFilmPlaceV1({ ...value, id: requested.id, name: requested.name, ...(requested.setting ? { setting: requested.setting } : {}) });
  if (!parsed.ok) return parsed;
  /* A passage leads into another place of this pitch (film-design-place@8): never one the film does not have. */
  const others = pitch.places.filter((place) => place.id !== placeId).map((place) => place.id);
  const astray = (parsed.value.passages ?? []).find((passage) => !others.includes(passage.placeId));
  if (astray) return refusal(`The Film place's passage through ${astray.through} leads to "${astray.placeId}", which is not another place of the chosen pitch${others.length ? ` (${others.join(", ")})` : ""}.`);
  if (parsed.value.paletteGroupId !== requested.paletteGroup || !style.paletteGroups.some((group) => group.id === parsed.value.paletteGroupId)) return refusal("The Film place must retain its chosen palette group.");
  /* A one-scene story holds every place it names (take 5, 2026-11-20: an accepted pitch whose single scene listed two of
     its eight places left six that could never be designed); with several scenes, a place no scene sets is still refused. */
  const setting = pitch.story.filter((scene) => scene.placeIds.includes(placeId)).map((scene) => scene.sceneId);
  const allowed = setting.length || pitch.story.length !== 1 ? setting : [pitch.story[0].sceneId];
  if (parsed.value.allowedSceneIds.some((id) => !allowed.includes(id))) return refusal("The Film place names a scene that the chosen pitch does not set there.");
  if (!parsed.value.furniture.length && !parsed.value.practicalLights.length) return refusal("The Film place needs a concrete destination named verbatim in its paragraph.");
  return parsed;
}
/**
 * LIBRARY-SETTING (film-design-place@8): the library place this design binds kept views worded for the other side of the
 * walls. A still of a place starts from one of its kept views, and a view's words follow its setting
 * (`LOCATION_ANGLE_SETTINGS`): the room wording built a long wall down one side of an open meadow (2026-11-19). An inside
 * bound to its own building's outside, or the reverse, reads as this. A report the artist reads, never a retake.
 */
export function filmPlaceLibrarySettingFinding(place: Pick<FilmPlaceV1, "setting">, picture: { readonly name: string } | null, viewSettings: readonly ("interior" | "exterior")[]): PlanningFinding | null {
  const other = place.setting ? viewSettings.find((setting) => setting !== place.setting) : undefined;
  if (!picture || !place.setting || !other) return null;
  const words = (setting: "interior" | "exterior") => setting === "exterior" ? "a place under open sky" : "a room inside walls";
  return { code: "LIBRARY-SETTING", severity: "report", path: "setting", match: other,
    message: `${picture.name}'s kept views were drawn as ${words(other)}, and this place is ${words(place.setting)}. A still here starts from one of its views, and a view worded for the other side of the walls draws the wrong kind of place (in testing, a room's wording built a long wall down one side of an open meadow). Draw its views again as ${words(place.setting)}, or choose another library place.` };
}
export function parseFilmPropsV1(value: unknown): PlanningParse<FilmPropsV1> {
  return allDense(value) ? parseDesignPropsV1(value) : refusal("The Film props have a missing array entry.");
}
export function parseFilmPropsProposal(value: unknown, places: readonly FilmPlaceV1[]): PlanningParse<FilmPropsV1> {
  const parsed = parseFilmPropsV1(value); if (!parsed.ok) return parsed;
  const ids = new Set(places.map((place) => place.id));
  for (const prop of parsed.value.props) if (!prop.allowedPlaceIds.length || prop.allowedPlaceIds.some((id) => !ids.has(id))) return refusal(`Film prop ${prop.id} must name only the recorded Film places.`);
  return parsed;
}
