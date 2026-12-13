/**
 * THE ONE WAY AN OWNER NOTES A MOMENT OF A DIRECTOR TURN (`director-turn-trace-v1`). Client-safe, imports nothing.
 *
 * A pure owner (the request head, the version binding, the claim check) calls `directorTraceNote(() => note)` at the
 * point it decided. Outside a Director turn being recorded — in a test, a GET, a poll, the browser — there is no sink and
 * the note's function is never called, so building it costs nothing and nothing happens. Inside one, the server recorder
 * (`turn-trace-server.ts`) installed the sink and files the note under the turn the call runs in (AsyncLocalStorage).
 *
 * A note is observation only: it returns nothing, a failure inside it is swallowed, and no owner reads anything back. The
 * owner's result is exactly what it would have been without the call (tests/director-turn-trace.test.mjs holds the
 * owners' outputs equal with and without a recorder).
 */
import type { DirectorTraceNodeId, DirectorTraceRef, DirectorTraceStatus } from "./turn-trace";

export interface DirectorTraceNote {
  readonly node: DirectorTraceNodeId;
  readonly kind: string;
  readonly status: DirectorTraceStatus;
  readonly owner: string;
  readonly label: string;
  readonly rule?: string | null;
  readonly durationMs?: number | null;
  readonly refs?: readonly DirectorTraceRef[];
  readonly data?: Readonly<Record<string, unknown>>;
}
export type DirectorTraceSink = (note: () => DirectorTraceNote) => void;

export const DIRECTOR_TRACE_SINK_KEY = "__zerobandwidthDirectorTurnTraceSink";

/** Several notes from one decision (r8: a check's verdicts), built only inside a recorded turn. Never throws. */
export function directorTraceNotes(notes: () => readonly DirectorTraceNote[]): void {
  const sink = (globalThis as Record<string, unknown>)[DIRECTOR_TRACE_SINK_KEY];
  if (typeof sink !== "function") return;
  let built: readonly DirectorTraceNote[] | null = null;
  const once = () => { if (built === null) { try { built = notes(); } catch { built = []; } } return built; };
  /* The sink files each note on the turn in context; outside a turn it calls nothing, so `notes` is never built. */
  try { (sink as DirectorTraceSink)(() => { const all = once(); if (!all.length) throw new Error("no notes"); return all[0]; }); } catch { return; }
  for (const note of (built ?? []).slice(1)) { try { (sink as DirectorTraceSink)(() => note); } catch { /* observation never changes the turn */ } }
}

/** File a note under the Director turn this call runs in, if one is being recorded. Never throws, never returns a value. */
export function directorTraceNote(note: () => DirectorTraceNote): void {
  const sink = (globalThis as Record<string, unknown>)[DIRECTOR_TRACE_SINK_KEY];
  if (typeof sink !== "function") return;
  try { (sink as DirectorTraceSink)(note); } catch { /* observation never changes the turn */ }
}
