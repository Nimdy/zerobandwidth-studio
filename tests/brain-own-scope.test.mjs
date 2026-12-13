/**
 * A BRAIN THE COCKPIT STARTS OUTLIVES THE COCKPIT (2026-09-27).
 *
 * A planning pass starts the planner from inside Next, so the planner was a
 * child of zb-studio-next.service's cgroup, and that unit stops with
 * KillMode=control-group. Every deploy restarts Next: the planner died
 * mid-answer, Next (still shutting down) recorded the pass as failed "not
 * running", and the runner never resumed it. Shots 8 and 9 of 5e658fe5 were
 * lost that way. Each brain now starts in a transient systemd scope of its
 * own when a user manager answers, and exactly as before when none does.
 *
 * Observed through the real scripts with a fake `systemd-run` that, like the
 * real `--scope`, execs the command after its options.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { brainHost } from "./brain-launch-harness.mjs";

const hosts = [];
function host(options) {
  const created = brainHost({ arch: "aarch64", serve: true, ...options });
  hosts.push(created);
  return created;
}
after(() => { for (const created of hosts) created.cleanup(); });

const SCRIPTS = {
  brain: { COCKPIT_HARDWARE_PROFILE: "dgx-spark" },
  vlm: { COCKPIT_HARDWARE_PROFILE: "dgx-spark" },
  planner: { COCKPIT_HARDWARE_PROFILE: "dgx-spark", PLANNER_GPU: "0", PLANNER_GUARDIAN_CHECKED: "1" },
};

const launches = (calls) => calls.filter((call) => call.includes("llama-server"));

for (const [script, env] of Object.entries(SCRIPTS)) {
  test(`${script}: starts in a scope of its own when a user manager answers, and its pidfile still names the server`, () => {
    const h = host({ systemdRun: "works" });
    const result = h.run(script, ["--start"], env, { timeout: 15_000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const [launch, ...more] = launches(h.systemdRunCalls());
    assert.ok(launch, `the server was launched through systemd-run: ${JSON.stringify(h.systemdRunCalls())}`);
    assert.equal(more.length, 0);
    assert.match(launch, new RegExp(`^--user --scope --quiet --collect --unit=zb-${script}-\\d+-\\d+ nohup .*llama-server`));
    const [server] = h.servers();
    assert.equal(h.pidfile(script), server, "the scope execs the server, so the pid recorded is still the server's");
    assert.equal(h.run(script, ["--stop"], env, { timeout: 15_000 }).status, 0);
  });

  test(`${script}: with no user manager, or BRAIN_OWN_SCOPE=0, it starts as before`, () => {
    const none = host({ systemdRun: "no-manager" });
    assert.equal(none.run(script, ["--start"], env, { timeout: 15_000 }).status, 0);
    assert.ok(none.servers().length === 1, "the server started without a scope");
    assert.deepEqual(launches(none.systemdRunCalls()), [], "a refused probe is never used to launch");
    const off = host({ systemdRun: "works" });
    assert.equal(off.run(script, ["--start"], { ...env, BRAIN_OWN_SCOPE: "0" }, { timeout: 15_000 }).status, 0);
    assert.equal(off.servers().length, 1);
    assert.deepEqual(off.systemdRunCalls(), [], "turned off, it never asks");
  });
}
