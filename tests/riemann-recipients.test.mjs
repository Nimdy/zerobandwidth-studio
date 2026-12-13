/**
 * RIEMANN age RECIPIENTS (P05-T02): the pure native-X25519 recipient validator and set normalizer.
 *
 * Held here:
 *  - the Bech32 codec verifies the full BIP-173 checksum (official valid and invalid vectors), refuses mixed case,
 *    and round-trips 32-byte payloads under the "age" HRP;
 *  - only native X25519 recipients pass: a bad checksum, a wrong HRP, a wrong payload length, mixed case, SSH keys,
 *    plugin and hybrid (`age1<name>1…`) recipients, passphrase "recipients" and a pasted secret key are each refused
 *    with RECIPIENT_INVALID and a fixed reason, and no refusal message echoes its input;
 *  - an all-uppercase recipient is accepted and canonicalized to lowercase; the fingerprint is SHA-256 of the
 *    canonical string;
 *  - a set is refused on duplicates (also case-variant duplicates) unless merging is asked for, is bounded to 1–32,
 *    and comes back in canonical order whatever the input order. Nothing is ever added.
 * The live interoperability of these strings with the pinned age binary is held in tests/spark/riemann-age-provider.test.mjs.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { RiemannContractError } from "../lib/riemann/contracts.ts";
import {
  AGE_X25519_RECIPIENT_LENGTH,
  decodeBech32,
  encodeBech32,
  isNativeX25519Recipient,
  normalizeRecipient,
  normalizeRecipientSet,
  recipientFingerprint,
  recipientFromPublicKey,
} from "../lib/riemann/crypto/recipients.ts";

const bytes = (seed, n = 32) => Uint8Array.from({ length: n }, (_, i) => (seed * 31 + i * 7) & 0xff);
const R = (seed) => recipientFromPublicKey(bytes(seed));

function refusal(fn, reason) {
  let caught = null;
  try { fn(); } catch (error) { caught = error; }
  assert.ok(caught instanceof RiemannContractError, `expected a RiemannContractError (${reason})`);
  assert.equal(caught.code, "RECIPIENT_INVALID");
  assert.equal(caught.details.reason, reason);
  return caught;
}

test("Bech32: the BIP-173 valid vectors decode and the invalid ones are refused", () => {
  for (const v of [
    "A12UEL5L",
    "a12uel5l",
    "abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw",
    "split1checkupstagehandshakeupstreamerranterredcaperred2y9e3w",
    "?1ezyfcl",
  ]) {
    assert.doesNotThrow(() => decodeBech32(v), v);
  }
  for (const [v, reason] of [
    ["pzry9x8gf2tvdw0s3jn54khce6mua7l", "bad_character"], // no separator
    ["x1b4n0q5v", "bad_character"], // 'b' is not in the data charset
    ["li1dgmt3", "bad_character"], // checksum shorter than six characters
    ["A1G7SGD8", "bad_checksum"], // checksum computed over the uppercase HRP
    ["10a06t8", "bad_character"], // empty HRP
    ["1qzzfhee", "bad_character"], // empty HRP
    ["a12UEL5L", "mixed_case"],
    ["de1lg7wtÿ", "bad_character"],
  ]) {
    refusal(() => decodeBech32(v), reason);
  }
});

test("Bech32: encode/decode round trip for 32-byte age payloads; the checksum catches every single-character change", () => {
  const payload = bytes(7);
  const s = encodeBech32("age", payload);
  assert.equal(s.length, AGE_X25519_RECIPIENT_LENGTH);
  assert.ok(s.startsWith("age1"));
  const d = decodeBech32(s);
  assert.equal(d.hrp, "age");
  assert.deepEqual([...d.data], [...payload]);
  const charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  for (let i = 4; i < s.length; i++) {
    const other = charset[(charset.indexOf(s[i]) + 1) % 32];
    refusal(() => decodeBech32(s.slice(0, i) + other + s.slice(i + 1)), "bad_checksum");
  }
});

test("a published age recipient (age README) validates; a generated one is canonical and fingerprinted", () => {
  const readme = "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p";
  const n = normalizeRecipient(readme);
  assert.equal(n.recipient, readme);
  assert.equal(n.fingerprint, createHash("sha256").update(readme).digest("hex"));
  assert.equal(n.fingerprint, recipientFingerprint(readme));
  assert.equal(n.shortFingerprint, `SHA256:${n.fingerprint.slice(0, 16)}`);
  assert.ok(isNativeX25519Recipient(R(1)));
});

test("native-only: checksum, HRP, length, case, SSH, plugin, hybrid, passphrase and pasted secret keys are refused", () => {
  const good = R(2);
  const flipped = good.slice(0, -1) + (good.endsWith("q") ? "p" : "q");
  refusal(() => normalizeRecipient(flipped), "bad_checksum");
  refusal(() => normalizeRecipient(encodeBech32("agf", bytes(2))), "wrong_hrp");
  refusal(() => normalizeRecipient(encodeBech32("age", bytes(2, 31))), "wrong_length");
  refusal(() => normalizeRecipient(encodeBech32("age", bytes(2, 33))), "wrong_length");
  refusal(() => normalizeRecipient(good.slice(0, 10).toUpperCase() + good.slice(10)), "mixed_case");
  refusal(() => normalizeRecipient("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM1WpnEswJLPzvXJDiswowy48U+G+G1kmgwUE2eaRHZG"), "ssh_recipient_unsupported");
  refusal(() => normalizeRecipient("ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ"), "ssh_recipient_unsupported");
  refusal(() => normalizeRecipient(encodeBech32("age1yubikey", bytes(3, 33))), "plugin_or_hybrid_recipient_unsupported");
  refusal(() => normalizeRecipient(encodeBech32("age1pq", bytes(3, 64))), "plugin_or_hybrid_recipient_unsupported");
  refusal(() => normalizeRecipient("scrypt"), "passphrase_recipient_unsupported");
  refusal(() => normalizeRecipient(`${good.slice(0, 20)} ${good.slice(20)}`), "whitespace");
  refusal(() => normalizeRecipient(""), "empty");
  refusal(() => normalizeRecipient("   "), "empty");
  refusal(() => normalizeRecipient(42), "not_a_string");
  refusal(() => normalizeRecipient(`age1${"q".repeat(200)}`), "too_long");
  // A secret key pasted into a recipient field is refused WITHOUT being echoed.
  const secret = encodeBech32("age-secret-key-", bytes(9)).toUpperCase();
  const error = refusal(() => normalizeRecipient(secret), "wrong_hrp");
  assert.ok(!error.message.includes(secret) && !JSON.stringify(error.details).includes(secret));
  assert.ok(!error.message.includes("AGE-SECRET-KEY-"));
});

test("all-uppercase is accepted and canonicalized; surrounding whitespace is trimmed", () => {
  const good = R(4);
  assert.equal(normalizeRecipient(good.toUpperCase()).recipient, good);
  assert.equal(normalizeRecipient(`  ${good}\n`).recipient, good);
});

test("recipient sets: duplicates refused (case-variant too) or merged on request; 1–32; canonical order; nothing added", () => {
  const a = R(10);
  const b = R(11);
  const c = R(12);
  const dup = refusal(() => normalizeRecipientSet([a, b, a]), "duplicate_recipient");
  assert.equal(dup.details.index, 2);
  refusal(() => normalizeRecipientSet([a, a.toUpperCase()]), "duplicate_recipient");
  assert.deepEqual(normalizeRecipientSet([a, a.toUpperCase(), b], { mergeDuplicates: true }).map((r) => r.recipient), [a, b].sort());
  const sorted = [a, b, c].sort();
  assert.deepEqual(normalizeRecipientSet([c, a, b]).map((r) => r.recipient), sorted);
  assert.deepEqual(normalizeRecipientSet([b, c, a]).map((r) => r.recipient), sorted);
  assert.equal(normalizeRecipientSet([a]).length, 1);
  refusal(() => normalizeRecipientSet([]), "no_recipients");
  refusal(() => normalizeRecipientSet("age1"), "not_a_string");
  const many = Array.from({ length: 33 }, (_, i) => R(100 + i));
  refusal(() => normalizeRecipientSet(many), "too_many_recipients");
  assert.equal(normalizeRecipientSet(many.slice(0, 32)).length, 32);
  const bad = refusal(() => normalizeRecipientSet([a, "ssh-ed25519 AAAA"]), "ssh_recipient_unsupported");
  assert.equal(bad.details.index, 1);
});
