import type { LabFlightEvent } from "@/lib/lab/lab-flight-events";

/**
 * ONE LAB RUN'S STORED ROWS AS ONE RECORD (pure, client-safe): the read side
 * of the flight record. What one event is, and how the recorder writes it,
 * live in lib/lab/lab-flight-events.ts, outside lib/lab/viz, because the GPU
 * worker imports that module and must never import this directory (an edit
 * here would otherwise supersede a running render in development).
 */

export type LabFlightMergedSource = "live" | "trace-backfill" | "live+trace-backfill" | "trace" | "none";

/** A backfilled row this close to a live one of the same type and node is the same message seen twice. */
export const LAB_FLIGHT_TWIN_MS = 50;

/**
 * One Run's stored rows as one ordered record.
 *
 * A live record that saw `execution_start` is complete and used alone. With
 * no live rows the backfill is the record. When the recorder joined mid-Run
 * (it started while the prompt was executing), the backfill covers only what
 * came BEFORE the first live row, less any row that is the twin of a live one
 * (the trace and the recorder hear the same socket, a millisecond apart).
 */
export function mergeLabFlightSources(rows: readonly LabFlightEvent[]): { readonly events: readonly LabFlightEvent[]; readonly source: LabFlightMergedSource } {
  const bySeq = (a: LabFlightEvent, b: LabFlightEvent) => a.seq - b.seq;
  const live = rows.filter((row) => row.source === "live").sort(bySeq);
  const backfill = rows.filter((row) => row.source === "trace-backfill").sort((a, b) => a.tMs - b.tMs || a.seq - b.seq);
  const trace = rows.filter((row) => row.source === "trace").sort((a, b) => a.tMs - b.tMs || a.seq - b.seq);
  if (live.length === 0) {
    if (backfill.length > 0) return { events: backfill, source: "trace-backfill" };
    return trace.length > 0 ? { events: trace, source: "trace" } : { events: [], source: "none" };
  }
  if (live.some((row) => row.type === "execution_start") || backfill.length === 0) {
    return { events: live, source: "live" };
  }
  const firstLive = live[0].tMs;
  const earlier = backfill.filter((row) => row.tMs < firstLive && !live.some((twin) =>
    twin.type === row.type && twin.nodeId === row.nodeId && Math.abs(twin.tMs - row.tMs) <= LAB_FLIGHT_TWIN_MS));
  return earlier.length > 0 ? { events: [...earlier, ...live], source: "live+trace-backfill" } : { events: live, source: "live" };
}
