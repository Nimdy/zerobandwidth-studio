import {
  parseOomInvocation,
  parseOomKillSummary,
  parseOomReap,
  parseOomVictim,
  parseRestartCounter,
  parseUnitConsumed,
  parseUnitDescription,
  parseUnitExit,
  parseUnitResult,
  type OomInvocation,
  type OomKillSummary,
  type OomReap,
  type OomVictim,
  type UnitConsumed,
} from "@/lib/system/oom-record";

/**
 * THE EIGHT DEATHS, DERIVED FROM THE KEPT JOURNAL LINES (pure, client-safe).
 * Visualize v2 row 22.
 *
 * From the lines the journal import kept (the kernel's four OOM line kinds and
 * the ComfyUI unit's start, stop, exit, failure, restart and resource lines,
 * each with its own stamp and UTC offset) this builds two things and joins
 * them, saying HOW each join was made:
 *
 *   lives   every ComfyUI process life, from a `Started` line to the line
 *           that ended it (`Stopped`, or `Main process exited`), with what
 *           systemd said about it (its result, its CPU time, the cgroup's
 *           memory and swap peaks). A life is labelled by the description its
 *           START line carries (studio, d0, d1): a Stopping line carries the
 *           description systemd holds when it stops, which a memory-mode
 *           switch has already rewritten for the NEXT life.
 *   deaths  every kernel OOM kill: one `Out of memory: Killed process` line,
 *           with the `oom-kill:` summary for the same pid, the `invoked
 *           oom-killer` line the kernel printed before that summary (the
 *           kernel prints invoked, its memory report, the summary and the
 *           kill in that order, one victim per invocation, so the pairing is
 *           by ORDER), and the reaper's line for the same pid.
 *
 * A death whose victim's cgroup is the ComfyUI unit is joined to the life its
 * moment falls inside: BY TIME (no systemd line names the process's pid), and
 * the gap to that life's exit line is given so the join can be judged. Where
 * systemd's result and the kernel disagree (the kernel killed a ComfyUI task
 * and systemd recorded 'signal'), both are kept as written.
 *
 * Nothing here is causal. A kill is where the record says the kernel acted;
 * what was running then, and what the guardian had decided, are added by the
 * server from other records, each labelled with how it was matched.
 */

export interface MachineJournalLine {
  readonly at: string;
  /** The stamp as the journal wrote it, local time with its UTC offset and microseconds. */
  readonly stamp: string;
  readonly identifier: string;
  readonly kind: string;
  readonly pid: number | null;
  readonly unit: string | null;
  readonly message: string;
}

export interface MachineStampTime {
  /** Microseconds since the epoch (UTC). */
  readonly us: number;
  /** The stamp's own offset from UTC, in minutes (-240 for EDT). */
  readonly offsetMinutes: number;
}

/** A `journalctl -o short-iso-precise` stamp, to microseconds and its offset; null for any other shape. */
export function machineStampTime(stamp: string): MachineStampTime | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2})$/.exec(stamp);
  if (!match) return null;
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  let offsetMinutes = 0;
  if (zone !== "Z") {
    const digits = zone.replace(":", "");
    offsetMinutes = (digits[0] === "-" ? -1 : 1) * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5)));
  }
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) - offsetMinutes * 60_000;
  if (!Number.isFinite(ms)) return null;
  return { us: ms * 1000 + Number((fraction ?? "").padEnd(6, "0")), offsetMinutes };
}

export type ComfyLifeEnd =
  /** systemd stopped it: a Stopping/Stopped pair. */
  | "stopped"
  /** The main process exited on a signal (systemd's result names which). */
  | "killed"
  /** The main process exited by itself. */
  | "exited"
  /** No line in the record ends it. */
  | "open";

export interface ComfyLife {
  readonly index: number;
  /** Null when the record holds this life's end but not its start. */
  readonly startedAt: string | null;
  readonly startStamp: string | null;
  readonly startUs: number | null;
  /** The description on its Started line, and its last parenthesised word (studio, d0, d1). */
  readonly description: string | null;
  readonly label: string | null;
  readonly stoppingAt: string | null;
  /** The description on its Stopping line (what systemd held when it stopped it). */
  readonly stoppingDescription: string | null;
  readonly endedAt: string | null;
  readonly endStamp: string | null;
  readonly endUs: number | null;
  readonly end: ComfyLifeEnd;
  readonly exit: { readonly code: string | null; readonly status: string | null } | null;
  /** systemd's result ('oom-kill', 'signal'), null when it printed none (a clean stop). */
  readonly result: string | null;
  readonly consumed: UnitConsumed | null;
  /** The restart systemd scheduled after this life, with its counter. */
  readonly restartCounter: number | null;
  /** The kernel death this life ended in (1-based), matched by time; null when none falls inside it. */
  readonly death: number | null;
}

export interface MachineDeath {
  /** 1-based, in time order. */
  readonly index: number;
  /** The kill: the `Out of memory: Killed process` line's moment (the summary's, when that line is missing). */
  readonly at: string;
  readonly stamp: string;
  readonly us: number;
  readonly victim: OomVictim | null;
  readonly summary: OomKillSummary | null;
  readonly invocation: OomInvocation | null;
  /** How the invocation was paired: the last `invoked oom-killer` line before this summary, not yet paired. */
  readonly invocationAt: string | null;
  readonly reap: OomReap | null;
  readonly reapAt: string | null;
  /** The victim's cgroup unit (from the summary's task_memcg). */
  readonly unit: string | null;
  /** True when that unit is the ComfyUI unit this record follows. */
  readonly comfy: boolean;
  /** The ComfyUI life (index) the kill falls inside, matched by time; null when none does or the victim is not ComfyUI's. */
  readonly life: number | null;
  /** Seconds from the kill to that life's end line (systemd's exit). */
  readonly exitAfterSeconds: number | null;
  /** The kept lines around the kill ([-120 s, +120 s]), in time order. */
  readonly lines: readonly MachineJournalLine[];
}

export interface MachineRecordDerivation {
  readonly lives: readonly ComfyLife[];
  readonly deaths: readonly MachineDeath[];
  readonly firstAt: string | null;
  readonly lastAt: string | null;
  /** The offset the journal's stamps carry (minutes), when they all carry one; null when they differ. */
  readonly offsetMinutes: number | null;
  /** Lines whose stamp could not be read (never used for a join). */
  readonly unreadStamps: number;
}

export const DEATH_LINE_WINDOW_US = 120 * 1_000_000;

interface LifeDraft {
  startedAt: string | null;
  startStamp: string | null;
  startUs: number | null;
  description: string | null;
  label: string | null;
  stoppingAt: string | null;
  stoppingDescription: string | null;
  endedAt: string | null;
  endStamp: string | null;
  endUs: number | null;
  end: ComfyLifeEnd;
  exit: { code: string | null; status: string | null } | null;
  result: string | null;
  consumed: UnitConsumed | null;
  restartCounter: number | null;
  closed: boolean;
}

function emptyLife(): LifeDraft {
  return { startedAt: null, startStamp: null, startUs: null, description: null, label: null, stoppingAt: null, stoppingDescription: null, endedAt: null, endStamp: null, endUs: null, end: "open", exit: null, result: null, consumed: null, restartCounter: null, closed: false };
}

interface DeathDraft {
  summary: OomKillSummary | null;
  summaryLine: { line: MachineJournalLine; us: number } | null;
  invocation: OomInvocation | null;
  invocationAt: string | null;
  victim: OomVictim | null;
  victimLine: { line: MachineJournalLine; us: number } | null;
  reap: OomReap | null;
  reapAt: string | null;
  pid: number | null;
}

/**
 * Lives and deaths from the kept lines, in the reader's order (the stamp's
 * microseconds first). `unit` is the ComfyUI unit the import kept
 * (lib/system/services.ts COMFY_UNIT).
 */
export function deriveMachineRecord(lines: readonly MachineJournalLine[], options: { readonly unit: string }): MachineRecordDerivation {
  const timed = lines
    .map((line, order) => ({ line, order, time: machineStampTime(line.stamp) }))
    .filter((entry): entry is { line: MachineJournalLine; order: number; time: MachineStampTime } => entry.time !== null)
    .sort((a, b) => a.time.us - b.time.us || a.order - b.order);
  const unreadStamps = lines.length - timed.length;

  /* ---------------------------------------------------------------- lives */
  const lives: LifeDraft[] = [];
  let current: LifeDraft | null = null;
  const openLife = (): LifeDraft => {
    if (current && !current.closed) return current;
    current = emptyLife();
    lives.push(current);
    return current;
  };
  const closeLife = () => {
    if (current) current.closed = true;
  };
  const endAt = (life: LifeDraft, line: MachineJournalLine, us: number) => {
    if (life.endUs !== null) return;
    life.endedAt = line.at;
    life.endStamp = line.stamp;
    life.endUs = us;
  };

  for (const { line, time } of timed) {
    if (line.identifier !== "systemd") continue;
    const message = line.message;
    switch (line.kind) {
      case "comfy-started": {
        if (current && !current.closed) closeLife();
        const parsed = parseUnitDescription(message, options.unit);
        current = { ...emptyLife(), startedAt: line.at, startStamp: line.stamp, startUs: time.us, description: parsed?.description ?? null, label: parsed?.label ?? null };
        lives.push(current);
        break;
      }
      case "comfy-stopping": {
        const life = openLife();
        life.stoppingAt ??= line.at;
        life.stoppingDescription ??= parseUnitDescription(message, options.unit)?.description ?? null;
        break;
      }
      case "comfy-stopped": {
        const life = openLife();
        if (life.end === "open") life.end = "stopped";
        endAt(life, line, time.us);
        break;
      }
      case "comfy-exited": {
        const life = openLife();
        const exit = parseUnitExit(message, options.unit);
        life.exit = exit;
        if (life.end === "open") life.end = exit?.code === "killed" || exit?.code === "dumped" ? "killed" : "exited";
        endAt(life, line, time.us);
        break;
      }
      case "comfy-failed": {
        openLife().result = parseUnitResult(message, options.unit);
        break;
      }
      case "comfy-consumed": {
        const life = openLife();
        life.consumed = parseUnitConsumed(message, options.unit);
        /* A Consumed line is the last systemd prints for a life that ended; one without an end line still closes it. */
        closeLife();
        break;
      }
      case "comfy-restart-scheduled": {
        const counter = parseRestartCounter(message, options.unit);
        /* It follows the life it restarts after; with no closed life before it, it belongs to none. */
        const previous = current && (current as LifeDraft).closed ? current as LifeDraft : null;
        if (previous) previous.restartCounter = counter;
        break;
      }
      default:
        break;
    }
  }

  /* --------------------------------------------------------------- deaths */
  const drafts: DeathDraft[] = [];
  let pendingInvocation: { invocation: OomInvocation; at: string } | null = null;
  const draftFor = (pid: number | null): DeathDraft | null => {
    for (let index = drafts.length - 1; index >= 0; index -= 1) {
      const draft = drafts[index];
      if (pid !== null && draft.pid === pid) return draft;
    }
    return null;
  };
  for (const { line, time } of timed) {
    if (line.identifier !== "kernel") continue;
    switch (line.kind) {
      case "oom-invoked": {
        const invocation = parseOomInvocation(line.message);
        if (invocation) pendingInvocation = { invocation, at: line.at };
        break;
      }
      case "oom-kill": {
        const summary = parseOomKillSummary(line.message);
        drafts.push({
          summary,
          summaryLine: { line, us: time.us },
          invocation: pendingInvocation?.invocation ?? null,
          invocationAt: pendingInvocation?.at ?? null,
          victim: null,
          victimLine: null,
          reap: null,
          reapAt: null,
          pid: summary?.pid ?? line.pid,
        });
        pendingInvocation = null;
        break;
      }
      case "oom-killed": {
        const victim = parseOomVictim(line.message);
        const pid = victim?.pid ?? line.pid;
        const existing = draftFor(pid);
        if (existing && existing.victim === null) {
          existing.victim = victim;
          existing.victimLine = { line, us: time.us };
        } else {
          /* The kill without its summary in the record: a death all the same, with no invocation paired to it. */
          drafts.push({ summary: null, summaryLine: null, invocation: null, invocationAt: null, victim, victimLine: { line, us: time.us }, reap: null, reapAt: null, pid });
        }
        break;
      }
      case "oom-reaper": {
        const reap = parseOomReap(line.message);
        const draft = draftFor(reap?.pid ?? line.pid);
        if (draft && draft.reap === null) {
          draft.reap = reap;
          draft.reapAt = line.at;
        }
        break;
      }
      default:
        break;
    }
  }

  const finishedLives: ComfyLife[] = lives.map((life, index) => ({
    index,
    startedAt: life.startedAt,
    startStamp: life.startStamp,
    startUs: life.startUs,
    description: life.description,
    label: life.label,
    stoppingAt: life.stoppingAt,
    stoppingDescription: life.stoppingDescription,
    endedAt: life.endedAt,
    endStamp: life.endStamp,
    endUs: life.endUs,
    end: life.end,
    exit: life.exit,
    result: life.result,
    consumed: life.consumed,
    restartCounter: life.restartCounter,
    death: null,
  }));

  const deaths: MachineDeath[] = drafts.map((draft, index) => {
    const anchor = draft.victimLine ?? draft.summaryLine!;
    const unit = draft.summary?.unit ?? null;
    const comfy = unit === options.unit;
    let life: number | null = null;
    let exitAfterSeconds: number | null = null;
    if (comfy) {
      const found = finishedLives.find((entry) => (entry.startUs === null || entry.startUs <= anchor.us) && (entry.endUs === null || anchor.us <= entry.endUs));
      if (found) {
        life = found.index;
        exitAfterSeconds = found.endUs === null ? null : Math.round((found.endUs - anchor.us) / 1000) / 1000;
      }
    }
    return {
      index: index + 1,
      at: anchor.line.at,
      stamp: anchor.line.stamp,
      us: anchor.us,
      victim: draft.victim,
      summary: draft.summary,
      invocation: draft.invocation,
      invocationAt: draft.invocationAt,
      reap: draft.reap,
      reapAt: draft.reapAt,
      unit,
      comfy,
      life,
      exitAfterSeconds,
      lines: timed.filter((entry) => Math.abs(entry.time.us - anchor.us) <= DEATH_LINE_WINDOW_US).map((entry) => entry.line),
    };
  });
  const livesWithDeaths = finishedLives.map((life) => {
    const death = deaths.find((entry) => entry.life === life.index);
    return death ? { ...life, death: death.index } : life;
  });

  const offsets = new Set(timed.map((entry) => entry.time.offsetMinutes));
  return {
    lives: livesWithDeaths,
    deaths,
    firstAt: timed[0]?.line.at ?? null,
    lastAt: timed.at(-1)?.line.at ?? null,
    offsetMinutes: offsets.size === 1 ? [...offsets][0] : null,
    unreadStamps,
  };
}

/* ------------------------------------------------------------------ joins */

export interface TimeSpan {
  readonly startMs: number;
  /** Null: still open (no end in its record). */
  readonly endMs: number | null;
}

/** Does a span cover an instant? An open span covers everything after its start. */
export function spanCovers(span: TimeSpan, atMs: number): boolean {
  return span.startMs <= atMs && (span.endMs === null || atMs <= span.endMs);
}

/** The life a policy switch stopped: its Stopping line within `withinMs` after the switch was issued. */
export function switchForLife<T extends { readonly issuedAt: string }>(life: ComfyLife, switches: readonly T[], withinMs = 15_000): { readonly entry: T; readonly leadSeconds: number } | null {
  if (!life.stoppingAt) return null;
  const stopping = Date.parse(life.stoppingAt);
  let best: { entry: T; leadSeconds: number } | null = null;
  for (const entry of switches) {
    const issued = Date.parse(entry.issuedAt);
    const lead = stopping - issued;
    if (!Number.isFinite(lead) || lead < 0 || lead > withinMs) continue;
    if (!best || lead / 1000 < best.leadSeconds) best = { entry, leadSeconds: Math.round(lead) / 1000 };
  }
  return best;
}

/** Local wall time as the journal's own offset gives it ("2026-09-26 14:15:22"), from a UTC instant. */
export function localStampText(atMs: number, offsetMinutes: number): string {
  return new Date(atMs + offsetMinutes * 60_000).toISOString().slice(0, 19).replace("T", " ");
}

/** "UTC−04:00" for -240. */
export function offsetText(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "−" : "+";
  const minutes = Math.abs(offsetMinutes);
  return `UTC${sign}${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
