/**
 * THE SYSTEM PAGE'S COMFYUI RESTART GOES THROUGH THE ORCHESTRATOR ON THE SPARK
 * (2026-11-23; owner rule 2026-11-20: never restart ComfyUI beside the
 * orchestrator).
 *
 * POST /api/system/service {id: "comfyui", action: "restart"} ran
 * `ComfyUI/comfyui-server.sh --restart` through `controlService`: a pidfile
 * script with no ledger check, outside the heavy slot, which on the Spark
 * found nothing of the zb-comfy unit to stop and answered "restarted". Now,
 * on the DGX Spark profile, the route hands it to `restartComfyFromSystemPage`
 * (lib/projects/model-residency.ts): the idle restart in place, with the node
 * packs' conditions, under the journal reason `system-page`.
 *
 * Driven through the real route, the real `restartComfyInPlaceWhenIdle`, the
 * real heavy slot and the real switch journal, in the isolated database
 * tests/setup.mjs gives this file. The fakes are ComfyUI's /system_stats (its
 * launch flags), and four of `restartComfyInPlace`'s shared dependencies,
 * patched for the length of one test: the unit probe, the unit's owner, the
 * queue check and the restart exec, which records what it was asked, the slot
 * and the journal at that moment, and runs nothing. Every OS process is
 * intercepted too, so a bypass to the old script is seen, never run.
 *
 * Break-tested 2026-11-23 on the Spark, each mutation red against the tests
 * named, then restored:
 *   - the route sends the Spark's restart to `controlService` (the bypass)
 *       -> "goes to the orchestrator", "refused while a job is active",
 *          "a refusal inside the restart in place", "a restart that did not verify";
 *   - the route runs `controlService` after the guardian refused ("restart
 *     anyway") -> "refused while a job is active", "a refusal inside the
 *          restart in place", "a restart that did not verify" (its held retry);
 *   - `restartComfyInPlaceWhenIdle` without its ledger check
 *                                              -> "refused while a job is active";
 *   - the heavy slot not reserved (an always-admitted lease)
 *                                              -> "goes to the orchestrator";
 *   - `system-page` left out of the journal's REASONS
 *       -> "goes to the orchestrator", "a restart that did not verify" (the
 *          dropped failure is a hold nobody sees);
 *   - the failure hold not checked             -> "a restart that did not verify";
 *   - every profile sent to the orchestrator   -> "anywhere but the Spark";
 *   - the Spark's dialog left as the script's  -> "the Spark's restart dialog".
 *
 * START, STOP AND A HUNG RESTART (2026-11-23): the System page's other ComfyUI
 * switches on the Spark, through `startComfyFromSystemPage` and
 * `stopComfyFromSystemPage` and the real `startComfyUnit` and `stopComfyUnit`.
 * Break-tested 2026-11-23 on the Spark in a disposable tree, each mutation red
 * against the tests named, then reverted:
 *   - the route sends the Spark's start to `controlService`
 *       -> "the Spark's Start of a ComfyUI that is down", "a Start is refused",
 *          "a failure hold refuses the Stop";
 *   - the route sends the Spark's stop to `controlService`
 *       -> "the Spark's Stop is the unit's own stop job", "a Stop is refused",
 *          "a Stop is never said done", "a failure hold refuses the Stop";
 *   - the start/stop gate without its ledger and driver check
 *       -> "a Start is refused", "a Stop is refused", "a Lab ladder between two cells";
 *   - the start/stop heavy slot not reserved   -> "the Spark's Start ...", "the Spark's Stop ...";
 *   - `system-page-start` left out of REASONS  -> "the Spark's Start ...", "the Spark's Restart of a ComfyUI that runs and does not answer";
 *   - `stopped` left out of the journal's targets
 *       -> "the Spark's Stop ...", "a Stop is never said done", "journal readers keep a stop and a start";
 *   - require-up on the start path             -> "the Spark's Start ...", "the Spark's Restart of a ComfyUI that runs and does not answer";
 *   - the stop verified while ComfyUI answers  -> "a Stop is never said done";
 *   - a failure hold refusing the start        -> "a failure hold refuses the Stop";
 *   - the start not waiting for a unit still loading ComfyUI -> "a Start is refused";
 *   - Restart of a ComfyUI that does not answer refused, not recovered
 *       -> "the Spark's Restart of a ComfyUI that runs and does not answer".
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { register, syncBuiltinESMExports } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const lock = await import("@/lib/comfy/ltx-lock");
const { serviceActionConfirmation } = await import("@/lib/system/system-health");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { POST } = await import("../app/api/system/service/route.ts");

const STUDIO_ARGV = ["main.py", "--listen", "127.0.0.1", "--port", "8188", "--disable-cuda-malloc", "--gpu-only"];
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches')").run();
});

const journal = () => server.readComfyPolicySwitches();
const post = (body) => POST(new Request("http://cockpit.invalid/api/system/service", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
}));

/** Every OS process the route would start, recorded and never run. The old script answers as it did on the Spark. */
function interceptProcesses(t) {
  const calls = [];
  const original = childProcess.execFile;
  childProcess.execFile = (command, args, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    calls.push({ command, args: [...(args ?? [])] });
    const script = String(args?.[0] ?? "");
    if (script.endsWith("ComfyUI/comfyui-server.sh")) done(null, "✓ ComfyUI already running on http://127.0.0.1:8188", "");
    else done(new Error("fixture: no process runs in this test"), "", "fixture: no process runs in this test");
    return {};
  };
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  });
  return {
    calls,
    pidfileScriptRuns: () => calls.filter((call) => String(call.args[0] ?? "").endsWith("ComfyUI/comfyui-server.sh")),
  };
}

/** ComfyUI answering under studio: the policy both the idle restart and the restart in place read. */
function comfyUnder(t, argv = STUDIO_ARGV) {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url) === "http://127.0.0.1:9/system_stats") return Response.json({ system: { argv } });
    assert.fail(`no other request is made: ${url}`);
  });
}

/**
 * The unit, its owner, the queue and the exec behind the REAL `restartComfyInPlace`
 * (its shared dependencies, patched for one test). `exit` makes the exec fail
 * with that code (3: restarted, never ready). `onExec` is what a successful
 * exec does to the fake ComfyUI and unit (a start brings ComfyUI up, a stop
 * takes it down); `unit` and `owner` are the probe's facts and the unit
 * file's policy and owner. The verification waits a few milliseconds, not a
 * minute.
 */
const LONG_AGO = () => new Date(Date.now() - 10 * 60_000).toISOString();
function rigOrchestrator(t, { exit = null, onExec = null, unit = {}, owner = HAND_STUDIO } = {}) {
  const deps = server.COMFY_POLICY_SWITCH_DEPENDENCIES;
  const saved = { ...deps };
  const state = {
    execs: [],
    cold: 0,
    owner,
    unit: { ok: true, loadState: "loaded", activeState: "active", subState: "running", mainStartedAt: LONG_AGO(), fragmentPath: null, output: "LoadState=loaded", ...unit },
  };
  Object.assign(deps, {
    probeUnit: async () => ({ ...state.unit }),
    readOwnership: () => state.owner,
    assertQueueSafe: async () => {},
    runRestart: async (policy, switchId, options) => {
      state.execs.push({
        policy,
        switchId,
        options,
        slot: lock.ltxSlotSnapshot(),
        journalAtExec: journal().map((entry) => ({ id: entry.id, phase: entry.phase, reason: entry.reason, from: entry.from, to: entry.to })),
      });
      if (exit !== null) return { ok: false, exitCode: exit, output: `restart-comfy-user.sh exit ${exit}` };
      onExec?.(state, policy, switchId, options);
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => {
      state.cold += 1;
    },
    verifyMs: 40,
    pollMs: 5,
  });
  t.after(() => Object.assign(deps, saved));
  return state;
}

/** ComfyUI's /system_stats as it is now: answering under `argv`, or not answering at all (null). Changed by the rig's exec. */
function comfyLive(t, argv = STUDIO_ARGV) {
  const comfy = { argv };
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url) === "http://127.0.0.1:9/system_stats") {
      if (comfy.argv === null) throw new TypeError("fetch failed");
      return Response.json({ system: { argv: comfy.argv } });
    }
    assert.fail(`no other request is made: ${url}`);
  });
  return comfy;
}

/** A journal entry closed in the past, as a switch that ran then left it. */
function pastEntry({ minutesAgo, phase = "verified", from = "studio", to = "d0", reason = "bf16-ltx" }) {
  const issuedMs = Date.now() - minutesAgo * 60_000;
  const begun = server.beginComfyPolicySwitch({ from, to, reason, jobId: null, liveId: from, liveAnswering: true, nowMs: issuedMs });
  if (phase !== "issued") server.closeComfyPolicySwitch(begun.switchId, { phase, detail: `fixture ${phase}`, nowMs: issuedMs + 20_000 });
  return begun.switchId;
}

function insertJob(id, { kind = "lab-effect", jobClass = "gpu", status = "queued" } = {}) {
  const nowIso = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, lease_owner, lease_expires_at, worker_generation, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'p-system-restart', NULL, NULL, '{}', '{}', NULL, NULL, NULL, ?, ?)`,
  ).run(id, kind, jobClass, status, nowIso, nowIso);
}

test("the Spark's System page ComfyUI restart goes to the orchestrator: inside the heavy slot, written ahead as system-page, verified, and the old pidfile script never runs", async (t) => {
  const processes = interceptProcesses(t);
  comfyUnder(t);
  const orchestrator = rigOrchestrator(t);

  const response = await post({ id: "comfyui", action: "restart" });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  assert.match(body.output, /^ComfyUI was restarted in place by the guardian, under studio, in [\d.]+ s\.$/);

  assert.equal(orchestrator.execs.length, 1, "one exec of the orchestrator's restart");
  const [exec] = orchestrator.execs;
  assert.equal(exec.policy, "studio", "under the policy ComfyUI already runs");
  assert.deepEqual(exec.options.expect, { policy: "studio", setBy: "hand" }, "the unit's policy and owner, expected again after the mode lock");
  assert.equal(exec.options.requireUp, true, "the orchestrator never starts a ComfyUI that is down");
  assert.match(exec.slot?.promptId ?? "", /^comfy-policy:idle:\d+:system-page:pid-\d+$/, "the heavy slot is held, under a name gpu-busy reclaims from a dead Next");
  assert.equal(exec.slot?.label, "ComfyUI · restart for the System page");
  assert.deepEqual(exec.journalAtExec, [{ id: exec.switchId, phase: "issued", reason: "system-page", from: "studio", to: "studio" }], "written ahead, under its own reason");

  const [entry] = journal();
  assert.equal(entry.reason, "system-page", "the journal keeps the reason (an unknown one is dropped, and a dropped failure is an invisible hold)");
  assert.equal(entry.phase, "verified");
  assert.equal(orchestrator.cold, 1, "a restart empties ComfyUI; the residency marker says so");
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot is let go");
  assert.deepEqual(processes.pidfileScriptRuns(), [], "comfyui-server.sh never runs");
  assert.deepEqual(processes.calls, [], "and no other process runs from the route");
});

test("the Spark's ComfyUI restart is refused while a job is active: 409 with the guardian's reason, no slot taken, nothing written, nothing run", async (t) => {
  const processes = interceptProcesses(t);
  comfyUnder(t);
  const orchestrator = rigOrchestrator(t);
  for (const [name, job, expected] of [
    ["a queued Lab Run", { id: "lab-queued" }, /GPU work is on the ledger: lab-effect lab-queued/],
    ["a running Lab Run", { id: "lab-running", status: "running" }, /GPU work is on the ledger: lab-effect lab-running/],
    ["a render batch between two shots", { id: "batch-1", kind: "render-batch", jobClass: "cpu", status: "running" }, /GPU work is on the ledger: render-batch batch-1/],
  ]) {
    cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
    insertJob(job.id, job);
    const response = await post({ id: "comfyui", action: "restart" });
    const body = await response.json();
    assert.equal(response.status, 409, `${name}: ${JSON.stringify(body)}`);
    assert.equal(body.ok, false, name);
    assert.match(body.error, /^ComfyUI was not restarted: /, `${name}: said plainly`);
    assert.match(body.error, expected, `${name}: the guardian's own reason`);
    assert.match(body.error, /Nothing was restarted\.$/, name);
    assert.equal(body.output, body.error, `${name}: the page's command output says the same`);
    assert.equal(orchestrator.execs.length, 0, `${name}: the orchestrator's restart did not run`);
    assert.equal(lock.ltxSlotSnapshot(), null, `${name}: the heavy slot was not taken`);
    assert.deepEqual(journal(), [], `${name}: nothing written ahead`);
    assert.deepEqual(processes.pidfileScriptRuns(), [], `${name}: the old script did not run instead`);
    assert.deepEqual(processes.calls, [], name);
  }
});

test("a refusal inside the restart in place is said once, in its own words: the real unit probe a test never makes", async (t) => {
  const processes = interceptProcesses(t);
  comfyUnder(t);
  /* No orchestrator rig: the real dependencies, whose probe refuses under the test runner before anything runs. */
  const response = await post({ id: "comfyui", action: "restart" });
  const body = await response.json();
  assert.equal(response.status, 409, JSON.stringify(body));
  assert.equal(body.error, "ComfyUI was not restarted for the System page: the zb-comfy user unit did not answer a read-only probe (a test never probes the real unit). Nothing was restarted.");
  assert.deepEqual(journal(), []);
  assert.equal(lock.ltxSlotSnapshot(), null);
  assert.deepEqual(processes.calls, [], "no probe, no script");
});

test("a restart that did not verify answers 500 in the orchestrator's words, holds the next one off, and never falls back to the script", async (t) => {
  const processes = interceptProcesses(t);
  comfyUnder(t);
  const orchestrator = rigOrchestrator(t, { exit: 3 });

  const failed = await post({ id: "comfyui", action: "restart" });
  const body = await failed.json();
  assert.equal(failed.status, 500, JSON.stringify(body));
  assert.match(body.error, /^ComfyUI could not be restarted for the System page: restart-comfy-user\.sh exited 3/);
  assert.equal(journal().at(-1).phase, "failed");
  assert.equal(orchestrator.cold, 1, "it may have restarted: residency is cold");

  const held = await post({ id: "comfyui", action: "restart" });
  const heldBody = await held.json();
  assert.equal(held.status, 409, JSON.stringify(heldBody));
  assert.match(heldBody.error, /a ComfyUI restart failed at .*nothing restarts ComfyUI for 15 minutes after one/);
  assert.equal(orchestrator.execs.length, 1, "the hold ran nothing");
  assert.deepEqual(processes.pidfileScriptRuns(), [], "comfyui-server.sh never runs");
});

test("anywhere but the Spark there is no orchestrator, and the restart runs the CLI's script as before (the frozen lane is unchanged)", async (t) => {
  const processes = interceptProcesses(t);
  t.mock.method(globalThis, "fetch", async (url) => assert.fail(`the script's path asks nothing of ComfyUI: ${url}`));
  const orchestrator = rigOrchestrator(t);
  process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
  resetRuntimePolicyCache();
  t.after(() => {
    process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
    resetRuntimePolicyCache();
  });
  const response = await post({ id: "comfyui", action: "restart" });
  assert.equal(response.status, 200);
  assert.equal(processes.pidfileScriptRuns().length, 1);
  assert.equal(processes.pidfileScriptRuns()[0].args[1], "--restart");
  assert.equal(orchestrator.execs.length, 0);
  assert.deepEqual(journal(), []);
});

test("the Spark's restart dialog says the guardian restarts ComfyUI and refuses under work; elsewhere, and for a stop, it says what it always said", () => {
  const comfy = { id: "comfyui", name: "ComfyUI", description: "", port: 8188, installed: true, running: true, setupHint: "" };
  const busy = "A Shot render is queued or rendering.";
  const spark = serviceActionConfirmation(comfy, "restart", busy, "dgx-spark");
  assert.equal(spark.title, "Restart ComfyUI?");
  assert.match(spark.body, /^The guardian restarts ComfyUI in place/);
  assert.match(spark.body, /While anything is rendering or queued it restarts nothing and says why\./);
  assert.match(spark.body, /Working now: A Shot render is queued or rendering\.$/);
  assert.doesNotMatch(spark.body, /same script the command line uses|ends any render in progress/, "it neither runs the script nor ends a render");

  const elsewhere = serviceActionConfirmation(comfy, "restart", busy, "rtx5090");
  assert.equal(elsewhere.body, "ComfyUI renders every still and clip. Stopping it ends any render in progress, and nothing renders until it runs again. "
    + "Working now: A Shot render is queued or rendering. It starts again straight away, through the same script the command line uses.");
  assert.equal(serviceActionConfirmation(comfy, "restart", busy).body, elsewhere.body, "no profile reads as before");
  /* Since 2026-11-23 the Spark's Stop is the guardian's too; elsewhere it is the script's, word for word. */
  const sparkStop = serviceActionConfirmation(comfy, "stop", busy, "dgx-spark");
  assert.equal(sparkStop.title, "Stop ComfyUI?");
  assert.match(sparkStop.body, /^The guardian stops ComfyUI's unit once nothing is rendering or queued/);
  assert.doesNotMatch(sparkStop.body, /ends any render in progress|command line/, "it never ends a render and runs no script");
  assert.equal(serviceActionConfirmation(comfy, "stop", busy, "rtx5090").body, "ComfyUI renders every still and clip. Stopping it ends any render in progress, and nothing renders until it runs again. "
    + "Working now: A Shot render is queued or rendering. It stays stopped until you start it again here or from the command line.");
  assert.equal(serviceActionConfirmation(comfy, "start", busy, "dgx-spark"), null, "a start interrupts nothing and asks nothing, as it never did");
});

/* ------------------------------------------- Start, Stop and a hung Restart (2026-11-23) */

test("the Spark's Start of a ComfyUI that is down is the unit's own start: inside the heavy slot, written ahead as system-page-start, require-up off, under the unit's policy, verified, and the old script never runs", async (t) => {
  const processes = interceptProcesses(t);
  const comfy = comfyLive(t, null);
  const orchestrator = rigOrchestrator(t, {
    unit: { activeState: "failed", subState: "failed", result: "start-limit-hit", mainStartedAt: null },
    owner: { setBy: "cockpit", switchId: "s-earlier", unitPolicy: "studio" },
    onExec: (state) => {
      comfy.argv = STUDIO_ARGV;
      state.unit = { ...state.unit, activeState: "active", subState: "running", mainStartedAt: new Date().toISOString() };
      state.owner = { setBy: "cockpit", switchId: state.execs.at(-1).switchId, unitPolicy: "studio" };
    },
  });

  const response = await post({ id: "comfyui", action: "start" });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.match(body.output, /^ComfyUI was started by the guardian under studio, in [\d.]+ s\.$/);

  assert.equal(orchestrator.execs.length, 1, "one exec");
  const [exec] = orchestrator.execs;
  assert.equal(exec.policy, "studio", "the unit's own policy");
  assert.equal(exec.options.requireUp, false, "a ComfyUI that does not answer is the point of a start");
  assert.equal(exec.options.action, undefined, "a start is the script's restart job: systemd starts a stopped unit");
  assert.equal(exec.options.setBy, `cockpit:${exec.switchId}`, "the Cockpit's unit is re-owned by this entry");
  assert.deepEqual(exec.options.expect, { policy: "studio", setBy: "cockpit:s-earlier" }, "the unit as it was read, expected again after the mode lock");
  assert.match(exec.slot?.promptId ?? "", /^comfy-policy:idle:\d+:system-page-start:pid-\d+$/, "the heavy slot, under a name gpu-busy reclaims from a dead Next");
  assert.equal(exec.slot?.label, "ComfyUI · start from the System page");
  assert.deepEqual(exec.journalAtExec, [{ id: exec.switchId, phase: "issued", reason: "system-page-start", from: "unknown", to: "studio" }], "written ahead, before the exec");

  const [entry] = journal();
  assert.equal(entry.reason, "system-page-start", "the parser keeps the reason");
  assert.equal(entry.phase, "verified");
  assert.equal(orchestrator.cold, 1, "a started ComfyUI holds nothing: residency is cold");
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot is let go");
  assert.deepEqual(processes.pidfileScriptRuns(), [], "comfyui-server.sh never runs");
  assert.deepEqual(processes.calls, [], "and no other process runs from the route");
});

test("the Spark's Restart of a ComfyUI that runs and does not answer recovers it through the same start path; a running one is restarted in place as before", async (t) => {
  const processes = interceptProcesses(t);
  const comfy = comfyLive(t, null);
  const orchestrator = rigOrchestrator(t, {
    onExec: () => {
      comfy.argv = STUDIO_ARGV;
    },
  });
  const response = await post({ id: "comfyui", action: "restart" });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.match(body.output, /^ComfyUI was not answering; the guardian restarted its unit under studio, and it answered in [\d.]+ s\.$/);
  assert.equal(orchestrator.execs.length, 1);
  assert.equal(orchestrator.execs[0].options.requireUp, false, "the restart in place would refuse a ComfyUI that does not answer");
  assert.equal(journal()[0].reason, "system-page-start");
  assert.match(journal()[0].detail, /the unit was active/, "the journal says it was a hung ComfyUI, not a stopped one");
  assert.deepEqual(processes.calls, []);
});

test("a Start is refused (409) with nothing written or run: under GPU work, a switch in flight, a spent budget, a ComfyUI already running, a unit not starting it, a d1 or missing unit policy", async (t) => {
  const processes = interceptProcesses(t);
  const comfy = comfyLive(t, null);
  const orchestrator = rigOrchestrator(t, { unit: { activeState: "inactive", subState: "dead", mainStartedAt: null } });
  const cases = [
    ["a queued Lab Run", () => insertJob("lab-queued"), /GPU work is on the ledger: lab-effect lab-queued; wait for it, or stop it \(or release it, if its work has ended\) from the work queue in the header\./],
    ["a render batch between two shots", () => insertJob("batch-1", { kind: "render-batch", jobClass: "cpu", status: "running" }), /GPU work is on the ledger: render-batch batch-1/],
    ["a switch in flight", () => pastEntry({ minutesAgo: 1, phase: "issued" }), /a ComfyUI memory-mode switch \(studio to d0\) is in flight/],
    ["the budget spent", () => [2, 4, 6, 8].forEach((minutesAgo) => pastEntry({ minutesAgo })), /started, stopped or restarted 4 times in 15 minutes, the most the guardian adds to; the next is allowed after /],
    ["a ComfyUI already running", () => { comfy.argv = STUDIO_ARGV; }, /ComfyUI is already running under studio/],
    ["a d1 unit", () => { orchestrator.owner = { setBy: "hand", switchId: null, unitPolicy: "d1" }; }, /its unit holds d1, and the Cockpit starts only a studio or d0 unit/],
    ["a unit with no policy", () => { orchestrator.owner = { setBy: "hand", switchId: null, unitPolicy: null }; }, /its unit holds no memory policy/],
    ["its unit still starting it", () => { orchestrator.unit = { ...orchestrator.unit, activeState: "active", subState: "running", mainStartedAt: new Date(Date.now() - 20_000).toISOString() }; }, /its unit started ComfyUI \d+ s ago, and it has 180 s to load/],
  ];
  for (const [name, arrange, expected] of cases) {
    cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
    comfy.argv = null;
    orchestrator.owner = HAND_STUDIO;
    orchestrator.unit = { ...orchestrator.unit, activeState: "inactive", subState: "dead", mainStartedAt: null };
    arrange();
    const before = journal().map((entry) => entry.id);
    const response = await post({ id: "comfyui", action: "start" });
    const body = await response.json();
    assert.equal(response.status, 409, `${name}: ${JSON.stringify(body)}`);
    assert.match(body.error, /^ComfyUI was not started\b/, `${name}: said plainly`);
    assert.match(body.error, expected, `${name}: the guardian's own reason`);
    assert.match(body.error, /Nothing was started\.$/, name);
    assert.deepEqual(journal().map((entry) => entry.id), before, `${name}: nothing written ahead`);
    assert.equal(orchestrator.execs.length, 0, `${name}: nothing ran`);
    assert.equal(lock.ltxSlotSnapshot(), null, `${name}: no slot left held`);
  }
  assert.deepEqual(processes.calls, [], "and the old script never ran instead");
});

test("a failure hold refuses the Stop and the Restart of a running ComfyUI, never the Start of one that does not answer", async (t) => {
  interceptProcesses(t);
  const comfy = comfyLive(t, STUDIO_ARGV);
  const orchestrator = rigOrchestrator(t, {
    onExec: (state, _policy, _id, options) => {
      comfy.argv = options.action === "stop" ? null : STUDIO_ARGV;
    },
  });
  pastEntry({ minutesAgo: 3, phase: "failed" });
  for (const action of ["stop", "restart"]) {
    const response = await post({ id: "comfyui", action });
    const body = await response.json();
    assert.equal(response.status, 409, `${action}: ${JSON.stringify(body)}`);
    assert.match(body.error, /a ComfyUI restart failed at .*for 15 minutes after one/, action);
  }
  assert.equal(orchestrator.execs.length, 0);
  comfy.argv = null;
  orchestrator.unit = { ...orchestrator.unit, activeState: "inactive", subState: "dead", mainStartedAt: null };
  const start = await post({ id: "comfyui", action: "start" });
  assert.equal(start.status, 200, JSON.stringify(await start.clone().json()));
  assert.equal(orchestrator.execs.length, 1, "the render engine that is down is started");
});

test("the Spark's Stop is the unit's own stop job: idle ledger, inside the slot, written ahead as a stop, verified only once nothing answers and the unit is down", async (t) => {
  const processes = interceptProcesses(t);
  const comfy = comfyLive(t, STUDIO_ARGV);
  const orchestrator = rigOrchestrator(t, {
    onExec: (state) => {
      comfy.argv = null;
      state.unit = { ...state.unit, activeState: "inactive", subState: "dead", mainStartedAt: null };
    },
  });
  const response = await post({ id: "comfyui", action: "stop" });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.match(body.output, /^ComfyUI was stopped by the guardian \(it ran under studio\), in [\d.]+ s\. It stays stopped until it is started again\.$/);
  const [exec] = orchestrator.execs;
  assert.equal(exec.options.action, "stop", "the script's stop job");
  assert.equal(exec.options.requireUp, true, "a ComfyUI that does not answer cannot be shown idle");
  assert.deepEqual(exec.options.expect, { policy: "studio", setBy: "hand" });
  assert.match(exec.slot?.promptId ?? "", /^comfy-policy:idle:\d+:system-page-stop:pid-\d+$/);
  assert.deepEqual(exec.journalAtExec, [{ id: exec.switchId, phase: "issued", reason: "system-page-stop", from: "studio", to: "stopped" }], "written ahead, to stopped");
  const [entry] = journal();
  assert.deepEqual([entry.to, entry.phase], ["stopped", "verified"], "a stopped entry survives the parser");
  assert.equal(orchestrator.cold, 1);
  assert.deepEqual(processes.pidfileScriptRuns(), [], "the script that printed 'stopped' over a running ComfyUI never runs");
  assert.deepEqual(processes.calls, []);
});

test("a Stop is never said done while ComfyUI still answers: 500 in the orchestrator's words, the entry failed and holding", async (t) => {
  interceptProcesses(t);
  comfyLive(t, STUDIO_ARGV);
  const orchestrator = rigOrchestrator(t, {
    onExec: (state) => {
      /* The unit stopped, and something outside it still serves :8188. */
      state.unit = { ...state.unit, activeState: "inactive", subState: "dead" };
    },
  });
  const response = await post({ id: "comfyui", action: "stop" });
  const body = await response.json();
  assert.equal(response.status, 500, JSON.stringify(body));
  assert.match(body.error, /^ComfyUI could not be stopped for the System page: ComfyUI still answers under studio/);
  assert.equal(journal().at(-1).phase, "failed");
  assert.equal(orchestrator.cold, 1, "it may have stopped: residency is cold");
  const again = await post({ id: "comfyui", action: "stop" });
  assert.equal(again.status, 409, "and the hold refuses the next stop");
});

/*
 * The other half of a stop's verification (review, 2026-11-23): nothing answering is not enough while the unit still
 * reads active (a stop job that did not take, or a unit that brought ComfyUI back by itself), so a silent ComfyUI over a
 * running unit is a failure that holds, never "stopped". Break-tested 2026-11-23 on the Spark: dropping the unit-down
 * check from `stopComfyUnit`'s verification fails this test.
 */
test("a Stop is never said done while its unit still runs: ComfyUI silent over an active unit is a failure, and it holds", async (t) => {
  interceptProcesses(t);
  const comfy = comfyLive(t, STUDIO_ARGV);
  const orchestrator = rigOrchestrator(t, {
    onExec: (state) => {
      comfy.argv = null;
      state.unit = { ...state.unit, activeState: "active", subState: "running" };
    },
  });
  const response = await post({ id: "comfyui", action: "stop" });
  const body = await response.json();
  assert.equal(response.status, 500, JSON.stringify(body));
  assert.match(body.error, /^ComfyUI could not be stopped for the System page: ComfyUI stopped answering, but its unit reads active, not inactive\./);
  assert.equal(journal().at(-1).phase, "failed", "written ahead and not verified");
  assert.equal(orchestrator.cold, 1, "it may have stopped: residency is cold");
});

test("a Stop is refused (409) with nothing written or run: under GPU work, a switch in flight, a ComfyUI that does not answer, a d1 ComfyUI", async (t) => {
  const processes = interceptProcesses(t);
  const comfy = comfyLive(t, STUDIO_ARGV);
  const orchestrator = rigOrchestrator(t);
  const D1_ARGV = ["main.py", "--disable-cuda-malloc", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"];
  for (const [name, arrange, expected] of [
    ["a running Lab Run", () => insertJob("lab-running", { status: "running" }), /GPU work is on the ledger: lab-effect lab-running; wait for it/],
    ["a switch in flight", () => pastEntry({ minutesAgo: 1, phase: "issued" }), /is in flight/],
    ["a ComfyUI that does not answer", () => { comfy.argv = null; }, /ComfyUI is not answering, so nothing can show that it is idle; recover it instead/],
    ["a d1 ComfyUI", () => { comfy.argv = D1_ARGV; }, /ComfyUI runs under d1, and the Cockpit stops only a studio or d0 ComfyUI/],
    /* Review, 2026-11-23: refused before the write-ahead, so the script's own exit 8 never leaves a hold behind. */
    ["a unit holding another policy", () => { orchestrator.owner = { setBy: "hand", switchId: null, unitPolicy: "d0" }; }, /ComfyUI runs under studio, but its unit holds d0, so it is not the unit's ComfyUI to stop/],
  ]) {
    cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
    comfy.argv = STUDIO_ARGV;
    orchestrator.owner = HAND_STUDIO;
    arrange();
    const before = journal().map((entry) => entry.id);
    const response = await post({ id: "comfyui", action: "stop" });
    const body = await response.json();
    assert.equal(response.status, 409, `${name}: ${JSON.stringify(body)}`);
    assert.match(body.error, /^ComfyUI was not stopped\b/, name);
    assert.match(body.error, expected, name);
    assert.match(body.error, /Nothing was stopped\.$/, name);
    assert.deepEqual(journal().map((entry) => entry.id), before, `${name}: nothing written`);
    assert.equal(orchestrator.execs.length, 0, name);
  }
  assert.deepEqual(processes.calls, []);
});

test("a Lab ladder between two cells refuses a start and a stop before the slot", async (t) => {
  interceptProcesses(t);
  comfyLive(t, null);
  const orchestrator = rigOrchestrator(t);
  const residency = await import("@/lib/projects/model-residency");
  const start = await residency.startComfyFromSystemPage({ activeDrivers: () => ["Lab ladder L-1"] });
  assert.deepEqual([start.ok, start.held], [false, true]);
  assert.match(start.output, /^ComfyUI was not started: Lab ladder L-1 is running; wait for it, or stop it/);
  const stop = await residency.stopComfyFromSystemPage({ activeDrivers: () => ["Lab chain C-1"] });
  assert.match(stop.output, /^ComfyUI was not stopped: Lab chain C-1 is running; wait for it/);
  assert.equal(orchestrator.execs.length, 0);
  assert.equal(lock.ltxSlotSnapshot(), null);
});

test("anywhere but the Spark, Start and Stop run the CLI's script as before (the frozen lane is unchanged)", async (t) => {
  const processes = interceptProcesses(t);
  t.mock.method(globalThis, "fetch", async (url) => assert.fail(`the script's path asks nothing of ComfyUI: ${url}`));
  const orchestrator = rigOrchestrator(t);
  for (const profile of ["rtx5090", "generic-nvidia"]) {
    process.env.COCKPIT_HARDWARE_PROFILE = profile;
    resetRuntimePolicyCache();
    t.after(() => {
      process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
      resetRuntimePolicyCache();
    });
    for (const action of ["start", "stop"]) {
      const response = await post({ id: "comfyui", action });
      assert.equal(response.status, 200, `${profile} ${action}`);
      assert.equal(processes.pidfileScriptRuns().at(-1).args[1], `--${action}`, `${profile} ${action}`);
    }
  }
  assert.equal(processes.pidfileScriptRuns().length, 4);
  assert.equal(orchestrator.execs.length, 0);
  assert.deepEqual(journal(), []);
});

test("journal readers keep a stop and a start: the queue lists them by name while in flight, and a stale stop closes by what ComfyUI shows", async (t) => {
  comfyLive(t, null);
  const { renderQueueSnapshot } = await import("@/lib/projects/queue-admin");
  server.beginComfyPolicySwitch({ from: "studio", to: "stopped", reason: "system-page-stop", jobId: null, liveId: "studio", liveAnswering: true, nowMs: Date.now() - 30_000 });
  const listed = (await renderQueueSnapshot()).items.filter((item) => item.resourceType === "comfy-policy-switch");
  assert.deepEqual(listed.map((item) => [item.kind, item.shotLabel, item.jobClass, item.stoppable]), [["ComfyUI stop", "studio to stopped · stopped from the System page", "gpu", false]]);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
  const stale = server.beginComfyPolicySwitch({ from: "studio", to: "stopped", reason: "system-page-stop", jobId: null, liveId: "studio", liveAnswering: true, nowMs: Date.now() - 6 * 60_000 });
  server.beginComfyPolicySwitch({ from: "unknown", to: "studio", reason: "system-page-start", jobId: null, liveId: "unknown", liveAnswering: false, nowMs: Date.now() });
  const closed = journal().find((entry) => entry.id === stale.switchId);
  assert.equal(closed.phase, "verified", "nothing answered after the stopping process stopped: the stop held");
  assert.match(closed.detail, /found stopped/);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
  const lost = server.beginComfyPolicySwitch({ from: "studio", to: "stopped", reason: "system-page-stop", jobId: null, liveId: "studio", liveAnswering: true, nowMs: Date.now() - 6 * 60_000 });
  server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "bf16-ltx", jobId: "r", liveId: "studio", liveAnswering: true, nowMs: Date.now() });
  assert.equal(journal().find((entry) => entry.id === lost.switchId).phase, "interrupted", "ComfyUI answered: the stop did not happen");
});
