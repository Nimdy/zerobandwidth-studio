import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
// One residue list, owned by the release scrub, which applies the same patterns
// to every file a public candidate would publish.
import {
  FORBIDDEN_MACHINE_PRIVATE_RESIDUE,
  applyAllowlist,
  loadScrubConfig,
  scanBytes,
  sha256Hex,
} from "../scripts/release-scrub.mjs";
import { explainPath, normalizePolicy } from "../scripts/release-tree-policy.mjs";

// `signal-daemon` was removed 2026-08-19 with the Live Code Room — it supervised
// sclang + a TidalCycles ghci session, and Tidal is out.
const SCRIPT_DIRECTORIES = ["scripts", "ComfyUI", "brain", "voice-server"];
const ROOT_CONFIG_NAMES = new Set([".env.example", "package.json", "tsconfig.json"]);
const ROOT_CONFIG_PATTERNS = [/^next\.config\./, /^postcss\.config\./, /^eslint\.config\./, /\.sh$/];

/* The development workstation's login, read as the release scrub records it (the SHA-256 of the lowercase word), so
   this file names no login of the owner's machines (owner decision D6, 2026-12-06). */
const WORKSTATION_LOGIN_LABEL = "development workstation login name";
const WORKSTATION_LOGIN_DIGESTS = new Set(
  (JSON.parse(await readFile("docs/public-release-scrub.json", "utf8")).rules.find((rule) => rule.id === "private-word")?.privateWords ?? [])
    .filter((word) => word.label === WORKSTATION_LOGIN_LABEL)
    .map((word) => word.sha256),
);
const USER_FOLDER = /\/home\/([A-Za-z0-9._-]+)|\/mnt\/[a-zA-Z]\/Users\/([A-Za-z0-9._-]+)|[A-Za-z]:\\\\Users\\\\([A-Za-z0-9._-]+)/gi;
/* This immutable report records where the stopped experiment was archived; it is not a live dependency. Only these
   exact bytes and this one occurrence, on this line, are exempt. The public candidate publishes its copy with the login
   replaced by a placeholder (docs/public-release-tree-policy.json publicReplacements, owner decision D6); that copy's
   bytes are pinned too. Other historical documentation receives the ordinary scan. */
const HISTORICAL_IDENTITY_PATHS = new Map([
  ["docs/FORENSICS_F5_D1C.md", {
    sha256: "9a279befcc373fc8c01f9e22c37ee89f73e3f54b7f04a58812c77a3714eabf37",
    publicSha256: "3a9ee6bcfa1c16ad9baa711daf308c7d2297b3d331615356b8ee2885da2657c5",
    line: 90,
    archive: /^`(\/home\/[A-Za-z0-9._-]+\/\.local\/share\/zerobandwidth\/qualification\/forensics-f5-d1c-20261002)`\.$/,
  }],
]);

function namesLogin(source, loginDigests) {
  for (const match of source.matchAll(USER_FOLDER)) {
    const login = (match[1] ?? match[2] ?? match[3]).toLowerCase();
    if (loginDigests.has(createHash("sha256").update(login, "utf8").digest("hex"))) return true;
  }
  return false;
}

function documentationIdentityPathViolations(file, bytes, { loginDigests = WORKSTATION_LOGIN_DIGESTS, pinned = HISTORICAL_IDENTITY_PATHS } = {}) {
  let source = bytes.toString("utf8");
  const exemption = pinned.get(file);
  if (exemption) {
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest === exemption.publicSha256) return namesLogin(source, loginDigests) ? [file] : [];
    if (digest !== exemption.sha256) return [`${file}: historical evidence bytes changed`];
    const archive = exemption.archive.exec(source.split("\n")[exemption.line - 1] ?? "")?.[1];
    if (!archive || !namesLogin(archive, loginDigests) || source.split(archive).length !== 2) {
      return [`${file}: historical path occurrence changed`];
    }
    source = source.replace(archive, "");
  }
  return namesLogin(source, loginDigests) ? [file] : [];
}

async function collectFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await collectFiles(entryPath)));
    else if (entry.isFile()) files.push(entryPath);
  }
  return files;
}

async function shippedScriptAndConfigFiles() {
  const rootEntries = await readdir(".", { withFileTypes: true });
  const rootConfigs = rootEntries
    .filter(
      (entry) =>
        entry.isFile() &&
        (ROOT_CONFIG_NAMES.has(entry.name) || ROOT_CONFIG_PATTERNS.some((pattern) => pattern.test(entry.name))),
    )
    .map((entry) => entry.name);

  const nested = await Promise.all(SCRIPT_DIRECTORIES.map((directory) => collectFiles(directory)));
  return [...rootConfigs, ...nested.flat()].sort();
}

test("shipped scripts and config contain no machine-private remote-compute residue", async () => {
  assert.equal(
    existsSync("scripts/use-extra-compute.sh"),
    false,
    "the machine-private remote-compute helper must not ship",
  );

  const violations = [];
  for (const file of await shippedScriptAndConfigFiles()) {
    const source = await readFile(file, "utf8");
    for (const { label, pattern } of FORBIDDEN_MACHINE_PRIVATE_RESIDUE) {
      if (pattern.test(source)) violations.push(`${file}: ${label}`);
    }
  }

  assert.deepEqual(violations, [], `machine-private residue found:\n${violations.join("\n")}`);
});

test("public scripts cannot bypass the guarded ComfyUI queue boundary", async () => {
  assert.equal(
    existsSync("scripts/ingredients-test.mjs"),
    false,
    "the direct 22B /prompt harness must not ship outside the guardian and receipt boundary",
  );

  const violations = [];
  for (const file of await collectFiles("scripts")) {
    const source = await readFile(file, "utf8");
    if (/fetch\(`\$\{COMFY_URL\}\/prompt`/.test(source)) violations.push(file);
  }
  assert.deepEqual(violations, [], `direct ComfyUI queue scripts found:\n${violations.join("\n")}`);
});

test("generated compiler and Python bytecode caches do not ship", async () => {
  const ignore = await readFile(".gitignore", "utf8");
  assert.equal(existsSync("dist-newstyle/cache/compiler"), false);
  assert.equal(existsSync("lib/qa/__pycache__/inspect_clip.cpython-312.pyc"), false);
  assert.match(ignore, /^\/dist-newstyle\/$/m);
  assert.match(ignore, /^__pycache__\/$/m);
  assert.match(ignore, /^\*\.py\[cod\]$/m);
});

test("public documentation contains no development-workstation identity paths", async () => {
  // HANDOFF.md was archived to docs/archive/ on 2026-08-21 and is picked up by
  // collectFiles("docs") below, so it is still scanned - it just no longer needs
  // naming at the root.
  // README.md is the official repository's own file in a public tree (a bare candidate holds none); scan it wherever it is.
  const docs = [...["README.md"].filter((file) => existsSync(file)), "COMFYUI_SETUP.md", ...(await collectFiles("docs"))];
  const violations = [];
  for (const file of docs) {
    violations.push(...documentationIdentityPathViolations(file, await readFile(file)));
  }
  assert.deepEqual(violations, []);
});

test("the exact historical D1c report remains portable evidence without changing its archived bytes", async () => {
  // The guard reads one recorded login; with none it would pass everything.
  assert.equal(WORKSTATION_LOGIN_DIGESTS.size, 1, `the scrub records the ${WORKSTATION_LOGIN_LABEL}`);
  // The private record or its public copy, exactly: either is clean.
  const file = "docs/FORENSICS_F5_D1C.md", original = await readFile(file);
  assert.deepEqual(documentationIdentityPathViolations(file, original), []);
});

test("historical path provenance does not exempt changed evidence or new workstation paths", () => {
  // A synthetic record under a synthetic login, so the mutations need no real login (owner decision D6).
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const loginDigests = new Set([sha("example")]);
  const archive = "/home/example/.local/share/zerobandwidth/qualification/synthetic-d1c-archive";
  const file = "docs/SYNTHETIC_RECORD.md";
  const original = Buffer.from(`# Synthetic record\n\nArchived at:\n\`${archive}\`.\n`);
  const publicCopy = Buffer.from(original.toString("utf8").replace("/home/example/", "/home/user/"));
  const pinned = new Map([[file, {
    sha256: sha(original),
    publicSha256: sha(publicCopy),
    line: 4,
    archive: /^`(\/home\/[A-Za-z0-9._-]+\/\.local\/share\/zerobandwidth\/qualification\/synthetic-d1c-archive)`\.$/,
  }]]);
  const check = (name, bytes) => documentationIdentityPathViolations(name, bytes, { loginDigests, pinned });
  assert.deepEqual(check(file, original), []);
  assert.deepEqual(check(file, publicCopy), []);
  const source = original.toString("utf8");
  const mutations = [
    [file, Buffer.concat([original, Buffer.from("\n/home/example/new-live-dependency\n")])],
    [file, Buffer.from(source.replace(archive, archive + "-changed"))],
    [file, Buffer.from(source.replace(archive, "archive moved"))],
    [file, Buffer.from("\n" + source)],
    [file, Buffer.from(source.replace("Synthetic", "Synthetic changed"))],
    [file, Buffer.concat([publicCopy, Buffer.from("\n")])],
    ["docs/archive/copied-evidence.md", original],
    ["docs/archive/SYNTHETIC_RECORD.md", original],
    ["docs/archive/another-history.md", Buffer.from("/home/example/new-live-dependency")],
    ["README.md", Buffer.from("/mnt/c/Users/example/new-live-dependency")],
  ];
  for (const [name, bytes] of mutations) {
    assert.notDeepEqual(check(name, bytes), [], name);
  }
  assert.deepEqual(check("docs/archive/portable-history.md", Buffer.from("Use the configured data directory.")), []);
});

test("local service controls redact host paths and are documented as active operations", async () => {
  const [services, matrix] = await Promise.all([
    readFile("lib/system/services.ts", "utf8"),
    readFile("docs/FEATURE_MATRIX.md", "utf8"),
  ]);
  assert.match(services, /redactPrivateHostPathText/);
  assert.match(services, /output:\s*redactPrivateHostPathText\(/);
  assert.match(matrix, /\| System service controls \| Active, local operations \|/);
  assert.doesNotMatch(matrix, /\| Models and System views \| Read-only operations \|/);
});

// ---------------------------------------------------------------------------
// Published documentation and the owner's other machines.
//
// The check above names only the development workstation. These cover every
// machine: any home folder that is not a placeholder, either login (recorded in
// docs/public-release-scrub.json only as a SHA-256 of the word, so this file
// names neither), and any private LAN address. They read the documents the
// release policy would publish; internal operating documents it rejects never
// leave the private repository. Hash-pinned evidence that cannot change keeps
// an exact exemption (path, line, rule, file SHA-256) and still blocks a
// release until the owner decides D6.

const MACHINE_IDENTITY_RULES = new Set(["home-folder-path", "windows-user-folder", "private-word", "private-lan-address"]);
const SCRUB = loadScrubConfig(JSON.parse(await readFile("docs/public-release-scrub.json", "utf8")));
const RELEASE_POLICY = normalizePolicy(
  JSON.parse(await readFile("docs/public-release-tree-policy.json", "utf8")),
  "docs/public-release-tree-policy.json",
);

async function publishedDocumentation() {
  const candidates = ["README.md", "COMFYUI_SETUP.md", ...(await collectFiles("docs"))]
    .map((file) => file.split(path.sep).join("/"));
  return candidates.filter((file) => explainPath(file, RELEASE_POLICY).status === "included").sort();
}

function machineIdentityViolations(documents) {
  const hits = [...documents].flatMap(([file, bytes]) => scanBytes(file, bytes, SCRUB, { ruleIds: MACHINE_IDENTITY_RULES }));
  const digests = new Map([...documents].map(([file, bytes]) => [file, sha256Hex(bytes)]));
  const { unexempted, stale } = applyAllowlist(hits, SCRUB, digests, {
    scannedPaths: new Set(documents.keys()),
    ruleIds: MACHINE_IDENTITY_RULES,
  });
  return [
    ...unexempted.map((hit) => `${hit.path}:${hit.line} ${hit.rule}`),
    ...stale.map((entry) => `stale exemption ${entry.path}:${entry.line} ${entry.rule}: ${entry.why}`),
  ];
}

test("published documentation names no private machine: no home folder, login or LAN address", async () => {
  const documents = new Map();
  for (const file of await publishedDocumentation()) documents.set(file, await readFile(file));
  assert.ok(documents.has("docs/forensics/F15_EVALUATION_GUIDE.md"), "the evaluation guide is published documentation");
  assert.deepEqual(machineIdentityViolations(documents), []);
});

test("a home folder, a login or a LAN address in published documentation is reported; placeholders are not", () => {
  // The synthetic values are assembled at run time, so the release scrub does
  // not report this test file for the very strings it feeds the guard.
  const home = ["", "home", ""].join("/");
  const lan = ["192", "168", "40", "7"].join(".");
  const scan = (text) => machineIdentityViolations(new Map([["docs/new-guide.md", Buffer.from(text)]]));
  assert.deepEqual(scan("ssh -t <user>@<spark-host> and ~/.local/share/zerobandwidth/qualification/<root>"), []);
  assert.deepEqual(scan(`fixtures use ${home}x/ and ${home}private-host/, and a module at @/lib/projects${home}project-home`), []);
  assert.deepEqual(scan(`open ${home}someone-real/work/zb-studio`), ["docs/new-guide.md:1 home-folder-path"]);
  assert.deepEqual(scan(`first line\nssh operator@${lan} status`), ["docs/new-guide.md:2 private-lan-address"]);
  assert.deepEqual(scan(["C:", "Users", "someone-real", "Downloads"].join("\\")), ["docs/new-guide.md:1 windows-user-folder"]);
});

test("a pinned Forensics record that names the Spark login is never published; its sanitized copy stands at its path", async () => {
  // Owner decision D6 (2026-12-06): the record keeps its bytes and its hash; nothing exempts them any more.
  const file = "docs/FORENSICS_QUALIFICATION.md";
  const bytes = await readFile(file);
  const hits = scanBytes(file, bytes, SCRUB, { ruleIds: MACHINE_IDENTITY_RULES });
  if (hits.some((hit) => hit.rule === "private-word")) {
    // The private repository: the record names the login (found by its digest, not by a literal here), so it is
    // reported wherever it would be published, the policy rejects it, and its copy names no machine.
    assert.ok(hits.some((hit) => hit.rule === "home-folder-path"));
    assert.notDeepEqual(machineIdentityViolations(new Map([[file, bytes]])), []);
    assert.equal(explainPath(file, RELEASE_POLICY).status, "rejected");
    const copy = RELEASE_POLICY.replacements.find((entry) => entry.target === file)?.source;
    assert.equal(copy, "docs/public/sanitized/docs/FORENSICS_QUALIFICATION.md");
    assert.deepEqual(machineIdentityViolations(new Map([[file, await readFile(copy)]])), []);
  } else {
    // A public tree: the sanitized copy is what stands at the path.
    assert.deepEqual(machineIdentityViolations(new Map([[file, bytes]])), []);
  }
});

// That the development policy rejects its internal documents (so only published ones are held to these rules) is checked
// by a development-only test: it names the withheld paths, and a public tree carries the sanitized policy instead.
