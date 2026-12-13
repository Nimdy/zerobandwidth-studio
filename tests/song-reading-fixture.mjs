/**
 * What `lib/qa/song_reader.py --json` prints, for a small song whose answer is
 * known: 120 BPM from 0.25 s (a beat every 0.5 s, a bar every 2 s), 64.25 s
 * long, four sections — an 8-bar intro, 8 bars with drums, a 2-bar sub stop,
 * then 14 bars full — and a two-header tag.
 *
 * Numbers only, shaped exactly like the reader's output so the server's
 * `buildSongReading` is exercised on the real field names.
 */
export function readerOutput(overrides = {}) {
  const beats = [];
  for (let t = 0.25; t <= 64.25 + 1e-9; t += 0.5) beats.push(Math.round(t * 1e4) / 1e4);
  const section = (index, start, end, extra) => ({
    index, start, end, startBar: (start - 0.25) / 2, bars: (end - start) / 2, confidence: index ? 0.8 : 1,
    boundary: null, layers: { drums: false, lowHits: false, sub: false },
    layerCoverage: { drums: 0, lowHits: 0, sub: 0 }, loudnessDb: -20, energy: 0.5, energyRank: index + 1,
    energyLevel: "medium", changes: [], ...extra,
  });
  return {
    ok: true,
    version: 1,
    file: "/x/song.mp3",
    seconds: 64.25,
    tempo: {
      bpm: 120.0, steady: true, worstGridErrorSeconds: 0.004, margin: 10, decidedBy: "range",
      family: 120, foldContrast: 6.1, tagBpm: null, octaveVotes: null,
      octaveCandidates: [
        { bpm: 60.0, backbeat: -0.01, foldContrast: 6.3, inWindow: false, chosen: false },
        { bpm: 120.0, backbeat: 0.052, foldContrast: 6.1, inWindow: true, chosen: true },
        { bpm: 240.0, backbeat: 0.1, foldContrast: 5.1, inWindow: false, chosen: false },
      ],
    },
    grid: { bpm: 120.0, offsetSeconds: 0.25 },
    offsetSeconds: 0.25,
    barSeconds: 2.0,
    beatsPerBar: 4,
    downbeat: { beatIndex: 0, seconds: 0.25, confidence: 0.4, phaseScores: [0.5, 0.1, 0.1, 0.1] },
    beats,
    inferredSpans: [{ start: 0, end: 16.25 }],
    sections: [
      section(0, 0, 16.25, { energyLevel: "low" }),
      section(1, 16.25, 32.25, { layers: { drums: true, lowHits: true, sub: false }, changes: ["drums enter", "low hits enter"],
        suggestedLabel: "Verse 1", labelMatch: 0.71, tagSection: 0 }),
      section(2, 32.25, 36.25, { layers: { drums: true, lowHits: true, sub: false }, confidence: 0.55 }),
      section(3, 36.25, 64.25, { layers: { drums: true, lowHits: true, sub: true }, changes: ["sub enters"],
        energyLevel: "peak", suggestedLabel: "Chorus", labelMatch: 0.42, tagSection: 1 }),
    ],
    layers: {
      hopSeconds: 0.5,
      runs: { drums: [[16.0, 64.25]], lowHits: [[16.0, 64.25]], sub: [[36.0, 64.25]] },
      edges: [],
    },
    descriptors: {
      key: "A#", mode: "major", keyConfidence: 0.8, keyMargin: 0.2, keyAlternate: { key: "F", mode: "major" }, spectralCentroidHz: 400.5, hpr: 2.5,
      stereoWidth: 0.3, stereoCorrelation: 0.8, loudnessDbfs: -16.5, vocals: "not measured",
    },
    tag: {
      present: true, source: "ffmetadata", key: "lyrics-eng", preamble: [],
      sections: [
        { header: "Verse 1", notes: [], lyrics: ["Love is not an empty sky"], declaredBars: null },
        { header: "Chorus", notes: [], lyrics: ["Love has a shape…"], declaredBars: null },
      ],
      declaredBpm: null, declaredBars: null,
    },
    warnings: [],
    ...overrides,
  };
}

export const IDENTITY = {
  ref: { filename: "song_a.mp3", subfolder: "songs/p", type: "output" },
  attachedAt: "2026-09-24T00:00:00.000Z",
  sha256: "a".repeat(64),
  byteLength: 1234,
};
