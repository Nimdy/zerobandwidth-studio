import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The package-binding hashes are hand-maintained constants, and a wrong one throws
 * inside parseWorkflowModelDependencyManifest at MODULE IMPORT — taking every route
 * that imports the catalog offline, not just the package being edited. These tests
 * make that failure a red CI run instead of a 500 on every workflow route.
 */

test("every pinned source hash is still reproduced by a template on disk", () => {
  const result = spawnSync(process.execPath, ["scripts/hash-workflow-package.mjs", "verify"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `hash-workflow-package verify reported drift.\n${result.stdout}\n${result.stderr}`,
  );
});

test("the raw hash is byte-exact: formatting is identity", async () => {
  // Guards the trap that motivated the tool. Re-indenting a template, or an editor
  // silently appending a newline, changes expectedRawSha256 while leaving the graph
  // semantically identical — so the structural hash alone cannot catch it.
  const raw = await readFile("templates/ltx25-i2v.json");
  const pinned = "f5c6b71a40a134b12912cb0e929e985404d6750754208d5e887969eb3ceabf37";
  assert.equal(createHash("sha256").update(raw).digest("hex"), pinned);
  assert.notEqual(
    createHash("sha256").update(Buffer.concat([raw, Buffer.from("\n")])).digest("hex"),
    pinned,
    "a trailing newline must change the raw hash, or the byte-exactness guarantee is not real",
  );
  assert.notEqual(raw[raw.length - 1], 0x0a, "templates/ltx25-i2v.json has no trailing newline");
  assert.ok(
    !(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf),
    "a UTF-8 BOM makes the catalog and the runtime loader disagree about the same file",
  );
});

test("the model manifest hash covers {version, artifacts} and respects array order", async () => {
  // Ported canonicalJson (lib/comfy/template-parity.ts:335-346): keys sorted,
  // array order significant.
  const canonicalJson = (value) => {
    if (value === null) return "null";
    if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
    if (typeof value === "number") return Object.is(value, -0) ? "-0" : JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    return `{${Object.keys(value).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  };
  const digest = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex");

  const source = await readFile("lib/comfy/ltx25-i2v-package.ts", "utf8");
  const pinned = source.match(
    /LTX25_I2V_MODEL_MANIFEST_SHA256\s*=\s*\n?\s*"([a-f0-9]{64})"/,
  )?.[1];
  assert.ok(pinned, "could not read the pinned manifest hash");

  // The package's OWN artifacts, not a hand-copied table. This listed the 2.3
  // checkpoint/encoder/lora, so it verified the hashing RULE against a manifest
  // the app no longer ships — it would pass while the pinned 2.5 hash rotted.
  const { LTX25_I2V_MODEL_MANIFEST } = await import("@/lib/comfy/ltx25-i2v-package");
  const artifacts = [...LTX25_I2V_MODEL_MANIFEST.artifacts];

  assert.equal(digest({ version: 1, artifacts }), pinned);

  // Falsifications, kept as executable documentation so the shape is never guessed.
  assert.notEqual(digest(artifacts), pinned, "hashing artifacts alone must not match");
  // Reversed, not locator-sorted. The 2.3 manifest's pipeline order happened to
  // differ from locator-ascending, so sorting proved the point; the 2.5 manifest's
  // orders coincide, and a sort would be a no-op that silently proved nothing.
  assert.notEqual(
    digest({ version: 1, artifacts: [...artifacts].reverse() }),
    pinned,
    "array order is load-bearing: reordering the artifacts must change the hash",
  );
});
