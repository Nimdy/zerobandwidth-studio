/**
 * THE SPARK'S OWN MEMORY RECORDS, READ (pure). Visualize v2, "before anything"
 * 1 and 2.
 *
 * Two kinds of record exist only on the Spark and are about to disappear:
 *
 *   memwatch  the hand-run sampler `~/p1-memwatch.sh` (lab-, upscale-,
 *             chain-memwatch.log and its own p1-memwatch*.log). Every 2 s it
 *             appends `HH:MM:SS MemAvailable SwapFree PID RSS VmSwap` (MiB,
 *             separated by ONE space, awk's OFS): the time is local wall time
 *             with NO DATE, the PID is `systemctl --user show -p MainPID
 *             zb-comfy`, RSS and VmSwap that process's /proc status. When the
 *             process vanished between the PID read and the status read, the
 *             two last fields are EMPTY (18:28:18 in lab-memwatch.log, the
 *             second an OOM kill freed the pool); when the unit had no main
 *             process the PID is 0 and the script prints 0 for both, which is
 *             a default, not a reading. The script empties its output file
 *             every time it runs, so the next run erases the hero takes'
 *             only per-process memory curves.
 *   journal   the kernel's OOM kills and the ComfyUI unit's start and stop
 *             lines, from `journalctl -o short-iso-precise` (each line carries
 *             its own UTC offset). The journal is 227 MB and rotates.
 *
 * This module turns each into rows and decides, line by line, what is kept:
 * a memwatch line that is not the sampler's shape is refused (and counted),
 * and a journal line that is not one of the named kinds is DROPPED and never
 * stored, whatever else the text holds (a ComfyUI stack trace, another
 * unit's output). The words kept are the kernel's and systemd's own.
 *
 * Dates: a memwatch line has none. The file's modification time (`stat -c
 * %Y`, epoch seconds) is when its last line was written, so the last line's
 * date is the mtime's local date in the named IANA zone, and every earlier
 * line's date follows backwards, a day back each time the clock went
 * backwards (a midnight). Then each local time is converted to UTC in that
 * zone, DST-aware, and a time that does not exist or exists twice (a DST
 * change) is refused rather than guessed. The whole import is refused when
 * the last line is not within a minute before the mtime (the zone or the mtime
 * is wrong), or when two consecutive lines are more than six hours apart
 * (not a midnight: a sampler that ticks every 2 s does not pause for hours).
 */

export const MEMWATCH_PROVENANCE =
  "hand-run sampler (p1-memwatch.sh), one line every 2 s: MemAvailable and SwapFree from /proc/meminfo, zb-comfy's MainPID, that process's VmRSS and VmSwap (MiB); local wall time with no date, dated from the file's mtime and converted to UTC on import";
export const JOURNAL_PROVENANCE =
  "the Spark's systemd journal (journalctl -o short-iso-precise): only the kernel's OOM-kill lines and the ComfyUI unit's start, stop, exit and resource lines are kept; every other line is dropped unread";

export class HostLogImportRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostLogImportRefusal";
  }
}

/* ---------------------------------------------------------------- time zones */

function zoneParts(utcMs: number, timeZone: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const parts = Object.fromEntries(format.formatToParts(new Date(utcMs)).map((part) => [part.type, part.value]));
  return { y: Number(parts.year), mo: Number(parts.month), d: Number(parts.day), h: Number(parts.hour), mi: Number(parts.minute), s: Number(parts.second) };
}

/** The zone's offset from UTC at an instant, in ms (local = utc + offset). */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = zoneParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return asUtc - (utcMs - (((utcMs % 1000) + 1000) % 1000));
}

export function assertTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
  } catch {
    throw new HostLogImportRefusal(`"${timeZone}" is not a time zone this runtime knows (use an IANA name such as America/New_York).`);
  }
}

/**
 * A local wall time in a zone, as UTC ms. Every offset the zone takes within
 * a day either side is tried; exactly one must give back the same wall time.
 * None: the time was skipped (DST spring forward). Two: it happened twice
 * (fall back). Both are refusals, not guesses.
 */
export function zonedWallTimeToUtc(
  wall: { y: number; mo: number; d: number; h: number; mi: number; s: number },
  timeZone: string,
): { ok: true; utcMs: number } | { ok: false; reason: string } {
  const naive = Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s);
  const offsets = new Set([-36, -12, 0, 12, 36].map((hours) => zoneOffsetMs(naive + hours * 3_600_000, timeZone)));
  const matches = [...offsets].map((offset) => naive - offset).filter((candidate) => {
    const back = zoneParts(candidate, timeZone);
    return back.y === wall.y && back.mo === wall.mo && back.d === wall.d && back.h === wall.h && back.mi === wall.mi && back.s === wall.s;
  });
  const unique = [...new Set(matches)];
  if (unique.length === 1) return { ok: true, utcMs: unique[0] };
  return { ok: false, reason: unique.length === 0 ? "that local time did not exist in the zone (a DST change skipped it)" : "that local time happened twice in the zone (a DST change repeated it)" };
}

function addDays(date: { y: number; mo: number; d: number }, days: number): { y: number; mo: number; d: number } {
  const moved = new Date(Date.UTC(date.y, date.mo - 1, date.d) + days * 86_400_000);
  return { y: moved.getUTCFullYear(), mo: moved.getUTCMonth() + 1, d: moved.getUTCDate() };
}

/* ------------------------------------------------------------------ memwatch */

export interface MemwatchSample {
  /** Line number in the file (1-based). */
  readonly line: number;
  readonly tMs: number;
  /** The time as the file wrote it (local, no date). */
  readonly localTime: string;
  readonly memAvailableMb: number;
  readonly swapFreeMb: number;
  /** zb-comfy's MainPID; null when the unit had none (the script's 0) or none was read. */
  readonly comfyPid: number | null;
  /** Null when not read: the process was gone mid-sample, or there was no process (the script's 0 is a default). */
  readonly comfyRssMb: number | null;
  readonly comfySwapMb: number | null;
  readonly note: "process-gone" | "no-main-process" | null;
}

export interface MemwatchParse {
  readonly samples: readonly MemwatchSample[];
  readonly linesTotal: number;
  readonly refused: readonly { readonly line: number; readonly reason: string }[];
  readonly basis: string;
}

const MEMWATCH_LINE = /^(\d{2}):(\d{2}):(\d{2}) (\d+) (\d+) (\d*) (\d*) (\d*)$/;
const MAX_GAP_MS = 6 * 3_600_000;

/**
 * Parse a memwatch log. `modifiedMs` is the file's mtime (epoch ms), the
 * moment its last line was written; `timeZone` the Spark's IANA zone.
 */
export function parseMemwatchLog(text: string, options: { readonly modifiedMs: number; readonly timeZone: string }): MemwatchParse {
  assertTimeZone(options.timeZone);
  if (!Number.isFinite(options.modifiedMs) || options.modifiedMs <= 0) throw new HostLogImportRefusal("The file's modification time is required (stat -c %Y, epoch seconds).");
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const refused: { line: number; reason: string }[] = [];
  const parsed: { line: number; h: number; mi: number; s: number; raw: string[]; localTime: string }[] = [];
  lines.forEach((raw, index) => {
    const match = MEMWATCH_LINE.exec(raw.replace(/\r$/, ""));
    if (!match) {
      refused.push({ line: index + 1, reason: "not the sampler's six space-separated fields" });
      return;
    }
    const [h, mi, s] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (h > 23 || mi > 59 || s > 59) {
      refused.push({ line: index + 1, reason: "not a time of day" });
      return;
    }
    parsed.push({ line: index + 1, h, mi, s, raw: match.slice(4), localTime: `${match[1]}:${match[2]}:${match[3]}` });
  });
  if (parsed.length === 0) throw new HostLogImportRefusal("The file holds no sampler line.");

  /* Date the lines backwards from the mtime: the last line is on the mtime's local date, unless its time is after the mtime's (it was written just before a midnight the mtime is past). */
  const modified = zoneParts(options.modifiedMs, options.timeZone);
  const seconds = (entry: { h: number; mi: number; s: number }) => entry.h * 3_600 + entry.mi * 60 + entry.s;
  const last = parsed[parsed.length - 1];
  let date = { y: modified.y, mo: modified.mo, d: modified.d };
  if (seconds(last) > seconds(modified) + 1) date = addDays(date, -1);
  const dates = new Array<{ y: number; mo: number; d: number }>(parsed.length);
  dates[parsed.length - 1] = date;
  for (let index = parsed.length - 2; index >= 0; index -= 1) {
    if (seconds(parsed[index]) > seconds(parsed[index + 1])) date = addDays(date, -1);
    dates[index] = date;
  }

  const samples: MemwatchSample[] = [];
  let previous: number | null = null;
  parsed.forEach((entry, index) => {
    const utc = zonedWallTimeToUtc({ ...dates[index], h: entry.h, mi: entry.mi, s: entry.s }, options.timeZone);
    if (!utc.ok) {
      refused.push({ line: entry.line, reason: utc.reason });
      return;
    }
    if (previous !== null && utc.utcMs - previous > MAX_GAP_MS) {
      throw new HostLogImportRefusal(`Line ${entry.line} comes ${((utc.utcMs - previous) / 3_600_000).toFixed(1)} h after the line before it: a 2-second sampler does not pause for hours, so the lines are not one run (or the clock went backwards without a midnight).`);
    }
    previous = utc.utcMs;
    const [available, swapFree, pidText, rssText, swapText] = entry.raw;
    const pid = pidText === "" ? null : Number(pidText);
    const noProcess = pid === null || pid === 0;
    const gone = !noProcess && (rssText === "" || swapText === "");
    samples.push({
      line: entry.line,
      tMs: utc.utcMs,
      localTime: entry.localTime,
      memAvailableMb: Number(available),
      swapFreeMb: Number(swapFree),
      comfyPid: noProcess ? null : pid,
      comfyRssMb: noProcess || rssText === "" ? null : Number(rssText),
      comfySwapMb: noProcess || swapText === "" ? null : Number(swapText),
      note: noProcess ? "no-main-process" : gone ? "process-gone" : null,
    });
  });
  if (samples.length === 0) throw new HostLogImportRefusal("No line could be dated.");
  const lastUtc = samples[samples.length - 1].tMs;
  const lag = options.modifiedMs - lastUtc;
  if (lag < -1_000 || lag > 60_000) {
    throw new HostLogImportRefusal(`The last line reads ${new Date(lastUtc).toISOString()} in ${options.timeZone}, ${(lag / 1000).toFixed(0)} s before the file's mtime ${new Date(options.modifiedMs).toISOString()}: it must be written within a minute before it. The zone or the mtime is wrong.`);
  }
  return {
    samples,
    linesTotal: lines.length,
    refused: refused.sort((a, b) => a.line - b.line),
    basis: `${options.timeZone} wall time, dated from the file's mtime ${new Date(options.modifiedMs).toISOString()} (the last line ${Math.round(lag / 1000)} s before it)`,
  };
}

/* ------------------------------------------------------------------- journal */

export type JournalEventKind =
  | "oom-invoked"
  | "oom-kill"
  | "oom-killed"
  | "oom-reaper"
  | "comfy-started"
  | "comfy-stopping"
  | "comfy-stopped"
  | "comfy-consumed"
  | "comfy-exited"
  | "comfy-failed"
  | "comfy-restart-scheduled";

export interface JournalEvent {
  readonly line: number;
  /** Microseconds since the epoch (UTC), from the line's own stamp and offset. */
  readonly tUs: number;
  /** The stamp as written. */
  readonly stamp: string;
  readonly identifier: "kernel" | "systemd";
  readonly kind: JournalEventKind;
  /** The process the line is about (the killed or reaped pid); null when the line names none. */
  readonly pid: number | null;
  readonly unit: string | null;
  readonly message: string;
}

export interface JournalParse {
  readonly events: readonly JournalEvent[];
  readonly linesTotal: number;
  /** Lines of another kind: dropped, never stored, never read further. */
  readonly dropped: number;
}

const JOURNAL_LINE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2}) \S+ ([A-Za-z0-9_.@-]+)(?:\[\d+\])?: (.*)$/;

function stampToUs(match: RegExpExecArray): number | null {
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  let offsetMinutes = 0;
  if (zone !== "Z") {
    const digits = zone.replace(":", "");
    offsetMinutes = (digits[0] === "-" ? -1 : 1) * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5)));
  }
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) - offsetMinutes * 60_000;
  if (!Number.isFinite(ms)) return null;
  return ms * 1000 + Number((fraction ?? "").padEnd(6, "0"));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function kindOf(identifier: string, message: string, unit: string): { kind: JournalEventKind; pid: number | null; unit: string | null } | null {
  if (identifier === "kernel") {
    if (/^\S.* invoked oom-killer: /.test(message)) return { kind: "oom-invoked", pid: null, unit: null };
    let match = /^oom-kill:constraint=.*,task_memcg=([^,]*),task=.*,pid=(\d+),/.exec(message);
    if (match) return { kind: "oom-kill", pid: Number(match[2]), unit: match[1].split("/").at(-1) ?? null };
    match = /^Out of memory: Killed process (\d+) \(/.exec(message);
    if (match) return { kind: "oom-killed", pid: Number(match[1]), unit: null };
    match = /^oom_reaper: (?:reaped process (\d+) |unable to reap pid:(\d+) )/.exec(message);
    if (match) return { kind: "oom-reaper", pid: Number(match[1] ?? match[2]), unit: null };
    return null;
  }
  if (identifier === "systemd") {
    const u = escapeRegExp(unit);
    const rules: readonly [RegExp, JournalEventKind][] = [
      [new RegExp(`^Started ${u}\\b`), "comfy-started"],
      [new RegExp(`^Stopping ${u}\\b`), "comfy-stopping"],
      [new RegExp(`^Stopped ${u}\\b`), "comfy-stopped"],
      [new RegExp(`^${u}: Consumed `), "comfy-consumed"],
      [new RegExp(`^${u}: Main process exited, `), "comfy-exited"],
      [new RegExp(`^${u}: Failed with result '`), "comfy-failed"],
      [new RegExp(`^${u}: Scheduled restart job`), "comfy-restart-scheduled"],
    ];
    for (const [pattern, kind] of rules) if (pattern.test(message)) return { kind, pid: null, unit };
  }
  return null;
}

/**
 * Keep the OOM and ComfyUI-unit lines of a `journalctl -o short-iso-precise`
 * dump. Any other line (another identifier, another unit, a ComfyUI traceback
 * the unit's own stdout wrote, the NVIDIA driver's allocation failures) is
 * dropped without being kept or echoed.
 */
export function parseJournalLines(text: string, options: { readonly unit: string }): JournalParse {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const events: JournalEvent[] = [];
  let dropped = 0;
  lines.forEach((raw, index) => {
    const match = JOURNAL_LINE.exec(raw.replace(/\r$/, ""));
    const kind = match ? kindOf(match[9], match[10], options.unit) : null;
    const tUs = match ? stampToUs(match) : null;
    if (!match || !kind || tUs === null) {
      dropped += 1;
      return;
    }
    events.push({
      line: index + 1,
      tUs,
      stamp: raw.slice(0, raw.indexOf(" ")),
      identifier: match[9] as "kernel" | "systemd",
      kind: kind.kind,
      pid: kind.pid,
      unit: kind.unit,
      message: match[10].slice(0, 2_000),
    });
  });
  return { events, linesTotal: lines.length, dropped };
}
