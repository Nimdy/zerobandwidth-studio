import "server-only";

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, promises as fs, readFileSync } from "node:fs";
import path from "node:path";

import { processIdentityAlive, processIdentityOf, type ProcessIdentity } from "@/lib/projects/planner-restore-obligation";

/**
 * THE ONE MODULE THAT STARTS A RIEMANN PROVIDER (modelled on lib/training/trainer-process-server.ts).
 *
 * The executable is fixed: this Node binary (`process.execPath`) running one of six fixed scripts, chosen from a closed
 * set by the frozen operation (`scripts/riemann/providers/zre-provider.mjs` for pack/verify/restore,
 * `scripts/riemann/providers/bench-provider.mjs` for a dataset-arms benchmark, and `arith-provider.mjs`,
 * `spectral-provider.mjs` or `zeta-provider.mjs` for a frozen-protocol experiment or a zeta-zero computation,
 * `lean-provider.mjs` for a Lean export check, whose kernel checkers are ITS children inside the same scope), with a
 * fixed argv array (no shell, no caller-supplied string). The child reads its job descriptor from a fixed name inside its attempt directory and writes only there.
 *
 * ITS OWN SCOPE. On the Spark the child is started with `systemd-run --user --scope --collect --unit=zb-riemann-<id>`,
 * detached, so it outlives a Next restart and a successor reattaches by pid + /proc start tick + boot id (never by
 * pattern). Resource enforcement comes from the scope's properties: MemoryMax/MemorySwapMax (RSS budget of the whole
 * owned tree), CPUQuota (threads x 100%), TasksMax and RuntimeMaxSec (wall time). The cgroup's own memory.max is read
 * back after launch and recorded, so enforcement is an observation, not a claim.
 *
 * TEST-ONLY FALLBACK. Where no user manager answers (a CI shell), a test may set
 * `ZB_RIEMANN_PROCESS_FALLBACK=test-rlimit` under `node --test`; the child then runs detached in its own process
 * group under `ulimit -t` (CPU seconds) and `ulimit -f` (file size), with V8's heap cap and the executor's wall-time
 * watchdog. It is labelled `scope: "test-rlimit-fallback"` and is refused anywhere but a node:test process: the
 * application path on the Spark never uses it.
 */

export const PROVIDER_SCRIPT = path.join("scripts", "riemann", "providers", "zre-provider.mjs");
export const BENCH_PROVIDER_SCRIPT = path.join("scripts", "riemann", "providers", "bench-provider.mjs");
/** The P08/P09 research providers: H-ARITH-1 and H-PRIM-1, H-SPEC-1, and the zeta-zero computation. */
export const ARITH_PROVIDER_SCRIPT = path.join("scripts", "riemann", "providers", "arith-provider.mjs");
export const SPECTRAL_PROVIDER_SCRIPT = path.join("scripts", "riemann", "providers", "spectral-provider.mjs");
export const ZETA_PROVIDER_SCRIPT = path.join("scripts", "riemann", "providers", "zeta-provider.mjs");
/** The P00-T04 Lean export-check provider: runs the pinned Lean v4.35.0 kernel checkers as its own children. */
export const LEAN_PROVIDER_SCRIPT = path.join("scripts", "riemann", "providers", "lean-provider.mjs");
/** The closed set of provider programs. */
export type RiemannProviderKind = "zre" | "bench" | "arith" | "spectral" | "zeta" | "lean";
const PROVIDER_SCRIPTS: Readonly<Record<RiemannProviderKind, string>> = {
  zre: PROVIDER_SCRIPT, bench: BENCH_PROVIDER_SCRIPT, arith: ARITH_PROVIDER_SCRIPT, spectral: SPECTRAL_PROVIDER_SCRIPT, zeta: ZETA_PROVIDER_SCRIPT, lean: LEAN_PROVIDER_SCRIPT,
};
export const DESCRIPTOR_NAME = "job.json";
/** The benchmark provider's descriptor, and the launch record (attempt + launch token) the executor writes beside it. */
export const BENCH_DESCRIPTOR_NAME = "bench.json";
export const LAUNCH_RECORD_NAME = "launch.json";
export const CHILD_RECORD_NAME = "child.json";
export const PROGRESS_NAME = "progress.json";
export const RESULT_NAME = "result.json";
export const LOG_NAME = "provider.log";

export interface RiemannChildBudget {
  readonly rssBytes: number;
  readonly threads: number;
  readonly timeoutSeconds: number;
  readonly maxOutputBytes: number;
}

export interface RiemannChildIdentity extends ProcessIdentity {
  readonly pgid: number;
  readonly scope: "systemd" | "test-rlimit-fallback";
  readonly unit: string | null;
  readonly script: string;
  readonly scriptSha256: string;
  readonly attemptDir: string;
  readonly launchToken: string;
  readonly launchedAt: string;
  /** memory.max read back from the child's cgroup, or null when unreadable (fallback, or no cgroup v2). */
  readonly observedMemoryMax: string | null;
}

export class RiemannLaunchError extends Error {
  constructor(message: string) { super(message); this.name = "RiemannLaunchError"; }
}

export function providerScriptPath(kind: RiemannProviderKind = "zre"): string {
  return path.join(process.cwd(), PROVIDER_SCRIPTS[kind]);
}

export async function providerScriptSha256(kind: RiemannProviderKind = "zre"): Promise<string> {
  return createHash("sha256").update(await fs.readFile(providerScriptPath(kind))).digest("hex");
}

export function riemannScopeAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      execFile("systemd-run", ["--user", "--scope", "--quiet", "--collect", "true"], { timeout: 15_000 }, (error) => resolve(!error));
    } catch {
      resolve(false);
    }
  });
}

/** The test-only fallback is permitted only inside a node:test process that asked for it. */
export function testFallbackPermitted(): boolean {
  return process.env.ZB_RIEMANN_PROCESS_FALLBACK === "test-rlimit" && Boolean(process.env.NODE_TEST_CONTEXT);
}

function nodeArgs(budget: RiemannChildBudget, script: string, attemptDir: string): string[] {
  const heapMiB = Math.max(64, Math.floor(budget.rssBytes / (1024 * 1024) / 2));
  return [
    "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    `--max-old-space-size=${heapMiB}`, script, "--attempt-dir", attemptDir,
  ];
}

function readCgroupMemoryMax(pid: number): string | null {
  try {
    const line = readFileSync(`/proc/${pid}/cgroup`, "utf8").split("\n").find((l) => l.startsWith("0::"));
    if (!line) return null;
    return readFileSync(path.join("/sys/fs/cgroup", line.slice(3), "memory.max"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

function processGroupOf(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const group = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
    return Number.isSafeInteger(group) ? group : null;
  } catch {
    return null;
  }
}

/** A zombie or dead task keeps its /proc entry briefly; it is not a running child. */
function notZombie(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const state = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0];
    return state !== "Z" && state !== "X";
  } catch {
    return false;
  }
}

function cmdlineOf(pid: number): string[] {
  try { return readFileSync(`/proc/${pid}/cmdline`).toString("utf8").split("\0").filter(Boolean); } catch { return []; }
}

export interface LaunchProviderInput {
  readonly attemptId: string;
  readonly attemptDir: string;
  readonly launchToken: string;
  readonly budget: RiemannChildBudget;
  /** Which fixed provider program; default the ZRE provider. */
  readonly provider?: RiemannProviderKind;
  /** Injected in tests. */
  readonly scopeAvailable?: () => Promise<boolean>;
  readonly confirmMs?: number;
}

/**
 * Start the provider for the descriptor already written in `attemptDir`, and return once the child has written its
 * own record naming this launch token and its pid. Throws RiemannLaunchError when no scope can be had or the child
 * does not confirm (any child that did start is killed by process group before the throw).
 */
export async function launchRiemannProvider(input: LaunchProviderInput): Promise<RiemannChildIdentity> {
  const kind: RiemannProviderKind = input.provider ?? "zre";
  if (!(kind in PROVIDER_SCRIPTS)) throw new RiemannLaunchError("Unknown Riemann provider program.");
  const script = providerScriptPath(kind);
  const scriptSha256 = await providerScriptSha256(kind).catch(() => { throw new RiemannLaunchError("The Riemann provider program is not installed."); });
  const useScope = await (input.scopeAvailable ?? riemannScopeAvailable)();
  if (!useScope && !testFallbackPermitted()) {
    throw new RiemannLaunchError(
      "No user manager answered `systemd-run --user --scope`, so the provider could not be given a scope of its own with enforced memory, CPU and wall-time limits. Nothing was started.",
    );
  }
  const budget = input.budget;
  const unit = useScope ? `zb-riemann-${input.attemptId}` : null;
  const args = nodeArgs(budget, script, input.attemptDir);
  const command = useScope
    ? [
      "systemd-run", "--user", "--scope", "--quiet", "--collect", `--unit=${unit}`,
      "-p", `MemoryMax=${budget.rssBytes}`, "-p", "MemorySwapMax=0",
      "-p", `CPUQuota=${budget.threads * 100}%`, "-p", "TasksMax=64",
      "-p", `RuntimeMaxSec=${budget.timeoutSeconds}`,
      "--", process.execPath, ...args,
    ]
    : [
      "/bin/sh", "-c", 'ulimit -t "$1" && ulimit -f "$2" && shift 2 && exec "$@"', "zre-provider-test-fallback",
      String(budget.timeoutSeconds), String(Math.ceil(budget.maxOutputBytes / 512) + 64),
      process.execPath, ...args,
    ];
  const out = openSync(path.join(input.attemptDir, LOG_NAME), "a", 0o600);
  let pid: number | undefined;
  try {
    const child = spawn(command[0], command.slice(1), {
      cwd: input.attemptDir,
      detached: true,
      stdio: ["ignore", out, out],
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        LANG: "C.UTF-8",
        UV_THREADPOOL_SIZE: String(budget.threads),
        ...(process.env.XDG_RUNTIME_DIR ? { XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR } : {}),
        ...(process.env.DBUS_SESSION_BUS_ADDRESS ? { DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS } : {}),
      } as unknown as NodeJS.ProcessEnv,
    });
    pid = child.pid;
    child.on("error", () => undefined);
    child.unref();
  } finally {
    closeSync(out);
  }
  if (!pid) throw new RiemannLaunchError("The Riemann provider could not be spawned.");
  const deadline = Date.now() + (input.confirmMs ?? 20_000);
  for (;;) {
    const written = await readJsonFile(path.join(input.attemptDir, CHILD_RECORD_NAME));
    if (written && written.launchToken === input.launchToken && typeof written.pid === "number") {
      if (written.pid !== pid) {
        killGroup(pid);
        throw new RiemannLaunchError(`The provider reported pid ${written.pid}, not the ${pid} that was spawned.`);
      }
      const identity = processIdentityOf(pid);
      return Object.freeze({
        ...identity,
        pgid: processGroupOf(pid) ?? pid,
        scope: useScope ? "systemd" as const : "test-rlimit-fallback" as const,
        unit, script, scriptSha256,
        attemptDir: input.attemptDir,
        launchToken: input.launchToken,
        launchedAt: new Date().toISOString(),
        observedMemoryMax: readCgroupMemoryMax(pid),
      });
    }
    if ((!processIdentityAlive(processIdentityOf(pid)) || !notZombie(pid)) && !written) {
      throw new RiemannLaunchError("The Riemann provider exited before it confirmed its start.");
    }
    if (Date.now() > deadline) {
      killGroup(pid);
      throw new RiemannLaunchError("The Riemann provider did not confirm its start within the deadline; its process group was killed.");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function readJsonFile(file: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/**
 * Is the recorded child still THIS launch's child: same boot, pid and start tick, and running the provider script on
 * this attempt directory? A recycled pid is never mistaken for it.
 */
export function riemannChildAlive(identity: Pick<RiemannChildIdentity, "pid" | "startTicks" | "bootId" | "attemptDir">): boolean {
  if (!processIdentityAlive(identity) || !notZombie(identity.pid)) return false;
  const argv = cmdlineOf(identity.pid);
  return argv.some((arg) => Object.values(PROVIDER_SCRIPTS).some((script) => arg.endsWith(path.join("providers", path.basename(script)))))
    && argv.includes(identity.attemptDir);
}

function killGroup(pgid: number, signal: NodeJS.Signals = "SIGKILL"): boolean {
  try { process.kill(-pgid, signal); return true; } catch { return false; }
}

/**
 * Terminate the recorded child's whole process group (SIGTERM, then SIGKILL after `graceMs`) and CONFIRM it is gone.
 * Returns "terminated" or "gone" only when the identity no longer names a live process; "unresolved" when it still
 * does after the deadline. Never signals anything but the recorded group, and only while the recorded child is alive.
 */
export async function terminateRiemannChild(
  identity: Pick<RiemannChildIdentity, "pid" | "pgid" | "startTicks" | "bootId" | "attemptDir">,
  options: { graceMs?: number; confirmMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<"terminated" | "gone" | "unresolved"> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (!riemannChildAlive(identity)) return "gone";
  killGroup(identity.pgid, "SIGTERM");
  const graceDeadline = Date.now() + (options.graceMs ?? 2_000);
  while (Date.now() < graceDeadline) {
    if (!riemannChildAlive(identity)) return "terminated";
    await sleep(50);
  }
  if (riemannChildAlive(identity)) killGroup(identity.pgid, "SIGKILL");
  const deadline = Date.now() + (options.confirmMs ?? 10_000);
  const stillThere = () => processIdentityAlive(identity) && notZombie(identity.pid);
  while (Date.now() < deadline) {
    if (!stillThere()) return "terminated";
    await sleep(50);
  }
  return stillThere() ? "unresolved" : "terminated";
}
