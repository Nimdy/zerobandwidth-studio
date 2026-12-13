import { FILM_CAST_POLICY_REF, filmCastPolicySource } from "../film-visual";
import { filmLookCastPolicyError } from "../film-look-proofs";
import { registerFilmPlannerStage } from "../film-stage-kit";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { currentAcceptedPlanningArtifact } from "../artifact-store";
import { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS } from "../film-types";
import { filmPlanningApplies, filmWordsSource, filmWordsSourceSha256 } from "../film-sources";
import { recordedFilmNotes, recordedFilmCastPolicy } from "../film-sources-server";
import { parseFilmNotesReading } from "../film-notes";
import { parseFilmLookV1, chosenFilmPitch, chooseRecordedFilmLook, type FilmLookV1 } from "../film-look-types";
import { parseFilmLookProposal, filmLookFindings, filmLookProseFields, filmLookSceneError, filmLookArtistStyleError, filmLookGenerationSchema, filmLookLibraryFindings,
  filmLookAlikeFindings, filmLookAskedMedia, filmLookOwnCastFindings, filmLookSharedColoursMax, filmLookStoryText, filmLookInteriorFindings, filmLookLibraryMaterial, filmLookLibraryPlaceError, type FilmLookMaterial } from "../film-look";
import { FILM_LIBRARY_REF, filmEffectiveCastable } from "../film-library";
import { filmSeasonFindings, filmStorySeasons } from "../film-seasons";
import { readFilmLibrarySelection, recordedFilmLibrary } from "../film-library-server";
import { filmLookProvisionalReader } from "../film-look-provisional";
import type { Project } from "@/lib/projects/types";
import { productionCastFindings } from "../look-types";
import { namedColourNames } from "../named-colours";
import { lintArtistWords, lintPlanningProse } from "../planning-findings";
import { PLANNING_SOURCE_REFS } from "../sources";
import { planningInputShas, filmCastableLibrary, planningStyleLibrary } from "../sources-server";
import { recordedCast, recordedCastable, recordedStyles } from "./shared";
import { filmLookMessages } from "../prompts/film-look";
import { registerPlannerStage, type PlannerStageDefinition } from "../stage-kit";
import { filmAdoptedDesignInputRefs, filmEffectiveAdoptedDesigns, recordedFilmAdoptedDesignSource } from "../film-adopted-design-source-server";

export const FILM_LOOK_STAGE = "film-look";
/* look@6 records the artist's library picks; an older look is held to "no picks" (`ABSENT_INPUTS`, staleness.ts). */
export const FILM_LOOK_INPUT_REFS = [`${FILM_ARTIFACT_KINDS.notes}:`, FILM_SOURCE_REFS.words,
  PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles, FILM_CAST_POLICY_REF, FILM_LIBRARY_REF] as const;
interface Material extends FilmLookMaterial { readonly libraryNames: readonly string[] }
/** The location ids of the film's library now (picked and adopted), which a chosen or edited pitch may bind; read only when a place binds one. */
async function currentLibraryLocationIds(project: Project, look: FilmLookV1): Promise<ReadonlySet<string>> {
  if (!look.pitches.some((pitch) => pitch.places.some((place) => place.locationId !== undefined))) return new Set();
  const { selection, adoptedError } = await readFilmLibrarySelection(project);
  if (adoptedError) throw new Error(adoptedError);
  return new Set(selection.locations.map((entry) => entry.id));
}
function revisedChoiceMedia(content: unknown) {
  const base = content === undefined ? null : parseFilmLookV1(content);
  return base?.ok && base.value.chosen ? base.value.pitches.map((pitch) => pitch.medium.family) : [];
}
/** Explicit proposal/choice seam only; importing this file does not offer a partial Film workflow. */
export const filmLookStageDefinition: PlannerStageDefinition<Material, null, FilmLookV1> = {
  /*
   * @6 (2026-11-16): the film's library (picked and adopted places and characters) and the anchor definition.
   * @7 (2026-11-23, owner decision C): every place states its setting, interior or exterior, and a building the story
   *     goes into is two places, its outside and the room it is entered by (`FILM_LOOK_SETS_INSTRUCTION`). A story row
   *     whose scene goes inside with no inside among its places is a block (PITCH-INSIDE, `filmLookInteriorFindings`).
   *     Asked of a new answer only: a recorded look reads, validates and is chosen as it was.
   * @8 (2026-12-04): the three looks have their own colours (FILM-LOOKS-ALIKE) and can all show the film's own characters
   *     (`filmLookMediumFamilies`). Asked of a new answer only, as above.
   * @9 (2026-12-04): a story told in seasons shows each one, with its own place and colours (`film-seasons.ts`).
   */
  stage: FILM_LOOK_STAGE, kind: FILM_ARTIFACT_KINDS.look, passVersion: "film-look@9", order: 60, roomPass: "film-pitches", appliesTo: filmPlanningApplies,
  brain: { thinking: true, maxTokens: 24000, temperature: 0.9 },
  inputs: (project) => planningInputShas(project, filmAdoptedDesignInputRefs(project, FILM_LOOK_INPUT_REFS)),
  gather: async (context) => {
    const notes = recordedFilmNotes(context);
    if (!notes.notes.scenes.length) throw new Error("The Film notes have no resolved source scenes. Resolve the scene boundaries before requesting choices.");
    /* The library resolves the story's bindings as stored and applies the film's swaps itself; the prompt reads them as cast (one owner, film-library.ts). */
    const adopted = await recordedFilmAdoptedDesignSource(context);
    const library = filmLookLibraryMaterial(await recordedFilmLibrary(context, adopted ? { characters: adopted.characters, locations: adopted.locations } : null));
    const adoptedStoryDesigns = adopted ? await filmEffectiveAdoptedDesigns(context.project, adopted) : null;
    const installed = await recordedCast(context);
    return { notes, ...(adoptedStoryDesigns ? { adoptedStoryDesigns } : {}), castPolicy: recordedFilmCastPolicy(context), cast: filmEffectiveCastable(await recordedCastable(context), installed, context.project),
      styles: await recordedStyles(context), libraryNames: installed.characters.map((entry) => entry.name), colourNames: namedColourNames(), library,
      /* The artist's story, brief and request; and, revising a look they chose from, the media it already has. */
      askedMedia: [...filmLookAskedMedia([notes.notes.source.treatment, notes.notes.source.brief, context.note]), ...revisedChoiceMedia(context.base?.artifact.content)] };
  },
  messages: (material, _page, retake) => filmLookMessages(material, retake),
  jsonSchema: filmLookGenerationSchema,
  parse: (answer, material) => parseFilmLookProposal(answer, material),
  check: (value, material) => {
    const checked = filmLookFindings(value, material.cast);
    const seasons = filmStorySeasons(filmLookStoryText(material));
    const policyFindings = material.castPolicy ? checked.value.pitches.flatMap((pitch,index)=>{const problem=filmLookCastPolicyError({...checked.value,pitches:[pitch]},material.castPolicy!);
      return problem?[{code:"CAST",severity:"block" as const,path:`pitches[${index}]`,message:problem}]:[];}) : [];
    return { value: checked.value, findings: [...checked.findings, ...policyFindings, ...filmLookLibraryFindings(checked.value, material.library), ...filmLookAlikeFindings(checked.value, material.library, filmLookSharedColoursMax(seasons)), ...filmSeasonFindings(checked.value, seasons), ...filmLookOwnCastFindings(checked.value, material), ...filmLookInteriorFindings(checked.value, material.notes),
      /* A slip of wording is worth one more answer, not three: each writes all three looks again, and none stops a choice (2026-12-04: 19 minutes a set). */
      ...lintPlanningProse(filmLookProseFields(checked.value), { names: material.libraryNames, preserveFilmStoryActions: true })
        .map((finding) => finding.severity === "gate" && finding.retake === undefined ? { ...finding, retake: "once" as const } : finding),
      ...lintArtistWords(filmLookProseFields(checked.value, true), { names: material.libraryNames })] };
  },
  /* What the screen fills its three placeholders with while the answer is still being written: closed pitches only, never validated. */
  provisionalPitches: (material) => filmLookProvisionalReader(material),
  leakFields: (value) => filmLookProseFields(value).map(({ path, text }) => ({ path, text })),
  validate: (content) => { const parsed = parseFilmLookV1(content); return parsed.ok ? null : parsed.error; },
  summary: (value) => value.pitches.map((pitch) => `${pitch.letter}: ${pitch.title}`).join(" · "),
  guard: async ({ project, content }) => {
    const pitch = chosenFilmPitch(content); if (!pitch) return null;
    const look=parseFilmLookV1(content),policy=filmCastPolicySource(project);if(!look.ok)return look.error;if(!policy)return "This project has no current Film cast policy.";
    const policyProblem=filmLookCastPolicyError({...look.value,pitches:[pitch]},policy);if(policyProblem)return policyProblem;
    const chosen={...look.value,pitches:[pitch]},libraryProblem=filmLookLibraryPlaceError(chosen,await currentLibraryLocationIds(project,chosen));if(libraryProblem)return libraryProblem;
    const problems = productionCastFindings(pitch, await filmCastableLibrary(project)).findings.filter((finding) => finding.severity === "block");
    return problems.length ? `Film pitch ${pitch.letter} cannot bind this cast: ${problems.map((finding) => finding.message).join(" ")}` : null;
  },
  artistEdit: async ({ project, content }) => {
    const parsed = parseFilmLookV1(content); if (!parsed.ok) return { error: parsed.error };
    const source = filmWordsSource(project), accepted = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.notes, "");
    if (!source || !accepted) return { error: "An edited Film look needs this piece's accepted Film notes." };
    try {
      const notes = parseFilmNotesReading(accepted.content);
      if (notes.notes.sourceSha256 !== filmWordsSourceSha256(source) || accepted.inputs[FILM_SOURCE_REFS.words] !== filmWordsSourceSha256(source)) return { error: "The accepted Film notes read earlier words. Refresh them before rebinding an artist edit to this source." };
      const sourceProblem = filmLookSceneError(parsed.value, notes); if (sourceProblem) return { error: sourceProblem };
      const styleProblem = filmLookArtistStyleError(parsed.value, await planningStyleLibrary()); if (styleProblem) return { error: styleProblem };
      const libraryProblem = filmLookLibraryPlaceError(parsed.value, await currentLibraryLocationIds(project, parsed.value)); if (libraryProblem) return { error: libraryProblem };
      // Validation only: the explicit edit and its chosen letter remain the artist's exact JSON.
      return { content };
    } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  },
  choose: {
    options: (content) => { const parsed = parseFilmLookV1(content); return parsed.ok ? parsed.value.pitches.map((pitch) => pitch.letter) : []; },
    apply: (content, choice) => { const parsed = chooseRecordedFilmLook(content, choice); if (!parsed.ok) throw new Error(parsed.error); return parsed.value as unknown as JsonValue; },
    chosen: (content) => { const parsed = parseFilmLookV1(content); return parsed.ok ? parsed.value.chosen : null; },
  },
};
export function registerFilmLookStage(): () => void { return registerFilmPlannerStage(filmLookStageDefinition); }
