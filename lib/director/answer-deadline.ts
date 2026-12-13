/**
 * A REPLY THAT IS BEING WRITTEN IS NOT CUT OFF AT 180 s (wave 2 step 3, PT2; the Director evaluation's A7 and A14).
 *
 * One fixed 180 s timer over the whole stream killed answers mid-sentence while their text was on screen: A7's first
 * piece came at 124 s and it was cut at 180 s writing about 1.2 tokens a second; A14's came at 150 s. Both brains were
 * writing, not wedged. A built Film's pack is about 4,000 tokens (MEASURED_REFERENCE §8dn).
 *
 * So the deadline has three bounds, each with its own sentence:
 *   - the first word: within max(180 s, 30 s + promptTokens / 30 tok/s), the floor below;
 *   - while writing: no gap over 30 s between pieces;
 *   - the writing: at most 180 s after the first piece.
 * A stop aborts the call through `signal` and is recorded as `stoppedBy`, a typed field, never error text: the brain
 * client's own sentence for an abort ("The brain's answer broke off.") says nothing about which bound it was.
 *
 * The first-word clock pauses while the brain client waits for capacity and starts again when the call holds its tokens
 * and its slot, where the client's own timeout starts (`brainChatResult`): a call queued behind another 4B caller is
 * waiting, not failing to write. The client's timeout is then a backstop that never fires first (`clientTimeoutMs`).
 *
 * THE WAIT ITSELF HAS A BOUND TOO (step 3 review, 2026-11-24). Without one a turn had no total bound: it waited for as
 * long as the calls ahead of it held the 4B's one slot, a board's scene writers one after another or a hung holder until
 * its own timeout. The fourth bound, `capacity`, stops a turn that has waited `DIRECTOR_ANSWER_CAPACITY_WAIT_MS` in all
 * for capacity, before anything was sent to the model, with its own sentence. The client ends its wait when the signal
 * aborts (`reserveBrainTokens`), so the stop takes effect at once rather than when the slot frees.
 *
 * Pure: the timers are injectable, and nothing here reads a store or a model.
 */

export type DirectorAnswerStop = "first-word" | "quiet" | "writing" | "capacity";

/**
 * THE PROMPT-READING FLOOR, in tokens a second, recalibrated from measurement (review decision, 2026-11-24). PT2 first
 * used 13.5, the slowest reading the 4B gave on 2026-11-23 at four slots with flash attention on auto; at that rate a
 * dead 4B on a full 4,096-token pack was stopped only at 333 s. The live 4B runs one slot with flash attention off
 * (`-np 1 -fa off`, deploy 196). The decision run's arm B on that configuration (2026-11-24,
 * the private development evidence of that run, the 4B's own log) read prompts at 92.8 to 189.4
 * tok/s over its 21 quiet model turns, p50 118.2; the slowest was 039-P1-U-complete-r2, 1,456 tokens over a 2,435-token
 * cache. Its largest uncached read was 3,549 tokens at 123.7 tok/s (28.7 s), and its one turn beside a story proposal
 * read at 130.2. Contended reading on this configuration is unmeasured, so the floor keeps a margin of more than three
 * below the slowest measured read: 30 tok/s. A full 4,096-token pack then needs 167 s, under the 180 s minimum, so a
 * dead 4B is stopped at 180 s again for every pack up to 4,500 tokens, and the first word is never due sooner than the
 * 180 s every answer had before PT2. A loaded host would have to read below 27.3 tok/s, under a third of the slowest
 * quiet read, for a healthy 4,096-token turn to be stopped.
 */
export const DIRECTOR_ANSWER_PROMPT_READ_FLOOR_TPS = 30;
export const DIRECTOR_ANSWER_FIRST_WORD_MIN_MS = 180_000;
export const DIRECTOR_ANSWER_FIRST_WORD_MARGIN_MS = 30_000;
export const DIRECTOR_ANSWER_QUIET_MS = 30_000;
export const DIRECTOR_ANSWER_WRITING_MS = 180_000;
export const DIRECTOR_ANSWER_BACKSTOP_MS = 15_000;
/**
 * THE LONGEST A TURN WAITS FOR THE 4B, in all (step 3 review, 2026-11-24). The longest single call a turn is expected to
 * wait behind is a story proposal, whose own timeout is 300 s (`story-development-server.ts`, 2,400 tokens); a turn behind
 * one healthy proposal still answers. A longer wait means several calls ahead of it, or a holder that is not finishing,
 * and the artist is told so instead of waiting through it.
 */
export const DIRECTOR_ANSWER_CAPACITY_WAIT_MS = 300_000;

export interface DirectorAnswerDeadlineTimers {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly now: () => number;
}

/* Resolved when called, so node:test's mock timers (which replace the globals) drive the default. */
const GLOBAL_TIMERS: DirectorAnswerDeadlineTimers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: handle => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => Date.now(),
};

/** How long the first word may take for a prompt of this many tokens. */
export function directorFirstWordBudgetMs(promptTokens: number): number {
  return Math.max(DIRECTOR_ANSWER_FIRST_WORD_MIN_MS, DIRECTOR_ANSWER_FIRST_WORD_MARGIN_MS + Math.ceil(Math.max(0, promptTokens) * 1000 / DIRECTOR_ANSWER_PROMPT_READ_FLOOR_TPS));
}

export interface DirectorAnswerDeadlineBounds {
  readonly firstWordMs: number;
  readonly quietMs: number;
  readonly writingMs: number;
  /** The longest the call may wait for capacity, summed over its waits, before anything is sent. */
  readonly capacityWaitMs: number;
  /** The brain client's own timeout: the three bounds summed and a margin, so it never fires before this deadline. */
  readonly clientTimeoutMs: number;
}

/** What the deadline saw: when the first piece came, the longest gap between pieces, and how long the writing ran. */
export interface DirectorAnswerDeadlineObservation {
  readonly firstWordMs: number | null;
  readonly quietMs: number;
  readonly writingMs: number | null;
  readonly stoppedBy: DirectorAnswerStop | null;
}

export interface DirectorAnswerDeadline {
  readonly signal: AbortSignal;
  readonly bounds: DirectorAnswerDeadlineBounds;
  /** The brain client is waiting for capacity: the first-word clock stops and the capacity clock runs. */
  capacityWait(): void;
  /** The call holds its tokens and slot: the capacity clock stops and the first-word clock starts again from now. */
  reservationGranted(): void;
  /** Pieces streamed so far (answer and reasoning together). */
  onPieces(count: number): void;
  /**
   * A SECOND ATTEMPT IN THE SAME TURN (wave 2 U6): the 35B planner gave way or went away, and the 4B answers in its
   * place. The new attempt reads its prompt from the start, so its first-word clock starts again and its pieces count
   * from none. The turn as a whole stays inside what one answer could take under this deadline: its first-word and
   * writing bounds summed from the turn's start, the waits for capacity excluded as they are for one answer, and each
   * bound of the new attempt is cut to what remains of that. Returns false, changing nothing, once a bound has stopped
   * the turn or it was disposed, or when nothing of the turn remains.
   */
  retry(): boolean;
  stoppedBy(): DirectorAnswerStop | null;
  /** The sentence naming the bound that stopped the answer; null while none has. */
  reason(): string | null;
  observed(): DirectorAnswerDeadlineObservation;
  dispose(): void;
}

export function directorAnswerDeadlineBounds(promptTokens: number): DirectorAnswerDeadlineBounds {
  const firstWordMs = directorFirstWordBudgetMs(promptTokens);
  return { firstWordMs, quietMs: DIRECTOR_ANSWER_QUIET_MS, writingMs: DIRECTOR_ANSWER_WRITING_MS, capacityWaitMs: DIRECTOR_ANSWER_CAPACITY_WAIT_MS,
    clientTimeoutMs: firstWordMs + DIRECTOR_ANSWER_QUIET_MS + DIRECTOR_ANSWER_WRITING_MS + DIRECTOR_ANSWER_BACKSTOP_MS };
}

const seconds = (ms: number) => Math.round(ms / 1000);

export function directorAnswerDeadline(input: { readonly promptTokens: number; readonly timers?: DirectorAnswerDeadlineTimers }): DirectorAnswerDeadline {
  const timers = input.timers ?? GLOBAL_TIMERS;
  const bounds = directorAnswerDeadlineBounds(input.promptTokens);
  const controller = new AbortController();
  let firstWordTimer: unknown = null, quietTimer: unknown = null, writingTimer: unknown = null, capacityTimer: unknown = null;
  let waitingSince: number | null = null, waitedMs = 0;
  let clockStart = timers.now(), firstPieceAt: number | null = null, lastPieceAt: number | null = null, pieces = 0, longestGap = 0;
  let stopped: DirectorAnswerStop | null = null, endedAt: number | null = null, disposed = false;
  /* A retried turn's end (`retry`), moved later by each wait for capacity after it; null on a turn's first attempt, whose
     bounds are exactly the deadline's. The bounds the current attempt was given, for its stop's sentence. */
  const turnStartedAt = clockStart;
  let turnEndsAt: number | null = null, firstWordBoundMs = bounds.firstWordMs, writingBoundMs = bounds.writingMs;
  const left = (from: number, bound: number) => turnEndsAt === null ? bound : Math.max(0, Math.min(bound, turnEndsAt - from));
  const clear = (handle: unknown) => { if (handle !== null) timers.clearTimeout(handle); };
  const stop = (kind: DirectorAnswerStop) => {
    if (stopped || disposed) return;
    stopped = kind; endedAt = timers.now();
    if (lastPieceAt !== null) longestGap = Math.max(longestGap, endedAt - lastPieceAt);
    if (waitingSince !== null) { waitedMs += endedAt - waitingSince; waitingSince = null; }
    clear(firstWordTimer); clear(quietTimer); clear(writingTimer); clear(capacityTimer); firstWordTimer = quietTimer = writingTimer = capacityTimer = null;
    controller.abort();
  };
  const armFirstWord = () => {
    clear(firstWordTimer);
    clockStart = timers.now();
    firstWordBoundMs = left(clockStart, bounds.firstWordMs);
    firstWordTimer = timers.setTimeout(() => stop("first-word"), firstWordBoundMs);
  };
  armFirstWord();
  return {
    signal: controller.signal,
    bounds,
    capacityWait() {
      if (stopped || disposed || firstPieceAt !== null) return;
      clear(firstWordTimer); firstWordTimer = null;
      /* The client reports each wake that still finds no room; the capacity clock is armed once per wait. */
      if (waitingSince !== null) return;
      waitingSince = timers.now();
      capacityTimer = timers.setTimeout(() => stop("capacity"), Math.max(0, bounds.capacityWaitMs - waitedMs));
    },
    reservationGranted() {
      if (stopped || disposed || firstPieceAt !== null) return;
      if (waitingSince !== null) {
        const waited = timers.now() - waitingSince;
        waitedMs += waited; waitingSince = null;
        if (turnEndsAt !== null) turnEndsAt += waited;
      }
      clear(capacityTimer); capacityTimer = null;
      armFirstWord();
    },
    onPieces(count) {
      if (stopped || disposed || count <= pieces) return;
      const at = timers.now();
      pieces = count;
      if (firstPieceAt === null) {
        firstPieceAt = at;
        clear(firstWordTimer); firstWordTimer = null;
        writingBoundMs = left(at, bounds.writingMs);
        writingTimer = timers.setTimeout(() => stop("writing"), writingBoundMs);
      } else if (lastPieceAt !== null) longestGap = Math.max(longestGap, at - lastPieceAt);
      lastPieceAt = at;
      clear(quietTimer);
      quietTimer = timers.setTimeout(() => stop("quiet"), bounds.quietMs);
    },
    retry() {
      if (stopped || disposed) return false;
      const at = timers.now(), waiting = waitingSince === null ? 0 : at - waitingSince;
      const remaining = bounds.firstWordMs + bounds.writingMs - (at - turnStartedAt - waitedMs - waiting);
      if (remaining <= 0) return false;
      waitedMs += waiting; waitingSince = null;
      clear(firstWordTimer); clear(quietTimer); clear(writingTimer); clear(capacityTimer); firstWordTimer = quietTimer = writingTimer = capacityTimer = null;
      turnEndsAt = at + remaining;
      firstPieceAt = lastPieceAt = null; pieces = 0; longestGap = 0; writingBoundMs = bounds.writingMs;
      armFirstWord();
      return true;
    },
    stoppedBy: () => stopped,
    reason() {
      if (stopped === "first-word") return `The Director's language model wrote no word within ${seconds(firstWordBoundMs)} s of starting to read a ${Math.max(0, Math.round(input.promptTokens))}-token prompt, so the answer was stopped.`;
      if (stopped === "quiet") return `The Director's language model stopped writing for ${seconds(bounds.quietMs)} s in the middle of its answer, so the answer was stopped.`;
      if (stopped === "writing") return `The Director's language model was still writing ${seconds(writingBoundMs)} s after its first word, so the answer was stopped.`;
      if (stopped === "capacity") return `The Director's language model was busy with other work for ${seconds(bounds.capacityWaitMs)} s, so this question was not sent to it.`;
      return null;
    },
    observed() {
      const end = endedAt ?? timers.now();
      return { firstWordMs: firstPieceAt === null ? null : firstPieceAt - clockStart, quietMs: longestGap,
        writingMs: firstPieceAt === null ? null : end - firstPieceAt, stoppedBy: stopped };
    },
    dispose() {
      if (disposed) return;
      disposed = true; endedAt ??= timers.now();
      clear(firstWordTimer); clear(quietTimer); clear(writingTimer); clear(capacityTimer); firstWordTimer = quietTimer = writingTimer = capacityTimer = null;
    },
  };
}
