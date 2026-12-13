import "server-only";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { LTX_A2V_PACKAGE_ID } from "@/lib/comfy/ltx-package-selection";
import { ltx25Frames, ltx25TakeSeconds } from "@/lib/comfy/ltx-timing";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { probeAudioSeconds, refToPath, resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { withShotSourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { directorOwnedShotFields } from "@/lib/projects/planning/director-motion";
import { storyboardPanelArtistEdited } from "@/lib/projects/planning/compose-panel";
import { getProject, updateShot } from "@/lib/projects/store";
import { getVoice } from "@/lib/projects/voice-store";
import type { ComfyRef, Project, Shot, ShotVoiceLine, Voice } from "@/lib/projects/types";
import {
  VOICE_LINE_DEFAULT_OFFSET_SECONDS,
  VOICE_LINE_MAX_OFFSET_SECONDS,
  voiceLineTimingRefusal,
} from "@/lib/projects/voice-line";

const execFileP = promisify(execFile);

/**
 * PUTTING A LINE ON A SHOT, AND FREEZING IT FOR A RUN (2026-09-29, §8ck).
 *
 * Setting a line PINS the shot to the audio-to-video lane, because that is the
 * only lane that hears an input, and remembers the shot's own pin so removing
 * the line gives it back. The pin goes through `updateShot`, so the machine's
 * own refusal applies unchanged: the lane is Spark-only and the RTX 5090 is
 * refused there with its usual sentence, never here with a second one.
 */
export class VoiceLineError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "VoiceLineError";
    this.status = status;
  }
}

/** The length the GRAPH renders for this shot, which is what the line has to fit. */
export function shotTakeSeconds(shot: Pick<Shot, "durationSeconds" | "fps">): number {
  const fps = shot.fps || 24;
  return ltx25Frames(ltx25TakeSeconds(shot.durationSeconds), fps) / fps;
}

/** The sample's decoded length, measured from its bytes rather than the record's rounded field. */
export async function voiceLineSeconds(voice: Voice): Promise<number> {
  const file = refToPath(voice.audio);
  try {
    await fs.access(file);
  } catch {
    throw new VoiceLineError(`The line “${voice.label}” has no audio file any more.`, 409);
  }
  return probeAudioSeconds(file);
}

function directorRefusal(project: Project, shot: Shot): string | null {
  const owned = directorOwnedShotFields({
    shot,
    panels: project.storyboardBoard?.panels ?? [],
    patch: { ltxPackageId: LTX_A2V_PACKAGE_ID },
    artistEdited: storyboardPanelArtistEdited,
  });
  return owned.length > 0
    ? "This shot's lane is planned by the Director from its board panel, and a line needs the audio-to-video lane. "
      + "Change the panel's plan (or edit the panel's words, which makes it yours) and refresh the shots from the board."
    : null;
}

/**
 * Give this shot a line from the Voice Library. Refuses a sample that is gone,
 * a line that does not end inside the take, and a Director-planned lane.
 */
export async function setShotVoiceLine(
  projectId: string,
  shotId: string,
  input: { readonly voiceId: string; readonly offsetSeconds?: number },
): Promise<{ project: Project; shot: Shot }> {
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId);
  if (!project || !shot) throw new VoiceLineError("Shot not found.", 404);
  const voice = await getVoice(input.voiceId);
  if (!voice) throw new VoiceLineError("No such line in the Voice Library.", 404);
  const offsetSeconds = input.offsetSeconds ?? shot.voiceLine?.offsetSeconds ?? VOICE_LINE_DEFAULT_OFFSET_SECONDS;
  if (!Number.isFinite(offsetSeconds) || offsetSeconds < 0 || offsetSeconds > VOICE_LINE_MAX_OFFSET_SECONDS) {
    throw new VoiceLineError(`The line's start must be between 0 and ${VOICE_LINE_MAX_OFFSET_SECONDS} seconds.`, 400);
  }
  const refusal = voiceLineTimingRefusal({
    shotLabel: shot.label,
    offsetSeconds,
    lineSeconds: await voiceLineSeconds(voice),
    takeSeconds: shotTakeSeconds(shot),
  });
  if (refusal) throw new VoiceLineError(refusal, 400);
  const director = directorRefusal(project, shot);
  if (director) throw new VoiceLineError(director, 409);
  const current = shot.voiceLine ?? null;
  const unchanged = current?.voiceId === voice.id && current.offsetSeconds === offsetSeconds;
  const voiceLine: ShotVoiceLine = {
    voiceId: voice.id,
    offsetSeconds,
    /* A second line keeps the pin the FIRST one displaced, or removing it would restore the a2v pin itself. */
    priorLtxPackageId: current ? current.priorLtxPackageId : shot.ltxPackageId ?? null,
    /* A new line or a new start is a different take: no earlier Run spoke it. */
    runIds: unchanged ? current.runIds : [],
  };
  return withShotSourceMutationMaintenance(projectId, shotId, "Give the shot a line", async () => {
    const updated = await updateShot(projectId, shotId, { voiceLine, ltxPackageId: LTX_A2V_PACKAGE_ID });
    if (!updated) throw new VoiceLineError("Shot not found.", 404);
    return { project: (await getProject(projectId))!, shot: updated };
  });
}

/** Take the line off this shot and give it back the lane it had before. */
export async function clearShotVoiceLine(projectId: string, shotId: string): Promise<{ project: Project; shot: Shot }> {
  const project = await getProject(projectId);
  const shot = project?.shots.find((candidate) => candidate.id === shotId);
  if (!project || !shot) throw new VoiceLineError("Shot not found.", 404);
  const line = shot.voiceLine;
  if (!line) return { project, shot };
  const director = directorRefusal(project, shot);
  if (director) throw new VoiceLineError(director, 409);
  return withShotSourceMutationMaintenance(projectId, shotId, "Take the shot's line off", async () => {
    const updated = await updateShot(projectId, shotId, { voiceLine: null, ltxPackageId: line.priorLtxPackageId });
    if (!updated) throw new VoiceLineError("Shot not found.", 404);
    return { project: (await getProject(projectId))!, shot: updated };
  });
}

/**
 * THE TRACK A RUN HEARS: the line placed at its start and padded with silence
 * past the end of the take, as 48 kHz stereo like a song.
 *
 * Padded because `TrimAudioDuration` clamps and never pads, and
 * `LTXVConcatAVLatent.fit_audio` then leaves a short audio latent's tail
 * UNMASKED "so the model generates it" (§8br): a bare line shorter than its
 * take would render with invented sound after the last word. Half a second
 * past the take keeps the trim inside real samples whatever the rounding.
 */
export async function composeVoiceLineTrack(input: {
  readonly voice: Voice;
  readonly offsetSeconds: number;
  readonly takeSeconds: number;
  readonly runId: string;
}): Promise<ComfyRef> {
  const ref: ComfyRef = { filename: `${input.runId}.wav`, subfolder: "audio/voice-lines", type: "output" };
  const out = path.join(OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(out), { recursive: true });
  const total = (input.takeSeconds + 0.5).toFixed(6);
  const delayMs = Math.round(input.offsetSeconds * 1000);
  await execFileP(await resolveFfmpeg(), [
    "-y", "-v", "error", "-i", refToPath(input.voice.audio),
    "-af", `aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay=delays=${delayMs}:all=1,apad=whole_dur=${total},atrim=end=${total}`,
    "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", out,
  ], { timeout: 120_000 });
  return ref;
}
