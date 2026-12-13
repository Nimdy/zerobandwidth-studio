"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FinalCutCard } from "@/components/final-cut-card";
import { TimelineShotReview } from "@/components/timeline-shot-review";
import { TimelineEditConversion } from "@/components/timeline-edit-conversion";
import { TimelineEditPanel } from "@/components/timeline-edit-panel";
import { TimelineBeatGrid } from "@/components/timeline-beat-grid";
import { TimelineBeatCut } from "@/components/timeline-beat-cut";
import { TimelineBeatMeasure } from "@/components/timeline-beat-measure";
import { TimelineSongReading } from "@/components/timeline-song-reading";
import { TimelineEditAudio } from "@/components/timeline-edit-audio";
import { planEditedTimeline, timelineEditMatchesTake, timelineEditSample, timelineEditPrerollSample, timelineEditMix, timelineEditDurationFrames, type TimelineEdit, type TimelineEditPlanEntry } from "@/lib/projects/timeline-edit";
import { ProjectSong } from "@/components/project-song";
import { projectAudioBed, projectSongAmbienceGain, shotSongSlices } from "@/lib/projects/project-song";
import { Badge, Button, PANEL_1, panelSurface, PanelTitle, STICKY_MEDIA } from "@/components/ui/primitives";
import { shotProductionState, StateChip } from "@/components/production/production-kit";
import { shotRenderInFlight } from "@/lib/projects/render-queue-order";
import { viewUrl } from "@/lib/api-client";
import { OutOfFilmBin, ShotOrderProposalPanel, ShotOrderTools, useShotOrderProposal } from "@/components/timeline/shot-order";
import { shotVisualAuthority } from "@/lib/projects/shot-visual-authority";
import { planRestoreOrder } from "@/lib/projects/shot-reorder";
import { cn, formatClock } from "@/lib/utils";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumbers } from "@/lib/projects/shot-number";

interface Segment {
  shot: Shot;
  start: number;
  end: number;
}

interface SceneBlock {
  id: string;
  sceneNumber: number;
  label: string;
  segments: Segment[];
  start: number;
  end: number;
}

/** Scene bands follow the cut, including repeated scenes and gaps after edits. */
function sceneBlocksFor(segments: Segment[]): SceneBlock[] {
  const blocks: SceneBlock[] = [];
  for (const segment of segments) {
    const sceneNumber = segment.shot.sceneNumber ?? 0;
    const previous = blocks.at(-1);
    if (previous && previous.sceneNumber === sceneNumber && Math.abs(previous.end - segment.start) < 0.001) {
      previous.segments.push(segment);
      previous.end = segment.end;
    } else {
      blocks.push({ id: segment.shot.id, sceneNumber, label: "", segments: [segment], start: segment.start, end: segment.end });
    }
  }
  const seen = new Map<number, number>();
  for (const block of blocks) {
    const part = (seen.get(block.sceneNumber) ?? 0) + 1;
    seen.set(block.sceneNumber, part);
    const name = block.sceneNumber > 0 ? `Scene ${block.sceneNumber}` : "Ungrouped";
    block.label = blocks.filter((other) => other.sceneNumber === block.sceneNumber).length > 1
      ? `${name} · part ${part}` : name;
  }
  return blocks;
}

const STATUS_TONE: Record<Shot["status"], string> = {
  draft: "border-line bg-panel-2",
  queued: "border-accent/60 bg-accent/10",
  rendering: "border-accent bg-accent/20 animate-pulse",
  completed: "border-good/60 bg-good/10",
  approved: "border-good bg-good/20",
  failed: "border-danger/60 bg-danger/10",
};

/** Pick a "nice" ruler step (seconds) so labels land ~every 90px. */
function niceStep(pxPerSecond: number): number {
  const target = 90 / pxPerSecond; // seconds per label
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((s) => s >= target) ?? 600;
}

export function TimelineView({
  project,
  selectedShotId,
  onSelectShot,
  onProjectUpdated,
  onOpenShot,
}: {
  project: Project;
  selectedShotId: string | null;
  onSelectShot: (shot: Shot) => void;
  onProjectUpdated?: (p: Project) => void;
  onOpenShot?: (shotId: string) => void;
}) {
  const [pps, setPps] = useState(10); // pixels per second (zoom)
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  /* The draft clip playing on its own controls: the screen hides its ▶ over a picture already moving. */
  const [clipPlaying, setClipPlaying] = useState(false);
  const [editPreview, setEditPreview] = useState<{ shotId: string; edit: TimelineEdit } | null>(null);
  const [sourceFramePreview, setSourceFramePreview] = useState<{ shotId: string; take: string; seconds: number } | null>(null);
  const [sceneSelection, setSceneSelection] = useState<{ blockId: string; cutKey: string } | null>(null);
  const scenePlaybackRef = useRef<SceneBlock | null>(null);
  const [env, setEnv] = useState<Float32Array | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const draftVideoRef = useRef<HTMLVideoElement>(null);
  const editedSeekRaf = useRef<number | null>(null);
  const reconcileEditedSeek = useRef<(video: HTMLVideoElement) => void>(() => {});
  const finalVideoRef = useRef<HTMLVideoElement>(null);
  const wallClockT0 = useRef(0);
  const audioClockActive = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Auto-follow yields to the user: any manual scroll pauses it for ~2s. Our
  // own scrollLeft writes fire onScroll too, so flag them to keep the timer
  // keyed to REAL user scrolls only.
  const lastUserScrollAt = useRef(0);
  const programmaticScroll = useRef(false);

  /*
   * The project song, when there is one (`Project.song`, since 2026-09-02).
   * The waveform is decoded in the browser from the served file and the audio
   * element is the clock. Beat ticks use the artist's saved manual grid;
   * the waveform itself does not infer tempo or sections.
   * Without a song the timeline lays shots out against elapsed runtime, as it
   * has since 2026-08-18.
   */
  const bed = projectAudioBed(project);
  const audioFile = bed?.track.ref ?? null;
  const audioSrc = audioFile ? viewUrl(audioFile) : null;
  const bedSeconds = bed?.track.durationSeconds ?? 0;

  // A cut may outlast its audio. Every explicit seek chooses its clock from
  // the requested cut time, before the media element can clamp that seek or
  // restart an ended track. The measured bed length covers unloaded metadata.
  const seekPlaybackClock = useCallback((t: number, resumeAudio: boolean) => {
    wallClockT0.current = performance.now() - t * 1000;
    const audio = audioRef.current;
    const seconds = audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration : bedSeconds || Infinity;
    audioClockActive.current = !!audioSrc && !!audio && t < seconds;
    if (!audio) return;
    audio.currentTime = Math.min(t, seconds);
    if (audioClockActive.current && resumeAudio) void audio.play().catch(() => {});
    else audio.pause();
  }, [audioSrc, bedSeconds]);

  // Layout: place each shot by its audio range, else sequentially by duration.
  const { segments, duration, editError, editedPlan } = useMemo(() => {
    const shots = [...project.shots].sort((a, b) => a.index - b.index).map(shot =>
      editPreview?.shotId === shot.id && timelineEditMatchesTake(editPreview.edit, shot.clip, shot.clipRunId)
        ? { ...shot, clipEdit: editPreview.edit } : shot);
    if (project.timelineEditMode) {
      try {
        const plan = planEditedTimeline(shots, project.timelineEditMode);
        return { segments: plan.map(entry => ({ shot: shots.find(shot => shot.id === entry.shotId)!, start: entry.start,
          end: entry.endFrame / project.timelineEditMode!.fps })),
          duration: (plan.at(-1)?.endFrame ?? 0) / project.timelineEditMode.fps, editError: null, editedPlan: plan };
      } catch (cause) {
        return { segments: [] as Segment[], duration: 0, editedPlan: [] as TimelineEditPlanEntry[],
          editError: cause instanceof Error ? cause.message : "Verify the selected takes before playing this edited cut." };
      }
    }
    /* The running-cursor rule now lives in `shotSongSlices`, beside the song it
     * is a rule about. It was duplicated here and in the edit preview; the a2v
     * render lane is a third reader, and three copies of a fold is how the
     * picture and the sound end up cut to different seconds. */
    const segs: Segment[] = shotSongSlices(shots).map((slice, index) => ({
      shot: shots[index], start: slice.start, end: slice.end,
    }));
    const dur = Math.max(
      1,
      0,
      ...segs.map((s) => s.end),
    );
    return { segments: segs, duration: dur, editError: null, editedPlan: [] as TimelineEditPlanEntry[] };
  }, [project.shots, project.timelineEditMode, editPreview]);
  // End parking must use the latest media even when a poll keeps the same cut duration.
  const playbackSegmentsRef = useRef(segments);
  playbackSegmentsRef.current = segments;
  const sceneBlocks = useMemo(() => sceneBlocksFor(segments), [segments]);
  const cutKey = JSON.stringify([project.id, segments.map(({ shot, start, end }) => [shot.id, shot.sceneNumber ?? 0, start, end, project.timelineEditMode ? shot.clipEdit : null])]);
  const scenePlayback = sceneSelection?.cutKey === cutKey
    ? sceneBlocks.find((block) => block.id === sceneSelection.blockId) ?? null : null;
  scenePlaybackRef.current = scenePlayback;
  useEffect(() => {
    if (sceneSelection && !scenePlayback) {
      setSceneSelection(null);
      audioRef.current?.pause();
      draftVideoRef.current?.pause();
      setPlaying(false);
    }
  }, [sceneSelection, scenePlayback]);

  const totalWidth = Math.ceil(duration * pps);
  const downbeats = useMemo(() => {
    const grid = project.song?.beatGrid;
    if (!grid) return [];
    const step = 60 / grid.bpm;
    const count = Math.max(0, Math.floor((Math.min(duration, project.song!.durationSeconds) - grid.offsetSeconds) / step) + 1);
    return Array.from({ length: count }, (_, index) => grid.offsetSeconds + index * step);
  }, [project.song, duration]);

  // Where each shot lands inside the stitched master. Prefer the seek map the
  // export FROZE into finalCut (setpts/crossfade-exact, missing files excluded,
  // immune to post-produce reorders); legacy masters without one fall back to
  // assuming butt-joined clips in current index order.
  const finalCutStarts = useMemo(() => {
    const map = new Map<string, { start: number; seconds: number; fps?: number }>();
    const frozen = project.finalCut?.timeline;
    if (frozen?.length) {
      for (const t of frozen) map.set(t.shotId, { start: t.start, seconds: t.seconds, fps: t.fps });
      return map;
    }
    let cursor = 0;
    for (const { shot } of segments) {
      if (!shot.clip) continue;
      const seconds =
        shot.audioStart != null && shot.audioEnd != null && shot.audioEnd > shot.audioStart
          ? shot.audioEnd - shot.audioStart
          : Math.max(1, shot.durationSeconds);
      map.set(shot.id, { start: cursor, seconds });
      cursor += seconds;
    }
    return map;
  }, [project.finalCut, segments]);

  // Park the final-cut monitor at the master's version of a project moment.
  // Paused seek only — the master plays on its own controls.
  const seekFinalCut = useCallback(
    (t: number) => {
      const video = finalVideoRef.current;
      if (!video) return;
      const seg = segments.find((s) => t >= s.start && t < s.end) ?? null;
      const slot = seg ? finalCutStarts.get(seg.shot.id) : null;
      if (seg && slot) {
        video.currentTime = Math.min(
          slot.start + (t - seg.start),
          slot.start + Math.max(0, slot.seconds - (slot.fps ? 1 / slot.fps : 0.05)),
        );
        return;
      }
      // Clip-less shot (the stitch skipped it): park where the last included
      // clip ENDS — i.e. the master moment nearest the gap, not one slot back.
      let fallback = 0;
      for (const s of segments) {
        if (s.start > t) break;
        const sl = finalCutStarts.get(s.shot.id);
        if (sl) fallback = sl.start + Math.max(0, sl.seconds - (sl.fps ? 1 / sl.fps : 0.05));
      }
      video.currentTime = Math.max(0, fallback);
    },
    [segments, finalCutStarts],
  );

  // Park the DRAFT monitor inside a shot's clip at the given offset. If that
  // clip is already mounted, seek it directly; otherwise remember the offset
  // and apply it when the (re)mounted element reports metadata. Pendings expire
  // fast so a scrub that never remounts can't haunt a later mount.
  const draftSeekRef = useRef<{ file: string; t: number; at: number } | null>(null);
  const parkDraft = useCallback((shot: Shot, offset: number) => {
    // Edited callers update the cut time/selection; the shared sample and
    // pending-seek coordinator apply the latest target after a seek completes.
    if (project.timelineEditMode) return;
    if (!shot.clip) return;
    const v = draftVideoRef.current;
    const sourceSeconds = Math.max(0, offset);
    if (v && v.dataset.clip === shot.clip.filename && v.readyState >= 1) {
      v.currentTime = sourceSeconds;
      draftSeekRef.current = null;
      return;
    }
    draftSeekRef.current = {
      file: shot.clip.filename,
      t: sourceSeconds,
      at: performance.now(),
    };
  }, [project.timelineEditMode]);

  const underPlayhead = useMemo(
    () => (scenePlayback?.segments ?? segments).find((s) => currentTime >= s.start && currentTime < s.end)?.shot ?? null,
    [segments, currentTime, scenePlayback],
  );
  // Prefer whatever actually has media so opening a project shows a rendered
  // scene: under-playhead-with-media → selected-with-media → any rendered shot →
  // else fall back to the under-playhead/selected shot (shows the badge + hint).
  const hasMedia = (s: Shot | null | undefined) => !!(s?.clip || s?.keyframe);
  const selected = segments.find((s) => s.shot.id === selectedShotId)?.shot
    ?? project.shots.find(shot => shot.id === selectedShotId) ?? null;
  const firstRendered = segments.find((s) => hasMedia(s.shot))?.shot
    ?? project.shots.find(shot => hasMedia(shot)) ?? null;
  // While playing, the preview FOLLOWS the playhead (a live sequence preview);
  // when paused, prefer whatever actually has media.
  // Paused: the user's CLICK wins (selecting shot 7 must show shot 7 — the
  // playhead previously outranked the selection and the preview never moved).
  /* Each Shot's "#N": its place in the film (`shotNumber`), never its stored order key. */
  const shotNo = shotNumbers(project.shots);
  const preview = playing
    ? underPlayhead ?? firstRendered ?? selected
    : (hasMedia(selected) ? selected : null) ??
      selected ??
      (hasMedia(underPlayhead) ? underPlayhead : null) ??
      firstRendered ??
      underPlayhead ??
      null;
  const previewAuthority = preview ? shotVisualAuthority(preview) : null;
  const previewSegment = segments.find(segment => segment.shot.id === preview?.id);
  const previewSample = project.timelineEditMode && previewSegment?.shot.clipEdit
    ? timelineEditSample(previewSegment.shot.clipEdit,
      Math.floor(Math.max(0, currentTime - previewSegment.start) * project.timelineEditMode.fps + 1e-8)) : null;
  const previewTake = JSON.stringify([preview?.clip, preview?.clipRunId, preview?.clipEdit?.source.sha256]);
  /* A different take mounts paused: its own play state starts over. */
  useEffect(() => { setClipPlaying(false); }, [previewTake]);
  const inspectingSource = sourceFramePreview && sourceFramePreview.shotId === preview?.id && sourceFramePreview.take === previewTake ? sourceFramePreview : null;
  const onCutClock = !inspectingSource && previewSegment && currentTime >= previewSegment.start && currentTime < previewSegment.end;
  const videoMix = onCutClock ? timelineEditMix(editedPlan, Math.floor(currentTime * (project.timelineEditMode?.fps ?? 24) + 1e-8), "video") : [];
  const nextEntry = onCutClock ? editedPlan[editedPlan.findIndex(entry => entry.shotId === preview?.id) + 1] : undefined;
  // Decode upcoming handles before their short fades begin, without playing
  // their sound or showing them until the shared clock assigns a nonzero weight.
  const incomingPicture = videoMix.length > 1 ? videoMix[1]
    : nextEntry && (nextEntry.edit.videoOverlapFrames ?? 0) > 0 ? { entry: nextEntry,
      sample: timelineEditPrerollSample(nextEntry.edit, -nextEntry.edit.videoOverlapFrames!), weight: 0 } : null;
  const incomingShot = incomingPicture ? segments.find(segment => segment.shot.id === incomingPicture.entry.shotId)?.shot : null;
  const audioSources = onCutClock ? timelineEditMix(editedPlan, currentTime * (project.timelineEditMode?.fps ?? 24), "audio").flatMap(source => {
    const shot = segments.find(segment => segment.shot.id === source.entry.shotId)?.shot;
    return shot ? [{ shot, sourceSeconds: source.sample.sourceSeconds, holding: source.sample.holding, weight: source.weight }] : [];
  }) : undefined;
  if (audioSources && nextEntry && (nextEntry.edit.audioOverlapFrames ?? 0) > 0 && !audioSources.some(source => source.shot.id === nextEntry.shotId)) {
    const shot = segments.find(segment => segment.shot.id === nextEntry.shotId)?.shot;
    if (shot) audioSources.push({ shot, sourceSeconds: nextEntry.edit.inFrame * nextEntry.edit.source.fpsDenominator / nextEntry.edit.source.fpsNumerator
      - nextEntry.edit.audioOverlapFrames! / nextEntry.edit.outputFps, holding: false, weight: 0 });
  }
  const editingShot = (editPreview && segments.find(segment => segment.shot.id === editPreview.shotId)?.shot) ?? selected ?? preview;
  const editingSegment = segments.find(segment => segment.shot.id === editingShot?.id);
  const orderedEditShots = [...project.shots].sort((a, b) => a.index - b.index);
  const editingIndex = orderedEditShots.findIndex(shot => shot.id === editingShot?.id);
  const previousEdit = orderedEditShots[editingIndex - 1]?.clipEdit;
  const previousEditFrames = previousEdit ? timelineEditDurationFrames(previousEdit) : 0;
  const editingCutStart = editingSegment?.start ?? orderedEditShots.slice(0, Math.max(0, editingIndex))
    .reduce((frames, shot) => frames + (shot.clipEdit ? timelineEditDurationFrames(shot.clipEdit) : 0), 0) / (project.timelineEditMode?.fps ?? 24);
  useEffect(() => {
    if (editPreview && !project.shots.some(shot => shot.id === editPreview.shotId
      && timelineEditMatchesTake(editPreview.edit, shot.clip, shot.clipRunId))) setEditPreview(null);
  }, [project.shots, editPreview]);
  const syncEditedDraft = useCallback((video: HTMLVideoElement) => {
    video.pause();
    // Replacing currentTime during an unfinished native seek can starve the
    // decoder. Finish one seek, then reconcile to the latest cut sample.
    if (video.seeking) return;
    const target = inspectingSource?.seconds ?? previewSample?.sourceSeconds;
    if (target == null || editError) { video.pause(); return; }
    const sourceFps = preview?.clipEdit ? preview.clipEdit.source.fpsNumerator / preview.clipEdit.source.fpsDenominator : 24;
    // Native media timestamps round to microseconds. Seeking at a frame's
    // leading edge can decode its predecessor; its midpoint selects it safely.
    const seekTarget = (Math.round(target * sourceFps) + 0.5) / sourceFps;
    if (Math.abs(video.currentTime - seekTarget) >= 0.25 / sourceFps) video.currentTime = seekTarget;
    // Picture follows the shared discrete frame map. Native playback would
    // show intermediate source frames that the exported output never uses.
    video.pause();
  }, [previewSample?.sourceSeconds, previewSample?.holding, inspectingSource, playing, editError, preview?.clipEdit]);
  reconcileEditedSeek.current = syncEditedDraft;
  useEffect(() => () => {
    if (editedSeekRaf.current !== null) cancelAnimationFrame(editedSeekRaf.current);
  }, [previewTake]);
  useEffect(() => {
    if (editError) { setPlaying(false); audioRef.current?.pause(); draftVideoRef.current?.pause(); }
  }, [editError]);


  // React changing autoPlay from false→true does not start an already-mounted
  // <video>. The first selected clip is commonly mounted before the user hits
  // Play, while later clips remount as the playhead advances and therefore play
  // correctly. Keep the draft monitor tied to the transport explicitly.
  useEffect(() => {
    const video = draftVideoRef.current;
    if (!video || !preview?.clip) return;
    if (video.dataset.clip !== preview.clip.filename) return;
    if (project.timelineEditMode) { syncEditedDraft(video); return; }
    if (playing) {
      void video.play().catch(() => {
        // Browser policy can still reject if the user gesture was lost. The
        // transport state remains visible; the controls let the user start it.
      });
      return;
    }
    video.pause();
  }, [playing, preview?.clip?.filename, project.timelineEditMode, syncEditedDraft]);

  // Decode the song once into a peak envelope for the waveform.
  useEffect(() => {
    if (!audioSrc) {
      setEnv(null);
      setAudioDuration(0);
      return;
    }
    let alive = true;
    let ctx: AudioContext | null = null;
    (async () => {
      try {
        const resp = await fetch(audioSrc);
        const buf = await resp.arrayBuffer();
        const Ctx =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        ctx = new Ctx();
        const decoded = await ctx.decodeAudioData(buf);
        const ch = decoded.getChannelData(0);
        const N = 2400;
        const block = Math.max(1, Math.floor(ch.length / N));
        const peaks = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          let max = 0;
          const base = i * block;
          for (let j = 0; j < block; j++) {
            const v = Math.abs(ch[base + j] || 0);
            if (v > max) max = v;
          }
          peaks[i] = max;
        }
        if (alive) {
          setEnv(peaks);
          setAudioDuration(decoded.duration);
        }
      } catch {
        if (alive) {
          setEnv(null);
          setAudioDuration(0);
        }
      } finally {
        // Always release the AudioContext, even on decode failure / unmount.
        if (ctx) await ctx.close().catch(() => {});
      }
    })();
    return () => {
      alive = false;
    };
  }, [audioSrc]);

  // Draw the waveform scaled to the current zoom.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const h = canvas.height;
    ctx.clearRect(0, 0, canvas.width, h);
    ctx.fillStyle = "rgba(0,200,255,0.35)";
    if (env && env.length) {
      const mid = h / 2;
      // The envelope covers the SONG's duration; map it to the song's own pixel
      // span so peaks stay aligned to the ruler even when shots run past the song.
      const wfWidth = audioDuration > 0 ? audioDuration * pps : totalWidth;
      const drawTo = Math.min(totalWidth, Math.ceil(wfWidth));
      for (let x = 0; x < drawTo; x++) {
        const peak = env[Math.min(env.length - 1, Math.floor((x / wfWidth) * env.length))] || 0;
        const bar = Math.max(1, peak * (h - 2));
        ctx.fillRect(x, mid - bar / 2, 1, bar);
      }
    } else {
      // Fallback: section-energy bars from the analysis (or a flat line).
      const sections: { start: number; end: number; level: string; energy: number }[] = [];
      if (sections.length) {
        for (const s of sections) {
          const x = Math.floor(s.start * pps);
          const w = Math.max(1, Math.floor((s.end - s.start) * pps));
          const bar = Math.max(2, s.energy * (h - 2));
          ctx.fillRect(x, (h - bar) / 2, w, bar);
        }
      } else {
        ctx.fillRect(0, h / 2, totalWidth, 1);
      }
    }
  }, [env, totalWidth, pps, audioDuration]);

  // Audio owns the clock while it plays; the wall clock carries the remaining
  // cut after the bed ends, and owns silent projects and seeks beyond the bed.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    // Anchor lives in a ref so a mid-playback scrub can re-anchor the clock
    // (seekAt/filmstrip call seekPlaybackClock) instead of being reverted by the
    // next frame's tick.
    wallClockT0.current = performance.now() - currentTime * 1000;
    const tick = () => {
      const audio = audioRef.current;
      let t = (performance.now() - wallClockT0.current) / 1000;
      if (audioSrc && audioClockActive.current && audio) {
        t = audio.currentTime;
        wallClockT0.current = performance.now() - t * 1000;
        if (audio.ended) audioClockActive.current = false;
      }
      const range = scenePlaybackRef.current;
      const end = range?.end ?? duration;
      if (t >= end) {
        audioRef.current?.pause();
        if (audioRef.current) audioRef.current.currentTime = end;
        draftVideoRef.current?.pause();
        setCurrentTime(end);
        setPlaying(false);
        const last = (range?.segments ?? playbackSegmentsRef.current).at(-1);
        if (last) {
          const offset = Math.max(0, last.end - last.start - 1 / Math.max(1, project.timelineEditMode?.fps ?? last.shot.fps));
          onSelectShot(last.shot);
          parkDraft(last.shot, offset);
          seekFinalCut(last.start + offset);
        }
        return;
      }
      setCurrentTime(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, audioSrc, duration]);

  // Follow the playhead while playing: once it passes ~60% of the viewport,
  // scroll so it holds that spot — unless the user scrolled in the last ~2s.
  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current;
    if (!el) return;
    if (performance.now() - lastUserScrollAt.current < 2000) return;
    const target = Math.min(
      Math.max(0, currentTime * pps - el.clientWidth * 0.6),
      el.scrollWidth - el.clientWidth,
    );
    if (Math.abs(el.scrollLeft - target) < 1) return;
    programmaticScroll.current = true;
    el.scrollLeft = target;
  }, [playing, currentTime, pps]);

  // Zoom anchored at the playhead: remember its on-screen x, re-aim scrollLeft
  // after the new width has laid out so the playhead doesn't jump.
  const zoomAnchor = useRef<{ time: number; x: number } | null>(null);
  /* THE CUT FILLS ITS WIDTH (2026-11-16): at the old fixed 10 px a second a 5 s shot was a 50 px sliver. Until the
     artist zooms, the timeline fits the whole cut to the space it has, so each shot's frame is as wide as its share
     of the film. Any zoom, Fit included, hands the scale back to the artist. */
  const autoFit = useRef(true);
  const zoomTo = useCallback(
    (next: number) => {
      autoFit.current = false;
      const el = scrollRef.current;
      if (el) zoomAnchor.current = { time: currentTime, x: currentTime * pps - el.scrollLeft };
      setPps(next);
    },
    [currentTime, pps],
  );
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    zoomAnchor.current = null;
    const target = Math.min(
      Math.max(0, anchor.time * pps - anchor.x),
      el.scrollWidth - el.clientWidth,
    );
    if (Math.abs(el.scrollLeft - target) < 1) return;
    programmaticScroll.current = true;
    el.scrollLeft = target;
  }, [pps]);

  const fitZoom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // clientWidth includes the p-2 padding (8px each side).
    zoomTo(Math.max(2, Math.floor((el.clientWidth - 16) / duration)));
  }, [zoomTo, duration]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || duration <= 0) return;
    const fit = () => {
      if (!autoFit.current || el.clientWidth <= 16) return;
      setPps(Math.max(2, Math.min(60, Math.floor((el.clientWidth - 16) / duration))));
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [duration]);

  const clearScenePlayback = useCallback(() => {
    scenePlaybackRef.current = null;
    setSceneSelection(null);
  }, []);

  const togglePlay = useCallback(() => {
    if (editError) return;
    setSourceFramePreview(null);
    clearScenePlayback();
    if (playing) {
      audioRef.current?.pause();
      setPlaying(false);
      return;
    }
    // Restart from the top when the playhead is parked at the end.
    const start = currentTime >= duration - 0.05 ? 0 : currentTime;
    setCurrentTime(start);
    seekPlaybackClock(start, true);
    setPlaying(true);
  }, [playing, currentTime, duration, clearScenePlayback, seekPlaybackClock, editError]);

  function jumpScene(block: SceneBlock) {
    setSourceFramePreview(null);
    clearScenePlayback();
    audioRef.current?.pause();
    setPlaying(false);
    const first = block.segments[0];
    onSelectShot(first.shot);
    setCurrentTime(first.start);
    seekPlaybackClock(first.start, false);
    parkDraft(first.shot, 0);
    seekFinalCut(first.start);
  }

  function playScene(block: SceneBlock) {
    jumpScene(block);
    scenePlaybackRef.current = block;
    setSceneSelection({ blockId: block.id, cutKey });
    seekPlaybackClock(block.start, true);
    setPlaying(true);
  }

  function seekAt(e: React.PointerEvent<HTMLElement>) {
    setSourceFramePreview(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const t = Math.max(0, Math.min(duration, (e.clientX - rect.left) / pps));
    const range = scenePlaybackRef.current;
    if (range && (t < range.start || t >= range.end)) clearScenePlayback();
    setCurrentTime(t);
    seekPlaybackClock(t, playing);
    // A scrub is an explicit "go to this moment": load the shot under it into
    // the draft monitor at the matching in-clip offset (selection follows).
    const seg = (scenePlaybackRef.current?.segments ?? segments).find((s) => t >= s.start && t < s.end)
      ?? (t === duration ? segments.at(-1) : undefined);
    if (seg) {
      onSelectShot(seg.shot);
      parkDraft(seg.shot, t - seg.start);
    }
    seekFinalCut(t); // one timeline, two playheads
  }

  // Press-drag scrubbing: capture the pointer so the drag keeps seeking even
  // once it leaves the strip; capture auto-releases on pointerup.
  function scrubDown(e: React.PointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekAt(e);
  }
  function scrubMove(e: React.PointerEvent<HTMLElement>) {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) seekAt(e);
  }

  /*
   * A DRAG MAKES A PROPOSAL (P3, spec §2.4): it no longer reorders the cut the moment it lands. The drop asks for a Shot
   * order proposal (the same planner as ever: legacy fixed slots or edited contiguous take timing), the card under the
   * strip shows the whole cut before and after with every consequence, and only Accept writes. Restore order and the
   * chosen shot's tools are proposals too.
   */
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropPos, setDropPos] = useState<number | null>(null);
  const order = useShotOrderProposal({ projectId: project.id, onProjectChanged: (updated) => onProjectUpdated?.(updated) });
  const reordering = order.asking;

  async function commitReorder(insertPos: number) {
    if (!dragId) return;
    const ids = segments.map((s) => s.shot.id);
    const from = ids.indexOf(dragId);
    if (from === -1) return;
    const index = from < insertPos ? insertPos - 1 : insertPos;
    if (index === from) return;
    await order.propose([{ op: "move", shot: dragId, index }]);
  }

  async function restoreOrder() {
    if (!project.originalShotOrder?.length) return;
    await order.propose([{ op: "order", order: planRestoreOrder(project.shots, project.originalShotOrder) }]);
  }

  // Offer the escape hatch only while the current order differs from what a
  // restore would produce (snapshot order, minus deleted, plus new at the end).
  const canRestoreOrder = useMemo(() => {
    const og = project.originalShotOrder;
    if (!og?.length) return false;
    const current = segments.map((s) => s.shot.id);
    return planRestoreOrder(project.shots, og).some((id, i) => id !== current[i]);
  }, [project.originalShotOrder, project.shots, segments]);

  const step = niceStep(pps);
  const ticks: number[] = [];
  for (let t = 0; t <= duration; t += step) ticks.push(t);

  const doneCount = segments.filter(
    (s) => s.shot.stage === "done" || s.shot.status === "approved",
  ).length;

  const hasFinalCut = !!project.finalCut;
  const showShotReview = !!(preview && onProjectUpdated);
  const monitorH = "h-[44vh] max-h-[520px] min-h-[260px]";

  return (
    <div className="flex flex-col gap-3">
      {/* THE EDIT, LED BY ITS PLAYER (2026-09-27): the draft monitor sat under four analysis cards, 1,552px down on
          Love Has a Shape, and scrolled away from the timeline that drives it. From xl it is held in the left column
          (STICKY_MEDIA) beside the song, the transport and the timeline (the owner, 2026-09-24: "I shouldn't have to scroll
          to see the timeline and video audio areas"), then the shot's review and the cut's tools; below xl the same order
          stacks, player first. Placement only: the same elements and handlers. */}
      <div className="flex flex-col gap-3 xl:grid xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] xl:items-start xl:gap-5">
      {/* NEITHER MONITOR SHRINKS (2026-09-27): held, the column is never taller than the screen and scrolls itself when
          both monitors do not fit. Allowed to shrink, the draft monitor was squeezed while its picture kept its 16:9
          height, so the picture ran past the monitor's clipped edge and took the native scrub bar with it (21px at
          1366x768, 23 at 1280x720 with a final cut beneath). */}
      <div data-edit-player className={`flex min-w-0 flex-col gap-3 ${STICKY_MEDIA}`}>
        {/* THE CUT ON A SCREEN (2026-11-16): black, lit by its own glow, with the cut's progress under it, so the edit
            plays like a film. The screen's ▶ is the transport's own toggle; nothing new plays or writes. */}
        <div
          className={`relative flex ${monitorH} w-full shrink-0 flex-col overflow-hidden rounded-2xl bg-black shadow-[0_30px_80px_-40px_rgb(0_0_0/0.9)] ring-1 ${playing ? "ring-accent/60" : "ring-line-strong/50"} xl:h-auto xl:max-h-none xl:min-h-0 ${
            hasFinalCut || showShotReview ? "" : "mx-auto max-w-4xl"
          }`}
        >
          <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-white/10 bg-black/80 px-3 py-1.5">
            <span className="text-meta font-semibold tracking-widest text-muted">
              🎞 DRAFT
            </span>
            {preview && (
              <Badge tone="neutral">
                #{shotNo.get(preview.id) ?? preview.index} · {preview.label}
              </Badge>
            )}
            {previewAuthority?.openingUsesPreviousFinalFrame && (
              <Badge tone="accent">Continues from previous shot</Badge>
            )}
            {playing && (
              <span className="flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-2xs font-medium text-danger">
                <span className="size-1.5 animate-pulse rounded-full bg-danger" /> LIVE
              </span>
            )}
            <span className="ml-auto hidden text-2xs text-muted sm:inline">
              click a shot to load it · drag to propose a new order
            </span>
          </div>
          <div className="relative min-h-0 flex-1 bg-black xl:aspect-video xl:flex-none">
            {preview?.clip ? (
              <video
                ref={draftVideoRef}
                key={project.timelineEditMode ? previewTake : preview.clip.filename}
                data-clip={preview.clip.filename}
                src={`${viewUrl(preview.clip)}${project.timelineEditMode && preview.clipEdit ? `&timelineSource=${preview.clipEdit.source.sha256}` : ""}`}
                poster={
                  preview.keyframe && !previewAuthority?.openingUsesPreviousFinalFrame
                    ? viewUrl(preview.keyframe)
                    : undefined
                }
                autoPlay={playing && !project.timelineEditMode}
                /* NEVER LOOPED (2026-09-25). An LTX take is a whole number of 8-frame
                   steps, so it often ends a few frames before its slot does; looped,
                   the draft flashed the take's OPENING frame just before the cut, and
                   on a pull-back that is a different picture. The export holds the
                   last frame, and so does the draft. */
                loop={false}
                muted
                playsInline
                controls={!playing && !project.timelineEditMode}
                onPlay={() => setClipPlaying(true)} onPause={() => setClipPlaying(false)}
                onSeeked={(event) => {
                  if (!project.timelineEditMode) return;
                  const video = event.currentTarget;
                  if (draftVideoRef.current !== video) return;
                  if (editedSeekRaf.current !== null) cancelAnimationFrame(editedSeekRaf.current);
                  editedSeekRaf.current = requestAnimationFrame(() => {
                    editedSeekRaf.current = null;
                    if (draftVideoRef.current === video) reconcileEditedSeek.current(video);
                  });
                }}
                onLoadedMetadata={(e) => {
                  if (project.timelineEditMode) { syncEditedDraft(e.currentTarget); return; }
                  // Apply the offset a scrub queued before this clip mounted.
                  // Works while playing too (autoplay continues from there);
                  // stale pendings (>3s, never got their mount) are dropped so
                  // natural sequence playback always starts clips at 0.
                  const pending = draftSeekRef.current;
                  if (!pending) return;
                  if (performance.now() - pending.at > 3000) {
                    draftSeekRef.current = null;
                    return;
                  }
                  if (e.currentTarget.dataset.clip === pending.file) {
                    e.currentTarget.currentTime = pending.t;
                    draftSeekRef.current = null;
                  }
                }}
                className="h-full w-full object-contain"
              />
            ) : preview?.keyframe ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={viewUrl(preview.keyframe)}
                alt={preview.label}
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-muted">
                {segments.length ? "Render a scene to preview it here" : "No scenes yet"}
              </div>
            )}
            {incomingShot?.clip && incomingPicture && <TimelineEditOverlapPicture key={`${incomingShot.id}:${incomingPicture.entry.edit.source.sha256}`} shot={incomingShot}
              seconds={incomingPicture.sample.sourceSeconds} opacity={incomingPicture.weight} />}
            {!playing && !clipPlaying && segments.length > 0 && !editError && (
              <button type="button" aria-label="Play the whole cut" title={audioSrc ? "Play the full cut with the song" : "Play the full cut"}
                onClick={() => togglePlay()}
                className="focusable group absolute left-1/2 top-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-2xl text-fg ring-1 ring-white/40 backdrop-blur-sm transition hover:scale-105 hover:bg-accent hover:text-bg hover:ring-accent motion-reduce:hover:scale-100">
                <span aria-hidden className="translate-x-0.5">▶</span><span className="sr-only">Play the cut</span>
              </button>
            )}
          </div>
          {/* The cut's progress: each shot a segment in its own length, filled up to the playhead. */}
          {segments.length > 0 && duration > 0 && (
            <div aria-hidden data-cut-progress="" className="relative flex h-2 w-full shrink-0 gap-px bg-black">
              {segments.map(({ shot, start, end }) => (
                <span key={shot.id} className="relative h-full overflow-hidden bg-white/15" style={{ width: `${((end - start) / duration) * 100}%` }}>
                  <span className={`absolute inset-y-0 left-0 ${shot.status === "approved" ? "bg-good" : shot.clip ? "bg-accent" : "bg-warm/70"}`}
                    style={{ width: `${Math.max(0, Math.min(1, (currentTime - start) / Math.max(0.001, end - start))) * 100}%` }} />
                </span>
              ))}
            </div>
          )}
        </div>
        <FinalCutCard
          project={project}
          onUpdated={(p) => onProjectUpdated?.(p)}
          videoRef={finalVideoRef}
          className={`${monitorH} shrink-0`}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
      {/* The song: what the cut is measured against, and the audio the master carries. */}
      {/* ONE EMPTY-STATE CARD WITH NO SONG (2026-09-27): three bare "Attach a song to…" lines sat outside any card; the
          beat tools below it only render with a song, and this card says what attaching one opens, with the picker in it. */}
      <div data-empty-song={project.song ? undefined : "true"} className={project.song ? "flex flex-wrap items-center gap-3" : cn(panelSurface(1, "dashed"), "space-y-3 p-4")}>
        {project.song ? null : <div>
          <PanelTitle as="h3">Cut to a song</PanelTitle>
          <p className="mt-1 text-xs text-muted">Attach one to cut against it: its beat grid, its measured beats, a reading of its sections and a cut snapped to the beat all read the song. Until then each shot keeps the length of its take.</p>
        </div>}
        <div className={project.song ? "contents" : "flex flex-wrap items-center gap-3"}>
        <ProjectSong project={project} onChanged={(next) => onProjectUpdated?.(next)} />
        <ProjectSong project={project} slot="voiceover" onChanged={(next) => onProjectUpdated?.(next)} />
        {bed && Math.abs(duration - bed.track.durationSeconds) >= 0.5 && (
          <Badge tone={duration > bed.track.durationSeconds ? "warm" : "neutral"}>
            cut {duration > bed.track.durationSeconds ? "over" : "under"} the {bed.slot === "song" ? "song" : "narration"} by{" "}
            {formatClock(Math.abs(duration - bed.track.durationSeconds))}
          </Badge>
        )}
        </div>
      </div>

      {/* Transport */}
      <div data-transport="" className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          size="md"
          onClick={togglePlay}
          disabled={segments.length === 0}
          title={playing ? "Pause playback and leave scene mode" : audioSrc ? "Play the full cut with the song" : "Play the full cut (silent project)"}
          className="size-10 rounded-full! px-0! text-base!"
        >
          {playing ? "⏸" : "▶"}
        </Button>
        <span className="font-mono text-sm text-fg">
          {formatClock(currentTime)} <span className="text-muted">/ {formatClock(duration)}</span>
        </span>
        {scenePlayback && <Badge tone="accent">Scene only: {scenePlayback.label}</Badge>}
        <div className="ml-auto flex items-center gap-2">
          {canRestoreOrder && (
            <Button
              variant="subtle"
              size="sm"
              onClick={restoreOrder}
              disabled={reordering}
              title="Propose the shots back in their pre-drag order"
            >
              ↺ OG order
            </Button>
          )}
          <span className="text-meta text-muted">
            {doneCount}/{segments.length} rendered
          </span>
          <Button
            variant="subtle"
            size="sm"
            onClick={() => zoomTo(Math.max(2, pps - 4))}
            title="Zoom out"
          >
            −
          </Button>
          <Button
            variant="subtle"
            size="sm"
            onClick={() => zoomTo(Math.min(60, pps + 4))}
            title="Zoom in"
          >
            +
          </Button>
          <Button
            variant="subtle"
            size="sm"
            onClick={fitZoom}
            title="Zoom so the whole timeline fits"
          >
            Fit
          </Button>
        </div>
      </div>

      {sceneBlocks.length > 0 && (
        <nav aria-label="Scenes in cut order" className="flex gap-2 overflow-x-auto pb-1">
          {sceneBlocks.map((block) => (
            <div key={block.id} className={cn(panelSurface(2, scenePlayback?.id === block.id ? "selected" : "default"), "shrink-0 px-3 py-2")}>
              <div className="text-xs font-medium text-fg">{block.label}</div>
              <div className="mb-1 text-2xs text-muted">{block.segments.length} {block.segments.length === 1 ? "shot" : "shots"} · {formatClock(block.start)}–{formatClock(block.end)}</div>
              <Button size="sm" variant="ghost" aria-label={`Jump to ${block.label}`} onClick={() => jumpScene(block)}>Jump</Button>
              <Button size="sm" variant="subtle" aria-label={`Play ${block.label}`} onClick={() => playScene(block)}>▶ Play</Button>
            </div>
          ))}
        </nav>
      )}

      {/* Scrolling timeline */}
      <div
        ref={scrollRef}
        onScroll={() => {
          if (programmaticScroll.current) {
            programmaticScroll.current = false;
            return;
          }
          lastUserScrollAt.current = performance.now();
        }}
        className={cn(PANEL_1, "overflow-x-auto p-2")}
      >
        <div className="relative" style={{ width: totalWidth }}>
          {/* Ruler */}
          <div
            className="relative h-6 cursor-pointer border-b border-line"
            onPointerDown={scrubDown}
            onPointerMove={scrubMove}
          >
            {ticks.map((t) => (
              <span
                key={t}
                className="absolute top-0 flex h-full items-center border-l border-line pl-1 text-2xs text-muted"
                style={{ left: t * pps }}
              >
                {formatClock(t)}
              </span>
            ))}
          </div>

          {/* Waveform + downbeats */}
          <div
            className="relative cursor-pointer"
            onPointerDown={scrubDown}
            onPointerMove={scrubMove}
          >
            <canvas ref={canvasRef} width={totalWidth} height={48} className="block w-full" />
            {downbeats.length > 0 &&
              downbeats.map((b, i) => (
                <span
                  key={i}
                  data-beat-seconds={b}
                  className="absolute top-0 h-full w-px bg-warm/25"
                  style={{ left: b * pps }}
                />
              ))}
          </div>

          {/* Scene bands share the filmstrip's actual time positions. */}
          <div aria-hidden="true" className="relative mt-2 h-6">
            {sceneBlocks.map((block) => (
              <div key={block.id} title={block.label}
                className={`absolute inset-y-0 truncate rounded-sm border-l px-1 text-2xs leading-6 ${scenePlayback?.id === block.id ? "border-accent bg-accent/20 text-accent" : "border-line-strong bg-panel-2 text-muted"}`}
                style={{ left: block.start * pps, width: (block.end - block.start) * pps }}>
                {block.label}
              </div>
            ))}
          </div>

          {/* Shots filmstrip — drag a shot to re-flow it through the slots */}
          <div
            className="relative mt-2 h-28"
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              const rect = e.currentTarget.getBoundingClientRect();
              const t = (e.clientX - rect.left) / pps;
              setDropPos(segments.filter((s) => (s.start + s.end) / 2 < t).length);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dropPos != null) void commitReorder(dropPos);
              setDropPos(null);
              setDragId(null);
            }}
          >
            {dragId && dropPos != null && segments.length > 0 && (
              <div
                className="pointer-events-none absolute top-0 z-20 h-full w-0.5 rounded bg-accent"
                style={{
                  left:
                    (dropPos < segments.length
                      ? segments[dropPos].start
                      : segments[segments.length - 1].end) * pps,
                }}
              />
            )}
            {segments.map(({ shot, start, end }) => {
              const w = Math.max(24, (end - start) * pps);
              const selected = shot.id === selectedShotId;
              const authority = shotVisualAuthority(shot);
              return (
                <button
                  key={shot.id}
                  type="button"
                  draggable={!reordering}
                  onDragStart={(e) => {
                    setDragId(shot.id);
                    e.dataTransfer.setData("text/plain", shot.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDropPos(null);
                  }}
                  onClick={() => {
                    setSourceFramePreview(null);
                    if (scenePlaybackRef.current && !scenePlaybackRef.current.segments.some((s) => s.shot.id === shot.id)) clearScenePlayback();
                    onSelectShot(shot);
                    // A click is also a seek — draft playhead AND the final-cut
                    // monitor both jump to this shot's moment.
                    setCurrentTime(start);
                    seekPlaybackClock(start, playing);
                    parkDraft(shot, 0);
                    const slot = finalCutStarts.get(shot.id);
                    if (slot && finalVideoRef.current) {
                      finalVideoRef.current.currentTime = slot.start;
                    }
                  }}
                  title={`#${shotNo.get(shot.id) ?? shot.index} ${shot.label} · ${formatClock(start)}–${formatClock(end)}`}
                  className={`absolute top-0 flex h-28 cursor-grab flex-col overflow-hidden rounded-lg border text-left transition-shadow active:cursor-grabbing ${
                    STATUS_TONE[shot.status]
                  } ${selected ? "ring-2 ring-accent shadow-[0_0_24px_-8px_var(--color-accent)]" : "hover:ring-1 hover:ring-line-strong"} ${
                    dragId === shot.id ? "opacity-40" : ""
                  }`}
                  style={{ left: start * pps, width: w }}
                >
                  <div className="relative min-h-0 flex-1 overflow-hidden">
                    {shot.clip && authority.openingUsesPreviousFinalFrame ? (
                      <video
                        src={viewUrl(shot.clip)}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                    ) : shot.keyframe ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={viewUrl(shot.keyframe, { width: 320 })}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="h-full w-full bg-linear-to-br from-panel-2 to-bg" />
                    )}
                    {shotRenderInFlight(shot) && <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden"><span className="zb-prod-scan absolute inset-y-0 -left-1/2 w-1/2 bg-linear-to-r from-transparent via-accent/35 to-transparent" /></span>}
                    {w >= 96 && <StateChip state={shotProductionState(shot)} className="absolute right-1 top-1" />}
                    {shot.clip && (
                      <span className="absolute bottom-1 left-1 text-2xs">▶</span>
                    )}
                    {w >= 56 && <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-3xs text-fg">{(end - start).toFixed(1)}s</span>}
                    {authority.openingUsesPreviousFinalFrame && (
                      <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-3xs uppercase tracking-wider text-accent">
                        continues
                      </span>
                    )}
                  </div>
                  <div className="truncate border-t border-white/10 px-1.5 py-1 text-2xs leading-tight">
                    <span className="font-mono text-muted">#{shotNo.get(shot.id) ?? shot.index}</span>{" "}
                    {shot.label}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Playhead */}
          <div
            className="pointer-events-none absolute top-0 z-10 w-px bg-warm"
            style={{ left: currentTime * pps, height: "100%" }}
          >
            <span className="absolute -left-1 -top-1 size-2 rounded-full bg-warm" />
          </div>
        </div>
      </div>

      {selectedShotId && !project.storyboardBoard?.panels.some((panel) => panel.film !== undefined) && segments.some((segment) => segment.shot.id === selectedShotId) && <ShotOrderTools project={project} shotId={selectedShotId} order={order}
        splitAt={(() => { const segment = segments.find((entry) => entry.shot.id === selectedShotId); return segment && currentTime > segment.start && currentTime < segment.end ? currentTime - segment.start : null; })()} />}
      <ShotOrderProposalPanel order={order} />
      <OutOfFilmBin project={project} order={order} />
      {project.timelineEditMode && editingShot?.clip && onProjectUpdated && <TimelineEditPanel
        key={`${project.id}:${editingShot.id}:${JSON.stringify(editingShot.clip)}:${editingShot.clipRunId ?? ""}:${editingShot.clipEdit?.source.sha256 ?? ""}`}
        projectId={project.id} shot={editingShot} onProjectUpdated={onProjectUpdated}
        beatGrid={project.song?.beatGrid} cutStart={editingCutStart}
        previousFrames={previousEditFrames}
        onPreviewJoin={side => {
          const index = segments.findIndex(segment => segment.shot.id === editingShot.id);
          const target = side === "before" ? segments[index - 1] : segments[index];
          if (!target) return;
          const time = side === "before" ? target.end - 1 / project.timelineEditMode!.fps : target.start;
          setPlaying(false); setSourceFramePreview(null); onSelectShot(target.shot); setCurrentTime(time); seekPlaybackClock(time, false);
        }}
        onDraftChange={(edit) => { setPlaying(false); audioRef.current?.pause(); setSourceFramePreview(null); setEditPreview(edit ? { shotId: editingShot.id, edit } : null); }}
        onPreviewFrame={(edit, frame) => {
          setPlaying(false); audioRef.current?.pause();
          onSelectShot(editingShot);
          setSourceFramePreview({ shotId: editingShot.id, take: JSON.stringify([editingShot.clip, editingShot.clipRunId, edit.source.sha256]), seconds: frame * edit.source.fpsDenominator / edit.source.fpsNumerator });
        }}
      />}
      {editError && <p role="alert" className="text-xs text-danger">{editError} Use Verify current takes to refresh the cut.</p>}
      {editPreview && <p role="status" className="text-xs text-warm">Unsaved trim/hold preview. Save the edit before exporting.</p>}
      {project.timelineEditMode && <TimelineEditAudio project={project} shot={preview} clipSeconds={Math.max(0, currentTime - (previewSegment?.start ?? 0))}
        currentTime={currentTime} sources={audioSources} playing={playing && !editError && !inspectingSource} />}
      {project.timelineEditMode && (project.voiceover?.ref || (project.song?.ref && projectSongAmbienceGain(project.song) > 0 && project.shots.some(shot => shot.keepAmbience)))
        && <p className="text-xs text-muted">Preview uses the saved audio levels. Final export also applies audio ducking.</p>}
        {preview && onProjectUpdated && (
          <div className="min-w-0">
            <TimelineShotReview
              key={preview.id}
              project={project}
              shot={preview}
              onProjectUpdated={onProjectUpdated}
              onOpenShot={onOpenShot}
            />
          </div>
        )}
      {/* THE CUT'S TOOLS, after the edit they serve: a trim or hold mode, then the song's grid, its measured beats, its
          reading and the snap, in the order a producer works. Each reads the song and renders nothing without one; the
          song card above is then the one empty state. */}
      {onProjectUpdated && <TimelineEditConversion key={project.id} project={project} onProjectUpdated={onProjectUpdated} />}
      {onProjectUpdated && <TimelineBeatGrid key={`${project.id}:${JSON.stringify(project.song?.ref)}:${project.song?.attachedAt ?? ""}`} project={project} onProjectUpdated={onProjectUpdated} />}
      {/* Between the typed grid and the cut, in the order a producer works:
          type a tempo if you know it, or measure the file if you do not, then
          cut. Measuring wins while it exists, so it belongs after the thing it
          overrides and before the thing that consumes it. */}
      {onProjectUpdated && <TimelineBeatMeasure key={`measure:${project.id}:${JSON.stringify(project.song?.ref)}:${project.song?.attachedAt ?? ""}`} project={project} onProjectUpdated={onProjectUpdated} />}
      {/* Beside the beats it also measures: the reading finds the tempo octave
          and the sections, and remounts with the song for the same reason. */}
      {onProjectUpdated && <TimelineSongReading key={`reading:${project.id}:${JSON.stringify(project.song?.ref)}:${project.song?.attachedAt ?? ""}`} project={project} onProjectUpdated={onProjectUpdated} />}
      {/* Beside the grid it reads, because a producer who just typed a tempo is
          the producer who wants the cut on it. Remounts with the song for the
          same reason the grid does: a new track is a new set of beats. */}
      {onProjectUpdated && <TimelineBeatCut key={`cut:${project.id}:${JSON.stringify(project.song?.ref)}:${project.song?.attachedAt ?? ""}`} project={project} onProjectUpdated={onProjectUpdated} />}
      </div>
      </div>

      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          onEnded={(event) => {
            if (!audioClockActive.current) return;
            audioClockActive.current = false;
            wallClockT0.current = performance.now() - event.currentTarget.currentTime * 1000;
          }}
          className="hidden"
        />
      )}
    </div>
  );
}

/** A second exact-source frame is composited only over its incoming video handle. */
function TimelineEditOverlapPicture({ shot, seconds, opacity }: { shot: Shot; seconds: number; opacity: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const latest = useRef(seconds);
  latest.current = seconds;
  const sync = useCallback((video: HTMLVideoElement) => {
    video.pause();
    if (video.seeking) return;
    const source = shot.clipEdit!.source, fps = source.fpsNumerator / source.fpsDenominator;
    const target = (Math.round(latest.current * fps) + .5) / fps;
    if (Math.abs(video.currentTime - target) >= .25 / fps) video.currentTime = target;
  }, [shot.clipEdit]);
  useEffect(() => { if (ref.current) sync(ref.current); }, [seconds, sync]);
  return <video ref={ref} data-timeline-overlap={shot.id} data-source-seconds={seconds} src={`${viewUrl(shot.clip!)}&timelineSource=${shot.clipEdit!.source.sha256}`}
    preload="auto" muted playsInline loop={false} className="pointer-events-none absolute inset-0 h-full w-full bg-black object-contain" style={{ opacity }}
    onLoadedMetadata={event => sync(event.currentTarget)} onSeeked={event => sync(event.currentTarget)} />;
}
