#!/usr/bin/env node
/**
 * P16-T05 — the two measurements of the pre-registered held-out run that the governed worker does not make
 * (docs/riemann/research/P16-T05-preregistration-2026-12-01.md). Run once each, inside a transient
 * `systemd-run --user --scope` with the worker's own properties (MemoryMax 512 MiB, MemorySwapMax 0, CPUQuota 400%,
 * TasksMax 64, RuntimeMaxSec 1800, no core pinning), on the same files and host as the governed run.
 *
 *   node --experimental-strip-types p16-t05-external.mjs flac --reps 10 --scratch DIR FILE...
 *     The external FLAC baseline (ffmpeg's encoder, compression levels 5 and 8, one thread, metadata stripped,
 *     bit-exact muxing). Per file, level and repetition: one encode process (WAV file -> FLAC file) and one decode
 *     process (FLAC file -> WAV file), each timed as process wall time (start-up included; `startupNs` is ffmpeg's
 *     own floor, 10 runs of `ffmpeg -version`). The size is the complete FLAC file; the restoration is the WHOLE WAV
 *     file, compared by SHA-256 with the source (ffmpeg writes the same canonical 44-byte header the corpus has).
 *     Every record is written, ok or not.
 *
 *   node --experimental-strip-types p16-t05-external.mjs peak --arm ARM [--native ADDON] FILE
 *     Peak memory of ONE Riemann arm: a fresh process reads the file, builds the arm (loading the native kernel for
 *     the kernel arm), records its high-water RSS, then runs one encode and one decode, verifies the restoration and
 *     records the high-water RSS again (`process.resourceUsage().maxRSS`).
 *
 *   node p16-t05-external.mjs flac-peak --level L --scratch DIR FILE
 *     Peak memory of ffmpeg's FLAC encode and decode of one file (`/usr/bin/time -f %M`, the child's max RSS).
 *
 * Output: one JSON document on stdout. A measurement instrument only; it decides nothing (evaluateHCmp3 does).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const mode = process.argv[2];
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const files = process.argv.slice(3).filter((a, k, all) => !a.startsWith("--") && !["--reps", "--scratch", "--arm", "--native", "--level"].includes(all[k - 1]));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const host = () => ({ cpu: os.cpus()[0]?.model ?? "unknown", cores: os.cpus().length, loadavg: os.loadavg(), node: process.version, platform: `${process.platform}/${process.arch}` });

function ffmpeg(args) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-v", "error", "-threads", "1", ...args], { maxBuffer: 1 << 20 });
  return { ns: Number(process.hrtime.bigint() - t0), status: r.status, stderr: String(r.stderr).slice(0, 300) };
}

const ENC = (level, input, output) => ["-y", "-i", input, "-map", "0:a:0", "-map_metadata", "-1", "-c:a", "flac", "-compression_level", String(level), "-bitexact", "-fflags", "+bitexact", "-f", "flac", output];
const DEC = (input, output) => ["-y", "-i", input, "-map", "0:a:0", "-map_metadata", "-1", "-c:a", "pcm_s16le", "-bitexact", "-fflags", "+bitexact", "-f", "wav", output];

if (mode === "flac") {
  const reps = Number(arg("--reps", "10"));
  const scratch = path.resolve(arg("--scratch"));
  mkdirSync(scratch, { recursive: true });
  const startup = [];
  for (let k = 0; k < 10; k++) { const t0 = process.hrtime.bigint(); execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); startup.push(Number(process.hrtime.bigint() - t0)); }
  startup.sort((a, b) => a - b);
  const out = { schema: "riemann-p16-t05-flac/v1", reps, levels: [5, 8], tool: execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0], startupNs: startup[5], hostBefore: host(), records: [] };
  for (const file of files) {
    const source = readFileSync(file);
    const sourceSha = sha(source);
    for (let rep = 0; rep < reps; rep++) {
      for (const level of rep % 2 === 0 ? [5, 8] : [8, 5]) {
        const flac = path.join(scratch, `enc-${level}.flac`);
        const wav = path.join(scratch, `dec-${level}.wav`);
        const e = ffmpeg(ENC(level, file, flac));
        const flacBytes = e.status === 0 ? statSync(flac).size : null;
        const d = e.status === 0 ? ffmpeg(DEC(flac, wav)) : { ns: null, status: null, stderr: "not run" };
        const restoredSha = d.status === 0 ? sha(readFileSync(wav)) : null;
        out.records.push({
          file: path.basename(file), sourceSha256: sourceSha, inputBytes: source.length, level, repetition: rep,
          encodeNs: e.ns, decodeNs: d.ns, flacBytes, restoredSha256: restoredSha,
          ok: e.status === 0 && d.status === 0 && restoredSha === sourceSha,
          error: e.status !== 0 ? e.stderr : d.status !== 0 ? d.stderr : null,
        });
        rmSync(flac, { force: true });
        rmSync(wav, { force: true });
      }
    }
  }
  out.hostAfter = host();
  console.log(JSON.stringify(out));
} else if (mode === "flac-peak") {
  const level = Number(arg("--level"));
  const scratch = path.resolve(arg("--scratch"));
  mkdirSync(scratch, { recursive: true });
  const file = files[0];
  const flac = path.join(scratch, `peak-${level}.flac`);
  const wav = path.join(scratch, `peak-${level}.wav`);
  const time = (args) => {
    const r = spawnSync("/usr/bin/time", ["-f", "%M", "ffmpeg", "-nostdin", "-hide_banner", "-v", "error", "-threads", "1", ...args], { encoding: "utf8" });
    const kb = Number(String(r.stderr).trim().split("\n").pop());
    return { status: r.status, maxRssBytes: Number.isFinite(kb) ? kb * 1024 : null };
  };
  const e = time(ENC(level, file, flac));
  const d = time(DEC(flac, wav));
  const ok = e.status === 0 && d.status === 0 && sha(readFileSync(wav)) === sha(readFileSync(file));
  rmSync(flac, { force: true });
  rmSync(wav, { force: true });
  console.log(JSON.stringify({ schema: "riemann-p16-t05-flac-peak/v1", file: path.basename(file), level, encodeMaxRssBytes: e.maxRssBytes, decodeMaxRssBytes: d.maxRssBytes, ok }));
} else if (mode === "peak") {
  const armId = arg("--arm");
  const nativePath = arg("--native", null);
  const bench = await import(path.join(root, "lib/riemann/benchmarks/index.ts"));
  const file = files[0];
  const input = new Uint8Array(readFileSync(file));
  const cond = { chunkRawBytes: 4194304 };
  let arm;
  let kernelSha256 = null;
  if (bench.parseKernelArmId(armId)) {
    const loader = await import(path.join(root, "lib/riemann/native-samples-server.ts"));
    const loaded = loader.loadNativeSampleKernel({ path: path.resolve(nativePath) });
    if (!loaded.ok) { console.error(`native kernel refused: ${loaded.reason}`); process.exit(3); }
    kernelSha256 = loaded.kernel.sha256;
    arm = bench.createKernelArm(armId, cond, loaded.kernel);
  } else arm = bench.createArm(armId, cond);
  const baseline = process.resourceUsage().maxRSS * 1024;
  const ctx = { now: () => process.hrtime.bigint() };
  const enc = await arm.encode(input.slice(), ctx);
  const dec = await arm.decode(enc.artifact, ctx);
  const ok = sha(dec.restored) === sha(input);
  console.log(JSON.stringify({
    schema: "riemann-p16-t05-peak/v1", file: path.basename(file), armId, kernelSha256, outputBytes: enc.artifact.length, ok,
    baselineMaxRssBytes: baseline, maxRssBytes: process.resourceUsage().maxRSS * 1024,
  }));
} else {
  console.error("usage: p16-t05-external.mjs flac|flac-peak|peak ...");
  process.exit(2);
}
