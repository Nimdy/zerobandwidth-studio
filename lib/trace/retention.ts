/**
 * HOW LONG A TRACE ROW LIVES. `lib/trace/runtime.ts` prunes
 * `cockpit_trace_events` by both bounds: any row older than the age, and every
 * row past the newest `TRACE_EVENT_LIMIT`. They live here so a reader that
 * projects from trace rows (the Lab's provisional flight record,
 * lib/lab/lab-flight-read-server.ts) can say when its evidence expires from
 * the same numbers the pruner uses, without importing the trace runtime.
 */
export const TRACE_EVENT_TTL_MS = 48 * 60 * 60 * 1000;
export const TRACE_EVENT_LIMIT = 5000;
