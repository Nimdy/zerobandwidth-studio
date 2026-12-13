/**
 * RIEMANN `age-mlkem768x25519/v1` — UPSTREAM age's HYBRID POST-QUANTUM MODE AS A SEPARATE ENVELOPE PROFILE
 * (2026-12-02; docs/riemann/04 §3a). Runs on the DGX Spark with the pinned age v1.3.2 provider. Synthetic identities
 * only, in a temporary directory deleted afterwards. These check Studio's integration of upstream age (`age-keygen
 * -pq`, `-> mlkem768x25519` stanzas); they prove nothing about the hybrid KEM itself, which is upstream's.
 *
 * Held here (each fails without its guard):
 *  - hybrid recipient parsing: Bech32 under HRP "age1pq", exactly 1,216 bytes (1,959 characters), checksum, case,
 *    whitespace, a pasted secret key never echoed; real `age-keygen -pq` output validates and matches `age-keygen -y`;
 *  - profile homogeneity, the downgrade defence: a classical recipient in a post-quantum set (and the reverse) is
 *    RECIPIENT_INVALID with its own reason, from the set normalizer, ageEncrypt and encryptZre, BEFORE age runs (the
 *    provider root given does not exist, so reaching age would be PROVIDER_UNAVAILABLE instead); a classical recovery
 *    identity for a post-quantum export is refused too;
 *  - header-derived profile: all mlkem768x25519 → the hybrid profile, all X25519 → the classical one; a mixed header,
 *    a malformed hybrid stanza and an unknown type derive none, and a restore of a crafted mixed header reports NO
 *    profile (never the hybrid one) and leaves nothing behind; `inspectAgeHeader` keeps its X25519-only contract;
 *  - a real post-quantum round trip: synthetic hybrid identity, encryptZre (pack, decrypt-verify), decryptAndRestore,
 *    byte-exact, every header stanza mlkem768x25519, the profile read from the header;
 *  - old X25519 archives restore unchanged: the frozen 2026-12-01 fixture restores through decryptAndRestore to its
 *    exact original under `age-x25519/v1`, and the classical ToolPin's launch policy hash is the original one;
 *  - identities: a hybrid record carries `kind`, a native record keeps exactly its original keys, a record whose
 *    `kind` disagrees with its recipient is damaged;
 *  - the capability probe: v1.3.2 reports, `-pq` works; the version rule.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { loadScrubConfig, scanBytes } from "../../scripts/release-scrub.mjs";
import { RiemannContractError } from "../../lib/riemann/contracts.ts";
import { encodeZreBytes } from "../../lib/riemann/container/index.ts";
import {
  AGE_PQ_PROFILE_ID,
  AGE_PROFILE_ID,
  ageArgv,
  ageCapabilities,
  ageDecrypt,
  ageEncrypt,
  ageToolPin,
  ageVersionSupportsPostQuantum,
  inspectAgeHeader,
  inspectAgeHeaderProfile,
  pinnedAgeExecutablePath,
} from "../../lib/riemann/crypto/age-provider-server.ts";
import { decryptAndRestore, encryptZre } from "../../lib/riemann/crypto/envelope-server.ts";
import {
  createSyntheticIdentityForTests,
  getIdentityRecord,
  identityFilePathOf,
  identityKind,
  issueIdentityHandle,
  registerIdentityFromFile,
  resolveIdentityHandle,
} from "../../lib/riemann/crypto/identities-server.ts";
import {
  AGE_PQ_RECIPIENT_LENGTH,
  decodeBech32,
  encodeBech32,
  isHybridRecipient,
  normalizeAnyRecipient,
  normalizeHybridRecipient,
  normalizeRecipient,
  normalizeRecipientSet,
  recipientFromPublicKey,
} from "../../lib/riemann/crypto/recipients.ts";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const TMP = mkdtempSync(path.join(os.tmpdir(), "riemann-age-pq-"));
test.after(() => rmSync(TMP, { recursive: true, force: true }));
const ROOT = path.join(TMP, "identities");
const WORK = path.join(TMP, "work");
mkdirSync(WORK, { mode: 0o700 });
const MISSING_PROVIDER = path.join(TMP, "no-provider-here");

const AGE = await pinnedAgeExecutablePath("age");
const KEYGEN = await pinnedAgeExecutablePath("age-keygen");
const run = (exe, args, opts = {}) => spawnSync(exe, args, { env: {}, maxBuffer: 64 << 20, ...opts });

const bytes = (seed, n) => Uint8Array.from({ length: n }, (_, i) => (seed * 131 + i * 7) & 0xff);
const PQ = (seed) => encodeBech32("age1pq", bytes(seed, 1216));
const X = (seed) => recipientFromPublicKey(bytes(seed, 32));

function refusal(fn, code, reason) {
  let caught = null;
  try { fn(); } catch (error) { caught = error; }
  assert.ok(caught instanceof RiemannContractError, `expected ${code}/${reason}, got ${caught}`);
  assert.equal(caught.code, code);
  if (reason) assert.equal(caught.details.reason, reason);
  return caught;
}
async function rejects(promise, code, reason) {
  let caught = null;
  try { await promise; } catch (error) { caught = error; }
  assert.ok(caught instanceof RiemannContractError, `expected ${code}/${reason}, got ${caught}`);
  assert.equal(caught.code, code);
  if (reason) assert.equal(caught.details.reason, reason);
  return caught;
}

// Every top-level await comes before the first test(): an await between tests let the file end before them.
const P1 = await createSyntheticIdentityForTests({ root: ROOT, label: "pq recovery", postQuantum: true });
const P2 = await createSyntheticIdentityForTests({ root: ROOT, label: "pq colleague", postQuantum: true });
const C1 = await createSyntheticIdentityForTests({ root: ROOT, label: "classical" });

let n = 0;
function staging() {
  const d = path.join(TMP, `staging-${++n}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
}
function workFile(name, content) {
  const f = path.join(WORK, `${++n}-${name}`);
  writeFileSync(f, content, { mode: 0o600 });
  return f;
}
const handleFor = (identity, operation, inputSha256) => issueIdentityHandle(identity.identityId, { operation, inputSha256, ttlMs: 60_000 }, { root: ROOT });
async function container(source) {
  const { container: zre } = await encodeZreBytes(source, { codec: "zstd" });
  return { zrePath: workFile("inner.zre", zre), zre, sourceSha256: sha(source) };
}
/** The recipient-stanza types of a binary age header, in order. */
function stanzaTypes(file) {
  const text = readFileSync(file).subarray(0, 64 * 1024).toString("latin1");
  const header = text.slice(0, text.indexOf("\n--- ") + 1);
  return header.split("\n").filter((line) => line.startsWith("-> ")).map((line) => line.slice(3).split(" ")[0]);
}

// ── Recipients ───────────────────────────────────────────────────────────────────────────────────────────────────

test("hybrid recipients: HRP age1pq, exactly 1,216 bytes / 1,959 characters, checksum, case, whitespace; never echoed", () => {
  const good = PQ(1);
  assert.equal(good.length, AGE_PQ_RECIPIENT_LENGTH);
  assert.equal(AGE_PQ_RECIPIENT_LENGTH, 1959);
  const n1 = normalizeHybridRecipient(good);
  assert.equal(n1.recipient, good);
  assert.equal(n1.fingerprint, sha(good));
  assert.equal(normalizeHybridRecipient(good.toUpperCase()).recipient, good, "all-uppercase is canonicalized");
  assert.equal(normalizeHybridRecipient(`  ${good}\n`).recipient, good, "surrounding whitespace is trimmed");
  refusal(() => normalizeHybridRecipient(good.slice(0, 30).toUpperCase() + good.slice(30)), "RECIPIENT_INVALID", "mixed_case");
  refusal(() => normalizeHybridRecipient(`${good.slice(0, 900)} ${good.slice(900)}`), "RECIPIENT_INVALID", "whitespace");
  const flipped = good.slice(0, -1) + (good.endsWith("q") ? "p" : "q");
  refusal(() => normalizeHybridRecipient(flipped), "RECIPIENT_INVALID", "bad_checksum");
  refusal(() => normalizeHybridRecipient(encodeBech32("age1pq", bytes(1, 1215))), "RECIPIENT_INVALID", "wrong_length");
  refusal(() => normalizeHybridRecipient(encodeBech32("age1pq", bytes(1, 32))), "RECIPIENT_INVALID", "wrong_length");
  refusal(() => normalizeHybridRecipient(encodeBech32("age1pq", bytes(1, 1217))), "RECIPIENT_INVALID", "too_long");
  refusal(() => normalizeHybridRecipient(encodeBech32("age1pr", bytes(1, 1216))), "RECIPIENT_INVALID", "wrong_hrp");
  refusal(() => normalizeHybridRecipient(X(1)), "RECIPIENT_INVALID", "wrong_hrp");
  refusal(() => normalizeHybridRecipient(`${good}q`), "RECIPIENT_INVALID", "too_long");
  refusal(() => normalizeHybridRecipient(""), "RECIPIENT_INVALID", "empty");
  refusal(() => normalizeHybridRecipient(7), "RECIPIENT_INVALID", "not_a_string");
  const secret = encodeBech32("age-secret-key-pq-", bytes(9, 32)).toUpperCase();
  const e = refusal(() => normalizeHybridRecipient(secret), "RECIPIENT_INVALID", "wrong_hrp");
  assert.ok(!e.message.includes(secret) && !JSON.stringify(e.details).includes(secret) && !e.message.includes("AGE-SECRET-KEY-"));
  // The classical validator is unchanged: it still refuses every hybrid recipient (a real one is simply too long).
  refusal(() => normalizeRecipient(good), "RECIPIENT_INVALID", "too_long");
  assert.equal(normalizeAnyRecipient(good).kind, "mlkem768x25519");
  assert.equal(normalizeAnyRecipient(X(1)).kind, "x25519");
});

test("real age-keygen -pq output validates: 1,959 characters, a 1,216-byte payload, and the same recipient age-keygen -y prints", () => {
  const keyFile = path.join(WORK, "cli-pq.txt");
  const made = run(KEYGEN, ["-pq", "-o", keyFile]);
  assert.equal(made.status, 0, made.stderr.toString());
  const text = readFileSync(keyFile, "utf8");
  const comment = /^# public key: (age1pq1[0-9a-z]+)$/m.exec(text)[1];
  assert.match(text, /^AGE-SECRET-KEY-PQ-1[0-9A-Z]{58}$/m, "a 32-byte seed under AGE-SECRET-KEY-PQ-");
  const normalized = normalizeHybridRecipient(comment);
  assert.equal(normalized.recipient.length, 1959);
  assert.equal(decodeBech32(comment, 1959).data.length, 1216);
  assert.equal(run(KEYGEN, ["-y", keyFile]).stdout.toString().trim(), comment);
  assert.ok(isHybridRecipient(comment));
});

test("recipient sets are of ONE profile: a mix is refused with a precise reason either way; duplicates and bounds hold", () => {
  const [a, b] = [PQ(10), PQ(11)];
  assert.deepEqual(normalizeRecipientSet([b, a], { profileId: AGE_PQ_PROFILE_ID }).map((r) => r.recipient), [a, b].sort());
  const mixed = refusal(() => normalizeRecipientSet([a, X(3)], { profileId: AGE_PQ_PROFILE_ID }), "RECIPIENT_INVALID", "classical_recipient_in_post_quantum_profile");
  assert.equal(mixed.details.index, 1);
  refusal(() => normalizeRecipientSet([X(3), a], { profileId: AGE_PROFILE_ID }), "RECIPIENT_INVALID", "post_quantum_recipient_in_classical_profile");
  // The default is the classical profile, exactly as before.
  refusal(() => normalizeRecipientSet([a]), "RECIPIENT_INVALID", "post_quantum_recipient_in_classical_profile");
  assert.equal(normalizeRecipientSet([X(4)]).length, 1);
  // Inputs that are neither kind keep their own reason under either profile.
  refusal(() => normalizeRecipientSet(["ssh-ed25519 AAAA"], { profileId: AGE_PQ_PROFILE_ID }), "RECIPIENT_INVALID", "whitespace");
  refusal(() => normalizeRecipientSet([a, a.toUpperCase()], { profileId: AGE_PQ_PROFILE_ID }), "RECIPIENT_INVALID", "duplicate_recipient");
  const many = Array.from({ length: 33 }, (_, i) => PQ(100 + i));
  refusal(() => normalizeRecipientSet(many, { profileId: AGE_PQ_PROFILE_ID }), "RECIPIENT_INVALID", "too_many_recipients");
  assert.equal(normalizeRecipientSet(many.slice(0, 32), { profileId: AGE_PQ_PROFILE_ID }).length, 32);
  refusal(() => normalizeRecipientSet([a], { profileId: "age-mlkem768x25519/v2" }), "SPEC_INVALID", "envelope_profile_unsupported");
});

// ── Header inspection ────────────────────────────────────────────────────────────────────────────────────────────

const MAC = `--- ${"A".repeat(43)}\n`;
const X_STANZA = `-> X25519 ${"B".repeat(43)}\n${"C".repeat(43)}\n`;
const ENC = Buffer.from(bytes(5, 1120)).toString("base64").replace(/=+$/, "");
const PQ_STANZA = `-> mlkem768x25519 ${ENC}\n${"D".repeat(43)}\n`;
const hdr = (s) => Buffer.from(`age-encryption.org/v1\n${s}${MAC}payload`, "latin1");

test("the header derives the profile: all mlkem768x25519 → hybrid, all X25519 → classical; mixed, malformed and unknown derive none", () => {
  assert.equal(ENC.length, 1494);
  const pq = hdr(PQ_STANZA + PQ_STANZA);
  assert.deepEqual(inspectAgeHeaderProfile(pq, pq.length), { headerBytes: pq.length - 7, stanzaCount: 2, stanzaType: "mlkem768x25519", profileId: AGE_PQ_PROFILE_ID });
  const x = hdr(X_STANZA);
  assert.deepEqual(inspectAgeHeaderProfile(x, x.length), { headerBytes: x.length - 7, stanzaCount: 1, stanzaType: "X25519", profileId: AGE_PROFILE_ID });
  const fail = (s, reason) => { const b = hdr(s); refusal(() => inspectAgeHeaderProfile(b, b.length), "FORMAT_UNSUPPORTED", reason); };
  fail(PQ_STANZA + X_STANZA, "age_mixed_recipient_types");
  fail(X_STANZA + PQ_STANZA, "age_mixed_recipient_types");
  fail(`-> mlkem768x25519 ${ENC.slice(0, -4)}\n${"D".repeat(43)}\n`, "age_mlkem768x25519_stanza_malformed");
  fail(`-> mlkem768x25519 ${ENC} extra\n${"D".repeat(43)}\n`, "age_mlkem768x25519_stanza_malformed");
  fail(`-> mlkem768x25519\n${"D".repeat(43)}\n`, "age_mlkem768x25519_stanza_malformed");
  // Not canonical: the last character carries nonzero padding bits.
  fail(`-> mlkem768x25519 ${ENC.slice(0, -1)}${ENC.endsWith("B") ? "C" : "B"}\n${"D".repeat(43)}\n`, "age_mlkem768x25519_stanza_malformed");
  fail(`-> mlkem1024x448 ${ENC}\n${"D".repeat(43)}\n`, "age_recipient_type_unsupported");
  fail(`-> scrypt c2FsdA 18\n${"C".repeat(43)}\n`, "age_scrypt_unsupported");
  // The classical inspector keeps its original contract: a hybrid stanza is outside it.
  refusal(() => inspectAgeHeader(pq, pq.length), "FORMAT_UNSUPPORTED", "age_recipient_type_unsupported");
  assert.deepEqual(inspectAgeHeader(x, x.length), { headerBytes: x.length - 7, stanzaCount: 1 });
});

// ── Provider: argv, pin, version rule, capabilities ─────────────────────────────────────────────────────────────

test("the classical ToolPin is byte-identical to before; the hybrid profile hashes its own launch policy; argv stays fixed", () => {
  // The launch policy exactly as it stood on 2026-12-01 (age-provider-server.ts LAUNCH_POLICY): old receipts name this hash.
  const original = {
    schema: "riemann-age-launch-policy/v1", exec: "/proc/self/fd/3", env: {}, shell: false, detachedProcessGroup: true,
    stdin: "attempt-owned regular file descriptor (or /dev/null for keygen)", stdout: "exclusive 0600 staging file in a private directory",
    stderrCaptureBytes: 8192, identity: "/dev/fd/4",
    argv: { encrypt: ["-e", "-r", "<native X25519 recipient>", "…"], decrypt: ["-d", "-i", "/dev/fd/4"], keygen: [] },
  };
  assert.equal(ageToolPin().environmentSha256, sha(JSON.stringify(original)));
  assert.deepEqual(ageToolPin(AGE_PROFILE_ID), ageToolPin());
  assert.notEqual(ageToolPin(AGE_PQ_PROFILE_ID).environmentSha256, ageToolPin().environmentSha256);
  assert.equal(ageToolPin(AGE_PQ_PROFILE_ID).executableSha256, ageToolPin().executableSha256, "the same pinned binary");
  assert.deepEqual(ageArgv("keygen"), []);
  assert.deepEqual(ageArgv("keygen-pq"), ["-pq"]);
  assert.deepEqual(ageArgv("derive-public"), ["-y"]);
  assert.deepEqual(ageArgv("version"), ["--version"]);
});

test("the hybrid profile needs age v1.3.2 or later; the pinned provider reports it and age-keygen -pq works here", async () => {
  for (const [v, ok] of [["v1.3.2", true], ["v1.3.3", true], ["v1.4.0", true], ["v2.0.0", true], ["1.3.2", true], ["v1.3.1", false], ["v1.2.9", false], ["v1.3.2-rc.1", false], ["v1.3.2-0.20250101", false], ["devel", false], ["", false]]) {
    assert.equal(ageVersionSupportsPostQuantum(v), ok, v);
  }
  const caps = await ageCapabilities();
  assert.deepEqual(caps.profileIds, [AGE_PROFILE_ID, AGE_PQ_PROFILE_ID]);
  assert.deepEqual(caps.postQuantum, { profileId: AGE_PQ_PROFILE_ID, available: true, versionReported: "v1.3.2", reason: null });
  assert.ok(!JSON.stringify(caps).includes(os.tmpdir()), "no probe path is reported");
  const missing = await ageCapabilities({ root: MISSING_PROVIDER });
  assert.equal(missing.available, false);
  assert.equal(missing.postQuantum.available, false);
  assert.equal(missing.postQuantum.reason.code, "PROVIDER_UNAVAILABLE");
});

// ── Identities ───────────────────────────────────────────────────────────────────────────────────────────────────

test("identities: a hybrid record carries kind and an age1pq1 recipient equal to age-keygen -y; a native record keeps its original keys", async () => {
  assert.equal(P1.kind, "mlkem768x25519");
  assert.equal(identityKind(P1), "mlkem768x25519");
  assert.match(P1.recipient, /^age1pq1[02-9ac-hj-np-z]{1952}$/);
  const keyFile = path.join(ROOT, `${P1.identityId}.key`);
  assert.equal(run(KEYGEN, ["-y", keyFile]).stdout.toString().trim(), P1.recipient);
  const onDisk = JSON.parse(readFileSync(path.join(ROOT, `${P1.identityId}.json`), "utf8"));
  assert.equal(onDisk.kind, "mlkem768x25519");
  assert.deepEqual(await getIdentityRecord(P1.identityId, { root: ROOT }), P1);
  const classical = JSON.parse(readFileSync(path.join(ROOT, `${C1.identityId}.json`), "utf8"));
  assert.deepEqual(Object.keys(classical).sort(), ["createdAt", "fingerprint", "identityId", "label", "recipient", "schema", "synthetic"], "no kind on a native record");
  assert.equal(identityKind(C1), "x25519");
  // A resolved hybrid identity says what it is (and still serializes without its path).
  const h = await handleFor(P1, "verify", sha("kind"));
  const resolved = await resolveIdentityHandle(h, { identityId: P1.identityId, operation: "verify", inputSha256: sha("kind") });
  assert.equal(resolved.kind, "mlkem768x25519");
  assert.ok(!JSON.stringify(resolved).includes(identityFilePathOf(resolved)));
});

test("registration from a file: a CLI-made hybrid identity is recorded with kind; a mismatched comment or a kind that contradicts its recipient is refused", async () => {
  const root = path.join(TMP, "reg-identities");
  const src = path.join(WORK, "reg-pq.txt");
  assert.equal(run(KEYGEN, ["-pq", "-o", src]).status, 0);
  const record = await registerIdentityFromFile(src, { root, label: "registered pq" });
  assert.equal(record.kind, "mlkem768x25519");
  assert.equal(record.synthetic, false);
  assert.equal(record.recipient, run(KEYGEN, ["-y", src]).stdout.toString().trim());
  // Another hybrid key's public line pasted over this one's comment.
  const other = path.join(WORK, "reg-pq-other.txt");
  assert.equal(run(KEYGEN, ["-pq", "-o", other]).status, 0);
  const otherRecipient = /^# public key: (\S+)$/m.exec(readFileSync(other, "utf8"))[1];
  const forged = path.join(WORK, "reg-pq-forged.txt");
  writeFileSync(forged, readFileSync(other, "utf8").replace(otherRecipient, P2.recipient), { mode: 0o600 });
  await rejects(registerIdentityFromFile(forged, { root, label: "forged" }), "KEY_UNAVAILABLE", "identity_comment_mismatch");
  // A record whose kind contradicts its recipient is damaged; a record with no kind (every older one) reads as X25519.
  const classical = JSON.parse(readFileSync(path.join(ROOT, `${C1.identityId}.json`), "utf8"));
  const badRoot = path.join(TMP, "bad-records");
  mkdirSync(badRoot, { mode: 0o700 });
  writeFileSync(path.join(badRoot, `${C1.identityId}.json`), JSON.stringify({ ...classical, kind: "mlkem768x25519" }), { mode: 0o600 });
  await rejects(getIdentityRecord(C1.identityId, { root: badRoot }), "KEY_UNAVAILABLE", "identity_record_invalid");
  writeFileSync(path.join(badRoot, `${C1.identityId}.json`), JSON.stringify({ ...classical, kind: "x25519" }), { mode: 0o600 });
  await rejects(getIdentityRecord(C1.identityId, { root: badRoot }), "KEY_UNAVAILABLE", "identity_record_invalid");
  writeFileSync(path.join(badRoot, `${C1.identityId}.json`), JSON.stringify(classical), { mode: 0o600 });
  const old = await getIdentityRecord(C1.identityId, { root: badRoot });
  assert.equal("kind" in old, false);
  assert.equal(identityKind(old), "x25519");
});

// ── The downgrade defence, before age runs ───────────────────────────────────────────────────────────────────────

test("a mixed selection is refused BEFORE age runs: set normalizer, ageEncrypt and encryptZre, with a provider root that does not exist", async () => {
  const plain = workFile("plain.bin", "hello");
  const out = path.join(staging(), "out.age");
  // Reaching the provider would be PROVIDER_UNAVAILABLE; the guard answers first.
  await rejects(ageEncrypt(plain, out, [P1.recipient, C1.recipient], { profileId: AGE_PQ_PROFILE_ID, root: MISSING_PROVIDER }), "RECIPIENT_INVALID", "classical_recipient_in_post_quantum_profile");
  await rejects(ageEncrypt(plain, out, [C1.recipient, P1.recipient], { root: MISSING_PROVIDER }), "RECIPIENT_INVALID", "post_quantum_recipient_in_classical_profile");
  assert.deepEqual(readdirSync(path.dirname(out)), [], "no output was created");
  // The control: a homogeneous set does reach the (missing) provider.
  await rejects(ageEncrypt(plain, out, [P1.recipient], { profileId: AGE_PQ_PROFILE_ID, root: MISSING_PROVIDER }), "PROVIDER_UNAVAILABLE");

  const inner = await container(Buffer.from("mixed selection"));
  for (const [recipients, recovery, reason] of [
    [[P1.recipient, C1.recipient], P1, "classical_recipient_in_post_quantum_profile"],
    [[C1.recipient], C1, "classical_recipient_in_post_quantum_profile"],
  ]) {
    const stagingDir = staging();
    const outcome = await encryptZre({
      zrePath: inner.zrePath, stagingDir, recipients, profileId: AGE_PQ_PROFILE_ID, providerRoot: MISSING_PROVIDER,
      recovery: { identityId: recovery.identityId, handle: await handleFor(recovery, "pack", inner.sourceSha256) }, sourceSha256: inner.sourceSha256,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, "RECIPIENT_INVALID");
    assert.equal(outcome.details.reason, reason);
    assert.equal(outcome.evidence.envelopeAuthentication, "not_run");
    assert.deepEqual(readdirSync(stagingDir), []);
  }
  // A post-quantum set whose recovery identity is classical: refused, even though every recipient is hybrid.
  const stagingDir = staging();
  const outcome = await encryptZre({
    zrePath: inner.zrePath, stagingDir, recipients: [P1.recipient], profileId: AGE_PQ_PROFILE_ID, providerRoot: MISSING_PROVIDER,
    recovery: { identityId: C1.identityId, handle: await handleFor(C1, "pack", inner.sourceSha256) }, sourceSha256: inner.sourceSha256,
  });
  assert.equal(outcome.code, "RECIPIENT_INVALID");
  assert.equal(outcome.details.reason, "classical_recovery_identity_in_post_quantum_profile");
  // Upstream age refuses a mix as well (its own message); Studio never relies on that.
  const mixed = run(AGE, ["-e", "-r", P1.recipient, "-r", C1.recipient], { input: "x" });
  assert.notEqual(mixed.status, 0);
  assert.match(mixed.stderr.toString(), /incompatible recipients/);
});

// ── Real post-quantum round trip ─────────────────────────────────────────────────────────────────────────────────

let pqArchive = null;

test("post-quantum round trip with the real pinned age: pack, decrypt-verify, restore — byte-exact, every stanza mlkem768x25519", async () => {
  const source = Buffer.concat([randomBytes(200_000), Buffer.from("post-quantum ".repeat(5000))]);
  const inner = await container(source);
  const stagingDir = staging();
  const outcome = await encryptZre({
    zrePath: inner.zrePath, stagingDir, recipients: [P2.recipient, P1.recipient], profileId: AGE_PQ_PROFILE_ID,
    recovery: { identityId: P1.identityId, handle: await handleFor(P1, "pack", inner.sourceSha256) }, sourceSha256: inner.sourceSha256,
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(outcome.profileId, AGE_PQ_PROFILE_ID, "read back from the header age wrote");
  assert.deepEqual({ a: outcome.evidence.envelopeAuthentication, i: outcome.evidence.integrity, b: outcome.evidence.bitExactRoundTrip }, { a: "passed", i: "passed", b: "passed" });
  assert.deepEqual(outcome.provider, ageToolPin(AGE_PQ_PROFILE_ID));
  assert.deepEqual(stanzaTypes(outcome.ciphertextPath), ["mlkem768x25519", "mlkem768x25519"]);
  assert.deepEqual(readdirSync(stagingDir), [path.basename(outcome.ciphertextPath)], "only the ciphertext remains");
  const agePath = workFile("pq.zre.age", readFileSync(outcome.ciphertextPath));
  pqArchive = { agePath, source };

  for (const identity of [P1, P2]) {
    const restoreDir = staging();
    const restored = await decryptAndRestore({
      agePath, stagingDir: restoreDir, identityId: identity.identityId,
      handle: await handleFor(identity, "restore", sha(readFileSync(agePath))), expectedSourceSha256: sha(source),
    });
    assert.equal(restored.ok, true, JSON.stringify(restored));
    assert.equal(restored.profileId, AGE_PQ_PROFILE_ID);
    assert.equal(restored.restoredSha256, sha(source));
    assert.ok(readFileSync(restored.restoredPath).equals(source), "byte-exact");
    assert.equal(restored.evidence.bitExactRoundTrip, "passed");
  }
  // The plain upstream CLI opens it with the hybrid identity too (interoperability).
  const cli = run(AGE, ["-d", "-i", path.join(ROOT, `${P2.identityId}.key`), agePath]);
  assert.equal(cli.status, 0, cli.stderr.toString());
  assert.equal(sha(cli.stdout), sha(inner.zre));
});

test("a classical identity cannot open a post-quantum archive; the failure still reports the profile its header derives", async () => {
  assert.ok(pqArchive, "depends on the round trip");
  const stagingDir = staging();
  const outcome = await decryptAndRestore({
    agePath: pqArchive.agePath, stagingDir, identityId: C1.identityId, handle: await handleFor(C1, "restore", sha(readFileSync(pqArchive.agePath))),
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "AUTHENTICATION_FAILED");
  assert.equal(outcome.profileId, AGE_PQ_PROFILE_ID);
  assert.deepEqual(readdirSync(stagingDir), []);
});

test("a crafted mixed-stanza header is never labelled post-quantum: refused before decryption, nothing kept, no profile reported", async () => {
  assert.ok(pqArchive, "depends on the round trip");
  const pqBytes = readFileSync(pqArchive.agePath);
  const xPlain = workFile("x.bin", "classical");
  const xFile = path.join(staging(), "x.age");
  await ageEncrypt(xPlain, xFile, [C1.recipient]);
  const xText = readFileSync(xFile).toString("latin1");
  const xStanza = xText.slice(xText.indexOf("-> X25519 "), xText.indexOf("\n--- ") + 1);
  const pqText = pqBytes.toString("latin1");
  const firstPqEnd = pqText.indexOf("\n-> ", pqText.indexOf("-> mlkem768x25519 ")) + 1; // after the first hybrid stanza
  for (const crafted of [
    Buffer.from(pqText.slice(0, firstPqEnd) + xStanza + pqText.slice(firstPqEnd), "latin1"), // hybrid, classical, hybrid
    Buffer.from(pqText.replace("age-encryption.org/v1\n", `age-encryption.org/v1\n${xStanza}`), "latin1"), // classical first
  ]) {
    refusal(() => inspectAgeHeaderProfile(crafted, crafted.length), "FORMAT_UNSUPPORTED", "age_mixed_recipient_types");
    const agePath = workFile("crafted.zre.age", crafted);
    const stagingDir = staging();
    const outcome = await decryptAndRestore({
      agePath, stagingDir, identityId: P1.identityId, handle: await handleFor(P1, "restore", sha(crafted)),
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, "FORMAT_UNSUPPORTED");
    assert.equal(outcome.details.reason, "age_mixed_recipient_types");
    assert.equal(outcome.profileId, null, "a mixed header derives no profile — never the hybrid one");
    assert.equal(outcome.evidence.envelopeAuthentication, "failed");
    assert.deepEqual(readdirSync(stagingDir), []);
  }
  // Asking ageDecrypt for a profile the header is not: refused before the identity is opened (a missing identity
  // file would be KEY_UNAVAILABLE).
  await rejects(ageDecrypt(xFile, path.join(staging(), "o.bin"), path.join(TMP, "no-identity"), { profile: AGE_PQ_PROFILE_ID }), "FORMAT_UNSUPPORTED", "age_profile_mismatch");
  await rejects(ageDecrypt(pqArchive.agePath, path.join(staging(), "o.bin"), path.join(TMP, "no-identity"), { profile: AGE_PROFILE_ID }), "FORMAT_UNSUPPORTED", "age_recipient_type_unsupported");
});

// ── The frozen post-quantum fixture ──────────────────────────────────────────────────────────────────────────────

test("a post-quantum .zre.age made once on 2026-12-03 restores byte-exactly; its identity is the public test-only seed and nothing in it trips the release scrub", async () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "../fixtures/riemann/age-mlkem768x25519-v1-frozen");
  const manifest = JSON.parse(readFileSync(path.join(dir, "fixture.json"), "utf8"));
  const ciphertext = readFileSync(path.join(dir, manifest.ciphertext.file));
  assert.equal(sha(ciphertext), "b6eef8e43b65d26ce081e224ad55cc4bb823a3b40240cac458d117d57f282180", "the frozen ciphertext is never regenerated");
  assert.equal(manifest.ciphertext.sha256, sha(ciphertext));
  assert.equal(manifest.identity.testOnly, true);
  assert.equal(manifest.identity.knownAnswerSeedHex, Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toString("hex"));
  const knownSecret = encodeBech32("age-secret-key-pq-", Uint8Array.from({ length: 32 }, (_, i) => i + 1));
  const manifestText = readFileSync(path.join(dir, "fixture.json"), "utf8");
  assert.ok(!/AGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]{20,}/i.test(manifestText) && !manifestText.toLowerCase().includes(knownSecret.slice(19)), "no secret-key text is committed");
  const agePath = workFile("frozen-pq.zre.age", ciphertext);
  assert.deepEqual(stanzaTypes(agePath), ["mlkem768x25519"]);
  // The identity is rebuilt here from the public known-answer seed, as the X25519 fixture's is.
  const root = path.join(TMP, "frozen-pq-identities");
  const known = workFile("known-pq.txt", `${encodeBech32("age-secret-key-pq-", Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toUpperCase()}\n`);
  const identity = await registerIdentityFromFile(known, { root, label: "post-quantum known-answer vector" });
  assert.equal(identity.kind, "mlkem768x25519");
  assert.equal(identity.recipient, manifest.recipient, "upstream age-keygen -y derives the recorded recipient");
  const stagingDir = staging();
  const outcome = await decryptAndRestore({
    agePath, stagingDir, identityId: identity.identityId,
    handle: await issueIdentityHandle(identity.identityId, { operation: "restore", inputSha256: sha(ciphertext), ttlMs: 60_000 }, { root }),
    expectedSourceSha256: manifest.restored.sha256,
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(outcome.profileId, AGE_PQ_PROFILE_ID);
  assert.equal(outcome.innerSha256, manifest.inner.sha256);
  assert.equal(outcome.restoredSha256, "ad7facb2586fc6e966c004d7d1d16b024f5805ff7cb47c7a85dabd8b48892ca7");
  assert.equal(outcome.restoredBytes, "4096");
  assert.ok(readFileSync(outcome.restoredPath).equals(Buffer.alloc(4096)), "byte-exact: 4,096 zero bytes");
  // The release scrub finds nothing in either fixture file (so no exemption is needed).
  const config = loadScrubConfig(JSON.parse(readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "../../docs/public-release-scrub.json"), "utf8")));
  for (const name of ["fixture.json", manifest.ciphertext.file]) {
    assert.deepEqual(scanBytes(`tests/fixtures/riemann/age-mlkem768x25519-v1-frozen/${name}`, readFileSync(path.join(dir, name)), config), [], name);
  }
});

// ── Old X25519 archives ──────────────────────────────────────────────────────────────────────────────────────────

test("an X25519 archive made on 2026-12-01 restores unchanged through decryptAndRestore, labelled age-x25519/v1 from its header", async () => {
  const frozen = path.join(path.dirname(new URL(import.meta.url).pathname), "../fixtures/riemann/age-x25519-v1-frozen/zeros-4096-zstd.zre.age");
  const ciphertext = readFileSync(frozen);
  assert.equal(sha(ciphertext), "716fff29f3a58895d814ea1f1b42c41a545cc2ba881c7a2856db7131c6d61172", "the frozen ciphertext is never regenerated");
  const root = path.join(TMP, "frozen-identities");
  const known = workFile("known.txt", `${encodeBech32("age-secret-key-", Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toUpperCase()}\n`);
  const identity = await registerIdentityFromFile(known, { root, label: "known-answer vector" });
  assert.equal("kind" in identity, false);
  const agePath = workFile("frozen.zre.age", ciphertext);
  const stagingDir = staging();
  const outcome = await decryptAndRestore({
    agePath, stagingDir, identityId: identity.identityId,
    handle: await issueIdentityHandle(identity.identityId, { operation: "restore", inputSha256: sha(ciphertext), ttlMs: 60_000 }, { root }),
    expectedSourceSha256: "ad7facb2586fc6e966c004d7d1d16b024f5805ff7cb47c7a85dabd8b48892ca7",
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(outcome.profileId, AGE_PROFILE_ID);
  assert.equal(outcome.restoredSha256, "ad7facb2586fc6e966c004d7d1d16b024f5805ff7cb47c7a85dabd8b48892ca7");
  assert.equal(outcome.restoredBytes, "4096");
  assert.equal(outcome.innerSha256, "0ca401fdf3534ea1454c5846683c9a87ca59eeac35f2b8ca1001e27655ce052d");
  assert.deepEqual(outcome.provider, ageToolPin(), "the classical decrypt launch policy, unchanged");
});
