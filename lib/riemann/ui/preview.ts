/**
 * ARTIFACT PREVIEWS AS THE DATA INSTRUMENTS READ THEM (GET /api/riemann/artifacts/[id]/preview). Pure and browser-safe.
 *
 * The server reads at most the first 16 MiB of an object and says so in `sample`; every instrument here states the
 * same bound in words ("first 16 MiB of 1.83 GiB") and draws only what was read — a waveform's time axis covers the
 * frames inside the bound, never the whole file's duration. A byte histogram is the bytes read, not the file.
 */

import { isCount } from "@/lib/riemann/contracts";
import { formatBytesShort } from "@/lib/riemann/ui/view-model";

export interface PreviewByteStats {
  readonly histogram: readonly number[];
  readonly entropyBitsPerByte: number;
  readonly zeroFraction: number;
  readonly printableFraction: number;
}
export interface PreviewSample { readonly bytesRead: string; readonly totalBytes: string; readonly complete: boolean }
export interface PreviewWaveform {
  readonly channels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly frames: number;
  readonly durationSeconds: number | null;
  readonly envelopeFrames: number;
  readonly envelope: readonly (readonly { readonly min: number; readonly max: number }[])[];
}
export interface PreviewTensor { readonly name: string; readonly dtype: string; readonly shape: readonly number[]; readonly stats: { readonly min: number | null; readonly max: number | null; readonly mean: number | null; readonly nanCount: number; readonly infCount: number } | null }

export interface PreviewView {
  readonly kind: "pcm-waveform" | "tensor" | "byte-stats";
  readonly byteStats: PreviewByteStats;
  readonly sample: PreviewSample;
  readonly adapter: { readonly detected: string | null; readonly refusal: { readonly code: string; readonly detail: string } | null };
  readonly waveform: PreviewWaveform | null;
  readonly tensors: { readonly count: number; readonly truncated: boolean; readonly items: readonly PreviewTensor[] } | null;
  readonly cached: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function byteStats(value: unknown): PreviewByteStats | null {
  const r = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!r || !Array.isArray(r.histogram) || r.histogram.length !== 256 || !r.histogram.every((c) => Number.isSafeInteger(c) && (c as number) >= 0)) return null;
  const entropy = num(r.entropyBitsPerByte);
  if (entropy === null || entropy < 0 || entropy > 8.000001) return null;
  return { histogram: r.histogram as number[], entropyBitsPerByte: entropy, zeroFraction: num(r.zeroFraction) ?? 0, printableFraction: num(r.printableFraction) ?? 0 };
}

/** Reads a preview body; null when it is not one (the caller says the preview could not be read). */
export function parsePreview(body: unknown): PreviewView | null {
  const r = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (!r || (r.kind !== "pcm-waveform" && r.kind !== "tensor" && r.kind !== "byte-stats")) return null;
  const stats = byteStats(r.byteStats) ?? byteStats(r);
  const s = r.sample && typeof r.sample === "object" ? (r.sample as Record<string, unknown>) : null;
  if (!stats || !s || !isCount(s.bytesRead) || !isCount(s.totalBytes)) return null;
  const adapter = r.adapter && typeof r.adapter === "object" ? (r.adapter as Record<string, unknown>) : {};
  const refusal = adapter.refusal && typeof adapter.refusal === "object" ? (adapter.refusal as Record<string, unknown>) : null;
  let waveform: PreviewWaveform | null = null;
  if (r.kind === "pcm-waveform") {
    const channels = num(r.channels);
    const envelope = Array.isArray(r.envelope) ? r.envelope : [];
    if (channels !== null && channels >= 1 && envelope.length === channels) {
      waveform = {
        channels, sampleRate: num(r.sampleRate) ?? 0, bitsPerSample: num(r.bitsPerSample) ?? 0, frames: num(r.frames) ?? 0,
        durationSeconds: num(r.durationSeconds), envelopeFrames: num(r.envelopeFrames) ?? 0,
        envelope: envelope.map((channel) => (Array.isArray(channel) ? channel : []).flatMap((b) => {
          const x = b && typeof b === "object" ? (b as Record<string, unknown>) : null;
          const lo = x ? num(x.min) : null;
          const hi = x ? num(x.max) : null;
          return lo !== null && hi !== null ? [{ min: lo, max: hi }] : [];
        })),
      };
    }
  }
  let tensors: PreviewView["tensors"] = null;
  if (r.kind === "tensor" && Array.isArray(r.tensors)) {
    tensors = {
      count: num(r.tensorCount) ?? r.tensors.length,
      truncated: r.tensorsTruncated === true,
      items: r.tensors.flatMap((t) => {
        const x = t && typeof t === "object" ? (t as Record<string, unknown>) : null;
        if (!x || typeof x.name !== "string" || typeof x.dtype !== "string" || !Array.isArray(x.shape)) return [];
        const st = x.stats && typeof x.stats === "object" ? (x.stats as Record<string, unknown>) : null;
        return [{ name: x.name, dtype: x.dtype, shape: x.shape.filter((d): d is number => Number.isSafeInteger(d)),
          stats: st ? { min: num(st.min), max: num(st.max), mean: num(st.mean), nanCount: num(st.nanCount) ?? 0, infCount: num(st.infCount) ?? 0 } : null }];
      }),
    };
  }
  return {
    kind: r.kind, byteStats: stats, sample: { bytesRead: s.bytesRead, totalBytes: s.totalBytes, complete: s.complete === true },
    adapter: { detected: typeof adapter.detected === "string" ? adapter.detected : null, refusal: refusal && typeof refusal.code === "string" ? { code: refusal.code, detail: typeof refusal.detail === "string" ? refusal.detail : "" } : null },
    waveform, tensors, cached: r.cached === true,
  };
}

/** What the preview read, honestly: "whole file (1.83 MiB)" or "first 16.00 MiB of 1.83 GiB". */
export function sampleWords(sample: PreviewSample): string {
  return sample.complete ? `whole file read (${formatBytesShort(sample.totalBytes)})` : `first ${formatBytesShort(sample.bytesRead)} of ${formatBytesShort(sample.totalBytes)} read`;
}

export interface EntropyReading { readonly value: string; readonly fraction: number; readonly words: string }

/** Byte entropy in bits per byte with its plain meaning; 8 is the ceiling (no byte-level redundancy left). */
export function entropyReading(bitsPerByte: number): EntropyReading {
  const fraction = Math.max(0, Math.min(1, bitsPerByte / 8));
  const words = bitsPerByte >= 7.9 ? "≈ 8: no byte-level redundancy left for a byte coder"
    : bitsPerByte >= 6 ? "high: little byte-level redundancy"
      : bitsPerByte >= 3 ? "moderate: byte-level structure a coder can use"
        : "low: highly repetitive bytes";
  return { value: bitsPerByte.toFixed(3), fraction, words };
}

export interface EnvelopeColumn { readonly x: number; readonly min: number; readonly max: number }

/**
 * One channel's min/max envelope merged into at most `columns` columns (each column the min of mins and max of maxes of
 * the buckets it covers — never an average that would hide a peak), x as 0…1 of the frames the envelope covers.
 * Values are full-scale units, clamped to [−1, 1].
 */
export function envelopeColumns(channel: readonly { readonly min: number; readonly max: number }[], columns: number): EnvelopeColumn[] {
  const n = channel.length;
  if (n === 0 || columns < 1) return [];
  const count = Math.min(n, Math.floor(columns));
  const out: EnvelopeColumn[] = [];
  for (let c = 0; c < count; c += 1) {
    const from = Math.floor((c * n) / count);
    const to = Math.max(from + 1, Math.floor(((c + 1) * n) / count));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = from; i < to; i += 1) { lo = Math.min(lo, channel[i].min); hi = Math.max(hi, channel[i].max); }
    out.push({ x: count === 1 ? 0.5 : c / (count - 1), min: Math.max(-1, Math.min(1, lo)), max: Math.max(-1, Math.min(1, hi)) });
  }
  return out;
}

/** The seconds the drawn envelope covers (frames inside the read bound), and the whole file's, when known. */
export function envelopeSeconds(w: PreviewWaveform): { readonly covered: number | null; readonly total: number | null } {
  if (!(w.sampleRate > 0)) return { covered: null, total: w.durationSeconds };
  return { covered: w.envelopeFrames / w.sampleRate, total: w.durationSeconds ?? w.frames / w.sampleRate };
}

/** Histogram bar heights on a log scale (count + 1), as 0…1 of the tallest; an empty bin is 0. */
export function histogramHeights(histogram: readonly number[]): number[] {
  const max = Math.max(1, ...histogram);
  const top = Math.log10(max + 1);
  return histogram.map((count) => (count > 0 ? Math.log10(count + 1) / top : 0));
}

/** "PCM 16-bit · stereo · 48 kHz · 10.000 s" for a waveform; null otherwise. */
export function waveformFacts(w: PreviewWaveform): string[] {
  const facts = [`PCM ${w.bitsPerSample}-bit`, w.channels === 1 ? "mono" : w.channels === 2 ? "stereo" : `${w.channels} channels`];
  if (w.sampleRate > 0) facts.push(`${(w.sampleRate / 1000).toString().replace(/\.0+$/, "")} kHz`);
  const seconds = envelopeSeconds(w).total;
  if (seconds !== null) facts.push(`${seconds.toFixed(3)} s`);
  return facts;
}
