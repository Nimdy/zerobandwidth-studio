/**
 * THE POOL (Visualize v2 row 12, merged with "Who Holds the Box"): one ledger
 * of the Spark's unified memory, by owner, second by second, over a chosen
 * window, from the counters the cockpit recorded. Through the real routes (the
 * journal and memwatch imports' POSTs to seed, the pool's GET to read) against
 * the isolated database, on fixtures in the Spark's exact shapes with
 * invented numbers; the flight seal and the Run rows are inserted as their
 * writers store them.
 *
 * Held here:
 *   1. the ledger's own self-test passes, and its checks CAN fail: a
 *      partition that counts torch active twice is refused by the partition
 *      check, and the same double count fails the closure check on the known
 *      column; an open second is drawn as read, never clamped;
 *   2. a counter stands for the seconds within 1.5 s of its sample and no
 *      further (a gap, never an interpolation); a merged torch bucket stands
 *      for its span and says so; a pixel with several seconds shows ONE of
 *      them (an open one first, else the least MemAvailable), never an average;
 *      ComfyUI's log lines become pins with nothing invented; the readout has
 *      five rows whatever the second;
 *   3. the route: windows are Runs with a torch series or a memwatch log, and
 *      whole memwatch logs, the default the newest torch Run; a memwatch
 *      second closes on MemTotal with the remainder UNATTRIBUTED, passes it as
 *      ACCOUNTING OPEN, or is a gap; a torch-only second is NOT READ, never
 *      unattributed; MemTotal is read only on the DGX Spark profile and is
 *      refused when a reading on record exceeds it; a malformed window is a
 *      400, an unknown one falls back to the default and says so; no Run's
 *      words reach the answer; the route only reads;
 *   4. the page: the Pool sends GETs only (one per window), opens on the worst
 *      second, withholds its columns when the ledger fails its self-test, holds
 *      no box that scrolls itself, and its chart's height never depends on the
 *      data or the width;
 *   5. the link: &view=pool&window= opens the Pool on a window, and nothing
 *      else does;
 *   6. the hypothesis card is built from the evidence's numbers only and is
 *      labelled a hypothesis, never a finding; two medians are called alike
 *      only within its declared tolerance, else it says how far apart;
 *   7. the drawing: MemAvailable hangs from MemTotal in every second, so in an
 *      ACCOUNTING OPEN second a floor it cleared reads as cleared (its lower
 *      edge below the floor's line, read off a recording 2D context), and the
 *      stretch both claim is its own translucent band over the two; the
 *      drawing's known answers are in the self-test the page withholds on.
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, this file and
 * tests/machine-deaths.test.mjs run, restore; all eighteen went red, each
 * restored):
 *   - an open second clamped into closed (residual < 0 never open) fails 1,
 *     2, 3 and the page test, and the ledger's self-test;
 *   - the remainder always UNATTRIBUTED, MemAvailable read or not, fails 1-3;
 *   - a reading held however far from its sample (no 1.5 s hold) fails 1-3;
 *   - the partition check never refusing fails 1 (the self-test's double
 *     count), and the route and page tests through the self-test;
 *   - the closure check always passing fails 1 the same way;
 *   - a pixel showing its first second instead of the worst fails 2;
 *   - MemTotal read off the DGX Spark profile too fails 3 (rtx5090);
 *   - no refusal of a total the records exceed fails 3;
 *   - a Run's payload carried into its lane fails 3 (its prompt reaches the
 *     answer);
 *   - the page drawing a ledger that failed its self-test fails 4;
 *   - the text-encoder line written with no load on record fails 6;
 *   - &view=pool alone opening Machine mode fails 5;
 *   - the Pool's reader imported by a publishable route (the flight route)
 *     fails tests/machine-deaths.test.mjs's importer test;
 *   - a malformed window passed through (no 400) fails 3;
 *   - an unknown window shown silently (no refusal) fails 3;
 *   - a merged torch bucket not said to be one fails 1-3;
 *   - the Pool view also reading the deaths fails 4 (two GETs);
 *   - the chart's height taken from its kills fails the height test.
 * And after the 2026-09-27 review (the same harness; eight more, each red,
 * each restored):
 *   - poolDrawnBands stacking MemAvailable on the owners (the old drawing)
 *     fails 3, the page's open-second test and 7 (the self-test fails);
 *   - the chart drawing the ledger's segments instead fails 7;
 *   - the overlap painted from MemTotal to the column top (the old opaque
 *     overlay) fails 3, the page test and 7;
 *   - the route's self-test without the drawing's checks fails 3;
 *   - the scale's top taken from the segments fails 7;
 *   - two medians always called alike, the tolerance's edge exclusive, and
 *     the comparison always offered toward the hypothesis each fail 6.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { cockpitDb } = await import("@/lib/server/sqlite");
const journalRoute = await import("@/app/api/system/host-logs/journal/route");
const memwatchRoute = await import("@/app/api/system/host-logs/memwatch/route");
const poolRoute = await import("@/app/api/system/host-logs/pool/route");
const poolServer = await import("@/lib/system/pool-ledger-server");
const ledger = await import("@/lib/system/pool-ledger");
const { POOL_RESEMBLANCE_TOLERANCE, gemmaHypothesisCard, poolMedianComparison } = await import("@/lib/system/pool-view");
const chart = await import("@/lib/lab/viz/pool-chart");
const { parseVisualizeLink, visualizeHref } = await import("@/lib/lab/viz/viz-link");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { NextRequest } = await import("next/server.js");

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const SECRET = "placeholder lantern harbour prompt";

/* ------------------------------------------------------------ fixtures */

const MEMINFO = (totalKb) => `MemTotal:       ${totalKb} kB\nMemFree:         1000000 kB\nMemAvailable:   50000000 kB\nSwapTotal:       4000000 kB\nSwapFree:        4000000 kB\n`;
const TOTAL_KB = 104_857_600; /* 102,400 MiB, invented */
const TOTAL_MB = 102_400;

function useSpark(totalKb = TOTAL_KB) {
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  poolServer.setPoolMeminfoReader(() => MEMINFO(totalKb));
}

function use5090() {
  process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
  resetRuntimePolicyCache();
}

const HOST = "spark-test";
const UNIT = "zb-comfy.service";
const JOURNAL = [
  `2026-09-26T13:00:00.000000-04:00 ${HOST} systemd[2167]: Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`,
  "",
].join("\n");

/* New York wall time, no date: a closed second, an open one, the process gone, then a 6 s gap. */
const MEMWATCH = [
  "14:00:00 60000 4000 4242 20000 0",
  "14:00:02 30000 4000 4242 80000 0",
  "14:00:04 50000 4000 4242  ",
  "14:00:10 50000 4000 4242 20000 0",
  "",
].join("\n");
const MEMWATCH_SOURCE = "fixture-memwatch.log";
const MEMWATCH_MTIME_S = Date.parse("2026-09-26T18:00:10.500Z") / 1000;

const RUN_MEM = "b2000000-0000-4000-8000-000000000001";
const RUN_TORCH = "b2000000-0000-4000-8000-000000000002";

/* A shot's clip Run, as the render stage stores it (the flight seal keys every prompt by its Run id). */
function insertJob({ id, startedAt, finishedAt, packageId, result }) {
  const payload = { stage: "clip", prompt: SECRET, referenceSnapshot: { rawPrompt: SECRET, intent: { runEvidence: { currentInputs: { workflowPackage: { artifactId: packageId, revisionId: `${packageId}@sha256:0` }, bindings: { prompt: SECRET } } } } } };
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at, started_at, finished_at)
     VALUES (?, 'render-stage', 'gpu', 'succeeded', 'p-pool', 's-pool', 'clip', ?, ?, ?, ?, ?, ?)`,
  ).run(id, JSON.stringify(payload), JSON.stringify(result), startedAt, finishedAt, startedAt, finishedAt);
}

function insertTelemetry({ id, gpu, at }) {
  cockpitDb().prepare(
    `INSERT INTO telemetry_render_attempts (id, job_id, kind, status, context_json, created_at, updated_at, started_at, finished_at)
     VALUES (?, ?, 'workflow-package-lab-run', 'succeeded', ?, ?, ?, ?, ?)`,
  ).run(id, id, JSON.stringify({ gpu: { peakScope: "box-wide", memorySamples: 10, ...gpu } }), at, at, at, at);
}

const ms = (iso) => Date.parse(iso);
const TORCH = {
  scope: "torch allocator (fixture)",
  clock: "cockpit",
  device: "cuda:0 fixture",
  samples: 6,
  halvings: 0,
  window: "fixture",
  bucketsOutsideWindow: 0,
  buckets: [
    { t0Ms: ms("2026-09-27T20:00:00.000Z"), t1Ms: ms("2026-09-27T20:00:00.000Z"), samples: 1, reservedMinMb: 1000, reservedMaxMb: 1000, activeMinMb: 900, activeMaxMb: 900 },
    { t0Ms: ms("2026-09-27T20:00:02.000Z"), t1Ms: ms("2026-09-27T20:00:02.000Z"), samples: 1, reservedMinMb: 30000, reservedMaxMb: 30000, activeMinMb: 25000, activeMaxMb: 25000 },
    { t0Ms: ms("2026-09-27T20:00:04.000Z"), t1Ms: ms("2026-09-27T20:00:04.000Z"), samples: 1, reservedMinMb: 30000, reservedMaxMb: 30000, activeMinMb: 29000, activeMaxMb: 29000 },
    { t0Ms: ms("2026-09-27T20:00:06.000Z"), t1Ms: ms("2026-09-27T20:00:10.000Z"), samples: 3, reservedMinMb: 44000, reservedMaxMb: 45000, activeMinMb: 43000, activeMaxMb: 44000 },
  ],
};
const LOG = [
  { t: "2026-09-27T16:00:01.000000", tMs: ms("2026-09-27T20:00:01.000Z"), kind: "load-requested", line: "Requested to load LTXAVTEModel_" },
  { t: "2026-09-27T16:00:01.050000", tMs: ms("2026-09-27T20:00:01.050Z"), kind: "loaded", line: "loaded completely;  14613.55 MB loaded, full load: True" },
  { t: "2026-09-27T16:00:05.000000", tMs: ms("2026-09-27T20:00:05.000Z"), kind: "progress-complete", line: "100%|██████████| 8/8 [00:34<00:00,  4.29s/it]" },
  { t: "2026-09-27T16:00:05.000100", tMs: ms("2026-09-27T20:00:05.000Z"), kind: "progress-complete", line: "100%|██████████| 8/8 [00:34<00:00,  4.29s/it]" },
  { t: "2026-09-27T16:00:11.000000", tMs: ms("2026-09-27T20:00:11.000Z"), kind: "prompt-executed", line: "Prompt executed in 12.50 seconds" },
];

let seeded = false;
async function seed() {
  if (seeded) return;
  const post = (route, query, body) => route.POST(new NextRequest(`http://cockpit.test/api/system/host-logs/x?${new URLSearchParams(query)}`, { method: "POST", body, headers: { "content-type": "text/plain" } }));
  assert.equal((await post(journalRoute, {}, JOURNAL)).status, 201);
  assert.equal((await post(memwatchRoute, { source: MEMWATCH_SOURCE, modified: String(MEMWATCH_MTIME_S), timeZone: "America/New_York" }, MEMWATCH)).status, 201);
  insertJob({
    id: RUN_MEM,
    startedAt: "2026-09-26T17:59:55.000Z",
    finishedAt: "2026-09-26T18:00:08.000Z",
    packageId: "ltx25-i2v-two-stage",
    result: { templateParity: { status: "submitted", submittingAt: "2026-09-26T17:59:58.000Z" }, comfyMemoryPolicy: { id: "studio" } },
  });
  insertTelemetry({ id: RUN_MEM, at: "2026-09-26T17:59:55.000Z", gpu: { preSubmitMemAvailableMb: 70000, minMemAvailableMb: 30000 } });
  insertJob({
    id: RUN_TORCH,
    startedAt: "2026-09-27T19:59:58.000Z",
    finishedAt: "2026-09-27T20:00:12.000Z",
    packageId: "ltx25-i2v-two-stage",
    result: { workflowPackageTelemetry: { acceptedAt: "2026-09-27T19:59:59.500Z" }, comfyMemoryPolicy: { id: "studio" } },
  });
  insertTelemetry({ id: RUN_TORCH, at: "2026-09-27T19:59:58.000Z", gpu: { preSubmitMemAvailableMb: 90000, minMemAvailableMb: 40000 } });
  cockpitDb().prepare(
    `INSERT INTO lab_run_flight_seals (prompt_id, sealed_at, trigger, outcome, history_status, history_json, log_json, log_offset_minutes, log_basis, torch_json, notes_json)
     VALUES (?, '2026-09-27T20:00:12.500Z', 'worker-settle', 'sealed', 'success', '[]', ?, -240, 'fixture', ?, '[]')`,
  ).run(RUN_TORCH, JSON.stringify(LOG), JSON.stringify(TORCH));
  seeded = true;
}

async function getPool(window) {
  const url = `http://cockpit.test/api/system/host-logs/pool${window === undefined ? "" : `?window=${encodeURIComponent(window)}`}`;
  const response = await poolRoute.GET(new NextRequest(url));
  const body = await response.text();
  return { status: response.status, body, view: JSON.parse(body) };
}

function columnsOf(view) {
  const win = view.window;
  const total = win.totalRefusal ? null : view.total.mb;
  return { total, columns: ledger.poolColumns(win.series, win.startMs, win.endMs, total) };
}

const at = (columns, iso) => columns.find((column) => column.tMs === ms(iso));

/* ---------------------------------------------------------------- test 1 */

test("the ledger's self-test passes, and its checks can fail: a double-counted owner is refused by the partition and the closure checks", () => {
  const self = ledger.poolLedgerSelftest();
  assert.equal(self.ok, true, JSON.stringify(self.checks.filter((check) => !check.ok)));
  assert.ok(self.checks.length >= 12);
  assert.ok(self.checks.some((check) => /counts torch active twice is REFUSED/.test(check.name)));

  assert.deepEqual(ledger.poolPartitionCheck(), { ok: true, detail: "every counter counted exactly once" });
  const doubled = ledger.POOL_PARTITION.map((rule) => (rule.id === "torch-cache" ? { id: rule.id, counters: { torchReservedMb: 1 } } : rule));
  const refused = ledger.poolPartitionCheck(doubled);
  assert.equal(refused.ok, false);
  assert.match(refused.detail, /torchActiveMb is counted 1 time\(s\) across the bands where it must net to 0/);

  const series = [
    { writer: "flight", sourceName: "p", counters: ["torchReservedMb", "torchActiveMb"], holdMs: 1500, points: [{ tMs: 0, t1Ms: 0, samples: 1, values: { torchReservedMb: 40_000, torchActiveMb: 30_000 } }] },
    { writer: "memwatch", sourceName: "m.log", counters: ["memAvailableMb", "comfyRssMb"], holdMs: 1500, points: [{ tMs: 0, t1Ms: 0, samples: 1, values: { memAvailableMb: 30_000, comfyRssMb: 20_000 } }] },
  ];
  const readings = ledger.poolReadingsAt(series, 0);
  const honest = ledger.poolColumn(0, readings, 100_000);
  assert.deepEqual([honest.state, honest.residualMb, ledger.poolColumnCheck(honest, 100_000).ok], ["closed", 10_000, true]);
  const double = ledger.poolColumn(0, readings, 100_000, doubled);
  const check = ledger.poolColumnCheck(double, 100_000);
  assert.equal(check.ok, false, "the closure check sees the double count from the raw readings");
  assert.match(check.detail, /the attributed segments sum to 120000 MiB where the top-level readings are 90000 MiB/);

  const open = ledger.poolColumn(0, ledger.poolReadingsAt([{ ...series[1], points: [{ tMs: 0, t1Ms: 0, samples: 1, values: { memAvailableMb: 50_000, comfyRssMb: 60_000 } }] }], 0), 100_000);
  assert.deepEqual([open.state, open.overlapMb, open.segments.at(-1).toMb], ["open", 10_000, 110_000], "drawn as read, over MemTotal, never clamped");
});

/* ---------------------------------------------------------------- test 2 */

test("a reading stands for the seconds within 1.5 s of it and no further, a merged bucket for its span, and a pixel shows one of its seconds, never an average", () => {
  const series = [{ writer: "memwatch", sourceName: "m.log", counters: ["memAvailableMb", "comfyRssMb"], holdMs: 1500, points: [
    { tMs: 0, t1Ms: 0, samples: 1, values: { memAvailableMb: 10_000, comfyRssMb: 1_000 } },
    { tMs: 5_000, t1Ms: 5_000, samples: 1, values: { memAvailableMb: 90_000, comfyRssMb: 1_000 } },
  ] }];
  const columns = ledger.poolColumns(series, 0, 5_000, 100_000);
  assert.deepEqual(columns.map((column) => column.readings.memAvailableMb?.mb ?? null), [10_000, 10_000, null, null, 90_000, 90_000], "2 s and 3 s from the samples are gaps, not 26,000 and 42,000");
  assert.deepEqual(columns.map((column) => column.state), ["closed", "closed", "empty", "empty", "closed", "closed"]);

  const bucket = [{ writer: "flight", sourceName: "p", counters: ["torchReservedMb", "torchActiveMb"], holdMs: 1500, points: [{ tMs: 10_000, t1Ms: 20_000, samples: 5, values: { torchReservedMb: 50_000, torchActiveMb: 45_000 } }] }];
  const inside = ledger.poolColumn(15_000, ledger.poolReadingsAt(bucket, 15_000), 100_000);
  assert.deepEqual([inside.bucketed, inside.state, inside.bands["torch-cache"]], [true, "not-read", 5_000]);

  const mk = (tMs, available, rss) => ledger.poolColumn(tMs, ledger.poolReadingsAt([{ ...series[0], points: [{ tMs, t1Ms: tMs, samples: 1, values: { memAvailableMb: available, comfyRssMb: rss } }] }], tMs), 100_000);
  const three = [mk(0, 50_000, 10_000), mk(1_000, 50_000, 55_000), mk(2_000, 10_000, 10_000)];
  assert.deepEqual(ledger.poolPixelPicks(three, 1), [1], "the open second wins the pixel");
  assert.deepEqual(ledger.poolPixelPicks([three[0], three[2]], 1), [1], "otherwise the least MemAvailable");
  assert.deepEqual(ledger.poolPixelPicks(three, 3), [0, 1, 2], "one second a pixel: each drawn");
  assert.equal(chart.poolWorstColumn(three), 1, "the readout opens on the open second");

  const pins = ledger.poolPinsFromLog([
    { tMs: 1, kind: "load-requested", line: "Requested to load LTXAV" },
    { tMs: 2, kind: "loaded", line: "loaded completely;  20487.25 MB loaded, full load: True" },
    { tMs: 3, kind: "loaded", line: "loaded in a shape nobody has seen" },
    { tMs: 4, kind: "progress-complete", line: "100%|██████████| 3/3 [01:18<00:00, 26.04s/it]" },
    { tMs: 4, kind: "progress-complete", line: "100%|██████████| 3/3 [01:18<00:00, 26.04s/it]" },
    { tMs: 5, kind: "unloaded", line: "Unloaded partially: 1234.50 MB freed, 10.00 MB remains loaded, 1.00 MB buffer reserved, lowvram patches: 0" },
    { tMs: 6, kind: "prompt-executed", line: "Prompt executed in 325.59 seconds" },
  ], "p");
  assert.deepEqual(pins.map((pin) => [pin.kind, pin.model, pin.mb, pin.fullLoad, pin.steps, pin.secondsPerStep, pin.seconds, pin.requestedMs]), [
    ["load", "LTXAV", 20487.25, true, null, null, null, 1],
    ["load", null, null, null, null, null, null, null],
    ["sampler", null, null, null, "3/3", 26.04, null, null],
    ["unload", null, 1234.5, null, null, null, null, null],
    ["executed", null, null, null, null, null, 325.59, null],
  ], "a shape it does not know reads null; tqdm's doubled closing bar is one pin");

  for (const column of [...three, inside, columns[2]]) assert.equal(chart.poolReadoutRows(column).length, 5, "the readout is always five rows");
});

/* ---------------------------------------------------------------- test 3 */

test("the route: windows, a closed, an open and a gap second from memwatch, NOT READ where MemAvailable was not read, MemTotal only on the Spark, and no Run's words", async (t) => {
  await seed();
  useSpark();
  t.after(() => { poolServer.setPoolMeminfoReader(null); use5090(); });

  const first = await getPool(undefined);
  assert.equal(first.status, 200);
  assert.equal(first.body.includes(SECRET), false, "the Run's prompt is nowhere in the answer");
  const view = first.view;
  assert.equal(view.selftest.ok, true);
  assert.deepEqual(view.selftest.checks.filter((check) => check.name.startsWith(chart.POOL_DRAWN_CHECK_PREFIX)).map((check) => check.name), chart.poolDrawnSelftest().checks.map((check) => check.name), "the drawing's known answers are in the self-test the page withholds its columns on");
  assert.deepEqual([view.total.mb, view.total.source], [TOTAL_MB, "this-host-now"]);
  assert.deepEqual(view.windows.map((entry) => [entry.id, entry.torch, entry.memwatch]), [
    [`run:${RUN_TORCH}`, true, false],
    [`log:${MEMWATCH_SOURCE}`, false, true],
    [`run:${RUN_MEM}`, false, true],
  ], "newest first by where each window starts (a Run's window opens 20 s before it)");
  assert.equal(view.defaultWindowId, `run:${RUN_TORCH}`, "the default is the last render with a flight record");
  assert.equal(view.window.id, `run:${RUN_TORCH}`);
  const torch = columnsOf(view);
  const states = new Set(torch.columns.map((column) => column.state));
  assert.deepEqual([...states].sort(), ["empty", "not-read"], "with no MemAvailable read, nothing is called unattributed");
  const loaded = at(torch.columns, "2026-09-27T20:00:02.000Z");
  assert.deepEqual([loaded.bands["torch-active"], loaded.bands["torch-cache"], loaded.segments.at(-1)], [25_000, 5_000, { id: "not-read", fromMb: 30_000, toMb: TOTAL_MB }]);
  assert.equal(at(torch.columns, "2026-09-27T20:00:08.000Z").bucketed, true, "the merged bucket stands for its span");
  const run = view.window.runs.find((lane) => lane.run.runId === RUN_TORCH);
  assert.deepEqual([run.readingAt, run.run.telemetry.preSubmitMemAvailableMb, run.run.loadFloor.gib], ["2026-09-27T19:59:59.500Z", 90000, 24]);
  assert.match(run.readingField, /workflowPackageTelemetry\.acceptedAt/);
  assert.deepEqual(view.window.logs.map((log) => [log.promptId, log.lines.length]), [[RUN_TORCH, 5]]);
  assert.deepEqual([view.hypothesis.teLoads, view.hypothesis.teLoadedMb, view.hypothesis.bothInOneWindow], [1, [14613.55], false]);
  const studio = view.hypothesis.byMode.find((entry) => entry.mode === "studio");
  assert.deepEqual([studio.samples, studio.openSamples, studio.maxOverlapMb, studio.rssMaxMb], [4, 1, 7_600, 80_000]);

  const log = (await getPool(`log:${MEMWATCH_SOURCE}`)).view;
  const { columns } = columnsOf(log);
  const closed = at(columns, "2026-09-26T18:00:00.000Z");
  assert.deepEqual([closed.state, closed.residualMb, closed.segments.map((segment) => segment.id)], ["closed", 22_400, ["comfy-rss", "unattributed", "available"]], "102,400 - 20,000 - 60,000, drawn as its own band");
  const open = at(columns, "2026-09-26T18:00:02.000Z");
  assert.deepEqual([open.state, open.overlapMb, open.segments.at(-1).toMb], ["open", 7_600, 110_000]);
  const gone = at(columns, "2026-09-26T18:00:04.000Z");
  assert.deepEqual([gone.state, gone.bands["comfy-rss"], gone.residualMb, gone.unread.includes("comfyRssMb")], ["closed", null, 52_400, true], "the process was gone: ComfyUI unread, the rest closes");
  assert.equal(at(columns, "2026-09-26T18:00:07.000Z").state, "empty", "a 6 s gap is a gap");
  assert.equal(ledger.poolClosureSummary(columns, TOTAL_MB).failed, 0);

  const mem = (await getPool(`run:${RUN_MEM}`)).view;
  const lane = mem.window.runs.find((entry) => entry.run.runId === RUN_MEM);
  assert.deepEqual([lane.readingAt, lane.run.packageId, lane.run.loadFloor.gib, mem.window.lives.map((life) => life.label)], ["2026-09-26T17:59:58.000Z", "ltx25-i2v-two-stage", 24, ["studio"]]);

  const unknown = (await getPool("run:b2000000-0000-4000-8000-00000000ffff")).view;
  assert.match(unknown.windowRefusal, /is on record .* so the default is shown/);
  assert.equal(unknown.window.id, `run:${RUN_TORCH}`);
  assert.equal((await getPool("../../etc/passwd")).status, 400, "a window that is not run:<id> or log:<file> is refused");

  useSpark(52_428_800); /* 51,200 MiB: smaller than a reading on record */
  const small = (await getPool(`log:${MEMWATCH_SOURCE}`)).view;
  assert.match(small.window.totalRefusal, /more than this host's MemTotal/);
  assert.deepEqual([...new Set(columnsOf(small).columns.map((column) => column.state))].sort(), ["empty", "no-total"], "nothing closes on a total the records exceed");

  use5090();
  const elsewhere = (await getPool(`log:${MEMWATCH_SOURCE}`)).view;
  assert.equal(elsewhere.total.mb, null);
  assert.match(elsewhere.total.detail, /profile is rtx5090, not the DGX Spark/);
  assert.deepEqual([...new Set(columnsOf(elsewhere).columns.map((column) => column.state))].sort(), ["empty", "no-total"]);

  assert.deepEqual(Object.keys(poolRoute).filter((name) => /^(POST|PUT|PATCH|DELETE)$/.test(name)), [], "the pool route only reads");
});

/* ---------------------------------------------------------------- test 4 */

const POOL_MODULES = [
  "@/components/rnd/lab/viz/machine/machine-mode",
  "@/components/rnd/lab/viz/machine/machine-pool",
  "@/components/rnd/lab/viz/machine/machine-pool-chart",
  "@/components/rnd/lab/viz/use-chart-width",
];

async function mountPool(t, bodies, props) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method ?? "GET").toUpperCase() });
    const window = new URL(url, "http://cockpit.test").searchParams.get("window");
    return new Response(JSON.stringify(bodies[window ?? ""] ?? bodies[""]), { status: 200, headers: { "content-type": "application/json" } });
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: POOL_MODULES });
  const { MachineMode } = await runtime.load("@/components/rnd/lab/viz/machine/machine-mode");
  const draw = () => runtime.render(MachineMode, props);
  for (let round = 0; round < 4; round += 1) {
    draw();
    await runtime.flushEffects();
  }
  t.after(() => { runtime.dispose(); globalThis.fetch = originalFetch; });
  return { requests, draw, runtime };
}

test("the Pool reads with GETs only, one per window, opens on the worst second, withholds its columns when the ledger fails, and holds no box that scrolls itself", async (t) => {
  await seed();
  useSpark();
  const bodies = { "": (await getPool(undefined)).view, [`log:${MEMWATCH_SOURCE}`]: (await getPool(`log:${MEMWATCH_SOURCE}`)).view };
  poolServer.setPoolMeminfoReader(null);
  use5090();

  const { requests, draw, runtime } = await mountPool(t, bodies, { view: "pool" });
  assert.deepEqual(requests, [{ url: "/api/system/host-logs/pool", method: "GET" }], "the Pool's one GET; the deaths are not read");
  let tree = draw();
  assert.match(text(tree), /The pool: who holds the Spark's memory, second by second/);
  assert.match(text(tree), /hypothesis, not a finding/);
  assert.match(text(tree), /Is the text encoder resident twice/);
  assert.match(text(tree), /MemAvailable not read/, "the torch-only window's readout says not read");
  assert.equal(/closes on MemTotal.*UNATTRIBUTED 2/.test(text(tree)), false);

  const select = () => renderedNodes(draw(), (node) => node.type === "select" && node.props.id === "machine-pool-window")[0];
  assert.equal(select().props.value, `run:${RUN_TORCH}`);
  select().props.onChange({ target: { value: `log:${MEMWATCH_SOURCE}` } });
  for (let round = 0; round < 3; round += 1) {
    draw();
    await runtime.flushEffects();
  }
  tree = draw();
  assert.deepEqual(requests.map((request) => request.method), ["GET", "GET"], "choosing a window is one more GET");
  assert.equal(requests[1].url, `/api/system/host-logs/pool?window=${encodeURIComponent(`log:${MEMWATCH_SOURCE}`)}`);

  const words = (node) => String(node?.props?.className ?? "").split(/\s+/).filter(Boolean);
  const selfScrolling = renderedNodes(tree, (node) => words(node).some((word) => /(?:^|:)(?:max-h-|overflow-y-(?:auto|scroll)$|overflow-(?:auto|scroll)$|sticky$)/.test(word)));
  assert.deepEqual(selfScrolling.map((node) => words(node).join(" ")), [], "no box in the Pool has a max height, sticks or scrolls itself");

  const failed = { ...bodies[""], selftest: { ok: false, checks: [{ name: "a known answer", ok: false, detail: "read 0, expected null" }] } };
  const second = await mountPool(t, { "": failed }, { view: "pool" });
  const withheld = second.draw();
  assert.match(text(withheld), /The ledger FAILED its own checks, so its columns are withheld here/);
  assert.equal(renderedNodes(withheld, (node) => node.type === "canvas").length, 0, "no column from a ledger that failed its own known answers");
});

test("the Pool opens on the worst second of a memwatch window: the open one, with its overlap", async (t) => {
  await seed();
  useSpark();
  const body = (await getPool(`log:${MEMWATCH_SOURCE}`)).view;
  poolServer.setPoolMeminfoReader(null);
  use5090();
  const changes = [];
  const { requests, draw } = await mountPool(t, { [`log:${MEMWATCH_SOURCE}`]: body, "": body }, { view: "pool", poolWindow: `log:${MEMWATCH_SOURCE}`, onChange: (view, window) => changes.push([view, window]) });
  assert.deepEqual(requests, [{ url: `/api/system/host-logs/pool?window=${encodeURIComponent(`log:${MEMWATCH_SOURCE}`)}`, method: "GET" }]);
  const tree = draw();
  assert.match(text(tree), /ACCOUNTING OPEN 7\.42 GiB/, "7,600 MiB counted twice at 18:00:02Z");
  assert.match(text(tree), /2 ACCOUNTING OPEN/, "the open second, and the one after it that its sample stands for");
  const deaths = renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === "The deaths")[0];
  await clickRendered(deaths);
  assert.deepEqual(changes, [["deaths", `log:${MEMWATCH_SOURCE}`]], "switching view goes through the shell, keeping the window");
  const select = renderedNodes(draw(), (node) => node.type === "select" && node.props.id === "machine-pool-window")[0];
  select.props.onChange({ target: { value: `run:${RUN_TORCH}` } });
  assert.deepEqual(changes.at(-1), ["pool", `run:${RUN_TORCH}`], "choosing a window goes through the shell");
});

test("the Pool chart's height never depends on the data or the width", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/machine/machine-pool-chart", "@/components/rnd/lab/viz/use-chart-width"] });
  t.after(() => runtime.dispose());
  const { PoolChart } = await runtime.load("@/components/rnd/lab/viz/machine/machine-pool-chart");
  const base = { startMs: 0, endMs: 10_000, totalMb: 100_000, hostFloorGib: 12, runs: [], lives: [], kills: [], switches: [], pins: [], clock: { offsetMinutes: 0, label: "UTC" }, cursor: -1, onHover: () => undefined, label: "x" };
  const few = ledger.poolColumns([], 0, 10_000, 100_000);
  const heightOf = (props) => {
    const tree = runtime.render(PoolChart, props);
    const canvas = renderedNodes(tree, (node) => node.type === "canvas")[0];
    const box = renderedNodes(tree, (node) => node.type === "div" && node.props.style?.height !== undefined)[0];
    return [canvas.props.style.height, box.props.style.height];
  };
  const many = Array.from({ length: 6_000 }, (_, index) => ledger.poolColumn(index * 1000, ledger.poolReadingsAt([], 0), 100_000));
  const piled = { ...base, kills: Array.from({ length: 12 }, (_, index) => ({ index, at: new Date(index).toISOString(), comfy: true, comm: "python", pid: index })) };
  assert.deepEqual(heightOf({ ...base, columns: few }), [chart.POOL_CHART_HEIGHT, chart.POOL_CHART_HEIGHT]);
  assert.deepEqual(heightOf({ ...base, columns: many }), heightOf({ ...piled, columns: few }));
});

/*
 * THE DRAWING, on a recording context: where each band landed and where the
 * load floor's line is, in canvas pixels. The case that went wrong (review
 * 2026-09-27, the BF16 d0 Run's open seconds): an open second whose
 * MemAvailable clears a floor while the owners reach above that floor's line.
 * Stacked on the owners, MemAvailable's lower edge sat above the line and the
 * legend's rule ("where the MemAvailable band reaches below a line, that much
 * was free") read the opposite of the record.
 */
function recordingContext() {
  const rects = [];
  const strokes = [];
  let path = [];
  const ctx = {
    fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textBaseline: "", textAlign: "",
    clearRect() {}, fillText() {}, measureText: (value) => ({ width: String(value).length * 6 }),
    setLineDash() {}, save() {}, restore() {}, clip() {}, rect() {}, arc() {}, fill() {},
    beginPath() { path = []; }, moveTo(x, y) { path.push([x, y]); }, lineTo(x, y) { path.push([x, y]); },
    stroke() { strokes.push({ style: this.strokeStyle, path: [...path] }); },
    fillRect(x, y, w, h) { rects.push({ style: this.fillStyle, x, y, w, h }); },
    createPattern: () => null,
  };
  return { ctx, rects, strokes };
}

test("an ACCOUNTING OPEN second is drawn with MemAvailable hung from MemTotal, so a floor it cleared reads as cleared, and the stretch both claim is its own band over the two", async (t) => {
  const drawing = chart.poolDrawnSelftest();
  assert.equal(drawing.ok, true, JSON.stringify(drawing.checks.filter((check) => !check.ok)));
  assert.ok(drawing.checks.length >= 5 && drawing.checks.every((check) => check.name.startsWith(chart.POOL_DRAWN_CHECK_PREFIX)));

  const TOTAL = 100_000;
  const FLOOR_GIB = 32;
  const watch = [{ writer: "memwatch", sourceName: "m.log", counters: ["comfyRssMb", "memAvailableMb"], holdMs: 1500, points: Array.from({ length: 11 }, (_, index) => ({ tMs: index * 1000, t1Ms: index * 1000, samples: 1, values: { comfyRssMb: 80_000, memAvailableMb: 40_000 } })) }];
  const open = ledger.poolColumns(watch, 0, 10_000, TOTAL);
  assert.ok(open.length === 11 && open.every((column) => column.state === "open" && column.overlapMb === 20_000));
  assert.deepEqual(chart.poolDrawnBands(open[0], TOTAL).map((band) => [band.id, band.fromMb, band.toMb]), [["comfy-rss", 0, 80_000], ["available", 60_000, 100_000], ["overlap", 60_000, 80_000]]);
  assert.equal(chart.poolScaleTopMb(open, TOTAL), 7 * 16 * 1024, "nothing here passes MemTotal as drawn, so the scale is MemTotal rounded up to 16 GiB");

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/machine/machine-pool-chart", "@/components/rnd/lab/viz/use-chart-width"] });
  t.after(() => runtime.dispose());
  const { drawPoolChart, POOL_OVERLAP_ALPHA } = await runtime.load("@/components/rnd/lab/viz/machine/machine-pool-chart");
  const colour = {
    "--color-good": [10, 200, 120], "--color-brand-violet": [120, 60, 220], "--color-accent": [20, 160, 250], "--color-warm": [230, 190, 120],
    "--color-danger": [250, 40, 110], "--color-muted": [150, 150, 170], "--color-line": [40, 40, 90], "--color-line-strong": [70, 80, 180],
    "--color-fg": [245, 245, 255], "--color-accent-soft": [30, 90, 140], "--color-brand-magenta": [220, 40, 200],
  };
  const tones = {
    fg: colour["--color-fg"], muted: colour["--color-muted"], line: colour["--color-line"], lineStrong: colour["--color-line-strong"], danger: colour["--color-danger"],
    warm: colour["--color-warm"], accent: colour["--color-accent"], good: colour["--color-good"], byToken: (token) => colour[token] ?? [128, 128, 128],
  };
  const rgba = (value, alpha) => `rgba(${value[0]}, ${value[1]}, ${value[2]}, ${alpha})`;
  const axes = chart.poolAxes(800, 0, 10_000, chart.poolScaleTopMb(open, TOTAL));
  const lane = { run: { runId: "r", kind: "render-stage", packageId: "p", startedAt: new Date(0).toISOString(), endedAt: new Date(10_000).toISOString(), loadFloor: { gib: FLOOR_GIB, rule: "fixture" }, telemetry: null }, readingAt: null, readingField: null };
  const { ctx, rects, strokes } = recordingContext();
  drawPoolChart(ctx, axes, { columns: open, startMs: 0, endMs: 10_000, totalMb: TOTAL, hostFloorGib: 12, runs: [lane], lives: [], kills: [], switches: [], pins: [], clock: { offsetMinutes: 0, label: "UTC" }, cursor: -1, onHover: () => undefined, label: "x" }, tones);

  const floor = strokes.find((stroke) => stroke.style === rgba(colour["--color-warm"], 0.95));
  assert.ok(floor, "the Run's load floor is drawn");
  const floorY = floor.path[0][1];
  assert.equal(floorY, Math.round(axes.y(TOTAL - FLOOR_GIB * 1024)) + 0.5, "measured down from MemTotal");
  const near = (a, b) => Math.abs(a - b) < 1e-6;

  const available = rects.filter((rect) => rect.style === rgba(colour["--color-good"], chart.POOL_SEGMENT_STYLE.available.alpha));
  assert.equal(available.length, open.length, "one MemAvailable band a second");
  for (const band of available) {
    assert.ok(near(band.y, axes.y(TOTAL)) && near(band.y + band.h, axes.y(TOTAL - 40_000)), "hung from MemTotal, 40,000 MiB tall, as read");
    assert.ok(band.y + band.h > floorY, `MemAvailable (40,000 MiB) clears the 32 GiB floor: its lower edge (y ${band.y + band.h}) reaches below the floor's line (y ${floorY})`);
  }
  const rss = rects.filter((rect) => rect.style === rgba(colour["--color-brand-violet"], chart.POOL_SEGMENT_STYLE["comfy-rss"].alpha));
  assert.ok(rss.length === open.length && rss.every((rect) => near(rect.y, axes.y(80_000)) && rect.y < floorY), "the owners stack from 0 as read, reaching above the floor's line");

  const overlapStyle = rgba(colour["--color-danger"], POOL_OVERLAP_ALPHA);
  const overlap = rects.filter((rect) => rect.style === overlapStyle);
  assert.equal(overlap.length, open.length, "the stretch both claim, once a second");
  for (const band of overlap) assert.ok(near(band.y, axes.y(80_000)) && near(band.y + band.h, axes.y(60_000)), "exactly the stretch both claim (20,000 MiB, the ledger's overlap), and nothing above it");
  assert.ok(POOL_OVERLAP_ALPHA < 1, "translucent over the bands it sits on");
  assert.ok(rects.indexOf(overlap[0]) > rects.indexOf(available[0]), "painted over MemAvailable, not under it");
  const edges = rects.filter((rect) => rect.style === rgba(colour["--color-good"], 0.95));
  assert.ok(edges.length === open.length && edges.every((rect) => near(rect.y + rect.h / 2, axes.y(TOTAL - 40_000))), "MemAvailable's lower edge is marked where the floors read it");
});

/* ---------------------------------------------------------------- test 5 */

test("the link: &view=pool&window= opens the Pool on a window, and nothing else does", () => {
  const run = "b2000000-0000-4000-8000-000000000002";
  assert.deepEqual(parseVisualizeLink({ mode: "machine", view: "pool", window: `run:${run}` }), { runId: null, partnerId: null, moment: null, projectId: null, mode: "machine", machineView: "pool", poolWindow: `run:${run}` });
  assert.equal(parseVisualizeLink({ mode: "machine", view: "pool", window: "run:../x" }).poolWindow, null, "a malformed window is dropped");
  assert.equal(parseVisualizeLink({ mode: "machine" }).machineView, "deaths");
  assert.equal(parseVisualizeLink({ view: "pool", window: `run:${run}` }).mode, "take", "the Pool is Machine mode's; alone it opens nothing");
  assert.equal(parseVisualizeLink({ view: "pool" }).machineView, undefined);
  assert.equal(visualizeHref({ mode: "machine", machineView: "pool", poolWindow: `run:${run}` }), `/rnd?tab=visualize&mode=machine&view=pool&window=run:${run}`);
  assert.equal(visualizeHref({ mode: "machine", machineView: "pool", poolWindow: null }), "/rnd?tab=visualize&mode=machine&view=pool");
  assert.equal(visualizeHref({ mode: "machine", machineView: "deaths", poolWindow: `run:${run}` }), "/rnd?tab=visualize&mode=machine", "the deaths carry no window");
});

/* ---------------------------------------------------------------- test 6 */

test("the hypothesis card is built from the evidence's numbers only and is never a finding", () => {
  const evidence = {
    sealsRead: 3, sealsOnRecord: 3, teClass: "LTXAVTEModel_", teLoads: 0, teLoadedMb: [],
    torchReservedPeakMedianMb: null, torchPeaksRead: 0, byMode: [], bothInOneWindow: false, firstTorchAt: null, lastMemwatchAt: null,
  };
  const empty = gemmaHypothesisCard(evidence);
  assert.equal(empty.status, "hypothesis");
  assert.match(empty.question, /\?$/);
  assert.deepEqual(empty.forEvidence, [], "no load on record: nothing points toward it");
  assert.ok(empty.againstEvidence.some((line) => /No window on record holds the torch series and VmRSS at once/.test(line)));
  assert.ok(empty.wouldSettle.some((line) => /needs the owner's approval/.test(line)));

  const full = gemmaHypothesisCard({
    ...evidence, teLoads: 2, teLoadedMb: [14613.55, 14613.55], torchReservedPeakMedianMb: 45_754, torchPeaksRead: 2, bothInOneWindow: true,
    byMode: [
      { mode: "studio", samples: 10, rssMedianMb: 28_000, rssMaxMb: 30_000, openSamples: 0, maxOverlapMb: null, unattributedMedianMb: 71_000, sources: ["chain-memwatch.log"] },
      { mode: "d0", samples: 5, rssMedianMb: 90_000, rssMaxMb: 100_000, openSamples: 4, maxOverlapMb: 40_000, unattributedMedianMb: null, sources: ["lab-memwatch.log"] },
    ],
  });
  assert.match(full.forEvidence[0], /"loaded completely" onto its device 2 times in the 3 most recent flight records, at 14,613\.55 MB/);
  assert.match(full.forEvidence[0], /found by that exact class name, not by hash/);
  assert.ok(full.againstEvidence.some((line) => /Under d0, VmRSS plus MemAvailable passed MemTotal in 4 memwatch samples, by up to 39\.1 GiB/.test(line)));
  assert.equal(full.againstEvidence.some((line) => /No window on record/.test(line)), false, "a window with both would not be denied");
  const everything = [full.question, ...full.forEvidence, ...full.againstEvidence, ...full.wouldSettle].join(" ");
  assert.equal(/is resident twice\./i.test(everything) || /\bproves?\b|\bconfirm(s|ed)?\b/i.test(everything), false, "nothing is stated as found");

  /* Two medians far apart (69.3 against 44.7 GiB, the shape of the Spark's pooled studio samples) are two numbers that differ, never a resemblance, and do not point toward it. */
  assert.equal(/resembl/i.test(everything), false, "69.3 against 44.7 GiB is not called a resemblance");
  assert.equal(full.forEvidence.some((line) => /torch reserved peaks/.test(line)), false, "a difference is not evidence toward the question");
  assert.ok(full.againstEvidence.some((line) => /unattributed remainder was a median 69\.3 GiB; the flight records' torch reserved peaks are a median 44\.7 GiB: they differ by 24\.7 GiB, more than this card's declared tolerance for calling two medians alike \(10% of the larger\)/.test(line)), JSON.stringify(full.againstEvidence));

  /* Close ones (41.0 against 43.9 GiB, 7% apart) resemble, inside the declared tolerance, and are still not a match. */
  const near = gemmaHypothesisCard({ ...evidence, torchReservedPeakMedianMb: 45_000, torchPeaksRead: 2, byMode: [{ mode: "studio", samples: 10, rssMedianMb: 28_000, rssMaxMb: 30_000, openSamples: 0, maxOverlapMb: null, unattributedMedianMb: 42_000, sources: ["window.log"] }] });
  assert.ok(near.forEvidence.some((line) => /median 41\.0 GiB; the flight records' torch reserved peaks are a median 43\.9 GiB: they are 2\.9 GiB apart, inside this card's declared tolerance \(10% of the larger\): a resemblance, measured on different Runs in different windows, not a match/.test(line)), JSON.stringify(near.forEvidence));

  /* The tolerance, at its edge: 10% of the larger is alike, a MiB past it is not. */
  assert.equal(POOL_RESEMBLANCE_TOLERANCE, 0.1);
  assert.deepEqual([poolMedianComparison(40_500, 45_000).alike, poolMedianComparison(40_499, 45_000).alike, poolMedianComparison(45_000, 40_500).alike], [true, false, true]);
});

test("only the host-logs routes import the pool's reader", () => {
  const source = readFileSync(new URL("../app/api/system/host-logs/pool/route.ts", import.meta.url), "utf8");
  assert.match(source, /from "@\/lib\/system\/pool-ledger-server"/);
  assert.equal(/export async function (POST|PUT|PATCH|DELETE)/.test(source), false);
});
