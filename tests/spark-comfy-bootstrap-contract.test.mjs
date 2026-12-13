import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const exec = promisify(execFile);
const script = path.resolve("scripts/spark/bootstrap-comfy.sh");
const sources = [
  ["", "https://github.com/comfyanonymous/ComfyUI.git", "989d93d0d968e704c589ce0146bb18c77f6b50cc"],
  ["custom_nodes/ComfyUI-LTXVideo", "https://github.com/Lightricks/ComfyUI-LTXVideo.git", "220e1d45aa0469f518e982102fca4dca92a61862"],
  ["custom_nodes/ComfyUI-KJNodes", "https://github.com/kijai/ComfyUI-KJNodes.git", "ab72eda7ffad6280422d71ab7d54d3fb87c0ba18"],
  ["custom_nodes/ComfyUI-LTX2.5-MSR", "https://github.com/liconstudio/ComfyUI-LTX2.5-MSR.git", "03061c18f8a79d26f3c63931dd8e28f5e5d872a6"],
];

const pythonStub = `#!/usr/bin/env bash
set -eu
[ "\${1:-}" != -I ] || shift
[ "\${1:-}" != -B ] || shift
if [ "\${1:-}" = -c ]; then printf '%s\\n' "\${ZB_TEST_PYTHON_VERSION:-3.12.3}"; exit 0; fi
if [ "\${1:-}" = - ] && [ "\${2:-}" = verify-cusparselt ]; then
  cat >/dev/null; printf '%s\\n' "\${ZB_TEST_CUSPARSELT_PROOF:-proven: fixture}"; exit "\${ZB_TEST_CUSPARSELT_EXIT:-0}"
fi
if [ "\${1:-}" = - ]; then cat >/dev/null; exit "\${ZB_TEST_METADATA_EXIT:-0}"; fi
if [ "\${1:-}" = -m ] && [ "\${2:-}" = venv ]; then
  mkdir -p "$3/bin"; cp "$0" "$3/bin/python"; chmod +x "$3/bin/python"; exit 0
fi
if [ "\${1:-}" = -m ] && [ "\${2:-}" = pip ]; then
  if [ "\${3:-}" = check ]; then
    [ -z "\${ZB_TEST_PIP_CHECK_OUTPUT:-}" ] || printf '%s\\n' "$ZB_TEST_PIP_CHECK_OUTPUT"
    exit "\${ZB_TEST_PIP_CHECK_EXIT:-0}"
  fi
  if [ "\${3:-}" = freeze ]; then printf 'test-fixture==1.0\\n'; exit 0; fi
  printf '%s\\n' "$*" >> "$ZB_TEST_PIP_LOG"
  if [ "\${ZB_TEST_FAIL_LOCK:-0}" = 1 ]; then echo 'locked fixture install failure' >&2; exit 71; fi
  # The locked install is what supplies huggingface_hub's hf command.
  [ "\${ZB_TEST_NO_HF:-0}" = 1 ] || { : > "$(dirname "$0")/hf"; chmod +x "$(dirname "$0")/hf"; }
  exit 0
fi
exit 72
`;

const gitStub = `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$ZB_TEST_GIT_LOG"
if [ "\${1:-}" = clone ]; then
  directory="$4"; mkdir -p "$directory/.git"
  printf '%s\\n' "$3" > "$directory/.git/origin"
  : > "$directory/requirements.txt"
  exit 0
fi
[ "\${1:-}" = -C ] || exit 73
directory="$2"; shift 2
case "$*" in
  'rev-parse --show-toplevel') printf '%s\\n' "$directory" ;;
  'rev-parse HEAD') cat "$directory/.git/pin" ;;
  'remote get-url origin') cat "$directory/.git/origin" ;;
  'status --porcelain=v1 --untracked-files=all'*)
    [ ! -f "$directory/.git/dirty" ] || if [[ "$*" = *":(exclude)input"* ]]; then
      grep -vE '^.. (input|output)/' "$directory/.git/dirty" || true
    else cat "$directory/.git/dirty"; fi ;;
  fetch*) printf '%s\\n' "$5" > "$directory/.git/FETCH_HEAD" ;;
  'checkout --detach FETCH_HEAD') cp "$directory/.git/FETCH_HEAD" "$directory/.git/pin" ;;
  *) exit 74 ;;
esac
`;

async function fixture(t, { installed = false, venv = installed, overrides = {} } = {}) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "zb-spark-bootstrap-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "ComfyUI"), bin = path.join(temporary, "bin");
  await mkdir(bin);
  for (const [name, content] of [
    ["uname", '#!/usr/bin/env bash\nprintf "%s\\n" "${ZB_TEST_ARCH:-aarch64}"\n'],
    ["python3.12", pythonStub], ["git", gitStub],
  ]) await writeFile(path.join(bin, name), content, { mode: 0o755 });
  if (installed) for (const [relative, origin, pin] of sources) {
    const directory = path.join(root, relative);
    await mkdir(path.join(directory, ".git"), { recursive: true });
    await writeFile(path.join(directory, ".git/origin"), origin + "\n");
    await writeFile(path.join(directory, ".git/pin"), pin + "\n");
    await writeFile(path.join(directory, "requirements.txt"), "# controlled CPU fixture\n");
  }
  if (venv) {
    await mkdir(path.join(root, "venv/bin"), { recursive: true });
    await writeFile(path.join(root, "venv/bin/python"), pythonStub, { mode: 0o755 });
    await writeFile(path.join(root, "venv/bin/hf"), "", { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, ZB_COMFY_ROOT: root,
    ZB_PYTHON: path.join(bin, "python3.12"), COCKPIT_HARDWARE_PROFILE: "dgx-spark",
    ZB_TEST_GIT_LOG: path.join(temporary, "git.log"), ZB_TEST_PIP_LOG: path.join(temporary, "pip.log"),
    ...overrides };
  const run = async (args = []) => {
    try { return { code: 0, ...await exec("bash", [script, ...args], { env, timeout: 15_000 }) }; }
    catch (error) { return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" }; }
  };
  const read = async name => readFile(path.join(temporary, name), "utf8").catch(() => "");
  return { root, env, run, read };
}

async function fingerprint(directory) {
  const hash = createHash("sha256");
  async function walk(base, relative = "") {
    for (const name of (await readdir(base)).sort()) {
      const file = path.join(base, name), rel = path.join(relative, name);
      const entries = await readdir(file).catch(() => null);
      if (entries) await walk(file, rel);
      else hash.update(rel).update(await readFile(file));
    }
  }
  await walk(directory);
  return hash.digest("hex");
}

function assertReadOnlyCommands(log) {
  assert.doesNotMatch(log, /(^|\n)(?:clone|.*\s(?:fetch|checkout|reset|clean)(?:\s|$))/);
}

test("Spark bootstrap plan reports an empty target without creating it", async t => {
  const f = await fixture(t);
  const result = await f.run(["--plan"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /MISSING source/);
  assert.match(result.stdout, /MISSING venv/);
  assert.match(result.stdout, /PYTHON: 126 exact, SHA-256-locked distributions from ComfyUI\/python-locks\/comfy-core-py312-linux-aarch64-cu130\.lock\.txt/);
  assert.match(result.stdout, /PIP CHECK: strict, except the one report 'nvidia-cusparselt-cu13 0\.8\.0 is not supported on this platform'/);
  await assert.rejects(readdir(f.root), { code: "ENOENT" });
  assert.equal(await f.read("git.log"), "");
  assert.equal(await f.read("pip.log"), "");
});

test("Spark bootstrap check rejects missing installation without making directories", async t => {
  const f = await fixture(t);
  const result = await f.run(["--check"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /installation component\(s\) missing/);
  await assert.rejects(readdir(f.root), { code: "ENOENT" });
});

test("Spark bootstrap refuses a symlinked node parent before writing a shared directory", async t => {
  const f = await fixture(t, { installed: true, venv: false });
  const shared = path.join(path.dirname(f.root), "shared-custom-nodes");
  await mkdir(shared);
  await rm(path.join(f.root, "custom_nodes"), { recursive: true });
  await symlink(shared, path.join(f.root, "custom_nodes"));
  const result = await f.run();
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /ancestor is a symlink/);
  assert.deepEqual(await readdir(shared), []);
  assertReadOnlyCommands(await f.read("git.log"));
  assert.equal(await f.read("pip.log"), "");
});

test("healthy existing Spark source and venv are preserved in every mode", async t => {
  const f = await fixture(t, { installed: true });
  const before = await fingerprint(f.root);
  for (const args of [["--plan"], ["--check"], []]) {
    const result = await f.run(args);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /preserved without pip install/);
  }
  assert.equal(await fingerprint(f.root), before);
  assertReadOnlyCommands(await f.read("git.log"));
  assert.equal(await f.read("pip.log"), "");
});

test("Spark bootstrap refuses dirty, different-origin and different-revision sources before mutation", async t => {
  for (const [filename, value, message] of [
    ["dirty", " M accepted-local-change.py\n", /worktree is dirty/],
    ["origin", "https://example.invalid/unrelated.git\n", /origin differs/],
    ["pin", "f".repeat(40) + "\n", /revision differs/],
  ]) await t.test(filename, async child => {
    const f = await fixture(child, { installed: true });
    await writeFile(path.join(f.root, "custom_nodes/ComfyUI-LTXVideo/.git", filename), value);
    const before = await fingerprint(f.root), result = await f.run();
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, message);
    assert.equal(await fingerprint(f.root), before);
    assertReadOnlyCommands(await f.read("git.log"));
    assert.equal(await f.read("pip.log"), "");
  });
});

test("existing incomplete or incompatible venv is refused rather than repaired in place", async t => {
  for (const overrides of [{ ZB_TEST_METADATA_EXIT: "19" }, { ZB_TEST_PIP_CHECK_EXIT: "20" }]) {
    const f = await fixture(t, { installed: true, overrides });
    const before = await fingerprint(f.root), result = await f.run();
    assert.notEqual(result.code, 0);
    assert.equal(await fingerprint(f.root), before);
    assertReadOnlyCommands(await f.read("git.log"));
    assert.equal(await f.read("pip.log"), "");
  }
  const f = await fixture(t, { installed: true, venv: false });
  await mkdir(path.join(f.root, "venv"));
  const result = await f.run();
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /existing venv is incomplete/);
  assert.equal(await f.read("pip.log"), "");
});

const repoLock = path.resolve("ComfyUI/python-locks/comfy-core-py312-linux-aarch64-cu130.lock.txt");
const hash = "a".repeat(64);

test("a fresh bootstrap installs only the exact aarch64 lock, with hashes and wheels required", async t => {
  const f = await fixture(t);
  const result = await f.run();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /BOOTSTRAP_OK/);
  const installs = (await f.read("pip.log")).trim().split("\n");
  assert.deepEqual(installs, [`-m pip install --require-hashes --only-binary=:all: -r ${repoLock}`],
    "one locked install; no unpinned requirements.txt, index or package argument");
  assert.equal(await readFile(path.join(f.root, "venv/pip-freeze-aarch64.txt"), "utf8"), "test-fixture==1.0\n");
});

test("a failing locked install fails a fresh bootstrap", async t => {
  const f = await fixture(t, { overrides: { ZB_TEST_FAIL_LOCK: "1" } });
  const result = await f.run();
  assert.equal(result.code, 71, result.stderr);
  assert.match(result.stderr, /locked fixture install failure/);
  assert.doesNotMatch(result.stdout, /BOOTSTRAP_OK/);
});

test("an unusable Python lock is refused in every mode before any source, venv or pip work", async t => {
  const cases = [
    ["missing", null, /missing or not a regular file/],
    ["x86_64", ["comfy-core-py312-linux-x86_64-cu130.lock.txt", `torch==2.11.0+cu130 \\\n    --hash=sha256:${hash}\n`], /not an aarch64 lock/],
    ["unhashed", ["l-linux-aarch64-cu130.lock.txt", `torch==2.11.0+cu130 \\\n    --hash=sha256:${hash}\nkornia==0.7.4\n`], /not an exact, fully hashed lock/],
    ["range", ["l-linux-aarch64-cu130.lock.txt", `kornia>=0.7.4 \\\n    --hash=sha256:${hash}\n`], /not an exact, fully hashed lock/],
    ["direct URL", ["l-linux-aarch64-cu130.lock.txt", `kornia @ https://example.invalid/k.whl \\\n    --hash=sha256:${hash}\n`], /not an exact, fully hashed lock/],
    ["malformed hash", ["l-linux-aarch64-cu130.lock.txt", "kornia==0.7.4 \\\n    --hash=sha256:abc\n"], /not an exact, fully hashed lock/],
    ["extra index", ["l-linux-aarch64-cu130.lock.txt", `--extra-index-url https://example.invalid/simple\nkornia==0.7.4 \\\n    --hash=sha256:${hash}\n`], /not an exact, fully hashed lock/],
  ];
  for (const [name, file, message] of cases) await t.test(name, async child => {
    const lockDirectory = await mkdtemp(path.join(os.tmpdir(), "zb-spark-lock-"));
    child.after(() => rm(lockDirectory, { recursive: true, force: true }));
    const lock = path.join(lockDirectory, file ? file[0] : "absent-linux-aarch64-cu130.lock.txt");
    if (file) await writeFile(lock, file[1]);
    for (const args of [["--plan"], ["--check"], []]) {
      const f = await fixture(child, { overrides: { ZB_COMFY_LOCK: lock } });
      const result = await f.run(args);
      assert.notEqual(result.code, 0, `${name} ${args}`);
      assert.match(result.stderr, message);
      await assert.rejects(readdir(f.root), { code: "ENOENT" });
      assert.equal(await f.read("git.log"), "");
      assert.equal(await f.read("pip.log"), "");
    }
  });
  await t.test("symlinked lock", async child => {
    const lockDirectory = await mkdtemp(path.join(os.tmpdir(), "zb-spark-lock-"));
    child.after(() => rm(lockDirectory, { recursive: true, force: true }));
    const link = path.join(lockDirectory, "l-linux-aarch64-cu130.lock.txt");
    await symlink(repoLock, link);
    const f = await fixture(child, { overrides: { ZB_COMFY_LOCK: link } });
    const result = await f.run(["--plan"]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /missing or not a regular file/);
  });
});

test("pip check stays strict: only the known upstream report is accepted, and only with its proof", async t => {
  const known = "nvidia-cusparselt-cu13 0.8.0 is not supported on this platform";
  /* Accepted: exactly the known report, and the proof that it is the platform-tag mislabel holds. */
  const accepted = await fixture(t, { overrides: { ZB_TEST_PIP_CHECK_EXIT: "1", ZB_TEST_PIP_CHECK_OUTPUT: known } });
  const ok = await accepted.run();
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /BOOTSTRAP_OK/);
  assert.match(ok.stdout, /ACCEPTED pip check report: nvidia-cusparselt-cu13 0\.8\.0 is not supported on this platform\n  proven: fixture/);
  const check = await accepted.run(["--check"]);
  assert.equal(check.code, 0, check.stderr);
  assert.match(check.stdout, /BOOTSTRAP_CHECK_OK/);

  /* Refused: the proof fails, another report stands beside the known one, or another report alone. */
  for (const [overrides, proofRan] of [
    [{ ZB_TEST_PIP_CHECK_OUTPUT: known, ZB_TEST_CUSPARSELT_EXIT: "1", ZB_TEST_CUSPARSELT_PROOF: "WHEEL tags are ['py3-none-manylinux_2_28_x86_64']" }, true],
    [{ ZB_TEST_PIP_CHECK_OUTPUT: `${known}\nother 1.0 requires missing, which is not installed.` }, false],
    [{ ZB_TEST_PIP_CHECK_OUTPUT: "other 1.0 has requirement x>=2" }, false],
  ]) {
    const f = await fixture(t, { overrides: { ZB_TEST_PIP_CHECK_EXIT: "1", ...overrides } });
    const fresh = await f.run();
    assert.equal(fresh.code, 1, fresh.stderr);
    assert.doesNotMatch(fresh.stdout, /BOOTSTRAP_OK|ACCEPTED pip check/);
    assert.match(fresh.stderr, /installed but NOT ACCEPTED/);
    if (proofRan) assert.match(fresh.stderr, /WHEEL tags are .*\n.*its proof failed/);
    else assert.doesNotMatch(fresh.stderr, /its proof failed/);
    // The refused venv is kept, and a rerun reports the same refusal without reinstalling.
    const before = await fingerprint(f.root), installs = await f.read("pip.log");
    for (const args of [["--check"], []]) {
      const rerun = await f.run(args);
      assert.equal(rerun.code, 1);
      assert.match(rerun.stderr, /NOT ACCEPTED/);
    }
    assert.equal(await fingerprint(f.root), before);
    assert.equal(await f.read("pip.log"), installs);
  }
});

test("a venv without the hf command is refused", async t => {
  const f = await fixture(t, { overrides: { ZB_TEST_NO_HF: "1" } });
  const result = await f.run();
  assert.equal(result.code, 1);
  assert.match(result.stderr, /hf command \(huggingface_hub\) is missing/);
  assert.doesNotMatch(result.stdout, /BOOTSTRAP_OK/);
});

test("deleted ComfyUI media placeholders are not source drift; a deleted source file still is", async t => {
  const f = await fixture(t, { installed: true });
  await writeFile(path.join(f.root, ".git/dirty"), " D input/example.png\n D output/_output_images_will_be_put_here\n");
  const result = await f.run(["--check"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /BOOTSTRAP_CHECK_OK/);
  await writeFile(path.join(f.root, ".git/dirty"), " D input/example.png\n D comfy/model_management.py\n");
  const drift = await f.run(["--check"]);
  assert.notEqual(drift.code, 0);
  assert.match(drift.stderr, /worktree is dirty/);
  await writeFile(path.join(f.root, ".git/dirty"), "");
  await writeFile(path.join(f.root, "custom_nodes/ComfyUI-LTXVideo/.git/dirty"), " D input/example.png\n");
  const node = await f.run(["--check"]);
  assert.notEqual(node.code, 0, "the media exclusion applies to the ComfyUI root only");
  assert.match(node.stderr, /worktree is dirty at .*ComfyUI-LTXVideo/);
});

test("wrong architecture, Python and pin fail before source or venv creation", async t => {
  for (const overrides of [
    { ZB_TEST_ARCH: "x86_64" }, { ZB_TEST_PYTHON_VERSION: "3.11.9" }, { ZB_COMFY_SHA: "main" },
  ]) {
    const f = await fixture(t, { overrides });
    const result = await f.run(["--plan"]);
    assert.notEqual(result.code, 0);
    await assert.rejects(readdir(f.root), { code: "ENOENT" });
    assert.equal(await f.read("git.log"), "");
    assert.equal(await f.read("pip.log"), "");
  }
});

test("an install root of /, HOME or a relative path is refused before anything is written", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "zb-spark-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const root of ["/", home, "relative/ComfyUI"]) {
    const f = await fixture(t, { overrides: { ZB_COMFY_ROOT: root, HOME: home } });
    for (const args of [["--plan"], []]) {
      const result = await f.run(args);
      assert.notEqual(result.code, 0, root);
      assert.match(result.stderr, /dedicated absolute directory/);
      assert.equal(await f.read("git.log"), "");
      assert.equal(await f.read("pip.log"), "");
    }
  }
  assert.deepEqual(await readdir(home), []);
});
