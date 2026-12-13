/**
 * MACHINE MODE, THE EIGHT DEATHS (Visualize v2 row 22): the kernel's OOM
 * kills and ComfyUI's lives, read from the journal import's own rows, opened
 * as autopsies beside what the ledger says was running, and the guardian's
 * report card. Through the real routes (the import's POSTs to seed, the
 * deaths route's GET to read) against the isolated database, on fixtures in
 * the Spark's exact shapes with invented numbers.
 *
 * Held here:
 *   1. the kernel-record reader never invents a number: a field that is
 *      absent or malformed reads null (never 0), a sum is null when any part
 *      is, and a reaped 0 kB is a reading of 0; the reader's own self-test
 *      passes, and a failed self-test withholds its numbers on the page;
 *   2. lives are labelled by their Started line (a Stopping line carries the
 *      NEXT life's description after a memory-mode switch), a kill joins the
 *      life it falls inside by time with the gap to the exit line, a double
 *      kill pairs each summary with its own invocation by order, and
 *      systemd's 'signal' is kept beside the kernel's kill as written;
 *   3. the route: a Run joins a kill only when its span covers it (a Run that
 *      ended a millisecond before does not), memwatch joins by pid when the
 *      sampler's pid is the victim's, a Run's admission and readings come from
 *      its own row and telemetry, and the Run's prompt is never in the answer;
 *   4. the report card counts only what the records hold;
 *   4b. a refusal is read where its lane records it: a render-stage Run the
 *      guardian refused (no terminal kind; its sentence in last_error)
 *      counts as refused for its kill, by exact phrase, and a Run whose row
 *      records a submission stays admitted whatever its last error says; the
 *      autopsy's sentence about refusals names the Run's own lane;
 *   5. the page: Machine mode sends GETs only, opens a kill from the table,
 *      and holds no box that scrolls itself;
 *   5b. the lifeline's height does not depend on its width;
 *   6. the link and the shell: ?mode=machine and ?machine=1 open it, a
 *      project still opens Film mode;
 *   7. privacy: only the host-logs routes import the machine readers (the
 *      Pool's reader, tests/machine-pool.test.mjs, among them).
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, run, restore;
 * all eleven went red, each restored):
 *   - kbField returning 0 for an absent field fails test 1 (and the reader's
 *     self-test, which the page reports);
 *   - rssKb summed with `?? 0` fails test 1;
 *   - the page's `view.selftest.ok ?` guard removed fails test 5;
 *   - a life labelled from its Stopping line fails test 2;
 *   - the pairing keeping the first invocation it saw (`??=`, never
 *     cleared) instead of the latest unpaired one fails test 2 (the second
 *     kill of a pair takes the first's invoker);
 *   - `started_at <= ?` in the overlap query widened to `created_at <= ?` and
 *     the end bound dropped fails test 3 (the Run that ended before the kill
 *     joins it);
 *   - the memwatch pid join replaced by "any sample" fails test 3 (another
 *     process's samples before kill 1 would read as the victim's);
 *   - a Run's payload passed into its view fails test 3 (its prompt reaches
 *     the answer);
 *   - spanCovers always true fails test 3 (the survivor is placed on a kill);
 *   - the lifeline's height computed from the stacked marker levels fails
 *     test 5b;
 *   - an import of the machine reader added to the publishable route fails
 *     test 7.
 * And for the autopsy's link into the Pool (2026-09-27, the same harness):
 *   - the link offered without a memory series beside the kill (the
 *     memwatch/flight condition dropped) fails test 5;
 *   - the link never offered fails test 5.
 * And for refusals by lane (2026-09-27 review, the same harness; six more,
 * each red, each restored):
 *   - admissionOf without its last_error branch fails 4b (kill 5 not refused);
 *   - the phrase read before the submission fails 4b (kill 6 refused);
 *   - the autopsy's old sentence ("a Run it refuses settles as
 *     guardian-refused instead") for every lane fails test 5;
 *   - the tally on record counting every Run whose error holds a phrase
 *     fails 4b;
 *   - the per-kill count ignoring refusals read by phrase fails 4b;
 *   - the Guardian column not saying how a refusal was found fails 4b.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { cockpitDb } = await import("@/lib/server/sqlite");
const journalRoute = await import("@/app/api/system/host-logs/journal/route");
const memwatchRoute = await import("@/app/api/system/host-logs/memwatch/route");
const deathsRoute = await import("@/app/api/system/host-logs/deaths/route");
const oom = await import("@/lib/system/oom-record");
const { deriveMachineRecord } = await import("@/lib/system/machine-deaths");
const { guardianRefusalRecord, machineReportCard } = await import("@/lib/system/machine-view");
const { parseVisualizeLink, visualizeHref } = await import("@/lib/lab/viz/viz-link");
const { stackMarkers, MARKER_LEVELS } = await import("@/lib/lab/viz/machine-lifeline");
const { NextRequest } = await import("next/server.js");

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const SECRET = "placeholder lantern harbour prompt";

/*
 * The Spark's SHAPES, and nothing else of its record: every stamp, pid,
 * size, CPU time, memory figure, invoker, cpuset, host, file name and Run
 * number below is invented (2026-09-27 review: an earlier version copied the
 * owner's real journal stamps, Consumed lines, memwatch samples and a Run's
 * telemetry byte for byte). The assertions hold only their relations: which
 * life a kill falls in, which Run's span covers it, the pid join, the gap to
 * the exit line.
 */
const HOST = "spark-test";
const k = (stamp, message) => `${stamp} ${HOST} kernel: ${message}`;
const s = (stamp, message) => `${stamp} ${HOST} systemd[1234]: ${message}`;
const UNIT = "zb-comfy.service";
const JOURNAL = [
  /* A life whose start is not in the record. */
  s("2026-08-02T22:41:07.318842-04:00", `Stopping ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (D0)...`),
  s("2026-08-02T22:41:08.105533-04:00", `Stopped ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (D0).`),
  s("2026-08-02T22:41:08.105671-04:00", `${UNIT}: Consumed 17min 3.250s CPU time.`),
  /* Life 1, ended by kill 1. */
  s("2026-08-03T11:20:00.000000-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`),
  k("2026-08-03T19:37:41.512207-04:00", "in:imuxsock invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=0"),
  k("2026-08-03T19:37:41.529733-04:00", `oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=example-logger.service,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/${UNIT},task=python,pid=4100001,uid=1000`),
  k("2026-08-03T19:37:41.529739-04:00", "Out of memory: Killed process 4100001 (python) total-vm:431000000kB, anon-rss:52000000kB, file-rss:41000kB, shmem-rss:3000kB, UID:1000 pgtables:120000kB oom_score_adj:200"),
  k("2026-08-03T19:37:43.802114-04:00", "oom_reaper: reaped process 4100001 (python), now anon-rss:0kB, file-rss:0kB, shmem-rss:0kB"),
  s("2026-08-03T19:37:44.911030-04:00", `${UNIT}: Main process exited, code=killed, status=9/KILL`),
  s("2026-08-03T19:37:44.911104-04:00", `${UNIT}: Failed with result 'oom-kill'.`),
  s("2026-08-03T19:37:44.912047-04:00", `${UNIT}: Consumed 1h 31min 7.625s CPU time, 49.3G memory peak, 1.8G memory swap peak.`),
  s("2026-08-03T19:39:20.250000-04:00", `${UNIT}: Scheduled restart job, restart counter is at 1.`),
  /* Life 2: a double kill, ComfyUI then Next, each with its own invocation; systemd calls it 'signal'. */
  s("2026-08-03T19:39:20.318764-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`),
  k("2026-08-03T22:04:33.208450-04:00", "cupsd invoked oom-killer: gfp_mask=0xcc0(GFP_KERNEL), order=0, oom_score_adj=0"),
  k("2026-08-03T22:04:33.241127-04:00", `oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=cups.service,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/${UNIT},task=python,pid=4100002,uid=1000`),
  k("2026-08-03T22:04:33.241655-04:00", "Out of memory: Killed process 4100002 (python) total-vm:432000000kB, anon-rss:53000000kB, file-rss:22000kB, shmem-rss:41000kB, UID:1000 pgtables:118000kB oom_score_adj:200"),
  k("2026-08-03T22:04:33.241668-04:00", "oom_reaper: unable to reap pid:4100002 (python)"),
  k("2026-08-03T22:04:33.241790-04:00", "example-agent invoked oom-killer: gfp_mask=0x440dc0(GFP_KERNEL_ACCOUNT|__GFP_ZERO|__GFP_COMP), order=0, oom_score_adj=0"),
  k("2026-08-03T22:04:33.243902-04:00", "oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=example-agent.service,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/zb-studio-next.service,task=next-server (v1,pid=4100003,uid=1000"),
  k("2026-08-03T22:04:33.244117-04:00", "Out of memory: Killed process 4100003 (next-server (v1) total-vm:52000000kB, anon-rss:0kB, file-rss:1500kB, shmem-rss:0kB, UID:1000 pgtables:21000kB oom_score_adj:200"),
  s("2026-08-03T22:04:36.604433-04:00", `${UNIT}: Main process exited, code=killed, status=9/KILL`),
  s("2026-08-03T22:04:36.604981-04:00", `${UNIT}: Failed with result 'signal'.`),
  s("2026-08-03T22:04:36.605502-04:00", `${UNIT}: Consumed 6min 41.118s CPU time, 1.1G memory peak, 0B memory swap peak.`),
  /* Life 3, ended by kill 4 while a Run and a batch covered it. */
  s("2026-08-04T09:02:14.771806-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`),
  k("2026-08-04T09:13:47.402000-04:00", "sd-example invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=100"),
  k("2026-08-04T09:13:47.488000-04:00", `oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=system.slice,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/${UNIT},task=python,pid=4200001,uid=1000`),
  k("2026-08-04T09:13:47.489000-04:00", "Out of memory: Killed process 4200001 (python) total-vm:440000000kB, anon-rss:50000000kB, file-rss:33000kB, shmem-rss:12000kB, UID:1000 pgtables:116000kB oom_score_adj:500"),
  k("2026-08-04T09:13:50.021000-04:00", "oom_reaper: reaped process 4200001 (python), now anon-rss:0kB, file-rss:0kB, shmem-rss:0kB"),
  s("2026-08-04T09:13:51.039000-04:00", `${UNIT}: Main process exited, code=killed, status=9/KILL`),
  s("2026-08-04T09:13:51.039500-04:00", `${UNIT}: Failed with result 'oom-kill'.`),
  s("2026-08-04T09:13:51.040000-04:00", `${UNIT}: Consumed 7min 3.500s CPU time, 47.9G memory peak, 3.1G memory swap peak.`),
  s("2026-08-04T09:14:11.177000-04:00", `${UNIT}: Scheduled restart job, restart counter is at 1.`),
  /* Life 4 is stopped by a switch into d0: its Stopping line already carries d0's description. */
  s("2026-08-04T09:14:11.195000-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`),
  s("2026-08-04T09:38:23.296000-04:00", `Stopping ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (d0)...`),
  s("2026-08-04T09:38:24.774000-04:00", `Stopped ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (d0).`),
  s("2026-08-04T09:38:24.774100-04:00", `${UNIT}: Consumed 6min 50.250s CPU time, 33.2G memory peak, 0B memory swap peak.`),
  /* Life 5 has not ended in the record. */
  s("2026-08-04T09:38:24.783000-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (d0).`),
  "",
].join("\n");

/* The sampler around kill 4 (New York wall time, no date): the victim's pid, then the process gone, then no main process. */
const KILL_MEMWATCH = "fixture-kill-memwatch.log";
const MEMWATCH = [
  "09:13:38 877 0 4200001 48870 3610",
  "09:13:40 604 0 4200001 49012 3610",
  "09:13:42 411 0 4200001 49133 3610",
  "09:13:47 1502 655 4200001  ",
  "09:13:51 118204 3902 0 0 0",
  "",
].join("\n");
const MEMWATCH_MTIME_S = Date.parse("2026-08-04T13:13:51.500Z") / 1000;
/* Before kill 1, a sampler that followed ANOTHER pid: its samples are not the victim's. */
const OTHER_MEMWATCH_SOURCE = "fixture-other-memwatch.log";
const OTHER_MEMWATCH = "19:37:33 5000 100 4999999 50000 10\n19:37:35 4000 100 4999999 50100 10\n";
const OTHER_MEMWATCH_MTIME_S = Date.parse("2026-08-03T23:37:35.500Z") / 1000;

/* ---------------------------------------------------------------- test 1 */

test("the kernel-record reader never invents a number: absent or malformed reads null, a sum with a missing part is null, and 0 kB is a reading", () => {
  const self = oom.oomRecordSelftest();
  assert.equal(self.ok, true, JSON.stringify(self.checks.filter((check) => !check.ok)));
  assert.ok(self.checks.length >= 10);

  const whole = oom.parseOomVictim("Out of memory: Killed process 4300001 (python) total-vm:1000kB, anon-rss:700kB, file-rss:200kB, shmem-rss:100kB, UID:1000 pgtables:30kB oom_score_adj:500");
  assert.deepEqual([whole.anonRssKb, whole.fileRssKb, whole.shmemRssKb, whole.rssKb, whole.totalVmKb, whole.pgtablesKb, whole.oomScoreAdj], [700, 200, 100, 1000, 1000, 30, 500]);
  for (const [field, line] of [
    ["anonRssKb", "Out of memory: Killed process 4300001 (python) total-vm:1000kB, file-rss:200kB, shmem-rss:100kB, UID:1000 pgtables:30kB oom_score_adj:500"],
    ["fileRssKb", "Out of memory: Killed process 4300001 (python) total-vm:1000kB, anon-rss:700kB, shmem-rss:100kB, UID:1000 pgtables:30kB oom_score_adj:500"],
    ["shmemRssKb", "Out of memory: Killed process 4300001 (python) total-vm:1000kB, anon-rss:700kB, file-rss:200kB, UID:1000 pgtables:30kB oom_score_adj:500"],
  ]) {
    const read = oom.parseOomVictim(line);
    assert.equal(read[field], null, `${field} is absent, so it is null, not 0`);
    assert.equal(read.rssKb, null, `with ${field} absent the resident sum is not known`);
  }
  const malformed = oom.parseOomVictim("Out of memory: Killed process 4300001 (python) total-vm:1000MB, anon-rss:seven, file-rss:200kB, shmem-rss:100kB, UID:x pgtables: oom_score_adj:");
  assert.deepEqual([malformed.totalVmKb, malformed.anonRssKb, malformed.uid, malformed.pgtablesKb, malformed.oomScoreAdj, malformed.rssKb], [null, null, null, null, null, null], "another unit, a word or nothing is not a number");
  const reaped = oom.parseOomReap("oom_reaper: reaped process 4300001 (python), now anon-rss:0kB, file-rss:0kB, shmem-rss:0kB");
  assert.deepEqual([reaped.anonRssKb, reaped.fileRssKb, reaped.shmemRssKb], [0, 0, 0], "a reaped 0 kB IS a reading");
  assert.equal(oom.parseOomVictim("Memory cgroup out of memory: Killed process 1 (x)"), null, "not the global kill line: not read as one");

  const summary = oom.parseOomKillSummary("oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=example.service,mems_allowed=0,global_oom,task_memcg=/a/b/zb-comfy.service,task=py,thon,pid=4300002,uid=1000");
  assert.deepEqual([summary.cpuset, summary.unit, summary.task, summary.pid], ["example.service", "zb-comfy.service", "py,thon", 4300002], "a comm holding a comma still ends at its pid");

  const consumed = oom.parseUnitConsumed(`${UNIT}: Consumed 5.482s CPU time, 1.4G memory peak.`, UNIT);
  assert.deepEqual([consumed.cpuSeconds, consumed.memoryPeakBytes, consumed.swapPeakBytes, consumed.swapPeakText], [5.482, Math.round(1.4 * 1024 ** 3), null, null], "no swap figure printed: null, not 0B");
  assert.equal(oom.parseUnitConsumed(`${UNIT}: Consumed 3min CPU time, 0B memory swap peak.`, UNIT).swapPeakBytes, 0, "0B printed is 0");
  assert.equal(oom.systemdBytes("12.5Q"), null);
  assert.equal(oom.systemdSeconds("3 fortnights"), null);
});

/* ---------------------------------------------------------------- test 2 */

function journalRows(text) {
  /* The rows the import keeps, in its reader's shape. */
  return text.split("\n").filter(Boolean).map((line) => {
    const match = /^(\S+) \S+ (kernel|systemd)(?:\[\d+\])?: (.*)$/.exec(line);
    const [, stamp, identifier, message] = match;
    const kind = identifier === "kernel"
      ? (/invoked oom-killer/.test(message) ? "oom-invoked" : message.startsWith("oom-kill:") ? "oom-kill" : message.startsWith("Out of memory") ? "oom-killed" : "oom-reaper")
      : message.startsWith("Started") ? "comfy-started" : message.startsWith("Stopping") ? "comfy-stopping" : message.startsWith("Stopped") ? "comfy-stopped"
        : / Consumed /.test(message) ? "comfy-consumed" : /Main process exited/.test(message) ? "comfy-exited" : /Failed with result/.test(message) ? "comfy-failed" : "comfy-restart-scheduled";
    return { at: new Date(Date.parse(stamp.replace(/\.(\d{3})\d*/, ".$1"))).toISOString(), stamp, identifier, kind, pid: null, unit: null, message };
  });
}

test("lives are labelled by their Started line, kills join the life they fall inside by time, and a double kill pairs each summary with its own invocation", () => {
  const derived = deriveMachineRecord(journalRows(JOURNAL), { unit: UNIT });
  assert.equal(derived.unreadStamps, 0);
  assert.equal(derived.offsetMinutes, -240);
  assert.equal(derived.lives.length, 6);
  const [orphan, first, second, third, switched, open] = derived.lives;
  assert.deepEqual([orphan.startedAt, orphan.end, orphan.label, orphan.stoppingDescription], [null, "stopped", null, "ZeroBandwidth Spark STUDIO ComfyUI (D0)"], "the record holds its end, not its start");
  assert.deepEqual([first.label, first.end, first.result, first.restartCounter, first.consumed.memoryPeakText, first.death], ["studio", "killed", "oom-kill", 1, "49.3G", 1]);
  assert.deepEqual([second.result, second.death, second.consumed.swapPeakBytes], ["signal", 2, 0], "systemd's 'signal' is kept as written beside the kernel's kill");
  assert.deepEqual([third.death, third.restartCounter], [4, 1]);
  assert.equal(switched.label, "studio", "labelled by its Started line");
  assert.equal(switched.stoppingDescription, "ZeroBandwidth Spark STUDIO ComfyUI (d0)", "its Stopping line already names the next life's mode");
  assert.deepEqual([open.label, open.end, open.endedAt], ["d0", "open", null]);

  assert.equal(derived.deaths.length, 4);
  const [one, two, three, four] = derived.deaths;
  assert.deepEqual([one.victim.pid, one.comfy, one.life, one.exitAfterSeconds, one.invocation.invoker, one.reap.outcome], [4100001, true, 1, 3.381, "in:imuxsock", "reaped"]);
  assert.deepEqual([two.invocation.invoker, two.summary.cpuset, two.reap.outcome, two.life], ["cupsd", "cups.service", "unable", 2]);
  assert.deepEqual([three.invocation.invoker, three.unit, three.comfy, three.life, three.victim.comm, three.victim.rssKb], ["example-agent", "zb-studio-next.service", false, null, "next-server (v1", 1500], "the second kill of the pair has its own invoker");
  assert.equal(three.reap, null, "no reaper line for Next's pid");
  assert.deepEqual([four.victim.rssKb, four.life, four.exitAfterSeconds, four.at], [50045000, 3, 3.55, "2026-08-04T13:13:47.489Z"]);
  assert.ok(four.lines.some((line) => /Scheduled restart/.test(line.message)) && four.lines.every((line) => Math.abs(Date.parse(line.at) - Date.parse(four.at)) <= 120_000), "the lines within two minutes either side");
});

/* ---------------------------------------------------------------- test 3 */

function post(route, query, body) {
  return route.POST(new NextRequest(`http://cockpit.test/api/system/host-logs/x?${new URLSearchParams(query)}`, { method: "POST", body, headers: { "content-type": "text/plain" } }));
}

function insertJob({ id, kind = "render-stage", jobClass = "gpu", status = "stopped", createdAt, startedAt, finishedAt, payload = {}, result = {}, stage = "clip", projectId = "p-machine", shotId = "s-machine", resourceType = null, resourceId = null, lastError = null }) {
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, resource_type, resource_id, payload_json, result_json, last_error, created_at, updated_at, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, kind, jobClass, status, projectId, shotId, stage, resourceType, resourceId, JSON.stringify(payload), JSON.stringify(result), lastError, createdAt, finishedAt ?? startedAt ?? createdAt, startedAt ?? null, finishedAt ?? null);
}

function insertTelemetry({ id, jobId, gpu, engine = null, createdAt, startedAt, finishedAt }) {
  cockpitDb().prepare(
    `INSERT INTO telemetry_render_attempts (id, job_id, kind, stage, status, context_json, created_at, updated_at, started_at, finished_at)
     VALUES (?, ?, 'render-stage', 'clip', 'stopped', ?, ?, ?, ?, ?)`,
  ).run(id, jobId, JSON.stringify({ gpu, ...(engine ? { engine } : {}) }), createdAt, finishedAt, startedAt, finishedAt);
}

const RUN = "a1000000-0000-4000-8000-000000000001";
const BATCH = "a1000000-0000-4000-8000-000000000002";
const BEFORE = "a1000000-0000-4000-8000-000000000003";
const REFUSED = "a1000000-0000-4000-8000-000000000004";
const SURVIVOR = "a1000000-0000-4000-8000-000000000005";

let seeded = null;
async function seed() {
  if (seeded) return seeded;
  assert.equal((await post(journalRoute, {}, JOURNAL)).status, 201);
  assert.equal((await post(memwatchRoute, { source: KILL_MEMWATCH, modified: String(MEMWATCH_MTIME_S), timeZone: "America/New_York" }, MEMWATCH)).status, 201);
  assert.equal((await post(memwatchRoute, { source: OTHER_MEMWATCH_SOURCE, modified: String(OTHER_MEMWATCH_MTIME_S), timeZone: "America/New_York" }, OTHER_MEMWATCH)).status, 201);
  insertJob({
    id: RUN,
    createdAt: "2026-08-04T13:03:40.118Z",
    startedAt: "2026-08-04T13:03:40.207Z",
    finishedAt: "2026-08-04T13:26:02.655Z",
    payload: { stage: "clip", referenceSnapshot: { rawPrompt: SECRET, intent: { runEvidence: { currentInputs: { workflowPackage: { artifactId: "ltx25-i2v-two-stage-bf16", revisionId: "ltx25-i2v-two-stage-bf16@sha256:0" }, bindings: { prompt: SECRET } } } } } },
    result: { templateParity: { status: "submitted", submittingAt: "2026-08-04T13:05:31.904Z", receipt: { slots: [{ name: "prompt", expected: SECRET }] } } },
  });
  insertJob({ id: BATCH, kind: "render-batch", jobClass: "cpu", stage: null, shotId: null, createdAt: "2026-08-04T13:03:39.700Z", startedAt: "2026-08-04T13:03:39.800Z", finishedAt: "2026-08-04T13:29:00.000Z" });
  /* Ended one millisecond before the kill: its span does not cover it. */
  insertJob({ id: BEFORE, shotId: "s-before", createdAt: "2026-08-04T13:08:00.000Z", startedAt: "2026-08-04T13:08:00.000Z", finishedAt: "2026-08-04T13:13:47.488Z", result: { templateParity: { status: "submitted", submittingAt: "2026-08-04T13:08:01.000Z" } } });
  /* A row carrying the terminal kind guardian-refused (the tally reads only that field; the Workflow Package worker writes it). */
  insertJob({ id: REFUSED, shotId: "s-refused", createdAt: "2026-08-04T14:00:00.000Z", startedAt: "2026-08-04T14:00:00.100Z", finishedAt: "2026-08-04T14:00:00.200Z", status: "failed", result: { workflowPackageTerminalIntent: { kind: "guardian-refused" } } });
  insertTelemetry({ id: RUN, jobId: RUN, createdAt: "2026-08-04T13:03:40.200Z", startedAt: "2026-08-04T13:03:40.207Z", finishedAt: "2026-08-04T13:26:02.655Z", gpu: { vramPeakMb: 118500, hostPeakMb: 119020, samples: 240, peakScope: "box-wide", preSubmitMemAvailableMb: 101500, minMemAvailableMb: 612, minMemFreeMb: 533, minSwapFreeMb: 0, memorySamples: 251 }, engine: { argv: "--listen 127.0.0.1 --port 18999 --gpu-only" } });
  insertTelemetry({ id: SURVIVOR, jobId: SURVIVOR, createdAt: "2026-08-04T15:00:00.000Z", startedAt: "2026-08-04T15:00:00.000Z", finishedAt: "2026-08-04T15:10:00.000Z", gpu: { peakScope: "box-wide", preSubmitMemAvailableMb: 40000, minMemAvailableMb: 19000, minSwapFreeMb: 1200, memorySamples: 40 } });
  const response = await deathsRoute.GET();
  assert.equal(response.status, 200);
  const body = await response.text();
  seeded = { body, view: JSON.parse(body) };
  return seeded;
}

test("the route joins a Run by time only when its span covers the kill, memwatch by pid, and never carries the Run's words", async () => {
  const { body, view } = await seed();
  assert.equal(body.includes(SECRET), false, "the Run's prompt is nowhere in the answer");
  assert.equal(view.selftest.ok, true);
  assert.equal(view.deaths.length, 4);
  const four = view.deaths[3];
  assert.deepEqual(four.runs.map((run) => run.runId).sort(), [RUN, BATCH].sort(), "the Run and the batch cover it; the Run that ended a millisecond before does not");
  const run = four.runs.find((entry) => entry.runId === RUN);
  assert.deepEqual([run.admission.state, run.admission.at, run.admission.phrase, run.packageId, run.loadFloor.gib, run.memoryPolicy.id, run.memoryPolicy.source], ["submitted", "2026-08-04T13:05:31.904Z", null, "ltx25-i2v-two-stage-bf16", 32, "studio", "flags"]);
  assert.deepEqual([run.telemetry.preSubmitMemAvailableMb, run.telemetry.minMemAvailableMb, run.telemetry.minSwapFreeMb], [101500, 612, 0]);
  assert.equal(four.runs.find((entry) => entry.runId === BATCH).jobClass, "cpu");

  assert.equal(four.memwatch.pidMatch, true, "the sampler's pid is the kernel's victim pid");
  assert.deepEqual(four.memwatch.sources, [KILL_MEMWATCH]);
  assert.equal(four.memwatch.points.length, 5);
  assert.deepEqual([four.memwatch.lastReading.tMs, four.memwatch.lastReading.comfyRssMb], [Date.parse("2026-08-04T13:13:42Z"), 49133], "the last sample before the kill that read the victim");
  assert.deepEqual(four.memwatch.points.filter((point) => point.note === "process-gone").map((point) => point.comfyRssMb), [null], "the gone process's RSS stays null");
  const one = view.deaths[0];
  assert.deepEqual([one.memwatch.sources, one.memwatch.points.length, one.memwatch.pidMatch, one.memwatch.lastReading], [[OTHER_MEMWATCH_SOURCE], 2, false, null], "samples of another pid are shown, never read as the victim's");
  for (const death of view.deaths.slice(1, 3)) {
    assert.deepEqual([death.runs.length, death.memwatch.pidMatch, death.memwatch.points.length], [0, null, 0], `kill ${death.index}: nothing covers it`);
  }
  assert.equal(one.runs.length, 0);

  assert.equal(view.ledger.firstRunAt, "2026-08-04T13:03:39.700Z");
  assert.equal(view.ledger.firstTelemetryReadingAt, "2026-08-04T13:03:40.200Z");
  assert.deepEqual(view.refusals.byKind.map((row) => row.runId), [REFUSED]);
  assert.equal(view.refusals.runsOnLedger, 4);
  assert.deepEqual(view.nearMisses.map((dot) => [dot.runId, dot.death]).sort(), [[RUN, 4], [SURVIVOR, null]].sort());
  assert.equal(view.floors.ltxBf16Gib, 32);
  assert.equal(view.lives.find((life) => life.death === 4).label, "studio");

  const exports = Object.keys(deathsRoute).filter((name) => /^(POST|PUT|PATCH|DELETE)$/.test(name));
  assert.deepEqual(exports, [], "the deaths route only reads");
});

/* ---------------------------------------------------------------- test 4 */

test("the report card counts only what the records hold", async () => {
  const { view } = await seed();
  const card = machineReportCard(view);
  assert.deepEqual([card.kills, card.comfyKills, card.withRun, card.admittedDeaths, card.beforeLedger, card.noRun, card.refusalsByKind, card.refusalsByPhrase], [4, 3, 1, 1, 2, 0, 1, 0]);
  assert.deepEqual(card.rows.map((row) => row.ran), ["before-ledger", "before-ledger", "not-comfy", "run"]);
  const four = card.rows[3];
  assert.deepEqual([four.runs, four.admitted, four.refused, four.preSubmitMb, four.loadFloorGib, four.aboveFloors], [[RUN], 1, 0, 101500, 32, true], "the batch is not a GPU Run and is not counted as admitted");
  assert.equal(card.closestSurvivor.runId, SURVIVOR, "the lowest Run whose span covers no kill");
});

/* ---------------------------------------------------------------- test 5 */

const MACHINE_MODULES = [
  "@/components/rnd/lab/viz/machine/machine-mode",
  "@/components/rnd/lab/viz/machine/machine-lifeline",
  "@/components/rnd/lab/viz/machine/machine-report-card",
  "@/components/rnd/lab/viz/machine/machine-autopsy",
  "@/components/rnd/lab/viz/machine/machine-autopsy-timeline",
  "@/components/rnd/lab/viz/use-chart-width",
];

async function mountMachine(t, view) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    requests.push({ url: String(input), method: (init.method ?? "GET").toUpperCase() });
    return new Response(JSON.stringify(view), { status: 200, headers: { "content-type": "application/json" } });
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MACHINE_MODULES });
  const { MachineMode } = await runtime.load("@/components/rnd/lab/viz/machine/machine-mode");
  for (let round = 0; round < 4; round += 1) {
    runtime.render(MachineMode, {});
    await runtime.flushEffects();
  }
  t.after(() => { runtime.dispose(); globalThis.fetch = originalFetch; });
  return { requests, draw: () => runtime.render(MachineMode, {}) };
}

test("Machine mode reads with one GET, opens a kill from the report card, withholds numbers when the reader fails its self-test, and holds no box that scrolls itself", async (t) => {
  const { view } = await seed();
  const { requests, draw } = await mountMachine(t, view);
  assert.deepEqual(requests, [{ url: "/api/system/host-logs/deaths", method: "GET" }]);
  let tree = draw();
  assert.match(text(tree), /Kill 4 of 4/, "the most recent kill is open first");
  assert.match(text(tree), /joined by pid: exact/);
  assert.match(text(tree), /Matched by time overlap/);
  assert.match(text(tree), /47\.7 GiB/, "the victim's resident set, from the kernel's three counters (50,045,000 kB)");
  assert.match(text(tree), /The guardian's check comes before every submission; a render-stage Run it refuses fails instead, with the guardian's refusal sentence as its last_error/, "kill 4's Run is a render-stage clip: its lane writes no terminal kind");
  assert.equal(/settles (?:as|with the terminal kind) guardian-refused instead/.test(text(tree)), false, "no terminal kind is claimed for a lane that writes none");
  const killButton = (n) => renderedNodes(draw(), (node) => node.type === "button" && text(node).trim() === String(n))[0];
  assert.equal(killButton(1).props["aria-pressed"], false);
  await clickRendered(killButton(1));
  tree = draw();
  assert.equal(killButton(1).props["aria-pressed"], true);
  assert.match(text(tree), /Kill 1 of 4/);
  assert.match(text(tree), /No Run: the cockpit's Run ledger on this database begins/);
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], "opening a kill sends nothing");
  assert.equal(requests.length, 1);
  const toPool = (tree) => renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === "Open these minutes in the pool");
  assert.equal(toPool(tree).length, 0, "kill 1 has no Run and no memory series beside it: nothing for the Pool to lay out");
  await clickRendered(killButton(4));
  const [open] = toPool(draw());
  assert.ok(open, "kill 4 is covered by a GPU Run with memwatch beside it");
  await clickRendered(open);
  const pool = renderedNodes(draw(), (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/viz/machine/machine-pool:MachinePool")[0];
  assert.equal(pool?.props.windowId, `run:${RUN}`, "the Pool opens on the covering Run's span");
  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && text(node).trim() === "The deaths")[0]);

  const words = (node) => String(node?.props?.className ?? "").split(/\s+/).filter(Boolean);
  const selfScrolling = renderedNodes(tree, (node) => words(node).some((word) => /(?:^|:)(?:max-h-|overflow-y-(?:auto|scroll)$|overflow-(?:auto|scroll)$|sticky$)/.test(word)));
  assert.deepEqual(selfScrolling.map((node) => words(node).join(" ")), [], "no box in Machine mode has a max height, sticks or scrolls itself");

  const bare = { ...view, deaths: view.deaths.map((entry) => (entry.index === 4 ? { ...entry, memwatch: { ...entry.memwatch, points: [], lastReading: null, pidMatch: null }, flights: [] } : entry)) };
  const noSeries = await mountMachine(t, bare);
  assert.match(text(noSeries.draw()), /Kill 4 of 4/);
  assert.equal(renderedNodes(noSeries.draw(), (node) => node.type === "button" && text(node).trim() === "Open these minutes in the pool").length, 0, "a Run covers kill 4 but no memory series was kept beside it: no Pool link");

  const failed = { ...view, selftest: { ok: false, checks: [{ name: "a known answer", ok: false, detail: "read 0, expected null" }] } };
  const second = await mountMachine(t, failed);
  const withheld = text(second.draw());
  assert.match(withheld, /reader FAILED its self-test/);
  assert.match(withheld, /its numbers are withheld here/);
  assert.equal(/47\.7 GiB/.test(withheld), false, "no number from a reader that failed its own known answers");
});

/* --------------------------------------------------------------- test 5b */

test("the lifeline's height does not depend on its width: markers stack into a fixed number of levels", async (t) => {
  const crowded = [100, 101, 102, 103, 104, 105, 400];
  const levels = stackMarkers(crowded);
  assert.ok(levels.every((level) => level >= 0 && level < MARKER_LEVELS), `at most ${MARKER_LEVELS} levels: ${levels}`);
  assert.deepEqual(levels.slice(0, 4), [0, 1, 2, 3]);
  assert.equal(levels[6], 0, "a marker with room goes back to the first level");

  const { view } = await seed();
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/machine/machine-lifeline", "@/components/rnd/lab/viz/use-chart-width"] });
  t.after(() => runtime.dispose());
  const { MachineLifeline } = await runtime.load("@/components/rnd/lab/viz/machine/machine-lifeline");
  const heightFor = (deaths) => renderedNodes(runtime.render(MachineLifeline, { view: { ...view, deaths }, selected: null, onSelect: () => undefined }), (node) => node.type === "svg")[0].props.height;
  const piled = Array.from({ length: 9 }, (_, index) => ({ ...view.deaths[0], index: index + 1 }));
  assert.equal(heightFor(piled), heightFor(view.deaths.slice(0, 1)), "nine kills in one instant draw no taller than one");
});

/* ---------------------------------------------------------------- test 6 */

test("the link: ?mode=machine and ?machine=1 open Machine mode, a project still opens Film mode, and the shell hands the tab its mode", async () => {
  assert.equal(parseVisualizeLink({ mode: "machine" }).mode, "machine");
  assert.equal(parseVisualizeLink({ machine: "1" }).mode, "machine");
  assert.equal(parseVisualizeLink({ machine: "1", project: "5e658fe5-dac0-49ad-aa4c-f6a639e70c61" }).mode, "film");
  assert.equal(parseVisualizeLink({ machine: "yes" }).mode, "take");
  assert.equal(visualizeHref({ mode: "machine" }), "/rnd?tab=visualize&mode=machine");

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/lab-shell"] });
  const { LabShell } = await runtime.load("@/components/rnd/lab/lab-shell");
  const draw = () => runtime.render(LabShell, { initialTab: "visualize", fromQuery: true, hostLabel: "DGX Spark", modelFactCounts: { executionTemplates: 0, sovereignTemplates: 0, ltxNodeClassesUsed: 0 }, offers: [], visualize: parseVisualizeLink({ mode: "machine" }) });
  const lazy = (tree) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/viz/visualize-lazy:LabVisualizeTabLazy")[0];
  assert.equal(lazy(draw()).props.mode, "machine");
  lazy(draw()).props.onModeChange("take");
  assert.deepEqual(runtime.navigation.at(-1), { method: "replace", args: ["/rnd?tab=visualize", { scroll: false }] });
  lazy(draw()).props.onModeChange("machine");
  assert.deepEqual(runtime.navigation.at(-1), { method: "replace", args: ["/rnd?tab=visualize&mode=machine", { scroll: false }] });
  runtime.dispose();

  const root = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/visualize-root"] });
  const { LabVisualize } = await root.load("@/components/rnd/lab/viz/visualize-root");
  const modes = [];
  const machine = root.render(LabVisualize, { mode: "machine", onModeChange: (mode) => modes.push(mode) });
  assert.equal(renderedNodes(machine, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/viz/visualize-tab:LabVisualizeTab").length, 0, "the take view is not mounted in Machine mode");
  const button = (tree, label) => renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === label)[0];
  assert.equal(button(machine, "The machine").props["aria-pressed"], true);
  await clickRendered(button(root.render(LabVisualize, { mode: "take", initialRunId: null, onModeChange: (mode) => modes.push(mode) }), "The machine"));
  assert.deepEqual(modes, ["machine"]);
  root.dispose();
});

/* --------------------------------------------------------------- test 6b */

/*
 * A render-stage Run the guardian refused: that lane writes no terminal kind,
 * it fails the Run with the guardian's sentence as last_error. Two more kills
 * in a later dump (invented, like the rest): kill 5 covered by a clip Run
 * refused that way, kill 6 by one whose row records a submission and whose
 * last error happens to hold a refusal sentence (admitted: the guardian's
 * check comes before the submission). Runs after test 5 on purpose: the
 * tests above read the first seed's memoized view.
 */
const LATER_JOURNAL = [
  s("2026-08-06T06:00:00.000000-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`),
  k("2026-08-06T06:30:05.100000-04:00", "sd-example invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=100"),
  k("2026-08-06T06:30:05.150000-04:00", `oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=system.slice,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/${UNIT},task=python,pid=4300101,uid=1000`),
  k("2026-08-06T06:30:05.151000-04:00", "Out of memory: Killed process 4300101 (python) total-vm:400000000kB, anon-rss:40000000kB, file-rss:20000kB, shmem-rss:10000kB, UID:1000 pgtables:90000kB oom_score_adj:500"),
  s("2026-08-06T06:30:08.000000-04:00", `${UNIT}: Main process exited, code=killed, status=9/KILL`),
  s("2026-08-06T06:30:08.000500-04:00", `${UNIT}: Failed with result 'oom-kill'.`),
  s("2026-08-06T06:31:00.000000-04:00", `Started ${UNIT} - ZeroBandwidth Spark STUDIO ComfyUI (studio).`),
  k("2026-08-06T07:00:05.100000-04:00", "sd-example invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=100"),
  k("2026-08-06T07:00:05.150000-04:00", `oom-kill:constraint=CONSTRAINT_NONE,nodemask=(null),cpuset=system.slice,mems_allowed=0,global_oom,task_memcg=/user.slice/user-1000.slice/user@1000.service/app.slice/${UNIT},task=python,pid=4300102,uid=1000`),
  k("2026-08-06T07:00:05.151000-04:00", "Out of memory: Killed process 4300102 (python) total-vm:400000000kB, anon-rss:41000000kB, file-rss:20000kB, shmem-rss:10000kB, UID:1000 pgtables:90000kB oom_score_adj:500"),
  s("2026-08-06T07:00:08.000000-04:00", `${UNIT}: Main process exited, code=killed, status=9/KILL`),
  s("2026-08-06T07:00:08.000500-04:00", `${UNIT}: Failed with result 'oom-kill'.`),
  "",
].join("\n");
const PHRASE_REFUSED = "a1000000-0000-4000-8000-000000000006";
const SUBMITTED_THEN_PHRASE = "a1000000-0000-4000-8000-000000000007";
/* The engine floor's own sentence (lib/projects/model-residency.ts heavyRefuseMessage), with invented numbers. */
const REFUSAL_SENTENCE = "Host memory is too tight for ltx (9GB free, needs ~24GB MemAvailable). Spark keeps models resident; wait until occupancy drops.";

test("a render-stage Run refused by the guardian counts as refused for its kill, found by the sentence in last_error; a Run whose row records a submission stays admitted", async (t) => {
  const { view: first } = await seed();
  assert.equal((await post(journalRoute, {}, LATER_JOURNAL)).status, 201);
  insertJob({ id: PHRASE_REFUSED, shotId: "s-phrase", status: "failed", createdAt: "2026-08-06T10:30:00.000Z", startedAt: "2026-08-06T10:30:00.100Z", finishedAt: "2026-08-06T10:30:10.000Z", result: { templateParity: { status: "prepared" } }, lastError: REFUSAL_SENTENCE });
  insertJob({ id: SUBMITTED_THEN_PHRASE, shotId: "s-later", status: "failed", createdAt: "2026-08-06T11:00:00.000Z", startedAt: "2026-08-06T11:00:00.100Z", finishedAt: "2026-08-06T11:00:20.000Z", result: { templateParity: { status: "submitted", submittingAt: "2026-08-06T11:00:01.000Z" } }, lastError: `A later attempt: ${REFUSAL_SENTENCE}` });
  const response = await deathsRoute.GET();
  assert.equal(response.status, 200);
  const view = JSON.parse(await response.text());
  assert.equal(view.deaths.length, first.deaths.length + 2);
  const five = view.deaths.find((death) => death.index === 5);
  const six = view.deaths.find((death) => death.index === 6);
  assert.deepEqual(five.runs.map((run) => [run.runId, run.kind, run.admission.state, run.admission.phrase]), [[PHRASE_REFUSED, "render-stage", "guardian-refused", "Host memory is too tight for "]]);
  assert.match(five.runs[0].admission.field, /^last_error .*exact phrase/, "the field it was read from, and how");
  assert.deepEqual(six.runs.map((run) => [run.runId, run.admission.state, run.admission.phrase]), [[SUBMITTED_THEN_PHRASE, "submitted", null]], "a row that records a submission was admitted, whatever its last error says");
  assert.deepEqual(view.refusals.byPhrase.map((row) => row.runId), [PHRASE_REFUSED], "the tally on record reads refusals by the same rule");

  const card = machineReportCard(view);
  const row = (death) => card.rows.find((entry) => entry.death === death);
  assert.deepEqual([row(5).ran, row(5).refused, row(5).refusedByPhrase, row(5).admitted], ["run", 1, 1, 0], "refused per kill, by the sentence");
  assert.deepEqual([row(6).refused, row(6).admitted], [0, 1]);
  assert.deepEqual([card.refusalsByKind, card.refusalsByPhrase], [1, 1]);

  const { draw } = await mountMachine(t, view);
  const killButton = (n) => renderedNodes(draw(), (node) => node.type === "button" && text(node).trim() === String(n))[0];
  await clickRendered(killButton(5));
  const tree = draw();
  assert.match(text(tree), /Kill 5 of 6/);
  assert.match(text(tree), /Refused by the guardian: the Run's last_error holds the guardian's refusal sentence "Host memory is too tight for", found by exact phrase/);
  assert.match(text(tree), /refused 1 \(by the sentence in last_error, exact phrase\)/, "the report card's Guardian column says how it was found");
  assert.deepEqual(guardianRefusalRecord("workflow-package").includes("terminal kind guardian-refused"), true);
  assert.deepEqual(/terminal kind guardian-refused instead/.test(guardianRefusalRecord("render-stage")), false, "a render-stage Run is never said to settle with a terminal kind");
});

/* ---------------------------------------------------------------- test 7 */

test("only the host-logs routes import the machine readers, so no export or publishable route can carry them", () => {
  const readers = ["@/lib/system/machine-deaths-server", "@/lib/system/host-log-import-server", "@/lib/system/pool-ledger-server"];
  const allowed = new Set([
    "app/api/system/host-logs/deaths/route.ts",
    "app/api/system/host-logs/journal/route.ts",
    "app/api/system/host-logs/memwatch/route.ts",
    "app/api/system/host-logs/pool/route.ts",
    "lib/system/machine-deaths-server.ts",
    /* The Pool (v2 row 12) reads the same imports and Machine mode's Run view; only its host-logs route reads it. */
    "lib/system/pool-ledger-server.ts",
  ]);
  const offenders = [];
  const walk = (directory) => {
    for (const name of readdirSync(directory)) {
      if (name === "node_modules" || name === ".next") continue;
      const full = path.join(directory, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|mjs|js)$/.test(name)) {
        const relative = path.relative(process.cwd(), full);
        if (allowed.has(relative)) continue;
        const source = readFileSync(full, "utf8");
        for (const reader of readers) if (source.includes(`"${reader}"`) || source.includes(`'${reader}'`)) offenders.push(`${relative} imports ${reader}`);
      }
    }
  };
  for (const root of ["app", "lib", "components", "scripts"]) walk(path.join(process.cwd(), root));
  assert.deepEqual(offenders, []);
  assert.match(readFileSync("app/api/system/host-logs/deaths/route.ts", "utf8"), /@\/lib\/system\/machine-deaths-server/, "the one route that reads it is on the list because it does");
  assert.match(readFileSync("app/api/system/host-logs/pool/route.ts", "utf8"), /@\/lib\/system\/pool-ledger-server/, "and so is the Pool's");
});
