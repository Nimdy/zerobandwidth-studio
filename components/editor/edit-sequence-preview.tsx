"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { Button, CONTROL_SURFACE, PANEL_2, PanelTitle, Segmented } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { editInstancesNear, editPictureFit, sampleEditSequence, type EditSequence, type EditSequencePlan, type EditSource } from "@/lib/projects/edit-sequence";
import type { EditSourceCandidate } from "@/lib/projects/edit-sequence-state";
import type { EditTrimFrame, EditTrimView } from "@/components/editor/edit-sequence-timeline";
import { EDIT_TRIM_LOOP_SECONDS, editMediaUrl, editSpriteCell, editSpriteLayout, editTrimLoopFrame } from "@/lib/projects/edit-media";
import { EDIT_TITLE_FONT_STACK, editTitleLayout, editTitlesAt } from "@/lib/projects/edit-titles";
import { editProxyFrame, editProxyFramesSupported, editProxyPreviousSecond, editProxyState, onEditProxyFrames, want as wantProxyFrame } from "@/lib/projects/edit-proxy-frames";
import { cn } from "@/lib/utils";

/** What the pointer skims on the timeline (spec §4.7): a take's native frame, shown from its sprite without moving the playhead. */
export interface EditSkim { readonly source: EditSource; readonly nativeFrame: number; readonly label: string }

/**
 * THE TITLES ON THE PREVIEW'S CANVAS (P6): the same layout the export hands libass (`editTitleLayout`), the same frames
 * (`editTitlesAt`), the same colours and fades. Exported for the mounted test, which reads what was drawn.
 */
export function drawEditTitles(context: Pick<CanvasRenderingContext2D, "save" | "restore" | "fillText" | "strokeText" | "fillRect" | "measureText"> & { font: string; fillStyle: unknown; strokeStyle: unknown; lineWidth: number; globalAlpha: number; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline; lineJoin: CanvasLineJoin },
  sequence: EditSequence, frame: number): number {
  const visible = editTitlesAt(sequence, frame);
  for (const span of visible) {
    const title = span.title, layout = editTitleLayout(title.kind, sequence.width, sequence.height), style = layout.style;
    context.save();
    context.globalAlpha = span.opacity;
    context.font = `${style.bold ? "bold " : ""}${layout.fontSize}px ${EDIT_TITLE_FONT_STACK}`;
    context.textBaseline = "top"; context.textAlign = style.align === "left" ? "left" : "center"; context.lineJoin = "round";
    const lines = title.text.split("\n").flatMap(paragraph => {
      const words = paragraph.split(/\s+/).filter(Boolean), out: string[] = [];
      for (const word of words) { const line = out.length ? `${out[out.length - 1]} ${word}` : word; if (out.length && context.measureText(line).width > layout.maxWidth) out.push(word); else if (out.length) out[out.length - 1] = line; else out.push(word); }
      return out.length ? out : [""];
    });
    const block = lines.length * layout.lineHeight, top = style.valign === "middle" ? (sequence.height - block) / 2 : sequence.height - layout.marginY - block;
    const x = style.align === "left" ? layout.marginX : sequence.width / 2;
    lines.forEach((line, at) => {
      const y = top + at * layout.lineHeight;
      if (title.background) {
        const width = context.measureText(line).width, left = style.align === "left" ? x : x - width / 2;
        context.fillStyle = title.background; context.fillRect(left - layout.padding, y - layout.padding / 2, width + 2 * layout.padding, layout.lineHeight + layout.padding);
      }
      if (layout.outline && !title.background) { context.strokeStyle = "#000000"; context.lineWidth = layout.outline * 2; context.strokeText(line, x, y); }
      context.fillStyle = title.color; context.fillText(line, x, y);
    });
    context.restore();
  }
  return visible.length;
}

export function EditSequencePreview({ sequence, plan, frame, playing, source, sourcePoster, trim, onFrame, onPlaying, onMarkIn, onMarkOut, onPreviewReady, onTransportReady,
  projectId, proxy = false, onProxy, rate = 1, reverse = false, scrubAudio = false, skim = null, trimLoop = true, plain = false }: {
  sequence: EditSequence; plan: EditSequencePlan; frame: number; playing: boolean;
  source: EditSource | EditSourceCandidate | null;
  onFrame: (frame: number) => void; onPlaying: (playing: boolean) => void;
  onMarkIn: (frame: number) => void; onMarkOut: (frame: number) => void;
  sourcePoster?: string;
  onPreviewReady?: (preview: (() => void) | null) => void;
  /** While an edge, cut or clip is dragged: the frames either side of the edit, shown two-up over Program (spec §4.2). */
  trim?: EditTrimView | null;
  /** The shared transport's play/pause, for the keyboard (Space, J, K, L): the same toggle as the Play button. */
  onTransportReady?: (toggle: (() => void) | null) => void;
  /** P6: the project, to read each frozen source's proxy and sprite. Without it the monitor plays the originals. */
  projectId?: string;
  /** Play from the proxies (a keyframe every second, decoded around the playhead) rather than the full takes. */
  proxy?: boolean;
  onProxy?: (value: boolean) => void;
  /** The forward shuttle's speed (L, L again): 1, 2 or 4. */
  rate?: number;
  /** The editor is shuttling backwards (J): pictures come from frames decoded around the playhead, never a seeking <video>. */
  reverse?: boolean;
  /** Play a moment of the sound under the playhead each time it moves while paused. */
  scrubAudio?: boolean;
  skim?: EditSkim | null;
  /** THE DIRECTOR'S PLAYER (owner, 2026-12-07, paraphrased: pressing Program does nothing, and what do Proxy and Full even mean?): the
      picture at its own shape, Play, the time and one bar to drag. No monitor tabs, no proxy choice, no frame counter. */
  plain?: boolean;
  /** The trim monitor loops one second either side of the edit (spec §4.2). */
  trimLoop?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const audios = useRef(new Map<string, HTMLAudioElement>());
  const videoRefs = useRef(new Map<string, (element: HTMLVideoElement | null) => void>());
  const audioRefs = useRef(new Map<string, (element: HTMLAudioElement | null) => void>());
  const sourceMedia = useRef<HTMLMediaElement | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const audioNodes = useRef(new WeakMap<HTMLMediaElement, GainNode>());
  const connected = useRef(new Set<GainNode>());
  const painting = useRef<number | null>(null);
  const videoActive = useRef(new Set<string>());
  const mediaWaiting = useRef(new Set<string>());
  const lastPainted = useRef(-1);
  const [diagnostics, setDiagnostics] = useState({ waiting: 0, sourceLag: 0, skipped: 0 });
  const clock = useRef({ anchor: 0, emitted: -1, buffering: false });
  const latest = useRef({ sequence, plan, frame, playing, proxy, reverse, rate, projectId }); latest.current = { sequence, plan, frame, playing, proxy, reverse, rate, projectId };
  /* P6: a source whose proxy would not play falls back to its full take; WebCodecs decodes around the playhead where it can. */
  const [fallback, setFallback] = useState<ReadonlySet<string>>(() => new Set());
  const fallbackRef = useRef(fallback); fallbackRef.current = fallback;
  const decodes = useCallback((sha256: string) => {
    const { proxy: useProxy, projectId: project } = latest.current;
    return !!useProxy && !!project && !fallbackRef.current.has(sha256) && editProxyFramesSupported() && editProxyState(sha256) !== "failed";
  }, []);
  /** Until when (performance.now) an audio scrub owns the sound elements. */
  const scrubbing = useRef(0);
  const [sourceTime, setSourceTime] = useState(0);
  const [monitor, setMonitor] = useState<"program" | "source">("program");
  const [hasPainted, setHasPainted] = useState(false);
  const [sourceState, setSourceState] = useState({ ready: false, loading: true, seeking: false, progress: null as number | null, error: null as string | null });
  const previewAction = useRef<() => void>(() => {});
  const [error, setError] = useState<string | null>(null);
  const [seekDraft, setSeekDraft] = useState(String(frame));
  const [editingSeek, setEditingSeek] = useState(false);
  useEffect(() => { if (!editingSeek) setSeekDraft(String(frame)); }, [frame, editingSeek]);
  const sourceId = source ? "id" in source ? source.id : source.key : null;
  const sourceMetadata = source && "fpsNumerator" in source ? source : null;
  const sourceFrame = sourceMetadata ? Math.min(sourceMetadata.frameCount - 1, Math.floor(sourceTime * sourceMetadata.fpsNumerator / sourceMetadata.fpsDenominator)) : 0;
  useEffect(() => {
    setSourceTime(0); sourceMedia.current?.pause();
    setSourceState({ ready: false, loading: true, seeking: false, progress: null, error: null });
    if (sourceMedia.current) observeSourceMedia(sourceMedia.current);
    if (!sourceId) setMonitor("program");
  }, [sourceId]);
  useEffect(() => { onPreviewReady?.(() => previewAction.current()); return () => onPreviewReady?.(null); }, [onPreviewReady]);
  const toggleAction = useRef<() => void>(() => {});
  useEffect(() => { onTransportReady?.(() => toggleAction.current()); return () => onTransportReady?.(null); }, [onTransportReady]);
  const sourceUrl = source ? `${viewUrl(source.ref)}${"sha256" in source ? `&editSource=${source.sha256}` : ""}` : null;
  function videoRef(id: string) {
    if (!videoRefs.current.has(id)) videoRefs.current.set(id, element => {
      if (element) videos.current.set(id, element); else { videos.current.get(id)?.pause(); videos.current.delete(id); }
    });
    return videoRefs.current.get(id)!;
  }
  function audioRef(id: string) {
    if (!audioRefs.current.has(id)) audioRefs.current.set(id, element => {
      if (element) audios.current.set(id, element); else { audios.current.get(id)?.pause(); audios.current.delete(id); }
    });
    return audioRefs.current.get(id)!;
  }

  const synchronizePictures = useCallback(() => {
    const { sequence: current, plan: currentPlan, frame: currentFrame, playing: moving, reverse: backwards, rate: speed, projectId: project } = latest.current;
    const sample = sampleEditSequence(currentPlan, currentFrame);
    /* Paused, skimmed or shuttling backwards, a picture WebCodecs can decode comes from memory; its <video> is left alone. */
    const decoded = new Set<string>();
    if (!moving && project) for (const layer of sample.video.flatMap(track => track.layers)) {
      const sha = current.sources.find(row => row.id === layer.sourceId)?.sha256;
      if (!sha || !decodes(sha)) continue;
      wantProxyFrame(project, sha, layer.sourceFrame);
      if (backwards) {
        decoded.add(layer.instanceId);
        const ahead = editProxyPreviousSecond(sha, layer.sourceFrame);
        if (ahead !== null && layer.sourceFrame - ahead <= 8) wantProxyFrame(project, sha, ahead);
      }
    }
    const pictures = sample.video.flatMap(track => track.layers).filter(layer => !decoded.has(layer.instanceId));
    const sounds = sample.audio.filter(layer => !layer.holding && layer.gain > 0);
    const active = new Set(pictures.map(layer => layer.instanceId));
    const audible = new Set(sounds.map(layer => layer.instanceId));
    for (const [id, media] of videos.current) if (!active.has(id)) media.pause();
    for (const [id, media] of audios.current) {
      const layer = sounds.find(row => row.instanceId === id);
      gainFor(media, layer?.gain ?? 0);
      if (!audible.has(id)) media.pause();
    }
    // Prepare the nearest incoming instance on each track at its immutable
    // first picture/sound, including real pre-roll. A paused decoder must not
    // chase the moving playhead before its instance becomes active.
    for (const { track, entries } of currentPlan.tracks) {
      const next = entries.find(entry => entry.prerollStartFrame > currentFrame);
      if (!next || next.prerollStartFrame > currentFrame + current.fps * 2) continue;
      const upcoming = sampleEditSequence(currentPlan, next.prerollStartFrame);
      const layer = (track.kind === "video" ? upcoming.video.flatMap(row => row.layers) : upcoming.audio).find(row => row.instanceId === next.instance.id);
      const media = track.kind === "video" ? videos.current.get(next.instance.id) : audios.current.get(next.instance.id);
      if (!layer || !media || media.readyState < 1 || media.seeking) continue;
      const precision = track.kind === "video" ? next.source.fpsDenominator / next.source.fpsNumerator * 0.25 : 0.01;
      const target = track.kind === "video" ? (layer.sourceFrame + 0.5) * next.source.fpsDenominator / next.source.fpsNumerator : layer.sourceSeconds;
      if (Math.abs(media.currentTime - target) > precision) media.currentTime = target;
    }
    const required = [
      ...pictures.map(layer => {
        const frozen = current.sources.find(row => row.id === layer.sourceId)!;
        const media = videos.current.get(layer.instanceId);
        return { id: layer.instanceId, media, pictureReady: !!media && media.videoWidth > 0 && media.videoHeight > 0, holding: layer.holding,
          target: (layer.sourceFrame + 0.5) * frozen.fpsDenominator / frozen.fpsNumerator,
          precision: frozen.fpsDenominator / frozen.fpsNumerator * 0.25, newlyActive: !videoActive.current.has(layer.instanceId) };
      }),
      /* While an audio scrub plays its moment (P6), the sounds are the scrub's own, not the paused transport's. */
      ...(!moving && performance.now() < scrubbing.current ? [] : sounds).map(layer => ({ id: layer.instanceId, media: audios.current.get(layer.instanceId), pictureReady: true, holding: false,
        target: layer.sourceSeconds, precision: 0.01, newlyActive: false })),
    ];
    const waiting = new Set<string>();
    for (const item of required) {
      const { media } = item;
      if (!media || media.readyState < 1 || media.seeking) { waiting.add(item.id); continue; }
      const tolerance = !moving || item.holding || item.newlyActive || clock.current.buffering ? item.precision : 0.12;
      if (Math.abs(media.currentTime - item.target) > tolerance) {
        // Stop the common transport BEFORE seeking. Until all required decoders
        // finish, this exact output frame remains the target for sound and video.
        clock.current.buffering = true;
        media.pause(); media.currentTime = item.target;
      }
      if (media.readyState < 2 || media.seeking || !item.pictureReady) waiting.add(item.id);
    }
    mediaWaiting.current = waiting;
    const wasBuffering = clock.current.buffering;
    clock.current.buffering = moving && waiting.size > 0;
    if (clock.current.buffering || wasBuffering) clock.current.anchor = performance.now() - currentFrame / (current.fps * speed) * 1000;
    for (const item of required) if (item.media) {
      if (!moving || clock.current.buffering || item.holding) item.media.pause();
      else { item.media.playbackRate = speed; if (item.media.paused) void item.media.play().catch(() => setError("Playback could not start. Press Play to retry, or reload the preview.")); }
    }
    for (const id of decoded) videos.current.get(id)?.pause();
    videoActive.current = active;
  }, [decodes]);
  const paint = useCallback(() => {
    const target = canvas.current, context = target?.getContext("2d");
    if (!target || !context) return;
    const { sequence: current, plan: currentPlan, frame: currentFrame, playing: moving } = latest.current;
    const sample = sampleEditSequence(currentPlan, currentFrame);
    target.dataset.requestedFrame = String(currentFrame);
    const pending = new Set(mediaWaiting.current);
    let sourceLag = 0;
    const decoded: { instanceId: string; requestedSourceFrame: number; decodedSourceFrame: number }[] = [];
    // Paused inspection and holds wait for exact native frames. Playback draws
    // the decoded moving pictures and reports their measured source-frame lag.
    const bitmaps = new Map<string, ImageBitmap>();
    for (const layer of sample.video.flatMap(track => track.layers)) {
      const media = videos.current.get(layer.instanceId), frozen = current.sources.find(row => row.id === layer.sourceId);
      /* P6: the exact native frame, decoded from the proxy around the playhead, when it is in memory (never while playing forward). */
      const bitmap = !moving && frozen && decodes(frozen.sha256) ? editProxyFrame(frozen.sha256, layer.sourceFrame) : null;
      if (bitmap) {
        bitmaps.set(layer.instanceId, bitmap); pending.delete(layer.instanceId);
        decoded.push({ instanceId: layer.instanceId, requestedSourceFrame: layer.sourceFrame, decodedSourceFrame: layer.sourceFrame });
        continue;
      }
      if (latest.current.reverse && frozen && decodes(frozen.sha256)) { pending.add(layer.instanceId); continue; }
      // Firefox can report HAVE_ENOUGH_DATA and an exact time while a decoder
      // has no drawable picture. Retain the complete composition in that case.
      if (!media || !frozen || media.readyState < 2 || media.seeking || !media.videoWidth || !media.videoHeight) { pending.add(layer.instanceId); continue; }
      const actual = Math.floor(media.currentTime * frozen.fpsNumerator / frozen.fpsDenominator + 1e-7);
      const lag = Math.abs(actual - layer.sourceFrame); sourceLag = Math.max(sourceLag, lag);
      decoded.push({ instanceId: layer.instanceId, requestedSourceFrame: layer.sourceFrame, decodedSourceFrame: actual });
      if ((!moving || layer.holding) && lag > 0) pending.add(layer.instanceId);
    }
    target.dataset.decodedSources = JSON.stringify(decoded);
    const waiting = pending.size;
    if (waiting) { delete target.dataset.presentedFrame; setDiagnostics(previous => previous.waiting === waiting && previous.sourceLag === sourceLag ? previous : { ...previous, waiting, sourceLag }); return; }
    context.globalCompositeOperation = "source-over"; context.globalAlpha = 1;
    context.fillStyle = "black"; context.fillRect(0, 0, current.width, current.height);
    for (const track of [...sample.video].sort((a, b) => a.order - b.order)) {
      const surface = document.createElement("canvas"); surface.width = current.width; surface.height = current.height;
      const mix = surface.getContext("2d"); if (!mix) continue;
      mix.globalCompositeOperation = "lighter";
      for (const layer of track.layers) {
        const bitmap = bitmaps.get(layer.instanceId), media = videos.current.get(layer.instanceId);
        const picture = bitmap ?? media, pictureWidth = bitmap ? bitmap.width : media?.videoWidth ?? 0, pictureHeight = bitmap ? bitmap.height : media?.videoHeight ?? 0;
        if (!picture || !pictureWidth || !pictureHeight) continue;
        /* The master's fit (`editPictureFit`): a take of the box's shape covers it, its residual cropped as the export
           crops it; any other shape is contained. Drawing only the shown part keeps a covered picture inside its box. */
        const { source: shown, target } = editPictureFit({ width: pictureWidth, height: pictureHeight }, layer.transform);
        mix.globalAlpha = layer.weight * layer.opacity;
        mix.drawImage(picture, shown.x, shown.y, shown.width, shown.height, target.x, target.y, target.width, target.height);
      }
      context.drawImage(surface, 0, 0);
    }
    /* Titles, lower thirds, end cards and captions (P6): drawn over every picture track, as the export burns them in. */
    target.dataset.titles = String(drawEditTitles(context, current, currentFrame));
    target.dataset.decoder = bitmaps.size ? "webcodecs" : "video";
    if (sourceLag === 0) target.dataset.presentedFrame = String(currentFrame); else delete target.dataset.presentedFrame;
    setHasPainted(true);
    const skipped = moving && lastPainted.current >= 0 ? Math.max(0, currentFrame - lastPainted.current - 1) : 0;
    lastPainted.current = currentFrame;
    setDiagnostics(previous => previous.waiting === 0 && previous.sourceLag === sourceLag && skipped === 0 ? previous
      : { waiting: 0, sourceLag, skipped: previous.skipped + skipped });
  }, [decodes]);
  const reconcile = useCallback(() => {
    synchronizePictures();
    if (painting.current !== null) cancelAnimationFrame(painting.current);
    painting.current = requestAnimationFrame(() => { painting.current = null; paint(); });
  }, [paint, synchronizePictures]);
  useEffect(() => { reconcile(); }, [frame, sequence, playing, reverse, proxy, fallback, reconcile]);
  /* Pictures decoded around the playhead arrive after the request: redraw when they do. */
  useEffect(() => onEditProxyFrames(() => { if (!latest.current.playing) reconcile(); }), [reconcile]);

  function gainFor(element: HTMLMediaElement, gain: number) {
    const context = audioContext.current;
    if (!context) { element.volume = Math.max(0, Math.min(1, gain)); return; }
    let node = audioNodes.current.get(element);
    if (!node) {
      const input = context.createMediaElementSource(element); node = context.createGain(); input.connect(node); node.connect(context.destination);
      audioNodes.current.set(element, node); connected.current.add(node); element.volume = 1;
    }
    node.gain.setValueAtTime(Math.max(0, gain), context.currentTime);
  }
  /* The clock runs at the shuttle's speed (L, L again: 1×, 2×, 4×); the decoders play at the same rate. */
  const speed = sequence.fps * (rate > 0 ? rate : 1);
  /*
   * THE CLOCK KEEPS REAL TIME (2026-11-22, take 6's 180 s cut through the owner's tunnel, measured in Chrome: 32 s of
   * sequence in 45 s, and 47 pauses to resync). Two things set the clock back while it played:
   *  - the editor hands the monitor a new onFrame on every render, so the clock's effect restarted on every frame and
   *    re-anchored to the frame React had last committed, dropping the part of a frame already played. The clock ran at
   *    82-86% of real time while the decoders played at 100%, and every ~0.7 s their 0.12 s tolerance paused everything
   *    and sought back;
   *  - a late commit of the clock's own frame (N arriving after N+1 was emitted) read as a seek and re-anchored too.
   * The clock reads its callbacks through a ref, and while playing a frame at most a second behind the one it emitted is
   * its own echo, not a seek: every seek while playing stops playback first (the Frame field, ±1f, the timeline, the
   * editor's own seek), so it re-anchors as a paused frame.
   */
  const transport = useRef({ onFrame, onPlaying }); transport.current = { onFrame, onPlaying };
  useEffect(() => {
    const emitted = clock.current.emitted;
    if (frame === emitted || (playing && frame < emitted && emitted - frame <= speed)) return;
    clock.current.anchor = performance.now() - frame / speed * 1000;
  }, [frame, speed, playing]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    clock.current.anchor = performance.now() - latest.current.frame / speed * 1000;
    const tick = () => {
      if (clock.current.buffering) {
        // Recheck the fixed buffered target. During normal playback the frame
        // effect owns alignment; sampling an older React frame here would seek
        // a playing decoder backwards just before emitting the next clock frame.
        synchronizePictures();
        clock.current.anchor = performance.now() - latest.current.frame / speed * 1000;
        if (clock.current.buffering) { raf = requestAnimationFrame(tick); return; }
      }
      const next = Math.floor((performance.now() - clock.current.anchor) / 1000 * speed);
      if (next >= plan.durationFrames) { transport.current.onPlaying(false); transport.current.onFrame(Math.max(0, plan.durationFrames - 1)); return; }
      if (next !== clock.current.emitted) { clock.current.emitted = next; transport.current.onFrame(next); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [playing, speed, plan.durationFrames, synchronizePictures]);
  /*
   * AUDIO SCRUB (spec §4.5): while paused, each move of the playhead plays the sound under it for one frame and a little
   * more, at the mix's own gains, then stops. Off by default; the Mixer turns it on. Never while shuttling backwards.
   */
  const scrubTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!scrubAudio || playing || reverse) return;
    const layers = sampleEditSequence(plan, frame).audio.filter(layer => !layer.holding && layer.gain > 0);
    if (!layers.length) return;
    try { audioContext.current ??= new AudioContext(); void audioContext.current.resume().catch(() => {}); } catch { return; }
    const lasts = 1000 / sequence.fps + 50;
    scrubbing.current = performance.now() + lasts;
    for (const layer of layers) {
      const media = audios.current.get(layer.instanceId);
      if (!media || media.readyState < 1) continue;
      gainFor(media, layer.gain); media.currentTime = layer.sourceSeconds; void media.play().catch(() => {});
    }
    if (scrubTimer.current) clearTimeout(scrubTimer.current);
    scrubTimer.current = setTimeout(() => { scrubbing.current = 0; for (const layer of layers) audios.current.get(layer.instanceId)?.pause(); }, lasts);
  }, [frame, scrubAudio, playing, reverse]);
  useEffect(() => () => {
    for (const media of [...videos.current.values(), ...audios.current.values()]) media.pause();
    sourceMedia.current?.pause();
    if (painting.current !== null) cancelAnimationFrame(painting.current);
    for (const gain of connected.current) gain.disconnect(); connected.current.clear();
    void audioContext.current?.close().catch(() => {}); audioContext.current = null;
  }, [sequence.id]);

  async function toggle() {
    setMonitor("program");
    if (playing) { onPlaying(false); return; }
    sourceMedia.current?.pause(); setError(null);
    try {
      audioContext.current ??= new AudioContext(); await audioContext.current.resume();
    } catch { setError("The browser could not start the sequence audio mixer."); }
    if (frame >= plan.durationFrames - 1) onFrame(0);
    onPlaying(true);
  }
  toggleAction.current = () => { void toggle(); };
  previewAction.current = () => {
    setMonitor("program"); sourceMedia.current?.pause();
    // A Source tab must become visible Program DOM before it can take focus.
    requestAnimationFrame(() => canvas.current?.focus());
    if (!latest.current.playing) void toggle();
  };
  function observeSourceMedia(media: HTMLMediaElement) {
    const duration = media.duration;
    const buffered = media.buffered?.length ? media.buffered.end(media.buffered.length - 1) : 0;
    setSourceState({ ready: media.readyState >= 2, loading: media.readyState < 2 || media.seeking, seeking: media.seeking,
      progress: Number.isFinite(duration) && duration > 0 ? Math.min(1, buffered / duration) : null,
      error: media.error ? `This source could not be played (${media.error.message || `media error ${media.error.code}`}).` : null });
  }
  function sourceObservation(event: SyntheticEvent<HTMLMediaElement>) { observeSourceMedia(event.currentTarget); }
  function retrySource() {
    setSourceState({ ready: false, loading: true, seeking: false, progress: null, error: null });
    sourceMedia.current?.load();
  }
  function retryPreview() {
    onPlaying(false); setError(null);
    for (const media of videos.current.values()) if (media.error || media.readyState < 2 || !media.videoWidth || !media.videoHeight) media.load();
    for (const media of audios.current.values()) if (media.error || media.readyState < 2) media.load();
    reconcile();
  }
  function commitSeek() {
    const target = Number(seekDraft);
    if (!seekDraft.trim() || !Number.isSafeInteger(target) || target < 0 || target >= plan.durationFrames) {
      setError(`Enter a whole sequence frame from 0 to ${Math.max(0, plan.durationFrames - 1)}.`); return;
    }
    setError(null); setEditingSeek(false); onPlaying(false); onFrame(target);
  }
  const frozenUrl = (id: string, picture = false) => {
    const item = sequence.sources.find(row => row.id === id)!;
    /* A picture plays from its proxy when Proxy is chosen (P6); a proxy that will not play falls back to the full take. */
    if (picture && proxy && projectId && !fallback.has(item.sha256)) return editMediaUrl(projectId, item.sha256, "proxy");
    return `${viewUrl(item.ref)}&editSource=${item.sha256}`;
  };
  /* A proxy that will not play sends that source back to its full take; a full take that will not play is an error. */
  function pictureFailed(sourceId: string) {
    const sha = sequence.sources.find(row => row.id === sourceId)?.sha256;
    if (sha && proxy && projectId && !fallback.has(sha)) setFallback(current => new Set([...current, sha]));
    else setError("A sequence source could not be decoded. The original media and edit remain preserved.");
  }
  const program = sampleEditSequence(plan, frame);
  /* Sounds, and pictures played from their full takes, are asked for only near the playhead (editInstancesNear); a
     proxy is small and loads anyway. Recomputed once a second of sequence.
     NOT EVEN THEIR METADATA FAR AWAY (deploy 179, measured in Chrome through the owner's tunnel): 30 far sounds on
     preload="metadata" each opened a request and aborted it, every abort cost its connection, and the sound Play needed
     got its first byte 6.3 s after it asked. A far element has no source at all until it comes near. */
  const nearSecond = Math.floor(frame / Math.max(1, sequence.fps));
  const near = useMemo(() => editInstancesNear(plan, nearSecond * sequence.fps, sequence.fps * 8), [plan, nearSecond, sequence.fps]);
  const loads = (instanceId: string, sourceId: string, picture: boolean): boolean => {
    if (near.has(instanceId)) return true;
    const sha = sequence.sources.find(row => row.id === sourceId)?.sha256;
    return !!(picture && proxy && projectId && sha && !fallback.has(sha));
  };
  /* An end card over black is a picture too: only a frame with no picture and no title is a gap. */
  const gap = program.video.length === 0 && editTitlesAt(sequence, frame).length === 0;
  const nextPicture = gap ? plan.tracks.flatMap(row => row.entries.map(entry => entry.prerollStartFrame))
    .filter(candidate => candidate > frame && sampleEditSequence(plan, candidate).video.length > 0).sort((a, b) => a - b)[0] : undefined;
  const activeMonitor = source ? monitor : "program";
  const decoding = diagnostics.waiting > 0 || !hasPainted;
  const timecode = [Math.floor(frame / sequence.fps / 3600), Math.floor(frame / sequence.fps / 60) % 60,
    Math.floor(frame / sequence.fps) % 60, frame % sequence.fps].map(value => String(value).padStart(2, "0")).join(":");
  const sourceEvents = { onLoadedMetadata: sourceObservation, onLoadedData: sourceObservation, onProgress: sourceObservation,
    onWaiting: sourceObservation, onSeeking: sourceObservation, onSeeked: sourceObservation, onCanPlay: sourceObservation, onError: sourceObservation };
  const clockAt = (at: number) => { const seconds = Math.floor(at / sequence.fps); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; };
  return <section aria-label="Sequence source and program monitors" data-player={plain ? "plain" : undefined} className={cn(PANEL_2, "sequence-monitors flex h-full min-h-0 min-w-0 flex-col overflow-hidden")}>
    {!plain && <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-2 py-1">
      <div role="tablist" aria-label="Preview monitor" className="flex gap-2">
        <Button size="xs" role="tab" aria-selected={activeMonitor === "program"} selected={activeMonitor === "program"} onClick={() => { sourceMedia.current?.pause(); setMonitor("program"); }}>Program</Button>
        {source && <Button size="xs" role="tab" aria-selected={activeMonitor === "source"} selected={activeMonitor === "source"} onClick={() => { onPlaying(false); setMonitor("source"); }}>Source</Button>}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        {activeMonitor === "program" && (playing && rate > 1 || reverse) && <span data-shuttle={reverse ? "reverse" : "forward"} className="zb-aud-shuttle rounded px-1.5 py-0.5 font-mono text-3xs font-semibold">{reverse ? `◀◀ ${rate}×` : `▶▶ ${rate}×`}</span>}
        <span className="truncate text-2xs text-muted">{activeMonitor === "source" ? source?.label : `${sequence.width}×${sequence.height} · ${sequence.fps} fps`}</span>
        {activeMonitor === "program" && projectId && onProxy && <Segmented label="Play from" size="xs" value={proxy ? "proxy" : "full"} onChange={value => onProxy(value === "proxy")}
          options={[{ id: "proxy", label: "Proxy" }, { id: "full", label: "Full" }]} />}
      </div>
    </div>}
    {/* Plain, the picture keeps its own shape inside whatever room the player has, centred, with no black bars beside it. */}
    <div className={plain ? "flex min-h-0 flex-1 justify-center p-2" : "contents"}>
    <div aria-label="Sequence program monitor" style={plain ? { aspectRatio: `${sequence.width} / ${sequence.height}` } : undefined}
      className={cn("relative min-h-0 overflow-hidden bg-black", plain ? "h-full max-w-full rounded-md" : "flex-1", activeMonitor !== "program" && "hidden")}>
      <canvas ref={canvas} width={sequence.width} height={sequence.height} tabIndex={-1} aria-label="Sequence program picture" className="absolute inset-0 h-full w-full object-contain" />
      {gap ? <div data-preview-state="gap" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 text-center">
        <PanelTitle>No picture at this frame</PanelTitle>
        <p className="text-sm text-muted">{nextPicture !== undefined ? `Timeline gap · picture resumes at frame ${nextPicture}.` : "No visible picture remains here. Check the timeline and video track mute or solo controls."}</p>
        {nextPicture !== undefined && <Button onClick={() => { onPlaying(false); onFrame(nextPicture); }}>Next picture</Button>}
      </div> : decoding && <div data-preview-state="decoding" role="status" className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/80 p-4 text-center text-sm">
        <p className="font-medium">{plain ? "Loading the picture…" : hasPainted ? `Decoding frame ${frame}` : "Loading Program picture"}</p>
        {!plain && <p className="mt-1 text-xs text-muted">{hasPainted ? "Previous picture retained while the requested frame loads. Picture and sound wait together." : "The first picture is not ready yet. Picture and sound wait together."}</p>}
        <Button size="xs" className="pointer-events-auto mt-2" onClick={retryPreview}>Reload preview</Button>
      </div>}
      {error && <div data-preview-state="error" role="alert" className="absolute inset-x-0 top-0 flex flex-wrap items-center justify-center gap-3 bg-black/90 p-4 text-sm text-danger"><p>{error}</p><Button onClick={retryPreview}>Reload preview</Button></div>}
      {trim && <TrimTwoUp view={trim} loop={trimLoop} url={side => side.source.sha256 && proxy && projectId && !fallback.has(side.source.sha256) ? editMediaUrl(projectId, side.source.sha256, "proxy") : `${viewUrl(side.source.ref)}&editSource=${side.source.sha256}`} />}
      {skim && !trim && projectId && <SkimView skim={skim} projectId={projectId} />}
    </div>
    </div>
    {source && sourceUrl && <div aria-label="Sequence source monitor" className={cn("relative min-h-0 flex-1 overflow-hidden bg-black", activeMonitor !== "source" && "hidden")}>
      {source.kind === "video" ? <video key={sourceId} ref={element => { sourceMedia.current = element; }} src={sourceUrl} poster={sourcePoster} controls playsInline preload="metadata" className="h-full w-full object-contain"
        {...sourceEvents} onPlay={() => onPlaying(false)} onTimeUpdate={event => setSourceTime(event.currentTarget.currentTime)} />
        : <div className="flex h-full flex-col items-center justify-center gap-4 p-4"><PanelTitle>{source.label}</PanelTitle><audio key={sourceId} ref={element => { sourceMedia.current = element; }} src={sourceUrl} controls preload="metadata"
          {...sourceEvents} onPlay={() => onPlaying(false)} onTimeUpdate={event => setSourceTime(event.currentTarget.currentTime)} /></div>}
      {sourceState.error ? <div role="alert" className="absolute inset-x-0 top-0 bg-black/90 p-4 text-center text-sm text-danger"><p>{sourceState.error}</p><Button className="mt-2" onClick={retrySource}>Retry source</Button></div>
        : sourceState.loading && <div role="status" className="absolute inset-x-0 top-0 bg-black/80 p-3 text-center text-sm"><p>{sourceState.seeking ? "Seeking source picture" : "Loading source"}</p><progress aria-label="Source loading progress" max={1} value={sourceState.progress ?? undefined} className="mt-2 h-1 w-40" /><Button size="xs" className="ml-3" onClick={retrySource}>Retry source</Button></div>}
    </div>}
    {activeMonitor === "program" && plain ? <div data-plain-transport="" className="flex shrink-0 items-center gap-3 border-t border-line bg-panel px-3 py-2 text-sm">
        <Button variant="primary" className="min-w-28" disabled={!plan.durationFrames} onClick={() => void toggle()}>{playing ? "❚❚ Pause" : "▶ Play"}</Button>
        <output aria-label="Sequence timecode" className="shrink-0 font-mono tabular-nums">{clockAt(frame)} <span className="text-muted">/ {clockAt(plan.durationFrames)}</span></output>
        <input type="range" aria-label="Where in the film" min={0} max={Math.max(0, plan.durationFrames - 1)} step={1} value={Math.min(frame, Math.max(0, plan.durationFrames - 1))} disabled={!plan.durationFrames}
          className="min-w-0 flex-1 accent-[var(--color-accent)]" onChange={event => { onPlaying(false); onFrame(Number(event.target.value)); }} />
        {(gap || error || decoding) && <p role="status" aria-label="Sequence preview readiness" data-preview-readiness={gap ? "gap" : error ? "error" : playing ? "buffering" : "loading"} className="shrink-0 text-xs text-muted">{gap ? "No picture here" : error ? "Preview needs attention" : "Loading…"}</p>}
    </div> : activeMonitor === "program" ? <div className="shrink-0 border-t border-line bg-panel px-2 py-1">
        <div className="flex flex-wrap items-center gap-2 text-xs"><Button size="sm" variant="primary" className="min-w-24" disabled={!plan.durationFrames} onClick={() => void toggle()}>{playing ? "Pause sequence" : "Play sequence"}</Button>
          <output aria-label="Sequence timecode" className="font-mono text-base tabular-nums">{timecode}</output>
          <Button size="xs" aria-label="Previous sequence frame" onClick={() => { onPlaying(false); onFrame(Math.max(0, frame - 1)); }}>−1f</Button>
          <Button size="xs" aria-label="Next sequence frame" disabled={frame >= plan.durationFrames - 1} onClick={() => { onPlaying(false); onFrame(Math.min(plan.durationFrames - 1, frame + 1)); }}>+1f</Button>
          <label className="flex items-center gap-1 text-2xs">Frame<input aria-label="Sequence playhead frame" type="number" min={0} max={Math.max(0, plan.durationFrames - 1)} step={1} disabled={!plan.durationFrames}
            className={cn(CONTROL_SURFACE, "w-16 p-1")} value={seekDraft} onChange={event => { setEditingSeek(true); setSeekDraft(event.target.value); }} onBlur={commitSeek}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); commitSeek(); } }} /></label>
        </div>
        <div className="mt-1 flex min-w-0 items-center justify-between gap-2">
          <p role="status" aria-label="Sequence preview readiness" data-preview-readiness={gap ? "gap" : error ? "error" : decoding ? playing ? "buffering" : "loading" : playing ? "playing" : "paused"} className="min-w-0 truncate text-2xs text-muted">{gap ? `Timeline gap${nextPicture !== undefined ? ` · next picture at frame ${nextPicture}` : " · no picture here"}` : error ? "Preview needs attention" : decoding ? playing ? "Buffering picture and sound…" : "Loading picture…" : playing ? "Playing preview" : "Paused · ready to review"}</p>
          <details aria-label="Preview details" className="relative shrink-0 text-2xs text-muted">
            <summary className="focusable cursor-pointer">Preview details</summary>
            <div className={cn(PANEL_2, "absolute bottom-full right-0 z-40 mb-2 w-72 max-w-[80vw] space-y-2 p-3")}>
              <p className="font-mono">{frame} / {plan.durationFrames}f · {(frame / sequence.fps).toFixed(3)}s</p>
              <p aria-label="Sequence preview diagnostics">{diagnostics.waiting ? `Waiting for ${diagnostics.waiting} decoded media source${diagnostics.waiting === 1 ? "" : "s"} · picture and sound share the paused transport`
                : playing ? `${diagnostics.sourceLag} source-frame difference · ${diagnostics.skipped} skipped preview frames`
                  : "Paused frame inspection · exact shared frame map"}</p>
            </div>
          </details>
        </div>
    </div> : <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-panel px-2 py-1 text-xs"><span className="font-mono">{sourceTime.toFixed(3)}s{sourceMetadata ? ` · source ${sourceFrame}` : ""}</span>
      <Button size="xs" disabled={!sourceMetadata} onClick={() => onMarkIn(sourceFrame)}>Mark In</Button><Button size="xs" disabled={!sourceMetadata} onClick={() => onMarkOut(sourceFrame + 1)}>Mark Out</Button>
      <Button size="xs" onClick={() => { sourceMedia.current?.pause(); setMonitor("program"); }}>Back to Program</Button>
    </div>}
    <div aria-hidden className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0">
      {sequence.instances.filter(instance => sequence.tracks.find(track => track.id === instance.trackId)?.kind === "video").map(instance => <video key={`${instance.id}:${instance.sourceId}`} ref={videoRef(instance.id)}
        data-editor-video={instance.id} src={loads(instance.id, instance.sourceId, true) ? frozenUrl(instance.sourceId, true) : undefined} muted playsInline
        preload={loads(instance.id, instance.sourceId, true) ? "auto" : "none"} onLoadedMetadata={reconcile} onLoadedData={reconcile} onSeeked={reconcile} onWaiting={reconcile} onCanPlay={reconcile} onError={() => pictureFailed(instance.sourceId)} />)}
      {sequence.instances.filter(instance => sequence.tracks.find(track => track.id === instance.trackId)?.kind === "audio").map(instance => <audio key={`${instance.id}:${instance.sourceId}`} ref={audioRef(instance.id)}
        data-editor-audio={instance.id} src={loads(instance.id, instance.sourceId, false) ? frozenUrl(instance.sourceId) : undefined}
        preload={loads(instance.id, instance.sourceId, false) ? "auto" : "none"} onLoadedMetadata={reconcile} onLoadedData={reconcile} onSeeked={reconcile} onWaiting={reconcile} onCanPlay={reconcile} onError={() => setError("An audio source could not be decoded. Its instance remains available for editing.")} />)}
    </div>
  </section>;
}

/**
 * THE TRIM MONITOR, TWO-UP (spec §4.2): while an edit is dragged, the outgoing side's last frame beside the incoming
 * side's first (or a slip's new In beside its new Out), each the exact native frame of its frozen source, shown by its
 * own decoder so Program's transport is left alone. It reads the draft; nothing is saved until the drag ends.
 *
 * THE LOOP (P6): with Loop on it plays the edit over and over, one second either side: the left side runs up to its frame
 * and holds it, then the right side runs on from its frame for a second, and round again from the left. Picture only.
 */
function TrimTwoUp({ view, loop, url }: { view: EditTrimView; loop: boolean; url: (side: EditTrimFrame) => string }) {
  const sides = useRef<(HTMLVideoElement | null)[]>([null, null]);
  const [phase, setPhase] = useState<number | null>(null);
  /* The drag hands a new view at every move; the loop keeps its own clock and reads the latest frames each tick. */
  const current = useRef(view); current.current = view;
  useEffect(() => {
    if (!loop || typeof requestAnimationFrame !== "function") { setPhase(null); return; }
    const began = performance.now(), span = 2 * EDIT_TRIM_LOOP_SECONDS;
    let raf = 0, shown = Number.NaN;
    const tick = () => {
      const t = ((performance.now() - began) / 1000) % span - EDIT_TRIM_LOOP_SECONDS;
      [current.current.left, current.current.right].forEach((side, index) => {
        const element = sides.current[index];
        if (!side || !element || element.readyState < 1) return;
        const target = editTrimLoopFrame(index === 0 ? "left" : "right", side, t), at = (target.frame + 0.5) * side.source.fpsDenominator / side.source.fpsNumerator;
        /* The moving side plays by itself and is only pulled back when it has drifted a frame; the holding side waits on its frame. */
        if (target.playing) { if (element.paused || Math.abs(element.currentTime - at) > 1.5 * side.source.fpsDenominator / side.source.fpsNumerator) { element.currentTime = at; void element.play().catch(() => {}); } }
        else if (!element.paused || Math.abs(element.currentTime - at) > 1e-3) { element.pause(); element.currentTime = at; }
      });
      const tenths = Math.round(t * 10);
      if (tenths !== shown) { shown = tenths; setPhase(t); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); for (const element of sides.current) element?.pause(); };
  }, [loop]);
  return <div data-trim-two-up="" data-trim-loop={loop ? "on" : "off"} aria-label={`Trim monitor · ${view.caption}`} className="zb-ed-twoup absolute inset-0 z-30 grid grid-cols-2 gap-1 p-1">
    {[view.left, view.right].map((side, index) => <TrimSide key={index} side={side} url={url} still={!loop} attach={element => { sides.current[index] = element; }} />)}
    <p className="zb-ed-twoup-caption pointer-events-none absolute inset-x-0 top-1 mx-auto w-fit rounded px-2 py-0.5 text-2xs font-semibold">{view.caption}{loop ? ` · loop ±${EDIT_TRIM_LOOP_SECONDS} s${phase !== null ? ` · ${phase < 0 ? "outgoing" : "incoming"}` : ""}` : ""}</p>
  </div>;
}
function TrimSide({ side, url, still, attach }: { side: EditTrimFrame | null; url: (side: EditTrimFrame) => string; still: boolean; attach: (element: HTMLVideoElement | null) => void }) {
  const media = useRef<HTMLVideoElement | null>(null);
  const at = side ? (side.frame + 0.5) * side.source.fpsDenominator / side.source.fpsNumerator : 0;
  useEffect(() => { const element = media.current; if (still && element && element.readyState >= 1 && Math.abs(element.currentTime - at) > 1e-3) element.currentTime = at; }, [at, still]);
  if (!side) return <div className="grid place-items-center bg-black text-2xs text-muted">No clip meets this side</div>;
  return <figure className="relative m-0 min-h-0 overflow-hidden bg-black">
    <video ref={element => { media.current = element; attach(element); }} src={url(side)} muted playsInline preload="auto" className="h-full w-full object-contain"
      onLoadedMetadata={event => { event.currentTarget.currentTime = at; }} />
    <figcaption className="zb-ed-twoup-caption absolute inset-x-1 bottom-1 truncate rounded px-1.5 py-0.5 font-mono text-3xs">{side.label} · frame {side.frame} · {side.source.label}</figcaption>
  </figure>;
}

/**
 * SKIMMING (spec §4.7): the take's frame under the pointer on the timeline, drawn from its sprite over Program while the
 * playhead stays where it is. The sprite holds every n-th native frame; the nearest one at or before is shown and named.
 */
function SkimView({ skim, projectId }: { skim: EditSkim; projectId: string }) {
  const layout = editSpriteLayout(skim.source.frameCount), cell = editSpriteCell(layout, skim.nativeFrame);
  /* The sprite's one cell, scaled whole into the monitor (an SVG keeps the cell's own shape at any monitor size). */
  return <div data-skim={cell.frame} aria-label={`Skimming ${skim.label} · frame ${cell.frame}`} className="pointer-events-none absolute inset-0 z-20 bg-black">
    <svg aria-hidden viewBox={`0 0 ${layout.cellWidth} ${layout.cellHeight}`} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
      {/* The inner viewport is the cell: it clips the sprite's other cells away. */}
      <svg x={0} y={0} width={layout.cellWidth} height={layout.cellHeight} viewBox={`${cell.x} ${cell.y} ${layout.cellWidth} ${layout.cellHeight}`}>
        <image href={editMediaUrl(projectId, skim.source.sha256, "sprite")} x={0} y={0} width={layout.columns * layout.cellWidth} height={layout.rows * layout.cellHeight} /></svg></svg>
    <p className="zb-ed-twoup-caption absolute bottom-2 right-2 rounded px-2 py-0.5 font-mono text-3xs">Skim · {skim.label} · frame {cell.frame}</p>
  </div>;
}
