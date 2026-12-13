#!/usr/bin/env node
/**
 * AN ISOLATED COPY OF THE DIRECTOR'S 4B, FOR MEASURING ITS CPU PLACEMENT (director-architecture U4, 2026-11-23)
 *
 * ## Why this exists
 *
 * On the Spark the live 4B (`brain/brain-server.sh`, :8090) runs `-t 8` unpinned across both of the GB10's core types,
 * beside the VLM's ten threads pinned to the five-plus-five X925 cores, and between turns most of it sits in swap.
 * Its log shows prompts read at 13.5-55 tok/s and answers written at 1.9-8.9 tok/s, and nothing says whether the cause
 * is the core type, the thread count, contention or paging. Measuring that on the live server would mean restarting
 * the Director's brain; this measures it on a copy instead.
 *
 * ## What it does
 *
 *   prepare  makes `<dir>/brain`: `llama-b9864` linked to the live binary directory, and the copy's OWN copy of the
 *            GGUF, checked against `brain/artifacts.json` by sha256, so its log, pidfile and page-cache experiments
 *            never touch the live 4B's files.
 *   start    starts the copy THROUGH THE EXISTING SCRIPT, unchanged:
 *              taskset -c <set> env BRAIN_DIR=<dir>/brain BRAIN_PORT=8190 BRAIN_THREADS=<t> BRAIN_CACHE_RAM=<c>
 *                COCKPIT_HARDWARE_PROFILE=dgx-spark [LLAMA_ARG_REPACK=0] brain/brain-server.sh --start
 *            in a transient user service at nice 0 (so the measuring tool's nice 19 and CPU quota are not inherited),
 *            and the script's own scope keeps the server alive after the service exits. `--no-repack` is llama.cpp's
 *            own environment variable, so even that variant runs the script's argv.
 *   verify   finds the copy by exact argv (`--port 8190`), refuses it unless its Cpus_allowed_list is the requested
 *            set and its argv equals the live 4B's except the port and the model's directory.
 *   stop     stops it through the same script and environment, after pointing the script's pidfile at the server found
 *            on 8190 by exact argv with this copy's model; with no copy running the script is not run, so neither a
 *            stale pidfile nor the script's `pkill -f` fallback can reach another process.
 *   sweep    runs measurement cells (`/v1/chat/completions`, seed 1, temperature 0.6, 128 tokens) for each
 *            configuration of a plan, only in a window with no /api/queue row and MemAvailable >= 16 GiB, pausing while
 *            the live 4B or the VLM is busy, and stopping the copy at once if a row appears or MemAvailable falls below
 *            12 GiB (the guardian's edge), so the guardian never reads the copy before a load.
 *
 * ## What it refuses
 *
 * - Ports 8090, 8091 and 8092 (the live chat brain, the VLM and the planner): only 8190.
 * - A brain directory that is, or resolves to, the live `~/cockpit-brain`, or whose model is the live model file
 *   (a symbolic link, the same real path, or a hard link to the same inode).
 * - A cell whose server is not on exactly the requested CPUs.
 * It never sends anything to the live brains; their load is read from /proc.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const COPY_PORT = 8190;
export const LIVE_PORTS = Object.freeze([8090, 8091, 8092]);
export const MODEL_FILE = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf";
export const LLAMA_TAG = "b9864";
const GIB_KB = 1024 * 1024;
/** Start only with this much available; stop at once below the guardian's edge. */
export const WINDOW = Object.freeze({ startKb: 16 * GIB_KB, stopKb: 12 * GIB_KB, pollMs: 2000, busyCpuSeconds: 0.3 });
export const CLK_TCK = 100;

export class CopyRefused extends Error {
  constructor(message) { super(message); this.name = "CopyRefused"; }
}

/** The copy's port and directory, refused when either is the live brain's. */
export function refuseCopyTarget({ port = COPY_PORT, brainDir, liveBrainDir = path.join(os.homedir(), "cockpit-brain") }) {
  if (LIVE_PORTS.includes(Number(port))) throw new CopyRefused(`Port ${port} is a live brain's port; the copy runs only on ${COPY_PORT}.`);
  if (Number(port) !== COPY_PORT) throw new CopyRefused(`The copy runs only on port ${COPY_PORT}, not ${port}.`);
  if (!brainDir) throw new CopyRefused("A brain directory for the copy is required.");
  const resolve = (dir) => { try { return realpathSync(dir); } catch { return path.resolve(dir); } };
  if (resolve(brainDir) === resolve(liveBrainDir)) throw new CopyRefused(`${brainDir} is the live brain directory; the copy needs its own.`);
  const model = path.join(brainDir, "models", MODEL_FILE), liveModel = path.join(liveBrainDir, "models", MODEL_FILE);
  // A hard link is the live file under another name: dropping the copy's page cache (a cold start) would drop the live 4B's.
  const sameInode = () => { if (!existsSync(liveModel)) return false; const a = statSync(model), b = statSync(liveModel); return a.dev === b.dev && a.ino === b.ino; };
  if (existsSync(model) && (lstatSync(model).isSymbolicLink() || resolve(model) === resolve(liveModel) || sameInode())) {
    throw new CopyRefused(`${model} is the live model file; the copy needs its own copy of the GGUF.`);
  }
}

/** "0-4,10-14" -> [0,1,2,3,4,10,11,12,13,14]. */
export function parseCpuList(list) {
  return [...new Set(String(list).trim().split(",").filter(Boolean).flatMap((part) => {
    const [low, high] = part.split("-").map(Number);
    return Array.from({ length: (high ?? low) - low + 1 }, (_, index) => low + index);
  }))].sort((a, b) => a - b);
}
export const sameCpuSet = (a, b) => JSON.stringify(parseCpuList(a)) === JSON.stringify(parseCpuList(b));

/**
 * llama.cpp settings the copy may vary through llama.cpp's own environment variables, so the script's argv is unchanged:
 * flash attention and the logical and physical batch sizes (phase 1 found prompt reading slowing with context length,
 * not with core placement), and the slot count (phase 1 also found writing halve once a second slot held a prompt in
 * the one unified KV cache the 4B's four slots share). Nothing else.
 */
export const LLAMA_ENV = Object.freeze({ LLAMA_ARG_FLASH_ATTN: /^(?:on|off|auto)$/, LLAMA_ARG_UBATCH: /^(?:[1-9]\d{1,3})$/, LLAMA_ARG_BATCH: /^(?:[1-9]\d{1,4})$/,
  LLAMA_ARG_N_PARALLEL: /^[1-8]$/ });

/** The command and environment that start the copy through the existing script. */
export function copyLaunch({ brainDir, set, threads, cram = 0, repack = true, llamaEnv = {}, repo = REPO }) {
  if (!parseCpuList(set).length) throw new CopyRefused(`Not a CPU set: ${set}.`);
  if (!Number.isInteger(threads) || threads < 1 || threads > parseCpuList(set).length) throw new CopyRefused(`${threads} threads do not fit the set ${set}.`);
  for (const [key, value] of Object.entries(llamaEnv)) {
    if (!LLAMA_ENV[key]?.test(String(value))) throw new CopyRefused(`${key}=${value} is not a llama.cpp setting this tool may vary.`);
  }
  /*
   * BRAIN_SLOTS= and BRAIN_FLASH_ATTN= (empty), since the script's Spark branch gained `-np 1 -fa off` (2026-11-23):
   * the copy keeps launching the argv U4 measured with, which is the live 4B's until the live one is restarted with
   * the new flags, and a slot or flash-attention variant still comes from llama.cpp's own environment, which a
   * command-line flag would silently override. Once the live 4B runs `-np 1 -fa off`, `verify` refuses this copy
   * ("argv differs") until the copy is given the same switches.
   */
  const env = { BRAIN_DIR: brainDir, BRAIN_PORT: String(COPY_PORT), BRAIN_THREADS: String(threads), BRAIN_CACHE_RAM: String(cram), COCKPIT_HARDWARE_PROFILE: "dgx-spark",
    BRAIN_SLOTS: "", BRAIN_FLASH_ATTN: "",
    ...(repack ? {} : { LLAMA_ARG_REPACK: "0" }), ...Object.fromEntries(Object.entries(llamaEnv).map(([key, value]) => [key, String(value)])) };
  return { command: ["taskset", "-c", set, "bash", path.join(repo, "brain", "brain-server.sh"), "--start"], env };
}

/** Why the copy must stop now, or null: any /api/queue row, or MemAvailable below the guardian's edge. */
export function watchdogVerdict({ queue, memAvailableKb }) {
  const rows = queue?.items ?? null;
  if (rows === null) return "the queue could not be read";
  if (rows.length) return `a queue row appeared: ${rows.map((row) => `${row.kind} ${row.status}`).join(", ")}`;
  if (!Number.isFinite(memAvailableKb) || memAvailableKb < WINDOW.stopKb) return `MemAvailable ${Math.round((memAvailableKb ?? 0) / 1024)} MiB is below ${WINDOW.stopKb / 1024} MiB`;
  return null;
}
/** Whether a window may open: no row and at least 16 GiB available. */
export function windowOpen({ queue, memAvailableKb }) {
  return watchdogVerdict({ queue, memAvailableKb }) === null && memAvailableKb >= WINDOW.startKb;
}

/** A cell is void unless the server runs on exactly the requested CPUs. */
export function checkAffinity({ cpusAllowed, set }) {
  if (!cpusAllowed) return "the copy's Cpus_allowed_list could not be read";
  return sameCpuSet(cpusAllowed, set) ? null : `the copy runs on ${cpusAllowed}, not the requested ${set}`;
}

/**
 * The copy's argv against the live 4B's: equal except the port's value, the model's directory, and the `-t` and
 * `-cram` the configuration asked for (in a sweep the thread count and cache are the variables; left out, the copy
 * must carry the live values, as a replay of today's configuration does).
 */
export function argvDifferences(live, copy, { threads, cram } = {}) {
  const normal = (argv, expected) => argv.map((token, index) => {
    const flag = argv[index - 1];
    if (flag === "--port") return "<port>";
    if (flag === "-m") return path.basename(token);
    if (expected && flag === "-t" && Number.isFinite(expected.threads)) return String(expected.threads);
    if (expected && flag === "-cram" && Number.isFinite(expected.cram)) return String(expected.cram);
    return token;
  });
  const a = normal(live, { threads, cram }), b = normal(copy, null);
  return a.length === b.length && a.every((token, index) => token === b[index]) ? [] : [`live: ${a.join(" ")}`, `copy: ${b.join(" ")}`];
}

/* ── /proc ────────────────────────────────────────────────────────────────── */

export function procReader(root = "/proc") {
  const read = (file) => readFileSync(path.join(root, file), "utf8");
  const find = (port) => {
    for (const entry of readdirSync(root)) {
      if (!/^\d+$/.test(entry)) continue;
      let argv;
      try { argv = read(path.join(entry, "cmdline")).split("\0").filter(Boolean); } catch { continue; }
      if (!argv.length || path.basename(argv[0]) !== "llama-server") continue;
      const at = argv.indexOf("--port");
      if (at >= 0 && argv[at + 1] === String(port)) return { pid: Number(entry), argv };
    }
    return null;
  };
  const state = (pid) => {
    try {
      const stat = read(path.join(String(pid), "stat")), fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const status = Object.fromEntries(read(path.join(String(pid), "status")).split("\n").filter((line) => line.includes(":"))
        .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
      const kb = (key) => (status[key] ? Number.parseInt(status[key], 10) : null);
      return { pid, cpuTicks: Number(fields[11]) + Number(fields[12]), majflt: Number(fields[9]), threads: Number(fields[17]), rssKb: kb("VmRSS"),
        anonKb: kb("RssAnon"), fileKb: kb("RssFile"), swapKb: kb("VmSwap"), cpusAllowed: status.Cpus_allowed_list ?? null };
    } catch { return null; }
  };
  const memAvailableKb = () => { const match = /MemAvailable:\s+(\d+)/.exec(read("meminfo")); return match ? Number(match[1]) : null; };
  const cpuPressure = () => { try { const match = /some avg10=([\d.]+)/.exec(read("pressure/cpu")); return match ? Number(match[1]) : null; } catch { return null; } };
  return { find, state, memAvailableKb, cpuPressure };
}

/* ── prepare, start, stop, verify ─────────────────────────────────────────── */

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
  });
}

export async function prepare({ dir, liveBrainDir = path.join(os.homedir(), "cockpit-brain"), repo = REPO }) {
  const brainDir = path.join(dir, "brain");
  refuseCopyTarget({ brainDir, liveBrainDir });
  mkdirSync(path.join(brainDir, "models"), { recursive: true });
  const link = path.join(brainDir, `llama-${LLAMA_TAG}`);
  if (!existsSync(link)) symlinkSync(path.join(liveBrainDir, `llama-${LLAMA_TAG}`), link);
  const model = path.join(brainDir, "models", MODEL_FILE);
  const expected = JSON.parse(readFileSync(path.join(repo, "brain", "artifacts.json"), "utf8")).models.chat.find((row) => row.filename === MODEL_FILE).sha256;
  if (!existsSync(model)) copyFileSync(path.join(liveBrainDir, "models", MODEL_FILE), model);
  refuseCopyTarget({ brainDir, liveBrainDir });
  const actual = await sha256File(model);
  if (actual !== expected) throw new CopyRefused(`The copy's GGUF sha256 ${actual} is not the recorded ${expected}.`);
  return { brainDir, model, sha256: actual };
}

/** Runs a command at nice 0 in a transient user service (default), so neither the tool's nice nor its quota reaches the copy. */
export function niceZero(command, env) {
  // The script's own `systemd-run --scope` must reach the user manager, or the copy would die with this service.
  const bus = Object.fromEntries(["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  const args = ["--user", "--quiet", "--collect", "--wait", "--pipe", "-p", "Nice=0", ...Object.entries({ ...bus, ...env, PATH: process.env.PATH }).map(([key, value]) => `--setenv=${key}=${value}`), "--", ...command];
  return spawnSync("systemd-run", args, { encoding: "utf8", input: "", timeout: 180_000 });
}

export function start({ dir, set, threads, cram = 0, repack = true, llamaEnv = {}, run = niceZero, repo = REPO, liveBrainDir }) {
  const brainDir = path.join(dir, "brain");
  refuseCopyTarget({ brainDir, ...(liveBrainDir ? { liveBrainDir } : {}) });
  const launch = copyLaunch({ brainDir, set, threads, cram, repack, llamaEnv, repo });
  const result = run(launch.command, launch.env);
  if (result.status !== 0) throw new Error(`The copy did not start: ${(result.stdout ?? "").slice(-400)} ${(result.stderr ?? "").slice(-400)}`);
  return { launch, output: (result.stdout ?? "").trim() };
}

/**
 * Stops the copy through the script, handing it only the copy. The script kills the pid in `<brainDir>/server.pid`
 * whenever that pid is ANY live llama-server (a stale pidfile whose pid the live 4B, the VLM or the planner now holds
 * would kill it), and with no usable pidfile it runs `pkill -f "llama-server.*--port 8190"`, which also matches a shell
 * whose command line merely mentions that text (AGENTS.md, pgrep -f). So the pidfile is rewritten to the server found
 * on 8190 by exact argv, refused unless its model is this copy's, and with no copy running the script is not run.
 */
export function stop({ dir, run = niceZero, repo = REPO, liveBrainDir, proc = procReader() }) {
  const brainDir = path.join(dir, "brain");
  refuseCopyTarget({ brainDir, ...(liveBrainDir ? { liveBrainDir } : {}) });
  const pidfile = path.join(brainDir, "server.pid"), model = path.join(brainDir, "models", MODEL_FILE);
  const copy = proc.find(COPY_PORT);
  if (!copy) { rmSync(pidfile, { force: true }); return "brain not running"; }
  const running = copy.argv[copy.argv.indexOf("-m") + 1];
  if (copy.argv.indexOf("-m") < 0 || running !== model) throw new CopyRefused(`The server on ${COPY_PORT} (pid ${copy.pid}) runs ${running ?? "no -m"}, not this copy's ${model}; not stopped.`);
  writeFileSync(pidfile, `${copy.pid}\n`);
  const result = run(["bash", path.join(repo, "brain", "brain-server.sh"), "--stop"], { BRAIN_DIR: brainDir, BRAIN_PORT: String(COPY_PORT) });
  return (result.stdout ?? "").trim();
}

/** The copy's process, refused unless it is on the requested CPUs with the live argv (and the requested -t and -cram). */
export function verify({ proc, set, threads, cram }) {
  const copy = proc.find(COPY_PORT), live = proc.find(8090);
  if (!copy) return { ok: false, reason: "no copy is running on 8190" };
  const state = proc.state(copy.pid);
  const affinity = checkAffinity({ cpusAllowed: state?.cpusAllowed, set });
  const argv = live ? argvDifferences(live.argv, copy.argv, { threads, cram }) : ["the live 4B is not running, so its argv could not be compared"];
  return { ok: !affinity && !argv.length, reason: affinity ?? (argv.length ? `argv differs: ${argv.join(" / ")}` : null), pid: copy.pid, argv: copy.argv, state };
}

/**
 * Pages the COPY out the way render pressure pages out the live 4B between turns: `memory.reclaim` on the copy's own
 * scope cgroup, which pushes its anonymous pages (the repacked weights, the KV cache) to swap and drops its file pages.
 * Refused unless the pid is the copy on 8190, its cgroup holds the copy alone, no live brain and no descendant cgroup,
 * and swap keeps 2 GiB to spare afterwards.
 */
export function pageOut({ pid, bytes, proc, cgroupRoot = "/sys/fs/cgroup", procRoot = "/proc", swapFreeKb }) {
  const line = readFileSync(path.join(procRoot, String(pid), "cgroup"), "utf8").trim().split("\n").find((row) => row.startsWith("0::"));
  if (!line) throw new CopyRefused(`The copy (${pid}) has no unified cgroup.`);
  const dir = path.join(cgroupRoot, line.slice(3));
  const members = readFileSync(path.join(dir, "cgroup.procs"), "utf8").trim().split("\n").filter(Boolean).map(Number);
  if (members.length !== 1 || members[0] !== pid) throw new CopyRefused(`Refusing to page out ${dir}: it holds ${members.join(", ")}, not the copy alone.`);
  for (const port of LIVE_PORTS) { const live = proc.find(port); if (live && members.includes(live.pid)) throw new CopyRefused(`Refusing to page out ${dir}: it holds the live brain on ${port}.`); }
  // Only the copy: any other process alone in its own scope (a user service) would pass the membership check above.
  if (proc.find(COPY_PORT)?.pid !== pid) throw new CopyRefused(`Refusing to page out pid ${pid}: it is not the copy on ${COPY_PORT}.`);
  // memory.reclaim reclaims from the whole subtree, and cgroup.procs lists only this level's processes.
  let stat = "";
  try { stat = readFileSync(path.join(dir, "cgroup.stat"), "utf8"); } catch { /* refused below */ }
  const descendants = /^nr_descendants (\d+)$/m.exec(stat);
  if (!descendants) throw new CopyRefused(`Refusing to page out ${dir}: its cgroup.stat could not be read.`);
  if (Number(descendants[1]) !== 0) throw new CopyRefused(`Refusing to page out ${dir}: it has ${descendants[1]} descendant cgroups, whose memory it would reclaim too.`);
  if (!(swapFreeKb >= bytes / 1024 + 2 * GIB_KB)) throw new CopyRefused(`Swap has ${Math.round((swapFreeKb ?? 0) / 1024)} MiB free; paging out ${Math.round(bytes / 1048576)} MiB would leave less than 2 GiB.`);
  try { writeFileSync(path.join(dir, "memory.reclaim"), String(bytes)); return { cgroup: dir, requested: bytes, complete: true }; }
  catch (error) { return { cgroup: dir, requested: bytes, complete: false, error: error instanceof Error ? error.message : String(error) }; }
}

/* ── one measurement cell ─────────────────────────────────────────────────── */

/** One chat completion on the copy, its own timings and the copy's CPU time and faults around it. */
export async function cell({ base = `http://127.0.0.1:${COPY_PORT}`, messages, maxTokens = 128, seed = 1, cachePrompt, timeoutMs = 600_000, proc, pid, signal }) {
  const port = Number(new URL(base).port);
  if (LIVE_PORTS.includes(port)) throw new CopyRefused(`A cell never calls a live brain (${base}).`);
  const before = proc.state(pid), started = performance.now();
  const response = await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "cockpit-brain", messages, max_tokens: maxTokens, temperature: 0.6, seed, cache_prompt: cachePrompt, stream: false, ignore_eos: true }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
  const body = await response.json();
  const after = proc.state(pid);
  const timings = body.timings ?? {};
  return { status: response.status, ms: Math.round(performance.now() - started), promptN: timings.prompt_n ?? null, promptMs: timings.prompt_ms ?? null,
    promptTps: timings.prompt_per_second ?? null, decodeN: timings.predicted_n ?? null, decodeMs: timings.predicted_ms ?? null, decodeTps: timings.predicted_per_second ?? null,
    cacheN: timings.cache_n ?? null, cpuSeconds: before && after ? (after.cpuTicks - before.cpuTicks) / CLK_TCK : null, majflt: before && after ? after.majflt - before.majflt : null,
    answerSha: createHash("sha256").update(String(body.choices?.[0]?.message?.content ?? "")).digest("hex").slice(0, 16), error: body.error?.message ?? null };
}

/* ── the sweep ────────────────────────────────────────────────────────────── */

export const PHASE1 = Object.freeze([
  { set: "0-19", name: "all (today)", threads: [4, 6, 8, 10] },
  { set: "0-4,10-14", name: "A725", threads: [4, 6, 8, 10] },
  { set: "5-9,15-19", name: "X925", threads: [4, 6, 8, 10] },
  { set: "10-14", name: "A725 cluster 10-14", threads: [4] },
]);

/** The cells each configuration runs, in order: full prefills of each pack, then a follow-up turn on the built pack. */
export function cellPlan(packs) {
  const by = Object.fromEntries(packs.map((pack) => [pack.id, pack]));
  return [
    { id: "built-full-1", pack: "built", cachePrompt: false },
    { id: "built-full-2", pack: "built", cachePrompt: true },
    { id: "built-followup", pack: "built", cachePrompt: true, followUp: true },
    { id: "mid-full", pack: "mid", cachePrompt: false },
    { id: "small-full", pack: "small", cachePrompt: false },
  ].filter((row) => by[row.pack]).map((row) => ({ ...row, messages: row.followUp ? [...by[row.pack].messages, ...by[row.pack].followUp] : by[row.pack].messages }));
}

/** Host CPU pressure (PSI some, avg10 %) a cell waits out for up to `HOST_WAIT_MS`, then runs anyway, tagged contended. */
export const HOST_PRESSURE_PCT = 10, HOST_WAIT_MS = 600_000;
/**
 * Waits for an open window and an idle live 4B and VLM, and for the host's CPU pressure to fall (other agents' suites
 * share these cores); returns how long it waited and what it saw.
 */
async function waitWindow(deps, log) {
  let waited = 0, pressured = 0;
  for (;;) {
    const queue = await deps.queue(), mem = deps.proc.memAvailableKb();
    const before = [deps.proc.find(8090), deps.proc.find(8091)].map((row) => (row ? deps.proc.state(row.pid)?.cpuTicks ?? null : null));
    await deps.sleep(3000);
    const after = [deps.proc.find(8090), deps.proc.find(8091)].map((row) => (row ? deps.proc.state(row.pid)?.cpuTicks ?? null : null));
    const busy = before.map((ticks, index) => (ticks !== null && after[index] !== null ? (after[index] - ticks) / CLK_TCK / 3 : 0));
    const pressure = deps.proc.cpuPressure();
    if (windowOpen({ queue, memAvailableKb: mem }) && busy.every((share) => share < WINDOW.busyCpuSeconds)) {
      if (!(pressure >= HOST_PRESSURE_PCT)) return { waited, liveBusy: busy, pressure, contended: false };
      if (pressured >= HOST_WAIT_MS) return { waited, liveBusy: busy, pressure, contended: true };
      pressured += 3000;
    }
    waited += 3000;
    if (waited % 60_000 === 0) log(`waiting: ${watchdogVerdict({ queue, memAvailableKb: mem }) ?? (busy.some((share) => share >= WINDOW.busyCpuSeconds)
      ? `live 4B ${busy[0].toFixed(2)}, VLM ${busy[1].toFixed(2)} CPUs busy` : `host CPU pressure ${pressure}%`)}`);
  }
}

/** Runs `work` while polling the watchdog every 2 s; a tripped watchdog aborts the work and stops the copy. */
async function guarded(work, deps) {
  const controller = new AbortController();
  let tripped = null, done = false;
  const poll = (async () => {
    while (!done) {
      await deps.sleep(WINDOW.pollMs);
      if (done) break;
      const verdict = watchdogVerdict({ queue: await deps.queue(), memAvailableKb: deps.proc.memAvailableKb() });
      if (verdict) { tripped = verdict; controller.abort(); deps.stop(); break; }
    }
  })();
  try { return { result: await work(controller.signal), tripped }; }
  catch (error) { return { error: error instanceof Error ? error.message : String(error), tripped }; }
  finally { done = true; await poll; }
}

export async function sweep({ configs, packs, out, repeats = 1 }, deps) {
  const log = (line) => { deps.log(line); appendFileSync(path.join(out, "sweep.log"), `${new Date().toISOString()} ${line}\n`); };
  const results = path.join(out, "cells.jsonl");
  for (const config of configs) {
    for (let repeat = 1; repeat <= repeats; repeat += 1) {
      const window = await waitWindow(deps, log);
      log(`start ${config.label} (set ${config.set}, -t ${config.threads}, cram ${config.cram ?? 0}, repack ${config.repack !== false}${config.cold ? `, cold ${config.cold} start` : ""}${config.llamaEnv ? `, ${Object.entries(config.llamaEnv).map(([key, value]) => `${key}=${value}`).join(" ")}` : ""})`);
      deps.stop();
      // Cold "before": the copy's GGUF leaves the page cache before the load; "after": once loaded (file-backed weights only).
      if (config.cold === "before") deps.dropCache(config);
      const startedAt = performance.now();
      deps.start(config);
      const startMs = Math.round(performance.now() - startedAt);
      const checked = verify({ proc: deps.proc, set: config.set, threads: config.threads, cram: config.cram ?? 0 });
      if (!checked.ok) { log(`VOID ${config.label}: ${checked.reason}`); appendFileSync(results, `${JSON.stringify({ config, repeat, void: checked.reason })}\n`); deps.stop(); continue; }
      if (config.cold === "after") deps.dropCache(config);
      const warm = config.cold === "before" || config.cold === "after" ? { tripped: null } : await guarded((signal) => cell({ base: deps.base, messages: [{ role: "user", content: "Say hello." }], maxTokens: 8, cachePrompt: false, proc: deps.proc, pid: checked.pid, signal }), deps);
      for (const planned of cellPlan(packs)) {
        if (warm.tripped) break;
        const live = await waitWindow(deps, log);
        // "pageout": before every cell, the copy is paged out as the live 4B is between turns.
        if (config.cold === "pageout") {
          try { const paged = deps.pageOut(checked.pid, config.pageOutBytes ?? 3 * 1024 ** 3); log(`paged out ${JSON.stringify(paged)}`); }
          catch (error) { log(`VOID ${config.label} ${planned.id}: ${error.message}`); appendFileSync(results, `${JSON.stringify({ config, repeat, cell: planned.id, void: error.message })}\n`); continue; }
        }
        const outcome = await guarded((signal) => cell({ base: deps.base, messages: planned.messages, cachePrompt: planned.cachePrompt, proc: deps.proc, pid: checked.pid, signal }), deps);
        const row = { at: new Date().toISOString(), config, repeat, cell: planned.id, pid: checked.pid, cpusAllowed: checked.state?.cpusAllowed, startMs, pausedMs: live.waited,
          hostCpuPressure: live.pressure, contended: live.contended, liveBusy: live.liveBusy, firstWindowMs: window.waited, ...(outcome.result ?? {}), ...(outcome.error ? { error: outcome.error } : {}),
          ...(outcome.tripped ? { void: `watchdog: ${outcome.tripped}` } : {}) };
        appendFileSync(results, `${JSON.stringify(row)}\n`);
        log(`${config.label} ${planned.id}: ${row.void ?? row.error ?? `prompt ${row.promptN} at ${row.promptTps?.toFixed(1)} tok/s, decode ${row.decodeN} at ${row.decodeTps?.toFixed(2)} tok/s, ${row.cpuSeconds} CPU-s`}`);
        if (outcome.tripped) break;
      }
      deps.stop();
    }
  }
}

/* ── the command line ─────────────────────────────────────────────────────── */

function parseArgs(argv) {
  const [command, ...rest] = argv, options = {};
  for (let index = 0; index < rest.length; index += 2) {
    if (!rest[index]?.startsWith("--") || rest[index + 1] === undefined) throw new Error(`usage: brain-copy.mjs <prepare|start|stop|verify|sweep> --dir DIR [...]; bad argument ${rest[index]}`);
    options[rest[index].slice(2)] = rest[index + 1];
  }
  return { command, options };
}

export async function main(argv, deps = {}) {
  const { command, options } = parseArgs(argv);
  if (!options.dir) throw new Error("--dir is required");
  const dir = path.resolve(options.dir), proc = deps.proc ?? procReader(options["proc-root"] ?? "/proc");
  const studio = options.studio ?? "http://127.0.0.1:3000";
  const config = { set: options.set, threads: Number(options.threads), cram: Number(options.cram ?? 0), repack: options.repack !== "0" };
  if (command === "prepare") return prepare({ dir });
  if (command === "start") { const started = start({ dir, ...config, ...(deps.run ? { run: deps.run } : {}) }); return { ...started, verify: verify({ proc, set: config.set, threads: config.threads, cram: config.cram }) }; }
  if (command === "stop") return stop({ dir, proc, ...(deps.run ? { run: deps.run } : {}) });
  if (command === "verify") return verify({ proc, set: options.set, threads: Number(options.threads), cram: Number(options.cram) });
  if (command === "sweep") {
    const plan = JSON.parse(readFileSync(options.plan, "utf8")), packs = JSON.parse(readFileSync(options.packs, "utf8")).packs;
    const out = path.resolve(options.out ?? dir);
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, "plan.json"), `${JSON.stringify(plan, null, 1)}\n`);
    return sweep({ configs: plan.configs, packs, out, repeats: Number(options.repeats ?? plan.repeats ?? 1) }, {
      proc, log: (line) => console.log(line), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      queue: async () => { try { return await (await fetch(`${studio}/api/queue`, { signal: AbortSignal.timeout(20_000) })).json(); } catch { return null; } },
      start: (row) => start({ dir, ...row }), stop: () => stop({ dir, proc }),
      pageOut: (pid, bytes) => pageOut({ pid, bytes, proc, swapFreeKb: Number(/SwapFree:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))?.[1]) }),
      dropCache: () => spawnSync("python3", ["-c", `import os; fd=os.open(${JSON.stringify(path.join(dir, "brain", "models", MODEL_FILE))}, os.O_RDONLY); os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED); os.close(fd)`]),
      ...deps,
    });
  }
  throw new Error(`Unknown command ${command}.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((value) => { if (value !== undefined) console.log(JSON.stringify(value, null, 1)); })
    .catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
