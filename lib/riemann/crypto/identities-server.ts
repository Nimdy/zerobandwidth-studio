/**
 * PROTECTED LOCAL IDENTITY REGISTRY AND EPHEMERAL AUTHORIZATION (Riemann P05-T03; docs/riemann/04 §3,
 * 06 §2 "decryptionIdentityId" and the ephemeral identity authorization handle).
 *
 * Private identities exist ONLY as files in one private directory (0700; every file 0600, same owner, regular,
 * never a symlink), resolved server-side: `RIEMANN_IDENTITY_ROOT`, else `<COCKPIT_RIEMANN_ROOT>/identities`, else
 * `~/.local/share/zerobandwidth/riemann-identities/<instance>` where <instance> is a digest of this installation's
 * database directory. Deliberately OUTSIDE data/ (lead decision 2026-12-01): workspace-reset archives and data/
 * backups must never copy secret identity files, and a private candidate never shares a registry with the live app. Each identity is two files: `<identityId>.key` (the one `AGE-SECRET-KEY-1…` line, plus age-keygen's
 * comments for a generated one) and `<identityId>.json`, the nonsecret record: identityId (UUID v4), label, public
 * recipient, its fingerprint, createdAt, synthetic. No record, return value, error message or detail ever contains
 * the secret or the key file's path.
 *
 * Registration is a LOCAL OPERATOR action (`registerIdentityFromFile`): it is not, and must never become, an HTTP
 * route. A source file with group/other permission bits, another owner, a symlink or more than one identity is
 * REFUSED, never silently chmod'ed. Only native X25519 identities and upstream age's hybrid post-quantum identities
 * (`AGE-SECRET-KEY-PQ-1…`, ML-KEM-768 + X25519, age v1.3+) are accepted (no plugin identities). A native recipient is
 * derived here with node:crypto (X25519 PKCS#8 → SPKI); a hybrid recipient is derived by the pinned upstream
 * `age-keygen -y` (the hybrid KEM is never reimplemented here) and validated as `age1pq1…`. Keygen-made identities are
 * cross-checked against the recipient age-keygen itself printed. A hybrid record carries `kind: "mlkem768x25519"`
 * (additive, 2026-12-02); a record without `kind` — every older record, and every native one — is X25519, so no
 * existing record is rewritten or migrated.
 *
 * AUTHORIZATION HANDLES. `issueIdentityHandle(identityId, {operation, inputSha256, ttlMs})` returns an opaque random
 * string bound to that identity, operation and exact input digest until it expires (≤ 1 hour). The grant lives ONLY
 * in this module's process memory (a Map keyed by the handle's SHA-256). It is never written to disk, SQLite, a run
 * spec, a trace, a receipt or a log, and nothing here serializes it. Consequences, by design:
 *  - a worker/Next restart (or a different process) loses every grant: resolving then fails KEY_UNAVAILABLE, and the
 *    persisted nonsecret `decryptionIdentityId` alone can never renew authority — the owner authorizes again;
 *  - an expired grant fails IDENTITY_HANDLE_EXPIRED; a grant for another identity, operation or input digest fails
 *    KEY_UNAVAILABLE. Never a silent substitution of another identity.
 * `resolveIdentityHandle` re-checks the key file (owner, mode, type) and that its derived recipient still equals the
 * record, and returns a `ResolvedIdentity` that carries no path: the path is reachable only through
 * `identityFilePathOf()`, for the age provider, so JSON/inspect of the object cannot leak it.
 *
 * No `server-only` import on purpose (see age-provider-server.ts). A process with this user's privileges can read the
 * identity; file modes are not a defense against that user (docs 04 §3). No memory-erasure claim is made.
 */
import { createHash, createPrivateKey, createPublicKey, randomBytes, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { RiemannContractError, isSha256, isUuid } from "../contracts.ts";
import { KiB } from "../limits.ts";
import { ageDerivePublicRecipient, ageKeygen, type AgeRunOptions } from "./age-provider-server.ts";
import {
  AGE_PQ_SECRET_KEY_HRP,
  AGE_SECRET_KEY_HRP,
  type Bech32Decoded,
  type RecipientKind,
  decodeBech32,
  normalizeHybridRecipient,
  recipientFingerprint,
  recipientFromPublicKey,
  recipientKindOf,
} from "./recipients.ts";

export const IDENTITY_RECORD_SCHEMA = "riemann-identity-record/v1" as const;
export const IDENTITY_HANDLE_TTL_MAX_MS = 60 * 60 * 1000;
export const IDENTITY_HANDLE_OPERATIONS = ["pack", "restore", "verify"] as const;
export type IdentityHandleOperation = (typeof IDENTITY_HANDLE_OPERATIONS)[number];
const IDENTITY_FILE_MAX = 64 * KiB;
const HANDLE_PATTERN = /^zrih1_[A-Za-z0-9_-]{43}$/;
const LABEL_PATTERN = /^[^\u0000-\u001f\u007f]{1,80}$/;
/** RFC 8410 PKCS#8 prefix for a raw X25519 private key. */
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");

export interface IdentityRecord {
  schema: typeof IDENTITY_RECORD_SCHEMA;
  identityId: string;
  label: string;
  /** Canonical public `age1…` recipient. */
  recipient: string;
  /** SHA-256 of the canonical recipient string (recipients.ts). */
  fingerprint: string;
  createdAt: string;
  /** True for an identity made by createSyntheticIdentityForTests: never an owner key. */
  synthetic: boolean;
  /**
   * Present only on a hybrid post-quantum identity (additive, 2026-12-02). Absent means native X25519 — every record
   * written before the hybrid profile, and every native one since, so their bytes and keys are unchanged.
   */
  kind?: "mlkem768x25519";
}

/** The kind of a registered identity: its record's `kind`, else native X25519. */
export function identityKind(record: Pick<IdentityRecord, "kind">): RecipientKind {
  return record.kind === "mlkem768x25519" ? "mlkem768x25519" : "x25519";
}

export interface IdentityRootOptions {
  /** Absolute registry directory override (tests). */
  root?: string;
}

const keyUnavailable = (reason: string, message: string, extra: Record<string, string | number | boolean | null> = {}) =>
  new RiemannContractError("KEY_UNAVAILABLE", message, { reason, ...extra });

function errno(error: unknown): string {
  return String((error as NodeJS.ErrnoException | null)?.code ?? "");
}

function uid(): number {
  return typeof process.getuid === "function" ? process.getuid() : -1;
}

/** The registry directory. Absolute only. */
export function riemannIdentityRoot(root?: string): string {
  const explicit = (root ?? process.env.RIEMANN_IDENTITY_ROOT ?? "").trim();
  if (explicit) {
    if (!path.isAbsolute(explicit)) throw keyUnavailable("identity_root_relative", "The identity registry root must be an absolute path.");
    return path.normalize(explicit);
  }
  const riemann = process.env.COCKPIT_RIEMANN_ROOT?.trim();
  if (riemann) return path.join(path.resolve(riemann), "identities");
  const dbDir = path.resolve(path.dirname(process.env.COCKPIT_DB_PATH?.trim() || path.join(process.cwd(), "data", "cockpit.db")));
  const instance = createHash("sha256").update(dbDir, "utf8").digest("hex").slice(0, 16);
  return path.join(os.homedir(), ".local", "share", "zerobandwidth", "riemann-identities", instance);
}

async function ensurePrivateRoot(root: string): Promise<void> {
  try {
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
  } catch (error) {
    if (errno(error) !== "EEXIST") throw keyUnavailable("identity_root_uncreatable", "The identity registry directory cannot be created.");
  }
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== uid() || (stat.mode & 0o077) !== 0) {
    throw keyUnavailable("identity_root_not_private", "The identity registry directory is not private to this service (0700, same owner, not a link).");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Identity text

/** X25519 public key of a raw 32-byte private key, via node:crypto. */
function derivePublicKey(secret: Uint8Array): Uint8Array {
  const der = Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(secret)]);
  try {
    const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }) as Buffer;
    return new Uint8Array(spki.subarray(spki.length - 32));
  } finally {
    der.fill(0);
  }
}

interface ParsedIdentity {
  recipient: string;
  /** The recipient age-keygen printed in its "# public key:" comment, when present. */
  commentRecipient: string | null;
  kind: RecipientKind;
}

/**
 * Parses an identity file's text, and for a hybrid identity derives its recipient with the pinned upstream
 * `age-keygen -y` on the same (already checked) file. Errors never quote the text.
 */
async function parseIdentity(file: string, text: string, providerRoot?: string): Promise<ParsedIdentity> {
  const parsed = parseIdentityText(text);
  if (parsed.kind === "x25519") return parsed;
  let derived: string;
  try {
    derived = normalizeHybridRecipient(await ageDerivePublicRecipient(file, { root: providerRoot, timeoutMs: 60_000 })).recipient;
  } catch (error) {
    if (error instanceof RiemannContractError && error.code !== "RECIPIENT_INVALID") throw error;
    throw keyUnavailable("identity_malformed", "The pinned age-keygen did not derive a hybrid post-quantum recipient from this identity.");
  }
  return { ...parsed, recipient: derived };
}

/**
 * Parses an identity file's text. A native identity's recipient is derived here; a hybrid identity's recipient is
 * left empty for parseIdentity to derive upstream. Errors never quote the text.
 */
function parseIdentityText(text: string): ParsedIdentity {
  let commentRecipient: string | null = null;
  const keys: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "").trim();
    if (line === "") continue;
    if (line.startsWith("#")) {
      const m = /^#\s*public key:\s*(age1[0-9a-z]+)$/.exec(line);
      if (m) commentRecipient = m[1];
      continue;
    }
    keys.push(line);
  }
  if (keys.length !== 1) throw keyUnavailable("identity_count", "An identity file must contain exactly one native age X25519 identity.", { identities: keys.length });
  const key = keys[0];
  if (/^AGE-PLUGIN-/i.test(key)) throw keyUnavailable("identity_plugin_unsupported", "Plugin identities are not part of the age-x25519/v1 profile.");
  if (/^AGE-SECRET-KEY-PQ-1/i.test(key)) {
    let pq: Bech32Decoded;
    try {
      pq = decodeBech32(key);
    } catch {
      throw keyUnavailable("identity_malformed", "The identity is not a valid age hybrid secret key (Bech32 check failed).");
    }
    const valid = pq.hrp === AGE_PQ_SECRET_KEY_HRP && pq.data.length === 32;
    pq.data.fill(0);
    if (!valid) throw keyUnavailable("identity_malformed", "The identity is not a valid age hybrid secret key.");
    if (commentRecipient !== null && recipientKindOf(commentRecipient) !== "mlkem768x25519") {
      throw keyUnavailable("identity_comment_mismatch", "The identity file's public-key comment does not match its secret key.");
    }
    return { recipient: "", commentRecipient, kind: "mlkem768x25519" };
  }
  if (!/^AGE-SECRET-KEY-1/i.test(key)) throw keyUnavailable("identity_not_native", "The identity is not a native age X25519 secret key.");
  let decoded: Bech32Decoded;
  try {
    decoded = decodeBech32(key);
  } catch {
    throw keyUnavailable("identity_malformed", "The identity is not a valid age secret key (Bech32 check failed).");
  }
  if (decoded.hrp !== AGE_SECRET_KEY_HRP || decoded.data.length !== 32) {
    decoded.data.fill(0);
    throw keyUnavailable("identity_malformed", "The identity is not a valid age secret key.");
  }
  try {
    return { recipient: recipientFromPublicKey(derivePublicKey(decoded.data)), commentRecipient, kind: "x25519" };
  } finally {
    decoded.data.fill(0);
  }
}

/** Opens and reads an identity file under the 04 §3 checks. */
async function readIdentityFile(file: string): Promise<string> {
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (errno(error) === "ELOOP") throw keyUnavailable("identity_symlink", "The identity file is a symbolic link and is refused.");
    throw keyUnavailable("identity_missing", "The identity file is not available.");
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw keyUnavailable("identity_not_regular", "The identity is not a regular file.");
    if (stat.uid !== uid()) throw keyUnavailable("identity_owner", "The identity file is not owned by this service's user.");
    if ((stat.mode & 0o077) !== 0) throw keyUnavailable("identity_permissions", "The identity file is readable by group or others and is refused; restrict it to 0600 first.");
    if (stat.size === 0 || stat.size > IDENTITY_FILE_MAX) throw keyUnavailable("identity_size", "The identity file has an implausible size.");
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    buffer.fill(0);
    return text;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Records

function keyPath(root: string, identityId: string): string {
  return path.join(root, `${identityId}.key`);
}

function recordPath(root: string, identityId: string): string {
  return path.join(root, `${identityId}.json`);
}

function checkLabel(label: unknown): string {
  if (typeof label !== "string" || !LABEL_PATTERN.test(label) || label.trim() !== label) {
    throw new RiemannContractError("SPEC_INVALID", "An identity label is 1–80 printable characters without surrounding spaces.", { reason: "label_invalid" });
  }
  return label;
}

function validRecord(value: unknown, identityId: string): IdentityRecord {
  const r = value as Partial<IdentityRecord> | null;
  if (
    !r || r.schema !== IDENTITY_RECORD_SCHEMA || r.identityId !== identityId || !isUuid(r.identityId)
    || typeof r.label !== "string" || typeof r.recipient !== "string" || !isSha256(r.fingerprint)
    || recipientFingerprint(r.recipient) !== r.fingerprint || typeof r.createdAt !== "string" || typeof r.synthetic !== "boolean"
    // `kind` is optional (absent = X25519, every older record) and must agree with the recipient's own encoding.
    || (r.kind !== undefined && r.kind !== "mlkem768x25519") || recipientKindOf(r.recipient) !== identityKind(r)
  ) {
    throw keyUnavailable("identity_record_invalid", "The identity record is damaged.", { identityId });
  }
  return {
    schema: IDENTITY_RECORD_SCHEMA, identityId: r.identityId, label: r.label, recipient: r.recipient,
    fingerprint: r.fingerprint, createdAt: r.createdAt, synthetic: r.synthetic,
    ...(r.kind === "mlkem768x25519" ? { kind: r.kind } : {}),
  };
}

/** The record a newly registered identity gets: `kind` only for a hybrid one, so a native record is byte-identical. */
function newRecord(identityId: string, label: string, parsed: ParsedIdentity, synthetic: boolean): IdentityRecord {
  return {
    schema: IDENTITY_RECORD_SCHEMA, identityId, label, recipient: parsed.recipient,
    fingerprint: recipientFingerprint(parsed.recipient), createdAt: new Date().toISOString(), synthetic,
    ...(parsed.kind === "mlkem768x25519" ? { kind: "mlkem768x25519" as const } : {}),
  };
}

async function writeExclusive(file: string, text: string): Promise<void> {
  const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeRecord(root: string, record: IdentityRecord): Promise<void> {
  const tmp = path.join(root, `.${record.identityId}.json.${process.pid}.tmp`);
  await writeExclusive(tmp, `${JSON.stringify(record)}\n`);
  await fs.rename(tmp, recordPath(root, record.identityId));
}

export async function getIdentityRecord(identityId: string, options: IdentityRootOptions = {}): Promise<IdentityRecord> {
  if (!isUuid(identityId)) throw new RiemannContractError("INVALID_ID", "Identity ID must be a canonical UUID v4.");
  const root = riemannIdentityRoot(options.root);
  let text: string;
  try {
    const stat = await fs.lstat(recordPath(root, identityId));
    if (!stat.isFile() || stat.size > 4 * KiB) throw new Error("not a record");
    text = await fs.readFile(recordPath(root, identityId), "utf8");
  } catch {
    throw keyUnavailable("identity_unknown", "No identity with that ID is registered on this host.", { identityId });
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  return validRecord(parsed, identityId);
}

export async function listIdentityRecords(options: IdentityRootOptions = {}): Promise<IdentityRecord[]> {
  const root = riemannIdentityRoot(options.root);
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return [];
  }
  const out: IdentityRecord[] = [];
  for (const name of names.sort()) {
    const m = /^([0-9a-f-]{36})\.json$/.exec(name);
    if (!m || !isUuid(m[1])) continue;
    try { out.push(await getIdentityRecord(m[1], options)); } catch { /* a damaged record is not listed */ }
  }
  return out;
}

async function assertRecipientNotRegistered(root: string, recipient: string): Promise<void> {
  for (const record of await listIdentityRecords({ root })) {
    if (record.recipient === recipient) {
      throw new RiemannContractError("SPEC_INVALID", "That identity is already registered.", { reason: "identity_already_registered", identityId: record.identityId });
    }
  }
}

/**
 * LOCAL OPERATOR SETUP (never an HTTP route). Copies one existing native or hybrid post-quantum age identity file
 * into the private registry and records its public recipient (and, for a hybrid one, `kind`). The source must already
 * be private (0600-style, same owner, regular, not a symlink); it is refused otherwise, never chmod'ed.
 */
export async function registerIdentityFromFile(
  sourcePath: string,
  options: IdentityRootOptions & { label: string; providerRoot?: string },
): Promise<IdentityRecord> {
  const label = checkLabel(options.label);
  if (typeof sourcePath !== "string" || !path.isAbsolute(sourcePath)) {
    throw new RiemannContractError("SPEC_INVALID", "Register an identity from an absolute local path.", { reason: "identity_source_relative" });
  }
  const root = riemannIdentityRoot(options.root);
  await ensurePrivateRoot(root);
  const text = await readIdentityFile(sourcePath);
  const parsed = await parseIdentity(sourcePath, text, options.providerRoot);
  if (parsed.commentRecipient !== null && parsed.commentRecipient !== parsed.recipient) {
    throw keyUnavailable("identity_comment_mismatch", "The identity file's public-key comment does not match its secret key.");
  }
  await assertRecipientNotRegistered(root, parsed.recipient);
  const identityId = randomUUID();
  const key = keyPath(root, identityId);
  try {
    await writeExclusive(key, text.endsWith("\n") ? text : `${text}\n`);
    const record = newRecord(identityId, label, parsed, false);
    await writeRecord(root, record);
    return record;
  } catch (error) {
    await fs.unlink(key).catch(() => undefined);
    if (error instanceof RiemannContractError) throw error;
    throw keyUnavailable("identity_store_failed", "The identity could not be stored in the private registry.");
  }
}

/**
 * Creates a DISPOSABLE synthetic identity with the pinned age-keygen, directly inside the private registry (the
 * secret is written by age-keygen into an exclusive 0600 file and never passes through this process's output).
 * Refused outside a node:test process: an owner identity is never generated automatically.
 */
export async function createSyntheticIdentityForTests(
  options: IdentityRootOptions & { label?: string; providerRoot?: string; postQuantum?: boolean } = {},
): Promise<IdentityRecord> {
  if (!process.env.NODE_TEST_CONTEXT) {
    throw new RiemannContractError("SPEC_INVALID", "Synthetic identities are created only inside the test runner.", { reason: "synthetic_outside_tests" });
  }
  return createSyntheticIdentity(options);
}

/**
 * LOCAL OPERATOR SETUP (scripts/riemann/identity.mjs `create-synthetic [--pq]`; never an HTTP route): a DISPOSABLE
 * identity for trying the encrypted export, recorded `synthetic: true` so no view mistakes it for an owner key;
 * `postQuantum` makes it a hybrid ML-KEM-768 + X25519 one (`age-keygen -pq`). The operator runs the command
 * explicitly; nothing creates an identity automatically.
 */
export async function createSyntheticIdentityForOperator(
  options: IdentityRootOptions & { label: string; providerRoot?: string; postQuantum?: boolean },
): Promise<IdentityRecord> {
  return createSyntheticIdentity(options);
}

async function createSyntheticIdentity(options: IdentityRootOptions & { label?: string; providerRoot?: string; postQuantum?: boolean }): Promise<IdentityRecord> {
  const label = checkLabel(options.label ?? "synthetic test identity");
  const root = riemannIdentityRoot(options.root);
  await ensurePrivateRoot(root);
  const identityId = randomUUID();
  const key = keyPath(root, identityId);
  const run: AgeRunOptions = { root: options.providerRoot, timeoutMs: 60_000 };
  await ageKeygen(key, { ...run, postQuantum: options.postQuantum === true });
  try {
    const parsed = await parseIdentity(key, await readIdentityFile(key), options.providerRoot);
    if (parsed.commentRecipient === null || parsed.commentRecipient !== parsed.recipient) {
      // age-keygen prints the recipient it derived; ours must agree byte for byte (a known-answer check every time;
      // for a hybrid identity "ours" is the upstream `age-keygen -y` derivation, re-run on the stored file).
      throw keyUnavailable("derived_recipient_mismatch", "The derived public recipient differs from age-keygen's.");
    }
    if ((options.postQuantum === true) !== (parsed.kind === "mlkem768x25519")) {
      throw keyUnavailable("identity_kind_mismatch", "age-keygen made a different kind of identity than was asked for.");
    }
    const record = newRecord(identityId, label, parsed, true);
    await writeRecord(root, record);
    return record;
  } catch (error) {
    await fs.unlink(key).catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Ephemeral authorization handles (process memory only)

interface Grant {
  identityId: string;
  operation: IdentityHandleOperation;
  inputSha256: string;
  expiresAt: number;
  root: string;
}

/**
 * SHA-256(handle) → grant. The raw handle is not kept. One table per PROCESS, held on globalThis: Next can bundle this
 * module into more than one module graph (route handlers, the worker started at boot), and a grant issued by the runs
 * route must be the grant the worker resolves. It is still process memory only — a restart loses every grant.
 */
const GRANTS_KEY = Symbol.for("zerobandwidth.riemann.identityGrants.v1");
const grants: Map<string, Grant> = ((globalThis as Record<symbol, unknown>)[GRANTS_KEY] as Map<string, Grant> | undefined)
  ?? ((globalThis as Record<symbol, unknown>)[GRANTS_KEY] = new Map<string, Grant>()) as Map<string, Grant>;

function handleKey(handle: string): string {
  return createHash("sha256").update(handle, "utf8").digest("hex");
}

function pruneExpired(now: number): void {
  for (const [key, grant] of grants) if (grant.expiresAt <= now) grants.delete(key);
}

export interface IdentityHandleScope {
  operation: IdentityHandleOperation;
  /** The exact input this authorization covers: the source digest for pack, the .zre.age digest for restore. */
  inputSha256: string;
  ttlMs: number;
}

/** A resolved identity: nonsecret fields only. Its key file path is reachable only via identityFilePathOf(). */
export interface ResolvedIdentity {
  readonly identityId: string;
  readonly recipient: string;
  readonly fingerprint: string;
  /** Native X25519, or hybrid post-quantum (decides which envelope profile it can recover). */
  readonly kind: RecipientKind;
}

const resolvedPaths = new WeakMap<ResolvedIdentity, string>();

/**
 * Issues an opaque authorization for one identity, operation and input digest, valid for ttlMs (≤ 1 hour).
 * The identity must be registered and its key file usable now. The returned string is the only copy outside this
 * process's memory; the caller passes it to the executor and never persists or logs it.
 */
export async function issueIdentityHandle(identityId: string, scope: IdentityHandleScope, options: IdentityRootOptions = {}): Promise<string> {
  if (!(IDENTITY_HANDLE_OPERATIONS as readonly string[]).includes(scope?.operation)) {
    throw new RiemannContractError("SPEC_INVALID", "The authorization names an unsupported operation.", { reason: "handle_operation" });
  }
  if (!isSha256(scope.inputSha256)) throw new RiemannContractError("SPEC_INVALID", "The authorization must name the input's SHA-256.", { reason: "handle_input_digest" });
  if (!Number.isInteger(scope.ttlMs) || scope.ttlMs < 1 || scope.ttlMs > IDENTITY_HANDLE_TTL_MAX_MS) {
    throw new RiemannContractError("SPEC_INVALID", "An authorization lasts 1 ms to 1 hour.", { reason: "handle_ttl" });
  }
  const root = riemannIdentityRoot(options.root);
  const record = await getIdentityRecord(identityId, { root });
  const parsed = await parseIdentity(keyPath(root, identityId), await readIdentityFile(keyPath(root, identityId)));
  if (parsed.recipient !== record.recipient) throw keyUnavailable("identity_mismatch", "The identity file no longer matches its registered recipient.", { identityId });
  const now = Date.now();
  pruneExpired(now);
  const handle = `zrih1_${randomBytes(32).toString("base64url")}`;
  grants.set(handleKey(handle), { identityId, operation: scope.operation, inputSha256: scope.inputSha256, expiresAt: now + scope.ttlMs, root });
  return handle;
}

/**
 * Resolves an authorization for the exact identity, operation and input the caller is about to use. Unknown
 * (expired-and-pruned, revoked, or issued by another/previous process) → KEY_UNAVAILABLE; expired →
 * IDENTITY_HANDLE_EXPIRED; any scope difference → KEY_UNAVAILABLE. Never substitutes another identity.
 */
export async function resolveIdentityHandle(
  handle: unknown,
  expect: { identityId: string; operation: IdentityHandleOperation; inputSha256: string },
): Promise<ResolvedIdentity> {
  if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) throw keyUnavailable("handle_malformed", "The identity authorization is missing or malformed. Authorize the identity again.");
  const key = handleKey(handle);
  const grant = grants.get(key);
  if (!grant) {
    throw keyUnavailable("handle_unknown", "This process holds no such identity authorization (it was revoked, or the worker restarted). Authorize the identity again.");
  }
  if (grant.expiresAt <= Date.now()) {
    grants.delete(key);
    throw new RiemannContractError("IDENTITY_HANDLE_EXPIRED", "The identity authorization has expired. Authorize the identity again.", { reason: "handle_expired" });
  }
  if (grant.identityId !== expect.identityId || grant.operation !== expect.operation || grant.inputSha256 !== expect.inputSha256) {
    throw keyUnavailable("handle_scope_mismatch", "The identity authorization does not cover this identity, operation and input.");
  }
  const record = await getIdentityRecord(grant.identityId, { root: grant.root });
  const file = keyPath(grant.root, grant.identityId);
  const parsed = await parseIdentity(file, await readIdentityFile(file));
  if (parsed.recipient !== record.recipient) throw keyUnavailable("identity_mismatch", "The identity file no longer matches its registered recipient.", { identityId: record.identityId });
  const resolved: ResolvedIdentity = Object.freeze({ identityId: record.identityId, recipient: record.recipient, fingerprint: record.fingerprint, kind: identityKind(record) });
  resolvedPaths.set(resolved, file);
  return resolved;
}

/** Ends an authorization early (e.g. after its one verification step). Returns whether it was held. */
export function revokeIdentityHandle(handle: unknown): boolean {
  if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) return false;
  return grants.delete(handleKey(handle));
}

/** For the age provider only: the key file of an identity this process resolved. */
export function identityFilePathOf(resolved: ResolvedIdentity): string {
  const file = resolvedPaths.get(resolved);
  if (!file) throw keyUnavailable("identity_not_resolved", "The identity was not resolved through an authorization in this process.");
  return file;
}
