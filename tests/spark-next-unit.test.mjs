/**
 * A DEPLOY DOES NOT WAIT 90 S ON A PLANNING PASS (2026-09-27). The planner now
 * outlives Next (brain/*-server.sh start it in a scope of its own), so a pass's
 * open request held Next's graceful shutdown, and a restart sat at stop-sigterm
 * until systemd's default 90 s kill (measured on the Spark: 01:09:22 until the
 * kill). The unit stops Next within 15 s; the pass it cut is re-claimed by the
 * next Next and finishes (measured the same night: attempt 2, done). Writing
 * the unit only reloads systemd, and the launcher upgrades an old unit before
 * it starts or restarts Next.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

function withoutInstallEnvironment(env) {
  const copy = { ...env };
  for (const name of ["ZB_UNIT_DIR", "ZB_STUDIO_ROOT", "ZB_COMFY_ROOT", "ZB_STUDIO_DIR", "ZB_NEXT_UNIT",
    "ZB_UNIT_COMFY_URL", "COMFY_DIR", "COMFY_MODELS_DIR", "COMFY_INPUT_DIR", "COMFY_OUTPUT_DIR"]) delete copy[name];
  return copy;
}

test("the Next unit stops within 15 s, and writing it only reloads systemd", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-next-unit-"));
  try {
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    const log = path.join(root, "systemctl.log");
    writeFileSync(path.join(bin, "systemctl"), `#!/bin/bash\necho "$*" >> ${JSON.stringify(log)}\n`, { mode: 0o755 });
    const run = spawnSync("bash", [path.resolve("scripts/spark/install-next-user.sh")], {
      encoding: "utf8",
      // Hermetic: an installed Spark shell exports these, and each one redirects the unit.
      env: { ...withoutInstallEnvironment(process.env), HOME: root, PATH: `${bin}:${process.env.PATH}` },
    });
    assert.equal(run.status, 0, run.stderr);
    const unit = readFileSync(path.join(root, ".config/systemd/user/zb-studio-next.service"), "utf8").split("\n");
    assert.ok(unit.includes("TimeoutStopSec=15"), "a restart kills a Next held open by a planning request after 15 s");
    assert.ok(unit.indexOf("TimeoutStopSec=15") > unit.indexOf("[Service]"), "in [Service], where systemd reads it");
    assert.ok(unit.includes("SuccessExitStatus=143"), "Next's graceful SIGTERM exit (143) is a clean stop, not a failure");
    assert.ok(unit.indexOf("SuccessExitStatus=143") > unit.indexOf("[Service]") && unit.indexOf("SuccessExitStatus=143") < unit.indexOf("[Install]"));
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["--user daemon-reload"], "no stop, no start");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the launcher upgrades a Next unit without the stop timeout before it starts or restarts Next", () => {
  const ensure = readFileSync("scripts/spark/studio-ensure.sh", "utf8");
  const body = ensure.slice(ensure.indexOf("ensure_next_unit() {"), ensure.indexOf("\n}\n", ensure.indexOf("ensure_next_unit() {")));
  assert.match(body, /bash "\$ROOT\/scripts\/spark\/install-next-user\.sh"/);
  for (const action of ["systemctl --user start zb-studio-next.service", "systemctl --user restart zb-studio-next.service"]) {
    const at = ensure.indexOf(action);
    assert.ok(at > 0, action);
    assert.match(ensure.slice(Math.max(0, at - 40), at), /ensure_next_unit\n\s*$/, `the unit is upgraded right before: ${action}`);
  }
  assert.doesNotMatch(ensure, /\[ -f "\$UNIT_DIR\/zb-studio-next\.service" \] \|\|/, "no path installs the unit only when it is missing");
});

test("the launcher rewrites a Next unit that lacks the clean-stop status, and leaves a current one alone", () => {
  /* Runs the launcher's own ensure_next_unit against a sandboxed unit directory. */
  const ensure = readFileSync("scripts/spark/studio-ensure.sh", "utf8");
  const start = ensure.indexOf("ensure_next_unit() {");
  const fn = ensure.slice(start, ensure.indexOf("\n}\n", start) + 3);
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-next-unit-upgrade-"));
  try {
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    const log = path.join(root, "systemctl.log");
    writeFileSync(path.join(bin, "systemctl"), `#!/bin/bash\necho "$*" >> ${JSON.stringify(log)}\n`, { mode: 0o755 });
    const unitDir = path.join(root, ".config/systemd/user");
    mkdirSync(unitDir, { recursive: true });
    const unitFile = path.join(unitDir, "zb-studio-next.service");
    const run = () => spawnSync("bash", ["-c", `say() { echo "$*"; }\ndie() { echo "$*" >&2; exit 1; }\n${fn}\nensure_next_unit`], {
      encoding: "utf8",
      env: { ...withoutInstallEnvironment(process.env), HOME: root, PATH: `${bin}:${process.env.PATH}`, UNIT_DIR: unitDir, ROOT: path.resolve(".") },
    });

    /* A unit written before 2026-11-07: the stop timeout, no clean-stop status. */
    writeFileSync(unitFile, "[Unit]\nDescription=old\n[Service]\nExecStart=/bin/true\nTimeoutStopSec=15\n[Install]\nWantedBy=default.target\n");
    const upgraded = run();
    assert.equal(upgraded.status, 0, upgraded.stderr);
    const rewritten = readFileSync(unitFile, "utf8").split("\n");
    assert.ok(rewritten.includes("SuccessExitStatus=143") && rewritten.includes("TimeoutStopSec=15"), "the old unit is rewritten with both lines");
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["--user daemon-reload"], "and only systemd is reloaded");

    /* A current unit is left exactly as it is, and systemd is not touched. */
    rmSync(log);
    const current = readFileSync(unitFile, "utf8");
    const again = run();
    assert.equal(again.status, 0, again.stderr);
    assert.equal(readFileSync(unitFile, "utf8"), current);
    assert.throws(() => readFileSync(log, "utf8"), "no systemctl call for a current unit");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
