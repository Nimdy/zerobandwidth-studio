import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLicenceInventory, gitBlobId, HOLDER_PLACEHOLDER } from "../scripts/release-licence-inventory.mjs";

// The release-time licence inventory, called directly on a synthetic tree. It
// never reads this repository's licence files; the real provenance source is
// checked only when a candidate is built (scripts/build-public-candidate.mjs).

const MIT = Buffer.from("MIT License\n\nCopyright (c) 2026 Example\n");
const GPL = Buffer.from("GNU GENERAL PUBLIC LICENSE\nVersion 3\n");

function tree(extra = {}) {
  const files = {
    "third-party-licenses/MIT.txt": MIT,
    "third-party-licenses/GPL.txt": GPL,
    "templates/a.json": Buffer.from("{}\n"),
    "nodes/pack/node.py": Buffer.from("print(1)\n"),
    "src/port.ts": Buffer.from("export const port = 1;\n"),
    ...extra,
  };
  const classes = { "templates/a.json": "mit-templates" };
  const included = new Map(Object.entries(files).map(([path, bytes]) => [path, {
    classification: classes[path] ?? "source",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    byteLength: bytes.length,
  }]));
  return { included, read: (path) => files[path] };
}

function source(overrides = {}) {
  return {
    schema: "zerobandwidth-public-release-provenance/v1",
    copyrightHolder: { status: "recorded", decision: "D1", value: "Example Holder", ownership: { status: "confirmed", confirmedAt: "2026-12-06" } },
    licences: {
      MIT: { name: "MIT License", text: "third-party-licenses/MIT.txt", upstreamGitBlob: gitBlobId(MIT) },
      GPL: { name: "GPL-3.0", text: "third-party-licenses/GPL.txt", upstreamGitBlob: gitBlobId(GPL) },
      OWN: { name: "Owner terms", owner: true, text: "LICENSE" },
    },
    templates: {
      families: { up: { licence: "MIT", upstream: { repository: "https://example.invalid/up", path: "t/a.json", revision: "b".repeat(40) }, relation: "fork", evidence: ["src/port.ts:1"] } },
      files: { "a.json": "up" },
    },
    components: [{ paths: ["src/port.ts"], licence: "GPL", upstream: null, relation: "port", evidence: ["src/port.ts:1"] }],
    generated: {
      provenanceTable: "third-party-licenses/PROVENANCE.json",
      templateLicences: "templates/LICENSES.md",
      folderLicences: [{ path: "nodes/LICENSE", licence: "GPL", appliesTo: "nodes/" }],
      folderNotices: [{ path: "media/README.md", appliesTo: "templates/", title: "Notice", body: ["Machine-generated."] }],
    },
    ...overrides,
  };
}

const POLICY = { classifications: { "mit-templates": { licenceIds: ["MIT"] } } };
const IDENTITY = { commit: "c".repeat(40) };

function run(provenance, extraFiles) {
  const { included, read } = tree(extraFiles);
  return buildLicenceInventory({ provenance, policySource: POLICY, included, read, identity: IDENTITY });
}

test("a consistent source renders the table, the template notices and the folder licence copied byte for byte", () => {
  const result = run(source());
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.pending, []);
  const byPath = new Map(result.files.map((file) => [file.path, file.bytes]));
  assert.deepEqual([...byPath.keys()].sort(), ["media/README.md", "nodes/LICENSE", "templates/LICENSES.md", "third-party-licenses/PROVENANCE.json"]);
  assert.deepEqual(byPath.get("nodes/LICENSE"), GPL);
  const table = JSON.parse(byPath.get("third-party-licenses/PROVENANCE.json").toString("utf8"));
  assert.equal(table.licences.MIT.textGitBlob, gitBlobId(MIT));
  assert.deepEqual(table.components[0].files.map((file) => file.path), ["src/port.ts"]);
  assert.match(byPath.get("templates/LICENSES.md").toString("utf8"), /modified by Example Holder from t\/a\.json/u);
});

test("every way the source can disagree with the tree is an error, never a silent pass", () => {
  const codes = (provenance, extra) => run(provenance, extra).errors.map((item) => item.code).sort();
  assert.deepEqual(codes(source(), { "templates/new.json": Buffer.from("{}") }), ["unmapped-template"]);
  assert.deepEqual(codes(source({ templates: { ...source().templates, files: { "a.json": "up", "gone.json": "up" } } })), ["stale-template-row"]);
  assert.deepEqual(codes(source({ components: [{ paths: ["src/missing.ts"], licence: "GPL", relation: "port", evidence: ["x"] }] })), ["stale-component-row"]);
  assert.deepEqual(codes(source({ components: [{ paths: ["src/port.ts"], licence: "GPL", relation: "port", evidence: [] }] })), ["missing-evidence"]);
  assert.deepEqual(codes(source({ components: [{ paths: ["src/port.ts"], licence: "BSD", relation: "port", evidence: ["x"] }] })), ["unknown-licence"]);
  assert.deepEqual(codes(source(), { "third-party-licenses/PROVENANCE.json": Buffer.from("{}") }), ["generated-path-collision"]);
  const drifted = source();
  drifted.licences.MIT = { ...drifted.licences.MIT, upstreamGitBlob: "0".repeat(40) };
  assert.deepEqual(codes(drifted), ["licence-text-drift"]);
  const missingText = source();
  missingText.licences.GPL = { ...missingText.licences.GPL, text: "third-party-licenses/absent.txt" };
  assert.deepEqual(codes(missingText), ["missing-licence-text"]);
  const misclassified = { classifications: { "mit-templates": { licenceIds: ["GPL"] } } };
  const { included, read } = tree();
  assert.deepEqual(buildLicenceInventory({ provenance: source(), policySource: misclassified, included, read, identity: IDENTITY }).errors.map((item) => item.code), ["policy-licence-mismatch"]);
});

test("no recorded holder is pending, shown as a visible placeholder, never guessed", () => {
  const result = run(source({ copyrightHolder: { status: "pending-owner-decision", decision: "D1", value: null } }));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.pending.map((item) => item.decision), ["D1"]);
  const notices = result.files.find((file) => file.path === "templates/LICENSES.md").bytes.toString("utf8");
  assert.ok(notices.includes(`modified by ${HOLDER_PLACEHOLDER}`));
  const table = JSON.parse(result.files.find((file) => file.path === "third-party-licenses/PROVENANCE.json").bytes.toString("utf8"));
  assert.equal(table.copyrightHolder, null);
  assert.equal(table.copyrightHolderStatus, "pending-owner-decision");
});

test("a named holder whose ownership is not confirmed still blocks the release", () => {
  for (const ownership of [undefined, { status: "awaiting-owner-signature", confirmedAt: null }, { status: "confirmed", confirmedAt: "" }]) {
    const result = run(source({ copyrightHolder: { status: "recorded", decision: "D1", value: "Example Holder", ownership } }));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.pending.map((item) => [item.decision, item.code]), [["D1", "copyright-ownership"]]);
    // The name is still rendered: the gate is the release, not the notice text.
    const notices = result.files.find((file) => file.path === "templates/LICENSES.md").bytes.toString("utf8");
    assert.ok(notices.includes("modified by Example Holder"));
  }
});

test("the owner's own licence file is never read; its absence is reported as pending", () => {
  const withOwner = source();
  withOwner.templates.families.up.licence = "OWN";
  const result = buildLicenceInventory({
    provenance: withOwner,
    policySource: { classifications: { "mit-templates": { licenceIds: ["OWN"] } } },
    ...tree(),
    read: (path) => {
      assert.notEqual(path, "LICENSE", "the owner's licence text must not be read");
      return tree().read(path);
    },
    identity: IDENTITY,
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.pending.map((item) => item.code), ["owner-licence-absent"]);
});
