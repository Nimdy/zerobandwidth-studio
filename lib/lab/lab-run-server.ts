import "server-only";

import { randomUUID } from "node:crypto";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  activateWorkflowPackageJob,
  createWorkflowPackageJobAdmitting,
  failWorkflowPackageJobAdmission,
  getJob,
  type JobRecord,
} from "@/lib/projects/gpu-job-store";
import { ensureGpuJobWorker } from "@/lib/projects/render-job-server";
import {
  assertWorkflowPackageJobPayloadMatchesCompilationModelManifest,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  discardUnregisteredWorkflowPackageRunInputBundle,
  registerWorkflowPackageRunInputBundleInCurrentTransaction,
  stageWorkflowPackageRunInput,
} from "@/lib/projects/workflow-package-run-inputs";
import { prepareWorkflowPackageGenerationReceipt } from "@/lib/receipts/workflow-package";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { LAB_MODES, labLtxFrameCount, resolveLabSlotValues, type LabLatentCeiling, type LabModeId } from "@/lib/lab/lab-modes";
import { labPackageBinding, labPackageHouseValues, type LabPackageBinding } from "@/lib/lab/lab-package-bindings";
import { labEvenLatent, labLatentFrames, labLatentPositions } from "@/lib/lab/lab-windows";
import { planLabRetake } from "@/lib/lab/lab-retake";
import { labMultishotStartSlotId, planLabMultishot } from "@/lib/lab/lab-multishot";
import { planLabExtend } from "@/lib/lab/lab-extend";
import { probeLabVideo } from "@/lib/lab/lab-media-server";
import { probeAudioSeconds } from "@/lib/comfy/ffmpeg";
import { ltxAudioSliceRefusal } from "@/lib/projects/project-song";
import {
  LAB_RUN_RESOURCE_TYPE,
  LabRunContractError,
  createLabRunPayload,
  labRunBindingDrift,
  labRunBindingDriftText,
  labRunInputPlans,
  labRunKnobDifferences,
  labRunModelManifest,
  labRunSourceOf,
  labRunSourceSha256,
  parseLabRunSourceSnapshot,
  type LabRunRelation,
  type LabRunRequest,
  type LabRunSourceSnapshot,
} from "@/lib/lab/lab-run-contract";
import { resolveLabInput } from "@/lib/lab/lab-inputs-server";
import { insertLabRunInCurrentTransaction } from "@/lib/lab/lab-store";
import { ADAPTER_STATES_FOR_NEW_RUNS, adapterShaFromLoraName, adapterTriggerRefusal } from "@/lib/adapters/adapter-registry";
import { readAdapter } from "@/lib/adapters/adapter-store";
import { RESEARCH_LAB_MODE, researchLabAdmissionRefusal } from "@/lib/lab/lab-research-runs";
import { RESEARCH_LAB_DOORS } from "@/lib/research/lab-extensions";

/**
 * ADMISSION FOR R&D LAB RUNS.
 *
 * The Style Preview saga, copied (its header counts the copies; this is the
 * twelfth) rather than extracted, for the reason that header gives: every lane
 * carrying it is a hashed surface. Compile the exact revision, prove the
 * compiled model manifest is the payload's, freeze the input bytes into the
 * Run's own lease, create the durable Run with its receipt, its input bundle,
 * its curation row and its lineage edge in ONE transaction, activate, and
 * kick the one worker. There is no second claim loop and no GPU call here:
 * the worker, the residency guardian and the heavy-work lock do that, and a
 * guardian refusal fails the Run with its reason (nothing re-admits it).
 *
 * The saga does not branch on mode. A new mode is a `LAB_MODES` entry and its
 * packages in the catalog; `admitLabRuns` binds whatever the registry names.
 *
 * NOTHING IS COMPOSED. This file imports no Director, no still-direction
 * composer, no character, location, item, style or negative-preset code
 * (tests/lab-purity.test.mjs reads the imports). The prompt slot receives the
 * request's bytes.
 */

export class LabRunAdmissionError extends Error {
  readonly code: "invalid-request" | "not-found" | "source-conflict" | "host-refused" | "package-unavailable" | "admission-held" | "internal";
  readonly status: number;
  readonly runId: string | null;

  constructor(input: { code: LabRunAdmissionError["code"]; message: string; status: number; runId?: string | null; cause?: unknown }) {
    super(input.message, input.cause ? { cause: input.cause } : undefined);
    this.name = "LabRunAdmissionError";
    this.code = input.code;
    this.status = input.status;
    this.runId = input.runId ?? null;
  }
}

export interface LabRunAdmission {
  readonly runId: string;
  readonly status: JobRecord["status"];
  readonly seed: number;
  readonly packageId: string;
}

export interface LabRunAdmissionDependencies {
  compile: typeof compileWorkflowPackage;
  resolveInput: typeof resolveLabInput;
  /** Reads an input clip's size and frame count, for the latent ceiling. */
  probeVideo: typeof probeLabVideo;
  /** Reads a song's decoded length, for the audio-to-video slice (the measure the project song uses). */
  probeAudioSeconds: typeof probeAudioSeconds;
  stageInput: typeof stageWorkflowPackageRunInput;
  discardInputs: typeof discardUnregisteredWorkflowPackageRunInputBundle;
  createAdmitting: typeof createWorkflowPackageJobAdmitting;
  prepareReceipt: typeof prepareWorkflowPackageGenerationReceipt;
  registerInputBundle: typeof registerWorkflowPackageRunInputBundleInCurrentTransaction;
  insertLabRun: typeof insertLabRunInCurrentTransaction;
  packageBinding: typeof labPackageBinding;
  /** Reads a registered adapter by its SHA-256 (lib/adapters/adapter-store.ts). */
  readAdapter: typeof readAdapter;
  activate: typeof activateWorkflowPackageJob;
  failAdmission: typeof failWorkflowPackageJobAdmission;
  getJob: typeof getJob;
  ensureWorker(): void;
  randomUuid(): string;
  hardwareProfileId(): string;
  now(): Date;
  /** The latent ceiling a mode admits under, and whether it has been measured (lib/lab/lab-modes.ts). */
  latentCeiling(mode: LabModeId): LabLatentCeiling | undefined;
}

/**
 * Who is admitting, where it matters. Only the Lab's own chain sets it, and
 * only from its frozen spec; `POST /api/lab/runs` parses a closed intent that
 * has no field for it.
 */
export interface LabRunAdmissionScope {
  /**
   * This is the ONE window of a first-window-only chain: the watched
   * measurement an unmeasured ceiling admits (and the only thing it admits).
   */
  readonly watchedWindow?: boolean;
}

const DEFAULTS: LabRunAdmissionDependencies = {
  compile: compileWorkflowPackage,
  resolveInput: resolveLabInput,
  probeVideo: probeLabVideo,
  probeAudioSeconds,
  stageInput: stageWorkflowPackageRunInput,
  discardInputs: discardUnregisteredWorkflowPackageRunInputBundle,
  createAdmitting: createWorkflowPackageJobAdmitting,
  prepareReceipt: prepareWorkflowPackageGenerationReceipt,
  registerInputBundle: registerWorkflowPackageRunInputBundleInCurrentTransaction,
  insertLabRun: insertLabRunInCurrentTransaction,
  packageBinding: labPackageBinding,
  readAdapter,
  activate: activateWorkflowPackageJob,
  failAdmission: failWorkflowPackageJobAdmission,
  getJob,
  ensureWorker: ensureGpuJobWorker,
  randomUuid: randomUUID,
  hardwareProfileId: () => currentRuntimePolicy().id,
  now: () => new Date(),
  latentCeiling: (mode) => LAB_MODES[mode].latentCeiling,
};

function fail(code: LabRunAdmissionError["code"], message: string, status: number, runId?: string | null, cause?: unknown): never {
  throw new LabRunAdmissionError({ code, message, status, runId, cause });
}

function kick(dependencies: LabRunAdmissionDependencies): void {
  try { dependencies.ensureWorker(); } catch { /* the durable Run is the recovery cursor */ }
}

/** The parent a variant or reproduction names, read from its immutable payload. */
function parentSource(parentRunId: string, dependencies: LabRunAdmissionDependencies): LabRunSourceSnapshot {
  const parent = dependencies.getJob(parentRunId);
  if (!parent || parent.kind !== "workflow-package" || parent.resourceType !== LAB_RUN_RESOURCE_TYPE) {
    fail("not-found", `No Lab Run ${parentRunId}.`, 404);
  }
  let source: LabRunSourceSnapshot;
  try {
    source = parseLabRunSourceSnapshot((parent.payload as { resource?: { sourceSnapshot?: unknown } }).resource?.sourceSnapshot);
  } catch (error) {
    fail("source-conflict", `Lab Run ${parentRunId} carries no readable source: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }
  refuseBindingDrift(parent, "Change one thing refuses");
  return source;
}

/**
 * THE PARENT'S BINDINGS, NOT TODAY'S DERIVATION OF THEM (2026-09-26). A
 * variant, a reproduction and a ladder's control are all built by rebuilding
 * the parent's SOURCE with today's code, and derived slots (the keyframe
 * resize) are recomputed rather than copied. So when today's code would bind
 * the parent's own source differently from what the parent actually bound,
 * the child would run a graph the parent never ran while its lineage edge
 * says "the same recipe" or "one thing changed". Refused by name, with the
 * slot, the value the parent bound and the value that would bind now.
 */
function refuseBindingDrift(parent: JobRecord, verb: string): void {
  let drift;
  try {
    drift = labRunBindingDrift(parseWorkflowPackageJobPayload(parent.payload));
  } catch (error) {
    fail(
      "source-conflict",
      `${verb}: Lab Run ${parent.id.slice(0, 8)}'s recipe no longer binds as it did (${error instanceof Error ? error.message : String(error)}); the Lab never substitutes a setting.`,
      409,
      null,
      error,
    );
  }
  if (drift.length > 0) {
    fail(
      "source-conflict",
      `${verb}: ${labRunBindingDriftText(drift)}. Lab Run ${parent.id.slice(0, 8)} rendered with the first value; rebuilt today its recipe binds the second, which would be a different graph under the same name. The Lab never substitutes a setting.`,
      409,
    );
  }
}

interface PlannedRun {
  readonly source: LabRunSourceSnapshot;
  readonly inputs: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[];
  /** Curation tags for the lab_runs row only (never the source, payload, receipt or graph). */
  readonly tags?: readonly string[];
}

/**
 * WHAT A REQUEST ADDS BESIDE ITS CLOSED INTENT: curation only. `POST
 * /api/lab/runs` takes `tags` next to the intent so a script can tag its test
 * renders "test" as it makes them, instead of cluttering the artist's Runs
 * untagged (owner, 2026-09-28). They are written to the curation row alone.
 */
export interface LabRunCuration {
  readonly tags?: readonly string[];
}

/**
 * THE LATENT CEILING, AT THE DOOR (2026-09-26). A clip input is one guide in
 * one pass, and 24,990 latent positions froze the DGX Spark (2026-09-14). So
 * every clip a Lab Run conditions on is probed here, before anything is
 * compiled or staged, and refused BY NAME when one pass at the requested size
 * would pass its mode's ceiling (its positions, and its window length where
 * the ceiling carries one), or when the x2 rearrange would get an odd
 * latent side (the crash measured at 544). A direct POST to /api/lab/runs
 * cannot go around this: the tools cut long clips into windows that fit, and
 * this is where "fit" is enforced. Reproduce passes through here too, so a
 * lowered ceiling also bounds a re-run.
 */
async function refuseClipsPastCeiling(
  source: LabRunSourceSnapshot,
  binding: LabPackageBinding,
  files: PlannedRun["inputs"],
  dependencies: LabRunAdmissionDependencies,
): Promise<void> {
  /* A retake and an extend read their clip at the clip's own size; their doors are refuseRetakeOutsideClip and refuseExtendOutsideClip. */
  /* A research view generator's clip is held to its adapter's own door (refuseResearchOutsideAdapter). */
  if (binding.engine.inputMediaKind !== "video" || binding.engine.retake || binding.engine.extend || binding.engine.research) return;
  const mode = LAB_MODES[source.mode];
  const latentCeiling = dependencies.latentCeiling(source.mode);
  const shortSide = source.slotValues.shortSide;
  if (!latentCeiling || typeof shortSide !== "number") {
    fail("source-conflict", `${binding.displayName} conditions on a clip, and the Lab has no latent ceiling for it; nothing is admitted without one.`, 409);
  }
  const ceiling = latentCeiling.positions;
  for (const [index, file] of files.entries()) {
    let clip;
    try {
      clip = await dependencies.probeVideo(file.path);
    } catch (error) {
      fail("source-conflict", `Input ${index + 1} could not be read as a clip: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
    }
    if (binding.engine.evenLatent && !labEvenLatent(clip, shortSide)) {
      fail(
        "invalid-request",
        `${binding.displayName} at ${shortSide}px would give this ${clip.width}x${clip.height} clip an odd latent side, which its x2 rearrange cannot take (it crashed at 544 on 2026-09-21). Choose another size.`,
        400,
      );
    }
    const positions = labLatentPositions(clip, shortSide);
    if (positions > ceiling) {
      fail(
        "invalid-request",
        `Input ${index + 1} is ${clip.frames} frames at ${clip.width}x${clip.height}: one pass at ${shortSide}px denoises ${positions.toLocaleString("en-US")} latent positions, past the ${ceiling.toLocaleString("en-US")}-position ceiling (${latentCeiling.status}). A longer clip is cut into windows by the ${mode.label} tool; nothing larger is admitted.`,
        400,
      );
    }
    /*
     * THE WATCHED WINDOW'S LENGTH TOO (2026-09-26). Positions alone admitted a
     * 121-frame 2496x1408 window (16 latent frames, one temporal decode tile,
     * more decoded pixels than the one window watched) under the x2 ceiling
     * set by a 49-frame window. A ceiling that carries a length bounds it.
     */
    if (latentCeiling.frames !== undefined && labLatentFrames(clip.frames) > labLatentFrames(latentCeiling.frames)) {
      fail(
        "invalid-request",
        `Input ${index + 1} is ${clip.frames} frames at ${clip.width}x${clip.height}: one pass would hold ${labLatentFrames(clip.frames)} latent frames, longer than the ${latentCeiling.frames}-frame window (${labLatentFrames(latentCeiling.frames)} latent frames) the ceiling was set by (${latentCeiling.status}). A longer clip is cut into windows by the ${mode.label} tool; nothing longer is admitted.`,
        400,
      );
    }
  }
}

/**
 * A RETAKE'S STRETCH, AT THE DOOR (2026-11-20). An engine marked `retake`
 * regenerates one stretch of its one clip in one pass over the WHOLE clip at
 * the clip's own size, so the clip is probed here, before anything is compiled
 * or staged, and the Run is refused by name unless `planLabRetake` accepts it:
 * the clip on LTX's grid (8n+1 frames, sides multiples of 32, at least 73
 * frames, at most 20 s), the whole clip under the full-size ceiling, and the
 * stretch inside the clip, at least 2 s, at most 505 frames and holding a
 * whole latent frame of pictures when pictures are retaken. The page asks the
 * same function, so a direct POST, a Reproduce and a ladder's cell meet the
 * rule the page showed. Nothing is clamped: a stretch past the clip is
 * refused, never shortened.
 */
async function refuseRetakeOutsideClip(
  source: LabRunSourceSnapshot,
  binding: LabPackageBinding,
  files: PlannedRun["inputs"],
  dependencies: LabRunAdmissionDependencies,
): Promise<void> {
  if (!binding.engine.retake) return;
  const ceiling = dependencies.latentCeiling(source.mode);
  if (!ceiling) {
    fail("source-conflict", `${binding.displayName} reads a whole clip at its own size, and the Lab has no ceiling for it; nothing is admitted without one.`, 409);
  }
  if (files.length !== 1) fail("invalid-request", `${binding.displayName} retakes a stretch of exactly one clip.`, 400);
  let clip;
  try {
    clip = await dependencies.probeVideo(files[0].path);
  } catch (error) {
    fail("source-conflict", `The clip could not be read: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }
  const planned = planLabRetake(
    { width: clip.width, height: clip.height, frames: clip.frames, fps: clip.fps, hasAudio: clip.audioCodec !== null },
    { startSeconds: source.slotValues.startSeconds, endSeconds: source.slotValues.endSeconds, mode: source.slotValues.retakeMode },
    ceiling.positions,
  );
  if ("refusal" in planned) fail("invalid-request", planned.refusal, 400);
}

/**
 * AN EXTEND'S TWO CHOICES, AT THE DOOR (2026-11-20). An engine marked
 * `extend` reads its one clip's last seconds and adds new ones in one pass at
 * the clip's own size, so the clip is probed here, before anything is
 * compiled or staged, and the Run is refused by name unless `planLabExtend`
 * accepts it: the clip readable, at least 73 frames on a 32-pixel grid within
 * 1920x1088; the seconds added a whole number of frames, a multiple of 8,
 * 2 s to 20 s; the context a whole number of frames, 8n+1, at least 17,
 * inside the clip and at most 20 s; the two together at most 505 frames and
 * 20 s, under the full-size ceiling, and the clip with its new seconds under
 * the pictures the Spark has held. The page asks the same function, so a
 * direct POST, a Reproduce and a ladder's cell meet the rule the page showed.
 * Nothing is clamped: a context longer than the clip is refused, never cut.
 */
async function refuseExtendOutsideClip(
  source: LabRunSourceSnapshot,
  binding: LabPackageBinding,
  files: PlannedRun["inputs"],
  dependencies: LabRunAdmissionDependencies,
): Promise<void> {
  if (!binding.engine.extend) return;
  const ceiling = dependencies.latentCeiling(source.mode);
  if (!ceiling) {
    fail("source-conflict", `${binding.displayName} reads a clip at its own size, and the Lab has no ceiling for it; nothing is admitted without one.`, 409);
  }
  if (files.length !== 1) fail("invalid-request", `${binding.displayName} extends exactly one clip.`, 400);
  let clip;
  try {
    clip = await dependencies.probeVideo(files[0].path);
  } catch (error) {
    fail("source-conflict", `The clip could not be read: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }
  const planned = planLabExtend(
    { width: clip.width, height: clip.height, frames: clip.frames, fps: clip.fps, hasAudio: clip.audioCodec !== null },
    { contextSeconds: source.slotValues.contextSeconds, extendSeconds: source.slotValues.extendSeconds },
    ceiling.positions,
  );
  if ("refusal" in planned) fail("invalid-request", planned.refusal, 400);
}

/**
 * A MULTI-SHOT TAKE'S CUTS, AT THE DOOR (2026-12-09). An engine marked
 * `multishot` writes each shot's still in place at the frame its shot starts,
 * so the Run is refused by name unless `planLabMultishot` accepts every start:
 * a whole frame on the model's 8-frame grid (the node writes at index // 8, so
 * any other frame would land somewhere the artist did not choose), after the
 * shot before, and leaving the shot frames of its own inside the take. The
 * page asks the same function. Nothing is clamped or rounded.
 */
function refuseMultishotOutsideTake(source: LabRunSourceSnapshot, binding: LabPackageBinding): void {
  if (!binding.engine.multishot) return;
  const shots = binding.inputCount;
  const planned = planLabMultishot({
    durationSeconds: source.slotValues.durationSeconds,
    fps: source.slotValues.fps,
    startFrames: Array.from({ length: Math.max(0, shots - 1) }, (_, index) => source.slotValues[labMultishotStartSlotId(index + 2)]),
  }, shots);
  if ("refusal" in planned) fail("invalid-request", planned.refusal, 400);
}

/**
 * A SONG SLICE THAT RUNS PAST THE SONG, AT THE DOOR (2026-09-27). The
 * audio-to-video lanes stage the whole song and trim the take's slice inside
 * the graph from `audioStartSeconds`, for the length the graph derives from
 * its own frame count. ComfyUI's TrimAudioDuration CLAMPS and never pads, and
 * LTXVConcatAVLatent then leaves the padded tail for the model to invent, so
 * an overrun renders invented audio with nothing thrown. The production lane
 * refuses it with `ltxAudioSliceRefusal` (lib/projects/project-song.ts); the
 * Lab asks the same function, with the song's decoded length measured the way
 * the project song's is.
 */
async function refuseAudioSlicePastSong(
  source: LabRunSourceSnapshot,
  binding: LabPackageBinding,
  files: PlannedRun["inputs"],
  dependencies: LabRunAdmissionDependencies,
): Promise<void> {
  const audioIndex = binding.inputs.findIndex((input) => input.mediaKind === "audio");
  if (audioIndex < 0) return;
  const start = source.slotValues.audioStartSeconds;
  const duration = source.slotValues.durationSeconds;
  const fps = source.slotValues.fps;
  if (typeof start !== "number" || typeof duration !== "number" || typeof fps !== "number") {
    fail("invalid-request", `${binding.displayName} cuts a slice of the song, and needs its start, length and frame rate.`, 400);
  }
  let seconds: number;
  try {
    seconds = await dependencies.probeAudioSeconds(files[audioIndex].path);
  } catch (error) {
    fail("source-conflict", `The song could not be read: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }
  if (!(seconds > 0)) fail("source-conflict", "The song decodes to no audio.", 409);
  const refusal = ltxAudioSliceRefusal({
    shotLabel: "This take",
    song: { name: `song ${source.inputs[audioIndex].sha256.slice(0, 12)}`, durationSeconds: seconds },
    slice: { shotId: source.runId, start, end: start + duration },
    takeSeconds: labLtxFrameCount(duration, fps) / fps,
  });
  if (refusal) fail("invalid-request", refusal, 400);
}

/**
 * AN UNMEASURED CEILING ADMITS ONE WATCHED WINDOW, AND NOTHING ELSE
 * (2026-09-26). The x2 upscaler's ceiling was set at exactly one 49-frame 4K
 * window (57,120 positions, 2.3x the 24,990 that froze the Spark on the same
 * INT8 IC-LoRA family), so the lead could watch that ONE window render before
 * anything larger ran; it was watched and measured the same day
 * (lib/lab/lab-windows.ts), and this door stays for the next ceiling that is
 * set before it is watched. Checking positions alone let a full-length chain, a
 * direct `POST /api/lab/runs`, a Reproduce, several seeds and a ladder all
 * run at that size, window after window, while the ceiling still said
 * "unmeasured"; production dipped to 6 GB loading its THIRD window at its
 * measured size, so one window surviving does not clear a chain. So while a
 * mode's ceiling is unmeasured the door admits exactly one Run: the single
 * window of a first-window-only chain, one seed, no parent. Refused by name.
 */
/**
 * A RESEARCH VIEW GENERATOR, AT ITS OWN DOOR (issue #18, 2026-12-11). The research mode admits only what the
 * package's generator's door admits (RESEARCH_LAB_DOORS, lib/research/lab-extensions.ts; none in a public tree): a
 * switched-on generator, on its own terms (the host, the fixed words, the clip's shape, the pinned models). A research
 * engine outside the research mode, or the research mode with any other engine, is refused here too.
 */
async function refuseResearchOutsideAdapter(
  source: LabRunSourceSnapshot,
  binding: LabPackageBinding,
  files: PlannedRun["inputs"],
  dependencies: LabRunAdmissionDependencies,
): Promise<void> {
  const research = source.mode === RESEARCH_LAB_MODE;
  if (!research && !binding.engine.research) return;
  if (!research || !binding.engine.research) fail("source-conflict", `${binding.displayName} is not a research view generator of the research mode.`, 409);
  const refusal = await researchLabAdmissionRefusal({
    packageId: source.packageId,
    prompt: source.prompt,
    negativePrompt: source.negativePrompt,
    slotValues: source.slotValues,
    files,
    hardwareProfileId: dependencies.hardwareProfileId(),
    modelManifest: binding.modelManifest,
    probeVideo: dependencies.probeVideo,
  }, RESEARCH_LAB_DOORS);
  if (refusal) fail("invalid-request", refusal, 400);
}

function refuseUnmeasuredCeiling(
  mode: LabModeId,
  admission: { readonly seeds: number; readonly parentRunId: string | null; readonly scope: LabRunAdmissionScope },
  dependencies: LabRunAdmissionDependencies,
): void {
  const ceiling = dependencies.latentCeiling(mode);
  if (ceiling?.status !== "unmeasured") return;
  if (admission.scope.watchedWindow === true && admission.seeds === 1 && admission.parentRunId === null) return;
  const label = LAB_MODES[mode].label;
  fail(
    "source-conflict",
    `${label}'s window ceiling is unmeasured (${ceiling.positions.toLocaleString("en-US")} latent positions, one watched window). Until the lead has watched one window render and the ceiling is measured, the Lab admits exactly one Run in this mode: the single window of a "first window only" ${label} job. A full chain, a direct Run, a Reproduce, several seeds, a variant and a ladder are all refused.`,
    409,
  );
}

/**
 * WHO'S IN IT, AT THE DOOR (2026-09-28, #181 Phase 3). A package with an
 * adapter slot renders only a REGISTERED adapter that a new Run may name
 * (candidate or available; a retired one keeps its old Runs readable and
 * admits no new one, a revoked one never renders), of the family the slot
 * loads, and only when the typed words carry its trigger as a word of their
 * own. The trigger is REFUSED, never appended: the bound prompt is the
 * artist's bytes (lab-run-contract.ts), and the page offers to insert the
 * trigger at the cursor of the visible box so the artist types it.
 *
 * One function, asked by every door a Lab Run comes through: a Render
 * (before the first seed's Run exists), and each Run the saga admits, which
 * covers Reproduce, the ladders' cells and the tools' windows.
 */
export function labAdapterAdmissionRefusal(
  input: { readonly prompt: string; readonly slotValues: Readonly<Record<string, unknown>> },
  binding: Pick<LabPackageBinding, "adapterSlots">,
  read: (sha256: string) => ReturnType<typeof readAdapter> = readAdapter,
): { readonly message: string; readonly status: number } | null {
  for (const slot of binding.adapterSlots) {
    const sha256 = adapterShaFromLoraName(input.slotValues[slot.locatorSlotId]);
    if (!sha256) return { message: "Choose who's in it: this package renders only with a registered adapter.", status: 400 };
    const adapter = read(sha256);
    if (!adapter) return { message: `No adapter ${sha256.slice(0, 12)} is registered; import it first (POST /api/adapters/import). Nothing loads an unregistered LoRA.`, status: 409 };
    if (!ADAPTER_STATES_FOR_NEW_RUNS.includes(adapter.state)) {
      return { message: `The adapter for ${adapter.subject} (${sha256.slice(0, 12)}) is ${adapter.state}${adapter.stateReason ? ` (${adapter.stateReason})` : ""}; a new Run may name only a candidate or available adapter.`, status: 409 };
    }
    if (adapter.engineFamily !== slot.engineFamily) {
      return { message: `The adapter for ${adapter.subject} (${sha256.slice(0, 12)}) is a ${adapter.engineFamily} adapter; this package loads ${slot.engineFamily} adapters.`, status: 409 };
    }
    const trigger = adapterTriggerRefusal(input.prompt, adapter);
    if (trigger) return { message: trigger, status: 400 };
  }
  return null;
}

/** Admit one planned source through the saga. */
async function admitOne(planned: PlannedRun, dependencies: LabRunAdmissionDependencies): Promise<LabRunAdmission> {
  const { source } = planned;
  {
    const early = dependencies.packageBinding(source.mode, source.packageId);
    if ("refusal" in early) fail("source-conflict", early.refusal, 409);
    const adapterRefusal = labAdapterAdmissionRefusal(source, early.binding, dependencies.readAdapter);
    if (adapterRefusal) fail(adapterRefusal.status === 400 ? "invalid-request" : "source-conflict", adapterRefusal.message, adapterRefusal.status);
    await refuseClipsPastCeiling(source, early.binding, planned.inputs, dependencies);
    await refuseRetakeOutsideClip(source, early.binding, planned.inputs, dependencies);
    await refuseExtendOutsideClip(source, early.binding, planned.inputs, dependencies);
    refuseMultishotOutsideTake(source, early.binding);
    await refuseAudioSlicePastSong(source, early.binding, planned.inputs, dependencies);
    await refuseResearchOutsideAdapter(source, early.binding, planned.inputs, dependencies);
  }
  let payload: WorkflowPackageJobPayload;
  try {
    payload = createLabRunPayload(source);
  } catch (error) {
    fail("source-conflict", error instanceof Error ? error.message : "The Lab Run could not be bound.", 409, null, error);
  }
  let compilation;
  try {
    compilation = await dependencies.compile({
      artifactId: payload.package.artifactId,
      expectedRevisionId: payload.package.expectedRevisionId,
      bindings: payload.bindings,
    });
    assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(payload, compilation);
  } catch (error) {
    fail("package-unavailable", `The pinned package ${source.packageId} cannot compile: ${error instanceof Error ? error.message : "unknown error"}`, 503, null, error);
  }
  const binding = labPackageBinding(source.mode, source.packageId);
  if ("refusal" in binding) fail("source-conflict", binding.refusal, 409);
  const plans = labRunInputPlans(source, binding.binding);

  const staged: Awaited<ReturnType<typeof stageWorkflowPackageRunInput>>[] = [];
  try {
    for (const [index, plan] of plans.entries()) {
      const input = planned.inputs[index];
      staged.push(await dependencies.stageInput({
        runId: source.runId,
        role: plan.role,
        ordinal: plan.ordinal,
        mediaKind: plan.mediaKind,
        sourcePath: input.path,
        extension: plan.extension,
        expectedSource: { sha256: input.sha256, byteLength: input.byteLength },
      }));
    }
  } catch (error) {
    if (staged.length) {
      try { await dependencies.discardInputs(staged); } catch (cause) {
        fail("admission-held", "The Lab Run was refused, and its staged inputs need reconciliation.", 503, source.runId, cause);
      }
    }
    fail("source-conflict", `An input's bytes could not be frozen for this Run: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }

  const createdAt = dependencies.now().toISOString();
  let job: JobRecord;
  try {
    job = dependencies.createAdmitting({
      id: source.runId,
      resourceType: LAB_RUN_RESOURCE_TYPE,
      resourceId: source.runId,
      payload: structuredClone(payload) as unknown as Readonly<Record<string, unknown>>,
      initialize(created) {
        const receipt = dependencies.prepareReceipt({
          runId: created.id,
          evidenceEpoch: payload.evidenceEpoch,
          rawIntent: payload.intent,
          resource: payload.resource,
          compilation,
          ...(staged.length ? {
            preparedInputArtifacts: staged.map((entry, index) => ({
              role: entry.role,
              mediaKind: entry.mediaKind,
              cardinality: "one" as const,
              slotId: plans[index].slotId,
              artifact: { sha256: entry.sha256, byteLength: entry.byteLength, locator: entry.locator },
            })),
          } : {}),
        });
        if (staged.length) dependencies.registerInputBundle({ prepared: staged, receiptEvents: receipt.events });
        dependencies.insertLabRun({ source, sourceSha256: labRunSourceSha256(source), createdAt, ...(planned.tags?.length ? { tags: planned.tags } : {}) });
      },
    });
  } catch (error) {
    if (staged.length) {
      try { await dependencies.discardInputs(staged); } catch { /* no claimable Run exists; keep the original error */ }
    }
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("MAINTENANCE_IN_PROGRESS")) {
      fail("admission-held", "Library maintenance is active; no Lab Run was created.", 409, null, error);
    }
    fail("internal", `The Lab Run, its receipt and its curation row could not be committed: ${message}`, 500, null, error);
  }

  const identity = { id: job.id, resourceType: LAB_RUN_RESOURCE_TYPE, resourceId: job.id };
  const activated = dependencies.activate(identity) ?? dependencies.getJob(job.id);
  if (!activated || !["queued", "claimed", "running"].includes(activated.status)) {
    const reason = "The Lab Run could not activate its initialized receipt.";
    dependencies.failAdmission(identity, reason);
    kick(dependencies);
    fail("admission-held", reason, 503, job.id);
  }
  /* Activation is the point of no return; a failed kick cannot roll back queued work. */
  kick(dependencies);
  return { runId: job.id, status: activated.status, seed: source.seed, packageId: source.packageId };
}

const MEDIA_WORD: Readonly<Record<string, string>> = Object.freeze({ image: "picture", video: "clip", audio: "song" });
const mediaWord = (mediaKind: string): string => MEDIA_WORD[mediaKind] ?? mediaKind;

/** Resolve every input digest to stored, re-hashed bytes, refusing by name. `mediaKinds[i]` is what input i must be. */
async function resolveInputs(
  shas: readonly string[],
  mediaKinds: readonly string[],
  dependencies: LabRunAdmissionDependencies,
): Promise<{ refs: LabRunSourceSnapshot["inputs"]; files: PlannedRun["inputs"] }> {
  const refs: LabRunSourceSnapshot["inputs"][number][] = [];
  const files: PlannedRun["inputs"][number][] = [];
  for (const [index, sha256] of shas.entries()) {
    let stored;
    try {
      stored = await dependencies.resolveInput(sha256);
    } catch (error) {
      fail("source-conflict", error instanceof Error ? error.message : String(error), 409, null, error);
    }
    if (!stored) {
      fail("source-conflict", `Input ${index + 1} (${sha256.slice(0, 12)}) is not in the Lab input store; upload it again. Nothing substitutes it.`, 409);
    }
    const mediaKind = mediaKinds[index];
    if (stored.mediaKind !== mediaKind) fail("source-conflict", `Input ${index + 1} is a ${mediaWord(stored.mediaKind)}; this engine takes a ${mediaWord(mediaKind)} there.`, 409);
    refs.push({ ordinal: index, sha256, byteLength: stored.byteLength, extension: stored.extension, mediaKind: stored.mediaKind });
    files.push({ path: stored.path, sha256, byteLength: stored.byteLength });
  }
  return { refs, files };
}

/**
 * Admit one Run per requested seed. The whole request is validated before
 * the first Run exists, so a refusal never leaves half a batch; after that,
 * each Run is independent and the list says which were admitted.
 */
export async function admitLabRuns(
  request: LabRunRequest,
  overrides: Partial<LabRunAdmissionDependencies> = {},
  scope: LabRunAdmissionScope = {},
  curation: LabRunCuration = {},
): Promise<readonly LabRunAdmission[]> {
  const dependencies = { ...DEFAULTS, ...overrides };
  refuseUnmeasuredCeiling(request.mode, { seeds: request.seeds.length, parentRunId: request.parentRunId, scope }, dependencies);
  const resolved = dependencies.packageBinding(request.mode, request.packageId);
  if ("refusal" in resolved) fail("source-conflict", resolved.refusal, 409);
  const binding = resolved.binding;
  const hostRefusal = workflowPackagesHostRefusal(binding.engine.label, [binding.packageId], dependencies.hardwareProfileId());
  if (hostRefusal) fail("host-refused", hostRefusal, 409);
  if (request.expectedRevision !== binding.revisionId) {
    fail(
      "source-conflict",
      `The form asked for ${request.expectedRevision}; the catalog pins ${binding.packageId} at ${binding.revisionId}. Reload the Lab: it never substitutes a revision.`,
      409,
    );
  }
  if (request.inputs.length !== binding.inputCount) {
    const kinds = [...new Set(binding.inputs.map((input) => input.mediaKind))];
    const what = kinds.length > 1
      ? `inputs, in order: ${binding.inputs.map((input) => `a ${mediaWord(input.mediaKind)}`).join(", ")}`
      : `${mediaWord(kinds[0] ?? binding.engine.inputMediaKind)}(s)`;
    fail("invalid-request", `${binding.displayName} takes ${binding.inputCount} ${what}; the request carries ${request.inputs.length}.`, 400);
  }
  if (request.negativePrompt !== null && !binding.hasNegativeSlot) {
    fail("invalid-request", `${binding.displayName} has no negative slot, so a negative would bind nowhere.`, 400);
  }
  /*
   * The artist's values, checked against the rules as they apply to THIS
   * package: a knob another package owns is refused by name (it would bind
   * nowhere), and a knob left out takes the package's own House literal.
   */
  const slots = resolveLabSlotValues(request.mode, request.slotValues, {
    declaredSlotIds: binding.declaredSlots.map((slot) => slot.id),
    engineId: binding.engine.id,
    houseValues: labPackageHouseValues(request.mode, binding.packageId),
    prompt: request.prompt,
  });
  if ("refusal" in slots) fail("invalid-request", slots.refusal, 400);
  const adapterRefusal = labAdapterAdmissionRefusal({ prompt: request.prompt, slotValues: slots.values }, binding, dependencies.readAdapter);
  if (adapterRefusal) fail(adapterRefusal.status === 400 ? "invalid-request" : "source-conflict", adapterRefusal.message, adapterRefusal.status);
  const inputs = await resolveInputs(request.inputs, binding.inputs.map((input) => input.mediaKind), dependencies);

  const parent = request.parentRunId ? parentSource(request.parentRunId, dependencies) : null;
  const relation: LabRunRelation | null = parent ? "variant-of" : null;
  const sources = request.seeds.map((seed): LabRunSourceSnapshot => ({
    ...(request.earlyFaceObservation === undefined
      ? { version: 1 as const }
      : { version: 2 as const, earlyFaceObservation: request.earlyFaceObservation }),
    kind: "lab-run",
    runId: dependencies.randomUuid(),
    mode: request.mode,
    packageId: binding.packageId,
    expectedRevision: binding.revisionId,
    prompt: request.prompt,
    negativePrompt: request.negativePrompt,
    inputs: inputs.refs,
    slotValues: slots.values,
    seed,
    parentRunId: parent ? request.parentRunId : null,
    relation,
    variedKnob: parent ? request.variedKnob : null,
  }));
  if (parent) {
    /* "Change one thing" is admitted only when exactly one knob differs, and it is the one claimed. */
    for (const source of sources) {
      const differences = labRunKnobDifferences(parent, source);
      if (differences.length !== 1 || differences[0] !== request.variedKnob) {
        fail(
          "invalid-request",
          differences.length === 0
            ? "Nothing differs from the Run it varies; use Reproduce to run it again."
            : `This changes ${differences.length === 1 ? differences[0] : `${differences.length} things (${differences.join(", ")})`}, not ${request.variedKnob}. Change one thing changes exactly one.`,
          400,
        );
      }
    }
  }
  const admitted: LabRunAdmission[] = [];
  for (const source of sources) {
    admitted.push(await admitOne({ source: parseLabRunSourceSnapshot(source), inputs: inputs.files, tags: curation.tags }, dependencies));
  }
  return Object.freeze(admitted);
}

/**
 * REPRODUCE: the identical revision, bindings and input bytes, as a new Run
 * that records `retry-of` its parent. Refuses BY NAME when the revision is
 * retired, the weights drifted, an input is gone, or today's code would bind
 * the parent's own source differently from what it bound (a derivation that
 * moved), and never substitutes any of them.
 */
export async function reproduceLabRun(
  parentRunId: string,
  overrides: Partial<LabRunAdmissionDependencies> = {},
): Promise<LabRunAdmission> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const parent = dependencies.getJob(parentRunId);
  if (!parent || parent.kind !== "workflow-package" || parent.resourceType !== LAB_RUN_RESOURCE_TYPE) {
    fail("not-found", `No Lab Run ${parentRunId}.`, 404);
  }
  let source: LabRunSourceSnapshot;
  let parentManifestSha: string | null;
  try {
    const payload = parent.payload as unknown as WorkflowPackageJobPayload;
    source = labRunSourceOf(payload);
    parentManifestSha = payload.contractVersion === 2 ? payload.modelManifest.manifestSha256 : null;
  } catch (error) {
    fail("source-conflict", `Lab Run ${parentRunId} carries no readable recipe: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }
  try {
    refuseUnmeasuredCeiling(source.mode, { seeds: 1, parentRunId, scope: {} }, dependencies);
  } catch (error) {
    if (error instanceof LabRunAdmissionError) fail(error.code, `Reproduce refuses: ${error.message}`, error.status, null, error);
    throw error;
  }
  const resolved = dependencies.packageBinding(source.mode, source.packageId);
  if ("refusal" in resolved) fail("source-conflict", `Reproduce refuses: ${resolved.refusal}`, 409);
  if (resolved.binding.revisionId !== source.expectedRevision) {
    fail(
      "source-conflict",
      `Reproduce refuses: the revision ${source.expectedRevision} is retired; the catalog now pins ${resolved.binding.revisionId}. Reproducing on it would be a different recipe, and the Lab never substitutes one.`,
      409,
    );
  }
  /* The weights this source loads today: the catalog's, plus its adapter's row on an adapter fork (the parent recorded the composed manifest). */
  let manifestNow;
  try {
    manifestNow = labRunModelManifest(source, resolved.binding);
  } catch (error) {
    fail("source-conflict", `Reproduce refuses: ${error instanceof Error ? error.message : String(error)}`, 409, null, error);
  }
  if (parentManifestSha !== manifestNow.manifestSha256) {
    fail(
      "source-conflict",
      `Reproduce refuses: the weights ${source.packageId} pins now (manifest ${manifestNow.manifestSha256.slice(0, 12)}) are not the weights this Run loaded (${parentManifestSha?.slice(0, 12) ?? "unrecorded"}).`,
      409,
    );
  }
  const hostRefusal = workflowPackagesHostRefusal(resolved.binding.engine.label, [source.packageId], dependencies.hardwareProfileId());
  if (hostRefusal) fail("host-refused", `Reproduce refuses: ${hostRefusal}`, 409);
  refuseBindingDrift(parent, "Reproduce refuses");
  let inputs;
  try {
    inputs = await resolveInputs(source.inputs.map((input) => input.sha256), resolved.binding.inputs.map((input) => input.mediaKind), dependencies);
  } catch (error) {
    if (error instanceof LabRunAdmissionError) {
      fail(error.code, `Reproduce refuses: ${error.message}`, error.status, null, error);
    }
    throw error;
  }
  const child: LabRunSourceSnapshot = {
    ...source,
    runId: dependencies.randomUuid(),
    inputs: inputs.refs,
    parentRunId,
    relation: "retry-of",
    variedKnob: null,
  };
  if (labRunKnobDifferences(source, child).length !== 0) {
    fail("source-conflict", "Reproduce refuses: the stored inputs no longer match the recipe.", 409);
  }
  return admitOne({ source: parseLabRunSourceSnapshot(child), inputs: inputs.files }, dependencies);
}

export function labRunAdmissionErrorBody(error: unknown): { status: number; body: { error: string; code: string; runId?: string } } {
  if (error instanceof LabRunAdmissionError) {
    return { status: error.status, body: { error: error.message, code: error.code, ...(error.runId ? { runId: error.runId } : {}) } };
  }
  if (error instanceof LabRunContractError) {
    return { status: error.status, body: { error: error.message, code: error.code } };
  }
  return { status: 500, body: { error: error instanceof Error ? error.message : "The Lab Run could not be admitted.", code: "internal" } };
}
