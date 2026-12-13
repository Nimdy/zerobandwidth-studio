import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SCRIPT = "scripts/spark/mode.sh";

function writeExec(file, body) {
  writeFileSync(file, body, { mode: 0o755 });
  chmodSync(file, 0o755);
}

function harness() {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-spark-mode-"));
  const bin = path.join(root, "bin");
  const state = path.join(root, "state");
  const flags = path.join(root, "flags");
  mkdirSync(bin);
  mkdirSync(state);
  mkdirSync(flags);
  writeExec(
    path.join(bin, "docker"),
    `#!/bin/bash
set -euo pipefail
flags=${JSON.stringify(flags)}
if [ "\${1:-}" = ps ]; then
  if [ -f "$flags/sglang-up" ]; then echo qwen38-sglang; fi
  exit 0
fi
if [ "\${1:-}" = rm ]; then
  rm -f "$flags/sglang-up" "$flags/models-ok"
  exit 0
fi
exit 0
`,
  );
  writeExec(
    path.join(bin, "curl"),
    `#!/bin/bash
set -euo pipefail
flags=${JSON.stringify(flags)}
url="\${@: -1}"
if [[ "$url" == *8188* ]]; then
  if [ -f "$flags/comfy-up" ]; then exit 0; fi
  exit 22
fi
if [[ "$url" == */v1/models* ]]; then
  if [ -f "$flags/models-ok" ]; then
    printf 200
    exit 0
  fi
  printf 000
  exit 0
fi
exit 1
`,
  );
  writeExec(
    path.join(bin, "systemctl"),
    `#!/bin/bash
set -euo pipefail
flags=${JSON.stringify(flags)}
if [ "\${1:-}" = stop ]; then
  rm -f "$flags/sglang-up" "$flags/models-ok"
  exit 0
fi
if [ "\${1:-}" = start ]; then
  touch "$flags/sglang-up" "$flags/models-ok"
  exit 0
fi
if [ "\${2:-}" = show ] && [ -f "$flags/comfy-unit-restarting" ]; then
  echo activating
  exit 0
fi
exit 0
`,
  );
  writeExec(
    path.join(bin, "sudo"),
    `#!/bin/bash
if [ "\${1:-}" = "-n" ]; then shift; fi
exec "$@"
`,
  );
  return { root, bin, state, flags };
}

function runMode(h, args, extraEnv = {}) {
  return spawnSync("bash", [path.resolve(SCRIPT), ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${h.bin}:${process.env.PATH}`,
      HOME: h.root,
      ZB_STUDIO_STATE_DIR: h.state,
      ZB_STUDIO_MIN_MEM_KIB: "0",
      ZB_MODE_WAIT_SECS: "5",
      ZB_SGLANG_API_KEY_FILE: path.join(h.root, "missing-key"),
      ...extraEnv,
    },
  });
}

test("mode.sh never consults nvidia-smi memory.total and never starts Comfy", () => {
  const source = readFileSync(SCRIPT, "utf8");
  const commands = source
    .split("\n")
    .filter((line) => !/^\s*(#|$)/.test(line))
    .join("\n");
  assert.doesNotMatch(commands, /nvidia-smi/);
  assert.doesNotMatch(commands, /comfyui-server|start\.sh|ComfyUI\/main\.py/);
  assert.match(source, /MemAvailable/);
  assert.match(source, /fail closed|Fail closed/i);
});

test("CODING to STUDIO to CODING succeeds when SGLang releases and Comfy is down", () => {
  const h = harness();
  try {
    writeFileSync(path.join(h.flags, "sglang-up"), "");
    writeFileSync(path.join(h.flags, "models-ok"), "");
    const studio = runMode(h, ["studio"]);
    assert.equal(studio.status, 0, studio.stderr + studio.stdout);
    assert.match(studio.stdout, /STUDIO ready/);
    assert.equal(readFileSync(path.join(h.state, "mode"), "utf8").split("\n")[0], "studio");
    assert.equal(spawnSync("test", ["-f", path.join(h.flags, "sglang-up")]).status, 1);

    const coding = runMode(h, ["coding"]);
    assert.equal(coding.status, 0, coding.stderr + coding.stdout);
    assert.match(coding.stdout, /CODING ready/);
    assert.equal(readFileSync(path.join(h.state, "mode"), "utf8").split("\n")[0], "coding");
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("mode transitions fail closed when Comfy is still answering", () => {
  const h = harness();
  try {
    writeFileSync(path.join(h.flags, "comfy-up"), "");
    const studio = runMode(h, ["studio"]);
    assert.notEqual(studio.status, 0);
    assert.match(studio.stderr, /Comfy already answering|COMFY/);
    const coding = runMode(h, ["coding"]);
    assert.notEqual(coding.status, 0);
    assert.match(coding.stderr, /COMFY_STILL_UP/);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

/* A FRESH DGX HAS NO SGLANG UNIT (installation lifecycle review, 2026-12-12). `systemctl stop` of a unit that does not
   exist still goes through polkit, which in a terminal asks for the account's password: the first `up-studio.sh` on a
   factory-reset Spark prompted for a password to stop 'qwen38-sglang.service'. STUDIO must not touch a unit that is not
   installed, never ask for a password, and CODING must refuse with the reason. */
test("STUDIO on a machine without the SGLang unit asks no one for a password and touches no unit; CODING refuses", () => {
  const h = harness();
  const calls = path.join(h.root, "calls.log");
  writeFileSync(calls, "");
  writeExec(path.join(h.bin, "systemctl"), `#!/bin/bash
printf 'systemctl %s\\n' "$*" >> ${JSON.stringify(calls)}
[ "\${1:-}" = cat ] && { echo "No files found for $2." >&2; exit 1; }
[ "\${2:-}" = show ] && exit 0
exit 0
`);
  writeExec(path.join(h.bin, "sudo"), `#!/bin/bash
printf 'sudo %s\\n' "$*" >> ${JSON.stringify(calls)}
exit 1
`);
  try {
    const studio = runMode(h, ["studio"]);
    assert.equal(studio.status, 0, studio.stderr + studio.stdout);
    assert.match(studio.stdout, /STUDIO ready/);
    const log = readFileSync(calls, "utf8");
    assert.doesNotMatch(log, /^systemctl (stop|start)/m, "no stop or start of a unit that is not installed");
    assert.doesNotMatch(log, /^sudo /m, "no sudo for a unit that is not installed");
    const coding = runMode(h, ["coding"]);
    assert.notEqual(coding.status, 0);
    assert.match(coding.stderr, /no qwen38-sglang unit on this machine/);
    assert.doesNotMatch(readFileSync(calls, "utf8"), /^systemctl (stop|start)/m);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("where the SGLang unit exists but sudo is not configured, the fallback never prompts for a password", () => {
  const h = harness();
  const calls = path.join(h.root, "calls.log");
  writeFileSync(calls, "");
  writeExec(path.join(h.bin, "systemctl"), `#!/bin/bash
printf 'systemctl %s\\n' "$*" >> ${JSON.stringify(calls)}
exit 0
`);
  writeExec(path.join(h.bin, "sudo"), `#!/bin/bash
exit 1
`);
  try {
    const studio = runMode(h, ["studio"]);
    assert.equal(studio.status, 0, studio.stderr + studio.stdout);
    assert.match(readFileSync(calls, "utf8"), /^systemctl stop --no-ask-password qwen38-sglang$/m);
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});

test("CODING refuses while the ComfyUI unit is waiting to restart after a crash, so SGLang never starts under a returning ComfyUI", () => {
  const h = harness();
  try {
    writeFileSync(path.join(h.flags, "comfy-unit-restarting"), "");
    const coding = runMode(h, ["coding"]);
    assert.notEqual(coding.status, 0);
    assert.match(coding.stderr, /COMFY_RESTARTING/);
    assert.equal(spawnSync("test", ["-f", path.join(h.flags, "sglang-up")]).status, 1, "SGLang was not started");
  } finally {
    rmSync(h.root, { recursive: true, force: true });
  }
});
