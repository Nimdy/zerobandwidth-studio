/**
 * RIEMANN age PROVIDER, IDENTITY REGISTRY AND AUTHORIZATION HANDLES (P05-T02/T03). Runs on the DGX Spark, where
 * scripts/riemann/providers/acquire-age.sh installed the pinned age v1.3.2 linux-arm64 provider. Synthetic
 * identities only, created in a temporary directory and deleted.
 *
 * Held here:
 *  - the module's pin restates scripts/riemann/dependency-lock.json exactly; capabilities report the real hash;
 *  - a missing provider refuses PROVIDER_UNAVAILABLE with the repair instruction; a substituted executable of the
 *    pinned SIZE (a shell script that would leave a marker if run) refuses PROVIDER_DRIFT and is never executed; a
 *    wrong size and a symlink refuse PROVIDER_DRIFT; an in-place change after a cached verification is re-hashed;
 *  - argv is fixed: decryption names only /dev/fd/4, encryption only -e and -r <validated recipient>;
 *  - the unauthenticated header bound refuses armored, scrypt, plugin, >32 stanzas and >64 KiB headers;
 *  - identity registration refuses broad permissions, symlinks, plugin identities and multiple keys; the derived
 *    recipient equals `age-keygen -y` (a fixed known-answer secret and generated ones); records hold no secret;
 *  - handles: expiry → IDENTITY_HANDLE_EXPIRED; another identity/operation/input → KEY_UNAVAILABLE; revoked or from a
 *    fresh module instance (a restart) → KEY_UNAVAILABLE; a resolved identity serializes without its path.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspect } from "node:util";

import { RiemannContractError } from "../../lib/riemann/contracts.ts";
import {
  AGE_PROVIDER_PIN,
  ageArgv,
  ageCapabilities,
  ageDecrypt,
  ageEncrypt,
  ageProviderRoot,
  ageToolPin,
  inspectAgeHeader,
  pinnedAgeExecutablePath,
  verifyAgeProvider,
} from "../../lib/riemann/crypto/age-provider-server.ts";
import {
  createSyntheticIdentityForTests,
  getIdentityRecord,
  identityFilePathOf,
  issueIdentityHandle,
  listIdentityRecords,
  registerIdentityFromFile,
  resolveIdentityHandle,
  revokeIdentityHandle,
} from "../../lib/riemann/crypto/identities-server.ts";
import { encodeBech32, normalizeRecipient } from "../../lib/riemann/crypto/recipients.ts";

const LOCK = JSON.parse(readFileSync(new URL("../../scripts/riemann/dependency-lock.json", import.meta.url), "utf8"));
const AGE_LOCK = LOCK.providers.find((p) => p.id === "age/v1.3.2");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const D1 = sha("input one");
const D2 = sha("input two");

const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-age-provider-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));
let counter = 0;
function dir(name) {
  const d = path.join(TMP, `${name}-${++counter}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
}

async function rejects(promise, code, reason) {
  let caught = null;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught instanceof RiemannContractError, `expected ${code}, got ${caught}`);
  assert.equal(caught.code, code);
  if (reason) assert.equal(caught.details.reason, reason);
  return caught;
}

const AGE = await pinnedAgeExecutablePath("age");
const KEYGEN = await pinnedAgeExecutablePath("age-keygen");
const run = (exe, args, input) => spawnSync(exe, args, { input, env: {}, maxBuffer: 64 << 20 });

// ── Pin and capabilities ─────────────────────────────────────────────────────────────────────────────────────────

test("the module pin restates the dependency lock exactly", () => {
  assert.equal(AGE_PROVIDER_PIN.providerId, AGE_LOCK.id);
  assert.equal(AGE_PROVIDER_PIN.platform, AGE_LOCK.platform);
  assert.equal(AGE_PROVIDER_PIN.sourceRevision, AGE_LOCK.upstream.commit);
  for (const name of ["age", "age-keygen"]) {
    assert.equal(AGE_PROVIDER_PIN.executables[name].path, AGE_LOCK.executables[name].path);
    assert.equal(AGE_PROVIDER_PIN.executables[name].sha256, AGE_LOCK.executables[name].sha256);
    assert.equal(AGE_PROVIDER_PIN.executables[name].size, AGE_LOCK.executables[name].size);
    assert.equal(AGE_PROVIDER_PIN.version, AGE_LOCK.executables[name].versionOutput);
  }
});

test("capabilities report the verified provider; the real binaries are the pinned bytes and print the pinned version", async () => {
  const caps = await ageCapabilities();
  assert.equal(caps.available, true);
  assert.equal(caps.executableSha256, AGE_LOCK.executables.age.sha256);
  assert.equal(caps.keygenSha256, AGE_LOCK.executables["age-keygen"].sha256);
  // Extended 2026-12-02 (never weakened): the classical profile, then upstream age's hybrid post-quantum profile.
  assert.deepEqual(caps.profileIds, ["age-x25519/v1", "age-mlkem768x25519/v1"]);
  assert.equal(caps.postQuantum.available, true, "the pinned age v1.3.2 reports its version and age-keygen -pq works");
  assert.equal(caps.postQuantum.versionReported, "v1.3.2");
  assert.equal(caps.maxRecipients, 32);
  assert.equal(caps.reason, null);
  assert.equal(sha(readFileSync(AGE)), AGE_LOCK.executables.age.sha256);
  assert.equal(run(AGE, ["--version"]).stdout.toString().trim(), "v1.3.2");
  assert.ok(!JSON.stringify(caps).includes(os.homedir()), "capabilities name no path");
  const pin = ageToolPin();
  assert.equal(pin.executableSha256, AGE_LOCK.executables.age.sha256);
  assert.match(pin.environmentSha256, /^[0-9a-f]{64}$/);
});

test("a missing provider is PROVIDER_UNAVAILABLE with the repair instruction; no PATH fallback", async () => {
  const empty = dir("empty-root");
  const error = await rejects(verifyAgeProvider({ root: empty }), "PROVIDER_UNAVAILABLE", "executable_missing");
  assert.match(error.message, /acquire-age\.sh/);
  const caps = await ageCapabilities({ root: empty });
  assert.equal(caps.available, false);
  assert.equal(caps.reason.code, "PROVIDER_UNAVAILABLE");
  assert.equal(caps.executableSha256, null);
  assert.ok(!JSON.stringify(caps).includes(empty));
  // PATH holding a real age changes nothing: the provider is never looked up on PATH.
  const prior = process.env.PATH;
  process.env.PATH = `${path.dirname(AGE)}:${prior}`;
  try {
    await rejects(verifyAgeProvider({ root: empty }), "PROVIDER_UNAVAILABLE");
  } finally {
    process.env.PATH = prior;
  }
  await rejects(Promise.resolve().then(() => ageProviderRoot("relative/root")), "PROVIDER_UNAVAILABLE", "provider_root_relative");
});

function fakeRoot() {
  const root = dir("fake-root");
  const dist = path.join(root, "age", "v1.3.2", "dist");
  mkdirSync(dist, { recursive: true, mode: 0o700 });
  return { root, dist };
}

test("a substituted executable of the pinned size is PROVIDER_DRIFT and is never executed", async () => {
  const { root, dist } = fakeRoot();
  const marker = path.join(root, "EXECUTED");
  const head = Buffer.from(`#!/bin/sh\ntouch '${marker}'\ncat\nexit 0\n#`);
  const body = Buffer.alloc(AGE_PROVIDER_PIN.executables.age.size, 0x23);
  head.copy(body, 0);
  body[body.length - 1] = 0x0a;
  writeFileSync(path.join(dist, "age"), body, { mode: 0o755 });
  copyFileSync(KEYGEN, path.join(dist, "age-keygen"));
  const error = await rejects(verifyAgeProvider({ root }), "PROVIDER_DRIFT", "executable_sha256");
  assert.match(error.message, /acquire-age\.sh/);

  const work = dir("drift-work");
  const input = path.join(work, "in.bin");
  writeFileSync(input, "x", { mode: 0o600 });
  const out = path.join(work, "out.age");
  await rejects(ageEncrypt(input, out, [normalizeRecipient(encodeBech32("age", new Uint8Array(32).fill(5))).recipient], { root }), "PROVIDER_DRIFT", "executable_sha256");
  assert.equal(existsSync(out), false, "no output was created");
  assert.equal(existsSync(marker), false, "the substituted program never ran");
  // Sanity: the substitute WOULD run if executed directly — so the absence of the marker means something.
  spawnSync("/bin/sh", [path.join(dist, "age")], { input: "" });
  assert.equal(existsSync(marker), true);
});

test("wrong size, symlink, and an in-place change after a cached verification are all PROVIDER_DRIFT", async () => {
  const sized = fakeRoot();
  writeFileSync(path.join(sized.dist, "age"), "#!/bin/sh\n", { mode: 0o755 });
  await rejects(verifyAgeProvider({ root: sized.root }), "PROVIDER_DRIFT", "executable_size");

  const linked = fakeRoot();
  symlinkSync(AGE, path.join(linked.dist, "age"));
  await rejects(verifyAgeProvider({ root: linked.root }), "PROVIDER_DRIFT", "executable_symlink");

  const copied = fakeRoot();
  const target = path.join(copied.dist, "age");
  copyFileSync(AGE, target);
  copyFileSync(KEYGEN, path.join(copied.dist, "age-keygen"));
  chmodSync(target, 0o700);
  assert.equal((await ageCapabilities({ root: copied.root })).available, true, "an exact copy verifies");
  const bytes = readFileSync(target);
  bytes[bytes.length >> 1] ^= 0x01;
  writeFileSync(target, bytes);
  await rejects(verifyAgeProvider({ root: copied.root }), "PROVIDER_DRIFT", "executable_sha256");
});

test("argv is fixed: no path, identity or caller string is ever an argument", () => {
  assert.deepEqual(ageArgv("decrypt"), ["-d", "-i", "/dev/fd/4"]);
  assert.deepEqual(ageArgv("keygen"), []);
  assert.deepEqual(ageArgv("encrypt", ["age1a", "age1b"]), ["-e", "-r", "age1a", "-r", "age1b"]);
});

// ── Header bound ─────────────────────────────────────────────────────────────────────────────────────────────────

const MAC = `--- ${"A".repeat(43)}\n`;
const STANZA = `-> X25519 ${"B".repeat(43)}\n${"C".repeat(43)}\n`;
const hdr = (s) => Buffer.from(s, "latin1");

test("the unauthenticated header bound: X25519 only, ≤32 stanzas, ≤64 KiB, binary only", () => {
  const ok = hdr(`age-encryption.org/v1\n${STANZA}${MAC}payload`);
  assert.deepEqual(inspectAgeHeader(ok, ok.length), { headerBytes: ok.length - "payload".length, stanzaCount: 1 });
  const fail = (text, code, reason, total) => {
    const b = hdr(text);
    let caught = null;
    try { inspectAgeHeader(b, total ?? b.length); } catch (error) { caught = error; }
    assert.ok(caught instanceof RiemannContractError, reason);
    assert.equal(caught.code, code);
    assert.equal(caught.details.reason, reason);
  };
  fail("-----BEGIN AGE ENCRYPTED FILE-----\nYWdl\n", "FORMAT_UNSUPPORTED", "age_armored");
  fail(`age-encryption.org/v1\n-> scrypt c2FsdA 18\n${"C".repeat(43)}\n${MAC}`, "FORMAT_UNSUPPORTED", "age_scrypt_unsupported");
  fail(`age-encryption.org/v1\n-> piv-p256 abc def\n${"C".repeat(43)}\n${MAC}`, "FORMAT_UNSUPPORTED", "age_recipient_type_unsupported");
  fail(`age-encryption.org/v1\n${MAC}`, "FORMAT_UNSUPPORTED", "age_no_recipient_stanza");
  fail(`age-encryption.org/v1\n${STANZA.repeat(33)}${MAC}`, "DECODE_LIMIT", "age_recipient_limit");
  fail(`age-encryption.org/v1\n-> X25519 ${"B".repeat(43)}\n${"C".repeat(64)}\n`.padEnd(70 * 1024, "C"), "DECODE_LIMIT", "age_header_limit");
  fail("age-encryption.org/v1\n-> X25519 abc\n", "FORMAT_UNSUPPORTED", "age_header_truncated");
  fail("hello\n", "FORMAT_UNSUPPORTED", "age_not_v1");
  fail("", "FORMAT_UNSUPPORTED", "age_empty");
  fail(`age-encryption.org/v1\n${STANZA}--- short\n`, "FORMAT_UNSUPPORTED", "age_header_mac_line");
});

// ── Identities ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A fixed known-answer secret: 32 bytes 0x01..0x20, as age would print it. */
const KNOWN_SECRET = encodeBech32("age-secret-key-", Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toUpperCase();

test("registration derives the same recipient as age-keygen -y (known-answer secret and fresh keys); records hold no secret", async () => {
  const root = path.join(dir("reg"), "identities");
  const src = dir("src");
  const known = path.join(src, "known.txt");
  writeFileSync(known, `# a fixed test vector\n${KNOWN_SECRET}\n`, { mode: 0o600 });
  const upstream = run(KEYGEN, ["-y", known]).stdout.toString().trim();
  assert.match(upstream, /^age1[0-9a-z]{58}$/);
  const record = await registerIdentityFromFile(known, { root, label: "known answer" });
  assert.equal(record.recipient, upstream, "node:crypto X25519 derivation equals age-keygen -y");
  assert.equal(record.fingerprint, sha(upstream));
  assert.equal(record.synthetic, false);

  for (let i = 0; i < 3; i++) {
    const f = path.join(src, `gen-${i}.txt`);
    writeFileSync(f, run(KEYGEN, []).stdout, { mode: 0o600 });
    const r = await registerIdentityFromFile(f, { root, label: `generated ${i}` });
    assert.equal(r.recipient, run(KEYGEN, ["-y", f]).stdout.toString().trim());
  }
  assert.equal((await listIdentityRecords({ root })).length, 4);
  assert.deepEqual(await getIdentityRecord(record.identityId, { root }), record);

  assert.equal(statSync(root).mode & 0o777, 0o700);
  for (const name of readdirSync(root)) {
    assert.equal(statSync(path.join(root, name)).mode & 0o777, 0o600, name);
    if (name.endsWith(".json")) assert.ok(!readFileSync(path.join(root, name), "utf8").includes("AGE-SECRET-KEY-"), name);
  }
  await rejects(registerIdentityFromFile(known, { root, label: "again" }), "SPEC_INVALID", "identity_already_registered");
});

test("registration refuses broad permissions, symlinks, plugin identities, multiple keys, bad keys — never quoting them", async () => {
  const root = path.join(dir("reg-bad"), "identities");
  const src = dir("src-bad");
  const write = (name, text, mode = 0o600) => {
    const f = path.join(src, name);
    writeFileSync(f, text, { mode });
    chmodSync(f, mode);
    return f;
  };
  const fresh = run(KEYGEN, []).stdout.toString();
  await rejects(registerIdentityFromFile(write("broad.txt", fresh, 0o644), { root, label: "x" }), "KEY_UNAVAILABLE", "identity_permissions");
  await rejects(registerIdentityFromFile(write("group.txt", fresh, 0o640), { root, label: "x" }), "KEY_UNAVAILABLE", "identity_permissions");
  const real = write("real.txt", fresh);
  const link = path.join(src, "link.txt");
  symlinkSync(real, link);
  await rejects(registerIdentityFromFile(link, { root, label: "x" }), "KEY_UNAVAILABLE", "identity_symlink");
  await rejects(registerIdentityFromFile(write("plugin.txt", "AGE-PLUGIN-YUBIKEY-1QQQQQQ\n"), { root, label: "x" }), "KEY_UNAVAILABLE", "identity_plugin_unsupported");
  const two = `${run(KEYGEN, []).stdout}${run(KEYGEN, []).stdout}`;
  await rejects(registerIdentityFromFile(write("two.txt", two), { root, label: "x" }), "KEY_UNAVAILABLE", "identity_count");
  const bad = KNOWN_SECRET.slice(0, -1) + (KNOWN_SECRET.endsWith("Q") ? "P" : "Q");
  const e = await rejects(registerIdentityFromFile(write("bad.txt", `${bad}\n`), { root, label: "x" }), "KEY_UNAVAILABLE", "identity_malformed");
  assert.ok(!inspect(e).includes(bad.slice(16)) && !inspect(e).includes(src), "the refusal quotes neither the key nor the path");
  await rejects(registerIdentityFromFile("relative.txt", { root, label: "x" }), "SPEC_INVALID", "identity_source_relative");
  await rejects(registerIdentityFromFile(real, { root, label: "" }), "SPEC_INVALID", "label_invalid");
  assert.deepEqual(await listIdentityRecords({ root }), []);
});

test("synthetic identities are made by the pinned age-keygen inside the registry and refused outside the test runner", async () => {
  const root = path.join(dir("synth"), "identities");
  const record = await createSyntheticIdentityForTests({ root, label: "synthetic A" });
  assert.equal(record.synthetic, true);
  const handle = await issueIdentityHandle(record.identityId, { operation: "restore", inputSha256: D1, ttlMs: 60_000 }, { root });
  const resolved = await resolveIdentityHandle(handle, { identityId: record.identityId, operation: "restore", inputSha256: D1 });
  const keyFile = identityFilePathOf(resolved);
  assert.equal(run(KEYGEN, ["-y", keyFile]).stdout.toString().trim(), record.recipient);
  const prior = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    await rejects(createSyntheticIdentityForTests({ root }), "SPEC_INVALID", "synthetic_outside_tests");
  } finally {
    process.env.NODE_TEST_CONTEXT = prior;
  }
});

// ── Handles ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("handles: bound to identity, operation and input digest; expire; revoke; process-global; a restart (fresh process) holds none", async () => {
  const root = path.join(dir("handles"), "identities");
  const a = await createSyntheticIdentityForTests({ root, label: "A" });
  const b = await createSyntheticIdentityForTests({ root, label: "B" });
  const scope = { identityId: a.identityId, operation: "pack", inputSha256: D1 };
  const h = await issueIdentityHandle(a.identityId, { operation: "pack", inputSha256: D1, ttlMs: 60_000 }, { root });
  assert.match(h, /^zrih1_[A-Za-z0-9_-]{43}$/);

  const resolved = await resolveIdentityHandle(h, scope);
  assert.equal(resolved.recipient, a.recipient);
  const keyFile = identityFilePathOf(resolved);
  assert.ok(!JSON.stringify(resolved).includes(keyFile) && !inspect(resolved, { showHidden: true }).includes(keyFile), "a resolved identity does not carry its path");
  assert.throws(() => identityFilePathOf({ ...resolved }), (e) => e.code === "KEY_UNAVAILABLE");

  await rejects(resolveIdentityHandle(h, { ...scope, inputSha256: D2 }), "KEY_UNAVAILABLE", "handle_scope_mismatch");
  await rejects(resolveIdentityHandle(h, { ...scope, operation: "restore" }), "KEY_UNAVAILABLE", "handle_scope_mismatch");
  await rejects(resolveIdentityHandle(h, { ...scope, identityId: b.identityId }), "KEY_UNAVAILABLE", "handle_scope_mismatch");
  await rejects(resolveIdentityHandle("zrih1_" + "A".repeat(43), scope), "KEY_UNAVAILABLE", "handle_unknown");
  await rejects(resolveIdentityHandle("not a handle", scope), "KEY_UNAVAILABLE", "handle_malformed");
  await rejects(resolveIdentityHandle(undefined, scope), "KEY_UNAVAILABLE", "handle_malformed");

  // One table per PROCESS: another instance of the module in this process (Next bundles route handlers and the
  // worker started by instrumentation into separate module graphs) resolves the same grant.
  const sibling = await import(new URL("../../lib/riemann/crypto/identities-server.ts?graph=2", import.meta.url).href);
  assert.equal((await sibling.resolveIdentityHandle(h, scope)).identityId, a.identityId);
  // A restart is a new process: its table is empty, and the persisted ID cannot renew authority.
  const moduleUrl = new URL("../../lib/riemann/crypto/identities-server.ts", import.meta.url).href;
  const probe = `const m = await import(${JSON.stringify(moduleUrl)}); try { await m.resolveIdentityHandle(process.env.H, JSON.parse(process.env.S)); console.log("RESOLVED"); } catch (e) { console.log(e.code + ":" + e.details.reason); }`;
  const restarted = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", probe], {
    env: { PATH: process.env.PATH, H: h, S: JSON.stringify(scope) }, encoding: "utf8", timeout: 60_000,
  });
  assert.equal(restarted.stdout.trim(), "KEY_UNAVAILABLE:handle_unknown", restarted.stderr);

  assert.equal(revokeIdentityHandle(h), true);
  await rejects(resolveIdentityHandle(h, scope), "KEY_UNAVAILABLE", "handle_unknown");

  const short = await issueIdentityHandle(a.identityId, { operation: "pack", inputSha256: D1, ttlMs: 1 }, { root });
  await new Promise((r) => setTimeout(r, 20));
  await rejects(resolveIdentityHandle(short, scope), "IDENTITY_HANDLE_EXPIRED", "handle_expired");

  await rejects(issueIdentityHandle(a.identityId, { operation: "pack", inputSha256: D1, ttlMs: 2 * 60 * 60 * 1000 }, { root }), "SPEC_INVALID", "handle_ttl");
  await rejects(issueIdentityHandle(a.identityId, { operation: "benchmark", inputSha256: D1, ttlMs: 1000 }, { root }), "SPEC_INVALID", "handle_operation");
  await rejects(issueIdentityHandle(a.identityId, { operation: "pack", inputSha256: "abc", ttlMs: 1000 }, { root }), "SPEC_INVALID", "handle_input_digest");
  await rejects(issueIdentityHandle("4b6f2a51-0c7d-4e3b-9a1f-2d3c4b5a6f70", { operation: "pack", inputSha256: D1, ttlMs: 1000 }, { root }), "KEY_UNAVAILABLE", "identity_unknown");
});

test("a key file that later loosens its mode or stops matching its record is KEY_UNAVAILABLE at resolution", async () => {
  const root = path.join(dir("tamper"), "identities");
  const a = await createSyntheticIdentityForTests({ root, label: "A" });
  const scope = { identityId: a.identityId, operation: "restore", inputSha256: D1 };
  const h = await issueIdentityHandle(a.identityId, { operation: "restore", inputSha256: D1, ttlMs: 60_000 }, { root });
  const keyFile = path.join(root, `${a.identityId}.key`);
  chmodSync(keyFile, 0o644);
  await rejects(resolveIdentityHandle(h, scope), "KEY_UNAVAILABLE", "identity_permissions");
  chmodSync(keyFile, 0o600);
  const other = run(KEYGEN, []).stdout;
  writeFileSync(keyFile, other);
  const e = await rejects(resolveIdentityHandle(h, scope), "KEY_UNAVAILABLE", "identity_mismatch");
  assert.ok(!inspect(e).includes("AGE-SECRET-KEY-") && !inspect(e).includes(keyFile));
});

test("the low-level provider: decrypt with a broad-permission identity file is refused before age runs", async () => {
  const work = dir("lowlevel");
  const keyFile = path.join(work, "k.txt");
  writeFileSync(keyFile, run(KEYGEN, []).stdout, { mode: 0o600 });
  const recipient = run(KEYGEN, ["-y", keyFile]).stdout.toString().trim();
  const plain = path.join(work, "p.bin");
  writeFileSync(plain, "hello", { mode: 0o600 });
  const enc = path.join(work, "c.age");
  await ageEncrypt(plain, enc, [recipient]);
  const out = path.join(work, "o.bin");
  const ok = await ageDecrypt(enc, out, keyFile);
  assert.equal(readFileSync(out, "utf8"), "hello");
  assert.equal(ok.stanzaCount, 1);
  chmodSync(keyFile, 0o644);
  const out2 = path.join(work, "o2.bin");
  await rejects(ageDecrypt(enc, out2, keyFile), "KEY_UNAVAILABLE", "identity_permissions");
  assert.equal(existsSync(out2), false);
  // Exclusive create: an existing output is never overwritten.
  chmodSync(keyFile, 0o600);
  await rejects(ageDecrypt(enc, out, keyFile), "OUTPUT_ADOPTION_FAILED", "output_exists");
  assert.equal(readFileSync(out, "utf8"), "hello");
  // A staging directory others can read is refused.
  const open = dir("open");
  chmodSync(open, 0o755);
  await rejects(ageEncrypt(plain, path.join(open, "c.age"), [recipient]), "RESOURCE_UNAVAILABLE", "staging_not_private");
  // A pre-aborted signal and a 1 ms limit: nothing is left behind.
  const controller = new AbortController();
  controller.abort();
  await rejects(ageEncrypt(plain, path.join(work, "c2.age"), [recipient], { signal: controller.signal }), "CANCELLED");
  const big = path.join(work, "big.bin");
  writeFileSync(big, Buffer.alloc(64 << 20, 7), { mode: 0o600 });
  await rejects(ageEncrypt(big, path.join(work, "c3.age"), [recipient], { timeoutMs: 1 }), "TIMEOUT", "timeout");
  assert.equal(existsSync(path.join(work, "c2.age")) || existsSync(path.join(work, "c3.age")), false);
  // Recipients are validated before argv: an SSH key never reaches age.
  await rejects(ageEncrypt(plain, path.join(work, "c4.age"), ["ssh-ed25519 AAAA"]), "RECIPIENT_INVALID", "ssh_recipient_unsupported");
  assert.equal(existsSync(path.join(work, "c4.age")), false);
});
