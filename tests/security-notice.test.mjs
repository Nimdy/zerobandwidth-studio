/**
 * THE SECURITY WARNING IS PART OF INSTALLING AND LAUNCHING (owner, 2026-11-23:
 * "Include a clear security warning in the documentation and installation
 * process.").
 *
 * scripts/security-notice.sh holds the notice once. The two launchers are RUN
 * here from a disposable copy with everything they would start stubbed: the
 * WSL launcher prints it before it hands over to npm run dev, and the Spark
 * launcher after the studio is up. setup-studio.sh's plan and stages are run in
 * tests/python/spark_clean_install_cases.py. ComfyUI/setup.sh installs a GPU
 * stack and cannot run here, so its source is read: it prints the notice
 * after "Setup complete", from the same file.
 *
 * Break-tested 2026-11-23: dropping the call from cockpit-up.sh or from
 * up-studio.sh fails the test that runs it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const FIRST_LINE = "SECURITY: ZeroBandwidth Studio is for one operator on their own machine.";

function disposableTree(t, files) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-security-notice-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tree = path.join(root, "tree");
  for (const file of files) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    copyFileSync(path.join(REPO, file), path.join(tree, file));
    chmodSync(path.join(tree, file), 0o755);
  }
  return { root, tree };
}

function stub(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

test("the notice says what the owner requires, in four lines, and points at SECURITY.md", () => {
  const run = spawnSync("bash", [path.join(REPO, "scripts", "security-notice.sh")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.trim().split("\n");
  assert.equal(lines.length, 4, run.stdout);
  assert.ok(lines[0].startsWith(FIRST_LINE), lines[0]);
  for (const fact of ["no login", "SSH tunnel", "Never expose it to the Internet", "Every account on this host", "ZB_DEV_HOSTNAME", "your responsibility", "SECURITY.md"]) {
    assert.ok(run.stdout.includes(fact), `the notice says "${fact}"`);
  }
});

test("the WSL launcher prints the notice before it hands over to npm run dev", (t) => {
  const { root, tree } = disposableTree(t, ["cockpit-up.sh", "scripts/studio-host.sh", "scripts/security-notice.sh"]);
  const bin = path.join(root, "bin");
  stub(path.join(bin, "node"), "exit 0");
  stub(path.join(bin, "npm"), `printf 'NPM %s\\n' "$*"`);
  const run = spawnSync("bash", [path.join(tree, "cockpit-up.sh")], {
    cwd: tree,
    encoding: "utf8",
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root, COCKPIT_HARDWARE_PROFILE: "rtx5090", START_BRAIN: "0" },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const notice = run.stdout.indexOf(FIRST_LINE);
  const handover = run.stdout.indexOf("NPM run dev");
  assert.ok(notice >= 0, `cockpit-up.sh must print the security notice:\n${run.stdout}`);
  assert.ok(handover > notice, "and before npm run dev takes over the terminal");
});

test("the Spark launcher prints the notice once the studio is up", (t) => {
  const { root, tree } = disposableTree(t, ["scripts/spark/up-studio.sh", "scripts/studio-host.sh", "scripts/security-notice.sh"]);
  stub(path.join(tree, "scripts/spark/studio-ensure.sh"), `printf 'ENSURE %s\\n' "$*"`);
  const run = spawnSync("bash", [path.join(tree, "scripts/spark/up-studio.sh")], {
    cwd: tree,
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", HOME: root, COCKPIT_HARDWARE_PROFILE: "dgx-spark" },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const up = run.stdout.indexOf("ENSURE up");
  const notice = run.stdout.indexOf(FIRST_LINE);
  assert.ok(up >= 0, run.stdout);
  assert.ok(notice > up, `up-studio.sh must print the security notice after the studio is up:\n${run.stdout}`);
});

test("the WSL installer prints the same notice after Setup complete", () => {
  const setup = readFileSync(path.join(REPO, "ComfyUI", "setup.sh"), "utf8");
  const done = setup.indexOf('say "Setup complete"');
  assert.ok(done > 0);
  const after = setup.slice(done);
  assert.match(after, /^\. "\$REPO_DIR\/scripts\/security-notice\.sh"$/m, "it sources the one notice");
  assert.ok(after.indexOf("zb_security_notice") < after.indexOf('exec "$REPO_DIR/cockpit-up.sh"'), "and prints it before anything else starts");
});
