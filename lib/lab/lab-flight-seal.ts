/**
 * THE FLIGHT SEAL: WHAT COMFYUI ITSELF SAID ABOUT ONE PROMPT (pure).
 * Visualize v2, "before anything" 3; the v1 plan's C2.
 *
 * THIS MODULE IS PART OF THE GPU WORKER (see lib/lab/lab-flight-events.ts):
 * the seal runs when a prompt settles, before the worker may go idle or
 * switch ComfyUI's memory mode. Keep it to what a seal needs to WRITE.
 *
 * Two sources vanish when ComfyUI restarts, which the idle return to studio
 * and every memory-policy switch do:
 *
 *   /history/<id>  ComfyUI's status for the prompt: `status_str`, and its
 *                  `messages`, each `[type, {timestamp, ...}]` with ComfyUI's
 *                  OWN epoch-ms clock. Kept whole except that an error's
 *                  message and traceback are clipped (they can be long) and
 *                  a node list is kept as ids.
 *   /internal/logs/raw  the log ring (300 entries, about 90 minutes of an
 *                  LTX night): `{t, m}` with `t` ComfyUI's NAIVE LOCAL time
 *                  (`datetime.now().isoformat()`) and `m` the text as it was
 *                  written to stdout or stderr, ANSI colour codes included.
 *                  The seal keeps ONLY lines of the named kinds (model loads
 *                  and unloads, the loaded/offloaded MB, the sampler's
 *                  completed progress bar, "Prompt executed in", an
 *                  interruption): the log ring is ComfyUI's whole stdout and
 *                  a custom node could print anything into it, so every other
 *                  line is dropped unread.
 *
 * A log line has no prompt id. ComfyUI runs one prompt at a time and logs
 * "Prompt executed in" after writing the prompt's history, so a prompt's lines
 * are those from its own execution_start up to the first "Prompt executed in"
 * at or after its end, and never before the previous prompt's "Prompt executed
 * in". Each kept line holds `t` as ComfyUI wrote it and the UTC it was read
 * as with the offset used, so a reader can undo the conversion.
 */

export const LAB_FLIGHT_SEAL_KINDS = Object.freeze([
  "load-requested",
  "loaded",
  "unloaded",
  "models-unloaded",
  "progress-complete",
  "prompt-executed",
  "interrupted",
] as const);

export type LabFlightSealLogKind = (typeof LAB_FLIGHT_SEAL_KINDS)[number];

const LOG_KINDS: readonly (readonly [RegExp, LabFlightSealLogKind])[] = Object.freeze([
  [/^Requested to load [A-Za-z0-9_.]+$/, "load-requested"],
  [/^loaded (?:completely|partially); /, "loaded"],
  [/^Unloaded partially: /, "unloaded"],
  [/^\d+ models unloaded\.$/, "models-unloaded"],
  /* tqdm's final bar for a sampler: "100%|████| 8/8 [00:34<00:00,  4.30s/it]". Digits, bars and units only. */
  [/^100%\|[^|]*\| (\d+)\/\1 \[[0-9:<>,. ]+(?:s\/it|it\/s)\]$/, "progress-complete"],
  [/^Prompt executed in /, "prompt-executed"],
  [/^Processing interrupted$/, "interrupted"],
]);

export interface ComfyLogEntry {
  readonly t: string;
  readonly m: string;
}

export interface LabFlightSealLogLine {
  /** ComfyUI's own naive local time, as it wrote it. */
  readonly t: string;
  /** That time read as the host's local time, in epoch ms (UTC). */
  readonly tMs: number;
  readonly kind: LabFlightSealLogKind;
  readonly line: string;
}

export interface LabFlightSealHistoryMessage {
  readonly type: string;
  /** ComfyUI's own clock (epoch ms), where the message carries one. */
  readonly timestamp: number | null;
  readonly nodeId?: string | null;
  readonly nodeType?: string | null;
  readonly nodes?: readonly string[];
  readonly exceptionType?: string | null;
  readonly exceptionMessage?: string | null;
}

export interface LabFlightSealHistory {
  readonly statusStr: string | null;
  readonly completed: boolean | null;
  readonly messages: readonly LabFlightSealHistoryMessage[];
  /** ComfyUI's execution_start and terminal timestamps (its own clock). */
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly terminal: "success" | "error" | "interrupted" | null;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function id(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function clip(value: unknown, max: number): string | null {
  return typeof value === "string" ? value.slice(0, max) : null;
}

/** ComfyUI's history entry for one prompt, as the seal keeps it; null when the reply holds no entry for it. */
export function sealHistoryFrom(reply: unknown, promptId: string): LabFlightSealHistory | null {
  const entry = object(object(reply)?.[promptId]);
  if (!entry) return null;
  const status = object(entry.status);
  const raw = Array.isArray(status?.messages) ? status!.messages as unknown[] : [];
  const messages: LabFlightSealHistoryMessage[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || typeof item[0] !== "string") continue;
    const data = object(item[1]) ?? {};
    const message: Record<string, unknown> = { type: item[0], timestamp: finite(data.timestamp) };
    if (Array.isArray(data.nodes)) message.nodes = data.nodes.map(id).filter((node): node is string => node !== null);
    if (item[0] === "execution_error" || item[0] === "execution_interrupted") {
      message.nodeId = id(data.node_id);
      message.nodeType = clip(data.node_type, 200);
      if (item[0] === "execution_error") {
        message.exceptionType = clip(data.exception_type, 200);
        message.exceptionMessage = clip(data.exception_message, 2_000);
      }
    }
    messages.push(message as unknown as LabFlightSealHistoryMessage);
  }
  const at = (type: string) => messages.find((message) => message.type === type)?.timestamp ?? null;
  const terminal = messages.some((message) => message.type === "execution_success")
    ? "success" as const
    : messages.some((message) => message.type === "execution_error")
      ? "error" as const
      : messages.some((message) => message.type === "execution_interrupted") ? "interrupted" as const : null;
  const endMs = terminal === "success" ? at("execution_success") : terminal === "error" ? at("execution_error") : terminal === "interrupted" ? at("execution_interrupted") : null;
  return {
    statusStr: typeof status?.status_str === "string" ? status.status_str : null,
    completed: typeof status?.completed === "boolean" ? status.completed : null,
    messages,
    startMs: at("execution_start"),
    endMs,
    terminal,
  };
}

/* ANSI colour codes and the ColoredFormatter's level tag (app/logger.py). */
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const LEVEL = /^\[(?:DEBUG|DETAIL|INFO|WARNING|ERROR|CRITICAL)\]\s*/;

/** A log ring entry's text as a line: colours, the level tag and the carriage returns tqdm writes, removed. */
export function cleanComfyLogText(m: string): string {
  const withoutColour = m.replace(ANSI, "");
  const lastLine = withoutColour.split("\r").filter((part) => part.trim().length > 0).at(-1) ?? "";
  return lastLine.trim().replace(LEVEL, "").trim();
}

export function comfyLogKind(line: string): LabFlightSealLogKind | null {
  for (const [pattern, kind] of LOG_KINDS) if (pattern.test(line)) return kind;
  return null;
}

/**
 * ComfyUI's naive local `t` as epoch ms, read in the host's own zone (the
 * cockpit's, which is ComfyUI's when ComfyUI is on the same host). JavaScript
 * reads an ISO date-time with no offset as local time; the fraction is cut to
 * milliseconds first because Python writes microseconds.
 */
export function comfyLogTimeMs(t: string): number | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?$/.exec(t);
  if (!match) return null;
  const ms = Date.parse(`${match[1]}.${(match[2] ?? "0").slice(0, 3).padEnd(3, "0")}`);
  return Number.isFinite(ms) ? ms : null;
}

export interface SealLogSelection {
  readonly lines: readonly LabFlightSealLogLine[];
  /** True when this prompt's "Prompt executed in" line was in the ring. */
  readonly executedLine: boolean;
  /** The ring had rotated past this prompt's start (its oldest entry is later than the start). */
  readonly ringStartsAfterPrompt: boolean;
  /** Entries in the window that were not a kept kind (dropped unread; the count only). */
  readonly dropped: number;
}

/**
 * The kept lines of one prompt from the log ring. `startMs` and `endMs` are
 * ComfyUI's own history timestamps; a ring entry's time is read as local.
 */
export function selectSealLogLines(entries: readonly ComfyLogEntry[], startMs: number, endMs: number): SealLogSelection {
  const read = entries.map((entry) => {
    const line = typeof entry.m === "string" ? cleanComfyLogText(entry.m) : "";
    return { t: typeof entry.t === "string" ? entry.t : "", tMs: typeof entry.t === "string" ? comfyLogTimeMs(entry.t) : null, line, kind: comfyLogKind(line) };
  });
  const firstTime = read.find((entry) => entry.tMs !== null)?.tMs ?? null;
  const endIndex = read.findIndex((entry) => entry.kind === "prompt-executed" && entry.tMs !== null && entry.tMs >= endMs - 2_000);
  const lastIndex = endIndex >= 0 ? endIndex : read.length - 1;
  const lines: LabFlightSealLogLine[] = [];
  let dropped = 0;
  for (let index = lastIndex; index >= 0; index -= 1) {
    const entry = read[index];
    if (entry.tMs === null) continue;
    if (index !== endIndex && entry.kind === "prompt-executed") break;
    if (entry.tMs < startMs - 1_000) break;
    if (endIndex < 0 && entry.tMs > endMs + 2_000) continue;
    if (entry.kind === null) {
      if (entry.line.length > 0) dropped += 1;
      continue;
    }
    lines.push({ t: entry.t, tMs: entry.tMs, kind: entry.kind, line: entry.line.slice(0, 400) });
  }
  lines.reverse();
  return {
    lines,
    executedLine: endIndex >= 0,
    ringStartsAfterPrompt: firstTime !== null && firstTime > startMs,
    dropped,
  };
}

/** The UTC offset the cockpit reads naive local times with, at an instant, in minutes (local = UTC + offset). */
export function hostOffsetMinutes(atMs: number): number {
  return -new Date(atMs).getTimezoneOffset();
}
