/**
 * The real host: systemd user units, the app's environment, ComfyUI over HTTP.
 *
 * Only the two services that write the archived roots are touched: Studio's
 * Next unit and the native forensic service. ComfyUI, the brain, the VLM and
 * voice keep running. The native service is a TRANSIENT unit (systemd-run), so
 * a stop removes it; it is recreated through its own launcher with the values
 * read from the unit before the stop, and the recreated unit file must be
 * byte-identical to the captured one.
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { readComfyQueue } from "./fence.mjs";

const execFileAsync = promisify(execFile);

/* ------------------------------------------------------- environment */

/** Split a systemd `Environment=` value: space-separated, double quotes and C escapes. */
export function parseSystemdEnvironment(text) {
  const result = {};
  let index = 0;
  const value = String(text ?? "").trim();
  while (index < value.length) {
    while (value[index] === " ") index += 1;
    if (index >= value.length) break;
    let token = "";
    let quoted = false;
    for (; index < value.length; index += 1) {
      const char = value[index];
      if (char === "\\" && index + 1 < value.length) {
        index += 1;
        token += value[index];
      } else if (char === '"') {
        quoted = !quoted;
      } else if (char === " " && !quoted) {
        break;
      } else {
        token += char;
      }
    }
    const equals = token.indexOf("=");
    if (equals > 0) result[token.slice(0, equals)] = token.slice(equals + 1);
  }
  return result;
}

/** KEY=VALUE lines of a dotenv file; comments and blank lines skipped, one level of quotes removed. */
export function parseDotEnv(text) {
  const result = {};
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[match[1]] = value;
  }
  return result;
}

async function systemctl(args, run = execFileAsync) {
  const { stdout } = await run("systemctl", ["--user", ...args], { encoding: "utf8" });
  return stdout;
}

async function showUnit(unit, properties, run) {
  const stdout = await systemctl(["show", unit, ...properties.flatMap((property) => ["-p", property])], run);
  const result = {};
  for (const line of stdout.split("\n")) {
    const equals = line.indexOf("=");
    if (equals > 0) result[line.slice(0, equals)] = line.slice(equals + 1);
  }
  return result;
}

/**
 * The environment the app runs with: its unit's `Environment=` over its
 * `.env.local` (Next never lets a .env file override the process environment).
 */
export async function appEnvironment({ appRoot, unit, run = execFileAsync }) {
  let dotEnv = {};
  try {
    dotEnv = parseDotEnv(await fs.readFile(path.join(appRoot, ".env.local"), "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (!unit) return { ...dotEnv };
  const shown = await showUnit(unit, ["Environment", "WorkingDirectory"], run);
  if (shown.WorkingDirectory && path.resolve(shown.WorkingDirectory) !== path.resolve(appRoot)) {
    throw new Error(`${unit} runs from ${shown.WorkingDirectory}, not ${appRoot}.`);
  }
  return { ...dotEnv, ...parseSystemdEnvironment(shown.Environment) };
}

/**
 * The directory holding the drop-ins systemd applies to `unit` (from its
 * DropInPaths), or where a drop-in for it would go. Refuses drop-ins spread
 * over several directories.
 */
export async function dropinDirOf(unit, run = execFileAsync) {
  const shown = await showUnit(unit, ["DropInPaths", "FragmentPath"], run);
  const dirs = [...new Set((shown.DropInPaths ?? "").split(/\s+/).filter(Boolean).map((file) => path.dirname(file)))];
  if (dirs.length > 1) throw new Error(`${unit} has drop-ins in more than one directory (${dirs.join(", ")}); resolve that by hand.`);
  if (dirs.length === 1) return dirs[0];
  return shown.FragmentPath ? path.join(path.dirname(shown.FragmentPath), `${unit}.d`) : null;
}

/* ------------------------------------------------------------- probes */

async function listeningPorts(procRoot) {
  const ports = new Set();
  for (const name of ["tcp", "tcp6"]) {
    let text = "";
    try {
      text = await fs.readFile(path.join(procRoot, "net", name), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length > 3 && parts[3] === "0A") ports.add(Number.parseInt(parts[1].split(":")[1], 16));
    }
  }
  return ports;
}

async function unixSocketBound(procRoot, socketPath) {
  try {
    const text = await fs.readFile(path.join(procRoot, "net", "unix"), "utf8");
    return text.split("\n").some((line) => line.trim().endsWith(` ${socketPath}`));
  } catch {
    return false;
  }
}

async function processAlive(procRoot, pid) {
  if (!pid) return false;
  try {
    await fs.access(path.join(procRoot, String(pid)));
    return true;
  } catch {
    return false;
  }
}

function definedOnly(values) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ----------------------------------------------- the forensic unit */

/** Parse the argv of the last `ExecStart=` of a unit file (systemd writes each argument double-quoted). */
export function execStartArgv(unitText) {
  const lines = unitText.split("\n").filter((line) => line.startsWith("ExecStart=") && line.length > "ExecStart=".length);
  if (!lines.length) return null;
  const raw = lines[lines.length - 1].slice("ExecStart=".length);
  const argv = [];
  const pattern = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let match;
  while ((match = pattern.exec(raw))) argv.push((match[1] ?? match[2]).replace(/\\(.)/g, "$1"));
  return argv;
}

function unitEnvironmentFromText(unitText) {
  const lines = unitText.split("\n").filter((line) => line.startsWith("Environment="));
  return Object.assign({}, ...lines.map((line) => parseSystemdEnvironment(line.slice("Environment=".length))));
}

function argument(argv, flag) {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] ?? null : null;
}

/**
 * Read and validate the native unit BEFORE anything stops: it must run this
 * checkout's server against this layout's forensic root, from a transient unit
 * the launcher can recreate.
 */
export function describeForensicUnit(unitText, { appRoot, forensicsRoot }) {
  const argv = execStartArgv(unitText);
  if (!argv) throw new Error("The native forensic unit has no ExecStart.");
  const python = argv[0];
  const server = argv.find((value) => value.endsWith("/server.py"));
  const root = argument(argv, "--root");
  const socket = argument(argv, "--socket");
  const capsule = argument(argv, "--capsule");
  const runtimeDir = path.dirname(path.dirname(path.dirname(python)));
  const problems = [];
  if (!python.endsWith("/venv/bin/python")) problems.push(`unexpected interpreter ${python}`);
  if (server !== path.join(appRoot, "forensics-server", "server.py")) problems.push(`it runs ${server}, not this checkout's server`);
  if (root !== forensicsRoot) problems.push(`its --root is ${root}, not ${forensicsRoot}`);
  if (!socket) problems.push("it has no --socket");
  if (capsule !== path.join(runtimeDir, "tool-capsule.json")) problems.push(`its --capsule ${capsule} is not the launcher's ${path.join(runtimeDir, "tool-capsule.json")}`);
  if (problems.length) throw new Error(`The native forensic unit cannot be recreated by its launcher: ${problems.join("; ")}.`);
  const environment = unitEnvironmentFromText(unitText);
  return { runtimeDir, root, socket, capsule, environment };
}

/**
 * The native unit a FACTORY launch produces from a captured one: the launcher's
 * own default spatial capsule (forensics-server.sh: $HOME/.local/share/zerobandwidth/
 * forensics-spatial-v1/spatial-environment.json), no research scenes and no
 * DA3-BASE capsule (a unit from an older launcher has no such entry), every
 * other byte the same. A supported install sets none of them.
 */
export function factoryUnitText(unitText, home) {
  const capsule = path.join(home, ".local", "share", "zerobandwidth", "forensics-spatial-v1", "spatial-environment.json");
  return unitText
    .replace(/"FORENSICS_SPATIAL_CAPSULE=[^"]*"/, `"FORENSICS_SPATIAL_CAPSULE=${capsule}"`)
    .replace(/"FORENSICS_RESEARCH_SCENES=[^"]*"/, `"FORENSICS_RESEARCH_SCENES="`)
    .replace(/"FORENSICS_DA3_CAPSULE=[^"]*"/, `"FORENSICS_DA3_CAPSULE="`);
}

/* ------------------------------------------------------------ services */

/**
 * Services adapter for systemd user units. `expected` = { appRoot, forensicsRoot }.
 */
export function systemdServices({
  appRoot,
  forensicsRoot,
  nextUnit = "zb-studio-next.service",
  forensicsUnit = "zb-forensics.service",
  nextUrl = "http://127.0.0.1:3000",
  run = execFileAsync,
  procRoot = "/proc",
  fetchImpl = globalThis.fetch,
  startTimeoutMs = 240_000,
  log = () => undefined,
  transientDir = null,
}) {
  const uid = process.getuid?.() ?? null;
  const transientPrefix = transientDir ? `${path.resolve(transientDir)}/` : uid === null ? null : `/run/user/${uid}/systemd/transient/`;
  const nextPort = Number(new URL(nextUrl).port || 80);
  let remembered = null;

  async function unitState(unit) {
    return showUnit(unit, ["ActiveState", "MainPID", "FragmentPath", "LoadState", "WorkingDirectory"], run);
  }

  /** Never stop a Studio that serves another checkout: a rehearsal must not be able to reach the real app. */
  function assertServesThisCheckout(state) {
    if (state.ActiveState === "active" && path.resolve(state.WorkingDirectory || "/") !== path.resolve(appRoot)) {
      throw new Error(`${nextUnit} serves ${state.WorkingDirectory || "(no working directory)"}, not ${appRoot}; refusing to stop it.`);
    }
  }

  /** Loaded user units with edits on disk that systemd has not loaded yet. */
  async function pendingReloads() {
    const listed = await systemctl(["list-units", "--all", "--plain", "--no-legend", "--no-pager"], run);
    const units = listed.split("\n").map((line) => line.trim().split(/\s+/)[0]).filter((name) => name && /\.(service|socket|timer|target|path|mount|scope|slice)$/.test(name));
    const pending = [];
    for (let index = 0; index < units.length; index += 50) {
      // "--": systemd's own root mount unit is named "-.mount", which systemctl would read as an option.
      const shown = await systemctl(["show", "-p", "Id", "-p", "NeedDaemonReload", "--", ...units.slice(index, index + 50)], run);
      let id = null;
      for (const line of shown.split("\n")) {
        if (line.startsWith("Id=")) id = line.slice(3);
        if (line === "NeedDaemonReload=yes" && id) pending.push(id);
      }
    }
    return [...new Set(pending)];
  }

  /**
   * Reload systemd only for Studio's own drop-in changes: refuse when any other
   * unit has unloaded edits, because a reload would apply those too.
   */
  async function reloadIfNeeded() {
    const pending = await pendingReloads();
    if (!pending.length) return false;
    const others = pending.filter((unit) => unit !== nextUnit);
    if (others.length) throw new Error(`Other user units have edits systemd has not loaded (${others.join(", ")}); a reload would apply them too. Review them first.`);
    log(`reloading systemd for ${nextUnit}'s drop-ins`);
    await systemctl(["daemon-reload"], run);
    return true;
  }

  async function nextQueue() {
    const response = await fetchImpl(`${nextUrl}/api/queue`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`${nextUrl}/api/queue answered ${response.status}`);
    return response.json();
  }

  return {
    describe() {
      return { nextUnit, forensicsUnit, nextUrl };
    },

    async preflight() {
      const state = await unitState(nextUnit);
      assertServesThisCheckout(state);
      const pending = await pendingReloads();
      if (pending.length) throw new Error(`User units have edits systemd has not loaded (${pending.join(", ")}); the reset reloads systemd for Studio's drop-ins and would apply them too.`);
      if (state.ActiveState !== "active") return { next: state.ActiveState };
      const queue = await nextQueue();
      if (!Array.isArray(queue?.items)) throw new Error("Studio's /api/queue did not return an items array.");
      if (queue.items.length) {
        const first = queue.items[0];
        throw new Error(`Studio's queue is not empty (${queue.items.length} item(s); first: ${first.kind ?? "?"} ${first.status ?? ""}).`);
      }
      return { next: "active", queue: queue.items.length };
    },

    async stop() {
      const next = await unitState(nextUnit);
      assertServesThisCheckout(next);
      const forensic = await unitState(forensicsUnit);
      const captured = {
        next: { unit: nextUnit, wasActive: next.ActiveState === "active", mainPid: Number(next.MainPID) || null },
        forensics: { unit: forensicsUnit, wasActive: forensic.ActiveState === "active", mainPid: Number(forensic.MainPID) || null },
      };
      if (captured.forensics.wasActive) {
        if (transientPrefix && !forensic.FragmentPath.startsWith(transientPrefix)) {
          throw new Error(`${forensicsUnit} is not a transient unit (${forensic.FragmentPath}); this tool only recreates the launcher's transient unit.`);
        }
        const unitText = await fs.readFile(forensic.FragmentPath, "utf8");
        captured.forensics.fragmentPath = forensic.FragmentPath;
        captured.forensics.unitText = unitText;
        captured.forensics.launch = describeForensicUnit(unitText, { appRoot, forensicsRoot });
      }
      remembered = captured;
      if (captured.next.wasActive) {
        log(`stopping ${nextUnit}`);
        await systemctl(["stop", nextUnit], run);
      }
      if (captured.forensics.wasActive) {
        log(`stopping ${forensicsUnit}`);
        await systemctl(["stop", forensicsUnit], run);
      }
      return captured;
    },

    async assertStopped(captured = remembered) {
      for (const unit of [nextUnit, forensicsUnit]) {
        const state = await unitState(unit);
        if (["active", "activating", "deactivating", "reloading"].includes(state.ActiveState)) throw new Error(`${unit} is still ${state.ActiveState}.`);
      }
      if ((await listeningPorts(procRoot)).has(nextPort)) throw new Error(`Something still listens on port ${nextPort}.`);
      const socket = captured?.forensics?.launch?.socket;
      if (socket && (await unixSocketBound(procRoot, socket))) throw new Error(`The native socket ${socket} is still bound.`);
      for (const key of ["next", "forensics"]) {
        if (await processAlive(procRoot, captured?.[key]?.mainPid)) throw new Error(`${captured[key].unit}'s process ${captured[key].mainPid} is still alive.`);
      }
    },

    /**
     * Start what `captured` says ran. The native service goes first, so it is up before
     * Studio probes it, but its failure never keeps Studio down (#98 item 3): a native
     * unit that comes back different from the captured one (for instance once
     * forensics-server.sh changes its systemd-run line) is reported together with
     * Studio's own outcome, in one error that carries both (`error.started`). A refused
     * systemd reload still starts nothing.
     */
    async start(captured = remembered, { configuration = "captured" } = {}) {
      const state = captured ?? remembered;
      if (!state) throw new Error("Nothing was captured, so nothing is known to restart.");
      const factory = configuration === "factory";
      const result = { configuration, reloaded: await reloadIfNeeded() };
      const failed = {};
      if (state.forensics?.wasActive) {
        try {
          const launch = state.forensics.launch;
          const current = await unitState(forensicsUnit);
          if (current.ActiveState !== "active") {
            log(`starting ${forensicsUnit} through its launcher`);
            await run("bash", [path.join(appRoot, "forensics-server", "forensics-server.sh"), "start"], {
              encoding: "utf8",
              cwd: appRoot,
              env: definedOnly({
                HOME: process.env.HOME,
                PATH: process.env.PATH,
                XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? (uid === null ? undefined : `/run/user/${uid}`),
                DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
                FORENSICS_UNIT: forensicsUnit,
                FORENSICS_RUNTIME_DIR: launch.runtimeDir,
                COCKPIT_FORENSICS_ROOT: launch.root,
                FORENSICS_SOCKET: launch.socket,
                // Factory: leave the capsule to the launcher's default, enable no research scenes and no DA3-BASE capsule.
                FORENSICS_SPATIAL_CAPSULE: factory ? undefined : launch.environment.FORENSICS_SPATIAL_CAPSULE ?? "",
                FORENSICS_RESEARCH_SCENES: factory ? "" : launch.environment.FORENSICS_RESEARCH_SCENES ?? "",
                FORENSICS_DA3_CAPSULE: factory ? "" : launch.environment.FORENSICS_DA3_CAPSULE ?? "",
              }),
            });
          }
          const deadline = Date.now() + startTimeoutMs;
          while (!(await unixSocketBound(procRoot, launch.socket))) {
            if (Date.now() > deadline) throw new Error(`${forensicsUnit} did not bind ${launch.socket}.`);
            await sleep(500);
          }
          const after = await unitState(forensicsUnit);
          const unitText = await fs.readFile(after.FragmentPath, "utf8");
          const expected = factory ? factoryUnitText(state.forensics.unitText, process.env.HOME ?? "") : state.forensics.unitText;
          result.forensics = { active: after.ActiveState, identicalUnit: unitText === expected };
          if (!result.forensics.identicalUnit) {
            throw new Error(`${forensicsUnit} restarted, but its unit is not the ${factory ? "factory form of the" : ""} unit captured before the stop.`);
          }
        } catch (error) {
          failed.forensics = error.message;
          result.forensics = { ...(result.forensics ?? {}), error: error.message };
        }
      }
      if (state.next?.wasActive) {
        try {
          log(`starting ${nextUnit}`);
          await systemctl(["start", nextUnit], run);
          const deadline = Date.now() + startTimeoutMs;
          for (;;) {
            try {
              const queue = await nextQueue();
              result.next = { active: "active", queueItems: queue.items?.length ?? null };
              break;
            } catch (error) {
              if (Date.now() > deadline) throw new Error(`${nextUnit} did not answer ${nextUrl}/api/queue: ${error.message}`);
              await sleep(1000);
            }
          }
        } catch (error) {
          failed.next = error.message;
          result.next = { error: error.message };
        }
      }
      if (failed.forensics || failed.next) {
        const outcome = (message) => message.replace(/\.$/, "");
        const outcomes = [];
        if (state.forensics?.wasActive) outcomes.push(failed.forensics ? `native service: ${outcome(failed.forensics)}` : `native service: ${forensicsUnit} is running as captured`);
        if (state.next?.wasActive) outcomes.push(failed.next ? `Studio: ${outcome(failed.next)}` : `Studio: ${nextUnit} started and answers ${nextUrl}/api/queue`);
        throw Object.assign(new Error(`${outcomes.join("; ")}.`), { started: result });
      }
      return result;
    },
  };
}

export function comfyClient(comfyUrl, fetchImpl = globalThis.fetch) {
  return { url: comfyUrl, read: () => readComfyQueue(comfyUrl, { fetchImpl }) };
}
