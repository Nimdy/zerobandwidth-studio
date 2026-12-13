/*
 * THE OFFICIAL REPOSITORY ACCUMULATES ITS OWN HISTORY (2026-12-02). A release turns one verified candidate tree into an
 * ordinary commit on a new local release branch whose parent is the official main; the official history is never
 * replaced, nothing is pushed, and the community files the official repository owns are never changed by a release
 * unless that exact path is named.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const { prepareOfficialRelease, parseArgs, isCommunityOwned } = await import("../scripts/prepare-official-release.mjs");
const AUTHOR = "ZeroBandwidth Studio <1+release@users.noreply.github.com>";

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" }).trim();
}
function repo(root, name, files) {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true }); git(dir, "init", "-q");
  for (const [file, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); writeFileSync(path.join(dir, file), text); }
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "init");
  return dir;
}
function world(t, candidateFiles, officialFiles) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-official-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const official = repo(root, "official", officialFiles);
  const bare = path.join(root, "official.git"); git(root, "clone", "-q", "--bare", official, bare);
  git(official, "remote", "add", "origin", bare);
  const candidate = repo(root, "candidate", candidateFiles);
  const report = path.join(root, "report");
  writeReport(report, { head: git(candidate, "rev-parse", "HEAD") });
  return { candidate, official, bare, report, root };
}
/** The builder's summary.json for a candidate: releasable unless told otherwise. */
function writeReport(dir, { head, dryRun = false, disposition = "pass", schema = "zerobandwidth-public-candidate-report/v1" }) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify({ schema, dryRun, disposition, candidate: { path: "x", head, verifier: "pass" } }));
}
const COMMUNITY = { "README.md": "official readme\n", "CODE_OF_CONDUCT.md": "coc\n", ".github/ISSUE_TEMPLATE/bug_report.yml": "name: Bug\n" };

test("a release is one new commit on a local branch whose parent is the official main; nothing is pushed", (t) => {
  const w = world(t, { "app/page.tsx": "v2\n", "lib/new.ts": "new\n" }, { ...COMMUNITY, "app/page.tsx": "v1\n", "lib/old.ts": "old\n" });
  const mainBefore = git(w.official, "rev-parse", "HEAD");
  const remoteBefore = git(w.bare, "rev-parse", "main");
  const summary = prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.2.0", author: AUTHOR });
  assert.equal(summary.branch, "release/v0.2.0");
  assert.equal(summary.parent, mainBefore, "the release commit's parent is the official main: history accumulates");
  assert.equal(git(w.official, "rev-parse", "main"), mainBefore, "main itself is not moved");
  assert.equal(git(w.bare, "rev-parse", "main"), remoteBefore, "nothing was pushed");
  assert.equal(git(w.bare, "branch", "--list", "release/v0.2.0"), "", "the release branch exists only locally");
  const files = git(w.official, "ls-tree", "-r", "--name-only", "release/v0.2.0").split("\n").sort();
  assert.deepEqual(files, [".github/ISSUE_TEMPLATE/bug_report.yml", "CODE_OF_CONDUCT.md", "README.md", "app/page.tsx", "lib/new.ts"]);
  assert.equal(git(w.official, "show", "release/v0.2.0:app/page.tsx"), "v2", "source files take the candidate's bytes");
  assert.equal(git(w.official, "show", "release/v0.2.0:README.md"), "official readme", "community files are left as the official repository has them");
  assert.equal(summary.removed, 1, "a source file the candidate no longer has is removed");
  assert.match(git(w.official, "log", "-1", "--format=%an <%ae>", "release/v0.2.0"), /noreply/);
  assert.equal(git(w.official, "rev-list", "--count", "release/v0.2.0"), "2", "only the release commit is added; the candidate's own commit is not carried over");
});

test("a candidate that would change a community file refuses, and changes nothing, unless that exact path is named", (t) => {
  const w = world(t, { "README.md": "candidate readme\n", "app/page.tsx": "v2\n" }, { ...COMMUNITY, "app/page.tsx": "v1\n" });
  const head = git(w.official, "rev-parse", "HEAD");
  assert.throws(() => prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.2.0", author: AUTHOR }), /community-owned files: README\.md/);
  assert.equal(git(w.official, "rev-parse", "HEAD"), head);
  assert.equal(git(w.official, "branch", "--list", "release/v0.2.0"), "", "a refusal leaves no branch");
  const summary = prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.2.0", author: AUTHOR, community: ["README.md"] });
  assert.equal(git(w.official, "show", "release/v0.2.0:README.md"), "candidate readme");
  assert.deepEqual(summary.communityUpdated, ["README.md"]);
});

test("refusals: dirty official clone, not on main, existing release branch, a multi-commit candidate, bad arguments", (t) => {
  const w = world(t, { "a.ts": "a\n" }, { ...COMMUNITY });
  writeFileSync(path.join(w.official, "stray.txt"), "x");
  assert.throws(() => prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.1.0", author: AUTHOR }), /uncommitted changes/);
  rmSync(path.join(w.official, "stray.txt"));
  git(w.official, "branch", "release/v0.1.0");
  assert.throws(() => prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.1.0", author: AUTHOR }), /already exists/);
  git(w.official, "checkout", "-q", "-b", "other");
  assert.throws(() => prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.1.1", author: AUTHOR }), /must be on main/);
  git(w.official, "checkout", "-q", "main");
  writeFileSync(path.join(w.candidate, "b.ts"), "b\n"); git(w.candidate, "add", "-A"); git(w.candidate, "commit", "-qm", "second");
  assert.throws(() => prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.1.1", author: AUTHOR }), /exactly one commit/);
  assert.throws(() => parseArgs(["--candidate", "c", "--report", "r", "--official", "o", "--version", "1.0", "--author", AUTHOR]), /vX\.Y\.Z/);
  assert.throws(() => parseArgs(["--candidate", "c", "--report", "r", "--official", "o", "--version", "v1.0.0", "--author", AUTHOR, "--update-community", "app/page.tsx"]), /not a community-owned path/);
  assert.throws(() => parseArgs(["--candidate", "c", "--report", "r", "--official", "o", "--version", "v1.0.0", "--author", AUTHOR, "--force", "x"]), /Unknown argument/);
  assert.equal(existsSync(path.join(w.official, "a.ts")), false, "no refusal wrote into the official clone");
});

test("only a candidate the builder's own report calls releasable is released: no report, a dry run, a blocked report or another candidate's report refuse and change nothing", (t) => {
  const w = world(t, { "app/page.tsx": "v2\n" }, { ...COMMUNITY, "app/page.tsx": "v1\n" });
  const head = git(w.candidate, "rev-parse", "HEAD");
  const mainBefore = git(w.official, "rev-parse", "HEAD");
  const attempt = (report) => () => prepareOfficialRelease({ candidate: w.candidate, report, official: w.official, version: "v0.3.0", author: AUTHOR });
  assert.throws(attempt(undefined), /--report must name the builder's report/);
  assert.throws(attempt(path.join(w.root, "nowhere")), /--report must name the builder's report/);
  const cases = [
    [{ head, dryRun: true, disposition: "blocked-pending-owner" }, /blocked-pending-owner \(dry run\); only a releasable candidate/],
    [{ head, dryRun: true, disposition: "pass" }, /pass \(dry run\); only a releasable candidate/],
    [{ head, disposition: "blocked-pending-owner" }, /says blocked-pending-owner; only a releasable candidate/],
    [{ head, disposition: "fail" }, /says fail; only a releasable candidate/],
    [{ head: "0".repeat(40) }, /describes candidate 0{40}, not this candidate/],
    [{ head, schema: "something-else" }, /is not a zerobandwidth-public-candidate-report\/v1 summary/],
  ];
  for (const [fields, refusal] of cases) {
    const dir = mkdtempSync(path.join(w.root, "report-"));
    writeReport(dir, fields);
    assert.throws(attempt(dir), refusal);
  }
  assert.equal(git(w.official, "rev-parse", "HEAD"), mainBefore);
  assert.equal(git(w.official, "branch", "--list", "release/v0.3.0"), "", "a refusal leaves no branch");

  const dry = world(t, { "app/page.tsx": "v2\n" }, { ...COMMUNITY });
  git(dry.candidate, "commit", "-q", "--amend", "-m", "DRY RUN, not a release candidate: 0 failed checks, 3 owner decisions pending (source abc)");
  writeReport(dry.report, { head: git(dry.candidate, "rev-parse", "HEAD") });
  assert.throws(() => prepareOfficialRelease({ candidate: dry.candidate, report: dry.report, official: dry.official, version: "v0.3.0", author: AUTHOR }), /builder dry run/,
    "a dry-run candidate refuses even beside a report that says pass");

  const summary = prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.3.0", author: AUTHOR });
  assert.equal(summary.parent, mainBefore, "the releasable report for this exact commit is accepted");
  assert.throws(() => parseArgs(["--candidate", "c", "--official", "o", "--version", "v1.0.0", "--author", AUTHOR]), /--report is required/);
});

test("the first release into a repository holding only community files works the same way", (t) => {
  const w = world(t, { "package.json": "{}\n", "app/page.tsx": "v1\n" }, { ...COMMUNITY });
  const summary = prepareOfficialRelease({ candidate: w.candidate, report: w.report, official: w.official, version: "v0.1.0", author: AUTHOR });
  assert.equal(summary.added, 2);
  assert.equal(summary.removed, 0, "community files are never removed by a release");
  assert.ok(isCommunityOwned("docs/releases/v0.1.0.md") && isCommunityOwned(".github/PULL_REQUEST_TEMPLATE.md") && isCommunityOwned("docs/INSTALL.md") && isCommunityOwned("docs/guide/HARDWARE.md") && isCommunityOwned(".github/social-preview.png") && !isCommunityOwned("docs/FEATURE_MATRIX.md"));
  assert.equal(readFileSync(path.join(w.official, "README.md"), "utf8"), "official readme\n", "the clone is back on main afterwards");
});
