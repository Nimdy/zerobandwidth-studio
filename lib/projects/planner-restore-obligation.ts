import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/*
 * THE PLANNER'S RESTORE IS OWED TO THE SERVICE, NOT TO A PROCESS (owner, 2026-12-01). Until then the mark that a render had
 * released the 35B lived in one Next process's memory (`plannerRestore.releasedForRenderAt`). A private test instance
 * released the shared planner for its renders and was stopped before its idle point, and the live Director was left
 * without its planner: no other process knew a restore was owed, and an application restart or a slot activation
 * forgets it the same way.
 *
 * So the obligation is a small record beside the planner service's own state (the directory that holds
 * `planner-server.pid`, `~/cockpit-brain` on the Spark), which every Studio process managing that service reads: the
 * live application, its next slot after a deploy, and any private instance on the same machine. It names the process
 * that released the planner. That process restores it at its idle point, as before; any other process restores it only
 * once that owner is gone (or never restores, because the Director's interpreter is off there). One restore at a time:
 * a lock file created exclusively, released when the restore ends, and taken over only from a process that is gone.
 *
 * Nothing here decides memory, admission or when to start: that stays in `restorePlannerAfterRenders` and the guarded
 * start it calls.
 */

export interface ProcessIdentity {
  readonly pid: number;
  /** The process's start time in clock ticks since boot (/proc/<pid>/stat field 22): a reused pid has another. */
  readonly startTicks: string | null;
  readonly bootId: string | null;
}

export interface PlannerRestoreObligation {
  readonly version: 1;
  readonly service: "planner";
  readonly releasedAt: string;
  /** What the planner was released for (a still, clip or training run). */
  readonly workload: string;
  readonly owner: ProcessIdentity & {
    /** Whether the releasing process restores it itself (the Director's interpreter is on there). */
    readonly restores: boolean;
    /** Where the releasing process keeps its data, for a person reading the record. */
    readonly instance: string;
  };
}

const RECORD = "planner-restore.json";
const LOCK = "planner-restore.lock";
/** A lock older than this is taken over even from a live process: no guarded start takes half an hour. */
export const PLANNER_RESTORE_LOCK_STALE_MS = 30 * 60_000;

/** The planner service's own state directory: where `brain/planner-server.sh` keeps its pid file. */
export function plannerServiceStateDir(): string {
  return process.env.ZB_PLANNER_STATE_DIR || process.env.BRAIN_DIR || path.join(os.homedir(), "cockpit-brain");
}

function readStat(pid: number): string | null {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    /* Field 2 (the command) is in parentheses and may hold spaces: count from after its closing one. */
    const fields = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
    return fields[19] ?? null;
  } catch { return null; }
}
function bootId(): string | null {
  try { return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || null; } catch { return null; }
}

export function currentProcessIdentity(): ProcessIdentity {
  return processIdentityOf(process.pid);
}

/** A running process's identity as a record would name it (null start time when it is not running). */
export function processIdentityOf(pid: number): ProcessIdentity {
  return { pid, startTicks: readStat(pid), bootId: bootId() };
}

export function sameProcess(a: ProcessIdentity, b: ProcessIdentity): boolean {
  return a.pid === b.pid && a.startTicks === b.startTicks && a.bootId === b.bootId;
}

/** Whether the process a record names is still running: same boot, same pid, same start time. */
export function processIdentityAlive(identity: ProcessIdentity): boolean {
  if (!Number.isSafeInteger(identity.pid) || identity.pid <= 0) return false;
  if (identity.bootId !== null && identity.bootId !== bootId()) return false;
  const ticks = readStat(identity.pid);
  return ticks !== null && (identity.startTicks === null || ticks === identity.startTicks);
}

function parseIdentity(value: unknown): ProcessIdentity | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (!Number.isSafeInteger(v.pid)) return null;
  const text = (x: unknown) => (typeof x === "string" && x ? x : null);
  return { pid: v.pid as number, startTicks: text(v.startTicks), bootId: text(v.bootId) };
}

function parseObligation(raw: string): PlannerRestoreObligation | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const owner = parseIdentity(v.owner);
    if (v.version !== 1 || v.service !== "planner" || typeof v.releasedAt !== "string" || typeof v.workload !== "string" || !owner) return null;
    const o = v.owner as Record<string, unknown>;
    return { version: 1, service: "planner", releasedAt: v.releasedAt, workload: v.workload,
      owner: { ...owner, restores: o.restores === true, instance: typeof o.instance === "string" ? o.instance : "" } };
  } catch { return null; }
}

/** The obligation on record, or null. An unreadable or malformed record reads as none: it never blocks a start. */
export function readPlannerRestoreObligation(dir = plannerServiceStateDir()): PlannerRestoreObligation | null {
  try { return parseObligation(fs.readFileSync(path.join(dir, RECORD), "utf8")); } catch { return null; }
}

/** Record the obligation, replacing any earlier one (atomic: a reader sees the old record or the new one). */
export function writePlannerRestoreObligation(obligation: PlannerRestoreObligation, dir = plannerServiceStateDir()): void {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${RECORD}.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmp, `${JSON.stringify(obligation)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, RECORD));
}

/**
 * Clear the obligation. With `expected`, only while the record is still that one: a release written by another process
 * after this one read the record is a new obligation, and a restore that ended meanwhile never erases it.
 */
export function clearPlannerRestoreObligation(expected: PlannerRestoreObligation | null = null, dir = plannerServiceStateDir()): void {
  try {
    if (expected) {
      const now = readPlannerRestoreObligation(dir);
      if (!now || now.releasedAt !== expected.releasedAt || !sameProcess(now.owner, expected.owner)) return;
    }
    fs.unlinkSync(path.join(dir, RECORD));
  } catch { /* already gone */ }
}

/**
 * Who may act on an obligation now: its owner itself, or anyone once the owner is gone or will not restore it.
 * `alive` is injectable for tests.
 */
export function mayRestore(obligation: PlannerRestoreObligation, me: ProcessIdentity, alive: (identity: ProcessIdentity) => boolean = processIdentityAlive): boolean {
  return sameProcess(obligation.owner, me) || !obligation.owner.restores || !alive(obligation.owner);
}

interface LockRecord { readonly holder: ProcessIdentity; readonly at: number }

/**
 * Take the one restore lock (created exclusively). Returns its release, or null while another live process holds it.
 * A lock whose holder is gone, or older than `PLANNER_RESTORE_LOCK_STALE_MS`, is taken over once.
 */
export function claimPlannerRestoreLock(me: ProcessIdentity, nowMs: number, alive: (identity: ProcessIdentity) => boolean = processIdentityAlive,
  dir = plannerServiceStateDir()): (() => void) | null {
  const file = path.join(dir, LOCK);
  const body = JSON.stringify({ holder: me, at: nowMs } satisfies LockRecord);
  fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(file, body, { flag: "wx", mode: 0o600 });
      return () => { try { if (fs.readFileSync(file, "utf8") === body) fs.unlinkSync(file); } catch { /* gone */ } };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return null;
    }
    const held = readLock(file);
    if (held && alive(held.holder) && nowMs - held.at < PLANNER_RESTORE_LOCK_STALE_MS) return null;
    /* The holder is gone (or the lock is malformed or stale): take it over, once. */
    try { fs.unlinkSync(file); } catch { /* another process took it over first */ }
  }
  return null;
}

/** The restore lock's holder while a live process holds it, else null (for the Director's "being restored" state). */
export function plannerRestoreLockHolder(alive: (identity: ProcessIdentity) => boolean = processIdentityAlive, dir = plannerServiceStateDir()): ProcessIdentity | null {
  const held = readLock(path.join(dir, LOCK));
  return held && alive(held.holder) ? held.holder : null;
}

function readLock(file: string): LockRecord | null {
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    const holder = parseIdentity(v.holder);
    return holder && typeof v.at === "number" ? { holder, at: v.at } : null;
  } catch { return null; }
}

/**
 * The Spark's CODING mode (`scripts/spark/mode.sh`): the GPU belongs to the coding model, and nothing of the Studio's is
 * started automatically. Read from the mode file the script writes; absent or unreadable is not coding.
 */
export function sparkCodingMode(): boolean {
  const dir = process.env.ZB_STUDIO_STATE_DIR || path.join(os.homedir(), ".config", "zb-studio");
  try { return fs.readFileSync(path.join(dir, "mode"), "utf8").split("\n")[0]?.trim() === "coding"; } catch { return false; }
}
