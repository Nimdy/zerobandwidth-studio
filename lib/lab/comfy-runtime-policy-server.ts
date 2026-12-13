import "server-only";

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readComputeMode, studioModeRequired } from "@/lib/agent/compute-mode";
import { readComfyLaunchArgv } from "@/lib/comfy/client";
import {
  HAND_SET_COMFY_UNIT,
  SWITCH_INFLIGHT_TTL_MS,
  comfyMemoryPolicyFromArgv,
  comfyPolicyAnswered,
  comfyPolicySwitchInFlight,
  comfyPolicySwitchInFlightWords,
  comfyUnitStartingRefusal,
  parseComfyUnitOwnership,
  type ComfyMemoryPolicy,
  type ComfyMemoryPolicyId,
  type ComfyPolicySwitchEntry,
  type ComfyPolicySwitchPhase,
  type ComfyPolicySwitchReason,
  type ComfyPolicySwitchTarget,
  type ComfyUnitOwnership,
} from "@/lib/lab/comfy-runtime-policy";
import { assertComfyQueueSafe } from "@/lib/projects/comfy-queue-safety";
import { cockpitDb } from "@/lib/server/sqlite";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  probeComfyUnit,
  runComfyPolicyRestart,
  type ComfyPolicyRestartResult,
  type ComfyRestartOwnership,
  type ComfyUnitProbe,
} from "@/lib/system/services";
import { emitTrace } from "@/lib/trace/runtime";

/**
 * Ask the RUNNING ComfyUI which memory policy it was started under. Fresh on
 * every call: a restart under different flags must be seen by the next
 * admission, not inherited from the last render's sample. Never throws; an
 * unreadable ComfyUI is policy `unknown`, which the BF16 precondition refuses.
 */
export async function readComfyMemoryPolicy(
  readArgv: () => Promise<string[] | null> = readComfyLaunchArgv,
  now: () => Date = () => new Date(),
): Promise<ComfyMemoryPolicy> {
  let argv: string[] | null = null;
  try {
    argv = await readArgv();
  } catch {
    argv = null;
  }
  return comfyMemoryPolicyFromArgv(argv, now().toISOString());
}

/* ================================================================
 * SWITCHING COMFYUI'S MEMORY POLICY PER JOB, ON THE DGX SPARK
 * (owner's authorization, 2026-09-26: "restart [ComfyUI] as needed").
 *
 * BF16 LTX OOM-kills ComfyUI under the studio's --gpu-only (three times, the
 * last on a fresh ComfyUI with 108.8 GiB free) and completes under d0 every
 * time it has been tried. The policy is the whole process's, so a BF16 Run
 * restarts ComfyUI into d0, and the next Run that does not need d0 (or the GPU
 * worker going idle) restarts it back. This module owns that restart: the
 * decision is pure (`comfyMemoryPolicySwitchFor`), the caller is the one
 * guardian (`prepareEngine`, `settleIdleComfyMemoryPolicy`), and the only
 * process it runs is `scripts/spark/restart-comfy-user.sh`.
 *
 * WHAT IT NEVER DOES: start a ComfyUI that is not answering; restart while
 * ComfyUI's /queue holds anything or while another GPU Run is claimed or
 * running; fall back to INT8; read MemAvailable or swap. A switch is a mode
 * the manifest requires, not a restart on memory grounds.
 * ================================================================ */

/** The unit's path, as write-comfy-unit.sh writes it. */
export function comfyUnitPath(): string {
  return path.join(os.homedir(), ".config", "systemd", "user", "zb-comfy.service");
}

/**
 * Who set the live policy: a plain read of the unit file, no exec. Anywhere
 * but the Spark, and for a missing file, it is `hand`, which the Cockpit
 * never undoes.
 */
export function readComfyUnitOwnership(
  unitPath?: string,
  profileId: string = currentRuntimePolicy().id,
): ComfyUnitOwnership {
  if (profileId !== "dgx-spark") return HAND_SET_COMFY_UNIT;
  // A test reads only a unit it wrote itself, never this machine's own.
  if (unitPath === undefined && process.env.NODE_TEST_CONTEXT) return HAND_SET_COMFY_UNIT;
  try {
    return parseComfyUnitOwnership(readFileSync(unitPath ?? comfyUnitPath(), "utf8"));
  } catch {
    return HAND_SET_COMFY_UNIT;
  }
}

/* ------------------------------------------------------ the journal */

const JOURNAL_KEY = "comfy-memory-policy.switches";
const JOURNAL_MAX = 32;

const PHASES: readonly ComfyPolicySwitchPhase[] = ["issued", "verified", "failed", "interrupted"];
/*
 * EVERY reason a switch can be recorded under. An entry whose reason is not
 * listed is dropped by the parser, and a dropped `failed` entry is a hold the
 * guardian can no longer see (tests/comfy-memory-policy-switch-guardian.test.mjs
 * holds `dev-ltx` here).
 */
const REASONS: readonly ComfyPolicySwitchReason[] = ["bf16-ltx", "dev-ltx", "return-to-studio", "idle-return", "node-pack-reload", "external-trainer", "planner-start", "idle-reclaim", "load-reclaim", "system-page", "system-page-start", "system-page-stop"];
const POLICY_IDS: readonly ComfyMemoryPolicyId[] = ["studio", "d0", "d1", "unknown"];
/* `stopped` is the System page's Stop, the one target that is not a policy (ComfyPolicySwitchTarget). */
const TARGETS: readonly ComfyPolicySwitchTarget[] = ["studio", "d0", "stopped"];

function parseEntry(value: unknown): ComfyPolicySwitchEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const string = (key: string): string | null => (typeof entry[key] === "string" ? entry[key] as string : null);
  const id = string("id");
  const issuedAt = string("issuedAt");
  if (!id || !issuedAt || !Number.isFinite(Date.parse(issuedAt))) return null;
  if (!PHASES.includes(entry.phase as ComfyPolicySwitchPhase)) return null;
  if (!REASONS.includes(entry.reason as ComfyPolicySwitchReason)) return null;
  if (!POLICY_IDS.includes(entry.from as ComfyMemoryPolicyId)) return null;
  if (!TARGETS.includes(entry.to as ComfyPolicySwitchTarget)) return null;
  const rollback = entry.rollback;
  return {
    id,
    from: entry.from as ComfyMemoryPolicyId,
    to: entry.to as ComfyPolicySwitchTarget,
    reason: entry.reason as ComfyPolicySwitchReason,
    jobId: string("jobId"),
    phase: entry.phase as ComfyPolicySwitchPhase,
    issuedAt,
    closedAt: string("closedAt"),
    seconds: typeof entry.seconds === "number" && Number.isFinite(entry.seconds) ? entry.seconds : null,
    detail: string("detail"),
    rollback: rollback === "restored" || rollback === "failed" || rollback === "none" ? rollback : null,
  };
}

function parseJournal(raw: string | undefined): ComfyPolicySwitchEntry[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.map(parseEntry).filter((entry): entry is ComfyPolicySwitchEntry => entry !== null);
  } catch {
    return [];
  }
}

function readJournalRow(): ComfyPolicySwitchEntry[] {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = ?").get(JOURNAL_KEY) as { value?: string } | undefined;
  return parseJournal(row?.value);
}

function writeJournalRow(entries: readonly ComfyPolicySwitchEntry[], atIso: string): void {
  cockpitDb().prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(JOURNAL_KEY, JSON.stringify(entries.slice(-JOURNAL_MAX)), atIso);
}

/** Run `body` inside BEGIN IMMEDIATE, so two deciders never write the journal from the same read. */
function inJournalTransaction<T>(body: () => T): T {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = body();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* the transaction is already gone */
    }
    throw error;
  }
}

/** The switch journal, newest last. An unreadable row reads empty (no hold, no budget spent). */
export function readComfyPolicySwitches(): readonly ComfyPolicySwitchEntry[] {
  try {
    return readJournalRow();
  } catch {
    return [];
  }
}

/**
 * The switches restarting ComfyUI right now. The idle return has no ledger row
 * behind it, so `/api/queue` lists these itself: a sync in the middle of one
 * kills Next half way through a restart that can take four minutes and more.
 */
export function inFlightComfyPolicySwitches(nowMs: number = Date.now()): readonly ComfyPolicySwitchEntry[] {
  return readComfyPolicySwitches().filter((entry) => comfyPolicySwitchInFlight(entry, nowMs));
}

/**
 * Close an `issued` entry whose process stopped, by what ComfyUI shows now. A
 * stop is verified when nothing answers; everything else when ComfyUI reads
 * its target. `answering` defaults to "the policy was readable", which is
 * what every caller but a test passes explicitly.
 */
function closeByObservation(entry: ComfyPolicySwitchEntry, liveId: ComfyMemoryPolicyId, nowMs: number, answering: boolean = liveId !== "unknown"): ComfyPolicySwitchEntry {
  const closedAt = new Date(nowMs).toISOString();
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(entry.issuedAt)) / 100) / 10);
  if (entry.to === "stopped") {
    return answering
      ? { ...entry, phase: "interrupted", closedAt, seconds, detail: `the stopping process stopped; ComfyUI was found answering under ${liveId}` }
      : { ...entry, phase: "verified", closedAt, seconds, detail: "recovered: ComfyUI was found stopped after the stopping process stopped" };
  }
  return liveId === entry.to
    ? { ...entry, phase: "verified", closedAt, seconds, detail: `recovered: ComfyUI was found under ${liveId} after the switching process stopped` }
    : { ...entry, phase: "interrupted", closedAt, seconds, detail: `the switching process stopped; ComfyUI was found under ${liveId}, not ${entry.to}` };
}

export type ComfyPolicySwitchBegin =
  | { readonly switchId: string; readonly entry: ComfyPolicySwitchEntry }
  | { readonly inFlight: ComfyPolicySwitchEntry };

/**
 * THE WRITE-AHEAD AND THE MUTEX. Writes `issued` before anything runs. An
 * `issued` entry younger than the in-flight TTL is a switch in progress: this
 * returns it and writes nothing, and the caller waits rather than running a
 * second restart. An older one is closed by observation of `liveId`:
 * `verified` (recovered) when ComfyUI already reads its target, otherwise
 * `interrupted`.
 */
export function beginComfyPolicySwitch(input: {
  readonly from: ComfyMemoryPolicyId;
  readonly to: ComfyPolicySwitchTarget;
  readonly reason: ComfyPolicySwitchReason;
  readonly jobId: string | null;
  readonly liveId: ComfyMemoryPolicyId;
  /** ComfyUI answered at that read; closes a stale stop by observation. Defaults to "the policy was readable". */
  readonly liveAnswering?: boolean;
  readonly nowMs: number;
}): ComfyPolicySwitchBegin {
  return inJournalTransaction(() => {
    const entries = readJournalRow();
    const inFlight = entries.find((entry) => comfyPolicySwitchInFlight(entry, input.nowMs));
    if (inFlight) return { inFlight };
    const settled = entries.map((entry) => (entry.phase === "issued" ? closeByObservation(entry, input.liveId, input.nowMs, input.liveAnswering) : entry));
    const entry: ComfyPolicySwitchEntry = {
      id: randomUUID(),
      from: input.from,
      to: input.to,
      reason: input.reason,
      jobId: input.jobId,
      phase: "issued",
      issuedAt: new Date(input.nowMs).toISOString(),
      closedAt: null,
      seconds: null,
      detail: null,
      rollback: null,
    };
    writeJournalRow([...settled, entry], entry.issuedAt);
    return { switchId: entry.id, entry };
  });
}

/**
 * Close an `issued` entry. Idempotent: an entry already closed (by a later
 * decider's observation) is returned as it is and never rewritten.
 */
export function closeComfyPolicySwitch(
  id: string,
  patch: {
    readonly phase: Exclude<ComfyPolicySwitchPhase, "issued">;
    readonly detail?: string | null;
    readonly rollback?: ComfyPolicySwitchEntry["rollback"];
    readonly nowMs: number;
  },
): ComfyPolicySwitchEntry | null {
  return inJournalTransaction(() => {
    const entries = readJournalRow();
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return null;
    const current = entries[index];
    const rollbackOnly = current.phase === "failed" && patch.phase === "failed" && current.rollback === null && patch.rollback != null;
    if (current.phase !== "issued" && !rollbackOnly) return current;
    const closedAt = current.closedAt ?? new Date(patch.nowMs).toISOString();
    const next: ComfyPolicySwitchEntry = rollbackOnly
      ? { ...current, rollback: patch.rollback ?? null }
      : {
        ...current,
        phase: patch.phase,
        closedAt,
        seconds: Math.max(0, Math.round((patch.nowMs - Date.parse(current.issuedAt)) / 100) / 10),
        detail: patch.detail ?? null,
        rollback: patch.rollback ?? null,
      };
    const updated = [...entries];
    updated[index] = next;
    writeJournalRow(updated, new Date(patch.nowMs).toISOString());
    return next;
  });
}

/**
 * A switch this same Run issued before its worker died, whose target ComfyUI
 * now reads: closed as verified (recovered) and returned, so the reclaiming
 * Run's evidence still says the switch happened. Null otherwise.
 */
export function adoptRecoveredComfyPolicySwitch(
  jobId: string,
  live: ComfyMemoryPolicy,
  nowMs: number,
): ComfyPolicySwitchEntry | null {
  try {
    return inJournalTransaction(() => {
      const entries = readJournalRow();
      const index = entries.findIndex((entry) => entry.phase === "issued" && entry.jobId === jobId && entry.to === live.id);
      if (index < 0) return null;
      const closed = closeByObservation(entries[index], live.id, nowMs);
      const updated = [...entries];
      updated[index] = closed;
      writeJournalRow(updated, new Date(nowMs).toISOString());
      return closed;
    });
  } catch {
    return null;
  }
}

/**
 * Is a return to studio owed? The Cockpit set the unit and ComfyUI still reads
 * d0. The planner waits on this before it maps its 21 GB. Spark only; the
 * unit is read first, so a hand-set unit never costs a ComfyUI round trip.
 */
export async function comfyPolicyReturnPending(
  deps: {
    readonly profileId?: () => string;
    readonly readOwnership?: () => ComfyUnitOwnership;
    readonly readPolicy?: () => Promise<ComfyMemoryPolicy>;
  } = {},
): Promise<boolean> {
  if ((deps.profileId ?? (() => currentRuntimePolicy().id))() !== "dgx-spark") return false;
  if ((deps.readOwnership ?? (() => readComfyUnitOwnership()))().setBy !== "cockpit") return false;
  return (await (deps.readPolicy ?? (() => readComfyMemoryPolicy()))()).id === "d0";
}

/* ------------------------------------------------------ the switch */

/**
 * A switch the guardian could not make. Carries the policy ComfyUI reads
 * after it, and the journal entry when one was written (null for a refusal
 * before anything ran), so the Run's evidence says what happened.
 */
export class ComfyMemoryPolicySwitchRefusal extends Error {
  readonly policy: ComfyMemoryPolicy;
  readonly record: ComfyPolicySwitchEntry | null;

  constructor(message: string, policy: ComfyMemoryPolicy, record: ComfyPolicySwitchEntry | null = null) {
    super(message);
    this.name = "ComfyMemoryPolicySwitchRefusal";
    this.policy = policy;
    this.record = record;
  }
}

export interface ComfyPolicySwitchRequest {
  readonly to: "studio" | "d0";
  /** The policy the decider read; the switch refuses if ComfyUI has since moved elsewhere. */
  readonly from: ComfyMemoryPolicyId;
  readonly reason: ComfyPolicySwitchReason;
  /** The Run being prepared; null for the idle return. */
  readonly jobId: string | null;
  /** The caller's liveness fence. A throw here is the caller losing its job, never a switch failure. */
  readonly assertLive?: () => void;
}

export interface ComfyPolicySwitchRecord {
  /** Null when nothing had to run (`noop`). */
  readonly id: string | null;
  readonly phase: "verified" | "noop";
  readonly from: ComfyMemoryPolicyId;
  readonly to: "studio" | "d0";
  readonly reason: ComfyPolicySwitchReason;
  readonly seconds: number;
  readonly issuedAt: string | null;
  readonly verifiedAt: string;
  /** The policy ComfyUI reported at verification: the one the load runs under. */
  readonly policy: ComfyMemoryPolicy;
}

export interface ComfyPolicySwitchDependencies {
  profileId(): string;
  probeUnit(): Promise<ComfyUnitProbe>;
  /** Ids of GPU-class ledger rows that are claimed or running. */
  claimedGpuJobIds(): readonly string[];
  readPolicy(): Promise<ComfyMemoryPolicy>;
  readOwnership(): ComfyUnitOwnership;
  assertQueueSafe(): Promise<void>;
  begin: typeof beginComfyPolicySwitch;
  close: typeof closeComfyPolicySwitch;
  runRestart(
    policy: "studio" | "d0" | "d1",
    switchId: string,
    /* `action: "stop"` is the System page's Stop (`stopComfyUnit`); absent, the script restarts, as it always did. */
    options: ComfyRestartOwnership & { readonly requireUp: boolean; readonly action?: "restart" | "stop" },
  ): Promise<ComfyPolicyRestartResult>;
  /** A restart empties ComfyUI: the residency marker must say so. */
  markResidencyCold(): void | Promise<void>;
  now(): number;
  sleep(ms: number): Promise<void>;
  readonly pollMs: number;
  readonly verifyMs: number;
  readonly inFlightTtlMs: number;
}

function claimedGpuJobIds(): readonly string[] {
  const rows = cockpitDb().prepare(
    "SELECT id FROM cockpit_jobs WHERE job_class = 'gpu' AND status IN ('claimed', 'running') ORDER BY created_at ASC",
  ).all() as { id: string }[];
  return rows.map((row) => row.id);
}

export const COMFY_POLICY_SWITCH_DEPENDENCIES: ComfyPolicySwitchDependencies = {
  profileId: () => currentRuntimePolicy().id,
  probeUnit: () => probeComfyUnit(),
  claimedGpuJobIds,
  readPolicy: () => readComfyMemoryPolicy(),
  readOwnership: () => readComfyUnitOwnership(),
  assertQueueSafe: () => assertComfyQueueSafe(),
  begin: beginComfyPolicySwitch,
  close: closeComfyPolicySwitch,
  runRestart: (policy, switchId, options) => runComfyPolicyRestart(policy, switchId, options),
  /* A dynamic import: model-residency imports this module, so a static one would close a cycle. */
  markResidencyCold: async () => {
    const { markResidentEngine } = await import("@/lib/projects/model-residency");
    markResidentEngine(null);
  },
  now: () => Date.now(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  pollMs: 2_000,
  verifyMs: 60_000,
  inFlightTtlMs: SWITCH_INFLIGHT_TTL_MS,
};

/**
 * Exit codes of restart-comfy-user.sh that mean it refused BEFORE touching
 * ComfyUI (invalid input, queue busy, mode lock, CODING, ComfyUI down, the
 * unit moved since the caller read it): a rollback after one of these would
 * only restart something nobody stopped, and after 7 would start a ComfyUI
 * that was down.
 */
const SCRIPT_REFUSED_BEFORE_RESTART = new Set([2, 4, 5, 6, 7, 8]);

class CallerDetached extends Error {
  readonly original: unknown;
  constructor(original: unknown) {
    super("the caller lost its job during the switch");
    this.original = original;
  }
}

function policyFor(id: ComfyMemoryPolicyId): "studio" | "d0" | "d1" | null {
  return id === "studio" || id === "d0" || id === "d1" ? id : null;
}

/**
 * SWITCH COMFYUI TO `req.to`, IN THIS ORDER, and prove it:
 *
 *   1. the DGX Spark only;
 *   2. the unit answers a read-only probe (no probe, no exec);
 *   3. no GPU Run but this one is claimed or running (admitting has
 *      submitted nothing);
 *   4. the policy is read again and the need decided again: a planner wait
 *      can last half an hour, and a switch no longer needed is a noop;
 *   5. ComfyUI's /queue is empty (strictly: unreadable is busy);
 *   6. `issued` is written ahead (and a switch already in flight is waited
 *      for, never run twice);
 *   7. one async exec of restart-comfy-user.sh;
 *   8. ComfyUI's own launch flags are polled every 2 s for up to 60 s until
 *      they read the target;
 *   9. the unit must say the Cockpit set it under this switch's id, and the
 *      queue must still be empty;
 *  10. `verified`, the residency marker cleared, traced.
 *
 * Anything that fails after 6 closes the entry `failed` (which holds every
 * switch off for 15 minutes), runs exactly ONE rollback to `from` when the
 * script may have touched ComfyUI (never recursive), and throws
 * `ComfyMemoryPolicySwitchRefusal`. A throw from the caller's own liveness
 * fence is not a failure: the entry is closed by what ComfyUI reads, and the
 * caller's error is rethrown for the worker that lost its job.
 */
export async function switchComfyMemoryPolicy(
  req: ComfyPolicySwitchRequest,
  overrides: Partial<ComfyPolicySwitchDependencies> = {},
): Promise<ComfyPolicySwitchRecord> {
  const deps: ComfyPolicySwitchDependencies = { ...COMFY_POLICY_SWITCH_DEPENDENCIES, ...overrides };
  /* Before the write-ahead a lost job simply propagates; after it, it is told apart from a failed switch. */
  const liveBefore = (): void => req.assertLive?.();
  const assertLive = (): void => {
    try {
      req.assertLive?.();
    } catch (error) {
      throw new CallerDetached(error);
    }
  };
  const trace = (level: "info" | "warn" | "error" | "good", message: string, meta: Record<string, unknown>) => {
    emitTrace({
      source: "model",
      kind: "comfy.policy.switch",
      level,
      message,
      jobId: req.jobId,
      path: ["model-residency", "comfy-memory-policy"],
      meta: { to: req.to, from: req.from, reason: req.reason, ...meta },
    });
  };
  /*
   * Only a switch INTO d0 serves a load that needs it (a BF16 Run, or a dev
   * (guided) Run); a return to studio serves a Run that needs nothing, and has
   * nothing to fall back to. A BF16 Run never falls back to INT8, and a dev Run
   * never falls back to the distilled lane.
   */
  const intoD0 = req.to === "d0";
  const fallback = req.reason === "dev-ltx" ? "the distilled lane" : "INT8";
  const nothingRan = intoD0
    ? `Nothing was restarted, nothing was loaded and nothing falls back to ${fallback}.`
    : "Nothing was restarted and nothing was loaded.";
  const nothingLoaded = intoD0 ? `Nothing was loaded and nothing falls back to ${fallback}.` : "Nothing was loaded.";
  const refuseBefore = (message: string, policy: ComfyMemoryPolicy): ComfyMemoryPolicySwitchRefusal => {
    trace("warn", `ComfyUI memory-mode switch to ${req.to} refused before anything ran: ${message}`, { ran: false });
    return new ComfyMemoryPolicySwitchRefusal(
      `ComfyUI was not switched to ${req.to}: ${message} ${nothingRan}`,
      policy,
      null,
    );
  };

  // 1. Host scope.
  const unread = comfyMemoryPolicyFromArgv(null, new Date(deps.now()).toISOString());
  if (deps.profileId() !== "dgx-spark") throw refuseBefore("the memory-mode switch exists only on the DGX Spark.", unread);
  // 2. The unit answers.
  const probe = await deps.probeUnit();
  if (!probe.ok) throw refuseBefore(`the zb-comfy user unit did not answer a read-only probe (${probe.output}).`, unread);
  liveBefore();

  let begun: { switchId: string; entry: ComfyPolicySwitchEntry } | null = null;
  let live: ComfyMemoryPolicy = unread;
  while (!begun) {
    // 3. The ledger: only this Run may be past admission.
    const others = deps.claimedGpuJobIds().filter((id) => id !== req.jobId);
    if (others.length > 0) {
      throw refuseBefore(`another GPU Run (${others[0]}) is claimed or running, and a restart would lose what ComfyUI has accepted.`, live);
    }
    // 4. Decide again on a fresh read.
    live = await deps.readPolicy();
    liveBefore();
    if (live.id === req.to) {
      trace("info", `ComfyUI already reads ${req.to}; no switch was needed`, { ran: false });
      return { id: null, phase: "noop", from: req.from, to: req.to, reason: req.reason, seconds: 0, issuedAt: null, verifiedAt: live.observedAt, policy: live };
    }
    if (live.id !== req.from) {
      throw refuseBefore(`ComfyUI's policy moved from ${req.from} to ${live.id} since it was read, and only the policy that was decided on is switched.`, live);
    }
    if (req.to === "studio" && deps.readOwnership().setBy !== "cockpit") {
      throw refuseBefore("the live d0 was set by hand, and the Cockpit never undoes a policy it did not set.", live);
    }
    // 5. Nothing queued or running in ComfyUI.
    try {
      await deps.assertQueueSafe();
    } catch (error) {
      throw refuseBefore(error instanceof Error ? error.message : String(error), live);
    }
    liveBefore();
    // 6. Write ahead, or wait for the switch already in flight.
    const attempt = deps.begin({ from: req.from, to: req.to, reason: req.reason, jobId: req.jobId, liveId: live.id, liveAnswering: comfyPolicyAnswered(live), nowMs: deps.now() });
    if ("switchId" in attempt) {
      begun = attempt;
      break;
    }
    const inFlight = attempt.inFlight;
    trace("info", `Waiting for the ComfyUI memory-mode switch already in flight (${inFlight.from} to ${inFlight.to})`, { inFlight: inFlight.id });
    const expiresAt = Date.parse(inFlight.issuedAt) + deps.inFlightTtlMs;
    do {
      await deps.sleep(deps.pollMs);
      liveBefore();
      live = await deps.readPolicy();
    } while (deps.now() < expiresAt && live.id !== inFlight.to);
    // Around again: the ledger, the policy and the queue are all read afresh.
  }

  const { switchId, entry } = begun;
  const startedMs = Date.parse(entry.issuedAt);
  trace("warn", `Restarting ComfyUI from ${req.from} to ${req.to} for ${req.reason}`, { switchId, ran: true });
  let failure: string | null = null;
  let mayHaveRestarted = false;
  try {
    // 7. One exec.
    const result = await deps.runRestart(req.to, switchId, { requireUp: true });
    if (!result.ok) {
      mayHaveRestarted = result.exitCode === null || !SCRIPT_REFUSED_BEFORE_RESTART.has(result.exitCode);
      failure = `restart-comfy-user.sh exited ${result.exitCode ?? "abnormally"}: ${result.output}`;
    } else {
      mayHaveRestarted = true;
      // 8. Prove it from ComfyUI's own flags.
      const deadline = deps.now() + deps.verifyMs;
      live = await deps.readPolicy();
      while (live.id !== req.to && deps.now() < deadline) {
        await deps.sleep(deps.pollMs);
        assertLive();
        live = await deps.readPolicy();
      }
      if (live.id !== req.to) {
        failure = `ComfyUI answered, but its launch flags read ${live.id} (${live.argv ?? "unreadable"}) after ${Math.round(deps.verifyMs / 1000)} s, not ${req.to}.`;
      } else {
        // 9. The unit says it is ours, under this switch; nothing slipped into the queue.
        const ownership = deps.readOwnership();
        if (ownership.setBy !== "cockpit" || ownership.switchId !== switchId) {
          failure = `ComfyUI reads ${req.to}, but its unit says it was set by ${ownership.setBy}${ownership.switchId ? `:${ownership.switchId}` : ""}, not this switch.`;
        } else {
          await deps.assertQueueSafe();
        }
      }
    }
  } catch (error) {
    if (error instanceof CallerDetached) {
      const observed = await deps.readPolicy().catch(() => live);
      deps.close(switchId, {
        phase: observed.id === req.to ? "verified" : "interrupted",
        detail: `the caller lost its job during the switch; ComfyUI read ${observed.id}`,
        nowMs: deps.now(),
      });
      if (observed.id === req.to) await deps.markResidencyCold();
      throw error.original;
    }
    failure = error instanceof Error ? error.message : String(error);
  }

  if (failure === null) {
    // 10. Verified.
    const nowMs = deps.now();
    const closed = deps.close(switchId, { phase: "verified", detail: live.argv, nowMs });
    await deps.markResidencyCold();
    const seconds = closed?.seconds ?? Math.round((nowMs - startedMs) / 100) / 10;
    trace("good", `ComfyUI switched from ${req.from} to ${req.to} in ${seconds} s`, { switchId, seconds, argv: live.argv });
    return {
      id: switchId,
      phase: "verified",
      from: req.from,
      to: req.to,
      reason: req.reason,
      seconds,
      issuedAt: entry.issuedAt,
      verifiedAt: new Date(nowMs).toISOString(),
      policy: live,
    };
  }

  // Failed after the write-ahead: record it (the 15-minute hold starts now), then one rollback.
  deps.close(switchId, { phase: "failed", detail: failure, nowMs: deps.now() });
  let rollback: "restored" | "failed" | "none" = "none";
  const back = policyFor(req.from);
  if (mayHaveRestarted && back) {
    const result = await deps.runRestart(back, switchId, { requireUp: false }).catch((error) => ({
      ok: false, exitCode: null, output: error instanceof Error ? error.message : String(error),
    }));
    live = await deps.readPolicy().catch(() => live);
    rollback = result.ok && live.id === back ? "restored" : "failed";
    await deps.markResidencyCold();
  } else {
    live = await deps.readPolicy().catch(() => live);
  }
  const record = deps.close(switchId, { phase: "failed", rollback, nowMs: deps.now() });
  trace("error", `ComfyUI memory-mode switch to ${req.to} failed (${failure}); rollback ${rollback}`, { switchId, rollback });
  throw new ComfyMemoryPolicySwitchRefusal(
    `ComfyUI could not be switched to ${req.to} for this Run: ${failure} `
      + `Rollback to ${req.from}: ${rollback}. No switch is attempted for 15 minutes. ${nothingLoaded}`,
    live,
    record,
  );
}

/* ------------------------------------------- the restart in place */

export interface ComfyInPlaceRestartRequest {
  /** The policy the caller read and decided on; refused if ComfyUI has since moved. */
  readonly policy: "studio" | "d0";
  readonly reason: Extract<ComfyPolicySwitchReason, "node-pack-reload" | "external-trainer" | "planner-start" | "idle-reclaim" | "load-reclaim" | "system-page">;
  /**
   * The GPU Run this restart is made FOR (a Training Run emptying ComfyUI before
   * its trainer starts), recorded on the journal entry and the one claimed Run
   * step 3 does not count. It submits nothing to ComfyUI, so a restart loses
   * nothing of its. Null or absent for a restart with no Run (the node packs).
   */
  readonly jobId?: string | null;
  /** What the restart is for, in plain words: the journal's detail and the trace ("cockpit-taps 1a2b3c4d5e6f"). */
  readonly purpose: string;
  /** The caller's liveness fence (its heavy-slot lease). A throw is the caller losing the slot, never a failed restart. */
  readonly assertLive?: () => void;
}

export interface ComfyInPlaceRestartRecord {
  readonly id: string;
  readonly phase: "verified";
  readonly policy: ComfyMemoryPolicy;
  /** Who the unit says set the policy, before and after: the restart never changes it. */
  readonly setBy: "cockpit" | "hand";
  readonly seconds: number;
  readonly issuedAt: string;
  readonly verifiedAt: string;
}

/**
 * RESTART COMFYUI UNDER THE POLICY AND OWNER ITS UNIT ALREADY HOLDS
 * (2026-09-27), so it loads node packs the Spark just installed. Its callers
 * are `restartComfyInPlaceWhenIdle` (lib/projects/model-residency.ts: the node
 * packs, since 2026-11-20 the planner brain's start, and since 2026-11-23 the
 * System page's ComfyUI Restart), inside the heavy
 * slot it reserved atomically with an idle ledger, and `prepareExternalTrainer`
 * inside the slot its Training Run holds.
 *
 * It is a policy switch whose target is where ComfyUI already is, and it goes
 * through every step a switch does, in the same order, with the same
 * dependencies and the same journal:
 *
 *   1. the DGX Spark only;
 *   2. the unit answers a read-only probe;
 *   3. no GPU Run is claimed or running (this restart has no Run of its own);
 *   4. the policy is read again and must still be `req.policy`, and the unit
 *      must hold that same policy (the restart runs the unit, so a unit
 *      holding another would move ComfyUI); only studio and d0, never a d1
 *      or an unknown policy, which are a person's to restart;
 *   5. ComfyUI's /queue is empty;
 *   6. `issued` is written ahead; a switch already in flight REFUSES this
 *      (it is never waited for: the caller says the pack loads at the next
 *      start instead);
 *   7. one exec of restart-comfy-user.sh under the same policy, writing the
 *      owner back (`hand` stays `hand`, the Cockpit's own d0 is re-owned by
 *      this entry so the idle return still sees it as the Cockpit's) and
 *      EXPECTING the unit to still hold what step 4 read once the mode lock
 *      is held (exit 8 otherwise, before anything is written);
 *   8. ComfyUI's launch flags read the same policy;
 *   9. the unit holds that policy under the same owner (this entry for the
 *      Cockpit's), and the queue is still empty;
 *  10. `verified`, the residency marker cleared (a restart empties ComfyUI),
 *      traced.
 *
 * Anything that fails after 6 closes the entry `failed`, which holds every
 * restart off for 15 minutes like any failed switch; there is no rollback,
 * since the target was where ComfyUI already was. It throws
 * `ComfyMemoryPolicySwitchRefusal`, with the entry when one was written.
 */
export async function restartComfyInPlace(
  req: ComfyInPlaceRestartRequest,
  overrides: Partial<ComfyPolicySwitchDependencies> = {},
): Promise<ComfyInPlaceRestartRecord> {
  const deps: ComfyPolicySwitchDependencies = { ...COMFY_POLICY_SWITCH_DEPENDENCIES, ...overrides };
  const assertLive = (): void => req.assertLive?.();
  const trace = (level: "info" | "warn" | "error" | "good", message: string, meta: Record<string, unknown>) => {
    emitTrace({
      source: "model",
      kind: "comfy.policy.switch",
      level,
      message,
      jobId: req.jobId ?? null,
      path: ["model-residency", "comfy-memory-policy", "restart-in-place"],
      meta: { policy: req.policy, reason: req.reason, purpose: req.purpose, ...meta },
    });
  };
  const refuseBefore = (message: string, policy: ComfyMemoryPolicy): ComfyMemoryPolicySwitchRefusal => {
    trace("warn", `ComfyUI was not restarted for ${req.purpose}: ${message}`, { ran: false });
    return new ComfyMemoryPolicySwitchRefusal(`ComfyUI was not restarted for ${req.purpose}: ${message} Nothing was restarted.`, policy, null);
  };

  // 1. Host scope.
  const unread = comfyMemoryPolicyFromArgv(null, new Date(deps.now()).toISOString());
  if (deps.profileId() !== "dgx-spark") throw refuseBefore("the Cockpit restarts ComfyUI only on the DGX Spark.", unread);
  // 2. The unit answers.
  const probe = await deps.probeUnit();
  if (!probe.ok) throw refuseBefore(`the zb-comfy user unit did not answer a read-only probe (${probe.output}).`, unread);
  assertLive();
  // 3. The ledger: no claimed Run but the one this restart is for.
  const claimed = deps.claimedGpuJobIds().filter((id) => id !== (req.jobId ?? null));
  if (claimed.length > 0) {
    throw refuseBefore(`a GPU Run (${claimed[0]}) is claimed or running, and a restart would lose what ComfyUI has accepted.`, unread);
  }
  // 4. The policy, read again, and the unit that restart runs.
  const live = await deps.readPolicy();
  assertLive();
  if (live.id !== req.policy) {
    throw refuseBefore(`ComfyUI's policy moved from ${req.policy} to ${live.id} since it was read.`, live);
  }
  const owner = deps.readOwnership();
  if (owner.unitPolicy !== live.id) {
    throw refuseBefore(`ComfyUI runs under ${live.id}, but its unit holds ${owner.unitPolicy ?? "no policy"}, so a restart would move it.`, live);
  }
  // 5. Nothing queued or running in ComfyUI.
  try {
    await deps.assertQueueSafe();
  } catch (error) {
    throw refuseBefore(error instanceof Error ? error.message : String(error), live);
  }
  assertLive();
  // 6. Write ahead; a switch in flight is not waited for.
  const attempt = deps.begin({ from: live.id, to: req.policy, reason: req.reason, jobId: req.jobId ?? null, liveId: live.id, liveAnswering: comfyPolicyAnswered(live), nowMs: deps.now() });
  if (!("switchId" in attempt)) {
    throw refuseBefore(`${comfyPolicySwitchInFlightWords(attempt.inFlight)} is in flight.`, live);
  }
  const { switchId, entry } = attempt;
  const expectedSetBy = owner.setBy === "cockpit" ? `cockpit:${owner.switchId}` : "hand";
  const setBy = owner.setBy === "cockpit" ? `cockpit:${switchId}` : "hand";
  trace("warn", `Restarting ComfyUI under ${req.policy} (set by ${owner.setBy}) for ${req.purpose}`, { switchId, ran: true });
  let failure: string | null = null;
  let mayHaveRestarted = false;
  let after = live;
  try {
    // 7. One exec, expecting the unit to hold what step 4 read.
    const result = await deps.runRestart(req.policy, switchId, {
      requireUp: true,
      setBy,
      expect: { policy: req.policy, setBy: expectedSetBy },
    });
    if (!result.ok) {
      mayHaveRestarted = result.exitCode === null || !SCRIPT_REFUSED_BEFORE_RESTART.has(result.exitCode);
      failure = `restart-comfy-user.sh exited ${result.exitCode ?? "abnormally"}: ${result.output}`;
    } else {
      mayHaveRestarted = true;
      // 8. The same policy, from ComfyUI's own flags.
      const deadline = deps.now() + deps.verifyMs;
      after = await deps.readPolicy();
      while (after.id !== req.policy && deps.now() < deadline) {
        await deps.sleep(deps.pollMs);
        after = await deps.readPolicy();
      }
      if (after.id !== req.policy) {
        failure = `ComfyUI answered, but its launch flags read ${after.id} (${after.argv ?? "unreadable"}) after ${Math.round(deps.verifyMs / 1000)} s, not ${req.policy}.`;
      } else {
        // 9. The same owner, and nothing slipped into the queue.
        const now = deps.readOwnership();
        const same = now.unitPolicy === req.policy
          && (owner.setBy === "cockpit" ? now.setBy === "cockpit" && now.switchId === switchId : now.setBy === "hand");
        if (!same) {
          failure = `ComfyUI reads ${req.policy}, but its unit now says ${now.unitPolicy ?? "no policy"} set by ${now.setBy}${now.switchId ? `:${now.switchId}` : ""}, not ${setBy}.`;
        } else {
          await deps.assertQueueSafe();
        }
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  if (failure === null) {
    // 10. Verified.
    const nowMs = deps.now();
    const closed = deps.close(switchId, { phase: "verified", detail: `${req.purpose}: ${after.argv ?? ""}`.trim(), nowMs });
    await deps.markResidencyCold();
    const seconds = closed?.seconds ?? Math.round((nowMs - Date.parse(entry.issuedAt)) / 100) / 10;
    trace("good", `ComfyUI restarted under ${req.policy} for ${req.purpose} in ${seconds} s`, { switchId, seconds });
    return { id: switchId, phase: "verified", policy: after, setBy: owner.setBy, seconds, issuedAt: entry.issuedAt, verifiedAt: new Date(nowMs).toISOString() };
  }
  if (mayHaveRestarted) await deps.markResidencyCold();
  const record = deps.close(switchId, { phase: "failed", detail: `${req.purpose}: ${failure}`, rollback: "none", nowMs: deps.now() });
  const observed = await deps.readPolicy().catch(() => after);
  trace("error", `ComfyUI restart for ${req.purpose} failed (${failure})`, { switchId });
  throw new ComfyMemoryPolicySwitchRefusal(
    `ComfyUI could not be restarted for ${req.purpose}: ${failure} No switch or restart is attempted for 15 minutes.`,
    observed,
    record,
  );
}

/* ------------------------------- the System page's start and stop (Spark) */

/*
 * THE SPARK'S COMFYUI IS STARTED AND STOPPED BY THE ORCHESTRATOR TOO
 * (2026-11-23; the owner's rule of 2026-11-20: never beside it). The System
 * page's Start and Stop ran `ComfyUI/comfyui-server.sh`, a 5090 pidfile
 * script. On the Spark ComfyUI runs under the zb-comfy user unit as
 * `python main.py`, so its Stop found no pidfile, its `pkill -f <dir>/main.py`
 * matched nothing, and it printed "ComfyUI stopped." over a ComfyUI that kept
 * running and kept its pool; its Start of a ComfyUI that was down exited 1
 * with "No launcher ... run ./setup.sh first". And nothing in the Cockpit could
 * bring back a ComfyUI that was down or hung: every guardian restart required
 * it answering. These two are the switches for that, made like every other
 * restart: the unit's own systemd jobs through restart-comfy-user.sh, never a
 * kill; written ahead in the same journal; verified; one at a time.
 */

export interface ComfyUnitStartRequest {
  /** In plain words, for the journal's detail and the trace ("the System page"). */
  readonly purpose: string;
  /** The caller's liveness fence (its heavy-slot lease). A throw is the caller losing the slot. */
  readonly assertLive?: () => void;
}

export interface ComfyUnitStartRecord {
  readonly id: string;
  readonly phase: "verified";
  /** The policy ComfyUI answered under once started: always the unit's own. */
  readonly policy: ComfyMemoryPolicy;
  /** Who the unit says set the policy, before and after: a start never changes it. */
  readonly setBy: "cockpit" | "hand";
  /** The unit's ActiveState before the start: `active` was a ComfyUI that ran and did not answer (hung), anything else a stopped one. */
  readonly unitWas: string | null;
  readonly seconds: number;
  readonly issuedAt: string;
  readonly verifiedAt: string;
}

/**
 * START THE SPARK'S COMFYUI UNIT WHILE COMFYUI DOES NOT ANSWER, under the
 * policy and owner the unit already holds: a ComfyUI stopped by hand or by the
 * page, crashed, past systemd's start limit (three crashes in fifteen
 * minutes), or alive and hung, or one a failed switch whose rollback failed
 * left down. It is the restart in place (`restartComfyInPlace`) with the one
 * difference that ComfyUI is NOT required to answer, and in the same order:
 *
 *   1. the DGX Spark only;
 *   2. the unit answers a read-only probe, and is not starting or stopping
 *      ComfyUI by itself right now (a start then only throws its load away);
 *   3. no GPU Run is claimed or running;
 *   4. ComfyUI does NOT answer /system_stats: one that answers is running,
 *      and a restart, not a start, is what empties it;
 *   5. the unit's own policy line is studio or d0 (a d1, or a unit with no
 *      policy, is a person's to start);
 *   6. `issued` is written ahead, from what ComfyUI reads (`unknown`) to the
 *      unit's policy, under `system-page-start`; a switch in flight refuses;
 *   7. one exec of restart-comfy-user.sh under the unit's policy with
 *      require-up OFF (its `systemctl --user reset-failed` and `restart`:
 *      systemd starts a stopped unit and restarts a hung one), writing the
 *      owner back and expecting the unit to still hold what step 5 read once
 *      the mode lock is held;
 *   8. ComfyUI's own launch flags read the unit's policy;
 *   9. the unit holds that policy under the same owner (this entry for the
 *      Cockpit's), and ComfyUI's /queue is empty;
 *  10. `verified`, the residency marker cleared, traced.
 *
 * Anything that fails after 6 closes the entry `failed`, which holds every
 * automatic restart and every stop or restart of a running ComfyUI off for 15
 * minutes; it does not hold off the next start of a ComfyUI that still does
 * not answer (`comfyUnitActionRefusal`). No rollback: the target was the
 * unit's own policy. It throws `ComfyMemoryPolicySwitchRefusal`, with the
 * entry when one was written.
 */
export async function startComfyUnit(
  req: ComfyUnitStartRequest,
  overrides: Partial<ComfyPolicySwitchDependencies> = {},
): Promise<ComfyUnitStartRecord> {
  const deps: ComfyPolicySwitchDependencies = { ...COMFY_POLICY_SWITCH_DEPENDENCIES, ...overrides };
  const assertLive = (): void => req.assertLive?.();
  const trace = (level: "info" | "warn" | "error" | "good", message: string, meta: Record<string, unknown>) => {
    emitTrace({
      source: "model",
      kind: "comfy.policy.switch",
      level,
      message,
      jobId: null,
      path: ["model-residency", "comfy-memory-policy", "start-unit"],
      meta: { reason: "system-page-start", purpose: req.purpose, ...meta },
    });
  };
  const refuseBefore = (message: string, policy: ComfyMemoryPolicy): ComfyMemoryPolicySwitchRefusal => {
    trace("warn", `ComfyUI was not started for ${req.purpose}: ${message}`, { ran: false });
    return new ComfyMemoryPolicySwitchRefusal(`ComfyUI was not started for ${req.purpose}: ${message} Nothing was started.`, policy, null);
  };

  // 1. Host scope.
  const unread = comfyMemoryPolicyFromArgv(null, new Date(deps.now()).toISOString());
  if (deps.profileId() !== "dgx-spark") throw refuseBefore("the Cockpit starts ComfyUI only on the DGX Spark.", unread);
  // 2. The unit answers, and is not bringing ComfyUI up or down by itself.
  const probe = await deps.probeUnit();
  if (!probe.ok) throw refuseBefore(`the zb-comfy user unit did not answer a read-only probe (${probe.output}).`, unread);
  const starting = comfyUnitStartingRefusal(probe, deps.now());
  if (starting) throw refuseBefore(`${starting}.`, unread);
  assertLive();
  // 3. The ledger.
  const claimed = deps.claimedGpuJobIds();
  if (claimed.length > 0) {
    throw refuseBefore(`a GPU Run (${claimed[0]}) is claimed or running, and a start restarts a ComfyUI that may hold what it accepted.`, unread);
  }
  // 4. ComfyUI does not answer.
  const live = await deps.readPolicy();
  assertLive();
  if (comfyPolicyAnswered(live)) {
    throw refuseBefore(`ComfyUI is already running${live.id === "unknown" ? "" : ` under ${live.id}`}; a restart, not a start, is what empties it.`, live);
  }
  // 5. The unit's own policy.
  const owner = deps.readOwnership();
  const policy = owner.unitPolicy;
  if (policy !== "studio" && policy !== "d0") {
    throw refuseBefore(`its unit holds ${policy ?? "no memory policy"}, and the Cockpit starts only a studio or d0 unit.`, live);
  }
  // 6. Write ahead; a switch in flight is not waited for.
  const attempt = deps.begin({ from: live.id, to: policy, reason: "system-page-start", jobId: null, liveId: live.id, liveAnswering: false, nowMs: deps.now() });
  if (!("switchId" in attempt)) {
    throw refuseBefore(`${comfyPolicySwitchInFlightWords(attempt.inFlight)} is in flight.`, live);
  }
  const { switchId, entry } = attempt;
  const expectedSetBy = owner.setBy === "cockpit" ? `cockpit:${owner.switchId}` : "hand";
  const setBy = owner.setBy === "cockpit" ? `cockpit:${switchId}` : "hand";
  const unitWas = probe.activeState;
  trace("warn", `Starting ComfyUI's unit under ${policy} (set by ${owner.setBy}; the unit was ${unitWas ?? "unread"}) for ${req.purpose}`, { switchId, ran: true, unitWas });
  let failure: string | null = null;
  let mayHaveRestarted = false;
  let after = live;
  try {
    // 7. One exec, ComfyUI not required up, the unit expected as step 5 read it.
    const result = await deps.runRestart(policy, switchId, {
      requireUp: false,
      setBy,
      expect: { policy, setBy: expectedSetBy },
    });
    if (!result.ok) {
      mayHaveRestarted = result.exitCode === null || !SCRIPT_REFUSED_BEFORE_RESTART.has(result.exitCode);
      failure = `restart-comfy-user.sh exited ${result.exitCode ?? "abnormally"}: ${result.output}`;
    } else {
      mayHaveRestarted = true;
      // 8. The unit's policy, from ComfyUI's own flags.
      const deadline = deps.now() + deps.verifyMs;
      after = await deps.readPolicy();
      while (after.id !== policy && deps.now() < deadline) {
        await deps.sleep(deps.pollMs);
        after = await deps.readPolicy();
      }
      if (after.id !== policy) {
        failure = `ComfyUI ${comfyPolicyAnswered(after) ? `answered, but its launch flags read ${after.id} (${after.argv ?? "unreadable"})` : "did not answer"} after ${Math.round(deps.verifyMs / 1000)} s, not under ${policy}.`;
      } else {
        // 9. The same owner, and nothing slipped into the queue.
        const now = deps.readOwnership();
        const same = now.unitPolicy === policy
          && (owner.setBy === "cockpit" ? now.setBy === "cockpit" && now.switchId === switchId : now.setBy === "hand");
        if (!same) {
          failure = `ComfyUI reads ${policy}, but its unit now says ${now.unitPolicy ?? "no policy"} set by ${now.setBy}${now.switchId ? `:${now.switchId}` : ""}, not ${setBy}.`;
        } else {
          await deps.assertQueueSafe();
        }
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  if (failure === null) {
    // 10. Verified.
    const nowMs = deps.now();
    const closed = deps.close(switchId, { phase: "verified", detail: `${req.purpose} (the unit was ${unitWas ?? "unread"}): ${after.argv ?? ""}`.trim(), nowMs });
    await deps.markResidencyCold();
    const seconds = closed?.seconds ?? Math.round((nowMs - Date.parse(entry.issuedAt)) / 100) / 10;
    trace("good", `ComfyUI started under ${policy} for ${req.purpose} in ${seconds} s`, { switchId, seconds, unitWas });
    return { id: switchId, phase: "verified", policy: after, setBy: owner.setBy, unitWas, seconds, issuedAt: entry.issuedAt, verifiedAt: new Date(nowMs).toISOString() };
  }
  if (mayHaveRestarted) await deps.markResidencyCold();
  const record = deps.close(switchId, { phase: "failed", detail: `${req.purpose}: ${failure}`, rollback: "none", nowMs: deps.now() });
  const observed = await deps.readPolicy().catch(() => after);
  trace("error", `ComfyUI start for ${req.purpose} failed (${failure})`, { switchId });
  throw new ComfyMemoryPolicySwitchRefusal(
    `ComfyUI could not be started for ${req.purpose}: ${failure} Nothing restarts it by itself for 15 minutes; Start stays offered while it does not answer.`,
    observed,
    record,
  );
}

export interface ComfyUnitStopRequest {
  /** In plain words, for the journal's detail and the trace ("the System page"). */
  readonly purpose: string;
  readonly assertLive?: () => void;
}

export interface ComfyUnitStopRecord {
  readonly id: string;
  readonly phase: "verified";
  /** The policy ComfyUI ran under before it stopped. */
  readonly from: ComfyMemoryPolicy;
  /** The unit's ActiveState once stopped (`inactive`). */
  readonly unitState: string | null;
  readonly seconds: number;
  readonly issuedAt: string;
  readonly verifiedAt: string;
}

/** A unit that runs no ComfyUI: stopped cleanly (`inactive`), or ended by a signal or a timeout on the way (`failed`). */
function unitDown(activeState: string | null): boolean {
  return activeState === "inactive" || activeState === "failed";
}

/**
 * STOP THE SPARK'S COMFYUI UNIT, IDLE, AND SAY SO ONLY WHEN IT IS (2026-11-23).
 * The same order as a restart in place:
 *
 *   1. the DGX Spark only;
 *   2. the unit answers a read-only probe;
 *   3. no GPU Run is claimed or running;
 *   4. ComfyUI answers under studio or d0, and its unit holds that same policy
 *      (a d1, an unknown policy, or a unit holding another is a person's);
 *   5. ComfyUI's /queue is empty;
 *   6. `issued` is written ahead, from the live policy to `stopped`, under
 *      `system-page-stop`; a switch in flight refuses;
 *   7. one exec of restart-comfy-user.sh with ZB_COMFY_ACTION=stop: the same
 *      mode lock, CODING check, unit expectation and queue check, then
 *      `systemctl --user stop zb-comfy.service` and a wait for
 *      /system_stats to stop answering. It never kills a process: something
 *      outside the unit still answering is exit 9, STILL_ANSWERING;
 *   8. ComfyUI does not answer, and the unit is down (inactive or failed);
 *   9. `verified`, the residency marker cleared (nothing is resident in a
 *      ComfyUI that is not running), traced.
 *
 * Anything that fails after 6 closes the entry `failed` (the 15-minute hold)
 * and is never rolled back by a start: a person asked for it stopped, and the
 * page's Start is theirs to press. The unit keeps its policy and owner, so
 * the next start runs it as it was.
 */
export async function stopComfyUnit(
  req: ComfyUnitStopRequest,
  overrides: Partial<ComfyPolicySwitchDependencies> = {},
): Promise<ComfyUnitStopRecord> {
  const deps: ComfyPolicySwitchDependencies = { ...COMFY_POLICY_SWITCH_DEPENDENCIES, ...overrides };
  const assertLive = (): void => req.assertLive?.();
  const trace = (level: "info" | "warn" | "error" | "good", message: string, meta: Record<string, unknown>) => {
    emitTrace({
      source: "model",
      kind: "comfy.policy.switch",
      level,
      message,
      jobId: null,
      path: ["model-residency", "comfy-memory-policy", "stop-unit"],
      meta: { reason: "system-page-stop", purpose: req.purpose, ...meta },
    });
  };
  const refuseBefore = (message: string, policy: ComfyMemoryPolicy): ComfyMemoryPolicySwitchRefusal => {
    trace("warn", `ComfyUI was not stopped for ${req.purpose}: ${message}`, { ran: false });
    return new ComfyMemoryPolicySwitchRefusal(`ComfyUI was not stopped for ${req.purpose}: ${message} Nothing was stopped.`, policy, null);
  };

  // 1. Host scope.
  const unread = comfyMemoryPolicyFromArgv(null, new Date(deps.now()).toISOString());
  if (deps.profileId() !== "dgx-spark") throw refuseBefore("the Cockpit stops ComfyUI only on the DGX Spark.", unread);
  // 2. The unit answers.
  const probe = await deps.probeUnit();
  if (!probe.ok) throw refuseBefore(`the zb-comfy user unit did not answer a read-only probe (${probe.output}).`, unread);
  assertLive();
  // 3. The ledger.
  const claimed = deps.claimedGpuJobIds();
  if (claimed.length > 0) {
    throw refuseBefore(`a GPU Run (${claimed[0]}) is claimed or running, and a stop would lose what ComfyUI has accepted.`, unread);
  }
  // 4. ComfyUI answers under a policy the Cockpit stops, and its unit holds it.
  const live = await deps.readPolicy();
  assertLive();
  if (!comfyPolicyAnswered(live)) {
    throw refuseBefore("ComfyUI is not answering, so nothing can show that it is idle; recover it instead.", live);
  }
  if (live.id !== "studio" && live.id !== "d0") {
    throw refuseBefore(`ComfyUI runs under ${live.id}, and the Cockpit stops only a studio or d0 ComfyUI.`, live);
  }
  const owner = deps.readOwnership();
  if (owner.unitPolicy !== live.id) {
    throw refuseBefore(`ComfyUI runs under ${live.id}, but its unit holds ${owner.unitPolicy ?? "no policy"}, so it is not the unit's ComfyUI to stop.`, live);
  }
  // 5. Nothing queued or running in ComfyUI.
  try {
    await deps.assertQueueSafe();
  } catch (error) {
    throw refuseBefore(error instanceof Error ? error.message : String(error), live);
  }
  assertLive();
  // 6. Write ahead; a switch in flight is not waited for.
  const attempt = deps.begin({ from: live.id, to: "stopped", reason: "system-page-stop", jobId: null, liveId: live.id, liveAnswering: true, nowMs: deps.now() });
  if (!("switchId" in attempt)) {
    throw refuseBefore(`${comfyPolicySwitchInFlightWords(attempt.inFlight)} is in flight.`, live);
  }
  const { switchId, entry } = attempt;
  const unitSetBy = owner.setBy === "cockpit" ? `cockpit:${owner.switchId}` : "hand";
  trace("warn", `Stopping ComfyUI's unit (under ${live.id}, set by ${owner.setBy}) for ${req.purpose}`, { switchId, ran: true });
  let failure: string | null = null;
  let mayHaveStopped = false;
  let after = live;
  let unitState: string | null = probe.activeState;
  try {
    // 7. One exec: the unit's stop job, never a kill.
    const result = await deps.runRestart(live.id, switchId, {
      action: "stop",
      requireUp: true,
      /* A stop writes nothing to the unit; the owner it would write is the one it holds. */
      setBy: unitSetBy,
      expect: { policy: live.id, setBy: unitSetBy },
    });
    if (!result.ok) {
      mayHaveStopped = result.exitCode === null || !SCRIPT_REFUSED_BEFORE_RESTART.has(result.exitCode);
      failure = `restart-comfy-user.sh (stop) exited ${result.exitCode ?? "abnormally"}: ${result.output}`;
    } else {
      mayHaveStopped = true;
      // 8. Nothing answers, and the unit is down.
      const deadline = deps.now() + deps.verifyMs;
      after = await deps.readPolicy();
      unitState = (await deps.probeUnit()).activeState;
      while ((comfyPolicyAnswered(after) || !unitDown(unitState)) && deps.now() < deadline) {
        await deps.sleep(deps.pollMs);
        after = await deps.readPolicy();
        unitState = (await deps.probeUnit()).activeState;
      }
      if (comfyPolicyAnswered(after)) {
        failure = `ComfyUI still answers under ${after.id} ${Math.round(deps.verifyMs / 1000)} s after its unit was stopped.`;
      } else if (!unitDown(unitState)) {
        failure = `ComfyUI stopped answering, but its unit reads ${unitState ?? "unread"}, not inactive.`;
      }
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  if (failure === null) {
    // 9. Verified.
    const nowMs = deps.now();
    const closed = deps.close(switchId, { phase: "verified", detail: `${req.purpose}: the unit is ${unitState ?? "down"}`, nowMs });
    await deps.markResidencyCold();
    const seconds = closed?.seconds ?? Math.round((nowMs - Date.parse(entry.issuedAt)) / 100) / 10;
    trace("good", `ComfyUI stopped for ${req.purpose} in ${seconds} s`, { switchId, seconds, unitState });
    return { id: switchId, phase: "verified", from: live, unitState, seconds, issuedAt: entry.issuedAt, verifiedAt: new Date(nowMs).toISOString() };
  }
  if (mayHaveStopped) await deps.markResidencyCold();
  const record = deps.close(switchId, { phase: "failed", detail: `${req.purpose}: ${failure}`, rollback: "none", nowMs: deps.now() });
  const observed = await deps.readPolicy().catch(() => after);
  trace("error", `ComfyUI stop for ${req.purpose} failed (${failure})`, { switchId });
  throw new ComfyMemoryPolicySwitchRefusal(
    `ComfyUI could not be stopped for ${req.purpose}: ${failure} No switch, restart or stop is attempted for 15 minutes.`,
    observed,
    record,
  );
}

/**
 * THE SPARK IS IN CODING MODE (mode.sh's mode file, read by the one owner of
 * that read, lib/agent/compute-mode.ts): SGLang has the GPU and ComfyUI must
 * not run, so the System page's start and stop refuse before anything is
 * written. A plain read, no exec. Anywhere but the Spark it is false, and so
 * is a test that set neither ZB_STUDIO_STATE_DIR nor COCKPIT_COMPUTE_MODE: a
 * test never reads this machine's own mode file.
 */
export function readStudioCodingMode(profileId: string = currentRuntimePolicy().id): boolean {
  if (profileId !== "dgx-spark") return false;
  if (process.env.NODE_TEST_CONTEXT && !process.env.ZB_STUDIO_STATE_DIR && !process.env.COCKPIT_COMPUTE_MODE) return false;
  return studioModeRequired("dgx-spark", readComputeMode());
}
