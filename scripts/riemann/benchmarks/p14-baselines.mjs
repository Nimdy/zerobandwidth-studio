#!/usr/bin/env node
/**
 * P14 — external lossless baselines for the development PCM files: zstd (CLI, levels 3 and 19), xz (-6, -9e) and
 * FLAC (ffmpeg's encoder, levels 5, 8 and 12), all single-threaded. DEVELOPMENT INSTRUMENT: development files only.
 *
 *   node --experimental-strip-types scripts/riemann/benchmarks/p14-baselines.mjs [--reps N] FILE...
 *
 * Times are process wall times (they include each tool's start-up; `startupNs` gives each tool's floor) and the
 * median of N runs. Sizes are the tool's complete output. zstd and xz restore the whole file and are checked by
 * SHA-256. FLAC stores samples, not the file: its restoration is checked on the decoded SAMPLE bytes against the data
 * chunk, and its whole-file cost is the FLAC stream plus the non-sample bytes (an upper bound, as in the P07 note).
 * A FLAC run that is not sample-exact is reported as such and never as a size.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const { parseWav } = await import(path.join(root, "lib/riemann/adapters/pcm-wav.ts"));

const i = process.argv.indexOf("--reps");
const reps = i >= 0 ? Number(process.argv[i + 1]) : 3;
const files = process.argv.slice(2).filter((a, k, all) => !a.startsWith("--") && all[k - 1] !== "--reps");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const MAX = 1 << 30;

function run(cmd, args, input) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(cmd, args, { input, maxBuffer: MAX });
  const ns = Number(process.hrtime.bigint() - t0);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}: ${String(r.stderr).slice(0, 300)}`);
  return { out: new Uint8Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength), ns };
}

function timed(cmd, args, input) {
  let last = run(cmd, args, input);
  const ns = [];
  for (let k = 0; k < reps; k++) { last = run(cmd, args, input); ns.push(last.ns); }
  ns.sort((a, b) => a - b);
  return { out: last.out, ns: ns[Math.floor(ns.length / 2)] };
}

const version = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8" }).split("\n")[0].trim(); } catch { return null; } };
const result = {
  schema: "riemann-p14-baselines/v1",
  reps,
  tools: { zstd: version("zstd", ["-V"]), xz: version("xz", ["--version"]), ffmpeg: version("ffmpeg", ["-version"]) },
  startupNs: { zstd: timed("zstd", ["-V"]).ns, xz: timed("xz", ["--version"]).ns, ffmpeg: timed("ffmpeg", ["-version"]).ns },
  unavailable: ["reference libFLAC `flac` (not installed; ffmpeg's FLAC encoder used)", "WavPack", "OptimFROG", "Monkey's Audio"],
  files: [],
};

for (const file of files) {
  const input = new Uint8Array(readFileSync(file));
  const row = { sha256: sha(input), bytes: input.length, arms: {} };
  for (const [name, enc, dec] of [
    ["zstd-3", ["-q", "-c", "-3", "--single-thread", "--no-progress"], ["-q", "-d", "-c"]],
    ["zstd-19", ["-q", "-c", "-19", "--single-thread", "--no-progress"], ["-q", "-d", "-c"]],
  ]) {
    const e = timed("zstd", enc, input);
    const d = timed("zstd", dec, e.out);
    row.arms[name] = { bytes: e.out.length, encodeNs: e.ns, decodeNs: d.ns, exact: sha(d.out) === row.sha256 };
  }
  for (const [name, level] of [["xz-6", "-6"], ["xz-9e", "-9e"]]) {
    const e = timed("xz", ["-c", "-T1", level], input);
    const d = timed("xz", ["-d", "-c", "-T1"], e.out);
    row.arms[name] = { bytes: e.out.length, encodeNs: e.ns, decodeNs: d.ns, exact: sha(d.out) === row.sha256 };
  }
  const wav = parseWav(input);
  if (wav.supported) {
    const v = wav.view;
    const data = input.subarray(v.dataOffset, v.dataOffset + v.dataBytes);
    const raw = { 16: "s16le", 24: "s24le", 32: "s32le" }[v.bitsPerSample];
    const nonSample = input.length - v.dataBytes;
    for (const level of [5, 8, 12]) {
      const e = timed("ffmpeg", ["-nostdin", "-v", "error", "-i", "pipe:0", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-c:a", "flac", "-compression_level", String(level), "-f", "flac", "pipe:1"], input);
      const d = timed("ffmpeg", ["-nostdin", "-v", "error", "-i", "pipe:0", "-f", raw, "pipe:1"], e.out);
      const exact = sha(d.out) === sha(data);
      row.arms[`flac-${level}`] = exact
        ? { bytes: e.out.length + nonSample, flacStreamBytes: e.out.length, encodeNs: e.ns, decodeNs: d.ns, sampleExact: true, wholeFile: "upper bound: FLAC stream + non-sample bytes" }
        : { bytes: null, encodeNs: e.ns, decodeNs: d.ns, sampleExact: false };
    }
    row.format = `s${v.bitsPerSample}c${v.channels}@${v.sampleRate}`;
  } else row.format = "outside the integer PCM profile (FLAC not tried)";
  result.files.push(row);
}
console.log(JSON.stringify(result, null, 1));
