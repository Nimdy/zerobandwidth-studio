/**
 * THE 4B COPY NEVER TOUCHES THE LIVE BRAINS, AND A CELL ON THE WRONG CPUS OR BESIDE A RENDER IS VOID
 * (director-architecture U4, 2026-11-23).
 *
 * `scripts/brain-copy.mjs` starts a second Qwen3-4B on :8190 through the unchanged `brain/brain-server.sh`, to measure
 * thread counts and CPU sets without restarting the Director's brain. Its guards are what make that safe:
 * - it refuses the live ports (8090 chat, 8091 VLM, 8092 planner) and the live brain directory or model file;
 * - its watchdog stops the copy the moment /api/queue has a row or MemAvailable falls below the guardian's 12 GiB edge;
 * - a configuration whose server is not on exactly the requested CPUs, or whose argv is not the live 4B's, is void.
 * The launch itself is run through the real script on the fake-llama host of the brain launch tests.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { brainHost } from "./brain-launch-harness.mjs";
import {
  COPY_PORT, LIVE_PORTS, WINDOW, CopyRefused, refuseCopyTarget, parseCpuList, sameCpuSet, copyLaunch, watchdogVerdict, windowOpen, checkAffinity,
  argvDifferences, procReader, verify, cell, cellPlan, sweep, start, stop, PHASE1, main, prepare, sha256File, pageOut,
} from "../scripts/brain-copy.mjs";

const roots = [];
const tmp = (prefix) => { const dir = mkdtempSync(path.join(os.tmpdir(), prefix)); roots.push(dir); return dir; };
after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

const GIB = 1024 * 1024;
const LIVE_ARGV = ["./llama-server", "-m", "/home/u/cockpit-brain/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", "--host", "127.0.0.1", "--port", "8090", "-c", "16384", "-t", "8", "--jinja", "-cram", "0"];
const copyArgv = (threads = "8", dir = "/q/brain") => ["./llama-server", "-m", `${dir}/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf`, "--host", "127.0.0.1", "--port", "8190", "-c", "16384", "-t", threads, "--jinja", "-cram", "0"];

test("the copy refuses the live brains' ports and runs only on 8190", () => {
  for (const port of LIVE_PORTS) assert.throws(() => refuseCopyTarget({ port, brainDir: "/q/brain", liveBrainDir: "/live" }), (error) => error instanceof CopyRefused && /live brain's port/.test(error.message));
  assert.throws(() => refuseCopyTarget({ port: 9000, brainDir: "/q/brain", liveBrainDir: "/live" }), /only on port 8190/);
  refuseCopyTarget({ port: COPY_PORT, brainDir: "/q/brain", liveBrainDir: "/live" });
  assert.throws(() => refuseCopyTarget({ brainDir: "", liveBrainDir: "/live" }), /brain directory for the copy is required/);
});

test("the copy refuses the live brain directory, a link to it, and the live model file", () => {
  const root = tmp("brain-copy-dirs-"), live = path.join(root, "cockpit-brain");
  mkdirSync(path.join(live, "models"), { recursive: true });
  writeFileSync(path.join(live, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"), "gguf");
  assert.throws(() => refuseCopyTarget({ brainDir: live, liveBrainDir: live }), /is the live brain directory/);
  symlinkSync(live, path.join(root, "alias"));
  assert.throws(() => refuseCopyTarget({ brainDir: path.join(root, "alias"), liveBrainDir: live }), /is the live brain directory/);
  const linked = path.join(root, "copy-linked");
  mkdirSync(path.join(linked, "models"), { recursive: true });
  symlinkSync(path.join(live, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"), path.join(linked, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"));
  assert.throws(() => refuseCopyTarget({ brainDir: linked, liveBrainDir: live }), /live model file/);
  const own = path.join(root, "copy-own");
  mkdirSync(path.join(own, "models"), { recursive: true });
  writeFileSync(path.join(own, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"), "gguf");
  refuseCopyTarget({ brainDir: own, liveBrainDir: live });
  // A hard link is the live file under another name: a cold start's page-cache drop would reach the live 4B.
  const hard = path.join(root, "copy-hard");
  mkdirSync(path.join(hard, "models"), { recursive: true });
  linkSync(path.join(live, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"), path.join(hard, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"));
  assert.throws(() => refuseCopyTarget({ brainDir: hard, liveBrainDir: live }), /live model file/);
  // start and stop pass through the same refusal before anything runs.
  let ran = 0;
  assert.throws(() => start({ dir: root, set: "0-19", threads: 8, run: () => { ran += 1; return { status: 0 }; }, liveBrainDir: path.join(root, "brain") }), /live brain directory/);
  assert.throws(() => stop({ dir: root, run: () => { ran += 1; return { status: 0 }; }, liveBrainDir: path.join(root, "brain") }), /live brain directory/);
  assert.equal(ran, 0);
});

test("the launch is the existing script's, on the copy's port, with the requested threads, cache and CPUs", () => {
  const launch = copyLaunch({ brainDir: "/q/brain", set: "0-4,10-14", threads: 6, cram: 1024, repack: false, repo: "/repo" });
  assert.deepEqual(launch.command, ["taskset", "-c", "0-4,10-14", "bash", "/repo/brain/brain-server.sh", "--start"]);
  assert.deepEqual(launch.env, { BRAIN_DIR: "/q/brain", BRAIN_PORT: "8190", BRAIN_THREADS: "6", BRAIN_CACHE_RAM: "1024", COCKPIT_HARDWARE_PROFILE: "dgx-spark",
    BRAIN_SLOTS: "", BRAIN_FLASH_ATTN: "", LLAMA_ARG_REPACK: "0" });
  assert.equal(copyLaunch({ brainDir: "/q/brain", set: "5-9,15-19", threads: 10 }).env.LLAMA_ARG_REPACK, undefined);
  // Flash attention and the batch sizes vary through llama.cpp's own environment, never the argv; nothing else does.
  const varied = copyLaunch({ brainDir: "/q/brain", set: "0-19", threads: 8, llamaEnv: { LLAMA_ARG_FLASH_ATTN: "off", LLAMA_ARG_UBATCH: 2048, LLAMA_ARG_BATCH: "2048" } });
  assert.deepEqual([varied.env.LLAMA_ARG_FLASH_ATTN, varied.env.LLAMA_ARG_UBATCH, varied.env.LLAMA_ARG_BATCH], ["off", "2048", "2048"]);
  assert.throws(() => copyLaunch({ brainDir: "/q/brain", set: "0-19", threads: 8, llamaEnv: { LLAMA_ARG_PORT: "8090" } }), /not a llama.cpp setting this tool may vary/);
  assert.throws(() => copyLaunch({ brainDir: "/q/brain", set: "0-19", threads: 8, llamaEnv: { LLAMA_ARG_FLASH_ATTN: "on; rm" } }), /not a llama.cpp setting/);
  assert.equal(copyLaunch({ brainDir: "/q/brain", set: "0-19", threads: 8, llamaEnv: { LLAMA_ARG_N_PARALLEL: 1 } }).env.LLAMA_ARG_N_PARALLEL, "1");
  assert.throws(() => copyLaunch({ brainDir: "/q/brain", set: "0-19", threads: 8, llamaEnv: { LLAMA_ARG_N_PARALLEL: 16 } }), /not a llama.cpp setting/);
  assert.throws(() => copyLaunch({ brainDir: "/q/brain", set: "10-14", threads: 6 }), /do not fit the set/);
  assert.throws(() => copyLaunch({ brainDir: "/q/brain", set: "", threads: 1 }), /Not a CPU set/);
  // Through the real script on the fake-llama host: what --print-cmd prints is what --start runs.
  const host = brainHost({ arch: "aarch64" });
  try {
    const env = { ...copyLaunch({ brainDir: host.brainDir, set: "5-9,15-19", threads: 6 }).env };
    const printed = host.run("brain", ["--print-cmd"], env);
    assert.equal(printed.status, 0, printed.stderr);
    assert.match(printed.stdout, /--port 8190 -c 16384 -t 6 --jinja -cram 0/);
    const started = host.run("brain", ["--start"], env);
    assert.equal(started.status, 0, started.stderr);
    assert.deepEqual(host.launched().argv.split(" ").slice(1), ["-m", `${host.brainDir}/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf`, "--host", "127.0.0.1", "--port", "8190", "-c", "16384", "-t", "6", "--jinja", "-cram", "0"]);
    // The script's Spark `-np 1 -fa off` stays off the copy, so a slot or flash-attention variant set through llama.cpp's
    // environment is never overridden by a command-line flag (2026-11-23).
    const variant = copyLaunch({ brainDir: host.brainDir, set: "5-9,15-19", threads: 6, llamaEnv: { LLAMA_ARG_N_PARALLEL: 4, LLAMA_ARG_FLASH_ATTN: "auto" } }).env;
    const varied = host.run("brain", ["--print-cmd"], variant).stdout;
    assert.doesNotMatch(varied, / -np | -fa /);
    assert.match(varied, /--port 8190 -c 16384 -t 6 --jinja -cram 0\n$/);
  } finally { host.cleanup(); }
});

test("the watchdog stops the copy on any queue row or below the guardian's edge, and a window opens only with room", () => {
  assert.equal(watchdogVerdict({ queue: { items: [] }, memAvailableKb: 100 * GIB }), null);
  assert.equal(watchdogVerdict({ queue: { items: [{ kind: "keyframe", status: "queued" }] }, memAvailableKb: 100 * GIB }), "a queue row appeared: keyframe queued");
  assert.equal(watchdogVerdict({ queue: { items: [{ kind: "planning pass", status: "running" }] }, memAvailableKb: 100 * GIB }), "a queue row appeared: planning pass running");
  assert.match(watchdogVerdict({ queue: { items: [] }, memAvailableKb: 11 * GIB }), /below 12288 MiB/);
  assert.equal(watchdogVerdict({ queue: null, memAvailableKb: 100 * GIB }), "the queue could not be read");
  assert.equal(windowOpen({ queue: { items: [] }, memAvailableKb: 15 * GIB }), false, "between the edges no window opens");
  assert.equal(windowOpen({ queue: { items: [] }, memAvailableKb: 16 * GIB }), true);
  assert.equal(WINDOW.pollMs, 2000);
});

test("a cell is void unless the copy runs on exactly the requested CPUs with the live argv", () => {
  assert.deepEqual(parseCpuList("5-9,15-19"), [5, 6, 7, 8, 9, 15, 16, 17, 18, 19]);
  assert.equal(sameCpuSet("0-4,10-14", "10-14,0-4"), true);
  assert.equal(checkAffinity({ cpusAllowed: "0-19", set: "5-9,15-19" }), "the copy runs on 0-19, not the requested 5-9,15-19");
  assert.equal(checkAffinity({ cpusAllowed: "5-9,15-19", set: "5-9,15-19" }), null);
  assert.equal(checkAffinity({ cpusAllowed: null, set: "0-19" }), "the copy's Cpus_allowed_list could not be read");
  assert.deepEqual(argvDifferences(LIVE_ARGV, copyArgv()), []);
  assert.equal(argvDifferences(LIVE_ARGV, copyArgv("6")).length, 2);
  const root = fakeProc({ copyCpus: "0-19" });
  assert.match(verify({ proc: procReader(root), set: "5-9,15-19" }).reason, /runs on 0-19, not the requested/);
  assert.equal(verify({ proc: procReader(fakeProc({ copyCpus: "5-9,15-19" })), set: "5-9,15-19" }).ok, true);
  const misargv = verify({ proc: procReader(fakeProc({ copyCpus: "0-19", threads: "6" })), set: "0-19" });
  assert.equal(misargv.ok, false, "a copy on the right CPUs with another argv is still refused");
  assert.match(misargv.reason, /argv differs/);
  // In a sweep the thread count and cache are the variables: a copy on the requested -t and -cram passes, and a copy
  // that did not take them is refused (the first live sweep, 2026-11-23, voided every non-8-thread configuration).
  assert.deepEqual(argvDifferences(LIVE_ARGV, copyArgv("6"), { threads: 6, cram: 0 }), []);
  assert.equal(argvDifferences(LIVE_ARGV, copyArgv("6"), { threads: 10 }).length, 2);
  assert.equal(argvDifferences(LIVE_ARGV, copyArgv("6"), { cram: 1024, threads: 6 }).length, 2);
  assert.equal(verify({ proc: procReader(fakeProc({ copyCpus: "0-19", threads: "6" })), set: "0-19", threads: 6, cram: 0 }).ok, true);
  assert.equal(verify({ proc: procReader(fakeProc({ copyCpus: "0-19", threads: "6" })), set: "0-19", threads: 10 }).ok, false);
  assert.equal(verify({ proc: procReader(fakeProc({ copy: false })), set: "0-19" }).reason, "no copy is running on 8190");
  assert.match(verify({ proc: procReader(fakeProc({ live: false, copyCpus: "0-19" })), set: "0-19" }).reason, /live 4B is not running/);
  assert.equal(PHASE1.reduce((sum, row) => sum + row.threads.length, 0), 13);
});

/** A fake /proc with the live 4B on 8090, a shell that only mentions 8190, and optionally the copy. */
function fakeProc({ copy = true, live = true, copyCpus = "0-19", threads = "8", memKb = 100 * GIB, copyDir = "/q/brain" } = {}) {
  const root = tmp("brain-copy-proc-");
  const pid = (id, argv, cpus, ticks = 100) => {
    mkdirSync(path.join(root, String(id)));
    writeFileSync(path.join(root, String(id), "cmdline"), `${argv.join("\0")}\0`);
    writeFileSync(path.join(root, String(id), "stat"), `${id} (llama-server) S 1 1 1 0 -1 0 10 0 3 0 ${ticks} 0 0 0 20 0 ${threads}\n`);
    writeFileSync(path.join(root, String(id), "status"), `VmRSS:\t3000000 kB\nRssAnon:\t2900000 kB\nRssFile:\t100000 kB\nVmSwap:\t0 kB\nCpus_allowed_list:\t${cpus}\n`);
  };
  if (live) pid(100, LIVE_ARGV, "0-19");
  pid(101, ["bash", "-c", "llama-server --port 8190"], "0-19");
  if (copy) pid(200, copyArgv(threads, copyDir), copyCpus);
  writeFileSync(path.join(root, "meminfo"), `MemTotal: 1 kB\nMemAvailable: ${memKb} kB\n`);
  mkdirSync(path.join(root, "pressure"));
  writeFileSync(path.join(root, "pressure", "cpu"), "some avg10=4.20 avg60=0 avg300=0 total=0\n");
  return root;
}

test("a sweep pauses for a busy live 4B, stops the copy when a queue row appears mid-cell, and voids a misplaced copy", async () => {
  const root = fakeProc({ copyCpus: "5-9,15-19" });
  const proc = procReader(root);
  assert.equal(proc.find(COPY_PORT).pid, 200, "the shell that only mentions the port is not the copy");
  assert.equal(proc.cpuPressure(), 4.2); assert.equal(proc.memAvailableKb(), 100 * GIB); assert.equal(proc.state(999), null);
  // A stub of the copy's chat endpoint: the first answer is slow enough for the watchdog to see a row arrive.
  let calls = 0;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      calls += 1;
      const parsed = JSON.parse(body);
      assert.equal(parsed.model, "cockpit-brain"); assert.equal(parsed.seed, 1); assert.equal(parsed.temperature, 0.6);
      const reply = () => { if (!response.destroyed) { response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: "ok" } }], timings: { prompt_n: 4003, prompt_ms: 40000, prompt_per_second: 100, predicted_n: 128, predicted_ms: 10000, predicted_per_second: 12.8, cache_n: parsed.cache_prompt ? 3900 : 0 } })); } };
      if (parsed.max_tokens === 8) return reply();
      setTimeout(reply, slowNext ? 300 : 5);
    });
  });
  let slowNext = false;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const out = tmp("brain-copy-out-");
  const packs = [{ id: "built", messages: [{ role: "system", content: "pack" }, { role: "user", content: "q" }], followUp: [{ role: "assistant", content: "a" }, { role: "user", content: "next" }] },
    { id: "small", messages: [{ role: "user", content: "hi" }] }];
  assert.deepEqual(cellPlan(packs).map((row) => row.id), ["built-full-1", "built-full-2", "built-followup", "small-full"]);
  assert.equal(cellPlan(packs)[2].messages.length, 4);
  // Scripted world: the live 4B is busy for one window check, then a queue row appears during the third cell.
  let queueRow = false, liveTicks = 100, sleeps = 0, stops = 0;
  const starts = [], lines = [];
  const deps = {
    proc: { ...proc, state: (pid) => { const state = proc.state(pid); return pid === 100 ? { ...state, cpuTicks: liveTicks } : state; } },
    base, log: (line) => lines.push(line),
    // A real timer, so the watchdog's poll yields to the cell's socket.
    sleep: () => new Promise((resolve) => { sleeps += 1; if (sleeps === 1) liveTicks += 300; setTimeout(resolve, 1); }),
    queue: async () => ({ items: queueRow ? [{ kind: "clip", status: "queued" }] : [] }),
    start: (config) => starts.push(config), stop: () => { stops += 1; }, dropCache: () => lines.push("dropped"),
  };
  // The third measured cell is slow, and a row arrives while it runs.
  const watcher = setInterval(() => { if (calls >= 3) slowNext = true; if (calls >= 4) queueRow = true; }, 1);
  try {
    await sweep({ configs: [{ label: "X925 t8", set: "5-9,15-19", threads: 8 }], packs, out }, deps);
  } finally { clearInterval(watcher); }
  const cells = readFileSync(path.join(out, "cells.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(lines.some((line) => /waiting|start/.test(line)) && sleeps > 2, "the window waited for the busy live 4B");
  assert.ok(lines.some((line) => /start X925 t8/.test(line)));
  assert.ok(cells.length >= 3 && cells.length <= 4, JSON.stringify(cells.map((row) => row.cell)));
  assert.equal(cells[0].promptN, 4003); assert.equal(cells[0].cpusAllowed, "5-9,15-19"); assert.equal(cells[1].cacheN, 3900);
  assert.ok(cells.some((row) => /watchdog: a queue row appeared: clip queued/.test(row.void ?? "")), JSON.stringify(cells.map((row) => row.void)));
  assert.ok(stops >= 3, `the watchdog stopped the copy (${stops} stops)`);
  assert.equal(starts.length, 1);
  // A misplaced copy is void and stopped before any cell runs.
  const misplaced = tmp("brain-copy-out-");
  queueRow = false;
  await sweep({ configs: [{ label: "A725 t4", set: "0-4,10-14", threads: 4, cold: "before" }], packs, out: misplaced }, deps);
  const voided = readFileSync(path.join(misplaced, "cells.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(voided.length, 1); assert.match(voided[0].void, /runs on 5-9,15-19, not the requested 0-4,10-14/);
  assert.ok(lines.includes("dropped"), "a cold start drops the copy's GGUF from the page cache first");
  // A cold-after start skips the warm-up and drops the cache once the copy is up.
  const cold = tmp("brain-copy-out-");
  const before = calls;
  await sweep({ configs: [{ label: "X925 cold", set: "5-9,15-19", threads: 8, cold: "after" }], packs: [packs[1]], out: cold }, { ...deps, queue: async () => ({ items: [] }) });
  assert.equal(calls - before, 1, "no warm-up call before a cold cell");
  // Host CPU pressure from other work is waited out for ten minutes, then the cell runs tagged contended.
  const pressed = tmp("brain-copy-out-");
  await sweep({ configs: [{ label: "X925 pressed", set: "5-9,15-19", threads: 8, cold: "after" }], packs: [packs[1]], out: pressed },
    { ...deps, queue: async () => ({ items: [] }), proc: { ...deps.proc, cpuPressure: () => 50 } });
  const pressedRows = readFileSync(path.join(pressed, "cells.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(pressedRows[0].contended, true); assert.equal(pressedRows[0].hostCpuPressure, 50);
  assert.ok(lines.some((line) => /waiting: host CPU pressure 50%/.test(line)));
  assert.equal(readFileSync(path.join(out, "cells.jsonl"), "utf8").includes('"contended":false'), true);
  // A cell never calls a live brain.
  await assert.rejects(cell({ base: "http://127.0.0.1:8090", messages: [], cachePrompt: false, proc, pid: 200 }), /never calls a live brain/);
  await assert.rejects(main(["verify"], {}), /--dir is required/);
  await assert.rejects(main(["nonsense", "--dir", out], { proc }), /Unknown command/);
  assert.equal((await main(["verify", "--dir", out, "--set", "5-9,15-19"], { proc })).ok, true);
  mkdirSync(path.join(out, "brain"), { recursive: true });
  const ownProc = procReader(fakeProc({ copyCpus: "5-9,15-19", copyDir: path.join(out, "brain") }));
  assert.match(String(await main(["stop", "--dir", out], { proc: ownProc, run: () => ({ status: 0, stdout: "brain stopped\n" }) })), /brain stopped/);
  const begun = await main(["start", "--dir", out, "--set", "5-9,15-19", "--threads", "8"], { proc, run: (command, env) => ({ status: 0, stdout: `${command.join(" ")} ${env.BRAIN_PORT}` }) });
  assert.equal(begun.verify.ok, true); assert.match(begun.output, /taskset -c 5-9,15-19 bash .*brain-server.sh --start 8190/);
  assert.throws(() => start({ dir: out, set: "0-19", threads: 8, run: () => ({ status: 1, stdout: "", stderr: "brain did not come up" }) }), /did not start/);
  // The command line's sweep, with every side effect injected.
  const planFile = path.join(out, "plan-in.json"), packsFile = path.join(out, "packs-in.json"), cliOut = tmp("brain-copy-out-");
  writeFileSync(planFile, JSON.stringify({ configs: [{ label: "X925 cli", set: "5-9,15-19", threads: 8, cold: "after" }] }));
  writeFileSync(packsFile, JSON.stringify({ packs: [packs[1]] }));
  await main(["sweep", "--dir", out, "--plan", planFile, "--packs", packsFile, "--out", cliOut], { ...deps, queue: async () => ({ items: [] }) });
  assert.equal(readFileSync(path.join(cliOut, "cells.jsonl"), "utf8").trim().split("\n").length, 1);
  assert.ok(readFileSync(path.join(cliOut, "plan.json"), "utf8").includes("X925 cli"));
  await new Promise((resolve) => server.close(resolve));
});

test("paging out reclaims only from a cgroup that holds the copy alone, with swap to spare", async () => {
  const root = fakeProc({ copyCpus: "5-9,15-19" }), cgroups = tmp("brain-copy-cgroup-"), proc = procReader(root);
  const scope = (name, procs, descendants = 0) => { mkdirSync(path.join(cgroups, "app.slice", name), { recursive: true }); writeFileSync(path.join(cgroups, "app.slice", name, "cgroup.procs"), `${procs.join("\n")}\n`); writeFileSync(path.join(cgroups, "app.slice", name, "memory.reclaim"), "");
    writeFileSync(path.join(cgroups, "app.slice", name, "cgroup.stat"), `nr_descendants ${descendants}\nnr_dying_descendants 0\n`); };
  const member = (pid, name) => writeFileSync(path.join(root, String(pid), "cgroup"), `0::/app.slice/${name}\n`);
  scope("copy.scope", [200]); member(200, "copy.scope");
  const plenty = 20 * GIB;
  assert.deepEqual(pageOut({ pid: 200, bytes: 3 * 1024 ** 3, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }),
    { cgroup: path.join(cgroups, "app.slice", "copy.scope"), requested: 3 * 1024 ** 3, complete: true });
  assert.equal(readFileSync(path.join(cgroups, "app.slice", "copy.scope", "memory.reclaim"), "utf8"), String(3 * 1024 ** 3));
  assert.throws(() => pageOut({ pid: 200, bytes: 3 * 1024 ** 3, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: 4 * GIB }), /would leave less than 2 GiB/);
  scope("shared.scope", [200, 300]); member(200, "shared.scope");
  assert.throws(() => pageOut({ pid: 200, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }), /not the copy alone/);
  scope("live.scope", [100]); member(100, "live.scope");
  assert.throws(() => pageOut({ pid: 100, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }), /holds the live brain on 8090/);
  // Any other process alone in its own scope is not the copy, and a scope with a descendant cgroup is not the copy alone.
  scope("svc.scope", [101]); member(101, "svc.scope");
  assert.throws(() => pageOut({ pid: 101, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }), /pid 101: it is not the copy on 8190/);
  scope("nested.scope", [200], 1); member(200, "nested.scope");
  assert.throws(() => pageOut({ pid: 200, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }), /has 1 descendant cgroups/);
  rmSync(path.join(cgroups, "app.slice", "nested.scope", "cgroup.stat"));
  assert.throws(() => pageOut({ pid: 200, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }), /cgroup.stat could not be read/);
  assert.equal(readFileSync(path.join(cgroups, "app.slice", "nested.scope", "memory.reclaim"), "utf8"), "", "nothing was reclaimed from a refused scope");
  writeFileSync(path.join(root, "200", "cgroup"), "1:name=systemd:/x\n");
  assert.throws(() => pageOut({ pid: 200, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }), /no unified cgroup/);
  scope("stuck.scope", [200]); member(200, "stuck.scope");
  rmSync(path.join(cgroups, "app.slice", "stuck.scope", "memory.reclaim")); mkdirSync(path.join(cgroups, "app.slice", "stuck.scope", "memory.reclaim"));
  assert.equal(pageOut({ pid: 200, bytes: 1024, proc, cgroupRoot: cgroups, procRoot: root, swapFreeKb: plenty }).complete, false);
  // In a sweep, a "pageout" configuration pages the copy out before every cell, and a refused page-out voids that cell.
  const paged = [], lines = [], out = tmp("brain-copy-out-");
  let refuse = false;
  const server = http.createServer((request, response) => { request.resume(); request.on("end", () => { response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content: "ok" } }], timings: { prompt_n: 10, prompt_ms: 1, predicted_n: 1, predicted_ms: 1 } })); }); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  await sweep({ configs: [{ label: "paged", set: "5-9,15-19", threads: 8, cold: "pageout", pageOutBytes: 1024 }],
    packs: [{ id: "small", messages: [{ role: "user", content: "hi" }] }, { id: "mid", messages: [{ role: "user", content: "hello" }] }], out }, {
    proc, base: `http://127.0.0.1:${server.address().port}`, log: (line) => lines.push(line), sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    queue: async () => ({ items: [] }), start: () => {}, stop: () => {},
    pageOut: (pid, bytes) => { if (refuse) throw new CopyRefused("swap is short"); paged.push([pid, bytes]); refuse = true; return { complete: true }; } });
  await new Promise((resolve) => server.close(resolve));
  const rows = readFileSync(path.join(out, "cells.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(paged, [[200, 1024]]);
  assert.deepEqual(rows.map((row) => [row.cell, row.void ?? null]), [["mid-full", null], ["small-full", "swap is short"]]);
});

test("prepare gives the copy its own GGUF, checked by sha256 against brain/artifacts.json, and a link to the live binary", async () => {
  const root = tmp("brain-copy-prepare-"), live = path.join(root, "cockpit-brain"), repo = path.join(root, "repo");
  mkdirSync(path.join(live, "models"), { recursive: true }); mkdirSync(path.join(live, "llama-b9864")); mkdirSync(path.join(repo, "brain"), { recursive: true });
  writeFileSync(path.join(live, "models", "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"), "gguf bytes");
  const artifacts = (sha256) => writeFileSync(path.join(repo, "brain", "artifacts.json"), JSON.stringify({ models: { chat: [{ filename: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", sha256 }] } }));
  artifacts("5ad1a9d1e0bbb56ca6d1a4b5b4a7d25f27cf8d6a6ab4bc3ff9f6c3ad5b0cbd2e");
  await assert.rejects(prepare({ dir: path.join(root, "copy-a"), liveBrainDir: live, repo }), /is not the recorded/);
  const { createHash } = await import("node:crypto");
  artifacts(createHash("sha256").update("gguf bytes").digest("hex"));
  const prepared = await prepare({ dir: path.join(root, "copy-b"), liveBrainDir: live, repo });
  assert.equal(prepared.brainDir, path.join(root, "copy-b", "brain"));
  assert.equal(readFileSync(prepared.model, "utf8"), "gguf bytes");
  assert.equal(lstatSync(prepared.model).isSymbolicLink(), false, "its own copy, not a link to the live model");
  assert.equal(lstatSync(path.join(prepared.brainDir, "llama-b9864")).isSymbolicLink(), true);
  assert.equal(await sha256File(prepared.model), prepared.sha256);
  await assert.rejects(prepare({ dir: root, liveBrainDir: path.join(root, "brain"), repo }), /live brain directory/);
});

test("stop hands the script only the copy: a stale pidfile naming the live 4B is rewritten, and with no copy the script never runs", () => {
  // The script kills the pidfile's pid whenever it is any llama-server, and otherwise pkills by a command-line pattern.
  const dir = tmp("brain-copy-stop-"), brainDir = path.join(dir, "brain"), pidfile = path.join(brainDir, "server.pid");
  mkdirSync(brainDir, { recursive: true });
  const calls = [];
  const run = (command, env) => { calls.push({ command, env, pidfile: existsSync(pidfile) ? readFileSync(pidfile, "utf8") : null }); return { status: 0, stdout: "brain stopped\n" }; };
  // The live 4B (pid 100) holds the pid a dead copy left in the pidfile.
  writeFileSync(pidfile, "100\n");
  assert.equal(stop({ dir, run, liveBrainDir: path.join(dir, "live"), proc: procReader(fakeProc({ copyDir: brainDir })) }), "brain stopped");
  assert.equal(calls.length, 1); assert.equal(calls[0].pidfile, "200\n", "the script is handed the copy's pid, never the live 4B's");
  assert.deepEqual(calls[0].env, { BRAIN_DIR: brainDir, BRAIN_PORT: "8190" });
  // No copy on 8190: the stale pidfile is dropped and the script (with its pkill fallback) is not run.
  writeFileSync(pidfile, "100\n");
  assert.equal(stop({ dir, run, liveBrainDir: path.join(dir, "live"), proc: procReader(fakeProc({ copy: false })) }), "brain not running");
  assert.equal(calls.length, 1); assert.equal(existsSync(pidfile), false);
  // A server on 8190 with another model is not this copy: refused, nothing run, nothing rewritten.
  writeFileSync(pidfile, "100\n");
  assert.throws(() => stop({ dir, run, liveBrainDir: path.join(dir, "live"), proc: procReader(fakeProc({ copyDir: "/elsewhere/brain" })) }), /not this copy's .*; not stopped/);
  assert.equal(calls.length, 1); assert.equal(readFileSync(pidfile, "utf8"), "100\n");
});
