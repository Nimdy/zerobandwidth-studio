import { localStampText, offsetText } from "@/lib/system/machine-deaths";

/**
 * MACHINE MODE'S WORDS FOR TIME (pure, client-safe). Every clock time is
 * printed in the offset the journal's own stamps carry (the Spark's
 * America/New_York, UTC−04:00 in September), never the browser's zone, with
 * UTC beside it where a time is the subject; the offset is named once.
 */

export interface MachineClock {
  readonly offsetMinutes: number;
  /** "UTC−04:00, the journal's own offset" or "UTC" when the stamps did not agree on one. */
  readonly label: string;
}

export function machineClock(offsetMinutes: number | null): MachineClock {
  return offsetMinutes === null
    ? { offsetMinutes: 0, label: "UTC (the journal's stamps carry more than one offset)" }
    : { offsetMinutes, label: `${offsetText(offsetMinutes)}, the journal's own offset` };
}

/** "2026-09-26 14:15:22" in the clock's offset. */
export function machineWhen(atIso: string | null, clock: MachineClock): string {
  if (!atIso) return "not recorded";
  const ms = Date.parse(atIso);
  return Number.isFinite(ms) ? localStampText(ms, clock.offsetMinutes) : "not recorded";
}

/** "14:15:22" in the clock's offset. */
export function machineTime(ms: number, clock: MachineClock): string {
  return localStampText(ms, clock.offsetMinutes).slice(11);
}

/** "09-26" in the clock's offset. */
export function machineDay(ms: number, clock: MachineClock): string {
  return localStampText(ms, clock.offsetMinutes).slice(5, 10);
}

/** "18:15:22Z". */
export function machineUtcTime(atIso: string): string {
  return `${atIso.slice(11, 19)}Z`;
}

/** A duration in words: "3.4 s", "10 min 10 s", "2 h 4 min", "6 d 22 h". */
export function machineDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "not recorded";
  const s = Math.abs(seconds);
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  if (s < 3_600) return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  if (s < 86_400) return `${Math.floor(s / 3_600)} h ${Math.round((s % 3_600) / 60)} min`;
  return `${Math.floor(s / 86_400)} d ${Math.round((s % 86_400) / 3_600)} h`;
}

/** Day boundaries (local midnights in the clock's offset) between two instants, in ms. */
export function machineMidnights(startMs: number, endMs: number, clock: MachineClock): number[] {
  const offset = clock.offsetMinutes * 60_000;
  const day = 86_400_000;
  const first = Math.ceil((startMs + offset) / day) * day - offset;
  const out: number[] = [];
  for (let at = first; at <= endMs; at += day) out.push(at);
  return out;
}
