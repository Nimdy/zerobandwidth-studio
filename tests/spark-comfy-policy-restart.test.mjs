/**
 * THE SCRIPT THAT SWITCHES THE SPARK'S COMFYUI MEMORY POLICY (2026-09-26).
 *
 * `scripts/spark/restart-comfy-user.sh` is what the guardian runs to put
 * ComfyUI under d0 for a BF16 LTX Run and back under studio afterwards, and
 * what a person runs by hand. It is one systemd manager job (so a caller that
 * dies half way cannot leave ComfyUI stopped), it never kills a process it
 * did not start, it never restarts a ComfyUI with work queued, and it never
 * starts a ComfyUI that is down when the Cockpit asks.
 *
 * Every line runs for real under bash, in a sandbox HOME, against stubbed
 * `systemctl`, `curl`, `journalctl`, `pkill` and `sleep` on PATH. Nothing is
 * written where a real run looks, and nothing real is started or stopped.
 *
 * Break-tested 2026-09-26, each mutation against the test named:
 *   - re-adding `pkill -f "python main.py --listen 127.0.0.1" || true` fails
 *     "the ready path" (pkill was called);
 *   - dropping `systemctl --user reset-failed` fails "the ready path" (the
 *     systemctl log is no longer daemon-reload, reset-failed, restart);
 *   - removing `exit 3` after NOT_READY fails "a ComfyUI that never answers";
 *   - removing the queue check fails "work in ComfyUI's queue".
 *
 * And 2026-09-27, the expectation an in-place restart passes (the guardian
 * reloading node packs, lib/lab/comfy-runtime-policy-server.ts
 * restartComfyInPlace):
 *   - removing the UNIT_MOVED check fails "an in-place restart" (both halves);
 *   - reading the unit BEFORE the mode lock instead of after it fails "a
 *     switch that takes the lock first", the race the check exists for.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const SCRIPT = path.resolve("scripts/spark/restart-comfy-user.sh");
const EMPTY_QUEUE = JSON.stringify({ queue_running: [], queue_pending: [] });

function writeExec(file, body) {
  writeFileSync(file, body, { mode: 0o755 });
  chmodSync(file, 0o755);
}

/**
 * A sandbox HOME and a PATH of stubs. `flags/comfy-up` is ComfyUI answering;
 * a restart takes it down and brings it back only when `flags/comes-back`
 * exists, which is how "restarted but never ready" is staged.
 */
function harness({ comfyUp = true, comesBack = true, queue = EMPTY_QUEUE, outsideAnswers = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-comfy-policy-restart-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const flags = path.join(root, "flags");
  mkdirSync(home);
  mkdirSync(bin);
  mkdirSync(flags);
  if (comfyUp) writeFileSync(path.join(flags, "comfy-up"), "");
  if (comesBack) writeFileSync(path.join(flags, "comes-back"), "");
  /* Something outside the unit serving :8188: the unit's stop leaves it answering. */
  if (outsideAnswers) writeFileSync(path.join(flags, "outside-answers"), "");
  writeFileSync(path.join(flags, "queue.json"), queue);
  const systemctlLog = path.join(root, "systemctl.log");
  const pkillLog = path.join(root, "pkill.log");
  writeExec(path.join(bin, "systemctl"), `#!/bin/bash
flags=${JSON.stringify(flags)}
echo "$*" >> ${JSON.stringify(systemctlLog)}
case "$*" in
  *" restart "*|*" restart") rm -f "$flags/comfy-up"; [ -f "$flags/comes-back" ] && touch "$flags/comfy-up" ;;
  *" stop "*|*" stop") [ -f "$flags/outside-answers" ] || rm -f "$flags/comfy-up" ;;
  *"show"*) echo 0 ;;
esac
exit 0
`);
  writeExec(path.join(bin, "curl"), `#!/bin/bash
flags=${JSON.stringify(flags)}
url="\${@: -1}"
[ -f "$flags/comfy-up" ] || exit 7
case "$url" in
  */system_stats) echo '{"system":{}}' ;;
  */queue) cat "$flags/queue.json" ;;
  *) exit 22 ;;
esac
`);
  writeExec(path.join(bin, "journalctl"), "#!/bin/bash\necho 'journal: comfyui still loading'\n");
  writeExec(path.join(bin, "pkill"), `#!/bin/bash\necho "$*" >> ${JSON.stringify(pkillLog)}\n`);
  writeExec(path.join(bin, "sleep"), "#!/bin/bash\nexit 0\n");
  const unitPath = path.join(home, ".config/systemd/user/zb-comfy.service");
  const run = (env = {}) => spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: home,
      ZB_COMFY_READY_SECS: "3",
      ...env,
    },
  });
  const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  return {
    home,
    unitPath,
    run,
    systemctl: () => read(systemctlLog).trim().split("\n").filter(Boolean),
    pkill: () => read(pkillLog),
    unit: () => read(unitPath),
    setMode: (mode) => {
      mkdirSync(path.join(home, ".config/zb-studio"), { recursive: true });
      writeFileSync(path.join(home, ".config/zb-studio/mode"), `${mode}\n2026-09-26T12:00:00Z\n`);
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("the ready path: one unit write, one manager restart, no pkill, and the unit records the policy and who set it", () => {
  const h = harness();
  try {
    const run = h.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:switch-1", ZB_COMFY_SWITCH_REQUIRE_UP: "1" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^READY=1$/m);
    assert.deepEqual(h.systemctl(), [
      "--user daemon-reload",
      "--user reset-failed zb-comfy.service",
      "--user restart zb-comfy.service",
      "--user show -p MainPID --value zb-comfy.service",
    ], "a single restart job, with the start-limit counter cleared before it");
    assert.equal(h.pkill(), "", "nothing is killed outside the unit");
    const lines = h.unit().split("\n");
    assert.ok(lines.includes("Environment=ZB_COMFY_VRAM_POLICY=d0"));
    assert.ok(lines.includes("Environment=ZB_COMFY_POLICY_SET_BY=cockpit:switch-1"));
  } finally {
    h.cleanup();
  }
});

test("a ComfyUI that never answers after the restart exits 3 and says NOT_READY with the journal", () => {
  const h = harness({ comesBack: false });
  try {
    const run = h.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:switch-2", ZB_COMFY_SWITCH_REQUIRE_UP: "1" });
    assert.equal(run.status, 3, run.stdout + run.stderr);
    assert.match(run.stdout, /NOT_READY/);
    assert.match(run.stdout, /journal: comfyui still loading/);
    assert.doesNotMatch(run.stdout, /READY=/);
  } finally {
    h.cleanup();
  }
});

test("work in ComfyUI's queue exits 4 and nothing is written or restarted; an unreadable queue counts as work", () => {
  const busy = harness({ queue: JSON.stringify({ queue_running: [[0, "hand-queued"]], queue_pending: [] }) });
  try {
    const run = busy.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:switch-3", ZB_COMFY_SWITCH_REQUIRE_UP: "1" });
    assert.equal(run.status, 4, run.stderr);
    assert.deepEqual(busy.systemctl(), [], "no reload, no restart");
    assert.equal(busy.unit(), "", "no unit written");
  } finally {
    busy.cleanup();
  }
  const unreadable = harness({ queue: "not json" });
  try {
    assert.equal(unreadable.run({ ZB_COMFY_VRAM_POLICY: "studio" }).status, 4);
    assert.deepEqual(unreadable.systemctl(), []);
  } finally {
    unreadable.cleanup();
  }
});

test("the other refusals: down with the Cockpit's require-up, CODING mode and an invalid policy; a hand run starts a ComfyUI that is down", () => {
  const down = harness({ comfyUp: false });
  try {
    const run = down.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:switch-4", ZB_COMFY_SWITCH_REQUIRE_UP: "1" });
    assert.equal(run.status, 7, run.stderr);
    assert.deepEqual(down.systemctl(), []);
    assert.equal(down.unit(), "", "nothing written for a ComfyUI the Cockpit did not stop");
    const byHand = down.run({ ZB_COMFY_VRAM_POLICY: "studio" });
    assert.equal(byHand.status, 0, byHand.stderr);
    assert.ok(down.unit().split("\n").includes("Environment=ZB_COMFY_POLICY_SET_BY=hand"), "a person's run records hand");
  } finally {
    down.cleanup();
  }

  const coding = harness();
  try {
    coding.setMode("coding");
    assert.equal(coding.run({ ZB_COMFY_VRAM_POLICY: "d0" }).status, 6);
    assert.deepEqual(coding.systemctl(), []);
  } finally {
    coding.cleanup();
  }

  const invalid = harness();
  try {
    mkdirSync(path.dirname(invalid.unitPath), { recursive: true });
    writeFileSync(invalid.unitPath, "the unit a person wrote\n");
    assert.equal(invalid.run({ ZB_COMFY_VRAM_POLICY: "highvram" }).status, 2);
    assert.equal(invalid.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:x\nExecStart=/bin/evil" }).status, 2);
    assert.equal(invalid.unit(), "the unit a person wrote\n", "the unit is untouched");
    assert.deepEqual(invalid.systemctl(), []);
  } finally {
    invalid.cleanup();
  }
});

test("a CODING/STUDIO transition holding mode.sh's lock is waited for, not raced", async () => {
  const h = harness();
  try {
    const stateDir = path.join(h.home, ".config/zb-studio");
    mkdirSync(stateDir, { recursive: true });
    /* mode.sh's lock, held for a second by another process (the real sleep, not the stub). */
    const holder = spawn("flock", [path.join(stateDir, "mode.lock"), "/bin/sleep", "1"]);
    const exited = new Promise((resolve) => holder.once("exit", resolve));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = Date.now();
    const run = h.run({ ZB_COMFY_VRAM_POLICY: "studio" });
    const waited = Date.now() - started;
    await exited;
    assert.equal(run.status, 0, run.stderr);
    assert.ok(waited >= 500, `the restart waited for the lock (${waited} ms)`);
  } finally {
    h.cleanup();
  }
});

/** The unit as write-comfy-unit.sh writes the two lines that matter; `setBy` null leaves the line out (a unit older than it). */
function writeUnit(h, policy, setBy) {
  mkdirSync(path.dirname(h.unitPath), { recursive: true });
  writeFileSync(h.unitPath, `[Service]\nEnvironment=HOME=%h\nEnvironment=ZB_COMFY_VRAM_POLICY=${policy}\n${setBy === null ? "" : `Environment=ZB_COMFY_POLICY_SET_BY=${setBy}\n`}Restart=on-failure\n`);
}

test("an in-place restart: a unit that still holds what the caller read is restarted with its owner written back; one that moved exits 8 with nothing written", () => {
  const ours = harness();
  try {
    writeUnit(ours, "d0", "cockpit:s-old");
    const run = ours.run({
      ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:s-reload", ZB_COMFY_SWITCH_REQUIRE_UP: "1",
      ZB_COMFY_EXPECT_POLICY: "d0", ZB_COMFY_EXPECT_SET_BY: "cockpit:s-old",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(ours.unit().split("\n").includes("Environment=ZB_COMFY_POLICY_SET_BY=cockpit:s-reload"), "the Cockpit's d0 is re-owned by the restart's own entry");
    assert.ok(ours.unit().split("\n").includes("Environment=ZB_COMFY_VRAM_POLICY=d0"));
  } finally {
    ours.cleanup();
  }

  const hand = harness();
  try {
    writeUnit(hand, "studio", null);
    const run = hand.run({ ZB_COMFY_VRAM_POLICY: "studio", ZB_COMFY_POLICY_SET_BY: "hand", ZB_COMFY_EXPECT_POLICY: "studio", ZB_COMFY_EXPECT_SET_BY: "hand" });
    assert.equal(run.status, 0, `a unit with no owner line reads as hand, as the Cockpit parses it: ${run.stderr}`);
    assert.ok(hand.unit().split("\n").includes("Environment=ZB_COMFY_POLICY_SET_BY=hand"), "a person's policy stays a person's");
  } finally {
    hand.cleanup();
  }

  for (const [label, policy, setBy] of [["another policy", "studio", "cockpit:s-old"], ["another owner", "d0", "hand"], ["another switch", "d0", "cockpit:s-idle"]]) {
    const moved = harness();
    try {
      writeUnit(moved, policy, setBy);
      const before = moved.unit();
      const run = moved.run({
        ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:s-reload", ZB_COMFY_SWITCH_REQUIRE_UP: "1",
        ZB_COMFY_EXPECT_POLICY: "d0", ZB_COMFY_EXPECT_SET_BY: "cockpit:s-old",
      });
      assert.equal(run.status, 8, `${label}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /UNIT_MOVED/);
      assert.equal(moved.unit(), before, `${label}: the unit is untouched`);
      assert.deepEqual(moved.systemctl(), [], `${label}: no reload, no restart`);
    } finally {
      moved.cleanup();
    }
  }

  const invalid = harness();
  try {
    writeUnit(invalid, "d0", "hand");
    assert.equal(invalid.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_EXPECT_POLICY: "d0" }).status, 2, "an expectation names both");
    assert.equal(invalid.run({ ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_EXPECT_POLICY: "highvram", ZB_COMFY_EXPECT_SET_BY: "hand" }).status, 2);
    assert.deepEqual(invalid.systemctl(), []);
  } finally {
    invalid.cleanup();
  }
});

test("a switch that takes the mode lock first and moves the unit is seen AFTER the lock: the in-place restart exits 8", async () => {
  const h = harness();
  try {
    writeUnit(h, "d0", "cockpit:s-old");
    const stateDir = path.join(h.home, ".config/zb-studio");
    mkdirSync(stateDir, { recursive: true });
    /* The guardian's idle return, holding mode.sh's lock while it rewrites the unit to studio (the real sleep, not the stub). */
    const holder = spawn("flock", [path.join(stateDir, "mode.lock"), "bash", "-c",
      `/bin/sleep 0.6; printf '[Service]\\nEnvironment=ZB_COMFY_VRAM_POLICY=studio\\nEnvironment=ZB_COMFY_POLICY_SET_BY=cockpit:s-idle\\n' > ${JSON.stringify(h.unitPath)}`]);
    const exited = new Promise((resolve) => holder.once("exit", resolve));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const run = h.run({
      ZB_COMFY_VRAM_POLICY: "d0", ZB_COMFY_POLICY_SET_BY: "cockpit:s-reload", ZB_COMFY_SWITCH_REQUIRE_UP: "1",
      ZB_COMFY_EXPECT_POLICY: "d0", ZB_COMFY_EXPECT_SET_BY: "cockpit:s-old",
    });
    await exited;
    assert.equal(run.status, 8, `the restart would have put ComfyUI back under the d0 the switch just left: ${run.stdout}${run.stderr}`);
    assert.ok(h.unit().includes("ZB_COMFY_VRAM_POLICY=studio"), "the switch's unit stands");
    assert.deepEqual(h.systemctl(), []);
  } finally {
    h.cleanup();
  }
});

/*
 * THE STOP (2026-11-23): ZB_COMFY_ACTION=stop, the System page's Stop on the
 * Spark (stopComfyUnit). Break-tested 2026-11-23 on the Spark in a disposable
 * tree, each mutation red against the tests named, then reverted:
 *   - the stop's queue check removed       -> "a stop with work in ComfyUI's queue";
 *   - the STILL_ANSWERING exit dropped (the loop's failure falls through to
 *     STOPPED)                             -> "something outside the unit";
 *   - the stop branch never taken, so a stop runs the restart
 *       -> "the stop path", "a stop with work in ComfyUI's queue",
 *          "a stop refuses a ComfyUI that does not answer", "something outside the unit".
 */
const STOP = { ZB_COMFY_ACTION: "stop", ZB_COMFY_SWITCH_REQUIRE_UP: "1" };

test("the stop path: one manager stop job, the unit file untouched, no reload, no reset, no kill, STOPPED once nothing answers", () => {
  const h = harness();
  try {
    writeUnit(h, "studio", "cockpit:s-old");
    const before = h.unit();
    const run = h.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio", ZB_COMFY_POLICY_SET_BY: "cockpit:s-old", ZB_COMFY_EXPECT_POLICY: "studio", ZB_COMFY_EXPECT_SET_BY: "cockpit:s-old" });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /^STOPPED$/m);
    assert.deepEqual(h.systemctl(), [
      "--user stop zb-comfy.service",
      "--user show -p ActiveState --value zb-comfy.service",
    ], "a stop is one manager job: no daemon-reload, no reset-failed, no restart");
    assert.equal(h.unit(), before, "the unit keeps its policy and owner, so a later start runs it as it was");
    assert.equal(h.pkill(), "", "nothing is killed");
  } finally {
    h.cleanup();
  }
});

test("a stop with work in ComfyUI's queue exits 4 and stops nothing; an unreadable queue counts as work", () => {
  for (const queue of [JSON.stringify({ queue_running: [], queue_pending: [[1, "hand-queued"]] }), "not json"]) {
    const h = harness({ queue });
    try {
      const run = h.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio" });
      assert.equal(run.status, 4, run.stdout + run.stderr);
      assert.match(run.stderr, /nothing was stopped/);
      assert.deepEqual(h.systemctl(), [], "no stop job");
    } finally {
      h.cleanup();
    }
  }
});

test("a stop refuses a ComfyUI that does not answer (7), CODING mode (6), a unit that moved (8) and an action it does not know (2), and runs nothing", () => {
  const down = harness({ comfyUp: false });
  try {
    const run = down.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio" });
    assert.equal(run.status, 7, run.stderr);
    assert.match(run.stderr, /nothing can show that it is idle; nothing was stopped/);
    assert.deepEqual(down.systemctl(), []);
  } finally {
    down.cleanup();
  }
  const coding = harness();
  try {
    coding.setMode("coding");
    assert.equal(coding.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio" }).status, 6);
    assert.deepEqual(coding.systemctl(), []);
  } finally {
    coding.cleanup();
  }
  const moved = harness();
  try {
    writeUnit(moved, "d0", "cockpit:s-new");
    const run = moved.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio", ZB_COMFY_POLICY_SET_BY: "hand", ZB_COMFY_EXPECT_POLICY: "studio", ZB_COMFY_EXPECT_SET_BY: "hand" });
    assert.equal(run.status, 8, run.stderr);
    assert.deepEqual(moved.systemctl(), []);
  } finally {
    moved.cleanup();
  }
  const invalid = harness();
  try {
    assert.equal(invalid.run({ ZB_COMFY_ACTION: "kill", ZB_COMFY_VRAM_POLICY: "studio" }).status, 2);
    assert.deepEqual(invalid.systemctl(), []);
  } finally {
    invalid.cleanup();
  }
});

test("something outside the unit still answering after the unit's stop is exit 9, STILL_ANSWERING, and it is never killed", () => {
  const h = harness({ outsideAnswers: true });
  try {
    const run = h.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio", ZB_COMFY_STOP_SECS: "2" });
    assert.equal(run.status, 9, run.stdout + run.stderr);
    assert.match(run.stdout, /STILL_ANSWERING/);
    assert.doesNotMatch(run.stdout, /^STOPPED$/m);
    assert.deepEqual(h.systemctl(), ["--user stop zb-comfy.service"], "the unit's stop ran, and nothing else");
    assert.equal(h.pkill(), "", "no kill outside the unit");
  } finally {
    h.cleanup();
  }
});

test("a stop waits for a CODING/STUDIO transition holding mode.sh's lock, like a restart", async () => {
  const h = harness();
  try {
    const stateDir = path.join(h.home, ".config/zb-studio");
    mkdirSync(stateDir, { recursive: true });
    const holder = spawn("flock", [path.join(stateDir, "mode.lock"), "/bin/sleep", "1"]);
    const exited = new Promise((resolve) => holder.once("exit", resolve));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = Date.now();
    const run = h.run({ ...STOP, ZB_COMFY_VRAM_POLICY: "studio" });
    const waited = Date.now() - started;
    await exited;
    assert.equal(run.status, 0, run.stderr);
    assert.ok(waited >= 500, `the stop waited for the lock (${waited} ms)`);
  } finally {
    h.cleanup();
  }
});

test("the default action is the restart it always was: ZB_COMFY_ACTION unset and ZB_COMFY_ACTION=restart run the same jobs", () => {
  const logs = [];
  for (const env of [{}, { ZB_COMFY_ACTION: "restart" }]) {
    const h = harness();
    try {
      const run = h.run({ ZB_COMFY_VRAM_POLICY: "studio", ...env });
      assert.equal(run.status, 0, run.stderr);
      logs.push(h.systemctl());
    } finally {
      h.cleanup();
    }
  }
  assert.deepEqual(logs[0], logs[1]);
  assert.deepEqual(logs[0], [
    "--user daemon-reload",
    "--user reset-failed zb-comfy.service",
    "--user restart zb-comfy.service",
    "--user show -p MainPID --value zb-comfy.service",
  ]);
});
