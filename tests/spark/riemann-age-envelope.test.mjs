/**
 * RIEMANN `age-x25519/v1` ENVELOPE PIPELINE (P05-T04..T07). Runs on the DGX Spark with the pinned age v1.3.2
 * provider. Synthetic identities only, in a temporary directory deleted afterwards. These are integration checks of
 * Studio's use of upstream age, not a proof of cipher security.
 *
 * Held here:
 *  - round trip through encryptZre (encrypt → decrypt with the recovery identity → full inner verify → source digest)
 *    and decryptAndRestore for 0 B, 1 B, 5 MiB random and a multi-chunk Zstd container; all three evidence
 *    dimensions "passed" only from those checks;
 *  - two encryptions of the same container have different ciphertext hashes and restore identical bytes;
 *  - the selected set must contain the recovery recipient (none is added); every selected recipient can restore;
 *  - wrong identity → AUTHENTICATION_FAILED; truncated and one-byte-corrupted ciphertext → refused AND the staging
 *    directory is empty afterwards — the prefix-leak regression: the test first shows the plain age CLI DOES leave an
 *    authenticated prefix on exactly these inputs, so an empty staging directory is the pipeline's doing;
 *  - an authentic envelope around a MALFORMED inner container → envelopeAuthentication "passed", integrity "failed",
 *    nothing kept (both on export verification and on restore);
 *  - armored/garbage input, a drifted provider, a missing provider, and expired/mismatched authorizations refuse;
 *  - interoperability with the plain pinned CLI in both directions, plus a known-answer identity;
 *  - secret-leak regression: no outcome, error, inspect() output or console/stdout/stderr text produced on the failure
 *    paths contains "AGE-SECRET-KEY-", an identity file path or an authorization handle; ciphertexts and records
 *    contain no secret key text.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspect } from "node:util";

import { encodeZreBytes } from "../../lib/riemann/container/index.ts";
import { pinnedAgeExecutablePath } from "../../lib/riemann/crypto/age-provider-server.ts";
import { decryptAndRestore, encryptZre } from "../../lib/riemann/crypto/envelope-server.ts";
import {
  createSyntheticIdentityForTests,
  identityFilePathOf,
  issueIdentityHandle,
  registerIdentityFromFile,
  resolveIdentityHandle,
} from "../../lib/riemann/crypto/identities-server.ts";
import { encodeBech32 } from "../../lib/riemann/crypto/recipients.ts";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-age-envelope-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));
const ROOT = path.join(TMP, "identities");
const WORK = path.join(TMP, "work");
mkdirSync(WORK, { mode: 0o700 });
const AGE = await pinnedAgeExecutablePath("age");
const KEYGEN = await pinnedAgeExecutablePath("age-keygen");
const runAge = (args, opts = {}) => spawnSync(AGE, args, { env: {}, maxBuffer: 64 << 20, ...opts });

/** Everything the failure paths produce, for the secret-leak regression. */
const TRANSCRIPT = [];
const SECRET_PATHS = new Set();
const HANDLES = new Set();
const note = (value) => {
  TRANSCRIPT.push(typeof value === "string" ? value : `${JSON.stringify(value)}\n${inspect(value, { depth: 8, showHidden: true })}`);
  return value;
};

const A = await createSyntheticIdentityForTests({ root: ROOT, label: "recovery A" });
const B = await createSyntheticIdentityForTests({ root: ROOT, label: "other B" });
const C = await createSyntheticIdentityForTests({ root: ROOT, label: "outsider C" });
for (const id of [A, B, C]) SECRET_PATHS.add(path.join(ROOT, `${id.identityId}.key`));

let n = 0;
function staging() {
  const d = path.join(TMP, `staging-${++n}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
}
function workFile(name, bytes) {
  const f = path.join(WORK, `${++n}-${name}`);
  writeFileSync(f, bytes, { mode: 0o600 });
  return f;
}
async function handleFor(identity, operation, inputSha256, ttlMs = 60_000) {
  const h = await issueIdentityHandle(identity.identityId, { operation, inputSha256, ttlMs }, { root: ROOT });
  HANDLES.add(h);
  return h;
}
async function keyFileOf(identity) {
  const h = await handleFor(identity, "verify", sha("key lookup"));
  return identityFilePathOf(await resolveIdentityHandle(h, { identityId: identity.identityId, operation: "verify", inputSha256: sha("key lookup") }));
}
async function container(bytes, options = { codec: "zstd" }) {
  const { container: zre } = await encodeZreBytes(bytes, options);
  return { zrePath: workFile("inner.zre", zre), zre, sourceSha256: sha(bytes) };
}
async function pack(bytes, { recipients = [A.recipient], recovery = A, zre: given, providerRoot } = {}) {
  const inner = given ?? (await container(bytes));
  const stagingDir = staging();
  const outcome = await encryptZre({
    zrePath: inner.zrePath,
    stagingDir,
    recipients,
    recovery: { identityId: recovery.identityId, handle: await handleFor(recovery, "pack", inner.sourceSha256) },
    sourceSha256: inner.sourceSha256,
    providerRoot,
  });
  return { outcome, stagingDir, inner };
}
async function restore(agePath, identity = A, expectedSourceSha256 = null) {
  const stagingDir = staging();
  const outcome = await decryptAndRestore({
    agePath,
    stagingDir,
    identityId: identity.identityId,
    handle: await handleFor(identity, "restore", sha(readFileSync(agePath))),
    expectedSourceSha256,
  });
  return { outcome, stagingDir };
}
const PASSED = { envelopeAuthentication: "passed", integrity: "passed", bitExactRoundTrip: "passed" };
const dims = (e) => ({ envelopeAuthentication: e.envelopeAuthentication, integrity: e.integrity, bitExactRoundTrip: e.bitExactRoundTrip });

// ── Round trips ──────────────────────────────────────────────────────────────────────────────────────────────────

const textish = Buffer.from(Array.from({ length: 40_000 }, (_, i) => `line ${i % 977} of a compressible corpus\n`).join(""));
for (const [label, bytes, opts] of [
  ["0 B", Buffer.alloc(0), { codec: "zstd" }],
  ["1 B", Buffer.from([0x5a]), { codec: "zstd" }],
  ["5 MiB random", randomBytes(5 * 1024 * 1024), { codec: "zstd" }],
  ["multi-chunk Zstd (64 KiB chunks)", textish, { codec: "zstd", chunkTarget: 65_536, filenameAdvisory: "corpus.txt" }],
]) {
  test(`round trip: ${label} — encrypt, self-verify, restore byte-exact`, async () => {
    const inner = await container(bytes, opts);
    const { outcome, stagingDir } = await pack(bytes, { zre: inner });
    assert.equal(outcome.ok, true, JSON.stringify(outcome));
    assert.deepEqual(dims(outcome.evidence), PASSED);
    assert.equal(outcome.evidence.authorSignature, "not_applicable");
    assert.equal(outcome.profileId, "age-x25519/v1");
    assert.equal(outcome.sourceSha256, sha(bytes));
    assert.equal(outcome.sourceBytes, String(bytes.length));
    assert.equal(outcome.innerSha256, sha(inner.zre));
    assert.equal(outcome.innerBytes, String(inner.zre.length));
    const cipher = readFileSync(outcome.ciphertextPath);
    assert.equal(sha(cipher), outcome.ciphertextSha256);
    assert.equal(String(cipher.length), outcome.ciphertextBytes);
    assert.deepEqual(readdirSync(stagingDir), [path.basename(outcome.ciphertextPath)], "only the ciphertext remains");
    assert.ok(!cipher.includes(Buffer.from("AGE-SECRET-KEY-")));

    const r = await restore(outcome.ciphertextPath, A, sha(bytes));
    assert.equal(r.outcome.ok, true, JSON.stringify(r.outcome));
    assert.deepEqual(dims(r.outcome.evidence), PASSED);
    assert.equal(sha(readFileSync(r.outcome.restoredPath)), sha(bytes));
    assert.equal(r.outcome.restoredBytes, String(bytes.length));
    assert.equal(r.outcome.innerSha256, sha(inner.zre));
    assert.equal(r.outcome.filenameAdvisory, opts.filenameAdvisory ?? null);
    assert.deepEqual(readdirSync(r.stagingDir), [path.basename(r.outcome.restoredPath)], "only the verified restored file remains");
  });
}

test("fresh randomness: two encryptions differ, both restore identical bytes; without an expected digest bitExact is not_run", async () => {
  const bytes = randomBytes(200_000);
  const inner = await container(bytes);
  const one = await pack(bytes, { zre: inner });
  const two = await pack(bytes, { zre: inner });
  assert.equal(one.outcome.ok && two.outcome.ok, true);
  assert.notEqual(one.outcome.ciphertextSha256, two.outcome.ciphertextSha256);
  const r1 = await restore(one.outcome.ciphertextPath);
  const r2 = await restore(two.outcome.ciphertextPath);
  assert.equal(r1.outcome.restoredSha256, sha(bytes));
  assert.equal(r2.outcome.restoredSha256, sha(bytes));
  assert.equal(r1.outcome.evidence.bitExactRoundTrip, "not_run");
  assert.equal(r1.outcome.evidence.integrity, "passed");
  // A wrong expected digest is refused and nothing is kept.
  const wrong = await restore(one.outcome.ciphertextPath, A, sha("something else"));
  assert.equal(wrong.outcome.ok, false);
  assert.equal(wrong.outcome.code, "INTEGRITY_FAILED");
  assert.equal(wrong.outcome.evidence.bitExactRoundTrip, "failed");
  assert.deepEqual(readdirSync(wrong.stagingDir), []);
});

test("recipients: the recovery recipient must be selected (none added); canonical order; every selected recipient restores", async () => {
  const bytes = Buffer.from("multi-recipient payload");
  const missing = await pack(bytes, { recipients: [B.recipient], recovery: A });
  assert.equal(missing.outcome.ok, false);
  assert.equal(missing.outcome.code, "RECIPIENT_INVALID");
  assert.equal(missing.outcome.details.reason, "recovery_recipient_missing");
  assert.deepEqual(readdirSync(missing.stagingDir), []);

  const dup = await pack(bytes, { recipients: [A.recipient, A.recipient] });
  assert.equal(dup.outcome.code, "RECIPIENT_INVALID");
  assert.equal(dup.outcome.details.reason, "duplicate_recipient");

  const both = await pack(bytes, { recipients: [B.recipient, A.recipient] });
  assert.equal(both.outcome.ok, true);
  assert.deepEqual(both.outcome.recipients.map((r) => r.recipient), [A.recipient, B.recipient].sort());
  const header = readFileSync(both.outcome.ciphertextPath).toString("latin1");
  assert.equal(header.split("\n").filter((l) => l.startsWith("-> ")).length, 2, "exactly the two selected stanzas");
  assert.equal((await restore(both.outcome.ciphertextPath, B, sha(bytes))).outcome.ok, true);
  const outsider = await restore(both.outcome.ciphertextPath, C);
  assert.equal(note(outsider.outcome).code, "AUTHENTICATION_FAILED");
  assert.equal(outsider.outcome.details.reason, "no_identity_matched");
  assert.deepEqual(readdirSync(outsider.stagingDir), []);
});

// ── Fail-closed decryption: the prefix-leak regression ───────────────────────────────────────────────────────────

test("truncated and one-byte-corrupted ciphertext: the plain CLI leaks a prefix; the pipeline refuses and leaves nothing", async () => {
  const bytes = randomBytes(1024 * 1024);
  const { outcome } = await pack(bytes);
  assert.equal(outcome.ok, true);
  const cipher = readFileSync(outcome.ciphertextPath);
  const keyFile = await keyFileOf(A);

  const truncated = workFile("truncated.zre.age", cipher.subarray(0, cipher.length >> 1));
  const corrupted = Buffer.from(cipher);
  corrupted[corrupted.length - 1000] ^= 0x40;
  const corruptedPath = workFile("corrupted.zre.age", corrupted);
  const appended = workFile("appended.zre.age", Buffer.concat([cipher, Buffer.from("tail")]));

  for (const [label, file] of [["truncated", truncated], ["corrupted", corruptedPath], ["appended", appended]]) {
    // The hazard is real on this exact input: upstream age exits 1 AFTER writing authenticated plaintext.
    const probeDir = staging();
    const probe = path.join(probeDir, "probe.out");
    const cli = runAge(["-d", "-i", keyFile, "-o", probe, file]);
    assert.equal(cli.status, 1, `${label}: age refuses`);
    assert.ok(existsSync(probe) && readFileSync(probe).length > 0, `${label}: age left a decrypted prefix behind`);
    rmSync(probeDir, { recursive: true });

    const r = await restore(file);
    note(r.outcome);
    assert.equal(r.outcome.ok, false, label);
    assert.equal(r.outcome.code, "AUTHENTICATION_FAILED", label);
    assert.equal(r.outcome.evidence.envelopeAuthentication, "failed", label);
    assert.equal(r.outcome.evidence.integrity, "not_run", label);
    assert.equal(r.outcome.cleanup, "removed", label);
    assert.deepEqual(readdirSync(r.stagingDir), [], `${label}: no decrypted byte remains in staging`);
  }
});

test("an authentic envelope around a malformed inner container: envelope passed, integrity failed, nothing kept", async () => {
  const bytes = Buffer.from(Array.from({ length: 3000 }, (_, i) => `row ${i}\n`).join(""));
  const inner = await container(bytes, { codec: "zstd", chunkTarget: 4096 });
  const bad = Buffer.from(inner.zre);
  bad[bad.length - 1] ^= 0x01; // the terminal's own digest: an INTEGRITY_FAILED the decoder reaches only after every chunk
  const badInner = { zrePath: workFile("bad.zre", bad), zre: bad, sourceSha256: inner.sourceSha256 };

  const exported = await pack(bytes, { zre: badInner });
  note(exported.outcome);
  assert.equal(exported.outcome.ok, false);
  assert.equal(exported.outcome.code, "INTEGRITY_FAILED");
  assert.deepEqual(dims(exported.outcome.evidence), { envelopeAuthentication: "passed", integrity: "failed", bitExactRoundTrip: "not_run" });
  assert.deepEqual(readdirSync(exported.stagingDir), [], "the ciphertext of an unverifiable container is not kept either");

  // The same malformed container, encrypted by the plain CLI, restores to nothing.
  const enc = path.join(WORK, `${++n}-bad.zre.age`);
  assert.equal(runAge(["-r", A.recipient, "-o", enc, badInner.zrePath]).status, 0);
  const r = await restore(enc, A, inner.sourceSha256);
  note(r.outcome);
  assert.equal(r.outcome.ok, false);
  assert.deepEqual(dims(r.outcome.evidence), { envelopeAuthentication: "passed", integrity: "failed", bitExactRoundTrip: "not_run" });
  assert.deepEqual(readdirSync(r.stagingDir), []);

  // A container whose declared original is not the expected source: integrity passes, bit-exact fails.
  const other = await container(Buffer.from("a different original"));
  const mismatched = await pack(bytes, { zre: { ...other, sourceSha256: inner.sourceSha256 } });
  assert.equal(mismatched.outcome.ok, false);
  assert.deepEqual(dims(mismatched.outcome.evidence), { envelopeAuthentication: "passed", integrity: "passed", bitExactRoundTrip: "failed" });
  assert.deepEqual(readdirSync(mismatched.stagingDir), []);
});

test("armored and non-age input are refused before an identity is used; staging stays empty", async () => {
  const inner = await container(Buffer.from("armor"));
  const armored = path.join(WORK, `${++n}-armored.age`);
  assert.equal(runAge(["-a", "-r", A.recipient, "-o", armored, inner.zrePath]).status, 0);
  for (const file of [armored, workFile("garbage.age", "hello\n"), workFile("empty.age", "")]) {
    const r = await restore(file);
    note(r.outcome);
    assert.equal(r.outcome.ok, false);
    assert.equal(r.outcome.code, "FORMAT_UNSUPPORTED");
    assert.deepEqual(readdirSync(r.stagingDir), []);
  }
});

// ── Refusals before work ─────────────────────────────────────────────────────────────────────────────────────────

test("provider drift and a missing provider refuse the pipeline; nothing is written", async () => {
  const drifted = path.join(TMP, "drifted-root");
  const dist = path.join(drifted, "age", "v1.3.2", "dist");
  mkdirSync(dist, { recursive: true, mode: 0o700 });
  const copy = readFileSync(AGE);
  copy[4096] ^= 0xff;
  writeFileSync(path.join(dist, "age"), copy, { mode: 0o700 });
  copyFileSync(KEYGEN, path.join(dist, "age-keygen"));
  const d = await pack(Buffer.from("drift"), { providerRoot: drifted });
  note(d.outcome);
  assert.equal(d.outcome.code, "PROVIDER_DRIFT");
  assert.deepEqual(dims(d.outcome.evidence), { envelopeAuthentication: "not_run", integrity: "not_run", bitExactRoundTrip: "not_run" });
  assert.deepEqual(readdirSync(d.stagingDir), []);

  const missing = await pack(Buffer.from("missing"), { providerRoot: path.join(TMP, "no-such-root") });
  note(missing.outcome);
  assert.equal(missing.outcome.code, "PROVIDER_UNAVAILABLE");
  assert.match(missing.outcome.message, /acquire-age\.sh/);
  assert.deepEqual(readdirSync(missing.stagingDir), []);
});

test("authorizations: expired, wrong operation, wrong input digest and wrong identity all refuse", async () => {
  const bytes = Buffer.from("authorization scope");
  const inner = await container(bytes);
  const attempt = async (handle, identityId = A.identityId) => {
    const stagingDir = staging();
    const outcome = note(await encryptZre({ zrePath: inner.zrePath, stagingDir, recipients: [A.recipient], recovery: { identityId, handle }, sourceSha256: inner.sourceSha256 }));
    assert.deepEqual(readdirSync(stagingDir), []);
    return outcome;
  };
  const expired = await handleFor(A, "pack", inner.sourceSha256, 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await attempt(expired)).code, "IDENTITY_HANDLE_EXPIRED");
  assert.equal((await attempt(await handleFor(A, "restore", inner.sourceSha256))).code, "KEY_UNAVAILABLE");
  assert.equal((await attempt(await handleFor(A, "pack", sha("other input")))).code, "KEY_UNAVAILABLE");
  assert.equal((await attempt(await handleFor(B, "pack", inner.sourceSha256))).code, "KEY_UNAVAILABLE");
  assert.equal((await attempt("zrih1_" + "x".repeat(43))).code, "KEY_UNAVAILABLE");

  // Restore: a handle bound to another ciphertext does not open this one.
  const { outcome } = await pack(bytes, { zre: inner });
  const stagingDir = staging();
  const r = note(await decryptAndRestore({
    agePath: outcome.ciphertextPath, stagingDir, identityId: A.identityId,
    handle: await handleFor(A, "restore", sha("another ciphertext")),
  }));
  assert.equal(r.code, "KEY_UNAVAILABLE");
  assert.deepEqual(readdirSync(stagingDir), []);
});

// ── Interoperability ─────────────────────────────────────────────────────────────────────────────────────────────

test("interop: the plain CLI decrypts what the pipeline encrypted, and the pipeline restores what the CLI encrypted", async () => {
  const bytes = randomBytes(300_000);
  const inner = await container(bytes, { codec: "zstd", chunkTarget: 65_536 });
  const { outcome } = await pack(bytes, { zre: inner });
  const keyFile = await keyFileOf(A);
  const out = runAge(["-d", "-i", keyFile, outcome.ciphertextPath]);
  assert.equal(out.status, 0);
  assert.equal(sha(out.stdout), sha(inner.zre), "upstream age recovers the exact inner container");

  const enc = path.join(WORK, `${++n}-cli.zre.age`);
  assert.equal(runAge(["-r", B.recipient, "-r", A.recipient, "-o", enc, inner.zrePath]).status, 0);
  const r = await restore(enc, B, sha(bytes));
  assert.equal(r.outcome.ok, true);
  assert.equal(r.outcome.restoredSha256, sha(bytes));
});

test("known answer: a fixed secret registered from a file, CLI-encrypted to its age-keygen -y recipient, restores in the pipeline", async () => {
  const src = path.join(TMP, "known-src");
  mkdirSync(src, { mode: 0o700 });
  const secret = encodeBech32("age-secret-key-", Uint8Array.from({ length: 32 }, (_, i) => 255 - i)).toUpperCase();
  const keyFile = path.join(src, "known.txt");
  writeFileSync(keyFile, `${secret}\n`, { mode: 0o600 });
  SECRET_PATHS.add(keyFile);
  const recipient = spawnSync(KEYGEN, ["-y", keyFile], { env: {} }).stdout.toString().trim();
  const record = await registerIdentityFromFile(keyFile, { root: ROOT, label: "known answer" });
  SECRET_PATHS.add(path.join(ROOT, `${record.identityId}.key`));
  assert.equal(record.recipient, recipient);
  const bytes = Buffer.from("known-answer payload\n");
  const inner = await container(bytes);
  const enc = path.join(WORK, `${++n}-known.zre.age`);
  assert.equal(runAge(["-r", recipient, "-o", enc, inner.zrePath]).status, 0);
  const r = await restore(enc, record, sha(bytes));
  assert.equal(r.outcome.ok, true);
  assert.equal(readFileSync(r.outcome.restoredPath, "utf8"), "known-answer payload\n");
});

// ── Secret-leak regression (runs last: it reads what the failure paths above recorded) ───────────────────────────

test("secret-leak regression: failure paths, logs and artifacts carry no secret key text, identity path or handle", async () => {
  // Drive more failure paths here while capturing every console/stdout/stderr write of this process.
  const captured = [];
  const originals = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite = process.stderr.write.bind(process.stderr);
  for (const k of Object.keys(originals)) console[k] = (...args) => { captured.push(args.map(String).join(" ")); };
  process.stdout.write = (chunk, ...rest) => { captured.push(String(chunk)); return stdoutWrite(chunk, ...rest); };
  process.stderr.write = (chunk, ...rest) => { captured.push(String(chunk)); return stderrWrite(chunk, ...rest); };
  try {
    const bytes = randomBytes(150_000);
    const { outcome } = await pack(bytes);
    const cipher = readFileSync(outcome.ciphertextPath);
    note((await restore(workFile("t.age", cipher.subarray(0, 100_000)))).outcome);
    note((await restore(outcome.ciphertextPath, C)).outcome);
    // A damaged key file in the registry: resolution refuses without quoting it.
    const D = await createSyntheticIdentityForTests({ root: ROOT, label: "damaged D" });
    const dKey = path.join(ROOT, `${D.identityId}.key`);
    SECRET_PATHS.add(dKey);
    const h = await handleFor(D, "restore", sha(cipher));
    const original = readFileSync(dKey, "utf8");
    writeFileSync(dKey, original.replace(/AGE-SECRET-KEY-1([A-Z0-9])/, (m, c) => `AGE-SECRET-KEY-1${c === "Q" ? "P" : "Q"}`));
    const stagingDir = staging();
    note(await decryptAndRestore({ agePath: outcome.ciphertextPath, stagingDir, identityId: D.identityId, handle: h }));
    try {
      await registerIdentityFromFile(dKey, { root: path.join(TMP, "other-registry"), label: "x" });
    } catch (error) {
      note(error);
      note(String(error.stack));
    }
  } finally {
    Object.assign(console, originals);
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
  const text = [...TRANSCRIPT, ...captured].join("\n");
  assert.ok(TRANSCRIPT.length >= 15, `the failure paths were exercised (${TRANSCRIPT.length})`);
  assert.ok(!text.includes("AGE-SECRET-KEY-"), "no secret key text");
  assert.ok(!/age-secret-key-1/i.test(text), "no secret key text in any case");
  for (const p of SECRET_PATHS) assert.ok(!text.includes(p), "no identity file path");
  assert.ok(!text.includes(ROOT), "no identity registry path");
  for (const h of HANDLES) assert.ok(!text.includes(h), "no authorization handle");
  // Records and ciphertexts in the working tree carry no secret key text.
  for (const name of readdirSync(ROOT).filter((f) => f.endsWith(".json"))) {
    assert.ok(!readFileSync(path.join(ROOT, name), "utf8").includes("AGE-SECRET-KEY-"), name);
  }
  for (const name of readdirSync(WORK).filter((f) => f.endsWith(".age"))) {
    assert.ok(!readFileSync(path.join(WORK, name)).includes(Buffer.from("AGE-SECRET-KEY-")), name);
  }
});
