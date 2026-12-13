/*
 * THE ONE-COMMAND DEPLOY REFUSES BEFORE IT BUILDS OR SWITCHES ANYTHING (2026-12-02). scripts/spark/deploy-main.sh
 * stages a deploy root and hands the switch to scripts/spark/activate-next-slot.py. Before any build: a live tree that
 * serves no slot yet (an install stage initializes it), a shipped source whose Git tree is not the validated one,
 * and a dependency change (package-lock.json differs from the live tree's) are each refused, and the live tree is
 * left as it was.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPT = path.join(process.cwd(), "scripts", "spark", "deploy-main.sh");

function world(t, { slot = true, lock = "{}\n" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-deploy-main-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const live = path.join(root, "live"); const roots = path.join(root, "roots"); const src = path.join(root, "src");
  mkdirSync(path.join(live, ".next", "slot-a"), { recursive: true });
  mkdirSync(path.join(live, "node_modules", "next"), { recursive: true });
  writeFileSync(path.join(live, "node_modules", "next", "package.json"), JSON.stringify({ version: "16.4.3" }));
  writeFileSync(path.join(live, ".next", "slot-a", "BUILD_ID"), "liveBuild01");
  writeFileSync(path.join(live, "package-lock.json"), "{}\n");
  if (slot) writeFileSync(path.join(live, ".zb-next-slot"), "slot-a\nabc1234 BUILD_ID=liveBuild01 2026-12-02T00:00:00Z\n");
  mkdirSync(src);
  writeFileSync(path.join(src, "package-lock.json"), lock);
  writeFileSync(path.join(src, "app.txt"), "v2\n");
  execFileSync("git", ["init", "-q"], { cwd: src });
  execFileSync("git", ["add", "-A"], { cwd: src });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c"], { cwd: src });
  const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: src, encoding: "utf8" }).trim();
  const tar = path.join(root, "source.tar");
  execFileSync("git", ["archive", "--format=tar", "-o", tar, "HEAD"], { cwd: src });
  return { root, live, roots, tar, tree };
}
const COMMIT = "a".repeat(40);
const run = (w, extra = []) => spawnSync("bash", [SCRIPT, "--tar", w.tar, "--commit", COMMIT, "--tree", w.tree, ...extra], {
  encoding: "utf8", env: { ...process.env, ZB_STUDIO_ROOT: w.live, ZB_DEPLOY_ROOTS: w.roots, NVM_DIR: "/nonexistent" },
});
const liveSnapshot = (w) => JSON.stringify(readdirSync(w.live, { recursive: true }).sort()) + readFileSync(path.join(w.live, ".zb-next-slot"), "utf8");

test("a live tree that serves no slot yet is refused, and nothing is staged", (t) => {
  const w = world(t, { slot: false });
  const r = run(w);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /serves no slot yet; initialize it with scripts\/spark\/setup-studio\.sh --build/);
  assert.equal(existsSync(w.roots), false);
});

test("a shipped source whose tree is not the validated one is refused before any build; the live tree is unchanged", (t) => {
  const w = world(t);
  const before = liveSnapshot(w);
  const r = spawnSync("bash", [SCRIPT, "--tar", w.tar, "--commit", COMMIT, "--tree", "b".repeat(40)], {
    encoding: "utf8", env: { ...process.env, ZB_STUDIO_ROOT: w.live, ZB_DEPLOY_ROOTS: w.roots, NVM_DIR: "/nonexistent" },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /not b{40}; nothing was built/);
  assert.equal(liveSnapshot(w), before);
});

test("a dependency change is refused before any build: npm ci in the live tree comes first", (t) => {
  const w = world(t, { lock: '{"changed": true}\n' });
  const before = liveSnapshot(w);
  const r = run(w);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /package-lock\.json differs from the live tree's/);
  assert.equal(liveSnapshot(w), before);
  const staged = readdirSync(w.roots);
  assert.equal(staged.length, 1, "the staged root is kept for inspection");
  assert.equal(existsSync(path.join(w.roots, staged[0], "candidate", "build-source", ".next")), false, "nothing was built");
});

test("--plan names the idle slot and changes nothing", (t) => {
  const w = world(t);
  const r = run(w, ["--plan"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /serves slot-a \(liveBuild01\); deploying aaaaaaa into slot-b/);
  assert.equal(existsSync(w.roots), false);
});

test("the staged source has no group or other write bit, even from a group-writable archive under the Spark's umask 002", (t) => {
  // The capsules refuse a group-writable source leaf ("Candidate source must be a non-writable regular leaf");
  // git archive writes 0664/0775 entries and the Spark's login umask is 002, so staging must apply umask 022 itself.
  const w = world(t, { lock: '{"changed": true}\n' });
  const src = path.join(w.root, "src");
  mkdirSync(path.join(src, "forensics-server", "candidate"), { recursive: true });
  writeFileSync(path.join(src, "forensics-server", "candidate", "leaf.py"), "x = 1\n");
  execFileSync("git", ["add", "-A"], { cwd: src });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "leaf"], { cwd: src });
  const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: src, encoding: "utf8" }).trim();
  execFileSync("git", ["-c", "tar.umask=0002", "archive", "--format=tar", "-o", w.tar, "HEAD"], { cwd: src });
  const listing = execFileSync("tar", ["-tvf", w.tar], { encoding: "utf8" });
  assert.match(listing, /^-rw-rw-r-- .*forensics-server\/candidate\/leaf\.py$/m, "the archive itself is group-writable, as git archive's default is");
  // The lock mismatch stops the deploy after staging, before any build; the staged root is kept.
  const r = spawnSync("bash", ["-c", 'umask 002; exec bash "$0" "$@"', SCRIPT, "--tar", w.tar, "--commit", COMMIT, "--tree", tree], {
    encoding: "utf8", env: { ...process.env, ZB_STUDIO_ROOT: w.live, ZB_DEPLOY_ROOTS: w.roots, NVM_DIR: "/nonexistent" },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /package-lock\.json differs/);
  const [staged] = readdirSync(w.roots);
  const root = path.join(w.roots, staged);
  const writable = [];
  for (const entry of ["", ...readdirSync(root, { recursive: true })]) {
    const mode = statSync(path.join(root, entry)).mode;
    if (mode & 0o022) writable.push(`${entry || "."} ${(mode & 0o777).toString(8)}`);
  }
  assert.deepEqual(writable, [], "every staged directory and file is owner-writable only");
  assert.equal(statSync(path.join(root, "candidate", "build-source", "forensics-server", "candidate", "leaf.py")).mode & 0o777, 0o644);
});
