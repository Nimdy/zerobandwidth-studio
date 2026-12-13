/**
 * A VOICE SERVER THE COCKPIT STARTS OUTLIVES THE COCKPIT (2026-09-29).
 *
 * The System page starts the Voice Designer from inside Next, so it was a
 * child of zb-studio-next.service's cgroup, which stops with
 * KillMode=control-group: the first deploy after it was installed on the DGX
 * Spark killed it. The brains had the same trap and the same fix
 * (tests/brain-own-scope.test.mjs). It now starts in a transient systemd scope
 * of its own when a user manager answers, and exactly as before when none does.
 *
 * Observed through the real script with a fake `systemd-run` that, like the
 * real `--scope`, execs the command after its options, and a fake venv python
 * that records its pid and "serves" until SIGTERM.
 *
 * Break-tested 2026-09-29: with `own_scope` removed from `start`, the first
 * test fails (no launch through systemd-run).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const SCRIPT = path.join(REPO, "voice-server", "voice-server.sh");
const hosts = [];
/* Stop every host's server even when an assertion failed first, or a fake server outlives the run. */
after(() => {
  for (const host of hosts) {
    host.run(["--stop"]);
    rmSync(host.root, { recursive: true, force: true });
  }
});

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function voiceHost(systemdRun) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zb-voice-launch-")));
  const bin = path.join(root, "bin");
  const serving = path.join(root, "serving");
  const servers = path.join(root, "servers");
  const calls = path.join(root, "systemd-run");
  const home = path.join(root, "home");
  const venv = path.join(root, "venv");
  mkdirSync(path.join(home, "models"), { recursive: true });
  writeFileSync(path.join(home, "models", "kokoro-v1.0.onnx"), "model");
  executable(path.join(bin, "curl"), `[ -f "${serving}" ] && exit 0; exit 7`);
  executable(path.join(bin, "pkill"), "exit 1");
  executable(path.join(bin, "systemd-run"), systemdRun === "works"
    ? `printf '%s\\n' "$*" >> "${calls}"; while [ "\${1#--}" != "$1" ]; do shift; done; exec "$@"`
    : `printf '%s\\n' "$*" >> "${calls}"; echo "Failed to connect to bus: No medium found" >&2; exit 1`);
  executable(path.join(venv, "bin", "python"), `echo $$ >> "${servers}"
: > "${serving}"
trap 'rm -f "${serving}"; exit 0' TERM
while :; do sleep 0.2; done`);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, VOICE_HOME: home, VOICE_VENV: venv, VOICE_PORT: "18095" };
  const host = {
    root,
    run: (args, extra = {}) => spawnSync("bash", [SCRIPT, ...args], { env: { ...env, ...extra }, encoding: "utf8", timeout: 20_000 }),
    calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []),
    servers: () => (existsSync(servers) ? readFileSync(servers, "utf8").trim().split("\n") : []),
    pidfile: () => readFileSync(path.join(home, "server.pid"), "utf8").trim(),
  };
  hosts.push(host);
  return host;
}

const launches = (calls) => calls.filter((call) => call.includes("server.py"));

test("the voice server starts in a scope of its own when a user manager answers, and its pidfile still names the server", () => {
  const host = voiceHost("works");
  const started = host.run(["--start"]);
  assert.equal(started.status, 0, started.stdout + started.stderr);
  const [launch, ...more] = launches(host.calls());
  assert.ok(launch, `the server was launched through systemd-run: ${JSON.stringify(host.calls())}`);
  assert.equal(more.length, 0);
  assert.match(launch, /^--user --scope --quiet --collect --unit=zb-voice-\d+-\d+ nohup .*\/venv\/bin\/python .*voice-server\/server\.py$/);
  assert.equal(host.pidfile(), host.servers()[0], "the scope execs the server, so the pid recorded is still the server's");
  assert.equal(host.run(["--stop"]).status, 0);
});

test("with no user manager, or VOICE_OWN_SCOPE=0, the voice server starts as before", () => {
  const none = voiceHost("no-manager");
  assert.equal(none.run(["--start"]).status, 0);
  assert.deepEqual(launches(none.calls()), [], "only the probe reached systemd-run");
  assert.equal(none.pidfile(), none.servers()[0]);
  assert.equal(none.run(["--stop"]).status, 0);

  const off = voiceHost("works");
  assert.equal(off.run(["--start"], { VOICE_OWN_SCOPE: "0" }).status, 0);
  assert.deepEqual(off.calls(), [], "turned off, systemd-run is not even asked");
  assert.equal(off.pidfile(), off.servers()[0]);
  assert.equal(off.run(["--stop"]).status, 0);
});
