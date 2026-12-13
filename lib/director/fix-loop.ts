/**
 * ONE FIX PRESS FIXES UNTIL CLEAN: WHAT IT SAYS (owner, 2026-12-06: "i had to go through a few correction and it made me feel
 * like I did something wrong... i clicked fix with the ai director but the UX on that is strange"). The shot list came back
 * with 27 problems its own checks found; each "Fix these with the Director" press fixed some (27, then 3, 2, 1), so the artist
 * pressed four times and read "N validation blocks need review" after each, as if it were theirs to do.
 *
 * The press now starts a bounded loop (`fix-loop-server.ts`): the Director corrects its own check failures, round after round,
 * up to `DIRECTOR_FIX_LOOP_MAX_ROUNDS`. These are its words, in the first person, because the problems are its own writing.
 * Pure and client-safe: the conversation and the live block read them from the recorded loop.
 */
import { filmStagePlainName } from "./conversation-plain";

export const DIRECTOR_FIX_LOOP_MAX_ROUNDS = 4;

export type DirectorFixLoopStatus = "fixing" | "done" | "stopped" | "ended";
/**
 * Why a loop is no longer fixing. done: `clean`. stopped (the rest waits for the artist): `rounds` (it used all its rounds),
 * `no-progress` (a round left as many or more), `locked`, `stale`, `failed`, `cancelled`, `kept` (a round has to wait for a
 * picture), `refused`. ended (the artist did something): `artist` (they sent something new), `decided` (they accepted or
 * rejected a version), `other-pass` (another pass started for it), `newer-version`.
 */
export type DirectorFixLoopCode = "clean" | "rounds" | "no-progress" | "locked" | "stale" | "failed" | "cancelled" | "kept" | "refused"
  | "artist" | "decided" | "other-pass" | "newer-version";

export interface DirectorFixLoopRound {
  readonly round: number;
  readonly planningJobId: string;
  /** The version this round revises, and how many problems the checks had found on it. */
  readonly baseArtifactId: string;
  readonly before: number;
  /** The version it wrote, and how many the checks found on that; null until the round settles. */
  readonly artifactId: string | null;
  readonly after: number | null;
}

/** What the conversation and the live block read of one loop. */
export interface DirectorFixLoopReading {
  readonly loopId: string;
  readonly stage: string;
  readonly key: string;
  readonly status: DirectorFixLoopStatus;
  readonly code: DirectorFixLoopCode | null;
  /** What the checks found on the version the artist pressed Fix on. */
  readonly found: number;
  readonly maxRounds: number;
  readonly rounds: readonly DirectorFixLoopRound[];
  /** Its final words once it is no longer fixing; null while it is. */
  readonly text: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const plural = (count: number, one: string, many: string) => count === 1 ? one : many;

/** The reply to the press: "I'm fixing what my checks found (27) — round 1 of up to 4…". */
export function directorFixLoopStartWords(found: number): string {
  return `I'm fixing what my checks found (${found}) — round 1 of up to ${DIRECTOR_FIX_LOOP_MAX_ROUNDS}…`;
}
/** A round that helped, and the next one under way: "Fixed 24; fixing the last 3…". */
export function directorFixLoopProgressWords(found: number, left: number): string {
  return `Fixed ${found - left}; fixing the last ${left}…`;
}
/** What the artist reviews, in their words ("Your shot list is ready to review."). */
function readyWords(stage: string): string {
  const name = filmStagePlainName(stage);
  if (!name) return "It is ready to review.";
  return `Your ${name} ${/s$/.test(name) ? "are" : "is"} ready to review.`;
}
/** Every check problem fixed. */
export function directorFixLoopCleanWords(found: number, stage: string): string {
  return `${found === 1 ? "Fixed the problem my checks found." : `Fixed all ${found} problems my checks found.`} ${readyWords(stage)}`;
}
/** The problems left, as a short list: the first five, then how many more. */
export function directorFixLoopList(lines: readonly string[]): string {
  const shown = lines.slice(0, 5).map(line => line.replace(/[.\s]+$/, ""));
  return `${shown.join("; ")}${lines.length > 5 ? `; and ${lines.length - 5} more` : ""}`;
}
/** Some left after its rounds: "I fixed 25 of 27; these 2 I couldn't fix: … — you can fix them by hand or ask me again." */
export function directorFixLoopPartialWords(found: number, left: readonly string[]): string {
  const fixed = Math.max(0, found - left.length), them = plural(left.length, "it", "them");
  const these = plural(left.length, "this one", `these ${left.length}`);
  const list = directorFixLoopList(left);
  return fixed > 0
    ? `I fixed ${fixed} of ${found}; ${these} I couldn't fix: ${list} — you can fix ${them} by hand or ask me again.`
    : `I couldn't fix ${plural(left.length, "the problem", `the ${left.length} problems`)} my checks found: ${list} — you can fix ${them} by hand or ask me again.`;
}

/**
 * What one round's pass says in the conversation, by its job; `undefined` when the job is not one of this loop's rounds,
 * and null when it says nothing (a later round under way: the round before it already said "fixing the last 3…").
 */
export function directorFixLoopJobWords(jobId: string, active: boolean, loops: readonly DirectorFixLoopReading[]): string | null | undefined {
  for (const loop of loops) {
    const index = loop.rounds.findIndex(row => row.planningJobId === jobId);
    if (index < 0) continue;
    const round = loop.rounds[index], last = index === loop.rounds.length - 1;
    if (last && loop.status !== "fixing" && !active) return loop.text ?? undefined;
    if (!last && round.after !== null) return directorFixLoopProgressWords(loop.found, round.after);
    return index === 0 ? directorFixLoopStartWords(loop.found) : null;
  }
  return undefined;
}

/** The live block's line while a loop is fixing: "Fixing round 2 of up to 4". */
export function directorFixLoopRoundWords(loop: Pick<DirectorFixLoopReading, "status" | "rounds" | "maxRounds"> | null | undefined): string | null {
  return loop?.status === "fixing" && loop.rounds.length ? `Fixing round ${loop.rounds.length} of up to ${loop.maxRounds}` : null;
}
