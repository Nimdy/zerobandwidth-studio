/**
 * A HELPER BRAIN'S START RETURNS, AND A RESTART REPLACES IT (2026-09-26).
 *
 * Restarting the 4B and the VLM critic on the Spark to apply their new flags
 * found two faults that planner-server.sh had been fixed for on 2026-09-25 and
 * these two had not:
 *
 *  - `--start` backgrounded the whole `cd && nohup` list, so a wrapper shell
 *    held the caller's stdout and waited on the server for its whole life.
 *    `brain-server.sh --restart | tail` never returned, and neither would
 *    studio-ensure.sh's `--start | sed` or a start from the System page once a
 *    brain actually had to start. The pidfile named the wrapper.
 *  - `--restart` started one second (the critic: zero seconds) after the kill,
 *    found the dying critic still answering /health, printed "already up" and
 *    started nothing. The Spark was left with no critic.
 *
 * Observed through the real scripts against a fake llama-server that keeps
 * running and, like a server releasing a large cache, takes two seconds to
 * exit on SIGTERM.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { brainHost } from "./brain-launch-harness.mjs";

const hosts = [];
function host(options = {}) {
  const created = brainHost({ arch: "aarch64", serve: true, ...options });
  hosts.push(created);
  return created;
}
after(() => { for (const created of hosts) created.cleanup(); });

/* Each script as the Spark runs it; the planner on its CPU build and vouched for, so no cockpit is asked. */
const SCRIPTS = {
  brain: { env: { COCKPIT_HARDWARE_PROFILE: "dgx-spark" }, prefix: "BRAIN" },
  vlm: { env: { COCKPIT_HARDWARE_PROFILE: "dgx-spark" }, prefix: "VLM" },
  planner: { env: { COCKPIT_HARDWARE_PROFILE: "dgx-spark", PLANNER_GPU: "0", PLANNER_GUARDIAN_CHECKED: "1" }, prefix: "PLANNER" },
};

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

for (const [script, { env, prefix }] of Object.entries(SCRIPTS)) {
  test(`${script}: --start returns while the server runs on, and its pidfile names the server`, () => {
    const h = host();
    const began = Date.now();
    const result = h.run(script, ["--start"], env, { timeout: 15_000 });
    assert.equal(result.error, undefined, `--start did not return: ${result.error?.message}`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(Date.now() - began < 10_000, "nothing the server left behind holds the caller's pipe");
    const [server] = h.servers();
    assert.ok(server && alive(server), "the server is still running");
    assert.equal(h.pidfile(script), server, "the pidfile names llama-server, not a wrapper shell");
  });

  test(`${script}: --restart waits for the old server to exit, then starts a new one`, () => {
    const h = host();
    assert.equal(h.run(script, ["--start"], env, { timeout: 15_000 }).status, 0);
    const result = h.run(script, ["--restart"], env, { timeout: 25_000 });
    assert.equal(result.error, undefined, `--restart did not return: ${result.error?.message}`);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout, /already up/);
    const [old, replacement] = h.servers();
    assert.ok(replacement, "a second server was started");
    assert.equal(alive(old), false, "the old server is gone");
    assert.ok(alive(replacement), "the new server is running");
    assert.equal(h.pidfile(script), replacement);
  });

  test(`${script}: a server that will not exit is reported, and no second one is started beside it`, () => {
    const h = host({ stopDelayS: "never" });
    assert.equal(h.run(script, ["--start"], env, { timeout: 15_000 }).status, 0);
    const result = h.run(script, ["--restart"], { ...env, [`${prefix}_STOP_WAIT_S`]: "2" }, { timeout: 25_000 });
    assert.equal(result.error, undefined, `--restart did not return: ${result.error?.message}`);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /still running on :\d+ 2s after it was stopped/);
    assert.equal(h.servers().length, 1, "no second server beside the one that would not exit");
  });
}
