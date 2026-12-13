import "server-only";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { OUTPUT_DIR, saveOutputFile } from "@/lib/comfy/comfy-io";
import { probeAudioSeconds, refToPath } from "@/lib/comfy/ffmpeg";
import {
  PROJECT_SONG_MAX_BYTES,
  PROJECT_SONG_ROOT,
  buildProjectSong,
  projectSongDisplayName,
  projectSongExtension,
  projectSongFilename,
  projectSongOwnedBy,
  projectSongSubfolder,
  validateAmbienceGain,
  type ProjectAudioSlot,
  type ProjectSongExtension,
} from "@/lib/projects/project-song";
import { resolveRadioTrack } from "@/lib/projects/radio-shelf";
import { getProject, setProjectSong, removeProjectAudioIfUnreferenced } from "@/lib/projects/store";
import { readSongAfterAttach } from "@/lib/projects/song-reading-server";
import type { ComfyRef, Project, ProjectSong } from "@/lib/projects/types";

/**
 * THE PROJECT SONG, the half that touches disk.
 *
 * Attaching is copy, measure, store -- in that order, and a failure at any
 * step removes what the earlier steps wrote. The measurement is ffmpeg
 * decoding the copied file (`probeAudioSeconds`), which is CPU work of a few
 * hundred milliseconds and touches no model, no GPU slot and no guardian;
 * it is the same call the voice library has used since epic #43.
 *
 * Every dependency is injectable so the protocol is tested against a temp
 * directory and a scripted probe, without ffmpeg. The defaults are the real
 * ones.
 */
export interface ProjectSongDependencies {
  saveFile(subfolder: string, filename: string, bytes: Uint8Array): Promise<ComfyRef>;
  /** Removes a song file this lane wrote. MUST refuse anything outside the songs root. */
  removeFile(ref: ComfyRef): Promise<void>;
  measureSeconds(ref: ComfyRef): Promise<number>;
  readRadioTrack(
    requested: unknown,
  ): Promise<{ bytes: Uint8Array; title: string; ext: ProjectSongExtension } | null>;
  newId(): string;
  now(): string;
}

export type ProjectSongAttachOutcome =
  | { outcome: "attached"; project: Project }
  | { outcome: "not-found"; reason: string }
  | { outcome: "refused"; reason: string };

/** Only ever removes a file under `<output>/songs/`; a ref pointing anywhere else is left alone. */
export async function removeOwnedSongFile(ref: ComfyRef, outputDir: string = OUTPUT_DIR): Promise<void> {
  const root = path.resolve(outputDir, PROJECT_SONG_ROOT);
  const target = path.resolve(outputDir, ref.subfolder ?? "", ref.filename);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return;
  await fs.rm(target, { force: true }).catch(() => undefined);
}

const DEFAULT_DEPENDENCIES: ProjectSongDependencies = {
  saveFile: saveOutputFile,
  removeFile: (ref) => removeOwnedSongFile(ref),
  measureSeconds: (ref) => probeAudioSeconds(refToPath(ref)),
  async readRadioTrack(requested) {
    const track = await resolveRadioTrack(requested);
    if (!track) return null;
    const ext = projectSongExtension(track.file);
    if (!ext) return null;
    return { bytes: new Uint8Array(await fs.readFile(track.path)), title: track.title, ext };
  },
  newId: () => randomUUID(),
  now: () => new Date().toISOString(),
};

async function attach(
  projectId: string,
  input: { bytes: Uint8Array; name: string; ext: ProjectSongExtension; source: ProjectSong["source"] },
  deps: ProjectSongDependencies,
  slot: ProjectAudioSlot,
): Promise<ProjectSongAttachOutcome> {
  const project = await getProject(projectId);
  if (!project) return { outcome: "not-found", reason: "Project not found." };
  if (input.bytes.byteLength > PROJECT_SONG_MAX_BYTES) {
    return {
      outcome: "refused",
      reason: `A song must be under ${PROJECT_SONG_MAX_BYTES / (1024 * 1024)}MB.`,
    };
  }
  if (input.bytes.byteLength === 0) return { outcome: "refused", reason: "That file is empty." };

  const ref = await deps.saveFile(
    projectSongSubfolder(projectId),
    projectSongFilename(deps.newId(), input.ext, slot),
    input.bytes,
  );
  const seconds = await deps.measureSeconds(ref).catch(() => 0);
  const built = buildProjectSong({
    ref,
    name: input.name,
    durationSeconds: seconds,
    source: input.source,
    attachedAt: deps.now(),
  });
  if (!built.ok) {
    await deps.removeFile(ref);
    return { outcome: "refused", reason: built.reason };
  }

  const saved = await setProjectSong(projectId, built.song, slot);
  if (saved.outcome === "missing") {
    await deps.removeFile(ref);
    return { outcome: "not-found", reason: "Project not found." };
  }
  /* The replaced song's bytes go with it -- but only a file this lane wrote for this project. */
  if (saved.previous && projectSongOwnedBy(saved.previous.ref, projectId)) {
    const ref = saved.previous.ref;
    await removeProjectAudioIfUnreferenced(projectId, ref, () => deps.removeFile(ref));
  }
  /* A no-op until H15 passes (`SONG_READER_RUNS_ON_ATTACH`); then the song is
   * read in the background by the same code as "Read the song". */
  if (slot === "song") readSongAfterAttach(projectId);
  return { outcome: "attached", project: saved.project };
}

export async function attachProjectSongFromUpload(
  projectId: string,
  file: { name: string; bytes: Uint8Array },
  deps: ProjectSongDependencies = DEFAULT_DEPENDENCIES,
  slot: ProjectAudioSlot = "song",
): Promise<ProjectSongAttachOutcome> {
  const ext = projectSongExtension(file.name);
  if (!ext) return { outcome: "refused", reason: "A song must be a wav, mp3, flac, ogg or m4a file." };
  const name = projectSongDisplayName(file.name) || "Untitled track";
  return attach(projectId, { bytes: file.bytes, name, ext, source: "upload" }, deps, slot);
}

export async function attachProjectSongFromRadio(
  projectId: string,
  requested: unknown,
  deps: ProjectSongDependencies = DEFAULT_DEPENDENCIES,
  slot: ProjectAudioSlot = "song",
): Promise<ProjectSongAttachOutcome> {
  const track = await deps.readRadioTrack(requested);
  if (!track) return { outcome: "not-found", reason: "That track is not on the radio shelf." };
  return attach(projectId, { bytes: track.bytes, name: track.title, ext: track.ext, source: "radio" }, deps, slot);
}

/** Set how loud kept clip audio sits under the song. Changes no file; the song stays attached. */
export async function setProjectSongAmbienceGain(
  projectId: string,
  gain: number,
): Promise<{ outcome: "saved"; project: Project } | { outcome: "not-found"; reason: string } | { outcome: "refused"; reason: string }> {
  const clean = validateAmbienceGain(gain);
  if (clean === null) return { outcome: "refused", reason: "ambienceGain must be a number from 0 to 1." };
  const project = await getProject(projectId);
  if (!project) return { outcome: "not-found", reason: "Project not found." };
  if (!project.song) return { outcome: "refused", reason: "Attach a song first." };
  const saved = await setProjectSong(projectId, { ...project.song, ambienceGain: clean });
  if (saved.outcome === "missing") return { outcome: "not-found", reason: "Project not found." };
  return { outcome: "saved", project: saved.project };
}

export async function detachProjectSong(
  projectId: string,
  deps: ProjectSongDependencies = DEFAULT_DEPENDENCIES,
  slot: ProjectAudioSlot = "song",
): Promise<{ outcome: "detached"; project: Project } | { outcome: "not-found"; reason: string }> {
  const saved = await setProjectSong(projectId, null, slot);
  if (saved.outcome === "missing") return { outcome: "not-found", reason: "Project not found." };
  if (saved.previous && projectSongOwnedBy(saved.previous.ref, projectId)) {
    const ref = saved.previous.ref;
    await removeProjectAudioIfUnreferenced(projectId, ref, () => deps.removeFile(ref));
  }
  return { outcome: "detached", project: saved.project };
}
