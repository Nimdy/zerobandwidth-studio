import "server-only";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { redactPrivateHostPathText } from "@/lib/server/public-diagnostic-redaction";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { forensicServiceHealthy } from "@/lib/forensics/service-client";
import { listActiveGpuJobs } from "@/lib/projects/gpu-job-store";
import { forgetBrainProps } from "@/lib/brain/client";
import { DIRECTOR_MODEL_ROUTING, DIRECTOR_MODEL_ROUTING_LANES, type DirectorModelRoutingLane, type DirectorModelRoutingMode } from "@/lib/director/model-routing-mode";

/**
 * The platform's SERVICE REGISTRY — one place that knows every long-running
 * piece, how to health-check it, whether it's installed, and which script
 * controls it. The System page drives everything through this (no more
 * command-line juggling); the scripts stay the single source of truth for
 * HOW services start (same ones the CLI uses).
 */

const ROOT = process.cwd();

/** What the planner's row says about the Director's conversation: read from the routing's own switch (wave 2 U6). */
export function plannerChatWords(mode: DirectorModelRoutingMode = DIRECTOR_MODEL_ROUTING,
  lanes: readonly DirectorModelRoutingLane[] = DIRECTOR_MODEL_ROUTING_LANES): string {
  if (mode !== "on" || lanes.length === 0) return "Chat stays on the 4B.";
  const named = lanes.map(lane => ({ general: "its answers", "first-conversation": "its first replies", story: "its story drafts", editor: "its edit proposals" })[lane]);
  return `The Director uses it for ${named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]} only when it is already loaded and idle, never starts it, and gives it up at once to a planning pass or a render; otherwise chat stays on the 4B.`;
}

export interface ServiceDef {
  id: string;
  name: string;
  description: string;
  script: string; // repo-relative control script (--start|--stop|--restart)
  port: number | null;
  healthUrl: string;
  healthCheck?: () => Promise<boolean>;
  installedCheck: () => boolean;
  /** Report installed while its health answers, whatever `installedCheck` finds (a model file of another name). */
  installedWhenRunning?: boolean;
  setupHint: string;
  /** The DGX Spark's own installer for this service, where it differs from `setupHint` (`serviceSetupHint`). */
  sparkSetupHint?: string;
}

/**
 * The command a missing service's card and the System page's attention line tell the artist to run
 * (installation lifecycle review, 2026-12-12). The Spark installs ComfyUI with its own staged installer; the
 * 5090's `./ComfyUI/setup.sh` refuses there, so a factory-reset Spark was told to run the one command that cannot work.
 */
export function serviceSetupHint(def: Pick<ServiceDef, "setupHint" | "sparkSetupHint">, profileId: string = currentRuntimePolicy().id): string {
  return profileId === "dgx-spark" && def.sparkSetupHint ? def.sparkSetupHint : def.setupHint;
}

export const SERVICES: ServiceDef[] = [
  {
    id: "forensics",
    name: "Forensic analyzers",
    description: "Private local analyzer service; bounded CPU jobs use the shared resource worker.",
    script: "forensics-server/forensics-server.sh",
    port: null,
    healthUrl: "",
    healthCheck: forensicServiceHealthy,
    installedCheck: () => {
      const runtime = process.env.FORENSICS_RUNTIME_DIR || path.join(os.homedir(), ".local", "share", "zerobandwidth", "forensics-runtime-v1");
      return existsSync(path.join(runtime, "venv", "bin", "python")) && existsSync(path.join(runtime, "tool-capsule.json"));
    },
    setupHint: "./forensics-server/forensics-server.sh setup",
  },
  {
    id: "comfyui",
    name: "ComfyUI",
    description: "The render engine: keyframes, animation, effects (:8188)",
    script: "ComfyUI/comfyui-server.sh",
    port: 8188,
    healthUrl: "http://127.0.0.1:8188/system_stats",
    installedCheck: () =>
      existsSync(path.join(process.env.COMFY_DIR || path.join(os.homedir(), "ComfyUI"), "main.py")),
    setupHint: "./ComfyUI/setup.sh",
    sparkSetupHint: "bash scripts/spark/setup-studio.sh --comfy (then --services; see the installation guide)",
  },
  {
    id: "brain",
    name: "Brain (Qwen3-4B)",
    description: "Local LLM: suggestions, Director Q&A, storyboards (:8090)",
    script: "brain/brain-server.sh",
    port: 8090,
    healthUrl: "http://127.0.0.1:8090/health",
    installedCheck: () =>
      existsSync(path.join(os.homedir(), "cockpit-brain", "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf")),
    setupHint: "./brain/setup.sh",
  },
  {
    id: "vlm",
    name: "VLM critic (Qwen-VL)",
    description: "Vision QA: keyframe review and the Lab's picture and clip questions (:8091). 5090: keep DOWN during LTX. Spark: CPU GGUF can stay up, started with no prompt cache and ten threads on the fast cores; do not GPU-offload into Comfy.",
    script: "brain/vlm-server.sh",
    port: 8091,
    healthUrl: "http://127.0.0.1:8091/health",
    installedCheck: () =>
      existsSync(path.join(os.homedir(), "cockpit-brain", "models", "Qwen3-VL-8B-Instruct-Q4_K_M.gguf")),
    setupHint: "./brain/setup-vlm.sh",
  },
  /*
   * THE PLANNER IS PART OF THE PRODUCT (2026-09-24, design §3.6.7; owner
   * decisions D6, D12). Qwen3.6-35B-A3B writes the Director's planning passes
   * on the Spark (about 21 GB of the unified pool). Since 2026-09-25 the
   * script runs the CUDA build when it is installed and the CPU build only
   * with PLANNER_GPU=0 or no CUDA build; on unified memory the footprint is
   * the same either way. Residency is by phase: up through the board gate,
   * released for stills and clips, which need no brain.
   *
   * ENFORCED BY THE GUARDIAN SINCE 2026-09-25, no longer the owner's step
   * (`lib/projects/planner-residency.ts`). It was left running under a clip
   * that day and ComfyUI was OOM-killed. Now a still or a clip stops it
   * through `controlService` before its model loads, after waiting for a pass
   * in flight, and a planning pass starts it only when nothing is on the GPU
   * ledger. EVERY START OBEYS THAT LEDGER RULE: the next load stops a planner
   * only BEFORE it loads, so a planner started under a clip that is already
   * rendering maps 21 GB on top of its peak and can OOM-kill it. So the
   * System page's Start and Restart are refused while anything is on the GPU
   * ledger, and so is `planner-server.sh --start` run by hand (it asks
   * GET /api/system). While it is down and cannot be started, a planner call
   * fails as "not running" and nothing falls back to the 4B on its own. The
   * file name follows PLANNER_MODEL_FILE, as the script does.
   */
  {
    id: "planner",
    name: "Planner brain (Qwen3.6-35B-A3B)",
    description: `Director planning passes: song notes, pitches, design, shot plans (:8092). DGX Spark only, GPU build when installed (PLANNER_GPU=0 for the CPU build), ~21 GB of the unified pool. The guardian stops it before a still or a clip loads, and it starts only while nothing is rendering or queued. ${plannerChatWords()}`,
    script: "brain/planner-server.sh",
    port: 8092,
    healthUrl: "http://127.0.0.1:8092/health",
    installedCheck: () =>
      existsSync(path.join(os.homedir(), "cockpit-brain", "models", process.env.PLANNER_MODEL_FILE || "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf")),
    /* The GGUF's file name on the Spark is not yet confirmed; a planner answering /health is installed whatever it is called. */
    installedWhenRunning: true,
    setupHint: "DGX Spark only: bash brain/setup-planner.sh (or PLANNER_MODEL_FILE=<another GGUF in ~/cockpit-brain/models>); the planner then starts itself for a planning pass",
  },
  {
    id: "voice",
    name: "Voice Designer (Kokoro)",
    description: "Voice creation TTS: 54 blendable base voices, CPU-only (:8095)",
    script: "voice-server/voice-server.sh",
    port: 8095,
    healthUrl: "http://127.0.0.1:8095/health",
    installedCheck: () =>
      existsSync(path.join(os.homedir(), ".cockpit-voice", "models", "kokoro-v1.0.onnx")),
    setupHint: "./voice-server/setup.sh",
  },
];

export interface ServiceStatus {
  id: string;
  name: string;
  description: string;
  port: number | null;
  installed: boolean;
  running: boolean;
  setupHint: string;
}

/** The health check's HTTP status, or null when nothing answered. */
async function healthStatus(url: string): Promise<number | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(t);
    return r.status;
  } catch {
    return null;
  }
}

async function healthy(url: string): Promise<boolean> {
  const status = await healthStatus(url);
  return status !== null && status >= 200 && status < 300;
}

/** Does this registered service answer its health check right now? False for an unknown id. */
export function serviceHealthy(id: string): Promise<boolean> {
  const def = SERVICES.find((s) => s.id === id);
  return def ? (def.healthCheck ? def.healthCheck() : healthy(def.healthUrl)) : Promise.resolve(false);
}

/**
 * Is this service up OR STILL LOADING? A llama-server answers /health with
 * 503 ("Loading model") while its model maps, which `serviceHealthy` reads as
 * down. A caller deciding whether the service holds memory must count it: the
 * planner is taking its 21 GB exactly then. False for an unknown id.
 */
export async function serviceHealthyOrLoading(id: string): Promise<boolean> {
  const def = SERVICES.find((s) => s.id === id);
  if (!def) return false;
  if (def.healthCheck) return def.healthCheck();
  const status = await healthStatus(def.healthUrl);
  return status !== null && ((status >= 200 && status < 300) || status === 503);
}

export async function serviceStatuses(): Promise<ServiceStatus[]> {
  return Promise.all(
    SERVICES.map(async (s) => {
      const running = await (s.healthCheck ? s.healthCheck() : healthy(s.healthUrl));
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        port: s.port,
        installed: s.installedCheck() || (s.installedWhenRunning === true && running),
        running,
        setupHint: serviceSetupHint(s),
      };
    }),
  );
}

/**
 * Run a service control script (fixed map + argv array — no shell strings).
 * `env` adds variables for the script only, over the Cockpit's own
 * environment: the planner's start takes the guardian's "already checked".
 */
export function controlService(
  id: string,
  action: "start" | "stop" | "restart",
  options: { readonly env?: Readonly<Record<string, string>> } = {},
): Promise<{ ok: boolean; output: string }> {
  const def = SERVICES.find((s) => s.id === id);
  if (!def) return Promise.resolve({ ok: false, output: "unknown service" });
  if (id === "forensics" && action !== "start" && listActiveGpuJobs().some(job => job.kind === "forensic-analysis")) {
    return Promise.resolve({ ok: false, output: "Cancel and settle active forensic attempts before stopping or restarting their service." });
  }
  const run = () => new Promise<{ ok: boolean; output: string }>((resolve) => {
    execFile(
      "bash",
      [path.join(ROOT, def.script), `--${action}`],
      { cwd: ROOT, timeout: 240_000, ...(options.env ? { env: { ...process.env, ...options.env } } : {}) },
      (err, stdout, stderr) => {
        const output = `${stdout ?? ""}${stderr ?? ""}`.trim().split("\n").slice(-6).join("\n");
        resolve({
          ok: !err,
          output: redactPrivateHostPathText(
            output || (err ? String(err.message) : "done"),
          ),
        });
      },
    );
  });
  /*
   * A start, stop or restart of the 4B can change its slot count (`-np`), and on the Spark the brain client caps the
   * 4B at the count its cached /props gave (2026-11-23). So once the script has run, whatever it reported, the client
   * is told to read them again; off the Spark `forgetBrainProps` forgets nothing, as before.
   */
  if (id === "brain") return run().then((result) => { forgetBrainProps(); return result; });
  if (id !== "forensics" || action === "start") return run();
  return (async () => {
    // Close the precheck-to-script race with the existing shared owner. A job
    // admitted after this reservation may queue, but cannot launch its parser.
    const { reserveHeavyGpuForMaintenance, startHeavyGpuLeaseHeartbeat } = await import("@/lib/projects/gpu-busy");
    const reserved = reserveHeavyGpuForMaintenance(`forensic-service:${randomUUID()}`, `Forensic service ${action}`);
    if (!reserved.admitted) return { ok: false, output: reserved.reason };
    const heartbeat = startHeavyGpuLeaseHeartbeat(reserved.lease);
    try { return await run(); }
    finally { heartbeat.stop(); reserved.lease.release(); }
  })();
}

/* ------------------------------------------ the Spark's ComfyUI unit */

/*
 * THE GUARDIAN'S TWO WAYS TO TOUCH THE SPARK'S COMFYUI UNIT (2026-09-26).
 *
 * A BF16 LTX Run needs ComfyUI under the d0 memory policy, and the policy is
 * the whole process's, so the guardian restarts ComfyUI into it and back
 * (`lib/lab/comfy-runtime-policy-server.ts`). These are the only two execs
 * that does: a read-only probe of the unit, and the one restart script.
 *
 * DGX Spark only: on any other profile both return `{ ok: false }` without
 * running anything. The `comfyui` service entry above is NOT wired to these:
 * its script (a pidfile and `pkill -f <dir>/main.py`) finds nothing of the
 * Spark's unit to act on. Since 2026-11-23 none of the System page's ComfyUI
 * switches on the Spark reaches that script: POST /api/system/service hands
 * Restart, Start and Stop to the guardian (`restartComfyFromSystemPage`,
 * `startComfyFromSystemPage`, `stopComfyFromSystemPage`,
 * lib/projects/model-residency.ts), which end here, in the one restart script
 * (its `ZB_COMFY_ACTION=stop` for a Stop), inside the heavy slot. The entry's
 * script still serves every other profile, unchanged.
 */

/** The Spark's ComfyUI user unit; the journal import (lib/system/host-log-import-server.ts) keeps its start and stop lines. */
export const COMFY_UNIT = "zb-comfy.service";

export interface ComfyUnitProbe {
  readonly ok: boolean;
  readonly loadState: string | null;
  readonly activeState: string | null;
  readonly fragmentPath: string | null;
  /** The command's output (or its error), redacted: what a refusal quotes. */
  readonly output: string;
  /*
   * What the System page says of a ComfyUI that does not answer (2026-11-23),
   * from the same one read-only call: `running`, `auto-restart`, `dead`...;
   * why it last ended (`success`, `exit-code`, `signal`, `oom-kill`,
   * `start-limit-hit`); how many times systemd restarted it by itself; its
   * main process; when that process started, and when the unit last went
   * inactive. Null when the call did not report them.
   */
  readonly subState?: string | null;
  readonly result?: string | null;
  readonly nRestarts?: number | null;
  readonly mainPid?: number | null;
  /** ISO, from ExecMainStartTimestampMonotonic. */
  readonly mainStartedAt?: string | null;
  /** ISO, from InactiveEnterTimestampMonotonic. */
  readonly inactiveSince?: string | null;
}

const NO_UNIT_FACTS = { subState: null, result: null, nRestarts: null, mainPid: null, mainStartedAt: null, inactiveSince: null } as const;

/**
 * A systemd monotonic timestamp (microseconds of CLOCK_MONOTONIC), as wall
 * time. Node's hrtime reads the same clock on Linux, so the age is exact; the
 * format-free number is read rather than the pretty timestamp, whose zone
 * abbreviation no parser here reads reliably. 0 is "never": null.
 */
function monotonicIso(value: string | null): string | null {
  if (!value || !/^\d+$/.test(value) || value === "0") return null;
  /* BigInt() rather than a literal: the tsconfig target (ES2017) has no bigint literals. */
  const ageMs = Number(process.hrtime.bigint() / BigInt(1000) - BigInt(value)) / 1000;
  if (!Number.isFinite(ageMs) || ageMs < 0) return null;
  return new Date(Date.now() - ageMs).toISOString();
}

function profileIsSpark(profileId: string | undefined): boolean {
  return (profileId ?? currentRuntimePolicy().id) === "dgx-spark";
}

function tailRedacted(text: string, lines: number): string {
  return redactPrivateHostPathText(text.trim().split("\n").slice(-lines).join("\n"));
}

/** The properties the one probe reads (2026-11-23: the state words and times the System page explains a stopped ComfyUI by). */
export const COMFY_UNIT_PROBE_PROPERTIES = "LoadState,ActiveState,SubState,Result,NRestarts,MainPID,ExecMainStartTimestampMonotonic,InactiveEnterTimestampMonotonic,FragmentPath";

/**
 * `systemctl --user show zb-comfy.service -p <COMFY_UNIT_PROBE_PROPERTIES>`,
 * read-only, 5 s. `ok` means the unit is loaded, which is the first thing a
 * switch needs: it proves Next can reach the user manager at all.
 */
export function probeComfyUnit(
  options: {
    readonly profileId?: string;
    /** Test seam: a stand-in `systemctl`. Production runs the one on PATH. */
    readonly systemctl?: string;
  } = {},
): Promise<ComfyUnitProbe> {
  if (!profileIsSpark(options.profileId)) {
    return Promise.resolve({ ok: false, loadState: null, activeState: null, fragmentPath: null, output: "not a DGX Spark", ...NO_UNIT_FACTS });
  }
  // A test on the Spark profile never asks this machine's own user manager: only a stand-in command runs there.
  if (process.env.NODE_TEST_CONTEXT && !options.systemctl) {
    return Promise.resolve({ ok: false, loadState: null, activeState: null, fragmentPath: null, output: "a test never probes the real unit", ...NO_UNIT_FACTS });
  }
  return new Promise((resolve) => {
    execFile(
      options.systemctl ?? "systemctl",
      ["--user", "show", COMFY_UNIT, "-p", COMFY_UNIT_PROBE_PROPERTIES],
      { timeout: 5_000 },
      (err, stdout, stderr) => {
        const field = (name: string): string | null => {
          const match = new RegExp(`^${name}=(.*)$`, "m").exec(stdout ?? "");
          return match ? match[1].trim() || null : null;
        };
        const count = (name: string): number | null => {
          const value = field(name);
          return value !== null && /^\d+$/.test(value) ? Number(value) : null;
        };
        const loadState = field("LoadState");
        const activeState = field("ActiveState");
        const fragmentPath = field("FragmentPath");
        const mainPid = count("MainPID");
        const text = `${stdout ?? ""}${stderr ?? ""}`.trim() || (err ? String(err.message) : "");
        resolve({
          ok: !err && loadState === "loaded",
          loadState,
          activeState,
          fragmentPath: fragmentPath ? redactPrivateHostPathText(fragmentPath) : null,
          output: tailRedacted(text || "no output", 6),
          subState: field("SubState"),
          result: field("Result"),
          nRestarts: count("NRestarts"),
          mainPid: mainPid === 0 ? null : mainPid,
          mainStartedAt: monotonicIso(field("ExecMainStartTimestampMonotonic")),
          inactiveSince: monotonicIso(field("InactiveEnterTimestampMonotonic")),
        });
      },
    );
  });
}

export interface ComfyPolicyRestartResult {
  readonly ok: boolean;
  /** The script's exit code; null when it was killed (timeout) or never ran. */
  readonly exitCode: number | null;
  /** The last 12 lines of its output, redacted. */
  readonly output: string;
}

/**
 * What a restart in place (`restartComfyInPlace`) adds to a switch's exec:
 * the owner to write back (`hand` stays `hand`; the Cockpit's own becomes
 * this switch's), and the policy and owner the caller READ, which the script
 * re-reads from the unit once it holds the mode lock and refuses (exit 8)
 * when a switch or a person has moved them meanwhile.
 */
export interface ComfyRestartOwnership {
  readonly setBy?: string;
  readonly expect?: { readonly policy: "studio" | "d0" | "d1"; readonly setBy: string };
}

const SET_BY = /^(hand|cockpit:[A-Za-z0-9._-]+)$/;

/**
 * Run `scripts/spark/restart-comfy-user.sh` under `policy`, recording the
 * switch as the Cockpit's own (`ZB_COMFY_POLICY_SET_BY=cockpit:<switchId>`),
 * or as `options.setBy` for a restart in place.
 *
 * ASYNC ON PURPOSE. The worker's job lease (30 s) and the heavy slot are kept
 * alive by 5 s `setInterval` heartbeats on this event loop; `execFileSync`
 * would stall them for the whole restart and the worker would lose its own
 * job mid-switch. 240 s bounds the script (its own ready wait is 180 s).
 *
 * `requireUp` (the default) makes the script refuse a ComfyUI that is not
 * answering. Two callers pass false: the one rollback after a failed switch,
 * because the switch may have been what stopped it, and the System page's
 * start (`startComfyUnit`, 2026-11-23), whose whole point is a ComfyUI that
 * does not answer, made inside the heavy slot like every restart.
 *
 * `action` (2026-11-23) is `restart` unless a caller says `stop`, the System
 * page's Stop (`stopComfyUnit`): the script's ZB_COMFY_ACTION, always set, so
 * a stop is never inherited from Next's own environment.
 */
export function runComfyPolicyRestart(
  policy: "studio" | "d0" | "d1",
  switchId: string,
  options: ComfyRestartOwnership & {
    readonly requireUp?: boolean;
    readonly action?: "restart" | "stop";
    readonly profileId?: string;
    /** Test seam: a stand-in script. Production runs the repo's own. */
    readonly script?: string;
    readonly timeoutMs?: number;
  } = {},
): Promise<ComfyPolicyRestartResult> {
  if (!profileIsSpark(options.profileId)) {
    return Promise.resolve({ ok: false, exitCode: null, output: "not a DGX Spark: nothing was restarted" });
  }
  if (!/^[A-Za-z0-9._-]+$/.test(switchId)) {
    return Promise.resolve({ ok: false, exitCode: null, output: "invalid switch id: nothing was restarted" });
  }
  const setBy = options.setBy ?? `cockpit:${switchId}`;
  if (!SET_BY.test(setBy) || (options.expect && !SET_BY.test(options.expect.setBy))) {
    return Promise.resolve({ ok: false, exitCode: null, output: "invalid owner: nothing was restarted" });
  }
  // A test on the Spark profile never restarts this machine's ComfyUI: only a stand-in script runs there.
  if (process.env.NODE_TEST_CONTEXT && !options.script) {
    return Promise.resolve({ ok: false, exitCode: null, output: "a test never runs the real restart script: nothing was restarted" });
  }
  const script = options.script ?? path.join(ROOT, "scripts", "spark", "restart-comfy-user.sh");
  return new Promise((resolve) => {
    execFile(
      "bash",
      [script],
      {
        cwd: ROOT,
        timeout: options.timeoutMs ?? 240_000,
        env: {
          ...process.env,
          ZB_COMFY_VRAM_POLICY: policy,
          ZB_COMFY_POLICY_SET_BY: setBy,
          ZB_COMFY_SWITCH_REQUIRE_UP: options.requireUp === false ? "0" : "1",
          ZB_COMFY_ACTION: options.action === "stop" ? "stop" : "restart",
          /* Empty is "expect nothing": a switch never inherits an expectation from Next's own environment. */
          ZB_COMFY_EXPECT_POLICY: options.expect?.policy ?? "",
          ZB_COMFY_EXPECT_SET_BY: options.expect?.setBy ?? "",
        },
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : null) : 0;
        const text = `${stdout ?? ""}${stderr ?? ""}`.trim() || (err ? String(err.message) : "done");
        resolve({ ok: !err, exitCode: code, output: tailRedacted(text, 12) });
      },
    );
  });
}

export interface HardwareStats {
  cpu: { cores: number; load1: number; loadPct: number; model: string };
  ram: {
    totalGB: number;
    usedGB: number;
    usedPct: number;
    /**
     * MemAvailable, and SWAP IN USE, because `os.freemem()` sees neither and
     * swap is the number that actually predicts trouble here.
     *
     * Measured 2026-08-27: a clip render peaks at 40 GiB of HOST RAM on this
     * 46 GiB box (`--lowvram` puts the text encoder on the CPU), and when the
     * machine went into swap the CPU text encode of one clip took 235s against
     * 96s for the clip before it -- 2.4x, with nothing else changed. It
     * PRESENTS as a stall: the GPU sits near idle while the encoder grinds.
     *
     * `usedPct` alone did not catch it, because the page can read ~50% while
     * 12 GiB sits in swap. Null when /proc/meminfo is unreadable, which is not
     * an error worth surfacing -- this is a gauge, not a gate.
     */
    availableGB: number | null;
    swapUsedGB: number | null;
  };
  disk: { mount: string; totalGB: number; usedGB: number; usedPct: number } | null;
}

/**
 * MemAvailable and swap, from /proc/meminfo.
 *
 * Read directly because node exposes neither: `os.freemem()` is MemFree, which
 * counts a cache full of model weights as free and reports a comfortable number
 * during the exact condition worth catching.
 */
async function readLinuxMemoryDetail(): Promise<{
  availableGB: number | null;
  swapUsedGB: number | null;
}> {
  try {
    const raw = await fs.readFile("/proc/meminfo", "utf8");
    const kb = (key: string): number | null => {
      const match = new RegExp(`^${key}:\\s+(\\d+) kB$`, "m").exec(raw);
      return match ? Number(match[1]) : null;
    };
    const available = kb("MemAvailable");
    const swapTotal = kb("SwapTotal");
    const swapFree = kb("SwapFree");
    return {
      availableGB: available === null ? null : Math.round(available * 1024 / 1e9),
      swapUsedGB: swapTotal === null || swapFree === null
        ? null
        : Math.round((swapTotal - swapFree) * 1024 / 1e9),
    };
  } catch {
    /* Not Linux, or /proc unreadable. A gauge that cannot read is simply absent. */
    return { availableGB: null, swapUsedGB: null };
  }
}

export async function readHardware(): Promise<HardwareStats> {
  const cores = os.cpus().length;
  const load1 = os.loadavg()[0];
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memoryDetail = await readLinuxMemoryDetail();
  const disk = await new Promise<HardwareStats["disk"]>((resolve) => {
    execFile("df", ["-k", os.homedir()], { timeout: 4000 }, (err, out) => {
      if (err) return resolve(null);
      const line = out.trim().split("\n").pop() ?? "";
      const parts = line.split(/\s+/);
      const total = Number(parts[1]) * 1024;
      const used = Number(parts[2]) * 1024;
      if (!Number.isFinite(total) || !total) return resolve(null);
      resolve({
        mount: parts[5] ?? "~",
        totalGB: Math.round(total / 1e9),
        usedGB: Math.round(used / 1e9),
        usedPct: Math.round((used / total) * 100),
      });
    });
  });
  return {
    cpu: {
      cores,
      load1: Math.round(load1 * 100) / 100,
      loadPct: Math.min(100, Math.round((load1 / cores) * 100)),
      model: os.cpus()[0]?.model?.replace(/\s+/g, " ").trim() ?? "CPU",
    },
    ram: {
      totalGB: Math.round(totalMem / 1e9),
      usedGB: Math.round((totalMem - freeMem) / 1e9),
      usedPct: Math.round(((totalMem - freeMem) / totalMem) * 100),
      ...memoryDetail,
    },
    disk,
  };
}
