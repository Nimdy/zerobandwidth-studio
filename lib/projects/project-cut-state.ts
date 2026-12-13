import { editSequenceFilmCompletion, type EditSequenceFilmCompletionSummary } from "./edit-sequence-state";
import type { Project } from "./types";

/**
 * WHERE THE CUT STANDS (owner's film, 2026-11-19: with a cut and its export made in the Editor, the next step on Brief,
 * Look, References and Board still said "Make the cut. Open Edit", because only the earlier master, `finalCut`, was
 * read). The cut is made in the Editor now (`project.editor`): started, exported (an export of the edit it is on, the
 * same reading the Editor's own "Play saved export" uses), or changed since its last export. A kept master is the piece;
 * a master from the earlier export reads as before. Read, never stored. Pure and client-safe: the Director's walk
 * (`guided-script.ts`, `program.ts`) and the project's home read this one owner.
 *
 * COMPLETE (owner decision D, 2026-11-23) is the artist's own "Mark film complete" on an approved Editor master, while
 * it stands (`editSequenceFilmCompletion`). It is read before the legacy `finalCutApproved` ("kept"), which stays the
 * earlier master's own flag; an approved master alone is never complete, and an export never is.
 */
export type ProjectCutState = "complete" | "kept" | "exported" | "changed" | "editing" | "master" | "none";
export function projectCutState(project: Pick<Project, "finalCut" | "finalCutApproved" | "editor">): ProjectCutState {
  if (editSequenceFilmCompletion(project.editor).complete) return "complete";
  if (project.finalCutApproved) return "kept";
  const editor = project.editor;
  if (editor?.history.length) {
    if (editor.exports.some((row) => row.entryId === editor.cursor)) return "exported";
    return editor.exports.length ? "changed" : "editing";
  }
  return project.finalCut ? "master" : "none";
}

/**
 * HOW A FILM IS FINISHED, AS ITS OWNER DOES IT (owner decision D; the Editor's FilmCompletion beside the master): the artist's own
 * press in the Editor, on a master whose latest verdict is their approval. The Director reads it and never makes it.
 */
export const FILM_COMPLETION_OWNER_WORDS = "Marking the film complete is the artist's own decision: in the Editor, a master whose latest verdict is the artist's approval offers \u201cMark film complete\u2026\u201d, and approving a master does not finish the film by itself. The Director never marks a film complete.";

/**
 * HOW A PIECE WHOSE CUT IS THE EARLIER SHOT-ORDER MASTER IS FINISHED (review decision, 2026-11-24): that master's own
 * FINAL CUT card, where "✓ Approve release" keeps it as the piece ("kept": "The cut is kept. That is the piece.") and
 * "↺ Draft" takes that back (`components/final-cut-card.tsx`). There is no Editor master, so the Editor's press is not
 * this piece's owner.
 */
export const LEGACY_CUT_OWNER_WORDS = "Finishing this piece is the artist's own decision on its shot-order master's FINAL CUT card: \u201c\u2713 Approve release\u201d keeps that cut as the piece, and \u201c\u21ba Draft\u201d takes it back. The Director never keeps a cut or marks a piece finished.";
/** The words of whichever owner finishes this piece, read the way the Director's own cut step reads it (`projectCutState`). */
export function filmCompletionOwnerWords(project: Pick<Project, "finalCut" | "finalCutApproved" | "editor">): string {
  const state = projectCutState(project);
  return state === "kept" || state === "master" ? LEGACY_CUT_OWNER_WORDS : FILM_COMPLETION_OWNER_WORDS;
}

/** The cut step's words for each state: what the Director says, and the one thing it asks. */
export const PROJECT_CUT_WORDS: Readonly<Record<ProjectCutState, { readonly say: string; readonly ask: string }>> = Object.freeze({
  complete: { say: "The film is complete. You marked an approved master as the finished film; it stays the film until you mark another or reopen it.", ask: "Watch the finished film." },
  kept: { say: "The cut is kept. That is the piece.", ask: "Watch it again." },
  exported: { say: "Your cut is exported, and the export plays this exact edit. Watch it; change anything in Edit and export again.", ask: "Watch your exported cut. Change anything in Edit, then export again." },
  changed: { say: "Your cut has changed since it was last exported. Export it again when it plays right.", ask: "Export the cut again." },
  editing: { say: "Your cut is in the Editor. Export it when it plays right.", ask: "Export the cut." },
  master: { say: "Watch the cut against the song. Keep it, or go back to a shot.", ask: "Keep the cut." },
  none: { say: "Review the takes in order against the song, retake or reorder what needs it, and export the cut.", ask: "Make the cut." },
});

/**
 * What a reader (the Director's cut review, its facts, its chat card) says about the artist's film decision, from its
 * summary; "" when there is none. `currentExportId` is the export of the edit the reader is looking at. It reads; it
 * never decides.
 */
export function filmCompletionReadingWords(film: EditSequenceFilmCompletionSummary | null | undefined, currentExportId?: string | null): string {
  if (!film) return "";
  if (!film.standing) return "The artist had marked the film complete with a master they have since rejected, so the film is not complete.";
  if (film.exportId === currentExportId) return "The artist marked the film complete with this exact export.";
  /* "Another", not "an earlier": after Undo the edit on screen can be older than the finished master. */
  return `The artist marked the film complete with another export; ${film.newerMasters ? "a newer master is not part of it until the artist approves it and marks it complete" : "this edit is not part of the finished film"}.`;
}

/** A finished film's masters exported since it: a line for the Director and the home, or null when there are none. */
export function projectFilmCompletionNewerWords(project: Pick<Project, "editor">): string | null {
  const film = editSequenceFilmCompletion(project.editor);
  if (!film.complete || !film.newer.length) return null;
  return film.newer.length === 1 ? "A newer master has been exported since. It is not the film until you approve it and mark it complete."
    : `${film.newer.length} newer masters have been exported since. None is the film until you approve one and mark it complete.`;
}
