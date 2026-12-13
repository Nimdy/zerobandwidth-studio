/**
 * THE SPARK'S OWN MEMORY RECORDS, SAVED BEFORE THEY ARE LOST (Visualize v2,
 * "before anything" 1 and 2).
 *
 * `~/p1-memwatch.sh` empties its output every time it runs, and the journal
 * (227 MB) rotates; the hero takes' only per-process memory curves and the
 * kernel's eight OOM kills live there. Through the real routes
 * (POST/GET /api/system/host-logs/{memwatch,journal}) and the isolated
 * database, on fixtures in the exact shapes read off the Spark on 2026-09-27
 * (every stamp, pid, size, sample, host and file name invented, 2026-09-27
 * review: an earlier version copied real journal lines and memwatch samples;
 * the shapes are what matter):
 *
 *   1. memwatch lines, which carry no date, are dated from the file's mtime
 *      and converted from America/New_York wall time to UTC across a
 *      midnight; a line whose process vanished mid-sample (two empty fields)
 *      and one whose unit had no main process (the script's 0 defaults) store
 *      NULL, never 0;
 *   2. an import whose last line is not within a minute before the mtime (the
 *      zone or the mtime is wrong), an unknown zone, and a gap of hours inside
 *      one run are refused whole, and nothing is written;
 *   3. a local time a DST change skipped or repeated is refused line by line,
 *      not guessed;
 *   4. the same text twice writes nothing the second time; a longer copy of
 *      the file writes only its new lines;
 *   5. from a journal dump only the kernel's OOM-kill lines and the ComfyUI
 *      unit's start/stop/exit/resource lines are kept, each timed from its own
 *      offset; a ComfyUI traceback, the NVIDIA driver's allocation failures
 *      and another unit's lines are dropped and never stored anywhere (a byte
 *      search of the database file finds none of their words); an
 *      overlapping second dump adds only what is new;
 *   6. only the import module, the schema and the reset script name these
 *      tables, so no export can carry them.
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, run, restore):
 *   - an empty RSS read as 0 fails test 1;
 *   - converting as UTC instead of the named zone fails test 1 (and the
 *     mtime check refuses the import);
 *   - no day stepped back at a midnight fails test 1 (a 24 h gap: refused);
 *   - the mtime check removed fails test 2;
 *   - a DST-ambiguous time taken at its first offset fails test 3;
 *   - keeping every systemd line fails test 5;
 *   - naming host_journal_events in lib/lab/viz/stamp.ts fails test 6.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { cockpitDb, cockpitDbPath } = await import("@/lib/server/sqlite");
const memwatchRoute = await import("@/app/api/system/host-logs/memwatch/route");
const journalRoute = await import("@/app/api/system/host-logs/journal/route");
const { zonedWallTimeToUtc } = await import("@/lib/system/host-log-import");

const ZONE = "America/New_York";
const { NextRequest } = await import("next/server.js");

function post(route, query, body) {
  return route.POST(new NextRequest(`http://cockpit.test/api/system/host-logs/x?${new URLSearchParams(query)}`, { method: "POST", body, headers: { "content-type": "text/plain" } }));
}
/* A read names the Studio by a loopback host, as every real one does (the tunnel, the Spark's own browser, curl): these
 * routes are outside proxy.ts, so their GET handlers hold every request to the Host rule themselves. */
function get(route, query = {}, host = "127.0.0.1:3000") {
  return route.GET(new NextRequest(`http://${host}/api/system/host-logs/x?${new URLSearchParams(query)}`));
}

/* Across a local midnight (EDT, UTC-4), every 2 s, in the sampler's exact spacing. */
const MIDNIGHT_LOG = [
  "23:59:56 83210 4102 1511234 14620 0",
  "23:59:58 83177 4102 1511234 14620 0",
  "00:00:00 51044 4102 1511234 27715 0",
  "00:00:02 76902 4102 1511234  ",
  "00:00:04 119840 4102 1600321 497 0",
  "00:00:06 120011 4390 0 0 0",
  "",
].join("\n");
const MIDNIGHT_SOURCE = "fixture-midnight-memwatch.log";
/* The last line, 00:00:06 EDT on the 20th, is 04:00:06Z; the mtime is half a second later. */
const MIDNIGHT_MTIME_S = Date.parse("2026-08-20T04:00:06.500Z") / 1000;

test("memwatch lines are dated from the mtime and read as New York wall time across a midnight; unread fields stay NULL", async () => {
  const response = await post(memwatchRoute, { source: MIDNIGHT_SOURCE, modified: String(MIDNIGHT_MTIME_S), timeZone: ZONE }, MIDNIGHT_LOG);
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  const summary = await response.json();
  assert.equal(summary.rowsWritten, 6);
  assert.equal(summary.linesRefused, 0);
  assert.equal(summary.firstAt, "2026-08-20T03:59:56.000Z", "23:59:56 EDT on the 19th");
  assert.equal(summary.lastAt, "2026-08-20T04:00:06.000Z");
  assert.match(summary.provenance, /hand-run sampler/);
  assert.match(summary.timeBasis, /America\/New_York/);

  const { samples } = await (await get(memwatchRoute, { source: MIDNIGHT_SOURCE })).json();
  assert.deepEqual(samples.map((sample) => sample.at), [
    "2026-08-20T03:59:56.000Z", "2026-08-20T03:59:58.000Z", "2026-08-20T04:00:00.000Z",
    "2026-08-20T04:00:02.000Z", "2026-08-20T04:00:04.000Z", "2026-08-20T04:00:06.000Z",
  ]);
  const gone = samples[3];
  assert.deepEqual([gone.comfyPid, gone.comfyRssMb, gone.comfySwapMb, gone.note], [1511234, null, null, "process-gone"], "the process vanished between the PID read and the status read");
  const none = samples[5];
  assert.deepEqual([none.comfyPid, none.comfyRssMb, none.comfySwapMb, none.note], [null, null, null, "no-main-process"], "the script's 0 defaults are not readings");
  assert.deepEqual([samples[4].comfyPid, samples[4].comfyRssMb, samples[4].memAvailableMb, samples[4].swapFreeMb], [1600321, 497, 119840, 4102]);
});

test("an import that cannot be dated is refused whole, and nothing is written", async () => {
  const count = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM host_memwatch_samples WHERE source_name = 'fixture-upscale-memwatch.log'").get().n;
  const log = "07:23:11 54871 3307 1433100 16940 902\n07:23:13 54860 3307 1433100 16940 902\n";
  const right = Date.parse("2026-08-19T11:23:13.600Z") / 1000;
  const wrongZone = await post(memwatchRoute, { source: "fixture-upscale-memwatch.log", modified: String(right), timeZone: "UTC" }, log);
  assert.equal(wrongZone.status, 400);
  assert.match((await wrongZone.json()).error, /within a minute before it\. The zone or the mtime is wrong/);
  const unknown = await post(memwatchRoute, { source: "fixture-upscale-memwatch.log", modified: String(right), timeZone: "Nowhere/Else" }, log);
  assert.equal(unknown.status, 400);
  const gap = await post(memwatchRoute, { source: "fixture-upscale-memwatch.log", modified: String(right), timeZone: ZONE }, `09:00:00 1 1 0 0 0\n${log}`);
  assert.equal(gap.status, 400);
  assert.match((await gap.json()).error, /does not pause for hours/);
  assert.equal((await post(memwatchRoute, { source: "../../etc/passwd", modified: String(right), timeZone: ZONE }, log)).status, 400, "a source is a plain file name");
  assert.equal(count(), 0);
  const ok = await post(memwatchRoute, { source: "fixture-upscale-memwatch.log", modified: String(right), timeZone: ZONE }, log);
  assert.equal(ok.status, 201);
  assert.equal(count(), 2);
});

test("a local time a DST change skipped or repeated is refused, not guessed", () => {
  assert.deepEqual(zonedWallTimeToUtc({ y: 2026, mo: 8, d: 19, h: 11, mi: 12, s: 5 }, ZONE), { ok: true, utcMs: Date.parse("2026-08-19T15:12:05Z") });
  const repeated = zonedWallTimeToUtc({ y: 2026, mo: 11, d: 1, h: 1, mi: 30, s: 0 }, ZONE);
  assert.equal(repeated.ok, false);
  assert.match(repeated.reason, /happened twice/);
  const skipped = zonedWallTimeToUtc({ y: 2026, mo: 3, d: 8, h: 2, mi: 30, s: 0 }, ZONE);
  assert.equal(skipped.ok, false);
  assert.match(skipped.reason, /did not exist/);
  assert.deepEqual(zonedWallTimeToUtc({ y: 2026, mo: 11, d: 1, h: 3, mi: 0, s: 0 }, ZONE), { ok: true, utcMs: Date.parse("2026-11-01T08:00:00Z") }, "after the change: EST");
});

test("the same text twice writes nothing; a longer copy writes only its new lines", async () => {
  const log = "06:41:52 36110 2911 1433100 27340 1288\n06:41:54 36122 2911 1433100 27340 1288\n";
  const first = await post(memwatchRoute, { source: "fixture-chain-memwatch.log", modified: String(Date.parse("2026-08-20T10:41:55Z") / 1000), timeZone: ZONE }, log);
  assert.equal(first.status, 201);
  const again = await post(memwatchRoute, { source: "fixture-chain-memwatch.log", modified: String(Date.parse("2026-08-20T10:41:55Z") / 1000), timeZone: ZONE }, log);
  assert.equal(again.status, 200);
  const againBody = await again.json();
  assert.equal(againBody.alreadyImported, true);
  assert.equal(againBody.importId, (await first.json()).importId);
  const longer = await post(memwatchRoute, { source: "fixture-chain-memwatch.log", modified: String(Date.parse("2026-08-20T10:41:59Z") / 1000), timeZone: ZONE }, `${log}06:41:56 35987 2911 1433100 27340 1288\n06:41:58 35990 2911 1433100 27340 1288\n`);
  assert.equal(longer.status, 201);
  const summary = await longer.json();
  assert.deepEqual([summary.rowsWritten, summary.rowsAlreadyHeld], [2, 2]);
  const { imports } = await (await get(memwatchRoute)).json();
  assert.equal(imports.filter((row) => row.sourceName === "fixture-chain-memwatch.log").length, 2);
});

/* The Spark's journal, in the shapes read off it on 2026-09-27 (every stamp, pid, size, CPU time, host and invoker invented). A placeholder stands where a traceback could carry words. */
const SECRET = "placeholder lantern harbour words";
const JOURNAL = [
  "2026-08-11T23:06:14.318205-04:00 spark-test kernel: in:imuxsock invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=0",
  "2026-08-11T23:06:14.335912-04:00 spark-test kernel: oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=example-logger.service,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/zb-comfy.service,task=python,pid=3301177,uid=1000",
  "2026-08-11T23:06:14.335918-04:00 spark-test kernel: Out of memory: Killed process 3301177 (python) total-vm:437000000kB, anon-rss:51000000kB, file-rss:28000kB, shmem-rss:6100kB, UID:1000 pgtables:122000kB oom_score_adj:200",
  "2026-08-11T23:06:16.604451-04:00 spark-test kernel: oom_reaper: reaped process 3301177 (python), now anon-rss:0kB, file-rss:0kB, shmem-rss:0kB",
  "2026-08-11T23:06:17.521380-04:00 spark-test systemd[1234]: zb-comfy.service: Main process exited, code=killed, status=9/KILL",
  "2026-08-11T23:06:17.521452-04:00 spark-test systemd[1234]: zb-comfy.service: Failed with result 'oom-kill'.",
  "2026-08-10T16:12:03.771204-04:00 spark-test kernel: NVRM: nvCheckOkFailedNoLog: Check failed: Out of memory [NV_ERR_NO_MEMORY] (0x00000051) returned from _memdescAllocInternal(pMemDesc) @ mem_desc.c:1359",
  `2026-08-12T09:14:55.402317-04:00 spark-test bash[3309911]:     model_management.raise_non_oom(e) ${SECRET}`,
  "2026-08-13T17:41:09.118406-04:00 spark-test systemd[1234]: Stopping zb-comfy.service - ZeroBandwidth Spark STUDIO ComfyUI (d0)...",
  "2026-08-13T17:41:10.940277-04:00 spark-test systemd[1234]: Stopped zb-comfy.service - ZeroBandwidth Spark STUDIO ComfyUI (d0).",
  "2026-08-13T17:41:10.940291-04:00 spark-test systemd[1234]: zb-comfy.service: Consumed 37min 5.812s CPU time, 51.6G memory peak, 0B memory swap peak.",
  "2026-08-13T17:41:10.949113-04:00 spark-test systemd[1234]: Started zb-comfy.service - ZeroBandwidth Spark STUDIO ComfyUI (d0).",
  "2026-08-12T15:20:44.683120-04:00 spark-test systemd[1234]: zb-comfy.service: Scheduled restart job, restart counter is at 1.",
  `2026-08-13T17:43:00.000000-04:00 spark-test systemd[1234]: Started zb-studio-next.service - ${SECRET}.`,
  "not a journal line at all",
  "",
].join("\n");

test("only OOM-kill and ComfyUI unit lines are kept from a journal dump, each timed from its own offset; the rest is never stored", async () => {
  const response = await post(journalRoute, {}, JOURNAL);
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  const summary = await response.json();
  assert.equal(summary.linesTotal, 15);
  assert.equal(summary.rowsWritten, 11);
  assert.equal(summary.linesDropped, 4, "the NVRM line, the traceback, another unit's start and the stray line");
  assert.deepEqual(summary.kinds, {
    "oom-invoked": 1, "oom-kill": 1, "oom-killed": 1, "oom-reaper": 1, "comfy-exited": 1, "comfy-failed": 1,
    "comfy-stopping": 1, "comfy-stopped": 1, "comfy-consumed": 1, "comfy-started": 1, "comfy-restart-scheduled": 1,
  });
  const { events } = await (await get(journalRoute, { events: "1" })).json();
  const kill = events.find((event) => event.kind === "oom-killed");
  assert.equal(kill.pid, 3301177);
  assert.equal(kill.at, "2026-08-12T03:06:14.335Z", "23:06:14.335918 at -04:00");
  assert.equal(events.find((event) => event.kind === "oom-kill").unit, "zb-comfy.service");
  assert.equal(events.find((event) => event.kind === "oom-reaper").pid, 3301177);
  assert.ok(events.every((event) => event.identifier === "kernel" || event.message.includes("zb-comfy.service")));

  /* The database and its write-ahead log: a recent write may sit in the -wal until a checkpoint. */
  const database = Buffer.concat([cockpitDbPath(), `${cockpitDbPath()}-wal`].filter((file) => { try { return statSync(file).isFile(); } catch { return false; } }).map((file) => readFileSync(file)));
  assert.equal(database.includes(Buffer.from("Consumed 37min 5.812s CPU time")), true, "the search sees what WAS kept, so its misses mean something");
  assert.equal(database.includes(Buffer.from(SECRET)), false, "a dropped line's words are nowhere in the database file");
  assert.equal(database.includes(Buffer.from("NV_ERR_NO_MEMORY")), false);

  const overlap = await post(journalRoute, {}, `${JOURNAL}2026-08-14T10:02:31.550871-04:00 spark-test kernel: Out of memory: Killed process 3312040 (python) total-vm:1kB, anon-rss:1kB, file-rss:1kB, shmem-rss:1kB, UID:1000 pgtables:1kB oom_score_adj:500\n`);
  assert.equal(overlap.status, 201);
  const second = await overlap.json();
  assert.deepEqual([second.rowsWritten, second.rowsAlreadyHeld], [1, 11], "an overlapping dump adds only the new kill");
  assert.equal((await post(journalRoute, {}, JOURNAL)).status, 200, "the first text again: already imported");
});

/*
 * THE NEVER-EXPORTED RULE, AS A RULE: these rows are about the owner's
 * machine, and the only code that may name their tables is the module that
 * writes and reads them, the schema, and the reset script that preserves
 * them. An export (the atlas, a stripped take, a Save frame) that wanted
 * them would have to name a table here first, and this fails.
 */
test("only the import module, the schema and the reset script name the host log tables", () => {
  const allowed = new Set(["lib/system/host-log-import-server.ts", "lib/server/sqlite.ts", "scripts/reset-recovery-baseline.mjs"]);
  const offenders = [];
  const walk = (directory) => {
    for (const name of readdirSync(directory)) {
      if (name === "node_modules" || name === ".git" || name === ".next" || name === "tests" || name === "docs") continue;
      const full = path.join(directory, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|mjs|js|py|sh)$/.test(name)) {
        const relative = path.relative(process.cwd(), full);
        if (allowed.has(relative)) continue;
        if (/host_(log_imports|memwatch_samples|journal_events)/.test(readFileSync(full, "utf8"))) offenders.push(relative);
      }
    }
  };
  for (const root of ["app", "lib", "components", "scripts"]) walk(path.join(process.cwd(), root));
  assert.deepEqual(offenders, []);
  for (const file of allowed) assert.match(readFileSync(file, "utf8"), /host_journal_events/, `${file} is on the list because it names them`);
});

test("a read of the host logs by a rebound name is refused, browser headers or not (DNS rebinding; these routes are outside proxy.ts)", async () => {
  for (const route of [memwatchRoute, journalRoute]) {
    const refused = await get(route, {}, "rebind.invalid:3001");
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).code, "host-not-allowed");
  }
});
