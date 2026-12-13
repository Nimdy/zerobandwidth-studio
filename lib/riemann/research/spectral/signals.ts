/**
 * H-SPEC-1 input families. SYNTHETIC families are generated with exact integer arithmetic only (SeededRng and the
 * integer cosine of cosine.ts — never Math.sin/cos), so a (family, split, file) label reproduces identical samples on
 * every engine. REAL families come from read-only copies of PCM WAV files; only the sample payload is used
 * (preservation_scope typed_payload), never the container bytes.
 */
import { createHash } from "node:crypto";

import { SeededRng } from "../../datasets/prng.ts";
import { basisTable, cosQ14, mod2p32 } from "./cosine.ts";
import { columnsFor, type SampleType } from "./codec.ts";
import { H_SPEC_1_PROTOCOL as P, type SpectralSplit } from "./protocol.ts";
import { zetaSteps } from "./ordinates.ts";

export interface SignalFile {
  fileId: string;
  family: string;
  /** Source group for split hygiene: synthetic = its seed label; real = its content digest. */
  sourceGroup: string;
  split: SpectralSplit;
  origin: "synthetic" | "synthetic-designed" | "real";
  type: SampleType;
  samples: Int32Array;
  /** Provenance note (no private paths). */
  provenance: string;
}

const TWO32 = 4294967296;

function clampI16(v: number): number {
  return v < -32768 ? -32768 : v > 32767 ? 32767 : v;
}

/** Sum of `tones` sinusoids, integer arithmetic. Returns raw sums (caller clamps / scales). */
function tones(rng: SeededRng, n: number, count: number, ampTotal: number, maxStepFraction: number, drift: boolean): number[] {
  const out = new Array<number>(n).fill(0);
  const amps: number[] = [];
  let sum = 0;
  for (let s = 0; s < count; s++) { const a = 1 + rng.nextInt(1000); amps.push(a); sum += a; }
  for (let s = 0; s < count; s++) {
    const amp = Math.floor((amps[s] * ampTotal) / sum);
    let step = 1 + rng.nextInt(Math.floor(TWO32 * maxStepFraction));
    const dstep = drift ? rng.nextInt(2001) - 1000 : 0;
    let phase = rng.nextU32();
    for (let i = 0; i < n; i++) {
      out[i] += Math.floor((amp * cosQ14(phase)) / 16384);
      phase = mod2p32(phase + step);
      step = Math.max(1, Math.min(Math.floor(TWO32 * maxStepFraction), step + dstep));
    }
  }
  return out;
}

function noise(rng: SeededRng, half: number): number {
  return rng.nextInt(2 * half + 1) - half;
}

export function syntheticFile(family: string, split: SpectralSplit, index: number, ordinates: readonly number[]): SignalFile {
  const label = `${P.seedPrefix}/${family}/${split}/${index}`;
  const rng = new SeededRng("H-SPEC-1/v1/signal", label);
  const n = P.samplesPerFile;
  const s = new Int32Array(n);
  let type: SampleType = "i16";
  let origin: SignalFile["origin"] = "synthetic";
  switch (family) {
    case "sines-i16": {
      const v = tones(rng, n, 3 + rng.nextInt(6), 24000, 0.04, false);
      for (let i = 0; i < n; i++) s[i] = clampI16(v[i] + noise(rng, 32));
      break;
    }
    case "tones-drift-i16": {
      const v = tones(rng, n, 2 + rng.nextInt(4), 20000, 0.04, true);
      for (let i = 0; i < n; i++) s[i] = clampI16(v[i] + noise(rng, 64));
      break;
    }
    case "smooth-walk-i16": {
      let x = 0;
      let d = 0;
      for (let i = 0; i < n; i++) {
        d = Math.trunc((d * 63) / 64) + noise(rng, 24);
        x += d;
        if (x > 30000) { x = 30000; d = -Math.abs(d); }
        if (x < -30000) { x = -30000; d = Math.abs(d); }
        s[i] = x;
      }
      break;
    }
    case "noise-i16": {
      for (let i = 0; i < n; i++) s[i] = rng.nextInt(65536) - 32768;
      break;
    }
    case "monotone-i32": {
      type = "i32";
      let x = rng.nextInt(1 << 20);
      for (let i = 0; i < n; i++) { x += rng.nextInt(1001); s[i] = x; }
      break;
    }
    case "sines-i32": {
      type = "i32";
      const v = tones(rng, n, 3 + rng.nextInt(6), 1 << 28, 0.04, false);
      for (let i = 0; i < n; i++) s[i] = v[i] + noise(rng, 1 << 12);
      break;
    }
    case "zeta-designed-i16": {
      origin = "synthetic-designed";
      const k = 8;
      const B = 1024;
      const table = basisTable(columnsFor("zeta", k, B, zetaSteps(k, B, 1, ordinates)), B);
      for (let off = 0; off < n; off += B) {
        const a: number[] = [];
        for (let j = 0; j < k; j++) a.push(rng.nextInt(5001) - 2500);
        for (let i = 0; i < B && off + i < n; i++) {
          let acc = 0;
          for (let j = 0; j < k; j++) acc += a[j] * table[j * B + i];
          s[off + i] = clampI16(Math.floor(acc / 16384) + noise(rng, 16));
        }
      }
      break;
    }
    default:
      throw new RangeError(`unknown synthetic family ${family}`);
  }
  return {
    fileId: `${family}/${split}/${index}`,
    family,
    sourceGroup: label,
    split,
    origin,
    type,
    samples: s,
    provenance: origin === "synthetic-designed"
      ? "SYNTHETIC, DESIGNED from the zeta basis itself (k=8, B=1024, f=1) — implementation check, excluded from verdicts"
      : `SYNTHETIC (generator ${family}, seed label ${label})`,
  };
}

// -- real PCM WAV payloads ------------------------------------------------------------------------------------------

export interface WavPayload {
  bits: number;
  channels: number;
  sampleRate: number;
  frames: number;
  type: SampleType;
  /** Planar samples (channel-major), first maxSamples. */
  samples: Int32Array;
}

/** Parse a RIFF/WAVE PCM file (16- or 24-bit integer; fmt 1 or WAVE_FORMAT_EXTENSIBLE with the PCM subformat). */
export function parseWav(bytes: Uint8Array, maxSamples: number): WavPayload | { refused: string } {
  const ascii = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 12 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return { refused: "not RIFF/WAVE" };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: { tag: number; ch: number; sr: number; bits: number; sub: number } | null = null;
  let data: { off: number; len: number } | null = null;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = ascii(o);
    const size = dv.getUint32(o + 4, true);
    if (id === "fmt " && size >= 16 && o + 8 + size <= bytes.length) {
      const tag = dv.getUint16(o + 8, true);
      fmt = { tag, ch: dv.getUint16(o + 10, true), sr: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true), sub: tag === 0xfffe && size >= 26 ? dv.getUint16(o + 32, true) : tag };
    }
    if (id === "data") data = { off: o + 8, len: Math.min(size, bytes.length - o - 8) };
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) return { refused: "missing fmt or data chunk" };
  if (fmt.sub !== 1) return { refused: `not integer PCM (format ${fmt.tag}/${fmt.sub})` };
  if (fmt.bits !== 16 && fmt.bits !== 24) return { refused: `${fmt.bits}-bit PCM not in this protocol` };
  if (fmt.ch < 1) return { refused: "no channels" };
  const width = fmt.bits / 8;
  const frames = Math.floor(data.len / (width * fmt.ch));
  const total = Math.min(maxSamples, frames * fmt.ch);
  const out = new Int32Array(total);
  let w = 0;
  for (let c = 0; c < fmt.ch && w < total; c++) {
    for (let f = 0; f < frames && w < total; f++) {
      const p = data.off + (f * fmt.ch + c) * width;
      out[w++] = fmt.bits === 16 ? dv.getInt16(p, true) : ((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16)) << 8) >> 8;
    }
  }
  return { bits: fmt.bits, channels: fmt.ch, sampleRate: fmt.sr, frames, type: fmt.bits === 16 ? "i16" : "i32", samples: out };
}

export interface RealInput {
  /** Opaque label, e.g. "wav-03" (no path). */
  label: string;
  /** Relative provenance class (e.g. "comfy-output/audio"); never an absolute path. */
  provenance: string;
  bytes: Uint8Array;
}

export interface RealSplitRecord {
  label: string;
  provenance: string;
  sha256: string;
  duplicates: number;
  family: string | null;
  split: SpectralSplit | null;
  refused: string | null;
  bits: number | null;
  channels: number | null;
  sampleRate: number | null;
  samplesUsed: number;
}

/** Dedupe by content digest, parse, and split by the frozen rule. */
export function realFiles(inputs: readonly RealInput[]): { files: SignalFile[]; records: RealSplitRecord[] } {
  const byDigest = new Map<string, { input: RealInput; dup: number }>();
  for (const input of inputs) {
    const d = createHash("sha256").update(input.bytes).digest("hex");
    const seen = byDigest.get(d);
    if (seen) seen.dup++;
    else byDigest.set(d, { input, dup: 0 });
  }
  const records: RealSplitRecord[] = [];
  const parsed: Array<{ d: string; rec: RealSplitRecord; wav: WavPayload }> = [];
  for (const [d, { input, dup }] of [...byDigest].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const rec: RealSplitRecord = { label: input.label, provenance: input.provenance, sha256: d, duplicates: dup, family: null, split: null, refused: null, bits: null, channels: null, sampleRate: null, samplesUsed: 0 };
    records.push(rec);
    if (input.bytes.length > P.real.maxFileBytes) { rec.refused = "larger than the protocol's file cap"; continue; }
    const wav = parseWav(input.bytes, P.real.maxSamples);
    if ("refused" in wav) { rec.refused = wav.refused; continue; }
    rec.bits = wav.bits;
    rec.channels = wav.channels;
    rec.sampleRate = wav.sampleRate;
    rec.family = P.real.familyByBits[wav.bits] ?? null;
    if (!rec.family) { rec.refused = "no family for this bit depth"; continue; }
    if (wav.samples.length < 16) { rec.refused = "fewer than 16 samples"; continue; }
    rec.samplesUsed = wav.samples.length;
    parsed.push({ d, rec, wav });
  }
  // split per family: sorted by digest, alternate
  const files: SignalFile[] = [];
  const perFamily = new Map<string, number>();
  for (const { d, rec, wav } of parsed) {
    const i = perFamily.get(rec.family!) ?? 0;
    perFamily.set(rec.family!, i + 1);
    rec.split = i % 2 === 0 ? "development" : "held-out";
    files.push({
      fileId: `${rec.family}/${rec.label}`,
      family: rec.family!,
      sourceGroup: `sha256:${d}`,
      split: rec.split,
      origin: "real",
      type: wav.type,
      samples: wav.samples,
      provenance: `REAL PCM payload (${rec.provenance}, ${wav.bits}-bit, ${wav.channels} ch, ${wav.sampleRate} Hz, sha256 ${d.slice(0, 16)}…)`,
    });
  }
  return { files, records };
}
