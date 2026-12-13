#!/usr/bin/env node

/**
 * Release-time builder for ONE public candidate tree. Never part of development.
 *
 *   node scripts/build-public-candidate.mjs \
 *     --source-ref <40-hex commit> --out <new directory> --report <directory> \
 *     --author "Name <email>" [--source-repo <repository>] [--dry-run] \
 *     [--policy docs/public-release-tree-policy.json] \
 *     [--provenance docs/public-release-provenance.json] \
 *     [--scrub docs/public-release-scrub.json]
 *
 * It copies tracked blobs of the pinned commit into a fresh repository with
 * exactly one commit. It reads the private repository only through
 * `git rev-parse`, `git ls-tree` and `git cat-file`: no checkout, no index, no
 * ref is written there, and its history never leaves it. It never adds a
 * remote, pushes, tags or contacts any host.
 *
 * Fail-closed, in this order, every finding collected before deciding:
 *   1. every tracked path classified by the release-tree policy (read from the
 *      pinned commit); a public replacement's source is published at its
 *      target instead of its own path (the contributor AGENTS.md at the root,
 *      where the private one is rejected), and a replacement whose source is
 *      not tracked stops the build; unclassified, ambiguous, symlink, submodule, LFS
 *      pointer, oversized, weight-like or database files stop the build,
 *      included media need a class with a recorded rights basis, and a
 *      container definition that names private state (the runtime data folder,
 *      an env file, the Cockpit database, .git, a machine data root) stops it,
 *      and so does a community file the official repository owns (README,
 *      security policy, issue forms: `checkCommunityPaths`);
 *   2. the licence inventory (scripts/release-licence-inventory.mjs) checks the
 *      provenance source against the tree and renders the notices;
 *   3. the scrub (scripts/release-scrub.mjs) reads every byte that would be
 *      published, generated notices included;
 *   4. the candidate is committed and its own verifier re-reads it.
 *
 * The candidate never carries the development policy. Its rules and reasons name every withheld path, and its records
 * hold the owner's open questions. In its place, at the same path, the candidate publishes a SANITIZED policy
 * (`publicPolicy`, owner 2026-12-12): only the fields the verifier reads, only the rules that classify a published
 * path (an exact-path rule keeps only its published paths), one generated rejection for the public replacements'
 * targets, and no prose but the builder's own. `checkPublicPolicy` re-reads those bytes before the scrub and fails
 * the build if they name a withheld path, carry any text of the development policy or a decision or correspondence
 * term, or classify any published path differently from the development policy. The report keeps a copy
 * (public-policy.json).
 *
 * The same holds for the provenance record (owner, 2026-12-12: keep the full licensing analysis and the copyright
 * assignment records private; publish only the necessary declarations, attribution and notices). The builder reads the
 * complete record for the licence inventory and the owner-decision blocks, and publishes at its path the public form
 * (`publicProvenance`): the holder as NOTICE states it and the licences the notices use. `checkPublicProvenance` fails
 * the build if those bytes carry anything else, text of the record, an analysis, decision, correspondence or
 * personal-detail term, or the holder's ownership record; no generated notice may carry that record either. The report
 * keeps a copy (public-provenance.json).
 *
 * Owner decisions still pending (holder, flagged classes, pinned private
 * occurrences) block a release candidate as well. `--dry-run` writes the tree
 * anyway, marked as a dry run, so a reviewer can inspect and test it; it
 * still exits non-zero. Reports (the excluded paths among them) go only to
 * --report, never into the candidate.
 *
 * Exit status: 0 releasable, 1 failed check, 2 blocked on owner decisions.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyCandidatePath, explainPath, normalizePolicy, portableRepositoryPath } from "./release-tree-policy.mjs";
import { applyAllowlist, loadScrubConfig, scanBytes, sha256Hex } from "./release-scrub.mjs";
import { buildLicenceInventory, gitBlobId } from "./release-licence-inventory.mjs";
import { isCommunityOwned } from "./prepare-official-release.mjs";

export const REPORT_SCHEMA = "zerobandwidth-public-candidate-report/v1";
const DEFAULTS = {
  policy: "docs/public-release-tree-policy.json",
  provenance: "docs/public-release-provenance.json",
  scrub: "docs/public-release-scrub.json",
};
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_WEIGHT_LIKE_BYTES = 1024 * 1024;
const WEIGHT_EXTENSIONS = new Set([".safetensors", ".ckpt", ".pt", ".pth", ".gguf", ".onnx", ".bin", ".pkl", ".npy", ".npz", ".h5", ".tflite", ".mlmodel"]);
const DATABASE_EXTENSIONS = new Set([".db", ".sqlite", ".sqlite3", ".db-wal", ".db-shm", ".db-journal"]);
/* A container definition published with the candidate (owner principle, 2026-12-01): an image built from the public tree
   must never be given the owner's private state, so a definition that names it fails the build. */
const CONTAINER_DEFINITION = /(?:^|\/)(?:Dockerfile|Containerfile)(?:\.[^/]*)?$|(?:^|\/)(?:docker-)?compose(?:\.[^/]*)?\.ya?ml$|\.dockerfile$|(?:^|\/)\.dockerignore$/iu;
const CONTAINER_PRIVATE_STATE = [
  { label: "the runtime data folder", pattern: /(?:^|[\s"'=:/.])data\/(?![\w-]*\.example)/u },
  { label: "an environment file", pattern: /(?:^|[\s"'=:/])\.env(?:\.[\w-]+)?(?![\w.-]*example)\b/u },
  { label: "the Cockpit database", pattern: /cockpit\.db/u },
  { label: "the Git directory", pattern: /(?:^|[\s"'=:/])\.git(?:\/|\s|$)/u },
  { label: "a machine data root", pattern: /\.local\/share\/zerobandwidth|\/home\/[\w.-]+\//u },
  { label: "the Director's diagnostic sink", pattern: /director-turns\.jsonl/u },
];
export function containerPrivateState(repositoryPath, bytes) {
  if (!CONTAINER_DEFINITION.test(repositoryPath)) return [];
  const ignore = /(?:^|\/)\.dockerignore$/iu.test(repositoryPath);
  const found = [];
  bytes.toString("utf8").split(/\r?\n/u).forEach((text, index) => {
    const line = text.replace(/#.*$/u, "");
    /* A .dockerignore that EXCLUDES private state is the safeguard, not a leak: only a negation (!data/) re-admits it. */
    if (ignore && !line.trim().startsWith("!")) return;
    for (const rule of CONTAINER_PRIVATE_STATE) if (rule.pattern.test(line)) found.push({ line: index + 1, label: rule.label });
  });
  return found;
}
/* A machine-generated research view (owner, 2026-12-11): the private research view pipeline writes every synthetic
   frame with a `zb-synthetic` PNG text chunk (keyword, NUL, value). Such a frame is never evidence and never
   distributed (a generated view is the generator's output), so a candidate carrying one fails. */
const SYNTHETIC_VIEW_CHUNK = Buffer.from("zb-synthetic\0", "latin1");
export function syntheticViewMedia(repositoryPath, bytes) {
  if (!/\.png$/iu.test(repositoryPath)) return false;
  return bytes.includes(SYNTHETIC_VIEW_CHUNK);
}
const MEDIA_EXTENSIONS = new Set([".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".mp4", ".mkv", ".mov", ".webm", ".avi", ".h264", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".ico", ".bmp", ".tif", ".tiff", ".heic", ".avif"]);
const LFS_POINTER = Buffer.from("version https://git-lfs.github.com/spec/v1");
const OWNER_LICENCE_FILES = ["LICENSE"];
const READ_ONLY_GIT_ENV = { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" };

function usage(message) {
  const error = new Error(message);
  error.usage = true;
  return error;
}

export function parseArgs(argv) {
  const values = new Map();
  let dryRun = false;
  const known = new Set(["--source-repo", "--source-ref", "--out", "--report", "--author", "--policy", "--provenance", "--scrub"]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--dry-run") { dryRun = true; continue; }
    if (!known.has(argument)) throw usage(`Unknown argument: ${argument}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw usage(`${argument} requires a value.`);
    if (values.has(argument)) throw usage(`Duplicate argument: ${argument}`);
    values.set(argument, value);
    index += 1;
  }
  for (const required of ["--source-ref", "--out", "--report", "--author"]) {
    if (!values.has(required)) throw usage(`${required} is required.`);
  }
  const sourceRef = values.get("--source-ref");
  if (!/^[a-f0-9]{40}$/u.test(sourceRef)) throw usage("--source-ref must be a full 40-hex commit id, not a branch or tag name.");
  const author = values.get("--author");
  const authorMatch = /^([^<>\n]+?) <([^<>\s@]+@[^<>\s]+)>$/u.exec(author);
  if (!authorMatch) throw usage("--author must read 'Name <email>'.");
  const scriptRepository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return {
    sourceRepository: path.resolve(values.get("--source-repo") ?? scriptRepository),
    sourceRef,
    out: path.resolve(values.get("--out")),
    report: path.resolve(values.get("--report")),
    authorName: authorMatch[1].trim(),
    authorEmail: authorMatch[2],
    policyPath: portableRepositoryPath(values.get("--policy") ?? DEFAULTS.policy, "--policy"),
    provenancePath: portableRepositoryPath(values.get("--provenance") ?? DEFAULTS.provenance, "--provenance"),
    scrubPath: portableRepositoryPath(values.get("--scrub") ?? DEFAULTS.scrub, "--scrub"),
    dryRun,
  };
}

function gitRead(repository, args, encoding = "utf8") {
  return execFileSync("git", ["-C", repository, ...args], {
    encoding,
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, ...READ_ONLY_GIT_ENV },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** The nearest existing ancestor, resolved through symlinks. */
function realAncestor(target) {
  let current = target;
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return realpathSync(current);
}

function enclosingWorktree(directory) {
  for (let current = directory; ; current = path.dirname(current)) {
    if (existsSync(path.join(current, ".git"))) return current;
    if (path.dirname(current) === current) return null;
  }
}

/** Refuse any output placement that could touch the private repository or another worktree. */
export function checkPlacement({ sourceRepository, out, report }) {
  const sourceTop = realpathSync(gitRead(sourceRepository, ["rev-parse", "--show-toplevel"]).trim());
  const gitCommonDir = realpathSync(path.resolve(sourceRepository, gitRead(sourceRepository, ["rev-parse", "--git-common-dir"]).trim()));
  if (existsSync(out)) throw usage(`--out ${out} already exists; the builder only writes a new directory.`);
  const outAnchor = realAncestor(out);
  const reportAnchor = realAncestor(report);
  for (const [label, anchor] of [["--out", outAnchor], ["--report", reportAnchor]]) {
    if (isInside(anchor, sourceTop) || isInside(anchor, gitCommonDir)) throw usage(`${label} must be outside the source repository.`);
    const worktree = enclosingWorktree(anchor);
    if (worktree) throw usage(`${label} must be outside any Git worktree; ${worktree} holds a .git entry.`);
  }
  if (isInside(out, report) || isInside(report, out)) throw usage("--out and --report must not contain one another.");
  if (existsSync(report)) {
    if (!lstatSync(report).isDirectory()) throw usage("--report must be a directory.");
    if (readdirSync(report).length > 0) throw usage("--report must be empty or absent, so one run's reports never mix with another's.");
  }
  return { sourceTop };
}

function parseTree(raw) {
  const entries = [];
  for (const record of raw.toString("utf8").split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const match = /^(\d{6}) (blob|tree|commit) ([a-f0-9]{40,64})$/u.exec(record.slice(0, tab));
    if (tab < 0 || !match) throw new Error("git ls-tree returned a malformed record.");
    entries.push({ mode: match[1], type: match[2], oid: match[3], path: record.slice(tab + 1) });
  }
  return entries.sort((left, right) => left.path.localeCompare(right.path, "en"));
}

/** Read many blobs through one `git cat-file --batch`, never touching the work tree. */
function readBlobs(repository, oids) {
  if (oids.length === 0) return new Map();
  const output = execFileSync("git", ["-C", repository, "cat-file", "--batch"], {
    input: `${oids.join("\n")}\n`,
    maxBuffer: 4 * 1024 * 1024 * 1024,
    env: { ...process.env, ...READ_ONLY_GIT_ENV },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const blobs = new Map();
  let offset = 0;
  for (const oid of oids) {
    const newline = output.indexOf(0x0a, offset);
    const header = output.subarray(offset, newline).toString("utf8");
    const match = /^([a-f0-9]+) blob (\d+)$/u.exec(header);
    if (!match || match[1] !== oid) throw new Error(`git cat-file returned an unexpected header for ${oid}: ${header}`);
    const size = Number(match[2]);
    blobs.set(oid, Buffer.from(output.subarray(newline + 1, newline + 1 + size)));
    offset = newline + 1 + size + 1;
  }
  return blobs;
}

function readJsonBlob(repository, sourceRef, repositoryPath) {
  const bytes = gitRead(repository, ["cat-file", "blob", `${sourceRef}:${repositoryPath}`], null);
  try {
    return { bytes, value: JSON.parse(bytes.toString("utf8")) };
  } catch {
    throw new Error(`${repositoryPath} at ${sourceRef} is not valid JSON.`);
  }
}

/**
 * The v2 records the verifier ignores: licence or reason, basis, flags, restrictions, dependents.
 * A `flag` is an open owner decision and blocks a release. A `restriction` is a decided class whose third-party terms
 * still carry an unresolved question (the LTX item 20 reading, for example): it never blocks, and it is reported in
 * every summary so a publication decision is taken knowing it, never because the question was settled.
 */
export function checkPolicyRecords(policySource, policy, classified) {
  const errors = [];
  const pending = [];
  const restrictions = [];
  for (const [id, classification] of Object.entries(policySource.classifications)) {
    if (classification.disposition === "include") {
      if (typeof classification.licence !== "string" || !classification.licence.trim()) errors.push({ code: "policy-licence", message: `Included class ${id} records no licence.` });
      if (typeof classification.basis !== "string" || !classification.basis.trim()) errors.push({ code: "policy-basis", message: `Included class ${id} records no rights basis.` });
    }
    if (classification.flag !== undefined) {
      const { decision, why } = classification.flag ?? {};
      if (typeof decision !== "string" || !decision.trim() || typeof why !== "string" || !why.trim()) {
        errors.push({ code: "policy-flag", message: `Class ${id} has a flag without a decision and a reason.` });
      } else if (classification.disposition === "include") {
        const members = classified.included.filter((entry) => entry.classification === id).map((entry) => entry.path);
        if (members.length > 0) pending.push({ decision, code: "flagged-class", message: `${id} (${members.length} files): ${why}`, classification: id, count: members.length });
      }
    }
    if (classification.restriction !== undefined) {
      const { decision, why } = classification.restriction ?? {};
      if (typeof decision !== "string" || !decision.trim() || typeof why !== "string" || !why.trim()) {
        errors.push({ code: "policy-restriction", message: `Class ${id} has a restriction without a decision and a reason.` });
      } else if (classification.disposition === "include") {
        const members = classified.included.filter((entry) => entry.classification === id).length;
        if (members > 0) restrictions.push({ code: "unresolved-restriction", decision, classification: id, count: members, message: `${id} (${members} files): ${why}` });
      }
    }
  }
  const dependents = Array.isArray(policySource.excludedDependents) ? policySource.excludedDependents : [];
  if (!Array.isArray(policySource.excludedDependents)) errors.push({ code: "policy-dependents", message: "The policy records no excludedDependents list." });
  const rejected = new Map(classified.rejected.map((entry) => [entry.path, entry]));
  const listed = new Set();
  for (const dependent of dependents) {
    listed.add(dependent.path);
    if (!rejected.has(dependent.path)) errors.push({ code: "dependent-not-rejected", message: `excludedDependents names ${dependent.path}, which the policy does not reject.` });
    if (!Array.isArray(dependent.reads) || dependent.reads.length === 0) errors.push({ code: "dependent-reads", message: `excludedDependents ${dependent.path} does not say what rejected file it reads.` });
    for (const read of dependent.reads ?? []) {
      if (!rejected.has(read)) errors.push({ code: "dependent-read-not-rejected", message: `excludedDependents ${dependent.path} reads ${read}, which the policy does not reject.` });
    }
  }
  for (const [id, classification] of Object.entries(policySource.classifications)) {
    if (classification.excludedDependents !== true) continue;
    for (const entry of classified.rejected) {
      if (entry.rejections.some((rejection) => rejection.classification === id) && !listed.has(entry.path)) {
        errors.push({ code: "dependent-unlisted", message: `${entry.path} is rejected as a dependent but is missing from excludedDependents.` });
      }
    }
  }
  return { errors, pending, restrictions };
}

/**
 * The official repository owns its community files (README, security policy, issue forms and the rest of
 * COMMUNITY_OWNED in scripts/prepare-official-release.mjs), and the release step refuses a candidate that would change
 * one. So a candidate carries none of them, except a file the official repository does not hold yet, which the policy
 * names in `communityAdditions` with a reason (the release step adds such a file and never changes an existing one).
 * The development copies of community files stay private; their public text is maintained in the official repository.
 */
export function checkCommunityPaths(policySource, classified) {
  const errors = [];
  const additions = new Map();
  if (policySource.communityAdditions !== undefined && !Array.isArray(policySource.communityAdditions)) {
    errors.push({ code: "policy-community-additions", message: "communityAdditions must be a list." });
  }
  for (const addition of Array.isArray(policySource.communityAdditions) ? policySource.communityAdditions : []) {
    if (typeof addition?.path !== "string" || typeof addition?.why !== "string" || !addition.why.trim()) {
      errors.push({ code: "policy-community-additions", message: "Each communityAdditions entry needs a path and a reason." });
      continue;
    }
    if (!isCommunityOwned(addition.path)) errors.push({ code: "policy-community-additions", path: addition.path, message: `communityAdditions names ${addition.path}, which is not a community-owned path.` });
    additions.set(addition.path, addition);
  }
  const included = new Set(classified.included.map((entry) => entry.path));
  for (const pathName of additions.keys()) {
    if (!included.has(pathName)) errors.push({ code: "policy-community-additions", path: pathName, message: `communityAdditions names ${pathName}, which the candidate does not include.` });
  }
  for (const entry of classified.included) {
    if (isCommunityOwned(entry.path) && !additions.has(entry.path)) {
      errors.push({ code: "community-owned", path: entry.path, message: `${entry.path} is a community file the official repository owns; the release step would refuse a different copy. Reject it in the policy, or name it in communityAdditions if the official repository does not hold it yet.` });
    }
  }
  return errors;
}

/* The only prose a public policy carries: the builder's own, never a reason, basis or record of the development policy. */
export const PUBLIC_POLICY_TEXT = Object.freeze({
  about: "The release-tree policy of this public source tree, generated from the development repository's policy by scripts/build-public-candidate.mjs. scripts/verify-public-release-tree.mjs reads it to classify every tracked path; a path no rule classifies fails verification. It lists only what this tree publishes. It does not grant rights or make legal choices: each file's terms are in the licence and notice files.",
  heldReason: "The development repository's original is not published; this tree carries its public replacement (publicReplacements).",
  replacementWhy: "The public file published at this path in place of the development original.",
});
export const PUBLIC_HELD_CLASS = "held-in-development-repository";
export const PUBLIC_HELD_RULE = "public-replacement-targets";
/* Words of the owner's open questions and correspondence, and machine paths: none belongs in a public policy. */
const PUBLIC_POLICY_DENIED = /lightricks|inquir|correspondence|awaiting-owner|pending-owner|owner decision|pendingOwnerDecisions|excludedDependents|DIRECTOR_EVALUATIONS|\/home\//iu;
const PUBLIC_POLICY_KEYS = {
  top: ["schemaVersion", "policyId", "about", "sanitizedFrom", "requiredPaths", "publicReplacements", "classifications", "rules"],
  sanitizedFrom: ["policyId", "sha256"],
  classification: ["disposition", "reason"],
  rule: ["id", "classification", "match"],
  match: ["paths", "prefix", "extensions"],
  replacement: ["source", "target", "why"],
};

/**
 * The policy a candidate publishes at the policy path: what its verifier needs to classify exactly the published
 * paths, and nothing else. Pure.
 *
 * @param {object} options
 * @param {object} options.policySource   the development policy, as JSON
 * @param {object} options.policy         the same, normalized (release-tree-policy.mjs)
 * @param {string} options.policyPath     where the policy is published
 * @param {string} options.policySha256   the development policy's SHA-256, recorded as sanitizedFrom
 * @param {string[]} options.candidatePaths  every path the candidate publishes (replacement targets and generated files included)
 */
export function publicPolicy({ policySource, policy, policyPath, policySha256, candidatePaths }) {
  const targets = new Set(policy.replacements.map((replacement) => replacement.target));
  const sources = policy.replacements.map((replacement) => replacement.source);
  const members = new Map();
  for (const repositoryPath of [...candidatePaths, ...sources]) {
    if (targets.has(repositoryPath)) continue;
    const result = explainPath(repositoryPath, policy);
    if (result.status !== "included") continue;
    if (!members.has(result.ruleId)) members.set(result.ruleId, new Set());
    members.get(result.ruleId).add(repositoryPath);
  }
  const rules = [];
  const classes = new Set();
  for (const rule of policySource.rules) {
    const classified = members.get(rule.id);
    if (!classified) continue;
    const match = Array.isArray(rule.match.paths)
      ? { paths: rule.match.paths.filter((repositoryPath) => classified.has(repositoryPath)) }
      : { prefix: rule.match.prefix, ...(rule.match.extensions ? { extensions: [...rule.match.extensions] } : {}) };
    rules.push({ id: rule.id, classification: rule.classification, match });
    classes.add(rule.classification);
  }
  if (classes.has(PUBLIC_HELD_CLASS) || rules.some((rule) => rule.id === PUBLIC_HELD_RULE)) {
    throw new Error(`The development policy already uses ${PUBLIC_HELD_CLASS} or ${PUBLIC_HELD_RULE}, which the public policy reserves.`);
  }
  const classifications = Object.fromEntries([...classes].sort().map((id) => [id, { disposition: "include" }]));
  if (targets.size > 0) {
    classifications[PUBLIC_HELD_CLASS] = { disposition: "reject", reason: PUBLIC_POLICY_TEXT.heldReason };
    rules.push({ id: PUBLIC_HELD_RULE, classification: PUBLIC_HELD_CLASS, match: { paths: [...targets].sort() } });
  }
  return {
    schemaVersion: policySource.schemaVersion,
    policyId: `${policySource.policyId}-public`,
    about: PUBLIC_POLICY_TEXT.about,
    sanitizedFrom: { policyId: policySource.policyId, sha256: policySha256 },
    requiredPaths: [policyPath],
    publicReplacements: (policySource.publicReplacements ?? []).map(({ source, target }) => ({ source, target, why: PUBLIC_POLICY_TEXT.replacementWhy })),
    classifications,
    rules,
  };
}

/** Every string value of a JSON document, depth first. */
function jsonStrings(value, found = []) {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) for (const item of value) jsonStrings(item, found);
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) { found.push(key); jsonStrings(item, found); }
  return found;
}

/** `repositoryPath` as a whole path inside `text`: not the tail or head of a longer path. */
function namesPath(text, repositoryPath) {
  for (let at = text.indexOf(repositoryPath); at >= 0; at = text.indexOf(repositoryPath, at + 1)) {
    const before = at === 0 ? "" : text[at - 1];
    const after = text[at + repositoryPath.length] ?? "";
    if (!/[A-Za-z0-9._/-]/u.test(before) && !/[A-Za-z0-9_-]/u.test(after)) return true;
  }
  return false;
}

/**
 * Re-read the public policy's bytes, independently of how they were made. Every finding is a failed check.
 *
 * @param {object} options
 * @param {Buffer} options.bytes            the public policy as it will be published
 * @param {object} options.policySource     the development policy, as JSON
 * @param {object} options.fullPolicy       the same, normalized
 * @param {string} options.policyPath       where the policy is published
 * @param {string[]} options.candidatePaths every path the candidate publishes
 * @param {string[]} options.rejectedPaths  every tracked path the development policy withholds
 */
export function checkPublicPolicy({ bytes, policySource, fullPolicy, policyPath, candidatePaths, rejectedPaths }) {
  const errors = [];
  const fail = (message) => errors.push({ code: "public-policy", message });
  let document;
  try {
    document = JSON.parse(bytes.toString("utf8"));
  } catch {
    fail("The public policy is not valid JSON.");
    return errors;
  }
  const extraKeys = (value, allowed, where) => {
    for (const key of Object.keys(value ?? {})) if (!allowed.includes(key)) fail(`The public policy carries ${where}.${key}; it publishes only what the verifier reads.`);
  };
  extraKeys(document, PUBLIC_POLICY_KEYS.top, "policy");
  extraKeys(document.sanitizedFrom, PUBLIC_POLICY_KEYS.sanitizedFrom, "sanitizedFrom");
  for (const [id, classification] of Object.entries(document.classifications ?? {})) {
    extraKeys(classification, PUBLIC_POLICY_KEYS.classification, `classifications.${id}`);
    if (classification?.reason !== undefined && classification.reason !== PUBLIC_POLICY_TEXT.heldReason) fail(`classifications.${id} carries a reason that is not the builder's own.`);
  }
  for (const rule of document.rules ?? []) {
    extraKeys(rule, PUBLIC_POLICY_KEYS.rule, `rules.${rule?.id}`);
    extraKeys(rule?.match, PUBLIC_POLICY_KEYS.match, `rules.${rule?.id}.match`);
  }
  for (const replacement of document.publicReplacements ?? []) {
    extraKeys(replacement, PUBLIC_POLICY_KEYS.replacement, "publicReplacements[]");
    if (replacement?.why !== PUBLIC_POLICY_TEXT.replacementWhy) fail(`publicReplacements ${replacement?.target} carries a reason that is not the builder's own.`);
  }
  if (document.about !== PUBLIC_POLICY_TEXT.about) fail("The public policy's about is not the builder's own.");

  let published;
  try {
    published = normalizePolicy(document, policyPath);
  } catch (error) {
    fail(`The public policy does not load: ${error.message}`);
    return errors;
  }
  // It classifies every published path exactly as the development policy does.
  const outcome = (repositoryPath, policy) => {
    try {
      const result = classifyCandidatePath(repositoryPath, policy);
      return `${result.classification} (${result.ruleId})`;
    } catch (error) {
      return error.message;
    }
  };
  for (const repositoryPath of candidatePaths) {
    const expected = outcome(repositoryPath, fullPolicy);
    const actual = outcome(repositoryPath, published);
    if (actual !== expected) fail(`The public policy classifies ${repositoryPath} as ${actual}, not ${expected}.`);
  }
  // Every path it names is published (or a public replacement's source); every prefix holds a published path.
  const allowed = new Set([...candidatePaths, ...fullPolicy.replacements.map((replacement) => replacement.source)]);
  for (const rule of published.rules) {
    for (const repositoryPath of rule.paths ?? []) if (!allowed.has(repositoryPath)) fail(`Public policy rule ${rule.id} names ${repositoryPath}, which the candidate does not publish.`);
    if (rule.prefix && !candidatePaths.some((repositoryPath) => repositoryPath.startsWith(rule.prefix))) fail(`Public policy rule ${rule.id} names the prefix ${rule.prefix}, under which the candidate publishes nothing.`);
  }
  for (const required of published.requiredPaths) if (!candidatePaths.includes(required)) fail(`The public policy requires ${required}, which the candidate does not publish.`);
  // Defence in depth over the bytes themselves.
  const text = bytes.toString("utf8");
  const publishedPaths = new Set(candidatePaths);
  for (const withheld of rejectedPaths) {
    if (publishedPaths.has(withheld) || !withheld.includes("/")) continue;
    if (namesPath(text, withheld)) fail(`The public policy names the withheld path ${withheld}.`);
  }
  for (const prose of new Set(jsonStrings(policySource))) {
    if (prose.length >= 40 && /\s/u.test(prose) && text.includes(prose)) fail(`The public policy carries text of the development policy: "${prose.slice(0, 60)}…".`);
  }
  const denied = PUBLIC_POLICY_DENIED.exec(text);
  if (denied) fail(`The public policy carries "${denied[0]}", a decision, correspondence or machine term.`);
  return errors;
}

/* The public form of the provenance record (owner, 2026-12-12: "Keep the full licensing analysis and copyright
   assignment records private. Publish only necessary licensing declarations, attribution and notices."). The
   development record keeps the holder's ownership record, the owner's notes and every decision; the builder still reads
   all of it (the licence inventory, and the D1 block). A candidate publishes, at the record's path, only the holder as
   NOTICE already declares it and the licences its notices use. */
export const PUBLIC_PROVENANCE_SCHEMA = "zerobandwidth-public-release-provenance-public/v1";
export const PUBLIC_PROVENANCE_TEXT = Object.freeze({
  about: "The public form of the development repository's release provenance, generated by scripts/build-public-candidate.mjs. It names the copyright holder as NOTICE states it and the licences this tree's notices use, each with its text in this tree and its upstream. Per-file third-party attribution is in THIRD_PARTY_NOTICES.md, third-party-licenses/PROVENANCE.json and templates/LICENSES.md; model licences are in MODEL-LICENSES.md. It does not grant rights or make legal choices.",
});
const PUBLIC_PROVENANCE_NOTICES = ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md", "MODEL-LICENSES.md", "third-party-licenses/PROVENANCE.json", "templates/LICENSES.md"];
const PUBLIC_PROVENANCE_KEYS = {
  top: ["schema", "about", "sanitizedFrom", "copyrightHolder", "licences", "notices"],
  sanitizedFrom: ["schema", "sha256"],
  licence: ["name", "spdx", "text", "upstream"],
};
/* Analysis, questions for counsel, decision prose, correspondence and personal-detail notes: none belongs in the public form. */
const PUBLIC_PROVENANCE_DENIED = /counsel|inquir|correspond|question|analys[ie]s|assignment|assignor|declaration|signature|signed|personal|employer|awaiting|pending|decision|decided|confirm|ownership|answered/iu;
const PUBLIC_PROVENANCE_DECISION_ID = /\bD\d{1,2}\b/u;

/**
 * The public provenance a candidate publishes at the provenance path. Pure.
 *
 * @param {object} options
 * @param {object} options.provenance        the development provenance record, as JSON
 * @param {string} options.provenanceSha256  its SHA-256, recorded as sanitizedFrom
 * @param {string[]} options.candidatePaths  every path the candidate publishes
 * @param {string} options.noticeText        the candidate's NOTICE, or "" without one
 */
export function publicProvenance({ provenance, provenanceSha256, candidatePaths, noticeText }) {
  const published = new Set(candidatePaths);
  const holder = typeof provenance.copyrightHolder?.value === "string" ? provenance.copyrightHolder.value.trim() : "";
  const licences = {};
  for (const id of Object.keys(provenance.licences ?? {}).sort()) {
    const licence = provenance.licences[id];
    if (typeof licence?.text !== "string" || !published.has(licence.text)) continue;
    licences[id] = { name: licence.name, spdx: licence.spdx ?? null, text: licence.text, upstream: licence.upstream ?? null };
  }
  return {
    schema: PUBLIC_PROVENANCE_SCHEMA,
    about: PUBLIC_PROVENANCE_TEXT.about,
    sanitizedFrom: { schema: provenance.schema, sha256: provenanceSha256 },
    copyrightHolder: holder && noticeText.includes(holder) ? holder : null,
    licences,
    notices: PUBLIC_PROVENANCE_NOTICES.filter((file) => published.has(file)),
  };
}

/** The strings of the copyright holder's record that must never leave the development repository (the D1 record). */
function holderRecordStrings(provenance) {
  const record = provenance.copyrightHolder ?? {};
  return [record.why, record.ownership?.record, record.ownership?.status, ...jsonStrings(record.ownership ?? {})]
    .filter((text) => typeof text === "string" && text.length >= 12);
}

/** A generated file that carries the holder's ownership record (the D1 record) fails the build. */
export function holderRecordFindings(repositoryPath, bytes, provenance) {
  const text = bytes.toString("utf8");
  return [...new Set(holderRecordStrings(provenance))].filter((record) => text.includes(record))
    .map((record) => ({ code: "public-provenance", path: repositoryPath, message: `${repositoryPath} carries the copyright holder's record: "${record.slice(0, 60)}…".` }));
}

/**
 * Re-read the public provenance's bytes, independently of how they were made. Every finding is a failed check.
 *
 * @param {object} options
 * @param {Buffer} options.bytes             the public provenance as it will be published
 * @param {object} options.provenance        the development provenance record, as JSON
 * @param {string[]} options.candidatePaths  every path the candidate publishes
 * @param {string} options.noticeText        the candidate's NOTICE, or "" without one
 */
export function checkPublicProvenance({ bytes, provenance, candidatePaths, noticeText }) {
  const errors = [];
  const fail = (message) => errors.push({ code: "public-provenance", message });
  let document;
  try {
    document = JSON.parse(bytes.toString("utf8"));
  } catch {
    fail("The public provenance is not valid JSON.");
    return errors;
  }
  const extraKeys = (value, allowed, where) => {
    for (const key of Object.keys(value ?? {})) if (!allowed.includes(key)) fail(`The public provenance carries ${where}.${key}; it publishes only the holder, the licences and the notices.`);
  };
  extraKeys(document, PUBLIC_PROVENANCE_KEYS.top, "provenance");
  extraKeys(document.sanitizedFrom, PUBLIC_PROVENANCE_KEYS.sanitizedFrom, "sanitizedFrom");
  if (document.schema !== PUBLIC_PROVENANCE_SCHEMA) fail(`The public provenance's schema is not ${PUBLIC_PROVENANCE_SCHEMA}.`);
  if (document.about !== PUBLIC_PROVENANCE_TEXT.about) fail("The public provenance's about is not the builder's own.");
  const published = new Set(candidatePaths);
  const holder = document.copyrightHolder;
  if (holder !== null && (typeof holder !== "string" || holder !== provenance.copyrightHolder?.value?.trim() || !noticeText.includes(holder))) {
    fail("The public provenance names a copyright holder other than the one NOTICE states.");
  }
  const copied = new Set();
  for (const [id, licence] of Object.entries(document.licences ?? {})) {
    extraKeys(licence, PUBLIC_PROVENANCE_KEYS.licence, `licences.${id}`);
    const source = provenance.licences?.[id];
    if (!source) { fail(`The public provenance lists licence ${id}, which the provenance record does not define.`); continue; }
    for (const key of PUBLIC_PROVENANCE_KEYS.licence) {
      if ((licence?.[key] ?? null) !== (source[key] ?? null)) fail(`The public provenance's licences.${id}.${key} differs from the record.`);
    }
    if (!published.has(licence?.text)) fail(`The public provenance's licence ${id} names ${licence?.text}, which the candidate does not publish.`);
    copied.add(source.name);
  }
  for (const file of document.notices ?? []) if (!published.has(file)) fail(`The public provenance names the notice ${file}, which the candidate does not publish.`);
  // Defence in depth over the bytes themselves.
  const text = bytes.toString("utf8");
  for (const prose of new Set(jsonStrings(provenance))) {
    if (prose.length >= 40 && /\s/u.test(prose) && !copied.has(prose) && text.includes(prose)) fail(`The public provenance carries text of the provenance record: "${prose.slice(0, 60)}…".`);
  }
  const denied = PUBLIC_PROVENANCE_DENIED.exec(text);
  if (denied) fail(`The public provenance carries "${denied[0]}", an analysis, decision, correspondence or personal-detail term.`);
  const decision = PUBLIC_PROVENANCE_DECISION_ID.exec(text);
  if (decision) fail(`The public provenance carries the owner decision id "${decision[0]}".`);
  errors.push(...holderRecordFindings("the public provenance", bytes, provenance).map(({ code, message }) => ({ code, message })));
  return errors;
}

function extension(repositoryPath) {
  return path.posix.extname(repositoryPath).toLowerCase();
}

function writeCandidate(out, files) {
  mkdirSync(out, { mode: 0o700 });
  chmodSync(out, 0o700);
  for (const file of files) {
    const target = path.join(out, ...file.path.split("/"));
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
    writeFileSync(target, file.bytes, { flag: "wx", mode: file.mode === "100755" ? 0o755 : 0o644 });
    chmodSync(target, file.mode === "100755" ? 0o755 : 0o644);
  }
}

// The candidate repository ignores the operator's global and system Git
// configuration: no hook, template, signing, line-ending or filter setting may
// change what is committed or run anything. Automatic gc and maintenance are
// off too: a whole tree's one commit writes about as many loose objects as
// gc.auto allows, and a detached `gc --auto` would go on rewriting .git after
// the builder has checked and reported the candidate.
const CANDIDATE_GIT_CONFIG = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false",
  "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "core.fsmonitor=false",
  "-c", "gc.auto=0", "-c", "maintenance.auto=false"];

function gitCandidate(out, args, extraEnv = {}) {
  return execFileSync("git", [...CANDIDATE_GIT_CONFIG, "-C", out, ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function commitCandidate({ out, files, authorName, authorEmail, date, message }) {
  gitCandidate(out, ["init", "--quiet", "--template=", "--initial-branch=main"]);
  gitCandidate(out, ["add", "--all", "--force"]);
  const identity = { GIT_AUTHOR_NAME: authorName, GIT_AUTHOR_EMAIL: authorEmail, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: authorName, GIT_COMMITTER_EMAIL: authorEmail, GIT_COMMITTER_DATE: date };
  gitCandidate(out, ["commit", "--quiet", "--no-verify", "-m", message], identity);
  const errors = [];
  const count = gitCandidate(out, ["rev-list", "--count", "HEAD"]).trim();
  if (count !== "1") errors.push({ code: "candidate-history", message: `The candidate has ${count} commits; it must have exactly one.` });
  const remotes = gitCandidate(out, ["remote"]).trim();
  if (remotes) errors.push({ code: "candidate-remote", message: "The candidate has a remote; the builder never adds one." });
  // Exact bytes and modes: a Git blob id is a hash of content, so each committed
  // id must equal the id of the bytes the builder wrote (for copied files, the
  // private repository's own blob id). An attribute or filter that rewrote a
  // file on commit would show here.
  const committed = new Map(gitCandidate(out, ["ls-files", "--stage", "-z"]).split("\0").filter(Boolean).map((record) => {
    const tab = record.indexOf("\t");
    const [mode, oid] = record.slice(0, tab).split(" ");
    return [record.slice(tab + 1), { mode, oid }];
  }));
  if (committed.size !== files.length) {
    errors.push({ code: "candidate-membership", message: `The candidate commit holds ${committed.size} files; the builder wrote ${files.length}.` });
  }
  for (const file of files) {
    const entry = committed.get(file.path);
    if (!entry) { errors.push({ code: "candidate-membership", path: file.path, message: `${file.path} was written but not committed.` }); continue; }
    if (entry.oid !== gitBlobId(file.bytes)) errors.push({ code: "candidate-bytes", path: file.path, message: `${file.path} was committed with different bytes than the builder wrote.` });
    if (entry.mode !== file.mode) errors.push({ code: "candidate-mode", path: file.path, message: `${file.path} was committed as ${entry.mode}, not ${file.mode}.` });
  }
  if (gitCandidate(out, ["status", "--porcelain=v1", "--untracked-files=all"]).trim()) {
    errors.push({ code: "candidate-dirty", message: "The candidate work tree differs from its commit." });
  }
  return { head: gitCandidate(out, ["rev-parse", "HEAD"]).trim(), errors };
}

function writeJson(directory, name, value) {
  writeFileSync(path.join(directory, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export function build(options) {
  const { sourceRepository, sourceRef, out, report, dryRun } = options;
  checkPlacement({ sourceRepository, out, report });

  const resolved = gitRead(sourceRepository, ["rev-parse", "--verify", "--end-of-options", `${sourceRef}^{commit}`]).trim();
  if (resolved !== sourceRef) throw usage(`--source-ref ${sourceRef} is not a commit in ${sourceRepository}.`);
  const commitDate = gitRead(sourceRepository, ["show", "-s", "--format=%cI", sourceRef]).trim();
  const tree = parseTree(gitRead(sourceRepository, ["ls-tree", "-r", "-z", "--full-tree", sourceRef], null));

  const errors = [];
  const pending = [];
  const warnings = [];

  const policyBlob = readJsonBlob(sourceRepository, sourceRef, options.policyPath);
  const policy = normalizePolicy(policyBlob.value, options.policyPath);
  const provenanceBlob = readJsonBlob(sourceRepository, sourceRef, options.provenancePath);
  const scrubBlob = readJsonBlob(sourceRepository, sourceRef, options.scrubPath);
  const scrub = loadScrubConfig(scrubBlob.value);

  // 1. Structure and classification of every tracked path.
  const classified = { included: [], rejected: [] };
  for (const entry of tree) {
    if (entry.type === "commit" || entry.mode === "160000") { errors.push({ code: "submodule", path: entry.path, message: `${entry.path} is a submodule; a candidate holds only regular files.` }); continue; }
    if (entry.mode === "120000") { errors.push({ code: "symlink", path: entry.path, message: `${entry.path} is a symbolic link; a candidate holds only regular files.` }); continue; }
    if (entry.mode !== "100644" && entry.mode !== "100755") { errors.push({ code: "git-mode", path: entry.path, message: `${entry.path} has unsupported Git mode ${entry.mode}.` }); continue; }
    try {
      portableRepositoryPath(entry.path, "Tracked path");
    } catch (error) {
      errors.push({ code: "path", path: entry.path, message: error.message });
      continue;
    }
    const result = explainPath(entry.path, policy);
    if (result.status === "unclassified") errors.push({ code: "unclassified", path: entry.path, message: `${entry.path} is unclassified by ${policy.id}.` });
    else if (result.status === "ambiguous") errors.push({ code: "ambiguous", path: entry.path, message: `${entry.path} matches more than one include rule (${result.ruleIds.join(", ")}).` });
    else if (result.status === "rejected") classified.rejected.push({ path: entry.path, rejections: result.rejections });
    else {
      // A public replacement's bytes are published at its target (whose private original the policy rejects), never at the source's own path.
      const replacement = policy.replacements.find((item) => item.source === entry.path);
      if (replacement) classified.included.push({ ...entry, path: replacement.target, publishedFrom: entry.path, classification: result.classification, ruleId: result.ruleId });
      else classified.included.push({ ...entry, classification: result.classification, ruleId: result.ruleId });
    }
  }
  const trackedPaths = new Set(tree.map((entry) => entry.path));
  for (const replacement of policy.replacements) {
    if (!trackedPaths.has(replacement.source)) {
      errors.push({ code: "replacement-source-missing", path: replacement.source, message: `Public replacement source ${replacement.source} for ${replacement.target} is not tracked at the pinned commit; the candidate would ship without it.` });
    }
  }
  classified.included.sort((left, right) => left.path.localeCompare(right.path, "en"));
  const records = checkPolicyRecords(policyBlob.value, policy, classified);
  errors.push(...records.errors);
  pending.push(...records.pending);
  warnings.push(...records.restrictions);
  errors.push(...checkCommunityPaths(policyBlob.value, classified));

  const blobs = readBlobs(sourceRepository, [...new Set(classified.included.map((entry) => entry.oid))]);
  const included = new Map();
  for (const entry of classified.included) {
    const bytes = blobs.get(entry.oid);
    const ext = extension(entry.path);
    const classRecord = policyBlob.value.classifications[entry.classification] ?? {};
    if (bytes.subarray(0, LFS_POINTER.length).equals(LFS_POINTER)) errors.push({ code: "lfs-pointer", path: entry.path, message: `${entry.path} is a Git LFS pointer, not the file it names.` });
    if (bytes.length > MAX_FILE_BYTES) errors.push({ code: "oversized", path: entry.path, message: `${entry.path} is ${bytes.length} bytes, over the ${MAX_FILE_BYTES}-byte limit for a source candidate.` });
    if (WEIGHT_EXTENSIONS.has(ext) && bytes.length > MAX_WEIGHT_LIKE_BYTES) errors.push({ code: "model-weights", path: entry.path, message: `${entry.path} looks like model weights (${ext}, ${bytes.length} bytes).` });
    if (DATABASE_EXTENSIONS.has(ext)) errors.push({ code: "runtime-data", path: entry.path, message: `${entry.path} is a database file.` });
    for (const hit of containerPrivateState(entry.path, bytes)) errors.push({ code: "container-private-state", path: entry.path, line: hit.line,
      message: `${entry.path}:${hit.line} gives a container image ${hit.label}; an image built from the public tree carries no private state.` });
    if (syntheticViewMedia(entry.path, bytes)) errors.push({ code: "synthetic-view", path: entry.path, message: `${entry.path} is a machine-generated research view (zb-synthetic); synthetic views are never distributed.` });
    if (MEDIA_EXTENSIONS.has(ext) && !(typeof classRecord.mediaRightsBasis === "string" && classRecord.mediaRightsBasis.trim())) {
      errors.push({ code: "media-without-rights", path: entry.path, message: `${entry.path} is media in class ${entry.classification}, which records no media rights basis.` });
    }
    included.set(entry.path, { classification: entry.classification, sha256: sha256Hex(bytes), byteLength: bytes.length, mode: entry.mode, bytes });
  }

  // 2. Licence inventory, from the provenance source at the same commit.
  const identity = {
    commit: sourceRef,
    policy: { path: options.policyPath, id: policy.id, sha256: sha256Hex(policyBlob.bytes) },
    provenance: { path: options.provenancePath, sha256: sha256Hex(provenanceBlob.bytes) },
  };
  const inventory = buildLicenceInventory({
    provenance: provenanceBlob.value,
    policySource: policyBlob.value,
    included,
    read: (repositoryPath) => included.get(repositoryPath).bytes,
    identity,
  });
  errors.push(...inventory.errors);
  pending.push(...inventory.pending);
  for (const file of inventory.files) {
    const result = explainPath(file.path, policy);
    if (result.status !== "included") errors.push({ code: "generated-unclassified", path: file.path, message: `Generated ${file.path} is ${result.status} under ${policy.id}; the policy must include it.` });
  }
  for (const licenceFile of OWNER_LICENCE_FILES) {
    if (!included.has(licenceFile) && !pending.some((item) => item.code === "owner-licence-absent")) {
      pending.push({ decision: "PR #118", code: "owner-licence-absent", message: `${licenceFile} is not in the exported tree; the owner's licence files land with PR #118.` });
    }
  }

  // 2a. The candidate publishes the public provenance at the provenance path, never the development record, and no
  //     generated notice carries the holder's ownership record.
  let publicProvenanceBytes = null;
  const provenanceEntry = included.get(options.provenancePath);
  if (provenanceEntry) {
    const candidatePaths = [...included.keys(), ...inventory.files.map((file) => file.path)];
    const noticeText = included.get("NOTICE")?.bytes.toString("utf8") ?? "";
    try {
      const value = publicProvenance({ provenance: provenanceBlob.value, provenanceSha256: sha256Hex(provenanceBlob.bytes), candidatePaths, noticeText });
      publicProvenanceBytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      errors.push(...checkPublicProvenance({ bytes: publicProvenanceBytes, provenance: provenanceBlob.value, candidatePaths, noticeText }));
      Object.assign(provenanceEntry, { bytes: publicProvenanceBytes, sha256: sha256Hex(publicProvenanceBytes), byteLength: publicProvenanceBytes.length });
    } catch (error) {
      errors.push({ code: "public-provenance", message: `The public provenance could not be generated: ${error.message}` });
      // Fail closed: even a dry-run candidate never carries the development record.
      const empty = Buffer.from("{}\n", "utf8");
      Object.assign(provenanceEntry, { bytes: empty, sha256: sha256Hex(empty), byteLength: empty.length });
      publicProvenanceBytes = null;
    }
  }
  for (const file of inventory.files) errors.push(...holderRecordFindings(file.path, file.bytes, provenanceBlob.value));

  // 2b. The candidate publishes the sanitized policy at the policy path, never the development policy.
  let publicPolicyBytes = null;
  const policyEntry = included.get(options.policyPath);
  if (!policyEntry) {
    errors.push({ code: "public-policy", message: `The policy does not include its own path ${options.policyPath}, so the candidate would carry no policy for its verifier.` });
  } else {
    const candidatePaths = [...included.keys(), ...inventory.files.map((file) => file.path)];
    try {
      const value = publicPolicy({ policySource: policyBlob.value, policy, policyPath: options.policyPath, policySha256: sha256Hex(policyBlob.bytes), candidatePaths });
      publicPolicyBytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      errors.push(...checkPublicPolicy({ bytes: publicPolicyBytes, policySource: policyBlob.value, fullPolicy: policy, policyPath: options.policyPath, candidatePaths,
        rejectedPaths: classified.rejected.map((entry) => entry.path) }));
      Object.assign(policyEntry, { bytes: publicPolicyBytes, sha256: sha256Hex(publicPolicyBytes), byteLength: publicPolicyBytes.length });
    } catch (error) {
      errors.push({ code: "public-policy", message: `The public policy could not be generated: ${error.message}` });
      // Fail closed: even a dry-run candidate never carries the development policy.
      const empty = Buffer.from("{}\n", "utf8");
      Object.assign(policyEntry, { bytes: empty, sha256: sha256Hex(empty), byteLength: empty.length });
      publicPolicyBytes = null;
    }
  }

  // 3. Scrub every byte a release would publish.
  const files = [
    ...[...included.entries()].map(([repositoryPath, entry]) => ({ path: repositoryPath, bytes: entry.bytes, mode: entry.mode })),
    ...inventory.files.map((file) => ({ path: file.path, bytes: file.bytes, mode: "100644" })),
  ].sort((left, right) => left.path.localeCompare(right.path, "en"));
  const fileSha256 = new Map(files.map((file) => [file.path, sha256Hex(file.bytes)]));
  const hits = files.flatMap((file) => scanBytes(file.path, file.bytes, scrub));
  const scrubResult = applyAllowlist(hits, scrub, fileSha256, { scannedPaths: new Set(fileSha256.keys()) });
  // Owner-decision findings: exempt pending-owner lines, and hits of a rule
  // that names its pending decision. Both block a release; neither is a pass.
  const pendingByDecision = new Map();
  const addPending = (decision, code, location) => {
    const key = `${decision}\0${code}`;
    if (!pendingByDecision.has(key)) pendingByDecision.set(key, { decision, code, locations: [] });
    pendingByDecision.get(key).locations.push(location);
  };
  for (const hit of scrubResult.unexempted) {
    if (hit.severity !== "block") warnings.push({ code: "scrub-report", path: hit.path, line: hit.line, rule: hit.rule });
    else if (hit.pendingDecision) addPending(hit.pendingDecision, `scrub-${hit.rule}`, `${hit.path}:${hit.line}`);
    else errors.push({ code: "scrub", path: hit.path, line: hit.line, rule: hit.rule, message: `${hit.path}:${hit.line} ${hit.rule}` });
  }
  for (const stale of scrubResult.stale) errors.push({ code: "scrub-allowlist-stale", path: stale.path, line: stale.line, rule: stale.rule, message: `Allowlist entry ${stale.path}:${stale.line} ${stale.rule} is stale: ${stale.why}.` });
  for (const hit of scrubResult.exempted.filter((item) => item.disposition === "pending-owner")) {
    addPending(hit.decision, "scrub-pending-owner", `${hit.path}:${hit.line} ${hit.rule}`);
  }
  for (const { decision, code, locations } of pendingByDecision.values()) {
    pending.push({ decision, code, message: `${locations.length} ${code === "scrub-pending-owner" ? "exempt private occurrences in hash-pinned or recorded files" : `${code.slice("scrub-".length)} findings`} wait on the owner.`, locations });
  }

  const disposition = errors.length > 0 ? "fail" : pending.length > 0 ? "blocked-pending-owner" : "pass";
  const summary = {
    schema: REPORT_SCHEMA,
    dryRun,
    disposition,
    sourceCommit: sourceRef,
    policy: identity.policy,
    provenance: identity.provenance,
    scrub: { path: options.scrubPath, sha256: sha256Hex(scrubBlob.bytes) },
    publicPolicy: publicPolicyBytes ? { path: options.policyPath, id: `${policy.id}-public`, sha256: sha256Hex(publicPolicyBytes) } : null,
    publicProvenance: publicProvenanceBytes ? { path: options.provenancePath, sha256: sha256Hex(publicProvenanceBytes) } : null,
    counts: {
      tracked: tree.length,
      included: classified.included.length,
      generated: inventory.files.length,
      rejected: classified.rejected.length,
      errors: errors.length,
      pending: pending.length,
      warnings: warnings.length,
    },
    publicReplacements: policy.replacements.map(({ source, target }) => ({ source, target })),
    includedByClass: Object.fromEntries([...classified.included.reduce((map, entry) => map.set(entry.classification, (map.get(entry.classification) ?? 0) + 1), new Map())].sort()),
    rejectedByClass: Object.fromEntries([...classified.rejected.reduce((map, entry) => {
      for (const rejection of entry.rejections) map.set(rejection.classification, (map.get(rejection.classification) ?? 0) + 1);
      return map;
    }, new Map())].sort()),
    errors,
    pending,
    warnings,
    candidate: null,
  };

  // 4. Write and commit the candidate: only when releasable, or as a marked dry run.
  mkdirSync(report, { recursive: true, mode: 0o700 });
  chmodSync(report, 0o700);
  writeJson(report, "excluded.json", classified.rejected);
  writeJson(report, "scrub.json", { hits: scrubResult.unexempted, exempted: scrubResult.exempted, stale: scrubResult.stale });
  if (publicPolicyBytes) writeFileSync(path.join(report, "public-policy.json"), publicPolicyBytes, { mode: 0o600 });
  if (publicProvenanceBytes) writeFileSync(path.join(report, "public-provenance.json"), publicProvenanceBytes, { mode: 0o600 });
  writeJson(report, "classification.json", classified.included.map((entry) => ({ path: entry.path, classification: entry.classification, ruleId: entry.ruleId,
    ...(entry.publishedFrom ? { publishedFrom: entry.publishedFrom } : {}), sha256: included.get(entry.path).sha256 })));

  if (disposition === "pass" || dryRun) {
    const message = disposition === "pass"
      ? `Public release candidate from ${sourceRef.slice(0, 12)}`
      : `DRY RUN, not a release candidate: ${errors.length} failed checks, ${pending.length} owner decisions pending (source ${sourceRef.slice(0, 12)})`;
    writeCandidate(out, files);
    let committed;
    try {
      committed = commitCandidate({ out, files, authorName: options.authorName, authorEmail: options.authorEmail, date: commitDate, message });
    } catch (error) {
      committed = { head: null, errors: [{ code: "candidate-commit", message: `Committing the candidate failed: ${error.message}` }] };
    }
    summary.errors.push(...committed.errors);
    const verifierPath = path.join(out, "scripts", "verify-public-release-tree.mjs");
    let verification = { status: null, stderr: "the candidate holds no verifier" };
    if (existsSync(verifierPath) && committed.head) {
      const run = spawnSync(process.execPath, [verifierPath, "--candidate-root", out, "--policy", options.policyPath], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
      verification = { status: run.status, stderr: run.stderr };
      if (run.status === 0) writeFileSync(path.join(report, "inventory.json"), run.stdout, { mode: 0o600 });
    }
    if (verification.status !== 0) summary.errors.push({ code: "candidate-verifier", message: `The candidate's own verifier refused it: ${verification.stderr.trim()}` });
    summary.candidate = { path: out, head: committed.head, verifier: verification.status === 0 ? "pass" : "fail" };
    summary.counts.errors = summary.errors.length;
    summary.disposition = summary.errors.length > 0 ? "fail" : summary.pending.length > 0 ? "blocked-pending-owner" : "pass";
    if (summary.disposition !== "pass" && !dryRun) {
      rmSync(out, { recursive: true, force: true });
      summary.candidate.path = null;
      summary.candidate.removed = true;
    }
  }
  writeJson(report, "summary.json", summary);
  return summary;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`build-public-candidate: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }
  try {
    const summary = build(options);
    const lines = [
      `disposition: ${summary.disposition}${summary.dryRun ? " (dry run)" : ""}`,
      `tracked ${summary.counts.tracked}, included ${summary.counts.included}, generated ${summary.counts.generated}, rejected ${summary.counts.rejected}`,
      `errors ${summary.counts.errors}, owner decisions pending ${summary.counts.pending}, warnings ${summary.counts.warnings}`,
      ...summary.errors.slice(0, 200).map((item) => `  FAIL ${item.code}: ${item.message}`),
      ...summary.pending.map((item) => `  PENDING ${item.decision}: ${item.message}`),
      ...summary.warnings.filter((item) => item.code === "unresolved-restriction").map((item) => `  RESTRICTION ${item.decision}: ${item.message}`),
      `reports: ${options.report}`,
      summary.candidate?.path ? `candidate: ${summary.candidate.path} (${summary.candidate.head})` : "candidate: not written",
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
    process.exitCode = summary.disposition === "pass" ? 0 : summary.disposition === "blocked-pending-owner" ? 2 : 1;
  } catch (error) {
    process.stderr.write(`build-public-candidate: ${error.message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
