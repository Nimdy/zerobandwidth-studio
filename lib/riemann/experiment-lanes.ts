/**
 * Which research lanes have a measurement harness the worker can run, and which fixture generators the server offers.
 * Pure data over the frozen hypotheses (research/hypotheses.ts), their frozen protocols and the P03 generator
 * registry; no I/O.
 *
 * Two kinds of lane:
 *  - "dataset-arms" (H-CMP-1, H-CMP-2, H-CMP-3): matched arms over a frozen dataset revision the operator chooses, run by
 *    scripts/riemann/providers/bench-provider.mjs.
 *  - "frozen-protocol" (H-ARITH-1, H-PRIM-1: arith-provider.mjs; H-SPEC-1: spectral-provider.mjs): the grid, sample,
 *    bands, families and verdict rule are frozen in the research module's protocol; a request chooses only the purpose
 *    (development or qualification), a seed and a budget profile.
 * Every other lane reports exactly why it is not offered; a registry entry alone never makes one selectable.
 */
import { parseArmId, parseKernelArmId } from "./benchmarks/arms";
import { H_CMP_2_ARMS, H_CMP_2_RULE } from "./benchmarks/h-cmp-2";
import { H_CMP_3_ARMS, H_CMP_3_RULE } from "./benchmarks/h-cmp-3-rule";
import { BENCH_MODULE_VERSION } from "./benchmarks/provenance";
import { GENERATOR_MAX_LENGTH, listGenerators } from "./datasets/generators";
import { HYPOTHESES, hypothesis } from "./research/hypotheses";
import { H_ARITH_1_PROTOCOL } from "./research/arith/protocol";
import { H_PRIM_1_PROTOCOL } from "./research/primality/protocol";
import { H_SPEC_1_PROTOCOL } from "./research/spectral/protocol";
import { H_APR_1_PROTOCOL, H_GAP_1_PROTOCOL, H_NQR_1_PROTOCOL } from "./research/consequences/protocol";
import { OFFLINE_RECORDS, offlineReason } from "./research/h-crypto-2";
import { MiB } from "./limits";

export type LaneKind = "dataset-arms" | "frozen-protocol";
export type ResearchProviderKind = "bench" | "arith" | "spectral";

export interface LaneProtocolSummary {
  readonly summary: string;
  readonly developmentScope: string;
  readonly heldOutScope: string;
}

export interface LaneHarness {
  readonly hypothesisId: string;
  readonly kind: LaneKind;
  /** The harness identity frozen into every configuration of this lane. */
  readonly harness: string;
  readonly provider: ResearchProviderKind;
  readonly allowsArm: (armId: string) => boolean;
  readonly protocol: LaneProtocolSummary;
  /** The research module's frozen protocol record (null for dataset-arms: the dataset revision is the protocol). */
  readonly frozenProtocol: Readonly<Record<string, unknown>> | null;
  /** Whether the lane's arms need this runtime's zlib Zstd. */
  readonly needsZstd: boolean;
}

/** The provider releases these lanes run with (their report schemas and identities are the providers'). */
export const ARITH_PROVIDER_VERSION = "riemann-arith-provider/1.0.0";
export const SPECTRAL_PROVIDER_VERSION = "riemann-spectral-provider/1.0.0";
export const ZETA_PROVIDER_VERSION = "riemann-zeta-provider/1.0.0";

const noArms = () => false;

/**
 * The harness identity of a CUSTOM research revision over dataset arms (custom-research-server.ts): the same benchmark
 * harness, any registered production or research arm (never a kernel arm), chosen by the operator. Frozen into each
 * such configuration; a change of the benchmark module makes old custom revisions refuse at admission, as for H-CMP-*.
 */
export const CUSTOM_BENCH_HARNESS = `${BENCH_MODULE_VERSION}+custom-arms/v1`;

const HARNESSES: readonly LaneHarness[] = [
  {
    hypothesisId: "H-CMP-1",
    kind: "dataset-arms",
    harness: BENCH_MODULE_VERSION,
    provider: "bench",
    // The matched controls (raw/v1, zstd/v1@1|3|9) and the registered research transforms over zstd/v1.
    allowsArm: (armId) => parseArmId(armId) !== null,
    protocol: {
      summary: "Matched arms (raw/v1, zstd/v1 at levels 1, 3 and 9, and the registered reversible transforms before Zstd) over a frozen dataset revision you choose; complete delivered bytes per family, with byte-exact restoration of every file.",
      developmentScope: "Development: the revision's train and development entries; held_out is never read.",
      heldOutScope: "Qualification: the revision's held_out entries only, each access recorded on its manifest's ledger.",
    },
    frozenProtocol: null,
    needsZstd: true,
  },
  {
    // P07-T05/T06 (added 2026-12-01, additive): the same benchmark harness, restricted to H-CMP-2's frozen arm set.
    hypothesisId: "H-CMP-2",
    kind: "dataset-arms",
    harness: `${BENCH_MODULE_VERSION}+h-cmp-2-arms/v1`,
    provider: "bench",
    allowsArm: (armId) => H_CMP_2_ARMS.includes(armId) && parseArmId(armId) !== null,
    protocol: {
      summary: `Budgeted per-file adaptive selection (${H_CMP_2_RULE.candidateArm}) against ${H_CMP_2_RULE.baselineArm}, every selectable candidate as a fixed arm, and matched ablations, over a frozen dataset revision you choose. Decision: bytes-weighted aggregate ≤ ${H_CMP_2_RULE.aggregateMaxPercent}% of ${H_CMP_2_RULE.baselineArm} AND every file within max(1%, ${H_CMP_2_RULE.perFileAbsoluteAllowanceBytes} bytes) of it, on held-out ${H_CMP_2_RULE.family} files.`,
      developmentScope: "Development: the revision's train and development entries; held_out is never read.",
      heldOutScope: `Qualification: the revision's held_out entries only (at least ${H_CMP_2_RULE.minFiles} ${H_CMP_2_RULE.family} files never read by any earlier run), each access recorded on its manifest's ledger.`,
    },
    frozenProtocol: null,
    needsZstd: true,
  },
  {
    // P16-T05 (added 2026-12-01, additive): the same harness, restricted to H-CMP-3's frozen arm set, which is the only
    // lane that admits a kernel arm (the native sample kernel inside the adaptive-pcm/v1 arm, byte-identical or failed).
    hypothesisId: "H-CMP-3",
    kind: "dataset-arms",
    harness: `${BENCH_MODULE_VERSION}+h-cmp-3-arms/v1`,
    provider: "bench",
    allowsArm: (armId) => H_CMP_3_ARMS.includes(armId) && (parseArmId(armId) !== null || parseKernelArmId(armId) !== null),
    protocol: {
      summary: `Fresh held-out replication of H-CMP-2's size rule (${H_CMP_3_RULE.candidateArm} against ${H_CMP_3_RULE.baselineArm}) and a latency claim for the native sample kernel inside the same arm (${H_CMP_3_RULE.kernelArm}): every native artifact byte-identical to the TypeScript reference's, Σ native encode medians ≤ ${H_CMP_3_RULE.latencyAggregateMaxPercent}% of the reference's on its ${Math.round(H_CMP_3_RULE.confidence * 100)}% bootstrap interval, and faster on every file.`,
      developmentScope: "Development: the revision's train and development entries; held_out is never read.",
      heldOutScope: `Qualification: the revision's held_out entries only (at least ${H_CMP_3_RULE.minFiles} ${H_CMP_3_RULE.family} files never read by any earlier run), each access recorded on its manifest's ledger.`,
    },
    frozenProtocol: null,
    needsZstd: true,
  },
  {
    hypothesisId: "H-ARITH-1",
    kind: "frozen-protocol",
    harness: `${ARITH_PROVIDER_VERSION}+${H_ARITH_1_PROTOCOL.protocolId}`,
    provider: "arith",
    allowsArm: noArms,
    protocol: {
      summary: `Certified Schoenfeld enclosures of ψ(x) against an exact prime-power sieve (${H_ARITH_1_PROTOCOL.protocolId}, frozen ${H_ARITH_1_PROTOCOL.frozenAt}): correctness first — every certified interval must contain the exact ψ(x) — then width and cost. Stops at budget or at the first enclosure failure.`,
      developmentScope: `Development: the frozen checkpoints up to x = 10^7 (every integer ${H_ARITH_1_PROTOCOL.denseFrom}–${H_ARITH_1_PROTOCOL.denseTo}, then ${H_ARITH_1_PROTOCOL.pointsPerDecade} per decade, plus out-of-scope probes) and certified real-x block coverage of [73.2, 10^7]. No held-out point is read.`,
      heldOutScope: `Qualification: the frozen held-out sample — ${H_ARITH_1_PROTOCOL.heldOutSampleSize} log-uniform points in (10^7, 10^9] from seed ${H_ARITH_1_PROTOCOL.heldOutSeed}, plus 10^9 — each access recorded on the protocol's held-out ledger.`,
    },
    frozenProtocol: H_ARITH_1_PROTOCOL,
    needsZstd: false,
  },
  {
    hypothesisId: "H-PRIM-1",
    kind: "frozen-protocol",
    harness: `${ARITH_PROVIDER_VERSION}+${H_PRIM_1_PROTOCOL.protocolId}`,
    provider: "arith",
    allowsArm: noArms,
    protocol: {
      summary: `Miller–Bach (all bases below 2·ln²n) against range-proven base sets, a ${H_PRIM_1_PROTOCOL.probabilisticRounds}-round probabilistic test and independently established truth (${H_PRIM_1_PROTOCOL.protocolId}, frozen ${H_PRIM_1_PROTOCOL.frozenAt}); agreement first, then cost per bit length, each method at its own assurance level. Stops at budget or at the first disagreement.`,
      developmentScope: `Development: bit-length bands ${H_PRIM_1_PROTOCOL.developmentBands.join(", ")} × ${H_PRIM_1_PROTOCOL.classes.length} input classes (${H_PRIM_1_PROTOCOL.classes.join(", ")}). No held-out band is read.`,
      heldOutScope: `Qualification: the held-out bands ${H_PRIM_1_PROTOCOL.heldOutBands.join(", ")} × the same classes, each access recorded on the protocol's held-out ledger.`,
    },
    frozenProtocol: H_PRIM_1_PROTOCOL,
    needsZstd: false,
  },
  {
    hypothesisId: "H-SPEC-1",
    kind: "frozen-protocol",
    harness: `${SPECTRAL_PROVIDER_VERSION}+${H_SPEC_1_PROTOCOL.protocolId}`,
    provider: "spectral",
    allowsArm: noArms,
    protocol: {
      summary: `A cosine predictor on the first zeta-zero ordinates against matched DCT, Fourier, LPC, random-frequency, no-predictor and raw-Zstd controls with the same k, block size, ${H_SPEC_1_PROTOCOL.precisionBits}-bit coefficients and Zstd level ${H_SPEC_1_PROTOCOL.zstdLevel} (${H_SPEC_1_PROTOCOL.protocolId}, frozen ${H_SPEC_1_PROTOCOL.frozenAt}); total stream bytes after exact restoration, verdict per family by the frozen rule.`,
      developmentScope: `Development: the declared grid (k ${H_SPEC_1_PROTOCOL.ks.join("/")}, B ${H_SPEC_1_PROTOCOL.blockSizes.join("/")}, f ${H_SPEC_1_PROTOCOL.scales.join("/")}) on ${H_SPEC_1_PROTOCOL.filesPerSplit} synthetic development files per family for ${H_SPEC_1_PROTOCOL.syntheticFamilies.length} families, then selection on development only. No held-out file is read and no verdict is made.`,
      heldOutScope: `Qualification: the same development grid and selection, then ONE held-out pass (${H_SPEC_1_PROTOCOL.filesPerSplit} files per family) at the selected and matched configurations and the frozen verdict, recorded on the protocol's held-out ledger.`,
    },
    frozenProtocol: H_SPEC_1_PROTOCOL,
    needsZstd: true,
  },
  // P08 follow-on experiments (added 2026-12-01, additive): explicit RH/GRH-conditional bounds as certified stops.
  {
    hypothesisId: "H-NQR-1",
    kind: "frozen-protocol",
    harness: `${ARITH_PROVIDER_VERSION}+${H_NQR_1_PROTOCOL.protocolId}`,
    provider: "arith",
    allowsArm: noArms,
    protocol: {
      summary: `The least quadratic non-residue n(q) of each prime q against the GRH-conditional bound (log q)² (Lamzouri–Li–Soundararajan, Cor. 1.1; ${H_NQR_1_PROTOCOL.protocolId}, frozen ${H_NQR_1_PROTOCOL.frozenAt}): correctness first — every n(q) confirmed by Euler's criterion and certified below the bound — then where the search stops relative to it. The bound is a certified stop, not a speedup.`,
      developmentScope: `Development: every prime 5 ≤ q ≤ 10^7, plus ${H_NQR_1_PROTOCOL.samplesPerClassPerBand} primes per class (${H_NQR_1_PROTOCOL.classes.join(", ")}) at ${H_NQR_1_PROTOCOL.developmentBands.join(" and ")} bits. No held-out prime is read.`,
      heldOutScope: `Qualification: ${H_NQR_1_PROTOCOL.samplesPerClassPerBand} primes per class at ${H_NQR_1_PROTOCOL.heldOutBands.join(", ")} bits from the frozen seed, each access recorded on the protocol's held-out ledger.`,
    },
    frozenProtocol: H_NQR_1_PROTOCOL,
    needsZstd: false,
  },
  {
    hypothesisId: "H-GAP-1",
    kind: "frozen-protocol",
    harness: `${ARITH_PROVIDER_VERSION}+${H_GAP_1_PROTOCOL.protocolId}`,
    provider: "arith",
    allowsArm: noArms,
    protocol: {
      summary: `The distance to the next prime against the RH-conditional window (22/25)·√x·log x (Carneiro–Milinovich–Soundararajan, Thm 5) and a window derived here from the strict Schoenfeld bound (${H_GAP_1_PROTOCOL.protocolId}, frozen ${H_GAP_1_PROTOCOL.frozenAt}): every consecutive prime pair of the coverage range and every checkpoint certified inside the windows, then the slack. A window is a certified stop, not a speedup.`,
      developmentScope: "Development: every real x in [4, 10^8] (every consecutive prime pair) and the frozen log-spaced checkpoints. No held-out point is read.",
      heldOutScope: `Qualification: ${H_GAP_1_PROTOCOL.heldOutSampleSize} log-uniform checkpoints in (10^8, 10^14] from the frozen seed plus 10^14, and every real x in (10^12, 10^12 + 10^8], recorded on the protocol's held-out ledger.`,
    },
    frozenProtocol: H_GAP_1_PROTOCOL,
    needsZstd: false,
  },
  {
    hypothesisId: "H-APR-1",
    kind: "frozen-protocol",
    harness: `${ARITH_PROVIDER_VERSION}+${H_APR_1_PROTOCOL.protocolId}`,
    provider: "arith",
    allowsArm: noArms,
    protocol: {
      summary: `The least prime in each progression a (mod q) against the GRH-conditional bound (φ(q)·log q)² (Lamzouri–Li–Soundararajan, Cor. 1.2; ${H_APR_1_PROTOCOL.protocolId}, frozen ${H_APR_1_PROTOCOL.frozenAt}): every least prime exact and certified within the bound, then the slack and the candidates the bound permits against those examined. The bound is a certified stop, not a speedup.`,
      developmentScope: `Development: every modulus 4 ≤ q ≤ ${H_APR_1_PROTOCOL.developmentMaxModulus} with every reduced residue. No held-out modulus is read.`,
      heldOutScope: `Qualification: ${H_APR_1_PROTOCOL.heldOutModuli} log-uniform moduli in (10^3, 10^6] from the frozen seed, up to ${H_APR_1_PROTOCOL.residuesPerHeldOutModulus} residues each, recorded on the protocol's held-out ledger.`,
    },
    frozenProtocol: H_APR_1_PROTOCOL,
    needsZstd: false,
  },
];

const CLOSED: Readonly<Record<string, string>> = {
  "H-CRYPTO-1": "Closed: no construction (P10 disposition, 2026-12-01)",
  // H-CRYPTO-2 (2026-12-03): each outcome was recorded by an offline qualification run on the DGX Spark, or decided
  // before measurement; none has a Lab harness (research/h-crypto-2.ts). The same holds for the problem-first discovery
  // questions H-PQ-1 (recorded), H-MIKE-1 (incomplete, discontinued by the owner) and EF-A (recorded, arithmetic lane).
  ...Object.fromEntries(OFFLINE_RECORDS.map((record) => [record.hypothesisId, offlineReason(record)])),
};

export function laneHarness(hypothesisId: string): LaneHarness | null {
  return HARNESSES.find((h) => h.hypothesisId === hypothesisId) ?? null;
}

/** Why a known hypothesis cannot be admitted (null when its harness exists). */
export function laneRefusal(hypothesisId: string): string | null {
  if (laneHarness(hypothesisId)) return null;
  return CLOSED[hypothesisId] ?? `${hypothesisId} has no measurement harness on this host.`;
}

export interface ExperimentLaneView {
  hypothesisId: string;
  available: boolean;
  reason: string | null;
  kind: LaneKind | null;
  protocol: LaneProtocolSummary | null;
}

/**
 * Every frozen hypothesis with its admission state. `hostReason` is why the host cannot run anything; `zstdReason` is
 * why a lane whose arms need Zstd cannot run on this runtime (null when Zstd is present).
 */
export function experimentLanes(hostAvailable: boolean, hostReason: string | null, zstdReason: string | null = null): ExperimentLaneView[] {
  return HYPOTHESES.map((h) => {
    const harness = laneHarness(h.hypothesisId);
    if (!harness) return { hypothesisId: h.hypothesisId, available: false, reason: laneRefusal(h.hypothesisId), kind: null, protocol: null };
    const zstdMissing = harness.needsZstd && zstdReason !== null;
    const available = hostAvailable && !zstdMissing;
    const reason = available ? null : !hostAvailable ? hostReason : zstdReason;
    return { hypothesisId: h.hypothesisId, available, reason, kind: harness.kind, protocol: { ...harness.protocol } };
  });
}

export { hypothesis };

/** Most zeros one computation may ask for: all lie below t = 10^4, the regime the zeta provider's error analysis states. */
export const ZETA_ZEROS_MAX_COUNT = 10000;

export function computationsCapability(enabled: boolean, reason: string | null): { zetaZeros: { available: boolean; reason: string | null; maxCount: number } } {
  return { zetaZeros: { available: enabled, reason: enabled ? null : reason, maxCount: ZETA_ZEROS_MAX_COUNT } };
}

// ---------------------------------------------------------------------------------------------------------------
// Fixture generators

/** Bound on one server-generated fixture. Generators materialise in memory (GENERATOR_MAX_LENGTH = 64 MiB). */
export const FIXTURE_MAX_BYTES = Math.min(GENERATOR_MAX_LENGTH, 256 * MiB);
/**
 * The already-compressed control writes six times its length parameter of text and compresses it at Zstd level 19,
 * in-process: bounded far lower so one request cannot hold the server for minutes.
 */
const GENERATOR_LIMITS: Readonly<Record<string, number>> = { "zstd-compressed-text": 4 * MiB };

export function fixtureMaxBytes(generatorId: string): number {
  return GENERATOR_LIMITS[generatorId] ?? FIXTURE_MAX_BYTES;
}

export function fixtureGenerators(): { generatorId: string; version: number; family: string; description: string; maxBytes: string }[] {
  return listGenerators().map((g) => ({
    generatorId: g.generatorId, version: g.version, family: g.family, description: g.description, maxBytes: String(fixtureMaxBytes(g.generatorId)),
  }));
}

export function fixtureCapability(enabled: boolean): { available: boolean; generators: number } {
  return { available: enabled, generators: listGenerators().length };
}
