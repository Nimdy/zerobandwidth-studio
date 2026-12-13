/**
 * AN AVAILABLE POOL IS NOT A FREE ONE: MEASURED AT EVERY LAUNCH, NEVER ACTED
 * ON (DGX Spark, 2026-11-24).
 *
 * 2026-11-23 23:58 UTC: both launches of a guarded planner start died 55 ms
 * in, at `cudaSetDevice` (NV_ERR_NO_MEMORY from `kgrctxAllocMainCtxBuffer`),
 * and four minutes later read MemAvailable 113.1 GiB, MemFree 11.4 GiB, 89.0
 * GiB of page cache and no free block above 4 MiB in the Normal zone (the
 * fixtures below use 11.9 GiB free; the studio's share of the cache at 23:58
 * was never read). The guardian's pool reader is
 * MemAvailable, so it saw room, and held the start with no word about memory.
 *
 * The guarded start now READS what the kernel has before every launch
 * (`memoryAtLaunch`: MemFree, the Normal zone's largest free blocks, the page
 * cache charged to app.slice and outside it) and a held start reports it. It reclaims nothing: a
 * reclaim of the studio's page cache before each launch was built and removed
 * after the live cells of 2026-11-24, where C1, C2 and C2r all started without
 * one, C2 and C2r with less free memory than 23:58 and no free block of 8 MiB.
 *
 * These tests drive the real guarded start and the real host-memory reader
 * against a FAKE /proc and a FAKE cgroup tree in a temp dir, a stand-in for
 * planner-server.sh that dies the way the driver did, and the real idle ComfyUI
 * restart with the real heavy slot and switch journal in the isolated
 * database. The rig also hands the guardian a `reclaimStudioCache` tripwire
 * (the removed dependency's name) and keeps an empty memory.reclaim in the fake
 * cgroup: neither may ever be touched. Nothing real is read, written, started
 * or restarted.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const planner = await import("@/lib/projects/planner-residency");
const memory = await import("@/lib/projects/planner-host-memory");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const lock = await import("@/lib/comfy/ltx-lock");
const { cockpitDb } = await import("@/lib/server/sqlite");

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const KIB_PER_GIB = 1024 ** 2;
/* The trigger the removed reclaim used: MemFree below 48 GiB (43.3 GiB measured draw + 4 GiB margin). */
const OLD_TRIGGER_GIB = 48;
const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });
const SLOT = "comfy-policy:idle:7:planner-start:pid-test";
const APP_SLICE = "/user.slice/user-1000.slice/user@1000.service/app.slice";
const NEXT_CGROUP = `0::${APP_SLICE}/zb-studio-next.service\n`;
const PASS = Object.freeze({ jobId: "pass-mem", projectId: "p-planner-memory", stage: "film-design-style" });

/* The Normal zone's free blocks, orders 0..13, read off the Spark (evidence/…/host-memory-after-start.txt and after-drop-1.txt). */
const BUDDY_2358 = [41401, 63967, 32809, 37162, 26373, 17045, 9229, 3707, 358, 255, 1, 0, 0, 0];
const BUDDY_0050 = [662649, 644182, 498703, 342450, 221436, 129361, 69123, 31708, 12168, 5063, 825, 103, 5, 0];

const scratch = mkdtempSync(path.join(os.tmpdir(), "zb-planner-memory-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/*
 * A STAND-IN FOR brain/planner-server.sh --start. The real script's own lines
 * for a launch and for a server that died while starting; the "driver"
 * refuses by the rule the test names, reading the fake /proc at the moment of
 * the launch: `free` dies under a MemFree floor, `block` dies with no free
 * block of 8 MiB or more (order 11 at 4 KiB pages), `ok` never does. Every
 * launch appends what it saw to launches.log.
 */
const START_SCRIPT = path.join(scratch, "planner-start-stand-in.sh");
writeFileSync(START_SCRIPT, `#!/bin/bash
root=$1; rule=$2; floor_kb=$3
echo "starting planner brain (Qwen3.6-35B-A3B, GPU, ctx 65536, slots 1, prompt cache 1024 MiB) on :8092"
free_kb=$(awk '/^MemFree:/{print $2}' "$root/proc/meminfo")
big=$(awk '$4=="Normal"{n=0; for(i=16;i<=NF;i++) n+=$i; print n}' "$root/proc/buddyinfo")
echo "$free_kb $big" >> "$root/launches.log"
die() { echo "planner brain exited while starting: CUDA error: out of memory"; exit 1; }
case $rule in
  free) [ "$free_kb" -ge "$floor_kb" ] || die ;;
  block) [ "$big" -gt 0 ] || die ;;
esac
echo "planner brain online — http://127.0.0.1:8092"
`);

function auxv(pageBytes) {
  const buffer = Buffer.alloc(48);
  buffer.writeBigUInt64LE(BigInt(16), 0); /* AT_HWCAP first, as the kernel writes it */
  buffer.writeBigUInt64LE(BigInt(0x1234), 8);
  buffer.writeBigUInt64LE(BigInt(6), 16); /* AT_PAGESZ */
  buffer.writeBigUInt64LE(BigInt(pageBytes), 24);
  return buffer; /* AT_NULL: the zeroed tail */
}

const kb = (gib) => Math.round(gib * KIB_PER_GIB);

/**
 * THE FAKE MACHINE. Free memory, the page cache charged to app.slice
 * (`studio*`: unmapped and mapped), the cache charged outside it, ComfyUI's CUDA allocations,
 * and the Normal zone's free blocks; rendered into /proc and the cgroup tree
 * on every change. Its memory.reclaim is an empty file that must stay so.
 */
function machine({
  free = 60,
  studioUnmapped = 10,
  studioMapped = 0.5,
  outside = 5,
  anon = 6,
  comfyCuda = 0.2,
  buddy = BUDDY_0050,
  selfCgroup = NEXT_CGROUP,
} = {}) {
  const root = mkdtempSync(path.join(scratch, "host-"));
  const state = { root, free, studioUnmapped, studioMapped, outside, anon, comfyCuda, buddy: [...buddy] };
  mkdirSync(path.join(root, "proc", "self"), { recursive: true });
  mkdirSync(path.join(root, "cgroup", APP_SLICE), { recursive: true });
  writeFileSync(path.join(root, "proc", "self", "auxv"), auxv(4096));
  writeFileSync(path.join(root, "proc", "self", "cgroup"), selfCgroup);
  state.reclaimFile = path.join(root, "cgroup", APP_SLICE, "memory.reclaim");
  writeFileSync(state.reclaimFile, "");
  state.reclaimMtimeMs = statSync(state.reclaimFile).mtimeMs;
  writeFileSync(path.join(root, "launches.log"), "");
  state.cached = () => state.studioUnmapped + state.studioMapped + state.outside;
  state.available = () => state.free + state.studioUnmapped + state.outside;
  state.render = () => {
    writeFileSync(path.join(root, "proc", "meminfo"), [
      "MemTotal:       127598636 kB",
      `MemFree:        ${kb(state.free)} kB`,
      `MemAvailable:   ${kb(state.available())} kB`,
      "Buffers:           56640 kB",
      `Cached:         ${kb(state.cached())} kB`,
      `AnonPages:      ${kb(state.anon)} kB`,
      "HugePages_Total:       0",
      "",
    ].join("\n"));
    writeFileSync(path.join(root, "proc", "buddyinfo"), [
      "Node 0, zone      DMA     62     59     51     80     70     59     67     52     45     26     21     14      3      7 ",
      `Node 0, zone   Normal ${state.buddy.map((count) => String(count).padStart(6)).join(" ")} `,
      "",
    ].join("\n"));
    const file = Math.round((state.studioUnmapped + state.studioMapped) * GIB);
    writeFileSync(path.join(root, "cgroup", APP_SLICE, "memory.stat"), [
      `anon ${Math.round(state.anon * GIB)}`,
      `file ${file}`,
      `file_mapped ${Math.round(state.studioMapped * GIB)}`,
      "shmem 0",
      `active_file ${Math.round(file * 0.6)}`,
      `inactive_file ${file - Math.round(file * 0.6)}`,
      "",
    ].join("\n"));
  };
  state.roots = { procRoot: path.join(root, "proc"), cgroupRoot: path.join(root, "cgroup"), uid: 1000 };
  state.launches = () => readFileSync(path.join(root, "launches.log"), "utf8").trim().split("\n").filter(Boolean)
    .map((line) => {
      const [freeKb, big] = line.split(" ").map(Number);
      return { freeGiB: freeKb / KIB_PER_GIB, big };
    });
  /* Nothing reclaimed: the fake cgroup's memory.reclaim is still empty and unwritten. */
  state.reclaimUntouched = () => readFileSync(state.reclaimFile, "utf8") === "" && statSync(state.reclaimFile).mtimeMs === state.reclaimMtimeMs;
  state.render();
  return state;
}

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
});

/**
 * The guardian's dependencies over the fake machine: the REAL reader pointed
 * at its roots, the stand-in start script under `rule`, the pool read as
 * MemAvailable (the Spark's `comfyVramFree`), and the real idle ComfyUI
 * restart (heavy slot, journal) whose exec frees ComfyUI's CUDA allocations.
 * `reclaimStudioCache` is the tripwire: the guardian has no such dependency
 * any more, and a guardian that called one would be caught here.
 */
function rig(host, { rule = "free", floorGiB = 40 } = {}) {
  const state = { up: false, starts: 0, restarts: 0, clock: 0, reclaimCalls: [] };
  const switchDeps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    claimedGpuJobIds: () => [],
    readPolicy: async () => STUDIO,
    readOwnership: () => HAND_STUDIO,
    assertQueueSafe: async () => undefined,
    runRestart: async () => {
      state.restarts += 1;
      host.free += host.comfyCuda;
      host.comfyCuda = 0;
      host.render();
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => undefined,
    now: () => Date.now(),
    sleep: async () => undefined,
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: policy.SWITCH_INFLIGHT_TTL_MS,
  };
  const idleDeps = {
    profileId: () => "dgx-spark",
    activeLedgerJobs: () => [],
    activeDrivers: () => [],
    readPolicy: async () => STUDIO,
    readSwitches: () => server.readComfyPolicySwitches(),
    heartbeat: () => ({ stop: () => undefined }),
    now: () => Date.now(),
    owner: "pid-test",
    workerGeneration: async () => 7,
    restartInPlace: (request) => server.restartComfyInPlace(request, switchDeps),
  };
  state.deps = {
    /* The guard's active mode: what these tests are about (the product default since 2026-11-24; tests/planner-guard-mode.test.mjs). */
    mode: "active",
    configured: () => true,
    plannerUp: async () => state.up,
    plannerResident: async () => state.up,
    stopPlanner: async () => {
      if (state.up) {
        /* The driver's allocations and the server's anon come back; the GGUF's page cache stays the studio's. */
        host.free += 23.4;
        host.render();
      }
      state.up = false;
      return { ok: true, output: "planner brain stopped" };
    },
    startPlanner: () => new Promise((resolve) => {
      state.starts += 1;
      execFile("bash", [START_SCRIPT, host.root, rule, String(kb(floorGiB))], (error, stdout, stderr) => {
        const output = `${stdout}${stderr}`.trim();
        if (!error) {
          /* What one start drew, measured 2026-11-24: 43.3 GiB of MemFree, 20.6 GiB of it the GGUF's own page cache. */
          state.up = true;
          host.free -= 43.3;
          host.studioUnmapped += 20.6;
          host.render();
        }
        resolve({ ok: !error, output });
      });
    }),
    activeLedgerJobs: () => [],
    activeLabDrivers: () => [],
    comfyReturnPending: async () => false,
    readPoolGiB: async () => host.available(),
    readHostMemory: () => memory.readPlannerHostMemory(host.roots),
    reclaimStudioCache: async (bytes) => {
      state.reclaimCalls.push(bytes);
      return { kind: "reclaimed", requestedBytes: bytes, cgroup: APP_SLICE };
    },
    restartComfyEmpty: (purpose, inside) => residency.restartComfyInPlaceForPlanner(purpose, inside, idleDeps),
    now: () => state.clock,
    sleep: async (ms) => {
      state.clock += ms;
    },
    settleWaitMs: 60_000,
    restartWaitMs: 60_000,
    poolPollMs: 2_000,
    startRetryMs: 120_000,
  };
  state.ensure = () => planner.ensurePlannerForPass(PASS, state.deps);
  state.page = () => planner.startPlannerFromSystemPage("start", state.deps);
  return state;
}

const held = (pattern) => (error) => {
  assert.ok(planner.isPlannerHeldForRenders(error), `held, not failed: ${error}`);
  assert.match(error.message, pattern);
  return true;
};

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ------------------------------------------------------------- the reader */

test("the buddy allocator, read off the Spark: at 23:58 no free block above 4 MiB; after the owner's drop and compaction 108 of 8 MiB or more", () => {
  const failed = memory.summarizeBuddy(BUDDY_2358, 4096);
  assert.equal(failed.largestFreeBlockBytes, 4 * MIB);
  assert.equal(failed.freeBlocksAtLeast8MiB, 0);
  assert.equal(failed.freeBytesInBlocksAtLeast2MiB, 255 * 2 * MIB + 4 * MIB);
  const dropped = memory.summarizeBuddy(BUDDY_0050, 4096);
  assert.equal(dropped.largestFreeBlockBytes, 16 * MIB);
  assert.equal(dropped.freeBlocksAtLeast8MiB, 108);
  assert.deepEqual(
    memory.parseBuddyinfo("Node 0, zone      DMA     1 2\nNode 0, zone   Normal     3 4\nNode 1, zone   Normal     5 6\n"),
    [8, 10],
    "every node's Normal zone, summed; the DMA zone is not the Normal zone",
  );
  assert.equal(memory.parseBuddyinfo("Node 0, zone      DMA     1 2\n"), null, "no Normal zone: no opinion");
});

/*
 * THE CALIBRATION (2026-11-24 13:29 UTC, private development evidence: the planner-memory cells'
 * root snapshot): the lead read debugfs
 * extfrag/extfrag_index and extfrag/unusable_index once as root, with the
 * owner's approval, beside /proc/buddyinfo. The kernel's formulas over that
 * buddyinfo (the "after" read) reproduce both rows exactly.
 */
const BUDDY_1329 = [10886, 12871, 1042, 24004, 1992, 390, 1724, 568, 493, 61, 0, 0, 0, 0];
const DEBUGFS_UNUSABLE_1329 = [0.000, 0.017, 0.059, 0.066, 0.376, 0.428, 0.448, 0.627, 0.745, 0.949, 1.000, 1.000, 1.000, 1.000];
const DEBUGFS_EXTFRAG_1329 = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 0.989, 0.995, 0.998, 0.999];

test("the unusable free space and fragmentation indices from buddyinfo match the root-only debugfs files the lead read once", () => {
  const summary = memory.summarizeBuddy(BUDDY_1329, 4096);
  assert.deepEqual(summary.unusableFreeIndex, DEBUGFS_UNUSABLE_1329);
  assert.deepEqual(summary.fragmentationIndex, DEBUGFS_EXTFRAG_1329);
  assert.deepEqual(summary.orders, BUDDY_1329);
  assert.equal(memory.unusableFreeIndex([0, 0, 0], 1), 1, "nothing free: the kernel's 1000");
  assert.equal(memory.fragmentationIndex([0, 0, 0], 1), 0, "nothing free: the kernel's 0");
  /* 23:58's Normal zone: one 4 MiB block, none of 8 MiB: an order-11 request fails, by fragmentation. */
  const failed = memory.summarizeBuddy(BUDDY_2358, 4096);
  assert.equal(failed.fragmentationIndex[10], -1, "a 4 MiB block exists");
  assert.ok(failed.fragmentationIndex[11] > 0.9, `order 11: ${failed.fragmentationIndex[11]}`);
});

test("the Normal zone's watermarks from /proc/zoneinfo and the compaction counters from /proc/vmstat, with their change across a start", () => {
  const zoneinfo = [
    "Node 0, zone      DMA",
    "  pages free     4000",
    "        min      100",
    "        low      200",
    "        high     300",
    "Node 0, zone   Normal",
    "  pages free     626362",
    "        boost    0",
    "        min      11229",
    "        low      42928",
    "        high     74627",
    "        promo    106326",
    "        spanned  33030144",
    "        present  33030144",
    "        managed  31724861",
    "      nr_free_pages 626362",
    "",
  ].join("\n");
  assert.deepEqual(memory.parseZoneinfoNormal(zoneinfo), { freePages: 626362, minPages: 11229, lowPages: 42928, highPages: 74627, managedPages: 31724861 });
  assert.equal(memory.parseZoneinfoNormal("Node 0, zone      DMA\n  pages free 1\n"), null);
  const before = memory.parseCompactionCounters("nr_free_pages 1\ncompact_stall 495466\ncompact_fail 151541\ncompact_success 343925\npgmigrate_success 10\npgmigrate_fail 2\n");
  assert.deepEqual(before, { compact_stall: 495466, compact_fail: 151541, compact_success: 343925, pgmigrate_success: 10, pgmigrate_fail: 2 });
  const after = { ...before, compact_stall: 495470, compact_fail: 151543 };
  assert.deepEqual(memory.compactionDelta(before, after), { compact_stall: 4, compact_fail: 2, compact_success: 0, pgmigrate_success: 0, pgmigrate_fail: 0 });
  assert.equal(memory.compactionDelta(null, after), null);
});

test("the page size comes from AT_PAGESZ in /proc/self/auxv, not from a guess", () => {
  assert.equal(memory.pageSizeFromAuxv(auxv(4096)), 4096);
  assert.equal(memory.pageSizeFromAuxv(auxv(65536)), 65536);
  assert.equal(memory.pageSizeFromAuxv(Buffer.alloc(32)), null, "AT_NULL before AT_PAGESZ");
  assert.equal(memory.pageSizeFromAuxv(auxv(3000)), null, "not a power of two");
});

test("the studio's cgroup is the parent of the Cockpit's own, and only inside this user's delegated user@<uid>.service", () => {
  assert.deepEqual(memory.parentCgroupFromSelf(NEXT_CGROUP, 1000), { cgroup: APP_SLICE });
  const refusals = [
    ["0::/user.slice/user-1000.slice/session-12.scope\n", 1000, /outside this user's delegated/],
    ["0::/system.slice/zb-studio-next.service\n", 1000, /outside this user's delegated/],
    [`0::${APP_SLICE}/zb-studio-next.service\n`, 1001, /outside this user's delegated \/user\.slice\/user-1001/],
    ["0::/user.slice/user-1000.slice/user@1000.service\n", 1000, /outside this user's delegated/],
    [`0::${APP_SLICE}/../../../../system.slice/x.service\n`, 1000, /outside this user's delegated/],
    ["12:memory:/user.slice\n", 1000, /cgroup v2/],
  ];
  for (const [self, uid, reason] of refusals) {
    const found = memory.parentCgroupFromSelf(self, uid);
    assert.ok("reason" in found, `refused: ${self.trim()}`);
    assert.match(found.reason, reason);
  }
});

test("under node --test the default reader reads nothing on this machine, and the module has no writer at all", async () => {
  assert.equal(await memory.readPlannerHostMemory(), null);
  assert.equal(memory.reclaimStudioPageCache, undefined, "the reclaim writer was removed with the reclaim");
});

test("the reader over a fake /proc and cgroup tree: free, available, cached, the studio's unmapped cache, and the cache outside it", async () => {
  const host = machine({ free: 11.9, studioUnmapped: 70, studioMapped: 0.5, outside: 22.8, buddy: BUDDY_2358 });
  const read = await memory.readPlannerHostMemory(host.roots);
  assert.equal(read.memFreeBytes, kb(11.9) * 1024);
  assert.equal(read.cachedBytes, kb(93.3) * 1024);
  assert.equal(read.measuredCgroup.reachable, true);
  assert.equal(read.measuredCgroup.cgroup, APP_SLICE);
  assert.equal(read.measuredCgroup.unmappedFileBytes, Math.round(70.5 * GIB) - Math.round(0.5 * GIB));
  assert.ok(Math.abs(read.cacheOutsideCgroupBytes - 22.8 * GIB) < MIB);
  assert.equal(read.buddy.largestFreeBlockBytes, 4 * MIB);
  assert.match(memory.hostMemoryWords(read), /^11\.9 GiB free and 104\.7 GiB available, 93\.3 GiB in the page cache, 22\.8 GiB of it charged outside app.slice; largest free block in the Normal zone 4 MiB, 0 free blocks of 8 MiB or more$/);
  assert.ok(host.reclaimUntouched(), "reading wrote nothing");
});

/* ---------------------------------------------- the guarded start */

test("a launch below the old trigger (about the 23:58 memory: 11.9 GiB free, a fixture's 70 GiB of app.slice cache) writes nothing to memory.reclaim and launches as it is", async () => {
  const host = machine({ free: 11.9, studioUnmapped: 70, outside: 22.8, buddy: BUDDY_2358 });
  assert.ok(host.free < OLD_TRIGGER_GIB, "below the removed reclaim's trigger");
  const state = rig(host, { rule: "ok" });
  const result = await state.page();
  assert.deepEqual(result, { ok: true, output: "Planner brain started for the System page (nothing was rendering).", held: false });
  assert.deepEqual(state.reclaimCalls, [], "no reclaim asked for");
  assert.ok(host.reclaimUntouched(), "the studio cgroup's memory.reclaim was never written");
  assert.equal(host.studioUnmapped, 70 + 20.6, "the studio's cache was left alone (plus the GGUF the start read)");
  assert.equal(host.launches()[0].freeGiB.toFixed(1), "11.9", "the launch met the memory as it was");
  assert.equal(state.starts, 1);
  assert.equal(state.restarts, 0);
  const trace = cockpitDb().prepare("SELECT meta_json FROM cockpit_trace_events WHERE kind = 'planner.started' ORDER BY ts DESC LIMIT 1").get();
  const meta = JSON.parse(trace.meta_json);
  assert.equal(meta.memFreeBytes, kb(11.9) * 1024, "the start's trace carries what the launch met");
  assert.equal(meta.largestFreeBlockBytes, 4 * MIB);
  assert.equal(meta.freeBlocksAtLeast8MiB, 0);
  assert.equal(meta.cacheMeasuredCgroup, APP_SLICE, "the share is named for the cgroup it was measured against");
  assert.ok(Math.abs(meta.cacheOutsideCgroupBytes - 22.8 * GIB) < MIB);
  assert.equal(meta.cacheOutsideStudioBytes, meta.cacheOutsideCgroupBytes, "the first name stays for readers of earlier traces");
});

test("normal memory: nothing is written either, and the start's words are what they were", async () => {
  const host = machine({ free: 60, studioUnmapped: 30 });
  const state = rig(host);
  assert.equal((await state.page()).output, "Planner brain started for the System page (nothing was rendering).");
  assert.deepEqual(state.reclaimCalls, []);
  assert.ok(host.reclaimUntouched());
});

test("unreadable memory is no opinion: the start runs as it always did, and a held start carries no memory sentence", async () => {
  const host = machine({ free: 5, studioUnmapped: 80 });
  const state = rig(host, { rule: "block", floorGiB: 40 });
  state.deps.readHostMemory = async () => null;
  host.buddy = BUDDY_2358;
  host.render();
  await assert.rejects(state.ensure(), held(/before that, it was launched with .* \(planner brain exited while starting: CUDA error: out of memory\)\. Emptying ComfyUI did not help/));
  assert.deepEqual(state.reclaimCalls, []);
});

/*
 * Review, 2026-11-24: the measurement must never decide a start, including
 * when it THROWS rather than answering null (a reader that rejects, a
 * database that is busy). Only `memoryAtLaunch`'s and the records' own
 * catches stand between a throw and a failed start, and no test reached them.
 */
test("a memory reader or a records read that throws decides nothing: the start launches, and a failed one falls back to the restart as before", async () => {
  const host = machine({ free: 60 });
  const ok = rig(host, { rule: "ok" });
  ok.deps.readHostMemory = async () => {
    throw new Error("EIO reading /proc/buddyinfo");
  };
  assert.equal(await ok.ensure(), "started", "a throwing reader never fails a start");
  assert.equal(ok.starts, 1);
  const trace = cockpitDb().prepare("SELECT meta_json FROM cockpit_trace_events WHERE kind = 'planner.started' ORDER BY ts DESC LIMIT 1").get();
  assert.equal(JSON.parse(trace.meta_json).memFreeBytes, null, "and its trace says the memory was not read");

  const failing = rig(machine({ free: 5, studioUnmapped: 80 }), { rule: "free", floorGiB: 40 });
  failing.deps.readHostMemory = async () => {
    throw new Error("EIO reading /proc/meminfo");
  };
  failing.deps.comfyEmptySince = async () => {
    throw new Error("SQLITE_BUSY: database is locked");
  };
  await assert.rejects(failing.ensure(), held(/even after ComfyUI was restarted empty for it .*Emptying ComfyUI did not help/));
  assert.equal(failing.restarts, 1, "an unreadable record is not an empty ComfyUI: the restart runs as before");
  assert.equal(failing.starts, 2);
});

test("a real allocation failure (no free block of 8 MiB): the fallback runs once, nothing is reclaimed, and the hold records what the kernel had", async () => {
  const host = machine({ free: 11.9, studioUnmapped: 70, outside: 22.8, buddy: BUDDY_2358 });
  const state = rig(host, { rule: "block" });
  await assert.rejects(state.ensure(), held(new RegExp(
    escape("did not come up for film-design-style even after ComfyUI was restarted empty for it (planner brain exited while starting: CUDA error: out of memory); before that, it was launched with ")
      + ".*" + escape(". At the last launch the host had 12.1 GiB free and 104.9 GiB available, 93.3 GiB in the page cache, 22.8 GiB of it charged outside app.slice; largest free block in the Normal zone 4 MiB, 0 free blocks of 8 MiB or more. ")
      + escape("Emptying ComfyUI did not help, so it is not tried again for 15 minutes."),
  )));
  assert.equal(state.starts, 2, "two launches, as before");
  assert.equal(state.restarts, 1, "ComfyUI restarted once, the last resort");
  assert.deepEqual(state.reclaimCalls, [], "nothing reclaimed before either launch");
  assert.ok(host.reclaimUntouched());
  assert.equal(lock.ltxSlotSnapshot(), null);
  assert.match(await planner.planningClaimHold(state.deps) ?? "", /22\.8 GiB of it charged outside app.slice; largest free block in the Normal zone 4 MiB/, "the runner's hold carries the facts");
});

test("a failed start with most of the cache outside the studio: the facts say how much is outside", async () => {
  const host = machine({ free: 11.9, studioUnmapped: 0.1, studioMapped: 0.4, outside: 92.8 });
  const state = rig(host, { rule: "free", floorGiB: 40 });
  await assert.rejects(state.ensure(), held(/At the last launch the host had 12\.1 GiB free and .* 93\.3 GiB in the page cache, 92\.8 GiB of it charged outside app.slice;/));
  assert.deepEqual(state.reclaimCalls, []);
  assert.ok(host.reclaimUntouched());
});

test("a Cockpit outside the delegated cgroup: the facts leave out the split they cannot read", async () => {
  const host = machine({ free: 11.9, studioUnmapped: 70, selfCgroup: "0::/user.slice/user-1000.slice/session-12.scope\n" });
  const state = rig(host, { rule: "free", floorGiB: 40 });
  await assert.rejects(state.ensure(), held(/At the last launch the host had 12\.1 GiB free and [\d.]+ GiB available, [\d.]+ GiB in the page cache; largest free block in the Normal zone 16 MiB/));
  assert.deepEqual(state.reclaimCalls, []);
});

test("repeated launches and recovery: a held start, the hold kept, the cache dropped by its owner, a start, a stop, the next start: nothing is ever reclaimed", async () => {
  const host = machine({ free: 11.9, studioUnmapped: 0.1, outside: 92.8 });
  const state = rig(host, { rule: "free", floorGiB: 40 });
  await assert.rejects(state.ensure(), held(/charged outside app.slice/));
  assert.equal(state.starts, 2);
  state.clock += 2 * 60_000;
  assert.match(await planner.planningClaimHold(state.deps) ?? "", /charged outside app.slice/, "the runner launches nothing while the start is held");
  assert.equal(state.starts, 2);

  /* The owner drops the cache outside the studio; the hold runs out. */
  host.free += host.outside;
  host.outside = 0;
  host.render();
  state.clock += policy.SWITCH_FAILURE_HOLD_MS;
  assert.equal(await planner.planningClaimHold(state.deps), null);
  assert.equal(await state.ensure(), "started");
  assert.equal(state.starts, 3);
  assert.equal(await planner.planningClaimHold(state.deps), null, "the hold is cleared");

  /* Stopped; something outside the studio reads 40 GiB; the next start meets the memory as it is (the old trigger would have reclaimed here). */
  await state.deps.stopPlanner();
  host.free -= 40;
  host.outside += 40;
  host.render();
  assert.ok(host.free < OLD_TRIGGER_GIB);
  assert.equal(await state.ensure(), "started");
  assert.equal(state.starts, 4);
  assert.equal(state.restarts, 1, "one ComfyUI restart in all, from the first held start");
  assert.deepEqual(state.reclaimCalls, [], "not one reclaim in four launches");
  assert.ok(host.reclaimUntouched());
});

test("not the Spark: the planner is not a service, and nothing reads host memory", async () => {
  const calls = [];
  const deps = {
    configured: () => false,
    readHostMemory: async () => {
      calls.push("read");
      return null;
    },
  };
  assert.equal(await planner.ensurePlannerForPass(PASS, deps), "not-configured");
  assert.deepEqual(calls, []);
});
