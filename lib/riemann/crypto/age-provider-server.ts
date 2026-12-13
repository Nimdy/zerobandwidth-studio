/**
 * THE PINNED OFFICIAL age PROVIDER (Riemann P05, docs/riemann/04-security-and-encryption.md §3–§5).
 *
 * The only code in Studio that executes age or age-keygen. It never implements a primitive: the upstream binary owns
 * keys, nonces, derivation and framing. What this module owns is the isolation boundary around it:
 *
 *  - RESOLUTION. Executables come ONLY from the configured provider root (`RIEMANN_PROVIDER_ROOT`, default
 *    `$HOME/.local/share/zerobandwidth/riemann-providers`) at the pinned relative paths of
 *    scripts/riemann/dependency-lock.json (`AGE_PROVIDER_PIN` restates them; tests/spark/riemann-age-provider.test.mjs holds
 *    the two equal). Never PATH, never a fallback. Missing → PROVIDER_UNAVAILABLE; wrong size/hash/symlink →
 *    PROVIDER_DRIFT; both name the repair (scripts/riemann/providers/acquire-age.sh).
 *  - VERIFY BEFORE EVERY USE, ON THE BYTES THAT RUN. The executable is opened O_NOFOLLOW; its size and SHA-256 are
 *    checked through that descriptor (re-hashed whenever device/inode/size/mtime/ctime differ from the last verified
 *    open), and the child execs THAT descriptor (`/proc/self/fd/3`), so a file swapped after hashing is not what runs.
 *  - FIXED ARGV, NO SHELL. encrypt: `-e -r <recipient>…`; decrypt: `-d -i /dev/fd/4`; keygen: no arguments (`-pq` for
 *    a hybrid post-quantum identity); public-key derivation: `-y` (identity on stdin); version probe: `--version`.
 *    Recipients are validated strings of ONE profile's kind (recipients.ts: native X25519 for `age-x25519/v1`, hybrid
 *    `age1pq1…` for `age-mlkem768x25519/v1`) before they reach argv. No path, secret or caller string is ever an
 *    argument.
 *  - DESCRIPTORS, NOT PATHS. stdin is the attempt-owned input opened by this process (O_NOFOLLOW, regular file) —
 *    never the parent's stdin; stdout is the staging output created here with O_CREAT|O_EXCL|O_NOFOLLOW, 0600, inside a
 *    private (0700, same owner, non-symlink) directory; the identity is a descriptor opened and checked here (regular,
 *    non-symlink, same owner, no group/other bits, ≤ 64 KiB) and handed over as fd 4. The identity PATH therefore
 *    never appears in argv, /proc/<pid>/cmdline, or age's own error text.
 *  - EMPTY ENVIRONMENT. No inherited variable (secrets, PATH for plugin discovery, HOME) reaches the child, so an
 *    identity or header naming a plugin cannot start one.
 *  - BOUNDED, SANITIZED DIAGNOSTICS. stderr is read into at most 8 KiB, used ONLY to choose a stable code
 *    (AUTHENTICATION_FAILED, FORMAT_UNSUPPORTED, KEY_UNAVAILABLE, RECIPIENT_INVALID, DISK_FULL…), and discarded.
 *    Thrown messages are fixed sentences. Timeout and AbortSignal kill the child's whole process group (SIGKILL) and
 *    wait for it to close.
 *  - FAIL-CLOSED OUTPUT. On any non-success the staging output is unlinked before the error is thrown. This matters
 *    most for decryption: age 1.3.2 exits 1 on a truncated or tampered payload AFTER it has already written the
 *    authenticated prefix (measured on the Spark, 2026-12-01: 65,536 of 200,000 bytes for a truncation, 131,072 for a
 *    one-byte corruption, 196,608 for an appended tail). Exit 0 is necessary, never sufficient: the envelope owner
 *    (envelope-server.ts) still verifies the whole inner .zre before anything is adopted.
 *  - BOUNDED UNAUTHENTICATED HEADER. Before a decryption starts, the header is parsed here within AGE_HEADER_MAX
 *    (64 KiB) and 32 stanzas; armored input, scrypt, plugin and any stanza outside the supported profiles are refused
 *    (FORMAT_UNSUPPORTED) before an identity is handed to the child. The PROFILE of a file is derived from its header
 *    stanzas, never from a request: all `X25519` → `age-x25519/v1`; all `mlkem768x25519` (each with the one 1,120-byte
 *    encapsulated key the C2SP age spec requires) → `age-mlkem768x25519/v1`; a mixed or unknown header belongs to no
 *    profile and is refused. `inspectAgeHeader` keeps its original X25519-only contract.
 *  - POST-QUANTUM AVAILABILITY. The hybrid profile is offered only when the verified pinned age reports v1.3.2 or later
 *    AND `age-keygen -pq` actually produces a hybrid identity on this host (a throwaway key in a private temporary
 *    directory, removed at once; the result is remembered per verified executable pair).
 *
 * Not claimed: filesystem/network isolation of the child (fixed argv is not a sandbox; docs 04 §5), secure erasure,
 * or protection from a process running as the same user. Linux/arm64 (the DGX Spark) is the only qualified host.
 *
 * No `server-only` import on purpose: a fixed provider child (scripts/riemann/providers) may run this outside Next.
 * It imports node:child_process and node:fs, so no browser bundle can include it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { RiemannContractError, type RiemannErrorCode, type ToolPin } from "../contracts.ts";
import { AGE_HEADER_MAX, API_RECIPIENTS_MAX, KiB } from "../limits.ts";
import {
  AGE_MLKEM768X25519_PROFILE_ID,
  AGE_X25519_PROFILE_ID,
  ENVELOPE_PROFILE_IDS,
  type EnvelopeProfileId,
  normalizeRecipientSet,
} from "./recipients.ts";

/** The classical profile. Unchanged since 2026-12-01; every pre-hybrid record names it. */
export const AGE_PROFILE_ID = AGE_X25519_PROFILE_ID;
/** Upstream age's hybrid post-quantum profile (ML-KEM-768 + X25519), versioned separately (2026-12-02). */
export const AGE_PQ_PROFILE_ID = AGE_MLKEM768X25519_PROFILE_ID;
/** The oldest upstream age release whose hybrid mode this profile integrates (the pinned one). */
export const AGE_PQ_MINIMUM_VERSION = "v1.3.2" as const;

/** Restates scripts/riemann/dependency-lock.json provider "age/v1.3.2" (held equal by a test). */
export const AGE_PROVIDER_PIN = {
  providerId: "age/v1.3.2",
  version: "v1.3.2",
  platform: "linux-arm64",
  sourceRevision: "b74dce4cdbe35b5e5f66c06d9612b72f89028758",
  executables: {
    age: {
      path: "age/v1.3.2/dist/age",
      sha256: "41b072352f4561018949623c674d16ef704019b9108a9bbdbd21292efebfc94f",
      size: 6540637,
    },
    "age-keygen": {
      path: "age/v1.3.2/dist/age-keygen",
      sha256: "00b549cebf68302893fc489830f37e706712689ca877f84d85439d700d2997c7",
      size: 3854433,
    },
  },
} as const;
export type AgeExecutableName = keyof typeof AGE_PROVIDER_PIN.executables;

export const AGE_REPAIR_INSTRUCTION =
  "Run scripts/riemann/providers/acquire-age.sh on this host to install or re-verify the pinned age v1.3.2 provider.";

/** Default child wall time: the baseline job budget (limits.BASELINE_PROFILE.maxElapsedSeconds). */
export const AGE_DEFAULT_TIMEOUT_MS = 1800 * 1000;
const STDERR_CAPTURE_MAX = 8 * KiB;
const IDENTITY_FILE_MAX = 64 * KiB;
const AGE_INTRO = "age-encryption.org/v1\n";
const AGE_ARMOR_BEGIN = "-----BEGIN AGE ENCRYPTED FILE-----";

/** File descriptor numbers inside the child. Fixed: they are part of the argv contract. */
const CHILD_EXE_FD = 3;
const CHILD_IDENTITY_FD = 4;
const CHILD_ENV: Readonly<Record<string, string>> = Object.freeze({});

/** The invariant launch policy, hashed into ToolPin.environmentSha256. */
const LAUNCH_POLICY = {
  schema: "riemann-age-launch-policy/v1",
  exec: `/proc/self/fd/${CHILD_EXE_FD}`,
  env: CHILD_ENV,
  shell: false,
  detachedProcessGroup: true,
  stdin: "attempt-owned regular file descriptor (or /dev/null for keygen)",
  stdout: "exclusive 0600 staging file in a private directory",
  stderrCaptureBytes: STDERR_CAPTURE_MAX,
  identity: `/dev/fd/${CHILD_IDENTITY_FD}`,
  argv: { encrypt: ["-e", "-r", "<native X25519 recipient>", "…"], decrypt: ["-d", "-i", `/dev/fd/${CHILD_IDENTITY_FD}`], keygen: [] },
};

/**
 * The hybrid profile's launch policy: the same isolation, its own encrypt recipients and keygen flag, plus the
 * public-key derivation it needs. A separate object, so `age-x25519/v1` keeps its exact environmentSha256.
 */
const LAUNCH_POLICY_PQ = {
  ...LAUNCH_POLICY,
  profileId: AGE_MLKEM768X25519_PROFILE_ID,
  argv: {
    encrypt: ["-e", "-r", "<hybrid ML-KEM-768 + X25519 recipient (age1pq1…)>", "…"],
    decrypt: ["-d", "-i", `/dev/fd/${CHILD_IDENTITY_FD}`],
    keygen: ["-pq"],
    derivePublicKey: ["-y"],
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Resolution and verification

function errno(error: unknown): string {
  return String((error as NodeJS.ErrnoException | null)?.code ?? "");
}

/** The configured provider root. Absolute only; a relative configuration is refused rather than resolved. */
export function ageProviderRoot(root?: string): string {
  const configured = (root ?? process.env.RIEMANN_PROVIDER_ROOT ?? "").trim();
  const resolved = configured || path.join(os.homedir(), ".local", "share", "zerobandwidth", "riemann-providers");
  if (!path.isAbsolute(resolved)) {
    throw new RiemannContractError("PROVIDER_UNAVAILABLE", "The Riemann provider root must be an absolute path.", { reason: "provider_root_relative" });
  }
  return path.normalize(resolved);
}

function assertQualifiedHost(): void {
  if (process.platform !== "linux" || process.arch !== "arm64") {
    throw new RiemannContractError(
      "HOST_UNQUALIFIED",
      "The pinned age provider is qualified for linux-arm64 (DGX Spark) only.",
      { reason: "platform_unqualified", platform: process.platform, arch: process.arch },
    );
  }
}

/** Absolute path → stat signature of the last open whose bytes hashed to the pin. */
const verifiedSignatures = new Map<string, string>();

function signatureOf(stat: BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

async function hashHandle(handle: FileHandle, size: number): Promise<string> {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * KiB);
  let position = 0;
  while (position < size) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - position), position);
    if (bytesRead === 0) break;
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return hash.digest("hex");
}

interface VerifiedExecutable {
  readonly name: AgeExecutableName;
  readonly handle: FileHandle;
  readonly sha256: string;
  readonly size: number;
}

function unavailable(name: AgeExecutableName, reason: string): RiemannContractError {
  return new RiemannContractError(
    "PROVIDER_UNAVAILABLE",
    `The pinned ${name} executable is not installed. ${AGE_REPAIR_INSTRUCTION}`,
    { reason, executable: name, providerId: AGE_PROVIDER_PIN.providerId },
  );
}

function drift(name: AgeExecutableName, reason: string): RiemannContractError {
  return new RiemannContractError(
    "PROVIDER_DRIFT",
    `The installed ${name} executable does not match its pin; nothing was executed. ${AGE_REPAIR_INSTRUCTION}`,
    { reason, executable: name, providerId: AGE_PROVIDER_PIN.providerId },
  );
}

/**
 * Opens one pinned executable and proves its bytes equal the pin, through the descriptor that will be executed.
 * The caller owns the returned handle and must close it.
 */
async function openVerifiedExecutable(name: AgeExecutableName, root?: string): Promise<VerifiedExecutable> {
  assertQualifiedHost();
  const pin = AGE_PROVIDER_PIN.executables[name];
  const file = path.join(ageProviderRoot(root), ...pin.path.split("/"));
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = errno(error);
    if (code === "ELOOP") throw drift(name, "executable_symlink");
    if (code === "ENOENT" || code === "ENOTDIR") throw unavailable(name, "executable_missing");
    throw unavailable(name, "executable_unreadable");
  }
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw drift(name, "executable_not_regular");
    if ((Number(stat.mode) & 0o100) === 0) throw drift(name, "executable_not_executable");
    if (stat.size !== BigInt(pin.size)) throw drift(name, "executable_size");
    const signature = signatureOf(stat);
    if (verifiedSignatures.get(file) !== signature) {
      verifiedSignatures.delete(file);
      const digest = await hashHandle(handle, pin.size);
      if (digest !== pin.sha256) throw drift(name, "executable_sha256");
      // Re-stat: a write racing the hash changes mtime/ctime, and then this open is not trusted either.
      const after = await handle.stat({ bigint: true });
      if (signatureOf(after) !== signature) throw drift(name, "executable_changed_while_hashing");
      verifiedSignatures.set(file, signature);
    }
    return { name, handle, sha256: pin.sha256, size: pin.size };
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

export interface AgeExecutableStatus {
  sha256: string;
  size: number;
}

/** Verifies both pinned executables now (re-hashing on any stat change). Throws the typed refusal. No paths returned. */
export async function verifyAgeProvider(options: { root?: string } = {}): Promise<{
  providerId: string;
  version: string;
  executables: Record<AgeExecutableName, AgeExecutableStatus>;
}> {
  const out = {} as Record<AgeExecutableName, AgeExecutableStatus>;
  for (const name of Object.keys(AGE_PROVIDER_PIN.executables) as AgeExecutableName[]) {
    const exe = await openVerifiedExecutable(name, options.root);
    await exe.handle.close();
    out[name] = { sha256: exe.sha256, size: exe.size };
  }
  return { providerId: AGE_PROVIDER_PIN.providerId, version: AGE_PROVIDER_PIN.version, executables: out };
}

type CapabilityRefusal = { code: string; message: string; reason: string | null };

export interface AgePostQuantumCapability {
  profileId: typeof AGE_PQ_PROFILE_ID;
  /** True only when the verified age reports ≥ AGE_PQ_MINIMUM_VERSION AND `age-keygen -pq` made a hybrid identity. */
  available: boolean;
  /** What the verified `age --version` printed (e.g. "v1.3.2"); null when it was not run or failed. */
  versionReported: string | null;
  /** Null when available; otherwise why not. Never a path. */
  reason: CapabilityRefusal | null;
}

export interface AgeCapabilities {
  available: boolean;
  /** Every envelope profile this version supports; whether each is usable NOW is `available` / `postQuantum.available`. */
  profileIds: readonly EnvelopeProfileId[];
  providerId: string;
  version: string;
  /** SHA-256 of the verified age executable; null when unavailable. */
  executableSha256: string | null;
  keygenSha256: string | null;
  maxRecipients: number;
  maxHeaderBytes: number;
  /** Null when available; otherwise the typed refusal (code, fixed message, reason). Never a path. */
  reason: CapabilityRefusal | null;
  /** The hybrid post-quantum profile, probed on this host (additive, 2026-12-02). */
  postQuantum: AgePostQuantumCapability;
}

function refusalOf(error: unknown): CapabilityRefusal {
  if (!(error instanceof RiemannContractError)) throw error;
  return { code: error.code, message: error.message, reason: typeof error.details.reason === "string" ? error.details.reason : null };
}

/** "v1.3.2" → [1, 3, 2]; anything else → null. */
function parseAgeVersion(text: string): [number, number, number] | null {
  const m = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:[-+][0-9A-Za-z.+-]*)?$/.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Whether `reported` is AGE_PQ_MINIMUM_VERSION or later (a pre-release of the minimum itself is not). */
export function ageVersionSupportsPostQuantum(reported: string): boolean {
  const have = parseAgeVersion(reported);
  const need = parseAgeVersion(AGE_PQ_MINIMUM_VERSION)!;
  if (!have) return false;
  for (let i = 0; i < 3; i++) if (have[i] !== need[i]) return have[i] > need[i];
  return !/-/.test(reported.trim());
}

/** Provider root → the probe's success. Only a success is remembered; the executables are re-verified on every call. */
const postQuantumProbes = new Map<string, string>();

/**
 * Probes the hybrid profile on the verified provider: `age --version` must report ≥ v1.3.2 and `age-keygen -pq` must
 * write a hybrid identity whose "# public key:" line is a valid `age1pq1…` recipient. The throwaway key lives in a
 * private temporary directory for the length of the check and is removed with it.
 */
async function probePostQuantum(root?: string): Promise<{ versionReported: string | null; refusal: CapabilityRefusal | null }> {
  const key = ageProviderRoot(root);
  const remembered = postQuantumProbes.get(key);
  if (remembered) return { versionReported: remembered, refusal: null };
  const unavailable = (reason: string, message: string, versionReported: string | null = null) =>
    ({ versionReported, refusal: { code: "PROVIDER_UNAVAILABLE", message, reason } });
  let tmp: string | null = null;
  try {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "riemann-age-pq-probe-"));
    await fs.chmod(tmp, 0o700);
    const run: AgeRunOptions = { root, timeoutMs: 30_000 };
    const versionFile = path.join(tmp, "version.txt");
    await runIntoStaging("version", versionFile, run, async () => ({ argv: ageArgv("version"), stdin: null, identity: null, exe: await openVerifiedExecutable("age", root) }));
    const reported = (await fs.readFile(versionFile, "latin1")).slice(0, 64).trim();
    if (!ageVersionSupportsPostQuantum(reported)) {
      return unavailable("age_version_without_post_quantum", `The pinned age reports ${/^[\w.+-]{1,32}$/.test(reported) ? reported : "an unrecognized version"}; the hybrid post-quantum profile needs ${AGE_PQ_MINIMUM_VERSION} or later.`, /^[\w.+-]{1,32}$/.test(reported) ? reported : null);
    }
    const keyFile = path.join(tmp, "probe-identity.txt");
    await runIntoStaging("keygen", keyFile, run, async () => ({ argv: ageArgv("keygen-pq"), stdin: null, identity: null, exe: await openVerifiedExecutable("age-keygen", root) }));
    const buffer = await fs.readFile(keyFile);
    const text = buffer.toString("latin1");
    buffer.fill(0);
    const comment = /^#\s*public key:\s*(age1pq1[0-9a-z]+)$/m.exec(text);
    const secret = /^AGE-SECRET-KEY-PQ-1[0-9A-Z]+$/m.test(text);
    let recipientOk = false;
    if (comment) {
      try { normalizeRecipientSet([comment[1]], { profileId: AGE_MLKEM768X25519_PROFILE_ID }); recipientOk = true; } catch { recipientOk = false; }
    }
    if (!secret || !recipientOk) return unavailable("age_keygen_pq_unusable", "age-keygen -pq did not produce a hybrid post-quantum identity on this host.", reported);
    postQuantumProbes.set(key, reported);
    return { versionReported: reported, refusal: null };
  } catch (error) {
    if (!(error instanceof RiemannContractError)) return unavailable("age_pq_probe_failed", "The hybrid post-quantum mode of the pinned age could not be checked on this host.");
    return { versionReported: null, refusal: refusalOf(error) };
  } finally {
    if (tmp) await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function ageCapabilities(options: { root?: string } = {}): Promise<AgeCapabilities> {
  const base = {
    profileIds: ENVELOPE_PROFILE_IDS,
    providerId: AGE_PROVIDER_PIN.providerId,
    version: AGE_PROVIDER_PIN.version,
    maxRecipients: API_RECIPIENTS_MAX,
    maxHeaderBytes: AGE_HEADER_MAX,
  };
  try {
    const verified = await verifyAgeProvider(options);
    const pq = await probePostQuantum(options.root);
    return {
      ...base,
      available: true,
      executableSha256: verified.executables.age.sha256,
      keygenSha256: verified.executables["age-keygen"].sha256,
      reason: null,
      postQuantum: { profileId: AGE_PQ_PROFILE_ID, available: pq.refusal === null, versionReported: pq.versionReported, reason: pq.refusal },
    };
  } catch (error) {
    const reason = refusalOf(error);
    return {
      ...base, available: false, executableSha256: null, keygenSha256: null, reason,
      postQuantum: { profileId: AGE_PQ_PROFILE_ID, available: false, versionReported: null, reason },
    };
  }
}

/**
 * The ToolPin a frozen spec / receipt records for this provider under one envelope profile. `age-x25519/v1` (the
 * default) keeps its exact pre-hybrid environmentSha256; the hybrid profile hashes its own launch policy.
 */
export function ageToolPin(profileId: EnvelopeProfileId = AGE_PROFILE_ID): ToolPin {
  const policy = profileId === AGE_PQ_PROFILE_ID ? LAUNCH_POLICY_PQ : LAUNCH_POLICY;
  return {
    providerId: AGE_PROVIDER_PIN.providerId,
    version: AGE_PROVIDER_PIN.version,
    sourceRevision: AGE_PROVIDER_PIN.sourceRevision,
    executableSha256: AGE_PROVIDER_PIN.executables.age.sha256,
    environmentSha256: createHash("sha256").update(JSON.stringify(policy)).digest("hex"),
  };
}

/**
 * The verified absolute path of a pinned executable — for operator tooling and interoperability tests that run the
 * plain CLI. Application code never executes by path; it uses the functions below.
 */
export async function pinnedAgeExecutablePath(name: AgeExecutableName, options: { root?: string } = {}): Promise<string> {
  const exe = await openVerifiedExecutable(name, options.root);
  await exe.handle.close();
  return path.join(ageProviderRoot(options.root), ...AGE_PROVIDER_PIN.executables[name].path.split("/"));
}

/** The exact argv each operation uses (exported so tests can hold that no path or secret is an argument). */
export function ageArgv(operation: "encrypt" | "decrypt" | "keygen" | "keygen-pq" | "derive-public" | "version", recipients: readonly string[] = []): string[] {
  if (operation === "encrypt") return ["-e", ...recipients.flatMap((r) => ["-r", r])];
  if (operation === "decrypt") return ["-d", "-i", `/dev/fd/${CHILD_IDENTITY_FD}`];
  if (operation === "keygen-pq") return ["-pq"];
  // age-keygen -y with no file argument reads the identity from stdin: the attempt-owned descriptor opened here.
  if (operation === "derive-public") return ["-y"];
  if (operation === "version") return ["--version"];
  return [];
}

// ---------------------------------------------------------------------------------------------------------------
// The unauthenticated header bound (docs 04 §4 restore 1–2)

export interface AgeHeaderInspection {
  headerBytes: number;
  stanzaCount: number;
}

/** The recipient stanza types a supported header may carry, one type per file. */
export type AgeStanzaType = "X25519" | "mlkem768x25519";

export interface AgeHeaderProfile extends AgeHeaderInspection {
  /** The one stanza type every recipient stanza of this header has. */
  stanzaType: AgeStanzaType;
  /** The profile DERIVED from the stanzas (never from a request or a record). */
  profileId: EnvelopeProfileId;
}

/** C2SP age "mlkem768x25519": the second stanza argument is the canonical base64 of the 1,120-byte encapsulated key. */
export const AGE_MLKEM768X25519_ENC_BYTES = 1120;
const MLKEM768X25519_ENC_BASE64_LENGTH = 1494;

function isCanonicalBase64Of(text: string, bytes: number, length: number): boolean {
  if (text.length !== length || !/^[A-Za-z0-9+/]+$/.test(text)) return false;
  const decoded = Buffer.from(text, "base64");
  return decoded.length === bytes && decoded.toString("base64").replace(/=+$/, "") === text;
}

const STANZA_PROFILE: Readonly<Record<AgeStanzaType, EnvelopeProfileId>> = { X25519: AGE_X25519_PROFILE_ID, mlkem768x25519: AGE_MLKEM768X25519_PROFILE_ID };

/**
 * Parses the leading bytes of a binary age v1 file far enough to bound it: intro line, 1–32 stanzas, every stanza
 * of type X25519, the `--- ` MAC line, all within AGE_HEADER_MAX. Authenticates nothing — age does that.
 * `totalBytes` is the full file length (to tell a truncated header from an oversized one). This is the classical
 * profile's original contract, unchanged: a hybrid stanza is refused here (age_recipient_type_unsupported).
 */
export function inspectAgeHeader(prefix: Uint8Array, totalBytes: number): AgeHeaderInspection {
  const { headerBytes, stanzaCount } = parseAgeHeader(prefix, totalBytes, false);
  return { headerBytes, stanzaCount };
}

/**
 * The same bound for EITHER supported profile, and the profile the header itself declares: every stanza `X25519`
 * (→ age-x25519/v1) or every stanza `mlkem768x25519` with exactly one argument that is the canonical base64 of a
 * 1,120-byte encapsulated key (→ age-mlkem768x25519/v1). A header that mixes the two, or carries any other type, is
 * refused (FORMAT_UNSUPPORTED) and is never given a profile label. Authenticates nothing — age does that; a header
 * whose stanzas were swapped fails age's header MAC afterwards.
 */
export function inspectAgeHeaderProfile(prefix: Uint8Array, totalBytes: number): AgeHeaderProfile {
  return parseAgeHeader(prefix, totalBytes, true);
}

function parseAgeHeader(prefix: Uint8Array, totalBytes: number, hybridAllowed: boolean): AgeHeaderProfile {
  const text = Buffer.from(prefix.buffer, prefix.byteOffset, Math.min(prefix.byteLength, AGE_HEADER_MAX)).toString("latin1");
  const unsupported = (reason: string, message: string) => new RiemannContractError("FORMAT_UNSUPPORTED", message, { reason });
  if (totalBytes === 0) throw unsupported("age_empty", "The encrypted file is empty.");
  if (text.startsWith(AGE_ARMOR_BEGIN)) throw unsupported("age_armored", "ASCII-armored age files are not part of the age-x25519/v1 profile.");
  if (!text.startsWith(AGE_INTRO)) {
    if (totalBytes < AGE_INTRO.length && AGE_INTRO.startsWith(text)) throw unsupported("age_header_truncated", "The age header ends early.");
    throw unsupported("age_not_v1", "The file is not a binary age v1 file.");
  }
  let pos = AGE_INTRO.length;
  let stanzas = 0;
  let inStanza = false;
  let stanzaType: AgeStanzaType | null = null;
  for (;;) {
    const nl = text.indexOf("\n", pos);
    if (nl < 0) {
      if (totalBytes > text.length || text.length >= AGE_HEADER_MAX) {
        throw new RiemannContractError("DECODE_LIMIT", "The age header exceeds 64 KiB.", { reason: "age_header_limit" });
      }
      throw unsupported("age_header_truncated", "The age header ends early.");
    }
    const line = text.slice(pos, nl);
    pos = nl + 1;
    if (line.startsWith("--- ")) {
      if (stanzas === 0) throw unsupported("age_no_recipient_stanza", "The age header names no recipient.");
      if (!/^--- [A-Za-z0-9+/]{43}$/.test(line)) throw unsupported("age_header_mac_line", "The age header MAC line is malformed.");
      const type = stanzaType ?? "X25519";
      return { headerBytes: pos, stanzaCount: stanzas, stanzaType: type, profileId: STANZA_PROFILE[type] };
    }
    if (line.startsWith("-> ")) {
      const args = line.slice(3).split(" ");
      const type = args[0] ?? "";
      if (type === "scrypt") throw unsupported("age_scrypt_unsupported", "Passphrase-encrypted age files are not part of the age-x25519/v1 profile.");
      if (type === "mlkem768x25519" && hybridAllowed) {
        if (args.length !== 2 || !isCanonicalBase64Of(args[1], AGE_MLKEM768X25519_ENC_BYTES, MLKEM768X25519_ENC_BASE64_LENGTH)) {
          throw unsupported("age_mlkem768x25519_stanza_malformed", "An mlkem768x25519 recipient stanza does not carry exactly one 1,120-byte encapsulated key.");
        }
      } else if (type !== "X25519") {
        throw unsupported("age_recipient_type_unsupported", hybridAllowed
          ? "The age file uses a recipient type outside the age-x25519/v1 and age-mlkem768x25519/v1 profiles."
          : "The age file uses a recipient type outside the age-x25519/v1 profile.");
      }
      if (stanzaType !== null && stanzaType !== type) {
        throw unsupported("age_mixed_recipient_types", "The age header mixes post-quantum hybrid and classical X25519 recipient stanzas; it belongs to no supported profile.");
      }
      stanzaType = type as AgeStanzaType;
      stanzas += 1;
      if (stanzas > API_RECIPIENTS_MAX) {
        throw new RiemannContractError("DECODE_LIMIT", `The age header names more than ${API_RECIPIENTS_MAX} recipients.`, { reason: "age_recipient_limit" });
      }
      inStanza = true;
      continue;
    }
    if (!inStanza || !/^[A-Za-z0-9+/]{0,64}$/.test(line)) throw unsupported("age_header_malformed", "The age header is malformed.");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Child execution

interface ChildOutcome {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  cancelled: boolean;
  /** Internal only: used to classify, then discarded. Never returned, thrown or logged. */
  stderr: string;
}

interface RunSpec {
  exe: VerifiedExecutable;
  argv: string[];
  stdinFd: number | null;
  stdoutFd: number;
  identityFd: number | null;
  timeoutMs: number;
  signal?: AbortSignal;
}

function runChild(spec: RunSpec): Promise<ChildOutcome> {
  return new Promise((resolve, reject) => {
    const stdio: Array<number | "pipe" | "ignore"> = [spec.stdinFd ?? "ignore", spec.stdoutFd, "pipe", spec.exe.handle.fd];
    if (spec.identityFd !== null) stdio.push(spec.identityFd);
    let child: ChildProcess;
    try {
      child = spawn(`/proc/self/fd/${CHILD_EXE_FD}`, spec.argv, {
        argv0: spec.exe.name,
        stdio,
        env: { ...CHILD_ENV } as NodeJS.ProcessEnv,
        detached: true,
        shell: false,
        windowsHide: true,
      });
    } catch {
      reject(new RiemannContractError("PROVIDER_UNAVAILABLE", `The pinned ${spec.exe.name} executable could not be started.`, { reason: "spawn_failed" }));
      return;
    }
    let stderr = "";
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const killGroup = () => {
      if (child.pid === undefined) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* already gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, spec.timeoutMs);
    const onAbort = () => { cancelled = true; killGroup(); };
    spec.signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr?.setEncoding("latin1");
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < STDERR_CAPTURE_MAX) stderr += chunk.slice(0, STDERR_CAPTURE_MAX - stderr.length);
    });
    const finish = (outcome: ChildOutcome | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      spec.signal?.removeEventListener("abort", onAbort);
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    child.once("error", () => {
      killGroup();
      finish(new RiemannContractError("PROVIDER_UNAVAILABLE", `The pinned ${spec.exe.name} executable could not be started.`, { reason: "spawn_failed" }));
    });
    child.once("close", (exitCode: number | null, signal: NodeJS.Signals | null) => {
      finish({ exitCode, signal, timedOut, cancelled, stderr });
    });
  });
}

type Operation = "encrypt" | "decrypt" | "keygen" | "derive" | "version";

/** Maps a non-success to a stable code. The stderr text is consulted here and nowhere else. */
function classify(operation: Operation, outcome: ChildOutcome): RiemannContractError {
  const fail = (code: RiemannErrorCode, reason: string, message: string) =>
    new RiemannContractError(code, message, { reason, operation, exitCode: outcome.exitCode, signal: outcome.signal });
  if (outcome.cancelled) return fail("CANCELLED", "cancelled", "The age operation was cancelled; its output was removed.");
  if (outcome.timedOut) return fail("TIMEOUT", "timeout", "The age operation exceeded its time limit; its output was removed.");
  if (outcome.signal !== null) return fail("PROCESS_UNRESOLVED", "child_signalled", "The age process was terminated by a signal; its output was removed.");
  const s = outcome.stderr.toLowerCase();
  if (s.includes("no space left on device")) return fail("DISK_FULL", "disk_full", "The staging filesystem is full; the age output was removed.");
  if (operation === "encrypt") {
    if (s.includes("recipient")) return fail("RECIPIENT_INVALID", "age_recipient_refused", "age refused a recipient.");
    return fail("PROVIDER_UNAVAILABLE", "age_encrypt_failed", "age could not encrypt the input; its output was removed.");
  }
  if (operation === "keygen") return fail("PROVIDER_UNAVAILABLE", "age_keygen_failed", "age-keygen could not create an identity.");
  if (operation === "derive") return fail("KEY_UNAVAILABLE", "age_keygen_derive_failed", "age-keygen could not derive the identity's public recipient.");
  if (operation === "version") return fail("PROVIDER_UNAVAILABLE", "age_version_failed", "The pinned age could not report its version.");
  if (s.includes("no identity matched")) return fail("AUTHENTICATION_FAILED", "no_identity_matched", "No authorized identity can open this encrypted file.");
  if (s.includes("bad header mac")) return fail("AUTHENTICATION_FAILED", "header_mac", "The encrypted file's header does not authenticate.");
  if (s.includes("failed to decrypt") || s.includes("authenticat")) {
    return fail("AUTHENTICATION_FAILED", "payload_authentication", "The encrypted payload is truncated, altered or extended; nothing decrypted was kept.");
  }
  if (s.includes(`"/dev/fd/${CHILD_IDENTITY_FD}"`)) return fail("KEY_UNAVAILABLE", "identity_unreadable", "The authorized identity could not be read by age.");
  if (s.includes("header")) return fail("FORMAT_UNSUPPORTED", "header_unsupported", "The encrypted file's age header is not supported.");
  if (s.includes("unexpected eof") || s.includes("truncated")) {
    return fail("AUTHENTICATION_FAILED", "payload_truncated", "The encrypted payload ends early; nothing decrypted was kept.");
  }
  return fail("AUTHENTICATION_FAILED", "unclassified", "age could not decrypt and authenticate the file; nothing decrypted was kept.");
}

// ---------------------------------------------------------------------------------------------------------------
// Owned files

/** A directory this process may stage private output in: a real directory, same owner, no group/other bits. */
export async function assertPrivateDirectory(dir: string): Promise<void> {
  let stat;
  try {
    stat = await fs.lstat(dir);
  } catch {
    throw new RiemannContractError("RESOURCE_UNAVAILABLE", "The staging directory does not exist.", { reason: "staging_missing" });
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== uid || (stat.mode & 0o077) !== 0) {
    throw new RiemannContractError("RESOURCE_UNAVAILABLE", "The staging directory is not a private directory owned by this service.", { reason: "staging_not_private" });
  }
}

async function openInput(file: string): Promise<{ handle: FileHandle; size: number }> {
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    throw new RiemannContractError("NOT_FOUND", "The input file cannot be opened.", { reason: "input_unreadable" });
  }
  const stat = await handle.stat();
  if (!stat.isFile()) {
    await handle.close();
    throw new RiemannContractError("SPEC_INVALID", "The input is not a regular file.", { reason: "input_not_regular" });
  }
  return { handle, size: stat.size };
}

async function createOutput(file: string): Promise<FileHandle> {
  if (!path.isAbsolute(file)) throw new RiemannContractError("SPEC_INVALID", "Staging output paths are absolute.", { reason: "output_relative" });
  await assertPrivateDirectory(path.dirname(file));
  try {
    return await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if (errno(error) === "EEXIST") throw new RiemannContractError("OUTPUT_ADOPTION_FAILED", "The staging output already exists; it is never overwritten.", { reason: "output_exists" });
    throw new RiemannContractError("RESOURCE_UNAVAILABLE", "The staging output cannot be created.", { reason: "output_uncreatable" });
  }
}

/** Opens an identity file as a descriptor after the 04 §3 checks. Messages never contain the path or its bytes. */
async function openIdentity(file: string): Promise<FileHandle> {
  const keyUnavailable = (reason: string, message: string) => new RiemannContractError("KEY_UNAVAILABLE", message, { reason });
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (errno(error) === "ELOOP") throw keyUnavailable("identity_symlink", "The identity file is a symbolic link and is refused.");
    throw keyUnavailable("identity_missing", "The identity file is not available.");
  }
  try {
    const stat = await handle.stat();
    const uid = typeof process.getuid === "function" ? process.getuid() : -1;
    if (!stat.isFile()) throw keyUnavailable("identity_not_regular", "The identity is not a regular file.");
    if (stat.uid !== uid) throw keyUnavailable("identity_owner", "The identity file is not owned by this service's user.");
    if ((stat.mode & 0o077) !== 0) throw keyUnavailable("identity_permissions", "The identity file is readable by group or others and is refused.");
    if (stat.size === 0 || stat.size > IDENTITY_FILE_MAX) throw keyUnavailable("identity_size", "The identity file has an implausible size.");
    return handle;
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

async function unlinkQuietly(file: string): Promise<boolean> {
  try {
    await fs.unlink(file);
    return true;
  } catch (error) {
    return errno(error) === "ENOENT";
  }
}

export interface AgeRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Provider root override (tests); otherwise RIEMANN_PROVIDER_ROOT or the default. */
  root?: string;
}

export interface AgeRunResult {
  outputBytes: number;
}

function checkTimeout(timeoutMs: number | undefined): number {
  const t = timeoutMs ?? AGE_DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(t) || t < 1 || t > AGE_DEFAULT_TIMEOUT_MS) {
    throw new RiemannContractError("SPEC_INVALID", "The age time limit must be 1 ms to 30 minutes.", { reason: "timeout_range" });
  }
  return t;
}

/**
 * Runs one age operation into an exclusively created staging output, and removes that output on every non-success
 * (nonzero exit, signal, timeout, cancellation, spawn failure, fsync failure).
 */
async function runIntoStaging(
  operation: Operation,
  outputPath: string,
  options: AgeRunOptions,
  prepare: () => Promise<{ argv: string[]; stdin: FileHandle | null; identity: FileHandle | null; exe: VerifiedExecutable }>,
): Promise<AgeRunResult> {
  const timeoutMs = checkTimeout(options.timeoutMs);
  if (options.signal?.aborted) throw new RiemannContractError("CANCELLED", "The age operation was cancelled before it started.", { reason: "cancelled", operation });
  const prepared = await prepare();
  const handles: FileHandle[] = [prepared.exe.handle];
  if (prepared.stdin) handles.push(prepared.stdin);
  if (prepared.identity) handles.push(prepared.identity);
  let output: FileHandle | null = null;
  let created = false;
  try {
    output = await createOutput(outputPath);
    created = true;
    const outcome = await runChild({
      exe: prepared.exe,
      argv: prepared.argv,
      stdinFd: prepared.stdin?.fd ?? null,
      stdoutFd: output.fd,
      identityFd: prepared.identity?.fd ?? null,
      timeoutMs,
      signal: options.signal,
    });
    if (outcome.exitCode !== 0 || outcome.signal !== null || outcome.timedOut || outcome.cancelled) throw classify(operation, outcome);
    await output.sync();
    const outputBytes = (await output.stat()).size;
    await output.close();
    output = null;
    return { outputBytes };
  } catch (error) {
    if (output) await output.close().catch(() => undefined);
    if (created) await unlinkQuietly(outputPath);
    if (error instanceof RiemannContractError) throw error;
    if (errno(error) === "ENOSPC") throw new RiemannContractError("DISK_FULL", "The staging filesystem is full; the age output was removed.", { reason: "disk_full", operation });
    throw new RiemannContractError("PROVIDER_UNAVAILABLE", "The age operation failed; its output was removed.", { reason: "age_run_failed", operation });
  } finally {
    for (const h of handles) await h.close().catch(() => undefined);
  }
}

/**
 * Encrypts `inputPath` to the given recipients of ONE profile into `outputStagingPath` (created exclusively, 0600,
 * private parent): native X25519 by default, every recipient hybrid `age1pq1…` for `age-mlkem768x25519/v1`. A
 * recipient of the other kind is refused here, before age runs (age itself also refuses to mix them). Recipients are
 * validated, duplicates refused, canonical order used; none is added.
 */
export async function ageEncrypt(
  inputPath: string,
  outputStagingPath: string,
  recipients: readonly string[],
  options: AgeRunOptions & { profileId?: EnvelopeProfileId } = {},
): Promise<AgeRunResult> {
  const normalized = normalizeRecipientSet(recipients, { profileId: options.profileId ?? AGE_PROFILE_ID }).map((r) => r.recipient);
  return runIntoStaging("encrypt", outputStagingPath, options, async () => {
    const input = await openInput(inputPath);
    try {
      const exe = await openVerifiedExecutable("age", options.root);
      return { argv: ageArgv("encrypt", normalized), stdin: input.handle, identity: null, exe };
    } catch (error) {
      await input.handle.close().catch(() => undefined);
      throw error;
    }
  });
}

/**
 * Decrypts `inputPath` with the identity file into `outputStagingPath`. The header is bounded and profile-checked
 * BEFORE the identity is opened. On any failure the output — which age may already have filled with an authenticated
 * prefix — is removed. Success means age authenticated the whole stream and exited 0; it does NOT mean the plaintext
 * is a valid .zre (envelope-server.ts checks that).
 *
 * `profile` (default `age-x25519/v1`, the original X25519-only check) names what the header must be: a profile id
 * requires the header's DERIVED profile to be exactly that one (a mismatch is FORMAT_UNSUPPORTED
 * `age_profile_mismatch`), and "any" accepts either supported profile. The result carries the derived profile.
 */
export async function ageDecrypt(
  inputPath: string,
  outputStagingPath: string,
  identityFilePath: string,
  options: AgeRunOptions & { profile?: EnvelopeProfileId | "any" } = {},
): Promise<AgeRunResult & { headerBytes: number; stanzaCount: number; profileId: EnvelopeProfileId; stanzaType: AgeStanzaType }> {
  const wanted = options.profile ?? AGE_PROFILE_ID;
  let header: AgeHeaderProfile | null = null;
  const result = await runIntoStaging("decrypt", outputStagingPath, options, async () => {
    const input = await openInput(inputPath);
    const opened: FileHandle[] = [input.handle];
    try {
      const prefix = Buffer.alloc(Math.min(input.size, AGE_HEADER_MAX));
      const { bytesRead } = await input.handle.read(prefix, 0, prefix.length, 0);
      if (wanted === AGE_PROFILE_ID) {
        // The classical profile's original, unchanged check.
        header = { ...inspectAgeHeader(prefix.subarray(0, bytesRead), input.size), stanzaType: "X25519", profileId: AGE_PROFILE_ID };
      } else {
        const derived = inspectAgeHeaderProfile(prefix.subarray(0, bytesRead), input.size);
        if (wanted !== "any" && derived.profileId !== wanted) {
          throw new RiemannContractError("FORMAT_UNSUPPORTED", `The file's age header is not an ${wanted} header.`, { reason: "age_profile_mismatch", headerProfileId: derived.profileId });
        }
        header = derived;
      }
      const exe = await openVerifiedExecutable("age", options.root);
      opened.push(exe.handle);
      const identity = await openIdentity(identityFilePath);
      return { argv: ageArgv("decrypt"), stdin: input.handle, identity, exe };
    } catch (error) {
      for (const h of opened) await h.close().catch(() => undefined);
      throw error;
    }
  });
  const h = header as AgeHeaderProfile | null;
  return { ...result, headerBytes: h?.headerBytes ?? 0, stanzaCount: h?.stanzaCount ?? 0, profileId: h?.profileId ?? AGE_PROFILE_ID, stanzaType: h?.stanzaType ?? "X25519" };
}

/**
 * Runs the pinned age-keygen into an exclusive 0600 file. Used only by the identity owner. `postQuantum` makes a
 * hybrid ML-KEM-768 + X25519 identity (`age-keygen -pq`, AGE-SECRET-KEY-PQ-1…) instead of a native X25519 one.
 */
export async function ageKeygen(outputPath: string, options: AgeRunOptions & { postQuantum?: boolean } = {}): Promise<AgeRunResult> {
  return runIntoStaging("keygen", outputPath, options, async () => {
    const exe = await openVerifiedExecutable("age-keygen", options.root);
    return { argv: ageArgv(options.postQuantum ? "keygen-pq" : "keygen"), stdin: null, identity: null, exe };
  });
}

/**
 * The public recipient upstream age derives from an identity file (`age-keygen -y`, the identity handed over as stdin
 * after the same file checks as a decryption identity). Used for hybrid identities, whose recipient this process does
 * not derive itself (the hybrid KEM is upstream's). The output — a public recipient only — is written to a private
 * temporary directory, read and removed. Returns the trimmed first line, unvalidated: the caller validates it.
 */
export async function ageDerivePublicRecipient(identityFilePath: string, options: AgeRunOptions = {}): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "riemann-age-derive-"));
  try {
    await fs.chmod(tmp, 0o700);
    const out = path.join(tmp, "recipient.txt");
    await runIntoStaging("derive", out, { timeoutMs: 60_000, ...options }, async () => {
      const identity = await openIdentity(identityFilePath);
      try {
        const exe = await openVerifiedExecutable("age-keygen", options.root);
        return { argv: ageArgv("derive-public"), stdin: identity, identity: null, exe };
      } catch (error) {
        await identity.close().catch(() => undefined);
        throw error;
      }
    });
    const text = (await fs.readFile(out, "latin1")).slice(0, 4 * KiB);
    return (text.split("\n")[0] ?? "").trim();
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
