import "server-only";
import { comfyVramFree, freeComfyMemory, readComfyLaunchArgv, waitForVramHeadroom } from "@/lib/comfy/client";
import { heavyVramAllowsLoad } from "@/lib/comfy/vram-headroom";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { cockpitDb } from "@/lib/server/sqlite";
import { emitTrace } from "@/lib/trace/runtime";
import { readFileSync, statfsSync } from "node:fs";
import {
  assertComfyQueueSafe,
  inspectComfyQueueSafety,
} from "@/lib/projects/comfy-queue-safety";
import {
  isStillOrClipRender,
  planningPassInFlight,
  projectsWaitingOnPlanner,
  releasePlannerForRender,
  type PlannerReleaseOutcome,
  type PlannerReleaseRender,
} from "@/lib/projects/planner-residency";
import { logActivity } from "@/lib/projects/activity";
import {
  COMFY_MEMORY_POLICY_HOLDS,
  EXTERNAL_TRAINER_REQUIREMENT,
  HAND_SET_COMFY_UNIT,
  externalTrainerMinAvailableGiB,
  plannerStartMinAvailableGiB,
  SWITCH_FAILURE_HOLD_MS,
  SWITCH_RETURN_BUDGET,
  comfyIdleWorkRefusal,
  comfyMemoryPolicyRequiredBy,
  comfyMemoryPolicySwitchFor,
  comfyPolicyAnswered,
  comfyPolicySwitchHold,
  comfyPolicySwitchInFlight,
  comfyPolicySwitchesInWindow,
  comfyUnitActionRefusal,
  memoryPolicyRequirementRefusal,
  type ComfyIdleWorkFacts,
  type ComfyMemoryPolicy,
  type ComfyMemoryPolicySwitchDecision,
  type ComfyPolicySwitchEntry,
  type ComfyUnitOwnership,
} from "@/lib/lab/comfy-runtime-policy";
import {
  COMFY_POLICY_SWITCH_DEPENDENCIES,
  ComfyMemoryPolicySwitchRefusal,
  adoptRecoveredComfyPolicySwitch,
  readComfyMemoryPolicy,
  readComfyPolicySwitches,
  readComfyUnitOwnership,
  readStudioCodingMode,
  restartComfyInPlace,
  startComfyUnit,
  stopComfyUnit,
  switchComfyMemoryPolicy,
  type ComfyInPlaceRestartRecord,
  type ComfyInPlaceRestartRequest,
  type ComfyPolicySwitchRecord,
  type ComfyPolicySwitchRequest,
  type ComfyUnitStartRecord,
  type ComfyUnitStartRequest,
  type ComfyUnitStopRecord,
  type ComfyUnitStopRequest,
} from "@/lib/lab/comfy-runtime-policy-server";
import { probeComfyUnit, type ComfyUnitProbe } from "@/lib/system/services";
import { listActiveGpuJobs, type JobRecord } from "@/lib/projects/gpu-job-store";
import { keepPlannerForRender, plannerKeepLaneFor } from "@/lib/projects/planner-keep";
import type { HeavyGpuLease, WorkerHeavyGpuReservation } from "@/lib/projects/gpu-busy";
import { listActiveLabLadders } from "@/lib/lab/lab-ladder-store";
import { telemetryDeadLetter } from "@/lib/qa/intelligence";

export { ComfyMemoryPolicySwitchRefusal } from "@/lib/lab/comfy-runtime-policy-server";

/**
 * Model residency: ComfyUI keeps the last-used model warm for free — what
 * evicted it was OUR pre-render freeComfyMemory() call, so consecutive
 * keyframe/reference renders paid a full unload+reload every time. Track which
 * engine family is resident (durable in sqlite, HMR/restart safe) and skip the
 * free when the next render uses the same family.
 *
 * Z-Image (keyframes, character/location/canvas refs, inpaint, pose) gets the
 * warm path — the exact "lots of image generation" case. Every other engine
 * stays conservative (always free unless the caller's own skipFree batching
 * applies): they ride the 32GB edge where a stale marker could OOM a render.
 */
/*
 * NARROWED 2026-08-30, and the reasoning matters because this is the VRAM
 * guardian on a 32GB card where over-subscribing freezes WSL.
 *
 * "wan-s2v" and "wan-ti2v" were unreachable as ARGUMENTS: every prepareEngine
 * call in the tree passes "z-image" or "ltx", and the Workflow Package worker's
 * own union is "z-image" | "qwen-image-edit" | "ltx" (qwen takes prepareHeavy).
 * They survived only in `residentEngine`'s parse of a stored marker, and there
 * are zero such markers in cockpit_kv.
 *
 * Every consumer of that parse was checked rather than assumed, because the
 * safe-fallback claim is the whole argument. A stale WAN marker now reads null:
 * at the warm-skip test it is `engine === "z-image" && resident === "z-image"`,
 * false either way, so a real free still happens; the two LTX free paths test
 * `=== "ltx"` and `!== "ltx"`, unchanged for both values. Only the trace label
 * moves, from "wan-ti2v" to "none". Behaviour-identical, and pinned below.
 *
 * The cut also removes a live hazard rather than just tidying. ENGINE_MIN_FREE
 * gave "wan-ti2v" an 18GB floor against ltx's 24GB, so anything that ever
 * labelled an LTX render with the WAN family -- and two telemetry helpers still
 * produce that exact string for a non-ltx shot -- would have reserved 6GB too
 * little for a 24GB model. With the key gone, the compiler refuses it.
 */
export type EngineFamily = "z-image" | "ltx";

const GB = 1_073_741_824;
/**
 * Free-VRAM floor below which a "warm z-image" skip is treated as a LEAK, not a warm hit.
 * Warm z-image alone leaves ~14–19GB free; a heavy model stuck resident on top (Qwen ~14GB
 * whose terminal free never fired) drops it under ~5GB. Anything below this floor while the
 * marker claims a light engine means something leaked → force a real free. Sits well above
 * legit warm-z-image, well below a leak.
 */
const LEAK_FREE_FLOOR = 12 * GB;
/**
 * VRAM (bytes) that must be FREE before we let each engine's model load — the
 * guardian's headroom check. On a 32GB card a properly-unloaded predecessor
 * leaves ~30GB free, so these pass instantly; a still-resident predecessor keeps
 * free low, so the load WAITS instead of oversubscribing → the WSL/WDDM freeze.
 */
const ENGINE_MIN_FREE: Record<EngineFamily, number> = {
  "z-image": 22 * GB,
  // Empty-card proof, same as Qwen. The 24GB floor sat at the int8 load size
  // and believed a WDDM lie on 2026-09-06: 19889 MB of Qwen still resident,
  // reported-free high enough for 24GB, LTX 20GB on top, WSL freeze.
  ltx: 29 * GB,
};

/**
 * HOST RAM, WHICH THE VRAM GUARDIAN DOES NOT PROTECT.
 *
 * Every other floor in this file is VRAM. Host RAM had no gate at all, and the
 * failure that produces is quiet: 16 consecutive z-image sketch renders on
 * 2026-08-31 took swap from 1.0 GiB to 7.0 GiB with nothing refused, nothing
 * warned and nothing freed, because they were all the same engine and the warm
 * path held the model resident by design. A human reading `free -g` was the
 * only backstop.
 *
 * MemAvailable AND SWAP, because `os.freemem()` is MemFree and sees neither,
 * and swap is the number that actually predicts trouble -- `system/services.ts`
 * measured a clip peaking at 40 GiB of host RAM on this 46 GiB box, and a CPU
 * text encode taking 235s against 96s once the machine swapped. 2.4x, nothing
 * else changed. It PRESENTS as a stall: the GPU sits near idle.
 *
 * That reader has existed since 2026-08-27 and its own comment called it "a
 * gauge, not a gate". This is the gate.
 */
export interface HostMemoryPressure {
  /** MemAvailable in GiB, or null when /proc/meminfo cannot be read. */
  readonly availableGb: number | null;
  /** Swap currently in use, in GiB, or null when unreadable. */
  readonly swapUsedGb: number | null;
}

/**
 * FAILS OPEN. An unreadable /proc/meminfo returns nulls and every gate below
 * treats null as "no opinion", exactly as `sceneBuilderVlmHostMemory` does --
 * a gauge that cannot read must never become a refusal, or the render path
 * dies on any host whose procfs is shaped differently.
 */
export function readHostMemoryPressure(): HostMemoryPressure {
  try {
    const raw = readFileSync("/proc/meminfo", "utf8");
    const kb = (key: string): number | null => {
      const m = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB$`, "m"));
      return m ? Number(m[1]) : null;
    };
    const available = kb("MemAvailable");
    const swapTotal = kb("SwapTotal");
    const swapFree = kb("SwapFree");
    return {
      availableGb: available == null ? null : available / 1024 / 1024,
      swapUsedGb: swapTotal == null || swapFree == null
        ? null
        : (swapTotal - swapFree) / 1024 / 1024,
    };
  } catch {
    return { availableGb: null, swapUsedGb: null };
  }
}

/**
 * Available host RAM below which a warm skip is overridden and a real free is forced.
 *
 * ## This was SWAP IN USE for one revision, and that was wrong
 *
 * The first version of this gate fired when swap-in-use crossed 2 GiB, on the
 * reasoning that swapping destroys the speed the warm skip exists to buy. The
 * reasoning was fine; the signal was not. **Swap in use is sticky residue, not
 * pressure.** Linux never pages back in proactively, so once anything has been
 * swapped out the number stays high long after the pressure that caused it is
 * gone -- and the gate then fires on EVERY render, forever.
 *
 * Measured on the 11-arm run of 2026-08-31, which is why this is a paragraph
 * and not a one-line tweak:
 *
 *   round 1, no gate       158s cold, then  7.7s x15    swap  1 ->  7 GiB
 *   round 2, swap gate   197.7s cold, then 20.6s x10    swap  5 -> 15 GiB
 *
 * 2.7x slower per render, and swap grew MORE rather than less -- because the
 * forced unload/reload cycle is itself memory churn, so the gate was causing
 * the condition it was firing on. Available RAM never once dropped below the
 * floor during that run (29, 19, 25, 25 GiB). The box was never in danger; the
 * gate simply could not tell.
 *
 * So the trigger is AVAILABLE RAM, which is the real pressure signal and the
 * one that was healthy all along. Swap is still read, still traced and still
 * shown to the operator -- it is genuinely useful for diagnosis -- but it does
 * not decide anything.
 *
 * The floor sits above `HOST_MIN_AVAILABLE_GB` so the free happens while there
 * is still room to recover, rather than at the point the wait would begin.
 */
const HOST_FREE_TRIGGER_GB = Number(process.env.COCKPIT_RENDER_FREE_TRIGGER_GB ?? 16);
/**
 * Host RAM that must be available before a model load is allowed to proceed.
 *
 * AGENTS.md used to tell a human to stop under ~12 GiB; since 2026-09-02 it
 * tells the human to use this path instead, and this is that number, enforced.
 * Below it the worker WAITS rather than refusing -- a worker that finds the
 * slot held must wait, and a refusal here would fail a render for a condition
 * that clears on its own.
 */
const HOST_MIN_AVAILABLE_GB = Number(process.env.COCKPIT_RENDER_MIN_AVAILABLE_GB ?? 12);
/** How long to wait for host RAM before giving up and proceeding with a warning. */
const HOST_WAIT_MS = Number(process.env.COCKPIT_RENDER_HOST_WAIT_MS ?? 60_000);

/**
 * Should host pressure override a warm skip and force a real free?
 *
 * Pure, exported and TESTED, because the thresholds are the whole fix and a
 * guard whose rule cannot be exercised is the failure mode this project keeps
 * paying for. `prepareEngine` calls exactly this -- there is no second copy of
 * the comparison.
 */
export function hostPressureForcesFree(host: HostMemoryPressure): boolean {
  /* null is NO OPINION, never a refusal: an unreadable /proc must not stop renders. */
  if (host.availableGb == null) return false;
  return host.availableGb < HOST_FREE_TRIGGER_GB;
}

/** Is host RAM below the floor a model load needs? Null reads as healthy. */
export function hostRamIsShort(host: HostMemoryPressure): boolean {
  if (host.availableGb == null) return false;
  return host.availableGb < HOST_MIN_AVAILABLE_GB;
}

/** The floors, exported so a test pins the measured numbers rather than re-deriving them. */
export const HOST_MEMORY_POLICY = Object.freeze({
  freeTriggerGb: HOST_FREE_TRIGGER_GB,
  minAvailableGb: HOST_MIN_AVAILABLE_GB,
  waitMs: HOST_WAIT_MS,
});

/** Qwen-Image-Edit + refine peaks near 29GB and must never use z-image's light policy. */
export const HEAVY_LIBRARY_MIN_FREE = 29 * GB;

/**
 * Headroom the engine's model needs free before it loads. One static floor each.
 *
 * This used to describe LTX as "dynamic", because `LTX_BASE=nvfp4` could swap in
 * a 4-bit 2.3 checkpoint measured at ~16.7 GiB loaded and unlock a 20 GiB floor.
 * That checkpoint, that swap and that floor are all deleted; the 2.5 int8
 * transformer needs ~24 GiB and there is no lighter base to detect.
 *
 * THE LESSON THE OLD COMMENT CARRIED, WHICH STILL APPLIES: a floor must sit ABOVE
 * the measured load with margin. An earlier 15 GiB floor sat BELOW a 16.7 GiB
 * load, so on a tight-VRAM render the guardian waved LTX through into
 * oversubscription and froze WSL on the third shot of an overnight run. Revise a
 * floor DOWNWARD only against an observed peak from a real guarded run.
 *
 * 2026-09-06: a floor at the load size is not enough either. LTX needs ~24 GiB
 * to sit, but the 24 GiB floor waved it through while 20 GiB of Qwen remained,
 * because Comfy's `vram_free` can lie under WDDM. The live LTX floor is the
 * empty-card proof (29 GiB), the same number Qwen already required.
 */
/*
 * Exported so the Lab's Visualize tab draws the floor this function enforces
 * (lib/lab/viz/bench-model-server.ts) instead of restating it.
 */
export function engineMinFree(engine: EngineFamily, overrideBytes?: number): number {
  if (overrideBytes != null) return overrideBytes;
  const policy = currentRuntimePolicy();
  if (policy.id === "rtx5090") return ENGINE_MIN_FREE[engine];
  return engine === "ltx" ? policy.ltxMinFreeBytes : policy.zImageMinFreeBytes;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}


export interface PrepareEngineOptions {
  /** Exact compiler output for a sovereign Workflow Package Run. */
  readonly pinnedWorkflow?: Readonly<Record<string, unknown>>;
  /** Injected in tests so the host gate can be driven without a real /proc. */
  readonly readHostMemory?: () => HostMemoryPressure;
  /** Injected in tests so the wait loop does not actually sleep. */
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * Spark BF16 LTX: unload Z-Image/Qwen even though keepModelsResident is on.
   * 5090 never sets this.
   */
  readonly forceUnload?: boolean;
  /** Override the engine free floor for this admit only. */
  readonly minFreeBytes?: number;
  /**
   * THIS LOAD IS A STILL OR A CLIP (D6), so on the Spark the planner brain is
   * released before it: see `plannerReleaseFor`. An LTX load is a clip
   * whether or not the caller says so; a still's caller names it, because a
   * sketch loads the same family and keeps the planner resident.
   */
  readonly render?: Omit<PlannerReleaseRender, "engine">;
  /** Injected in tests; the planner-residency owner otherwise. */
  readonly releasePlanner?: typeof releasePlannerForRender;
  /** Injected in tests; the planner-keep owner otherwise (`PLANNER_KEEP_FOR_LANES`, shipped empty). */
  readonly keepPlanner?: typeof keepPlannerForRender;
  /**
   * The Run's byte-bound model manifest (the compiler-issued one the worker
   * verified). The guardian reads it against the memory-policy requirement
   * table (`COMFY_MEMORY_POLICY_REQUIREMENTS`): an LTX load whose transformer
   * is the BF16 build, or the dev build with the distilled LoRA, is admitted
   * only under a ComfyUI memory policy its row admits (d0 or d1), in that
   * row's own refusal sentence otherwise.
   */
  readonly modelManifest?: {
    readonly artifacts: readonly { readonly role: string; readonly locator: string }[];
  } | null;
  /** Injected in tests; asks the running ComfyUI for its launch flags otherwise. */
  readonly readMemoryPolicy?: () => Promise<ComfyMemoryPolicy>;
  /**
   * THE OPT-IN TO A MEMORY-MODE SWITCH (DGX Spark, 2026-09-26), with the Run's
   * job id. Only the two GPU workers pass it: they hold the heavy slot and
   * have submitted nothing yet, so a ComfyUI restart here loses no accepted
   * prompt. With it, a Run whose manifest needs d0 switches ComfyUI there,
   * and a Run that does not returns a Cockpit-set d0 to studio. Without it,
   * today's refusal stands and nothing is restarted.
   *
   * Both workers opt in fully. The shot clip lane opted in for the return to
   * studio only (`returnOnly`) until 2026-09-26, because it could not settle a
   * prompt a ComfyUI killed under d0 had accepted; it settles such a prompt as
   * lost now (`lib/projects/accepted-prompt-absence.ts`), so that mode had no
   * caller left and is gone.
   */
  readonly memoryPolicySwitch?: { readonly jobId: string };
  /** Injected in tests; `switchComfyMemoryPolicy` otherwise. */
  readonly switchMemoryPolicy?: (request: ComfyPolicySwitchRequest) => Promise<ComfyPolicySwitchRecord>;
  /** Injected in tests; the ComfyUI unit file otherwise. */
  readonly readUnitOwnership?: () => ComfyUnitOwnership;
  /** Injected in tests; the switch journal otherwise. */
  readonly readPolicySwitches?: () => readonly ComfyPolicySwitchEntry[];
  /** Injected in tests; `restartComfyInPlace` otherwise (the load reclaim below the LTX floor). */
  readonly restartInPlace?: (request: ComfyInPlaceRestartRequest) => Promise<ComfyInPlaceRestartRecord>;
  /** Injected in tests; ComfyUI's /free and the headroom wait otherwise. */
  readonly freeMemory?: () => Promise<void>;
  readonly waitForHeadroom?: (minFreeBytes: number, timeoutMs?: number) => Promise<number | null>;
}

/** How long a load waits for the host pool after ComfyUI was restarted empty for it. */
const LOAD_RECLAIM_WAIT_MS = 60_000;

/**
 * What a Run's evidence says about a memory-mode switch made for it: the
 * journal's verified entry (or the noop), or, on a refusal, the failed entry
 * with its rollback. `recovered` marks a switch this Run's previous worker
 * issued and this one found done.
 */
export interface ComfyPolicySwitchEvidence {
  readonly id: string | null;
  readonly phase: "verified" | "noop" | "failed" | "interrupted" | "issued";
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly seconds: number | null;
  readonly issuedAt: string | null;
  readonly verifiedAt?: string | null;
  readonly detail?: string | null;
  readonly rollback?: string | null;
  readonly recovered?: boolean;
}

function switchEvidenceFromEntry(entry: ComfyPolicySwitchEntry, extra: { recovered?: boolean } = {}): ComfyPolicySwitchEvidence {
  return {
    id: entry.id,
    phase: entry.phase,
    from: entry.from,
    to: entry.to,
    reason: entry.reason,
    seconds: entry.seconds,
    issuedAt: entry.issuedAt,
    verifiedAt: entry.phase === "verified" ? entry.closedAt : null,
    detail: entry.detail,
    rollback: entry.rollback,
    ...extra,
  };
}

/**
 * THE GUARDIAN'S BF16 REFUSAL, as its own error so a caller can tell "this
 * memory mode cannot hold BF16" from a VRAM wait that ran out. It carries the
 * policy it read, which is the evidence the refusal rests on.
 *
 * A MISNOMER SINCE 2026-09-26: it is thrown for every row of the memory-policy
 * requirement table, the R&D Lab's dev (guided) row included, whose message
 * is the dev sentence. The name is kept because callers test `instanceof`
 * (the workers' `guardian-refused` kind and the refusal evidence).
 */
export class Bf16MemoryPolicyRefusal extends Error {
  readonly policy: ComfyMemoryPolicy;

  constructor(message: string, policy: ComfyMemoryPolicy) {
    super(message);
    this.name = "Bf16MemoryPolicyRefusal";
    this.policy = policy;
  }
}

export interface PreparedEngine {
  readonly coldStart: boolean;
  /**
   * The ComfyUI memory policy read for this load: on the DGX Spark for every
   * load, anywhere for a BF16 LTX load. Absent on the 5090's ordinary path,
   * which reads nothing new. The worker writes it into the Run's runtime
   * evidence (`result.comfyMemoryPolicy`).
   */
  readonly memoryPolicy?: ComfyMemoryPolicy;
  /** Set only for a BF16 LTX load that was admitted: "admitted" (d0) or "admitted-unmeasured" (d1). */
  readonly bf16LtxAdmission?: "admitted" | "admitted-unmeasured";
  /**
   * Set for a load admitted under any OTHER requirement row (today the R&D
   * Lab's dev (guided) transformer with the distilled LoRA): which row, and
   * that no policy it admits under has been measured for it. Additive: the
   * BF16 row keeps `bf16LtxAdmission` alone, as before.
   */
  readonly memoryPolicyRequirement?: { readonly id: string; readonly admission: "admitted-unmeasured" };
  /** The memory-mode switch made for this load (DGX Spark, opted-in callers only). */
  readonly memoryPolicySwitch?: ComfyPolicySwitchEvidence;
  /**
   * A return to studio that was owed and not made (a failure hold, the budget
   * spent, or the return itself failed with ComfyUI left under a policy it
   * could read): this load runs under the policy recorded beside it.
   */
  readonly memoryPolicySwitchSkipped?: {
    readonly why: "hold" | "budget" | "failed";
    readonly since: string;
    readonly detail?: string;
  };
}

/**
 * THE RUN'S `result.comfyMemoryPolicy`, one shape for both lanes: the policy
 * the guardian read (or switched to), plus the BF16 admission, the switch and
 * a skipped return when there was one. Null where the guardian read nothing.
 */
export function comfyMemoryPolicyEvidence(prepared: PreparedEngine | undefined): Record<string, unknown> | null {
  if (!prepared?.memoryPolicy) return null;
  return {
    ...prepared.memoryPolicy,
    ...(prepared.bf16LtxAdmission ? { bf16LtxAdmission: prepared.bf16LtxAdmission } : {}),
    ...(prepared.memoryPolicyRequirement ? { requirement: prepared.memoryPolicyRequirement } : {}),
    ...(prepared.memoryPolicySwitch ? { switch: prepared.memoryPolicySwitch } : {}),
    ...(prepared.memoryPolicySwitchSkipped ? { switchSkipped: prepared.memoryPolicySwitchSkipped } : {}),
  };
}

/** The same evidence for a Run the guardian refused on memory-policy grounds; null for any other error. */
export function comfyMemoryPolicyRefusalEvidence(error: unknown): Record<string, unknown> | null {
  if (error instanceof ComfyMemoryPolicySwitchRefusal) {
    return { ...error.policy, ...(error.record ? { switch: switchEvidenceFromEntry(error.record) } : {}) };
  }
  if (error instanceof Bf16MemoryPolicyRefusal) return { ...error.policy };
  return null;
}

/**
 * WHICH LOADS RELEASE THE PLANNER BRAIN (owner decision D6, enforced
 * 2026-09-25): every LTX load, and a still its caller names. On 2026-09-25 the
 * 21 GB planner was left up under the first 22B two-stage clip and ComfyUI was
 * OOM-killed two minutes in. The host-RAM floor below could not see it
 * coming: it is read before the load, and a clip's peak is ~85 GB of 121. A
 * new LTX lane is covered without remembering to ask. A reviewed lane may keep
 * the planner instead, on the DGX Spark only, under a projection and a watch
 * (lib/projects/planner-keep.ts, `PLANNER_KEEP_FOR_LANES`, shipped empty).
 */
export function plannerReleaseFor(
  engine: EngineFamily | "qwen-image-edit" | "external-trainer",
  render: Omit<PlannerReleaseRender, "engine"> | undefined,
): PlannerReleaseRender | null {
  if (engine === "ltx") return { ...render, workload: "clip", engine };
  /* A training run holds the whole pool for hours: it always releases the planner, whatever its caller says (issue #181). */
  if (engine === "external-trainer") return { ...render, workload: "training", engine };
  return render ? { ...render, engine } : null;
}

const KEY = "resident-engine";
const VRAM_HOLD_KEY = "vram-hold";

export function residentEngine(): EngineFamily | null {
  const row = cockpitDb()
    .prepare("SELECT value FROM cockpit_kv WHERE key = ?")
    .get(KEY) as { value?: string } | undefined;
  const v = row?.value;
  // Anything unrecognised -- including a stale "wan-s2v"/"wan-ti2v" marker from
  // before the 2.3 purge -- reads null, which is the conservative answer: it
  // fails the warm-skip test, so the caller performs a real free.
  return v === "z-image" || v === "ltx" ? v : null;
}

export function markResidentEngine(engine: EngineFamily | null, workload?: WorkflowPackageResidencyEngine): void {
  const db = cockpitDb();
  if (engine === null) {
    db.prepare("DELETE FROM cockpit_kv WHERE key = ?").run(KEY);
    emitTrace({
      source: "model",
      kind: "model.cold",
      message: "Model residency cleared",
      path: ["model-residency", "gpu"],
    });
    return;
  }
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(KEY, engine, new Date().toISOString());
  emitTrace({
    source: "model",
    kind: "model.warm",
    level: "good",
    message: workload ? `${workload} prepared` : `${engine} is resident`,
    path: ["model-residency", "comfy-queue"],
    // The persisted family owns reuse policy; the trace names the actual workload.
    meta: { engine: workload ?? engine, ...(workload ? { residencyFamily: engine } : {}) },
  });
}

export interface VramHold {
  readonly reason: string;
  readonly needFreeBytes: number;
  readonly at: string;
  /** When ComfyUI was already restarted empty for this hold (`reclaimHeldPool`, or the load reclaim before it). */
  readonly reclaimedAt?: string;
}

function parseVramHold(raw: string | undefined): VramHold | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.reason !== "string" || typeof value.needFreeBytes !== "number") return null;
    if (!Number.isFinite(value.needFreeBytes) || value.needFreeBytes <= 0) return null;
    if (typeof value.at !== "string") return null;
    return {
      reason: value.reason, needFreeBytes: value.needFreeBytes, at: value.at,
      ...(typeof value.reclaimedAt === "string" ? { reclaimedAt: value.reclaimedAt } : {}),
    };
  } catch {
    return null;
  }
}

export function readVramHold(): VramHold | null {
  const row = cockpitDb()
    .prepare("SELECT value FROM cockpit_kv WHERE key = ?")
    .get(VRAM_HOLD_KEY) as { value?: string } | undefined;
  return parseVramHold(row?.value);
}

/**
 * Block the next GPU claim until honest free VRAM recovers. Set on a heavy
 * refuse and on a Qwen unload that did not actually reclaim the card — the
 * 70ms follow-up claim after a VRAM refuse on 2026-09-06.
 */
export function markVramHold(reason: string, needFreeBytes: number, reclaimedAt?: string): void {
  const at = new Date().toISOString();
  const hold: VramHold = { reason, needFreeBytes, at, ...(reclaimedAt ? { reclaimedAt } : {}) };
  cockpitDb()
    .prepare(
      `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(VRAM_HOLD_KEY, JSON.stringify(hold), hold.at);
  emitTrace({
    source: "model",
    kind: "model.free",
    level: "warn",
    message: `GPU claim held: ${reason} (needs ~${Math.round(needFreeBytes / GB)}GB honest free)`,
    path: ["model-residency", "gpu"],
    meta: { reason, needFreeGb: Math.round(needFreeBytes / GB) },
  });
}

export interface ReclaimHeldPoolDependencies {
  readonly profileId: () => string;
  readonly readHold: () => VramHold | null;
  readonly readPolicy: () => Promise<ComfyMemoryPolicy>;
  readonly writeHold: (hold: VramHold) => void;
  readonly restartInPlace: (request: ComfyInPlaceRestartRequest) => Promise<ComfyInPlaceRestartRecord>;
}

const RECLAIM_HELD_POOL_DEPENDENCIES: ReclaimHeldPoolDependencies = {
  profileId: () => currentRuntimePolicy().id,
  readHold: readVramHold,
  readPolicy: () => readComfyMemoryPolicy(),
  writeHold: (hold) => {
    cockpitDb()
      .prepare(
        `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(VRAM_HOLD_KEY, JSON.stringify(hold), hold.reclaimedAt ?? hold.at);
  },
  restartInPlace: (request) => restartComfyInPlace(request),
};

/**
 * A CLAIM HOLD NOTHING WOULD EVER CLEAR (DGX Spark, 2026-12-09). The hold waits for honest free memory, and on the
 * Spark a ComfyUI under d0 keeps what it loaded in host RAM through /free: after a BF16 Animate all's fourth clip was
 * refused, ComfyUI held 94 GB idle, the hold waited for a pool only a restart could return, and the idle return and the
 * idle reclaim, which do restart it, only run with an empty ledger -- 21 queued shots kept it from ever being empty.
 *
 * So the GPU worker, finding the hold, calls this before it waits: on the Spark, ONCE per hold, ComfyUI is restarted
 * empty in place under the policy it already runs (`restartComfyInPlace`: write-ahead, queue empty, no Run claimed or
 * running, verified). The hold is marked reclaimed first, so a restart that fails, or a pool that is still short
 * afterwards, waits as before and is never restarted again for it. The hold itself is cleared only by `vramClaimable`,
 * when the pool reads back over its floor. True means ComfyUI was restarted.
 */
export async function reclaimHeldPool(
  assertLive: () => void = () => undefined,
  overrides: Partial<ReclaimHeldPoolDependencies> = {},
): Promise<boolean> {
  const deps: ReclaimHeldPoolDependencies = { ...RECLAIM_HELD_POOL_DEPENDENCIES, ...overrides };
  if (deps.profileId() !== "dgx-spark") return false;
  const hold = deps.readHold();
  if (!hold || hold.reclaimedAt) return false;
  const live = await deps.readPolicy();
  if (live.id !== "studio" && live.id !== "d0") return false;
  assertLive();
  deps.writeHold({ ...hold, reclaimedAt: new Date().toISOString() });
  try {
    await deps.restartInPlace({
      policy: live.id,
      reason: "load-reclaim",
      purpose: `the pool a refused load left held (${hold.reason})`,
      assertLive,
    });
  } catch (error) {
    if (!(error instanceof ComfyMemoryPolicySwitchRefusal)) throw error;
    emitTrace({
      source: "model",
      kind: "model.free",
      level: "warn",
      message: `ComfyUI could not be restarted empty for the claim hold: ${error.message}`,
      path: ["model-residency", "gpu"],
      meta: { reason: hold.reason, policy: live.id },
    });
    return false;
  }
  markResidentEngine(null);
  emitTrace({
    source: "model",
    kind: "model.free",
    level: "info",
    message: `ComfyUI restarted empty for the claim hold (${hold.reason})`,
    path: ["model-residency", "gpu"],
    meta: { reason: hold.reason, policy: live.id },
  });
  return true;
}

export function clearVramHold(): void {
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run(VRAM_HOLD_KEY);
}

/**
 * May the one claim loop take the next GPU job?
 *
 * No hold → yes, and this does not talk to ComfyUI. A hold stays until honest
 * free VRAM meets the floor; unreadable keeps the hold (fail closed). The
 * worker waits rather than claiming the next still or clip.
 */
export async function vramClaimable(
  getFree: () => Promise<number | null> = comfyVramFree,
): Promise<boolean> {
  const hold = readVramHold();
  if (!hold) return true;
  const free = await getFree();
  if (heavyVramAllowsLoad(free, hold.needFreeBytes) === "proceed") {
    clearVramHold();
    emitTrace({
      source: "model",
      kind: "model.free",
      level: "info",
      message: `GPU claim hold cleared (${Math.round((free ?? 0) / GB)}GB honest free)`,
      path: ["model-residency", "gpu"],
      meta: { freeGb: free == null ? null : Math.round(free / GB) },
    });
    return true;
  }
  return false;
}

/**
 * Ready the GPU for `engine`: free VRAM on a family switch, skip the free when
 * the same family is already warm (or the caller's `skipFree` batching says the
 * model is guaranteed resident), and record the new residency either way.
 */
export function shouldSkipResidentUnload(
  policy = currentRuntimePolicy(),
): boolean {
  return policy.keepModelsResident;
}

function heavyRefuseMessage(
  engine: string,
  free: number | null,
  minFreeBytes: number,
): string {
  const observed = free == null ? "unreadable" : `${Math.round(free / GB)}GB free`;
  const need = Math.round(minFreeBytes / GB);
  if (shouldSkipResidentUnload()) {
    return (
      `Host memory is too tight for ${engine} (${observed}, needs ~${need}GB MemAvailable). ` +
      `Spark keeps models resident; wait until occupancy drops.`
    );
  }
  return (
    `GPU VRAM couldn't be freed for ${engine} (${observed}, needs ~${need}GB). A model is stuck resident. ` +
    `Do not admit another heavy job, do not restart ComfyUI, do not switch engines. ` +
    `Wait until the worker is idle and honest free VRAM is ~30GB.`
  );
}

export async function prepareEngine(
  engine: EngineFamily,
  skipFree = false,
  assertLive: () => void = () => undefined,
  options: PrepareEngineOptions = {},
): Promise<PreparedEngine> {
  // The cockpit ledger cannot see workflows queued by hand on :8188. Never
  // call `/free` or start another model load while that raw queue is nonempty
  // (and never interpret a queue read failure as idle).
  await assertComfyQueueSafe();
  assertLive();
  /*
   * BF16 LTX ONLY UNDER A MEMORY POLICY THAT HOLDS IT (2026-09-26).
   *
   * The 32 GiB floor below is read BEFORE the load, not at its peak, so it
   * admitted a BF16 cell under the studio's --gpu-only that then OOM-killed
   * ComfyUI while the transformer loaded, the second time after 2026-09-14
   * (MEASURED_REFERENCE §8c). The memory policy is a property of the running
   * ComfyUI process, read from its own launch flags, and it is checked here,
   * in the one guardian every clip lane already passes, before the planner is
   * released and before anything is freed or loaded. d0 is admitted
   * (measured), d1 is admitted and marked unmeasured, anything else is
   * refused by name. There is never a fallback to INT8: the caller fails the
   * Run with this sentence and does not re-admit.
   *
   * The R&D Lab's dev (guided) packages (the dev transformer with the
   * distilled LoRA) take the same path through their own requirement row:
   * never measured under --gpu-only, so refused there in the dev sentence and
   * switched into d0 on the Spark, where their admission is recorded as
   * unmeasured. Never a fallback to the distilled lane.
   *
   * On the Spark every load reads the policy, so every Run carries the mode it
   * ran under; the 5090's ordinary path reads nothing new.
   *
   * AND ON THE SPARK THE GUARDIAN SWITCHES THE MODE (2026-09-26, the owner's
   * authorization). For a caller that opted in (the two GPU workers, holding
   * the heavy slot with nothing submitted), a Run whose manifest needs d0
   * restarts ComfyUI into d0 instead of being refused, and a Run that needs nothing
   * returns a d0 the Cockpit set back to studio. The decision is pure
   * (`comfyMemoryPolicySwitchFor`); it is made here, but the restart runs only
   * after the planner is released below, so a planner refusal never restarts
   * ComfyUI. Every other refusal is today's, with today's text.
   */
  /*
   * WHAT THIS LOAD NEEDS, from the requirement table (2026-09-26): a BF16 LTX
   * transformer (measured), or the R&D Lab's dev transformer with the
   * distilled LoRA (UNMEASURED under --gpu-only, so it needs d0 until a dev
   * Run is measured there). Every refusal and the backstop below fire on this
   * need, in the needing row's own sentence; the BF16 admission record stays
   * the BF16 row's alone.
   */
  const need = comfyMemoryPolicyRequiredBy(engine, options.modelManifest);
  const loadsBf16Ltx = need?.reason === "bf16-ltx";
  const profileId = currentRuntimePolicy().id;
  const optIn = options.memoryPolicySwitch ?? null;
  let memoryPolicy: ComfyMemoryPolicy | undefined;
  let bf16LtxAdmission: PreparedEngine["bf16LtxAdmission"];
  let memoryPolicyRequirement: PreparedEngine["memoryPolicyRequirement"];
  let memoryPolicySwitch: ComfyPolicySwitchEvidence | undefined;
  let memoryPolicySwitchSkipped: PreparedEngine["memoryPolicySwitchSkipped"];
  if (need || profileId === "dgx-spark") {
    memoryPolicy = await (options.readMemoryPolicy ?? readComfyMemoryPolicy)();
    assertLive();
  }
  const refuseForPolicy = (message: string, policy: ComfyMemoryPolicy): never => {
    emitTrace({
      source: "model",
      kind: "model.prepare",
      level: "warn",
      message: `${need?.label ?? "BF16 LTX"} refused under ComfyUI memory policy ${policy.id}`,
      path: ["model-residency", "comfy-memory-policy"],
      meta: { engine, policy: policy.id, argv: policy.argv, requirement: need?.requirementId ?? null },
    });
    /* The class keeps its BF16 name (callers test `instanceof`); it is the memory-policy refusal for every row. */
    throw new Bf16MemoryPolicyRefusal(message, policy);
  };
  let decision: ComfyMemoryPolicySwitchDecision = { kind: "none" };
  if (memoryPolicy) {
    const spark = profileId === "dgx-spark";
    decision = comfyMemoryPolicySwitchFor({
      profileId,
      required: need,
      live: memoryPolicy,
      ownership: spark ? (options.readUnitOwnership ?? readComfyUnitOwnership)() : HAND_SET_COMFY_UNIT,
      entries: spark ? (options.readPolicySwitches ?? readComfyPolicySwitches)() : [],
      nowMs: Date.now(),
      optedIn: optIn !== null,
    });
    if (decision.kind === "refuse") refuseForPolicy(decision.message, memoryPolicy);
    if (decision.kind === "skip") {
      memoryPolicySwitchSkipped = { why: decision.why, since: decision.since };
      emitTrace({
        source: "model",
        kind: "comfy.policy.switch",
        level: "warn",
        message: `ComfyUI stays under d0 for this ${engine} load: the return to studio is skipped (${decision.why === "hold" ? "a failed switch holds every switch for 15 minutes" : "four switches in the last 15 minutes"})`,
        jobId: optIn?.jobId ?? null,
        path: ["model-residency", "comfy-memory-policy"],
        meta: { engine, why: decision.why, since: decision.since },
      });
    }
    if (decision.kind === "none" && optIn && spark) {
      // A switch this same Run issued before its worker died, found done.
      const recovered = adoptRecoveredComfyPolicySwitch(optIn.jobId, memoryPolicy, Date.now());
      if (recovered) memoryPolicySwitch = switchEvidenceFromEntry(recovered, { recovered: true });
    }
  }
  // Today's refusal, before the planner is touched, for everything that will not switch (the 5090 included).
  if (need && memoryPolicy && decision.kind !== "switch") {
    const refusal = memoryPolicyRequirementRefusal(need, memoryPolicy, profileId);
    if (refusal) refuseForPolicy(refusal, memoryPolicy);
  }
  // Before anything reads host memory: the planner's 21 GB comes back first.
  const plannerRender = plannerReleaseFor(engine, options.render);
  if (plannerRender) {
    /*
     * KEPT FOR A REVIEWED LANE (2026-11-24, lib/projects/planner-keep.ts). With
     * `PLANNER_KEEP_FOR_LANES` empty, as shipped, `plannerKeepLaneFor` answers
     * null before it reads anything and the release below runs exactly as
     * before. With a lane listed, on the DGX Spark only, the guardian keeps the
     * planner when MemAvailable less the lane's recorded drop leaves its abort
     * floor plus 2 GiB, and watches the render; otherwise it releases.
     */
    const keepLane = plannerKeepLaneFor(plannerRender, engine);
    const kept = keepLane !== null && await (options.keepPlanner ?? keepPlannerForRender)(plannerRender, keepLane, {
      freeTriggerGb: HOST_FREE_TRIGGER_GB,
      readHostMemory: options.readHostMemory ?? readHostMemoryPressure,
    });
    if (!kept) await (options.releasePlanner ?? releasePlannerForRender)(plannerRender, assertLive);
    assertLive();
  }
  /*
   * THE SWITCH, after the planner is released and before anything is freed or
   * loaded. The worker holds the heavy slot and has submitted nothing, and
   * `switchComfyMemoryPolicy` re-checks the ledger and ComfyUI's /queue before
   * it restarts anything. Afterwards the queue is read again here: this load
   * frees and loads only on a ComfyUI proven empty.
   */
  if (decision.kind === "switch" && memoryPolicy && optIn) {
    let switched: ComfyPolicySwitchRecord | null = null;
    try {
      switched = await (options.switchMemoryPolicy ?? ((request: ComfyPolicySwitchRequest) => switchComfyMemoryPolicy(request)))({
        to: decision.to,
        from: memoryPolicy.id,
        reason: decision.reason,
        jobId: optIn.jobId,
        assertLive,
      });
    } catch (error) {
      /*
       * A RETURN TO STUDIO THAT COULD NOT BE MADE IS NOT THIS RUN'S FAILURE.
       * The return is optional (`required: false`): this Run needs nothing,
       * and it would have run under d0 had the return been skipped by the
       * hold or the budget. So a refusal before anything ran, or a failed
       * return whose one rollback restored ComfyUI (or never had to run), is
       * recorded as a skipped return and the load continues under whatever
       * ComfyUI reads now. The Run fails only when the rollback failed, or
       * ComfyUI's policy cannot be read afterwards. A switch the Run NEEDS
       * (d0 for BF16) always fails it, and a lost job is always rethrown.
       */
      if (
        decision.required
        || !(error instanceof ComfyMemoryPolicySwitchRefusal)
        || error.record?.rollback === "failed"
      ) {
        throw error;
      }
      const after = await (options.readMemoryPolicy ?? readComfyMemoryPolicy)();
      assertLive();
      if (after.id === "unknown") throw error;
      memoryPolicy = after;
      memoryPolicySwitchSkipped = {
        why: "failed",
        since: error.record?.closedAt ?? new Date().toISOString(),
        detail: error.message,
      };
      if (error.record) memoryPolicySwitch = switchEvidenceFromEntry(error.record);
      emitTrace({
        source: "model",
        kind: "comfy.policy.switch",
        level: "warn",
        message: `The return to studio could not be made; this ${engine} load runs under ${after.id}: ${error.message}`,
        jobId: optIn.jobId,
        path: ["model-residency", "comfy-memory-policy"],
        meta: { engine, why: "failed", policy: after.id, switchId: error.record?.id ?? null, rollback: error.record?.rollback ?? null },
      });
    }
    assertLive();
    if (switched) {
      memoryPolicy = switched.policy;
      memoryPolicySwitch = {
        id: switched.id,
        phase: switched.phase,
        from: switched.from,
        to: switched.to,
        reason: switched.reason,
        seconds: switched.seconds,
        issuedAt: switched.issuedAt,
        verifiedAt: switched.verifiedAt,
      };
    }
    await assertComfyQueueSafe();
    assertLive();
  }
  // The backstop: a load that needs a policy never proceeds without it, whoever switched what.
  if (need && memoryPolicy) {
    const refusal = memoryPolicyRequirementRefusal(need, memoryPolicy, profileId);
    if (refusal) refuseForPolicy(refusal, memoryPolicy);
    if (loadsBf16Ltx) {
      const verdict = COMFY_MEMORY_POLICY_HOLDS[memoryPolicy.id].bf16Ltx;
      bf16LtxAdmission = verdict === "admitted-unmeasured" ? "admitted-unmeasured" : "admitted";
      emitTrace({
        source: "model",
        kind: "model.prepare",
        level: bf16LtxAdmission === "admitted-unmeasured" ? "warn" : "info",
        message: bf16LtxAdmission === "admitted-unmeasured"
          ? `BF16 LTX admitted under ${memoryPolicy.id}, which has never been measured: watch this cell`
          : `BF16 LTX admitted under ${memoryPolicy.id}`,
        path: ["model-residency", "comfy-memory-policy"],
        meta: { engine, policy: memoryPolicy.id, argv: memoryPolicy.argv },
      });
    } else {
      /* Every other row is unmeasured under every policy it admits (the dev row under d0 included): the Run's evidence says so. */
      memoryPolicyRequirement = { id: need.requirementId, admission: "admitted-unmeasured" };
      emitTrace({
        source: "model",
        kind: "model.prepare",
        level: "warn",
        message: `${need.label} admitted under ${memoryPolicy.id}, which has never been measured for it: watch this cell`,
        path: ["model-residency", "comfy-memory-policy"],
        meta: { engine, policy: memoryPolicy.id, argv: memoryPolicy.argv, requirement: need.requirementId },
      });
    }
  }
  const policy = currentRuntimePolicy();
  const readHostEarly = options.readHostMemory ?? readHostMemoryPressure;
  const hostEarly = readHostEarly();
  let warmSkip =
    skipFree || (engine === "z-image" && residentEngine() === "z-image");
  if (options.forceUnload) {
    warmSkip = false;
  } else if (policy.keepModelsResident) {
    const minHostGb = engineMinFree(engine, options.minFreeBytes) / GB;
    const hostHealthy = hostEarly.availableGb == null || hostEarly.availableGb >= minHostGb;
    if (hostHealthy && !hostPressureForcesFree(hostEarly)) {
      clearVramHold();
      warmSkip = true;
    }
  }
  // VRAM-AWARE guardian: a warm-skip trusts the residency marker, but a HEAVY model can leak
  // resident on top of warm z-image — a Qwen library render whose terminal free never fired
  // (the client stopped polling, or the module-level heavy-set was wiped by a dev-server
  // restart). So before skipping the free, VERIFY the card actually looks like warm-z-image-
  // only; if free VRAM is under the leak floor, something is stuck resident → free for real
  // instead of skipping. Never trusts the fragile module tracking. (Not applied to explicit
  // skipFree batching — that caller guarantees residency; the query cost only rides warm hits.)
  if (warmSkip && !skipFree) {
    const free = await comfyVramFree();
    assertLive();
    if (free != null && free < LEAK_FREE_FLOOR) {
      emitTrace({
        source: "model",
        kind: "model.free",
        level: "warn",
        message: `Warm-skip overridden: only ${Math.round(free / GB)}GB free, a heavy model leaked on top of z-image; freeing`,
        path: ["model-residency", "gpu"],
        meta: { engine, freeGb: Math.round(free / GB) },
      });
      warmSkip = false;
    }
  }
  /*
   * HOST-RAM AWARE, and deliberately OUTSIDE the `!skipFree` guard above.
   *
   * The VRAM leak check is skipped for explicit batching because that caller
   * guarantees residency -- fine for VRAM, wrong for host RAM, because a batch
   * is exactly when host RAM accumulates. This runs for every call, warm or
   * cold, batched or not.
   *
   * Reading is cheap (one procfs read, no ComfyUI round trip) so it costs
   * nothing on the hot path, and it fails open: nulls mean no opinion.
   */
  const readHost = options.readHostMemory ?? readHostMemoryPressure;
  const host = readHost();
  if (warmSkip && hostPressureForcesFree(host)) {
    emitTrace({
      source: "model",
      kind: "model.free",
      level: "warn",
      message: `Warm-skip overridden: only ${host.availableGb?.toFixed(1)}GB host RAM available`
        + `${host.swapUsedGb == null ? "" : ` (${host.swapUsedGb.toFixed(1)}GB swapped)`}`
        + ", freeing before another render",
      path: ["model-residency", "host"],
      meta: {
        engine,
        swapUsedGb: host.swapUsedGb == null ? null : Number(host.swapUsedGb.toFixed(1)),
        availableGb: host.availableGb == null ? null : Number(host.availableGb.toFixed(1)),
        skipFree,
      },
    });
    warmSkip = false;
  }
  emitTrace({
    source: "model",
    kind: "model.prepare",
    message: warmSkip ? `Using warm ${engine}` : `Preparing ${engine}`,
    path: ["gpu-worker", "model-residency"],
    meta: { engine, warmSkip },
  });
  if (!warmSkip) {
    emitTrace({
      source: "model",
      kind: "model.free",
      level: "warn",
      message: `Freeing VRAM before ${engine}`,
      path: ["model-residency", "gpu"],
      meta: { engine },
    });
    assertLive();
    const waitHeadroom = options.waitForHeadroom ?? ((bytes: number, timeoutMs?: number) => waitForVramHeadroom(bytes, timeoutMs));
    const firstFree = options.freeMemory ? options.freeMemory() : freeComfyMemory();
    await firstFree;
    assertLive();
    // GUARDIAN: don't return (→ let the caller load the next model) until the
    // unload has actually reclaimed VRAM. Adaptive — instant when /free worked,
    // waits up to 25s when it didn't, so model B never loads on top of a still-
    // resident model A (the VRAM-oversubscription WSL freeze). LTX refuses on
    // unreadable or still-tight VRAM. z-image still proceeds with a warning.
    // Two /free attempts before giving up — the first is sometimes racy/lazy.
    /*
     * One floor per engine. This used to branch to
     * `workflowPackageEngineMinFree`, which walked every node of the pinned graph
     * hunting checkpoint loaders — and then returned `ENGINE_MIN_FREE.ltx` from
     * every arm. It was inspecting bytes to arrive at a constant.
     *
     * It earned its keep while `LTX_BASE=nvfp4` could put a lighter 2.3
     * checkpoint in the graph and unlock a 20 GiB floor. That swap and that floor
     * are deleted, and re-earning a lower floor means measuring a real guarded run
     * on whatever quantisation actually loads — not reading filenames.
     */
    const minFree = engineMinFree(engine, options.minFreeBytes);
    let free = await waitHeadroom(minFree);
    let reclaimedAt: string | undefined;
    assertLive();
    if (free == null || free < minFree) {
      assertLive();
      const secondFree = options.freeMemory ? options.freeMemory() : freeComfyMemory();
      await secondFree;
      assertLive();
      free = await waitHeadroom(minFree, 15_000);
      assertLive();
    }
    /*
     * RESTART COMFYUI EMPTY BEFORE REFUSING AN LTX LOAD (owner, 2026-12-09: "make sure the orchestrator wiring is
     * correct ... if BF16 needs room"; "anytime comfyui crashes... it needs to be restarted that is the rule").
     * Under d0 the models live in host RAM, and /free does not give that back: an Animate all of BF16 shots on the
     * Spark rendered three clips in one ComfyUI, which then held 94 GB idle, and the fourth was refused at 25 GB of
     * a 32 GiB floor. The refusal's hold could never clear, because nothing restarts ComfyUI while clips are queued:
     * 21 shots sat behind it. So a load short of the floor after both frees, on the Spark, for a Run that holds the
     * slot (the same opt-in a memory-mode switch needs), restarts ComfyUI in place under the policy it already runs
     * (`restartComfyInPlace`: write-ahead, queue empty, no other Run claimed, verified) and reads the pool again. It
     * still refuses when the restart is refused or the pool is still short; a lost slot is rethrown.
     */
    const livePolicyId = memoryPolicy?.id;
    if (
      engine === "ltx" && optIn && profileId === "dgx-spark"
      && heavyVramAllowsLoad(free, minFree) === "refuse"
      && (livePolicyId === "studio" || livePolicyId === "d0")
    ) {
      reclaimedAt = new Date().toISOString();
      const short = free == null ? "unreadable" : `${Math.round(free / GB)}GB free`;
      try {
        await (options.restartInPlace ?? restartComfyInPlace)({
          policy: livePolicyId,
          reason: "load-reclaim",
          jobId: optIn.jobId,
          purpose: `an ${engine} load short of memory ComfyUI still held (${short}, needs ~${Math.round(minFree / GB)}GB)`,
          assertLive,
        });
        markResidentEngine(null);
        assertLive();
        await assertComfyQueueSafe();
        assertLive();
        free = await waitHeadroom(minFree, LOAD_RECLAIM_WAIT_MS);
        assertLive();
        emitTrace({
          source: "model",
          kind: "model.free",
          level: heavyVramAllowsLoad(free, minFree) === "refuse" ? "warn" : "info",
          message: `ComfyUI restarted empty for ${engine} (${short} before, ${free == null ? "unreadable" : `${Math.round(free / GB)}GB`} after)`,
          jobId: optIn.jobId,
          path: ["model-residency", "gpu"],
          meta: { engine, policy: livePolicyId, freeGb: free == null ? null : Math.round(free / GB) },
        });
      } catch (error) {
        if (!(error instanceof ComfyMemoryPolicySwitchRefusal)) throw error;
        emitTrace({
          source: "model",
          kind: "model.free",
          level: "warn",
          message: `ComfyUI could not be restarted empty for ${engine}: ${error.message}`,
          jobId: optIn.jobId,
          path: ["model-residency", "gpu"],
          meta: { engine, policy: livePolicyId },
        });
      }
    }
    if (engine === "ltx") {
      // REFUSE, don't crash. Loading LTX on top of a still-resident Qwen
      // oversubscribes the 32GB card → WSL/WDDM freeze. Unreadable is a
      // refusal too: proceeding on null is how the 2026-09-06 load got through
      // when `/system_stats` could not be trusted. z-image fits in the slack
      // and lets ComfyUI evict-on-load, so it still warns-and-proceeds.
      if (heavyVramAllowsLoad(free, minFree) === "refuse") {
        markVramHold("ltx-vram-refuse", minFree, reclaimedAt);
        throw new Error(heavyRefuseMessage(engine, free, minFree));
      }
      clearVramHold();
    } else if (free != null && free < minFree) {
      emitTrace({
        source: "model",
        kind: "model.free",
        level: "warn",
        message: `VRAM still tight before ${engine} (${Math.round(free / GB)}GB free), proceeding (light engine)`,
        path: ["model-residency", "gpu"],
        meta: { engine, freeGb: Math.round(free / GB) },
      });
    }
    /*
     * AND WAIT FOR HOST RAM, after the unload has had its chance to return it.
     *
     * WAITS, NEVER REFUSES. The condition clears on its own -- ComfyUI's own
     * free returns most of it, and the kernel reclaims the rest -- so failing
     * the render would turn a transient into a lost job. AGENTS.md: a worker
     * that finds the slot held must wait.
     *
     * Proceeds with a warning when the wait expires, for the same reason the
     * light-engine VRAM arm does: a stall the operator can see beats a refusal
     * they cannot act on, and z-image fits in the slack.
     */
    const napFor = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const hostDeadline = Date.now() + HOST_WAIT_MS;
    let hostNow = readHost();
    let waited = false;
    while (hostRamIsShort(hostNow) && Date.now() < hostDeadline) {
      if (!waited) {
        waited = true;
        emitTrace({
          source: "model",
          kind: "model.free",
          level: "warn",
          message: `Waiting for host RAM before ${engine}: `
            + `${hostNow.availableGb?.toFixed(1)}GB available, needs ${HOST_MIN_AVAILABLE_GB}GB`,
          path: ["model-residency", "host"],
          meta: {
            engine,
            availableGb: hostNow.availableGb == null ? null : Number(hostNow.availableGb.toFixed(1)),
          },
        });
      }
      await napFor(2_000);
      assertLive();
      hostNow = readHost();
    }
    if (waited) {
      emitTrace({
        source: "model",
        kind: "model.free",
        level: hostRamIsShort(hostNow) ? "warn" : "info",
        message: hostRamIsShort(hostNow)
          ? `Host RAM still low after waiting (${hostNow.availableGb?.toFixed(1)}GB), proceeding`
          : `Host RAM recovered (${hostNow.availableGb?.toFixed(1)}GB), proceeding with ${engine}`,
        path: ["model-residency", "host"],
        meta: {
          engine,
          availableGb: hostNow.availableGb == null ? null : Number(hostNow.availableGb.toFixed(1)),
        },
      });
    }
    // Telemetry stamp: attempts recorded shortly after this paid a model load.
    try {
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('last_cold_start', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .run(JSON.stringify({ engine, at: new Date().toISOString() }), new Date().toISOString());
    } catch {
      /* stamp is advisory */
    }
  }
  assertLive();
  markResidentEngine(engine);
  return {
    coldStart: !warmSkip,
    ...(memoryPolicy ? { memoryPolicy } : {}),
    ...(bf16LtxAdmission ? { bf16LtxAdmission } : {}),
    ...(memoryPolicyRequirement ? { memoryPolicyRequirement } : {}),
    ...(memoryPolicySwitch ? { memoryPolicySwitch } : {}),
    ...(memoryPolicySwitchSkipped ? { memoryPolicySwitchSkipped } : {}),
  };
}

/* ------------------------------- returning ComfyUI to studio when idle */

export interface IdleComfyPolicyDependencies {
  profileId(): string;
  readOwnership(): ComfyUnitOwnership;
  /** Every non-terminal ledger row. */
  activeLedgerJobs(): readonly JobRecord[];
  /** Named drivers of GPU work that can sit between two Runs with no row on the ledger: Lab ladders and chains. */
  activeDrivers(): readonly string[];
  readPolicy(): Promise<ComfyMemoryPolicy>;
  readSwitches(): readonly ComfyPolicySwitchEntry[];
  reserve(ownerId: string, label: string): Promise<WorkerHeavyGpuReservation>;
  heartbeat(lease: HeavyGpuLease): { stop(): void };
  switchPolicy(request: ComfyPolicySwitchRequest): Promise<ComfyPolicySwitchRecord>;
  deadLetter(site: string, error: unknown): void;
  now(): number;
  /** The worker's own identity, for the maintenance slot's owner id. */
  readonly owner: string;
}

/*
 * A Lab chain (lab/tools' Upscale and Video to Video) runs its windows as
 * ordinary Lab Runs one after another, so between two windows the ledger can
 * be empty while the chain is plainly working. Read tolerantly: a tree without
 * the `lab_chains` table has no chains.
 */
function activeLabChainIds(): readonly string[] {
  try {
    const rows = cockpitDb().prepare("SELECT chain_id FROM lab_chains WHERE status = 'running' LIMIT 8").all() as { chain_id: string }[];
    return rows.map((row) => row.chain_id);
  } catch {
    return [];
  }
}

const IDLE_COMFY_POLICY_DEPENDENCIES: IdleComfyPolicyDependencies = {
  profileId: () => currentRuntimePolicy().id,
  readOwnership: () => readComfyUnitOwnership(),
  activeLedgerJobs: listActiveGpuJobs,
  activeDrivers: () => [
    ...listActiveLabLadders().map((ladder) => `Lab ladder ${ladder.ladderId}`),
    ...activeLabChainIds().map((chainId) => `Lab chain ${chainId}`),
  ],
  readPolicy: () => readComfyMemoryPolicy(),
  readSwitches: () => readComfyPolicySwitches(),
  /* Dynamic: gpu-busy reaches this module through its watcher, so a static import would close a cycle. */
  reserve: async (ownerId, label) => (await import("@/lib/projects/gpu-busy")).reserveHeavyGpuForMaintenance(ownerId, label),
  heartbeat: (lease) => {
    const timer = setInterval(() => lease.renew(Date.now()), 5_000);
    timer.unref?.();
    return { stop: () => clearInterval(timer) };
  },
  switchPolicy: (request) => switchComfyMemoryPolicy(request),
  deadLetter: telemetryDeadLetter,
  now: () => Date.now(),
  owner: `pid-${process.pid}`,
};

/**
 * RETURN A COCKPIT-SET d0 TO STUDIO WHEN THE GPU WORKER GOES IDLE (DGX Spark).
 *
 * A BF16 Run leaves ComfyUI under d0, which runs everything else slower and
 * holds more of the pool; the next Run that does not need d0 returns it, and
 * so does this, called by the GPU worker when it finds nothing to claim. It
 * returns ONLY a policy the Cockpit set itself, only with nothing on the
 * ledger and nothing driving work between Runs (render batches, Lab ladders,
 * Lab chains), only with no failure hold and budget left, and only inside the
 * heavy slot, reserved atomically with "no GPU row is active".
 *
 * True means time was spent inside the slot (a restart ran, or a switch in
 * flight was waited for), so the worker should read the ledger again: a Run
 * enqueued meanwhile found the loop still running and must not be stranded.
 * Errors go to the dead-letter sink and never escape the worker's loop.
 */
export async function settleIdleComfyMemoryPolicy(
  generation: number,
  overrides: Partial<IdleComfyPolicyDependencies> & { readonly assertLive?: () => void } = {},
): Promise<boolean> {
  const deps: IdleComfyPolicyDependencies = { ...IDLE_COMFY_POLICY_DEPENDENCIES, ...overrides };
  const assertLive = overrides.assertLive ?? (() => undefined);
  try {
    // 1. The Spark, and a unit the Cockpit set. A hand-set unit costs a file read and nothing else.
    if (deps.profileId() !== "dgx-spark") return false;
    const ownership = deps.readOwnership();
    if (ownership.setBy !== "cockpit") return false;
    // 2. Nothing on the ledger and nothing driving work between Runs.
    const active = deps.activeLedgerJobs();
    if (active.some((job) => job.jobClass === "gpu" || isStillOrClipRender(job))) return false;
    if (deps.activeDrivers().length > 0) return false;
    // 3. A Cockpit d0, no hold, budget left: the same decision a job makes.
    const live = await deps.readPolicy();
    const decision = comfyMemoryPolicySwitchFor({
      profileId: "dgx-spark",
      required: null,
      live,
      ownership,
      entries: deps.readSwitches(),
      nowMs: deps.now(),
      optedIn: true,
    });
    if (decision.kind === "skip") {
      emitTrace({
        source: "model",
        kind: "comfy.policy.switch",
        level: "info",
        message: `ComfyUI stays under d0 while idle: the return to studio is skipped (${decision.why})`,
        path: ["gpu-worker", "comfy-memory-policy"],
        meta: { why: decision.why, since: decision.since, generation },
      });
      return false;
    }
    if (decision.kind !== "switch") return false;
    // 4. The heavy slot, atomically with an empty GPU ledger. gpu-busy reads
    // the generation back out of this owner id: if this process dies mid-switch,
    // the next worker generation takes the slot once its heartbeat is a minute silent.
    const reservation = await deps.reserve(`comfy-policy:idle:${generation}:${deps.owner}`, "ComfyUI memory mode · return to studio");
    if (!reservation.admitted) return false;
    const beat = deps.heartbeat(reservation.lease);
    try {
      // 5. The switch, fenced on this worker generation.
      await deps.switchPolicy({ to: "studio", from: live.id, reason: "idle-return", jobId: null, assertLive });
      return true;
    } catch (error) {
      deps.deadLetter("gpu-worker.comfy-policy-idle-return", error);
      // A refusal before anything ran took no time; one after the write-ahead did (and left a hold).
      return !(error instanceof ComfyMemoryPolicySwitchRefusal) || error.record !== null;
    } finally {
      beat.stop();
      reservation.lease.release();
    }
  } catch (error) {
    deps.deadLetter("gpu-worker.comfy-policy-idle", error);
    return false;
  }
}

/* ------------------- restarting ComfyUI in place with no Run behind it */

export interface ComfyIdleRestartDependencies
  extends Pick<
    IdleComfyPolicyDependencies,
    "profileId" | "readOwnership" | "activeLedgerJobs" | "activeDrivers" | "readPolicy" | "readSwitches" | "reserve" | "heartbeat" | "now" | "owner"
  > {
  /** The GPU worker's current generation, which names the slot so a dead Next's hold is reclaimed (gpu-busy.ts). */
  workerGeneration(): Promise<number>;
  restartInPlace(request: ComfyInPlaceRestartRequest): Promise<ComfyInPlaceRestartRecord>;
  /** The System page's start and stop of the unit (2026-11-23), inside the slot. */
  startUnit(request: ComfyUnitStartRequest): Promise<ComfyUnitStartRecord>;
  stopUnit(request: ComfyUnitStopRequest): Promise<ComfyUnitStopRecord>;
  /** mode.sh's CODING mode, where ComfyUI does not run: a start and a stop refuse before the slot. */
  readCodingMode(): boolean;
}

/**
 * The work the guardian never restarts, starts or stops ComfyUI under, read
 * lazily in the order a refusal names it: the host, then the ledger (a GPU
 * row, or a still or clip render), then the drivers between Runs (a Lab
 * ladder or chain). Shared by every idle restart and the System page's
 * switches (`comfyIdleWorkRefusal`).
 */
function idleWorkFacts(deps: Pick<ComfyIdleRestartDependencies, "profileId" | "activeLedgerJobs" | "activeDrivers">): ComfyIdleWorkFacts {
  const profileId = deps.profileId();
  if (profileId !== "dgx-spark") return { profileId, ledger: null, driver: null };
  const active = deps.activeLedgerJobs().find((job) => job.jobClass === "gpu" || isStillOrClipRender(job));
  if (active) return { profileId, ledger: `${active.kind} ${active.id}`, driver: null };
  return { profileId, ledger: null, driver: deps.activeDrivers()[0] ?? null };
}

/** The node packs' reload is the first idle restart in place; its dependencies are the shared ones. */
export type ComfyNodePackReloadDependencies = ComfyIdleRestartDependencies;

const IDLE_RESTART_DEPENDENCIES: ComfyIdleRestartDependencies = {
  profileId: IDLE_COMFY_POLICY_DEPENDENCIES.profileId,
  /* The unit read the start and stop themselves make, so the gate and the switch never read two different units. */
  readOwnership: () => COMFY_POLICY_SWITCH_DEPENDENCIES.readOwnership(),
  activeLedgerJobs: IDLE_COMFY_POLICY_DEPENDENCIES.activeLedgerJobs,
  activeDrivers: IDLE_COMFY_POLICY_DEPENDENCIES.activeDrivers,
  readPolicy: IDLE_COMFY_POLICY_DEPENDENCIES.readPolicy,
  readSwitches: IDLE_COMFY_POLICY_DEPENDENCIES.readSwitches,
  reserve: IDLE_COMFY_POLICY_DEPENDENCIES.reserve,
  heartbeat: IDLE_COMFY_POLICY_DEPENDENCIES.heartbeat,
  now: IDLE_COMFY_POLICY_DEPENDENCIES.now,
  owner: IDLE_COMFY_POLICY_DEPENDENCIES.owner,
  workerGeneration: async () => {
    const { GPU_WORKER_NAME } = await import("@/lib/projects/gpu-busy");
    const row = cockpitDb().prepare("SELECT generation FROM cockpit_worker_instances WHERE name = ?").get(GPU_WORKER_NAME) as { generation?: number } | undefined;
    return typeof row?.generation === "number" ? row.generation : 0;
  },
  restartInPlace: (request) => restartComfyInPlace(request),
  startUnit: (request) => startComfyUnit(request),
  stopUnit: (request) => stopComfyUnit(request),
  readCodingMode: () => readStudioCodingMode(),
};

export type ComfyIdleRestartOutcome<T = undefined> =
  /** Verified; `after` is what the caller ran inside the slot once it had. */
  | { readonly kind: "restarted"; readonly record: ComfyInPlaceRestartRecord; readonly after: T }
  /** Nothing ran. */
  | { readonly kind: "refused"; readonly reason: string }
  /** The restart was written ahead and did not verify; the journal entry is `failed` and holds restarts for 15 minutes. */
  | { readonly kind: "failed"; readonly reason: string; readonly record: ComfyPolicySwitchEntry | null };

export interface ComfyIdleRestartRequest<T> {
  readonly reason: Extract<ComfyInPlaceRestartRequest["reason"], "node-pack-reload" | "planner-start" | "system-page">;
  /** In plain words: the journal's detail, the trace and the slot's label. */
  readonly purpose: string;
  /** The slot owner's segment after the worker generation: `node-packs`, `planner-start`, `system-page`. */
  readonly slot: string;
  /**
   * Run INSIDE the heavy slot once the restart verified, before the slot is
   * let go: what the emptied pool is for (the planner brain's start), so no
   * Run claims the slot and loads into the pool first.
   */
  readonly afterRestart?: (record: ComfyInPlaceRestartRecord) => Promise<T>;
}

/**
 * RESTART THE SPARK'S COMFYUI IN PLACE WITH NO RUN BEHIND IT, through the
 * guardian, never beside it. Three callers: the node packs just installed
 * (`reloadComfyNodePacksWhenIdle`, 2026-09-27), the planner brain's start
 * when a resident ComfyUI holds the pool it needs (`planner-start`,
 * 2026-11-20, lib/projects/planner-residency.ts), and a person pressing the
 * System page's ComfyUI Restart (`restartComfyFromSystemPage`, 2026-11-23).
 *
 * The same conditions as the idle return to studio, which is the other
 * restart made with no Run behind it (`settleIdleComfyMemoryPolicy`):
 *
 *   1. the DGX Spark only;
 *   2. nothing on the ledger (a GPU row, or a still or clip render) and
 *      nothing driving work between Runs (a Lab ladder or chain);
 *   3. ComfyUI under studio or d0 (a d1 or an unknown policy is a person's to
 *      restart), no switch in flight, no failure hold, and the switch budget
 *      not spent (both restarts are optional, so they are budgeted like a
 *      return);
 *   4. the heavy slot, reserved atomically with "no GPU row is admitting,
 *      queued, claimed or running" and heartbeated, so a Run enqueued a moment
 *      later waits for the slot; named `comfy-policy:idle:<gpu worker
 *      generation>:<slot>:<owner>` so a Next that dies mid-restart has its
 *      hold reclaimed exactly as the idle return's is;
 *   5. `restartComfyInPlace`: write-ahead, the unit's own policy and owner
 *      expected after the mode lock, verified, residency marked cold;
 *   6. the caller's `afterRestart`, still inside the slot.
 *
 * A refusal before anything ran is `refused`, a restart that was written
 * ahead and did not verify is `failed`. Only `afterRestart` can throw, and
 * the slot is let go either way.
 */
export async function restartComfyInPlaceWhenIdle<T = undefined>(
  request: ComfyIdleRestartRequest<T>,
  overrides: Partial<ComfyIdleRestartDependencies> = {},
): Promise<ComfyIdleRestartOutcome<T>> {
  const deps: ComfyIdleRestartDependencies = { ...IDLE_RESTART_DEPENDENCIES, ...overrides };
  const refused = (reason: string): ComfyIdleRestartOutcome<T> => ({ kind: "refused", reason });
  let policy: "studio" | "d0";
  let lease: HeavyGpuLease;
  try {
    // 1-2. The Spark; nothing on the ledger, nothing driving work between Runs.
    const work = comfyIdleWorkRefusal("restart", idleWorkFacts(deps));
    if (work) return refused(work);
    // 3. A policy the Cockpit restarts, and a journal that allows a restart now
    // (the same pure checks GET /api/system reports, `comfyUnitActionRefusal`).
    const live = await deps.readPolicy();
    const refusal = comfyUnitActionRefusal("restart", { live, entries: deps.readSwitches(), nowMs: deps.now() });
    if (refusal) return refused(refusal);
    policy = live.id as "studio" | "d0";
    // 4. The heavy slot, atomically with an idle ledger.
    const generation = await deps.workerGeneration();
    const reservation = await deps.reserve(`comfy-policy:idle:${generation}:${request.slot}:${deps.owner}`, `ComfyUI · restart for ${request.purpose}`);
    if (!reservation.admitted) return refused(reservation.reason);
    lease = reservation.lease;
  } catch (error) {
    /* Everything before the slot only reads; a throw there ran nothing. */
    return refused(`the Cockpit could not read what it decides on: ${error instanceof Error ? error.message : String(error)}`);
  }
  const beat = deps.heartbeat(lease);
  try {
    // 5. The restart in place.
    let record: ComfyInPlaceRestartRecord;
    try {
      record = await deps.restartInPlace({ policy, reason: request.reason, purpose: request.purpose });
    } catch (error) {
      if (error instanceof ComfyMemoryPolicySwitchRefusal && error.record === null) return refused(error.message);
      return {
        kind: "failed",
        reason: error instanceof Error ? error.message : String(error),
        record: error instanceof ComfyMemoryPolicySwitchRefusal ? error.record : null,
      };
    }
    // 6. What the emptied pool is for, still inside the slot.
    const after = request.afterRestart ? await request.afterRestart(record) : (undefined as T);
    return { kind: "restarted", record, after };
  } finally {
    beat.stop();
    lease.release();
  }
}

/**
 * EMPTY COMFYUI FOR THE PLANNER BRAIN'S START (2026-11-20): the idle restart
 * in place, journaled `planner-start` under the slot
 * `comfy-policy:idle:<gpu worker generation>:planner-start:<owner>`, with the
 * start itself run inside the slot (`startPlannerThroughGuardian`,
 * lib/projects/planner-residency.ts), so no Run claims the slot and loads into
 * the emptied pool before the planner has it.
 */
export function restartComfyInPlaceForPlanner<T>(
  purpose: string,
  afterRestart: (record: ComfyInPlaceRestartRecord) => Promise<T>,
  overrides: Partial<ComfyIdleRestartDependencies> = {},
): Promise<ComfyIdleRestartOutcome<T>> {
  return restartComfyInPlaceWhenIdle({ reason: "planner-start", purpose, slot: "planner-start", afterRestart }, overrides);
}

/** What the System page's ComfyUI Restart answers: `held` is a refusal before anything ran (the route's 409). */
export interface SystemPageComfyRestartResult {
  readonly ok: boolean;
  readonly output: string;
  readonly held: boolean;
}

/**
 * THE SYSTEM PAGE'S COMFYUI RESTART, THROUGH THE ORCHESTRATOR (2026-11-23).
 *
 * The owner's rule (2026-11-20): ComfyUI is restarted by the orchestrator,
 * never by hand. The page's Restart ran `ComfyUI/comfyui-server.sh --restart`
 * through `controlService`: a pidfile script with no ledger check, outside the
 * heavy slot, writing nothing ahead and leaving the residency marker warm. On
 * the Spark it also did nothing at all and said "restarted": ComfyUI runs
 * under the zb-comfy user unit as `python main.py`, so the script found no
 * pidfile, its `pkill -f <dir>/main.py` matched nothing, and its start found
 * ComfyUI answering.
 *
 * Now it is the idle restart in place (`restartComfyInPlaceWhenIdle`), under
 * the journal reason `system-page` and the slot
 * `comfy-policy:idle:<gpu worker generation>:system-page:<owner>`, with every
 * condition the node packs' reload has and nothing of its own: an empty ledger
 * and no Lab ladder or chain, a studio or d0 ComfyUI, no switch in flight, no
 * failure hold, the restart budget, the heavy slot reserved atomically with
 * the idle ledger, then `restartComfyInPlace` (write-ahead, the unit's own
 * policy and owner expected after the mode lock, verified, residency cold).
 *
 * A refusal ran nothing and is `held`, in the guardian's own words, so the
 * page says why and nothing was restarted. A restart written ahead that did
 * not verify is a failure, and holds every restart off for 15 minutes.
 *
 * A COMFYUI THAT DOES NOT ANSWER IS RECOVERED, NOT REFUSED (2026-11-23). Its
 * policy reads `unknown`, which a restart in place refuses, so a hung
 * ComfyUI could only be brought back by hand. Restart now reads the policy
 * first, and when ComfyUI does not answer it takes the start path
 * (`startComfyFromSystemPage`): the unit restarted under its own policy,
 * with every condition that path has.
 */
export async function restartComfyFromSystemPage(
  overrides: Partial<ComfyIdleRestartDependencies> = {},
): Promise<SystemPageComfyRestartResult> {
  const deps: ComfyIdleRestartDependencies = { ...IDLE_RESTART_DEPENDENCIES, ...overrides };
  if (deps.profileId() === "dgx-spark" && !comfyPolicyAnswered(await deps.readPolicy())) {
    return startComfyFromSystemPage(overrides);
  }
  const purpose = "the System page";
  const outcome = await restartComfyInPlaceWhenIdle({ reason: "system-page", purpose, slot: "system-page" }, overrides);
  if (outcome.kind === "restarted") {
    const { record } = outcome;
    return { ok: true, held: false, output: `ComfyUI was restarted in place by the guardian, under ${record.policy.id}, in ${record.seconds} s.` };
  }
  if (outcome.kind === "failed") return { ok: false, held: false, output: outcome.reason };
  return systemPageHeld("restarted", outcome.reason, purpose);
}

/**
 * A System page switch the guardian refused before anything ran, said once:
 * the primitive's own refusal ("ComfyUI was not started for the System page:
 * ... Nothing was started.") as it is, the gate's reason wrapped in the same
 * words. Work on the ledger or a Lab driver is named with where it is acted
 * on: the header's work queue stops a row, or releases one whose work has
 * ended. Nothing forces it.
 */
function systemPageHeld(verb: "restarted" | "started" | "stopped", reason: string, purpose: string): SystemPageComfyRestartResult {
  const own = new RegExp(`^ComfyUI was not ${verb}\\b`);
  const pointer = /^(GPU work is on the ledger: |Lab (ladder|chain) )/.test(reason)
    ? "; wait for it, or stop it (or release it, if its work has ended) from the work queue in the header"
    : "";
  const output = own.test(reason)
    ? reason
    : `ComfyUI was not ${verb}: ${reason}${pointer}${/[.!?]$/.test(reason) && !pointer ? "" : "."} Nothing was ${verb}.`;
  emitTrace({
    source: "model",
    kind: "comfy.policy.switch",
    level: "warn",
    message: output,
    path: ["system-service", "comfy-memory-policy"],
    meta: { purpose, reason },
  });
  return { ok: false, held: true, output };
}

export type ComfySystemPageUnitOutcome<R> =
  | { readonly kind: "done"; readonly record: R }
  /** Nothing ran. */
  | { readonly kind: "refused"; readonly reason: string }
  /** Written ahead and did not verify: the entry is `failed`. */
  | { readonly kind: "failed"; readonly reason: string; readonly record: ComfyPolicySwitchEntry | null };

/**
 * THE SYSTEM PAGE'S START OR STOP OF THE SPARK'S COMFYUI UNIT, THROUGH THE
 * GUARDIAN (2026-11-23). The idle restart's conditions, from the same pure
 * checks GET /api/system reports (`comfyIdleWorkRefusal`,
 * `comfyUnitActionRefusal`):
 *
 *   1. the DGX Spark only;
 *   2. nothing on the ledger and no Lab ladder or chain running;
 *   3. for a start, ComfyUI NOT answering, not CODING mode, the unit's own
 *      policy studio or d0; for a stop, ComfyUI answering under studio or
 *      d0 and not CODING mode; for both, no switch in flight and the budget
 *      not spent, and for a stop no failure hold (a hold never keeps a
 *      render engine that is down from a person's start);
 *   4. the heavy slot, reserved atomically with the idle ledger, named
 *      `comfy-policy:idle:<gpu worker generation>:system-page-<action>:<owner>`
 *      so a Next that dies mid-switch has it reclaimed like the idle return's;
 *   5. `startComfyUnit` or `stopComfyUnit`, inside it.
 */
async function comfyUnitWhenIdle<R>(
  action: "start" | "stop",
  run: (deps: ComfyIdleRestartDependencies, purpose: string) => Promise<R>,
  overrides: Partial<ComfyIdleRestartDependencies>,
): Promise<ComfySystemPageUnitOutcome<R>> {
  const deps: ComfyIdleRestartDependencies = { ...IDLE_RESTART_DEPENDENCIES, ...overrides };
  const purpose = "the System page";
  const refused = (reason: string): ComfySystemPageUnitOutcome<R> => ({ kind: "refused", reason });
  let lease: HeavyGpuLease;
  try {
    // 1-2. The Spark; the ledger and the drivers.
    const work = comfyIdleWorkRefusal(action, idleWorkFacts(deps));
    if (work) return refused(work);
    // 3. ComfyUI, its unit's policy, the mode and the journal.
    const live = await deps.readPolicy();
    const refusal = comfyUnitActionRefusal(action, {
      live,
      unitPolicy: deps.readOwnership().unitPolicy,
      entries: deps.readSwitches(),
      nowMs: deps.now(),
      codingMode: deps.readCodingMode(),
    });
    if (refusal) return refused(refusal);
    // 4. The heavy slot, atomically with an idle ledger.
    const generation = await deps.workerGeneration();
    const reservation = await deps.reserve(`comfy-policy:idle:${generation}:system-page-${action}:${deps.owner}`, `ComfyUI · ${action} from ${purpose}`);
    if (!reservation.admitted) return refused(reservation.reason);
    lease = reservation.lease;
  } catch (error) {
    /* Everything before the slot only reads; a throw there ran nothing. */
    return refused(`the Cockpit could not read what it decides on: ${error instanceof Error ? error.message : String(error)}`);
  }
  const beat = deps.heartbeat(lease);
  try {
    // 5. The start or the stop.
    return { kind: "done", record: await run(deps, purpose) };
  } catch (error) {
    if (error instanceof ComfyMemoryPolicySwitchRefusal && error.record === null) return refused(error.message);
    return {
      kind: "failed",
      reason: error instanceof Error ? error.message : String(error),
      record: error instanceof ComfyMemoryPolicySwitchRefusal ? error.record : null,
    };
  } finally {
    beat.stop();
    lease.release();
  }
}

/**
 * THE SYSTEM PAGE'S COMFYUI START ON THE SPARK, THROUGH THE ORCHESTRATOR
 * (2026-11-23), and its Restart (or Recover) of a ComfyUI that does not
 * answer. It ran `ComfyUI/comfyui-server.sh --start`, which on the Spark found
 * no launcher and exited with a WSL setup instruction. Now it is the unit's
 * own start, through `comfyUnitWhenIdle` and `startComfyUnit`, journaled
 * `system-page-start`. A refusal ran nothing and is `held` (409); a start
 * that was written ahead and did not verify is a failure (500).
 */
export async function startComfyFromSystemPage(
  overrides: Partial<ComfyIdleRestartDependencies> = {},
): Promise<SystemPageComfyRestartResult> {
  const outcome = await comfyUnitWhenIdle("start", (deps, purpose) => deps.startUnit({ purpose }), overrides);
  if (outcome.kind === "done") {
    const { record } = outcome;
    return {
      ok: true,
      held: false,
      output: record.unitWas === "active"
        ? `ComfyUI was not answering; the guardian restarted its unit under ${record.policy.id}, and it answered in ${record.seconds} s.`
        : `ComfyUI was started by the guardian under ${record.policy.id}, in ${record.seconds} s.`,
    };
  }
  if (outcome.kind === "failed") return { ok: false, held: false, output: outcome.reason };
  return systemPageHeld("started", outcome.reason, "the System page");
}

/**
 * THE SYSTEM PAGE'S COMFYUI STOP ON THE SPARK, THROUGH THE ORCHESTRATOR
 * (2026-11-23). It ran `ComfyUI/comfyui-server.sh --stop`, which on the Spark
 * killed nothing (no pidfile; its `pkill -f <dir>/main.py` cannot match the
 * unit's `python main.py`) and printed "ComfyUI stopped." while ComfyUI kept
 * running and kept its pool. Now it is the unit's own stop job, through
 * `comfyUnitWhenIdle` and `stopComfyUnit`, journaled `system-page-stop`, and
 * it says stopped only once nothing answers.
 */
export async function stopComfyFromSystemPage(
  overrides: Partial<ComfyIdleRestartDependencies> = {},
): Promise<SystemPageComfyRestartResult> {
  const outcome = await comfyUnitWhenIdle("stop", (deps, purpose) => deps.stopUnit({ purpose }), overrides);
  if (outcome.kind === "done") {
    const { record } = outcome;
    return { ok: true, held: false, output: `ComfyUI was stopped by the guardian (it ran under ${record.from.id}), in ${record.seconds} s. It stays stopped until it is started again.` };
  }
  if (outcome.kind === "failed") return { ok: false, held: false, output: outcome.reason };
  return systemPageHeld("stopped", outcome.reason, "the System page");
}

/* ------------------------------ what the System page shows of the unit */

/** A journal entry, as the System page reads it. */
export interface ComfySystemPageSwitch {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly phase: string;
  readonly issuedAt: string;
  readonly closedAt: string | null;
  readonly detail: string | null;
}

/**
 * EVERYTHING THE SYSTEM PAGE EXPLAINS A SPARK COMFYUI BY (2026-11-23), read
 * for GET /api/system: whether it answers and under which policy, the unit's
 * own state from the one read-only probe, who set its policy, a switch in
 * flight, a failure hold, the last journal entry, CODING mode, and what each
 * switch would be refused with right now, from the same pure checks the
 * route makes (the heavy slot and ComfyUI's /queue are read only when one is
 * pressed). The page's words are `comfyCondition` (lib/system/system-health.ts).
 */
export interface ComfySystemPageState {
  readonly answering: boolean;
  readonly policy: { readonly id: string; readonly argv: string | null; readonly detail: string | null };
  readonly unit: {
    readonly ok: boolean;
    readonly activeState: string | null;
    readonly subState: string | null;
    readonly result: string | null;
    readonly nRestarts: number | null;
    readonly mainPid: number | null;
    readonly mainStartedAt: string | null;
    readonly inactiveSince: string | null;
    readonly output: string;
  };
  readonly unitPolicy: "studio" | "d0" | "d1" | null;
  readonly setBy: "cockpit" | "hand";
  readonly inFlight: ComfySystemPageSwitch | null;
  readonly hold: { readonly since: string; readonly until: string; readonly detail: string | null } | null;
  readonly last: ComfySystemPageSwitch | null;
  readonly codingMode: boolean;
  readonly refusals: { readonly start: string | null; readonly stop: string | null; readonly restart: string | null };
  readonly observedAt: string;
}

export interface ComfySystemPageStateDependencies
  extends Pick<ComfyIdleRestartDependencies, "profileId" | "readOwnership" | "activeLedgerJobs" | "activeDrivers" | "readSwitches" | "readCodingMode" | "now"> {
  readPolicy(): Promise<ComfyMemoryPolicy>;
  probeUnit(): Promise<ComfyUnitProbe>;
}

const SYSTEM_PAGE_STATE_DEPENDENCIES: ComfySystemPageStateDependencies = {
  profileId: IDLE_RESTART_DEPENDENCIES.profileId,
  readOwnership: IDLE_RESTART_DEPENDENCIES.readOwnership,
  activeLedgerJobs: IDLE_RESTART_DEPENDENCIES.activeLedgerJobs,
  activeDrivers: IDLE_RESTART_DEPENDENCIES.activeDrivers,
  readSwitches: IDLE_RESTART_DEPENDENCIES.readSwitches,
  readCodingMode: IDLE_RESTART_DEPENDENCIES.readCodingMode,
  now: IDLE_RESTART_DEPENDENCIES.now,
  /* The page polls every 5 s: the policy read waits as long as the service card's own /system_stats probe (1.5 s). */
  readPolicy: () => readComfyMemoryPolicy(() => readComfyLaunchArgv(1_500)),
  probeUnit: () => probeComfyUnit(),
};

function systemPageSwitch(entry: ComfyPolicySwitchEntry | undefined): ComfySystemPageSwitch | null {
  return entry
    ? { id: entry.id, from: entry.from, to: entry.to, reason: entry.reason, phase: entry.phase, issuedAt: entry.issuedAt, closedAt: entry.closedAt, detail: entry.detail }
    : null;
}

/** The System page's reading of the Spark's ComfyUI; null anywhere else, where the page reads as it always did. */
export async function comfySystemPageState(
  overrides: Partial<ComfySystemPageStateDependencies> = {},
): Promise<ComfySystemPageState | null> {
  const deps: ComfySystemPageStateDependencies = { ...SYSTEM_PAGE_STATE_DEPENDENCIES, ...overrides };
  if (deps.profileId() !== "dgx-spark") return null;
  const [live, probe] = await Promise.all([deps.readPolicy(), deps.probeUnit()]);
  const nowMs = deps.now();
  const owner = deps.readOwnership();
  const entries = deps.readSwitches();
  const codingMode = deps.readCodingMode();
  const answering = comfyPolicyAnswered(live);
  const workFacts = idleWorkFacts(deps);
  const unit = {
    ok: probe.ok,
    activeState: probe.activeState,
    subState: probe.subState ?? null,
    result: probe.result ?? null,
    nRestarts: probe.nRestarts ?? null,
    mainPid: probe.mainPid ?? null,
    mainStartedAt: probe.mainStartedAt ?? null,
    inactiveSince: probe.inactiveSince ?? null,
    output: probe.output,
  };
  const facts = { live, unitPolicy: owner.unitPolicy, entries, nowMs, codingMode, unit };
  const probeRefusal = probe.ok ? null : `the zb-comfy user unit did not answer a read-only probe (${probe.output})`;
  const start = comfyIdleWorkRefusal("start", workFacts) ?? comfyUnitActionRefusal("start", facts) ?? probeRefusal;
  const unitHoldsLive = owner.unitPolicy === live.id;
  const stop = comfyIdleWorkRefusal("stop", workFacts) ?? comfyUnitActionRefusal("stop", facts) ?? probeRefusal
    ?? (unitHoldsLive ? null : `ComfyUI runs under ${live.id}, but its unit holds ${owner.unitPolicy ?? "no policy"}, so it is not the unit's ComfyUI to stop`);
  /* Restart takes the start path while ComfyUI does not answer, so it is refused exactly as a start is. */
  const restart = !answering
    ? start
    : comfyIdleWorkRefusal("restart", workFacts) ?? comfyUnitActionRefusal("restart", facts) ?? probeRefusal
      ?? (unitHoldsLive ? null : `ComfyUI runs under ${live.id}, but its unit holds ${owner.unitPolicy ?? "no policy"}, so a restart would move it`);
  const inFlight = entries.find((entry) => comfyPolicySwitchInFlight(entry, nowMs));
  const hold = comfyPolicySwitchHold(entries, nowMs);
  return {
    answering,
    policy: { id: live.id, argv: live.argv, detail: live.detail },
    unit,
    unitPolicy: owner.unitPolicy,
    setBy: owner.setBy,
    inFlight: systemPageSwitch(inFlight),
    hold: hold ? { since: hold.since, until: new Date(Date.parse(hold.since) + SWITCH_FAILURE_HOLD_MS).toISOString(), detail: hold.detail } : null,
    last: systemPageSwitch(entries[entries.length - 1]),
    codingMode,
    refusals: { start, stop, restart },
    observedAt: new Date(nowMs).toISOString(),
  };
}

export type ComfyNodePackReloadOutcome =
  | { readonly kind: "restarted"; readonly record: ComfyInPlaceRestartRecord }
  /** Nothing ran: ComfyUI loads the packs at its next start. */
  | { readonly kind: "refused"; readonly reason: string }
  /** The restart was written ahead and did not verify; the journal entry is `failed` and holds restarts for 15 minutes. */
  | { readonly kind: "failed"; readonly reason: string; readonly record: ComfyPolicySwitchEntry | null };

/**
 * RESTART THE SPARK'S COMFYUI SO IT LOADS THE NODE PACKS JUST INSTALLED
 * (2026-09-27), through the guardian, never beside it. `studio-ensure.sh`
 * installs `comfy-nodes/<pack>` into ComfyUI's custom_nodes and then asks
 * this (POST /api/system/comfy/node-packs) instead of running
 * restart-comfy-user.sh itself, which checked the card from outside and could
 * restart ComfyUI under a Run claimed a moment later, or into a policy a
 * switch had just moved. The conditions are `restartComfyInPlaceWhenIdle`'s,
 * under the slot `comfy-policy:idle:<gpu worker generation>:node-packs:<owner>`
 * and the journal reason `node-pack-reload`.
 *
 * Never throws: a refusal before anything ran is `refused`, a restart that
 * was written ahead and did not verify is `failed`.
 */
export async function reloadComfyNodePacksWhenIdle(
  purpose: string,
  overrides: Partial<ComfyNodePackReloadDependencies> = {},
): Promise<ComfyNodePackReloadOutcome> {
  const outcome = await restartComfyInPlaceWhenIdle({ reason: "node-pack-reload", purpose, slot: "node-packs" }, overrides);
  if (outcome.kind === "refused") {
    emitTrace({
      source: "model",
      kind: "comfy.policy.switch",
      level: "info",
      message: `ComfyUI is not restarted for ${purpose}; it loads it at its next start (${outcome.reason})`,
      path: ["system", "comfy-node-packs"],
      meta: { purpose, reason: outcome.reason },
    });
    return outcome;
  }
  if (outcome.kind === "restarted") return { kind: "restarted", record: outcome.record };
  return outcome;
}

/* ------------------------------ reclaiming an idle pool at the OOM edge */

/**
 * THE OOM EDGE, AND HOW MUCH A RECLAIM MUST GIVE BACK (2026-11-20).
 *
 * At 22:45 UTC the owner's System chip read "memory 93% · OOM edge": 113.6 of
 * 121.7 GB in use, 8 GB available, swap 15 of 15, the GPU at 0% and nothing
 * queued. Idle: ComfyUI (up five days) held 48,016 MiB of CUDA allocations
 * and 27.5 GB resident, and the planner brain 22,277 MiB and 4.2 GB while its
 * pass waited at a gate. Nothing in the guardian looked at an idle pool, and
 * the System page's ComfyUI restart was a bare script outside the heavy slot
 * (until 2026-11-23: now `restartComfyFromSystemPage`, above).
 *
 * THE EDGE is `HOST_MIN_AVAILABLE_GB` (12 GiB unless
 * COCKPIT_RENDER_MIN_AVAILABLE_GB says otherwise): the floor below which the
 * guardian makes every model load WAIT. An idle pool under it has already
 * blocked the next load, and with the swap spent it is one allocation from the
 * OOM killer. MemAvailable only; nothing here reads swap (AGENTS.md).
 *
 * THE TARGET, once the reclaim has released the planner, is the edge plus the
 * planner-start row (`plannerStartMinAvailableGiB`, 28 GiB): the next pass
 * starts the planner again through the guarded start, and a reclaim that left
 * less than that above the edge would put the machine back on it the moment
 * the planner returned. With the planner kept (a pass is writing) or not a
 * service, the target is the edge itself.
 */
export const IDLE_RECLAIM_POLICY = Object.freeze({
  edgeGiB: HOST_MIN_AVAILABLE_GB,
  plannerReturnGiB: plannerStartMinAvailableGiB(),
  /** After a reclaim that left the pool under the edge, none is tried for this long. */
  holdMs: SWITCH_FAILURE_HOLD_MS,
  /** Let the pool settle after a release or a restart before it is read again. */
  settleMs: 3_000,
});

/*
 * The hold a reclaim leaves when it did not lift the pool over the edge: an
 * idle machine must never loop releases and restarts. Durable, so every Next
 * instance's worker reads the same answer.
 */
const IDLE_RECLAIM_HOLD_KEY = "model-residency.idle-reclaim-hold";

export interface IdleReclaimHold {
  readonly since: string;
  readonly untilMs: number;
  readonly availableGiB: number | null;
}

export function readIdleReclaimHold(): IdleReclaimHold | null {
  try {
    const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(IDLE_RECLAIM_HOLD_KEY) as { value?: string } | undefined;
    if (!row?.value) return null;
    const value = JSON.parse(row.value) as Record<string, unknown>;
    if (typeof value.since !== "string" || typeof value.untilMs !== "number") return null;
    return { since: value.since, untilMs: value.untilMs, availableGiB: typeof value.availableGiB === "number" ? value.availableGiB : null };
  } catch {
    return null;
  }
}

function writeIdleReclaimHold(hold: IdleReclaimHold): void {
  cockpitDb().prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(IDLE_RECLAIM_HOLD_KEY, JSON.stringify(hold), hold.since);
}

export interface IdleReclaimDependencies
  extends Pick<
    IdleComfyPolicyDependencies,
    "profileId" | "activeLedgerJobs" | "activeDrivers" | "readPolicy" | "readSwitches" | "reserve" | "heartbeat" | "now" | "owner"
  > {
  readHostMemory(): HostMemoryPressure;
  /** A Director planning pass writing right now, or null: the planner is never released under one. */
  planningPassInFlight(): { readonly id: string; readonly scope: string } | null;
  /** The guardian's release, which never waits here: a pass that starts meanwhile refuses it instead. */
  releasePlanner(render: PlannerReleaseRender, assertLive: () => void): Promise<PlannerReleaseOutcome>;
  restartInPlace(request: ComfyInPlaceRestartRequest): Promise<ComfyInPlaceRestartRecord>;
  /** Projects with a planning pass queued or running: where the activity line goes. */
  projectsWaitingOnPlanner(): readonly string[];
  logActivity(projectId: string, message: string): void;
  sleep(ms: number): Promise<void>;
  deadLetter(site: string, error: unknown): void;
}

const IDLE_RECLAIM_DEPENDENCIES: IdleReclaimDependencies = {
  profileId: IDLE_COMFY_POLICY_DEPENDENCIES.profileId,
  activeLedgerJobs: IDLE_COMFY_POLICY_DEPENDENCIES.activeLedgerJobs,
  activeDrivers: IDLE_COMFY_POLICY_DEPENDENCIES.activeDrivers,
  readPolicy: IDLE_COMFY_POLICY_DEPENDENCIES.readPolicy,
  readSwitches: IDLE_COMFY_POLICY_DEPENDENCIES.readSwitches,
  reserve: IDLE_COMFY_POLICY_DEPENDENCIES.reserve,
  heartbeat: IDLE_COMFY_POLICY_DEPENDENCIES.heartbeat,
  now: IDLE_COMFY_POLICY_DEPENDENCIES.now,
  owner: IDLE_COMFY_POLICY_DEPENDENCIES.owner,
  readHostMemory: () => readHostMemoryPressure(),
  planningPassInFlight: () => planningPassInFlight(),
  releasePlanner: (render, assertLive) => releasePlannerForRender(render, assertLive, { passWaitMs: 0 }),
  restartInPlace: (request) => restartComfyInPlace(request),
  projectsWaitingOnPlanner: () => projectsWaitingOnPlanner(),
  logActivity: (projectId, message) => {
    void logActivity(projectId, "guardian", message, "warn").catch(() => undefined);
  },
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  deadLetter: telemetryDeadLetter,
};

export type IdleReclaimOutcome =
  /** Not the Spark, work on the ledger or between Runs, or the pool over the edge: nothing read further, nothing written. */
  | { readonly kind: "none" }
  /** At the edge, and the guardian may not act now; the reason is traced. */
  | { readonly kind: "skipped"; readonly reason: string; readonly availableGiB: number }
  | {
    readonly kind: "reclaimed";
    readonly planner: "released" | "kept" | "down" | "refused";
    readonly comfy: "restarted" | "not-needed" | "refused" | "failed";
    readonly beforeGiB: number;
    readonly afterGiB: number | null;
    /** The pool is still under the edge: no reclaim for `IDLE_RECLAIM_POLICY.holdMs`. */
    readonly held: boolean;
    readonly message: string;
  };

const gibText = (value: number | null): string => (value === null ? "an unreadable amount" : `${value.toFixed(1)} GiB`);

/**
 * RECLAIM AN IDLE POOL AT THE OOM EDGE (DGX Spark, 2026-11-20). Called by
 * the GPU worker when it finds nothing to claim, after the idle return to
 * studio, through the guardian and never beside it. In this order:
 *
 *   1. the DGX Spark only;
 *   2. nothing on the ledger (a GPU row, or a still or clip render) and
 *      nothing driving work between Runs (a Lab ladder or chain);
 *   3. MemAvailable under the edge (`IDLE_RECLAIM_POLICY`); unreadable is no
 *      opinion, and a pool over the edge is left alone;
 *   4. no hold from a reclaim that did not help;
 *   5. ComfyUI under studio or d0 (a d1 or an unknown policy is a person's),
 *      no switch in flight, no failure hold, and the shared restart budget
 *      not spent (four in fifteen minutes, with every other optional restart);
 *   6. the heavy slot, reserved atomically with "no GPU row is admitting,
 *      queued, claimed or running", named `comfy-policy:idle:<generation>:
 *      idle-reclaim:<owner>` so a dead Next's hold is reclaimed;
 *   7. inside it, the planner brain released through the guardian's own
 *      release (`releasePlannerForRender`), unless a planning pass is writing:
 *      a pass is never cut off, and the next pass starts the planner again
 *      through its guarded start;
 *   8. ComfyUI restarted empty in place (`restartComfyInPlace`, reason
 *      `idle-reclaim`) only if the pool is still under its target;
 *   9. one trace line, and one activity line on each project whose planning
 *      passes are waiting, saying what was released and why; a pool still
 *      under the edge holds every reclaim for fifteen minutes.
 *
 * The 4B chat brain and the VLM critic are never touched. Never throws: an
 * error is dead-lettered, and the slot is let go whatever happens in it.
 */
export async function reclaimIdlePoolAtOomEdge(
  generation: number,
  overrides: Partial<IdleReclaimDependencies> & { readonly assertLive?: () => void } = {},
): Promise<IdleReclaimOutcome> {
  const deps: IdleReclaimDependencies = { ...IDLE_RECLAIM_DEPENDENCIES, ...overrides };
  const assertLive = overrides.assertLive ?? (() => undefined);
  const policy = IDLE_RECLAIM_POLICY;
  const trace = (level: "info" | "warn" | "error" | "good", message: string, meta: Record<string, unknown>): void => {
    emitTrace({ source: "model", kind: "model.idle-reclaim", level, message, path: ["gpu-worker", "model-residency"], meta: { generation, edgeGiB: policy.edgeGiB, ...meta } });
  };
  let before: number;
  let live: ComfyMemoryPolicy;
  let lease: HeavyGpuLease;
  try {
    // 1. The Spark.
    if (deps.profileId() !== "dgx-spark") return { kind: "none" };
    // 2. Nothing on the ledger, nothing driving work between Runs.
    if (deps.activeLedgerJobs().some((job) => job.jobClass === "gpu" || isStillOrClipRender(job))) return { kind: "none" };
    if (deps.activeDrivers().length > 0) return { kind: "none" };
    // 3. The edge.
    const reading = deps.readHostMemory().availableGb;
    if (reading === null || reading >= policy.edgeGiB) return { kind: "none" };
    before = reading;
    const skip = (reason: string): IdleReclaimOutcome => {
      trace("warn", `The idle pool is at the OOM edge (${gibText(before)} available, the edge is ${policy.edgeGiB} GiB) and nothing was reclaimed: ${reason}.`, { reason, availableGiB: Number(before.toFixed(2)) });
      return { kind: "skipped", reason, availableGiB: before };
    };
    // 4. A reclaim that did not help holds the next.
    const nowMs = deps.now();
    const held = readIdleReclaimHold();
    if (held && nowMs < held.untilMs) {
      return skip(`a reclaim at ${held.since} left the pool at ${gibText(held.availableGiB)}, still under the edge, so none is tried again before ${new Date(held.untilMs).toISOString()}`);
    }
    // 5. A policy the Cockpit restarts, and a journal that allows a restart now.
    live = await deps.readPolicy();
    if (live.id !== "studio" && live.id !== "d0") return skip(`ComfyUI runs under ${live.id}, and the Cockpit restarts only a studio or d0 ComfyUI`);
    const entries = deps.readSwitches();
    const inFlight = entries.find((entry) => comfyPolicySwitchInFlight(entry, nowMs));
    if (inFlight) return skip(`a ComfyUI memory-mode switch (${inFlight.from} to ${inFlight.to}) is in flight`);
    const hold = comfyPolicySwitchHold(entries, nowMs);
    if (hold) return skip(`a ComfyUI restart failed at ${hold.since}, and nothing restarts ComfyUI for 15 minutes after one`);
    const recent = comfyPolicySwitchesInWindow(entries, nowMs);
    if (recent.length >= SWITCH_RETURN_BUDGET) {
      return skip(`ComfyUI has been restarted ${recent.length} times in 15 minutes, the most an optional restart may add to`);
    }
    // 6. The heavy slot, atomically with an idle ledger.
    const reservation = await deps.reserve(`comfy-policy:idle:${generation}:idle-reclaim:${deps.owner}`, "Guardian · reclaim the idle pool at the OOM edge");
    if (!reservation.admitted) return skip(reservation.reason);
    lease = reservation.lease;
  } catch (error) {
    /* Everything before the slot only reads; a throw there ran nothing. */
    deps.deadLetter("gpu-worker.idle-reclaim", error);
    return { kind: "none" };
  }

  const beat = deps.heartbeat(lease);
  try {
    assertLive();
    // 7. The planner, only if no pass is writing.
    let planner: "released" | "kept" | "down" | "refused";
    let plannerWords: string;
    const pass = deps.planningPassInFlight();
    if (pass) {
      planner = "kept";
      plannerWords = `Kept the planner brain: the Director's planning pass (${pass.scope}) is writing, and a pass is never cut off.`;
    } else {
      try {
        const released = await deps.releasePlanner({ workload: "idle-reclaim" }, assertLive);
        planner = released.action === "released" ? "released" : "down";
        plannerWords = planner === "released"
          ? "Released the idle planner brain; the next planning pass starts it again through its guarded start."
          : "The planner brain was already down.";
      } catch (error) {
        planner = "refused";
        plannerWords = `The planner brain was not released (${error instanceof Error ? error.message : String(error)}).`;
      }
    }
    assertLive();
    if (planner === "released") await deps.sleep(policy.settleMs);
    // 8. ComfyUI, only if the pool still needs it.
    const afterPlanner = deps.readHostMemory().availableGb;
    const target = policy.edgeGiB + (planner === "released" ? policy.plannerReturnGiB : 0);
    let comfy: "restarted" | "not-needed" | "refused" | "failed" = "not-needed";
    let comfyWords = afterPlanner === null
      ? "ComfyUI was left as it is: the pool could not be read after the planner."
      : `ComfyUI was left as it is: ${gibText(afterPlanner)} covers the ${target} GiB a reclaim must leave.`;
    if (afterPlanner !== null && afterPlanner < target) {
      try {
        await deps.restartInPlace({ policy: live.id as "studio" | "d0", reason: "idle-reclaim", purpose: "the idle pool at the OOM edge", assertLive });
        comfy = "restarted";
        comfyWords = `Restarted ComfyUI empty in place under ${live.id}: ${gibText(afterPlanner)} was under the ${target} GiB a reclaim must leave.`;
        await deps.sleep(policy.settleMs);
      } catch (error) {
        comfy = error instanceof ComfyMemoryPolicySwitchRefusal && error.record === null ? "refused" : "failed";
        comfyWords = `ComfyUI was not restarted (${error instanceof Error ? error.message : String(error)}).`;
      }
    }
    // 9. Say what was released and why; hold the next reclaim if this one did not help.
    const after = deps.readHostMemory().availableGb;
    const stillAtEdge = after !== null && after < policy.edgeGiB;
    if (stillAtEdge) {
      writeIdleReclaimHold({ since: new Date(deps.now()).toISOString(), untilMs: deps.now() + policy.holdMs, availableGiB: after });
    }
    const message = `The guardian reclaimed the idle pool at the OOM edge: ${gibText(before)} was available, under the ${policy.edgeGiB} GiB edge, with nothing rendering or queued. `
      + `${plannerWords} ${comfyWords} Now ${gibText(after)} is available.`
      + (stillAtEdge ? ` That is still under the edge, so no reclaim is tried for ${Math.round(policy.holdMs / 60_000)} minutes.` : "");
    trace(stillAtEdge ? "warn" : "good", message, { planner, comfy, beforeGiB: Number(before.toFixed(2)), afterGiB: after === null ? null : Number(after.toFixed(2)), held: stillAtEdge });
    if (planner === "released" || comfy === "restarted") {
      for (const projectId of deps.projectsWaitingOnPlanner()) deps.logActivity(projectId, message);
    }
    return { kind: "reclaimed", planner, comfy, beforeGiB: before, afterGiB: after, held: stillAtEdge, message };
  } catch (error) {
    /* The worker's generation fence: a superseded loop stops here, the slot still let go. */
    deps.deadLetter("gpu-worker.idle-reclaim", error);
    return { kind: "skipped", reason: error instanceof Error ? error.message : String(error), availableGiB: before };
  } finally {
    beat.stop();
    lease.release();
  }
}

/* ------------------------------------ emptying the pool for a trainer */

/**
 * A refusal from the `external-trainer` row: the Training Run fails with this
 * sentence, nothing re-admits it, and nothing falls back. `stage` says how far
 * the guardian got (so the Run's evidence says whether ComfyUI was restarted).
 */
export class ExternalTrainerRefusal extends Error {
  readonly requirementId = EXTERNAL_TRAINER_REQUIREMENT.id;
  readonly stage: "host" | "planner" | "comfy-policy" | "comfy-restart" | "host-memory";
  readonly evidence: Readonly<Record<string, unknown>>;

  constructor(message: string, stage: ExternalTrainerRefusal["stage"], evidence: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.name = "ExternalTrainerRefusal";
    this.stage = stage;
    this.evidence = evidence;
  }
}

export interface ExternalTrainerPrepareDependencies {
  profileId(): string;
  releasePlanner: typeof releasePlannerForRender;
  readPolicy(): Promise<ComfyMemoryPolicy>;
  readSwitches(): readonly ComfyPolicySwitchEntry[];
  restartInPlace(request: ComfyInPlaceRestartRequest): Promise<ComfyInPlaceRestartRecord>;
  readHostMemory(): HostMemoryPressure;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** How long to wait for the pool after ComfyUI's restart before refusing. */
  readonly hostWaitMs: number;
}

const EXTERNAL_TRAINER_DEPENDENCIES: ExternalTrainerPrepareDependencies = {
  profileId: () => currentRuntimePolicy().id,
  releasePlanner: releasePlannerForRender,
  readPolicy: () => readComfyMemoryPolicy(),
  readSwitches: () => readComfyPolicySwitches(),
  restartInPlace: (request) => restartComfyInPlace(request),
  readHostMemory: () => readHostMemoryPressure(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  hostWaitMs: 120_000,
};

export interface ExternalTrainerPrepared {
  readonly requirementId: "external-trainer";
  readonly planner: Awaited<ReturnType<typeof releasePlannerForRender>>;
  readonly comfyRestart: ComfyInPlaceRestartRecord;
  readonly host: { readonly availableGiB: number; readonly neededGiB: number; readonly frames: number; readonly waitedMs: number };
}

/**
 * THE `external-trainer` ROW, APPLIED (issue #181). Called by the Training
 * Run's runner INSIDE the heavy slot it holds, with nothing submitted to
 * ComfyUI, before the trainer is started. In this order:
 *
 *   1. the DGX Spark only (training is host-scoped there);
 *   2. the frame bucket must be one G0 measured, or nothing says it fits;
 *   3. the planner released (`plannerReleaseFor("external-trainer")`, D6);
 *   4. ComfyUI under studio or d0 (a d1 or an unknown policy is a person's to
 *      restart), no switch in flight and no failure hold in the journal;
 *   5. ComfyUI restarted IN PLACE under its own policy (`restartComfyInPlace`,
 *      reason `external-trainer`, this Run excluded from its claimed-Run
 *      check): written ahead, verified, residency marked cold. Not budgeted:
 *      the Run needs it, as a BF16 Run needs its switch into d0;
 *   6. the pool: MemAvailable at least G0's drop for the bucket plus the
 *      watchdog floor and the margin, waited for up to two minutes after the
 *      restart. Unreadable is a refusal here, unlike a render's wait: the
 *      trainer runs unattended for hours and its watchdog reads the same file.
 *
 * Any failure throws `ExternalTrainerRefusal` with the stage it reached.
 * Nothing here reads a memory gauge to decide a restart, and nothing is
 * retried: a refusal is the guardian's, and the Run stops.
 */
export async function prepareExternalTrainer(
  input: { readonly jobId: string; readonly runId: string; readonly frames: number; readonly assertLive?: () => void },
  overrides: Partial<ExternalTrainerPrepareDependencies> = {},
): Promise<ExternalTrainerPrepared> {
  const deps: ExternalTrainerPrepareDependencies = { ...EXTERNAL_TRAINER_DEPENDENCIES, ...overrides };
  const assertLive = input.assertLive ?? (() => undefined);
  const row = EXTERNAL_TRAINER_REQUIREMENT;
  const refuse = (message: string, stage: ExternalTrainerRefusal["stage"], evidence: Record<string, unknown> = {}): never => {
    emitTrace({
      source: "model",
      kind: "model.prepare",
      level: "warn",
      message: `Training run refused by the ${row.id} row (${stage}): ${message}`,
      jobId: input.jobId,
      path: ["model-residency", "external-trainer"],
      meta: { stage, requirement: row.id, ...evidence },
    });
    throw new ExternalTrainerRefusal(message, stage, evidence);
  };
  // 1. Host scope.
  if (deps.profileId() !== "dgx-spark") {
    refuse("Training runs only on the DGX Spark (host scope, issue #181); this machine is not one. Nothing was started.", "host");
  }
  // 2. A measured bucket.
  const neededGiB = externalTrainerMinAvailableGiB(input.frames);
  if (neededGiB === null) {
    refuse(`No run has measured a trainer at ${input.frames} frames on this machine (G0 measured 1, 49 and 121), so nothing says it fits. Nothing was started.`, "host", { frames: input.frames });
  }
  // 3. The planner.
  let planner: ExternalTrainerPrepared["planner"];
  try {
    planner = await deps.releasePlanner(plannerReleaseFor("external-trainer", { workload: "training", runId: input.jobId })!, assertLive);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error), "planner");
  }
  assertLive();
  // 4. A policy the Cockpit restarts, and a journal that allows it now.
  const live = await deps.readPolicy();
  assertLive();
  if (live.id !== "studio" && live.id !== "d0") {
    refuse(`ComfyUI runs under ${live.id} (${live.argv ?? "unreadable flags"}), and the Cockpit restarts only a studio or d0 ComfyUI, so it cannot be emptied for the trainer. Nothing was started.`, "comfy-policy", { policy: live.id });
  }
  const entries = deps.readSwitches();
  const nowMs = deps.now();
  const inFlight = entries.find((entry) => comfyPolicySwitchInFlight(entry, nowMs));
  if (inFlight) {
    refuse(`A ComfyUI memory-mode switch (${inFlight.from} to ${inFlight.to}) is in flight, so ComfyUI cannot be emptied for the trainer now. Nothing was started.`, "comfy-policy", { switchId: inFlight.id });
  }
  const hold = comfyPolicySwitchHold(entries, nowMs);
  if (hold) {
    refuse(`A ComfyUI restart failed at ${hold.since} (${hold.detail ?? "no detail"}), and nothing restarts ComfyUI for 15 minutes after one, so it cannot be emptied for the trainer. Nothing was started.`, "comfy-policy", { switchId: hold.switchId });
  }
  // 5. ComfyUI restarted empty, under its own policy.
  let comfyRestart: ComfyInPlaceRestartRecord;
  try {
    comfyRestart = await deps.restartInPlace({
      policy: live.id as "studio" | "d0",
      reason: row.restartReason,
      purpose: `training run ${input.runId.slice(0, 8)}`,
      jobId: input.jobId,
      assertLive,
    });
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error), "comfy-restart", {
      switchId: error instanceof ComfyMemoryPolicySwitchRefusal ? error.record?.id ?? null : null,
    });
  }
  assertLive();
  // 6. The pool.
  const started = deps.now();
  let host = deps.readHostMemory();
  while ((host.availableGb === null || host.availableGb < neededGiB!) && deps.now() - started < deps.hostWaitMs) {
    await deps.sleep(2_000);
    assertLive();
    host = deps.readHostMemory();
  }
  if (host.availableGb === null) {
    refuse("/proc/meminfo could not be read, and a trainer runs unattended for hours with a watchdog that reads it. Nothing was started.", "host-memory");
  }
  if (host.availableGb! < neededGiB!) {
    refuse(
      `The pool has ${host.availableGb!.toFixed(1)} GiB available after ComfyUI was emptied and the planner released, and a ${input.frames}-frame run needs ${neededGiB} GiB `
        + `(G0's pool drop ${row.measuredPoolDropGiB[String(input.frames)]} GiB, the ${row.watchdogFloorGiB} GiB watchdog floor and a ${row.marginGiB} GiB margin). Nothing was started.`,
      "host-memory",
      { availableGiB: Number(host.availableGb!.toFixed(2)), neededGiB, frames: input.frames },
    );
  }
  const prepared: ExternalTrainerPrepared = Object.freeze({
    requirementId: row.id,
    planner,
    comfyRestart,
    host: Object.freeze({ availableGiB: Number(host.availableGb!.toFixed(2)), neededGiB: neededGiB!, frames: input.frames, waitedMs: deps.now() - started }),
  });
  emitTrace({
    source: "model",
    kind: "model.prepare",
    level: "info",
    message: `Pool emptied for a training run: planner ${planner.action}, ComfyUI restarted under ${comfyRestart.policy.id}, ${prepared.host.availableGiB} GiB available (needs ${neededGiB})`,
    jobId: input.jobId,
    path: ["model-residency", "external-trainer"],
    meta: { requirement: row.id, planner: planner.action, restart: comfyRestart.id, ...prepared.host },
  });
  return prepared;
}

export interface HeavyLibraryPrepareDependencies {
  assertComfyQueueSafe(): Promise<void>;
  releasePlanner: typeof releasePlannerForRender;
  freeComfyMemory(): Promise<void>;
  waitForVramHeadroom(minFreeBytes: number, timeoutMs?: number): Promise<number | null>;
  markResidentEngine(engine: EngineFamily | null, workload?: WorkflowPackageResidencyEngine): void;
  recordColdStart(): void;
}

/**
 * Strict cold preparation for Qwen-grounded library renders. Qwen shares the
 * z-image family marker, but it is not a light z-image load: proceeding with
 * 22–25GB free can oversubscribe the 32GB card. Unlike ordinary z-image, an
 * unreadable or sub-floor VRAM measurement is a refusal, not a warning.
 */
export async function prepareHeavyLibraryEngine(
  dependencyOverrides: Partial<HeavyLibraryPrepareDependencies> = {},
  assertLive: () => void = () => undefined,
  /** A still on the Qwen lane releases the planner brain first (D6); a library view does not. */
  render?: Omit<PlannerReleaseRender, "engine">,
): Promise<{ coldStart: true }> {
  const dependencies: HeavyLibraryPrepareDependencies = {
    assertComfyQueueSafe,
    releasePlanner: releasePlannerForRender,
    freeComfyMemory,
    waitForVramHeadroom,
    markResidentEngine,
    recordColdStart: () => {
      cockpitDb()
        .prepare(
          `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('last_cold_start', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .run(
          JSON.stringify({ engine: "z-image", workload: "qwen-image-edit", at: new Date().toISOString() }),
          new Date().toISOString(),
        );
    },
    ...dependencyOverrides,
  };
  await dependencies.assertComfyQueueSafe();
  assertLive();
  const plannerRender = plannerReleaseFor("qwen-image-edit", render);
  if (plannerRender) {
    await dependencies.releasePlanner(plannerRender, assertLive);
    assertLive();
  }
  const minFree = currentRuntimePolicy().heavyLibraryMinFreeBytes;
  if (shouldSkipResidentUnload()) {
    dependencies.markResidentEngine("z-image", "qwen-image-edit");
    return { coldStart: true };
  }
  dependencies.markResidentEngine(null);
  emitTrace({
    source: "model",
    kind: "model.prepare",
    message: "Preparing heavy Qwen library engine",
    path: ["library-render", "model-residency"],
    meta: { engine: "qwen-image-edit", minFreeGb: minFree / GB },
  });

  await dependencies.freeComfyMemory();
  assertLive();
  let free = await dependencies.waitForVramHeadroom(minFree);
  assertLive();
  if (heavyVramAllowsLoad(free, minFree) === "refuse") {
    await dependencies.freeComfyMemory();
    assertLive();
    free = await dependencies.waitForVramHeadroom(minFree, 15_000);
    assertLive();
  }
  if (heavyVramAllowsLoad(free, minFree) === "refuse") {
    markVramHold("qwen-vram-refuse", minFree);
    throw new Error(heavyRefuseMessage("Qwen-Image-Edit", free, minFree));
  }
  clearVramHold();

  try {
    dependencies.recordColdStart();
  } catch {
    /* advisory */
  }
  assertLive();
  dependencies.markResidentEngine("z-image", "qwen-image-edit");
  return { coldStart: true };
}

/**
 * LTX is never left warm: the 22B straddles GPU + ~26GB of host RAM under
 * lowvram, and a queued prompt against that residency OOM-killed ComfyUI
 * (2026-07-03 post-mortem). Call on every LTX job terminal/stop path.
 */
/**
 * Free VRAM after a terminal LIBRARY reference render (character/location angle
 * sets). These run on the z-image/qwen keyframe engines, which ComfyUI keeps
 * WARM by default — and the grounded-identity path loads Qwen-Image-Edit, heavy
 * enough that leaving it resident starves a following LTX render (the OOM /
 * WSL-freeze class the whole guardian exists to prevent). Call once the render
 * is terminal (all views settled). Best-effort + idempotent — the next
 * prepareEngine would free on a family switch anyway, but this unloads eagerly so
 * the card sits at ~30GB free the instant the reference set is done.
 */
export interface LibraryFreeDependencies {
  inspectQueueSafe(): Promise<boolean>;
  freeComfyMemory(): Promise<void>;
  waitForVramHeadroom(minFreeBytes: number, timeoutMs?: number): Promise<number | null>;
  markResidentEngine(engine: EngineFamily | null): void;
  markVramHold(reason: string, needFreeBytes: number): void;
  clearVramHold(): void;
}

export async function freeAfterLibraryRender(
  assertLive: () => void = () => undefined,
  dependencyOverrides: Partial<LibraryFreeDependencies> = {},
): Promise<void> {
  if (shouldSkipResidentUnload()) return;
  const dependencies: LibraryFreeDependencies = {
    inspectQueueSafe: async () => (await inspectComfyQueueSafety()).safe,
    freeComfyMemory,
    waitForVramHeadroom,
    markResidentEngine,
    markVramHold,
    clearVramHold,
    ...dependencyOverrides,
  };
  if (!(await dependencies.inspectQueueSafe())) return;
  assertLive();
  emitTrace({
    source: "model",
    kind: "model.free",
    level: "info",
    message: "Freeing VRAM after terminal library render",
    path: ["model-residency", "gpu"],
    meta: { engine: residentEngine() ?? "none" },
  });
  assertLive();
  dependencies.markResidentEngine(null);
  try {
    await dependencies.freeComfyMemory();
  } catch {
    /* best effort — the next prepareEngine frees on family switch anyway */
  }
  assertLive();
  /*
   * WAIT until the card is actually empty. Until 2026-09-06 this POSTed /free
   * and returned, so the next claim (another Qwen still ~70ms later, or LTX
   * 43s later) started while ~20GB remained loaded. Hold the GPU lease's
   * caller here: they must not release until this returns.
   */
  const free = await dependencies.waitForVramHeadroom(HEAVY_LIBRARY_MIN_FREE);
  assertLive();
  if (heavyVramAllowsLoad(free, HEAVY_LIBRARY_MIN_FREE) === "refuse") {
    dependencies.markVramHold("heavy-unload-incomplete", HEAVY_LIBRARY_MIN_FREE);
    return;
  }
  dependencies.clearVramHold();
}

export async function freeIfLtxResident(
  assertLive: () => void = () => undefined,
): Promise<void> {
  if (shouldSkipResidentUnload()) return;
  if (residentEngine() !== "ltx") return;
  if (!(await inspectComfyQueueSafety()).safe) return;
  assertLive();
  emitTrace({
    source: "model",
    kind: "model.free",
    level: "warn",
    message: "Freeing LTX residency after terminal render",
    path: ["model-residency", "gpu"],
    meta: { engine: "ltx" },
  });
  assertLive();
  markResidentEngine(null);
  try {
    const freeRequest = freeComfyMemory();
    await freeRequest;
  } catch {
    /* best effort — the next prepareEngine frees on family switch anyway */
  }
  assertLive();
}

/**
 * Free after a terminal render when a HEAVY model may be sitting resident — LTX (tracked) OR a
 * Qwen keyframe/library render (loads ~29GB but rides the z-image family marker, so it's NOT
 * LTX-tracked and `freeIfLtxResident` misses it — the "VRAM held after the keyframe" the user hit).
 * Frees LTX whenever resident; otherwise frees ONLY when the card is actually tight (free <
 * LEAK_FREE_FLOOR). Warm z-image alone leaves ~19GB, so this never evicts the intentional
 * keyframe warm path — only a stuck heavy model. Call on keyframe/clip terminals.
 */
export async function freeIfHeavyResident(
  assertLive: () => void = () => undefined,
): Promise<void> {
  if (shouldSkipResidentUnload()) return;
  if (residentEngine() === "ltx") return freeIfLtxResident(assertLive);
  if (!(await inspectComfyQueueSafety()).safe) return;
  assertLive();
  const free = await comfyVramFree();
  assertLive();
  if (free == null || free >= LEAK_FREE_FLOOR) return;
  emitTrace({
    source: "model",
    kind: "model.free",
    level: "warn",
    message: `Freeing a heavy resident after render: only ${Math.round(free / GB)}GB free (< leak floor)`,
    path: ["model-residency", "gpu"],
    meta: { freeGb: Math.round(free / GB) },
  });
  assertLive();
  markResidentEngine(null);
  try {
    const freeRequest = freeComfyMemory();
    await freeRequest;
  } catch {
    /* best effort */
  }
  assertLive();
}

export type WorkflowPackageResidencyEngine = "z-image" | "qwen-image-edit" | "ltx";

export interface WorkflowPackageResidencyCleanupDependencies {
  freeAfterLibraryRender(assertLive?: () => void): Promise<void>;
  freeIfHeavyResident(assertLive?: () => void): Promise<void>;
  freeIfLtxResident(assertLive?: () => void): Promise<void>;
}

/**
 * Terminal cleanup for the generic Workflow Package worker.
 *
 * Qwen-Image-Edit deliberately shares the z-image residency marker during
 * preparation, so marker- or free-VRAM-based inference cannot distinguish a
 * ~29GB Qwen load from the intentional light z-image warm path. The immutable
 * Run engine therefore selects cleanup mechanically: explicit Qwen takes the
 * guarded, unconditional library unload, explicit LTX takes its terminal
 * unload, and ordinary z-image keeps the adaptive heavy-leak policy.
 */
export async function freeAfterWorkflowPackageRender(
  engine: WorkflowPackageResidencyEngine,
  assertLive: () => void = () => undefined,
  dependencyOverrides: Partial<WorkflowPackageResidencyCleanupDependencies> = {},
): Promise<void> {
  const dependencies: WorkflowPackageResidencyCleanupDependencies = {
    freeAfterLibraryRender,
    freeIfHeavyResident,
    freeIfLtxResident,
    ...dependencyOverrides,
  };
  if (engine === "qwen-image-edit") {
    await dependencies.freeAfterLibraryRender(assertLive);
    return;
  }
  if (engine === "ltx") {
    await dependencies.freeIfLtxResident(assertLive);
    return;
  }
  await dependencies.freeIfHeavyResident(assertLive);
}

/** Hard bounded CPU work still spends Spark's unified pool. These reserves are
 * policy headroom, not a measured analyzer requirement or a quality claim. */
export const FORENSIC_CPU_HOST_RESERVE_BYTES = 8 * 1024 ** 3;
export const FORENSIC_CPU_SCRATCH_RESERVE_BYTES = 1024 ** 3;
export class ForensicResourceRefusal extends Error {
  readonly stage: "host" | "budget" | "planner" | "host-memory" | "scratch";
  constructor(stage: ForensicResourceRefusal["stage"], message: string) {
    super(message); this.name = "ForensicResourceRefusal"; this.stage = stage;
  }
}
export interface ForensicCpuPrepared {
  readonly requirementId: "bounded-forensic-cpu-v1";
  readonly planner: PlannerReleaseOutcomeForForensics;
  readonly host: { readonly availableBytes: number; readonly requiredBytes: number; readonly reservedBytes: number };
  readonly scratch: { readonly availableBytes: number; readonly requiredBytes: number; readonly reservedBytes: number };
}
type PlannerReleaseOutcomeForForensics = Awaited<ReturnType<typeof releasePlannerForRender>>;
export interface ForensicPrepareDependencies {
  profileId(): string;
  releasePlanner: typeof releasePlannerForRender;
  readHostMemory(): HostMemoryPressure;
  scratchAvailableBytes(root: string): number;
}
/** Called only while the existing worker holds the shared heavy reservation.
 * Never frees/restarts Comfy, consults swap or borrows a trainer's RAM estimate. */
export async function prepareForensicCpuAnalysis(input: {
  readonly jobId: string;
  readonly scratchRoot: string;
  readonly limits: { readonly ramBytes: number; readonly scratchBytes: number; readonly threads: number; readonly timeoutSeconds: number };
  readonly assertLive: () => void;
}, overrides: Partial<ForensicPrepareDependencies> = {}): Promise<ForensicCpuPrepared> {
  const deps: ForensicPrepareDependencies = {
    profileId: () => currentRuntimePolicy().id,
    releasePlanner: releasePlannerForRender,
    readHostMemory: readHostMemoryPressure,
    scratchAvailableBytes: (root) => {
      const stats = statfsSync(root, { bigint: true });
      const bytes = stats.bavail * stats.bsize;
      if (bytes > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Scratch capacity exceeds the exact integer range.");
      return Number(bytes);
    },
    ...overrides,
  };
  input.assertLive();
  if (deps.profileId() !== "dgx-spark") throw new ForensicResourceRefusal("host", "Forensic analysis is offered only on the DGX Spark; nothing was started.");
  const limits = input.limits;
  if (!Number.isSafeInteger(limits.ramBytes) || limits.ramBytes < 64 * 1024 ** 2 || limits.ramBytes > 8 * 1024 ** 3
    || !Number.isSafeInteger(limits.scratchBytes) || limits.scratchBytes < 1024 ** 2 || limits.scratchBytes > 16 * 1024 ** 3
    || !Number.isSafeInteger(limits.threads) || limits.threads < 1 || limits.threads > 4
    || !Number.isSafeInteger(limits.timeoutSeconds) || limits.timeoutSeconds < 1 || limits.timeoutSeconds > 1800) {
    throw new ForensicResourceRefusal("budget", "Forensic CPU resource limits are outside the closed foundation budget.");
  }
  let planner: PlannerReleaseOutcomeForForensics;
  try { planner = await deps.releasePlanner({ workload: "forensic-analysis", runId: input.jobId }, input.assertLive); }
  catch (error) { throw new ForensicResourceRefusal("planner", error instanceof Error ? error.message : String(error)); }
  input.assertLive();
  const availableGb = deps.readHostMemory().availableGb;
  const availableBytes = availableGb === null ? null : Math.floor(availableGb * 1024 ** 3);
  const requiredBytes = limits.ramBytes + FORENSIC_CPU_HOST_RESERVE_BYTES;
  if (availableBytes === null || !Number.isSafeInteger(availableBytes) || availableBytes < requiredBytes) {
    throw new ForensicResourceRefusal("host-memory", "Available host memory is unreadable or below the enforced analyzer RAM budget plus protected headroom; nothing was started.");
  }
  let scratchAvailable: number;
  try { scratchAvailable = deps.scratchAvailableBytes(input.scratchRoot); }
  catch { throw new ForensicResourceRefusal("scratch", "Scratch filesystem capacity could not be verified; nothing was started."); }
  const scratchRequired = limits.scratchBytes + FORENSIC_CPU_SCRATCH_RESERVE_BYTES;
  if (!Number.isSafeInteger(scratchAvailable) || scratchAvailable < scratchRequired) {
    throw new ForensicResourceRefusal("scratch", "Scratch space is below the bounded analyzer output budget plus protected headroom; nothing was started.");
  }
  input.assertLive();
  return {
    requirementId: "bounded-forensic-cpu-v1", planner,
    host: { availableBytes, requiredBytes, reservedBytes: FORENSIC_CPU_HOST_RESERVE_BYTES },
    scratch: { availableBytes: scratchAvailable, requiredBytes: scratchRequired, reservedBytes: FORENSIC_CPU_SCRATCH_RESERVE_BYTES },
  };
}

/** External CUDA owns the same heavy slot as LTX. This independent resource
 * row never borrows trainer frame buckets or asserts a kernel VRAM cap. */
export async function prepareForensicGpuAnalysis(input: {
  readonly jobId: string; readonly scratchRoot: string;
  readonly limits: import("@/lib/forensics/contracts").ForensicResourceLimits;
  readonly assertLive: () => void;
  /** The frozen analyzer id. Only "gaussian-reconstruction" and "learned-geometry" select their own named
   * requirements; omitted = the existing bounded spatial reservation, unchanged. */
  readonly analyzerId?: string;
}, overrides: Partial<ForensicPrepareDependencies & { assertQueueSafe: typeof assertComfyQueueSafe; freeMemory: typeof freeComfyMemory; markResident: typeof markResidentEngine }> = {}) {
  const deps = {
    profileId: () => currentRuntimePolicy().id, releasePlanner: releasePlannerForRender,
    readHostMemory: readHostMemoryPressure,
    scratchAvailableBytes: (root: string) => { const s = statfsSync(root, { bigint: true }); return Number(s.bavail * s.bsize); },
    assertQueueSafe: assertComfyQueueSafe, freeMemory: freeComfyMemory, markResident: markResidentEngine,
    ...overrides,
  };
  const { FORENSIC_GPU_PROFILE, DA3_GPU_PROFILE } = await import("@/lib/forensics/gpu-profile");
  input.assertLive();
  if (deps.profileId() !== "dgx-spark") throw new ForensicResourceRefusal("host", "Spatial CUDA is scoped to the DGX Spark; nothing was started.");
  const limits = input.limits;
  const sameProfile = (profile: Readonly<Record<string, unknown>>) => limits.gpu && Object.keys(limits.gpuProfile).length === Object.keys(profile).length && Object.entries(profile).every(([key, value]) => (limits.gpuProfile as unknown as Record<string, unknown>)[key] === value);
  const exactProfile = limits.gpu && sameProfile(FORENSIC_GPU_PROFILE);
  // Governed learned geometry (DA3-BASE, owner-approved caps 2026-12-11, issue #18): a SEPARATE named requirement with
  // its own profile (12 GiB device budget) and tuple (16 GiB host cap, 512 MiB scratch, 2 threads, 600 s) for that
  // analyzer only. The spatial profile and every other tuple are unchanged; the rest of the path below is shared.
  const learned = input.analyzerId === "learned-geometry";
  // Governed photographic reconstruction (owner, 2026-12-10, issue #18) is a SEPARATE named requirement admitting
  // exactly its own tuple for that analyzer only — 16 GiB host cap, 1 GiB scratch (lossless PLY), 2 threads,
  // 10,800 s. It never widens the bounded spatial tuple below (the Riemann "never widen" precedent); every other
  // check — host, Comfy queue, planner release, Comfy unload, host-memory need, scratch — is the same code path.
  const reconstruction = input.analyzerId === "gaussian-reconstruction";
  if (learned) {
    if (!limits.gpu || !sameProfile(DA3_GPU_PROFILE) || limits.ramBytes !== 16 * 1024 ** 3 || limits.scratchBytes !== 512 * 1024 ** 2 || limits.threads !== 2 || limits.timeoutSeconds !== 600) {
      throw new ForensicResourceRefusal("budget", "GPU resources differ from the bounded learned-geometry reservation.");
    }
  } else if (reconstruction) {
    if (!exactProfile || limits.ramBytes !== 16 * 1024 ** 3 || limits.scratchBytes !== 1024 ** 3 || limits.threads !== 2 || limits.timeoutSeconds !== 10800) {
      throw new ForensicResourceRefusal("budget", "GPU resources differ from the bounded reconstruction reservation.");
    }
  } else if (!exactProfile || limits.ramBytes !== 16 * 1024 ** 3
    || limits.scratchBytes !== 256 * 1024 ** 2 || limits.threads !== 2 || ![120, 300, 1800].includes(limits.timeoutSeconds)) {
    throw new ForensicResourceRefusal("budget", "GPU resources differ from the bounded spatial reservation.");
  }
  await deps.assertQueueSafe(); input.assertLive();
  let planner: PlannerReleaseOutcomeForForensics;
  try { planner = await deps.releasePlanner({ workload: "forensic-analysis", runId: input.jobId }, input.assertLive); }
  catch (error) { throw new ForensicResourceRefusal("planner", error instanceof Error ? error.message : String(error)); }
  input.assertLive();
  try { await deps.freeMemory(); } catch { throw new ForensicResourceRefusal("budget", "The existing Comfy unload owner could not complete; no external CUDA process was started."); }
  input.assertLive(); deps.markResident(null);
  const availableGb = deps.readHostMemory().availableGb;
  const availableBytes = availableGb === null ? null : Math.floor(availableGb * 1024 ** 3);
  const requiredBytes = limits.ramBytes + limits.gpuProfile.deviceMemoryBudgetBytes + FORENSIC_CPU_HOST_RESERVE_BYTES;
  if (availableBytes === null || !Number.isSafeInteger(availableBytes) || availableBytes < requiredBytes) throw new ForensicResourceRefusal("host-memory", "Unified host pool is unreadable or below host cap, CUDA workload budget and protected reserve; no CUDA process was started.");
  let availableScratch: number;
  try { availableScratch = deps.scratchAvailableBytes(input.scratchRoot); } catch { availableScratch = -1; }
  const requiredScratch = limits.scratchBytes + FORENSIC_CPU_SCRATCH_RESERVE_BYTES;
  if (!Number.isSafeInteger(availableScratch) || availableScratch < requiredScratch) throw new ForensicResourceRefusal("scratch", "Scratch capacity does not meet the bounded spatial output budget.");
  input.assertLive();
  return { requirementId: learned ? "bounded-forensic-learned-geometry-gpu-v1" : reconstruction ? "bounded-forensic-reconstruction-gpu-v1" : "bounded-forensic-gpu-v1", planner, comfyUnloadRequested: true,
    host: { availableBytes, requiredBytes, reservedBytes: FORENSIC_CPU_HOST_RESERVE_BYTES },
    scratch: { availableBytes: availableScratch, requiredBytes: requiredScratch },
    deviceMemoryBudgetBytes: limits.gpuProfile.deviceMemoryBudgetBytes,
    deviceBudgetEnforcement: "application telemetry and guardian watchdog; no kernel VRAM cap claimed" };
}

/**
 * RIEMANN ENGINE ADMISSION (2026-12-01). A separate, named requirement through the same guardian owner's readings;
 * it never calls or widens `prepareForensicCpuAnalysis`. Bounds come from the frozen budget profile
 * (lib/riemann/limits.ts BASELINE_PROFILE: 512 MiB RSS, 4 threads, 1,800 s, scratch per profile).
 *
 * The baseline profile does NOT release or stop the planner and does NOT touch ComfyUI (lead decision 2026-12-01: a
 * private candidate shares the live planner service, and a release from it left the live Director without its
 * planner). It admits only when the guardian's own host-memory reading and the scratch filesystem cover the budget
 * plus the existing reserves, and otherwise refuses with the concrete deficit. No swap evidence, no new floors. A
 * future larger profile that must release the planner does so with workload "riemann-task", which records a durable
 * restore (planner-residency.ts), never the clearing branch; no v1 profile takes that path.
 */
export class RiemannResourceRefusal extends Error {
  readonly code: "HOST_UNQUALIFIED" | "RESOURCE_UNAVAILABLE";
  readonly details: Record<string, string | number | null>;
  constructor(code: RiemannResourceRefusal["code"], message: string, details: Record<string, string | number | null> = {}) {
    super(message); this.name = "RiemannResourceRefusal"; this.code = code; this.details = details;
  }
}
export interface RiemannTaskPrepared {
  readonly requirementId: string;
  readonly plannerReleased: false;
  readonly comfyTouched: false;
  readonly host: { readonly availableBytes: number; readonly requiredBytes: number; readonly reservedBytes: number };
  readonly scratch: { readonly availableBytes: number; readonly requiredBytes: number; readonly reservedBytes: number };
}
export interface RiemannPrepareDependencies {
  profileId(): string;
  readHostMemory(): HostMemoryPressure;
  scratchAvailableBytes(root: string): number;
}
const RIEMANN_V1_PROFILES: Readonly<Record<string, { readonly maxRssBytes: number; readonly maxScratchBytes: number; readonly threads: number; readonly maxElapsedSeconds: number }>> = {
  "baseline-cpu/v1": { maxRssBytes: 512 * 1024 ** 2, maxScratchBytes: 13 * 1024 ** 3, threads: 4, maxElapsedSeconds: 1800 },
  // P11-T04 (lib/riemann/limits.ts MODEL_CACHE_PROFILE): the SAME memory and thread caps as the baseline (the codec
  // streams), more scratch for one model-sized container or restored file, and a longer wall time. Never the planner.
  "model-cache-cpu/v1": { maxRssBytes: 512 * 1024 ** 2, maxScratchBytes: 49 * 1024 ** 3, threads: 4, maxElapsedSeconds: 7200 },
  // Lean export checks (lib/riemann/limits.ts PROOF_PROFILES): the same host-memory and scratch reserves apply.
  "proof-fixture-cpu/v1": { maxRssBytes: 2 * 1024 ** 3, maxScratchBytes: 1024 ** 3, threads: 2, maxElapsedSeconds: 600 },
  "proof-export-cpu/v1": { maxRssBytes: 20 * 1024 ** 3, maxScratchBytes: 8 * 1024 ** 3, threads: 4, maxElapsedSeconds: 14400 },
};
export async function prepareRiemannTask(input: {
  readonly jobId: string;
  readonly scratchRoot: string;
  readonly profileId: string;
  readonly limits: { readonly rssBytes: number; readonly scratchBytes: number; readonly threads: number; readonly timeoutSeconds: number };
  readonly assertLive: () => void;
}, overrides: Partial<RiemannPrepareDependencies> = {}): Promise<RiemannTaskPrepared> {
  const deps: RiemannPrepareDependencies = {
    profileId: () => currentRuntimePolicy().id,
    readHostMemory: readHostMemoryPressure,
    scratchAvailableBytes: (root) => {
      const stats = statfsSync(root, { bigint: true });
      const bytes = stats.bavail * stats.bsize;
      if (bytes > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Scratch capacity exceeds the exact integer range.");
      return Number(bytes);
    },
    ...overrides,
  };
  input.assertLive();
  if (deps.profileId() !== "dgx-spark") {
    throw new RiemannResourceRefusal("HOST_UNQUALIFIED", "Riemann Lab tasks are offered only on the DGX Spark; nothing was started.", { hostProfile: deps.profileId() });
  }
  const profile = RIEMANN_V1_PROFILES[input.profileId];
  const limits = input.limits;
  if (!profile
    || !Number.isSafeInteger(limits.rssBytes) || limits.rssBytes < 64 * 1024 ** 2 || limits.rssBytes > profile.maxRssBytes
    || !Number.isSafeInteger(limits.scratchBytes) || limits.scratchBytes < 0 || limits.scratchBytes > profile.maxScratchBytes
    || !Number.isSafeInteger(limits.threads) || limits.threads < 1 || limits.threads > profile.threads
    || !Number.isSafeInteger(limits.timeoutSeconds) || limits.timeoutSeconds < 1 || limits.timeoutSeconds > profile.maxElapsedSeconds) {
    throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE", "Riemann task limits are outside the closed profile budget; nothing was started.", { profileId: input.profileId });
  }
  const availableGb = deps.readHostMemory().availableGb;
  const availableBytes = availableGb === null ? null : Math.floor(availableGb * 1024 ** 3);
  const requiredBytes = limits.rssBytes + FORENSIC_CPU_HOST_RESERVE_BYTES;
  if (availableBytes === null || !Number.isSafeInteger(availableBytes)) {
    throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE", "Available host memory could not be read; nothing was started.", { requiredBytes, availableBytes: null });
  }
  if (availableBytes < requiredBytes) {
    throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE",
      `Available host memory is ${availableBytes} bytes, ${requiredBytes - availableBytes} short of the task's ${limits.rssBytes}-byte RSS budget plus the ${FORENSIC_CPU_HOST_RESERVE_BYTES}-byte protected reserve. The planner and ComfyUI were left as they are; nothing was started.`,
      { requiredBytes, availableBytes, deficitBytes: requiredBytes - availableBytes });
  }
  let scratchAvailable: number;
  try { scratchAvailable = deps.scratchAvailableBytes(input.scratchRoot); }
  catch { throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE", "Scratch filesystem capacity could not be verified; nothing was started."); }
  const scratchRequired = limits.scratchBytes + FORENSIC_CPU_SCRATCH_RESERVE_BYTES;
  if (!Number.isSafeInteger(scratchAvailable) || scratchAvailable < scratchRequired) {
    throw new RiemannResourceRefusal("RESOURCE_UNAVAILABLE",
      `Scratch space is ${scratchAvailable} bytes, ${scratchRequired - scratchAvailable} short of the task's ${limits.scratchBytes}-byte output budget plus the ${FORENSIC_CPU_SCRATCH_RESERVE_BYTES}-byte reserve; nothing was started.`,
      { requiredBytes: scratchRequired, availableBytes: scratchAvailable, deficitBytes: scratchRequired - scratchAvailable });
  }
  input.assertLive();
  return {
    requirementId: `bounded-riemann-${input.profileId.replace(/[^a-z0-9]+/g, "-")}-v1`,
    plannerReleased: false, comfyTouched: false,
    host: { availableBytes, requiredBytes, reservedBytes: FORENSIC_CPU_HOST_RESERVE_BYTES },
    scratch: { availableBytes: scratchAvailable, requiredBytes: scratchRequired, reservedBytes: FORENSIC_CPU_SCRATCH_RESERVE_BYTES },
  };
}
