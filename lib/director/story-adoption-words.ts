import type { DirectorStoryLapseCause } from "./story-development-types";

/*
 * WHY A STORY CANNOT BE ADOPTED, ONE CAUSE AT A TIME, EACH WITH ITS NEXT PRESS (Director evaluation 2026-11-23, R6).
 * A stale adopt was refused with "The source changed or this exact story is already adopted. Review the current source
 * before revising or adopting it.": two causes in one sentence, and nothing to press. The story card and the Director's
 * refusal now say the same thing in the same words: already adopted, an adoption that lapsed (and why), or a draft
 * written before the film last changed.
 */

/** The story card's adopt press (`story-review.tsx`): it adopts the exact draft it sits on, and a typed adopt bound to no draft is refused. */
export const DIRECTOR_STORY_ADOPT_PRESS = "Adopt story and start Film Notes";

/** The adopted story stopped counting, and why (`DirectorStoryReading.lapsed`). */
export function directorStoryLapseWords(cause: DirectorStoryLapseCause, revision: number | null): string {
  const story = revision === null ? "the story" : `story version ${revision}`;
  if (cause === "story-text") return `The film's story text was changed after you adopted ${story}, so it no longer counts as the film's story and its people and places cannot be planned from. Put the adopted text back on the Brief step, or ask me to write the story again and adopt the new draft.`;
  if (cause === "brief") return `A brief was written after you adopted ${story}, and an adopted story counts only while the brief is empty, so its people and places cannot be planned from. Clear the brief on the Brief step to keep this story, or ask me to write the story again from the brief and adopt the new draft.`;
  return `The adoption of ${story} can no longer be checked against its recorded draft, so its people and places cannot be planned from. Ask me to write the story again and adopt the new draft.`;
}

/** A pending draft written before the film's story source last changed (`DirectorStoryReading.stale`). */
export function directorStoryDraftStaleWords(revision: number): string {
  return `Story draft ${revision} was written before the film's brief, story text, name, length or cast policy last changed, so it no longer fits the film as it is now and cannot be adopted or revised. Ask me to write the story again and adopt the new draft.`;
}

/** The exact draft is the adopted one already. */
export function directorStoryAlreadyAdoptedWords(revision: number, filmNotesStarted: boolean): string {
  return `Story version ${revision} is already adopted, so there is nothing to adopt again. ${filmNotesStarted ? "Film Notes has already been started from it." : "Press Start Film Notes to plan from it."}`;
}
