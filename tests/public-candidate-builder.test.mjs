import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { gitBlobId } from "../scripts/release-licence-inventory.mjs";
import { privateWordDigest } from "../scripts/release-scrub.mjs";

// The release-time candidate builder, exercised end to end on throwaway
// repositories: it must copy only what the policy includes, from the pinned
// commit and never the work tree, refuse anything it cannot vouch for, and
// leave the source repository exactly as it found it.

const BUILDER = path.resolve("scripts/build-public-candidate.mjs");
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
const MIT_TEXT = "MIT License\n\nCopyright (c) 2026 Example Upstream\n\nPermission is hereby granted, free of charge...\n";
// Synthetic private-looking values are assembled at run time, so the release
// scrub does not report this test file for the strings it feeds the builder.
const HOME = ["", "home", ""].join("/");
const OATH = ["w", "t", "f"].join("");

function git(cwd, args) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd, env: GIT_ENV, encoding: "utf8" }).trim();
}

const POLICY = {
  schemaVersion: "public-release-tree-policy-v1",
  policyId: "test-candidate-policy",
  requiredPaths: ["docs/public-release-tree-policy.json"],
  excludedDependents: [],
  classifications: {
    "release-policy": { disposition: "include", licence: "test terms", basis: "written for this test" },
    "source": { disposition: "include", licence: "test terms", basis: "written for this test" },
    "licence-files": { disposition: "include", licence: "their own", basis: "written for this test" },
    "templates": { disposition: "include", licence: "MIT", licenceIds: ["MIT-Test"], basis: "an upstream template" },
    "licence-texts": { disposition: "include", licence: "each its own", basis: "upstream texts" },
    "generated": { disposition: "include", licence: "generated notices", basis: "written by the builder" },
    "private": { disposition: "reject", reason: "private test material" },
  },
  rules: [
    { id: "records", classification: "release-policy", match: { paths: ["docs/public-release-provenance.json", "docs/public-release-scrub.json", "docs/public-release-tree-policy.json"] } },
    { id: "scripts", classification: "source", match: { prefix: "scripts/", extensions: [".mjs"] } },
    { id: "src", classification: "source", match: { prefix: "src/", extensions: [".js", ".md"] } },
    { id: "licence-file", classification: "licence-files", match: { paths: ["LICENSE"] } },
    { id: "templates", classification: "templates", match: { paths: ["templates/a.json", "templates/b.json"] } },
    { id: "texts", classification: "licence-texts", match: { prefix: "third-party-licenses/", extensions: [".txt"] } },
    { id: "generated", classification: "generated", match: { paths: ["templates/LICENSES.md", "third-party-licenses/PROVENANCE.json"] } },
    { id: "private", classification: "private", match: { prefix: "private/" } },
  ],
};

function provenance({ holder = "Example Holder", textBlob = gitBlobId(Buffer.from(MIT_TEXT)), files = { "a.json": "upstream-a" } } = {}) {
  return {
    schema: "zerobandwidth-public-release-provenance/v1",
    copyrightHolder: { status: holder ? "recorded" : "pending-owner-decision", decision: "D1", value: holder, ...(holder ? { ownership: { status: "confirmed", confirmedAt: "2026-12-06" } } : {}) },
    licences: {
      "MIT-Test": { name: "MIT License (Example Upstream)", spdx: "MIT", osiApproved: true, text: "third-party-licenses/MIT-test.txt", upstreamGitBlob: textBlob },
    },
    templates: {
      families: {
        "upstream-a": {
          licence: "MIT-Test",
          upstream: { repository: "https://example.invalid/upstream", path: "templates/a.json", revision: "a".repeat(40) },
          relation: "API fork of the upstream template.",
          evidence: ["src/app.js:1"],
        },
      },
      files,
    },
    components: [],
    generated: { provenanceTable: "third-party-licenses/PROVENANCE.json", templateLicences: "templates/LICENSES.md" },
  };
}

const SCRUB = {
  schema: "zerobandwidth-public-release-scrub/v1",
  placeholderUsers: ["x"],
  rules: [
    { id: "home-folder-path", severity: "block", why: "test", pattern: "(?<![A-Za-z0-9._~-])/home/([A-Za-z0-9._-]+)", placeholderGroup: 1 },
    { id: "private-word", severity: "block", why: "test", privateWords: [{ label: "test login", sha256: privateWordDigest("examplelogin") }] },
    { id: "private-lan-address", severity: "block", why: "test", residue: "RFC1918 LAN address" },
    { id: "owner-quote-profanity", severity: "block", why: "test", pendingDecision: "D6", pattern: "\\bwtf\\b", flags: "i" },
  ],
  allowlist: [],
};

async function sourceRepository({ files = {}, policy = POLICY, prov = provenance(), scrub = SCRUB } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "zb-candidate-source-"));
  git(root, ["init", "--quiet", "--initial-branch=main"]);
  const tree = {
    "docs/public-release-tree-policy.json": `${JSON.stringify(policy, null, 2)}\n`,
    "docs/public-release-provenance.json": `${JSON.stringify(prov, null, 2)}\n`,
    "docs/public-release-scrub.json": `${JSON.stringify(scrub, null, 2)}\n`,
    "scripts/verify-public-release-tree.mjs": readFileSync("scripts/verify-public-release-tree.mjs"),
    "scripts/release-tree-policy.mjs": readFileSync("scripts/release-tree-policy.mjs"),
    "LICENSE": "Test licence text.\n",
    "third-party-licenses/MIT-test.txt": MIT_TEXT,
    "templates/a.json": "{\"1\": {\"class_type\": \"SaveImage\"}}\n",
    "src/app.js": "export const app = 1;\n",
    "src/README.md": "# Test app\n",
    "private/secret.txt": "private bytes\n",
    ...files,
  };
  for (const [name, bytes] of Object.entries(tree)) {
    if (bytes === null) continue;
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), bytes);
  }
  await chmod(path.join(root, "scripts/verify-public-release-tree.mjs"), 0o755);
  git(root, ["add", "--all"]);
  git(root, ["-c", "user.name=Source Test", "-c", "user.email=source@example.invalid", "commit", "--quiet", "-m", "source"]);
  return { root, head: git(root, ["rev-parse", "HEAD"]) };
}

async function placement() {
  const base = await mkdtemp(path.join(os.tmpdir(), "zb-candidate-out-"));
  return { base, out: path.join(base, "candidate"), report: path.join(base, "report") };
}

function runBuilder({ source, ref, out, report, extra = [] }) {
  return spawnSync(process.execPath, [BUILDER, "--source-repo", source, "--source-ref", ref, "--out", out, "--report", report,
    "--author", "Release Candidate Test <release-test@example.invalid>", ...extra], { encoding: "utf8", env: GIT_ENV });
}

function sourceState(root) {
  return {
    head: git(root, ["rev-parse", "HEAD"]),
    refs: git(root, ["for-each-ref", "--format=%(refname) %(objectname)"]),
    index: createHash("sha256").update(readFileSync(path.join(root, ".git", "index"))).digest("hex"),
    status: execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: root, env: { ...GIT_ENV, GIT_OPTIONAL_LOCKS: "0" }, encoding: "utf8" }),
  };
}

test("a clean pinned commit becomes a one-commit candidate of exactly the included files, read from the commit and not the work tree", async () => {
  const source = await sourceRepository();
  const where = await placement();
  try {
    // Work-tree noise the builder must never pick up.
    await writeFile(path.join(source.root, "src", "app.js"), "export const app = 'edited, uncommitted';\n");
    await writeFile(path.join(source.root, "src", "untracked.js"), "untracked\n");
    const before = sourceState(source.root);

    const result = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);

    assert.deepEqual(sourceState(source.root), before, "the source repository's HEAD, refs, index and status are unchanged");
    assert.equal(git(where.out, ["rev-list", "--count", "HEAD"]), "1");
    assert.equal(git(where.out, ["remote"]), "");
    assert.deepEqual(git(where.out, ["ls-files"]).split("\n").sort(), [
      "LICENSE",
      "docs/public-release-provenance.json",
      "docs/public-release-scrub.json",
      "docs/public-release-tree-policy.json",
      "scripts/release-tree-policy.mjs",
      "scripts/verify-public-release-tree.mjs",
      "src/README.md",
      "src/app.js",
      "templates/LICENSES.md",
      "templates/a.json",
      "third-party-licenses/MIT-test.txt",
      "third-party-licenses/PROVENANCE.json",
    ]);
    assert.equal(await readFile(path.join(where.out, "src", "app.js"), "utf8"), "export const app = 1;\n", "committed bytes, not the edited work tree");
    assert.equal(git(where.out, ["ls-files", "--stage", "scripts/verify-public-release-tree.mjs"]).split(" ")[0], "100755", "modes survive");
    assert.equal(existsSync(path.join(where.out, "private")), false);

    const summary = JSON.parse(await readFile(path.join(where.report, "summary.json"), "utf8"));
    assert.equal(summary.disposition, "pass");
    assert.equal(summary.candidate.verifier, "pass");
    const excluded = JSON.parse(await readFile(path.join(where.report, "excluded.json"), "utf8"));
    assert.deepEqual(excluded.map((entry) => entry.path), ["private/secret.txt"]);
    const inventory = JSON.parse(await readFile(path.join(where.report, "inventory.json"), "utf8"));
    assert.equal(inventory.disposition, "pass");
    assert.equal(inventory.candidate.trackedFileCount, 12);

    const table = JSON.parse(await readFile(path.join(where.out, "third-party-licenses", "PROVENANCE.json"), "utf8"));
    assert.equal(table.copyrightHolder, "Example Holder");
    assert.deepEqual(table.templates.map((row) => [row.path, row.licence]), [["templates/a.json", "MIT-Test"]]);
    assert.match(await readFile(path.join(where.out, "templates", "LICENSES.md"), "utf8"), /modified by Example Holder from templates\/a\.json/u);

    // Deterministic: the same commit and author give the same candidate commit.
    const again = await placement();
    try {
      assert.equal(runBuilder({ source: source.root, ref: source.head, ...again }).status, 0);
      assert.equal(git(again.out, ["rev-parse", "HEAD"]), git(where.out, ["rev-parse", "HEAD"]));
    } finally {
      await rm(again.base, { recursive: true, force: true });
    }
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("a scrub hit fails closed, names path and line, and leaves no candidate", async () => {
  const source = await sourceRepository({
    files: { "src/app.js": `export const app = 1;\n// keep\nconst cache = '${HOME}realperson/cache';\nconst login = 'examplelogin@box';\n` },
  });
  const where = await placement();
  try {
    const result = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /src\/app\.js:3 home-folder-path/u);
    assert.match(result.stdout, /src\/app\.js:4 private-word/u);
    assert.doesNotMatch(result.stdout + result.stderr, /realperson|examplelogin/u, "a report never repeats what it found");
    assert.equal(existsSync(where.out), false);
    const scrub = JSON.parse(await readFile(path.join(where.report, "scrub.json"), "utf8"));
    assert.deepEqual(scrub.hits.map((hit) => `${hit.path}:${hit.line} ${hit.rule}`), ["src/app.js:3 home-folder-path", "src/app.js:4 private-word"]);
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("an exact allowlist entry exempts its line only while the file keeps those bytes", async () => {
  const appBytes = `export const app = 1;\nconst fixture = '${["192", "168", "77", "10"].join(".")}';\n`;
  const exact = { path: "src/app.js", line: 2, rule: "private-lan-address", disposition: "false-positive", reason: "fixture address", sha256: createHash("sha256").update(appBytes).digest("hex") };
  const exempt = await sourceRepository({ files: { "src/app.js": appBytes }, scrub: { ...SCRUB, allowlist: [exact] } });
  const stale = await sourceRepository({ files: { "src/app.js": appBytes }, scrub: { ...SCRUB, allowlist: [{ ...exact, sha256: "0".repeat(64) }] } });
  const first = await placement();
  const second = await placement();
  try {
    assert.equal(runBuilder({ source: exempt.root, ref: exempt.head, ...first }).status, 0);
    const result = runBuilder({ source: stale.root, ref: stale.head, ...second });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Allowlist entry src\/app\.js:2 private-lan-address is stale/u);
    assert.match(result.stdout, /src\/app\.js:2 private-lan-address/u);
  } finally {
    for (const item of [exempt.root, stale.root, first.base, second.base]) await rm(item, { recursive: true, force: true });
  }
});

test("an unclassified path, a template without provenance or a changed licence text fails the build", async () => {
  const cases = [
    [{ files: { "src/tool.bin": "?" } }, /unclassified: src\/tool\.bin is unclassified/u],
    [{ files: { "templates/b.json": "{}\n" } }, /unmapped-template: templates\/b\.json has no provenance row/u],
    [{ prov: provenance({ textBlob: "f".repeat(40) }) }, /licence-text-drift: third-party-licenses\/MIT-test\.txt is not the recorded upstream text/u],
  ];
  for (const [options, expected] of cases) {
    const source = await sourceRepository(options);
    const where = await placement();
    try {
      const result = runBuilder({ source: source.root, ref: source.head, ...where });
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stdout, expected);
      assert.equal(existsSync(where.out), false);
    } finally {
      await rm(source.root, { recursive: true, force: true });
      await rm(where.base, { recursive: true, force: true });
    }
  }
});

test("media without a rights basis, weight-sized tensors, databases, LFS pointers and submodules fail the build", async () => {
  // "source" records a licence and a basis but no media rights basis.
  const policy = structuredClone(POLICY);
  policy.rules.push({ id: "assets", classification: "source", match: { prefix: "assets/" } });
  const source = await sourceRepository({
    policy,
    files: {
      "assets/logo.png": "not really a picture\n",
      "assets/model.safetensors": Buffer.alloc(1024 * 1024 + 1),
      "assets/state.db": "SQLite format 3\n",
      "assets/large.bin": `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 4096\n`,
    },
  });
  // A gitlink, as a submodule records it, without fetching anything.
  git(source.root, ["update-index", "--add", "--cacheinfo", `160000,${source.head},assets/vendor`]);
  git(source.root, ["-c", "user.name=Source Test", "-c", "user.email=source@example.invalid", "commit", "--quiet", "-m", "gitlink"]);
  const where = await placement();
  try {
    const result = runBuilder({ source: source.root, ref: git(source.root, ["rev-parse", "HEAD"]), ...where });
    assert.equal(result.status, 1, result.stdout);
    for (const expected of [
      /FAIL media-without-rights: assets\/logo\.png is media/u,
      /FAIL model-weights: assets\/model\.safetensors looks like model weights/u,
      /FAIL runtime-data: assets\/state\.db is a database file/u,
      /FAIL lfs-pointer: assets\/large\.bin is a Git LFS pointer/u,
      /FAIL submodule: assets\/vendor is a submodule/u,
    ]) assert.match(result.stdout, expected);
    assert.equal(existsSync(where.out), false);
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("pending owner decisions block a release; --dry-run writes a marked candidate and still exits non-zero", async () => {
  const source = await sourceRepository({ prov: provenance({ holder: null }), files: { "src/notes.md": `# Notes\n\nShe said: ${OATH}.\n` } });
  const release = await placement();
  const dry = await placement();
  try {
    const blocked = runBuilder({ source: source.root, ref: source.head, ...release });
    assert.equal(blocked.status, 2, blocked.stdout);
    assert.match(blocked.stdout, /PENDING D1/u);
    assert.match(blocked.stdout, /PENDING D6: 1 owner-quote-profanity findings/u);
    assert.equal(existsSync(release.out), false);

    const preview = runBuilder({ source: source.root, ref: source.head, ...dry, extra: ["--dry-run"] });
    assert.equal(preview.status, 2, preview.stdout);
    assert.match(git(dry.out, ["log", "-1", "--format=%s"]), /^DRY RUN, not a release candidate/u);
    assert.match(await readFile(path.join(dry.out, "templates", "LICENSES.md"), "utf8"), /pending owner decision D1/u);
  } finally {
    for (const item of [source.root, release.base, dry.base]) await rm(item, { recursive: true, force: true });
  }
});

test("the builder refuses an output inside the source tree, a branch name, and a tracked symbolic link", async () => {
  const source = await sourceRepository();
  const where = await placement();
  try {
    const inside = runBuilder({ source: source.root, ref: source.head, out: path.join(source.root, "candidate"), report: where.report });
    assert.equal(inside.status, 1);
    assert.match(inside.stderr, /--out must be outside the source repository/u);
    assert.equal(existsSync(path.join(source.root, "candidate")), false);

    const branch = runBuilder({ source: source.root, ref: "main", ...where });
    assert.equal(branch.status, 1);
    assert.match(branch.stderr, /--source-ref must be a full 40-hex commit id/u);

    // Any other Git worktree is refused too, not only the source repository.
    const other = await mkdtemp(path.join(os.tmpdir(), "zb-candidate-other-repo-"));
    try {
      git(other, ["init", "--quiet"]);
      const elsewhere = runBuilder({ source: source.root, ref: source.head, out: path.join(other, "candidate"), report: where.report });
      assert.equal(elsewhere.status, 1);
      assert.match(elsewhere.stderr, /--out must be outside any Git worktree/u);
      assert.equal(existsSync(path.join(other, "candidate")), false);
    } finally {
      await rm(other, { recursive: true, force: true });
    }

    // One run's reports never mix with another's.
    await mkdir(where.report, { recursive: true });
    await writeFile(path.join(where.report, "summary.json"), "{}\n");
    const reused = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(reused.status, 1);
    assert.match(reused.stderr, /--report must be empty or absent/u);
    assert.equal(existsSync(where.out), false);
    await rm(where.report, { recursive: true, force: true });

    await symlink("app.js", path.join(source.root, "src", "link.js"));
    git(source.root, ["add", "src/link.js"]);
    git(source.root, ["-c", "user.name=Source Test", "-c", "user.email=source@example.invalid", "commit", "--quiet", "-m", "link"]);
    const linked = runBuilder({ source: source.root, ref: git(source.root, ["rev-parse", "HEAD"]), ...where });
    assert.equal(linked.status, 1);
    assert.match(linked.stdout, /src\/link\.js is a symbolic link/u);
    assert.equal(existsSync(where.out), false);
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("a container definition that would give an image the owner's private state fails the build; a .dockerignore that excludes it does not", async () => {
  const policy = structuredClone(POLICY);
  policy.rules.push({ id: "containers", classification: "source", match: { prefix: "deploy/" } });
  const source = await sourceRepository({
    policy,
    files: {
      "deploy/Dockerfile": "FROM node:22\nCOPY . /app\nCOPY data/ /app/data/\nCOPY .env.local /app/.env.local\n",
      "deploy/compose.yaml": "services:\n  studio:\n    volumes:\n      - /home/someone/.local/share/zerobandwidth:/state\n",
      "deploy/.dockerignore": "data/\n.env*\n.git\n",
    },
  });
  const where = await placement();
  try {
    const result = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /FAIL container-private-state: deploy\/Dockerfile:3 gives a container image the runtime data folder/u);
    assert.match(result.stdout, /FAIL container-private-state: deploy\/Dockerfile:4 gives a container image an environment file/u);
    assert.match(result.stdout, /FAIL container-private-state: deploy\/compose\.yaml:4 gives a container image a machine data root/u);
    assert.doesNotMatch(result.stdout, /container-private-state: deploy\/\.dockerignore/u, "excluding private state is the safeguard, not a leak");
    assert.doesNotMatch(result.stdout, /container-private-state: deploy\/Dockerfile:2/u, "copying the public tree itself is fine");
    assert.equal(existsSync(where.out), false);
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

/* PUBLIC REPLACEMENTS (owner, 2026-12-01): the private root AGENTS.md stays private, and a public candidate carries the
   contributor instructions written in docs/public/AGENTS.md at the root instead. */
function replacementPolicy(replacements) {
  const policy = structuredClone(POLICY);
  policy.rules.push({ id: "public-instructions", classification: "source", match: { paths: ["docs/public/AGENTS.md"] } });
  policy.rules.push({ id: "private-root-instructions", classification: "private", match: { paths: ["AGENTS.md"] } });
  policy.publicReplacements = replacements;
  return policy;
}
const PRIVATE_MANUAL = "# Private operating manual\n\nPRIVATE-OPERATING-MARKER: this text must never leave the private repository.\n";
const PUBLIC_MANUAL = "# Working in this repository\n\nInstructions for contributors and their coding agents.\n";

test("a public replacement lands at its target with the public bytes, and the private original never appears in the candidate", async () => {
  const source = await sourceRepository({
    policy: replacementPolicy([{ source: "docs/public/AGENTS.md", target: "AGENTS.md", why: "the contributor instructions" }]),
    files: { "AGENTS.md": PRIVATE_MANUAL, "docs/public/AGENTS.md": PUBLIC_MANUAL },
  });
  const where = await placement();
  try {
    const result = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const tracked = git(where.out, ["ls-files"]).split("\n");
    assert.ok(tracked.includes("AGENTS.md"), "the public instructions are at the root");
    assert.equal(tracked.includes("docs/public/AGENTS.md"), false, "the source is published only at its target");
    assert.equal(await readFile(path.join(where.out, "AGENTS.md"), "utf8"), PUBLIC_MANUAL);
    assert.equal(git(where.out, ["rev-parse", "HEAD:AGENTS.md"]), git(source.root, ["rev-parse", "HEAD:docs/public/AGENTS.md"]), "the exact public blob");
    const grep = spawnSync("git", ["-C", where.out, "grep", "-l", "PRIVATE-OPERATING-MARKER"], { encoding: "utf8", env: GIT_ENV });
    assert.equal(grep.status, 1, `no candidate file carries the private manual: ${grep.stdout}`);

    const excluded = JSON.parse(await readFile(path.join(where.report, "excluded.json"), "utf8"));
    assert.ok(excluded.some((entry) => entry.path === "AGENTS.md"), "the private original is reported as excluded");
    const summary = JSON.parse(await readFile(path.join(where.report, "summary.json"), "utf8"));
    assert.deepEqual(summary.publicReplacements, [{ source: "docs/public/AGENTS.md", target: "AGENTS.md" }]);
    const inventory = JSON.parse(await readFile(path.join(where.report, "inventory.json"), "utf8"));
    const entry = inventory.entries.find((row) => row.path === "AGENTS.md");
    assert.deepEqual([entry.classification, entry.ruleId, entry.publishedFrom], ["source", "public-instructions", "docs/public/AGENTS.md"]);
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("a public replacement fails closed: a target the policy does not reject, a source it does not include, or a source not tracked", async () => {
  const cases = [
    [[{ source: "docs/public/AGENTS.md", target: "NOTES.md", why: "test" }], { stream: "stderr", expected: /target NOTES\.md is unclassified by the policy; a public replacement may only stand in for a path the policy rejects/u }],
    [[{ source: "docs/public/AGENTS.md", target: "src/README.md", why: "test" }], { stream: "stderr", expected: /target src\/README\.md is included by the policy; a public replacement may only stand in for a path the policy rejects/u }],
    [[{ source: "private/secret.txt", target: "AGENTS.md", why: "test" }], { stream: "stderr", expected: /source private\/secret\.txt is rejected by the policy; a public replacement's source must be a path the policy includes/u }],
    [[{ source: "docs/public/AGENTS.md", target: "AGENTS.md", why: "test" }], { stream: "stdout", expected: /FAIL replacement-source-missing: Public replacement source docs\/public\/AGENTS\.md for AGENTS\.md is not tracked/u, withoutSource: true }],
  ];
  for (const [replacements, { stream, expected, withoutSource }] of cases) {
    const source = await sourceRepository({
      policy: replacementPolicy(replacements),
      files: { "AGENTS.md": PRIVATE_MANUAL, "docs/public/AGENTS.md": withoutSource ? null : PUBLIC_MANUAL },
    });
    const where = await placement();
    try {
      const result = runBuilder({ source: source.root, ref: source.head, ...where });
      assert.equal(result.status, 1, `${JSON.stringify(replacements)}\n${result.stdout}\n${result.stderr}`);
      assert.match(result[stream], expected);
      assert.equal(existsSync(where.out), false, "no candidate is left behind");
    } finally {
      await rm(source.root, { recursive: true, force: true });
      await rm(where.base, { recursive: true, force: true });
    }
  }
});

/* COMMUNITY FILES (2026-12-06): the official repository owns README, the security policy, the issue forms and the rest of
   COMMUNITY_OWNED (scripts/prepare-official-release.mjs), and its release step refuses a candidate that would change one.
   The builder therefore refuses a candidate that carries one, unless the policy names it as an addition the official
   repository does not hold yet. Break: drop `checkCommunityPaths` from build() and the first case exits 0. */
function communityPolicy({ includeReadme, additions }) {
  const policy = structuredClone(POLICY);
  policy.rules.push({ id: "forms", classification: "source", match: { prefix: ".github/ISSUE_TEMPLATE/", extensions: [".yml"] } });
  policy.rules.push({ id: "readme", classification: includeReadme ? "source" : "private", match: { paths: ["README.md"] } });
  if (additions) policy.communityAdditions = additions;
  return policy;
}

test("a community file the official repository owns stops the build unless rejected, or named as an addition it does not hold yet", async () => {
  const files = { "README.md": "# Development readme\n", ".github/ISSUE_TEMPLATE/new-form.yml": "name: New form\n" };
  const cases = [
    { policy: communityPolicy({ includeReadme: true }), status: 1, expected: [/FAIL community-owned: README\.md is a community file the official repository owns/u, /FAIL community-owned: \.github\/ISSUE_TEMPLATE\/new-form\.yml/u] },
    { policy: communityPolicy({ includeReadme: false, additions: [{ path: "src/app.js", why: "test" }, { path: ".github/ISSUE_TEMPLATE/new-form.yml", why: "a form the official repository lacks" }] }), status: 1, expected: [/FAIL policy-community-additions: communityAdditions names src\/app\.js, which is not a community-owned path/u] },
    { policy: communityPolicy({ includeReadme: false, additions: [{ path: ".github/ISSUE_TEMPLATE/new-form.yml", why: "a form the official repository lacks" }] }), status: 0, expected: [] },
  ];
  for (const { policy, status, expected } of cases) {
    const source = await sourceRepository({ policy, files });
    const where = await placement();
    try {
      const result = runBuilder({ source: source.root, ref: source.head, ...where });
      assert.equal(result.status, status, `${result.stdout}\n${result.stderr}`);
      for (const pattern of expected) assert.match(result.stdout, pattern);
      if (status === 0) {
        const tracked = git(where.out, ["ls-files"]).split("\n");
        assert.ok(tracked.includes(".github/ISSUE_TEMPLATE/new-form.yml"), "the named addition ships");
        assert.equal(tracked.includes("README.md"), false, "the development README stays private");
      } else {
        assert.equal(existsSync(where.out), false, "no candidate is left behind");
      }
    } finally {
      await rm(source.root, { recursive: true, force: true });
      await rm(where.base, { recursive: true, force: true });
    }
  }
});

test("a restriction is reported on every summary and never blocks; a flag still blocks", async () => {
  const { checkPolicyRecords } = await import("../scripts/build-public-candidate.mjs");
  const classified = { included: [{ path: "templates/a.json", classification: "ltx" }, { path: "media/x.jpg", classification: "media" }], rejected: [] };
  const source = (ltx) => ({
    excludedDependents: [],
    classifications: {
      ltx: { disposition: "include", licence: "Vendor terms", basis: "Separate files.", ...ltx },
      media: { disposition: "include", licence: "CC0-1.0", basis: "Generated." },
    },
  });
  const restricted = checkPolicyRecords(source({ restriction: { decision: "D4", why: "Item 20 is unresolved." } }), null, classified);
  assert.deepEqual(restricted.errors, []);
  assert.deepEqual(restricted.pending, []);
  assert.deepEqual(restricted.restrictions.map((item) => [item.code, item.decision, item.classification, item.count]), [["unresolved-restriction", "D4", "ltx", 1]]);
  // The same question recorded as an open flag blocks: a restriction is only for decided classes.
  const flagged = checkPolicyRecords(source({ flag: { decision: "D4", why: "Item 20 is unresolved." } }), null, classified);
  assert.deepEqual(flagged.pending.map((item) => [item.code, item.decision]), [["flagged-class", "D4"]]);
  assert.deepEqual(flagged.restrictions, []);
  // A restriction without its reason is a policy error, not a silent pass.
  assert.deepEqual(checkPolicyRecords(source({ restriction: { decision: "D4" } }), null, classified).errors.map((item) => item.code), ["policy-restriction"]);
});

/* THE PUBLISHED POLICY IS SANITIZED (owner, 2026-12-12): the development policy names every withheld path in its rules
   and reasons and records the owner's open questions, so a candidate publishes, at the same path, a policy generated
   from it with only what its own verifier needs. Break: publish policyBlob.bytes instead of publicPolicyBytes in build()
   and the first test fails on the withheld path; drop checkPublicPolicy and the mutation test fails. */
const WITHHELD_REASON = "Private notes kept for the inquiry with the upstream vendor, never published anywhere.";
function sanitizingPolicy() {
  const policy = replacementPolicy([{ source: "docs/public/AGENTS.md", target: "AGENTS.md", why: "the contributor instructions, which a public tree carries" }]);
  policy.classifications.private = { disposition: "reject", reason: WITHHELD_REASON };
  policy.rules.push({ id: "withheld-notes", classification: "private", match: { paths: ["notes/vendor-inquiry-draft.md"] } });
  policy.rules.find((rule) => rule.id === "templates").match.paths.push("templates/withheld-graph.json");
  policy.pendingOwnerDecisions = { D9: "Awaiting the vendor's answer to our inquiry." };
  return policy;
}

test("a candidate publishes a sanitized policy: no withheld path, no reason or record of the development policy, and its verifier passes", async () => {
  const policy = sanitizingPolicy();
  const source = await sourceRepository({ policy, files: { "AGENTS.md": PRIVATE_MANUAL, "docs/public/AGENTS.md": PUBLIC_MANUAL, "notes/vendor-inquiry-draft.md": "draft\n" } });
  const where = await placement();
  try {
    const result = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const bytes = await readFile(path.join(where.out, "docs", "public-release-tree-policy.json"));
    const text = bytes.toString("utf8");
    const published = JSON.parse(text);
    assert.notEqual(text, `${JSON.stringify(policy, null, 2)}\n`, "the development policy is not what ships");
    for (const withheld of ["private/secret.txt", "private/", "notes/vendor-inquiry-draft.md", "templates/withheld-graph.json", "templates/b.json"]) {
      assert.equal(text.includes(withheld), false, `${withheld} is not named`);
    }
    for (const prose of [WITHHELD_REASON, "inquiry", "Awaiting", "written for this test", "the contributor instructions, which a public tree carries"]) {
      assert.equal(text.includes(prose), false, `"${prose}" is not carried`);
    }
    assert.deepEqual(Object.keys(published).sort(), ["about", "classifications", "policyId", "publicReplacements", "requiredPaths", "rules", "sanitizedFrom", "schemaVersion"]);
    assert.equal(published.policyId, "test-candidate-policy-public");
    assert.equal(published.sanitizedFrom.sha256, createHash("sha256").update(readFileSync(path.join(source.root, "docs", "public-release-tree-policy.json"))).digest("hex"));
    assert.deepEqual(published.rules.find((rule) => rule.id === "templates").match.paths, ["templates/a.json"], "an exact rule keeps only its published paths");
    assert.deepEqual(published.rules.map((rule) => rule.id).filter((id) => id === "private" || id === "withheld-notes" || id === "private-root-instructions"), []);
    assert.deepEqual(published.rules.find((rule) => rule.id === "public-replacement-targets").match.paths, ["AGENTS.md"]);
    assert.deepEqual(published.publicReplacements.map(({ source: from, target }) => [from, target]), [["docs/public/AGENTS.md", "AGENTS.md"]]);
    for (const classification of Object.values(published.classifications)) assert.deepEqual(Object.keys(classification).filter((key) => key !== "disposition" && key !== "reason"), []);

    const summary = JSON.parse(await readFile(path.join(where.report, "summary.json"), "utf8"));
    assert.equal(summary.candidate.verifier, "pass", "the candidate's own verifier passes with the sanitized policy");
    assert.equal(summary.publicPolicy.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.deepEqual(await readFile(path.join(where.report, "public-policy.json")), bytes, "the report keeps the published bytes");
    const inventory = JSON.parse(await readFile(path.join(where.report, "inventory.json"), "utf8"));
    assert.equal(inventory.policy.sha256, summary.publicPolicy.sha256);
    assert.deepEqual(inventory.entries.find((row) => row.path === "AGENTS.md").publishedFrom, "docs/public/AGENTS.md");
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("the public policy check refuses a withheld path, copied prose, a record, a decision term or a changed classification", async () => {
  const { publicPolicy, checkPublicPolicy, PUBLIC_POLICY_TEXT } = await import("../scripts/build-public-candidate.mjs");
  const { normalizePolicy } = await import("../scripts/release-tree-policy.mjs");
  const policySource = sanitizingPolicy();
  const fullPolicy = normalizePolicy(policySource, "docs/public-release-tree-policy.json");
  const candidatePaths = ["AGENTS.md", "LICENSE", "docs/public-release-provenance.json", "docs/public-release-scrub.json", "docs/public-release-tree-policy.json",
    "scripts/release-tree-policy.mjs", "scripts/verify-public-release-tree.mjs", "src/app.js", "templates/a.json"];
  const rejectedPaths = ["AGENTS.md", "notes/vendor-inquiry-draft.md", "private/secret.txt"];
  const base = publicPolicy({ policySource, policy: fullPolicy, policyPath: "docs/public-release-tree-policy.json", policySha256: "0".repeat(64), candidatePaths });
  const check = (value) => checkPublicPolicy({ bytes: Buffer.from(JSON.stringify(value, null, 2)), policySource, fullPolicy, policyPath: "docs/public-release-tree-policy.json", candidatePaths, rejectedPaths })
    .map((item) => item.message);
  assert.deepEqual(check(base), []);

  const leakyRule = structuredClone(base);
  leakyRule.rules.find((rule) => rule.id === "templates").match.paths.push("notes/vendor-inquiry-draft.md");
  assert.ok(check(leakyRule).some((message) => /names notes\/vendor-inquiry-draft\.md, which the candidate does not publish/u.test(message)));
  assert.ok(check(leakyRule).some((message) => /names the withheld path notes\/vendor-inquiry-draft\.md/u.test(message)));

  const copiedReason = structuredClone(base);
  copiedReason.classifications["held-in-development-repository"].reason = WITHHELD_REASON;
  assert.ok(check(copiedReason).some((message) => /carries a reason that is not the builder's own/u.test(message)));
  assert.ok(check(copiedReason).some((message) => /carries text of the development policy/u.test(message)));

  const withRecords = { ...structuredClone(base), pendingOwnerDecisions: policySource.pendingOwnerDecisions };
  assert.ok(check(withRecords).some((message) => /carries policy\.pendingOwnerDecisions/u.test(message)));

  const deniedTerm = structuredClone(base);
  deniedTerm.rules.find((rule) => rule.id === "src").id = "src-lightricks-inquiry";
  assert.ok(check(deniedTerm).some((message) => /carries "lightricks"/u.test(message)));

  const widened = structuredClone(base);
  widened.rules = widened.rules.filter((rule) => rule.id !== "templates");
  assert.ok(check(widened).some((message) => /classifies templates\/a\.json as Tracked candidate path is unclassified/u.test(message)));

  const strayPrefix = structuredClone(base);
  strayPrefix.rules.push({ id: "stray", classification: "source", match: { prefix: "lib/hidden/" } });
  assert.ok(check(strayPrefix).some((message) => /prefix lib\/hidden\/, under which the candidate publishes nothing/u.test(message)));

  assert.equal(base.about, PUBLIC_POLICY_TEXT.about);
});

/* The provenance record keeps the holder's ownership record and the owner's notes; a candidate publishes only its public
   form (owner, 2026-12-12: keep the licensing analysis and the assignment records private). The record's private texts
   are written here as plain test prose: none names a machine, a login or an address. */
const HOLDER_RECORD = "A consolidated assignment and declarations document was prepared for the owner's signature; it is kept outside Git because it carries personal details.";
const HOLDER_WHY = "Owner decision D1: the holder is named, and the release stays blocked until the owner confirms the signed transfer.";
const LICENCE_NOTE = "Question for counsel: whether the upstream's attribution clause reaches the generated notices.";
function recordedProvenance() {
  const prov = provenance();
  prov.copyrightHolder = { ...prov.copyrightHolder, why: HOLDER_WHY, ownership: { ...prov.copyrightHolder.ownership, record: HOLDER_RECORD } };
  prov.licences["MIT-Test"].note = LICENCE_NOTE;
  prov.licences["Unused-Test"] = { name: "An unused licence whose text this tree does not carry", spdx: null, osiApproved: false, text: "third-party-licenses/unused.txt" };
  return prov;
}
function noticePolicy() {
  const policy = structuredClone(POLICY);
  policy.rules.find((rule) => rule.id === "licence-file").match.paths.push("NOTICE");
  return policy;
}

test("a candidate publishes the public provenance: the holder NOTICE states and the licences used, never the holder's record or a note", async () => {
  const prov = recordedProvenance();
  const source = await sourceRepository({ policy: noticePolicy(), prov, files: { NOTICE: "Test app\nCopyright (C) 2026 Example Holder\n" } });
  const where = await placement();
  try {
    const result = runBuilder({ source: source.root, ref: source.head, ...where });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const bytes = await readFile(path.join(where.out, "docs", "public-release-provenance.json"));
    const text = bytes.toString("utf8");
    const published = JSON.parse(text);
    assert.deepEqual(Object.keys(published).sort(), ["about", "copyrightHolder", "licences", "notices", "sanitizedFrom", "schema"]);
    assert.equal(published.copyrightHolder, "Example Holder");
    assert.deepEqual(published.licences, { "MIT-Test": { name: "MIT License (Example Upstream)", spdx: "MIT", text: "third-party-licenses/MIT-test.txt", upstream: null } });
    assert.deepEqual(published.notices, ["LICENSE", "NOTICE", "third-party-licenses/PROVENANCE.json", "templates/LICENSES.md"]);
    assert.equal(published.sanitizedFrom.sha256, createHash("sha256").update(readFileSync(path.join(source.root, "docs", "public-release-provenance.json"))).digest("hex"));
    for (const prose of [HOLDER_RECORD, HOLDER_WHY, LICENCE_NOTE, "D1", "signature", "counsel", "Unused-Test", "confirmedAt"]) {
      assert.equal(text.includes(prose), false, `"${prose}" is not carried`);
    }
    const summary = JSON.parse(await readFile(path.join(where.report, "summary.json"), "utf8"));
    assert.equal(summary.publicProvenance.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.deepEqual(await readFile(path.join(where.report, "public-provenance.json")), bytes, "the report keeps the published bytes");
    const grep = spawnSync("git", ["-C", where.out, "grep", "-l", "-F", "kept outside Git because it carries personal details"], { encoding: "utf8", env: GIT_ENV });
    assert.equal(grep.status, 1, `no candidate file carries the holder's record: ${grep.stdout}`);
  } finally {
    await rm(source.root, { recursive: true, force: true });
    await rm(where.base, { recursive: true, force: true });
  }
});

test("the public provenance check refuses the holder's record, a note, an extra field, a decision term or a holder NOTICE does not state", async () => {
  const { publicProvenance, checkPublicProvenance, holderRecordFindings, PUBLIC_PROVENANCE_TEXT } = await import("../scripts/build-public-candidate.mjs");
  const prov = recordedProvenance();
  const candidatePaths = ["LICENSE", "NOTICE", "docs/public-release-provenance.json", "third-party-licenses/MIT-test.txt", "third-party-licenses/PROVENANCE.json"];
  const noticeText = "Copyright (C) 2026 Example Holder\n";
  const base = publicProvenance({ provenance: prov, provenanceSha256: "0".repeat(64), candidatePaths, noticeText });
  const check = (value, notice = noticeText) => checkPublicProvenance({ bytes: Buffer.from(JSON.stringify(value, null, 2)), provenance: prov, candidatePaths, noticeText: notice })
    .map((item) => item.message);
  assert.deepEqual(check(base), []);
  assert.equal(base.about, PUBLIC_PROVENANCE_TEXT.about);

  const withRecord = { ...structuredClone(base), copyrightHolderRecord: prov.copyrightHolder };
  assert.ok(check(withRecord).some((message) => /carries provenance\.copyrightHolderRecord/u.test(message)));
  assert.ok(check(withRecord).some((message) => /carries the copyright holder's record/u.test(message)));
  assert.ok(check(withRecord).some((message) => /carries text of the provenance record/u.test(message)));

  const withNote = structuredClone(base);
  withNote.licences["MIT-Test"].note = LICENCE_NOTE;
  assert.ok(check(withNote).some((message) => /carries licences\.MIT-Test\.note/u.test(message)));
  assert.ok(check(withNote).some((message) => /carries "(?:question|counsel)"/iu.test(message)));

  const decisionWords = structuredClone(base);
  decisionWords.notices.push("Awaiting the owner's signature (D1)");
  assert.ok(check(decisionWords).some((message) => /carries "awaiting"/iu.test(message)));
  assert.ok(check(decisionWords).some((message) => /owner decision id "D1"/u.test(message)));
  assert.ok(check(decisionWords).some((message) => /names the notice Awaiting/u.test(message)));

  assert.ok(check(base, "Copyright (C) 2026 Someone Else\n").some((message) => /holder other than the one NOTICE states/u.test(message)));
  const otherText = structuredClone(base);
  otherText.licences["MIT-Test"].text = "third-party-licenses/elsewhere.txt";
  assert.ok(check(otherText).some((message) => /licences\.MIT-Test\.text differs from the record/u.test(message)));

  assert.deepEqual(holderRecordFindings("templates/LICENSES.md", Buffer.from("Licensed by Example Holder.\n"), prov), []);
  assert.equal(holderRecordFindings("templates/LICENSES.md", Buffer.from(`Note: ${HOLDER_RECORD}\n`), prov).length, 1);
});
