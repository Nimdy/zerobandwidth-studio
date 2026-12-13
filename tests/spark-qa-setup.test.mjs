import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * THE SPARK AUDIO/QA INSTALL STAGE (2026-11-07), driven with a stand-in Python so
 * nothing is downloaded: which pip commands run in which order, what an existing
 * environment is allowed to become, and which pip check report is accepted. The
 * real install on the Spark is in the PR evidence.
 */
const exec = promisify(execFile);
const script = path.resolve("scripts/spark/setup-qa.sh");

const pythonStub = `#!/usr/bin/env bash
set -eu
[ "\${1:-}" != -I ] || shift
[ "\${1:-}" != -B ] || shift
if [ "\${1:-}" = -c ]; then printf '%s\\n' "\${ZB_TEST_PYTHON_VERSION:-3.12.3}"; exit 0; fi
if [ "\${1:-}" = -m ] && [ "\${2:-}" = venv ]; then mkdir -p "$3/bin"; cp "$0" "$3/bin/python"; chmod +x "$3/bin/python"; exit 0; fi
if [ "\${1:-}" = -m ] && [ "\${2:-}" = pip ] && [ "\${3:-}" = check ]; then
  [ -z "\${ZB_TEST_PIP_CHECK_OUTPUT:-}" ] || printf '%s\\n' "$ZB_TEST_PIP_CHECK_OUTPUT"; exit "\${ZB_TEST_PIP_CHECK_EXIT:-0}"
fi
if [ "\${1:-}" = -m ] && [ "\${2:-}" = pip ]; then
  printf '%s\\n' "$*" >> "$ZB_TEST_PIP_LOG"; : > "$(dirname "$0")/../installed"; exit 0
fi
if [ "\${1:-}" = - ] && [ $# -gt 1 ]; then
  cat >/dev/null
  if [ -f "$(dirname "$0")/../installed" ] || [ "\${ZB_TEST_CONFORMING:-0}" = 1 ]; then echo "OK environment equals the locks: 81 distributions, one cv2 provider"; exit 0; fi
  echo "not in lock: opencv-python==5.0.0.93"; exit 1
fi
if [ "\${1:-}" = - ]; then cat >/dev/null; echo "OK smoke {}"; exit "\${ZB_TEST_SMOKE_EXIT:-0}"; fi
exit 72
`;

async function fixture(t, { venv = "missing", overrides = {} } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "zb-spark-qa-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  await mkdir(bin);
  await writeFile(path.join(bin, "python3.12"), pythonStub, { mode: 0o755 });
  await writeFile(path.join(bin, "uname"), `#!/usr/bin/env bash\necho "\${ZB_TEST_ARCH:-aarch64}"\n`, { mode: 0o755 });
  const home = path.join(root, "home");
  const target = path.join(home, "cockpit-audio-venv");
  await mkdir(home);
  if (venv !== "missing") {
    await mkdir(path.join(target, "bin"), { recursive: true });
    await writeFile(path.join(target, "bin/python"), pythonStub, { mode: 0o755 });
    await writeFile(path.join(target, "marker"), "the previous environment\n");
  }
  const log = path.join(root, "pip.log");
  await writeFile(log, "");
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: home, ZB_PYTHON: path.join(bin, "python3.12"), ZB_TEST_PIP_LOG: log,
    ...(venv === "conforming" ? { ZB_TEST_CONFORMING: "1" } : {}), ...overrides,
  };
  const run = async (args = []) => {
    try {
      const { stdout, stderr } = await exec("bash", [script, ...args], { env, encoding: "utf8" });
      return { code: 0, stdout, stderr };
    } catch (error) {
      return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
    }
  };
  return { home, target, run, pipLog: () => readFile(log, "utf8") };
}

test("plan reports a missing environment and changes nothing", async (t) => {
  const f = await fixture(t);
  const plan = await f.run(["--plan"]);
  assert.equal(plan.code, 0, plan.stderr);
  assert.match(plan.stdout, /AUDIO\/QA: 80 exact, SHA-256-locked distributions from ComfyUI\/python-locks\/audio-qa-py312-linux-aarch64-cpu\.lock\.txt/);
  assert.match(plan.stdout, /MISSING: .*cockpit-audio-venv/);
  assert.deepEqual(await readdir(f.home), []);
  assert.equal(await f.pipLog(), "");
});

test("a fresh install runs the hashed tools, then the hashed lock with only demucs built, and no InsightFace", async (t) => {
  const f = await fixture(t);
  const result = await f.run();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /QA_OK/);
  const calls = (await f.pipLog()).trim().split("\n");
  assert.equal(calls.length, 2, calls.join("\n"));
  assert.match(calls[0], /^-m pip install .*--require-hashes --only-binary=:all: --no-deps -r \S+$/, "pip, setuptools and wheel first, from the lock");
  assert.match(calls[1], /--require-hashes --only-binary=:all: --no-binary=demucs --no-build-isolation -r \S+audio-qa-py312-linux-aarch64-cpu\.lock\.txt$/);
  assert.doesNotMatch(calls.join("\n"), /insightface/i, "the face model's package was removed on 2026-12-06");
});

test("a conforming environment is preserved without installing anything", async (t) => {
  const f = await fixture(t, { venv: "conforming" });
  const result = await f.run();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /preserved without pip install/);
  assert.equal(await f.pipLog(), "");
  assert.equal(await readFile(path.join(f.target, "marker"), "utf8"), "the previous environment\n");
});

test("a non-conforming environment is refused untouched, and --replace moves it aside before installing", async (t) => {
  const f = await fixture(t, { venv: "mixed" });
  const refused = await f.run();
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /is not this lock .*opencv-python==5\.0\.0\.93.*was preserved\. Run with --replace/);
  assert.equal(await f.pipLog(), "");
  assert.equal(await readFile(path.join(f.target, "marker"), "utf8"), "the previous environment\n");

  const replaced = await f.run(["--replace"]);
  assert.equal(replaced.code, 0, replaced.stderr);
  const aside = (await readdir(f.home)).find((name) => name.startsWith("cockpit-audio-venv.replaced-"));
  assert.ok(aside, "the previous environment is renamed, not deleted");
  assert.equal(await readFile(path.join(f.home, aside, "marker"), "utf8"), "the previous environment\n");
  assert.match(replaced.stdout, /MOVED ASIDE: .*nothing deleted/);
  assert.equal((await f.pipLog()).trim().split("\n").length, 2, "then a full install");
});

test("pip check accepts no report: the InsightFace OpenCV exception went with InsightFace (2026-12-06)", async (t) => {
  const clean = await fixture(t);
  assert.equal((await clean.run()).code, 0, "a clean pip check installs");
  for (const output of [
    "insightface 1.0.1 requires opencv-python, which is not installed.",
    "insightface 1.0.1 requires opencv-python, which is not installed.\nlibrosa 0.11.0 requires numba, which is not installed.",
    "demucs 4.0.1 has requirement torchaudio<2.1",
  ]) {
    const refused = await fixture(t, { overrides: { ZB_TEST_PIP_CHECK_EXIT: "1", ZB_TEST_PIP_CHECK_OUTPUT: output } });
    const result = await refused.run();
    assert.equal(result.code, 1);
    assert.match(result.stderr, /pip check failed/);
    assert.doesNotMatch(result.stdout, /QA_OK/);
  }
});

test("another architecture, another Python, or an unsafe environment path is refused before anything is written", async (t) => {
  for (const overrides of [{ ZB_TEST_ARCH: "x86_64" }, { COCKPIT_AUDIO_VENV: "relative/venv" }]) {
    const f = await fixture(t, { overrides });
    const result = await f.run();
    assert.equal(result.code, 1, JSON.stringify(overrides));
    assert.deepEqual(await readdir(f.home), []);
    assert.equal(await f.pipLog(), "");
  }
  const home = await fixture(t);
  const atHome = await home.run([], {});
  assert.equal(atHome.code, 0, "the default path is a dedicated directory");
  const unsafe = await fixture(t, { overrides: { COCKPIT_AUDIO_VENV: "/" } });
  assert.equal((await unsafe.run()).code, 1);
  const wrongPython = await fixture(t, { overrides: { ZB_TEST_PYTHON_VERSION: "3.11.9" } });
  const refused = await wrongPython.run();
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /not CPython 3\.12\.3/);
  assert.equal(await wrongPython.pipLog(), "");
});
