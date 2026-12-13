import "server-only";

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { getProjectReadOnly } from "@/lib/projects/store";
import type { Project } from "@/lib/projects/types";
import {
  filmCutOffsets,
  filmVerdictLines,
  isFilmNeedle,
  type FilmCutView,
  type FilmShotOnsets,
  type FilmSoundtrackView,
  type FilmSyncResult,
} from "@/lib/film/soundtrack-model";
import {
  clipSpectrogramPath,
  filmBeats,
  filmCutPlan,
  filmSections,
  filmSyncInput,
  measuredPlacement,
  readFilmReceiptFacts,
  readSongFeatures,
  readSyncResult,
  songFileSha256,
  songSpectrogramPath,
  type FilmCutPlan,
  type FilmReceiptFacts,
  type SongFeatures,
} from "@/lib/film/soundtrack-store-server";
import { filmSoundtrackRunnerStatus } from "@/lib/film/soundtrack-runner-server";

/**
 * FILM MODE'S READ: the film on song time, with what LTX made for every shot
 * (`GET /api/projects/[projectId]/film/soundtrack`). Server-only.
 *
 * Nothing here writes: the project is read without migration or hydration
 * (`getProjectReadOnly`), each Run's receipt facts are read and checked
 * against their own hashes, and the song's features and the film's needles
 * are read from files named by the shas of what they were measured from.
 * A clip nobody has measured is "not measured", a needle computed from other
 * cuts or other takes is "stale", and a clip without audio has "no generated
 * track" -- never silence, never a number from something else.
 */

function isSyncResult(value: unknown): value is FilmSyncResult {
  const body = value as FilmSyncResult | null;
  return Boolean(body && body.ok === true && Array.isArray(body.shots) && body.counts && typeof body.counts.measurable === "number");
}

interface FilmRead {
  readonly project: Project;
  readonly fps: number;
  readonly plans: readonly FilmCutPlan[];
  readonly facts: ReadonlyMap<string, FilmReceiptFacts>;
  readonly songSha256: string | null;
  readonly song: SongFeatures | null;
  readonly sync: { readonly inputSha256: string; readonly result: FilmSyncResult | null } | null;
}

async function readFilm(projectId: string): Promise<FilmRead | null> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return null;
  const fps = project.fps > 0 ? project.fps : 24;
  const plans = filmCutPlan(project);
  const facts = readFilmReceiptFacts(plans.map((plan) => plan.shot.clipRunId ?? "").filter(Boolean));
  const songSha256 = project.song ? await songFileSha256(project.song.ref) : null;
  const song = songSha256 ? await readSongFeatures(songSha256, fps) : null;
  let sync: FilmRead["sync"] = null;
  if (song) {
    const input = filmSyncInput(plans, facts, song, fps);
    if (input) {
      const result = await readSyncResult(projectId, input.inputSha256);
      sync = { inputSha256: input.inputSha256, result: isSyncResult(result) ? result : null };
    }
  }
  return { project, fps, plans, facts, songSha256, song, sync };
}

function cutView(plan: FilmCutPlan, fact: FilmReceiptFacts | undefined, fps: number, syncShot: FilmSyncResult["shots"][number] | undefined): FilmCutView {
  const shot = plan.shot;
  const runId = shot.clipRunId ?? null;
  const base = {
    shotId: shot.id,
    index: shot.index,
    label: shot.label,
    packageId: shot.ltxPackageId ?? null,
    lane: plan.lane,
    start: plan.start,
    end: plan.end,
    clip: shot.clip ? { url: labMediaUrl(shot.clip), runId } : null,
    edited: Boolean(shot.clipEdit),
  };
  let measurement: FilmCutView["measurement"];
  if (!shot.clip) {
    measurement = { state: "not measured", reason: "This shot has no clip." };
  } else if (!runId || !fact?.outputSha256) {
    measurement = { state: "no receipt", reason: "No receipt-bound output for this clip, so nothing can be measured against its bytes." };
  } else if (!fact.measurement) {
    measurement = { state: "not measured", reason: fact.measurementError ?? "The soundtrack instrument has not run on this clip." };
  } else if (fact.measurement.outputSha256 !== fact.outputSha256) {
    measurement = { state: "output changed", reason: "The measurement names other bytes than the receipt's output." };
  } else {
    const { placement } = measuredPlacement(plan, fact.measurement, fps);
    const clipFps = fact.measurement.clip.fps || fps;
    measurement = {
      state: "measured",
      clipSeconds: fact.measurement.clip.frames / clipFps,
      frames: fact.measurement.clip.frames,
      fps: clipFps,
      placement,
      track: { ...fact.measurement.track, envelope: undefined },
      spectrogram: fact.measurement.spectrogram,
      recordedAt: fact.measurement.recordedAt,
    };
  }
  return {
    ...base,
    measurement,
    needles: syncShot ? { song: syncShot.song, track: syncShot.track, control: syncShot.control } : null,
  };
}

export async function filmSoundtrackView(projectId: string): Promise<FilmSoundtrackView | null> {
  const read = await readFilm(projectId);
  if (!read) return null;
  const { project, fps, plans, facts, song, sync } = read;
  const syncShots = new Map((sync?.result?.shots ?? []).map((shot) => [shot.key, shot]));
  const cuts = plans.map((plan) => cutView(plan, plan.shot.clipRunId ? facts.get(plan.shot.clipRunId) : undefined, fps, syncShots.get(plan.shot.id)));
  const { beats, source } = filmBeats(project);
  const offsets = filmCutOffsets(plans.map((plan) => ({ shotId: plan.shot.id, start: plan.start })), beats, fps);
  const measuredClips = cuts.filter((cut) => cut.measurement.state === "measured").length;
  const syncCounts = sync?.result?.counts ?? null;
  const durationSeconds = Math.max(project.song?.durationSeconds ?? 0, plans.at(-1)?.end ?? 0);
  return {
    projectId: project.id,
    name: project.name,
    fps,
    durationSeconds,
    song: project.song
      ? {
          url: labMediaUrl(project.song.ref),
          ref: { filename: project.song.ref.filename, subfolder: project.song.ref.subfolder, type: project.song.ref.type },
          sha256: read.songSha256,
          durationSeconds: project.song.durationSeconds,
          beats,
          beatSource: source,
          sections: filmSections(project),
          spectrogram: song?.spectrogram ?? null,
        }
      : null,
    picture: project.finalCut?.ref
      ? { url: labMediaUrl(project.finalCut.ref), createdAt: project.finalCut.createdAt, clipCount: project.finalCut.clipCount }
      : null,
    cuts,
    offsets,
    sync: sync?.result
      ? { state: "measured", counts: sync.result.counts, params: sync.result.params, inputSha256: sync.inputSha256 }
      : {
          state: sync ? "stale" : "not measured",
          reason: !project.song
            ? "The project has no song."
            : !song
              ? "The song's onsets have not been measured."
              : !sync
                ? "No clip of this film has been measured."
                : "The needles on disk were computed from other takes or other cuts; the runner computes them again.",
          inputSha256: sync?.inputSha256 ?? null,
        },
    verdict: filmVerdictLines({ offsets, beatSource: source, sync: syncCounts, shots: plans.length, measuredClips }),
    runner: filmSoundtrackRunnerStatus(),
  };
}

/** One shot's envelopes for the drill-down: its motion, its own track's onsets and the song's under it. */
export async function filmShotOnsets(projectId: string, shotId: string): Promise<FilmShotOnsets | { error: string; status: number }> {
  const read = await readFilm(projectId);
  if (!read) return { error: "Project not found.", status: 404 };
  const plan = read.plans.find((candidate) => candidate.shot.id === shotId);
  if (!plan) return { error: "That shot is not in this film's cut.", status: 404 };
  const fact = plan.shot.clipRunId ? read.facts.get(plan.shot.clipRunId) : undefined;
  const measurement = fact?.measurement;
  if (!measurement || measurement.outputSha256 !== fact?.outputSha256) return { error: "This clip has not been measured.", status: 404 };
  const { placement, startFrame } = measuredPlacement(plan, measurement, read.fps);
  const frames = measurement.clip.frames;
  const syncShot = read.sync?.result?.shots.find((shot) => shot.key === shotId);
  let song: FilmShotOnsets["song"] = null;
  if (read.song) {
    const envelope: number[] = [];
    for (let t = 0; t < frames; t += 1) {
      const lo = Math.max(0, startFrame + Math.floor(t * placement.ratio));
      const hi = Math.min(read.song.envelope.length, Math.max(lo + 1, startFrame + Math.floor((t + 1) * placement.ratio)));
      let peak = 0;
      for (let i = lo; i < hi; i += 1) peak = Math.max(peak, read.song.envelope[i] ?? 0);
      envelope.push(peak);
    }
    const onsetFrames = [...new Set(read.song.onsets
      .map((time) => Math.floor(((time - startFrame / read.fps) * read.fps) / placement.ratio))
      .filter((frame) => frame >= 0 && frame < frames))].sort((left, right) => left - right);
    song = { envelope, onsetFrames };
  }
  return {
    shotId,
    fps: measurement.clip.fps || read.fps,
    frames,
    start: plan.start,
    placement,
    motion: measurement.motion.envelope,
    track: measurement.track.state === "no generated track"
      ? null
      : { state: measurement.track.state, envelope: measurement.track.envelope ?? [], onsetFrames: measurement.track.onsetFrames ?? [] },
    song,
    sharedPeaks: {
      song: isFilmNeedle(syncShot?.song) ? syncShot.song.overlap?.sharedFrames ?? [] : [],
      track: isFilmNeedle(syncShot?.track) ? syncShot.track.overlap?.sharedFrames ?? [] : [],
    },
    motionPeakFrames: isFilmNeedle(syncShot?.track)
      ? syncShot.track.overlap?.motionPeakFrames ?? []
      : isFilmNeedle(syncShot?.song) ? syncShot.song.overlap?.motionPeakFrames ?? [] : [],
  };
}

/** A spectrogram PNG's file, its sha (the ETag) and what its pixels mean. */
export async function filmSpectrogramFile(projectId: string, target: { shotId: string } | { song: true }): Promise<{ file: string; etag: string; meta: Record<string, string> } | { error: string; status: number }> {
  const read = await readFilm(projectId);
  if (!read) return { error: "Project not found.", status: 404 };
  if ("song" in target) {
    if (!read.songSha256 || !read.song?.spectrogram) return { error: "The song's spectrogram has not been made.", status: 404 };
    const file = songSpectrogramPath(read.songSha256);
    return { file, etag: `"song-${read.songSha256}"`, meta: spectrogramHeaders(read.song.spectrogram) };
  }
  const plan = read.plans.find((candidate) => candidate.shot.id === target.shotId);
  const fact = plan?.shot.clipRunId ? read.facts.get(plan.shot.clipRunId) : undefined;
  const measurement = fact?.measurement;
  if (!plan || !measurement?.spectrogram || measurement.outputSha256 !== fact?.outputSha256) return { error: "This clip's spectrogram has not been made.", status: 404 };
  return { file: clipSpectrogramPath(measurement.outputSha256), etag: `"clip-${measurement.outputSha256}"`, meta: spectrogramHeaders(measurement.spectrogram) };
}

function spectrogramHeaders(meta: { pxPerSecond: number; dbFloor: number; dbCeiling: number; fminHz: number; fmaxHz: number }): Record<string, string> {
  return {
    "x-spectrogram-px-per-second": String(meta.pxPerSecond),
    "x-spectrogram-db": `${meta.dbFloor},${meta.dbCeiling}`,
    "x-spectrogram-hz": `${meta.fminHz},${meta.fmaxHz}`,
  };
}

export async function readSpectrogramBytes(file: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(file);
  } catch {
    return null;
  }
}

/**
 * ONE CLIP'S OWN TRACK, AS IT IS: its AAC frames stream-copied out of the MP4
 * into ADTS, so the browser decodes the model's sound without downloading the
 * picture. Nothing is re-encoded, mixed or written; ffmpeg's `-c:a copy` hands
 * over the packets it read. A clip with no audio stream answers 404.
 */
export async function filmTrackStream(projectId: string, shotId: string): Promise<{ stream: ReadableStream<Uint8Array>; etag: string } | { error: string; status: number }> {
  const read = await readFilm(projectId);
  if (!read) return { error: "Project not found.", status: 404 };
  const plan = read.plans.find((candidate) => candidate.shot.id === shotId);
  if (!plan?.shot.clip) return { error: "That shot has no clip.", status: 404 };
  const fact = plan.shot.clipRunId ? read.facts.get(plan.shot.clipRunId) : undefined;
  if (fact?.measurement?.track.state === "no generated track") return { error: "This clip carries no generated track.", status: 404 };
  const ffmpeg = await resolveFfmpeg();
  const child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", refToPath(plan.shot.clip), "-map", "0:a:0", "-vn", "-c:a", "copy", "-f", "adts", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
  const etag = `"track-${fact?.outputSha256 ?? `${plan.shot.clip.subfolder}/${plan.shot.clip.filename}`}"`;
  /* The first bytes, or the exit that came instead: a file with no audio stream exits with nothing written. */
  const first = await new Promise<Buffer | null>((resolve) => {
    child.stdout.once("data", (chunk: Buffer) => resolve(chunk));
    child.once("close", () => resolve(null));
    child.once("error", () => resolve(null));
  });
  if (!first) return { error: "This clip carries no audio stream.", status: 404 };
  child.stdout.pause();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(first));
      child.stdout.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
      child.stdout.on("end", () => controller.close());
      child.on("error", (error) => controller.error(error));
      child.stdout.resume();
    },
    cancel() {
      child.kill("SIGKILL");
    },
  });
  return { stream, etag };
}
