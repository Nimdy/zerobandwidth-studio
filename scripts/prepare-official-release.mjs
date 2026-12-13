#!/usr/bin/env node

/**
 * Release-time step after scripts/build-public-candidate.mjs: turn ONE verified candidate tree into an ordinary commit
 * on a new release branch of a local clone of the official repository. Never part of development.
 *
 *   node scripts/prepare-official-release.mjs \
 *     --candidate <directory the builder wrote, exit 0> --report <the builder's --report directory> \
 *     --official <local clone of the official repository> --version vX.Y.Z --author "Name <email>"
 *
 * The private-to-public workflow (docs/RELEASE_WORKFLOW.md):
 *   private develop → private main → approved source snapshot (build-public-candidate.mjs: a fresh one-commit tree,
 *   every path classified, licence inventory, scrub, its own verifier) → THIS step → a human pushes the branch and
 *   opens a pull request in the official repository.
 *
 * The first release of an empty official repository and every later one go the same way: the candidate's files become
 * one new commit whose parent is the official `main`. The official history is never replaced, rebased, reset or
 * force-pushed, and none of the private repository's history enters it (the candidate has one commit of its own, which
 * this step does not carry over: only its tree is used).
 *
 * The official repository owns its community files (README, roadmap, installation guide, user guide (docs/guide/),
 * contribution guide, support, code of conduct, security policy, changelog, release notes, social preview, issue and pull-request templates, discussion and funding configuration). A release
 * never modifies or removes them. A candidate that carries a file at one of those paths with different bytes stops
 * the step unless that exact path is named with --update-community (a reviewed decision), and the report says so.
 *
 * It never pushes, adds a remote, tags, or contacts any host. It refuses: a candidate that is not a clean one-commit
 * repository whose builder report says releasable; an official clone that is dirty, not on `main`, or already has the
 * release branch; a version that is not vX.Y.Z. "Releasable" is read from the builder's own summary.json: not a dry
 * run, disposition "pass", and the same candidate commit. Until 2026-12-06 the report was not read at all, and a
 * dry-run candidate blocked on owner decisions went through this step (found preparing PR #118's candidate).
 *
 * Exit status: 0 prepared, 1 refused (nothing changed in the official clone).
 */

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, mkdirSync, copyFileSync, chmodSync } from "node:fs";
import path from "node:path";

/** Paths the official repository owns. A release never touches them unless one is named with --update-community. */
export const COMMUNITY_OWNED = Object.freeze([
  "README.md", "ROADMAP.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "SECURITY.md", "CHANGELOG.md", "SUPPORT.md",
  "docs/INSTALL.md", "docs/guide/", "docs/releases/", ".github/social-preview.png", ".github/ISSUE_TEMPLATE/", ".github/DISCUSSION_TEMPLATE/", ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/FUNDING.yml",
]);

export function isCommunityOwned(file) {
  return COMMUNITY_OWNED.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));
}

class Refusal extends Error {}

function git(cwd, args, options = {}) {
  return execFileSync("git", args, { cwd, encoding: options.encoding ?? "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
}

function trackedFiles(repo) {
  return git(repo, ["ls-files", "-z"]).split("\0").filter(Boolean);
}

export function parseArgs(argv) {
  const values = new Map(); const community = [];
  for (let i = 0; i < argv.length; i += 2) {
    const [key, value] = [argv[i], argv[i + 1]];
    if (!["--candidate", "--report", "--official", "--version", "--author", "--update-community"].includes(key)) throw new Refusal(`Unknown argument: ${key}`);
    if (value === undefined || value.startsWith("--")) throw new Refusal(`${key} requires a value.`);
    if (key === "--update-community") community.push(value);
    else if (values.has(key)) throw new Refusal(`Duplicate argument: ${key}`);
    else values.set(key, value);
  }
  for (const required of ["--candidate", "--report", "--official", "--version", "--author"]) if (!values.has(required)) throw new Refusal(`${required} is required.`);
  const version = values.get("--version");
  if (!/^v\d+\.\d+\.\d+$/u.test(version)) throw new Refusal("--version must be vX.Y.Z.");
  const author = values.get("--author");
  if (!/^[^<>]+ <[^<>@\s]+@[^<>\s]+>$/u.test(author)) throw new Refusal('--author must be "Name <email>".');
  for (const file of community) if (!isCommunityOwned(file)) throw new Refusal(`--update-community ${file}: not a community-owned path.`);
  return { candidate: path.resolve(values.get("--candidate")), report: path.resolve(values.get("--report")), official: path.resolve(values.get("--official")), version, author, community };
}

export const CANDIDATE_REPORT_SCHEMA = "zerobandwidth-public-candidate-report/v1";

/** The builder's summary.json must say this exact candidate commit is releasable: not a dry run, disposition "pass". */
function requireReleasableReport(report, candidateHead) {
  const file = path.join(report ?? "", "summary.json");
  if (typeof report !== "string" || !existsSync(file)) throw new Refusal("--report must name the builder's report directory (its summary.json).");
  let summary;
  try { summary = JSON.parse(readFileSync(file, "utf8")); } catch { throw new Refusal("The builder's summary.json is not valid JSON."); }
  if (summary?.schema !== CANDIDATE_REPORT_SCHEMA) throw new Refusal(`The builder report is not a ${CANDIDATE_REPORT_SCHEMA} summary.`);
  if (summary.dryRun !== false || summary.disposition !== "pass") {
    throw new Refusal(`The builder report says ${String(summary.disposition)}${summary.dryRun !== false ? " (dry run)" : ""}; only a releasable candidate (builder exit 0) can be released.`);
  }
  if (summary.candidate?.head !== candidateHead) {
    throw new Refusal(`The builder report describes candidate ${String(summary.candidate?.head)}, not this candidate (${candidateHead}).`);
  }
}

/** Prepare the release branch. Returns a summary; throws Refusal before changing anything when a check fails. */
export function prepareOfficialRelease({ candidate, report, official, version, author, community = [] }) {
  // The candidate: a clean repository with exactly one commit, as the builder writes it.
  if (!existsSync(path.join(candidate, ".git"))) throw new Refusal("The candidate is not a repository the builder wrote.");
  const commits = git(candidate, ["rev-list", "--count", "HEAD"]).trim();
  if (commits !== "1") throw new Refusal(`The candidate must have exactly one commit (has ${commits}).`);
  if (git(candidate, ["status", "--porcelain"]).trim()) throw new Refusal("The candidate has uncommitted changes.");
  const candidateTree = git(candidate, ["rev-parse", "HEAD^{tree}"]).trim();
  if (existsSync(path.join(candidate, "zerobandwidth-public-candidate-report.json"))) {
    throw new Refusal("The candidate tree contains a builder report; reports belong outside the candidate.");
  }
  const candidateHead = git(candidate, ["rev-parse", "HEAD"]).trim();
  if (/^DRY RUN/u.test(git(candidate, ["log", "-1", "--format=%s"]))) throw new Refusal("The candidate is a builder dry run, not a release candidate.");
  requireReleasableReport(report, candidateHead);

  // The official clone: clean, on main, no existing release branch.
  if (!existsSync(path.join(official, ".git"))) throw new Refusal("--official is not a git clone.");
  if (git(official, ["status", "--porcelain"]).trim()) throw new Refusal("The official clone has uncommitted changes.");
  const branchNow = git(official, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (branchNow !== "main") throw new Refusal(`The official clone must be on main (is on ${branchNow}).`);
  const branch = `release/${version}`;
  if (git(official, ["branch", "--list", branch]).trim()) throw new Refusal(`${branch} already exists in the official clone.`);
  const mainBefore = git(official, ["rev-parse", "HEAD"]).trim();

  // Plan: candidate files and official files, community-owned paths held apart.
  const candidateFiles = trackedFiles(candidate);
  const officialFiles = new Set(trackedFiles(official));
  const blocked = [];
  for (const file of candidateFiles) {
    if (!isCommunityOwned(file) || community.includes(file)) continue;
    if (!officialFiles.has(file)) continue; // a community path the official repository does not have yet: added below
    const a = readFileSync(path.join(candidate, file)); const b = readFileSync(path.join(official, file));
    if (!a.equals(b)) blocked.push(file);
  }
  if (blocked.length) throw new Refusal(`The candidate would change community-owned files: ${blocked.join(", ")}. Review them and name each one with --update-community, or leave them out of the candidate.`);
  const candidateSet = new Set(candidateFiles);
  const removals = [...officialFiles].filter((file) => !candidateSet.has(file) && !isCommunityOwned(file));

  // Apply on a new branch. Only now does the official clone change.
  git(official, ["checkout", "-q", "-b", branch]);
  for (const file of removals) git(official, ["rm", "-q", "--", file]);
  let added = 0; let changed = 0; let communityAdded = 0;
  for (const file of candidateFiles) {
    if (isCommunityOwned(file) && officialFiles.has(file) && !community.includes(file)) continue; // identical, by the check above
    const source = path.join(candidate, file); const target = path.join(official, file);
    if (lstatSync(source).isSymbolicLink()) throw new Refusal(`${file} is a symbolic link; the builder never writes one.`);
    const existed = officialFiles.has(file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(source, target);
    chmodSync(target, lstatSync(source).mode & 0o777);
    if (!existed) { added += 1; if (isCommunityOwned(file)) communityAdded += 1; } else changed += 1;
  }
  git(official, ["add", "-A", "--", "."]);
  const staged = git(official, ["diff", "--cached", "--name-only"]).trim();
  if (!staged) {
    git(official, ["checkout", "-q", "main"]); git(official, ["branch", "-q", "-D", branch]);
    throw new Refusal("The candidate is identical to the official main; there is nothing to release.");
  }
  const [, name, email] = author.match(/^(.+) <(.+)>$/u);
  execFileSync("git", ["-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit", "-q", "-m",
    `Release ${version}\n\nSource snapshot tree ${candidateTree}, built and verified by scripts/build-public-candidate.mjs.`],
  { cwd: official, stdio: ["ignore", "pipe", "pipe"] });
  const commit = git(official, ["rev-parse", "HEAD"]).trim();
  const parent = git(official, ["rev-parse", "HEAD^"]).trim();
  if (parent !== mainBefore) throw new Error("internal: the release commit's parent is not the official main");
  git(official, ["checkout", "-q", "main"]);
  return { branch, commit, parent, candidateTree, added, changed, removed: removals.length, communityAdded, communityUpdated: community };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const summary = prepareOfficialRelease(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(summary, null, 2));
    console.log(`\nPrepared ${summary.branch} locally. Review it, then a maintainer (not an agent) pushes it and opens a pull request:`);
    console.log(`  git -C <official clone> push origin ${summary.branch}`);
    console.log(`  gh pr create --repo <owner>/<official repository> --base main --head ${summary.branch}`);
  } catch (error) {
    if (error instanceof Refusal) { console.error(`REFUSED: ${error.message}`); process.exit(1); }
    throw error;
  }
}
