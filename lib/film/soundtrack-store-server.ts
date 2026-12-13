import "server-only";

import { createHash } from "node:crypto";
import { createReadStream, promises as fs, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";
import { verifyGenerationReceiptEventRecord, type GenerationReceiptEventRecord } from "@/lib/receipts/integrity";
import { projectBeatTimes, projectSongBeatSource } from "@/lib/projects/project-song";
import { effectiveSongSections } from "@/lib/projects/song-reading";
import type { ComfyRef, Project, Shot } from "@/lib/projects/types";
import {
  FILM_SOUNDTRACK_CLIP_MEASUREMENT,
  FILM_SOUNDTRACK_EVENT_KEY,
  FILM_SOUNDTRACK_INSTRUMENT,
  FILM_SOUNDTRACK_SPECTROGRAM_MEASUREMENT,
  filmPlacement,
  type FilmClipMeasurement,
  type FilmLane,
  type FilmPlacement,
  type FilmSectionView,
  type FilmSpectrogramMeta,
} from "@/lib/film/soundtrack-model";

/**
 * WHAT THE SOUNDTRACK LANES READ (Visualize v2, #2). Server-only, read-only.
 *
 * Three stores, each the one place its fact lives:
 *   - a clip's own measurement: the `measurements:soundtrack:v1` event on its
 *     Run's Generation Receipt, bound to the output's sha256;
 *   - the song's onsets and spectrogram, and every clip's spectrogram: files
 *     under ComfyUI's output tree in `film/soundtrack/`, named by the sha256
 *     of the bytes they were measured from, so a file can never describe
 *     other bytes;
 *   - a film's needles: `film/soundtrack/sync/<project>/<input sha>.json`,
 *     named by the sha256 of exactly what it was computed from (the clips'
 *     Runs and output shas, their song positions, the song's sha, the
 *     instrument). Re-render a shot or move a cut and the name no longer
 *     matches: the needles read "stale", never old numbers.
 * Nothing here writes. The runner (soundtrack-runner-server.ts) writes.
 */

export const FILM_SOUNDTRACK_ROOT = "film/soundtrack";

export function filmSoundtrackDir(): string {
  return path.join(OUTPUT_DIR, FILM_SOUNDTRACK_ROOT);
}

export function clipSpectrogramPath(sha256: string): string {
  return path.join(filmSoundtrackDir(), "clips", `${sha256}.png`);
}

/** The song's onsets on a film's frame clock: one file per song and frame rate. */
export function songFeaturesPath(sha256: string, fps: number): string {
  return path.join(filmSoundtrackDir(), "songs", `${sha256}@${fps}fps.json`);
}

export function songSpectrogramPath(sha256: string): string {
  return path.join(filmSoundtrackDir(), "songs", `${sha256}.png`);
}

export function syncResultPath(projectId: string, inputSha256: string): string {
  return path.join(filmSoundtrackDir(), "sync", projectId, `${inputSha256}.json`);
}

const SHA256 = /^[a-f0-9]{64}$/;

/* ------------------------------------------------------------ the cut -- */

export interface FilmCutPlan {
  readonly shot: Shot;
  readonly start: number;
  readonly end: number;
  readonly lane: FilmLane;
  /** Where the start came from: the shot's own song position, the export's seek map, or end to end. */
  readonly placedBy: "song position" | "export timeline" | "end to end";
}

export function filmLane(packageId: string | null | undefined): FilmLane {
  return typeof packageId === "string" && packageId.startsWith("ltx25-a2v") ? "a2v" : "i2v";
}

/**
 * The film's shots in cut order, on song time. The export's own seek map
 * gives the order when there is one; each shot's stored song position
 * (`audioStart`/`audioEnd`, six decimals, the planner's exact frames) gives
 * its place, then the seek map's two-decimal start, then end to end.
 */
export function filmCutPlan(project: Project): FilmCutPlan[] {
  const byId = new Map(project.shots.map((shot) => [shot.id, shot]));
  const timeline = project.finalCut?.timeline ?? [];
  const ordered: { shot: Shot; seek: { start: number; seconds: number } | null }[] = timeline.length
    ? timeline.flatMap((entry) => (byId.has(entry.shotId) ? [{ shot: byId.get(entry.shotId)!, seek: entry }] : []))
    : [...project.shots].sort((left, right) => left.index - right.index).map((shot) => ({ shot, seek: null }));
  let cursor = 0;
  return ordered.map(({ shot, seek }) => {
    const songStart = typeof shot.audioStart === "number" && Number.isFinite(shot.audioStart) ? shot.audioStart : null;
    const songEnd = typeof shot.audioEnd === "number" && Number.isFinite(shot.audioEnd) ? shot.audioEnd : null;
    let start: number;
    let end: number;
    let placedBy: FilmCutPlan["placedBy"];
    if (songStart !== null && songEnd !== null && songEnd > songStart) {
      start = songStart; end = songEnd; placedBy = "song position";
    } else if (seek) {
      start = seek.start; end = seek.start + seek.seconds; placedBy = "export timeline";
    } else {
      start = cursor; end = cursor + Math.max(0, shot.durationSeconds || 0); placedBy = "end to end";
    }
    cursor = end;
    return { shot, start, end, lane: filmLane(shot.ltxPackageId), placedBy };
  });
}

/* --------------------------------------------------------- the receipts -- */

export interface FilmReceiptFacts {
  readonly outputSha256: string | null;
  readonly evidenceEpoch: string | null;
  readonly measurement: FilmClipMeasurement | null;
  readonly measurementError: string | null;
}

interface MeasurementEntry {
  readonly name?: unknown;
  readonly value?: unknown;
  readonly instrument?: { readonly id?: unknown; readonly version?: unknown };
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** The clip measurement a soundtrack event carries, or null when it is not one this build wrote. */
export function parseSoundtrackPayload(runId: string, payload: unknown, recordedAt: string): FilmClipMeasurement | null {
  const body = object(payload);
  const sha = body?.artifactSha256;
  const entries = Array.isArray(body?.measurements) ? (body!.measurements as MeasurementEntry[]) : [];
  const clipEntry = entries.find((entry) => entry.name === FILM_SOUNDTRACK_CLIP_MEASUREMENT && entry.instrument?.id === FILM_SOUNDTRACK_INSTRUMENT.id);
  const value = object(clipEntry?.value);
  if (typeof sha !== "string" || !SHA256.test(sha) || !value) return null;
  const clip = object(value.clip);
  const motion = object(value.motion);
  const track = object(value.track);
  if (!clip || !motion || !track || !Array.isArray(motion.envelope)) return null;
  const spectrogramEntry = object(entries.find((entry) => entry.name === FILM_SOUNDTRACK_SPECTROGRAM_MEASUREMENT)?.value);
  return {
    runId,
    outputSha256: sha,
    recordedAt,
    clip: clip as unknown as FilmClipMeasurement["clip"],
    motion: { envelope: motion.envelope as (number | null)[] },
    track: track as unknown as FilmClipMeasurement["track"],
    spectrogram: spectrogramEntry && typeof spectrogramEntry.sha256 === "string"
      ? (spectrogramEntry as unknown as FilmSpectrogramMeta & { sha256: string })
      : null,
  };
}

/**
 * Each Run's receipt-bound output sha and its soundtrack measurement, in one
 * read. Every row is checked against its own hashes on the way out
 * (`verifyGenerationReceiptEventRecord`), as the receipt page does.
 */
export function readFilmReceiptFacts(runIds: readonly string[]): Map<string, FilmReceiptFacts> {
  const facts = new Map<string, FilmReceiptFacts>();
  const ids = [...new Set(runIds.filter((id) => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return facts;
  const rows = cockpitDb()
    .prepare(
      `SELECT sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
              payload_sha256, payload_json, recorded_at
         FROM generation_receipt_events
        WHERE run_id IN (${ids.map(() => "?").join(", ")})
          AND event_key IN ('output-artifact:terminal', ?)
        ORDER BY sequence ASC`,
    )
    .all(...ids, FILM_SOUNDTRACK_EVENT_KEY) as unknown as GenerationReceiptEventRecord[];
  const draft = new Map<string, { outputSha256: string | null; evidenceEpoch: string | null; measurement: FilmClipMeasurement | null; measurementError: string | null }>();
  for (const id of ids) draft.set(id, { outputSha256: null, evidenceEpoch: null, measurement: null, measurementError: null });
  for (const row of rows) {
    const entry = draft.get(row.run_id)!;
    let event;
    try {
      event = verifyGenerationReceiptEventRecord(row, row.run_id);
    } catch (error) {
      entry.measurementError = error instanceof Error ? error.message : String(error);
      continue;
    }
    if (event.eventKey === "output-artifact:terminal" && event.state === "present") {
      const sha = object(event.payload)?.sha256;
      entry.outputSha256 = typeof sha === "string" && SHA256.test(sha) ? sha : null;
      entry.evidenceEpoch = event.evidenceEpoch;
    } else if (event.eventKey === FILM_SOUNDTRACK_EVENT_KEY && event.state === "present") {
      entry.measurement = parseSoundtrackPayload(row.run_id, event.payload, event.recordedAt);
      if (!entry.measurement) entry.measurementError = "The soundtrack event is not one this build can read.";
    }
  }
  for (const [id, entry] of draft) facts.set(id, entry);
  return facts;
}

/* ------------------------------------------------------------ the song -- */

export interface SongFeatures {
  readonly sha256: string;
  readonly seconds: number;
  readonly fps: number;
  readonly frames: number;
  readonly onsets: readonly number[];
  readonly envelope: readonly number[];
  readonly spectrogram: FilmSpectrogramMeta | null;
}

const songShaCache = new Map<string, { key: string; sha256: string }>();

/** The sha256 of the song's bytes, remembered against the file's size and mtime. */
export async function songFileSha256(ref: ComfyRef): Promise<string | null> {
  const file = refToPath(ref);
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return null;
  }
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = songShaCache.get(file);
  if (cached?.key === key) return cached.sha256;
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve()).on("error", reject);
  });
  const sha256 = hash.digest("hex");
  songShaCache.set(file, { key, sha256 });
  return sha256;
}

export async function readSongFeatures(sha256: string, fps: number): Promise<SongFeatures | null> {
  if (!SHA256.test(sha256) || !(fps > 0)) return null;
  try {
    const body = JSON.parse(await fs.readFile(songFeaturesPath(sha256, fps), "utf8")) as SongFeatures;
    return body.sha256 === sha256 && body.fps === fps && Array.isArray(body.envelope) ? body : null;
  } catch {
    return null;
  }
}

export function filmSections(project: Project): FilmSectionView[] {
  return effectiveSongSections(project.song).map((section) => ({
    start: section.start,
    end: section.end,
    label: section.label ?? section.suggestedLabel ?? `Section ${section.index + 1}`,
    energyLevel: section.energyLevel,
    origin: section.origin,
  }));
}

export function filmBeats(project: Project): { beats: readonly number[]; source: string | null } {
  return { beats: projectBeatTimes(project), source: projectSongBeatSource(project.song) };
}

/* ------------------------------------------------------------ the sync -- */

export interface FilmSyncInputShot {
  readonly key: string;
  readonly runId: string;
  readonly outputSha256: string;
  readonly motion: readonly (number | null)[];
  readonly track: { readonly state: string; readonly envelope?: readonly number[]; readonly onsetFrames?: readonly number[] };
  readonly song: { readonly startFrame: number; readonly ratio: number } | null;
}

export interface FilmSyncInput {
  readonly version: 1;
  readonly instrument: typeof FILM_SOUNDTRACK_INSTRUMENT;
  readonly fps: number;
  readonly song: { readonly sha256: string; readonly envelope: readonly number[]; readonly onsets: readonly number[] };
  readonly shots: readonly FilmSyncInputShot[];
}

/** A measured clip's place in the film: where its frames play and what song frame it starts on. */
export function measuredPlacement(plan: FilmCutPlan, measurement: FilmClipMeasurement, fps: number): { placement: FilmPlacement; startFrame: number } {
  const clipSeconds = measurement.clip.frames / (measurement.clip.fps || fps);
  return { placement: filmPlacement(plan.end - plan.start, clipSeconds), startFrame: Math.round(plan.start * fps) };
}

/**
 * What the needles are computed from, and the sha256 that names them: every
 * measured shot's Run, output sha, song frame and retiming, the song's sha
 * and the instrument. Envelopes are named by the shas they were measured
 * from, so the identity does not carry them.
 */
export function filmSyncInput(
  plans: readonly FilmCutPlan[],
  facts: ReadonlyMap<string, FilmReceiptFacts>,
  song: SongFeatures,
  fps: number,
): { input: FilmSyncInput; inputSha256: string } | null {
  const shots: FilmSyncInputShot[] = [];
  for (const plan of plans) {
    const runId = plan.shot.clipRunId ?? null;
    const fact = runId ? facts.get(runId) : undefined;
    const measurement = fact?.measurement ?? null;
    if (!runId || !fact?.outputSha256 || !measurement || measurement.outputSha256 !== fact.outputSha256) continue;
    const { placement, startFrame } = measuredPlacement(plan, measurement, fps);
    const edited = Boolean(plan.shot.clipEdit);
    shots.push({
      key: plan.shot.id,
      runId,
      outputSha256: fact.outputSha256,
      motion: measurement.motion.envelope,
      track: measurement.track.state === "present"
        ? { state: "present", envelope: measurement.track.envelope ?? [], onsetFrames: measurement.track.onsetFrames ?? [] }
        : { state: measurement.track.state },
      song: edited ? null : { startFrame, ratio: Number(placement.ratio.toFixed(6)) },
    });
  }
  if (shots.length === 0) return null;
  const input: FilmSyncInput = {
    version: 1,
    instrument: FILM_SOUNDTRACK_INSTRUMENT,
    fps,
    song: { sha256: song.sha256, envelope: song.envelope, onsets: song.onsets },
    shots,
  };
  const inputSha256 = stableJsonSha256({
    version: 1,
    instrument: FILM_SOUNDTRACK_INSTRUMENT,
    /* The needles' arithmetic is the script's: change it and every film's needles read stale, not old. */
    instrumentSource: avSyncSourceSha256(),
    fps,
    song: song.sha256,
    shots: shots.map((shot) => ({ key: shot.key, runId: shot.runId, outputSha256: shot.outputSha256, song: shot.song })),
  });
  return { input, inputSha256 };
}

let avSyncSource: { key: string; sha256: string } | null = null;

/** The sha256 of lib/qa/av_sync.py as this build carries it, remembered against its size and mtime. */
export function avSyncSourceSha256(file = path.join(process.cwd(), "lib", "qa", "av_sync.py")): string {
  try {
    const stat = statSync(file);
    const key = `${file}:${stat.size}:${stat.mtimeMs}`;
    if (avSyncSource?.key !== key) avSyncSource = { key, sha256: createHash("sha256").update(readFileSync(file)).digest("hex") };
    return avSyncSource.sha256;
  } catch {
    return "unreadable";
  }
}

export async function readSyncResult(projectId: string, inputSha256: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(syncResultPath(projectId, inputSha256), "utf8"));
  } catch {
    return null;
  }
}
