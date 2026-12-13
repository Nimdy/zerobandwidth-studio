/**
 * THE SPARK COMFYUI UNIT RESTARTS AFTER A CRASH (2026-09-14). A ComfyUI killed
 * for memory used to stay dead, and a long clip effect took the Spark to 0 GB
 * available with nothing killed for thirteen minutes. The unit now restarts on
 * failure with a crash-loop limit and makes ComfyUI the kernel's first kill;
 * writing it never stops or starts ComfyUI, and the launcher upgrades an old
 * unit before it starts anything.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Hermetic: an installed Spark shell exports these, and each one redirects the unit.
function withoutInstallEnvironment(env) {
  const copy = { ...env };
  for (const name of ["ZB_UNIT_DIR", "ZB_COMFY_ROOT", "ZB_STUDIO_DIR", "ZB_COMFY_VRAM_POLICY", "ZB_COMFY_POLICY_SET_BY"]) delete copy[name];
  return copy;
}

function harness() {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-comfy-unit-"));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const log = path.join(root, "systemctl.log");
  writeFileSync(path.join(bin, "systemctl"), `#!/bin/bash\necho "$*" >> ${JSON.stringify(log)}\n`, { mode: 0o755 });
  chmodSync(path.join(bin, "systemctl"), 0o755);
  return { root, bin, log };
}

test("the unit restarts ComfyUI after a failure, stops after a crash loop, is the first kill, and writing it only reloads systemd", () => {
  const h = harness();
  try {
    const run = spawnSync("bash", [path.resolve("scripts/spark/write-comfy-unit.sh")], {
      encoding: "utf8",
      env: { ...withoutInstallEnvironment(process.env), HOME: h.root, ZB_TEST_ACCOUNT_HOME: h.root, PATH: `${h.bin}:${process.env.PATH}`, ZB_COMFY_VRAM_POLICY: "studio" },
    });
    assert.equal(run.status, 0, run.stderr);
    const unit = readFileSync(path.join(h.root, ".config/systemd/user/zb-comfy.service"), "utf8");
    /* HF_HUB_DISABLE_TELEMETRY (2026-11-23): Hugging Face telemetry off in ComfyUI's process, whoever starts the unit. */
    for (const line of ["Restart=on-failure", "RestartSec=20", "StartLimitIntervalSec=900", "StartLimitBurst=3", "OOMScoreAdjust=500", "Environment=HF_HUB_DISABLE_TELEMETRY=1", "Environment=ZB_COMFY_VRAM_POLICY=studio", "ExecStart=/bin/bash %h/work/zb-studio/start-comfy.sh"]) {
      assert.ok(unit.split("\n").includes(line), `unit has ${line}`);
    }
    assert.doesNotMatch(unit, /^Restart=no$/m);
    assert.ok(unit.indexOf("StartLimitBurst=3") < unit.indexOf("[Service]"), "the crash-loop limit lives in [Unit], where systemd reads it");
    assert.deepEqual(readFileSync(h.log, "utf8").trim().split("\n"), ["--user daemon-reload"], "no stop, no start");
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("the launcher upgrades a unit without the restart policy before it starts ComfyUI, and every writer shares one unit text", () => {
  const ensure = readFileSync("scripts/spark/studio-ensure.sh", "utf8");
  const upgrade = ensure.indexOf("grep -qs '^Restart=on-failure'");
  assert.ok(upgrade > 0 && upgrade < ensure.indexOf("systemctl --user start zb-comfy.service"), "upgrade before start");
  assert.match(ensure, /bash "\$ROOT\/scripts\/spark\/write-comfy-unit\.sh"/);
  const restart = readFileSync("scripts/spark/restart-comfy-user.sh", "utf8");
  assert.match(restart, /write-comfy-unit\.sh/);
  assert.doesNotMatch(restart, /\[Service\]|Restart=/, "restart-comfy-user.sh no longer carries its own copy of the unit");
});

test("an isolated unit directory gets the same unit text and never reloads systemd; a relative one is refused", () => {
  const h = harness();
  try {
    const env = { ...withoutInstallEnvironment(process.env), HOME: h.root, ZB_TEST_ACCOUNT_HOME: h.root, PATH: `${h.bin}:${process.env.PATH}`, ZB_COMFY_VRAM_POLICY: "studio" };
    const script = path.resolve("scripts/spark/write-comfy-unit.sh");
    assert.equal(spawnSync("bash", [script], { encoding: "utf8", env }).status, 0);
    const reference = readFileSync(path.join(h.root, ".config/systemd/user/zb-comfy.service"), "utf8");
    const isolated = path.join(h.root, "isolated-units");
    for (const args of [[], ["--no-reload"]]) {
      const run = spawnSync("bash", [script, ...args], { encoding: "utf8", env: { ...env, ZB_UNIT_DIR: isolated } });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(readFileSync(path.join(isolated, "zb-comfy.service"), "utf8"), reference);
    }
    const noReload = spawnSync("bash", [script, "--no-reload"], { encoding: "utf8", env });
    assert.equal(noReload.status, 0, noReload.stderr);
    assert.deepEqual(readFileSync(h.log, "utf8").trim().split("\n"), ["--user daemon-reload"],
      "only the first, default-directory write without --no-reload reloaded systemd");
    for (const [args, extra] of [[[], { ZB_UNIT_DIR: "relative/units" }], [["--reload-later"], {}]]) {
      const refused = spawnSync("bash", [script, ...args], { encoding: "utf8", env: { ...env, ...extra } });
      assert.equal(refused.status, 2, refused.stderr);
    }
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});
