#!/usr/bin/env node
/**
 * THE LEAN EXPORT-CHECK PROVIDER (P00-T04; docs/riemann/00-mathematical-foundation.md §10): the fixed child program that
 * runs the pinned Lean v4.35.0 kernel checkers on one export file and records what each one said.
 *
 * Contract (mirrors zeta-provider.mjs):
 *  - argv is fixed: `--attempt-dir <absolute dir>`. Nothing else travels on argv.
 *  - The job is read from `<attempt-dir>/lean.json` (schema riemann-lean-job/v1, exact keys, validated here). It names
 *    the toolchain directory and every pinned file to re-hash, the target (the fixture, or a published export with its
 *    pinned compressed and decompressed SHA-256 and size), the checkers to run and the budget.
 *  - Writes only inside the attempt directory: export.ndjson (the decompressed export or the fixture export; REMOVED
 *    before exit), fixture sources, per-check logs, checks.ndjson (one canonical record per check), report.json, and
 *    result.json LAST.
 *  - Verifies BEFORE it runs anything: every pinned toolchain file (regular, not a symlink, size and SHA-256); the
 *    published export's compressed bytes as they are read, and its decompressed bytes as they are written. A mismatch
 *    is PROVIDER_DRIFT / SOURCE_CHANGED, nothing is checked, and the report says so.
 *  - Each checker runs as a child of THIS process, hence inside the Riemann owned-process scope (MemoryMax, CPUQuota,
 *    TasksMax, RuntimeMaxSec), under /usr/bin/time for wall time and peak RSS, with an environment of PATH = the
 *    toolchain's bin (the Lean tools locate their prefix through `lean`) and LANG only, a stack limit raised as far as
 *    the hard limit allows, and a per-check deadline from the remaining budget (its process group is killed at it).
 *  - A REFUSAL BY A CHECKER IS A RESULT, not a provider failure (exit 0, outcome "completed_with_rejection"). Running
 *    out of memory or time is "resource_exhausted" for that check and the run is "truncated" (exit 5).
 *
 * Scope of a result (never widened here): "locally checked published export" — the named checker binary accepted or
 * refused the named file. It does not rebuild the source, it does not show the publisher's export came from the pinned
 * source revision, and an accepted challenge export (proofs `sorry`) proves nothing but well-typed statements.
 *
 * Exit classes: 0 completed (including a recorded rejection); 2 descriptor/usage invalid; 5 drift, budget or resource
 * failure. SIGTERM/SIGINT: the running checker's group is killed and no result.json is written.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream, promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { canonicalizeJcs } from "../../../lib/riemann/jcs.ts";
import { LEAN_CHECKERS, LEAN_FIXTURE, LEAN_TOOLCHAIN_PIN, PERMITTED_AXIOMS } from "../../../lib/riemann/research/proof/lean-route.ts";

export const JOB_SCHEMA = "riemann-lean-job/v1";
export const RESULT_SCHEMA = "riemann-lean-result/v1";
export const REPORT_SCHEMA = "riemann-lean-report/v1";
export const CHECK_SCHEMA = "riemann-lean-check/v1";
const OUTPUTS = ["child.json", "checks.ndjson", "report.json", "result.json"];
const JOB_KEYS = "budget,checkers,governed,implementationCommit,runLabel,schema,target,toolchain";
const LAUNCH_SCHEMA = "riemann-provider-launch/v1";
const GOVERNED_SCHEMA = "riemann-governed-job/v1";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const MAX_WALL_SECONDS = 4 * 3600;
const MAX_RSS_BYTES = 24 * 1024 ** 3;
const TAIL_BYTES = 2048;
const LOG_CAP_BYTES = 4 * 1024 * 1024;
const CHECKER_IDS = new Set(LEAN_CHECKERS.map((c) => c.id));

class JobError extends Error {
  constructor(exitCode, code, reason, message) { super(message); this.exitCode = exitCode; this.code = code; this.reason = reason; }
}
const usage = (reason, message) => new JobError(2, "SPEC_INVALID", reason, message);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const keysOf = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.keys(o).sort().join(",") : "");

async function readLaunch(dir) {
  let raw;
  try { raw = await fs.readFile(path.join(dir, "launch.json"), "utf8"); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  const launch = JSON.parse(raw);
  if (keysOf(launch) !== "attemptId,launchToken,schema" || launch.schema !== LAUNCH_SCHEMA || !UUID_V4.test(launch.attemptId) || !UUID_V4.test(launch.launchToken)) {
    throw new Error("launch record shape");
  }
  return launch;
}

/** Validate lean.json. Exported for tests. */
export function parseJob(raw) {
  let job;
  try { job = JSON.parse(raw); } catch { throw usage("descriptor_json", "lean.json is not JSON."); }
  if (keysOf(job) !== JOB_KEYS || job.schema !== JOB_SCHEMA) throw usage("descriptor_shape", "lean.json has missing or unknown fields.");
  const g = job.governed;
  if (keysOf(g) !== "configSha256,purpose,schema" || g.schema !== GOVERNED_SCHEMA || g.purpose !== "computation" || !SHA.test(g.configSha256)) {
    throw usage("descriptor_governed", "governed is {schema, purpose: computation, configSha256}.");
  }
  if (typeof job.runLabel !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(job.runLabel)) throw usage("descriptor_label", "runLabel must be 1–64 lowercase letters, digits or dashes.");
  if (job.implementationCommit !== null && (typeof job.implementationCommit !== "string" || !/^[0-9a-f]{7,64}$/.test(job.implementationCommit))) throw usage("descriptor_commit", "implementationCommit must be null or lowercase hex.");
  const t = job.toolchain;
  if (keysOf(t) !== "distDir,files,providerId" || typeof t.distDir !== "string" || !path.isAbsolute(t.distDir) || t.providerId !== LEAN_TOOLCHAIN_PIN.providerId
    || !Array.isArray(t.files) || t.files.length < 1 || t.files.length > 64
    || !t.files.every((f) => keysOf(f) === "path,sha256,size" && typeof f.path === "string" && /^(bin|lib)\/[A-Za-z0-9._/-]+$/.test(f.path) && !f.path.includes("..") && SHA.test(f.sha256) && isInt(f.size, 1, 2 ** 40))) {
    throw usage("descriptor_toolchain", "toolchain is {providerId, distDir (absolute), files: [{path, sha256, size}]}.");
  }
  const target = job.target;
  if (keysOf(target) !== "axiomPolicy,declarations,export,kind,targetId" || !["fixture", "published"].includes(target.kind) || !["permitted", "all"].includes(target.axiomPolicy)
    || typeof target.targetId !== "string" || !/^[a-z0-9@./-]{1,80}$/.test(target.targetId)
    || !Array.isArray(target.declarations) || target.declarations.length > 32 || !target.declarations.every((d) => typeof d === "string" && /^[A-Za-z_][A-Za-z0-9_.']{0,127}$/.test(d))) {
    throw usage("descriptor_target", "target is {targetId, kind, axiomPolicy, declarations, export}.");
  }
  if (target.kind === "fixture" ? target.export !== null
    : keysOf(target.export) !== "bytes,compressedSha256,path,sha256" || !path.isAbsolute(target.export.path) || !SHA.test(target.export.compressedSha256) || !SHA.test(target.export.sha256) || !isInt(target.export.bytes, 1, 2 ** 40)) {
    throw usage("descriptor_export", "a published target names {path, compressedSha256, sha256, bytes}; the fixture names none.");
  }
  if (!Array.isArray(job.checkers) || job.checkers.length < 1 || job.checkers.length > CHECKER_IDS.size || new Set(job.checkers).size !== job.checkers.length || !job.checkers.every((c) => CHECKER_IDS.has(c))) {
    throw usage("descriptor_checkers", "checkers: distinct ids from the closed checker set.");
  }
  const b = job.budget;
  if (keysOf(b) !== "maxOutputBytes,maxRssBytes,maxWallSeconds") throw usage("descriptor_budget", "budget has missing or unknown fields.");
  if (typeof b.maxWallSeconds !== "number" || !(b.maxWallSeconds > 0) || b.maxWallSeconds > MAX_WALL_SECONDS) throw usage("descriptor_budget", `maxWallSeconds must be in (0, ${MAX_WALL_SECONDS}].`);
  if (!isInt(b.maxRssBytes, 64 * 1024 * 1024, MAX_RSS_BYTES)) throw usage("descriptor_budget", "maxRssBytes must be 64 MiB – 24 GiB.");
  if (!isInt(b.maxOutputBytes, 1024, 16 * 1024 ** 3)) throw usage("descriptor_budget", "maxOutputBytes must be 1 KiB – 16 GiB.");
  return job;
}

async function writeAtomic(dir, name, bytes) {
  const tmp = path.join(dir, `.${name}.${process.pid}.tmp`);
  const handle = await fs.open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  await fs.rename(tmp, path.join(dir, name));
}

async function hashFile(file) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), new Transform({ transform(chunk, _e, cb) { h.update(chunk); cb(); } }));
  return h.digest("hex");
}

/** Every pinned toolchain file: a regular file (not a symlink) with the pinned size and SHA-256. Exported for tests. */
export async function verifyToolchain(toolchain) {
  const rows = [];
  for (const f of toolchain.files) {
    const full = path.join(toolchain.distDir, f.path);
    let st;
    try { st = await fs.lstat(full); } catch { rows.push({ path: f.path, ok: false, problem: "missing" }); continue; }
    if (!st.isFile()) { rows.push({ path: f.path, ok: false, problem: "not_a_regular_file" }); continue; }
    if (st.size !== f.size) { rows.push({ path: f.path, ok: false, problem: "size" }); continue; }
    const got = await hashFile(full);
    rows.push({ path: f.path, ok: got === f.sha256, problem: got === f.sha256 ? null : "sha256", sha256: got });
  }
  return { ok: rows.every((r) => r.ok), files: rows };
}

/** Decompress a published export into `out`, hashing both streams. */
async function materializePublished(exp, out, deadlineMs) {
  const compressed = createHash("sha256");
  const plain = createHash("sha256");
  let bytes = 0;
  const watchdog = new Transform({
    transform(chunk, _e, cb) {
      if (performance.now() > deadlineMs) { cb(new JobError(5, "TIMEOUT", "wall_budget", "The budget ran out while decompressing the export.")); return; }
      plain.update(chunk); bytes += chunk.length; cb(null, chunk);
    },
  });
  await pipeline(
    createReadStream(exp.path),
    new Transform({ transform(chunk, _e, cb) { compressed.update(chunk); cb(null, chunk); } }),
    zlib.createZstdDecompress(),
    watchdog,
    createWriteStream(out, { flags: "wx", mode: 0o600 }),
  );
  return { compressedSha256: compressed.digest("hex"), sha256: plain.digest("hex"), bytes };
}

/**
 * One streaming pass over an export: declaration counts by kind, the axioms it declares (by name), and which of the
 * target declarations it holds and as what. Names are rebuilt from the export's own name table.
 */
async function inventory(file, declarations) {
  const names = new Map([[0, null]]);
  const nameOf = (id) => {
    const parts = [];
    let cur = id;
    for (let guard = 0; cur && guard < 10000; guard++) {
      const n = names.get(cur);
      if (!n) return null;
      parts.push(n.s);
      cur = n.pre;
    }
    return parts.reverse().join(".");
  };
  const counts = {};
  const axiomIds = [];
  const wanted = new Set(declarations);
  const found = {};
  let lines = 0;
  let meta = null;
  const rl = readline.createInterface({ input: createReadStream(file, { highWaterMark: 1 << 20 }), crlfDelay: Infinity });
  for await (const line of rl) {
    lines++;
    if (lines === 1) { try { meta = JSON.parse(line).meta ?? null; } catch { meta = null; } continue; }
    if (line.startsWith('{"in":')) {
      const o = JSON.parse(line);
      if (o.str) names.set(o.in, { pre: o.str.pre, s: o.str.str });
      else if (o.num) names.set(o.in, { pre: o.num.pre, s: String(o.num.i) });
      continue;
    }
    if (line.startsWith('{"ie":') || line.startsWith('{"il":') || line.startsWith('{"app"') || line.startsWith('{"forallE"') || line.startsWith('{"bvar"')
      || line.startsWith('{"const"') || line.startsWith('{"sort"') || line.startsWith('{"proj"') || line.startsWith('{"letE"') || line.startsWith('{"natVal"')
      || line.startsWith('{"strVal"') || line.startsWith('{"mdata"') || line.startsWith('{"lam"')) continue;
    const m = /^\{"([A-Za-z]+)":/.exec(line);
    if (!m) continue;
    const kind = m[1];
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const body = o[kind];
    if (!body || typeof body !== "object" || typeof body.name !== "number") {
      if (kind === "inductive" && body && Array.isArray(body.types)) {
        counts.inductiveBlocks = (counts.inductiveBlocks ?? 0) + 1;
        for (const ty of body.types) if (ty && typeof ty.name === "number") { const n = nameOf(ty.name); if (n && wanted.has(n)) found[n] = "inductive"; }
      }
      continue;
    }
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (kind === "axiom") axiomIds.push(body.name);
    const n = nameOf(body.name);
    if (n && wanted.has(n)) found[n] = kind;
  }
  const axioms = axiomIds.map(nameOf).map((n) => n ?? "<unresolved>").sort();
  return { meta, lines, declarationCounts: counts, axioms, targets: declarations.map((d) => ({ name: d, present: d in found, kind: found[d] ?? null })) };
}

function tailOf(buf) {
  return buf.length <= TAIL_BYTES ? buf.toString("utf8") : buf.subarray(buf.length - TAIL_BYTES).toString("utf8");
}

/** Run one checker on one file; a refusal is a verdict, never a throw. */
async function execChecker(dir, job, checker, subject, file, deadlineMs, index) {
  const dist = job.toolchain.distDir;
  const binary = path.join(dist, checker.binary);
  let argv;
  let ppFile = null;
  if (checker.id === "nanoda") {
    const config = path.join(dir, `nanoda-${index}.json`);
    ppFile = path.join(dir, `nanoda-${index}.pp.txt`);
    const permitAll = job.target.axiomPolicy === "all";
    // nanoda opens its pretty-printer destination without creating it (first Spark run: "Failed to open pretty
    // printer destination file … NotFound"), so the file must exist, empty, before it starts.
    await fs.writeFile(ppFile, "", { flag: "wx", mode: 0o600 });
    await fs.writeFile(config, JSON.stringify({
      export_file_path: file, use_stdin: false,
      // nanoda 0.4.19 refuses unsafe_permit_all_axioms beside ANY permitted_axioms key, even an empty list (first
      // governed challenge run, 2026-12-01), so the key is left out entirely for a challenge.
      ...(permitAll ? { unsafe_permit_all_axioms: true } : { permitted_axioms: [...PERMITTED_AXIOMS] }),
      unpermitted_axiom_hard_error: false,
      nat_extension: true, string_extension: true,
      pp_declars: [...job.target.declarations], pp_output_path: ppFile, pp_to_stdout: false,
      pp_options: { proofs: false, indent: 2, width: 120 },
      print_success_message: true,
    }), { flag: "wx", mode: 0o600 });
    argv = [config];
  } else {
    argv = [...checker.args, file];
  }
  const timeFile = path.join(dir, `time-${index}.txt`);
  const logPath = path.join(dir, `check-${index}.log`);
  const remainingMs = deadlineMs - performance.now();
  if (remainingMs < 1000) {
    return { schema: CHECK_SCHEMA, index, checker: checker.id, subject, verdict: "not_run", reason: "wall_budget", exitCode: null, signal: null, acceptedDeclarations: null, wallSeconds: null, maxRssKiB: null, argv: argv.map((a) => path.basename(a)), outputTail: "", outputSha256: null };
  }
  const started = performance.now();
  const log = await fs.open(logPath, "wx", 0o600);
  const hash = createHash("sha256");
  let tail = Buffer.alloc(0);
  let logged = 0;
  const script = 'ulimit -s unlimited 2>/dev/null || ulimit -s "$(ulimit -H -s)" 2>/dev/null; t=$1; shift; exec /usr/bin/time -f "ZBTIME %e %M" -o "$t" "$@"';
  const child = spawn("/bin/sh", ["-c", script, "lean-check", timeFile, binary, ...argv], {
    cwd: dir, detached: true, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: `${path.join(dist, "bin")}:/usr/bin:/bin`, LANG: "C.UTF-8" },
  });
  const onData = (chunk) => {
    hash.update(chunk);
    tail = Buffer.concat([tail, chunk]);
    if (tail.length > 4 * TAIL_BYTES) tail = tail.subarray(tail.length - TAIL_BYTES);
    if (logged < LOG_CAP_BYTES) { const part = chunk.subarray(0, LOG_CAP_BYTES - logged); logged += part.length; void log.write(part); }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }, Math.max(1000, remainingMs));
  current = child;
  const { code, signal } = await new Promise((resolve) => child.on("close", (c, s) => resolve({ code: c, signal: s })));
  current = null;
  clearTimeout(timer);
  await log.close();
  let wallSeconds = (performance.now() - started) / 1000;
  let maxRssKiB = null;
  let innerExit = code;
  try {
    const text = readFileSync(timeFile, "utf8");
    const m = /ZBTIME ([0-9.]+) ([0-9]+)/.exec(text);
    if (m) { wallSeconds = Number(m[1]); maxRssKiB = Number(m[2]); }
    const sig = /Command terminated by signal (\d+)/.exec(text);
    if (sig) innerExit = 128 + Number(sig[1]);
  } catch { /* time output absent: killed before it wrote */ }
  const tailText = tailOf(tail);
  const accept = new RegExp(checker.acceptPattern, "m").exec(tailText);
  const refusal = new RegExp(checker.rejectPattern, "m").exec(tailText);
  // An OOM kill inside the scope (SIGKILL, 137) or our deadline is resource exhaustion, never a verdict on the proof.
  const exhausted = timedOut || signal === "SIGKILL" || innerExit === 137;
  // Accepted: exit 0 AND its acceptance line. Rejected: non-zero exit AND its own refusal line. Anything else is a
  // checker error, recorded as inconclusive: it says nothing about the proof.
  const verdict = exhausted ? "resource_exhausted" : code === 0 && accept ? "accepted" : code !== 0 && refusal ? "rejected" : "inconclusive";
  let statements = null;
  if (ppFile) { try { statements = readFileSync(ppFile, "utf8").slice(0, 64 * 1024); } catch { statements = null; } }
  return {
    schema: CHECK_SCHEMA, index, checker: checker.id, subject, verdict,
    reason: exhausted ? (timedOut ? "wall_budget" : "memory_or_kill") : verdict === "inconclusive" ? "checker_error" : null,
    exitCode: code, signal: signal ?? null,
    acceptedDeclarations: accept && accept[1] ? Number(accept[1]) : null,
    wallSeconds: Math.round(wallSeconds * 100) / 100, maxRssKiB,
    argv: argv.map((a) => path.basename(a)),
    outputTail: tailText.slice(-1024), outputSha256: hash.digest("hex"),
    ...(statements !== null ? { statements } : {}),
  };
}

let current = null;
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => { if (current) { try { process.kill(-current.pid, "SIGKILL"); } catch { /* gone */ } } process.exit(143); });
}

function providerIdentity(implementationCommit) {
  const here = fileURLToPath(import.meta.url);
  const root = path.resolve(path.dirname(here), "../../..");
  const files = [path.relative(root, here), "lib/riemann/research/proof/lean-route.ts", "lib/riemann/jcs.ts"];
  const sources = {};
  for (const f of files) sources[f] = sha256(readFileSync(path.join(root, f)));
  return { provider: "riemann-lean-provider/1.0.0", node: process.version, zstd: process.versions.zstd ?? null, implementationCommit, sourcesSha256: sha256(Object.entries(sources).map(([k, v]) => `${k}\0${v}`).join("\n")), sources };
}

function hostFacts() {
  const cpus = os.cpus();
  return { cpuModel: (cpus[0]?.model ?? "unknown").trim().slice(0, 200) || "unknown", logicalCores: cpus.length, totalMemoryBytes: String(os.totalmem()), platform: process.platform, arch: process.arch, osRelease: os.release().slice(0, 200) };
}

/** Build the fixture export (our two theorems) and its corrupted copy inside the attempt directory. */
async function buildFixture(dir, job) {
  const dist = job.toolchain.distDir;
  const env = { PATH: `${path.join(dist, "bin")}:/usr/bin:/bin`, LANG: "C.UTF-8", LEAN_PATH: dir };
  await fs.writeFile(path.join(dir, `${LEAN_FIXTURE.module}.lean`), LEAN_FIXTURE.source, { flag: "wx", mode: 0o600 });
  const run = (args, out) => new Promise((resolve, reject) => {
    const child = spawn(path.join(dist, "bin", args[0]), args.slice(1), { cwd: dir, env, stdio: ["ignore", out ? "pipe" : "ignore", "pipe"] });
    const chunks = [];
    let err = "";
    child.stdout?.on("data", (c) => chunks.push(c));
    child.stderr.on("data", (c) => { err += c; });
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new JobError(5, "RESOURCE_UNAVAILABLE", "fixture_build", `${args[0]} exited ${code}: ${err.slice(0, 300)}`))));
  });
  await run(["lean", "-o", `${LEAN_FIXTURE.module}.olean`, `${LEAN_FIXTURE.module}.lean`], false);
  const exported = await run(["leanexport", LEAN_FIXTURE.module, "--", ...LEAN_FIXTURE.declarations], true);
  const good = path.join(dir, "export.ndjson");
  await fs.writeFile(good, exported, { flag: "wx", mode: 0o600 });
  const text = exported.toString("utf8");
  const hits = text.split(LEAN_FIXTURE.corruption.from).length - 1;
  if (hits !== 1) throw new JobError(5, "RESOURCE_UNAVAILABLE", "fixture_corruption", `The fixture export holds ${hits} copies of the corruption site, not exactly one.`);
  const bad = path.join(dir, "corrupted.ndjson");
  const badBytes = Buffer.from(text.replace(LEAN_FIXTURE.corruption.from, LEAN_FIXTURE.corruption.to), "utf8");
  await fs.writeFile(bad, badBytes, { flag: "wx", mode: 0o600 });
  return { good, bad, exportSha256: sha256(exported), exportBytes: exported.length, corruptedSha256: sha256(badBytes) };
}

async function main(dir) {
  for (const name of OUTPUTS) {
    if (await fs.lstat(path.join(dir, name)).then(() => true, () => false)) { process.stderr.write(`lean-provider: ${name} already exists; the attempt directory is not fresh\n`); return 2; }
  }
  let launch;
  try { launch = await readLaunch(dir); } catch { process.stderr.write("lean-provider: launch.json is malformed\n"); return 2; }
  if (launch) await writeAtomic(dir, "child.json", `${JSON.stringify({ pid: process.pid, launchToken: launch.launchToken })}\n`);
  const result = { schema: RESULT_SCHEMA, ok: false, exitCode: 5, code: null, reason: null, message: "", truncated: false, recordCount: 0, reportSha256: null, launchToken: launch?.launchToken ?? null };
  const cleanup = [];
  try {
    const job = parseJob(await fs.readFile(path.join(dir, "lean.json"), "utf8"));
    const startedAt = new Date().toISOString();
    const t0 = performance.now();
    const deadlineMs = t0 + job.budget.maxWallSeconds * 1000;
    const progress = async (processed) => writeAtomic(dir, "progress.json", `${JSON.stringify({ processed, unit: "checks" })}\n`).catch(() => undefined);
    const toolchain = await verifyToolchain(job.toolchain);
    let exportIdentity = null;
    let inv = null;
    const records = [];
    let stage = "toolchain";
    let drift = null;
    if (!toolchain.ok) drift = { code: "PROVIDER_DRIFT", reason: "toolchain_drift", message: "A pinned toolchain file is missing or differs from its pin; no checker was run." };
    let files = null;
    if (!drift) {
      stage = "export";
      if (job.target.kind === "fixture") {
        const fx = await buildFixture(dir, job);
        cleanup.push(fx.good, fx.bad);
        exportIdentity = { kind: "fixture", sha256: fx.exportSha256, bytes: fx.exportBytes, corruptedSha256: fx.corruptedSha256, corruption: LEAN_FIXTURE.corruption };
        files = [["export", fx.good], ["corrupted", fx.bad]];
      } else {
        const out = path.join(dir, "export.ndjson");
        cleanup.push(out);
        const got = await materializePublished(job.target.export, out, deadlineMs);
        exportIdentity = { kind: "published", path: path.basename(job.target.export.path), ...got, expected: { compressedSha256: job.target.export.compressedSha256, sha256: job.target.export.sha256, bytes: job.target.export.bytes } };
        if (got.compressedSha256 !== job.target.export.compressedSha256 || got.sha256 !== job.target.export.sha256 || got.bytes !== job.target.export.bytes) {
          drift = { code: "SOURCE_CHANGED", reason: "export_digest", message: "The export's bytes differ from their pins; no checker was run." };
        }
        files = [["export", out]];
      }
    }
    if (!drift) {
      stage = "inventory";
      inv = await inventory(files[0][1], job.target.declarations);
      stage = "check";
      let index = 0;
      for (const id of job.checkers) {
        const checker = LEAN_CHECKERS.find((c) => c.id === id);
        for (const [subject, file] of files) {
          records.push(await execChecker(dir, job, checker, subject, file, deadlineMs, index++));
          await progress(records.length);
        }
      }
    }
    const lines = records.map((r) => Buffer.from(canonicalizeJcs(r)).toString("utf8"));
    const ndjson = lines.map((l) => `${l}\n`).join("");
    const exhausted = records.some((r) => r.verdict === "resource_exhausted" || r.verdict === "not_run");
    const onExport = records.filter((r) => r.subject === "export");
    const onCorrupted = records.filter((r) => r.subject === "corrupted");
    const rejected = onExport.some((r) => r.verdict === "rejected");
    const fixtureFails = job.target.kind === "fixture" && onCorrupted.some((r) => r.verdict !== "rejected");
    const errored = records.some((r) => r.verdict === "inconclusive");
    const outcome = drift ? "refused_drift" : exhausted ? "truncated" : rejected || fixtureFails ? "completed_with_rejection" : errored ? "inconclusive" : "completed";
    const report = JSON.parse(JSON.stringify({
      schema: REPORT_SCHEMA,
      banner: "LOCALLY CHECKED EXPORT — named kernel binaries run on one export file. Not a source rebuild; not evidence that the export came from the pinned source revision; a challenge export's proofs are sorry.",
      runLabel: job.runLabel,
      descriptor: job,
      governed: job.governed,
      toolchain: { providerId: job.toolchain.providerId, verified: toolchain.ok, files: toolchain.files },
      export: exportIdentity,
      inventory: inv,
      axiomPolicy: job.target.axiomPolicy === "permitted" ? { enforcedBy: "nanoda", permitted: [...PERMITTED_AXIOMS], rule: "unpermitted axioms are skipped and any declaration that uses one is a hard error" } : { enforcedBy: null, permitted: "all", rule: "challenge export: its proofs are sorry, so every axiom is admitted" },
      checks: { count: records.length, ndjsonSha256: sha256(ndjson), verdicts: records.map((r) => ({ checker: r.checker, subject: r.subject, verdict: r.verdict })) },
      stage,
      drift,
      provider: providerIdentity(job.implementationCommit),
      host: hostFacts(),
      startedAt,
      finishedAt: new Date().toISOString(),
      wallMs: Math.round(performance.now() - t0),
      outcome,
    }));
    const reportBytes = canonicalizeJcs(report);
    await writeAtomic(dir, "checks.ndjson", ndjson);
    await writeAtomic(dir, "report.json", reportBytes);
    result.recordCount = records.length;
    result.reportSha256 = sha256(reportBytes);
    result.truncated = outcome === "truncated";
    if (drift) Object.assign(result, { exitCode: 5, code: drift.code, reason: drift.reason, message: drift.message });
    else if (outcome === "truncated") Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: "check_budget", message: "A checker ran out of memory or time; the report records each check." });
    else Object.assign(result, { ok: true, exitCode: 0, message: outcome === "completed" ? "Every check returned its expected verdict; see report.json." : outcome === "inconclusive" ? "A checker failed to give a verdict; see report.json." : "A checker refused, or a corrupted fixture was not refused; see report.json." });
  } catch (error) {
    if (error instanceof JobError) Object.assign(result, { exitCode: error.exitCode, code: error.code, reason: error.reason, message: error.message });
    else Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: "provider_error", message: `The lean provider failed unexpectedly (${String(error && error.message || error).slice(0, 300)}).` });
  }
  for (const f of cleanup) await fs.rm(f, { force: true }).catch(() => undefined);
  await writeAtomic(dir, "result.json", `${JSON.stringify(result)}\n`);
  return result.exitCode;
}

const args = process.argv.slice(2);
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (args.length !== 2 || args[0] !== "--attempt-dir" || !path.isAbsolute(args[1])) {
    process.stderr.write("usage: lean-provider.mjs --attempt-dir <absolute dir>\n");
    process.exit(2);
  }
  main(args[1]).then((code) => process.exit(code), () => { process.stderr.write("lean-provider: unrecoverable error\n"); process.exit(5); });
}
