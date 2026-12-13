import "server-only";

import { promises as fs } from "node:fs";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { getJob, requestStopJob } from "@/lib/projects/gpu-job-store";
import { createLabChainShotCandidate } from "@/lib/projects/ingredients-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { cutClipEffectWindow } from "@/lib/projects/shot-clip-effect-media";
import type { ComfyRef } from "@/lib/projects/types";
import { parseLabRunRequest } from "@/lib/lab/lab-run-contract";
import { LabRunAdmissionError, admitLabRuns } from "@/lib/lab/lab-run-server";
import { storeLabVideoFile } from "@/lib/lab/lab-inputs-server";
import { readLabRun } from "@/lib/lab/lab-store";
import {
  LAB_SILENT_TRACK_RECIPE,
  deriveSilentTrackCopy,
  joinLabWindows,
  labPixelFormatIsHighBitDepth,
  probeLabVideo,
  remuxLabResult,
  writeLabMaster,
  writeLabProxy,
  writeLabStillMaster,
} from "@/lib/lab/lab-media-server";
import {
  labChainIdForRun,
  listRunningLabChains,
  readLabChainForWorker,
  updateLabChain,
  type LabChainRecord,
  type LabChainWindow,
} from "@/lib/lab/lab-chain-store";
import type { LabChainFile, LabChainResult, LabChainSpec, LabChainView } from "@/lib/lab/lab-chain-contract";

/**
 * THE LAB TOOLS' ORCHESTRATOR: one Upscale or Video → Video chain, driven
 * from its durable cursor (`lab_chains`), one step at a time.
 *
 *   prepare  a clip with no audio gets a derived copy with a silent track
 *            (the IC-LoRA graphs carry the clip's audio beside its pictures);
 *   windows  for each window in order: cut it losslessly, store the cut by its
 *            SHA-256, admit ONE ordinary lab-run Run through `admitLabRuns`
 *            (the spine's saga, its latent-ceiling door, the one worker, the
 *            guardian, the heavy-work lock), and wait for it;
 *   join     finished windows into one clip;
 *   master   the 10-bit master and its proxy, a still's master, or the
 *            effect's pictures remuxed with the source's own audio;
 *   finish   re-hash the source (it must be untouched), and for a shot's clip
 *            record a candidate beside the shot.
 *
 * There is no second claim loop and no GPU call here. A window Run that fails
 * — a guardian refusal included — fails the chain with the Run's own words,
 * and NOTHING re-admits it or tries another engine. The loop lives in the Next
 * process like the production window orchestrator: a settled or failed window
 * Run wakes it from the worker's adapter, and a server start resumes every
 * running chain from its cursor (`ensureLabChainWorkers`, from
 * instrumentation, 2026-09-26), the way ladders resume: a window already
 * admitted is waited on, never admitted again. A running chain is a row in
 * `/api/queue` for as long as it runs (lib/projects/queue-admin.ts), so a
 * sync check sees it between windows and through its master too.
 */

export interface LabChainDependencies {
  read: typeof readLabChainForWorker;
  update: typeof updateLabChain;
  identify: typeof identifyLocalArtifact;
  cut: typeof cutClipEffectWindow;
  storeVideo: typeof storeLabVideoFile;
  admit: typeof admitLabRuns;
  getJob: typeof getJob;
  readRun: typeof readLabRun;
  requestStop: typeof requestStopJob;
  deriveSilent: typeof deriveSilentTrackCopy;
  join: typeof joinLabWindows;
  master: typeof writeLabMaster;
  stillMaster: typeof writeLabStillMaster;
  remux: typeof remuxLabResult;
  probe: typeof probeLabVideo;
  proxy: typeof writeLabProxy;
  createCandidate: typeof createLabChainShotCandidate;
  now(): Date;
  sleep(ms: number): Promise<void>;
  pollMs: number;
}

export const LAB_CHAIN_DEPENDENCIES: LabChainDependencies = {
  read: readLabChainForWorker,
  update: updateLabChain,
  identify: identifyLocalArtifact,
  cut: cutClipEffectWindow,
  storeVideo: storeLabVideoFile,
  admit: admitLabRuns,
  getJob,
  readRun: readLabRun,
  requestStop: requestStopJob,
  deriveSilent: deriveSilentTrackCopy,
  join: joinLabWindows,
  master: writeLabMaster,
  stillMaster: writeLabStillMaster,
  remux: remuxLabResult,
  probe: probeLabVideo,
  proxy: writeLabProxy,
  createCandidate: createLabChainShotCandidate,
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollMs: 5_000,
};

const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);

function specOf(chain: LabChainRecord): LabChainSpec {
  return chain.spec as unknown as LabChainSpec;
}

function resultOf(chain: LabChainRecord): LabChainResult {
  return chain.result as LabChainResult;
}

/** The chain's own working folder, under the output tree: window cuts, the join, a derived track. */
export function labChainWorkFolder(chainId: string): string {
  return `lab/chains/${chainId}`;
}

function workRef(chainId: string, filename: string): ComfyRef {
  return { filename, subfolder: labChainWorkFolder(chainId), type: "output" };
}

function outputRef(spec: LabChainSpec, suffix: string): ComfyRef {
  return { filename: `${spec.output.stem}${suffix}`, subfolder: spec.output.subfolder, type: "output" };
}

async function fileOf(ref: ComfyRef, dependencies: LabChainDependencies): Promise<LabChainFile> {
  const identity = await dependencies.identify(ref);
  return { ref: { filename: ref.filename, subfolder: ref.subfolder ?? "", type: ref.type ?? "output" }, sha256: identity.sha256, byteLength: identity.byteLength };
}

function merge(chain: LabChainRecord, patch: Partial<LabChainResult>): LabChainResult {
  return { ...resultOf(chain), ...patch };
}

class ChainStopped extends Error {}

/* ---------------------------------------------------------------- steps -- */

async function prepare(chain: LabChainRecord, dependencies: LabChainDependencies, signal: AbortSignal): Promise<void> {
  const spec = specOf(chain);
  const needsTrack = spec.model !== null && chain.source.input.mediaKind === "video" && chain.source.audioCodec === null;
  let patch: Partial<LabChainResult> = {};
  if (needsTrack && !resultOf(chain).derivedSilent) {
    const fps = chain.source.fpsNumerator! / chain.source.fpsDenominator!;
    const derived = workRef(chain.chainId, "silent-track.mkv");
    await fs.rm(refToPath(derived), { force: true });
    await dependencies.deriveSilent({ source: refToPath(chain.source.input.ref), output: refToPath(derived), seconds: chain.source.frames! / fps, signal });
    const stored = await dependencies.storeVideo(refToPath(derived), "mkv");
    await fs.rm(refToPath(derived), { force: true });
    patch = { derivedSilent: { ref: stored.ref, sha256: stored.sha256, byteLength: stored.byteLength, recipe: LAB_SILENT_TRACK_RECIPE } };
  }
  dependencies.update(chain.chainId, (current) => current.status === "running" && current.step === "prepare"
    ? { step: spec.model ? "windows" : "master", result: merge(current, patch) }
    : null);
}

/** Where every window is cut from: the derived copy for a silent source, else the Lab's copy of the source. */
function cutSource(chain: LabChainRecord): ComfyRef {
  return (resultOf(chain).derivedSilent?.ref ?? chain.source.input.ref) as ComfyRef;
}

type WindowStep = "continue" | "wait";

async function advanceWindows(chain: LabChainRecord, dependencies: LabChainDependencies, grace: { count: number }): Promise<WindowStep> {
  const spec = specOf(chain);
  const model = spec.model!;
  const count = chain.windows.length;
  const rendering = chain.windows.find((window) => window.status === "rendering");
  if (rendering) {
    const job = rendering.runId ? dependencies.getJob(rendering.runId) : null;
    if (!job) throw new Error(`Window ${rendering.index + 1} of ${count} lost its Run.`);
    if (chain.stopRequested && ACTIVE.has(job.status) && !job.stopRequested) dependencies.requestStop(job.id);
    if (job.status === "failed" || job.status === "stopped") {
      const reason = job.status === "stopped" ? "Stopped." : job.lastError ?? "The window's Run failed.";
      dependencies.update(chain.chainId, (current) => ({
        status: current.stopRequested || job.status === "stopped" ? "stopped" : "failed",
        windows: current.windows.map((window) => window.index === rendering.index ? { ...window, status: "failed" as const, error: reason } : window),
        error: `Window ${rendering.index + 1} of ${count}: ${reason}`,
      }));
      return "continue";
    }
    if (job.status === "succeeded") {
      const run = dependencies.readRun(job.id);
      if (!run?.output) {
        /* The worker settles before it finishes the Run; a late settlement gets a few reads before it is called lost. */
        grace.count += 1;
        if (grace.count > 3) throw new Error(`Window ${rendering.index + 1} of ${count} finished without an output.`);
        return "wait";
      }
      grace.count = 0;
      const output = { ref: { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder, type: run.output.ref.type ?? "output" }, sha256: run.output.sha256, byteLength: run.output.byteLength };
      dependencies.update(chain.chainId, (current) => ({
        windows: current.windows.map((window) => window.index === rendering.index && window.runId === job.id
          ? { ...window, status: "completed" as const, output, error: null }
          : window),
      }));
      return "continue";
    }
    return "wait";
  }

  const pending = chain.windows.find((window) => window.status === "pending");
  if (pending) {
    if (chain.stopRequested) throw new ChainStopped(`Stopped before window ${pending.index + 1} of ${count}.`);
    /* Cut exactly this window's frames (lossless, with the matching audio), then store the cut by its bytes. */
    const segment = workRef(chain.chainId, `window-${pending.index}.mp4`);
    await dependencies.cut({
      source: cutSource(chain),
      startFrame: pending.startFrame,
      frames: pending.frames,
      fps: { numerator: chain.source.fpsNumerator!, denominator: chain.source.fpsDenominator! },
      output: segment,
    });
    const stored = await dependencies.storeVideo(refToPath(segment), "mp4");
    await fs.rm(refToPath(segment), { force: true });
    let admitted;
    try {
      [admitted] = await dependencies.admit(parseLabRunRequest({
        mode: model.mode,
        packageId: model.packageId,
        expectedRevision: model.expectedRevision,
        prompt: model.prompt,
        inputs: [stored.sha256],
        slotValues: model.slotValues,
        seeds: [model.seed],
      }), {}, {
        /* The one watched window an unmeasured ceiling admits: a first-window-only chain's only window, from its frozen spec. */
        watchedWindow: spec.firstWindowOnly === true && count === 1 && pending.index === 0,
      });
    } catch (error) {
      /* A refusal at the door (a moved revision, the ceiling, the host) ends the chain in its own words; nothing retries. */
      if (error instanceof LabRunAdmissionError) throw new Error(`Window ${pending.index + 1} of ${count} was refused: ${error.message}`);
      throw error;
    }
    const assigned = dependencies.update(chain.chainId, (current) => {
      const entry = current.windows[pending.index];
      if (current.status !== "running" || !entry || entry.status !== "pending"
        || current.windows.some((other) => other.index < pending.index ? other.status !== "completed" : other.status === "rendering")) return null;
      return {
        windows: current.windows.map((window) => window.index === pending.index
          ? { ...window, status: "rendering" as const, runId: admitted.runId, inputSha256: stored.sha256 }
          : window),
      };
    });
    if (!assigned.applied) {
      /*
       * The chain moved under us: a Stop, or a second loop for the same chain
       * (a Resume from another process) that assigned this window first. This
       * Run must not render unowned, so it is stopped; the chain itself is
       * not failed, and the next read of the cursor decides what happens.
       */
      dependencies.requestStop(admitted.runId);
      return "continue";
    }
    return "continue";
  }

  if (chain.windows.some((window) => window.status !== "completed")) throw new Error("A window failed.");
  dependencies.update(chain.chainId, (current) => current.step === "windows"
    ? { step: spec.firstWindowOnly || spec.finalize === "none" ? "finish" : current.windows.length > 1 ? "join" : "master" }
    : null);
  return "continue";
}

async function joinStep(chain: LabChainRecord, dependencies: LabChainDependencies, signal: AbortSignal): Promise<void> {
  const spec = specOf(chain);
  if (!resultOf(chain).join) {
    const output = workRef(chain.chainId, "joined.mkv");
    await fs.rm(refToPath(output), { force: true });
    await dependencies.join({
      windows: chain.windows.map((window) => ({ file: refToPath(window.output!.ref as ComfyRef), startFrame: window.startFrame, frames: window.frames })),
      totalFrames: chain.source.frames!,
      fps: { numerator: chain.source.fpsNumerator!, denominator: chain.source.fpsDenominator! },
      encode: spec.finalize === "master" ? "lossless" : "crf12",
      tenBit: spec.model?.tenBit ?? false,
      output: refToPath(output),
      signal,
    });
    const join = await fileOf(output, dependencies);
    dependencies.update(chain.chainId, (current) => current.step === "join" ? { step: "master", result: merge(current, { join }) } : null);
    return;
  }
  dependencies.update(chain.chainId, (current) => current.step === "join" ? { step: "master" } : null);
}

/** The pictures the finish reads: the join, the one window, or (master only) the source itself. */
function picturesOf(chain: LabChainRecord): ComfyRef {
  const join = resultOf(chain).join;
  if (join) return join.ref as ComfyRef;
  if (specOf(chain).model) return chain.windows[0].output!.ref as ComfyRef;
  return chain.source.input.ref as ComfyRef;
}

async function masterStep(chain: LabChainRecord, dependencies: LabChainDependencies, signal: AbortSignal): Promise<void> {
  const spec = specOf(chain);
  let patch: Partial<LabChainResult>;
  if (spec.finalize === "still-master") {
    const output = outputRef(spec, ".png");
    const still = await dependencies.stillMaster({ source: refToPath(chain.source.input.ref as ComfyRef), geometry: spec.geometry!, output: refToPath(output) });
    const file = await fileOf(output, dependencies);
    patch = { still: { ...file, width: still.width, height: still.height }, playable: { ...file, mediaKind: "image" } };
  } else if (spec.finalize === "master") {
    const master = outputRef(spec, `.master.${spec.output.container}`);
    const proxy = outputRef(spec, ".proxy.mp4");
    /* The audio is the source's own, from the Lab's byte copy of it: never the derived silent track, never a model's round trip. */
    const written = await dependencies.master({
      video: refToPath(picturesOf(chain)),
      audioSource: chain.source.audioCodec === null ? null : refToPath(chain.source.input.ref as ComfyRef),
      audioCodec: chain.source.audioCodec,
      geometry: spec.geometry!,
      master: refToPath(master),
      proxy: refToPath(proxy),
      expectedFrames: spec.firstWindowOnly ? chain.windows[0].frames : chain.source.frames!,
      signal,
    });
    const [masterFile, proxyFile] = await Promise.all([fileOf(master, dependencies), fileOf(proxy, dependencies)]);
    patch = {
      master: {
        ...masterFile,
        argv: written.argv,
        encoder: written.encoder,
        width: written.master.width,
        height: written.master.height,
        frames: written.master.frames,
        pixelFormat: written.master.pixelFormat,
        audioSha256: written.audio.master,
      },
      proxy: { ...proxyFile, argv: written.proxyArgv },
      playable: { ...proxyFile, mediaKind: "video" },
    };
  } else {
    const output = outputRef(spec, `.${spec.output.container}`);
    const remuxed = await dependencies.remux({
      video: refToPath(picturesOf(chain)),
      audio: chain.source.audioCodec === null ? null : refToPath(chain.source.input.ref as ComfyRef),
      output: refToPath(output),
      signal,
    });
    const file = await fileOf(output, dependencies);
    patch = { output: { ...file, argv: remuxed.argv }, playable: { ...file, mediaKind: "video" } };
  }
  dependencies.update(chain.chainId, (current) => current.step === "master" ? { step: "finish", result: merge(current, patch) } : null);
}

async function finishStep(chain: LabChainRecord, dependencies: LabChainDependencies): Promise<void> {
  const spec = specOf(chain);
  const result = resultOf(chain);
  const patch: { -readonly [K in keyof LabChainResult]?: LabChainResult[K] } = {};
  if (spec.firstWindowOnly || spec.finalize === "none") {
    const window = chain.windows[0];
    patch.output = window.output as LabChainFile;
    patch.playable = { ...(window.output as LabChainFile), mediaKind: "video" };
    /*
     * A 10-BIT RESULT IS NOT PLAYED RAW (2026-09-26). The x2 upscaler saves
     * its windows 10-bit (H.264 High 10), which most browsers will not play
     * inline, and a first-window-only run IS the measurement the owner looks
     * at. So it gets the master path's own 8-bit proxy beside it, and the
     * page plays that; the 10-bit window stays the output and the download.
     */
    const windowPath = refToPath(window.output!.ref as ComfyRef);
    const facts = await dependencies.probe(windowPath);
    if (labPixelFormatIsHighBitDepth(facts.pixelFormat)) {
      const proxyRef = outputRef(spec, ".proxy.mp4");
      const written = await dependencies.proxy({ source: windowPath, output: refToPath(proxyRef) });
      const proxyFile = await fileOf(proxyRef, dependencies);
      patch.proxy = { ...proxyFile, argv: written.argv };
      patch.playable = { ...proxyFile, mediaKind: "video" };
    }
  }
  /* THE SOURCE IS UNTOUCHED: its own file and the Lab's copy are re-hashed against what the chain was admitted on. */
  const original = chain.source.original;
  const originalNow = original ? await dependencies.identify(original.ref as ComfyRef).catch(() => null) : null;
  const inputNow = await dependencies.identify(chain.source.input.ref as ComfyRef).catch(() => null);
  const unchanged = inputNow?.sha256 === chain.source.input.sha256 && (!original || originalNow?.sha256 === original.sha256);
  patch.sourceCheck = { originalSha256: originalNow?.sha256 ?? null, inputSha256: inputNow?.sha256 ?? "", unchanged, checkedAt: dependencies.now().toISOString() };
  const playable = patch.playable ?? result.playable;
  const origin = chain.source.origin;
  if (origin.kind === "shot-clip" && original && unchanged && playable && playable.mediaKind === "video" && !spec.firstWindowOnly && !result.candidateId) {
    const created = await dependencies.createCandidate({
      id: chain.chainId,
      projectId: origin.projectId,
      shotId: origin.shotId,
      sourceClip: original.ref as ComfyRef,
      video: playable.ref as ComfyRef,
      prompt: spec.model?.prompt ?? "",
      effectId: chain.tool === "upscale" ? "lab-upscale" : `lab-${spec.model?.engineId ?? chain.engine}`,
      effectLabel: `R&D Lab · ${spec.label}`,
      labChain: { chainId: chain.chainId, sha256: playable.sha256, byteLength: playable.byteLength },
    });
    if (created.outcome !== "diverged") patch.candidateId = created.render.id;
  }
  dependencies.update(chain.chainId, (current) => current.step === "finish" && current.status === "running"
    ? { status: "completed", step: "done", result: merge(current, patch), error: unchanged ? null : "The source changed while the chain ran; its result is kept, but it is not offered to the shot." }
    : null);
}

/* ----------------------------------------------------------------- loop -- */

const WORKERS_KEY = "__zerobandwidthLabChainWorkers";

interface ChainWorker {
  readonly controller: AbortController;
}

function workers(): Map<string, ChainWorker> {
  const g = globalThis as typeof globalThis & { [WORKERS_KEY]?: Map<string, ChainWorker> };
  g[WORKERS_KEY] ??= new Map<string, ChainWorker>();
  return g[WORKERS_KEY];
}

/** Drive one chain until it completes, fails or stops. Safe to call again: the record decides every step. */
export async function runLabChain(chainId: string, overrides: Partial<LabChainDependencies> = {}, signal: AbortSignal = new AbortController().signal): Promise<void> {
  const dependencies = { ...LAB_CHAIN_DEPENDENCIES, ...overrides };
  const grace = { count: 0 };
  for (;;) {
    const chain = dependencies.read(chainId);
    if (!chain || chain.status !== "running") return;
    try {
      if (chain.stopRequested && chain.step !== "windows") throw new ChainStopped("Stopped.");
      if (chain.step === "prepare") await prepare(chain, dependencies, signal);
      else if (chain.step === "windows") {
        if (await advanceWindows(chain, dependencies, grace) === "wait") await dependencies.sleep(dependencies.pollMs);
      } else if (chain.step === "join") await joinStep(chain, dependencies, signal);
      else if (chain.step === "master") await masterStep(chain, dependencies, signal);
      else if (chain.step === "finish") await finishStep(chain, dependencies);
      else return;
    } catch (error) {
      const stopped = error instanceof ChainStopped || signal.aborted || dependencies.read(chainId)?.stopRequested;
      const message = error instanceof Error ? error.message : String(error);
      dependencies.update(chainId, (current) => current.status === "running"
        ? { status: stopped ? "stopped" : "failed", error: stopped ? (error instanceof ChainStopped ? message : "Stopped.") : message }
        : null);
      return;
    }
  }
}

/** Start the chain's loop unless one already runs in this process. */
export function ensureLabChainWorker(chainId: string, overrides: Partial<LabChainDependencies> = {}): Promise<void> {
  const map = workers();
  if (map.has(chainId)) return Promise.resolve();
  const controller = new AbortController();
  map.set(chainId, { controller });
  return runLabChain(chainId, overrides, controller.signal).finally(() => map.delete(chainId));
}

export function labChainWorkerRunning(chainId: string): boolean {
  return workers().has(chainId);
}

/** A window Run settled or failed: wake the chain it belongs to (called from the lab-run adapter). */
export function kickLabChainForRun(runId: string): void {
  const chainId = labChainIdForRun(runId);
  if (chainId) void ensureLabChainWorker(chainId).catch(() => { /* Resume starts it again */ });
}

/**
 * Resume every running chain: called when the server starts (instrumentation),
 * so a chain a restart interrupted carries on at its cursor instead of sitting
 * stalled until someone presses Resume. Never throws; a chain table that does
 * not exist yet has nothing to resume.
 */
export function ensureLabChainWorkers(overrides: Partial<LabChainDependencies> & { readonly list?: typeof listRunningLabChains } = {}): readonly string[] {
  try {
    const ids = (overrides.list ?? listRunningLabChains)().map((chain) => chain.chainId);
    for (const id of ids) void ensureLabChainWorker(id, overrides).catch((error) => { console.error(`[lab-chain] resume ${id}:`, error); });
    return ids;
  } catch (error) {
    console.error("[lab-chain] resume:", error);
    return [];
  }
}

/** Stop a chain: no further window starts, the active window's Run is asked to stop, and a CPU step is aborted. */
export function stopLabChain(chainId: string, overrides: Partial<LabChainDependencies> = {}): LabChainRecord | null {
  const dependencies = { ...LAB_CHAIN_DEPENDENCIES, ...overrides };
  const updated = dependencies.update(chainId, (current) => current.status === "running" && !current.stopRequested ? { stopRequested: true } : null);
  const chain = updated.chain;
  if (!chain || chain.status !== "running") return chain;
  const active = chain.windows.find((window) => window.status === "rendering");
  const job = active?.runId ? dependencies.getJob(active.runId) : null;
  if (job && ACTIVE.has(job.status)) dependencies.requestStop(job.id);
  const worker = workers().get(chainId);
  if (worker && !(job && ACTIVE.has(job.status))) worker.controller.abort();
  /* Nothing is driving it (a restart) and nothing is rendering: it stops now. */
  if (!worker) void ensureLabChainWorker(chainId, overrides).catch(() => undefined);
  return dependencies.read(chainId);
}

/** Carry on a chain nothing is driving (after a restart). Starts nothing the cursor does not call for. */
export function resumeLabChain(chainId: string, overrides: Partial<LabChainDependencies> = {}): LabChainRecord | null {
  const dependencies = { ...LAB_CHAIN_DEPENDENCIES, ...overrides };
  const chain = dependencies.read(chainId);
  if (chain?.status === "running") void ensureLabChainWorker(chainId, overrides).catch(() => undefined);
  return chain;
}

/* ----------------------------------------------------------------- view -- */

function windowActive(window: LabChainWindow, jobs: typeof getJob): boolean {
  const job = window.runId ? jobs(window.runId) : null;
  return Boolean(job && ACTIVE.has(job.status));
}

/** The page's view of a chain: its plan, its windows, what it made, and whether nothing is driving it. */
export function labChainView(chain: LabChainRecord, jobs: typeof getJob = getJob, running: (chainId: string) => boolean = labChainWorkerRunning): LabChainView {
  const spec = specOf(chain);
  const origin = chain.source.origin;
  const sourceLabel = origin.kind === "upload" ? `upload ${chain.source.input.sha256.slice(0, 8)}`
    : origin.kind === "lab-run" ? `Lab Run ${origin.runId.slice(0, 8)}`
      : origin.kind === "shot-clip" ? `${origin.projectName} · ${origin.shotLabel}`
        : `${origin.projectName} · export`;
  return {
    chainId: chain.chainId,
    tool: chain.tool,
    engine: chain.engine,
    status: chain.status,
    step: chain.step,
    stopRequested: chain.stopRequested,
    label: spec.label,
    sourceLabel,
    sourceKind: origin.kind,
    source: {
      ref: chain.source.input.ref as LabChainFile["ref"],
      sha256: chain.source.input.sha256,
      mediaKind: chain.source.input.mediaKind,
      width: chain.source.width,
      height: chain.source.height,
      frames: chain.source.frames,
    },
    spec,
    windows: chain.windows.map((window) => ({ index: window.index, startFrame: window.startFrame, frames: window.frames, status: window.status, runId: window.runId, error: window.error })),
    windowsDone: chain.windows.filter((window) => window.status === "completed").length,
    result: resultOf(chain),
    error: chain.error,
    stalled: chain.status === "running" && !running(chain.chainId) && !chain.windows.some((window) => windowActive(window, jobs)),
    createdAt: chain.createdAt,
    updatedAt: chain.updatedAt,
  };
}
