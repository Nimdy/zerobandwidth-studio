import "server-only";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { ltx25IcLoraPackageById } from "@/lib/comfy/ltx25-ic-lora-packages";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  requestStopJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import {
  assignLtxClipCandidateWindowRun,
  commitLtxClipCandidateJoin,
  failLtxClipCandidateWindow,
  failLtxClipCandidateWindowed,
  getRenderById,
  type IngredientsRender,
  type LtxClipCandidateWindows,
} from "@/lib/projects/ingredients-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import { cutClipEffectWindow, joinClipEffectWindows } from "@/lib/projects/shot-clip-effect-media";
import {
  discardUnregisteredWorkflowPackageRunInput,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { assertWorkflowPackageJobPayloadMatchesCompilationModelManifest } from "@/lib/projects/workflow-package-job-contract";
import { clipEffect, clipEffectHardwareRefusal, clipEffectPackageIds, type ClipEffect } from "@/lib/projects/clip-effects";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { clipEffectWindowOverlap } from "@/lib/projects/clip-effect-windows";
import {
  SHOT_CLIP_EFFECT_INPUT_ORDINAL,
  SHOT_CLIP_EFFECT_INPUT_ROLE,
  SHOT_CLIP_EFFECT_RESOURCE_TYPE,
  createShotClipEffectPayload,
  shotClipEffectInputExtension,
  shotClipEffectRunPackageId,
  shotClipEffectSourceSnapshot,
} from "@/lib/projects/shot-clip-effect-workflow-package-contract";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * THE WINDOW ORCHESTRATOR (2026-09-14): a long clip's effect, one window at a
 * time, through the same guarded path as every other GPU Run.
 *
 * The candidate record is the durable cursor. For the first window not yet
 * finished, the orchestrator cuts that window out of the shot's clip (exact
 * frames, lossless), freezes the cut into a Run-owned input, and admits one
 * receipted Workflow Package Run for it: project and Shot scoped at the clip
 * stage, with the candidate as its ledger resource. The ledger allows one
 * active Run per candidate and one per Shot, and the record gives a window its
 * Run only when every earlier window has finished. The durable GPU worker and
 * the residency guardian run it; its adapter settles or fails the window.
 * When every window has finished, the orchestrator joins them and records the
 * joined clip, and the candidate is complete. The Shot is never touched.
 *
 * Nothing here decides memory. The window length is the measured one-pass
 * ceiling at the chosen size, fixed when the candidate was admitted.
 *
 * The loop lives in the Next process, like the render batch. A settled or
 * failed window wakes it again from the worker, so a restart between windows
 * resumes on the next window's settlement; a restart that leaves nothing
 * running shows the candidate as stalled, and Resume starts the loop.
 */

export interface ClipEffectWindowsDependencies {
  getCandidate: typeof getRenderById;
  identify: typeof identifyLocalArtifact;
  cut: typeof cutClipEffectWindow;
  join: typeof joinClipEffectWindows;
  compile: typeof compileWorkflowPackage;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInput: typeof discardUnregisteredWorkflowPackageRunInput;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  requestStop: typeof requestStopJob;
  assignWindow: typeof assignLtxClipCandidateWindowRun;
  failWindow: typeof failLtxClipCandidateWindow;
  failWindowed: typeof failLtxClipCandidateWindowed;
  commitJoin: typeof commitLtxClipCandidateJoin;
  ensureWorker(): void;
  hardwareProfileId(): string;
  newRunId(): string;
  sleep(ms: number): Promise<void>;
  pollMs: number;
}

export const CLIP_EFFECT_WINDOWS_DEPENDENCIES: ClipEffectWindowsDependencies = {
  getCandidate: getRenderById,
  identify: identifyLocalArtifact,
  cut: cutClipEffectWindow,
  join: joinClipEffectWindows,
  compile: compileWorkflowPackage,
  stageInput: stageWorkflowPackageRunInput,
  discardInput: discardUnregisteredWorkflowPackageRunInput,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  createAdmitting: createWorkflowPackageJobAdmitting,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  getJob,
  requestStop: requestStopJob,
  assignWindow: assignLtxClipCandidateWindowRun,
  failWindow: failLtxClipCandidateWindow,
  failWindowed: failLtxClipCandidateWindowed,
  commitJoin: commitLtxClipCandidateJoin,
  ensureWorker: ensureGpuJobWorker,
  hardwareProfileId: () => currentRuntimePolicy().id,
  newRunId: () => randomUUID(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollMs: 5_000,
};

export const CLIP_EFFECT_JOIN_RECIPE = "clip-effect-join@1";

const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);

type Windowed = IngredientsRender & { windows: LtxClipCandidateWindows };

function windowed(record: IngredientsRender | null): record is Windowed {
  return Boolean(record && record.lane === "ltx-clip-candidate" && record.windows);
}

function wholeClipIdentity(record: Windowed) {
  const clip = record.sourceClip!;
  return {
    filename: clip.filename,
    subfolder: clip.subfolder ?? "",
    type: clip.type ?? "output",
    clipRunId: record.windows.clipRunId,
    sha256: record.windows.clipSha256,
    byteLength: record.windows.clipByteLength,
    extension: shotClipEffectInputExtension(clip.filename),
  };
}

function windowsFolder(record: Windowed): string {
  return `${path.posix.dirname(record.windows.outputPrefix)}/clip-effect-windows/${record.id}`;
}

export type ClipEffectWindowAdmission = "admitted" | "busy";

/** The package an earlier window's Run executed, read from its own frozen snapshot; null when it cannot be read. */
function packageExecutedBy(job: JobRecord | null): string | null {
  const resource = (job?.payload as { resource?: { sourceSnapshot?: unknown } } | undefined)?.resource;
  try {
    return shotClipEffectSourceSnapshot(resource?.sourceSnapshot).packageId;
  } catch {
    return null;
  }
}

/**
 * THE ONE PACKAGE EVERY WINDOW OF A CANDIDATE EXECUTES (2026-09-26).
 *
 * The effect's first graph and its CRF-12 master encode are both valid for a
 * window, so asking the machine again per window let a Next restart with the
 * encode switch flipped — or a deploy while a candidate sat stalled, then
 * Resume — join CRF-12 and CRF-23 windows into ONE clip. The candidate
 * records the package when it is admitted and every window takes that. A
 * candidate recorded before it was frozen takes whatever its first admitted
 * window's Run executed, and one whose earlier Run cannot say fails rather than
 * guess. Only a candidate with no window admitted yet asks the machine.
 */
function candidateWindowPackageId(record: Windowed, effect: ClipEffect, dependencies: ClipEffectWindowsDependencies): string {
  const allowed = clipEffectPackageIds(effect);
  const frozen = record.windows.packageId;
  if (frozen !== undefined) {
    if (!allowed.includes(frozen)) throw new Error("This effect's recorded Workflow Package is not one of its own; start it again.");
    return frozen;
  }
  const admitted = record.windows.entries.find((entry) => entry.runId);
  if (admitted) {
    const executed = packageExecutedBy(dependencies.getJob(admitted.runId!));
    if (!executed || !allowed.includes(executed)) {
      throw new Error(`Window ${admitted.index + 1}'s Run no longer says which Workflow Package it executed, so a later window could disagree with it; start the effect again.`);
    }
    return executed;
  }
  return shotClipEffectRunPackageId(effect.id, dependencies.hardwareProfileId());
}

/** Cut window `index`, freeze it, and admit its one Run. Throws with a reason the candidate fails with. */
export async function admitClipEffectWindow(
  candidateId: string,
  index: number,
  overrides: Partial<ClipEffectWindowsDependencies> = {},
): Promise<ClipEffectWindowAdmission> {
  const dependencies = { ...CLIP_EFFECT_WINDOWS_DEPENDENCIES, ...overrides };
  const record = await dependencies.getCandidate(candidateId);
  if (!windowed(record) || record.status !== "rendering") throw new Error("The candidate is no longer rendering.");
  const entry = record.windows.entries[index];
  if (!entry || entry.status !== "pending") return "busy";
  const count = record.windows.entries.length;
  const refusal = clipEffectHardwareRefusal(record.effectId, dependencies.hardwareProfileId());
  if (refusal) throw new Error(refusal);
  const effect = clipEffect(record.effectId)!;

  /* THE WHOLE CLIP, by the bytes the candidate was admitted on. */
  const whole = await dependencies.identify(record.sourceClip!);
  if (whole.sha256 !== record.windows.clipSha256 || whole.byteLength !== record.windows.clipByteLength) {
    throw new Error("The shot's clip changed since this effect started; start it again.");
  }

  const segment: ComfyRef = { filename: `window-${index}.mp4`, subfolder: windowsFolder(record), type: "output" };
  await dependencies.cut({
    source: record.sourceClip!,
    startFrame: entry.startFrame,
    frames: entry.frames,
    fps: { numerator: record.windows.fpsNumerator, denominator: record.windows.fpsDenominator },
    output: segment,
  });
  const cut = await dependencies.identify(segment);

  const runId = dependencies.newRunId();
  const plan = record.windows.entries.map((e) => ({ index: e.index, startFrame: e.startFrame, frames: e.frames }));
  const runPackageId = candidateWindowPackageId(record, effect, dependencies);
  const source = shotClipEffectSourceSnapshot({
    projectId: record.projectId,
    shotId: record.shotId,
    candidateId: record.id,
    effectId: record.effectId,
    packageId: runPackageId,
    sourceClip: { filename: segment.filename, subfolder: segment.subfolder, type: "output", clipRunId: null, sha256: cut.sha256, byteLength: cut.byteLength, extension: "mp4" },
    instruction: record.prompt,
    seed: record.seed,
    shortSide: record.windows.shortSide,
    loraStrength: record.windows.loraStrength,
    outputPrefix: `${record.windows.outputPrefix}_w${index}`,
    window: {
      index,
      count,
      startFrame: entry.startFrame,
      frames: entry.frames,
      overlapFrames: clipEffectWindowOverlap(plan, index),
      clip: wholeClipIdentity(record),
    },
  });
  const payload = createShotClipEffectPayload(source, runId);
  const pkg = ltx25IcLoraPackageById(runPackageId)!;
  const compilation = await dependencies.compile({ artifactId: pkg.packageId, expectedRevisionId: pkg.revisionId, bindings: payload.bindings });
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);

  const staged = await dependencies.stageInput({
    runId,
    role: SHOT_CLIP_EFFECT_INPUT_ROLE,
    ordinal: SHOT_CLIP_EFFECT_INPUT_ORDINAL,
    mediaKind: "video",
    sourcePath: refToPath(segment),
    extension: "mp4",
    expectedSource: { sha256: cut.sha256, byteLength: cut.byteLength },
  });

  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: runId,
      resourceType: SHOT_CLIP_EFFECT_RESOURCE_TYPE,
      resourceId: record.id,
      projectId: record.projectId!,
      shotId: record.shotId!,
      stage: "clip",
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          preparedInputArtifacts: [{
            role: staged.role,
            mediaKind: staged.mediaKind,
            cardinality: "one" as const,
            slotId: "sourceVideo",
            artifact: { sha256: staged.sha256, byteLength: staged.byteLength, locator: staged.locator },
          }],
        });
        dependencies.registerInputBundle({ prepared: [staged], receiptEvents: receipt.events });
        return receipt;
      },
    });
  } catch (error) {
    try { await dependencies.discardInput(staged); } catch { /* an orphaned input is swept by recovery */ }
    /* Another Run owns the candidate or the Shot right now: wait for it rather than fail. */
    if (error instanceof Error && (error.message.includes("ACTIVE_JOB_EXISTS") || error.message.includes("MAINTENANCE_IN_PROGRESS"))) return "busy";
    throw error;
  }

  const identity = { id: job.id, resourceType: SHOT_CLIP_EFFECT_RESOURCE_TYPE, resourceId: record.id };
  const assigned = await dependencies.assignWindow({ id: record.id, index, runId: job.id });
  if (assigned.outcome !== "applied" && assigned.outcome !== "already") {
    dependencies.failAdmission(identity, `Window ${index + 1} of ${count} is no longer waiting for a Run.`);
    return "busy";
  }
  if (!dependencies.activate(identity)) {
    const replay = dependencies.getJob(job.id);
    if (!replay || !ACTIVE.has(replay.status) || replay.status === "admitting") {
      const reason = `Window ${index + 1} of ${count} could not start its Run.`;
      await dependencies.failWindow({ id: record.id, index, runId: job.id, reason });
      dependencies.failAdmission(identity, reason);
      throw new Error(reason);
    }
  }
  try { dependencies.ensureWorker(); } catch { /* durable queue ownership is authoritative */ }
  return "admitted";
}

/** Drive one windowed candidate until it completes, fails or stops. Safe to call again: the record decides every step. */
export async function runClipEffectWindows(
  candidateId: string,
  overrides: Partial<ClipEffectWindowsDependencies> = {},
): Promise<void> {
  const dependencies = { ...CLIP_EFFECT_WINDOWS_DEPENDENCIES, ...overrides };
  let settleGrace = 0;
  for (;;) {
    const record = await dependencies.getCandidate(candidateId);
    if (!windowed(record) || record.status !== "rendering") return;
    const { entries, stopRequested } = record.windows;
    const count = entries.length;

    const rendering = entries.find((entry) => entry.status === "rendering");
    if (rendering) {
      const job = rendering.runId ? dependencies.getJob(rendering.runId) : null;
      if (!job) {
        await dependencies.failWindowed({ id: candidateId, reason: `Window ${rendering.index + 1} of ${count} lost its Run.` });
        return;
      }
      if (stopRequested && ACTIVE.has(job.status) && !job.stopRequested) dependencies.requestStop(job.id);
      if (job.status === "failed" || job.status === "stopped") {
        await dependencies.failWindow({
          id: candidateId,
          index: rendering.index,
          runId: job.id,
          reason: job.status === "stopped" ? "Stopped." : job.lastError ?? "The window's Run failed.",
        });
        return;
      }
      if (job.status === "succeeded") {
        /* The worker settles the window before it finishes the Run; give a late settlement a few reads before calling it lost. */
        settleGrace += 1;
        if (settleGrace > 3) {
          await dependencies.failWindowed({ id: candidateId, reason: `Window ${rendering.index + 1} of ${count} finished without settling its clip.` });
          return;
        }
      }
      await dependencies.sleep(dependencies.pollMs);
      continue;
    }
    settleGrace = 0;

    const pending = entries.find((entry) => entry.status === "pending");
    if (pending) {
      if (stopRequested) {
        await dependencies.failWindowed({ id: candidateId, reason: `Stopped before window ${pending.index + 1} of ${count}.` });
        return;
      }
      let outcome: ClipEffectWindowAdmission;
      try {
        outcome = await admitClipEffectWindow(candidateId, pending.index, dependencies);
      } catch (error) {
        await dependencies.failWindowed({
          id: candidateId,
          reason: `Window ${pending.index + 1} of ${count} could not start: ${error instanceof Error ? error.message : "unknown error"}`,
        });
        return;
      }
      if (outcome === "busy") await dependencies.sleep(dependencies.pollMs);
      continue;
    }

    if (entries.some((entry) => entry.status !== "completed")) return;
    /* EVERY WINDOW FINISHED: join them into one clip, its audio the shot's own. */
    try {
      const output: ComfyRef = { filename: "joined.mp4", subfolder: windowsFolder(record), type: "output" };
      await dependencies.join({
        windows: entries.map((entry) => ({ video: entry.video!, startFrame: entry.startFrame, frames: entry.frames })),
        totalFrames: record.windows.totalFrames,
        fps: { numerator: record.windows.fpsNumerator, denominator: record.windows.fpsDenominator },
        audioSource: record.sourceClip!,
        output,
      });
      const joined = await dependencies.identify(output);
      await dependencies.commitJoin({ id: candidateId, join: { output, sha256: joined.sha256, byteLength: joined.byteLength, recipe: CLIP_EFFECT_JOIN_RECIPE } });
    } catch (error) {
      await dependencies.failWindowed({ id: candidateId, reason: `The windows could not be joined: ${error instanceof Error ? error.message : "unknown error"}` });
    }
    return;
  }
}

const WORKERS_KEY = "__zerobandwidthClipEffectWindowWorkers";

function workers(): Set<string> {
  const g = globalThis as typeof globalThis & { [WORKERS_KEY]?: Set<string> };
  g[WORKERS_KEY] ??= new Set<string>();
  return g[WORKERS_KEY];
}

/** Start the candidate's orchestrator unless one already runs in this process. */
export function ensureClipEffectWindowsWorker(candidateId: string, overrides: Partial<ClipEffectWindowsDependencies> = {}): Promise<void> {
  const set = workers();
  if (set.has(candidateId)) return Promise.resolve();
  set.add(candidateId);
  return runClipEffectWindows(candidateId, overrides).finally(() => set.delete(candidateId));
}

export function clipEffectWindowsWorkerRunning(candidateId: string): boolean {
  return workers().has(candidateId);
}
