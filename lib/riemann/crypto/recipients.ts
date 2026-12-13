/**
 * PUBLIC age RECIPIENTS FOR THE `age-x25519/v1` AND `age-mlkem768x25519/v1` PROFILES — pure, browser-safe, no
 * Node/Next side effects except node:crypto's SHA-256 (docs/riemann/04-security-and-encryption.md §3 "Key creation and
 * selection" and §3a "The post-quantum hybrid profile").
 *
 * `normalizeRecipient` accepts only NATIVE X25519 recipients: the Bech32 string `age1…` whose human-readable part is
 * exactly "age" and whose payload is exactly 32 bytes, with the full BIP-173 checksum verified (age's own bech32 has
 * no 90-character limit and accepts an all-uppercase string; it refuses mixed case — so does this). Everything else is
 * refused with RECIPIENT_INVALID and a fixed reason: SSH recipients, plugin recipients (`age1yubikey1…`, any HRP
 * `age1<name>`), hybrid post-quantum recipients (`age1pq1…`), passphrase/scrypt "recipients", bad checksums, wrong
 * lengths. The hybrid profile does not change it.
 *
 * `normalizeHybridRecipient` accepts only upstream age's hybrid post-quantum recipient (age v1.3+, C2SP age spec
 * "mlkem768x25519"): Bech32 under the HRP "age1pq" carrying exactly the 1,216-byte MLKEM768-X25519 public key (the
 * 1,184-byte ML-KEM-768 encapsulation key followed by the 32-byte X25519 point: filippo.io/hpke v0.4.0 pq.go
 * `NewPublicKey`, which filippo.io/age v1.3.2 `ParseHybridRecipient` calls), i.e. a 1,959-character string. Real
 * `age-keygen -pq` output measured on the Spark 2026-12-02 has exactly that length. This module only validates the
 * encoding; the hybrid KEM is upstream age's and is never reimplemented here.
 *
 * A recipient SET is validated FOR ONE PROFILE (`normalizeRecipientSet(…, {profileId})`, the downgrade defence): the
 * classical profile refuses a hybrid recipient and the hybrid profile refuses a classical one, each with its own
 * precise reason, before age is ever called — so a post-quantum-labelled archive never carries a classical stanza.
 *
 * A recipient is a public key, not a verified real-world identity: its fingerprint identifies the KEY, and a label is
 * display metadata only (P05-T02 acceptance). The canonical form is lowercase; the fingerprint is the SHA-256 of the
 * canonical string's UTF-8 bytes. A recipient SET is validated, refused on duplicates (unless the caller explicitly
 * asks to merge them), bounded to 1–API_RECIPIENTS_MAX and ordered canonically, so equivalent selections produce the
 * same normalized spec. Nothing here ever appends a recipient (no hidden recovery recipient).
 *
 * The Bech32 codec here is also used by the identity owner to decode `AGE-SECRET-KEY-1…` / `AGE-SECRET-KEY-PQ-1…` and
 * to encode a derived public key. Error messages never quote the input: a mistyped secret key pasted into a recipient field must not be
 * echoed into a log.
 */
import { createHash } from "node:crypto";

import { RiemannContractError } from "../contracts.ts";
import { API_RECIPIENTS_MAX } from "../limits.ts";

export const AGE_RECIPIENT_HRP = "age";
export const AGE_SECRET_KEY_HRP = "age-secret-key-";
/** "age" + "1" + 52 data characters (32 bytes) + 6 checksum characters. */
export const AGE_X25519_RECIPIENT_LENGTH = 62;
const BECH32_MAX_LENGTH = 128;

/** The classical profile (the only one before 2026-12-02). */
export const AGE_X25519_PROFILE_ID = "age-x25519/v1" as const;
/** Upstream age's hybrid post-quantum mode (ML-KEM-768 + X25519), versioned separately. */
export const AGE_MLKEM768X25519_PROFILE_ID = "age-mlkem768x25519/v1" as const;
/** Every encrypted-export profile this version writes and reads, in a stable order. Any other id is refused. */
export const ENVELOPE_PROFILE_IDS = [AGE_X25519_PROFILE_ID, AGE_MLKEM768X25519_PROFILE_ID] as const;
export type EnvelopeProfileId = (typeof ENVELOPE_PROFILE_IDS)[number];
/** The one age recipient (and header stanza) type every recipient of a profile must have. */
export type RecipientKind = "x25519" | "mlkem768x25519";
export const PROFILE_RECIPIENT_KIND: Readonly<Record<EnvelopeProfileId, RecipientKind>> = Object.freeze({
  [AGE_X25519_PROFILE_ID]: "x25519",
  [AGE_MLKEM768X25519_PROFILE_ID]: "mlkem768x25519",
});

export function isEnvelopeProfileId(value: unknown): value is EnvelopeProfileId {
  return typeof value === "string" && (ENVELOPE_PROFILE_IDS as readonly string[]).includes(value);
}

export const AGE_PQ_RECIPIENT_HRP = "age1pq";
export const AGE_PQ_SECRET_KEY_HRP = "age-secret-key-pq-";
/** MLKEM768-X25519 public key: the ML-KEM-768 encapsulation key (1,184 bytes) + the X25519 point (32 bytes). */
export const AGE_MLKEM768X25519_PUBLIC_KEY_BYTES = 1216;
/** "age1pq" + "1" + 1,946 data characters (1,216 bytes) + 6 checksum characters. */
export const AGE_PQ_RECIPIENT_LENGTH = 1959;

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const CHARSET_REV: Readonly<Record<string, number>> = Object.fromEntries([...CHARSET].map((c, i) => [c, i]));
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

export type RecipientRefusal =
  | "empty"
  | "too_long"
  | "whitespace"
  | "mixed_case"
  | "ssh_recipient_unsupported"
  | "plugin_or_hybrid_recipient_unsupported"
  | "passphrase_recipient_unsupported"
  | "wrong_hrp"
  | "bad_character"
  | "bad_checksum"
  | "bad_padding"
  | "wrong_length"
  | "duplicate_recipient"
  | "no_recipients"
  | "too_many_recipients"
  | "not_a_string"
  | "post_quantum_recipient_in_classical_profile"
  | "classical_recipient_in_post_quantum_profile";

function refuse(reason: RecipientRefusal, message: string, extra: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError("RECIPIENT_INVALID", message, { reason, ...extra });
}

// ---------------------------------------------------------------------------------------------------------------
// Bech32 (BIP-173), as age uses it: no 90-character limit, all-lowercase or all-uppercase, never mixed.

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GENERATOR[i];
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >>> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function convertBits(data: readonly number[], from: number, to: number, pad: boolean): number[] | null {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << to) - 1;
  for (const value of data) {
    if (value < 0 || value >> from !== 0) return null;
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & maxv);
    }
    acc &= (1 << bits) - 1;
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    return null;
  }
  return out;
}

export interface Bech32Decoded {
  /** Lowercase human-readable part. */
  hrp: string;
  /** The 8-bit payload. */
  data: Uint8Array;
}

/**
 * Decodes a Bech32 string with full checksum verification. Throws RECIPIENT_INVALID with a fixed reason; the
 * message never contains the input.
 */
export function decodeBech32(input: string, maxLength: number = BECH32_MAX_LENGTH): Bech32Decoded {
  if (typeof input !== "string") refuse("not_a_string", "A recipient must be a string.");
  if (input.length === 0) refuse("empty", "The recipient is empty.");
  if (input.length > maxLength) refuse("too_long", "The recipient is too long to be a native age recipient.");
  const lower = input.toLowerCase();
  if (input !== lower && input !== input.toUpperCase()) refuse("mixed_case", "The recipient mixes upper and lower case.");
  for (let i = 0; i < lower.length; i++) {
    const code = lower.charCodeAt(i);
    if (code < 33 || code > 126) refuse("bad_character", "The recipient contains a character outside Bech32.");
  }
  const sep = lower.lastIndexOf("1");
  if (sep < 1 || sep + 7 > lower.length) refuse("bad_character", "The recipient has no valid Bech32 separator.");
  const hrp = lower.slice(0, sep);
  const values: number[] = [];
  for (const c of lower.slice(sep + 1)) {
    const v = CHARSET_REV[c];
    if (v === undefined) refuse("bad_character", "The recipient contains a character outside Bech32.");
    values.push(v);
  }
  if (polymod([...hrpExpand(hrp), ...values]) !== 1) refuse("bad_checksum", "The recipient's Bech32 checksum does not verify.");
  const bytes = convertBits(values.slice(0, -6), 5, 8, false);
  if (bytes === null) refuse("bad_padding", "The recipient's Bech32 payload has invalid padding.");
  return { hrp, data: Uint8Array.from(bytes) };
}

/** Encodes bytes as lowercase Bech32 under `hrp` (lowercase). */
export function encodeBech32(hrp: string, data: Uint8Array): string {
  if (hrp !== hrp.toLowerCase() || hrp.length === 0) throw new RangeError("Bech32 HRP must be nonempty lowercase.");
  const values = convertBits(Array.from(data), 8, 5, true);
  if (values === null) throw new RangeError("Bech32 conversion failed.");
  const mod = polymod([...hrpExpand(hrp), ...values, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) checksum.push((mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...values, ...checksum].map((v) => CHARSET[v]).join("")}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Native X25519 recipients

export interface NormalizedRecipient {
  /** Canonical lowercase `age1…` string. */
  recipient: string;
  /** SHA-256 (lowercase hex) of the canonical string's UTF-8 bytes. */
  fingerprint: string;
  /** Short display form: "SHA256:" + the first 16 hex characters. Display only, never an identity check. */
  shortFingerprint: string;
}

export function recipientFingerprint(canonical: string): string {
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** The canonical recipient of a raw 32-byte X25519 public key. */
export function recipientFromPublicKey(publicKey: Uint8Array): string {
  if (publicKey.length !== 32) throw new RangeError("An X25519 public key is 32 bytes.");
  return encodeBech32(AGE_RECIPIENT_HRP, publicKey);
}

/**
 * Validates one native X25519 recipient and returns its canonical form. Surrounding ASCII whitespace (a pasted line
 * end) is trimmed; whitespace inside is refused.
 */
export function normalizeRecipient(input: unknown): NormalizedRecipient {
  if (typeof input !== "string") refuse("not_a_string", "A recipient must be a string.");
  const text = input.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, "");
  if (text.length === 0) refuse("empty", "The recipient is empty.");
  if (/\s/.test(text)) {
    if (/^(ssh-|ecdsa-|sk-ssh-|sk-ecdsa-)/i.test(text)) refuse("ssh_recipient_unsupported", "SSH recipients are not part of the age-x25519/v1 profile.");
    refuse("whitespace", "The recipient contains whitespace.");
  }
  if (/^(ssh-|ecdsa-|sk-ssh-|sk-ecdsa-)/i.test(text)) refuse("ssh_recipient_unsupported", "SSH recipients are not part of the age-x25519/v1 profile.");
  if (/^AGE-SECRET-KEY-/i.test(text) || /^AGE-PLUGIN-/i.test(text)) {
    // A secret key pasted as a recipient: refuse without quoting it.
    refuse("wrong_hrp", "That is not a public recipient. Paste the public key that starts with age1.");
  }
  if (/^(scrypt|passphrase|password)$/i.test(text)) refuse("passphrase_recipient_unsupported", "Passphrase (scrypt) encryption is not part of the age-x25519/v1 profile.");
  const decoded = decodeBech32(text);
  if (decoded.hrp !== AGE_RECIPIENT_HRP) {
    if (decoded.hrp.startsWith("age1")) {
      refuse("plugin_or_hybrid_recipient_unsupported", "Plugin and hybrid recipients are not part of the age-x25519/v1 profile.");
    }
    refuse("wrong_hrp", "The recipient is not a native age X25519 recipient.");
  }
  if (decoded.data.length !== 32) refuse("wrong_length", "A native age X25519 recipient carries exactly 32 bytes.", { bytes: decoded.data.length });
  const recipient = text.toLowerCase();
  if (recipient.length !== AGE_X25519_RECIPIENT_LENGTH) refuse("wrong_length", "A native age X25519 recipient is 62 characters.");
  const fingerprint = recipientFingerprint(recipient);
  return { recipient, fingerprint, shortFingerprint: `SHA256:${fingerprint.slice(0, 16)}` };
}

export function isNativeX25519Recipient(input: unknown): boolean {
  try {
    normalizeRecipient(input);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Hybrid post-quantum recipients (upstream age v1.3+ `age1pq1…`)

/** The canonical hybrid recipient of a raw 1,216-byte MLKEM768-X25519 public key. */
export function hybridRecipientFromPublicKey(publicKey: Uint8Array): string {
  if (publicKey.length !== AGE_MLKEM768X25519_PUBLIC_KEY_BYTES) throw new RangeError("An MLKEM768-X25519 public key is 1,216 bytes.");
  return encodeBech32(AGE_PQ_RECIPIENT_HRP, publicKey);
}

/**
 * Validates one hybrid post-quantum recipient (`age1pq1…`) and returns its canonical form. The same trimming and
 * refusal rules as normalizeRecipient: whitespace inside, mixed case, a bad checksum, another HRP, or a payload that
 * is not exactly 1,216 bytes is refused with RECIPIENT_INVALID; the input is never echoed.
 */
export function normalizeHybridRecipient(input: unknown): NormalizedRecipient {
  if (typeof input !== "string") refuse("not_a_string", "A recipient must be a string.");
  const text = input.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, "");
  if (text.length === 0) refuse("empty", "The recipient is empty.");
  if (/\s/.test(text)) refuse("whitespace", "The recipient contains whitespace.");
  if (/^AGE-SECRET-KEY-/i.test(text) || /^AGE-PLUGIN-/i.test(text)) {
    refuse("wrong_hrp", "That is not a public recipient. Paste the public key that starts with age1pq1.");
  }
  const decoded = decodeBech32(text, AGE_PQ_RECIPIENT_LENGTH);
  if (decoded.hrp !== AGE_PQ_RECIPIENT_HRP) refuse("wrong_hrp", "The recipient is not an age hybrid post-quantum (age1pq1…) recipient.");
  if (decoded.data.length !== AGE_MLKEM768X25519_PUBLIC_KEY_BYTES) {
    refuse("wrong_length", "An age hybrid post-quantum recipient carries exactly 1,216 bytes.", { bytes: decoded.data.length });
  }
  const recipient = text.toLowerCase();
  if (recipient.length !== AGE_PQ_RECIPIENT_LENGTH) refuse("wrong_length", "An age hybrid post-quantum recipient is 1,959 characters.");
  const fingerprint = recipientFingerprint(recipient);
  return { recipient, fingerprint, shortFingerprint: `SHA256:${fingerprint.slice(0, 16)}` };
}

export function isHybridRecipient(input: unknown): boolean {
  try {
    normalizeHybridRecipient(input);
    return true;
  } catch {
    return false;
  }
}

/** The kind of an already canonical recipient string, by its Bech32 HRP. */
export function recipientKindOf(canonical: string): RecipientKind {
  return canonical.startsWith(`${AGE_PQ_RECIPIENT_HRP}1`) ? "mlkem768x25519" : "x25519";
}

/**
 * Validates one recipient of EITHER supported kind (the public-recipient registry): a string that starts with
 * `age1pq1` is validated as a hybrid recipient, everything else exactly as normalizeRecipient validates it.
 */
export function normalizeAnyRecipient(input: unknown): NormalizedRecipient & { kind: RecipientKind } {
  const hybrid = typeof input === "string" && input.replace(/^[\t\n\r ]+/, "").toLowerCase().startsWith(`${AGE_PQ_RECIPIENT_HRP}1`);
  return hybrid ? { ...normalizeHybridRecipient(input), kind: "mlkem768x25519" } : { ...normalizeRecipient(input), kind: "x25519" };
}

/**
 * Validates one recipient FOR ONE PROFILE. The profile's own validator decides; when it refuses an input that is a
 * valid recipient of the OTHER kind, the refusal names that precisely (the downgrade defence); otherwise its own
 * reason stands unchanged.
 */
export function normalizeRecipientForProfile(input: unknown, profileId: EnvelopeProfileId): NormalizedRecipient {
  if (profileId === AGE_MLKEM768X25519_PROFILE_ID) {
    try {
      return normalizeHybridRecipient(input);
    } catch (error) {
      if (isNativeX25519Recipient(input)) {
        refuse(
          "classical_recipient_in_post_quantum_profile",
          "The post-quantum hybrid profile (age-mlkem768x25519/v1) takes only age1pq1… recipients; a classical X25519 recipient would leave the file open to a future quantum attack.",
        );
      }
      throw error;
    }
  }
  try {
    return normalizeRecipient(input);
  } catch (error) {
    if (isHybridRecipient(input)) {
      refuse("post_quantum_recipient_in_classical_profile", "A post-quantum hybrid (age1pq1…) recipient belongs to the age-mlkem768x25519/v1 profile, not age-x25519/v1.");
    }
    throw error;
  }
}

export interface RecipientSetOptions {
  /**
   * Merge exact duplicates (after canonicalization) instead of refusing them. The frozen-spec path leaves this false:
   * P05-T02 requires a duplicate selection to fail, not to be silently shortened.
   */
  mergeDuplicates?: boolean;
  /** The profile every recipient must belong to. Omitted: `age-x25519/v1`, exactly as before the hybrid profile. */
  profileId?: EnvelopeProfileId;
}

/**
 * Validates a recipient selection FOR ONE PROFILE: every entry of that profile's one recipient kind (native X25519 by
 * default; for `age-mlkem768x25519/v1` every entry hybrid post-quantum, so a mixed set is refused and never reaches
 * age), duplicates refused (or merged on request), 1 to API_RECIPIENTS_MAX entries, canonical order (ascending
 * canonical string). Adds nothing.
 */
export function normalizeRecipientSet(inputs: unknown, options: RecipientSetOptions = {}): NormalizedRecipient[] {
  const profileId = options.profileId ?? AGE_X25519_PROFILE_ID;
  if (!isEnvelopeProfileId(profileId)) {
    throw new RiemannContractError("SPEC_INVALID", "The envelope profile is not one this installation supports.", { reason: "envelope_profile_unsupported" });
  }
  if (!Array.isArray(inputs)) refuse("not_a_string", "Recipients must be a list of strings.");
  if (inputs.length === 0) refuse("no_recipients", "Select at least one recipient.");
  // Bound the work before validating: a hostile list cannot make this loop unbounded.
  if (inputs.length > API_RECIPIENTS_MAX * 4) refuse("too_many_recipients", `At most ${API_RECIPIENTS_MAX} recipients are allowed.`);
  const byCanonical = new Map<string, NormalizedRecipient>();
  inputs.forEach((input, index) => {
    let normalized: NormalizedRecipient;
    try {
      normalized = normalizeRecipientForProfile(input, profileId);
    } catch (error) {
      if (error instanceof RiemannContractError) {
        throw new RiemannContractError(error.code, error.message, { ...error.details, index });
      }
      throw error;
    }
    if (byCanonical.has(normalized.recipient)) {
      if (!options.mergeDuplicates) refuse("duplicate_recipient", "The same recipient is selected twice.", { index });
      return;
    }
    byCanonical.set(normalized.recipient, normalized);
  });
  if (byCanonical.size > API_RECIPIENTS_MAX) refuse("too_many_recipients", `At most ${API_RECIPIENTS_MAX} recipients are allowed.`, { count: byCanonical.size });
  return [...byCanonical.values()].sort((a, b) => (a.recipient < b.recipient ? -1 : a.recipient > b.recipient ? 1 : 0));
}
