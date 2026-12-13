import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { appendGenerationReceiptEvidence } from "@/lib/receipts/ledger";
import { GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION, type JsonValue } from "@/lib/receipts/types";
import { execCockpitPython } from "@/lib/qa/cockpit-python";
import { cockpitDb } from "@/lib/server/sqlite";
import { getProjectReadOnly } from "@/lib/projects/store";
import { renderQueueSnapshot } from "@/lib/projects/queue-admin";
import type { Project } from "@/lib/projects/types";
import {
  FILM_SOUNDTRACK_CLIP_MEASUREMENT,
  FILM_SOUNDTRACK_EVENT_KEY,
  FILM_SOUNDTRACK_INSTRUMENT,
  FILM_SOUNDTRACK_SPECTROGRAM_MEASUREMENT,
  type FilmRunnerStatus,
} from "@/lib/film/soundtrack-model";
import {
  clipSpectrogramPath,
  filmCutPlan,
  filmSoundtrackDir,
  filmSyncInput,
  readFilmReceiptFacts,
  readSongFeatures,
  readSyncResult,
  songFeaturesPath,
  songFileSha256,
  songSpectrogramPath,
  syncResultPath,
} from "@/lib/film/soundtrack-store-server";
import { FILM_ARRIVAL_EVENT_KEY, FILM_ARRIVAL_INSTRUMENT, FILM_ARRIVAL_MEASUREMENT } from "@/lib/film/arrival-model";
import { arrivalMapDir, arrivalSourceSha256, filmBridgePlans, loadImageRef } from "@/lib/film/arrival-store-server";

/**
 * THE SOUNDTRACK RUNNER: a CPU sibling of the semantic measurement worker,
 * NOT that worker (Visualize v2, #2; plan C5's pattern). Server-only.
 *
 * The semantic worker holds the heavy GPU lane while it scores
 * (`withDirectHeavyGpu`), so a CPU instrument queued behind it would wait on
 * renders it has nothing to do with, and hold a lease renders wait on. This
 * runner takes no GPU lane at all. It runs `lib/qa/av_sync.py` through the
 * audio venv (`execCockpitPython`, the card hidden from it) under `nice -n
 * 10`, one clip at a time, and ONLY while the queue has no GPU work: before
 * every clip it reads the same snapshot `/api/queue` serves, and if a render,
 * a batch, a Lab ladder or a hand-queued ComfyUI prompt appears while a clip
 * is being measured, the measurement is killed and waits. Director planning
 * passes (CPU rows) do not stop it.
 *
 * Single-flight across processes: one lease row in cockpit_kv, renewed while
 * the pass runs and taken over only once it is two minutes stale. A pass is
 * resumable by construction: every measured clip is an append-only receipt
 * event bound to its output's sha256, skipped on the next pass, and the song
 * and the needles are files named by the shas of what they were computed
 * from. A sync or a restart mid-pass costs the clip that was being measured.
 *
 * What it writes, and only this: one `measurements:soundtrack:v1` event per
 * clip Run (its own track's facts and its picture's motion, nothing of the
 * song), one spectrogram PNG per clip and one for the song, the song's onsets
 * on the film's frame clock, and the film's needles. No project field, no
 * shot, no Run, no GPU job.
 *
 * THE SAME PASS MEASURES EVERY BRIDGE'S ARRIVAL MAP (Visualize v2, #3):
 * `lib/qa/arrival_map.py` on each clip whose Run's receipt says it executed a
 * bridge package, against the exact start and end frames its executed graph
 * loaded (the opening's bytes must be the receipt's input artifact), under the
 * same idle rule and the same lease. One `measurements:arrival:v1` per bridge
 * Run, bound to its output's sha, a refusal (a moving camera) included, and
 * its maps under `film/arrival/<output sha>/`.
 */

const LEASE_KEY = "film-soundtrack.runner";
const STATUS_KEY = "film-soundtrack.status";
const LEASE_STALE_MS = 120_000;
const HEARTBEAT_MS = 10_000;
const IDLE_POLL_MS = 20_000;
const BUSY_WATCH_MS = 5_000;
const NICENESS = 10;
const SCRIPT = path.join(process.cwd(), "lib", "qa", "av_sync.py");
const ARRIVAL_SCRIPT = path.join(process.cwd(), "lib", "qa", "arrival_map.py");

export interface FilmIdleReading {
  readonly idle: boolean;
  readonly reason: string;
}

export interface FilmRunnerDependencies {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** Is the GPU ledger free of work? Planning passes (CPU rows) do not count. */
  readonly idle: () => Promise<FilmIdleReading>;
  /** Run av_sync.py with these arguments and return its stdout; abort kills it. */
  readonly python: (args: string[], signal: AbortSignal) => Promise<string>;
  /** Run arrival_map.py with these arguments and return its stdout; abort kills it. */
  readonly arrival: (args: string[], signal: AbortSignal) => Promise<string>;
  readonly ffmpeg: () => Promise<string>;
  readonly readProject: (projectId: string) => Promise<Project | null>;
  readonly runStatus: (runId: string) => string | null;
}

/** The queue as `/api/queue` reports it: any row that is not a CPU planning pass is GPU work. */
export async function filmQueueIdle(): Promise<FilmIdleReading> {
  const snapshot = await renderQueueSnapshot();
  const gpu = snapshot.items.filter((item) => item.jobClass !== "cpu");
  if (gpu.length > 0) {
    const first = gpu[0];
    return { idle: false, reason: `${gpu.length} GPU item${gpu.length === 1 ? "" : "s"} on the queue (${first.kind}${first.shotLabel ? ` · ${first.shotLabel}` : ""})` };
  }
  return { idle: true, reason: snapshot.comfyReachable ? "the queue is idle" : "the ledger is idle and ComfyUI's own queue could not be read" };
}

function runStatusFromLedger(runId: string): string | null {
  const row = cockpitDb().prepare("SELECT status FROM cockpit_jobs WHERE id = ?").get(runId) as { status?: string } | undefined;
  return row?.status ?? null;
}

/** A measurement script under nice, its JSON refusal handed on as the reason rather than "Command failed". */
function measurementScript(script: string) {
  return async (args: string[], signal: AbortSignal): Promise<string> => {
    try {
      return (await execCockpitPython([script, ...args], { niceness: NICENESS, signal, timeout: 1_800_000, maxBuffer: 64 * 1024 * 1024 })).stdout;
    } catch (error) {
      const stdout = (error as { stdout?: unknown }).stdout;
      if (typeof stdout === "string" && stdout.trim().startsWith("{") && !signal.aborted) return stdout;
      throw error;
    }
  };
}

const DEFAULTS: FilmRunnerDependencies = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
  idle: filmQueueIdle,
  python: measurementScript(SCRIPT),
  arrival: measurementScript(ARRIVAL_SCRIPT),
  ffmpeg: resolveFfmpeg,
  readProject: getProjectReadOnly,
  runStatus: runStatusFromLedger,
};

/* -------------------------------------------------------------- lease -- */

interface Lease {
  readonly owner: string;
  readonly projectId: string;
  readonly heartbeatAt: number;
  readonly pid: number;
}

function readKv<T>(key: string): T | null {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(key) as { value?: string } | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

function writeKv(key: string, value: unknown, now: number): void {
  cockpitDb()
    .prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, JSON.stringify(value), new Date(now).toISOString());
}

/** Take the one lease, or refuse while a live owner (another process included) holds it. */
export function takeFilmSoundtrackLease(owner: string, projectId: string, now: number): boolean {
  const db = cockpitDb();
  db.exec("SAVEPOINT film_soundtrack_lease");
  try {
    /* Take the write lock BEFORE reading, so two processes cannot both read "free" (the ledger's own trick). */
    db.exec("UPDATE cockpit_kv SET key = key WHERE 0;");
    const current = readKv<Lease>(LEASE_KEY);
    if (current && current.owner !== owner && now - current.heartbeatAt < LEASE_STALE_MS) {
      db.exec("RELEASE SAVEPOINT film_soundtrack_lease");
      return false;
    }
    writeKv(LEASE_KEY, { owner, projectId, heartbeatAt: now, pid: process.pid } satisfies Lease, now);
    db.exec("RELEASE SAVEPOINT film_soundtrack_lease");
    return true;
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT film_soundtrack_lease");
    db.exec("RELEASE SAVEPOINT film_soundtrack_lease");
    throw error;
  }
}

function renewLease(owner: string, projectId: string, now: number): boolean {
  const current = readKv<Lease>(LEASE_KEY);
  if (!current || current.owner !== owner) return false;
  writeKv(LEASE_KEY, { ...current, projectId, heartbeatAt: now }, now);
  return true;
}

function releaseLease(owner: string): void {
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ? AND json_extract(value, '$.owner') = ?").run(LEASE_KEY, owner);
}

function setStatus(status: Omit<FilmRunnerStatus, "updatedAt">, now: number): void {
  writeKv(STATUS_KEY, { ...status, updatedAt: new Date(now).toISOString() }, now);
}

export function filmSoundtrackRunnerStatus(): FilmRunnerStatus {
  const status = readKv<FilmRunnerStatus>(STATUS_KEY);
  const lease = readKv<Lease>(LEASE_KEY);
  if (!status) return { state: "idle", projectId: null, detail: "No soundtrack pass has run.", done: 0, total: 0, updatedAt: null };
  if ((status.state === "measuring" || status.state === "waiting") && (!lease || Date.now() - lease.heartbeatAt >= LEASE_STALE_MS)) {
    return { ...status, state: "failed", detail: `The pass stopped without finishing (${status.detail}); its measured clips are kept, and asking again resumes it.` };
  }
  return status;
}

/* --------------------------------------------------------------- pass -- */

async function fileSha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve()).on("error", reject);
  });
  return hash.digest("hex");
}

async function writeAtomic(file: string, body: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, body);
  await fs.rename(temporary, file);
}

function parsePython(stdout: string, what: string): Record<string, unknown> {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`${what}: the instrument did not answer JSON.`);
  }
  if (body.ok !== true) throw new Error(`${what}: ${typeof body.error === "string" ? body.error : "the instrument refused"}`);
  return body;
}

/** The receipt payload for one clip: its own facts, the instrument's limits said where the numbers are. */
export function soundtrackReceiptPayload(outputSha256: string, measured: Record<string, unknown>): JsonValue {
  const spectrogram = measured.spectrogram as Record<string, JsonValue> | undefined;
  return {
    contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
    artifactSha256: outputSha256,
    measurements: [
      {
        instrument: { ...FILM_SOUNDTRACK_INSTRUMENT },
        name: FILM_SOUNDTRACK_CLIP_MEASUREMENT,
        value: { clip: measured.clip as JsonValue, motion: measured.motion as JsonValue, track: measured.track as JsonValue },
        visibilityLimits: {
          advisory: true,
          motion: "motion_rate.py's measure frame by frame: the median displacement of the pixels that moved, in px/frame. It follows the camera and large movers; a single small event barely moves it.",
          onsets: "onset_times.py's spectral flux, validated on click tracks, not on ambience: listen before reading any onset.",
          track: "The clip's own generated audio as the MP4 carries it (AAC). A ceiling near 16-17 kHz is the encoder's, not the model's.",
          song: "Nothing here is measured against the song; the song-side needles are the film's, computed from the song and these facts.",
        },
      },
      ...(spectrogram
        ? [{
            instrument: { ...FILM_SOUNDTRACK_INSTRUMENT },
            name: FILM_SOUNDTRACK_SPECTROGRAM_MEASUREMENT,
            value: { ...spectrogram, sha256: outputSha256, file: `film/soundtrack/clips/${outputSha256}.png` },
            visibilityLimits: { advisory: true, scale: "absolute dBFS, 0 at a full-scale sine, floor -100; log-spaced rows 30 Hz-20 kHz, 50 columns a second" },
          }]
        : []),
    ],
  };
}

interface PassContext {
  readonly owner: string;
  readonly projectId: string;
  readonly deps: FilmRunnerDependencies;
  done: number;
  total: number;
  failures: string[];
}

class LeaseLostError extends Error {
  constructor() {
    super("The soundtrack lease was taken over by another pass.");
  }
}

/** Wait until the queue has no GPU work, renewing the lease while waiting. */
async function untilIdle(context: PassContext, what: string): Promise<void> {
  for (;;) {
    const reading = await context.deps.idle();
    if (!renewLease(context.owner, context.projectId, context.deps.now())) throw new LeaseLostError();
    if (reading.idle) return;
    setStatus({ state: "waiting", projectId: context.projectId, detail: `Waiting to measure ${what}: ${reading.reason}.`, done: context.done, total: context.total }, context.deps.now());
    await context.deps.sleep(IDLE_POLL_MS);
  }
}

/**
 * Run one av_sync.py step while the queue stays idle. A render appearing
 * mid-measurement kills the step (it is only CPU work, and it is repeatable)
 * and the step waits for the queue to clear again.
 */
async function idleStep(context: PassContext, what: string, args: string[], run: FilmRunnerDependencies["python"] = context.deps.python): Promise<Record<string, unknown>> {
  for (;;) {
    await untilIdle(context, what);
    setStatus({ state: "measuring", projectId: context.projectId, detail: `Measuring ${what}.`, done: context.done, total: context.total }, context.deps.now());
    const controller = new AbortController();
    let preempted: string | null = null;
    let stop!: () => void;
    const stopped = new Promise<"stop">((resolve) => { stop = () => resolve("stop"); });
    const watch = (async () => {
      for (;;) {
        const woke = await Promise.race([context.deps.sleep(BUSY_WATCH_MS).then(() => "tick" as const), stopped]);
        if (woke === "stop") return;
        const reading = await context.deps.idle();
        renewLease(context.owner, context.projectId, context.deps.now());
        if (!reading.idle) {
          preempted = reading.reason;
          controller.abort();
          return;
        }
      }
    })();
    try {
      const stdout = await run(args, controller.signal);
      return parsePython(stdout, what);
    } catch (error) {
      if (preempted === null) throw error;
    } finally {
      stop();
      await watch.catch(() => undefined);
    }
  }
}

async function measureClips(context: PassContext, project: Project, ffmpeg: string): Promise<void> {
  const plans = filmCutPlan(project).filter((plan) => plan.shot.clip && plan.shot.clipRunId);
  context.total = plans.length;
  for (const plan of plans) {
    const runId = plan.shot.clipRunId!;
    const label = `shot ${plan.shot.index + 1} (${plan.shot.label})`;
    const fact = readFilmReceiptFacts([runId]).get(runId);
    if (!fact?.outputSha256 || !fact.evidenceEpoch) {
      context.failures.push(`${label}: no receipt-bound output`);
      context.done += 1;
      continue;
    }
    if (fact.measurement?.outputSha256 === fact.outputSha256) {
      context.done += 1;
      continue;
    }
    if (context.deps.runStatus(runId) !== "succeeded") {
      context.failures.push(`${label}: its Run is not settled`);
      context.done += 1;
      continue;
    }
    const file = refToPath(plan.shot.clip!);
    const onDisk = await fileSha256(file).catch(() => null);
    if (onDisk !== fact.outputSha256) {
      context.failures.push(`${label}: the file on disk is not the receipt's output`);
      context.done += 1;
      continue;
    }
    let measured: Record<string, unknown>;
    try {
      measured = await idleStep(context, label, ["clip", file, "--ffmpeg", ffmpeg, "--spectrogram", clipSpectrogramPath(fact.outputSha256)]);
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      context.failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      context.done += 1;
      continue;
    }
    appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: fact.evidenceEpoch,
      eventKey: FILM_SOUNDTRACK_EVENT_KEY,
      link: "measurements",
      state: "present",
      payload: soundtrackReceiptPayload(fact.outputSha256, measured),
    });
    context.done += 1;
  }
}

/** The receipt payload for one bridge: its arrival map's facts, bound to the clip's output sha, the limits said where the numbers are. */
export function arrivalReceiptPayload(
  outputSha256: string,
  measured: Record<string, unknown>,
  inputs: { readonly opening: { readonly sha256: string; readonly file: string }; readonly landing: { readonly sha256: string; readonly file: string } },
  instrumentSourceSha256: string,
): JsonValue {
  const keep = ["state", "refusal", "clip", "analysis", "ends", "stills", "cut", "distances", "camera", "files"] as const;
  const value: Record<string, JsonValue> = {};
  for (const key of keep) value[key] = (measured[key] ?? null) as JsonValue;
  value.inputs = { opening: { ...inputs.opening }, landing: { ...inputs.landing } };
  value.instrumentSourceSha256 = instrumentSourceSha256;
  return {
    contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
    artifactSha256: outputSha256,
    measurements: [{
      instrument: { ...FILM_ARRIVAL_INSTRUMENT },
      name: FILM_ARRIVAL_MEASUREMENT,
      value,
      visibilityLimits: {
        advisory: true,
        landing: "The clip's last frame is not the landing still: the guide is centre-cropped and compressed, stage 2 re-noises every frame, the decoder paints its own texture, and the executed graph keeps only the frames before the guided landing slab. The distances say how far each end is.",
        plane: "Read against the clip's own first and last frames. A one-frame step of the mix is a cut; the arc is a size, not a verdict: a change of colour is a per-pixel mix and can read as low as a dissolve.",
        floor: "Pixels outside the edit that 'arrive' by the same rule (water, flicker): read the map only well above that floor.",
        camera: "A moving camera makes every pixel arrive, so the map is refused above the camera limits.",
        landingSha: "The landing's sha is of the frozen end frame the executed graph loaded, hashed when measured: the bridge package records no end-frame artifact.",
      },
    }],
  };
}

async function measureArrivals(context: PassContext, project: Project, ffmpeg: string): Promise<void> {
  const bridges = filmBridgePlans(project);
  context.total += bridges.length;
  for (const { plan, facts } of bridges) {
    const runId = plan.shot.clipRunId!;
    const label = `bridge ${plan.shot.index + 1} (${plan.shot.label})`;
    if (!facts.outputSha256 || !facts.evidenceEpoch) {
      context.failures.push(`${label}: no receipt-bound output`);
      context.done += 1;
      continue;
    }
    if (facts.measurement?.outputSha256 === facts.outputSha256) {
      context.done += 1;
      continue;
    }
    if (context.deps.runStatus(runId) !== "succeeded") {
      context.failures.push(`${label}: its Run is not settled`);
      context.done += 1;
      continue;
    }
    const file = refToPath(plan.shot.clip!);
    if ((await fileSha256(file).catch(() => null)) !== facts.outputSha256) {
      context.failures.push(`${label}: the file on disk is not the receipt's output`);
      context.done += 1;
      continue;
    }
    const openingFile = refToPath(loadImageRef(facts.frames.opening!));
    const landingFile = refToPath(loadImageRef(facts.frames.landing!));
    const openingSha = await fileSha256(openingFile).catch(() => null);
    const landingSha = await fileSha256(landingFile).catch(() => null);
    if (!openingSha || openingSha !== facts.openingSha256) {
      context.failures.push(`${label}: the start frame on disk is not the receipt's input artifact`);
      context.done += 1;
      continue;
    }
    if (!landingSha) {
      context.failures.push(`${label}: the end frame its graph loaded is not on disk`);
      context.done += 1;
      continue;
    }
    let measured: Record<string, unknown>;
    try {
      measured = await idleStep(context, label, ["map", file, "--opening", openingFile, "--landing", landingFile, "--ffmpeg", ffmpeg, "--out", arrivalMapDir(facts.outputSha256)], context.deps.arrival);
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      context.failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      context.done += 1;
      continue;
    }
    appendGenerationReceiptEvidence({
      runId,
      evidenceEpoch: facts.evidenceEpoch,
      eventKey: FILM_ARRIVAL_EVENT_KEY,
      link: "measurements",
      state: "present",
      payload: arrivalReceiptPayload(
        facts.outputSha256,
        measured,
        { opening: { sha256: openingSha, file: facts.frames.opening! }, landing: { sha256: landingSha, file: facts.frames.landing! } },
        arrivalSourceSha256(),
      ),
    });
    context.done += 1;
  }
}

async function measureSong(context: PassContext, project: Project, ffmpeg: string): Promise<string | null> {
  if (!project.song) return null;
  const sha256 = await songFileSha256(project.song.ref);
  if (!sha256) {
    context.failures.push("the song's file could not be read");
    return null;
  }
  const fps = project.fps > 0 ? project.fps : 24;
  if (await readSongFeatures(sha256, fps)) return sha256;
  const measured = await idleStep(context, "the song", ["song", refToPath(project.song.ref), "--fps", String(fps), "--ffmpeg", ffmpeg, "--spectrogram", songSpectrogramPath(sha256)]);
  await writeAtomic(songFeaturesPath(sha256, fps), JSON.stringify({
    sha256,
    seconds: measured.seconds,
    fps,
    frames: measured.frames,
    onsets: measured.onsets,
    envelope: measured.envelope,
    spectrogram: measured.spectrogram ?? null,
    instrument: FILM_SOUNDTRACK_INSTRUMENT,
    measuredAt: new Date(context.deps.now()).toISOString(),
  }));
  return sha256;
}

async function computeSync(context: PassContext, projectId: string): Promise<void> {
  const project = await context.deps.readProject(projectId);
  if (!project?.song) return;
  const fps = project.fps > 0 ? project.fps : 24;
  const sha256 = await songFileSha256(project.song.ref);
  const song = sha256 ? await readSongFeatures(sha256, fps) : null;
  if (!song) return;
  const plans = filmCutPlan(project);
  const facts = readFilmReceiptFacts(plans.map((plan) => plan.shot.clipRunId ?? "").filter(Boolean));
  const built = filmSyncInput(plans, facts, song, fps);
  if (!built || (await readSyncResult(projectId, built.inputSha256))) return;
  const inputFile = path.join(filmSoundtrackDir(), "tmp", `${projectId}-${built.inputSha256}.json`);
  await writeAtomic(inputFile, JSON.stringify(built.input));
  try {
    const result = await idleStep(context, "the film's needles", ["sync", inputFile]);
    await writeAtomic(syncResultPath(projectId, built.inputSha256), JSON.stringify({ ...result, inputSha256: built.inputSha256, computedAt: new Date(context.deps.now()).toISOString() }));
  } finally {
    await fs.rm(inputFile, { force: true });
  }
}

export interface FilmPassRequest {
  readonly accepted: boolean;
  readonly status: FilmRunnerStatus;
  readonly reason?: string;
  /** The pass itself, for a caller (a test) that waits on it. */
  readonly finished?: Promise<void>;
}

/**
 * Ask for a soundtrack pass over one film. Returns at once: the pass runs in
 * the background, one clip at a time, only while the queue is idle.
 */
export async function requestFilmSoundtrackPass(projectId: string, overrides: Partial<FilmRunnerDependencies> = {}): Promise<FilmPassRequest> {
  const deps: FilmRunnerDependencies = { ...DEFAULTS, ...overrides };
  const project = await deps.readProject(projectId);
  if (!project) return { accepted: false, status: filmSoundtrackRunnerStatus(), reason: "Project not found." };
  if (!project.shots.some((shot) => shot.clip && shot.clipRunId)) {
    return { accepted: false, status: filmSoundtrackRunnerStatus(), reason: "This project has no rendered clip to measure." };
  }
  const owner = `film-soundtrack:${randomUUID()}`;
  if (!takeFilmSoundtrackLease(owner, projectId, deps.now())) {
    return { accepted: false, status: filmSoundtrackRunnerStatus(), reason: "A soundtrack pass is already running; one runs at a time." };
  }
  const context: PassContext = { owner, projectId, deps, done: 0, total: 0, failures: [] };
  setStatus({ state: "waiting", projectId, detail: "Starting.", done: 0, total: 0 }, deps.now());
  const heartbeat = setInterval(() => renewLease(owner, projectId, deps.now()), HEARTBEAT_MS);
  heartbeat.unref?.();
  const finished = (async () => {
    try {
      const ffmpeg = await deps.ffmpeg();
      await measureClips(context, project, ffmpeg);
      try {
        await measureArrivals(context, project, ffmpeg);
      } catch (error) {
        if (error instanceof LeaseLostError) throw error;
        context.failures.push(`the arrival maps: ${error instanceof Error ? error.message : String(error)}`);
      }
      let song: string | null = null;
      try {
        song = await measureSong(context, project, ffmpeg);
      } catch (error) {
        if (error instanceof LeaseLostError) throw error;
        context.failures.push(`the song: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (song) {
        try {
          await computeSync(context, projectId);
        } catch (error) {
          if (error instanceof LeaseLostError) throw error;
          context.failures.push(`the needles: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      setStatus({
        state: "done",
        projectId,
        detail: context.failures.length ? `Done, with ${context.failures.length} thing${context.failures.length === 1 ? "" : "s"} not measured: ${context.failures.slice(0, 6).join("; ")}.` : "Done.",
        done: context.done,
        total: context.total,
      }, deps.now());
    } catch (error) {
      setStatus({ state: "failed", projectId, detail: error instanceof Error ? error.message : String(error), done: context.done, total: context.total }, deps.now());
    } finally {
      clearInterval(heartbeat);
      releaseLease(owner);
    }
  })();
  return { accepted: true, status: filmSoundtrackRunnerStatus(), finished };
}
