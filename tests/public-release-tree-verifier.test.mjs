import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const VERIFIER = path.resolve("scripts/verify-public-release-tree.mjs");
const POLICY_PATH = "docs/public-release-tree-policy.json";
// The development policy's own rules name the paths it withholds, so they are checked by a development-only test; a
// public tree carries the sanitized policy the candidate builder generates (scripts/build-public-candidate.mjs).

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function createCandidate({ policy, files }) {
  const root = await mkdtemp(path.join(os.tmpdir(), "zb-public-release-tree-"));
  git(root, ["init", "--quiet"]);
  git(root, ["config", "user.name", "Release Tree Test"]);
  git(root, ["config", "user.email", "release-tree-test@example.invalid"]);

  const policyBytes = `${JSON.stringify(policy, null, 2)}\n`;
  await mkdir(path.join(root, path.dirname(POLICY_PATH)), { recursive: true });
  await writeFile(path.join(root, POLICY_PATH), policyBytes, "utf8");

  for (const file of files) {
    const absolute = path.join(root, file.path);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, file.bytes);
    if (file.executable) await chmod(absolute, 0o755);
  }

  git(root, ["add", "--all"]);
  git(root, ["commit", "--quiet", "-m", "test candidate"]);
  return { root, policyBytes };
}

function runVerifier(root) {
  return spawnSync(
    process.execPath,
    [VERIFIER, "--candidate-root", root, "--policy", POLICY_PATH],
    { encoding: "utf8" },
  );
}

const PASSING_POLICY = {
  schemaVersion: "public-release-tree-policy-v1",
  policyId: "test-public-tree",
  requiredPaths: [POLICY_PATH],
  classifications: {
    "release-policy": { disposition: "include" },
    "repository-source": { disposition: "include" },
  },
  rules: [
    {
      id: "release-policy",
      classification: "release-policy",
      match: { paths: [POLICY_PATH] },
    },
    {
      id: "source-tools",
      classification: "repository-source",
      match: { prefix: "bin/", extensions: [".sh"] },
    },
  ],
};

test("a clean classified candidate produces a deterministic exact-file inventory", async () => {
  const toolBytes = Buffer.from("#!/bin/sh\nprintf 'release tree\\n'\n", "utf8");
  const candidate = await createCandidate({
    policy: PASSING_POLICY,
    files: [{ path: "bin/release-tool.sh", bytes: toolBytes, executable: true }],
  });

  try {
    const result = runVerifier(candidate.root);
    assert.equal(result.status, 0, result.stderr);

    const report = JSON.parse(result.stdout);
    assert.equal(report.schemaVersion, "public-release-tree-inventory-v1");
    assert.equal(report.disposition, "pass");
    assert.equal(report.policy.id, "test-public-tree");
    assert.equal(report.policy.repositoryPath, POLICY_PATH);
    assert.equal(report.policy.sha256, sha256(candidate.policyBytes));
    assert.equal(report.candidate.headCommit, git(candidate.root, ["rev-parse", "HEAD"]));
    assert.match(report.candidate.treeSha256, /^[a-f0-9]{64}$/u);
    assert.deepEqual(report.entries, [
      {
        path: "bin/release-tool.sh",
        gitMode: "100755",
        byteLength: toolBytes.length,
        sha256: sha256(toolBytes),
        classification: "repository-source",
        ruleId: "source-tools",
      },
      {
        path: POLICY_PATH,
        gitMode: "100644",
        byteLength: Buffer.byteLength(candidate.policyBytes),
        sha256: sha256(candidate.policyBytes),
        classification: "release-policy",
        ruleId: "release-policy",
      },
    ]);

    const repeated = runVerifier(candidate.root);
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.deepEqual(JSON.parse(repeated.stdout), report);
  } finally {
    await rm(candidate.root, { recursive: true, force: true });
  }
});

test("an unknown tracked candidate file fails instead of silently entering the release", async () => {
  const candidate = await createCandidate({
    policy: PASSING_POLICY,
    files: [{ path: "surprise.txt", bytes: "not declared\n" }],
  });

  try {
    const result = runVerifier(candidate.root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unclassified: surprise\.txt/u);
    assert.equal(result.stdout, "");
  } finally {
    await rm(candidate.root, { recursive: true, force: true });
  }
});

test("the verifier enforces paths only and ignores the release records it does not own", async () => {
  // Policy v2 adds licence, basis, flag, licenceIds, mediaRightsBasis and
  // excludedDependents for the candidate builder. The verifier must classify
  // exactly as before with them present.
  const policy = {
    ...PASSING_POLICY,
    excludedDependents: [{ path: "tests/reads-private.test.mjs", reads: ["private/notes.md"], decision: "D5" }],
    pendingOwnerDecisions: { D5: "test" },
    classifications: {
      "release-policy": { disposition: "include", licence: "test terms", basis: "test" },
      "repository-source": { disposition: "include", licence: "test terms", basis: "test", flag: { decision: "D4", why: "test" }, licenceIds: ["X"], mediaRightsBasis: "test" },
    },
  };
  const toolBytes = Buffer.from("#!/bin/sh\nexit 0\n", "utf8");
  const candidate = await createCandidate({ policy, files: [{ path: "bin/release-tool.sh", bytes: toolBytes, executable: true }] });
  try {
    const result = runVerifier(candidate.root);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).entries.map((entry) => [entry.path, entry.classification]), [
      ["bin/release-tool.sh", "repository-source"],
      [POLICY_PATH, "release-policy"],
    ]);
  } finally {
    await rm(candidate.root, { recursive: true, force: true });
  }
});

test("a candidate with Git history fails: a public candidate is one commit, so no private history can ride along", async () => {
  const candidate = await createCandidate({ policy: PASSING_POLICY, files: [] });
  try {
    assert.equal(runVerifier(candidate.root).status, 0, "one commit passes");
    execFileSync("git", ["-C", candidate.root, "-c", "user.name=Candidate Test", "-c", "user.email=candidate@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "a second commit"]);
    const result = runVerifier(candidate.root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Candidate must be a single commit with no history; it holds 2 commits/u);
  } finally {
    await rm(candidate.root, { recursive: true, force: true });
  }
});

/* PUBLIC REPLACEMENTS: the candidate's root AGENTS.md is the public file, classified as its source; the source path itself
   never ships, and a candidate without the replacement fails. */
const REPLACEMENT_POLICY = {
  ...PASSING_POLICY,
  classifications: { ...PASSING_POLICY.classifications, private: { disposition: "reject", reason: "private operating manual" } },
  rules: [
    ...PASSING_POLICY.rules,
    { id: "public-instructions", classification: "repository-source", match: { paths: ["docs/public/AGENTS.md"] } },
    { id: "private-instructions", classification: "private", match: { paths: ["AGENTS.md"] } },
  ],
  publicReplacements: [{ source: "docs/public/AGENTS.md", target: "AGENTS.md", why: "the contributor instructions" }],
};

test("a public replacement's target is classified as its source; a candidate without it, or with the source at its own path, fails", async () => {
  const manual = Buffer.from("# Working in this repository\n", "utf8");
  const good = await createCandidate({ policy: REPLACEMENT_POLICY, files: [{ path: "AGENTS.md", bytes: manual }] });
  const missing = await createCandidate({ policy: REPLACEMENT_POLICY, files: [] });
  const doubled = await createCandidate({ policy: REPLACEMENT_POLICY, files: [{ path: "AGENTS.md", bytes: manual }, { path: "docs/public/AGENTS.md", bytes: manual }] });
  try {
    const passed = runVerifier(good.root);
    assert.equal(passed.status, 0, passed.stderr);
    assert.deepEqual(JSON.parse(passed.stdout).entries.find((entry) => entry.path === "AGENTS.md"), {
      path: "AGENTS.md", gitMode: "100644", byteLength: manual.length, sha256: sha256(manual),
      classification: "repository-source", ruleId: "public-instructions", publishedFrom: "docs/public/AGENTS.md",
    });
    const absent = runVerifier(missing.root);
    assert.notEqual(absent.status, 0);
    assert.match(absent.stderr, /Public replacement is missing: AGENTS\.md \(from docs\/public\/AGENTS\.md\)/u);
    const twice = runVerifier(doubled.root);
    assert.notEqual(twice.status, 0);
    assert.match(twice.stderr, /public replacement source, published only at its target: docs\/public\/AGENTS\.md/u);
  } finally {
    for (const candidate of [good, missing, doubled]) await rm(candidate.root, { recursive: true, force: true });
  }
});
