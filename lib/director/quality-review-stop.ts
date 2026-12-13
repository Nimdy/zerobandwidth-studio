import type { DirectorQualityNotReviewed, DirectorQualityReview, DirectorQualityScope } from "@/lib/qa/director-quality-review-types";
import type { DirectorQualityReviewReading } from "./quality-review-types";

/** Where the VLM's Start button is. */
export const PICTURE_READER_SERVICE_PAGE = "/system";

/**
 * THE HEADLINE OF A REVIEW THE READER STOPPED (Four Seasons take 6, 2026-11-22). That review's card said "Inconclusive"
 * and "No grounded finding was recorded", and the reason was only inside the collapsed pass details. The card, the
 * Director's reply and its production advice now lead with this sentence. Null for a review that ran its plan,
 * including every review stored before `stopped` existed.
 */
export function directorQualityStopHeadline(report: Pick<DirectorQualityReview, "stopped"> | null | undefined): string | null {
  const stop = report?.stopped;
  if (!stop) return null;
  const unrun = stop.notRun ? ` and ${stop.notRun === 1 ? "1 pass was" : `${stop.notRun} passes were`} not run` : "";
  if (stop.reason === "cancelled") return `You stopped this review before pass ${stop.atPass} of ${stop.plannedPasses}${unrun}. It is not a verdict on the movie.`;
  return stop.reason === "reader-not-started"
    ? `The picture reader could not be started, so the review stopped before pass ${stop.atPass} of ${stop.plannedPasses}${unrun}. It is not a verdict on the movie.`
    : `The picture reader stopped answering at pass ${stop.atPass} of ${stop.plannedPasses}, so the review stopped there${unrun}. It is not a verdict on the movie.`;
}

type ReviewedWork = Pick<DirectorQualityReview, "passes" | "shots"> & Partial<Pick<DirectorQualityReview, "notReviewed">>;
/** "Shot 3", "Shots 8 to 15", "Shots 3, 7 and 13 to 40". */
export function directorQualityShotList(numbers: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const number of [...new Set(numbers)].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && last[1] === number - 1) last[1] = number;
    else runs.push([number, number]);
  }
  const parts = runs.map(([from, to]) => from === to ? `${from}` : `${from} to ${to}`);
  return `${parts.length === 1 && runs[0][0] === runs[0][1] ? "Shot" : "Shots"} ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}`;
}

/**
 * WHAT A REVIEW DID NOT REVIEW (#256, 2026-12-04). Every pass that failed, timed out, was refused or lost its answer, and
 * everything the review never attempted. Take 7's review was stored with eight story-coverage passes "not invoked" and
 * read as a finished one with nothing to report. The report, the card, the Director's replies and its records all ask
 * here, so an incomplete review says so wherever it is read. An earlier report has no `notReviewed`: its passes answer.
 */
export function directorQualityNotReviewed(report: ReviewedWork): readonly DirectorQualityNotReviewed[] {
  const numbers = (ids: readonly string[]) => ids.flatMap(id => report.shots.find(shot => shot.shotId === id)?.number ?? []);
  return [...report.notReviewed ?? [], ...(report.passes ?? []).filter(pass => pass.status === "failed" || pass.status === "inconclusive" && !pass.rawResponse).map((pass): DirectorQualityNotReviewed => {
    const shots = numbers(pass.shotIds);
    return { area: pass.kind === "requirements" || pass.kind === "coverage" ? "story-coverage" : "footage", reason: pass.error ?? "Its answer is not recorded.",
      ...(pass.retry === false ? { retry: false } : {}),
      what: pass.kind === "requirements" ? "some of what the story requires" : !shots.length ? "part of the plan"
        : pass.kind === "coverage" ? `the planned words of ${directorQualityShotList(shots)}` : pass.kind === "cut" ? `the cut in ${directorQualityShotList(shots)}` : `the footage of ${directorQualityShotList(shots)}` };
  })];
}

/** The sentence an incomplete review leads with; null when every part of its plan was reviewed, or the stop headline says it. */
export function directorQualityIncompleteHeadline(report: ReviewedWork & Pick<DirectorQualityReview, "stopped"> | null | undefined): string | null {
  if (!report || report.stopped) return null;
  const what = [...new Set(directorQualityNotReviewed(report).map(row => row.what))];
  if (!what.length) return null;
  return `This review is incomplete. Not reviewed: ${what.slice(0, 3).join("; ")}${what.length > 3 ? `; and ${what.length - 3} more` : ""}. It is not a verdict on the movie.`;
}

/**
 * FINISHING A REVIEW (#392, 2026-12-04). Asking again for the same movie reads only what its last record left out: every
 * pass that answered keeps its answer. A part that can never be read (a Shot with no clip, words that do not fit the
 * critic) is no reason to ask again.
 */
export function directorQualityFinishable(report: ReviewedWork & Pick<DirectorQualityReview, "stopped">): boolean {
  return !!report.stopped || directorQualityNotReviewed(report).some(row => row.retry !== false);
}
export const DIRECTOR_QUALITY_FINISH_NEXT = "Asking again reads only those parts; what was already reviewed is kept.";
export const DIRECTOR_QUALITY_CANNOT_FINISH = "Asking again cannot review those parts: the film itself would have to change first.";
/** The artist's own turn behind the card's "Finish this review". It parses as the same read-only request as "Review the movie". */
export const directorQualityFinishRequest = (scope: DirectorQualityScope) => `Review the ${scope === "movie" ? "movie" : "story coverage"}: finish the parts that were not reviewed.`;

/** It ended without reviewing the whole of its plan: it failed, was stopped, or left a part out. */
export function directorQualityUnfinished(reading: Pick<DirectorQualityReviewReading, "status" | "report">): boolean {
  if (reading.status === "queued" || reading.status === "running") return false;
  return reading.report ? !!reading.report.stopped || directorQualityIncompleteHeadline(reading.report) !== null : reading.status === "failed";
}

/** The frames a pass that finished actually read. A frame cut for a pass that then failed was looked at by nobody. */
export function directorQualityInspectedFrames(report: Pick<DirectorQualityReview, "frames" | "findings"> & Partial<Pick<DirectorQualityReview, "passes">>): DirectorQualityReview["frames"] {
  if (!report.passes) return report.frames;
  const read = new Set([...report.passes.flatMap(pass => pass.status === "complete" ? (pass.imageInputs ?? []).map(image => image.id) : []), ...report.findings.flatMap(finding => finding.evidenceFrameIds)]);
  return report.frames.filter(frame => read.has(frame.id));
}

/** What to do next, in the same words everywhere; the card links "System" to `PICTURE_READER_SERVICE_PAGE`. */
export const DIRECTOR_QUALITY_STOP_NEXT = "Start the VLM on System, then ask the Director to review the movie again.";
/** The same, for whichever reason the review stopped: one the artist stopped needs no reader started. */
export function directorQualityStopNext(report: Pick<DirectorQualityReview, "stopped">): string {
  return report.stopped?.reason === "cancelled" ? "Ask the Director to review the movie again to finish it; what was already reviewed is kept." : DIRECTOR_QUALITY_STOP_NEXT;
}

/** The name the queue's stop knows a review by; a review has no job row of its own. */
export function directorQualityWorkId(reading: Pick<DirectorQualityReviewReading, "projectId" | "requestId">): string {
  return `quality-review:${reading.projectId}:${reading.requestId}`;
}
/** The phase of a review the artist has stopped, until the part being read now is done. */
export const DIRECTOR_QUALITY_STOPPING = "Stopping after the part it is reading now";
