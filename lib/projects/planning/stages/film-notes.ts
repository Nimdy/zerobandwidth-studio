import { registerFilmPlannerStage } from "../film-stage-kit";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS, type FilmWordsSourceV1 } from "../film-types";
import { filmPlanningApplies, filmWordsSource, filmWordsSourceSha256, filmNotesUnresolved } from "../film-sources";
import { recordedFilmWords } from "../film-sources-server";
import { FILM_NOTES_PAGE_CHARS, filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, parseFilmNotesReading,
  type FilmNotesPage, type FilmNotesPageResult, type FilmNotesReadingV1 } from "../film-notes";
import { filmNotesMessages } from "../prompts/film-notes";
import { planningInputShas } from "../sources-server";
import { registerPlannerStage, type PlannerStageDefinition } from "../stage-kit";

export const FILM_NOTES_STAGE = "film-notes";
interface Material { readonly source: FilmWordsSourceV1; readonly pageChars: number }
type Value = FilmNotesReadingV1 | { readonly pageResult: FilmNotesPageResult };
function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function completed(value: Value, material: Material): FilmNotesReadingV1 {
  return "pageResult" in value ? mergeFilmNotesPages([value.pageResult], material.source, material.pageChars) : parseFilmNotesReading(value);
}

/** Definition is side-effect-free; stages.ts explicitly registers the complete Film path. */
export const filmNotesStageDefinition: PlannerStageDefinition<Material, FilmNotesPage, Value> = {
  stage: FILM_NOTES_STAGE, kind: FILM_ARTIFACT_KINDS.notes, passVersion: "film-notes@4", order: 30,
  appliesTo: filmPlanningApplies, roomPass: "film-notes",
  brain: { thinking: false, maxTokens: 8_000, temperature: 0.2 },
  inputs: (project) => planningInputShas(project, [FILM_SOURCE_REFS.words]),
  gather: async (context) => ({ source: recordedFilmWords(context), pageChars: FILM_NOTES_PAGE_CHARS }),
  pages: (material) => filmNotesPages(material.source, material.pageChars),
  messages: (_material, page, retake) => filmNotesMessages(page, retake),
  parse: (answer, material, page) => {
    try { return { ok: true, value: { pageResult: parseFilmNotesPage(answer, page, material.source) } }; }
    catch (error) { return { ok: false, error: errorText(error) }; }
  },
  merge: (parts, material) => mergeFilmNotesPages(parts.map((part) => {
    if (!("pageResult" in part)) throw new Error("Film notes received a complete reading where a page answer was required.");
    return part.pageResult;
  }), material.source, material.pageChars),
  check: (value, material) => {
    const reading = completed(value, material);
    return { value: reading, findings: filmNotesUnresolved(reading.notes).map((finding, index) => ({
      code: `FILM-${finding.code.toUpperCase()}`, severity: "report" as const, retake: "never" as const,
      path: `notes.unresolved[${index}]`, message: finding.reason,
    })) };
  },
  // Exact quotations are source, not model prose. Only proposed ambiguity reasons enter the leak check.
  leakFields: (value) => "pageResult" in value ? [] : value.notes.ambiguities.map((entry, index) => ({ path: `notes.ambiguities[${index}].reason`, text: entry.reason })),
  validate: (content: JsonValue) => { try { parseFilmNotesReading(content); return null; } catch (error) { return errorText(error); } },
  summary: (value) => "pageResult" in value ? "Film source page" : `${value.notes.scenes.length} scenes, ${value.notes.scenes.reduce((sum, scene) => sum + scene.dialogue.length, 0)} spoken turns; ${value.coverage.pages.length} source pages`,
  artistEdit: async ({ project, content }) => {
    try {
      const value = parseFilmNotesReading(content), current = filmWordsSource(project);
      if (!current || value.notes.sourceSha256 !== filmWordsSourceSha256(current)) return { error: "An edited Film reading must quote this piece's current raw treatment/brief. Historical accepted readings remain available unchanged." };
      return { content: value as unknown as JsonValue };
    } catch (error) { return { error: errorText(error) }; }
  },
};

/** Explicit boot/test registration seam; importing this definition alone does not register it. */
export function registerFilmNotesStage(): () => void { return registerFilmPlannerStage(filmNotesStageDefinition, {requireEditBase:false}); }
