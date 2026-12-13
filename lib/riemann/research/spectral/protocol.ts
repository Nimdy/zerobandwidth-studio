/**
 * Frozen H-SPEC-1 experiment protocol, v1 (2026-12-01). Frozen BEFORE any run. A change to any grid, seed, family,
 * split rule, selection rule or verdict rule is a new protocol version; this record is never edited in place.
 *
 * Fair matching (P09-T04): every predictor in one comparison has the same k (coefficients per block; LPC order k),
 * the same block size B, the same coefficient precision P, the same section rule and the same Zstd level. The zeta and
 * random bases additionally choose a frequency scale f on development only (an advantage the candidate gets and the
 * DCT/Fourier controls do not; it is disclosed, not hidden).
 */

export const H_SPEC_1_PROTOCOL = {
  protocolId: "h-spec-1-protocol/v1",
  hypothesisId: "H-SPEC-1",
  frozenAt: "2026-12-01",
  ks: [4, 8, 16, 32],
  blockSizes: [256, 1024, 4096],
  /** f in ω_j = f·π·k/B·γ_j/γ_k (zeta) and the random control's frequency range (0, f·π·k/B]. */
  scales: [0.5, 1, 2],
  precisionBits: 12,
  zstdLevel: 9,
  zetaOrdinateCount: 32,
  randomBasisDomain: "H-SPEC-1/v1/random-basis",
  seedPrefix: "H-SPEC-1/v1",
  samplesPerFile: 131072,
  filesPerSplit: 3,
  /** Synthetic families; every one is SYNTHETIC and labelled so in every record. */
  syntheticFamilies: ["sines-i16", "tones-drift-i16", "smooth-walk-i16", "noise-i16", "monotone-i32", "sines-i32", "zeta-designed-i16"],
  /**
   * Built FROM the candidate's own basis (k = 8, B = 1024, f = 1): an implementation check that the zeta predictor can
   * exploit the structure it was designed for. Excluded from every verdict.
   */
  designedControls: ["zeta-designed-i16"],
  real: {
    /** Read-only copies of PCM WAV files; typed-payload experiment (samples only), never whole-file. */
    maxFileBytes: 64 * 1024 * 1024,
    /** Planar (channel-major) samples, first maxSamples of them. */
    maxSamples: 1 << 20,
    /** Distinct files (by SHA-256) sorted by digest; even positions → development, odd → held-out. */
    splitRule: "sort distinct files by sha256; even index development, odd index held-out",
    familyByBits: { 16: "real-pcm16", 24: "real-pcm24-as-i32" } as Record<number, string>,
  },
  selectionRule:
    "Per family and basis, on DEVELOPMENT files only: minimise the summed total stream bytes over the declared grid (k, B, and f for zeta/random). Ties: smaller k, then smaller B, then f = 1.",
  heldOutRule:
    "One held-out pass after selection: (a) each basis at its own development-selected configuration; (b) MATCHED: every basis at the zeta basis' development-selected (k, B) for that family (random keeps its own development-selected f at that (k, B)). No choice is made after the held-out pass.",
  verdictRule:
    "Per non-designed family: H-SPEC-1 is supported on that family only if the zeta basis' held-out total bytes are strictly lower than EVERY matched control (dct, fourier, lpc, none, raw-zstd, random). A held-out loss to any matched control is recorded and stops the hypothesis for that protocol version (frozen stopping rule).",
} as const;

export type SpectralSplit = "development" | "held-out";
