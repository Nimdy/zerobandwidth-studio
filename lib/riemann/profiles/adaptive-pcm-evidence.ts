/**
 * THE CURRENT MEASURED EVIDENCE FOR adaptive-pcm/v1 (browser-safe; display only).
 *
 * Source: the fresh held-out H-CMP-3 qualification (P16-T05, run 978d9206; docs/riemann/research/
 * P16-T05-result-2026-12-01.md). It supersedes, as CURRENT evidence, the H-CMP-2 development figure of "about 12x zstd"
 * encode cost and the statement that FLAC was not compared. Those remain true of H-CMP-2 and stay frozen in the
 * profile's caveats (lib/riemann/profiles/adaptive-pcm.ts) and in every admission that acknowledged them; nothing
 * here edits a qualification record.
 */
export const ADAPTIVE_PCM_CURRENT_EVIDENCE = Object.freeze({
  hypothesisId: "H-CMP-3",
  runId: "978d9206",
  files: 11,
  corpus: "fresh held-out PCM (30 s decoded-MP3 music excerpts, s16 stereo 48 kHz), not original masters",
  /** Σ adaptive ÷ Σ zstd/v1@3 bytes; every file smaller. */
  sizeVsZstd3: 0.756,
  filesSmaller: 11,
  /** Total time ÷ zstd/v1@3, with the native sample kernel (linux/arm64) and with the TypeScript reference. */
  encodeVsZstd3Native: 1.8,
  decodeVsZstd3Native: 1.5,
  encodeVsZstd3Reference: 7.2,
  decodeVsZstd3Reference: 3.4,
  /** Σ adaptive ÷ Σ FLAC bytes (FLAC is smaller on every file); FLAC is slower (separate-process timing). */
  sizeVsFlac5: 1.205,
  sizeVsFlac8: 1.275,
});

export function adaptivePcmEvidenceSentence(): string {
  const e = ADAPTIVE_PCM_CURRENT_EVIDENCE;
  return `Current evidence, ${e.hypothesisId} (run ${e.runId}, ${e.files} ${e.corpus}): ${e.sizeVsZstd3} of zstd L3's size, smaller on ${e.filesSmaller} of ${e.files}; encoding costs about ${e.encodeVsZstd3Native}× and decoding ${e.decodeVsZstd3Native}× zstd L3 with the native kernel (${e.encodeVsZstd3Reference}× and ${e.decodeVsZstd3Reference}× without it). FLAC is smaller (this profile is ${e.sizeVsFlac5}× FLAC level 5's size) but slower.`;
}
