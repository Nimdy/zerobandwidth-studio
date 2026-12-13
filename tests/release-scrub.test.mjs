import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAllowlist, loadScrubConfig, privateWordDigest, scanBytes, sha256Hex } from "../scripts/release-scrub.mjs";

// The release scrub on synthetic bytes. Private words are configured by digest,
// so neither this file nor the shipped configuration spells one.

const CONFIG = loadScrubConfig({
  schema: "zerobandwidth-public-release-scrub/v1",
  placeholderUsers: ["x", "you"],
  rules: [
    { id: "home-folder-path", severity: "block", why: "t", pattern: "(?<![A-Za-z0-9._~-])/home/([A-Za-z0-9._-]+)", placeholderGroup: 1 },
    { id: "private-word", severity: "block", why: "t", privateWords: [{ label: "test login", sha256: privateWordDigest("Examplelogin") }] },
    { id: "private-lan-address", severity: "block", why: "t", residue: "RFC1918 LAN address" },
    { id: "remote-login-target", severity: "block", why: "t", residue: "hard-coded remote login target" },
    { id: "alias", severity: "report", why: "t", pattern: "\\bexample-alias\\b" },
  ],
  allowlist: [],
});

const lines = (hits) => hits.map((hit) => `${hit.line} ${hit.rule}`);
// Synthetic private-looking values are assembled at run time, so the release
// scrub does not report this test file for the strings it feeds the scanner.
const HOME = ["", "home", ""].join("/");
const address = (...octets) => octets.join(".");

const RAW = {
  schema: "zerobandwidth-public-release-scrub/v1",
  rules: [{ id: "private-lan-address", severity: "block", why: "t", residue: "RFC1918 LAN address" }],
};

test("each hit names its line and rule; a pattern that opens on the previous newline reports its own line", () => {
  const version = address(10, 4, 0, 35);
  const text = `first\nSPARK_HOST='examplelogin@box'\nthird ${HOME}x/ok ${HOME}real/no\nversion==${version} but ${version} alone\n`;
  assert.deepEqual(lines(scanBytes("a.sh", Buffer.from(text), CONFIG)), [
    "2 private-word",
    "2 remote-login-target",
    "3 home-folder-path",
    "4 private-lan-address",
  ]);
});

test("private words match whole alphanumeric runs case-insensitively, wherever they sit", () => {
  const scan = (text) => lines(scanBytes("a.md", Buffer.from(text), CONFIG));
  assert.deepEqual(scan("EXAMPLELOGIN ALL=(root)"), ["1 private-word"]);
  assert.deepEqual(scan("/tmp/claude-1000/-home-examplelogin-projects/x"), ["1 private-word"]);
  assert.deepEqual(scan("examplelogins and myexamplelogin are other words"), []);
});

test("binary bytes are left to the builder's structural checks", () => {
  assert.deepEqual(scanBytes("a.bin", Buffer.from([0x00, 0x2f, 0x68, 0x6f, 0x6d, 0x65]), CONFIG), []);
});

test("a source file holding a NUL byte is still read; only a binary format is left unread", () => {
  // lib/projects/project-song.ts carries a literal NUL inside a regular
  // expression. A NUL alone must never make a source file pass unread.
  const source = Buffer.concat([
    Buffer.from("const unsafe = /[\\\\/"),
    Buffer.from([0x00]),
    Buffer.from(`-\\x1f]/;\nconst cache = '${HOME}real/cache';\n`),
  ]);
  assert.deepEqual(lines(scanBytes("lib/song.ts", source, CONFIG)), ["2 home-folder-path"]);
  assert.deepEqual(lines(scanBytes("docs/notes", source, CONFIG)), ["2 home-folder-path"], "no extension is no excuse either");
  assert.deepEqual(scanBytes("media/clip.mp4", source, CONFIG), [], "a binary format with binary bytes stays with the structural checks");
});

test("an exemption needs the exact path, line, rule and file bytes; anything else is stale or unexempted", () => {
  const bytes = Buffer.from(`ok\nreach ${address(192, 168, 9, 9)}\n`);
  const hits = scanBytes("f.txt", bytes, CONFIG);
  const entry = { path: "f.txt", line: 2, rule: "private-lan-address", sha256: sha256Hex(bytes), disposition: "false-positive", reason: "fixture" };
  const withEntry = (allowlist) => loadScrubConfig({ ...structuredClone(RAW), allowlist });
  const exact = applyAllowlist(hits, withEntry([entry]), new Map([["f.txt", sha256Hex(bytes)]]));
  assert.deepEqual([exact.unexempted.length, exact.exempted.length, exact.stale.length], [0, 1, 0]);
  const otherLine = applyAllowlist(hits, withEntry([{ ...entry, line: 1 }]), new Map([["f.txt", sha256Hex(bytes)]]));
  assert.deepEqual([otherLine.unexempted.length, otherLine.stale.map((item) => item.why)], [1, ["the rule no longer matches that line"]]);
  const changed = applyAllowlist(hits, withEntry([entry]), new Map([["f.txt", "0".repeat(64)]]));
  assert.deepEqual([changed.unexempted.length, changed.stale.map((item) => item.why)], [1, ["the file's bytes changed since the entry was recorded"]]);
  assert.throws(() => withEntry([{ ...entry, disposition: "pending-owner" }]), /decision/u, "a pending-owner entry names its owner decision");
});

test("a malformed configuration is refused rather than scanning with fewer rules", () => {
  const refuse = (config, pattern) => assert.throws(() => loadScrubConfig(config), pattern);
  refuse({ ...RAW, schema: "other" }, /schema/u);
  refuse({ ...RAW, rules: [{ id: "r", severity: "block", why: "t", pattern: "(" }] }, /not a valid pattern/u);
  refuse({ ...RAW, rules: [{ id: "r", severity: "loud", why: "t", pattern: "a" }] }, /severity/u);
  refuse({ ...RAW, rules: [{ id: "r", severity: "block", why: "t", residue: "no such residue" }] }, /unknown residue/u);
  refuse({ ...RAW, rules: [{ id: "r", severity: "block", why: "t", privateWords: [{ label: "x", sha256: "plain" }] }] }, /64 lowercase hex/u);
  refuse({ ...RAW, allowlist: [{ path: "a", line: 1, rule: "missing", sha256: "0".repeat(64), disposition: "false-positive", reason: "r" }] }, /unknown scrub rule/u);
});

test("the release tooling never trips its own scrub, so it never needs an exemption", async () => {
  // An exemption for docs/public-release-scrub.json could never hold: it would
  // pin the SHA-256 of the very file that records it. A rule that matched its
  // own pattern would block every release, whatever the owner decides.
  const config = loadScrubConfig(JSON.parse(await readFile("docs/public-release-scrub.json", "utf8")));
  const tooling = [
    "docs/public-release-scrub.json",
    "docs/public-release-provenance.json",
    "docs/public-release-tree-policy.json",
    "scripts/release-scrub.mjs",
    "scripts/release-tree-policy.mjs",
    "scripts/release-licence-inventory.mjs",
    "scripts/build-public-candidate.mjs",
    "scripts/verify-public-release-tree.mjs",
    "tests/release-scrub.test.mjs",
    "tests/release-licence-inventory.test.mjs",
    "tests/public-candidate-builder.test.mjs",
    "tests/public-release-tree-verifier.test.mjs",
  ];
  const hits = [];
  for (const file of tooling) {
    hits.push(...scanBytes(file, await readFile(file), config).map((hit) => `${hit.path}:${hit.line} ${hit.rule}`));
  }
  assert.deepEqual(hits, []);
});

test("the shipped configuration loads, and every exemption in it is exact and explained", async () => {
  const raw = JSON.parse(await readFile("docs/public-release-scrub.json", "utf8"));
  const config = loadScrubConfig(raw);
  assert.ok(config.rules.some((rule) => rule.id === "private-word" && rule.words.size >= 2), "both machine logins are configured");
  for (const entry of config.allowlist) {
    assert.match(entry.sha256, /^[a-f0-9]{64}$/u);
    assert.ok(entry.reason.length > 10, `${entry.path}:${entry.line} explains itself`);
  }
});

test("a link into a private repository blocks a release; the official repository's links do not, and the private name is reported", async () => {
  // Names assembled at run time, so this file never trips the rules it tests (it is release tooling).
  const shipped = loadScrubConfig(JSON.parse(await readFile("docs/public-release-scrub.json", "utf8")));
  const github = ["https://github", "com", "Nimdy"].join(".").replace(".Nimdy", "/Nimdy");
  const development = ["zerobandwidth", "studio", "dev"].join("-");
  const engineering = ["ai", "cockpit"].join("-");
  const scan = (text) => lines(scanBytes("docs/HISTORY.md", Buffer.from(text), shipped)).filter((hit) => /private-repository/u.test(hit));
  assert.deepEqual(scan([
    `[#63](${github}/${development}/issues/63)`,
    `[#194](${github.replace("https", "http")}/${engineering.toUpperCase()}/issues/194#issuecomment-1)`,
    `Clone ${github}/zerobandwidth-studio.git or read ${github}/zerobandwidth-studio/issues/7`,
    `${github}/${development}x and ${github}/${engineering}-notes are other repositories`,
    `the development repository \`Nimdy/${development}\` (private)`,
  ].join("\n")), [
    "1 private-repository-link",
    "1 private-repository-name",
    "2 private-repository-link",
    "5 private-repository-name",
  ]);
  assert.equal(shipped.rules.find((rule) => rule.id === "private-repository-link").severity, "block");
  assert.equal(shipped.rules.find((rule) => rule.id === "private-repository-name").severity, "report");
});

test("package versions in pip, uv and wheel-name form are not addresses; an address in any other position still is", () => {
  const version = address(10, 4, 2, 55);
  const scan = (text) => lines(scanBytes("lock.txt", Buffer.from(text), CONFIG));
  assert.deepEqual(scan(`nvidia-curand==${version}\nversion = "${version}"\nnvidia_curand-${version}-py3-none-manylinux_2_27_aarch64.whl\n`), []);
  assert.deepEqual(scan(`url = "http://${version}:8188"\nhost=${version}\nssh me@${version}\nping ${version}\n`), [
    "1 private-lan-address", "2 private-lan-address", "3 private-lan-address", "4 private-lan-address",
  ]);
});
