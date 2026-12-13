/**
 * The research SAMPLE PIPELINE (P07-T03/T04, used by the PCM adapter in P13-T02): a reversible transform of
 * interleaved little-endian signed k-bit samples with C channels.
 *
 *   bytes ─ deinterleave ─> C channel arrays ─ inter-channel stage ─> temporal predictor ─> layout ─> [side][region][tail]
 *
 *  - inter-channel: "none" | "modmat" (per-block unit affine map over Z/2^k, modular.ts; side information prepended)
 *  - predictor:     "none" | "delta" (modular first difference per channel) | "lift53" (LeGall 5/3, `levels` levels)
 *  - layout:        "words" (each channel's words in turn, little-endian) | "planes" (each channel's byte planes)
 *  - tail:          bytes after the last complete frame, appended unchanged.
 * The output is the same length as the input plus the modular side information when "modmat" is used, and every
 * step has an exact integer inverse, so `inverse(forward(x))` is x bit for bit for every input of every length.
 */
import { deltaForward, deltaInverse, lift53Forward, lift53Inverse } from "./lifting.ts";
import { modularForward, modularHeader, modularInverse, MODULAR_MAX_CHANNELS } from "./modular.ts";
import type { ResearchTransform } from "./basic-transforms.ts";
import { concatBytes, joinPlanes, readWord, splitPlanes, TransformStreamError, writeWord, type WordWidth } from "./words.ts";

export type InterStage = "none" | "modmat";
export type Predictor = "none" | "delta" | "lift53";
export type Layout = "words" | "planes";

export interface SampleSpec {
  readonly width: WordWidth;
  readonly channels: number;
  readonly inter: InterStage;
  readonly predictor: Predictor;
  readonly levels: number;
  readonly layout: Layout;
}

/** The pipeline stages without the sample format (a format adapter supplies width and channels). */
export type PipelineStages = Omit<SampleSpec, "width" | "channels">;

export function checkSpec(spec: SampleSpec): void {
  if ((spec.width !== 2 && spec.width !== 3 && spec.width !== 4) || !Number.isInteger(spec.channels) || spec.channels < 1 || spec.channels > MODULAR_MAX_CHANNELS
    || !["none", "modmat"].includes(spec.inter) || !["none", "delta", "lift53"].includes(spec.predictor) || !["words", "planes"].includes(spec.layout)
    || !Number.isInteger(spec.levels) || spec.levels < 1 || spec.levels > 16) {
    throw new RangeError("invalid sample pipeline spec");
  }
}

/** Stable text name of the stages, used in transform ids: "<inter>/<predictor>[xL]/<layout>". */
export function stagesName(s: PipelineStages): string {
  return `${s.inter}/${s.predictor === "lift53" ? `lift53x${s.levels}` : s.predictor}/${s.layout}`;
}

function deinterleave(bytes: Uint8Array, frames: number, spec: SampleSpec): Int32Array[] {
  const { width: w, channels: c } = spec;
  const ch = Array.from({ length: c }, () => new Int32Array(frames));
  for (let f = 0; f < frames; f++) for (let k = 0; k < c; k++) ch[k][f] = readWord(bytes, (f * c + k) * w, w);
  return ch;
}

function interleave(ch: Int32Array[], frames: number, spec: SampleSpec, out: Uint8Array): void {
  const { width: w, channels: c } = spec;
  for (let f = 0; f < frames; f++) for (let k = 0; k < c; k++) writeWord(out, (f * c + k) * w, ch[k][f], w);
}

/**
 * P14 — an optional accelerated kernel for this pipeline (server side only: lib/riemann/native-samples-server.ts).
 * A kernel must return exactly the reference's bytes; it returns null to decline (unsupported input, refusal, any
 * error), and the reference below then runs and raises the reference's own errors. Nothing is installed by default,
 * so the reference is the implementation unless a server caller installs a kernel that passed its load-time
 * conformance self-test.
 */
export interface SampleKernel {
  readonly kernelId: string;
  forward(bytes: Uint8Array, spec: SampleSpec): Uint8Array | null;
  inverse(stream: Uint8Array, spec: SampleSpec): Uint8Array | null;
}

let sampleKernel: SampleKernel | null = null;

/** Installs (or with null removes) the accelerated kernel; returns the previous one. */
export function installSampleKernel(kernel: SampleKernel | null): SampleKernel | null {
  const previous = sampleKernel;
  sampleKernel = kernel;
  return previous;
}

export function installedSampleKernel(): string | null {
  return sampleKernel ? sampleKernel.kernelId : null;
}

export function forwardSamples(bytes: Uint8Array, spec: SampleSpec): Uint8Array {
  checkSpec(spec);
  if (sampleKernel) {
    const out = sampleKernel.forward(bytes, spec);
    if (out) return out;
  }
  return forwardSamplesReference(bytes, spec);
}

export function inverseSamples(stream: Uint8Array, spec: SampleSpec): Uint8Array {
  checkSpec(spec);
  if (sampleKernel) {
    const out = sampleKernel.inverse(stream, spec);
    if (out) return out;
  }
  return inverseSamplesReference(stream, spec);
}

/** The reference forward pipeline (never dispatches to a kernel). */
export function forwardSamplesReference(bytes: Uint8Array, spec: SampleSpec): Uint8Array {
  checkSpec(spec);
  const { width: w, channels: c } = spec;
  const frames = Math.floor(bytes.length / (w * c));
  const regionBytes = frames * w * c;
  let ch = deinterleave(bytes, frames, spec);
  const side = spec.inter === "modmat" ? modularForward(ch, w) : new Uint8Array(0);
  if (spec.predictor === "delta") ch = ch.map((x) => deltaForward(x, w));
  else if (spec.predictor === "lift53") ch = ch.map((x) => lift53Forward(x, spec.levels, w));
  const region = new Uint8Array(regionBytes);
  const words = new Uint8Array(frames * w);
  for (let k = 0; k < c; k++) {
    const base = k * frames * w;
    for (let f = 0; f < frames; f++) writeWord(words, f * w, ch[k][f], w);
    if (spec.layout === "planes") splitPlanes(words, frames, w, region, base);
    else region.set(words, base);
  }
  return concatBytes([side, region, bytes.subarray(regionBytes)]);
}

/** The reference inverse pipeline (never dispatches to a kernel). */
export function inverseSamplesReference(stream: Uint8Array, spec: SampleSpec): Uint8Array {
  checkSpec(spec);
  const { width: w, channels: c } = spec;
  let sideBytes = 0;
  let frames: number;
  if (spec.inter === "modmat") {
    const h = modularHeader(stream);
    if (h.width !== w || h.channels !== c) throw new TransformStreamError("modular_header", "Modular side information names another format.");
    sideBytes = h.sideBytes;
    frames = h.frames;
    if (sideBytes + frames * w * c > stream.length || stream.length - sideBytes - frames * w * c >= w * c) {
      throw new TransformStreamError("sample_stream_length", "The sample stream length does not match its side information.");
    }
  } else {
    frames = Math.floor(stream.length / (w * c));
  }
  const regionBytes = frames * w * c;
  const region = stream.subarray(sideBytes, sideBytes + regionBytes);
  let ch: Int32Array[] = [];
  const words = new Uint8Array(frames * w);
  for (let k = 0; k < c; k++) {
    const base = k * frames * w;
    if (spec.layout === "planes") joinPlanes(region, base, frames, w, words);
    else words.set(region.subarray(base, base + frames * w));
    const x = new Int32Array(frames);
    for (let f = 0; f < frames; f++) x[f] = readWord(words, f * w, w);
    ch.push(x);
  }
  if (spec.predictor === "delta") ch = ch.map((x) => deltaInverse(x, w));
  else if (spec.predictor === "lift53") ch = ch.map((x) => lift53Inverse(x, spec.levels, w));
  if (spec.inter === "modmat") modularInverse(ch, stream.subarray(0, sideBytes), w);
  const out = new Uint8Array(regionBytes + (stream.length - sideBytes - regionBytes));
  interleave(ch, frames, spec, out);
  out.set(stream.subarray(sideBytes + regionBytes), regionBytes);
  return out;
}

/**
 * `research:samples.v1/s<bits>c<channels>/<stages>`: the pipeline applied to a raw byte stream that is ASSUMED to be
 * interleaved little-endian samples from offset 0 (no format parsing; a header, if any, is treated as samples, which
 * is still exactly invertible). The format-aware variant is the PCM adapter (lib/riemann/adapters/pcm-wav.ts).
 */
export function samplesTransform(width: WordWidth, channels: number, stages: PipelineStages): ResearchTransform {
  const spec: SampleSpec = { width, channels, ...stages };
  checkSpec(spec);
  return {
    transformId: `research:samples.v1/s${width * 8}c${channels}/${stagesName(stages)}`,
    description: `Interleaved s${width * 8}le × ${channels} channel(s) from offset 0 through ${stagesName(stages)}; partial final frame unchanged.`,
    forward: (input) => forwardSamples(input, spec),
    inverse: (stream) => inverseSamples(stream, spec),
  };
}
