/**
 * ONE MODULE STARTS A TRAINER (issue #181): `scanTrainerSpawns` in
 * scripts/scan-comfy-submitters.mjs, which FAILS the scanner's CLI (part of
 * the gate) on a trainer process started anywhere but
 * lib/training/trainer-process-server.ts, or the owner's launch used anywhere
 * but the GPU worker's training runner.
 *
 * What is held:
 *   1. on this tree: exactly the owner spawns, exactly the runner launches,
 *      no violation, and the CLI exits 0;
 *   2. on a fixture tree, each evasion is caught: a direct spawn, an ALIASED
 *      import of child_process, a shell `nohup` of the trainer's python, a
 *      Python subprocess, a second caller of the launch, and (review of
 *      2026-09-28) a spawner whose argv comes from the backend seam with no
 *      trainer named (imported, handed in as `.argv(`, or an install's
 *      `install.python`/`install.entry`) and a Python script given the
 *      trainer's path as an argument; and what is not a spawn is not flagged
 *      (a comment, a shell guard that only reads the supervisor's pid, a test
 *      file, a module that reads the seam without child_process).
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `canSpawn` for TS matching only a literal `spawn(` call instead of the
 *     child_process import: test 2 fails (the aliased import escapes);
 *   - the shell rule dropped: test 2 fails (the nohup escapes);
 *   - (after the review) the seam rule dropped: test 2 fails (the three seam
 *     spawners escape); `run.py` dropped from the markers: test 2 fails
 *     (scripts/rogue2.py escapes).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LTX_LAUNCHER, TRAINER_INSTALLERS, TRAINER_LAUNCH_CALLERS, TRAINER_SPAWN_OWNERS, scanTrainerSpawns } from "../scripts/scan-comfy-submitters.mjs";

test("1. on this tree exactly the owner spawns and exactly the runner launches, and the CLI passes", () => {
  const found = scanTrainerSpawns();
  assert.deepEqual(found.spawners, ["lib/training/trainer-process-server.ts", "scripts/trainer/ltx_trainer_launch.py"]);
  assert.deepEqual(found.launchers, ["lib/training/training-job-server.ts"]);
  assert.deepEqual(found.violations, []);
  assert.ok(TRAINER_SPAWN_OWNERS.includes("lib/training/trainer-process-server.ts"));
  assert.deepEqual([...TRAINER_LAUNCH_CALLERS], ["lib/training/training-job-server.ts"]);
  const cli = spawnSync(process.execPath, ["scripts/scan-comfy-submitters.mjs"], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /2 file\(s\) start a trainer process; 1 call its launch/);
});

test("2. every evasion is caught, and what is not a spawn is not flagged", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-trainer-spawn-"));
  const write = (file, body) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  };
  try {
    write("lib/training/trainer-process-server.ts", 'import { spawn } from "node:child_process";\nexport const SUPERVISOR_SCRIPT = "scripts/trainer/trainer_supervisor.py";\nspawn("python3", [SUPERVISOR_SCRIPT]);\n');
    write("lib/training/training-job-server.ts", 'import { launchTrainerSupervisor } from "./trainer-process-server";\nexport const launch = launchTrainerSupervisor;\n');
    write("lib/rogue-direct.ts", 'import { spawn } from "node:child_process";\nspawn("/home/x/work/zb-studio/trainers/ai-toolkit/venv/bin/python", ["run.py", "c.json"]);\n');
    write("lib/rogue-alias.ts", 'import { spawn as go } from "child_process";\nconst root = "ai-toolkit";\ngo(`${root}/venv/bin/python`, ["run.py"]);\n');
    write("scripts/rogue.sh", '#!/usr/bin/env bash\ncd ~/work/zb-studio/trainers/ai-toolkit/src && nohup ../venv/bin/python run.py "$1" &\n');
    write("scripts/rogue.py", 'import subprocess\nsubprocess.Popen(["python", "/home/x/work/zb-studio/trainers/ltx-trainer/window/run_train.py"])\n');
    write("lib/second-launch.ts", 'import { launchTrainerSupervisor } from "./training/trainer-process-server";\nvoid launchTrainerSupervisor;\n');
    // The review's two (2026-09-28): the argv taken from the backend seam, no trainer named; a Python script given the trainer's path.
    write("lib/director/rogue-backend.ts", 'import { spawn } from "node:child_process";\nimport { trainerBackend, trainersDir } from "@/lib/training/trainer-backends";\nconst backend = trainerBackend(process.env.BACKEND);\nconst [cmd, ...args] = backend.argv(backend.install(trainersDir()), process.argv[2]);\nspawn(cmd, args);\n');
    write("scripts/rogue2.py", 'import subprocess, sys\nsubprocess.Popen([sys.argv[1], "run.py", sys.argv[2]])\n');
    // The seam reached without importing it: a backend handed in, and an install's own paths.
    write("lib/rogue-argv.ts", 'import * as cp from "node:child_process";\nexport function go(backend, install, config) {\n  const [cmd, ...args] = backend.argv(install, config);\n  cp.spawn(cmd, args);\n}\n');
    write("lib/rogue-install.ts", 'const { execFile } = require("child_process");\nexport function go(install, config) {\n  execFile(install.python, [install.entry, config]);\n}\n');
    // Reading the seam without being able to start a process is not a spawn.
    write("lib/training/reads-backend.ts", 'import { trainerBackend } from "./trainer-backends";\nexport const argvOf = (install, config) => trainerBackend("x").argv(install, config);\n');
    write("lib/comment-only.ts", 'import { execFile } from "node:child_process";\n// ai-toolkit is launched elsewhere, never here\nexecFile("ffmpeg", ["-version"]);\n');
    write("scripts/guard.sh", '#!/usr/bin/env bash\nfor f in "$HOME"/work/zb-studio/trainers/runs/*/supervisor.pid; do\n  tr "\\0" " " < "/proc/$(cat "$f")/cmdline" | grep -q trainer_supervisor && echo live\ndone\n');
    write("tests/fixture.test.mjs", 'import { spawn } from "node:child_process";\nspawn("python3", ["tests/fixtures/trainer/fake_aitk_run.py", "ai-toolkit"]);\n');
    const found = scanTrainerSpawns(root);
    assert.deepEqual(found.violations.map((violation) => violation.file).sort(), [
      "lib/director/rogue-backend.ts",
      "lib/rogue-alias.ts",
      "lib/rogue-argv.ts",
      "lib/rogue-direct.ts",
      "lib/rogue-install.ts",
      "lib/second-launch.ts",
      "scripts/rogue.py",
      "scripts/rogue.sh",
      "scripts/rogue2.py",
    ]);
    assert.ok(!found.spawners.includes("lib/training/reads-backend.ts"), "reading the seam without child_process is not a spawn");
    assert.ok(!found.spawners.includes("lib/comment-only.ts"), "a comment is not a spawn");
    assert.ok(!found.spawners.includes("scripts/guard.sh"), "a guard that reads the supervisor's pid is not a spawn");
    assert.ok(!found.spawners.includes("tests/fixture.test.mjs"), "tests start the fake trainer on purpose");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/*
 * THE LTX-TRAINER LAUNCHER (2026-11-13) is an owner for one child only: the vendor's preprocessing, with the
 * trainer's own python. A launcher that also starts anything else (a second subprocess, an os spawn) is a violation;
 * the real launcher is not.
 */
test("3. the ltx-trainer launcher may start the vendor's preprocessing and nothing else", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-ltx-launcher-"));
  const write = (file, body) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  };
  const child = 'subprocess.run([sys.executable, "scripts/preprocess.py", str(vendor_config)], cwd=spec["trainerCwd"], check=True)';
  try {
    write("lib/training/trainer-process-server.ts", 'import { spawn } from "node:child_process";\nexport const SUPERVISOR_SCRIPT = "scripts/trainer/trainer_supervisor.py";\nspawn("python3", [SUPERVISOR_SCRIPT]);\n');
    write("lib/training/training-job-server.ts", 'import { launchTrainerSupervisor } from "./trainer-process-server";\nexport const launch = launchTrainerSupervisor;\n');
    write(LTX_LAUNCHER, `import subprocess, sys\nfrom ltx_trainer.trainer import LtxvTrainer\n${child}\n`);
    assert.deepEqual(scanTrainerSpawns(root).violations, [], "the one allowed child");
    write(LTX_LAUNCHER, `import subprocess, sys\nfrom ltx_trainer.trainer import LtxvTrainer\n${child}\nsubprocess.Popen(["nvidia-smi"])\n`);
    assert.deepEqual(scanTrainerSpawns(root).violations.map((violation) => violation.file), [LTX_LAUNCHER], "a second subprocess");
    write(LTX_LAUNCHER, `import os, subprocess, sys\nfrom ltx_trainer.trainer import LtxvTrainer\n${child}\nos.system("python3 run.py")\n`);
    assert.deepEqual(scanTrainerSpawns(root).violations.map((violation) => violation.file), [LTX_LAUNCHER], "an os spawn");
    write(LTX_LAUNCHER, `import subprocess, sys\nfrom ltx_trainer.trainer import LtxvTrainer\nsubprocess.run([sys.executable, "scripts/train.py", "c.yaml"], check=True)\n`);
    assert.deepEqual(scanTrainerSpawns(root).violations.map((violation) => violation.file), [LTX_LAUNCHER], "another vendor script");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("4. a trainer installer may run the trainer's python for pip with the GPU hidden, and is a spawn the moment it names a training entry", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-trainer-installer-"));
  const installer = TRAINER_INSTALLERS[0];
  const write = (file, body) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  };
  const inert = 'set -e\nexport CUDA_VISIBLE_DEVICES="" PIP_DISABLE_PIP_VERSION_CHECK=1\n"$ROOT/ai-toolkit/venv/bin/python" -m pip freeze\n';
  try {
    write(installer, inert);
    assert.deepEqual(scanTrainerSpawns(root).spawners, [], "pip and freezes against the trainer venv, GPU hidden");
    write(installer, inert.replace('export CUDA_VISIBLE_DEVICES="" ', "export "));
    assert.deepEqual(scanTrainerSpawns(root).violations.map((v) => v.file), [installer], "the GPU is no longer hidden");
    write(installer, `${inert}cd "$ROOT/ai-toolkit/src" && "$ROOT/ai-toolkit/venv/bin/python" run.py config.json\n`);
    assert.deepEqual(scanTrainerSpawns(root).violations.map((v) => v.file), [installer], "it starts training");
    write("scripts/other-installer.sh", inert);
    assert.deepEqual(scanTrainerSpawns(root).violations.map((v) => v.file).sort(), [installer, "scripts/other-installer.sh"].sort(), "only the listed installer is classified");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
