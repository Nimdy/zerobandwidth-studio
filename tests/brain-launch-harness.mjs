/**
 * A disposable host for `brain/{brain,vlm,planner}-server.sh`.
 *
 * The scripts run under real bash with a PATH that holds only this host's
 * `bin`: a `uname` that answers the architecture the test asks for, a `curl`
 * that reports a server healthy once the fake has launched, a `taskset` that
 * records its arguments and then execs the rest, and links to the few real
 * tools the scripts use, on every path: the error paths too (`planner-server.sh`
 * says why a server "exited while starting" with `tail` and `cut`, and asks the
 * cockpit's guardian through `python3`). The `llama-server` under BRAIN_DIR is a
 * fake that writes down its working directory, LD_LIBRARY_PATH and full argv,
 * so `--start` shows exactly what a real start would have executed. Nothing
 * real is started, and no port is opened.
 *
 * Without `serve` the fake then stays alive, like a real server that has come
 * up, until the script's health check has seen it answer (the fake `curl`
 * marks that), its record is reset, or 30 s pass, and only then exits. It used to exit as soon as it
 * had written its record: under CPU load the planner's start loop could find
 * /health not yet answering and the process already gone, and take its
 * "exited while starting" path (2026-11-23, a full suite beside a render), so a
 * start that a real server would have finished read as a crash.
 *
 * With `serve`, the fake instead keeps running like a real server: it records
 * its pid, answers /health (through the fake curl) while it is alive, and on
 * SIGTERM takes `stopDelayS` seconds to exit, or ignores the signal outright
 * when that is "never". Every server it starts is SIGKILLed by `cleanup`.
 *
 * With `systemdRun`, a `systemd-run` is on PATH too and records every call:
 * "works" answers its probe and execs the command after its options, as the
 * real `--scope` does; "no-manager" refuses everything, as with no user
 * manager to reach.
 */
import { spawnSync, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const BASH = execFileSync("bash", ["-c", "command -v bash"], { encoding: "utf8" }).trim();
/* Every external command brain/{brain,vlm,planner}-server.sh run, error paths included (`tail`, `cut`, `python3`). */
const REAL_TOOLS = ["dirname", "seq", "sleep", "nohup", "cat", "rm", "tr", "grep", "tail", "cut", "python3"];
/* How long a non-serving fake waits for the health check to see it before it exits anyway, in tenths of a second. */
const FAKE_UP_TENTHS = 300;

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function realTool(name) {
  return execFileSync(BASH, ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();
}

/**
 * @param {{ arch?: string, taskset?: boolean, serve?: boolean, stopDelayS?: number | "never", systemdRun?: false | "works" | "no-manager" }} options
 *   arch: what `uname -m` answers. taskset: whether a `taskset` exists on PATH.
 *   serve: keep the fake running as described above. stopDelayS: how long it
 *   takes to exit after SIGTERM, or "never".
 */
export function brainHost({ arch = "x86_64", taskset = true, serve = false, stopDelayS = 2, systemdRun = false } = {}) {
  /* Canonical, so the directory the fake reports is the one the script names. */
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zb-brain-launch-")));
  const bin = path.join(root, "bin");
  const brainDir = path.join(root, "brain");
  const launched = path.join(root, "launched");
  /* Without `serve`: written by the fake curl when a health check finds the fake up. */
  const observed = path.join(root, "observed");
  const tasksetLog = path.join(root, "taskset");
  const serving = path.join(root, "serving");
  const servers = path.join(root, "servers");
  const systemdRunLog = path.join(root, "systemd-run");
  mkdirSync(bin, { recursive: true });
  for (const tool of REAL_TOOLS) symlinkSync(realTool(tool), path.join(bin, tool));
  executable(path.join(bin, "uname"), `echo ${arch}`);
  executable(path.join(bin, "curl"), serve
    ? `[ -f "${serving}" ] && exit 0; exit 7`
    : `[ -f "${launched}" ] && { : > "${observed}"; exit 0; }; exit 7`);
  executable(path.join(bin, "pkill"), "exit 1");
  if (taskset) executable(path.join(bin, "taskset"), `printf '%s\\n' "$*" > "${tasksetLog}"; shift 2; exec "$@"`);
  if (systemdRun) {
    executable(path.join(bin, "systemd-run"), systemdRun === "works"
      ? `printf '%s\\n' "$*" >> "${systemdRunLog}"; while [ "\${1#--}" != "$1" ]; do shift; done; exec "$@"`
      : `printf '%s\\n' "$*" >> "${systemdRunLog}"; echo "Failed to connect to bus: No medium found" >&2; exit 1`);
    /* `command -v true` names the builtin; the probe execs the binary. */
    symlinkSync(execFileSync(BASH, ["-c", "type -P true"], { encoding: "utf8" }).trim(), path.join(bin, "true"));
  }
  executable(path.join(brainDir, "llama-b9864", "llama-server"), `{
  printf 'cwd=%s\\n' "$(pwd -P)"
  printf 'ld=%s\\n' "\${LD_LIBRARY_PATH-<unset>}"
  printf 'argv=%s %s\\n' "$0" "$*"
} > "${launched}.tmp" && mv "${launched}.tmp" "${launched}"
${serve ? `echo $$ >> "${servers}"
: > "${serving}"
trap '${stopDelayS === "never" ? "" : `sleep ${stopDelayS}; rm -f \"${serving}\"; exit 0`}' TERM
while :; do sleep 1; done` : `i=0
while [ ! -f "${observed}" ] && [ -f "${launched}" ] && [ "$i" -lt ${FAKE_UP_TENTHS} ]; do sleep 0.1; i=$((i + 1)); done
exit 0`}`);
  symlinkSync(realTool("mv"), path.join(bin, "mv"));
  mkdirSync(path.join(brainDir, "models"), { recursive: true });
  for (const model of [
    "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    "Qwen3-VL-8B-Instruct-Q4_K_M.gguf",
    "Qwen3-VL-8B-mmproj-F16.gguf",
    "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf",
  ]) writeFileSync(path.join(brainDir, "models", model), "gguf");

  const baseEnv = {
    PATH: bin,
    HOME: path.join(root, "home"),
    BRAIN_DIR: brainDir,
    BRAIN_LOG: path.join(root, "brain.log"),
    BRAIN_PIDFILE: path.join(root, "brain.pid"),
    VLM_LOG: path.join(root, "vlm.log"),
    VLM_PIDFILE: path.join(root, "vlm.pid"),
    PLANNER_LOG: path.join(root, "planner.log"),
    PLANNER_PIDFILE: path.join(root, "planner.pid"),
    PLANNER_START_WAIT_S: "5",
  };
  return {
    root,
    brainDir,
    /** Run one script (`brain`, `vlm` or `planner`) with extra environment. */
    run(script, args, env = {}, { timeout = 30_000 } = {}) {
      return spawnSync(BASH, [path.join(REPO, "brain", `${script}-server.sh`), ...args], {
        env: { ...baseEnv, ...env },
        encoding: "utf8",
        cwd: REPO,
        input: "",
        timeout,
      });
    },
    /** With `serve`: the pid of every fake server started, oldest first. */
    servers: () => (existsSync(servers) ? readFileSync(servers, "utf8").trim().split("\n").filter(Boolean).map(Number) : []),
    /** The pid a script wrote to its pidfile, or null. */
    pidfile(script) {
      const file = path.join(root, `${script}.pid`);
      return existsSync(file) ? Number(readFileSync(file, "utf8").trim()) : null;
    },
    /** What the fake llama-server recorded when it was launched, or null. */
    launched() {
      if (!existsSync(launched)) return null;
      const fields = Object.fromEntries(readFileSync(launched, "utf8").trim().split("\n").map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }));
      return { cwd: fields.cwd, ld: fields.ld, argv: fields.argv };
    },
    /** Every call to the fake `systemd-run`, its arguments joined, oldest first. */
    systemdRunCalls: () => (existsSync(systemdRunLog) ? readFileSync(systemdRunLog, "utf8").trim().split("\n").filter(Boolean) : []),
    /** The arguments `taskset` was called with, or null when it was not. */
    taskset: () => (existsSync(tasksetLog) ? readFileSync(tasksetLog, "utf8").trim() : null),
    /** Forget the last launch, so the next --start is observed on its own. */
    reset() {
      rmSync(launched, { force: true });
      rmSync(observed, { force: true });
      rmSync(tasksetLog, { force: true });
      for (const pid of ["brain.pid", "vlm.pid", "planner.pid"]) rmSync(path.join(root, pid), { force: true });
    },
    cleanup() {
      if (existsSync(servers)) {
        for (const pid of readFileSync(servers, "utf8").trim().split("\n").filter(Boolean).map(Number)) {
          try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
        }
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/**
 * The command a launch recorded, in `--print-cmd`'s own form:
 * `cd <dir> && [LD_LIBRARY_PATH=. ][taskset -c <set> ]./llama-server <args>`.
 */
export function launchedAsCommand(launch, tasksetArgs) {
  const ld = launch.ld === "." ? "LD_LIBRARY_PATH=. " : "";
  const pin = tasksetArgs ? `taskset ${tasksetArgs.split(" ").slice(0, 2).join(" ")} ` : "";
  return `cd ${launch.cwd} && ${ld}${pin}${launch.argv}`;
}
