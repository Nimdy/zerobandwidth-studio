/**
 * THE INSTALLATION LIFECYCLE ON A FACTORY-RESET DGX SPARK (the installation review of 2026-12-12). Each test
 * here reaches one correction made after tracing a clean install from the public documents, and fails without it:
 *
 * - `setup-trainers.sh` checked the model files its backends link only at the very end. A fresh install (whose
 *   default `--models` skips the optional groups training needs) cloned and built a multi-gigabyte environment, then
 *   ended "NOT ACCEPTED" and left a directory every rerun refused; under `setup-studio.sh --all` the build and
 *   services stages never ran.
 * - `deploy-dgx.sh` reached the Spark only over SSH, so someone working entirely on the DGX had to set up an SSH login
 *   to the same machine before any upgrade. `ZB_DGX_SSH=local` runs the same commit's deploy-main.sh here.
 * - The System page and Doctor told a Spark to run the 5090's commands (`./ComfyUI/setup.sh`, `npm run dev`,
 *   COMFYUI_SETUP.md), which cannot install or start anything there.
 * - Four printed hints a DGX-only user could not follow (proposal decision 4): Doctor's default model root was the
 *   5090's, up-studio and `down` named the split setup's `npm run studio:dgx`, the swappiness hint suggested a sudoers
 *   line "next to" a private unit, and a damaged download was not named for deletion (tests/spark-fetch-models and
 *   tests/spark-studio-lifecycle hold the last two halves).
 *
 * Every script runs as real bash against stubbed host commands in a temporary directory; nothing is downloaded,
 * built, installed or started, and nothing outside the temporary directory is written.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const BASE_PATH = "/usr/local/bin:/usr/bin:/bin";
/* The scripts' own temporary files stay where this test process may write. */
const TMPDIR = os.tmpdir();

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

/* A sandbox with a stub bin: `uname -m` answers aarch64 (the Spark), and git/ssh/scp only record that they ran. */
function sandbox({ stubGit = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-install-lifecycle-"));
  const bin = path.join(root, "bin"), log = path.join(root, "calls.log");
  writeFileSync(log, "");
  const record = `printf '%s %s\\n' "$(basename "$0")" "$*" >> "${log}"`;
  executable(path.join(bin, "uname"), `[ "\${1:-}" = -m ] && { echo aarch64; exit 0; }; exec /usr/bin/uname "$@"`);
  for (const tool of [...(stubGit ? ["git"] : []), "ssh", "scp"]) executable(path.join(bin, tool), `${record}\nexit 97`);
  return { root, bin, log, calls: () => readFileSync(log, "utf8"), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/* The model files the two trainer backends link (scripts/spark/setup-trainers.sh AITK_FILES and LTX_FILES). */
const TRAINER_FILES = [
  "diffusion_models/ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors",
  "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  "vae/ltx-2.5-video-vae-conv-bf16.safetensors",
  "vae/ltx-2.5-audio-vae-bf16.safetensors",
  "diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors",
  "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
];

test("setup-trainers installs nothing while the optional model groups are missing, and names the groups to fetch", () => {
  const box = sandbox();
  try {
    const models = path.join(box.root, "models"), trainers = path.join(box.root, "trainers");
    mkdirSync(models);
    const result = spawnSync("bash", [path.join(REPO, "scripts/spark/setup-trainers.sh"), "--all"], {
      encoding: "utf8", timeout: 20_000,
      env: { PATH: `${box.bin}:${BASE_PATH}`, HOME: box.root, TMPDIR, ZB_TRAINERS_DIR: trainers, COMFY_MODELS_DIR: models },
    });
    assert.equal(result.status, 3, result.stdout + result.stderr);
    assert.match(result.stderr, /nothing installed/);
    for (const group of ["ltx25-dev", "ltx25-dev-bf16", "ltx25-bf16"]) {
      assert.match(result.stderr, new RegExp(`^  bash scripts/spark/fetch-models\\.sh ${group}$`, "m"));
    }
    assert.match(result.stderr, /^  bash scripts\/spark\/setup-studio\.sh --models$/m, "files of the default set point at --models");
    assert.equal(existsSync(trainers), false, "no trainer directory is created");
    assert.equal(box.calls(), "", "no clone, no download");
  } finally {
    box.cleanup();
  }
});

test("with every linked model file present, setup-trainers goes on to install", () => {
  const box = sandbox();
  try {
    const models = path.join(box.root, "models"), trainers = path.join(box.root, "trainers");
    for (const file of TRAINER_FILES) {
      mkdirSync(path.dirname(path.join(models, file)), { recursive: true });
      writeFileSync(path.join(models, file), "");
    }
    const result = spawnSync("bash", [path.join(REPO, "scripts/spark/setup-trainers.sh"), "--all"], {
      encoding: "utf8", timeout: 20_000,
      env: { PATH: `${box.bin}:${BASE_PATH}`, HOME: box.root, TMPDIR, ZB_TRAINERS_DIR: trainers, COMFY_MODELS_DIR: models },
    });
    assert.notEqual(result.status, 3, result.stdout + result.stderr);
    assert.match(box.calls(), /^git clone /m, "past the model check, the install begins (the stub clone then fails)");
  } finally {
    box.cleanup();
  }
});

test("setup-studio --trainers without the optional groups is reported as skipped, not as a failed installation", () => {
  const box = sandbox();
  try {
    const comfy = path.join(box.root, "comfy");
    mkdirSync(path.join(comfy, "models"), { recursive: true });
    const result = spawnSync("bash", [path.join(REPO, "scripts/spark/setup-studio.sh"), "--trainers"], {
      encoding: "utf8", timeout: 20_000,
      env: { PATH: `${box.bin}:${BASE_PATH}`, HOME: box.root, TMPDIR, COCKPIT_HARDWARE_PROFILE: "dgx-spark", COMFY_DIR: comfy,
        ZB_STUDIO_DIR: path.join(box.root, "studio"), ZB_UNIT_DIR: path.join(box.root, "units"),
        ZB_TRAINERS_DIR: path.join(box.root, "trainers") },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /SKIPPED STAGE: trainers/);
    assert.match(result.stdout, /Selected stages completed, except:\n  SKIPPED trainers/);
    assert.equal(existsSync(path.join(box.root, "trainers")), false);
  } finally {
    box.cleanup();
  }
});

test("deploy-dgx.sh with ZB_DGX_SSH=local runs the commit's own deploy-main.sh on this machine, without SSH", () => {
  const box = sandbox({ stubGit: false });
  try {
    const repo = path.join(box.root, "repo");
    mkdirSync(path.join(repo, "scripts/spark"), { recursive: true });
    cpSync(path.join(REPO, "scripts/deploy-dgx.sh"), path.join(repo, "scripts/deploy-dgx.sh"));
    /* The stand-in deploy-main.sh lists the archive it was given and echoes its arguments. */
    writeFileSync(path.join(repo, "scripts/spark/deploy-main.sh"),
      'tar_file=""; prev=""; for a in "$@"; do [ "$prev" = --tar ] && tar_file="$a"; prev="$a"; done\n'
      + 'echo "ARCHIVE $(tar -tf "$tar_file" | sort | tr "\\n" " ")"\necho "DEPLOY-MAIN $*"\n');
    const git = (...args) => spawnSync("/usr/bin/git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { encoding: "utf8" });
    assert.equal(git("init", "-q").status, 0);
    git("add", "-A");
    assert.equal(git("commit", "-q", "-m", "release").status, 0);
    const commit = git("rev-parse", "HEAD").stdout.trim(), tree = git("rev-parse", "HEAD^{tree}").stdout.trim();
    const result = spawnSync("bash", [path.join(repo, "scripts/deploy-dgx.sh"), "HEAD", "--note", "upgrade"], {
      encoding: "utf8", timeout: 20_000,
      /* git is the real one here (the archive is made from it); ssh and scp are the recording stubs. */
      env: { PATH: `${box.bin}:${BASE_PATH}`, HOME: box.root, TMPDIR, ZB_DGX_SSH: "local", GIT_CONFIG_NOSYSTEM: "1" },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, new RegExp(`^DEPLOY-MAIN --tar \\S+ --commit ${commit} --tree ${tree} --note upgrade$`, "m"));
    assert.match(result.stdout, /^ARCHIVE .*scripts\/deploy-dgx\.sh .*scripts\/spark\/deploy-main\.sh /m, "the commit's archive");
    assert.doesNotMatch(box.calls(), /^(ssh|scp) /m, "no SSH to the machine it already runs on");
  } finally {
    box.cleanup();
  }
});

test("a missing ComfyUI on the DGX Spark points at the Spark installer, never the 5090's ./ComfyUI/setup.sh", async () => {
  const { SERVICES, serviceSetupHint } = await import("@/lib/system/services");
  const comfy = SERVICES.find((service) => service.id === "comfyui");
  assert.match(serviceSetupHint(comfy, "dgx-spark"), /^bash scripts\/spark\/setup-studio\.sh --comfy/);
  assert.doesNotMatch(serviceSetupHint(comfy, "dgx-spark"), /ComfyUI\/setup\.sh/);
  assert.equal(serviceSetupHint(comfy, "rtx5090"), "./ComfyUI/setup.sh", "the 5090's hint is unchanged");
  const planner = SERVICES.find((service) => service.id === "planner");
  assert.match(serviceSetupHint(planner, "dgx-spark"), /bash brain\/setup-planner\.sh/, "a missing planner is installed, not started");
});

function doctor(profile) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-doctor-hints-"));
  try {
    mkdirSync(path.join(root, "comfy/models"), { recursive: true });
    return spawnSync(process.execPath, [path.join(REPO, "scripts/doctor.mjs"), "--fast"], {
      encoding: "utf8", timeout: 60_000, cwd: root,
      env: { PATH: BASE_PATH, HOME: root, TMPDIR, COCKPIT_HARDWARE_PROFILE: profile, COMFY_DIR: path.join(root, "comfy"),
        COMFY_URL: "http://127.0.0.1:9", COCKPIT_PYTHON: path.join(root, "no-python") },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("Doctor on the DGX Spark names the Spark's model installer for a missing model; the 5090's text is unchanged", () => {
  const spark = doctor("dgx-spark");
  assert.match(spark.stderr, /✗ missing model: /);
  assert.match(spark.stderr, /fix: download into one of: .* \(bash scripts\/spark\/setup-studio\.sh --models/);
  assert.doesNotMatch(spark.stderr, /COMFYUI_SETUP\.md/);
  const rtx = doctor("rtx5090");
  assert.match(rtx.stderr, /✗ missing model: /);
  assert.match(rtx.stderr, /\(see COMFYUI_SETUP\.md\)/);
});

/*
 * THE FOUR HINT CORRECTIONS (proposal decision 4, 2026-12-12). Each printed command must work for a user who has only
 * the DGX: no private unit, no tool of the split development setup, no wrong model root, no silent damaged download.
 */

test("Doctor without COMFY_DIR checks the Spark's installed model root on the DGX Spark, and ~/ComfyUI on the 5090", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-doctor-root-"));
  try {
    const spark = path.join(root, "work/zb-studio/ComfyUI/models"), rtx = path.join(root, "ComfyUI/models");
    mkdirSync(spark, { recursive: true });
    mkdirSync(rtx, { recursive: true });
    const run = (profile) => spawnSync(process.execPath, [path.join(REPO, "scripts/doctor.mjs"), "--fast"], {
      encoding: "utf8", timeout: 60_000, cwd: root,
      /* NODE_ENV=test: the repository's own .env.local is not read, so only the default decides. */
      env: { PATH: BASE_PATH, HOME: root, TMPDIR, NODE_ENV: "test", COCKPIT_HARDWARE_PROFILE: profile,
        COMFY_URL: "http://127.0.0.1:9", COCKPIT_PYTHON: path.join(root, "no-python") },
    });
    const header = (result) => result.stdout.match(/^▸ Model files \((.*)\)$/m)?.[1];
    assert.equal(header(run("dgx-spark")), spark, "the Spark's staged installer puts ComfyUI under ~/work/zb-studio");
    assert.equal(header(run("rtx5090")), rtx, "the 5090's default is unchanged");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("up-studio's closing lines say how to open the Studio on the DGX and through a tunnel, not npm run studio:dgx", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-up-studio-hint-"));
  try {
    const tree = path.join(root, "tree");
    for (const file of ["scripts/spark/up-studio.sh", "scripts/studio-host.sh", "scripts/security-notice.sh"]) {
      mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
      cpSync(path.join(REPO, file), path.join(tree, file));
    }
    executable(path.join(tree, "scripts/spark/studio-ensure.sh"), `printf 'ENSURE %s\\n' "$*"`);
    const result = spawnSync("bash", [path.join(tree, "scripts/spark/up-studio.sh")], {
      encoding: "utf8", timeout: 20_000, cwd: tree, env: { PATH: BASE_PATH, HOME: root, TMPDIR, COCKPIT_HARDWARE_PROFILE: "dgx-spark" },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^ {2}on this DGX: http:\/\/127\.0\.0\.1:3000$/m);
    assert.match(result.stdout, /^ {2}from another computer: ssh -N -L 3001:127\.0\.0\.1:3000 <user>@<this DGX>, then open http:\/\/127\.0\.0\.1:3001$/m);
    assert.doesNotMatch(result.stdout, /studio:dgx/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("tune-host-memory's root hint is the two sysctl lines, with no sudoers rule naming a private unit, and never prompts", () => {
  assert.notEqual(process.getuid(), 0, "run as an ordinary user: as root the script would set the kernel parameter");
  const box = sandbox();
  try {
    executable(path.join(box.bin, "nvidia-smi"), 'echo "NVIDIA GB10"');
    executable(path.join(box.bin, "swapon"), "exit 0");
    executable(path.join(box.bin, "sudo"), `printf 'sudo %s\\n' "$*" >> "${box.log}"\nexit 1`);
    /* Ask for a value other than the current one, so the script reaches its hint. */
    const want = readFileSync("/proc/sys/vm/swappiness", "utf8").trim() === "1" ? "2" : "1";
    const result = spawnSync("bash", [path.join(REPO, "scripts/spark/tune-host-memory.sh")], {
      encoding: "utf8", timeout: 20_000, input: "",
      env: { PATH: `${box.bin}:${BASE_PATH}`, HOME: box.root, TMPDIR, ZB_SPARK_SWAPPINESS: want },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, new RegExp(`^ {2}sudo sysctl -w vm\\.swappiness=${want}$`, "m"));
    assert.match(result.stderr, new RegExp(`^ {2}echo 'vm\\.swappiness=${want}' \\| sudo tee /etc/sysctl\\.d/99-zb-spark-studio\\.conf$`, "m"));
    assert.doesNotMatch(result.stderr, /sudoers|NOPASSWD|qwen38|sglang/i);
    assert.equal(box.calls(), `sudo -n sysctl -w vm.swappiness=${want}\n`, "only the non-interactive sudo is tried");
  } finally {
    box.cleanup();
  }
});
