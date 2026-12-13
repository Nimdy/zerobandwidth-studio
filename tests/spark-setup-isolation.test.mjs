import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

test("the 5090 installer refuses Spark and points at setup-studio.sh", () => {
  const setup = readFileSync("ComfyUI/setup.sh", "utf8");
  assert.match(setup, /scripts\/studio-host\.sh/);
  assert.match(setup, /scripts\/spark\/setup-studio\.sh/);
  assert.match(setup, /"\$HOST_PREFLIGHT" "\$MODEL_PROFILE"/);
  const preflight = setup.indexOf('"$HOST_PREFLIGHT" "$MODEL_PROFILE"');
  const npmCi = setup.indexOf('( cd "$REPO_DIR" && npm ci');
  assert.ok(preflight > 0 && npmCi > preflight);
});

test("cockpit-up on Spark execs up-studio and does not keep npm run dev as the Spark path", () => {
  const up = readFileSync("cockpit-up.sh", "utf8");
  assert.match(up, /exec \.\/scripts\/spark\/up-studio\.sh/);
  assert.match(up, /exec npm run dev/);
  assert.ok(up.indexOf("exec ./scripts/spark/up-studio.sh") < up.indexOf("exec npm run dev"));
});

test("Spark setup-studio refuses the 5090 before install stages, writes or external actions", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-spark-refusal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const log = path.join(root, "actions");
  mkdirSync(bin);
  mkdirSync(home);
  for (const tool of ["node", "npm", "python3", "systemctl", "curl", "git", "nvidia-smi", "install"]) {
    const file = path.join(bin, tool);
    writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$0 $*" >> '${log}'\nexit 97\n`);
    chmodSync(file, 0o755);
  }
  const before = readdirSync(root, { recursive: true }).sort();
  const result = spawnSync("bash", ["scripts/spark/setup-studio.sh", "--plan", "--all"], {
    encoding: "utf8",
    timeout: 10_000,
    env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`,
      COCKPIT_HARDWARE_PROFILE: "rtx5090", COMFY_DIR: path.join(root, "comfy"),
      ZB_COMFY_ROOT: path.join(root, "comfy"), ZB_STUDIO_DIR: path.join(root, "services"),
      ZB_UNIT_DIR: path.join(root, "units") },
  });
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Spark setup-studio\.sh refused: this host is rtx5090/);
  assert.doesNotMatch(result.stdout, /INSTALL STAGE/);
  assert.equal(existsSync(log), false, "refusal precedes dependency/service commands");
  assert.deepEqual(readdirSync(root, { recursive: true }).sort(), before);
});

test("studio-host env pin wins over GPU name", () => {
  const out = execFileSync(
    "bash",
    ["-c", 'COCKPIT_HARDWARE_PROFILE=rtx5090; . ./scripts/studio-host.sh; studio_host_id'],
    { encoding: "utf8" },
  ).trim();
  assert.equal(out, "rtx5090");
  const spark = execFileSync(
    "bash",
    ["-c", 'COCKPIT_HARDWARE_PROFILE=dgx-spark; . ./scripts/studio-host.sh; studio_host_id'],
    { encoding: "utf8" },
  ).trim();
  assert.equal(spark, "dgx-spark");
});

test("Brain plans select the actual pinned runtime for x86_64 and aarch64 without downloads or writes", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-brain-architecture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const destination = path.join(root, "not-created");
  const code = `import contextlib,importlib.util,io,json,os,sys
from unittest import mock
spec=importlib.util.spec_from_file_location('brain_installation',sys.argv[1])
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
plans=[]
for architecture in ('x86_64','aarch64'):
    output=io.StringIO()
    with mock.patch.object(module.platform,'machine',return_value=architecture), mock.patch.dict(os.environ,{'BRAIN_DIR':sys.argv[2]},clear=True), mock.patch.object(module,'urlopen',side_effect=AssertionError('plan must be offline')), contextlib.redirect_stdout(output):
        module.main(['chat','--plan'])
    plans.append(json.loads(output.getvalue()))
print(json.dumps(plans))
`;
  const result = spawnSync("python3", ["-B", "-c", code, path.resolve("brain/install-artifacts.py"), destination], {
    encoding: "utf8", timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const plans = JSON.parse(result.stdout);
  const manifest = JSON.parse(readFileSync("brain/artifacts.json", "utf8"));
  assert.deepEqual(plans.map((plan) => plan.architecture), ["x86_64", "aarch64"]);
  for (const plan of plans) {
    assert.deepEqual(plan.runtime, manifest.runtimes[plan.architecture]);
    assert.equal(plan.startsServices, false);
  }
  assert.equal(existsSync(destination), false);
});

test("the Brain setup wrappers plan and verify through the pinned installer without downloads or writes", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-brain-wrappers-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  const brain = path.join(root, "brain");
  const log = path.join(root, "actions");
  mkdirSync(bin);
  for (const tool of ["curl", "wget", "tar"]) {
    writeFileSync(path.join(bin, tool), `#!/bin/sh\nprintf '%s\\n' "$0 $*" >> '${log}'\nexit 97\n`, { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, BRAIN_DIR: brain };
  for (const [script, role] of [["brain/setup.sh", "chat"], ["brain/setup-vlm.sh", "vlm"]]) {
    const plan = spawnSync("bash", [script, "--plan"], { encoding: "utf8", timeout: 10_000, env });
    assert.equal(plan.status, 0, plan.stdout + plan.stderr);
    const parsed = JSON.parse(plan.stdout);
    assert.equal(parsed.role, role);
    assert.equal(parsed.startsServices, false);
    const verify = spawnSync("bash", [script, "--verify"], { encoding: "utf8", timeout: 10_000, env });
    assert.notEqual(verify.status, 0, `${script} --verify must refuse missing artifacts`);
    assert.match(verify.stderr, /Brain artifact setup failed: Missing regular artifact file/);
  }
  assert.equal(existsSync(brain), false, "plan and verify create nothing");
  assert.equal(existsSync(log), false, "plan and verify never download");
});

test("Spark staged-install contracts preserve data, configuration and isolated service paths", () => {
  const result = spawnSync("python3", ["tests/python/spark_clean_install_cases.py"], {
    encoding: "utf8", timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran 23 tests/);
  assert.match(result.stderr, /\nOK\s*$/);
});
