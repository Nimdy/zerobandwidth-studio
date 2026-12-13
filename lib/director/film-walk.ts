/**
 * THE FILM CARD'S WALK, WHERE ITS NEXT STEP AND THE DIRECTOR PROGRAM'S CURRENT STEP ARE DECIDED ALIKE (live Director
 * evaluation on deploy 198, 2026-11-24, and its two reviews). The owner's rule (2026-11-16, Bandwidth: Deep Core): a
 * Film made before planning is not pulled back into planning; its next step is its production step. The card applied it
 * inside its own walk, and the program kept a second walk that mirrored it, so wherever the card stopped earlier (a pass
 * at work or a press kept for its picture, the cast the look needs, the places' views) or the program did (an invalid
 * Film clock), one named a planning step and the other production. The card's walk and the program now read the one
 * decision here, `filmCardGoesToProduction`, from the stage table and whether Shots exist, which every reader of either
 * has, so they cannot disagree.
 *
 * The rule is for a Film that never entered planning, and only that one (coordinator's decision, 2026-11-24): Shots can
 * exist mid-planning (the header's "Add shot" is offered at any stage), and a film being planned whose cast making had
 * begun, with one Shot added, was sent to Motion and its planning stalled. Once any Film planning stage has been touched,
 * planning leads, whatever Shots exist.
 *
 * Client-safe: no store, no server import.
 */
import type { PlanningStageKeyRow, PlanningStageRow } from "@/lib/api-client";

/** The Film planning stages in the card's order (`FILM_STAGE_WORDS`, whose keys the card's test holds to this list). */
export const FILM_PLANNING_ORDER: readonly string[] = Object.freeze(["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place",
  "film-design-props", "film-design-angles", "film-scenes", "film-blocking", "film-shots"]);

/** The rows the card walks: each applicable Film planning stage, in the card's order. */
export function filmCardRows(stages: readonly PlanningStageRow[]): PlanningStageRow[] {
  return stages.filter(row => row.applicable !== false && FILM_PLANNING_ORDER.includes(row.stage))
    .sort((a, b) => FILM_PLANNING_ORDER.indexOf(a.stage) - FILM_PLANNING_ORDER.indexOf(b.stage));
}
export const filmLiveKeys = (row: PlanningStageRow): PlanningStageKeyRow[] => row.keys.filter(key => !key.orphaned);
/** A pass at work, queued or running, or a press kept until its pictures are read (corr-9): the Director at work. */
export const filmKeyWorking = (key: PlanningStageKeyRow): boolean =>
  key.status === "running" || key.status === "queued" || key.jobs.some(job => job.status === "running" || job.status === "queued") || !!key.waitingRun;
/** Accepted, current and readable: the card walks past it. */
export const filmKeyCurrent = (key: PlanningStageKeyRow): boolean => !!key.acceptedId && !key.stale && !key.inputsError && key.status === "accepted";
/** A planning stage key nothing has been made for: nothing accepted, no draft, no pass. */
export const filmPlanningKeyNeverRan = (key: Pick<PlanningStageKeyRow, "acceptedId" | "draftIds" | "jobs">): boolean =>
  !key.acceptedId && key.draftIds.length === 0 && key.jobs.length === 0;

/** A key planning has touched: something accepted or drafted, a pass queued, run or failed, or a press kept for its picture. */
export const filmPlanningKeyTouched = (key: PlanningStageKeyRow): boolean => !filmPlanningKeyNeverRan(key) || filmKeyWorking(key);

/**
 * WHETHER THE CARD GOES TO THE FILM'S PRODUCTION STEP: a film whose Shots exist and which never entered planning, no
 * key of any Film planning stage touched (`filmPlanningKeyTouched`; a key that no longer applies counts, since it was
 * once planned; a stage with no keys, or keys it could not read, holds nothing). The card decides here and nowhere
 * else; the program's current step is the production step exactly when this is true. When it is false the card walks
 * its planning stages, the cast and the views included, as it always has.
 */
export function filmCardGoesToProduction(stages: readonly PlanningStageRow[] | null | undefined, built: boolean): boolean {
  if (!built || !stages) return false;
  return !filmCardRows(stages).some(row => row.keys.some(filmPlanningKeyTouched));
}
