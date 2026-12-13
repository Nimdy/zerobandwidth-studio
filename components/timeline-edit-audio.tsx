"use client";
import { useCallback, useEffect, useRef } from "react";
import { viewUrl } from "@/lib/api-client";
import { projectSongAmbienceGain, projectSongRef, projectVoiceoverRef } from "@/lib/projects/project-song";
import type { Project, Shot } from "@/lib/projects/types";

export interface EditedAudioSource { shot: Shot; sourceSeconds: number; holding: boolean; weight: number }
function EditedClipAudio({ project, source, playing }: { project: Project; source: EditedAudioSource; playing: boolean }) {
  const clipRef = useRef<HTMLAudioElement>(null);
  const { shot, sourceSeconds, holding, weight } = source;
  const gain = projectSongRef(project) ? (shot.keepAmbience === true ? projectSongAmbienceGain(project.song) : 0) : 1;
  const src = shot.clip && shot.clipEdit ? `${viewUrl(shot.clip)}&timelineSource=${shot.clipEdit.source.sha256}` : null;
  const sync = useCallback((audio: HTMLAudioElement, force = false) => {
    const limit = Number.isFinite(audio.duration) ? audio.duration : Infinity;
    const target = Math.min(sourceSeconds, limit);
    if (force || Math.abs(audio.currentTime - target) >= (playing ? 0.04 : 0.005)) audio.currentTime = target;
    audio.volume = Math.min(1, Math.max(0, gain * weight));
    if (!playing || holding || gain === 0 || weight === 0 || target >= limit) audio.pause();
    else void audio.play().catch(() => {});
  }, [sourceSeconds, gain, weight, playing, holding]);
  useEffect(() => { if (clipRef.current) sync(clipRef.current); }, [sync, src]);
  useEffect(() => { const audio = clipRef.current; return () => audio?.pause(); }, [src]);
  return src ? <audio ref={clipRef} data-timeline-audio="clip" data-shot={shot.id} src={src} preload="auto" loop={false} onLoadedMetadata={event => sync(event.currentTarget, true)} /> : null;
}
/** Edited picture and each overlapping source audio follow the same cut clock. */
export function TimelineEditAudio({ project, shot, clipSeconds, currentTime, playing, sources }: {
  project: Project; shot: Shot | null; clipSeconds: number;
  currentTime: number; playing: boolean; sources?: readonly EditedAudioSource[];
}) {
  const narrationRef = useRef<HTMLAudioElement>(null);
  const hasSong = Boolean(projectSongRef(project));
  // The parent already plays narration when it is the only attached bed.
  const narration = hasSong && projectVoiceoverRef(project) ? project.voiceover : null;
  const narrationSrc = narration ? viewUrl(narration.ref) : null;
  const edit = shot?.clipEdit;
  const nativeFps = edit ? edit.source.fpsNumerator / edit.source.fpsDenominator : 24;
  const retainedSeconds = edit ? (edit.outFrame - edit.inFrame) / nativeFps : 0;
  const clipSources = sources ?? (shot && edit ? [{ shot, sourceSeconds: edit.inFrame / nativeFps + Math.min(clipSeconds, retainedSeconds), holding: clipSeconds >= retainedSeconds, weight: 1 }] : []);
  const syncNarration = useCallback((audio: HTMLAudioElement) => {
    const limit = Number.isFinite(audio.duration) ? audio.duration : narration?.durationSeconds ?? 0;
    const target = Math.min(currentTime, limit);
    if (Math.abs(audio.currentTime - target) >= 0.025) audio.currentTime = target;
    audio.volume = 1;
    if (!playing || currentTime >= limit) audio.pause();
    else void audio.play().catch(() => {});
  }, [currentTime, playing, narration?.durationSeconds]);
  useEffect(() => {
    const voice = narrationRef.current;
    return () => { voice?.pause(); };
  }, [narrationSrc]);
  useEffect(() => {
    if (narrationRef.current) syncNarration(narrationRef.current);
  }, [syncNarration, narrationSrc]);
  return <>
    {clipSources.map(source => <EditedClipAudio key={`${source.shot.id}:${source.shot.clipEdit?.source.sha256}`} project={project} source={source} playing={playing} />)}
    {narrationSrc && <audio key={narrationSrc} ref={narrationRef} data-timeline-audio="narration" src={narrationSrc} preload="auto" loop={false}
      onLoadedMetadata={event => syncNarration(event.currentTarget)} />}
  </>;
}
