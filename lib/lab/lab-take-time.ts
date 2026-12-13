/**
 * THE TAKE BROWSER'S DAYS (pure, client-safe).
 *
 * A day in the Runs browser is a LOCAL day in the viewer's IANA time zone, read
 * once after mount (`Intl.DateTimeFormat().resolvedOptions().timeZone`) and sent
 * with every read. The server buckets the facets' `days` with `labZonedDay` and
 * the client bounds each day section with `labZonedDayStart`, in the SAME zone
 * through the SAME two functions, so a section's rows and its facet count agree
 * exactly, across a daylight-saving change and in a half-hour zone. A fixed
 * offset would not: New York's 2026-03-08 is 23 hours long and its 2026-11-01
 * is 25, and Lord Howe moves by half an hour.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let found = formatters.get(tz);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, found);
  }
  return found;
}

/** True for a zone this runtime's Intl knows. */
export function labValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

interface LocalParts { readonly year: number; readonly month: number; readonly day: number; readonly hour: number; readonly minute: number; readonly second: number }

function localParts(ms: number, tz: string): LocalParts {
  const parts: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute, second: parts.second };
}

/** The zone's offset from UTC at an instant, in milliseconds (local minus UTC). */
function offsetAt(ms: number, tz: string): number {
  const local = localParts(ms, tz);
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");
const ymd = (parts: { year: number; month: number; day: number }) => `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;

/*
 * Every zone in use today changes its offset on a quarter-hour boundary and by
 * a multiple of fifteen minutes, so within one UTC quarter-hour the local day
 * never changes. Facets bucket thousands of rows; the formatter runs once per
 * quarter-hour they fall in.
 */
const QUARTER = 15 * 60 * 1000;
const dayCache = new Map<string, Map<number, string>>();

/** The local day (YYYY-MM-DD) an instant falls on in `tz`. */
export function labZonedDay(instant: string | number | Date, tz: string): string {
  const ms = typeof instant === "number" ? instant : instant instanceof Date ? instant.getTime() : Date.parse(instant);
  if (!Number.isFinite(ms)) throw new RangeError(`not an instant: ${String(instant)}`);
  let cache = dayCache.get(tz);
  if (!cache) {
    cache = new Map();
    dayCache.set(tz, cache);
  }
  const bucket = Math.floor(ms / QUARTER);
  let day = cache.get(bucket);
  if (day === undefined) {
    day = ymd(localParts(bucket * QUARTER, tz));
    if (cache.size > 20_000) cache.clear();
    cache.set(bucket, day);
  }
  return day;
}

/** Parse "YYYY-MM-DD" into its numbers, or null when it is not a real calendar day. */
export function labParseDay(text: string): { year: number; month: number; day: number } | null {
  const match = DAY.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return { year, month, day };
}

/** The calendar day `delta` days after `day` (no zone involved: calendar arithmetic). */
export function labAddDays(day: string, delta: number): string {
  const parsed = labParseDay(day);
  if (!parsed) throw new RangeError(`not a day: ${day}`);
  const moved = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + delta));
  return ymd({ year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() });
}

/**
 * The instant (ISO, UTC) the local day `day` begins in `tz`: its local midnight,
 * found by reading the zone's offset at a first guess and again at the answer
 * (the offset can differ across a change in between). Where a zone skips
 * midnight itself, the day begins at the first instant that is on it.
 */
export function labZonedDayStart(day: string, tz: string): string {
  const parsed = labParseDay(day);
  if (!parsed) throw new RangeError(`not a day: ${day}`);
  const wall = Date.UTC(parsed.year, parsed.month - 1, parsed.day);
  let guess = wall - offsetAt(wall, tz);
  guess = wall - offsetAt(guess, tz);
  const before = labZonedDayUncached(guess - 1, tz);
  if (labZonedDayUncached(guess, tz) === day && before < day) return new Date(guess).toISOString();
  /* A skipped or repeated midnight: the first instant whose local day is `day`, by bisection over a day's span. */
  let low = wall - 16 * 3_600_000;
  let high = wall + 16 * 3_600_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (labZonedDayUncached(middle, tz) >= day) high = middle;
    else low = middle;
  }
  return new Date(high).toISOString();
}

function labZonedDayUncached(ms: number, tz: string): string {
  return ymd(localParts(ms, tz));
}

/** [start, end) of a local day as ISO instants: the bounds a day section loads with. */
export function labZonedDayBounds(day: string, tz: string): { readonly from: string; readonly to: string } {
  return { from: labZonedDayStart(day, tz), to: labZonedDayStart(labAddDays(day, 1), tz) };
}
