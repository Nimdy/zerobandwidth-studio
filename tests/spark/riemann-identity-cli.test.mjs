/**
 * The LOCAL operator identity CLI (scripts/riemann/identity.mjs): registration is a host-side action, never an HTTP
 * route. Runs on the DGX Spark (the pinned age-keygen makes the source identities). Synthetic identities in a temporary
 * registry only.
 *
 * Held here: `register` copies a private (0600) identity and prints only its nonsecret record; a group-readable
 * source is refused and never chmod'ed; `create-synthetic` records `synthetic: true`; `list` prints nonsecret records;
 * bad usage exits 2; nothing printed on any path contains secret key text, the key-file path or the source path.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../scripts/riemann/identity.mjs", import.meta.url));
const NODE_FLAGS = ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-identity-cli-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));
const ROOT = path.join(TMP, "registry");
const { pinnedAgeExecutablePath } = await import("@/lib/riemann/crypto/age-provider-server");
const KEYGEN = await pinnedAgeExecutablePath("age-keygen");

function run(...args) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, RIEMANN_IDENTITY_ROOT: ROOT };
  return spawnSync(process.execPath, [...NODE_FLAGS, CLI, ...args], { encoding: "utf8", timeout: 60_000, env });
}
function keygen(name, mode) {
  const file = path.join(TMP, name);
  const made = spawnSync(KEYGEN, ["-o", file], { env: {}, encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  chmodSync(file, mode);
  return file;
}
function assertNoSecret(text, ...paths) {
  assert.doesNotMatch(text, /AGE-SECRET-KEY-/i);
  for (const p of paths) assert.ok(!text.includes(p), "no key or source path is printed");
}

test("register prints only the nonsecret record, refuses a broad-permission source without changing it, and list and create-synthetic stay nonsecret", () => {
  const source = keygen("owner.txt", 0o600);
  const secret = readFileSync(source, "utf8");
  const registered = run("register", source, "--label", "Owner recovery");
  assert.equal(registered.status, 0, registered.stderr);
  const record = JSON.parse(registered.stdout);
  assert.deepEqual(Object.keys(record).sort(), ["createdAt", "fingerprint", "identityId", "label", "recipient", "synthetic"]);
  assert.equal(record.synthetic, false);
  assert.match(record.recipient, /^age1[0-9a-z]{58}$/);
  assert.ok(secret.includes(`# public key: ${record.recipient}`), "the recipient age-keygen printed");
  assertNoSecret(registered.stdout + registered.stderr, source, path.join(ROOT, `${record.identityId}.key`));
  assert.equal(statSync(path.join(ROOT, `${record.identityId}.key`)).mode & 0o777, 0o600);

  const broad = keygen("broad.txt", 0o640);
  const refused = run("register", broad, "--label", "Too open");
  assert.equal(refused.status, 3);
  assert.match(refused.stderr, /^KEY_UNAVAILABLE: The identity file is readable by group or others and is refused/);
  assert.equal(statSync(broad).mode & 0o777, 0o640, "never chmod'ed");
  assertNoSecret(refused.stdout + refused.stderr, broad);

  const again = run("register", source, "--label", "Twice");
  assert.equal(again.status, 3, "the same identity is not registered twice");

  const synthetic = run("create-synthetic", "--label", "Disposable trial");
  assert.equal(synthetic.status, 0, synthetic.stderr);
  assert.equal(JSON.parse(synthetic.stdout).synthetic, true);
  assertNoSecret(synthetic.stdout + synthetic.stderr, ROOT);

  const listed = run("list");
  assert.equal(listed.status, 0);
  assert.equal(JSON.parse(listed.stdout).items.length, 2);
  assertNoSecret(listed.stdout, ROOT);

  for (const args of [[], ["register", source], ["create-synthetic"], ["export", record.identityId], ["reveal"]]) {
    const usage = run(...args);
    assert.equal(usage.status, 2, args.join(" "));
    assert.match(usage.stderr, /^usage:/);
  }
});
