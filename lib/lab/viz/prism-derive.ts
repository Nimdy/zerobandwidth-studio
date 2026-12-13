import { LTXAV_LATENT_RGB_BIAS, LTXAV_LATENT_RGB_FACTORS } from "@/lib/lab/viz/ltxav-latent-rgb";

/**
 * THE PRISM'S ARITHMETIC (Visualize v2 #1, 2026-09-27; pure, client-safe).
 *
 * Everything the Prism says about one step of one arm is computed here from
 * two tensors cockpit-taps recorded at that step: the REAL prediction the
 * take was made from (`arm-real/eval-NNN`, `pred/video` and `pred/audio`) and
 * the arm's one-step counterfactual prediction on the same x
 * (`arm-<arm>/eval-NNN`). Both are the guider's x0 guess in the sampler's
 * latent space, before the sampler's denoise mask and before any decode.
 *
 *   relL2            ||arm - real|| / ||real|| over the whole video latent
 *   perLatentFrame   the same per latent frame t (frame 0 is the keyframe's)
 *   tokenMap         per token (t, h, w): ||arm - real|| over the 128
 *                    channels, divided by the MEDIAN over tokens of ||real||
 *                    over channels. Sign-free: swapping real and arm leaves
 *                    the numerator bit-identical (`tokenDeltaNorms`)
 *   channelConstant  how much of the delta is one constant per channel (a
 *                    global grade): ||C|| / ||arm - real|| with C each
 *                    channel's mean delta broadcast (`normShare`), and its
 *                    square (`energyShare`, the fraction of delta energy)
 *   audioRel         ||arm - real|| / ||real|| over the audio latent; what it
 *                    may claim is decided by the lane's parity verdict, not here
 *   direction        cos(arm - real, the real guess's own move): into the
 *                    step (real_k - real_{k-1}) and out of it
 *                    (real_{k+1} - real_k). SIGNED: swapping real and arm
 *                    flips it, which is how a swap is caught when the
 *                    sign-free map cannot see one
 *   ruler            the real guess's own change, ||real_k - real_{k-1}|| /
 *                    ||real_{k-1}|| into the step and ||real_{k+1} - real_k|| /
 *                    ||real_k|| out of it, so an arm's size has a scale
 *   latentRgb        ComfyUI's own LTXAV preview map (lib/lab/viz/ltxav-latent-rgb.ts),
 *                    a DEPICTION of a latent, never a decode
 *
 * Every sum is accumulated in float64 from the float32 (or f16/bf16) tensors.
 * `prismDerivationSelftest` checks each quantity against a synthetic known
 * answer, and the server refuses to derive anything while it fails
 * (lib/lab/lab-prism-derive-server.ts). The independent numpy reference is
 * scripts/lab-prism-derive-reference.py; tests/lab-prism-derive.test.mjs holds
 * this module equal to it on a committed fixture, and the real Run 2245e3ae's
 * known answer is reproduced by scripts/lab-prism-derive-known-answer.mjs.
 */

export const PRISM_DERIVATION_VERSION = "prism-derivation/v1" as const;

// ---------------------------------------------------------------- tensors

export type PrismDtype = "F32" | "F16" | "BF16";

export interface PrismTensor {
  readonly dtype: PrismDtype;
  readonly shape: readonly number[];
  /** Values widened to float32 (f16 and bf16 exactly; they are subsets of it). */
  readonly data: Float32Array;
}

export class PrismTensorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrismTensorError";
  }
}

const DTYPE_BYTES: Readonly<Record<PrismDtype, number>> = Object.freeze({ F32: 4, F16: 2, BF16: 2 });
const MAX_HEADER_BYTES = 16 * 1024 * 1024;

function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exponent = (h >> 10) & 0x1f;
  const fraction = h & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/**
 * Parse a safetensors file (8-byte little-endian header length, JSON header,
 * then the data). Refuses anything it cannot read exactly: an oversized or
 * malformed header, an unknown dtype, a tensor whose byte range is not its
 * shape times its dtype, or a range outside the file.
 */
export function parseSafetensors(bytes: Uint8Array): ReadonlyMap<string, PrismTensor> {
  if (bytes.byteLength < 8) throw new PrismTensorError("not a safetensors file: shorter than its header length");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerBytes = Number(view.getBigUint64(0, true));
  if (!Number.isSafeInteger(headerBytes) || headerBytes <= 0 || headerBytes > MAX_HEADER_BYTES || 8 + headerBytes > bytes.byteLength) {
    throw new PrismTensorError("not a safetensors file: its header length is out of range");
  }
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(8, 8 + headerBytes)));
  } catch {
    throw new PrismTensorError("not a safetensors file: its header is not JSON");
  }
  if (!header || typeof header !== "object" || Array.isArray(header)) throw new PrismTensorError("not a safetensors file: its header is not an object");
  const dataStart = 8 + headerBytes;
  const dataBytes = bytes.byteLength - dataStart;
  const out = new Map<string, PrismTensor>();
  for (const [name, entry] of Object.entries(header as Record<string, unknown>)) {
    if (name === "__metadata__") continue;
    const record = entry as { dtype?: unknown; shape?: unknown; data_offsets?: unknown } | null;
    const dtype = record?.dtype;
    if (dtype !== "F32" && dtype !== "F16" && dtype !== "BF16") throw new PrismTensorError(`${name}: dtype ${JSON.stringify(dtype)} is not F32, F16 or BF16`);
    const shape = record?.shape;
    if (!Array.isArray(shape) || !shape.every((d) => Number.isSafeInteger(d) && d >= 0)) throw new PrismTensorError(`${name}: shape is not a list of sizes`);
    const offsets = record?.data_offsets;
    if (!Array.isArray(offsets) || offsets.length !== 2 || !offsets.every((o) => Number.isSafeInteger(o) && o >= 0)) throw new PrismTensorError(`${name}: data_offsets is not [begin, end]`);
    const [begin, end] = offsets as [number, number];
    const count = (shape as number[]).reduce((product, d) => product * d, 1);
    if (end < begin || end > dataBytes) throw new PrismTensorError(`${name}: its bytes lie outside the file`);
    if (end - begin !== count * DTYPE_BYTES[dtype]) throw new PrismTensorError(`${name}: ${end - begin} bytes is not ${JSON.stringify(shape)} of ${dtype}`);
    const data = new Float32Array(count);
    const at = dataStart + begin;
    if (dtype === "F32") {
      for (let i = 0; i < count; i += 1) data[i] = view.getFloat32(at + 4 * i, true);
    } else if (dtype === "BF16") {
      const scratch = new DataView(new ArrayBuffer(4));
      for (let i = 0; i < count; i += 1) {
        scratch.setUint32(0, view.getUint16(at + 2 * i, true) << 16, true);
        data[i] = scratch.getFloat32(0, true);
      }
    } else {
      for (let i = 0; i < count; i += 1) data[i] = halfToFloat(view.getUint16(at + 2 * i, true));
    }
    out.set(name, Object.freeze({ dtype, shape: Object.freeze([...(shape as number[])]), data }));
  }
  return out;
}

/** One video latent without its batch axis: channels x latent frames x height x width, channel-major. */
export interface VideoLatent {
  readonly channels: number;
  readonly frames: number;
  readonly height: number;
  readonly width: number;
  readonly data: Float32Array;
}

export function asVideoLatent(tensor: PrismTensor, what = "the video latent"): VideoLatent {
  const [batch, channels, frames, height, width] = tensor.shape;
  if (tensor.shape.length !== 5 || batch !== 1) throw new PrismTensorError(`${what} is ${JSON.stringify(tensor.shape)}, not [1, channels, frames, height, width]`);
  return Object.freeze({ channels, frames, height, width, data: tensor.data });
}

function assertSameGeometry(a: VideoLatent, b: VideoLatent, what: string): void {
  if (a.channels !== b.channels || a.frames !== b.frames || a.height !== b.height || a.width !== b.width) {
    throw new PrismTensorError(`${what}: [${a.channels},${a.frames},${a.height},${a.width}] against [${b.channels},${b.frames},${b.height},${b.width}]`);
  }
}

// ---------------------------------------------------------------- arithmetic

function norm(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
  return Math.sqrt(sum);
}

/** ||to - from|| / ||from||, float64 throughout; null when `from` is all zeros. */
export function relativeChange(from: Float32Array, to: Float32Array): number | null {
  if (from.length !== to.length) throw new PrismTensorError(`relative change of ${from.length} against ${to.length} values`);
  let delta = 0;
  let base = 0;
  for (let i = 0; i < from.length; i += 1) {
    const d = to[i] - from[i];
    delta += d * d;
    base += from[i] * from[i];
  }
  return base > 0 ? Math.sqrt(delta) / Math.sqrt(base) : null;
}

/** Per token (t, h, w): the norm over channels. Length frames x height x width. */
export function tokenNorms(latent: VideoLatent): Float64Array {
  const tokens = latent.frames * latent.height * latent.width;
  const out = new Float64Array(tokens);
  for (let c = 0; c < latent.channels; c += 1) {
    const base = c * tokens;
    for (let n = 0; n < tokens; n += 1) {
      const v = latent.data[base + n];
      out[n] += v * v;
    }
  }
  for (let n = 0; n < tokens; n += 1) out[n] = Math.sqrt(out[n]);
  return out;
}

/** Per token: ||b - a|| over channels. SIGN-FREE: the same bits whichever tensor comes first. */
export function tokenDeltaNorms(a: VideoLatent, b: VideoLatent): Float64Array {
  assertSameGeometry(a, b, "token delta");
  const tokens = a.frames * a.height * a.width;
  const out = new Float64Array(tokens);
  for (let c = 0; c < a.channels; c += 1) {
    const base = c * tokens;
    for (let n = 0; n < tokens; n += 1) {
      const d = b.data[base + n] - a.data[base + n];
      out[n] += d * d;
    }
  }
  for (let n = 0; n < tokens; n += 1) out[n] = Math.sqrt(out[n]);
  return out;
}

export function medianOf(values: ArrayLike<number>): number {
  if (values.length === 0) return Number.NaN;
  const sorted = Float64Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The q-quantile (0..1) by linear interpolation between order statistics, numpy's default. */
export function quantileOf(values: ArrayLike<number>, q: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = Float64Array.from(values).sort();
  const position = (sorted.length - 1) * Math.min(1, Math.max(0, q));
  const low = Math.floor(position);
  const high = Math.min(sorted.length - 1, low + 1);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

/** Per latent frame t: ||arm - real|| / ||real|| over that frame's channels and tokens. */
export function perLatentFrameRelative(real: VideoLatent, arm: VideoLatent): number[] {
  assertSameGeometry(real, arm, "per-frame delta");
  const plane = real.height * real.width;
  const tokens = real.frames * plane;
  const delta = new Float64Array(real.frames);
  const base = new Float64Array(real.frames);
  for (let c = 0; c < real.channels; c += 1) {
    for (let t = 0; t < real.frames; t += 1) {
      const start = c * tokens + t * plane;
      for (let p = 0; p < plane; p += 1) {
        const r = real.data[start + p];
        const d = arm.data[start + p] - r;
        delta[t] += d * d;
        base[t] += r * r;
      }
    }
  }
  return Array.from(delta, (d, t) => (base[t] > 0 ? Math.sqrt(d) / Math.sqrt(base[t]) : Number.NaN));
}

export interface ChannelConstantShare {
  /** ||C|| / ||arm - real||, C each channel's mean delta over every token. */
  readonly normShare: number;
  /** normShare squared: the fraction of the delta's energy that is a per-channel constant. */
  readonly energyShare: number;
}

export function channelConstantShare(real: VideoLatent, arm: VideoLatent): ChannelConstantShare | null {
  assertSameGeometry(real, arm, "channel-constant share");
  const tokens = real.frames * real.height * real.width;
  let total = 0;
  let constant = 0;
  for (let c = 0; c < real.channels; c += 1) {
    const start = c * tokens;
    let sum = 0;
    for (let n = 0; n < tokens; n += 1) {
      const d = arm.data[start + n] - real.data[start + n];
      sum += d;
      total += d * d;
    }
    const mean = sum / tokens;
    constant += mean * mean * tokens;
  }
  if (total <= 0) return null;
  const energyShare = Math.min(1, constant / total);
  return { normShare: Math.sqrt(energyShare), energyShare };
}

/**
 * cos(arm - real, to - from): SIGNED. With (from, to) the real guess's own
 * move, negative means the arm's guess sits back along that move (the input
 * the arm removed carried part of the step), positive that it runs ahead.
 * Null when either vector is zero.
 */
export function directionCosine(real: VideoLatent, arm: VideoLatent, from: VideoLatent, to: VideoLatent): number | null {
  assertSameGeometry(real, arm, "direction");
  assertSameGeometry(from, to, "direction's step");
  assertSameGeometry(real, from, "direction against the step");
  let dot = 0;
  let deltaEnergy = 0;
  let stepEnergy = 0;
  for (let i = 0; i < real.data.length; i += 1) {
    const d = arm.data[i] - real.data[i];
    const s = to.data[i] - from.data[i];
    dot += d * s;
    deltaEnergy += d * d;
    stepEnergy += s * s;
  }
  if (deltaEnergy <= 0 || stepEnergy <= 0) return null;
  return dot / (Math.sqrt(deltaEnergy) * Math.sqrt(stepEnergy));
}

export interface PrismTokenMap {
  /** The divisor: the median over tokens of ||real|| over channels. */
  readonly scale: number;
  readonly frames: number;
  readonly height: number;
  readonly width: number;
  /** frames x height x width, row-major (t, then h, then w). */
  readonly values: Float32Array;
  readonly max: number;
  readonly median: number;
  readonly p995: number;
  /** The share of the delta's energy held by the top tenth of tokens. */
  readonly top10EnergyShare: number;
}

export function tokenDeltaMap(real: VideoLatent, arm: VideoLatent): PrismTokenMap {
  const numerator = tokenDeltaNorms(real, arm);
  const scale = medianOf(tokenNorms(real));
  const values = new Float32Array(numerator.length);
  let max = 0;
  for (let n = 0; n < numerator.length; n += 1) {
    const v = scale > 0 ? numerator[n] / scale : 0;
    values[n] = v;
    if (v > max) max = v;
  }
  const energies = Float64Array.from(numerator, (v) => v * v).sort().reverse();
  const top = Math.max(1, Math.floor(energies.length / 10));
  let topSum = 0;
  let allSum = 0;
  for (let n = 0; n < energies.length; n += 1) {
    allSum += energies[n];
    if (n < top) topSum += energies[n];
  }
  return {
    scale,
    frames: real.frames,
    height: real.height,
    width: real.width,
    values,
    max: scale > 0 ? max : 0,
    median: scale > 0 ? medianOf(numerator) / scale : 0,
    p995: scale > 0 ? quantileOf(numerator, 0.995) / scale : 0,
    top10EnergyShare: allSum > 0 ? topSum / allSum : 0,
  };
}

export interface PrismArmStepInput {
  readonly real: VideoLatent;
  readonly arm: VideoLatent;
  readonly realAudio?: Float32Array | null;
  readonly armAudio?: Float32Array | null;
  /** The real guess one step earlier in the same stage (null at a stage's first step). */
  readonly previousReal?: VideoLatent | null;
  /** The real guess one step later in the same stage (null at a stage's last step). */
  readonly nextReal?: VideoLatent | null;
}

export interface PrismArmStep {
  readonly relL2: number | null;
  readonly perLatentFrame: readonly number[];
  readonly audioRel: number | null;
  readonly channelConstant: ChannelConstantShare | null;
  readonly map: PrismTokenMap;
  readonly direction: { readonly intoStep: number | null; readonly outOfStep: number | null };
}

export function deriveArmStep(input: PrismArmStepInput): PrismArmStep {
  const { real, arm } = input;
  assertSameGeometry(real, arm, "arm against real");
  const audioRel = input.realAudio && input.armAudio ? relativeChange(input.realAudio, input.armAudio) : null;
  return {
    relL2: relativeChange(real.data, arm.data),
    perLatentFrame: perLatentFrameRelative(real, arm),
    audioRel,
    channelConstant: channelConstantShare(real, arm),
    map: tokenDeltaMap(real, arm),
    direction: {
      intoStep: input.previousReal ? directionCosine(real, arm, input.previousReal, real) : null,
      outOfStep: input.nextReal ? directionCosine(real, arm, real, input.nextReal) : null,
    },
  };
}

export interface PrismRealRuler {
  /** ||real_k - real_{k-1}|| / ||real_{k-1}||; null at a stage's first step. */
  readonly intoStep: number | null;
  /** ||real_{k+1} - real_k|| / ||real_k||; null at a stage's last step. */
  readonly outOfStep: number | null;
}

export function realStepRuler(previous: VideoLatent | null, current: VideoLatent, next: VideoLatent | null): PrismRealRuler {
  return {
    intoStep: previous ? relativeChange(previous.data, current.data) : null,
    outOfStep: next ? relativeChange(current.data, next.data) : null,
  };
}

/**
 * ComfyUI's Latent2RGB preview of every latent frame: RGB = latent . factors
 * + bias, then (v + 1) / 2 clamped to 0..1, times 255, truncated to a byte
 * (latent_preview.py:16-27, 60-75). frames x height x width x 3, row-major.
 */
export function latentRgb(
  latent: VideoLatent,
  factors: readonly (readonly [number, number, number])[] = LTXAV_LATENT_RGB_FACTORS,
  bias: readonly [number, number, number] = LTXAV_LATENT_RGB_BIAS,
): Uint8Array {
  if (factors.length !== latent.channels) throw new PrismTensorError(`the preview table has ${factors.length} rows for ${latent.channels} latent channels`);
  const tokens = latent.frames * latent.height * latent.width;
  const acc = new Float64Array(tokens * 3);
  for (let n = 0; n < tokens; n += 1) {
    acc[3 * n] = bias[0];
    acc[3 * n + 1] = bias[1];
    acc[3 * n + 2] = bias[2];
  }
  for (let c = 0; c < latent.channels; c += 1) {
    const [fr, fg, fb] = factors[c];
    const start = c * tokens;
    for (let n = 0; n < tokens; n += 1) {
      const v = latent.data[start + n];
      acc[3 * n] += v * fr;
      acc[3 * n + 1] += v * fg;
      acc[3 * n + 2] += v * fb;
    }
  }
  const out = new Uint8Array(tokens * 3);
  for (let i = 0; i < acc.length; i += 1) out[i] = Math.trunc(Math.min(1, Math.max(0, (acc[i] + 1) / 2)) * 255);
  return out;
}

// ---------------------------------------------------------------- selftest

/** The functions the selftest checks; a test may hand it a broken one to watch it fail. */
export interface PrismDerivationImpl {
  readonly deriveArmStep: typeof deriveArmStep;
  readonly realStepRuler: typeof realStepRuler;
  readonly tokenDeltaNorms: typeof tokenDeltaNorms;
  readonly directionCosine: typeof directionCosine;
  readonly latentRgb: typeof latentRgb;
}

export const PRISM_DERIVATION_IMPL: PrismDerivationImpl = Object.freeze({ deriveArmStep, realStepRuler, tokenDeltaNorms, directionCosine, latentRgb });

export interface PrismSelftestCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface PrismSelftest {
  readonly ok: boolean;
  readonly version: typeof PRISM_DERIVATION_VERSION;
  readonly checks: readonly PrismSelftestCheck[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function syntheticLatent(seed: number, channels = 128, frames = 3, height = 4, width = 5): VideoLatent {
  const random = mulberry32(seed);
  const data = new Float32Array(channels * frames * height * width);
  for (let i = 0; i < data.length; i += 1) data[i] = random() * 2 - 1;
  return { channels, frames, height, width, data };
}

function mapLatent(latent: VideoLatent, f: (value: number, index: number) => number): VideoLatent {
  return { ...latent, data: Float32Array.from(latent.data, f) };
}

const close = (a: number | null | undefined, b: number, tolerance = 1e-6): boolean => typeof a === "number" && Math.abs(a - b) <= tolerance;

/**
 * Each quantity against a synthetic answer known by construction. Runs in a
 * few milliseconds; the server runs it once per process and refuses to derive
 * while any check fails. Nothing here reads a file.
 */
export function prismDerivationSelftest(impl: PrismDerivationImpl = PRISM_DERIVATION_IMPL): PrismSelftest {
  const checks: PrismSelftestCheck[] = [];
  const check = (name: string, run: () => string | null) => {
    let failure: string | null;
    try {
      failure = run();
    } catch (error) {
      failure = `threw: ${error instanceof Error ? error.message : String(error)}`;
    }
    checks.push({ name, ok: failure === null, detail: failure ?? "held" });
  };
  const real = syntheticLatent(1);
  const previous = syntheticLatent(2);
  const next = syntheticLatent(3);
  const tokens = real.frames * real.height * real.width;
  const audio = Float32Array.from({ length: 48 }, (_, i) => Math.sin(i + 1));

  check("identity: an arm equal to the real prediction changes nothing", () => {
    const step = impl.deriveArmStep({ real, arm: real, realAudio: audio, armAudio: audio });
    if (step.relL2 !== 0) return `relL2 ${step.relL2}, not 0`;
    if (step.audioRel !== 0) return `audioRel ${step.audioRel}, not 0`;
    if (step.map.values.some((v) => v !== 0)) return "a token moved";
    if (step.perLatentFrame.some((v) => v !== 0)) return "a latent frame moved";
    return null;
  });

  check("gain: an arm 1.1x the real prediction is 0.1 everywhere, measured against the REAL", () => {
    const arm = mapLatent(real, (v) => v * 1.1);
    const step = impl.deriveArmStep({ real, arm, realAudio: audio, armAudio: Float32Array.from(audio, (v) => v * 1.2) });
    if (!close(step.relL2, 0.1)) return `relL2 ${step.relL2}, not 0.1`;
    if (!step.perLatentFrame.every((v) => close(v, 0.1))) return `per latent frame ${step.perLatentFrame.join(", ")}, not 0.1`;
    if (!close(step.map.median, 0.1)) return `map median ${step.map.median}, not 0.1 (the map is divided by the median REAL token norm)`;
    if (!close(step.audioRel, 0.2)) return `audioRel ${step.audioRel}, not 0.2`;
    return null;
  });

  check("one token: a change at one token maps to that token alone, sized against the median real token", () => {
    const target = 7;
    const bump = Float64Array.from({ length: real.channels }, (_, c) => (c % 3) - 1);
    const arm = mapLatent(real, (v, i) => (i % tokens === target ? v + bump[Math.floor(i / tokens)] : v));
    const step = impl.deriveArmStep({ real, arm });
    const expected = Math.hypot(...bump) / medianOf(tokenNorms(real));
    for (let n = 0; n < tokens; n += 1) {
      if (n === target && !close(step.map.values[n], expected, 1e-5)) return `token ${n} is ${step.map.values[n]}, not ${expected}`;
      if (n !== target && step.map.values[n] !== 0) return `token ${n} moved`;
    }
    if (!close(step.map.top10EnergyShare, 1)) return `top-tenth energy share ${step.map.top10EnergyShare}, not 1`;
    return null;
  });

  check("grade: a constant per channel is all channel-constant; zero-mean structure is none", () => {
    const graded = mapLatent(real, (v, i) => v + ((Math.floor(i / tokens) % 5) - 2) * 0.01);
    const share = impl.deriveArmStep({ real, arm: graded }).channelConstant;
    if (!close(share?.normShare, 1) || !close(share?.energyShare, 1)) return `graded share ${JSON.stringify(share)}, not 1`;
    const structured = mapLatent(real, (v, i) => v + (i % 2 === 0 ? 0.01 : -0.01));
    const none = impl.deriveArmStep({ real, arm: structured }).channelConstant;
    if (!close(none?.normShare, 0) || !close(none?.energyShare, 0)) return `structured share ${JSON.stringify(none)}, not 0`;
    return null;
  });

  check("swap: exchanging real and arm leaves the sign-free delta bit-identical and flips the direction", () => {
    const arm = syntheticLatent(4);
    const forward = impl.tokenDeltaNorms(real, arm);
    const backward = impl.tokenDeltaNorms(arm, real);
    for (let n = 0; n < forward.length; n += 1) if (!Object.is(forward[n], backward[n])) return `token ${n}: ${forward[n]} against ${backward[n]}`;
    const along = impl.directionCosine(real, arm, previous, real);
    const swapped = impl.directionCosine(arm, real, previous, real);
    if (along === null || swapped === null || along === 0) return `direction ${along} / ${swapped}`;
    if (!close(along, -swapped, 1e-12)) return `direction ${along} did not flip (${swapped})`;
    return null;
  });

  check("direction: an arm pulled back along the real step reads -1, one pushed ahead reads +1", () => {
    const back = mapLatent(real, (v, i) => v - 0.5 * (v - previous.data[i]));
    const ahead = mapLatent(real, (v, i) => v + 0.5 * (next.data[i] - v));
    const pulled = impl.deriveArmStep({ real, arm: back, previousReal: previous, nextReal: next }).direction.intoStep;
    const pushed = impl.deriveArmStep({ real, arm: ahead, previousReal: previous, nextReal: next }).direction.outOfStep;
    if (!close(pulled, -1, 1e-5)) return `into-step ${pulled}, not -1`;
    if (!close(pushed, 1, 1e-5)) return `out-of-step ${pushed}, not +1`;
    return null;
  });

  check("ruler: the real guess doubling reads 1 into the step; tripling from there reads 0.5 out of it", () => {
    const half = mapLatent(real, (v) => v / 2);
    const threeHalves = mapLatent(real, (v) => v * 1.5);
    const ruler = impl.realStepRuler(half, real, threeHalves);
    if (!close(ruler.intoStep, 1)) return `into ${ruler.intoStep}, not 1 (divided by the EARLIER guess)`;
    if (!close(ruler.outOfStep, 0.5)) return `out of ${ruler.outOfStep}, not 0.5`;
    const edge = impl.realStepRuler(null, real, null);
    if (edge.intoStep !== null || edge.outOfStep !== null) return "a stage edge measured a step that is not there";
    return null;
  });

  check("depiction: one channel lit is that channel's row plus the bias, halved, scaled and truncated", () => {
    const channel = 6;
    const lit: VideoLatent = { channels: 128, frames: 1, height: 1, width: 2, data: new Float32Array(256) };
    lit.data[channel * 2] = 0.7;
    const rgb = impl.latentRgb(lit);
    for (let k = 0; k < 3; k += 1) {
      /* The latent holds float32: 0.7 is stored as fround(0.7). Channel 6 lands R at 79.9, so rounding (80) is told from truncation (79). */
      const on = Math.trunc(Math.min(1, Math.max(0, (LTXAV_LATENT_RGB_BIAS[k] + Math.fround(0.7) * LTXAV_LATENT_RGB_FACTORS[channel][k] + 1) / 2)) * 255);
      const off = Math.trunc(Math.min(1, Math.max(0, (LTXAV_LATENT_RGB_BIAS[k] + 1) / 2)) * 255);
      if (rgb[k] !== on) return `lit pixel channel ${k}: ${rgb[k]}, not ${on}`;
      if (rgb[3 + k] !== off) return `dark pixel channel ${k}: ${rgb[3 + k]}, not ${off}`;
    }
    const bright: VideoLatent = { channels: 128, frames: 1, height: 1, width: 1, data: new Float32Array(128).fill(1000) };
    if (Array.from(impl.latentRgb(bright)).some((v) => v !== 0 && v !== 255)) return "a value past the clamp was not clamped";
    return null;
  });

  return { ok: checks.every((entry) => entry.ok), version: PRISM_DERIVATION_VERSION, checks };
}
