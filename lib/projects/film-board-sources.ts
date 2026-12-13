import type { Project } from "./types";
import { hasFilmBoardPanels, filmBoardTimingErrors } from "./film-board-types";
import { filmWordsSource, filmWordsSourceSha256, filmClockSource, filmClockSourceSha256 } from "./planning/film-sources";
import { filmCastPolicySource, filmCastPolicySourceSha256 } from "./planning/film-visual";

/** The same source leaves admission/staleness record; no parallel default or source digest. */
export type FilmBoardSourceProject = Pick<Project, "kind" | "song" | "treatment" | "brief" | "fps" | "targetDurationSeconds" | "castPolicy" | "shots" | "storyboardBoard">;
export interface FilmBoardCurrentSources {
  readonly wordsSha256: string | null;
  readonly clockSha256: string | null;
  readonly castPolicySha256: string | null;
}
function available(read: () => string | null): string | null {
  try { return read(); } catch { return null; }
}
/** Invalid or unavailable source is explicit; approval/hash reads never prevent a project edit. */
export function filmBoardCurrentSources(project: FilmBoardSourceProject): FilmBoardCurrentSources | null {
  if (!project.storyboardBoard || !hasFilmBoardPanels(project.storyboardBoard)) return null;
  return {
    wordsSha256: available(() => { const source = filmWordsSource(project); return source ? filmWordsSourceSha256(source) : null; }),
    clockSha256: available(() => { const source = filmClockSource(project); return source ? filmClockSourceSha256(source) : null; }),
    castPolicySha256: available(() => { const source = filmCastPolicySource(project); return source ? filmCastPolicySourceSha256(source) : null; }),
  };
}
/** Raw-source authority and structural timing are non-acknowledgeable; craft findings remain separate. */
export function filmBoardProjectErrors(project: FilmBoardSourceProject): readonly { readonly panelId: string; readonly reason: string }[] {
  const board = project.storyboardBoard, current = filmBoardCurrentSources(project);
  if (!board || !current) return [];
  const errors = [...filmBoardTimingErrors(board.panels, project.fps)];
  for (const panel of board.panels) {
    if (!panel.film) continue; // The structural reader reports mixed/missing metadata.
    for (const [key, recorded, label] of [
      ["wordsSha256", panel.film.sourceSha256, "treatment/brief"],
      ["clockSha256", panel.film.clockSha256, "frame rate/target duration"],
      ["castPolicySha256", panel.film.castPolicySha256, "cast policy"],
    ] as const) if (current[key] === null || current[key] !== recorded) errors.push({ panelId: panel.id,
      reason: `The Film ${label} changed or is unavailable. Refresh the accepted Film plan and its board projection before approving or building.` });
  }
  return errors;
}
