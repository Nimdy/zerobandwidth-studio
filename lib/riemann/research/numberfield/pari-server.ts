/**
 * THE PINNED PARI/GP RESEARCH PROVIDER (Riemann Lab H-CRYPTO-2; owner authorization 2026-12-02): number-field
 * invariants — class groups, units, regulators, discriminants, prime decomposition, Dedekind zeta values — computed by
 * the upstream PARI/GP 2.19.1 that scripts/riemann/providers/acquire-pari.sh verified (OpenPGP signature, SHA-256) and
 * built on this host.
 *
 * PARI/GP is GPL-2.0-or-later. Studio runs `gp` as an EXTERNAL PROGRAM — a separate process reading a script file —
 * and never links, loads or bundles libpari, so PARI's licence does not extend to Studio's code
 * (scripts/riemann/dependency-lock.json records the provenance and licence).
 *
 *  - RESOLUTION. Only the configured provider root (`RIEMANN_PROVIDER_ROOT`, default
 *    `$HOME/.local/share/zerobandwidth/riemann-providers`) at the pinned relative path; never PATH, never a fallback.
 *    The install's provider.json must name the pinned source archive and signing key; the executable must be the
 *    bytes provider.json recorded. Missing → PROVIDER_UNAVAILABLE; different → PROVIDER_DRIFT; both name the repair.
 *  - VERIFY ON THE BYTES THAT RUN. gp is opened O_NOFOLLOW, its size and SHA-256 checked through that descriptor
 *    (re-hashed whenever its stat signature changes), and the child execs THAT descriptor (/proc/self/fd/3).
 *  - A BOUNDED SCRIPT, CHECKED BEFORE gp RUNS. At most PARI_SCRIPT_MAX_BYTES of UTF-8 without NUL. Outside string
 *    literals and comments it may not contain a backslash (gp's \r, \w, \l… meta-commands read and write files), a
 *    `?` (help runs an external program), or any identifier in PARI_DENIED_IDENTIFIERS (process, file, environment,
 *    string-evaluation, defaults and plotting functions). Refused → SPEC_INVALID, and nothing runs.
 *  - A FIXED COMMAND LINE. `prlimit --fsize=0 --core=0 -- gp -q -f --default secure=1 --default breakloop=0
 *    --default debugmem=0 --default parisize=… --default parisizemax=… <script file>`: no .gprc, secure mode (system
 *    and extern refused), no break loop, the PARI stack bounded by parisizemax, and RLIMIT_FSIZE = 0 so the process
 *    cannot grow a regular file. stdin is /dev/null (gp's secure-mode confirmation prompts read stdin and must never
 *    see the script); the environment is empty; the working directory is a private, empty temporary directory.
 *  - NO NETWORK. GP has no network primitive; external programs are refused twice (the identifier check, then secure
 *    mode). This is not an OS sandbox: the Spark refuses unprivileged network namespaces (AppArmor), so the child is
 *    not placed in one, and it runs as the calling user.
 *  - BOUNDED TIME AND OUTPUT. A timeout and an AbortSignal kill the whole process group (SIGKILL); stdout is capped
 *    (PAYLOAD_LIMIT), stderr read to 8 KiB. A gp error ("***" on stderr) is SPEC_INVALID with gp's first error line;
 *    a PARI stack overflow is RESOURCE_UNAVAILABLE.
 *
 * Server-side only (node:child_process, node:fs). Linux/arm64 (the DGX Spark) is the only qualified host.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { RiemannContractError } from "../../contracts.ts";

/** Restates scripts/riemann/dependency-lock.json provider "pari/2.19.1" (held equal by tests/spark/riemann-pari-provider.test.mjs). */
export const PARI_PROVIDER_PIN = {
  providerId: "pari/2.19.1",
  version: "2.19.1",
  platform: "linux-aarch64",
  manifest: "pari/2.19.1/provider.json",
  gp: "pari/2.19.1/dist/bin/gp-2.19",
  archive: {
    name: "pari-2.19.1.tar.gz",
    sha256: "419553b11ff8c3ecb8e9031b7d91d7cee003a5d721e685fcb499565c96fe2943",
    size: 5513213,
  },
  signerFingerprint: "42028EA404A2E9D80AC453148F0E7C2B4522E387",
  licence: "GPL-2.0-or-later",
} as const;

export const PARI_REPAIR_INSTRUCTION =
  "Run scripts/riemann/providers/acquire-pari.sh --from <pari-2.19.1.tar.gz> on this host to install, or --verify to re-check, the pinned PARI/GP 2.19.1 provider.";

const KiB = 1024;
const MiB = 1024 * KiB;
const GiB = 1024 * MiB;
export const PARI_SCRIPT_MAX_BYTES = 64 * KiB;
export const PARI_DEFAULT_TIMEOUT_MS = 60_000;
export const PARI_MAX_TIMEOUT_MS = 600_000;
export const PARI_DEFAULT_STACK_MAX_BYTES = 1 * GiB;
export const PARI_MAX_STACK_MAX_BYTES = 16 * GiB;
export const PARI_DEFAULT_OUTPUT_MAX_BYTES = 1 * MiB;
export const PARI_MAX_OUTPUT_MAX_BYTES = 16 * MiB;
const PARI_INITIAL_STACK_BYTES = 64 * MiB;
const STDERR_CAPTURE_MAX = 8 * KiB;
const PRLIMIT = "/usr/bin/prlimit";
const CHILD_EXE_FD = 3;

/**
 * Identifiers a script may not name (outside strings and comments): exact names (including the ps* functions that
 * write PostScript files), plus every name starting with "file", "write" or "plot" (PARI_DENIED_PREFIXES). `default`
 * is refused as a whole; a script sets precision with localprec()/localbitprec().
 */
export const PARI_DENIED_IDENTIFIERS: ReadonlySet<string> = new Set([
  "system", "extern", "externstr", "install", "alias", "eval", "read", "readvec", "readstr", "input", "getenv",
  "Strexpand", "default", "allocatemem", "breakpoint", "dbg_down", "dbg_up", "dbg_err", "dbg_x", "quit", "exit",
  "trap", "export", "exportall", "unexport", "unexportall", "psdraw", "psploth", "psplothraw",
]);
export const PARI_DENIED_PREFIXES: readonly string[] = ["file", "write", "plot"];

export interface PariRunOptions {
  timeoutMs?: number;
  /** PARI's parisizemax: the most stack PARI may grow to. */
  stackMaxBytes?: number;
  outputMaxBytes?: number;
  signal?: AbortSignal;
  /** Provider root override (tests); defaults to RIEMANN_PROVIDER_ROOT or the per-user default. */
  root?: string;
}

export interface PariRunResult {
  stdout: string;
  elapsedMs: number;
  provider: { providerId: string; gpSha256: string; version: string };
}

function errno(error: unknown): string {
  return String((error as NodeJS.ErrnoException | null)?.code ?? "");
}

/** The configured provider root. Absolute only; a relative configuration is refused rather than resolved. */
export function pariProviderRoot(root?: string): string {
  const configured = (root ?? process.env.RIEMANN_PROVIDER_ROOT ?? "").trim();
  const resolved = configured || path.join(os.homedir(), ".local", "share", "zerobandwidth", "riemann-providers");
  if (!path.isAbsolute(resolved)) {
    throw new RiemannContractError("PROVIDER_UNAVAILABLE", "The Riemann provider root must be an absolute path.", { reason: "provider_root_relative" });
  }
  return path.normalize(resolved);
}

function unavailable(reason: string): RiemannContractError {
  return new RiemannContractError("PROVIDER_UNAVAILABLE", `PARI/GP ${PARI_PROVIDER_PIN.version} is not installed on this host. ${PARI_REPAIR_INSTRUCTION}`, { reason });
}

function drift(reason: string): RiemannContractError {
  return new RiemannContractError("PROVIDER_DRIFT", `The PARI/GP provider differs from its pin (${reason}). ${PARI_REPAIR_INSTRUCTION}`, { reason });
}

interface Manifest {
  provider?: unknown;
  archive?: { sha256?: unknown; size?: unknown };
  signature?: { signerFingerprint?: unknown };
  executables?: { gp?: { relativePath?: unknown; sha256?: unknown; size?: unknown; versionOutput?: unknown } };
}

interface VerifiedGp {
  handle: FileHandle;
  sha256: string;
  version: string;
}

/** Absolute path → stat signature of the last open whose bytes hashed to provider.json. */
const verifiedSignatures = new Map<string, string>();

function signatureOf(stat: BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

async function readManifest(root: string): Promise<Manifest> {
  const file = path.join(root, PARI_PROVIDER_PIN.manifest);
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (errno(error) === "ENOENT") throw unavailable("manifest_missing");
    if (errno(error) === "ELOOP") throw drift("manifest_symlink");
    throw unavailable("manifest_unreadable");
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 1 * MiB) throw drift("manifest_not_regular");
    return JSON.parse(await handle.readFile("utf8")) as Manifest;
  } catch (error) {
    if (error instanceof RiemannContractError) throw error;
    throw drift("manifest_unparsable");
  } finally {
    await handle.close();
  }
}

/** Verifies the install and returns an open, verified descriptor of gp. The caller closes it. */
async function openVerifiedGp(root: string): Promise<VerifiedGp> {
  if (process.platform !== "linux" || process.arch !== "arm64") {
    throw new RiemannContractError("HOST_UNQUALIFIED", "The PARI/GP provider is qualified for linux-arm64 (DGX Spark) only.", {
      reason: "platform_unqualified", platform: process.platform, arch: process.arch,
    });
  }
  const manifest = await readManifest(root);
  const gpRecord = manifest.executables?.gp;
  if (manifest.provider !== PARI_PROVIDER_PIN.providerId) throw drift("manifest_provider");
  if (manifest.archive?.sha256 !== PARI_PROVIDER_PIN.archive.sha256 || manifest.archive?.size !== PARI_PROVIDER_PIN.archive.size) {
    throw drift("manifest_archive");
  }
  if (manifest.signature?.signerFingerprint !== PARI_PROVIDER_PIN.signerFingerprint) throw drift("manifest_signer");
  if (gpRecord?.relativePath !== PARI_PROVIDER_PIN.gp || typeof gpRecord.sha256 !== "string" || typeof gpRecord.size !== "number") {
    throw drift("manifest_gp");
  }
  const file = path.join(root, PARI_PROVIDER_PIN.gp);
  let handle: FileHandle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (errno(error) === "ENOENT") throw unavailable("gp_missing");
    if (errno(error) === "ELOOP") throw drift("gp_symlink");
    throw unavailable("gp_unreadable");
  }
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw drift("gp_not_regular");
    if (Number(stat.size) !== gpRecord.size) throw drift("gp_size");
    const signature = signatureOf(stat);
    if (verifiedSignatures.get(file) !== signature) {
      const hash = createHash("sha256");
      const buffer = Buffer.allocUnsafe(1 * MiB);
      for (let position = 0; position < gpRecord.size;) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, gpRecord.size - position), position);
        if (bytesRead === 0) break;
        hash.update(buffer.subarray(0, bytesRead));
        position += bytesRead;
      }
      if (hash.digest("hex") !== gpRecord.sha256) {
        verifiedSignatures.delete(file);
        throw drift("gp_sha256");
      }
      verifiedSignatures.set(file, signature);
    }
    return { handle, sha256: gpRecord.sha256, version: String(gpRecord.versionOutput ?? PARI_PROVIDER_PIN.version) };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Verifies the installed provider without running it. Throws PROVIDER_UNAVAILABLE / PROVIDER_DRIFT / HOST_UNQUALIFIED. */
export async function verifyPariProvider(root?: string): Promise<{ providerId: string; gpPath: string; gpSha256: string; version: string }> {
  const resolvedRoot = pariProviderRoot(root);
  const gp = await openVerifiedGp(resolvedRoot);
  await gp.handle.close();
  return { providerId: PARI_PROVIDER_PIN.providerId, gpPath: path.join(resolvedRoot, PARI_PROVIDER_PIN.gp), gpSha256: gp.sha256, version: gp.version };
}

function refused(reason: string, message: string): RiemannContractError {
  return new RiemannContractError("SPEC_INVALID", message, { reason });
}

/**
 * The script check (module header). Returns nothing; throws SPEC_INVALID naming the first refused construct.
 * Strings ("…" with \-escapes) and comments (\\ to end of line, /* … *\/) are skipped; identifiers inside them are
 * inert text.
 */
export function checkPariScript(script: string): void {
  if (typeof script !== "string") throw refused("script_type", "The GP script must be a string.");
  if (Buffer.byteLength(script, "utf8") > PARI_SCRIPT_MAX_BYTES) {
    throw refused("script_too_large", `The GP script exceeds ${PARI_SCRIPT_MAX_BYTES} bytes.`);
  }
  if (script.includes("\0")) throw refused("script_nul", "The GP script contains a NUL character.");
  let i = 0;
  const n = script.length;
  while (i < n) {
    const c = script[i];
    if (c === '"') {
      i += 1;
      while (i < n && script[i] !== '"') i += script[i] === "\\" ? 2 : 1;
      if (i >= n) throw refused("script_unterminated_string", "The GP script has an unterminated string.");
      i += 1;
    } else if (c === "\\" && script[i + 1] === "\\") {
      while (i < n && script[i] !== "\n") i += 1;
    } else if (c === "/" && script[i + 1] === "*") {
      const end = script.indexOf("*/", i + 2);
      if (end < 0) throw refused("script_unterminated_comment", "The GP script has an unterminated comment.");
      i = end + 2;
    } else if (c === "\\") {
      throw refused("script_meta_command", "GP meta-commands (a backslash outside a string or comment) are not accepted.");
    } else if (c === "?") {
      throw refused("script_help", "GP help (?) is not accepted: it runs an external program.");
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(script[j])) j += 1;
      const name = script.slice(i, j);
      if (PARI_DENIED_IDENTIFIERS.has(name) || PARI_DENIED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
        throw refused("script_denied_identifier", `The GP script names ${name}, which this provider does not run (file, process, environment or evaluation access).`);
      }
      i = j;
    } else {
      i += 1;
    }
  }
}

function boundedInteger(value: number | undefined, fallback: number, max: number, name: string): number {
  const v = value ?? fallback;
  if (!Number.isSafeInteger(v) || v < 1 || v > max) throw refused(`${name}_out_of_range`, `${name} must be an integer from 1 to ${max}.`);
  return v;
}

/** The exact argv after prlimit (exported for the test). */
export function pariArgv(scriptPath: string, stackMaxBytes: number): string[] {
  return [
    "--fsize=0", "--core=0", "--",
    `/proc/self/fd/${CHILD_EXE_FD}`,
    "-q", "-f",
    "--default", "secure=1",
    "--default", "breakloop=0",
    "--default", "debugmem=0",
    "--default", `parisize=${Math.min(PARI_INITIAL_STACK_BYTES, stackMaxBytes)}`,
    "--default", `parisizemax=${stackMaxBytes}`,
    scriptPath,
  ];
}

/**
 * Runs a bounded GP script with the pinned gp and returns its standard output. Throws RiemannContractError:
 * SPEC_INVALID (refused script, or a gp error), RESOURCE_UNAVAILABLE (PARI stack exhausted), TIMEOUT, CANCELLED,
 * PAYLOAD_LIMIT (output cap), PROVIDER_UNAVAILABLE, PROVIDER_DRIFT, HOST_UNQUALIFIED.
 */
export async function runPariScript(script: string, options: PariRunOptions = {}): Promise<PariRunResult> {
  checkPariScript(script);
  const timeoutMs = boundedInteger(options.timeoutMs, PARI_DEFAULT_TIMEOUT_MS, PARI_MAX_TIMEOUT_MS, "timeoutMs");
  const stackMaxBytes = boundedInteger(options.stackMaxBytes, PARI_DEFAULT_STACK_MAX_BYTES, PARI_MAX_STACK_MAX_BYTES, "stackMaxBytes");
  const outputMaxBytes = boundedInteger(options.outputMaxBytes, PARI_DEFAULT_OUTPUT_MAX_BYTES, PARI_MAX_OUTPUT_MAX_BYTES, "outputMaxBytes");
  if (options.signal?.aborted) throw new RiemannContractError("CANCELLED", "The GP run was cancelled before it started.", { reason: "aborted" });
  try {
    await fs.access(PRLIMIT, constants.X_OK);
  } catch {
    throw new RiemannContractError("HOST_UNQUALIFIED", "util-linux prlimit is required at /usr/bin/prlimit to bound the gp child.", { reason: "prlimit_missing" });
  }
  const root = pariProviderRoot(options.root);
  const gp = await openVerifiedGp(root);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "zb-pari-"));
  try {
    await fs.chmod(work, 0o700);
    const scriptPath = path.join(work, "script.gp");
    await fs.writeFile(scriptPath, script, { encoding: "utf8", mode: 0o600, flag: "wx" });
    const started = process.hrtime.bigint();
    const outcome = await new Promise<{ stdout: Buffer; stderr: string; code: number | null; why: "exit" | "timeout" | "abort" | "output" }>((resolve, reject) => {
      const child: ChildProcess = spawn(PRLIMIT, pariArgv(scriptPath, stackMaxBytes), {
        cwd: work,
        env: {} as NodeJS.ProcessEnv,
        detached: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe", gp.handle.fd],
      });
      const out: Buffer[] = [];
      let outBytes = 0;
      let err = "";
      let why: "exit" | "timeout" | "abort" | "output" = "exit";
      const kill = (reason: typeof why) => {
        if (why === "exit") why = reason;
        try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
      };
      const timer = setTimeout(() => kill("timeout"), timeoutMs);
      const onAbort = () => kill("abort");
      options.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout!.on("data", (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes > outputMaxBytes) return kill("output");
        out.push(chunk);
      });
      child.stderr!.on("data", (chunk: Buffer) => {
        if (err.length < STDERR_CAPTURE_MAX) err += chunk.toString("utf8").slice(0, STDERR_CAPTURE_MAX - err.length);
      });
      child.on("error", (error: Error) => { clearTimeout(timer); options.signal?.removeEventListener("abort", onAbort); reject(error); });
      child.on("close", (code: number | null) => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve({ stdout: Buffer.concat(out), stderr: err, code, why });
      });
    });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    if (outcome.why === "timeout") throw new RiemannContractError("TIMEOUT", `gp did not finish within ${timeoutMs} ms.`, { reason: "timeout", timeoutMs });
    if (outcome.why === "abort") throw new RiemannContractError("CANCELLED", "The GP run was cancelled.", { reason: "aborted" });
    if (outcome.why === "output") throw new RiemannContractError("PAYLOAD_LIMIT", `gp wrote more than ${outputMaxBytes} bytes.`, { reason: "output_limit", outputMaxBytes });
    const errorLine = outcome.stderr.split("\n").map((line) => line.trim()).find((line) => line.startsWith("***") && !line.startsWith("***   at top-level") && !line.includes("Warning:") && line.replace(/[*\s^-]/g, "") !== "");
    if (/the PARI stack overflows|not enough memory/i.test(outcome.stderr)) {
      throw new RiemannContractError("RESOURCE_UNAVAILABLE", `The PARI stack exceeded parisizemax (${stackMaxBytes} bytes).`, { reason: "pari_stack", stackMaxBytes });
    }
    if (errorLine) {
      const text = errorLine.split(scriptPath).join("<script>").split(work).join("<work>").slice(0, 300);
      throw new RiemannContractError("SPEC_INVALID", `gp reported an error: ${text}`, { reason: "gp_error", gp: text });
    }
    if (outcome.code !== 0) throw new RiemannContractError("SPEC_INVALID", `gp exited with status ${outcome.code}.`, { reason: "gp_exit", exitCode: outcome.code });
    return {
      stdout: outcome.stdout.toString("utf8"),
      elapsedMs,
      provider: { providerId: PARI_PROVIDER_PIN.providerId, gpSha256: gp.sha256, version: gp.version },
    };
  } finally {
    await gp.handle.close();
    await fs.rm(work, { recursive: true, force: true });
  }
}
