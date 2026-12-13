import "server-only";

import { createHash } from "node:crypto";
import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { trainersDir } from "@/lib/training/trainer-backends";
import type { TrainingProgressView, TrainingStopMode } from "@/lib/training/training-contract";

/**
 * A TRAINING RUN'S FOLDER, ~/work/zb-studio/trainers/runs/<runId>/ on the
 * machine that trains (issue #181). The supervisor and the Cockpit talk only
 * through files here; this module reads them and writes the two the Cockpit
 * owns (the stop request, and the archive of an earlier attempt's files).
 * Nothing here starts a process (trainer-process-server.ts does, alone).
 *
 *   run.json               the run's identity: run id, dataset digest, recipe digest, backend
 *   dataset/stills|clips   the train items' bytes, re-hashed as copied, each with its caption .txt
 *   config.json            the trainer's config
 *   output/lora/           the trainer's checkpoints (lora_000000250.safetensors, ..., lora.safetensors)
 *   supervisor-spec.json   what the supervisor runs (one per launch)
 *   supervisor.pid, trainer.json, progress.json, result.json, DONE   (the supervisor's)
 *   train.log, memory.jsonl, series.jsonl, events.jsonl, nvsmi.jsonl, samples.jsonl   (appended across launches)
 *   stop-request.json      the Cockpit's stop ("checkpoint" or "now")
 *   attempts/<launchId>/   an earlier launch's per-launch files, moved aside before a resume
 */

export const RUN_FILES = Object.freeze({
  identity: "run.json",
  config: "config.json",
  spec: "supervisor-spec.json",
  supervisorPid: "supervisor.pid",
  trainer: "trainer.json",
  progress: "progress.json",
  result: "result.json",
  done: "DONE",
  log: "train.log",
  memory: "memory.jsonl",
  /* The supervisor's append-only streams (Training Studio B1-B4), kept across launches like train.log. */
  series: "series.jsonl",
  events: "events.jsonl",
  nvsmi: "nvsmi.jsonl",
  samples: "samples.jsonl",
  stop: "stop-request.json",
  out: "supervisor.out",
});

/** The files that belong to ONE launch; a resume moves them to attempts/<launchId>/ first. */
const PER_LAUNCH_FILES = [RUN_FILES.spec, RUN_FILES.supervisorPid, RUN_FILES.trainer, RUN_FILES.progress, RUN_FILES.result, RUN_FILES.done, RUN_FILES.stop, RUN_FILES.out];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A run's id as the dry compile writes it into paths, before Start has drawn one. */
export const RUN_ID_PLACEHOLDER = "{runId}";

/**
 * The SHA-256 of a run's config text with its own id put back as the
 * placeholder: equal to the dry compile's configSha256 (B13) when the run
 * compiled the same set, recipe and preview plan on the same install.
 */
export function configTemplateSha256(configText: string, runId: string): string {
  return createHash("sha256").update(configText.split(runId).join(RUN_ID_PLACEHOLDER)).digest("hex");
}

export function trainingRunsDir(): string {
  return path.join(trainersDir(), "runs");
}

export function trainingRunDir(runId: string): string {
  if (!UUID.test(runId)) throw new Error("A training run folder is named by the run's id.");
  return path.join(trainingRunsDir(), runId);
}

export async function readRunJson(runDir: string, name: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await fs.readFile(path.join(runDir, name), "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export async function writeRunJson(runDir: string, name: string, value: unknown): Promise<void> {
  const target = path.join(runDir, name);
  const temporary = `${target}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(temporary, JSON.stringify(value, null, 1));
  await fs.rename(temporary, target);
}

/** The Cockpit's stop: the supervisor reads it within a fraction of a second. */
export async function writeStopRequest(runDir: string, mode: TrainingStopMode, launchId: string): Promise<void> {
  await writeRunJson(runDir, RUN_FILES.stop, { mode, launchId, requestedAt: new Date().toISOString() });
}

/** The supervisor's DONE line for this launch, or null while it has not finished it. */
export async function readDone(runDir: string, launchId: string): Promise<string | null> {
  try {
    const line = (await fs.readFile(path.join(runDir, RUN_FILES.done), "utf8")).trim();
    return line.endsWith(`launch=${launchId}`) ? line : null;
  } catch {
    return null;
  }
}

/** result.json, only when it is this launch's. */
export async function readResult(runDir: string, launchId: string): Promise<Record<string, unknown> | null> {
  const result = await readRunJson(runDir, RUN_FILES.result);
  return result && result.launchId === launchId ? result : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** progress.json as the panel shows it, only when it is this launch's. */
export async function readProgress(runDir: string, launchId: string): Promise<TrainingProgressView | null> {
  const raw = await readRunJson(runDir, RUN_FILES.progress);
  if (!raw || raw.launchId !== launchId) return null;
  const memory = (raw.memory && typeof raw.memory === "object" ? raw.memory : {}) as Record<string, unknown>;
  const checkpoints = Array.isArray(raw.checkpoints) ? raw.checkpoints : [];
  const stop = raw.stopRequest && typeof raw.stopRequest === "object" ? raw.stopRequest as Record<string, unknown> : null;
  return Object.freeze({
    phase: typeof raw.phase === "string" ? raw.phase : "unknown",
    step: num(raw.step) ?? 0,
    maxSteps: num(raw.maxSteps) ?? 0,
    startStep: num(raw.startStep),
    loadS: num(raw.loadS),
    sPerStepMedian: num(raw.sPerStepMedian),
    checkpoints: Object.freeze(checkpoints.map((entry) => {
      const row = (entry ?? {}) as Record<string, unknown>;
      return Object.freeze({ step: num(row.step), file: path.basename(String(row.path ?? "")), complete: row.complete === true });
    })),
    memory: Object.freeze({
      availableGiB: num(memory.availableGiB),
      minGiB: num(memory.minGiB),
      startGiB: num(memory.startGiB),
      poolDropGiB: num(memory.poolDropGiB),
    }),
    stopRequest: stop && (stop.mode === "checkpoint" || stop.mode === "now") ? Object.freeze({ mode: stop.mode }) : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
  });
}

/** Move an earlier launch's per-launch files aside, so this launch can never read them as its own. */
export async function archiveLaunchFiles(runDir: string, previousLaunchId: string): Promise<void> {
  const folder = path.join(runDir, "attempts", previousLaunchId.replace(/[^A-Za-z0-9_-]/g, "_"));
  await fs.mkdir(folder, { recursive: true });
  for (const name of PER_LAUNCH_FILES) {
    await fs.rename(path.join(runDir, name), path.join(folder, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

/* ------------------------------------------------------------ safetensors */

export interface InspectedCheckpoint {
  readonly trainingState?: { readonly step: number; readonly epoch: number | null; readonly source: "safetensors-training-info" };
  readonly file: string;
  readonly path: string;
  readonly step: number | null;
  readonly sha256: string;
  readonly byteLength: number;
  readonly keys: number;
  readonly loraModules: number;
  readonly ranks: Readonly<Record<string, number>>;
  readonly dtypes: Readonly<Record<string, number>>;
  readonly audioKeys: number;
  /** Key NAMES (alpha keys aside) equal to the reference LoRA's, which ComfyUI already loads here. Null when the reference was not readable. */
  readonly keysMatchReference: boolean | null;
  readonly referenceDifference: { readonly onlyOurs: number; readonly onlyReference: number } | null;
  /** The adapter registry's candidate for it, or why it was refused (the runner's import, B16); absent until imported. */
  readonly adapter?: unknown;
}

async function readSafetensorsHeader(file: string): Promise<Record<string, { dtype: string; shape?: number[] }>> {
  const handle = await fs.open(file, "r");
  try {
    const head = Buffer.alloc(8);
    const { bytesRead } = await handle.read(head, 0, 8, 0);
    if (bytesRead !== 8) throw new Error("shorter than a safetensors header");
    const length = Number(head.readBigUInt64LE(0));
    if (!(length > 0 && length < 100 * 1024 * 1024)) throw new Error(`implausible safetensors header length ${length}`);
    const body = Buffer.alloc(length);
    const read = await handle.read(body, 0, length, 8);
    if (read.bytesRead !== length) throw new Error("truncated safetensors header");
    const parsed = JSON.parse(body.toString("utf8")) as Record<string, { dtype: string; shape?: number[] }>;
    delete parsed.__metadata__;
    return parsed;
  } finally {
    await handle.close();
  }
}

async function sha256File(file: string): Promise<{ sha256: string; byteLength: number }> {
  const hash = createHash("sha256");
  let byteLength = 0;
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      byteLength += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return { sha256: hash.digest("hex"), byteLength };
}

function keyNames(header: Record<string, unknown>): Set<string> {
  return new Set(Object.keys(header).filter((key) => !key.endsWith(".alpha")));
}

/**
 * Hash a checkpoint the Cockpit found ON DISK and read its header itself
 * (the supervisor's own inspection is evidence too, but completion is decided
 * on the files): key count, LoRA modules, ranks, dtypes, audio keys, and
 * whether its key NAMES equal the reference LoRA's.
 */
export async function inspectCheckpoint(file: string, reference: string | null): Promise<InspectedCheckpoint> {
  const state = await readCheckpointTrainingState(file);
  const header = await readSafetensorsHeader(file);
  const { sha256, byteLength } = await sha256File(file);
  const ranks: Record<string, number> = {};
  const dtypes: Record<string, number> = {};
  const modules = new Set<string>();
  let audioKeys = 0;
  for (const [key, value] of Object.entries(header)) {
    dtypes[value.dtype] = (dtypes[value.dtype] ?? 0) + 1;
    if (key.includes("audio")) audioKeys += 1;
    if (key.endsWith(".alpha")) continue;
    const shape = Array.isArray(value.shape) ? value.shape : [];
    let rank: number | null = null;
    if (/(lora_A|lora_down)\.weight$/.test(key) && shape.length > 0) rank = shape[0];
    else if (/(lora_B|lora_up)\.weight$/.test(key) && shape.length > 1) rank = shape[1];
    if (rank !== null) {
      ranks[String(rank)] = (ranks[String(rank)] ?? 0) + 1;
      modules.add(key.replace(/\.(lora_A|lora_B|lora_down|lora_up)\.weight$/, ""));
    }
  }
  let keysMatchReference: boolean | null = null;
  let referenceDifference: InspectedCheckpoint["referenceDifference"] = null;
  if (reference) {
    try {
      const ours = keyNames(header);
      const theirs = keyNames(await readSafetensorsHeader(reference));
      const onlyOurs = [...ours].filter((key) => !theirs.has(key)).length;
      const onlyReference = [...theirs].filter((key) => !ours.has(key)).length;
      keysMatchReference = onlyOurs === 0 && onlyReference === 0;
      referenceDifference = Object.freeze({ onlyOurs, onlyReference });
    } catch {
      keysMatchReference = null;
    }
  }
  const step = /_(\d{9})\.safetensors$/.exec(file)?.[1];
  return Object.freeze({
    file: path.basename(file),
    path: file,
    step: step ? Number(step) : null,
    ...(state ? { trainingState: state } : {}),
    sha256,
    byteLength,
    keys: Object.keys(header).length,
    loraModules: modules.size,
    ranks: Object.freeze(ranks),
    dtypes: Object.freeze(dtypes),
    audioKeys,
    keysMatchReference,
    referenceDifference,
  });
}

/** Every checkpoint file on disk under the trainer's save folder, sorted by name. */
export async function checkpointFilesOnDisk(checkpointDir: string, prefix: string): Promise<readonly string[]> {
  try {
    const names = await fs.readdir(checkpointDir);
    return Object.freeze(names.filter((name) => name.startsWith(prefix) && name.endsWith(".safetensors")).sort().map((name) => path.join(checkpointDir, name)));
  } catch {
    return Object.freeze([]);
  }
}

/** The memory series at 1 Hz, thinned to one sample every `everyS` seconds, with the file's own SHA-256. */
export async function readMemorySeries(runDir: string, everyS = 60): Promise<{ readonly sha256: string | null; readonly samples: number; readonly series: readonly { readonly at: string; readonly availableGiB: number | null; readonly rssGiB: number | null }[] }> {
  let text: string;
  try {
    text = await fs.readFile(path.join(runDir, RUN_FILES.memory), "utf8");
  } catch {
    return Object.freeze({ sha256: null, samples: 0, series: Object.freeze([]) });
  }
  const lines = text.split("\n").filter(Boolean);
  const series: { at: string; availableGiB: number | null; rssGiB: number | null }[] = [];
  let lastAt = -Infinity;
  for (const line of lines) {
    try {
      const sample = JSON.parse(line) as { at?: string; memAvailable?: number | null; rss?: number | null };
      const at = typeof sample.at === "string" ? Date.parse(sample.at) : NaN;
      if (Number.isFinite(at) && at - lastAt < everyS * 1000) continue;
      lastAt = Number.isFinite(at) ? at : lastAt;
      series.push({
        at: sample.at ?? "",
        availableGiB: typeof sample.memAvailable === "number" ? Math.round((sample.memAvailable / 1024 ** 3) * 100) / 100 : null,
        rssGiB: typeof sample.rss === "number" ? Math.round((sample.rss / 1024 ** 3) * 100) / 100 : null,
      });
    } catch {
      /* a torn last line is the sampler mid-write */
    }
  }
  return Object.freeze({
    sha256: createHash("sha256").update(text).digest("hex"),
    samples: lines.length,
    series: Object.freeze(series),
  });
}

/* ------------------------------------------------------------ the append-only streams (Training Studio B14) */

export interface JsonlSlice<T> {
  readonly rows: readonly T[];
  /** The byte after the last whole line read: the cursor for the next read. */
  readonly nextByte: number;
  readonly size: number;
  readonly mtimeMs: number | null;
  /** The cursor was past the file's end (the file was replaced): read again from 0. */
  readonly reset: boolean;
}

/**
 * The whole lines of an append-only file from a byte cursor on (at most
 * `maxBytes` of them). A torn last line (the supervisor mid-write) is left for
 * the next read. A read: it opens the file read-only and changes nothing.
 */
export async function readJsonlFrom<T>(file: string, fromByte = 0, maxBytes = 64 * 1024 * 1024): Promise<JsonlSlice<T>> {
  let handle: Awaited<ReturnType<typeof fs.open>>;
  try {
    handle = await fs.open(file, "r");
  } catch {
    return { rows: [], nextByte: 0, size: 0, mtimeMs: null, reset: fromByte > 0 };
  }
  try {
    const stat = await handle.stat();
    const reset = fromByte > stat.size;
    const start = reset ? 0 : Math.max(0, Math.floor(fromByte));
    const length = Math.min(stat.size - start, maxBytes);
    const buffer = Buffer.alloc(Math.max(0, length));
    if (length > 0) await handle.read(buffer, 0, length, start);
    const lastNewline = buffer.lastIndexOf(0x0a);
    const whole = lastNewline >= 0 ? buffer.subarray(0, lastNewline + 1).toString("utf8") : "";
    const rows: T[] = [];
    for (const line of whole.split("\n")) {
      if (!line) continue;
      try {
        rows.push(JSON.parse(line) as T);
      } catch {
        /* a line that is not JSON is skipped, never guessed at */
      }
    }
    return { rows, nextByte: start + (lastNewline >= 0 ? lastNewline + 1 : 0), size: stat.size, mtimeMs: stat.mtimeMs, reset };
  } finally {
    await handle.close();
  }
}

/**
 * train.log's lines from a byte cursor (at most `maxLines`), or its last
 * `maxLines` when the cursor is 0; and how long ago the supervisor last wrote
 * to it (the file's own modification time: silence is not success).
 */
export async function readLogFrom(file: string, fromByte: number, nowMs: number, maxLines = 400, maxBytes = 256 * 1024): Promise<{ readonly lines: readonly string[]; readonly nextByte: number; readonly lastLineAgoS: number | null; readonly size: number }> {
  let handle: Awaited<ReturnType<typeof fs.open>>;
  try {
    handle = await fs.open(file, "r");
  } catch {
    return { lines: [], nextByte: 0, lastLineAgoS: null, size: 0 };
  }
  try {
    const stat = await handle.stat();
    const tail = fromByte <= 0 || fromByte > stat.size;
    const start = tail ? Math.max(0, stat.size - maxBytes) : fromByte;
    const length = Math.min(stat.size - start, maxBytes);
    const buffer = Buffer.alloc(Math.max(0, length));
    if (length > 0) await handle.read(buffer, 0, length, start);
    const lastNewline = buffer.lastIndexOf(0x0a);
    let text = lastNewline >= 0 ? buffer.subarray(0, lastNewline + 1).toString("utf8") : "";
    // Reading a tail from the middle of the file: its first line is cut, so it is dropped.
    if (tail && start > 0) text = text.slice(text.indexOf("\n") + 1);
    const lines = text.split("\n").filter(Boolean);
    return {
      lines: tail ? lines.slice(-maxLines) : lines.slice(0, maxLines),
      nextByte: start + (lastNewline >= 0 ? lastNewline + 1 : 0),
      lastLineAgoS: Math.max(0, Math.round((nowMs - stat.mtimeMs) / 100) / 10),
      size: stat.size,
    };
  } finally {
    await handle.close();
  }
}

/** One stream's identity for the Training Run record: where it is, its SHA-256 and how many lines it holds. */
export async function streamSummary(runDir: string, name: string): Promise<{ readonly path: string; readonly sha256: string | null; readonly rows: number }> {
  const file = path.join(runDir, name);
  try {
    const bytes = await fs.readFile(file);
    let rows = 0;
    for (const byte of bytes) if (byte === 0x0a) rows += 1;
    return { path: file, sha256: createHash("sha256").update(bytes).digest("hex"), rows };
  } catch {
    return { path: file, sha256: null, rows: 0 };
  }
}

/** Additive header evidence; historical Run records are never backfilled. */
export async function readCheckpointTrainingState(file: string): Promise<{ step: number; epoch: number | null; source: "safetensors-training-info" } | null> {
  const h = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await h.stat(); if (!before.isFile() || before.nlink !== 1) throw new Error("Checkpoint must be a single regular file.");
    const head = Buffer.alloc(8); if ((await h.read(head, 0, 8, 0)).bytesRead !== 8) throw new Error("Truncated checkpoint header.");
    const n = Number(head.readBigUInt64LE()); if (!Number.isSafeInteger(n) || n <= 0 || n > 16 * 1024 * 1024) throw new Error("Unbounded checkpoint header.");
    const body = Buffer.alloc(n); if ((await h.read(body, 0, n, 8)).bytesRead !== n) throw new Error("Truncated checkpoint header.");
    const raw = JSON.parse(body.toString("utf8")) as { __metadata__?: { training_info?: unknown } };
    const value = raw.__metadata__?.training_info; if (value === undefined) return null;
    if (typeof value !== "string") throw new Error("Checkpoint training metadata is invalid.");
    const info = JSON.parse(value) as { step?: unknown; epoch?: unknown };
    if (!info || typeof info !== "object" || typeof info.step !== "number" || !Number.isSafeInteger(info.step) || info.step < 0 || !(info.epoch === undefined || typeof info.epoch === "number" && Number.isSafeInteger(info.epoch) && info.epoch >= 0)) throw new Error("Checkpoint training metadata is invalid.");
    const named = /_(\d{9})\.safetensors$/.exec(file)?.[1]; if (named && Number(named) !== info.step) throw new Error("Checkpoint filename and training metadata disagree.");
    const after = await h.stat(), namedStat = await fs.lstat(file);
    if ([after, namedStat].some(stat => stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size || stat.mtimeMs !== before.mtimeMs || stat.ctimeMs !== before.ctimeMs)) throw new Error("Checkpoint changed while its header was read.");
    return { step: info.step, epoch: typeof info.epoch === "number" ? info.epoch : null, source: "safetensors-training-info" };
  } finally { await h.close(); }
}
