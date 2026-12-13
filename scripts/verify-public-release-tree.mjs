#!/usr/bin/env node

/**
 * Read-only, CPU-only verifier for one clean candidate public Git tree.
 *
 * The policy classifies paths; it does not grant rights or make legal choices.
 * A passing report inventories and hashes every tracked regular file. Nothing
 * is copied, written, committed, tagged, downloaded, or executed from the tree.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { classifyCandidatePath, normalizePolicy, portableRepositoryPath } from "./release-tree-policy.mjs";

const INVENTORY_SCHEMA = "public-release-tree-inventory-v1";
const SUPPORTED_GIT_MODES = new Set(["100644", "100755"]);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument !== "--candidate-root" && argument !== "--policy") {
      throw new Error(`Unknown argument: ${argument}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${argument} requires a value.`);
    }
    if (values.has(argument)) throw new Error(`Duplicate argument: ${argument}`);
    values.set(argument, value);
    index += 1;
  }
  if (!values.has("--candidate-root")) throw new Error("--candidate-root is required.");
  if (!values.has("--policy")) throw new Error("--policy is required.");
  return {
    candidateRoot: path.resolve(values.get("--candidate-root")),
    policyPath: values.get("--policy"),
  };
}

function runGit(candidateRoot, args, encoding = "utf8") {
  return execFileSync("git", ["-C", candidateRoot, ...args], {
    encoding,
    maxBuffer: 128 * 1024 * 1024,
  });
}

function parseTrackedFiles(raw) {
  const entries = [];
  const paths = new Set();
  for (const record of raw.toString("utf8").split("\0")) {
    if (!record) continue;
    const separator = record.indexOf("\t");
    const metadata = separator >= 0 ? record.slice(0, separator) : "";
    const repositoryPath = separator >= 0 ? record.slice(separator + 1) : "";
    const match = /^(\d{6}) [a-f0-9]+ (\d+)$/u.exec(metadata);
    if (!match || !repositoryPath) throw new Error("Git returned a malformed tracked-file record.");
    if (match[2] !== "0") throw new Error(`Tracked path ${repositoryPath} has an unresolved index stage.`);
    portableRepositoryPath(repositoryPath, "Tracked candidate path");
    if (paths.has(repositoryPath)) throw new Error(`Tracked candidate path is duplicated: ${repositoryPath}`);
    paths.add(repositoryPath);
    entries.push({ path: repositoryPath, gitMode: match[1] });
  }
  return entries.sort((left, right) => left.path.localeCompare(right.path, "en"));
}

async function verify() {
  const args = parseArgs(process.argv.slice(2));
  const candidateRoot = await realpath(args.candidateRoot);
  const gitRoot = (await runGit(candidateRoot, ["rev-parse", "--show-toplevel"])).trim();
  if (await realpath(gitRoot) !== candidateRoot) {
    throw new Error("--candidate-root must be the Git worktree root.");
  }
  const policyRepositoryPath = portableRepositoryPath(args.policyPath, "--policy");
  const policyAbsolutePath = path.join(candidateRoot, ...policyRepositoryPath.split("/"));
  const policyBytes = await readFile(policyAbsolutePath);
  let policySource;
  try {
    policySource = JSON.parse(policyBytes.toString("utf8"));
  } catch {
    throw new Error("Release-tree policy is not valid JSON.");
  }
  const policy = normalizePolicy(policySource, policyRepositoryPath);

  const status = runGit(candidateRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], null);
  if (status.length !== 0) {
    throw new Error("Candidate worktree must be clean; modified, staged, or untracked paths are not inventory evidence.");
  }

  const headCommit = runGit(candidateRoot, ["rev-parse", "HEAD"]).trim();
  if (!/^[a-f0-9]{40,64}$/u.test(headCommit)) throw new Error("Candidate HEAD is not a full Git commit id.");
  /* Owner principle (2026-12-01): a public candidate carries no Git history from the private repository. It is one commit. */
  const commits = runGit(candidateRoot, ["rev-list", "--count", "--all"]).trim();
  if (commits !== "1") throw new Error(`Candidate must be a single commit with no history; it holds ${commits} commits.`);
  const tracked = parseTrackedFiles(runGit(candidateRoot, ["ls-files", "--stage", "-z"], null));
  const trackedPaths = new Set(tracked.map((entry) => entry.path));
  for (const requiredPath of policy.requiredPaths) {
    if (!trackedPaths.has(requiredPath)) {
      throw new Error(`Required public release path is missing: ${requiredPath}`);
    }
  }

  const entries = [];
  for (const trackedEntry of tracked) {
    if (!SUPPORTED_GIT_MODES.has(trackedEntry.gitMode)) {
      throw new Error(`Tracked candidate path uses unsupported Git mode ${trackedEntry.gitMode}: ${trackedEntry.path}`);
    }
    const classification = classifyCandidatePath(trackedEntry.path, policy);
    const bytes = await readFile(path.join(candidateRoot, ...trackedEntry.path.split("/")));
    entries.push({
      path: trackedEntry.path,
      gitMode: trackedEntry.gitMode,
      byteLength: bytes.length,
      sha256: sha256(bytes),
      classification: classification.classification,
      ruleId: classification.ruleId,
      ...(classification.publishedFrom ? { publishedFrom: classification.publishedFrom } : {}),
    });
  }

  /* A public replacement (the contributor AGENTS.md in place of the private one) must have reached its target. */
  for (const replacement of policy.replacements) {
    if (!trackedPaths.has(replacement.target)) {
      throw new Error(`Public replacement is missing: ${replacement.target} (from ${replacement.source})`);
    }
  }

  const treeSha256 = sha256(Buffer.from(JSON.stringify({ schemaVersion: INVENTORY_SCHEMA, entries }), "utf8"));
  const report = {
    schemaVersion: INVENTORY_SCHEMA,
    disposition: "pass",
    policy: {
      id: policy.id,
      repositoryPath: policyRepositoryPath,
      sha256: sha256(policyBytes),
    },
    candidate: {
      headCommit,
      treeSha256,
      trackedFileCount: entries.length,
    },
    entries,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

verify().catch((error) => {
  process.stderr.write(`Public release-tree verification failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
