import "server-only";

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs, openSync, closeSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE ONE MODULE THAT STARTS A TRAINER (issue #181, Phase 2).
 *
 * Every trainer process the Cockpit ever starts is a child of the trainer
 * supervisor (scripts/trainer/trainer_supervisor.py), and the supervisor is
 * started here and nowhere else: `scripts/scan-comfy-submitters.mjs`
 * (`scanTrainerSpawns`) fails any other file that spawns one, and the GPU
 * worker's training runner (lib/training/training-job-server.ts) is this
 * module's only caller, inside the heavy slot it holds.
 *
 * ITS OWN SCOPE. On the DGX Spark the supervisor is started through
 * `systemd-run --user --scope`, the planner's precedent (brain/*-server.sh,
 * docs/RIG_DGX_SPARK.md): Next runs in zb-studio-next.service, which stops
 * with KillMode=control-group, so a child left in Next's cgroup dies with
 * every deploy and every restart. In a scope of its own it outlives Next, and
 * the worker of the next Next re-attaches to it by pid (the pid, its start
 * time in clock ticks and its command line must all still match, so a
 * recycled pid is never mistaken for it). `--scope` execs the command, so the
 * pid spawned IS the supervisor's. Where no user manager answers, a Spark
 * refuses to start training at all; only `ZB_TRAINER_OWN_SCOPE=0`, the
 * brains' `BRAIN_OWN_SCOPE=0` twin for a plain shell with no user manager,
 * starts it without one, and the launch record says so.
 *
 * Detached, with its output in the run folder: nothing here holds a pipe to
 * it, so Next exiting never breaks the supervisor's stdout.
 */

export const SUPERVISOR_SCRIPT = path.join("scripts", "trainer", "trainer_supervisor.py");

export interface TrainerLaunch {
  readonly launchId: string;
  readonly runDir: string;
  readonly pid: number;
  readonly startTicks: number | null;
  /**
   * "systemd" (its own transient scope), "none" (ZB_TRAINER_OWN_SCOPE=0, no
   * user manager), or "unknown" for a launch re-adopted from its write-ahead
   * after the worker that spawned it died before recording it.
   */
  readonly scope: "systemd" | "none" | "unknown";
  readonly unit: string | null;
  readonly script: string;
  readonly scriptSha256: string;
  readonly launchedAt: string;
}

export class TrainerLaunchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrainerLaunchError";
  }
}

function supervisorScriptPath(): string {
  return path.join(process.cwd(), SUPERVISOR_SCRIPT);
}

/** Field 22 of /proc/<pid>/stat, the start time in clock ticks, or null when the process is gone. */
export function processStartTicks(pid: number, procRoot = "/proc"): number | null {
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  try {
    const stat = readFileSync(path.join(procRoot, String(pid), "stat"), "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(fields[19]);
    return Number.isSafeInteger(ticks) ? ticks : null;
  } catch {
    return null;
  }
}

function processCmdline(pid: number, procRoot = "/proc"): readonly string[] {
  try {
    return readFileSync(path.join(procRoot, String(pid), "cmdline")).toString("utf8").split("\0").filter(Boolean);
  } catch {
    return [];
  }
}

function processGroup(pid: number, procRoot = "/proc"): number | null {
  try {
    const stat = readFileSync(path.join(procRoot, String(pid), "stat"), "utf8");
    const group = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
    return Number.isSafeInteger(group) ? group : null;
  } catch {
    return null;
  }
}

/** Does a user manager answer `systemd-run --user --scope`? The brains ask the same question the same way. */
export function trainerScopeAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile("systemd-run", ["--user", "--scope", "--quiet", "--collect", "true"], { timeout: 15_000 }, (error) => resolve(!error));
  });
}

/**
 * Whether the supervisor gets a scope of its own: always, unless
 * `ZB_TRAINER_OWN_SCOPE=0` (a plain shell with no user manager, as the
 * brains' `BRAIN_OWN_SCOPE=0`), and a launch that wants one and cannot have
 * one is refused rather than started inside Next's cgroup.
 */
export function trainerOwnScopeRequired(): boolean {
  return process.env.ZB_TRAINER_OWN_SCOPE !== "0";
}

async function sha256Of(file: string): Promise<string> {
  return createHash("sha256").update(await fs.readFile(file)).digest("hex");
}

export interface LaunchTrainerSupervisorInput {
  readonly runDir: string;
  readonly launchId: string;
  readonly unitSuffix: string;
  /** Injected in tests: whether `systemd-run --user --scope` works here. */
  readonly scopeAvailable?: () => Promise<boolean>;
  /** How long to wait for the supervisor to write supervisor.pid. */
  readonly confirmMs?: number;
}

/**
 * Start the supervisor for the spec already written in `runDir`, in its own
 * scope, and return once it has written supervisor.pid for this launch.
 * Throws `TrainerLaunchError`, having started nothing that survives, when no
 * scope can be had or the supervisor does not confirm.
 */
export async function launchTrainerSupervisor(input: LaunchTrainerSupervisorInput): Promise<TrainerLaunch> {
  const script = supervisorScriptPath();
  const scriptSha256 = await sha256Of(script).catch(() => {
    throw new TrainerLaunchError(`The trainer supervisor is not at ${script}.`);
  });
  const wantScope = trainerOwnScopeRequired();
  const useScope = wantScope && await (input.scopeAvailable ?? trainerScopeAvailable)();
  if (!useScope && wantScope) {
    throw new TrainerLaunchError(
      "No user manager answered `systemd-run --user --scope`, so the trainer could not be given a scope of its own; "
      + "started inside Next's cgroup, a deploy or a Next restart would kill it. Nothing was started.",
    );
  }
  const unit = useScope ? `zb-trainer-${input.unitSuffix}`.replace(/[^A-Za-z0-9_.-]/g, "-") : null;
  const command = useScope
    ? ["systemd-run", "--user", "--scope", "--quiet", "--collect", `--unit=${unit}`, "--", "python3", script, "--run-dir", input.runDir]
    : ["python3", script, "--run-dir", input.runDir];
  const outPath = path.join(input.runDir, "supervisor.out");
  const out = openSync(outPath, "a");
  let pid: number | undefined;
  try {
    const child = spawn(command[0], command.slice(1), {
      cwd: input.runDir,
      detached: true,
      stdio: ["ignore", out, out],
      env: process.env,
    });
    pid = child.pid;
    child.on("error", () => undefined);
    child.unref();
  } finally {
    closeSync(out);
  }
  if (!pid) throw new TrainerLaunchError("The trainer supervisor could not be spawned.");
  const deadline = Date.now() + (input.confirmMs ?? 20_000);
  for (;;) {
    const written = await readJson(path.join(input.runDir, "supervisor.pid"));
    if (written && written.launchId === input.launchId && typeof written.pid === "number") {
      if (written.pid !== pid) {
        throw new TrainerLaunchError(`The supervisor reported pid ${written.pid}, not the ${pid} that was spawned.`);
      }
      return Object.freeze({
        launchId: input.launchId,
        runDir: input.runDir,
        pid,
        startTicks: typeof written.startTicks === "number" ? written.startTicks : processStartTicks(pid),
        scope: useScope ? "systemd" : "none",
        unit,
        script,
        scriptSha256,
        launchedAt: new Date().toISOString(),
      });
    }
    if (processStartTicks(pid) === null && !written) {
      const said = await fs.readFile(outPath, "utf8").catch(() => "");
      throw new TrainerLaunchError(`The trainer supervisor exited before it started: ${said.trim().split("\n").slice(-3).join(" ") || "no output"}`);
    }
    if (Date.now() > deadline) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        /* already gone */
      }
      throw new TrainerLaunchError("The trainer supervisor did not confirm its start within the deadline; it was sent SIGTERM.");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/**
 * Is the recorded supervisor still THIS launch's supervisor: the pid alive,
 * started at the recorded tick, and running trainer_supervisor.py on this run
 * folder? Anything else (gone, recycled, another program) is not it.
 */
export function supervisorAlive(launch: Pick<TrainerLaunch, "pid" | "startTicks" | "runDir">, procRoot = "/proc"): boolean {
  const ticks = processStartTicks(launch.pid, procRoot);
  if (ticks === null) return false;
  if (launch.startTicks !== null && ticks !== launch.startTicks) return false;
  const argv = processCmdline(launch.pid, procRoot);
  return argv.some((arg) => arg.endsWith("trainer_supervisor.py")) && argv.includes(launch.runDir);
}

export interface RecordedTrainer {
  readonly pid: number;
  readonly pgid: number;
  readonly startTicks: number | null;
}

/** Is the recorded trainer still that process (pid, start tick and process group)? */
export function trainerAlive(trainer: RecordedTrainer, procRoot = "/proc"): boolean {
  const ticks = processStartTicks(trainer.pid, procRoot);
  if (ticks === null) return false;
  if (trainer.startTicks !== null && ticks !== trainer.startTicks) return false;
  return processGroup(trainer.pid, procRoot) === trainer.pgid;
}

/**
 * THE ORPHAN REAPER. A supervisor that died without writing DONE can leave
 * its trainer behind only if the kernel's parent-death signal missed it; that
 * trainer holds the GPU pool with no watchdog over it. Kill its whole
 * recorded process group, by the recorded group only, and only while the
 * recorded trainer is still that process. Never by pattern.
 */
export function reapOrphanTrainer(trainer: RecordedTrainer | null, procRoot = "/proc"): "reaped" | "gone" {
  if (!trainer || !trainerAlive(trainer, procRoot)) return "gone";
  try {
    process.kill(-trainer.pgid, "SIGKILL");
  } catch {
    return "gone";
  }
  return "reaped";
}
