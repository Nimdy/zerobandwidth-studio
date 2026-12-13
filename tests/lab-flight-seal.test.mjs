/**
 * EVERY PROMPT IS SEALED AT SETTLE, BEFORE ANYTHING MAY RESTART COMFYUI
 * (Visualize v2, "before anything" 3; the v1 plan's C2).
 *
 * The idle return to studio and every memory-policy switch restart ComfyUI,
 * and a restart empties the two places ComfyUI keeps its own account of a
 * prompt: /history (status messages on its own clock) and the 300-entry log
 * ring (model loads, the sampler's last bar, "Prompt executed in"). Through
 * the real seal, the real ComfyUI client against a stubbed ComfyUI, the real
 * GPU worker iteration, the real flight route and the isolated database:
 *
 *   1. a seal keeps ComfyUI's history messages with their own timestamps and
 *      ONLY the named kinds of log line inside the prompt's window: not the
 *      previous prompt's, not the next one's, not a custom node's print (its
 *      words, and the prompt text /history carries, are nowhere in the
 *      database); each kept line holds ComfyUI's raw naive time and the UTC it
 *      was read as, with the offset (New York, -240 in September); the torch
 *      allocator series is kept inside the window only;
 *   2. a partial seal (the ring did not answer) is upgraded by a fuller one,
 *      keeping the torch series it took and adding the tail the job's own
 *      final status poll sampled after it (review, 2026-09-27: that one-sample
 *      tail had replaced the whole series); a whole seal is never read again;
 *      a prompt ComfyUI no longer knows is sealed `unavailable` after the
 *      retries, and a later full read upgrades it;
 *   3. the GPU worker reads the prompt's history BEFORE its idle return may
 *      switch ComfyUI's memory mode, after a job that settled AND after one
 *      that threw, and waits for a seal the socket started before it goes
 *      idle;
 *   4. a production Run (not a Lab Run) is served by its Run id through the
 *      flight route, keyed by its prompt id, with the same record states and
 *      its seal;
 *   5. the records that are not a Lab Run's are held to their row budget by
 *      removing the oldest whole records, never a Lab Run's, never a seal;
 *   6. a seal never throws into its callers (review, 2026-09-27): a history
 *      read, a log read or a torch take that throws resolves `skipped` and
 *      reaches the dead letter, the worker's loop still works and goes idle,
 *      and nothing is left as an unhandled rejection; a job the worker can
 *      no longer read back (a corrupt ledger row) goes to the dead letter
 *      instead of out of the loop;
 *   7. the worker's wait is bounded: a history read that never answers holds
 *      the loop for the timeout, then the idle return runs.
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, run, restore):
 *   - keeping every log line in the window fails test 1;
 *   - reading the log time as UTC fails test 1;
 *   - letting a later seal replace a whole one fails test 2 (the short cut
 *     that skips a whole seal, and, for a second writer that landed first,
 *     the WHERE on the upsert, each alone);
 *   - no COALESCE on the torch series fails test 2;
 *   - moving the worker's seal inside the try (so a job that throws is not
 *     sealed) fails test 3, removing it fails test 3 twice, and an idle
 *     return that does not wait for the seals in flight fails it too;
 *   - the flight read keyed by the Run id instead of its prompt id fails test 4;
 *   - pruning Lab Runs' records too fails test 5;
 *   - the first build's COALESCE (the newer read's series over the older)
 *     fails test 2 (one tail bucket where three belong), and keeping only
 *     the first series fails it too (the tail is lost);
 *   - the seal's catch replaced by `finally {}` fails test 6 (the seal
 *     rejects); the worker's job read put back outside the guard fails test 6
 *     (the loop rejects with the ledger row's JSON parse error);
 *   - a flush whose timeout never fires fails test 7 (the loop is still
 *     waiting when the test gives up on it).
 */
process.env.TZ = "America/New_York";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:18199";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { cockpitDb, cockpitDbPath } = await import("@/lib/server/sqlite");
const seal = await import("@/lib/lab/lab-flight-seal-server");
const torch = await import("@/lib/comfy/torch-allocator-watch");
const recorder = await import("@/lib/lab/lab-flight-recorder-server");
const worker = await import("@/lib/projects/render-job-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");
const route = await import("@/app/api/lab/runs/[id]/flight/route");
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

/* A placeholder for what the owner's words would be. Nothing of it may be stored. */
const PRIVATE = "placeholder lantern harbour words";
const START = Date.parse("2026-09-27T02:10:00.000Z");
const END = START + 312_450;

/** ComfyUI's naive local time (datetime.now().isoformat()), in this process's zone (New York). */
function naive(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")}417`;
}

const GREEN = "\u001b[32m";
const RESET = "\u001b[0m";
/** The ring as ComfyUI's logger writes it: colour codes, the level tag, tqdm's carriage returns. */
function ring() {
  return [
    { t: naive(START - 60_000), m: `${GREEN}[INFO]${RESET} Requested to load PreviousModel\n` },
    { t: naive(START - 30_000), m: `${GREEN}[INFO]${RESET} ${GREEN}Prompt executed in 12.00 seconds${RESET}\n` },
    { t: naive(START - 5_000), m: `${GREEN}[INFO]${RESET} got prompt\n` },
    { t: naive(START + 100), m: `${GREEN}[INFO]${RESET} Requested to load LTXAV\n` },
    { t: naive(START + 1_000), m: `${GREEN}[INFO]${RESET} loaded completely; 95367.43 MB usable, 21504.03 MB loaded, full load: True\n` },
    { t: naive(START + 2_000), m: `a custom node printed ${PRIVATE} here\n` },
    { t: naive(START + 40_000), m: "\r100%|██████████| 8/8 [00:34<00:00,  4.30s/it]" },
    { t: naive(START + 40_001), m: "\n" },
    { t: naive(START + 50_000), m: `${GREEN}[INFO]${RESET} Unloaded partially: 1000.00 MB freed, 20504.03 MB remains loaded, 0.00 MB buffer reserved, lowvram patches: 0\n` },
    { t: naive(END + 50), m: `${GREEN}[INFO]${RESET} ${GREEN}Prompt executed in 312.45 seconds${RESET}\n` },
    { t: naive(END + 3_000), m: `${GREEN}[INFO]${RESET} got prompt\n` },
    { t: naive(END + 4_000), m: `${GREEN}[INFO]${RESET} Requested to load NextModel\n` },
  ];
}

function history(promptId, { terminal = "execution_success" } = {}) {
  return {
    [promptId]: {
      prompt: [1, promptId, { 1007: { class_type: "CLIPTextEncode", inputs: { text: PRIVATE } } }, {}, ["1030"]],
      outputs: {},
      status: {
        status_str: terminal === "execution_success" ? "success" : "error",
        completed: terminal === "execution_success",
        messages: [
          ["execution_start", { prompt_id: promptId, timestamp: START }],
          ["execution_cached", { nodes: ["1009", "1011"], prompt_id: promptId, timestamp: START + 5 }],
          terminal === "execution_success"
            ? ["execution_success", { prompt_id: promptId, timestamp: END }]
            : ["execution_error", { prompt_id: promptId, node_id: "1111", node_type: "SamplerCustomAdvanced", exception_type: "torch.OutOfMemoryError", exception_message: "CUDA out of memory.", traceback: ["x"], timestamp: END }],
        ],
      },
    },
  };
}

function sampleTorch(promptId) {
  const device = (reserved, active) => ({ name: "cuda:0 NVIDIA GB10", torch_vram_total: reserved * 1_048_576, torch_vram_free: (reserved - active) * 1_048_576 });
  torch.recordTorchAllocatorSample(promptId, device(100, 50), START - 20_000);
  torch.recordTorchAllocatorSample(promptId, device(31_000, 22_000), START + 10_000);
  torch.recordTorchAllocatorSample(promptId, device(36_500, 29_750), START + 100_000);
  torch.recordTorchAllocatorSample(promptId, device(200, 80), END + 30_000);
}

const sealRow = (promptId) => cockpitDb().prepare("SELECT * FROM lab_run_flight_seals WHERE prompt_id = ?").get(promptId);
const noWait = { wait: async () => undefined };

function databaseBytes() {
  return Buffer.concat([cockpitDbPath(), `${cockpitDbPath()}-wal`].filter((file) => { try { return statSync(file).isFile(); } catch { return false; } }).map((file) => readFileSync(file)));
}

test("a seal keeps ComfyUI's own timestamps and only the named log lines of the prompt's window, times raw and read, with the torch series inside the window", async () => {
  const promptId = randomUUID();
  sampleTorch(promptId);
  const result = await seal.sealFlightPrompt(promptId, "socket-end", {
    ...noWait,
    now: () => END + 1_000, // sealed at settle, in September: the offset is the one in force then, not today's
    readHistory: async () => history(promptId),
    readLogRing: async () => ring(),
  });
  assert.equal(result.outcome, "sealed", JSON.stringify(result.notes));
  const row = sealRow(promptId);
  assert.equal(row.history_status, "success");
  const messages = JSON.parse(row.history_json);
  assert.deepEqual(messages.map((message) => [message.type, message.timestamp]), [["execution_start", START], ["execution_cached", START + 5], ["execution_success", END]], "ComfyUI's own clock");
  assert.deepEqual(messages[1].nodes, ["1009", "1011"]);
  const log = JSON.parse(row.log_json);
  assert.deepEqual(log.map((line) => line.kind), ["load-requested", "loaded", "progress-complete", "unloaded", "prompt-executed"]);
  assert.equal(log[0].line, "Requested to load LTXAV", "colours and the level tag removed");
  assert.equal(log[2].line, "100%|██████████| 8/8 [00:34<00:00,  4.30s/it]");
  assert.equal(log.at(-1).line, "Prompt executed in 312.45 seconds");
  assert.equal(log[0].t, naive(START + 100), "ComfyUI's naive time as it wrote it");
  assert.equal(log[0].tMs, START + 100, "and the UTC it was read as, microseconds cut");
  assert.equal(row.log_offset_minutes, -240, "New York in September");
  assert.match(row.log_basis, /UTC-04:00/);
  assert.match(row.log_basis, /1 other line\(s\) in the window were dropped unread/);
  const series = JSON.parse(row.torch_json);
  assert.equal(series.buckets.length, 2, "the two samples inside the window");
  assert.equal(series.bucketsOutsideWindow, 2, "one taken while it waited, one after");
  assert.deepEqual(series.buckets.map((bucket) => [bucket.reservedMaxMb, bucket.activeMaxMb]), [[31_000, 22_000], [36_500, 29_750]]);
  assert.match(series.scope, /current values sampled/);
  assert.deepEqual(JSON.parse(row.notes_json), []);
  const bytes = databaseBytes();
  assert.equal(bytes.includes(Buffer.from("Prompt executed in 312.45 seconds")), true, "the search sees kept lines");
  assert.equal(bytes.includes(Buffer.from(PRIVATE)), false, "a custom node's print and /history's prompt are nowhere in the database");
  assert.equal(bytes.includes(Buffer.from("NextModel")), false, "the next prompt's lines are not this one's");
  assert.equal(bytes.includes(Buffer.from("PreviousModel")), false, "nor the previous prompt's");
});

test("a partial seal is upgraded by a fuller read and keeps its torch series; a whole seal is never read again; a prompt ComfyUI forgot is unavailable, then upgraded", async () => {
  const promptId = randomUUID();
  sampleTorch(promptId);
  const partial = await seal.sealFlightPrompt(promptId, "socket-end", { ...noWait, readHistory: async () => history(promptId), readLogRing: async () => null });
  assert.equal(partial.outcome, "partial");
  assert.match(sealRow(promptId).notes_json, /log ring did not answer/);
  assert.ok(sealRow(promptId).torch_json, "the torch series was taken with the partial seal");
  /* The job's own final status poll samples AFTER the socket's seal took the series: a one-sample tail for the same prompt. */
  const device = (reserved, active) => ({ name: "cuda:0 NVIDIA GB10", torch_vram_total: reserved * 1_048_576, torch_vram_free: (reserved - active) * 1_048_576 });
  torch.recordTorchAllocatorSample(promptId, device(210, 90), END + 1_500);
  const full = await seal.sealFlightPrompt(promptId, "worker-settle", { ...noWait, readHistory: async () => history(promptId), readLogRing: async () => ring() });
  assert.equal(full.outcome, "sealed");
  const row = sealRow(promptId);
  assert.equal(row.trigger, "worker-settle");
  const upgraded = JSON.parse(row.torch_json);
  assert.deepEqual(upgraded.buckets.map((bucket) => [bucket.reservedMaxMb, bucket.activeMaxMb]), [[31_000, 22_000], [36_500, 29_750], [210, 90]],
    "the series taken the first time survives the upgrade, and the tail sampled after it is added in time order");
  assert.equal(upgraded.samples, 5, "four samples in the first take, one in the second");
  assert.equal(upgraded.bucketsOutsideWindow, 2, "the first read's two buckets outside the window are still counted");
  let reads = 0;
  const again = await seal.sealFlightPrompt(promptId, "worker-settle", { ...noWait, readHistory: async () => { reads += 1; return {}; }, readLogRing: async () => { reads += 1; return []; } });
  assert.equal(again.outcome, "already-sealed");
  assert.equal(reads, 0, "a whole seal is not read again");
  assert.deepEqual(sealRow(promptId), row, "and not written");

  const forgotten = randomUUID();
  let attempts = 0;
  const unavailable = await seal.sealFlightPrompt(forgotten, "worker-settle", { ...noWait, readHistory: async () => { attempts += 1; return {}; }, readLogRing: async () => ring() });
  assert.equal(unavailable.outcome, "unavailable");
  assert.equal(attempts, 4, "history is asked four times: it is written just after the socket says the prompt ended");
  assert.match(sealRow(forgotten).notes_json, /holds no entry for this prompt/);
  const later = await seal.sealFlightPrompt(forgotten, "socket-end", { ...noWait, readHistory: async () => history(forgotten, { terminal: "execution_error" }), readLogRing: async () => ring() });
  assert.equal(later.outcome, "sealed");
  const failed = JSON.parse(sealRow(forgotten).history_json).at(-1);
  assert.deepEqual([failed.type, failed.nodeId, failed.exceptionType], ["execution_error", "1111", "torch.OutOfMemoryError"]);
  assert.equal(sealRow(forgotten).history_status, "error");

  /* A race: another writer (a second process) seals the prompt whole while this read is still out; this partial read must not replace it. */
  const raced = randomUUID();
  const partialAfterWhole = await seal.sealFlightPrompt(raced, "socket-end", {
    ...noWait,
    readHistory: async () => {
      cockpitDb().prepare(
        `INSERT INTO lab_run_flight_seals (prompt_id, sealed_at, trigger, outcome, history_status, history_json, log_json, notes_json)
         VALUES (?, ?, 'worker-settle', 'sealed', 'success', '[]', '[]', '[]')`,
      ).run(raced, new Date().toISOString());
      return history(raced);
    },
    readLogRing: async () => null,
  });
  assert.equal(partialAfterWhole.outcome, "partial", "this read found no ring");
  assert.deepEqual([sealRow(raced).outcome, sealRow(raced).trigger], ["sealed", "worker-settle"], "the whole seal another writer landed first stands");
});

/* A ComfyUI that answers only what the seal asks, and writes each ask into the order. */
function stubComfy(order, promptIds) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url.pathname.startsWith("/history/")) {
      const id = url.pathname.slice("/history/".length);
      order.push(`history:${id}`);
      return json(promptIds.includes(id) ? history(id) : {});
    }
    if (url.pathname === "/internal/logs/raw") {
      order.push("logs");
      return json({ entries: ring(), size: { cols: 80, rows: 24 } });
    }
    throw new TypeError(`fetch failed: this ComfyUI does not answer ${url.pathname}`);
  };
  return () => { globalThis.fetch = realFetch; };
}

async function iterate(order, job, run) {
  let claimed = false;
  const overrides = {
    reconcile: async () => undefined,
    vramClaimable: async () => true,
    claim: () => { if (claimed) return null; claimed = true; return job; },
    listActive: () => [],
    run: async () => { order.push("run"); await run(); },
    wait: async () => undefined,
    deadLetter: () => undefined,
    settleIdleMemoryPolicy: async () => { order.push("switch"); return false; },
  };
  assert.equal(await worker.runGpuWorkerIteration(9, overrides), "worked");
  assert.equal(await worker.runGpuWorkerIteration(9, overrides), "idle");
}

test("the GPU worker reads the prompt's history before its idle return may restart ComfyUI, after a job that settled and after one that threw", async () => {
  for (const outcome of ["settled", "threw"]) {
    const promptId = randomUUID();
    const order = [];
    const restore = stubComfy(order, [promptId]);
    try {
      await iterate(order, { id: randomUUID(), promptId, kind: "workflow-package", jobClass: "gpu" }, async () => {
        if (outcome === "threw") throw new Error("the job failed after ComfyUI ran its prompt");
      });
    } finally {
      restore();
    }
    const read = order.indexOf(`history:${promptId}`);
    assert.ok(read > order.indexOf("run"), `${outcome}: the seal follows the job (${order})`);
    assert.ok(read >= 0 && read < order.indexOf("switch"), `${outcome}: history is read before the idle return (${order})`);
    assert.ok(order.indexOf("logs") < order.indexOf("switch"), `${outcome}: and the log ring`);
    assert.equal(sealRow(promptId).outcome, "sealed", outcome);
  }
});

test("going idle, the worker waits for a seal the socket started before it may restart ComfyUI", async () => {
  const promptId = randomUUID();
  const order = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url.pathname === `/history/${promptId}`) {
      /* ComfyUI answers slowly: the idle iteration begins while the read is out. */
      await new Promise((resolve) => setTimeout(resolve, 60));
      order.push("history");
      return json(history(promptId));
    }
    if (url.pathname === "/internal/logs/raw") {
      order.push("logs");
      return json({ entries: ring() });
    }
    throw new TypeError(`fetch failed: ${url.pathname}`);
  };
  try {
    const socketSeal = seal.sealFlightPrompt(promptId, "socket-end");
    const result = await worker.runGpuWorkerIteration(9, {
      reconcile: async () => undefined,
      vramClaimable: async () => true,
      claim: () => null,
      listActive: () => [],
      wait: async () => undefined,
      deadLetter: () => undefined,
      settleIdleMemoryPolicy: async () => { order.push("switch"); return false; },
    });
    assert.equal(result, "idle");
    await socketSeal;
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(order, ["history", "logs", "switch"], "the seal's reads finished before the switch");
  assert.equal(sealRow(promptId).outcome, "sealed");
});

test("a seal never throws into its callers: a read that throws is skipped and dead-lettered, and the worker's loop goes on", async () => {
  const letters = [];
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    seal.setLabFlightSealDeadLetter((site, error) => letters.push([site, error instanceof Error ? error.message : String(error)]));
    const failures = {
      history: { readHistory: async () => { throw new Error("history refused"); }, readLogRing: async () => ring() },
      ring: { readHistory: async (id) => history(id), readLogRing: async () => { throw new Error("ring refused"); } },
      torch: { readHistory: async (id) => history(id), readLogRing: async () => ring(), takeTorchSeries: () => { throw new Error("torch refused"); } },
    };
    for (const [name, overrides] of Object.entries(failures)) {
      const promptId = randomUUID();
      const result = await seal.sealFlightPrompt(promptId, "socket-end", { ...noWait, ...overrides });
      assert.equal(result.outcome, "skipped", `${name}: resolved, not thrown`);
      assert.deepEqual(result.notes, [`${name} refused`]);
      assert.deepEqual(letters.at(-1), ["lab-flight.seal", `${name} refused`], `${name}: reached the dead letter`);
      assert.equal(sealRow(promptId), undefined, `${name}: nothing half-written`);
    }

    /* The worker's own path: a seal that fails after a job, and again going idle. */
    const promptId = randomUUID();
    const order = [];
    let claimed = false;
    const overrides = {
      reconcile: async () => undefined,
      vramClaimable: async () => true,
      claim: () => { if (claimed) return null; claimed = true; return { id: randomUUID(), promptId, kind: "workflow-package", jobClass: "gpu" }; },
      listActive: () => [],
      run: async () => { order.push("run"); },
      wait: async () => undefined,
      deadLetter: () => undefined,
      settleIdleMemoryPolicy: async () => { order.push("switch"); return false; },
      sealFlights: (job) => seal.settleFlightSeals(job ? [job.promptId] : [], { overrides: { ...noWait, ...failures.history } }),
    };
    assert.equal(await worker.runGpuWorkerIteration(9, overrides), "worked");
    assert.equal(await worker.runGpuWorkerIteration(9, overrides), "idle");
    assert.deepEqual(order, ["run", "switch"]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, [], "no seal was left as an unhandled rejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
    seal.setLabFlightSealDeadLetter(null);
  }
});

test("a job the worker cannot read back goes to the dead letter, not out of the loop", async () => {
  const { telemetryDeadLetterReport } = await import("@/lib/qa/intelligence");
  const runJob = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: `seal-corrupt-${randomUUID()}`,
    payload: {
      contractVersion: 1, evidenceEpoch: "lab-flight-seal:test",
      resource: { type: "item", id: "seal-corrupt", sourceSnapshot: {}, sourceSha256: "b".repeat(64) },
      intent: {}, recipe: { id: "fixture-recipe", version: "1" },
      package: { artifactId: "z-image-turbo", expectedRevisionId: `z-image-turbo@sha256:${"b".repeat(64)}` },
      bindings: [], engine: "z-image", output: { role: "generated-image", mediaKind: "image", cardinality: "one" },
    },
    initialize(job) { initializeGenerationReceipt({ runId: job.id, evidenceEpoch: "lab-flight-seal:test" }); },
  });
  const before = telemetryDeadLetterReport()["lab-flight.settle"]?.count ?? 0;
  const job = jobs.getJob(runJob.id);
  cockpitDb().prepare("UPDATE cockpit_jobs SET result_json = '{not json' WHERE id = ?").run(runJob.id);
  const order = [];
  let claimed = false;
  const overrides = {
    reconcile: async () => undefined,
    vramClaimable: async () => true,
    claim: () => { if (claimed) return null; claimed = true; return job; },
    listActive: () => [],
    run: async () => { order.push("run"); },
    wait: async () => undefined,
    deadLetter: () => undefined,
    settleIdleMemoryPolicy: async () => { order.push("switch"); return false; },
  };
  try {
    /* The worker's own sealFlights: it reads the job back from the ledger, and that read throws. */
    assert.equal(await worker.runGpuWorkerIteration(9, overrides), "worked");
    assert.equal(await worker.runGpuWorkerIteration(9, overrides), "idle");
  } finally {
    cockpitDb().prepare("UPDATE cockpit_jobs SET result_json = '{}' WHERE id = ?").run(runJob.id);
  }
  assert.deepEqual(order, ["run", "switch"]);
  assert.equal(telemetryDeadLetterReport()["lab-flight.settle"]?.count, before + 1, "the failed read reached the dead letter");
});

test("the worker's wait for a seal is bounded: a history read that never answers holds the loop for the timeout, then the idle return runs", async () => {
  const promptId = randomUUID();
  let answer;
  const pending = new Promise((resolve) => { answer = resolve; });
  const order = [];
  const overrides = {
    reconcile: async () => undefined,
    vramClaimable: async () => true,
    claim: () => null,
    listActive: () => [],
    wait: async () => undefined,
    deadLetter: () => undefined,
    settleIdleMemoryPolicy: async () => { order.push("switch"); return false; },
    sealFlights: () => seal.settleFlightSeals([promptId], { timeoutMs: 50, overrides: { ...noWait, readHistory: () => pending, readLogRing: async () => ring() } }),
  };
  try {
    const started = Date.now();
    const outcome = await Promise.race([
      worker.runGpuWorkerIteration(9, overrides),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 3_000)),
    ]);
    assert.equal(outcome, "idle", "the loop went on without the seal");
    assert.ok(Date.now() - started < 2_000, `held ${Date.now() - started} ms for a 50 ms bound`);
    assert.deepEqual(order, ["switch"]);
  } finally {
    /* Let the stuck read finish, so no later flush in this file waits on it. */
    answer({});
    await seal.sealFlightPrompt(promptId, "worker-settle");
  }
});

function admitLab(seed) {
  const fork = packages.LTX25_LAB_I2V_PACKAGE_ID;
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === fork);
  return sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 1, g: 2, b: seed % 255 } } }).png().toBuffer()
    .then((bytes) => inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png"))
    .then((start) => lab.admitLabRuns(contract.parseLabRunRequest({
      mode: "i2v", packageId: fork, expectedRevision: `${entry.id}@sha256:${entry.expectedRawSha256}`, prompt: "a placeholder prompt for a seal fixture", inputs: [start.sha256],
      slotValues: { width: 1920, height: 1088, durationSeconds: 5, fps: 24 }, seeds: [seed],
    }), { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" }))
    .then(([run]) => run.runId);
}

test("a production Run is served by its Run id, keyed by its prompt id, with the same record states and its seal", async () => {
  const runJob = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: `seal-item-${randomUUID()}`,
    payload: {
      contractVersion: 1, evidenceEpoch: "lab-flight-seal:test",
      resource: { type: "item", id: "seal-item", sourceSnapshot: {}, sourceSha256: "a".repeat(64) },
      intent: {}, recipe: { id: "fixture-recipe", version: "1" },
      package: { artifactId: "z-image-turbo", expectedRevisionId: `z-image-turbo@sha256:${"a".repeat(64)}` },
      bindings: [], engine: "z-image", output: { role: "generated-image", mediaKind: "image", cardinality: "one" },
    },
    initialize(job) { initializeGenerationReceipt({ runId: job.id, evidenceEpoch: "lab-flight-seal:test" }); },
  });
  /* The Run's prompt is not its id here, to prove the read follows cockpit_jobs.prompt_id. */
  const promptId = randomUUID();
  cockpitDb().prepare("UPDATE cockpit_jobs SET prompt_id = ? WHERE id = ?").run(promptId, runJob.id);
  const message = (type, data) => recorder.recordLabFlightMessage({ type, data: { prompt_id: promptId, ...data } }, START + (data.at ?? 0));
  message("execution_start", { timestamp: START });
  message("executing", { node: "1", at: 10 });
  message("progress", { node: "1", value: 1, max: 2, at: 500 });
  message("progress", { node: "1", value: 2, max: 2, at: 900 });
  message("execution_success", { timestamp: END, at: 1_000 });
  await seal.sealFlightPrompt(promptId, "socket-end", { ...noWait, readHistory: async () => history(promptId), readLogRing: async () => ring() });

  const response = await route.GET(new Request(`http://cockpit.test/api/lab/runs/${runJob.id}/flight`), { params: Promise.resolve({ id: runJob.id }) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.runKind, "production");
  assert.equal(body.runId, runJob.id);
  assert.equal(body.promptId, promptId);
  assert.equal(body.source, "live");
  assert.equal(body.projection.outcome, "success");
  assert.deepEqual(body.projection.spans.find((span) => span.nodeId === "1").steps.map((step) => step.tMs), [500, 900], "each step at its own time from the prompt's start");
  assert.ok(["sealed", "incomplete"].includes(body.record), "the same record states as a Lab Run's");
  assert.equal(body.seal.outcome, "sealed");
  assert.equal(body.seal.log.at(-1).kind, "prompt-executed");
  assert.match(body.seal.provenance, /before anything could restart it/);
  assert.equal((await route.GET(new Request("http://cockpit.test/x"), { params: Promise.resolve({ id: randomUUID() }) })).status, 404);
});

test("the records that are not a Lab Run's keep to their row budget: the oldest whole records go, never a Lab Run's, never a seal", async () => {
  const labRun = await admitLab(311);
  const others = [randomUUID(), randomUUID(), randomUUID()];
  const write = (promptId, base) => {
    for (let index = 0; index < 10; index += 1) recorder.recordLabFlightMessage({ type: "progress", data: { prompt_id: promptId, node: "1", value: index, max: 10 } }, base + index);
  };
  write(labRun, 1_000);
  others.forEach((promptId, index) => write(promptId, 10_000 + index * 1_000));
  await seal.sealFlightPrompt(others[0], "worker-settle", { ...noWait, readHistory: async () => history(others[0]), readLogRing: async () => ring() });
  const rows = (promptId) => cockpitDb().prepare("SELECT COUNT(*) AS n FROM lab_run_flight_events WHERE run_id = ?").get(promptId).n;
  const outside = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM lab_run_flight_events WHERE run_id NOT IN (SELECT run_id FROM lab_runs)").get().n;
  const budget = outside() - 5;
  const pruned = recorder.pruneFlightRecordBudget(Date.now(), { force: true, budget });
  assert.equal(pruned.prompts, 1, "one whole record was enough to go under 90% of the budget");
  assert.equal(rows(others[0]), 0, "the oldest record that is not a Lab Run's");
  assert.deepEqual([rows(others[1]), rows(others[2])], [10, 10], "the newer ones are whole");
  assert.equal(rows(labRun), 10, "the Lab Run's record, older than all of them, is never removed");
  assert.equal(sealRow(others[0]).outcome, "sealed", "and the pruned prompt's seal is kept");
  assert.equal(recorder.pruneFlightRecordBudget(Date.now(), { budget }).checked, false, "checked at most every ten minutes unless forced");
  process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
});
