import { projectFilmStyle } from "../film-style-projection-server";
import { projectPresenceCast } from "../cast-projection-server";
import { registerFilmPlannerStage } from "../film-stage-kit";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { storyboardSketchEngineHardwareRefusal } from "@/lib/projects/storyboard-board-types";
import { FILM_ARTIFACT_KINDS } from "../film-types";
import { filmPlanningApplies } from "../film-sources";
import { currentAcceptedPlanningArtifact } from "../artifact-store";
import { recordedFilmDesign, recordedFilmDesignInput, acceptedFilmPitch, FILM_DESIGN_REFS as R, filmPlaceRef, projectFilmLocation, verifyFilmLocationSelection,
  filmPlaceLibraryLink, filmPlaceRevisionLink, type FilmPlaceLibraryLinkV1, type FilmPlaceLibraryRecord } from "../film-design-server";
import { FILM_PLACE_MARKS_MIN, filmPlaceInventoryMarksMin, filmPlaceInventoryRefusal, filmPlaceInventoryWhere, filmPlacePictureFurnitureFinding,
  type FilmPlaceInventoryNameV1 } from "../film-place-inventory";
import { filmPlaceInventoryInputs, filmPlaceInventoryNamesForPicture, recordedFilmPlaceInventory } from "../film-place-inventory-server";
import { planningJsonValue } from "../staleness";
import type { Project } from "@/lib/projects/types";
import { parseFilmDesignStyleV1, parseFilmStyleProposal, parseFilmPresenceV1, parseFilmPresenceProposal, filmPresenceFindings,
  parseFilmPlaceV1, parseFilmPlaceProposal, parseFilmPropsV1, parseFilmPropsProposal, filmPlaceLibrarySettingFinding,
  type FilmDesignStyleV1, type FilmPlaceV1, type FilmPropsV1 } from "../film-design";
import { type PresenceV1, type PlanningParse } from "../director-types";
import { deriveStoryboardStyleContract } from "../contract-derivation";
import { lintPlanningProse, type PlanningFinding } from "../planning-findings";
import { namesWholeWord } from "../compose-panel";
import { PLANNING_SOURCE_REFS, type PlanningCastDigest } from "../sources";
import { planningInputShas, filmCastableLibrary } from "../sources-server";
import { filmEffectiveCastable } from "../film-library";
import { recordedFilmLibraryOverrides } from "../film-library-server";
import { recordedCast, recordedCastable } from "./shared";
import { filmDesignMessages, type FilmDesignPromptMaterial, type FilmDesignTask } from "../prompts/film-design";
import { DIRECTOR_SKETCH_MEDIA, DIRECTOR_SKETCH_ENGINES, DIRECTOR_SKETCH_FIDELITIES, DIRECTOR_SKETCH_FIGURES, planningSketchEnginesOn } from "../design-sketch-settings";
import { registerPlannerStage, type PlannerStageDefinition } from "../stage-kit";
import type { PlanningPassContext } from "../registry";
import { FILM_ADOPTED_DESIGNS_REF, filmAdoptedDesignInputRefs, recordedFilmAdoptedDesigns } from "../film-adopted-design-source-server";
import { parseFilmAnglesProposal, parseFilmAnglesV1, filmAnglePassageFindings, filmAngleRenderFields, filmAngleTargetFindings, type FilmAnglesV1 } from "../film-angles";
import { FILM_DIRECTOR_TAKE_SECONDS } from "../film-plan";
import { filmPlacePictureTimeFinding } from "../film-continuity";
import { filmPlaceHome, isFilmPlaceHome } from "../film-place-home-server";

export const FILM_DESIGN_BASE_REFS = [R.words, R.notes, R.look, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles] as const;
const lineage = [R.words, R.notes, R.look] as const;
interface Material extends FilmDesignPromptMaterial {
  readonly names: readonly string[]; readonly library: PlanningCastDigest;
  readonly engines: ReturnType<typeof planningSketchEnginesOn>;
  readonly style?: FilmDesignStyleV1; readonly presence?: PresenceV1; readonly places?: readonly FilmPlaceV1[]; readonly placeId?: string;
  /**
   * The place design only: the library place this pass binds, read through the selection owner. The one the version it
   * revises was bound to (`kept`), else the one the chosen pitch bound this place to (`filmPlaceLink`).
   */
  readonly linked?: (FilmPlaceLibraryLinkV1 & { readonly kept?: true }) | null;
  /**
   * The place design only, on an artist's draft edit: the library place that edit binds (`locationId`), read from the
   * library. Absent on a planner pass, which binds only its own link (`linked`).
   */
  readonly bound?: FilmPlaceLibraryRecord | null;
  /** The place design only, on an artist's draft edit: how the bound library place's kept views were worded (LIBRARY-SETTING). */
  readonly boundViewSettings?: FilmPlaceLibraryLinkV1["viewSettings"] | null;
  /**
   * The place design only (film-design-place@7): the names the picture this pass links gives, from the listing of that
   * picture the pass recorded (`source.place-inventory:`), which its furniture is chosen from; null when it links no
   * listed picture, and the place is designed as before.
   */
  readonly pictureNames?: readonly FilmPlaceInventoryNameV1[] | null;
  /** The place design only, on an artist's draft edit: the names the picture that edit binds gives, when it has been listed. */
  readonly boundNames?: readonly string[] | null;
  /** The place design only: the accepted cast's non-person names, which its render-bound words may not carry. */
  readonly thingNames?: readonly string[];
  /** The locations plan only: each place's library location description (its picture's own words), or null. */
  readonly libraryWords?: Readonly<Record<string, string | null>>;
}
async function base(context: PlanningPassContext): Promise<Material> {
  /* Who the film may cast and how the story is cast, after its swaps and removals, held to the ones it recorded. */
  const design = recordedFilmDesign(context), installed = await recordedCast(context), library = filmEffectiveCastable(await recordedCastable(context), installed, context.project);
  await recordedFilmLibraryOverrides(context);
  const adoptedStoryDesigns = await recordedFilmAdoptedDesigns(context);
  if (adoptedStoryDesigns && context.readInput(R.look)?.inputs[FILM_ADOPTED_DESIGNS_REF] !== adoptedStoryDesigns.contentSha) {
    throw new Error("The accepted Film pitch was written against different adopted story designs. Refresh it before developing this design.");
  }
  return { ...design, ...(adoptedStoryDesigns ? { adoptedStoryDesigns } : {}), names: installed.characters.map((entry) => entry.name), library, engines: planningSketchEnginesOn(currentRuntimePolicy().id), designInputs: { library } };
}
/**
 * WORDS EVERY PICTURE CARRIES NAME NOTHING (owner's film, 2026-11-17: the shot list failed three attempts and three
 * repairs because the accepted chamber read "The LTX 2.5 Artifact is a smooth obsidian cylinder"). A place's paragraph
 * and facets, and a prop's phrase, are composed into every shot word for word, where the composer refuses any cast,
 * library or non-person name; so the design is held to that rule when it is written, and a retake or the artist's
 * own words fix it here rather than nowhere.
 */
export function filmRenderNameFindings(fields: readonly { readonly path: string; readonly text: string }[], names: readonly string[]): PlanningFinding[] {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  return fields.flatMap((field) => {
    const named = unique.filter((name) => namesWholeWord(field.text, name));
    return named.length ? [{ code: "RENDER-NAME", severity: "gate" as const, path: field.path, match: named.join(", "),
      message: `"${field.path}" names ${named.join(", ")}. These words go into every picture word for word, and a name never enters a picture; describe ${named.length === 1 ? "it by what it looks" : "them by what they look"} like.` }] : [];
  });
}
/**
 * THE STORY'S PLACE NAMES, WHICH A PLACE'S OWN WORDS MAY NOT CARRY EITHER (owner's film, 2026-11-17: the chamber's
 * rewrite opened "The LTX 2.5 Chamber stands as a sealed vault", and that sentence is composed into every shot there).
 * The pitch keys a place by a slug; the name the story gave it lives in the adopted designs.
 */
export function filmStoryPlaceNames(material: Pick<Material, "adoptedStoryDesigns">): string[] {
  return (material.adoptedStoryDesigns?.locations ?? []).map((place) => place.name);
}
/** The accepted cast's things that are not people: their names never enter render text. */
function acceptedFilmThingNames(projectId: string): string[] {
  const cast = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.presence, "");
  const read = cast ? parseFilmPresenceV1(cast.content) : null;
  return read?.ok ? read.value.nonPerson.map((entry) => entry.name) : [];
}
function invalid<T>(parser: (value: unknown) => PlanningParse<T>): (value: JsonValue) => string | null {
  return (value) => { const parsed = parser(value); return parsed.ok ? null : parsed.error; };
}
function messages(task: FilmDesignTask) { return (material: Material, _page: null, retake: readonly string[] | null) => filmDesignMessages(task, material, retake); }
function textFields(value: unknown, path = ""): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((entry, at) => textFields(entry, `${path}[${at}]`));
  return value && typeof value === "object" ? Object.entries(value).flatMap(([key, entry]) => textFields(entry, path ? `${path}.${key}` : key)) : [];
}
/*
 * THE FIELD THE PLANNER WROTE, NOT THE CONTRACT'S NAME FOR IT (Four Seasons takes 5 and 6, 2026-11-20/21). The style is
 * checked as the board contract it derives, whose labels are "The contract's light" and "The film look", and the Fix
 * note sends the planner only the message. It could not tell that "the film look" was its own `grade`, and S6 told it to
 * keep colour "to the grade" while flagging the grade. The message now starts with the style's own field.
 */
const FILM_STYLE_CONTRACT_FIELDS: Readonly<Record<string, readonly [field: string, label: string]>> = {
  "contract.world": ["world", "The contract's world"], "contract.light": ["lightLaw", "The contract's light"], "contract.filmLook": ["grade", "The film look"],
  "contract.tags": ["formatTags", "The contract's tags"], "contract.styleTags": ["treatment", "The style treatment"],
};
export function filmStyleFieldOf(finding: { readonly scope: { readonly kind: string; readonly id: string | null }; readonly message: string }): { path: string; message: string } {
  const named = finding.scope.kind === "contract" && finding.scope.id ? FILM_STYLE_CONTRACT_FIELDS[finding.scope.id] : undefined;
  if (!named || !finding.message.startsWith(named[1])) return { path: "style", message: finding.message };
  return { path: named[0], message: `The style's ${named[0]}${finding.message.slice(named[1].length)}` };
}
/**
 * THE ARTIST'S SAVED STYLE IS NEVER A BLOCK (film-design-style@5; owner's new film, 2026-12-04). A look that binds one of the
 * artist's saved styles must copy its words exactly (`parseFilmStyleProposal` refuses anything else), and the checks then
 * blocked those same words: "macro depth of field" (S12). No Fix could pass, and the owner pressed it for hours. The finding
 * is said as a note about their own words, and accepting the style settles it for the board (`filmStyleRefusalsStanding`).
 */
export function filmStyleFinding(finding: Parameters<typeof filmStyleFieldOf>[0] & { readonly code: string; readonly observed?: string | null }, style: Pick<FilmDesignStyleV1, "formatTags">,
  pitch: { readonly styleId: string | null; readonly styleName: string | null; readonly medium: { readonly phrase: string } }): PlanningFinding {
  const said = filmStyleFieldOf(finding);
  if (said.path !== "formatTags" || finding.code === "S1" || !pitch.styleId || style.formatTags !== pitch.medium.phrase) return { code: finding.code, severity: "block", ...said };
  const words = finding.observed ? `“${finding.observed}”` : "words";
  return { code: finding.code, severity: "report", path: said.path, ...(finding.observed ? { match: finding.observed } : {}),
    message: `Your saved style${pitch.styleName ? ` ${pitch.styleName}` : ""} says ${words}, which goes into every picture, including ones with nobody in them. It is your style, so it is kept. If it shows up where you do not want it, change the style itself.` };
}
export const filmStyleStage: PlannerStageDefinition<Material, null, FilmDesignStyleV1> = {
  stage: "film-design-style", kind: FILM_ARTIFACT_KINDS.style, passVersion: "film-design-style@5", order: 90, roomPass: "film-design-style", appliesTo: filmPlanningApplies,
  brain: { thinking: true, maxTokens: 8000, temperature: 0.7 }, inputs: (project) => planningInputShas(project, filmAdoptedDesignInputRefs(project, FILM_DESIGN_BASE_REFS)),
  gather: async (context) => {
    const material = await base(context);
    return { ...material, designInputs: { sketch: { medium: DIRECTOR_SKETCH_MEDIA,
      engine: Object.fromEntries(material.engines.map((engine) => [engine, DIRECTOR_SKETCH_ENGINES[engine]])), fidelity: DIRECTOR_SKETCH_FIDELITIES, figures: DIRECTOR_SKETCH_FIGURES } } };
  },
  messages: messages("style"),
  parse: (answer, material) => {
    const parsed = parseFilmStyleProposal(answer, material.pitch, material.engines);
    return parsed.ok && parsed.value.sketch && DIRECTOR_SKETCH_MEDIA[parsed.value.sketch.medium] === undefined
      ? { ok: false, error: "Choose a technical sketch medium from the offered list; house media remain the artist's choice." } : parsed;
  },
  check: (value, material) => {
    const places = material.pitch.places.map((place) => ({ id: place.id, name: place.name, kind: place.kind, paragraph: place.oneLine,
      practicalLights: [], furniture: [], timeOfDay: place.timeOfDay, paletteGroupId: place.paletteGroup, surfaces: ["dry" as const], allowedSections: [], facets: [] }));
    const derived = deriveStoryboardStyleContract({ style: value, places, casting: [] });
    const findings: PlanningFinding[] = derived.refusals.map((finding) => filmStyleFinding(finding, value, material.pitch));
    findings.push(...lintPlanningProse([{ path: "world", text: value.world, renderBound: true }, { path: "lightLaw", text: value.lightLaw, renderBound: true }, { path: "grade", text: value.grade, renderBound: true }], { names: material.names }));
    return { value, findings };
  },
  leakFields: (value) => textFields({ world: value.world, lightLaw: value.lightLaw, grade: value.grade, treatment: value.treatment, pieceRules: value.pieceRules }),
  validate: invalid(parseFilmDesignStyleV1), summary: (value) => `${value.styleName ?? "Film style"} · ${value.paletteGroups.length} palette groups`,
  project: projectFilmStyle,
  guard: async ({ content }) => { const parsed = parseFilmDesignStyleV1(content); return parsed.ok ? (parsed.value.sketch ? storyboardSketchEngineHardwareRefusal(parsed.value.sketch.engine, currentRuntimePolicy().id) : "The Film style needs explicit sketch settings.") : parsed.error; },
};
export const filmPresenceStage: PlannerStageDefinition<Material, null, PresenceV1> = {
  stage: "film-design-presence", kind: FILM_ARTIFACT_KINDS.presence, passVersion: "film-design-presence@2", order: 100, roomPass: "film-design-presence", appliesTo: filmPlanningApplies,
  brain: { thinking: false, maxTokens: 5000, temperature: 0.5 }, inputs: (project) => planningInputShas(project, filmAdoptedDesignInputRefs(project, FILM_DESIGN_BASE_REFS)),
  gather: base, messages: messages("presence"), parse: (answer) => parseFilmPresenceProposal(answer),
  check: (presence, material) => {
    const checked = filmPresenceFindings(presence, material.pitch, material.library);
    return { value: checked.value, findings: [...checked.findings, ...lintPlanningProse(checked.value.nonPerson.flatMap((entry, at) => [{ path: `nonPerson[${at}].renderedAs`, text: entry.renderedAs, renderBound: true }, ...entry.phrases.map((text, p) => ({ path: `nonPerson[${at}].phrases[${p}]`, text, renderBound: true }))]), { names: material.names })] };
  },
  leakFields: (value) => textFields(value.nonPerson, "nonPerson"), validate: invalid(parseFilmPresenceV1), summary: (value) => `${value.people.length} Film cast, ${value.nonPerson.length} non-person presences`,
  project: projectPresenceCast,
  guard: async ({ project, content }) => {
    const pitch = acceptedFilmPitch(project), parsed = parseFilmPresenceV1(content);
    if (!pitch) return "Accept a Film choice before deciding its presence."; if (!parsed.ok) return parsed.error;
    const problems = filmPresenceFindings(parsed.value, pitch, await filmCastableLibrary(project)).findings.filter((finding) => finding.severity === "block");
    return problems.length ? problems.map((finding) => finding.message).join(" ") : null;
  },
};
/**
 * ENOUGH MARKS TO WALK BETWEEN (2026-11-19). The blocking stands each person at a piece of the place's furniture: where
 * they enter, every move, where they leave. The Four Seasons film's places were designed with one piece each ("wooden
 * jetty", "simple wooden furniture"), so a woman meant to walk through four seasons stood at the jetty for three shots
 * and at the cabin's furniture for three more, and a shot whose words had her "climb through the snow and reach" the
 * porch started and ended at the porch. Asked of a NEW answer only (the stage's parse, so the Director repairs it in the
 * same pass); an accepted place is read as recorded. The number lives with the listing's names
 * (`film-place-inventory.ts`): a place bound to a picture that shows fewer things names all of them (film-design-place@7).
 */
export { FILM_PLACE_MARKS_MIN };
/**
 * OUTDOORS OR IN (2026-11-19). A side view's measured words stand in a room ("close to the left wall, looking
 * diagonally across the floor"), and the Four Seasons Film's open meadow and maple wood came back with a long blank wall
 * down one side. A view's words follow its setting (`LOCATION_ANGLE_SETTINGS`), which nothing could know from a place's
 * words, so the place's design states it.
 */
export const FILM_PLACE_SETTING_REFUSAL = 'The place states no setting: "exterior" when it is under open sky (a field, a forest, a shore, a courtyard, a street), "interior" when it is inside walls under a ceiling.';
export function filmPlaceMarksRefusal(furniture: readonly string[], minimum: number = FILM_PLACE_MARKS_MIN, names?: readonly string[] | null): string | null {
  const marks = new Set(furniture.map((thing) => thing.trim().toLowerCase())).size;
  if (marks >= minimum) return null;
  const said = `The place names ${marks} piece${marks === 1 ? "" : "s"} of furniture; name at least ${minimum} different fixed things a person can stand at or walk between, among them where the place is entered and where it is left, each word for word as the paragraph writes it`;
  return names ? `${said}, chosen from the things its picture shows: ${names.map((name) => `"${name}"`).join(", ")}.` : `${said}.`;
}
/**
 * A FIX OR A CHANGE KEEPS THE PICTURE THE ARTIST CHOSE (Four Seasons take 7, 2026-11-22). The planner never binds a
 * library record, so every Fix and Change of a place the artist had bound to a library picture came back bound to
 * nothing: the card asked for the location again after each round (the jetty went to v8), and the new words were checked
 * against no picture, so a Change put the story's "late afternoon" back over a dusk picture and it took another Fix to
 * see it. A pass that revises a version bound to a library place keeps that binding, read through the same selection
 * owner and held to the selection that version recorded; the place's picture then checks the new words in the same
 * pass (PLACE-PICTURE-TIME). When the picture changed since, nothing is kept and the artist chooses again; it is never
 * swapped for the pitch's own. A version bound to nothing is revised the way a new place is designed.
 */
async function filmPlaceLink(context: PlanningPassContext, pitchLocationId: string | null | undefined): Promise<Material["linked"]> {
  /* One owner (`filmPlaceRevisionLink`), so the listing the pass is admitted with is of the picture it binds here. */
  return filmPlaceRevisionLink(context.project, context.base?.artifact, pitchLocationId);
}
/**
 * WHAT A DECISION ON A PLACE IS HELD TO (film-design-place@7): the design's upstream, never a listing. A listing is what a
 * Director pass chose its furniture from and records; accepting a version, or an artist's own edit, holds that version
 * to the listing it recorded (staleness), or to none when it was designed before listings or by the artist, and its bound
 * picture's listing checks its furniture (PLACE-PICTURE-FURNITURE). So an accepted place designed before @7 is read,
 * accepted and edited as recorded.
 */
export const filmPlaceDecisionInputs = (project: Project, _key: string) => planningInputShas(project, filmAdoptedDesignInputRefs(project, [...FILM_DESIGN_BASE_REFS, R.style]));
/**
 * The names the picture a place pass links gives: the listing the pass recorded, read by its sha and held to that
 * picture; or, where nothing recorded one (an artist's edit is checked in a decision's context), the listing under the
 * picture's key, if there is one. Null when the pass links no picture or the picture has no listing.
 */
function linkedPictureNames(context: PlanningPassContext, linked: Material["linked"]): readonly FilmPlaceInventoryNameV1[] | null {
  const picture = linked?.selection.image?.sha256 ?? null;
  const recorded = recordedFilmPlaceInventory(context, picture);
  if (recorded) return recorded.names;
  return filmPlaceInventoryNamesForPicture(picture);
}
export const filmPlaceStage: PlannerStageDefinition<Material, null, FilmPlaceV1> = {
  /*
   * @3 (2026-11-16): a place the chosen pitch bound to a library location starts as a draft linked to it.
   * @4 (2026-11-19): a place names at least three marks to stand at, among them its ways in and out (`FILM_PLACE_MARKS_MIN`).
   * @5 (2026-11-19): a place states its `setting`, interior or exterior, which its side and reverse views' words follow.
   * @6 (2026-11-22): a Fix or a Change keeps the library place the version it revises was bound to (`filmPlaceLink`).
   * @7 (2026-11-22): a place linked to (or a revision bound to) a library picture chooses its furniture only from what
   *     that picture shows, listed from the picture (`film-place-inventory.ts`, MEASURED_REFERENCE §8dh); the pass
   *     records the listing (`source.place-inventory:`) and waits for it. A place with no library picture is designed as
   *     before; an accepted place designed before @7 is read, accepted and edited as recorded (`filmPlaceDecisionInputs`).
   * @8 (2026-11-23, owner decision C): a place names its passages, the furniture a person goes through into another
   *     place of the chosen pitch (`PlaceV1.passages`), told the other places (OTHER_PLACES_JSON) and never their library
   *     words, so an inside never copies its yard's layout (§8cl). It keeps its pitch's setting (look@7) as it keeps its
   *     id and name, and its library place's views drawn for the other side of the walls are reported (LIBRARY-SETTING).
   *     A place designed before @8 has no passages and reads, accepts and edits as recorded.
   */
  stage: "film-design-place", kind: FILM_ARTIFACT_KINDS.place, passVersion: "film-design-place@8", order: 120, roomPass: "film-design-place", appliesTo: filmPlanningApplies,
  /* 12000 (2026-11-19): at 6000 the first call of every place in the Four Seasons take 2 was cut while thinking, so each
     place paid one wasted call before the kit's grown budget answered. */
  brain: { thinking: true, maxTokens: 12000, temperature: 0.7 }, keysInOrder: true, keys: (project) => acceptedFilmPitch(project)?.places.map((place) => place.id) ?? [],
  /* The design's upstream, and the listing of the picture this run binds (the one the version it revises keeps), or null while it is being listed. */
  inputs: async (project, key, revised) => ({ ...await filmPlaceDecisionInputs(project, key), ...await filmPlaceInventoryInputs(project, key, revised) }),
  gather: async (context) => {
    const material = await base(context), style = recordedFilmDesignInput(context, R.style, parseFilmDesignStyleV1, lineage);
    const place = material.pitch.places.find((entry) => entry.id === context.key); if (!place) throw new Error("The chosen Film pitch names no such place.");
    const linked = await filmPlaceLink(context, await filmPlaceHome(context.project, place));
    const pictureNames = linkedPictureNames(context, linked);
    /* The places a passage may lead into: the pitch's own words for them, never their library descriptions (§8cl). */
    const otherPlaces = material.pitch.places.filter((entry) => entry.id !== place.id)
      .map((entry) => ({ id: entry.id, name: entry.name, ...(entry.setting ? { setting: entry.setting } : {}), oneLine: entry.oneLine }));
    return { ...material, style, placeId: context.key, linked, ...(linked ? { libraryPlace: linked.place, ...(linked.kept ? { libraryPlaceKept: true } : {}) } : {}),
      pictureNames, ...(pictureNames ? { pictureThings: filmPlaceInventoryWhere(pictureNames) } : {}), otherPlaces,
      designInputs: { style, place }, thingNames: acceptedFilmThingNames(context.project.id) };
  },
  messages: messages("place"),
  /* The planner never binds a library record: a locationId it wrote is dropped, and code links the place's own below (`filmPlaceLink`). */
  parse: (answer, material) => {
    const parsed = parseFilmPlaceProposal(answer, material.pitch, material.placeId!, material.style!);
    if (!parsed.ok) return parsed;
    /* Its picture's things, word for word, and at least three of them, or every one when it shows fewer (film-design-place@7). */
    const names = material.pictureNames?.map((row) => row.name) ?? null;
    const outside = names ? filmPlaceInventoryRefusal(parsed.value.furniture, names) : null;
    if (outside) return { ok: false, error: outside };
    const marks = filmPlaceMarksRefusal(parsed.value.furniture, names ? filmPlaceInventoryMarksMin(names) : FILM_PLACE_MARKS_MIN, names);
    if (marks) return { ok: false, error: marks };
    /* Asked of a NEW answer only, like the marks: an accepted place designed before reads as recorded, as interior. */
    if (!parsed.value.setting) return { ok: false, error: FILM_PLACE_SETTING_REFUSAL };
    if (parsed.value.locationId === undefined) return parsed;
    const { locationId: _written, ...value } = parsed.value;
    return { ok: true, value };
  },
  check: (proposed, material) => {
    /*
     * The pre-filled link: the pitch's library place, by the selection owner's exact source. A draft the artist accepts or
     * replaces. An artist's own selection (an edit already carrying a locationId) is never overwritten.
     */
    const value = material.linked && proposed.locationId === undefined ? { ...proposed, locationId: material.linked.selection.locationId } : proposed;
    const linked: PlanningFinding[] = material.linked && value.locationId === material.linked.selection.locationId ? [{ code: "LIBRARY-PLACE-LINK", severity: "report", path: "locationId",
      message: material.linked.kept
        ? `Still linked to your library place ${material.linked.place.name}, which the version this revises was bound to. Review it and accept, or select another location.`
        : `Linked to your library place ${material.linked.place.name}, which the chosen pitch staged here. Review it and accept, or select another location.` }] : [];
    const fields = [{ path: "paragraph", text: value.paragraph }, ...value.facets.map((entry, at) => ({ path: `facets[${at}].paragraph`, text: entry.paragraph }))];
    /* The picture this version binds, whose light every still here keeps (PLACE-PICTURE-TIME, take 5's Snowy Hill). */
    const picture = material.bound !== undefined ? (material.bound && material.bound.locationId === value.locationId ? material.bound : null)
      : material.linked && value.locationId === material.linked.selection.locationId ? material.linked.place : null;
    const time = filmPlacePictureTimeFinding(value, picture);
    /* And what that picture shows, when it has been listed: furniture it lacks is drawn into every still (PLACE-PICTURE-FURNITURE). */
    const shown = !picture ? null : material.bound !== undefined ? material.boundNames ?? null : material.pictureNames?.map((row) => row.name) ?? null;
    const furniture = filmPlacePictureFurnitureFinding(value, picture, shown);
    /* And how that picture's kept views were worded: for the other side of the walls, a still here starts from the wrong kind of place. */
    const settings = !picture ? [] : material.bound !== undefined ? material.boundViewSettings ?? [] : material.linked?.viewSettings ?? [];
    const setting = filmPlaceLibrarySettingFinding(value, picture, settings);
    return { value, findings: [...linked, ...(time ? [time] : []), ...(furniture ? [furniture] : []), ...(setting ? [setting] : []), ...lintPlanningProse(fields.map((field) => ({ ...field, renderBound: true })), { names: material.names, noPeople: true, emptyPlace: true, noFraming: true, surfaceWordsAllowed: true }),
      ...filmRenderNameFindings(fields, [...material.names, ...(material.thingNames ?? []), ...filmStoryPlaceNames(material)])] };
  },
  resultMetrics: (value, material) => material.linked && value.locationId === material.linked.selection.locationId
    ? { locationSelection: planningJsonValue(material.linked.selection) } : {},
  leakFields: (value) => [{ path: "paragraph", text: value.paragraph }, ...value.facets.map((entry, at) => ({ path: `facets[${at}].paragraph`, text: entry.paragraph }))],
  validate: invalid(parseFilmPlaceV1), summary: (value) => `${value.name} · ${value.allowedSceneIds.length} source scenes`,
  project: projectFilmLocation,
  guard: async ({ project, key, content, artifact }) => {
    const parsed = parseFilmPlaceV1(content), pitch = acceptedFilmPitch(project);
    if (!parsed.ok) return parsed.error;
    const requested = pitch?.places.find((place) => place.id === key);
    if (!requested || parsed.value.id !== key || parsed.value.name !== requested.name) return "The Film place must retain the chosen pitch's exact place identity.";
    const styleArtifact = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.style, "");
    const style = parseFilmDesignStyleV1(styleArtifact?.content);
    if (!pitch || !style.ok) return "Accept the current Film style before deciding its place.";
    const proposal = parseFilmPlaceProposal(content, pitch, key!, style.value);
    if (!proposal.ok) return proposal.error;
    if (parsed.value.locationId) await verifyFilmLocationSelection(project, parsed.value.locationId, artifact?.metrics.locationSelection);
    return null;
  },
};
export const filmPropsStage: PlannerStageDefinition<Material, null, FilmPropsV1> = {
  stage: "film-design-props", kind: FILM_ARTIFACT_KINDS.props, passVersion: "film-design-props@2", order: 130, roomPass: "film-design-props", appliesTo: filmPlanningApplies,
  brain: { thinking: true, maxTokens: 5000, temperature: 0.7 },
  inputs: (project) => planningInputShas(project, filmAdoptedDesignInputRefs(project, [...FILM_DESIGN_BASE_REFS, R.style, R.presence, ...(acceptedFilmPitch(project)?.places.map((place) => filmPlaceRef(place.id)) ?? [])])),
  gather: async (context) => {
    const material = await base(context), style = recordedFilmDesignInput(context, R.style, parseFilmDesignStyleV1, lineage), presence = recordedFilmDesignInput(context, R.presence, parseFilmPresenceV1, lineage);
    const places = material.pitch.places.map((place) => recordedFilmDesignInput(context, filmPlaceRef(place.id), parseFilmPlaceV1, [...lineage, R.style]));
    return { ...material, style, presence, places, designInputs: { style, presence, places } };
  },
  messages: messages("props"), parse: (answer, material) => parseFilmPropsProposal(answer, material.places!),
  check: (value, material) => {
    const fields = value.props.map((entry, at) => ({ path: `props[${at}].phrase`, text: entry.phrase }));
    return { value, findings: [...lintPlanningProse(fields.map((field) => ({ ...field, renderBound: true })), { names: material.names, noPeople: true, emptyPlace: true }),
      ...filmRenderNameFindings(fields, [...material.names, ...(material.presence?.nonPerson.map((entry) => entry.name) ?? []), ...filmStoryPlaceNames(material)])] };
  },
  leakFields: (value) => value.props.map((entry, at) => ({ path: `props[${at}].phrase`, text: entry.phrase })), validate: invalid(parseFilmPropsV1), summary: (value) => `${value.props.length} Film props`,
};
/** The film the locations plan sizes each place's coverage from: its length, and how long the Director's shots hold. */
export function filmAnglesFilmInput(targetSeconds: number | null) {
  return { targetSeconds, shotSeconds: { typical: [4, FILM_DIRECTOR_TAKE_SECONDS], max: FILM_DIRECTOR_TAKE_SECONDS } } as const;
}
/**
 * THE LOCATIONS PLAN (owner, 2026-11-17): each accepted place's views beyond its wide picture, from the measured set
 * (`lib/projects/location-angles.ts`), each toward a thing its picture's own words name. It reads the places and the
 * style, never the props or the scenes, so a timing or shot change leaves it current; nothing is drawn here.
 */
export const filmAnglesStage: PlannerStageDefinition<Material, null, FilmAnglesV1> = {
  /* @3 (2026-11-19): coverage is sized for the Director's 6 s takes (`FILM_DIRECTOR_TAKE_SECONDS`), not the rig's 16 s ceiling.
     @4 (2026-11-23, owner decision C): each place's passages are in its inputs, and a closer view toward each passage's
         door is planned, because a shot at a door starts from it; a passage no view looks toward is reported (ANGLE-PASSAGE).
         Take 7's close shot at the cabin door had no view of it, bound the wide, and drew another building in daylight.
     @5 (2026-12-04): a place most of a season happens in has four to six pictures, of different parts of it (owner: "each location ... might have 4-6").
     @6 (2026-12-05): every view is somewhere a person can stand: a close view goes to one of the place's marks, and outdoors one side view at most (§8du). */
  stage: "film-design-angles", kind: FILM_ARTIFACT_KINDS.angles, passVersion: "film-design-angles@6", order: 140, roomPass: "film-design-angles", appliesTo: filmPlanningApplies,
  brain: { thinking: true, maxTokens: 5000, temperature: 0.6 },
  inputs: (project) => planningInputShas(project, filmAdoptedDesignInputRefs(project, [...FILM_DESIGN_BASE_REFS, R.style, ...(acceptedFilmPitch(project)?.places.map((place) => filmPlaceRef(place.id)) ?? [])])),
  gather: async (context) => {
    const material = await base(context), style = recordedFilmDesignInput(context, R.style, parseFilmDesignStyleV1, lineage);
    const places = material.pitch.places.map((place) => recordedFilmDesignInput(context, filmPlaceRef(place.id), parseFilmPlaceV1, [...lineage, R.style]));
    const libraryWords: Record<string, string | null> = {};
    /* A place written from its look's picture names only what that picture shows: its own words say where a view can look. */
    for (const place of places) libraryWords[place.id] = place.locationId && !await isFilmPlaceHome(context.project.id, place.locationId) ? (await filmPlaceLibraryLink(context.project, place.locationId))?.place.description ?? null : null;
    const storyNames = new Map((material.adoptedStoryDesigns?.locations ?? []).map((row) => [filmPlaceKeyOf(row.name), row.name] as const));
    return { ...material, style, places, libraryWords, thingNames: acceptedFilmThingNames(context.project.id), designInputs: {
      /*
       * What the count is estimated from: the film's length and how long the Director's shots hold. It read the rig's
       * 16 s ceiling ("typical 6-12"), so the Four Seasons take 2 plan sized each place for about 3 shots and 2 pictures
       * while its 6 s takes put about 8 shots there.
       */
      film: filmAnglesFilmInput(context.project.targetDurationSeconds ?? null),
      places: places.map((place) => ({ id: place.id, story: storyNames.get(place.id) ?? null, paragraph: place.paragraph, furniture: place.furniture, practicalLights: place.practicalLights,
        facets: place.facets.map((facet) => ({ id: facet.id, subject: facet.subject })), sceneIds: place.allowedSceneIds, libraryDescription: libraryWords[place.id],
        /* @4: the doors a person goes through into another of the film's places, each with where it leads. */
        ...(place.passages?.length ? { passages: place.passages.map((passage) => ({ through: passage.through, into: places.find((other) => other.id === passage.placeId)?.name ?? passage.placeId })) } : {}) })) } };
  },
  messages: messages("angles"), parse: (answer, material) => parseFilmAnglesProposal(answer, material.places!),
  check: (value, material) => {
    const fields = filmAngleRenderFields(value);
    return { value, findings: [...filmAngleTargetFindings(value, material.places!, material.libraryWords ?? {}), ...filmAnglePassageFindings(value, material.places!),
      ...lintPlanningProse(fields.map((field) => ({ ...field, renderBound: true })), { names: material.names, noPeople: true, emptyPlace: true }),
      ...filmRenderNameFindings(fields, [...material.names, ...(material.thingNames ?? []), ...filmStoryPlaceNames(material)])] };
  },
  leakFields: (value) => value.places.flatMap((row, at) => row.angles.flatMap((entry, index) => [
    { path: `places[${at}].angles[${index}].toward`, text: entry.toward }, { path: `places[${at}].angles[${index}].why`, text: entry.why }])),
  validate: invalid(parseFilmAnglesV1),
  /* What code derives from the artist's words is derived again from the edit: each view's wording and id. */
  artistEdit: async ({ content }) => { const parsed = parseFilmAnglesV1(content); return parsed.ok ? { content: planningJsonValue(parsed.value) } : { error: parsed.error }; },
  summary: (value) => `${value.places.reduce((sum, row) => sum + row.angles.length, 0)} angles across ${value.places.length} places`,
};
/** The story's name for a place, keyed as the pitch keys it ("LTX 2.5 Chamber" -> "ltx-2-5-chamber"). */
function filmPlaceKeyOf(name: string): string { return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
/** No module-level registration. Explicit style acceptance projects through the existing board writer. */
export function registerFilmDesignStages(): () => void {
  const unregister = [registerFilmPlannerStage(filmStyleStage), registerFilmPlannerStage(filmPresenceStage), registerFilmPlannerStage(filmPlaceStage, { decisionInputs: () => filmPlaceDecisionInputs }),
    registerFilmPlannerStage(filmPropsStage), registerFilmPlannerStage(filmAnglesStage)];
  return () => unregister.forEach((off) => off());
}
