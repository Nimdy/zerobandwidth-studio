import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

const execFileAsync = promisify(execFile);
const SCRIPT = path.resolve("ComfyUI/check-host-profile.sh");
const temporaryRoots = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function executable(file, source) {
  await writeFile(file, source, "utf8");
  await chmod(file, 0o755);
}

async function harness({
  kernel = "6.6.87.2-microsoft-standard-WSL2",
  freeKib = 200 * 1024 * 1024,
  managedKib = 0,
  excludedKib = 0,
  dfDriftKib = 0,
  pythonWorks = true,
  trustStore = true,
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "zb-host-preflight-test-"));
  temporaryRoots.push(root);
  const fixture = path.join(root, "fixture");
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  await Promise.all([
    mkdir(path.join(fixture, "etc", "ssl", "certs"), { recursive: true }),
    mkdir(path.join(fixture, "proc", "sys", "kernel"), { recursive: true }),
    mkdir(path.join(fixture, "proc"), { recursive: true }),
    mkdir(bin, { recursive: true }),
    mkdir(home, { recursive: true }),
  ]);
  await Promise.all([
    writeFile(path.join(fixture, "etc", "os-release"), 'ID=ubuntu\nVERSION_ID="24.04"\n'),
    writeFile(path.join(fixture, "proc", "sys", "kernel", "osrelease"), `${kernel}\n`),
    writeFile(
      path.join(fixture, "proc", "meminfo"),
      `MemTotal:       ${48 * 1024 * 1024} kB\nSwapTotal:      ${24 * 1024 * 1024} kB\n`,
    ),
    ...(trustStore
      ? [writeFile(path.join(fixture, "etc", "ssl", "certs", "ca-certificates.crt"), "fixture trust\n")]
      : []),
  ]);

  const python = path.join(bin, "qualified-python");
  await executable(
    python,
    pythonWorks
      ? `#!/usr/bin/env bash
if [ "\${1:-}" = "-m" ] && [ "\${2:-}" = "venv" ]; then
  mkdir -p "\${3}/bin"
  cp "${python}" "\${3}/bin/python"
  chmod +x "\${3}/bin/python"
  exit 0
fi
if [ "\${1:-}" = "-m" ] && [ "\${2:-}" = "ensurepip" ]; then exit 0; fi
exit 1
`
      : "#!/usr/bin/env bash\nexit 1\n",
  );
  await executable(
    path.join(bin, "uname"),
    // This fixture models the qualified WSL2/x86 host on every test machine.
    "#!/usr/bin/env bash\ncase \"${1:-}\" in -s) printf 'Linux\\n' ;; -m) printf 'x86_64\\n' ;; *) exit 1 ;; esac\n",
  );
  await executable(
    path.join(bin, "nvidia-smi"),
    "#!/usr/bin/env bash\nprintf '%s\\n' 'NVIDIA GeForce RTX 5090, 591.86, 32607'\n",
  );
  await executable(
    path.join(bin, "df"),
    `#!/usr/bin/env bash
counter_file='${path.join(root, "df-counter")}'
counter=0
if [ -r "$counter_file" ]; then counter="$(cat "$counter_file")"; fi
available=$(( ${freeKib} - counter * ${dfDriftKib} ))
printf '%s' "$((counter + 1))" > "$counter_file"
printf '%s\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on'
printf 'fixturefs 500000000 0 %s 0%% /fixture\n' "$available"
`,
  );
  await executable(
    path.join(bin, "du"),
    `#!/usr/bin/env bash
last=""
for argument in "$@"; do last="$argument"; done
case "$last" in
  */diffusion_models/z_image_turbo_bf16.safetensors) size='${managedKib}' ;;
  */input|*/input/*|*/output|*/output/*|*/temp|*/temp/*) size='${excludedKib}' ;;
  *) size=0 ;;
esac
printf '%s\\t%s\\n' "$size" "$last"
`,
  );

  return {
    root,
    home,
    report: path.join(root, "qualification.json"),
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      PYTHON_BIN: python,
      COMFY_DIR: path.join(home, "ComfyUI"),
      COMFY_MODELS_DIR: path.join(home, "ComfyUI", "models"),
      COCKPIT_AUDIO_VENV: path.join(home, "cockpit-audio-venv"),
      COCKPIT_HOST_PREFLIGHT_TESTING: "1",
      COCKPIT_HOST_PREFLIGHT_FIXTURE_ROOT: fixture,
      COCKPIT_HOST_QUALIFICATION_REPORT: path.join(root, "qualification.json"),
    },
  };
}

async function invoke(profile, env) {
  try {
    const result = await execFileAsync("/bin/bash", [SCRIPT, profile], { env });
    return { status: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return {
      status: error.code,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? "",
    };
  }
}

test("public-alpha and core accept idempotent managed bytes while full retains its larger hard budget", async () => {
  for (const profile of ["public-alpha", "core"]) {
    const fixture = await harness({ freeKib: 60 * 1024 * 1024, managedKib: 100 * 1024 * 1024 });
    const managedModel = path.join(
      fixture.home,
      "ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors",
    );
    await mkdir(path.dirname(managedModel), { recursive: true });
    await writeFile(managedModel, "locked-placeholder");
    const result = await invoke(profile, fixture.env);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(await readFile(fixture.report, "utf8"));
    assert.equal(report.status, "qualified");
    assert.equal(report.profile, profile);
    const expectedScriptHash = createHash("sha256").update(await readFile(SCRIPT)).digest("hex");
    assert.equal(report.preflightSha256, expectedScriptHash);
    assert.equal(report.fixtureMode, true);
    assert.equal(report.overrideEnabled, false);
    assert.equal(report.releaseEvidenceEligible, false);
  }

  const fixture = await harness({ freeKib: 60 * 1024 * 1024, managedKib: 100 * 1024 * 1024 });
  const managedModel = path.join(
    fixture.home,
    "ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors",
  );
  await mkdir(path.dirname(managedModel), { recursive: true });
  await writeFile(managedModel, "locked-placeholder");
  await writeFile(fixture.report, '{"status":"qualified","stale":true}\n');
  const result = await invoke("full", { ...fixture.env, COCKPIT_ALLOW_UNQUALIFIED_HOST: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /full profile requires 220 GiB/);
  assert.match(result.stderr, /cannot bypass hard safety failures/);
  await assert.rejects(readFile(fixture.report, "utf8"), /ENOENT/);
});

test("genuinely free target space retains a hard 20 GiB floor after managed-byte credit", async () => {
  const fixture = await harness({ freeKib: 10 * 1024 * 1024, managedKib: 300 * 1024 * 1024 });
  const managedModel = path.join(
    fixture.home,
    "ComfyUI/models/diffusion_models/z_image_turbo_bf16.safetensors",
  );
  await mkdir(path.dirname(managedModel), { recursive: true });
  await writeFile(managedModel, "locked-placeholder");
  const result = await invoke("public-alpha", {
    ...fixture.env,
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires at least 20 GiB genuinely free/);
  assert.match(result.stderr, /cannot bypass hard safety failures/);
  await assert.rejects(readFile(fixture.report, "utf8"), /ENOENT/);
});

test("ComfyUI input, output, and temp bytes never count as managed disk capacity", async () => {
  const fixture = await harness({ freeKib: 60 * 1024 * 1024, excludedKib: 300 * 1024 * 1024 });
  for (const directory of ["input", "output", "temp"]) {
    const payload = path.join(fixture.home, "ComfyUI", directory, "user-payload.bin");
    await mkdir(path.dirname(payload), { recursive: true });
    await writeFile(payload, "not a managed dependency");
  }
  const result = await invoke("public-alpha", {
    ...fixture.env,
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /public-alpha profile requires 150 GiB/);
  assert.match(result.stderr, /cannot bypass hard safety failures/);
  await assert.rejects(readFile(fixture.report, "utf8"), /ENOENT/);
});

test("normal free-block drift uses the conservative minimum instead of failing exact df equality", async () => {
  const fixture = await harness({ freeKib: 200 * 1024 * 1024, dfDriftKib: 1 });
  const result = await invoke("public-alpha", fixture.env);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(await readFile(fixture.report, "utf8"));
  assert.equal(report.status, "qualified");
});

test("WSL_DISTRO_NAME cannot turn a WSL1 kernel into WSL2 evidence", async () => {
  const fixture = await harness({ kernel: "5.15.90.1-microsoft-standard-WSL" });
  const result = await invoke("public-alpha", {
    ...fixture.env,
    WSL_DISTRO_NAME: "Ubuntu-24.04",
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /qualified topology is WSL2 \(kernel evidence required\)/);
  const report = JSON.parse(await readFile(fixture.report, "utf8"));
  assert.equal(report.status, "unsupported-override");
  assert.equal(report.profile, "public-alpha");
  assert.equal(report.overrideEnabled, true);
  assert.equal(report.releaseEvidenceEligible, false);
});

test("enabling the override disqualifies an otherwise matching profile report", async () => {
  const fixture = await harness();
  const result = await invoke("public-alpha", {
    ...fixture.env,
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(await readFile(fixture.report, "utf8"));
  assert.equal(report.status, "qualified");
  assert.equal(report.compatibilityIssueCount, 0);
  assert.equal(report.overrideEnabled, true);
  assert.equal(report.releaseEvidenceEligible, false);
});

test("the unsupported override never bypasses a broken selected Python venv probe", async () => {
  const fixture = await harness({ pythonWorks: false });
  const result = await invoke("public-alpha", {
    ...fixture.env,
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /selected Python cannot create a venv/);
  assert.match(result.stderr, /cannot bypass hard safety failures/);
  await assert.rejects(readFile(fixture.report, "utf8"), /ENOENT/);
});

test("the unsupported override never bypasses a missing trust store", async () => {
  const fixture = await harness({ trustStore: false });
  const result = await invoke("public-alpha", {
    ...fixture.env,
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ca-certificates trust store is missing/);
  assert.match(result.stderr, /cannot bypass hard safety failures/);
  await assert.rejects(readFile(fixture.report, "utf8"), /ENOENT/);
});

test("custom install roots require the override and can only emit unsupported evidence", async () => {
  const fixture = await harness();
  const custom = path.join(fixture.root, "custom-comfy");
  const withoutOverride = await invoke("public-alpha", {
    ...fixture.env,
    COMFY_DIR: custom,
    COMFY_MODELS_DIR: path.join(custom, "models"),
  });
  assert.equal(withoutOverride.status, 1);
  assert.match(withoutOverride.stderr, /custom COMFY_DIR is outside the qualified root/);

  const withOverride = await invoke("public-alpha", {
    ...fixture.env,
    COMFY_DIR: custom,
    COMFY_MODELS_DIR: path.join(custom, "models"),
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
  });
  assert.equal(withOverride.status, 0, withOverride.stderr);
  const report = JSON.parse(await readFile(fixture.report, "utf8"));
  assert.equal(report.status, "unsupported-override");
  assert.equal(report.releaseEvidenceEligible, false);
});

test("missing commands are aggregated and remain fatal under the override", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "zb-host-preflight-missing-"));
  temporaryRoots.push(root);
  const bin = path.join(root, "bin");
  await mkdir(bin);
  await executable(path.join(bin, "bash"), "#!/bin/bash\nexec /bin/bash \"$@\"\n");
  const staleReport = path.join(root, "qualification.json");
  await writeFile(staleReport, '{"status":"qualified","releaseEvidenceEligible":true}\n');
  const result = await invoke("public-alpha", {
    HOME: root,
    PATH: bin,
    COCKPIT_ALLOW_UNQUALIFIED_HOST: "1",
    COCKPIT_HOST_QUALIFICATION_REPORT: staleReport,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing required command: git/);
  assert.match(result.stderr, /missing required command: curl/);
  assert.match(result.stderr, /missing required command: selected Python \(python3\)/);
  assert.match(result.stderr, /cannot bypass hard safety failures/);
  assert.equal(await readFile(staleReport, "utf8"), "", "stale qualified JSON must be truncated before bailout");
});
