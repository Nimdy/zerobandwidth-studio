import "server-only";
import type { Project } from "@/lib/projects/types";
import type { DirectorStoryContent } from "@/lib/director/story-development-types";
import { directorStoryAdoptionState, pinnedDirectorStoryMessage } from "@/lib/director/story-adoption-server";
import type { PlanningPassContext } from "./registry";
import { planningJsonValue, planningSha } from "./staleness";
import { filmEffectiveAdoptedRows, filmLibraryOverrideRefs } from "./film-library";

export const FILM_ADOPTED_DESIGNS_REF = "source.film-adopted-designs:";
export interface FilmAdoptedDesignsV1 {
  readonly version: 1;
  readonly projectId: string;
  readonly proposalMessageId: string;
  /** The complete adopted proposal's hash, including its outline and designs. */
  readonly contentSha: string;
  readonly characters: DirectorStoryContent["characters"];
  readonly locations: DirectorStoryContent["locations"];
}

export class FilmAdoptedDesignSourceError extends Error {}
function unavailable(): never {
  throw new FilmAdoptedDesignSourceError("The exact current adopted story designs cannot be read. Review the recorded story adoption before planning from its designs.");
}

/**
 * Current project-marker identity for the existing synchronous final-write fences: the adopted content hash while the
 * adoption is current (`directorStoryAdoptionState`: its pinned draft, and the words it wrote), else null. A name, length
 * or cast-policy change keeps it (story-identity U1, 2026-11-23); those settings have planning leaves of their own.
 * Reads the pinned draft's one ledger row.
 */
export function filmAdoptedDesignSourceSha(project: Project): string | null {
  if (!project.directorStoryAdoption) return null;
  const state = directorStoryAdoptionState(project, pinnedDirectorStoryMessage(project));
  return state && "contentSha" in state ? state.contentSha : null;
}

/**
 * Preserve legacy declarations exactly; adopted designs are a conditional
 * source input, and so is each swap or removal the film made in its library
 * (`source.library-override:`): the stages that read the adopted designs or
 * cast from the film's library record them. With neither, the declaration is
 * exactly what it always was.
 */
export function filmAdoptedDesignInputRefs(project: Project, refs: readonly string[]): readonly string[] {
  const withDesigns = !project.directorStoryAdoption || refs.includes(FILM_ADOPTED_DESIGNS_REF) ? refs : [...refs, FILM_ADOPTED_DESIGNS_REF];
  const overrides = filmLibraryOverrideRefs(project).filter((ref) => !withDesigns.includes(ref));
  return overrides.length ? [...withDesigns, ...overrides] : withDesigns;
}

/** Read only the existing adopted-proposal authority, never the latest unaccepted draft. */
export async function currentFilmAdoptedDesigns(project: Project): Promise<FilmAdoptedDesignsV1 | null> {
  const marker = project.directorStoryAdoption;
  if (!marker) return null;
  // The pinned draft is read once (one ledger row) and is the whole window the story owner reads, so it recovers nothing more.
  const pinned = pinnedDirectorStoryMessage(project), state = directorStoryAdoptionState(project, pinned);
  if (!pinned || !state || !("contentSha" in state)) unavailable();
  const contentSha = state.contentSha;
  // The story owner imports planning routes; load it after stage registration, not through a source-module cycle.
  const { readDirectorStory } = await import("@/lib/director/story-development-server");
  const reading = await readDirectorStory(project, [pinned]), proposal = reading.adoptedProposal;
  if (!reading.adoption || !proposal
    || reading.adoption.proposalMessageId !== marker.proposalMessageId || reading.adoption.contentSha !== contentSha
    || proposal.binding.projectId !== project.id || proposal.binding.messageId !== marker.proposalMessageId
    || proposal.binding.contentSha !== contentSha || planningSha(planningJsonValue(proposal.content)) !== contentSha) unavailable();
  return { version: 1, projectId: project.id, proposalMessageId: proposal.binding.messageId, contentSha,
    characters: proposal.content.characters.map(row => ({ ...row, ...(row.castForm ? { castForm: { ...row.castForm } } : {}) })),
    locations: proposal.content.locations.map(row => ({ ...row })) };
}

/** The adopted designs exactly as the story was adopted (its bindings as stored), held to the content hash the pass recorded. */
export async function recordedFilmAdoptedDesignSource(context: PlanningPassContext): Promise<FilmAdoptedDesignsV1 | null> {
  const designs = await currentFilmAdoptedDesigns(context.project), recorded = context.inputs[FILM_ADOPTED_DESIGNS_REF];
  if (designs ? recorded !== designs.contentSha : recorded !== undefined) {
    throw new Error("The adopted story designs changed after this pass was admitted. Refresh the recorded inputs before planning.");
  }
  return designs;
}

/**
 * A pass may read only the adopted designs whose complete content hash it
 * recorded, as the film's swaps and removals cast them (`filmEffectiveAdoptedRows`,
 * the one owner): a swapped role is played by its replacement with that
 * record's own form, a removed one by no library record. The story's words and
 * hash are exactly what was adopted; the swaps themselves are recorded inputs,
 * held by `recordedFilmLibraryOverrides`.
 */
export async function recordedFilmAdoptedDesigns(context: PlanningPassContext): Promise<FilmAdoptedDesignsV1 | null> {
  const designs = await recordedFilmAdoptedDesignSource(context);
  return designs ? await filmEffectiveAdoptedDesigns(context.project, designs) : null;
}

/** The adopted designs as this film casts them now (`filmEffectiveAdoptedRows`); the same object when the film changed nothing. */
export async function filmEffectiveAdoptedDesigns(project: Project, designs: FilmAdoptedDesignsV1): Promise<FilmAdoptedDesignsV1> {
  if (!filmLibraryOverrideRefs(project).length) return designs;
  const { listCharacters } = await import("@/lib/projects/character-store");
  const rows = filmEffectiveAdoptedRows(designs, project, await listCharacters());
  return { ...designs, characters: rows.characters, locations: rows.locations };
}
