/**
 * WHAT GET /api/system SAYS OF THE SPARK'S COMFYUI (2026-11-23): `comfySystemPageState`
 * (lib/projects/model-residency.ts). Whether ComfyUI answers and under which policy, the unit's own state from ONE
 * read-only probe, who set its policy, a switch in flight, a failure hold, the last journal entry, CODING mode, and the
 * refusal each System page switch would meet right now, from the same pure checks the route makes before its slot.
 * Read-only: it writes nothing, takes no slot and runs no process but the probe. Off the Spark it is absent, and the
 * page reads as it always did.
 *
 * Driven with the real ledger and journal in the isolated database tests/setup.mjs gives this file; ComfyUI's policy
 * and the unit probe are the fakes, and every OS process is intercepted.
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { register, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const residency = await import("@/lib/projects/model-residency");
const lock = await import("@/lib/comfy/ltx-lock");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { GET } = await import("../app/api/system/route.ts");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const UNREADABLE = policy.comfyMemoryPolicyFromArgv(null);
const PROBE = { ok: true, loadState: "loaded", activeState: "active", subState: "running", result: "success", nRestarts: 0, mainPid: 7, mainStartedAt: new Date(Date.now() - 86_400_000).toISOString(), inactiveSince: null, fragmentPath: null, output: "LoadState=loaded" };

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches')").run();
});

function intercept(t) {
  const calls = [];
  const original = childProcess.execFile;
  const originalSync = childProcess.execFileSync;
  childProcess.execFile = (command, args, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    calls.push({ command, args });
    done(new Error("fixture: no process runs in this test"), "", "");
    return {};
  };
  childProcess.execFileSync = (command) => {
    throw new Error(`${command} is not run in this test`);
  };
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.execFile = original;
    childProcess.execFileSync = originalSync;
    syncBuiltinESMExports();
  });
  return calls;
}

function read({ live = STUDIO, probe = PROBE, unitPolicy = "studio" } = {}) {
  const state = { probes: 0 };
  return residency.comfySystemPageState({
    readPolicy: async () => live,
    probeUnit: async () => {
      state.probes += 1;
      return probe;
    },
    readOwnership: () => ({ setBy: "hand", switchId: null, unitPolicy }),
  }).then((comfy) => ({ comfy, probes: state.probes }));
}

function insertJob(id, status = "queued") {
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, lease_owner, lease_expires_at, worker_generation, created_at, updated_at)
     VALUES (?, 'lab-effect', 'gpu', ?, 'p-comfy-state', NULL, NULL, '{}', '{}', NULL, NULL, NULL, ?, ?)`,
  ).run(id, status, now, now);
}

test("an idle Spark ComfyUI that answers: Restart and Stop would go ahead, a Start is refused as already running, from one probe", async (t) => {
  const processes = intercept(t);
  const { comfy, probes } = await read();
  assert.equal(probes, 1, "one read-only probe, nothing more");
  assert.equal(comfy.answering, true);
  assert.deepEqual(comfy.policy, { id: "studio", argv: "--gpu-only", detail: null });
  assert.deepEqual(comfy.refusals, { start: "ComfyUI is already running under studio", stop: null, restart: null });
  assert.equal(comfy.unit.activeState, "active");
  assert.equal(comfy.inFlight, null);
  assert.equal(comfy.hold, null);
  assert.deepEqual(processes, [], "no process runs from the reading");
  assert.deepEqual(server.readComfyPolicySwitches(), [], "and nothing is written");
  assert.equal(lock.ltxSlotSnapshot(), null, "and no slot is taken");
});

test("work on the GPU ledger is the refusal of every switch, in the route's words", async (t) => {
  intercept(t);
  insertJob("lab-1");
  const { comfy } = await read();
  assert.deepEqual(comfy.refusals, {
    start: "GPU work is on the ledger: lab-effect lab-1",
    stop: "GPU work is on the ledger: lab-effect lab-1",
    restart: "GPU work is on the ledger: lab-effect lab-1",
  });
});

test("a ComfyUI that does not answer: Start goes ahead and Restart is the same start, Stop is refused; a hold never refuses that start", async (t) => {
  intercept(t);
  const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "system-page", jobId: null, liveId: "studio", liveAnswering: true, nowMs: Date.now() - 120_000 });
  server.closeComfyPolicySwitch(begun.switchId, { phase: "failed", detail: "restart-comfy-user.sh exited 3", rollback: "none", nowMs: Date.now() - 100_000 });
  const { comfy } = await read({ live: UNREADABLE, probe: { ...PROBE, activeState: "inactive", subState: "dead", mainPid: null } });
  assert.equal(comfy.answering, false);
  assert.equal(comfy.refusals.start, null, "the render engine that is down is a person's to start, hold or not");
  assert.equal(comfy.refusals.restart, null, "Restart takes the start path while ComfyUI does not answer");
  assert.match(comfy.refusals.stop, /not answering/);
  assert.ok(comfy.hold, "the hold is reported");
  assert.match(comfy.hold.detail, /exited 3/);
  assert.ok(Date.parse(comfy.hold.until) - Date.parse(comfy.hold.since) === 15 * 60_000, "until when");
  assert.equal(comfy.last.id, begun.switchId);

  const a = await read({ live: STUDIO });
  assert.match(a.comfy.refusals.restart, /a ComfyUI restart failed at .* for 15 minutes after one/, "a running ComfyUI is held");
  assert.match(a.comfy.refusals.stop, /nothing stops or restarts ComfyUI for 15 minutes after one/);
});

test("a unit holding d1, or no policy, refuses the start in the route's words; an unreadable probe refuses it too", async (t) => {
  intercept(t);
  const d1 = await read({ live: UNREADABLE, unitPolicy: "d1", probe: { ...PROBE, activeState: "inactive" } });
  assert.equal(d1.comfy.refusals.start, "its unit holds d1, and the Cockpit starts only a studio or d0 unit");
  const unread = await read({ live: UNREADABLE, probe: { ...PROBE, ok: false, activeState: null, output: "Failed to connect to bus" } });
  assert.equal(unread.comfy.refusals.start, "the zb-comfy user unit did not answer a read-only probe (Failed to connect to bus)");
  const loading = await read({ live: UNREADABLE, probe: { ...PROBE, mainStartedAt: new Date(Date.now() - 20_000).toISOString() } });
  assert.match(loading.comfy.refusals.start, /its unit started ComfyUI \d+ s ago/);
});

test("CODING mode is read through the one owner of mode.sh's file, and refuses a start before anything is written", async (t) => {
  intercept(t);
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-comfy-mode-"));
  process.env.ZB_STUDIO_STATE_DIR = dir;
  t.after(() => {
    delete process.env.ZB_STUDIO_STATE_DIR;
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(path.join(dir, "mode"), "coding\n2026-11-23T12:00:00Z\n");
  assert.equal(server.readStudioCodingMode("dgx-spark"), true);
  assert.equal(server.readStudioCodingMode("rtx5090"), false, "only the Spark has the mode");
  const { comfy } = await read({ live: UNREADABLE, probe: { ...PROBE, activeState: "inactive", subState: "dead" } });
  assert.equal(comfy.codingMode, true);
  assert.equal(comfy.refusals.start, "the Spark is in CODING mode, and ComfyUI does not run there");
  const start = await residency.startComfyFromSystemPage({
    readPolicy: async () => UNREADABLE,
    readOwnership: () => ({ setBy: "hand", switchId: null, unitPolicy: "studio" }),
  });
  assert.deepEqual([start.ok, start.held], [false, true]);
  assert.equal(start.output, "ComfyUI was not started: the Spark is in CODING mode, and ComfyUI does not run there. Nothing was started.");
  assert.deepEqual(server.readComfyPolicySwitches(), [], "nothing written ahead, so no hold");
  assert.equal(lock.ltxSlotSnapshot(), null);
  writeFileSync(path.join(dir, "mode"), "studio\n2026-11-23T12:05:00Z\n");
  assert.equal(server.readStudioCodingMode("dgx-spark"), false);
});

test("off the Spark there is no comfy block: the reading is null and GET /api/system carries none", async (t) => {
  intercept(t);
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed"); });
  process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
  resetRuntimePolicyCache();
  t.after(() => {
    process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
    resetRuntimePolicyCache();
  });
  assert.equal(await residency.comfySystemPageState(), null);
  const body = await (await GET()).json();
  assert.equal(Object.hasOwn(body, "comfy"), false, "the 5090's snapshot is the one it always was");

  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  const spark = await (await GET()).json();
  assert.equal(spark.comfy.answering, false, "on the Spark the block is there, read through the route");
  assert.equal(spark.comfy.unit.ok, false, "a test never asks this machine's own unit");
  /* A test never reads this machine's unit file either: no policy, which is the route's own first refusal. */
  assert.equal(spark.comfy.refusals.start, "its unit holds no memory policy, and the Cockpit starts only a studio or d0 unit");
});
