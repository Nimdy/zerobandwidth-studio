/**
 * THE SPARK'S COMFYUI, IN WORDS (2026-11-23): `comfyCondition` reads GET /api/system's `comfy` block (the unit's own
 * state, the guardian's journal and its refusals) into the one condition the System page shows. Before it, a ComfyUI
 * starting, restarting, hung, crashed, past its start limit, stopped, held or in CODING mode all read "Stopped" beside
 * a Start that ran a script which could not start it.
 *
 * Pure: one fixture per condition, and the two rules the unit's failure criteria name, checked over every fixture:
 * no switch is offered whose route would refuse it without the card saying why, and "Stopped" never shows over a
 * unit that is active. Break-tested 2026-11-23 on the Spark: calling one missed reading a hang
 * (COMFY_NOT_ANSWERING_POLLS = 0) fails "each condition" and "the words".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMFY_NOT_ANSWERING_POLLS,
  comfyCondition,
  machineVerdict,
  systemHealth,
} from "@/lib/system/system-health";

const NOW = "2026-11-23T14:00:00.000Z";
const ago = (seconds) => new Date(Date.parse(NOW) - seconds * 1000).toISOString();
const UNIT = { ok: true, activeState: "active", subState: "running", result: "success", nRestarts: 0, mainPid: 4242, mainStartedAt: ago(2 * 86_400), inactiveSince: null, output: "LoadState=loaded" };
const RUNNING = {
  answering: true,
  policy: { id: "studio", argv: "--gpu-only", detail: null },
  unit: UNIT,
  unitPolicy: "studio",
  setBy: "hand",
  inFlight: null,
  hold: null,
  last: null,
  codingMode: false,
  refusals: { start: "ComfyUI is already running under studio", stop: null, restart: null },
  observedAt: NOW,
};
const NOT_ANSWERING_STOP = "ComfyUI is not answering, so nothing can show that it is idle; recover it instead";
const down = (unit, extra = {}) => ({
  ...RUNNING,
  answering: false,
  policy: { id: "unknown", argv: null, detail: "ComfyUI's /system_stats did not answer with its launch flags." },
  unit: { ...UNIT, ...unit },
  refusals: { start: null, stop: NOT_ANSWERING_STOP, restart: null },
  ...extra,
});
const entry = (fields) => ({ id: "s-1", from: "studio", to: "d0", reason: "bf16-ltx", phase: "issued", issuedAt: ago(30), closedAt: null, detail: null, ...fields });

const FIXTURES = {
  running: [RUNNING, 0],
  "running under work": [{ ...RUNNING, refusals: { start: "x", stop: "GPU work is on the ledger: lab-effect r1", restart: "GPU work is on the ledger: lab-effect r1" } }, 0],
  held: [{ ...RUNNING, hold: { since: ago(120), until: ago(-780), detail: "restart-comfy-user.sh exited 3" }, refusals: { start: "x", stop: "a ComfyUI restart failed at …", restart: "a ComfyUI restart failed at …" } }, 0],
  "guardian start in flight": [down({ activeState: "inactive", subState: "dead" }, { inFlight: entry({ from: "unknown", to: "studio", reason: "system-page-start" }) }), 0],
  "guardian stop in flight": [{ ...RUNNING, inFlight: entry({ to: "stopped", reason: "system-page-stop" }) }, 0],
  "guardian switch in flight": [down({}, { inFlight: entry({}) }), 0],
  coding: [down({ activeState: "inactive", subState: "dead" }, { codingMode: true, refusals: { start: "the Spark is in CODING mode, and ComfyUI does not run there", stop: NOT_ANSWERING_STOP, restart: "the Spark is in CODING mode, and ComfyUI does not run there" } }), 0],
  "unit starting it": [down({ activeState: "activating", subState: "start", mainStartedAt: null }), 0],
  "unit started it a moment ago": [down({ mainStartedAt: ago(30) }), 0],
  "one missed reading": [down({}), 1],
  "not answering": [down({}), COMFY_NOT_ANSWERING_POLLS],
  "not answering under work": [down({}, { refusals: { start: "GPU work is on the ledger: lab-effect r1", stop: NOT_ANSWERING_STOP, restart: "GPU work is on the ledger: lab-effect r1" } }), 3],
  "crash limit": [down({ activeState: "failed", subState: "failed", result: "start-limit-hit", nRestarts: 3, mainPid: null }), 0],
  "killed for memory": [down({ activeState: "failed", subState: "failed", result: "oom-kill", mainPid: null }), 0],
  "crashed and coming back": [down({ activeState: "activating", subState: "auto-restart", result: "signal", nRestarts: 1, mainPid: null }), 0],
  "stopped from the page": [down({ activeState: "inactive", subState: "dead", mainPid: null, inactiveSince: ago(60) }, { last: entry({ to: "stopped", reason: "system-page-stop", phase: "verified", closedAt: ago(60) }) }), 0],
  "stopped outside the guardian": [down({ activeState: "inactive", subState: "dead", mainPid: null, inactiveSince: ago(60) }), 0],
  "unit unread": [down({ ok: false, activeState: null, subState: null, output: "Failed to connect to bus" }, { refusals: { start: "the zb-comfy user unit did not answer a read-only probe (Failed to connect to bus)", stop: NOT_ANSWERING_STOP, restart: "the zb-comfy user unit did not answer a read-only probe (Failed to connect to bus)" } }), 0],
};
const read = (name) => comfyCondition(FIXTURES[name][0], { unansweredPolls: FIXTURES[name][1] });

test("each condition wears its word and offers only the switches that bring it back", () => {
  const expected = {
    running: ["running", "Running", ["restart", "stop"]],
    "running under work": ["running", "Running", ["restart", "stop"]],
    held: ["held", "Held", ["restart", "stop"]],
    "guardian start in flight": ["restarting", "Starting…", []],
    "guardian stop in flight": ["stopping", "Stopping…", []],
    "guardian switch in flight": ["restarting", "Restarting…", []],
    coding: ["coding", "CODING mode", []],
    "unit starting it": ["starting", "Starting…", []],
    "unit started it a moment ago": ["starting", "Starting…", []],
    "one missed reading": ["checking", "Checking…", []],
    "not answering": ["not-answering", "Not answering", ["recover"]],
    "not answering under work": ["not-answering", "Not answering", ["recover"]],
    "crash limit": ["start-limit", "Crash limit", ["start"]],
    "killed for memory": ["crashed", "Crashed", ["start"]],
    "crashed and coming back": ["crashed", "Crashed", []],
    "stopped from the page": ["stopped", "Stopped", ["start"]],
    "stopped outside the guardian": ["stopped", "Stopped", ["start"]],
    "unit unread": ["unknown", "Not answering", ["start"]],
  };
  for (const [name, [kind, word, actions]] of Object.entries(expected)) {
    const condition = read(name);
    assert.deepEqual([condition.kind, condition.word, [...condition.actions]], [kind, word, actions], name);
    assert.ok(condition.detail.length > 20, `${name}: says what it is`);
    assert.doesNotMatch(condition.detail, /—|comfyui-server\.sh/, `${name}: no em dash, no pidfile script`);
  }
});

test("the words say why, what happens next, and who stopped it", () => {
  assert.match(read("held").detail, /a restart failed at .* \(restart-comfy-user\.sh exited 3\), so the guardian restarts and stops nothing until /);
  assert.match(read("guardian switch in flight").detail, /restarting it from studio to d0, for a BF16 Run, since .*up to four minutes/);
  assert.match(read("guardian start in flight").detail, /starting its unit under studio \(asked from the System page/);
  assert.match(read("unit started it a moment ago").detail, /started ComfyUI 30 s ago; it answers once its models and node packs load/);
  assert.match(read("not answering").detail, /has not answered 2 readings in a row\. Recover restarts the unit through the guardian; whatever ComfyUI was doing is lost\./);
  assert.match(read("crash limit").detail, /three times in fifteen minutes.*Start clears the limit/);
  assert.match(read("killed for memory").detail, /the kernel ended it for memory/);
  assert.match(read("crashed and coming back").detail, /starts it again by itself within 20 seconds \(automatic restart 1\)/);
  assert.match(read("stopped from the page").detail, /^Stopped from the System page at /);
  assert.match(read("stopped outside the guardian").detail, /not by the guardian: by hand, or by the studio going down/);
  assert.match(read("coding").detail, /CODING mode: SGLang has the GPU/);
  assert.match(read("unit unread").detail, /its unit could not be read \(Failed to connect to bus\)/);
});

test("no switch is offered whose route would refuse it without the card saying why; Stopped never shows over an active unit", () => {
  for (const [name, [comfy, polls]] of Object.entries(FIXTURES)) {
    const condition = comfyCondition(comfy, { unansweredPolls: polls });
    for (const action of condition.actions) {
      const refusal = comfy.refusals[action === "recover" ? "start" : action];
      if (refusal) assert.ok(condition.heldReason?.includes(refusal), `${name}: ${action} is refused (${refusal}) and the card says so`);
    }
    if (comfy.unit.activeState === "active") assert.notEqual(condition.word, "Stopped", `${name}: the unit is active`);
  }
  assert.equal(read("running").heldReason, null, "nothing to say when nothing refuses");
  assert.equal(read("running under work").heldTitle, "Restart and Stop wait");
  assert.equal(read("not answering under work").heldTitle, "Recover waits");
  const split = comfyCondition({ ...RUNNING, refusals: { start: "x", restart: "r refuses", stop: "s refuses" } });
  assert.equal(split.heldReason, "Restart: r refuses. Stop: s refuses.", "two different refusals are both said");
});

test("the summary names a down or hung ComfyUI with the switch that brings it back, and a restart in hand is work, not a problem", () => {
  const service = { id: "comfyui", name: "ComfyUI", description: "The render engine (:8188)", port: 8188, installed: true, running: false, setupHint: "./ComfyUI/setup.sh" };
  const snapshot = (comfy, running = false) => ({
    gpu: { available: true, utilGpu: 0, memoryKind: "unified", memUsedMB: 40960, memTotalMB: 122880, memUsedPct: 33 },
    hardware: { cpu: { cores: 20, load1: 1, loadPct: 5, model: "Arm" }, ram: { totalGB: 128, usedGB: 40, usedPct: 31, availableGB: 88, swapUsedGB: 0 }, disk: null },
    services: [{ ...service, running }],
    busy: null,
    platform: { profileId: "dgx-spark" },
    comfy,
  });
  const hung = systemHealth(snapshot(FIXTURES["not answering"][0]), null, { comfyUnansweredPolls: 2 });
  assert.deepEqual(hung.attention.map((item) => item.id), ["service-comfyui-not-answering"]);
  assert.match(hung.attention[0].detail, /Recover it under Services below\.$/);
  assert.equal(machineVerdict(hung, snapshot(FIXTURES["not answering"][0])), "attention");

  const stopped = systemHealth(snapshot(FIXTURES["stopped from the page"][0]), null);
  assert.deepEqual(stopped.attention.map((item) => item.id), ["service-comfyui-stopped"], "the id the page has always used for a stopped render engine");
  assert.match(stopped.attention[0].detail, /Start it under Services below\.$/);

  const restarting = snapshot(FIXTURES["guardian switch in flight"][0]);
  const inHand = systemHealth(restarting, null);
  assert.deepEqual(inHand.attention, [], "nothing for a person to do while the guardian restarts it");
  assert.equal(machineVerdict(inHand, restarting), "working", "and the machine is working, never ready");

  const healthy = snapshot(RUNNING, true);
  assert.equal(machineVerdict(systemHealth(healthy, null), healthy), "ready");
  const coding = systemHealth(snapshot(FIXTURES.coding[0]), null);
  assert.deepEqual(coding.attention.map((item) => item.id), ["service-comfyui-coding"]);
});
