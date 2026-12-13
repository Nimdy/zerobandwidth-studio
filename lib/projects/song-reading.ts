/**
 * THE SONG READING, the pure half: the record, its validation, the artist's
 * overrides and the EFFECTIVE song map that everything downstream reads.
 *
 * `lib/qa/song_reader.py` measures a song — tempo octave, beat grid, downbeat,
 * sections, which layers play in each, and the Suno tag's headers and lyrics.
 * This module is what that measurement becomes once it is stored on
 * `Project.song.reading`, and what an artist's corrections do to it.
 *
 * ## Two layers, and why they are separate
 *
 * `reading` is a MEASUREMENT and is never edited. `readingOverrides` is the
 * artist's layer on top: a boundary moved, a section split or merged, a name, a
 * different tempo octave, the downbeat nudged, or the whole thing locked. A
 * re-measurement of the same audio replaces `reading` and leaves the overrides
 * standing, which is only possible because every override is anchored in
 * SECONDS rather than in section indices: "the boundary near 74.25 s moves to
 * 76.99 s" still means something after a new measurement numbers its sections
 * differently, and "section 5" does not.
 *
 * Overrides carry the sha256 of the audio they were made against. Against
 * different bytes they are STALE and are not applied — the effective map says
 * so rather than quietly moving boundaries on a song they were never about.
 *
 * ## Why a malformed record is ignored, not thrown
 *
 * The record crosses a process boundary (a Python subprocess, then JSON on
 * disk) and is read by every panel that shows the song. One malformed field
 * must not make a project unopenable, so `parseSongReading` returns null for
 * anything it cannot fully vouch for, and every reader treats null as "not
 * read yet".
 *
 * Deliberately in NO hashed snapshot (`Project.song` is in none): a reading
 * changes no pixel, so storing or re-measuring one marks nothing stale.
 */

import type { ComfyRef, ProjectSong } from "./types";

export const SONG_READING_VERSION = 1 as const;
/**
 * The analyser generation this record expects. MUST equal `READER_VERSION` in
 * `lib/qa/song_reader.py` — a test reads both — because the server re-reads a
 * song whose stored reading carries an older analyser version and trusts it
 * otherwise.
 */
export const SONG_READER_ANALYSER_VERSION = 1;
export const SONG_READER_SCRIPT = "lib/qa/song_reader.py" as const;

/** Beats kept on the record; the product's own cap (`MAX_BEAT_GRID_POINTS`). */
const MAX_READING_BEATS = 4096;
const MAX_SECTIONS = 256;
const MAX_TAG_SECTIONS = 128;
const MAX_TAG_LINES = 400;
const MAX_TEXT = 400;

/**
 * What the reader can say is playing. `lowHits` is 90-250 Hz TRANSIENTS — a
 * kick's body or a bass line's notes, which that band cannot tell apart. It
 * was first called "kick" and reported a kick in drumless breaks where the
 * hits were bass notes, which would have told the Director the wrong thing.
 */
export type SongLayer = "drums" | "lowHits" | "sub";
export const SONG_LAYERS: readonly SongLayer[] = ["drums", "lowHits", "sub"];
export const SONG_LAYER_LABELS: Readonly<Record<SongLayer, string>> = {
  drums: "drums", lowHits: "low hits", sub: "sub",
};
export type SongEnergyLevel = "low" | "medium" | "high" | "peak";
export type SongBeatSource = "reading" | "measured" | "typed";
export const SONG_BEAT_SOURCES: readonly SongBeatSource[] = ["reading", "measured", "typed"];

export interface SongReadingSectionV1 {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  /** Fractional bar index of `start` on the reading's bar grid. */
  readonly startBar: number;
  readonly bars: number;
  /**
   * The STRENGTH of the evidence for the boundary that starts this section,
   * 0..1: how much of which layers changed there, the novelty curve, how close
   * the change sat to a bar line. UNCALIBRATED — not a probability and not a
   * measure of being right: on Yours to Give, the one hand-labelled song, five
   * of the twelve boundaries that match the hand labels to 0.01 bar score
   * under 0.6. Shown as strength until H15 calibrates it. The first section's
   * is 1.
   */
  readonly confidence: number;
  readonly layers: Readonly<Record<SongLayer, boolean>>;
  /** 0..1 within this song (loudness and onset density), and its rank, 1 = most energetic. */
  readonly energy: number;
  readonly energyRank: number;
  readonly energyLevel: SongEnergyLevel;
  /** RMS level in dB — not LUFS; the reader has no K-weighting. */
  readonly loudnessDb: number;
  /** What changed at this section's start: "drums enter", "sub drops out", … */
  readonly changes: readonly string[];
  /** The tag phase aligned here, as a SUGGESTION, with its match score 0..1. */
  readonly suggestedLabel?: string;
  readonly labelMatch?: number;
  readonly tagSection?: number;
}

export interface SongReadingOctaveCandidateV1 {
  readonly bpm: number;
  /** Kick/snare alternation at this tempo. Reported; it no longer decides (see `choose_octave`). */
  readonly backbeat: number;
  readonly foldContrast: number;
  readonly inWindow: boolean;
  readonly chosen: boolean;
}

export interface SongReadingTagSectionV1 {
  readonly header: string;
  readonly notes: readonly string[];
  readonly lyrics: readonly string[];
  readonly declaredBars: number | null;
}

export interface SongReadingV1 {
  readonly version: typeof SONG_READING_VERSION;
  readonly readAt: string;
  readonly analyser: { readonly script: typeof SONG_READER_SCRIPT; readonly version: number };
  /** The audio this was read from. A reading of other bytes is not this song's. */
  readonly identity: {
    readonly ref: ComfyRef;
    readonly attachedAt: string;
    readonly sha256: string;
    readonly byteLength: number;
  };
  readonly durationSeconds: number;
  readonly tempo: {
    readonly bpm: number;
    /** One constant grid fits every locked window to within a frame at 24 fps. */
    readonly steady: boolean;
    readonly worstGridErrorSeconds: number | null;
    /**
     * How decided the octave is. "range": only one candidate in 80-200 BPM
     * (10). "tag": the tag's declared BPM picked among measured candidates
     * (10). "snare": the odds of a window-by-window vote on whether the
     * snare sits on the slower candidate's beat, (agree + 1) / (disagree + 1),
     * capped at 10. Below 1.2 the octave is the artist's call (§5.6, T11).
     */
    readonly margin: number;
    readonly decidedBy: "tag" | "range" | "snare";
    /** The "snare" vote's windows, or null when the octave was not voted on. */
    readonly octaveVotes: { readonly slower: number; readonly faster: number } | null;
    readonly octaveCandidates: readonly SongReadingOctaveCandidateV1[];
    readonly tagBpm: number | null;
  };
  /** The typeable grid when `steady`; null when the song has no one tempo. */
  readonly grid: { readonly bpm: number; readonly offsetSeconds: number } | null;
  readonly offsetSeconds: number;
  readonly barSeconds: number;
  readonly beatsPerBar: 4;
  readonly downbeat: { readonly beatIndex: number; readonly seconds: number; readonly confidence: number };
  readonly beats: readonly number[];
  /** Spans with no drums, where beats were extrapolated rather than heard. */
  readonly inferredSpans: readonly { readonly start: number; readonly end: number }[];
  readonly sections: readonly SongReadingSectionV1[];
  readonly layerRuns: Readonly<Record<SongLayer, readonly (readonly [number, number])[]>>;
  readonly descriptors: {
    readonly key: string | null;
    readonly mode: "major" | "minor" | null;
    readonly keyConfidence: number | null;
    readonly keyMargin: number | null;
    /** The runner-up key (not the relative): most often a fifth away, the finder's classic confusion. */
    readonly keyAlternate: { readonly key: string; readonly mode: "major" | "minor" } | null;
    readonly spectralCentroidHz: number | null;
    readonly hpr: number | null;
    readonly stereoWidth: number | null;
    readonly stereoCorrelation: number | null;
    readonly loudnessDbfs: number | null;
    /** Vocals would need a model. Said, never guessed (D3). */
    readonly vocals: "not measured";
  };
  readonly tag: {
    readonly present: boolean;
    readonly source: "ffmetadata" | "id3" | null;
    readonly declaredBpm: number | null;
    readonly declaredBars: number | null;
    readonly preamble: readonly string[];
    readonly sections: readonly SongReadingTagSectionV1[];
  };
  readonly warnings: readonly string[];
}

export interface SongReadingOverridesV1 {
  readonly version: 1;
  /** The audio these corrections were made against. Other bytes → stale, not applied. */
  readonly forSha256: string;
  readonly updatedAt: string;
  /** The artist's tempo octave: one of the reading's candidates (within 1%). */
  readonly tempoBpm?: number;
  /** Which beat is "one", moved by whole beats of the effective tempo. */
  readonly downbeatShiftBeats?: number;
  /** Move the boundary nearest `from` (within one bar) to `to`; `to` snaps to a bar line. */
  readonly moves?: readonly { readonly from: number; readonly to: number }[];
  /** Add a boundary here; it snaps to a bar line. */
  readonly splits?: readonly number[];
  /** Remove the boundary nearest here (within one bar). */
  readonly merges?: readonly number[];
  /** Name the section that contains `at`. */
  readonly labels?: readonly { readonly at: number; readonly name: string }[];
  /** A locked reading is not re-measured and takes no further edits until unlocked. */
  readonly locked?: boolean;
}

/* ------------------------------------------------------------ validation -- */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const finiteOrNull = (value: unknown): number | null | undefined =>
  value === null ? null : finite(value) ? value : undefined;
const text = (value: unknown, max = MAX_TEXT): string | null =>
  typeof value === "string" ? value.slice(0, max) : null;
const texts = (value: unknown, cap: number): string[] | null => {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value.slice(0, cap)) {
    const t = text(item);
    if (t === null) return null;
    out.push(t);
  }
  return out;
};
const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places;

function parseComfyRef(value: unknown): ComfyRef | null {
  if (!isRecord(value)) return null;
  const { filename, subfolder, type } = value;
  if (typeof filename !== "string" || !filename || typeof subfolder !== "string" || typeof type !== "string") return null;
  return { filename, subfolder, type };
}

function parseLayers(value: unknown): Record<SongLayer, boolean> | null {
  if (!isRecord(value)) return null;
  const out = {} as Record<SongLayer, boolean>;
  for (const layer of SONG_LAYERS) {
    if (typeof value[layer] !== "boolean") return null;
    out[layer] = value[layer] as boolean;
  }
  return out;
}

const ENERGY_LEVELS: readonly SongEnergyLevel[] = ["low", "medium", "high", "peak"];

function parseSection(value: unknown, index: number): SongReadingSectionV1 | null {
  if (!isRecord(value)) return null;
  const { start, end, startBar, bars, confidence, energy, energyRank, loudnessDb } = value;
  if (!finite(start) || !finite(end) || end <= start || start < 0) return null;
  if (!finite(startBar) || !finite(bars) || !finite(confidence) || !finite(energy)) return null;
  if (!finite(energyRank) || !finite(loudnessDb)) return null;
  const layers = parseLayers(value.layers);
  const changes = texts(value.changes ?? [], 8);
  const level = value.energyLevel;
  if (!layers || !changes || !ENERGY_LEVELS.includes(level as SongEnergyLevel)) return null;
  const section: SongReadingSectionV1 = {
    index,
    start: round(start),
    end: round(end),
    startBar: round(startBar, 2),
    bars: round(bars, 2),
    confidence: round(Math.min(1, Math.max(0, confidence)), 3),
    layers,
    energy: round(energy, 3),
    energyRank: Math.round(energyRank),
    energyLevel: level as SongEnergyLevel,
    loudnessDb: round(loudnessDb, 2),
    changes,
  };
  const label = text(value.suggestedLabel);
  if (label && finite(value.labelMatch)) {
    return {
      ...section,
      suggestedLabel: label,
      labelMatch: round(Math.min(1, Math.max(0, value.labelMatch)), 3),
      ...(finite(value.tagSection) ? { tagSection: Math.round(value.tagSection) } : {}),
    };
  }
  return section;
}

function parseTag(value: unknown): SongReadingV1["tag"] | null {
  if (!isRecord(value) || typeof value.present !== "boolean") return null;
  const source = value.source === "ffmetadata" || value.source === "id3" ? value.source : null;
  const preamble = texts(value.preamble ?? [], MAX_TAG_LINES);
  if (!preamble || !Array.isArray(value.sections)) return null;
  const sections: SongReadingTagSectionV1[] = [];
  for (const raw of value.sections.slice(0, MAX_TAG_SECTIONS)) {
    if (!isRecord(raw)) return null;
    const header = text(raw.header);
    const notes = texts(raw.notes ?? [], MAX_TAG_LINES);
    const lyrics = texts(raw.lyrics ?? [], MAX_TAG_LINES);
    const declared = finiteOrNull(raw.declaredBars ?? null);
    if (!header || !notes || !lyrics || declared === undefined) return null;
    sections.push({ header, notes, lyrics, declaredBars: declared });
  }
  const declaredBpm = finiteOrNull(value.declaredBpm ?? null);
  const declaredBars = finiteOrNull(value.declaredBars ?? null);
  if (declaredBpm === undefined || declaredBars === undefined) return null;
  return { present: value.present, source, declaredBpm, declaredBars, preamble, sections };
}

function parseBeats(value: unknown, duration: number): number[] | null {
  if (!Array.isArray(value)) return null;
  const out: number[] = [];
  let previous = -Infinity;
  for (const item of value.slice(0, MAX_READING_BEATS)) {
    if (!finite(item) || item < 0 || item > duration + 1 || item <= previous) return null;
    out.push(round(item));
    previous = item;
  }
  return out;
}

/**
 * THE STORED RECORD, or null. Anything this cannot vouch for field by field is
 * null — "not read yet" — rather than a half-trusted record: a reading feeds
 * the cut, and a NaN in a beat list poisons every distance measured against it
 * without failing anything visibly.
 */
export function parseSongReading(raw: unknown): SongReadingV1 | null {
  try {
    if (!isRecord(raw) || raw.version !== SONG_READING_VERSION) return null;
    const readAt = text(raw.readAt, 64);
    if (!readAt || !isRecord(raw.analyser) || raw.analyser.script !== SONG_READER_SCRIPT
      || !finite(raw.analyser.version)) return null;
    const identity = raw.identity;
    if (!isRecord(identity)) return null;
    const ref = parseComfyRef(identity.ref);
    const attachedAt = text(identity.attachedAt, 64);
    if (!ref || !attachedAt || typeof identity.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(identity.sha256)
      || !finite(identity.byteLength) || identity.byteLength <= 0) return null;
    const duration = raw.durationSeconds;
    if (!finite(duration) || duration <= 0) return null;

    const tempo = raw.tempo;
    if (!isRecord(tempo) || !finite(tempo.bpm) || tempo.bpm <= 0 || typeof tempo.steady !== "boolean"
      || !finite(tempo.margin) || !["tag", "range", "snare"].includes(tempo.decidedBy as string)
      || !Array.isArray(tempo.octaveCandidates)) return null;
    let octaveVotes: SongReadingV1["tempo"]["octaveVotes"] = null;
    if (tempo.octaveVotes !== null && tempo.octaveVotes !== undefined) {
      const v = tempo.octaveVotes;
      if (!isRecord(v) || !Number.isInteger(v.slower) || !Number.isInteger(v.faster)
        || (v.slower as number) < 0 || (v.faster as number) < 0) return null;
      octaveVotes = { slower: v.slower as number, faster: v.faster as number };
    }
    const worst = finiteOrNull(tempo.worstGridErrorSeconds ?? null);
    const tagBpm = finiteOrNull(tempo.tagBpm ?? null);
    if (worst === undefined || tagBpm === undefined) return null;
    const candidates: SongReadingOctaveCandidateV1[] = [];
    for (const c of tempo.octaveCandidates.slice(0, 8)) {
      if (!isRecord(c) || !finite(c.bpm) || c.bpm <= 0 || !finite(c.backbeat) || !finite(c.foldContrast)
        || typeof c.inWindow !== "boolean" || typeof c.chosen !== "boolean") return null;
      candidates.push({ bpm: c.bpm, backbeat: c.backbeat, foldContrast: c.foldContrast, inWindow: c.inWindow, chosen: c.chosen });
    }

    let grid: SongReadingV1["grid"] = null;
    if (raw.grid !== null && raw.grid !== undefined) {
      if (!isRecord(raw.grid) || !finite(raw.grid.bpm) || raw.grid.bpm <= 0 || !finite(raw.grid.offsetSeconds)) return null;
      grid = { bpm: raw.grid.bpm, offsetSeconds: raw.grid.offsetSeconds };
    }
    if (!finite(raw.offsetSeconds) || !finite(raw.barSeconds) || raw.barSeconds <= 0 || raw.beatsPerBar !== 4) return null;
    const downbeat = raw.downbeat;
    if (!isRecord(downbeat) || !finite(downbeat.beatIndex) || !finite(downbeat.seconds)
      || !finite(downbeat.confidence)) return null;
    const beats = parseBeats(raw.beats, duration);
    if (!beats || beats.length < 4) return null;

    if (!Array.isArray(raw.inferredSpans)) return null;
    const inferredSpans: { start: number; end: number }[] = [];
    for (const span of raw.inferredSpans.slice(0, 512)) {
      if (!isRecord(span) || !finite(span.start) || !finite(span.end) || span.end < span.start) return null;
      inferredSpans.push({ start: span.start, end: span.end });
    }

    if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > MAX_SECTIONS) return null;
    const sections: SongReadingSectionV1[] = [];
    for (const [index, value] of raw.sections.entries()) {
      const section = parseSection(value, index);
      if (!section) return null;
      /* Contiguous and in order: the map is a partition of the song. */
      if (index === 0 ? section.start !== 0 : Math.abs(section.start - sections[index - 1].end) > 1e-3) return null;
      sections.push(section);
    }
    if (Math.abs(sections[sections.length - 1].end - duration) > 0.05) return null;

    if (!isRecord(raw.layerRuns)) return null;
    const layerRuns = {} as Record<SongLayer, (readonly [number, number])[]>;
    for (const layer of SONG_LAYERS) {
      const runs = raw.layerRuns[layer];
      if (!Array.isArray(runs)) return null;
      layerRuns[layer] = [];
      for (const run of runs.slice(0, 512)) {
        if (!Array.isArray(run) || run.length !== 2 || !finite(run[0]) || !finite(run[1])) return null;
        layerRuns[layer].push([run[0], run[1]] as const);
      }
    }

    const d = raw.descriptors;
    if (!isRecord(d) || d.vocals !== "not measured") return null;
    const numbers = ["keyConfidence", "keyMargin", "spectralCentroidHz", "hpr", "stereoWidth", "stereoCorrelation", "loudnessDbfs"] as const;
    const parsed: Record<string, number | null> = {};
    for (const key of numbers) {
      const v = finiteOrNull(d[key] ?? null);
      if (v === undefined) return null;
      parsed[key] = v;
    }
    const mode = d.mode === "major" || d.mode === "minor" ? d.mode : null;
    const key = typeof d.key === "string" && /^[A-G]#?$/.test(d.key) ? d.key : null;
    const alt = d.keyAlternate;
    const keyAlternate = isRecord(alt) && typeof alt.key === "string" && /^[A-G]#?$/.test(alt.key)
      && (alt.mode === "major" || alt.mode === "minor") ? { key: alt.key, mode: alt.mode as "major" | "minor" } : null;

    const tag = parseTag(raw.tag);
    const warnings = texts(raw.warnings ?? [], 32);
    if (!tag || !warnings) return null;

    return {
      version: SONG_READING_VERSION,
      readAt,
      analyser: { script: SONG_READER_SCRIPT, version: raw.analyser.version },
      identity: { ref, attachedAt, sha256: identity.sha256, byteLength: identity.byteLength },
      durationSeconds: duration,
      tempo: {
        bpm: tempo.bpm, steady: tempo.steady, worstGridErrorSeconds: worst, margin: tempo.margin,
        decidedBy: tempo.decidedBy as SongReadingV1["tempo"]["decidedBy"], octaveVotes, octaveCandidates: candidates, tagBpm,
      },
      grid,
      offsetSeconds: raw.offsetSeconds,
      barSeconds: raw.barSeconds,
      beatsPerBar: 4,
      downbeat: { beatIndex: Math.round(downbeat.beatIndex), seconds: downbeat.seconds, confidence: downbeat.confidence },
      beats,
      inferredSpans,
      sections,
      layerRuns,
      descriptors: {
        key, mode,
        keyConfidence: parsed.keyConfidence, keyMargin: parsed.keyMargin, keyAlternate,
        spectralCentroidHz: parsed.spectralCentroidHz, hpr: parsed.hpr,
        stereoWidth: parsed.stereoWidth, stereoCorrelation: parsed.stereoCorrelation,
        loudnessDbfs: parsed.loudnessDbfs, vocals: "not measured",
      },
      tag,
      warnings,
    };
  } catch {
    return null;
  }
}

/**
 * The analyser's stdout, turned into the stored record. The Python output is
 * close to the record by design; this adds what only the server knows (which
 * bytes, when) and then holds the result to the same validator every reader
 * uses, so a record that could not be read back is never written.
 */
export function buildSongReading(
  output: unknown,
  identity: SongReadingV1["identity"],
  readAt: string,
): { ok: true; reading: SongReadingV1 } | { ok: false; reason: string } {
  if (!isRecord(output)) return { ok: false, reason: "The song reader returned nothing readable." };
  if (output.ok !== true) {
    return { ok: false, reason: text(output.error) ?? "The song reader could not read this song." };
  }
  const layers = isRecord(output.layers) && isRecord(output.layers.runs) ? output.layers.runs : null;
  const candidate = {
    version: SONG_READING_VERSION,
    readAt,
    analyser: { script: SONG_READER_SCRIPT, version: output.version },
    identity,
    durationSeconds: output.seconds,
    tempo: output.tempo,
    grid: output.grid ?? null,
    offsetSeconds: output.offsetSeconds,
    barSeconds: output.barSeconds,
    beatsPerBar: output.beatsPerBar,
    downbeat: output.downbeat,
    beats: output.beats,
    inferredSpans: output.inferredSpans,
    sections: output.sections,
    layerRuns: layers,
    descriptors: output.descriptors,
    tag: output.tag,
    warnings: output.warnings ?? [],
  };
  const reading = parseSongReading(candidate);
  if (!reading) return { ok: false, reason: "The song reader's output failed validation, so nothing was stored." };
  if (reading.analyser.version !== SONG_READER_ANALYSER_VERSION) {
    return {
      ok: false,
      reason: `The song reader reports version ${reading.analyser.version}; this cockpit expects `
        + `${SONG_READER_ANALYSER_VERSION}. Nothing was stored.`,
    };
  }
  return { ok: true, reading };
}

/* ------------------------------------------------------------- overrides -- */

const MAX_OVERRIDE_EDITS = 128;
const LABEL_MAX = 80;

/**
 * THE ARTIST'S CORRECTIONS, validated against the song they are about.
 *
 * `input` is a PATCH body's `overrides`: every field optional, `null` clears
 * the whole layer. Times must lie inside the song. The tempo must be one of
 * the reading's own octave candidates — the octave is a choice among measured
 * readings, never a typed number (a typed tempo is `beatGrid`'s job).
 */
export function validateSongReadingOverrides(
  input: unknown,
  reading: SongReadingV1,
  now: string,
): { ok: true; overrides: SongReadingOverridesV1 } | { ok: false; reason: string } {
  if (!isRecord(input)) return { ok: false, reason: "overrides must be an object." };
  const allowed = new Set(["tempoBpm", "downbeatShiftBeats", "moves", "splits", "merges", "labels", "locked"]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return { ok: false, reason: `Unknown override "${key}".` };
  }
  const duration = reading.durationSeconds;
  const inSong = (t: unknown): t is number => finite(t) && t > 0 && t < duration;
  const out: { -readonly [K in keyof SongReadingOverridesV1]: SongReadingOverridesV1[K] } = {
    version: 1, forSha256: reading.identity.sha256, updatedAt: now,
  };

  if (input.tempoBpm !== undefined) {
    const bpm = input.tempoBpm;
    if (!finite(bpm) || !reading.tempo.octaveCandidates.some((c) => Math.abs(c.bpm - bpm) / c.bpm <= 0.01)) {
      return {
        ok: false,
        reason: `tempoBpm must be one of the measured octaves: `
          + reading.tempo.octaveCandidates.map((c) => c.bpm.toFixed(2)).join(", ") + ".",
      };
    }
    out.tempoBpm = bpm;
  }
  if (input.downbeatShiftBeats !== undefined) {
    const shift = input.downbeatShiftBeats;
    if (!Number.isInteger(shift) || (shift as number) < -3 || (shift as number) > 3) {
      return { ok: false, reason: "downbeatShiftBeats must be a whole number from -3 to 3." };
    }
    out.downbeatShiftBeats = shift as number;
  }
  if (input.moves !== undefined) {
    if (!Array.isArray(input.moves) || input.moves.length > MAX_OVERRIDE_EDITS) {
      return { ok: false, reason: "moves must be a list of { from, to } in seconds." };
    }
    const moves: { from: number; to: number }[] = [];
    for (const move of input.moves) {
      if (!isRecord(move) || !inSong(move.from) || !inSong(move.to)) {
        return { ok: false, reason: `Every move needs a from and a to inside the song (0-${duration.toFixed(2)} s).` };
      }
      moves.push({ from: move.from, to: move.to });
    }
    out.moves = moves;
  }
  for (const key of ["splits", "merges"] as const) {
    const list = input[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > MAX_OVERRIDE_EDITS || !list.every(inSong)) {
      return { ok: false, reason: `${key} must be a list of times inside the song (0-${duration.toFixed(2)} s).` };
    }
    out[key] = [...list] as number[];
  }
  if (input.labels !== undefined) {
    if (!Array.isArray(input.labels) || input.labels.length > MAX_OVERRIDE_EDITS) {
      return { ok: false, reason: "labels must be a list of { at, name }." };
    }
    const labels: { at: number; name: string }[] = [];
    for (const label of input.labels) {
      const name = isRecord(label) && typeof label.name === "string" ? label.name.trim() : "";
      if (!isRecord(label) || !finite(label.at) || label.at < 0 || label.at >= duration || !name || name.length > LABEL_MAX) {
        return { ok: false, reason: `Every label needs an "at" inside the song and a name of 1-${LABEL_MAX} characters.` };
      }
      labels.push({ at: label.at, name });
    }
    out.labels = labels;
  }
  if (input.locked !== undefined) {
    if (typeof input.locked !== "boolean") return { ok: false, reason: "locked must be true or false." };
    out.locked = input.locked;
  }
  return { ok: true, overrides: out };
}

/** The stored overrides, or null. Same rule as the reading: unreadable means absent. */
export function parseSongReadingOverrides(raw: unknown): SongReadingOverridesV1 | null {
  if (!isRecord(raw) || raw.version !== 1 || typeof raw.forSha256 !== "string"
    || !/^[0-9a-f]{64}$/.test(raw.forSha256) || typeof raw.updatedAt !== "string") return null;
  const numbersOk = (list: unknown) => list === undefined || (Array.isArray(list) && list.every(finite));
  /* > 0: a stored 0 went through `log2` as -Infinity and halved the beats to
   * a handful, and a negative one put NaN in the downbeat. */
  if (raw.tempoBpm !== undefined && !(finite(raw.tempoBpm) && raw.tempoBpm > 0)) return null;
  if (raw.downbeatShiftBeats !== undefined && !Number.isInteger(raw.downbeatShiftBeats)) return null;
  if (!numbersOk(raw.splits) || !numbersOk(raw.merges)) return null;
  if (raw.moves !== undefined && !(Array.isArray(raw.moves)
    && raw.moves.every((m) => isRecord(m) && finite(m.from) && finite(m.to)))) return null;
  if (raw.labels !== undefined && !(Array.isArray(raw.labels)
    && raw.labels.every((l) => isRecord(l) && finite(l.at) && typeof l.name === "string"))) return null;
  if (raw.locked !== undefined && typeof raw.locked !== "boolean") return null;
  return raw as unknown as SongReadingOverridesV1;
}

/* ------------------------------------------------------------- effective -- */

export interface EffectiveSongSection {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly bars: number;
  /** "measured": both edges as read. "artist": an edge was placed by an override. */
  readonly origin: "measured" | "artist";
  readonly confidence: number;
  readonly layers: Readonly<Record<SongLayer, boolean>>;
  readonly energyLevel: SongEnergyLevel;
  readonly energyRank: number;
  readonly changes: readonly string[];
  /** The artist's name for it, when they gave one. */
  readonly label: string | null;
  /** The tag's suggestion, from the measured section this one mostly covers. */
  readonly suggestedLabel: string | null;
  readonly labelMatch: number | null;
  readonly tagSection: number | null;
}

export interface EffectiveSongReading {
  readonly reading: SongReadingV1;
  readonly overrides: SongReadingOverridesV1 | null;
  /** Overrides exist but were made against different audio, so none were applied. */
  readonly overridesStale: boolean;
  readonly locked: boolean;
  readonly bpm: number;
  readonly tempoChosenBy: "reading" | "artist";
  readonly barSeconds: number;
  readonly beats: readonly number[];
  readonly downbeatIndex: number;
  readonly bars: readonly number[];
  readonly sections: readonly EffectiveSongSection[];
  /** Overrides that no longer find what they were about, in words. Never thrown. */
  readonly unapplied: readonly string[];
}

/** Beats at another octave: doubled by inserting midpoints, halved by keeping every other. */
function beatsAtOctave(beats: readonly number[], from: number, to: number, keepParity: number): number[] {
  let out = [...beats];
  let steps = Math.round(Math.log2(to / from));
  while (steps > 0 && out.length < MAX_READING_BEATS) {
    const doubled: number[] = [];
    for (let i = 0; i < out.length; i += 1) {
      doubled.push(out[i]);
      if (i + 1 < out.length) doubled.push((out[i] + out[i + 1]) / 2);
    }
    out = doubled.slice(0, MAX_READING_BEATS);
    steps -= 1;
  }
  while (steps < 0 && out.length >= 8) {
    out = out.filter((_, i) => i % 2 === keepParity % 2);
    steps += 1;
  }
  return out;
}

function barPosition(t: number, bars: readonly number[]): number {
  if (bars.length < 2) return 0;
  if (t <= bars[0]) return (t - bars[0]) / (bars[1] - bars[0]);
  const last = bars.length - 1;
  if (t >= bars[last]) return last + (t - bars[last]) / (bars[last] - bars[last - 1]);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (bars[mid] <= t) lo = mid; else hi = mid;
  }
  return lo + (t - bars[lo]) / (bars[lo + 1] - bars[lo]);
}

function snapToBar(t: number, bars: readonly number[]): number {
  if (!bars.length) return t;
  let best = bars[0];
  for (const bar of bars) if (Math.abs(bar - t) < Math.abs(best - t)) best = bar;
  return best;
}

/**
 * THE SONG MAP EVERYTHING DOWNSTREAM READS: the reading with the artist's
 * overrides applied, or null when there is no readable reading.
 *
 * Order of application, and why: the OCTAVE first (it changes what a beat
 * is), then the DOWNBEAT (it changes which beats are bar lines), then the
 * boundaries — merges, then moves, then splits — so a move or a split can
 * snap to the bar grid the artist has just corrected. Section attributes
 * (layers, energy, the tag's suggestion) come from the measured section each
 * effective section mostly covers; they are measurements and an override does
 * not invent them.
 */
export function effectiveSongReading(
  song: Pick<ProjectSong, "reading" | "readingOverrides"> | null | undefined,
): EffectiveSongReading | null {
  const reading = parseSongReading(song?.reading);
  if (!reading) return null;
  const parsedOverrides = parseSongReadingOverrides(song?.readingOverrides);
  const overridesStale = !!parsedOverrides && parsedOverrides.forSha256 !== reading.identity.sha256;
  const overrides = parsedOverrides && !overridesStale ? parsedOverrides : null;
  const unapplied: string[] = [];

  let bpm = reading.tempo.bpm;
  let beats: number[] = [...reading.beats];
  let downbeatIndex = reading.downbeat.beatIndex;
  let tempoChosenBy: EffectiveSongReading["tempoChosenBy"] = "reading";
  if (overrides?.tempoBpm !== undefined && Math.abs(overrides.tempoBpm - bpm) / bpm > 0.01) {
    const factor = overrides.tempoBpm / bpm;
    const steps = Math.round(Math.log2(factor));
    if (!Number.isFinite(steps) || steps === 0 || Math.abs(Math.log2(factor) - steps) > 0.02) {
      unapplied.push(`tempo ${overrides.tempoBpm} is not an octave of the measured ${bpm.toFixed(2)} BPM`);
    } else {
      beats = beatsAtOctave(beats, bpm, overrides.tempoBpm, downbeatIndex);
      downbeatIndex = steps > 0 ? downbeatIndex * 2 ** steps : Math.floor(downbeatIndex / 2 ** -steps);
      bpm = overrides.tempoBpm;
      tempoChosenBy = "artist";
    }
  }
  if (overrides?.downbeatShiftBeats) downbeatIndex += overrides.downbeatShiftBeats;
  downbeatIndex = ((downbeatIndex % 4) + 4) % 4;
  const bars = beats.filter((_, i) => i % 4 === downbeatIndex);
  const barSeconds = bars.length > 1 ? (bars[bars.length - 1] - bars[0]) / (bars.length - 1) : reading.barSeconds;

  const duration = reading.durationSeconds;
  type Edge = { t: number; origin: "measured" | "artist"; confidence: number };
  let edges: Edge[] = reading.sections.slice(1).map((s) => ({ t: s.start, origin: "measured", confidence: s.confidence }));
  const tolerance = barSeconds;
  const nearest = (t: number) => {
    let best = -1;
    for (let i = 0; i < edges.length; i += 1) {
      if (Math.abs(edges[i].t - t) <= tolerance && (best < 0 || Math.abs(edges[i].t - t) < Math.abs(edges[best].t - t))) best = i;
    }
    return best;
  };
  for (const at of overrides?.merges ?? []) {
    const i = nearest(at);
    if (i < 0) unapplied.push(`no boundary within a bar of ${at.toFixed(2)} s to merge`);
    else edges.splice(i, 1);
  }
  for (const move of overrides?.moves ?? []) {
    const i = nearest(move.from);
    if (i < 0) unapplied.push(`no boundary within a bar of ${move.from.toFixed(2)} s to move`);
    else edges[i] = { t: snapToBar(move.to, bars), origin: "artist", confidence: 1 };
  }
  for (const at of overrides?.splits ?? []) {
    edges.push({ t: snapToBar(at, bars), origin: "artist", confidence: 1 });
  }
  /* Sorted, inside the song, and one per bar line — an artist edge wins a tie. */
  edges = edges
    .filter((e) => e.t > 0 && e.t < duration)
    .sort((a, b) => a.t - b.t || (a.origin === "artist" ? -1 : 1));
  const deduped: Edge[] = [];
  for (const edge of edges) {
    const last = deduped[deduped.length - 1];
    if (last && edge.t - last.t < barSeconds / 2) {
      if (edge.origin === "artist" && last.origin !== "artist") deduped[deduped.length - 1] = edge;
      continue;
    }
    deduped.push(edge);
  }

  const starts = [0, ...deduped.map((e) => e.t)];
  const ends = [...deduped.map((e) => e.t), duration];
  const sections: EffectiveSongSection[] = starts.map((start, index) => {
    const end = ends[index];
    let source = reading.sections[0];
    let overlap = -1;
    for (const measured of reading.sections) {
      const o = Math.min(end, measured.end) - Math.max(start, measured.start);
      if (o > overlap) { overlap = o; source = measured; }
    }
    const edge = index === 0 ? null : deduped[index - 1];
    const label = [...(overrides?.labels ?? [])].reverse().find((l) => l.at >= start && l.at < end)?.name ?? null;
    return {
      index,
      start: round(start),
      end: round(end),
      bars: round(barPosition(end, bars) - barPosition(start, bars), 2),
      origin: edge?.origin === "artist" || (index + 1 < starts.length && deduped[index].origin === "artist") ? "artist" : "measured",
      confidence: edge ? edge.confidence : 1,
      layers: source.layers,
      energyLevel: source.energyLevel,
      energyRank: source.energyRank,
      changes: source.start === start ? source.changes : [],
      label,
      suggestedLabel: source.suggestedLabel ?? null,
      labelMatch: source.labelMatch ?? null,
      tagSection: source.tagSection ?? null,
    };
  });
  for (const label of overrides?.labels ?? []) {
    if (!(label.at >= 0 && label.at < duration)) unapplied.push(`label "${label.name}" is outside the song`);
  }

  return {
    reading,
    overrides: parsedOverrides,
    overridesStale,
    locked: overrides?.locked === true,
    bpm,
    tempoChosenBy,
    barSeconds,
    beats,
    downbeatIndex,
    bars,
    sections,
    unapplied,
  };
}

/** Just the sections of the effective map; empty when the song has not been read. */
export function effectiveSongSections(
  song: Pick<ProjectSong, "reading" | "readingOverrides"> | null | undefined,
): readonly EffectiveSongSection[] {
  return effectiveSongReading(song)?.sections ?? [];
}

/** The reading's beats as the cut should use them (octave and downbeat applied), or []. */
export function readingBeatTimes(
  song: Pick<ProjectSong, "reading" | "readingOverrides"> | null | undefined,
  everyNBeats = 1,
): readonly number[] {
  const effective = effectiveSongReading(song);
  if (!effective) return [];
  const step = Number.isSafeInteger(everyNBeats) && everyNBeats > 0 ? everyNBeats : 1;
  /* Counted from the downbeat, so "every 4 beats" is every BAR of the reading. */
  const first = effective.downbeatIndex % step;
  return effective.beats.filter((_, i) => i >= first && (i - first) % step === 0);
}

/** A stored `beatSource`, or null when absent or not one of the three. */
export function parseSongBeatSource(value: unknown): SongBeatSource | null {
  return SONG_BEAT_SOURCES.includes(value as SongBeatSource) ? (value as SongBeatSource) : null;
}
