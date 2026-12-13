/**
 * A small timing helper for the research ML-KEM (H-CRYPTO-2): keyGen, encaps and decaps over N iterations after a
 * warm-up, each call timed on its own with process.hrtime.bigint(). It reports the median and interquartile range in
 * nanoseconds and the key and ciphertext sizes. Server-side, research only: the governed benchmark protocol (machine,
 * load, repetitions) belongs to the caller; this only measures what it is asked to and checks every round trip.
 */
import { decaps, encaps, keyGen, PARAMETER_SETS, type ParameterSetName } from "./mlkem.ts";

export const MEASURE_SCHEMA = "zerobandwidth-riemann-pqc-measure/v1";
/** Quantiles use linear interpolation between order statistics (Hyndman–Fan type 7, numpy's default). */
export const QUANTILE_METHOD = "linear-interpolation-type-7";

export interface TimingSummary {
  samples: number;
  medianNs: number;
  q1Ns: number;
  q3Ns: number;
  iqrNs: number;
  minNs: number;
  maxNs: number;
}

export interface MlKemMeasurement {
  schema: typeof MEASURE_SCHEMA;
  parameterSet: ParameterSetName;
  iterations: number;
  warmup: number;
  quantileMethod: typeof QUANTILE_METHOD;
  keyGen: TimingSummary;
  encaps: TimingSummary;
  decaps: TimingSummary;
  sizes: {
    encapsulationKeyBytes: number;
    decapsulationKeyBytes: number;
    ciphertextBytes: number;
    sharedSecretBytes: number;
  };
  runtime: { node: string; v8: string; openssl: string; platform: string; arch: string };
}

export interface MeasureOptions {
  iterations: number;
  warmup?: number;
}

function quantile(sorted: readonly number[], p: number): number {
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export function summarize(samplesNs: readonly number[]): TimingSummary {
  if (samplesNs.length === 0) throw new RangeError("no samples to summarize");
  const sorted = [...samplesNs].sort((a, b) => a - b);
  const q1Ns = quantile(sorted, 0.25);
  const q3Ns = quantile(sorted, 0.75);
  return {
    samples: sorted.length,
    medianNs: quantile(sorted, 0.5),
    q1Ns,
    q3Ns,
    iqrNs: q3Ns - q1Ns,
    minNs: sorted[0],
    maxNs: sorted[sorted.length - 1],
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Time keyGen, encaps and decaps for one parameter set. Throws if any decapsulated secret disagrees. */
export function measureMlKem(set: ParameterSetName, options: MeasureOptions): MlKemMeasurement {
  const params = PARAMETER_SETS[set];
  if (!params) throw new RangeError(`unknown ML-KEM parameter set ${String(set)}`);
  const iterations = options.iterations;
  const warmup = options.warmup ?? Math.min(10, iterations);
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError("iterations must be a positive integer");
  if (!Number.isInteger(warmup) || warmup < 0) throw new RangeError("warmup must be a non-negative integer");

  const times = { keyGen: [] as number[], encaps: [] as number[], decaps: [] as number[] };
  for (let round = 0; round < warmup + iterations; round += 1) {
    const t0 = process.hrtime.bigint();
    const pair = keyGen(params);
    const t1 = process.hrtime.bigint();
    const sent = encaps(params, pair.ek);
    const t2 = process.hrtime.bigint();
    const received = decaps(params, pair.dk, sent.ciphertext);
    const t3 = process.hrtime.bigint();
    if (!sameBytes(sent.sharedSecret, received)) throw new Error(`${set}: decapsulated secret differs from encapsulated`);
    if (round < warmup) continue;
    times.keyGen.push(Number(t1 - t0));
    times.encaps.push(Number(t2 - t1));
    times.decaps.push(Number(t3 - t2));
  }

  return {
    schema: MEASURE_SCHEMA,
    parameterSet: params.name,
    iterations,
    warmup,
    quantileMethod: QUANTILE_METHOD,
    keyGen: summarize(times.keyGen),
    encaps: summarize(times.encaps),
    decaps: summarize(times.decaps),
    sizes: {
      encapsulationKeyBytes: params.encapsulationKeyBytes,
      decapsulationKeyBytes: params.decapsulationKeyBytes,
      ciphertextBytes: params.ciphertextBytes,
      sharedSecretBytes: params.sharedSecretBytes,
    },
    runtime: {
      node: process.version,
      v8: process.versions.v8,
      openssl: process.versions.openssl,
      platform: process.platform,
      arch: process.arch,
    },
  };
}
