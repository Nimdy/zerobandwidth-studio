#!/usr/bin/env node
/**
 * zre — offline inspect / verify / restore for ZRE container v1.0 files (docs/riemann/06-api-and-data-contracts.md §6).
 *
 * Invocation (the container library is TypeScript, loaded by Node's type stripping; Node >= 22.15 for zlib Zstd):
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/riemann/offline/zre.mjs inspect <file> [--json]
 *   node --experimental-strip-types ... zre.mjs verify  <file> [--json] [--max-original-bytes <n>]
 *   node --experimental-strip-types ... zre.mjs restore <file> --output <new-path> [--json] [--max-original-bytes <n>]
 *
 * No network, no Next, no SQLite, no app imports beyond lib/riemann/{container,jcs,contracts,limits}. Nothing inside a
 * container is executed or extracted; a restored ZIP/tar payload is written as that exact file and nothing more.
 * `inspect` validates the header and manifest only and says so (`verified: false`). `verify` checks everything,
 * including strict EOF. `restore` refuses an existing target (and a symlinked parent or a path under the
 * repository's runtime `data/` root), writes `<dir>/.<name>.partial-<random>` with exclusive creation, fsyncs, and
 * publishes with a no-replace hard link only after every check passed; on any failure the partial file is removed
 * and no output exists. The manifest's filename_advisory is displayed escaped and never chooses a path.
 *
 * Exit classes: 0 completed; 2 usage/schema; 3 missing capability; 4 integrity/authentication/format; 5 resource,
 * provider or I/O; 6 cancelled; 7 unresolved (a partial file could not be removed — its path is reported).
 * `--json` prints one versioned object on stdout carrying the precise code; human text goes to stdout, errors to
 * stderr.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { decodeZre, inspectZre } from "../../../lib/riemann/container/index.ts";
import { RiemannContractError } from "../../../lib/riemann/contracts.ts";

export const RESULT_SCHEMA = "zre-offline-result/v1";
export const EXIT = Object.freeze({ OK: 0, USAGE: 2, CAPABILITY: 3, INTEGRITY: 4, RESOURCE: 5, CANCELLED: 6, UNRESOLVED: 7 });

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const READ_PIECE = 1024 * 1024;

const USAGE_TEXT = `usage:
  zre inspect <file> [--json]
  zre verify <file> [--json] [--max-original-bytes <n>]
  zre restore <file> --output <new-path> [--json] [--max-original-bytes <n>]`;

class CliError extends Error {
  constructor(exitClass, code, reason, message) {
    super(message);
    this.exitClass = exitClass;
    this.code = code;
    this.reason = reason;
  }
}

/** Exit class for a contract error code (06 §6). */
export function exitClassFor(code) {
  switch (code) {
    case "INTEGRITY_FAILED":
    case "FORMAT_UNSUPPORTED":
    case "AUTHENTICATION_FAILED":
      return EXIT.INTEGRITY;
    case "PROVIDER_UNAVAILABLE":
    case "HOST_UNQUALIFIED":
    case "KEY_UNAVAILABLE":
      return EXIT.CAPABILITY;
    case "CANCELLED":
      return EXIT.CANCELLED;
    case "SPEC_INVALID":
      return EXIT.USAGE;
    default:
      return EXIT.RESOURCE;
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { json: false, output: null, maxOriginalBytes: undefined, file: null };
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--output") {
      if (i + 1 >= rest.length) throw new CliError(EXIT.USAGE, "USAGE", "output_missing", "--output needs a path.");
      options.output = rest[++i];
    } else if (arg === "--max-original-bytes") {
      const value = rest[++i];
      if (value === undefined || !/^(0|[1-9][0-9]{0,15})$/.test(value)) {
        throw new CliError(EXIT.USAGE, "USAGE", "max_original_bytes", "--max-original-bytes needs a decimal byte count.");
      }
      options.maxOriginalBytes = BigInt(value);
    } else if (arg.startsWith("-")) throw new CliError(EXIT.USAGE, "USAGE", "unknown_option", `Unknown option ${JSON.stringify(arg)}.`);
    else positional.push(arg);
  }
  if (!["inspect", "verify", "restore"].includes(command)) throw new CliError(EXIT.USAGE, "USAGE", "command", "Unknown command.");
  if (positional.length !== 1) throw new CliError(EXIT.USAGE, "USAGE", "file", "Exactly one container file is required.");
  if (command === "restore" && !options.output) throw new CliError(EXIT.USAGE, "USAGE", "output_missing", "restore requires --output <new-path>.");
  if (command !== "restore" && options.output) throw new CliError(EXIT.USAGE, "USAGE", "output_unexpected", "--output applies to restore only.");
  options.file = positional[0];
  return { command, options };
}

/** Reads a regular file in fresh 1 MiB pieces (the decoder may hold a reference to the current piece). */
async function* readPieces(handle) {
  for (;;) {
    const buffer = Buffer.allocUnsafe(READ_PIECE);
    const { bytesRead } = await handle.read(buffer, 0, READ_PIECE, null);
    if (bytesRead === 0) return;
    yield buffer.subarray(0, bytesRead);
  }
}

async function openInput(file) {
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY);
  const stat = await handle.stat();
  if (!stat.isFile()) {
    await handle.close();
    throw new CliError(EXIT.USAGE, "USAGE", "input_not_file", "The container path is not a regular file.");
  }
  return { handle, size: stat.size };
}

function plain(value) {
  if (typeof value === "bigint") return value.toString(10);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = plain(v);
    return out;
  }
  return value;
}

function describe(result) {
  const r = plain(result);
  const lines = [
    `format            ZRE ${r.majorVersion}.${r.minorVersion}`,
    `codec             ${r.manifest.encoding.codec}`,
    `original bytes    ${r.originalBytes}`,
    `original sha256   ${r.originalSha256}`,
    `chunk target      ${r.chunkTarget}`,
    `chunk count       ${r.chunkCount}`,
    `manifest bytes    ${r.manifestBytes}`,
    `encoder           ${JSON.stringify(r.manifest.encoder.name)} ${JSON.stringify(r.manifest.encoder.version)} (informational)`,
  ];
  if (r.manifest.filename_advisory !== undefined) {
    lines.push(`advisory name     ${JSON.stringify(r.manifest.filename_advisory)} (display only; never a path)`);
  }
  if (r.storedPayloadBytes !== undefined) {
    lines.push(`stored payload    ${r.storedPayloadBytes} (${r.zstdChunks} zstd, ${r.rawChunks} raw chunks)`);
    lines.push(`container bytes   ${r.totalBytes}`);
    lines.push(`chain sha256      ${r.chainSha256}`);
  }
  return lines.join("\n");
}

async function removeQuietly(file) {
  try {
    await fs.promises.unlink(file);
    return true;
  } catch (error) {
    return error && error.code === "ENOENT";
  }
}

async function exists(file) {
  try {
    await fs.promises.lstat(file);
    return true;
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}

function isWithin(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function writeAll(handle, bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset, null);
    offset += bytesWritten;
  }
}

async function restore(file, output, limits, signal) {
  const target = path.resolve(output);
  if (await exists(target)) throw new CliError(EXIT.USAGE, "USAGE", "output_exists", "The output path already exists; restore never replaces a file.");
  const parent = path.dirname(target);
  let parentStat;
  try {
    parentStat = await fs.promises.lstat(parent);
  } catch {
    throw new CliError(EXIT.USAGE, "USAGE", "output_parent", "The output directory does not exist.");
  }
  if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
    throw new CliError(EXIT.USAGE, "USAGE", "output_parent", "The output directory must be a real directory, not a symlink.");
  }
  const realParent = await fs.promises.realpath(parent);
  const runtimeRoot = path.join(REPO_ROOT, "data");
  let realRuntime = runtimeRoot;
  try { realRuntime = await fs.promises.realpath(runtimeRoot); } catch { /* no runtime root on this machine */ }
  if (isWithin(realParent, realRuntime)) {
    throw new CliError(EXIT.USAGE, "USAGE", "runtime_root", "Restore will not write inside the Studio runtime data root.");
  }

  const input = await openInput(file);
  const partial = path.join(realParent, `.${path.basename(target)}.partial-${randomBytes(8).toString("hex")}`);
  let out = null;
  let published = false;
  try {
    out = await fs.promises.open(partial, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    const handle = out;
    const result = await decodeZre(readPieces(input.handle), { limits, signal, sink: (bytes) => writeAll(handle, bytes) });
    await out.sync();
    await out.close();
    out = null;
    const finalTarget = path.join(realParent, path.basename(target));
    try {
      await fs.promises.link(partial, finalTarget);
      published = true;
      await removeQuietly(partial);
    } catch (error) {
      if (error && error.code === "EEXIST") throw new CliError(EXIT.USAGE, "USAGE", "output_exists", "The output path appeared during restore; nothing was replaced.");
      if (!error || !["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(error.code)) throw error;
      // Filesystems without hard links: re-check, then rename (a narrow race this fallback cannot close).
      if (await exists(finalTarget)) throw new CliError(EXIT.USAGE, "USAGE", "output_exists", "The output path appeared during restore; nothing was replaced.");
      await fs.promises.rename(partial, finalTarget);
      published = true;
    }
    try {
      const dir = await fs.promises.open(realParent, fs.constants.O_RDONLY);
      try { await dir.sync(); } finally { await dir.close(); }
    } catch { /* directory fsync is unsupported on some platforms */ }
    return { ...result, output: finalTarget };
  } catch (error) {
    if (out) { try { await out.close(); } catch { /* already failing */ } }
    if (!published && !(await removeQuietly(partial))) {
      throw new CliError(EXIT.UNRESOLVED, "PROCESS_UNRESOLVED", "partial_not_removed", `Restore failed and its partial file could not be removed: ${partial}`);
    }
    throw error;
  } finally {
    await input.handle.close();
  }
}

/**
 * Runs one CLI invocation. Returns the exit class; never calls process.exit. `io.stdout`/`io.stderr` receive text.
 */
export async function run(argv, io = {}) {
  const stdout = io.stdout ?? ((s) => process.stdout.write(s));
  const stderr = io.stderr ?? ((s) => process.stderr.write(s));
  let json = argv.includes("--json");
  let command = argv[0] ?? null;
  try {
    const parsed = parseArgs(argv);
    command = parsed.command;
    json = parsed.options.json;
    const limits = parsed.options.maxOriginalBytes === undefined ? {} : { maxOriginalBytes: parsed.options.maxOriginalBytes };
    let result;
    if (command === "inspect") {
      const input = await openInput(parsed.options.file);
      try {
        result = { ...(await inspectZre(readPieces(input.handle), { limits })), containerFileBytes: BigInt(input.size), verified: false };
      } finally {
        await input.handle.close();
      }
    } else if (command === "verify") {
      const input = await openInput(parsed.options.file);
      try {
        result = { ...(await decodeZre(readPieces(input.handle), { limits, signal: io.signal })), verified: true };
      } finally {
        await input.handle.close();
      }
    } else {
      result = { ...(await restore(parsed.options.file, parsed.options.output, limits, io.signal)), verified: true };
    }
    if (json) stdout(JSON.stringify({ schema: RESULT_SCHEMA, command, ok: true, exitClass: EXIT.OK, result: plain(result) }) + "\n");
    else {
      stdout(describe(result) + "\n");
      if (command === "inspect") stdout("verified          no (header and manifest only; run verify)\n");
      else stdout(`verified          yes${command === "restore" ? `\nrestored to       ${JSON.stringify(result.output)}` : ""}\n`);
    }
    return EXIT.OK;
  } catch (error) {
    let exitClass;
    let code;
    let reason;
    let message;
    if (error instanceof CliError) {
      ({ exitClass, code, reason, message } = error);
    } else if (error instanceof RiemannContractError) {
      exitClass = exitClassFor(error.code);
      code = error.code;
      reason = typeof error.details.reason === "string" ? error.details.reason : null;
      message = error.message;
    } else {
      exitClass = EXIT.RESOURCE;
      const sys = error && typeof error.code === "string" ? error.code : null;
      code = sys === "ENOSPC" ? "DISK_FULL" : "IO_FAILED";
      reason = sys;
      message = sys === "ENOENT" ? "A file was not found." : "An I/O operation failed.";
    }
    if (json) stdout(JSON.stringify({ schema: RESULT_SCHEMA, command, ok: false, exitClass, error: { code, reason, message } }) + "\n");
    else {
      stderr(`zre ${command ?? ""}: ${code}${reason ? ` (${reason})` : ""}: ${message}\n`);
      if (exitClass === EXIT.USAGE && code === "USAGE") stderr(USAGE_TEXT + "\n");
    }
    return exitClass;
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  run(process.argv.slice(2), { signal: controller.signal }).then((code) => { process.exitCode = code; });
}
