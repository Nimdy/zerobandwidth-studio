/**
 * EVERY START OF THE PLANNER BRAIN OBEYS THE LEDGER RULE (review of the D6
 * guardian, 2026-09-25).
 *
 * The guardian stops the planner before the NEXT still or clip loads. It
 * cannot reach a clip that is already rendering: that clip peaks near 85 GB
 * of 121, and a planner started under it maps 21 GB on top, which is the
 * 2026-09-25 OOM all over again. The pass's own start already waited for an
 * empty ledger; the System page's Start and Restart and the script run by
 * hand did not. And the guardian decided residency from /health, which a
 * llama-server still mapping its model answers with 503, so a planner that
 * was loading read as down and a clip loaded beside it.
 *
 * Driven through the real service route, the real /api/system route, the
 * real ledger in the isolated database tests/setup.mjs gives every file, and
 * the real `brain/planner-server.sh` run by bash against stubbed curl and
 * pkill and a fake llama-server. Nothing real is started, stopped or asked:
 * every child process of the routes is intercepted, fetch is a stub, and the
 * script's planner is a shell loop in a temporary directory.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import childProcess, { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { register, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";

/* The planner's /health, as the test sets it: a status to answer, or null for a refused connection. */
let plannerHealth = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const text = String(url);
  if (text === "http://127.0.0.1:8092/health") {
    if (plannerHealth === null) throw new TypeError("fetch failed");
    return new Response("{}", { status: plannerHealth });
  }
  throw new TypeError(`fetch failed: this test answers only the planner's /health, not ${text}`);
};

/* Every child process a route starts is recorded and never run. */
const calls = [];
const realExecFile = childProcess.execFile;
const realExecFileSync = childProcess.execFileSync;
childProcess.execFile = (command, args, options, callback) => {
  const done = typeof options === "function" ? options : callback;
  if (command !== "bash") {
    done(new Error(`${command} is not run in this test`), "", "");
    return {};
  }
  calls.push({ args, env: options?.env ?? null });
  done(null, "planner brain online", "");
  return {};
};
childProcess.execFileSync = (command) => {
  throw new Error(`${command} is not run in this test`);
};
syncBuiltinESMExports();

after(() => {
  globalThis.fetch = realFetch;
  childProcess.execFile = realExecFile;
  childProcess.execFileSync = realExecFileSync;
  syncBuiltinESMExports();
});

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { createRenderStageJob } = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const planner = await import("@/lib/projects/planner-residency");
/*
 * Main's planner start is the guard's shadow mode. Since active ships as the
 * default (2026-11-24) this file pins shadow through the test seam, so it goes
 * on proving shadow equals main; every override below keeps the pin.
 */
const pinShadow = (overrides) => planner.setPlannerResidencyForTests({ ...(overrides ?? {}), mode: "shadow" });
pinShadow(null);
after(() => planner.setPlannerResidencyForTests(null));
const services = await import("@/lib/system/services");
const { POST: servicePOST } = await import("../app/api/system/service/route.ts");
const { GET: systemGET } = await import("../app/api/system/route.ts");

function withProfile(id) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = id;
  resetRuntimePolicyCache();
  return () => {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  };
}

const post = (body) => servicePOST(new Request("http://cockpit.invalid/api/system/service", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
}));

function settle(id) {
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
}

function queueGpuWork(kind) {
  const id = randomUUID();
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, ?, 'gpu', 'queued', 'p-planner-start-guard', NULL, NULL, '{}', '{}', ?, ?)`,
  ).run(id, kind, now, now);
  return id;
}

/* ------------------------------------------------- 1. the System page */

test("the System page cannot start or restart the planner under a still or a clip; stop still works, and an idle ledger starts it", async () => {
  const restore = withProfile("dgx-spark");
  const clip = createRenderStageJob({ projectId: "p-planner-start-guard", shotId: "s-clip", stage: "clip" });
  try {
    calls.length = 0;
    for (const action of ["start", "restart"]) {
      const response = await post({ id: "planner", action });
      assert.equal(response.status, 409, `${action} is refused while a clip is on the ledger`);
      const body = await response.json();
      assert.equal(body.ok, false);
      assert.match(body.error, /^The planner brain was not started: a still or a clip is rendering or queued/);
      assert.match(body.error, /OOM-kill ComfyUI/);
      assert.equal(body.output, body.error, "the System page's output pane says the same");
    }
    assert.deepEqual(calls, [], "the control script never ran: nothing was started");

    const stop = await post({ id: "planner", action: "stop" });
    assert.equal(stop.status, 200, "releasing memory under a clip is always allowed");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].args[0].endsWith("/brain/planner-server.sh"));
    assert.equal(calls[0].args[1], "--stop");

    const brain = await post({ id: "brain", action: "start" });
    assert.equal(brain.status, 200, "the 4B chat brain is not the planner: unchanged");
    assert.ok(calls[1].args[0].endsWith("/brain/brain-server.sh"));
    assert.equal(calls[1].env, null, "and it is told nothing extra");
  } finally {
    settle(clip.id);
    restore();
  }

  const restoreAgain = withProfile("dgx-spark");
  try {
    calls.length = 0;
    /* The guarded start reads the pool: a healthy one here; tests/planner-start-orchestrator.test.mjs drives a short one. */
    pinShadow({
      readPoolGiB: async () => 100,
      plannerUp: async () => calls.some((call) => call.args[1] === "--start"),
      restartComfyEmpty: async () => {
        throw new Error("a healthy pool never restarts ComfyUI");
      },
    });
    const started = await post({ id: "planner", action: "start" });
    assert.equal(started.status, 200, "with the ledger empty the start goes ahead");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].args[1], "--start");
    assert.equal(calls[0].env.PLANNER_GUARDIAN_CHECKED, "1", "the script is told the guardian already said yes");
  } finally {
    pinShadow(null);
    restoreAgain();
  }
});

/*
 * THE SYSTEM PAGE STARTS THROUGH THE GUARDIAN TOO (2026-11-20). An empty ledger
 * is not an empty pool: the page's start makes the pass's guarded start, so a
 * pool a resident ComfyUI holds is emptied in place inside the heavy slot
 * first, and a start the guardian still cannot make answers 409 with its
 * reason rather than running the script into it.
 */
test("the System page's start empties ComfyUI for the planner when the pool is short, and answers 409 with the guardian's reason when it may not", async () => {
  const restore = withProfile("dgx-spark");
  let pool = 12;
  const restarts = [];
  let restartAnswer = "refused";
  try {
    calls.length = 0;
    pinShadow({
      readPoolGiB: async () => pool,
      plannerUp: async () => calls.some((call) => call.args[1] === "--start"),
      settleWaitMs: 0,
      restartWaitMs: 0,
      restartComfyEmpty: async (purpose, inside) => {
        restarts.push(purpose);
        if (restartAnswer === "refused") return { kind: "refused", reason: "a ComfyUI restart failed at 2026-11-20T21:40:00.000Z, and nothing restarts ComfyUI for 15 minutes after one" };
        pool = 95;
        return { kind: "restarted", record: { id: "r1" }, after: await inside() };
      },
    });
    const held = await post({ id: "planner", action: "start" });
    assert.equal(held.status, 409, "held by the guardian, not a server error");
    const body = await held.json();
    assert.match(body.error, /^The planner brain was not started for the System page: the pool had 12\.0 GiB available after 0 s, and it needs 28 GiB, and ComfyUI was not restarted to empty the pool \(a ComfyUI restart failed at/);
    assert.equal(body.output, body.error);
    assert.deepEqual(calls, [], "the script never ran into a pool the planner does not fit");
    assert.deepEqual(restarts, ["the planner brain (the System page)"]);

    restartAnswer = "restarted";
    const started = await post({ id: "planner", action: "start" });
    assert.equal(started.status, 200);
    assert.match((await started.json()).output, /ComfyUI was restarted empty for it first/);
    assert.equal(restarts.length, 2);
    assert.equal(calls.length, 1, "started once, after the restart");
    assert.equal(calls[0].args[1], "--start");
    assert.equal(calls[0].env.PLANNER_GUARDIAN_CHECKED, "1");
  } finally {
    pinShadow(null);
    restore();
  }
});

test("other GPU work refuses a start from the System page too, with its own reason; off the Spark nothing is refused", async () => {
  const restore = withProfile("dgx-spark");
  const vlm = queueGpuWork("scene-builder-analysis");
  try {
    calls.length = 0;
    const response = await post({ id: "planner", action: "start" });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /GPU work is running or queued, and its 21 GB start waits until the GPU ledger is empty/);
    assert.deepEqual(calls, []);
  } finally {
    restore();
  }
  const offSpark = withProfile("rtx5090");
  try {
    const response = await post({ id: "planner", action: "start" });
    assert.equal(response.status, 200, "the planner is not a service here; the script refuses a non-Spark host itself");
    assert.equal(calls.length, 1);
  } finally {
    settle(vlm);
    offSpark();
  }
});

test("GET /api/system carries the same refusal the script reads, and null when a start is safe", async () => {
  const restore = withProfile("dgx-spark");
  const clip = createRenderStageJob({ projectId: "p-planner-start-guard", shotId: "s-snapshot", stage: "clip" });
  try {
    const busy = await (await systemGET()).json();
    assert.equal(typeof busy.plannerStartRefusal, "string");
    assert.equal(busy.plannerStartRefusal, planner.plannerStartRefusal());
    assert.match(busy.plannerStartRefusal, /a still or a clip is rendering or queued/);
    settle(clip.id);
    const idle = await (await systemGET()).json();
    assert.ok(Object.hasOwn(idle, "plannerStartRefusal"), "present when null, so the script can tell an old cockpit from a yes");
    assert.equal(idle.plannerStartRefusal, null);
  } finally {
    settle(clip.id);
    restore();
  }
});

/* ------------------------------------ 2. residency is the process, not /health */

test("a planner answering 503 while its model maps is up-or-loading, never healthy; a refused connection is neither", async () => {
  const expectations = [[200, true, true], [503, false, true], [500, false, false], [null, false, false]];
  for (const [status, healthy, loading] of expectations) {
    plannerHealth = status;
    assert.equal(await services.serviceHealthy("planner"), healthy, `healthy at ${status}`);
    assert.equal(await services.serviceHealthyOrLoading("planner"), loading, `healthy or loading at ${status}`);
  }
  plannerHealth = null;
  assert.equal(await services.serviceHealthyOrLoading("no-such-service"), false);
});

function fakeProc(processes) {
  const root = mkdtempSync(path.join(os.tmpdir(), "planner-proc-"));
  for (const [pid, argv] of Object.entries(processes)) {
    mkdirSync(path.join(root, pid), { recursive: true });
    if (argv !== null) writeFileSync(path.join(root, pid, "cmdline"), argv.map((arg) => `${arg}\0`).join(""));
  }
  mkdirSync(path.join(root, "self"), { recursive: true });
  return root;
}

test("a llama-server is found by its argv on its port; a shell that merely mentions it is not", async () => {
  const proc = fakeProc({
    101: ["./llama-server", "-m", "/models/planner.gguf", "--host", "127.0.0.1", "--port", "8092", "-c", "65536"],
    102: ["bash", "-c", "./llama-server --port 8090 && pgrep -af 'llama-server.*--port 8090'"],
    103: ["/opt/llama/llama-server", "--port=8093"],
    104: null,
    105: ["python3", "watch.py", "--name", "llama-server", "--port", "8090"],
  });
  try {
    assert.equal(await planner.llamaServerAliveOnPort(8092, proc), true);
    assert.equal(await planner.llamaServerAliveOnPort(8093, proc), true, "--port=<n> counts");
    assert.equal(await planner.llamaServerAliveOnPort(8090, proc), false, "a shell or a watcher naming the server and the port is not a server");
    assert.equal(await planner.llamaServerAliveOnPort(8092, path.join(proc, "missing")), false, "no /proc: nothing is claimed");
  } finally {
    rmSync(proc, { recursive: true, force: true });
  }
});

test("the release's default residency counts a loading /health or a live process, so a starting planner is stopped before a load", async () => {
  const withPlanner = fakeProc({ 201: ["./llama-server", "--port", "8092"] });
  const without = fakeProc({ 202: ["bash", "-c", "echo llama-server --port 8092"] });
  try {
    plannerHealth = null;
    assert.equal(await planner.plannerResident(withPlanner), true, "no /health yet, but its process is alive");
    assert.equal(await planner.plannerResident(without), false);
    plannerHealth = 503;
    assert.equal(await planner.plannerResident(without), true, "/health 503: mapping its model");
    plannerHealth = 200;
    assert.equal(await planner.plannerResident(without), true);
  } finally {
    plannerHealth = null;
    rmSync(withPlanner, { recursive: true, force: true });
    rmSync(without, { recursive: true, force: true });
  }
});

/* ---------------------------------------- 3. the script, run by hand */

const REPO = process.cwd();
const PORT = "18092";

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

/**
 * A host for `brain/planner-server.sh`: curl answers from files (the cockpit's
 * /api/system, the planner's /health), pkill only records, and llama-server is
 * a loop that writes its pid and loads forever, answering /health only when
 * FAKE_PLANNER_HEALTHY=1.
 */
function plannerHost() {
  const root = mkdtempSync(path.join(os.tmpdir(), "planner-start-host-"));
  const bin = path.join(root, "bin");
  const http = path.join(root, "http");
  const brain = path.join(root, "brain");
  const log = path.join(root, "calls.log");
  mkdirSync(http, { recursive: true });
  writeFileSync(log, "");
  const endpointFile = (url) => path.join(http, url.replace(/[^a-zA-Z0-9]/g, "_"));
  executable(path.join(bin, "curl"), `url=""
for a in "$@"; do case "$a" in http*) url="$a" ;; esac; done
printf 'curl %s\\n' "$url" >> "${log}"
f="${http}/$(printf '%s' "$url" | tr -c 'a-zA-Z0-9' '_')"
if [ -f "$f" ]; then cat "$f"; exit 0; fi
exit 7`);
  executable(path.join(bin, "pkill"), `printf 'pkill %s\\n' "$*" >> "${log}"; exit 1`);
  const fakeServer = path.join(brain, "llama-test", "llama-server");
  executable(fakeServer, `echo $$ >> "${path.join(root, "spawns")}"
if [ "\${FAKE_PLANNER_CRASH:-0}" = 1 ]; then
  echo "ggml_cuda_init: found 1 CUDA devices"
  echo "CUDA error: out of memory (fake planner pid $$)"
  echo "  current device: 0, in function ggml_cuda_init at ggml-cuda.cu:262"
  exit 1
fi
if [ "\${FAKE_PLANNER_HEALTHY:-0}" = 1 ]; then echo '{"status":"ok"}' > "${endpointFile(`http://127.0.0.1:${PORT}/health`)}"; fi
while :; do sleep 1; done`);
  writeFileSync(path.join(root, "model.gguf"), "gguf");
  const pidfile = path.join(root, "planner.pid");
  const baseEnv = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: root,
    BRAIN_DIR: brain,
    // Residency behavior is tested here; owned scopes have their separate
    // fully stubbed harness and must never reach this host's user manager.
    BRAIN_OWN_SCOPE: "0",
    LLAMA_TAG: "test",
    PLANNER_MODEL_PATH: path.join(root, "model.gguf"),
    PLANNER_PORT: PORT,
    PLANNER_PIDFILE: pidfile,
    PLANNER_LOG: path.join(root, "planner.log"),
    PLANNER_ALLOW_NON_SPARK: "1",
    PLANNER_START_WAIT_S: "2",
    COCKPIT_URL: "http://cockpit.test",
  };
  const spawned = new Set();
  const host = {
    pidfile,
    fakeServer,
    env: baseEnv,
    cockpit: (body) => writeFileSync(endpointFile("http://cockpit.test/api/system"), typeof body === "string" ? body : JSON.stringify(body)),
    run(args, env = {}) {
      const result = spawnSync("bash", [path.join(REPO, "brain/planner-server.sh"), ...args], { env: { ...baseEnv, ...env }, encoding: "utf8", cwd: REPO, input: "", timeout: 30_000 });
      for (const pid of host.spawns()) spawned.add(pid);
      return result;
    },
    spawns: () => (existsSync(path.join(root, "spawns")) ? readFileSync(path.join(root, "spawns"), "utf8").trim().split("\n").filter(Boolean).map(Number) : []),
    calls: () => readFileSync(log, "utf8"),
    track: (pid) => spawned.add(pid),
    cleanup() {
      for (const pid of spawned) {
        try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
  return host;
}

/** The fake server's crash, as the script quotes it: its first error line, which names its pid. */
const ownError = (pid) => new RegExp(`planner brain exited while starting: CUDA error: out of memory \\(fake planner pid ${pid}\\)`);

/** Gone, or a zombie waiting for its parent: either way it holds no memory. */
async function waitGone(pid, timeoutMs = 5_000) {
  const start = Date.now();
  for (;;) {
    let alive = true;
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      alive = stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
    } catch {
      alive = false;
    }
    if (!alive) return true;
    if (Date.now() - start > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test("the script run by hand refuses a start the cockpit refuses, and starts nothing", () => {
  const host = plannerHost();
  try {
    host.cockpit({ plannerStartRefusal: "The planner brain was not started: a still or a clip is rendering or queued." });
    const result = host.run(["--start"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /The planner brain was not started: a still or a clip is rendering or queued\./);
    assert.deepEqual(host.spawns(), [], "no llama-server was launched");
    assert.match(host.calls(), /curl http:\/\/cockpit\.test\/api\/system/);
  } finally {
    host.cleanup();
  }
});

test("the script refuses when the cockpit does not answer or cannot say, unless the guardian's check is vouched for", async () => {
  const host = plannerHost();
  try {
    const silent = host.run(["--start"]);
    assert.equal(silent.status, 1);
    assert.match(silent.stdout, /could not ask the cockpit at http:\/\/cockpit\.test/);
    assert.deepEqual(host.spawns(), []);

    host.cockpit({ busy: null, services: [] });
    const old = host.run(["--start"]);
    assert.equal(old.status, 1, "a cockpit without the field is not a yes");
    assert.match(old.stdout, /could not ask the cockpit/);
    assert.deepEqual(host.spawns(), []);

    const began = Date.now();
    const vouched = host.run(["--start"], { PLANNER_GUARDIAN_CHECKED: "1", FAKE_PLANNER_HEALTHY: "1" });
    assert.equal(vouched.status, 0, vouched.stdout + vouched.stderr);
    assert.ok(Date.now() - began < 10_000, "the server holds none of the script's pipes: a start from execFile returns when the script does");
    assert.match(vouched.stdout, /planner brain online/);
    assert.equal(host.spawns().length, 1);
    assert.equal((host.calls().match(/cockpit\.test/g) ?? []).length, 2, "the vouched start asked nobody");

    const stop = host.run(["--stop"]);
    assert.match(stop.stdout, /planner brain stopped/);
    assert.ok(await waitGone(host.spawns()[0]), "--stop ends the process it started");
    assert.doesNotMatch(host.calls(), /pkill/, "by its pid, not by a pattern");
  } finally {
    host.cleanup();
  }
});

test("a start that does not come up in time is stopped, never left loading a model nobody watches", async () => {
  const host = plannerHost();
  try {
    host.cockpit({ plannerStartRefusal: null });
    const result = host.run(["--start"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /did not come up within 2s and was stopped/);
    const [pid] = host.spawns();
    assert.ok(pid, "it was launched");
    assert.ok(await waitGone(pid), "and it is gone once the start gives up");
    assert.equal(existsSync(host.pidfile), false);
  } finally {
    host.cleanup();
  }
});

/*
 * 2026-11-20: llama-server died at once in ggml_cuda_init ("CUDA error: out of
 * memory"), and the script polled /health for its whole wait before saying
 * only that it "did not come up". The guardian needs the death, and the
 * reason, at once: it empties ComfyUI and starts once more on it.
 */
test("a start whose server dies while loading is reported at once, with the server's own error, and leaves no pidfile", () => {
  const host = plannerHost();
  try {
    host.cockpit({ plannerStartRefusal: null });
    const began = Date.now();
    const result = host.run(["--start"], { FAKE_PLANNER_CRASH: "1", PLANNER_START_WAIT_S: "25" });
    assert.equal(result.status, 1);
    assert.ok(Date.now() - began < 12_000, `reported before the 25 s wait ran out (took ${Date.now() - began} ms)`);
    assert.match(result.stdout, /^starting planner brain/m, "the launch line the guardian reads as a launch");
    assert.match(result.stdout, /planner brain exited while starting: CUDA error: out of memory/);
    assert.doesNotMatch(result.stdout, /did not come up within/);
    assert.equal(host.spawns().length, 1, "launched once");
    assert.equal(existsSync(host.pidfile), false);
  } finally {
    host.cleanup();
  }
});

/*
 * 2026-11-23: the guardian's retry after a failed start overwrote that start's
 * log, so the first failure's record was gone seconds after it happened. Each
 * start keeps the previous starts' logs as planner.log.1 (the last) and up,
 * and still reports only its own error.
 */
test("each start keeps the previous starts' logs, reports only its own error, and keeps no more than PLANNER_LOG_KEEP", () => {
  const host = plannerHost();
  const logPath = (n) => path.join(path.dirname(host.pidfile), n ? `planner.log.${n}` : "planner.log");
  const pidIn = (file) => Number(/fake planner pid (\d+)/.exec(readFileSync(file, "utf8"))?.[1]);
  try {
    host.cockpit({ plannerStartRefusal: null });
    const env = { FAKE_PLANNER_CRASH: "1", PLANNER_START_WAIT_S: "25", PLANNER_LOG_KEEP: "2" };
    for (let i = 0; i < 4; i += 1) {
      const result = host.run(["--start"], env);
      assert.match(result.stdout, ownError(host.spawns().at(-1)), "each start quotes its own server's error, never a kept one's");
    }
    const spawns = host.spawns();
    assert.equal(spawns.length, 4, "four starts launched");
    assert.equal(pidIn(logPath()), spawns[3], "the log is the last start's");
    assert.equal(pidIn(logPath(1)), spawns[2], "the start before it is kept as .1");
    assert.equal(pidIn(logPath(2)), spawns[1], "and the one before that as .2");
    assert.equal(existsSync(logPath(3)), false, "nothing past PLANNER_LOG_KEEP");

    host.cockpit({ plannerStartRefusal: "The planner brain was not started: a still or a clip is rendering or queued." });
    const refused = host.run(["--start"], env);
    assert.equal(refused.status, 1);
    assert.equal(pidIn(logPath()), spawns[3], "a refused start launches nothing and moves no log");
    assert.equal(pidIn(logPath(1)), spawns[2]);
  } finally {
    host.cleanup();
  }
});

/*
 * Keeping the old logs is a record, never a condition of the start. Under
 * `set -e` a failed move exited before the launch line, which the guardian
 * reads as the script refusing (no retry): a read-only log directory, or two
 * starts moving the same files at once (21 of 80 starts, in 40 simultaneous
 * pairs on the Spark, 2026-11-23). And PLANNER_LOG=/dev/null refused the start
 * (as root it would have renamed the device); a link to it stands in here,
 * since a test must never risk the device itself.
 */
test("keeping the old logs never decides a start: a log that cannot be moved is overwritten as before, and one that is not a regular file is left alone", () => {
  const host = plannerHost();
  const dir = path.join(path.dirname(host.pidfile), "read-only");
  const log = path.join(dir, "planner.log");
  try {
    host.cockpit({ plannerStartRefusal: null });
    mkdirSync(dir);
    writeFileSync(log, "the last start's log\n");
    chmodSync(dir, 0o555);
    const env = { FAKE_PLANNER_CRASH: "1", PLANNER_START_WAIT_S: "25", PLANNER_LOG: log };
    const stuck = host.run(["--start"], env);
    assert.equal(stuck.status, 1);
    assert.match(stuck.stdout, /the last start's log could not be kept; this start overwrites/);
    assert.match(stuck.stdout, /^starting planner brain/m, "launched: the guardian reads a launch, not a refusal");
    assert.match(stuck.stdout, ownError(host.spawns().at(-1)));
    assert.doesNotMatch(stuck.stderr, /mv:|rm:/, "no move error reaches the guardian's output");
    chmodSync(dir, 0o755);

    const discard = path.join(dir, "discarded.log");
    symlinkSync("/dev/null", discard);
    for (const keep of ["5", "0"]) {
      const discarded = host.run(["--start"], { ...env, PLANNER_LOG: discard, PLANNER_LOG_KEEP: keep });
      assert.match(discarded.stdout, /^starting planner brain/m);
      assert.ok(lstatSync(discard).isSymbolicLink(), `PLANNER_LOG_KEEP=${keep}: a log that is not a regular file is never moved or deleted`);
      assert.equal(existsSync(`${discard}.1`), false);
    }
  } finally {
    try { chmodSync(dir, 0o755); } catch { /* never made */ }
    host.cleanup();
  }
});

test("PLANNER_LOG_KEEP is read in decimal, and 0 keeps none", () => {
  const host = plannerHost();
  const logPath = (n) => path.join(path.dirname(host.pidfile), n ? `planner.log.${n}` : "planner.log");
  const pidIn = (file) => Number(/fake planner pid (\d+)/.exec(readFileSync(file, "utf8"))?.[1]);
  try {
    host.cockpit({ plannerStartRefusal: null });
    const env = { FAKE_PLANNER_CRASH: "1", PLANNER_START_WAIT_S: "25" };
    for (let i = 0; i < 2; i += 1) host.run(["--start"], { ...env, PLANNER_LOG_KEEP: "0" });
    assert.equal(pidIn(logPath()), host.spawns()[1]);
    assert.equal(existsSync(logPath(1)), false, "0 keeps none");
    for (let i = 0; i < 3; i += 1) host.run(["--start"], { ...env, PLANNER_LOG_KEEP: "08" });
    const spawns = host.spawns();
    assert.equal(spawns.length, 5);
    assert.equal(pidIn(logPath()), spawns[4]);
    assert.equal(pidIn(logPath(1)), spawns[3]);
    assert.equal(pidIn(logPath(2)), spawns[2], "08 is eight, not an octal error that keeps one");
    assert.equal(pidIn(logPath(3)), spawns[1]);
  } finally {
    host.cleanup();
  }
});

/* Each start moves the old log aside, so `tail -f` would follow the moved file in silence. */
test("--logs follows the log across a start that keeps the old one", async () => {
  const host = plannerHost();
  const env = { FAKE_PLANNER_CRASH: "1", PLANNER_START_WAIT_S: "25" };
  let tail = null;
  let seen = "";
  const shows = async (pid) => {
    const pattern = new RegExp(`fake planner pid ${pid}\\b`);
    for (const end = Date.now() + 5_000; !pattern.test(seen) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
    return pattern.test(seen);
  };
  try {
    host.cockpit({ plannerStartRefusal: null });
    host.run(["--start"], env);
    tail = spawn("bash", [path.join(REPO, "brain/planner-server.sh"), "--logs"], { env: host.env, stdio: ["ignore", "pipe", "ignore"] });
    tail.stdout.on("data", (chunk) => { seen += chunk; });
    assert.ok(await shows(host.spawns()[0]), "it shows the current log");
    host.run(["--start"], env);
    assert.ok(await shows(host.spawns()[1]), `it shows the next start's log, not the moved one's: ${JSON.stringify(seen)}`);
  } finally {
    tail?.kill("SIGKILL");
    host.cleanup();
  }
});

test("a start while the planner is still loading waits for that one instead of launching a second, and stops it if it never answers", async () => {
  const host = plannerHost();
  const loading = spawn("bash", [host.fakeServer, "--port", PORT], { stdio: "ignore" });
  host.track(loading.pid);
  try {
    writeFileSync(host.pidfile, `${loading.pid}\n`);
    for (let i = 0; i < 100 && host.spawns().length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(host.spawns(), [loading.pid], "the loading planner is running");
    const result = host.run(["--start"]);
    assert.match(result.stdout, new RegExp(`already loading on :${PORT} \\(pid ${loading.pid}\\); waiting for it`));
    assert.doesNotMatch(result.stdout, /could not ask the cockpit/, "waiting on a loading planner adds no memory, so it asks nobody");
    assert.deepEqual(host.spawns(), [loading.pid], "no second llama-server");
    assert.equal(result.status, 1);
    assert.ok(await waitGone(loading.pid), "the one that never answered was stopped");
  } finally {
    host.cleanup();
  }
});
