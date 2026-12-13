import "server-only";

import { getComfyLogRing, getRawHistory } from "@/lib/comfy/client";
import { COMFY_URL } from "@/lib/comfy/config";
import {
  halveTorchBuckets,
  takeTorchAllocatorSeries,
  TORCH_SERIES_MAX_BUCKETS,
  type TorchAllocatorBucket,
  type TorchAllocatorSeries,
} from "@/lib/comfy/torch-allocator-watch";
import { cockpitDb } from "@/lib/server/sqlite";
import {
  hostOffsetMinutes,
  sealHistoryFrom,
  selectSealLogLines,
  type ComfyLogEntry,
  type LabFlightSealHistory,
} from "@/lib/lab/lab-flight-seal";

/**
 * SEAL A PROMPT AT SETTLE (Visualize v2, "before anything" 3; plan C2).
 *
 * For EVERY ComfyUI prompt the cockpit submits (a Lab Run, a shot clip, a
 * still, a library view), once it has ended: ComfyUI's /history status
 * messages with its own timestamps, the log ring's model-load and "Prompt
 * executed in" lines (lib/lab/lab-flight-seal.ts decides which), and the torch
 * allocator series the status polls sampled (lib/comfy/torch-allocator-watch.ts),
 * into `lab_run_flight_seals`, one row per prompt.
 *
 * Two triggers, one writer:
 *   - the flight recorder hears the prompt end (its `executing` with no node,
 *     or its error or interruption) and seals at once, while the ring still
 *     holds the lines (lib/lab/lab-flight-recorder-server.ts);
 *   - the GPU worker, after every job it ran and before it may go idle, seals
 *     that job's prompt and waits for every seal in flight
 *     (`settleFlightSeals`, lib/projects/render-job-server.ts), because the
 *     idle return to studio and every memory-policy switch restart ComfyUI,
 *     and a restart empties both /history and the ring. That is the ordering
 *     guarantee; the socket trigger is only the fastest.
 *
 * Best-effort in the strict sense: a seal never throws into a render or the
 * worker loop, it is bounded in time, and a failure goes to the dead-letter
 * sink. One seal runs per prompt at a time; a row that is `sealed` is never
 * replaced, and a `partial` or `unavailable` one is replaced by a fuller
 * later read.
 *
 * THE TORCH SERIES IS MERGED ACROSS AN UPGRADE, never replaced. Taking a
 * prompt's series clears it, and every status poll samples again: the job's
 * own final poll (`getRenderStatus` samples first, lib/comfy/client.ts) lands
 * AFTER the socket's seal took the series, so the worker's later seal takes a
 * one-sample tail. Written over the first, that tail replaced the whole
 * execution's series (review, 2026-09-27). So each read's series is added to
 * the row's in time order, clipped to the fuller read's window, with the
 * buckets earlier reads left outside theirs still counted.
 */

export type LabFlightSealOutcome = "sealed" | "partial" | "unavailable";

export interface LabFlightSealResult {
  readonly promptId: string;
  readonly outcome: LabFlightSealOutcome | "already-sealed" | "skipped";
  readonly notes: readonly string[];
}

export interface LabFlightSealDependencies {
  readHistory(promptId: string): Promise<unknown>;
  readLogRing(): Promise<readonly ComfyLogEntry[] | null>;
  takeTorchSeries(promptId: string): TorchAllocatorSeries | null;
  wait(ms: number): Promise<void>;
  now(): number;
}

const DEFAULT_DEPENDENCIES: LabFlightSealDependencies = {
  readHistory: (promptId) => getRawHistory(promptId, 8_000),
  readLogRing: () => getComfyLogRing(5_000),
  takeTorchSeries: takeTorchAllocatorSeries,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

/** History is written just after the socket says the prompt succeeded; the executed line just after that. */
const HISTORY_ATTEMPTS = 4;
const RETRY_MS = 250;
const PROMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DeadLetter = (site: string, error: unknown) => void;

interface SealState {
  inFlight: Map<string, Promise<LabFlightSealResult>>;
  deadLetter: DeadLetter | null;
  sealed: number;
  failures: number;
}

const STATE_KEY = "__zerobandwidthLabFlightSeal";

function sealState(): SealState {
  const global = globalThis as typeof globalThis & { [STATE_KEY]?: SealState };
  return global[STATE_KEY] ??= { inFlight: new Map(), deadLetter: null, sealed: 0, failures: 0 };
}

export function setLabFlightSealDeadLetter(deadLetter: DeadLetter | null): void {
  sealState().deadLetter = deadLetter;
}

function fail(site: string, error: unknown): void {
  const state = sealState();
  state.failures += 1;
  try { state.deadLetter?.(site, error); } catch { /* the dead letter cannot break a render either */ }
}

function existingOutcome(promptId: string): LabFlightSealOutcome | null {
  const row = cockpitDb().prepare("SELECT outcome FROM lab_run_flight_seals WHERE prompt_id = ?").get(promptId) as { outcome?: string } | undefined;
  return (row?.outcome as LabFlightSealOutcome | undefined) ?? null;
}

/** A series as the row keeps it: clipped to a window, with the buckets left outside counted. */
type SealedTorchSeries = TorchAllocatorSeries & { readonly window: string; readonly bucketsOutsideWindow: number };
/** A series about to be clipped, carrying how many buckets earlier reads already left outside. */
type TorchSeriesToClip = TorchAllocatorSeries & { readonly outsideBefore: number };

function storedTorchSeries(promptId: string): SealedTorchSeries | null {
  const row = cockpitDb().prepare("SELECT torch_json FROM lab_run_flight_seals WHERE prompt_id = ?").get(promptId) as { torch_json?: string | null } | undefined;
  if (!row?.torch_json) return null;
  try {
    const parsed = JSON.parse(row.torch_json) as SealedTorchSeries;
    return Array.isArray(parsed?.buckets) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The row's series and this read's, as one: every bucket in time order (a
 * take clears the watch, so no sample is in both), halved again only if the
 * two together outgrow the bound, the samples and the halvings added up.
 */
export function mergeTorchSeries(stored: SealedTorchSeries | null, taken: TorchAllocatorSeries | null): TorchSeriesToClip | null {
  if (!stored && !taken) return null;
  if (!stored) return { ...taken!, outsideBefore: 0 };
  const buckets: TorchAllocatorBucket[] = [...stored.buckets, ...(taken?.buckets ?? [])].sort((left, right) => left.t0Ms - right.t0Ms);
  let merged = buckets;
  let halvings = stored.halvings + (taken?.halvings ?? 0);
  while (merged.length > TORCH_SERIES_MAX_BUCKETS) {
    merged = halveTorchBuckets(merged);
    halvings += 1;
  }
  return {
    scope: taken?.scope ?? stored.scope,
    clock: "cockpit",
    device: stored.device ?? taken?.device ?? null,
    samples: stored.samples + (taken?.samples ?? 0),
    halvings,
    buckets: merged,
    outsideBefore: typeof stored.bucketsOutsideWindow === "number" ? stored.bucketsOutsideWindow : 0,
  };
}

/** Keep the series' buckets that overlap the prompt's execution; count the rest (a queued prompt's poller samples someone else's). */
function clipSeries(series: TorchSeriesToClip | null, history: LabFlightSealHistory | null): SealedTorchSeries | null {
  if (!series) return null;
  const { outsideBefore, ...kept } = series;
  if (history?.startMs == null || history.endMs == null) {
    return { ...kept, window: "none: ComfyUI's history gave no start and end, so every bucket is kept, including any sampled while this prompt waited behind another", bucketsOutsideWindow: outsideBefore };
  }
  const from = history.startMs - 2_000;
  const to = history.endMs + 2_000;
  const inside = kept.buckets.filter((bucket) => bucket.t1Ms >= from && bucket.t0Ms <= to);
  return {
    ...kept,
    buckets: inside,
    window: "ComfyUI's execution_start to its end, 2 s either side (the cockpit's clock against ComfyUI's; one host on the Spark)",
    bucketsOutsideWindow: outsideBefore + kept.buckets.length - inside.length,
  };
}

async function readSeal(promptId: string, trigger: string, deps: LabFlightSealDependencies): Promise<LabFlightSealResult> {
  const notes: string[] = [];
  let history: LabFlightSealHistory | null = null;
  for (let attempt = 0; attempt < HISTORY_ATTEMPTS; attempt += 1) {
    history = sealHistoryFrom(await deps.readHistory(promptId), promptId);
    if (history?.terminal) break;
    if (attempt < HISTORY_ATTEMPTS - 1) await deps.wait(RETRY_MS);
  }
  if (!history) notes.push("ComfyUI's /history holds no entry for this prompt (still queued or running, or ComfyUI restarted since)");
  else if (!history.terminal) notes.push("ComfyUI's history for this prompt has no success, error or interruption message");

  let ring: readonly ComfyLogEntry[] | null = null;
  let selection: ReturnType<typeof selectSealLogLines> | null = null;
  if (history?.startMs != null && history.endMs != null) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      ring = await deps.readLogRing();
      selection = ring ? selectSealLogLines(ring, history.startMs, history.endMs) : null;
      if (!ring || selection?.executedLine) break;
      await deps.wait(RETRY_MS);
    }
    if (!ring) notes.push("ComfyUI's log ring did not answer");
    else if (!selection?.executedLine) notes.push("no \"Prompt executed in\" line for this prompt in the log ring (it rotated past, or ComfyUI never wrote one)");
    if (selection?.ringStartsAfterPrompt) notes.push("the log ring's oldest entry is later than this prompt's start: its earliest lines were already gone");
  } else {
    notes.push("no execution window, so no log line could be attributed to this prompt");
  }

  const torch = clipSeries(mergeTorchSeries(storedTorchSeries(promptId), deps.takeTorchSeries(promptId)), history);
  if (!torch) notes.push("no torch allocator sample was taken for this prompt (no status poll reached /system_stats while it was watched)");

  const outcome: LabFlightSealOutcome = !history
    ? "unavailable"
    : history.terminal && selection?.executedLine ? "sealed" : "partial";
  const at = deps.now();
  const offset = hostOffsetMinutes(at);
  const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i.test(COMFY_URL);
  cockpitDb().prepare(
    `INSERT INTO lab_run_flight_seals (
       prompt_id, sealed_at, trigger, outcome, history_status, history_json, log_json, log_offset_minutes, log_basis, torch_json, notes_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(prompt_id) DO UPDATE SET
       sealed_at = excluded.sealed_at,
       trigger = excluded.trigger,
       outcome = excluded.outcome,
       history_status = excluded.history_status,
       history_json = excluded.history_json,
       log_json = excluded.log_json,
       log_offset_minutes = excluded.log_offset_minutes,
       log_basis = excluded.log_basis,
       torch_json = COALESCE(excluded.torch_json, lab_run_flight_seals.torch_json),
       notes_json = excluded.notes_json
     WHERE lab_run_flight_seals.outcome <> 'sealed'`,
  ).run(
    promptId,
    new Date(at).toISOString(),
    trigger,
    outcome,
    history?.statusStr ?? null,
    JSON.stringify(history?.messages ?? []),
    JSON.stringify(selection?.lines ?? []),
    selection ? offset : null,
    selection
      ? `ComfyUI's naive local time read in the cockpit's zone (UTC${offset >= 0 ? "+" : "-"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")} at seal)${local ? "; ComfyUI is on this host" : `; ComfyUI answers at another host (${new URL(COMFY_URL).host}), whose zone may differ`}. ${selection.dropped} other line(s) in the window were dropped unread.`
      : null,
    torch ? JSON.stringify(torch) : null,
    JSON.stringify(notes),
  );
  sealState().sealed += 1;
  return { promptId, outcome, notes };
}

/**
 * Seal one prompt; never throws. Returns at once for a prompt already sealed
 * whole, and joins a seal of the same prompt already in flight.
 */
export function sealFlightPrompt(
  promptId: string,
  trigger: string,
  overrides: Partial<LabFlightSealDependencies> = {},
): Promise<LabFlightSealResult> {
  const state = sealState();
  const running = state.inFlight.get(promptId);
  if (running) return running;
  const work = (async (): Promise<LabFlightSealResult> => {
    try {
      if (!PROMPT_ID.test(promptId)) return { promptId, outcome: "skipped", notes: ["not a ComfyUI prompt id the cockpit submits"] };
      if (existingOutcome(promptId) === "sealed") return { promptId, outcome: "already-sealed", notes: [] };
      return await readSeal(promptId, trigger, { ...DEFAULT_DEPENDENCIES, ...overrides });
    } catch (error) {
      fail("lab-flight.seal", error);
      return { promptId, outcome: "skipped", notes: [error instanceof Error ? error.message : String(error)] };
    }
  })();
  state.inFlight.set(promptId, work);
  void work.finally(() => { if (state.inFlight.get(promptId) === work) state.inFlight.delete(promptId); });
  return work;
}

/** Every seal in flight, awaited, for at most `timeoutMs`. Never throws. */
export async function flushFlightSeals(timeoutMs = 20_000): Promise<void> {
  const pending = [...sealState().inFlight.values()];
  if (pending.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  await Promise.race([
    Promise.allSettled(pending),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  if (timer) clearTimeout(timer);
}

/**
 * THE WORKER'S SEAL (called from the GPU worker loop): seal the prompts a job
 * ran, then wait for every seal in flight, before the loop claims again or
 * goes idle. Bounded and never throws, so it can only delay the loop by
 * `timeoutMs`, never break it. The prompt ids may be given as a function,
 * read inside the guard: the worker looks its job up again (a ledger read
 * that can throw on a corrupt row), and a throw there must not escape into
 * the loop either.
 */
export async function settleFlightSeals(
  promptIds: readonly (string | null | undefined)[] | (() => readonly (string | null | undefined)[]),
  options: { readonly deadLetter?: DeadLetter; readonly timeoutMs?: number; readonly overrides?: Partial<LabFlightSealDependencies> } = {},
): Promise<void> {
  if (options.deadLetter) setLabFlightSealDeadLetter(options.deadLetter);
  try {
    const ids = typeof promptIds === "function" ? promptIds() : promptIds;
    for (const promptId of ids) if (promptId) void sealFlightPrompt(promptId, "worker-settle", options.overrides);
    await flushFlightSeals(options.timeoutMs ?? 20_000);
  } catch (error) {
    fail("lab-flight.settle", error);
  }
}
