"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { FE_ICON, FILM_EDITOR_GLASS, FilmStateChip, sceneTone } from "@/components/editor/film-editor-parts";
import { useEditPeaksReading, type EditPeaksRefusal, type EditSourcePeaks } from "@/components/editor/use-edit-media";
import { WaveformShape, waveformLevels } from "@/components/editor/waveform";
import { SectionLabel } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import {
  FILM_EDITOR_STATE_WORDS, filmEditorClock, filmEditorCuts, filmEditorLength, filmEditorSceneGpuWords, filmEditorSnap, filmEditorSnapGrid, filmEditorTimecode,
  filmEditorClipSpan, filmEditorClipSpanWords, type FilmEditorCutSound, type FilmEditorModel, type FilmEditorShot, type FilmEditorTrackSwitch,
} from "@/lib/projects/film-editor-model";
import type { EditSequence } from "@/lib/projects/edit-sequence";
import type { EditClipLine, EditClipSound, EditShotAudition } from "@/lib/projects/edit-sequence-updates";
import { shortcutFor, shortcutTyping } from "@/lib/projects/workspace-shortcuts";
import { cn } from "@/lib/utils";

/* The lanes' geometry (the prototype's): a left gutter inside the scroll, and each lane's height. */
export const FE_GUTTER = 14;
export const FE_LANES = { ruler: 26, scenes: 38, shots: 84, sound: 44, titles: 28, music: 54, gap: 6, pad: 8 } as const;
const ZOOM_MOST = 64;
/* Before the scroll is measured (a first paint, a static page), the strip is sized for a 1920 px window. */
const UNMEASURED_WIDTH = 1700;

export interface FilmEditorTimelineSong {
  readonly name: string;
  readonly seconds: number;
  /** Beat times in seconds, when the song has a grid typed or measured; empty otherwise. */
  readonly beats: readonly number[];
  /** "measured" or "typed", for the label. */
  readonly basis: "measured" | "typed" | null;
  readonly bpm: number | null;
}

/**
 * KEEP OR MUTE EACH CLIP'S SOUND, ON A1 (step 3 of the clip-audio plan): the cut's own reading of each shot's sound and
 * the presses that change it. The choice is the cut's alone (its A1 item's gain, `editClipSoundBatch`), so before a cut
 * exists `sounds` is null and the lane says how to start one instead of offering a press.
 */
export interface FilmEditorClipSound {
  /** The cut's reading (`editClipSounds`), by shot id; null while the film has no cut. */
  readonly sounds: ReadonlyMap<string, EditClipSound> | null;
  /** The shots whose line the cut plays on A5 · Dialogue (`editClipLines`): no Keep or Mute reaches them. */
  readonly lines?: ReadonlyMap<string, EditClipLine> | null;
  /** What Listen plays for a shot (`editShotSoundAudition`): the cut's frozen take over its sound's stretch; null with none. */
  readonly audition?: (shotId: string) => EditShotAudition | null;
  /** A change to the cut is being saved. */
  readonly busy: boolean;
  /** One press: keep this shot's sound when any of it is muted, else mute it. */
  readonly onToggle: (shot: FilmEditorShot, sound: EditClipSound) => void;
  /** Mute all (false) or Keep all (true): every clip's sound, one edit. */
  readonly onAll: (keep: boolean) => void;
  /** The last sound edit made here, while the cut can still undo it (or, once undone, redo it): its press sits in the toolbar. */
  readonly last: { readonly words: string; readonly undone: boolean } | null;
  readonly onUndo: () => void;
  /** The cut's tracks behind A1 and A2, and whether each is off as a whole (`filmEditorTrackSwitches`). */
  readonly tracks?: { readonly clip: FilmEditorTrackSwitch | null; readonly music: FilmEditorTrackSwitch | null };
  /** Turn a lane's whole track on or off in the cut: one edit, undoable. */
  readonly onTrack?: (lane: "clip" | "music", on: boolean) => void;
}

/** A lane's whole-track switch: says plainly when the track is off, and one press turns it on (or off). */
function TrackSwitch({ lane, track, busy, onTrack }: { lane: "clip" | "music"; track: FilmEditorTrackSwitch; busy: boolean; onTrack: (lane: "clip" | "music", on: boolean) => void }) {
  const what = lane === "music" ? "the music" : "every clip's sound";
  return <button type="button" data-film-track-switch={lane} data-muted={track.muted ? "" : undefined} aria-pressed={!track.muted} disabled={busy}
    title={track.muted ? `${track.label} is muted in the cut, so ${what} plays nothing however each clip is set. Turn it on: one edit, undoable.` : `${track.label} plays. Mute the whole track: one edit, undoable.`}
    className={cn("zb-fe-tool focusable h-[18px] rounded px-1.5 text-3xs font-semibold", track.muted && "text-amber-200")} onClick={() => onTrack(lane, track.muted)}>
    {track.muted ? "Track off · turn on" : "Track on"}</button>;
}

export interface FilmEditorTimelineView {
  readonly pps: number;
  readonly px: (seconds: number) => number;
  readonly secondsAt: (clientX: number) => number;
  readonly scroll: HTMLDivElement | null;
}

/** "Contact" for a scene, "Scene 3" when it has no title. */
const sceneName = (model: FilmEditorModel, index: number) => model.scenes[index]?.title || `Scene ${index + 1}`;

/**
 * THE TIMELINE (the prototype's bottom panel): the whole film's overview with real thumbnails (the bright frame is the
 * part the strip shows); the time ruler; the scenes as ribbons (title, length, shots, GPU minutes and queue); V1, the
 * shots as slots sized by time, each with its picture, its state chip, its takes and its length, and work in flight
 * inline; A1, each clip's own sound under its slot; T1, the cut's titles; A2, the song with its beat grid, or "no song"
 * (the cut's own track names). Snap follows the zoom (beats, then bars, then four bars); a zoom slider, Fit, Keys and
 * Ctrl+wheel zoom; the playhead and the selection. Every drag that would change the film is a proposal (`gestures`),
 * never a change.
 */
export function FilmEditorTimeline({ model, fps, clock, progress = null, timeLeft = null, selectedKey, marks, song, sequence, onChoose, onSeek, onOpenHelp, toolbar, lanesView, gestures, overlay,
  openTakes = null, onTakes, onCancel, joins, projectId, bed = null, clipSound, cutMusic = [] }: {
  model: FilmEditorModel;
  /** The project, to read each clip's peaks (A1); without it the clip-sound lane says nothing. */
  projectId?: string;
  /** What plays as the film's sound when it is not the clips' own: the monitor then plays every clip muted. */
  bed?: "song" | "voiceover" | null;
  /** Each clip's sound kept or muted in the cut (A1's presses); absent, the clip-sound lane only draws. */
  clipSound?: FilmEditorClipSound;
  fps: number;
  clock: number;
  /** The sampler's progress of the job on the GPU (0 to 1), from the relay; null when it is not known. */
  progress?: number | null;
  selectedKey: string | null;
  marks: { readonly in: number | null; readonly out: number | null };
  song: FilmEditorTimelineSong | null;
  /** The cut's own sounds that belong to no shot (a song added in the cut), drawn on A2 when the film has no song. */
  cutMusic?: readonly FilmEditorCutSound[];
  /** The cut, for its titles (T1). */
  sequence: Pick<EditSequence, "titles" | "fps"> | null;
  onChoose: (shot: FilmEditorShot) => void;
  onSeek: (seconds: number) => void;
  onOpenHelp: () => void;
  /** Extra toolbar parts: the Strip | Tracks switch when the film lanes are hosted. */
  toolbar?: ReactNode;
  /** The film lanes' Strip view, shown in place of the tracks when chosen. */
  lanesView?: ReactNode;
  /** The proposal gestures (drag, trim, blade, slip), given the strip's geometry; absent, the strip only selects. */
  gestures?: (view: FilmEditorTimelineView) => {
    readonly shotProps?: (shot: FilmEditorShot) => Record<string, unknown>;
    readonly sceneProps?: (sceneIndex: number) => Record<string, unknown>;
    readonly edgeProps?: (shot: FilmEditorShot, side: "l" | "r") => Record<string, unknown>;
    readonly slot?: (shot: FilmEditorShot) => ReactNode;
    readonly lane?: ReactNode;
    readonly className?: (shot: FilmEditorShot) => string | undefined;
    readonly sceneClassName?: (sceneIndex: number) => string | undefined;
    readonly layout?: (shot: FilmEditorShot) => { readonly start: number; readonly seconds: number } | null;
    readonly sceneLayout?: (sceneIndex: number) => { readonly start: number; readonly seconds: number } | null;
  };
  /** What floats above the strip: the proposed change's bar. */
  overlay?: ReactNode;
  /** About how long the job on the GPU has left, in seconds (this machine's median less what has passed). */
  timeLeft?: number | null;
  /** The slot whose take stack is open, and the press that opens one (its button's place on screen). */
  openTakes?: string | null;
  onTakes?: (shot: FilmEditorShot, anchor: { readonly left: number; readonly top: number; readonly bottom: number }) => void;
  /** Stop a slot's render or take it out of the line (the shot's render-stop). */
  onCancel?: (shot: FilmEditorShot) => void;
  /** The bridge knobs on the cuts, given the strip's geometry. */
  joins?: (view: FilmEditorTimelineView) => ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<{ readonly fit: true } | { readonly fit: false; readonly pps: number }>({ fit: true });
  const [scrollLeft, setScrollLeft] = useState(0);
  const [snap, setSnap] = useState(true);
  const total = model.totalSeconds;
  const span = Math.max(total, song?.seconds ?? 0, ...(song ? [] : cutMusic.map((clip) => clip.startSeconds + clip.seconds)), 1);
  const measured = width || UNMEASURED_WIDTH;
  const fitPps = Math.max(1, (measured - FE_GUTTER * 2 - 16) / span);
  const minPps = Math.min(fitPps, 2), ZOOM_MAX = Math.max(ZOOM_MOST, fitPps * 4);
  const pps = zoom.fit ? fitPps : Math.max(minPps, Math.min(ZOOM_MAX, zoom.pps));
  const px = (seconds: number) => FE_GUTTER + seconds * pps;
  const contentWidth = Math.ceil(FE_GUTTER * 2 + span * pps + (zoom.fit ? 0 : 120));

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === "undefined") { if (element?.clientWidth) setWidth(element.clientWidth); return; }
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  /* The playhead stays in view while the film plays or the clock is moved past what the strip shows. */
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || zoom.fit) return;
    const x = px(clock) - element.scrollLeft;
    if (x < 0 || x > element.clientWidth - 60) element.scrollLeft = Math.max(0, px(clock) - element.clientWidth * 0.2);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- px follows pps, which is in the dependencies.
  }, [clock, pps, zoom.fit]);

  const secondsAt = (clientX: number) => {
    const element = scrollRef.current, rect = element?.getBoundingClientRect?.();
    return Math.max(0, ((clientX - (rect?.left ?? 0) + (element?.scrollLeft ?? 0)) - FE_GUTTER) / pps);
  };
  const beat = song && song.beats.length > 2 ? medianGap(song.beats) : null;
  const grid = filmEditorSnapGrid(pps, beat, fps);
  const snapped = (seconds: number) => snap ? filmEditorSnap(seconds, { grid, cuts: filmEditorCuts(model), tolerance: 9 / pps }).seconds : seconds;
  const view: FilmEditorTimelineView = { pps, px, secondsAt, scroll: scrollRef.current };
  const g = gestures?.(view) ?? {};
  /* A1: each clip's take, by the digest its Run recorded; the server's peaks of those bytes, shared with the cut's. */
  const sound = useEditPeaksReading(projectId, model.shots.flatMap((shot) => shot.sound ? [{ sha256: shot.sound.sha256, shotId: shot.sound.shotId }] : []));
  const cutSounds = clipSound?.sounds ?? null, cutRows = cutSounds ? [...cutSounds.values()] : [], cutLines = cutSounds ? clipSound?.lines ?? null : null;
  /* Whether any slot's clip runs past its slot either side: the legend under the bar names the two marks. */
  const overlaps = model.shots.some((shot) => { const span = filmEditorClipSpan(shot, shot.seconds); return span.lead > 0.04 || (span.tail ?? 0) > 0.04; });
  const soundTitle = cutSounds
    ? `Each clip's own sound in the cut. A new cut starts it muted until you keep it: Listen plays it as the cut has it, and the speaker keeps it (its gain there, 1) or mutes it (0); Mute all and Keep all do every clip at once. A spoken line plays on A5 · Dialogue, outside both. Each press is one edit in the cut's history, undone by Undo in this bar or with ⌘Z on the Edit lens. The monitor plays each clip at its level in the cut${bed ? `, under the ${bed}` : ""}.`
    : `Each clip's own sound, read from its take's file${bed ? `. The ${bed} is the film's sound, so the monitor plays the clips muted` : ": the monitor plays it with the clip"}.${clipSound ? " To keep or mute a clip's sound, start the cut (the bar above): a new cut starts each clip's sound muted until you keep it, one press per clip." : ""}`;
  /* LISTEN (owner decision A.3): one player for the whole lane, so one sound plays at a time. It writes nothing. */
  const listenRef = useRef<HTMLAudioElement | null>(null);
  const [listening, setListening] = useState<number | null>(null);
  function listen(shot: FilmEditorShot, take: EditShotAudition) {
    const element = listenRef.current;
    if (!element) return;
    element.pause?.();
    if (listening === shot.number) { setListening(null); return; }
    /* The media fragment starts it at the take's In and stops it at its Out. */
    element.src = `${viewUrl(take.ref)}&editSource=${take.sha256}#t=${take.fromSeconds.toFixed(3)},${take.toSeconds.toFixed(3)}`;
    try { element.currentTime = take.fromSeconds; } catch { /* Before its metadata the fragment places it. */ }
    element.muted = false;
    element.volume = 1;
    setListening(shot.number);
    void element.play?.()?.catch?.(() => setListening(null));
  }

  function zoomTo(next: number, anchorClientX: number | null) {
    const element = scrollRef.current, rect = element?.getBoundingClientRect?.();
    const anchor = anchorClientX === null ? Math.max(0, Math.min(element?.clientWidth ?? measured, px(clock) - (element?.scrollLeft ?? 0))) : anchorClientX - (rect?.left ?? 0);
    const at = ((element?.scrollLeft ?? 0) + anchor - FE_GUTTER) / pps;
    const clamped = Math.max(minPps, Math.min(ZOOM_MAX, next));
    setZoom({ fit: false, pps: clamped });
    if (element) requestFrame(() => { element.scrollLeft = FE_GUTTER + at * clamped - anchor; setScrollLeft(element.scrollLeft); });
  }
  const sliderValue = Math.round(Math.log(pps / minPps) / Math.log(ZOOM_MAX / minPps) * 1000);
  /* Ctrl+wheel zooms around the pointer (a native listener: React's wheel listener is passive and cannot stop the page zoom). */
  const zoomRef = useRef({ zoomTo, pps });
  zoomRef.current = { zoomTo, pps };
  useEffect(() => {
    const element = scrollRef.current;
    if (!element?.addEventListener) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomRef.current.zoomTo(zoomRef.current.pps * Math.exp(-event.deltaY * 0.0025), event.clientX);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);
  /* The view's keys from the one table: S snaps, = and - zoom around the playhead, mod+0 fits. No key writes. */
  const viewKeys = useRef({ snap: () => setSnap((value) => !value), zoomIn: () => zoomTo(pps * 1.4, null), zoomOut: () => zoomTo(pps / 1.4, null), fit: () => setZoom({ fit: true }) });
  viewKeys.current = { snap: () => setSnap((value) => !value), zoomIn: () => zoomTo(pps * 1.4, null), zoomOut: () => zoomTo(pps / 1.4, null), fit: () => setZoom({ fit: true }) };
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (shortcutTyping(event.target) || (event.target as HTMLElement | null)?.closest?.("[role='dialog']")) return;
      const hit = shortcutFor(event, ["cut"]);
      const run = hit?.action === "snap" ? viewKeys.current.snap : hit?.action === "zoom-in" ? viewKeys.current.zoomIn : hit?.action === "zoom-out" ? viewKeys.current.zoomOut : hit?.action === "zoom-fit" ? viewKeys.current.fit : null;
      if (!run) return;
      event.preventDefault();
      run();
    };
    const host = window;
    host.addEventListener("keydown", onKey);
    return () => host.removeEventListener("keydown", onKey);
  }, []);

  /* The ruler's labels: a step that leaves room for each (64 px), and minor ticks between. */
  const major = [1, 2, 5, 10, 15, 30, 60, 120].find((step) => step * pps >= 64) ?? 300;
  const minor = ({ 1: 0.25, 2: 0.5, 5: 1, 10: 2, 15: 5, 30: 5, 60: 10, 120: 30 } as Record<number, number>)[major] ?? 60;
  const ticks: number[] = [];
  for (let at = 0; at <= span + 1e-6; at += major) ticks.push(at);
  const visibleFrom = scrollLeft / Math.max(1, contentWidth), visibleTo = Math.min(1, (scrollLeft + measured) / Math.max(1, contentWidth));
  const titles = (sequence?.titles ?? []).map((title) => ({ ...title, start: title.startFrame / (sequence?.fps || fps), seconds: title.durationFrames / (sequence?.fps || fps) }));

  function scrub(event: { clientX: number; pointerId?: number; currentTarget: EventTarget | null; altKey?: boolean }) {
    onSeek(event.altKey ? secondsAt(event.clientX) : snapped(secondsAt(event.clientX)));
  }
  const scrubProps = {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
      scrub(event);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => { if (event.buttons === 1) scrub(event); },
  };

  return <section aria-label="Timeline" data-film-timeline="" className={cn(FILM_EDITOR_GLASS, "zb-fe-timeline relative flex min-w-0 flex-col")}
    style={{ "--fe-labels": "150px" } as CSSProperties}>
    {overlay}
    {cutSounds && <audio ref={listenRef} preload="none" className="hidden" data-film-sound-player={listening ?? ""}
      onEnded={() => setListening(null)} onPause={() => setListening((current) => listenRef.current && !listenRef.current.paused ? current : null)} />}
    <div className="zb-fe-tl-toolbar flex min-w-0 flex-wrap items-center gap-2.5 px-3 py-2">
      <div className="flex min-w-0 items-baseline gap-2.5">
        <SectionLabel as="p" className="zb-fe-eyebrow text-accent">Timeline</SectionLabel>
        <span data-film-readout="" className="whitespace-nowrap font-mono text-meta text-muted">{`${model.scenes.length} scene${model.scenes.length === 1 ? "" : "s"} · ${model.shots.length} shot${model.shots.length === 1 ? "" : "s"} · ${filmEditorLength(total)} · ${fps} fps`}</span>
      </div>
      <span className="min-w-0 flex-1 truncate text-meta text-muted">{gestures ? "Drag a shot to move it, a scene's title to move the scene. Edges change a hold. Nothing moves until you accept." : "Choose a shot, or move the playhead on the ruler."}</span>
      {overlaps && <span data-film-overlap-legend="" className="flex shrink-0 items-center gap-2 whitespace-nowrap text-2xs text-muted" title="A Film clip is rendered longer than its slot: a still moment before it (so the slot opens already moving) and a spare tail after it. The cut plays only the slot; the rest sits hidden under the shots beside it, and moves with the shot when you move it. Hover a shot for its numbers.">
        <span aria-hidden className="zb-fe-clip-lead inline-block h-2 w-5 rounded-sm" style={sceneTone(0)} />still lead-in
        <span aria-hidden className="zb-fe-clip-tail inline-block h-2 w-5 rounded-sm" style={sceneTone(0)} />spare tail
        <span>hidden in the cut</span></span>}
      {/* The last keep or mute made on A1, undone (or redone) by the cut's own history while it still stands on that edit. */}
      {clipSound?.last && <button type="button" data-film-sound-undo={clipSound.last.undone ? "redo" : "undo"} disabled={clipSound.busy}
        aria-label={`${clipSound.last.undone ? "Redo" : "Undo"}: ${clipSound.last.words}`} title={`${clipSound.last.undone ? "Redo" : "Undo"} “${clipSound.last.words}” in the cut's history: one edit`}
        className="zb-fe-tool focusable inline-flex h-[30px] max-w-[22rem] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold" onClick={clipSound.onUndo}>
        {clipSound.last.undone ? "Redo" : "Undo"}<span className="min-w-0 truncate font-medium text-muted">{clipSound.last.words}</span></button>}
      {toolbar}
      <button type="button" aria-pressed={snap} title="Snap to cuts, the playhead and the grid (S); the grid follows the zoom" onClick={() => setSnap((value) => !value)}
        className="zb-fe-tool focusable inline-flex h-[30px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold">{FE_ICON.magnet}Snap <span className="font-mono text-2xs font-medium text-muted">{snap ? grid.name : "off"}</span></button>
      <div role="group" aria-label="Zoom" className="flex items-center gap-1">
        <button type="button" aria-label="Zoom out" title="Zoom out (−)" className="zb-fe-tbtn focusable grid size-8 place-items-center rounded-lg" onClick={() => zoomTo(pps / 1.4, null)}>{FE_ICON.minus}</button>
        <input type="range" aria-label="Zoom" min={0} max={1000} value={Number.isFinite(sliderValue) ? sliderValue : 0} className="zb-fe-zoom w-32"
          aria-valuetext={`${pps.toFixed(1)} pixels a second`} onChange={(event) => zoomTo(minPps * Math.pow(ZOOM_MAX / minPps, Number(event.target.value) / 1000), null)} />
        <button type="button" aria-label="Zoom in" title="Zoom in (=)" className="zb-fe-tbtn focusable grid size-8 place-items-center rounded-lg" onClick={() => zoomTo(pps * 1.4, null)}>{FE_ICON.plus}</button>
        <button type="button" title="Fit the whole film (⌘0)" aria-pressed={zoom.fit} className="zb-fe-tool focusable h-[30px] rounded-lg px-2.5 text-xs font-semibold" onClick={() => { setZoom({ fit: true }); if (scrollRef.current) scrollRef.current.scrollLeft = 0; setScrollLeft(0); }}>Fit</button>
      </div>
      <button type="button" title="Every key (?)" className="zb-fe-tool focusable inline-flex h-[30px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold" onClick={onOpenHelp}>{FE_ICON.keys}Keys</button>
    </div>

    {lanesView ?? <>
      {/* THE WHOLE FILM: real thumbnails in film order, each as wide as it runs; the bright frame is the part the strip shows. */}
      <div className="grid grid-cols-[var(--fe-labels)_minmax(0,1fr)] items-center pb-1.5 pr-3 pt-2">
        <SectionLabel as="p" className="pl-3.5">Whole film</SectionLabel>
        <div role="scrollbar" aria-orientation="horizontal" aria-label="The whole film; the bright frame is the part the timeline shows" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(visibleFrom * 100)} tabIndex={0} data-film-overview=""
          className="zb-fe-ov-track relative h-11 cursor-pointer overflow-hidden rounded-lg"
          onPointerDown={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const at = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * span; const element = scrollRef.current; if (element) { element.scrollLeft = px(at) - element.clientWidth / 2; setScrollLeft(element.scrollLeft); } onSeek(Math.min(total, at)); }}>
          <div className="flex h-1.5 w-full">{model.scenes.map((scene) => <i key={scene.key} className="zb-fe-ov-scene block min-w-0" style={{ ...sceneTone(scene.index), flexGrow: scene.seconds || 0.01, flexBasis: 0 }} />)}</div>
          <div className="flex h-[38px] w-full">
            {model.shots.map((shot) => <i key={shot.key} title={`${shot.label} · ${shot.title}`} className="zb-fe-ov-thumb block min-w-0"
              style={{ flexGrow: shot.seconds || 0.01, flexBasis: 0, backgroundImage: shot.picture.ref ? `url(${viewUrl(shot.picture.ref, { width: 320 })})` : undefined, backgroundSize: "cover", backgroundPosition: "center" }} />)}
            {span > total && <i className="block" style={{ flexGrow: span - total, flexBasis: 0 }} />}
          </div>
          <div aria-hidden className="zb-fe-ov-window pointer-events-none absolute inset-y-0 rounded-[7px]" style={{ left: `${(zoom.fit ? 0 : visibleFrom) * 100}%`, width: `${Math.max(0.01, (zoom.fit ? 1 : visibleTo - visibleFrom)) * 100}%` }} />
          <div aria-hidden className="zb-fe-ov-head pointer-events-none absolute inset-y-0 -ml-px w-0.5" style={{ left: `${Math.min(1, clock / span) * 100}%` }} />
        </div>
      </div>

      <div className="grid min-h-0 min-w-0 grid-cols-[var(--fe-labels)_minmax(0,1fr)]">
        <div className="zb-fe-labels flex flex-col pb-3 pt-2" style={{ gap: FE_LANES.gap }}>
          <p className="flex items-center gap-2 pl-3.5 pr-2.5 text-meta font-semibold uppercase tracking-[0.14em] text-muted" style={{ height: FE_LANES.ruler }}><span className="zb-fe-tag rounded px-1 font-mono text-2xs">TC</span>Time</p>
          <p className="flex items-center gap-2 pl-3.5 pr-2.5 text-meta font-semibold uppercase tracking-[0.14em] text-muted" style={{ height: FE_LANES.scenes }}>{FE_ICON.scenes}Scenes</p>
          <div className="flex flex-col justify-center gap-1 pl-3.5 pr-2.5" style={{ height: FE_LANES.shots }}>
            <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.14em] text-muted"><span className="zb-fe-tag rounded px-1 font-mono text-2xs">V1</span>Shots</p>
            <p className="font-mono text-meta text-muted">{`${model.shots.length} shot${model.shots.length === 1 ? "" : "s"}`}</p>
          </div>
          <div data-film-sound-label="" className="flex flex-col justify-center gap-0.5 pl-3.5 pr-2.5" style={{ height: FE_LANES.sound }} title={soundTitle}>
            <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.14em] text-muted"><span className="zb-fe-tag rounded px-1 font-mono text-2xs">A1</span>Clip sound</p>
            {clipSound?.tracks?.clip?.muted && clipSound.onTrack ? <TrackSwitch lane="clip" track={clipSound.tracks.clip} busy={clipSound.busy} onTrack={clipSound.onTrack} />
            : clipSound && cutSounds ? <div role="group" aria-label="Every clip's sound in the cut" className="flex min-w-0 items-center gap-1">
              <button type="button" data-film-sound-all="mute" disabled={clipSound.busy || !cutRows.some((row) => row.state !== "muted")} title="Mute every clip's own sound in the cut: one edit, undoable"
                className="zb-fe-tool focusable h-[18px] rounded px-1.5 text-3xs font-semibold" onClick={() => clipSound.onAll(false)}>Mute all</button>
              <button type="button" data-film-sound-all="keep" disabled={clipSound.busy || !cutRows.some((row) => row.state !== "kept")} title="Keep every clip's own sound in the cut: one edit, undoable"
                className="zb-fe-tool focusable h-[18px] rounded px-1.5 text-3xs font-semibold" onClick={() => clipSound.onAll(true)}>Keep all</button>
            </div> : <>
              {bed && <p className="truncate font-mono text-2xs text-muted">{`muted under the ${bed}`}</p>}
              {clipSound && <p data-film-sound-start="" className="truncate text-2xs text-muted">Start the cut to mute</p>}
            </>}
          </div>
          <p className="flex items-center gap-2 pl-3.5 pr-2.5 text-meta font-semibold uppercase tracking-[0.14em] text-muted" style={{ height: FE_LANES.titles }}><span className="zb-fe-tag rounded px-1 font-mono text-2xs">T1</span>Titles</p>
          <div className="flex flex-col justify-center gap-0.5 pl-3.5 pr-2.5" style={{ height: FE_LANES.music }}>
            <p className="flex items-center gap-2 text-meta font-semibold uppercase tracking-[0.14em] text-muted"><span className="zb-fe-tag rounded px-1 font-mono text-2xs">A2</span>Music</p>
            {!song && cutMusic.length > 0 && clipSound?.tracks?.music && clipSound.onTrack && <div><TrackSwitch lane="music" track={clipSound.tracks.music} busy={clipSound.busy} onTrack={clipSound.onTrack} /></div>}
          </div>
        </div>
        <div ref={scrollRef} className="zb-fe-scroll relative min-w-0 overflow-x-auto overflow-y-hidden" onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}>
          <div data-film-lanes="" className="relative flex select-none flex-col pb-3 pt-2" style={{ width: contentWidth, gap: FE_LANES.gap }}>
            {/* TIME: click or drag to move the playhead (snapped unless Alt is held). */}
            <div data-film-ruler="" title="Click or drag to move the playhead" className="zb-fe-ruler relative shrink-0 cursor-ew-resize" {...scrubProps}
              style={{ height: FE_LANES.ruler, backgroundImage: "linear-gradient(90deg,var(--color-line-strong) 0 1px,transparent 1px),linear-gradient(90deg,color-mix(in oklab,var(--color-line-strong) 55%,transparent) 0 1px,transparent 1px)",
                backgroundSize: `${major * pps}px 9px,${minor * pps}px 5px`, backgroundPosition: `${FE_GUTTER}px 100%,${FE_GUTTER}px 100%` }}>
              {ticks.map((at) => <span key={at} className="pointer-events-none absolute top-[3px] whitespace-nowrap pl-1 font-mono text-2xs leading-none text-muted" style={{ left: px(at) }}>{filmEditorLength(at)}</span>)}
              {marks.in !== null && <span aria-hidden className="zb-fe-mark pointer-events-none absolute top-0 h-full w-2.5 border-y-2 border-l-2 border-current" style={{ left: px(marks.in) - 1 }} />}
              {marks.out !== null && <span aria-hidden className="zb-fe-mark pointer-events-none absolute top-0 h-full w-2.5 border-y-2 border-r-2 border-current" style={{ left: px(marks.out) - 9 }} />}
            </div>
            {/* SCENES: a ribbon per scene, as long as its shots; its title moves the scene (a proposal). */}
            <div role="list" aria-label="Scenes in film order" className="relative shrink-0" style={{ height: FE_LANES.scenes }}>
              {model.scenes.map((scene) => {
                const at = g.sceneLayout?.(scene.index) ?? { start: scene.startSeconds, seconds: scene.seconds };
                const gpu = filmEditorSceneGpuWords(scene.gpu);
                return <button key={scene.key} type="button" role="listitem" data-film-scene={scene.index + 1} title={`${sceneName(model, scene.index)} · ${gpu.basis}`}
                  className={cn("zb-fe-scene focusable absolute top-0 flex h-full items-center gap-2 overflow-hidden rounded-[9px] pl-3 pr-2.5 text-left", g.sceneClassName?.(scene.index))}
                  style={{ ...sceneTone(scene.index), left: px(at.start) + 1, width: Math.max(0, at.seconds * pps - 2) }}
                  onClick={() => onSeek(scene.startSeconds)} {...(g.sceneProps?.(scene.index) ?? {})}>
                  <span aria-hidden className="zb-fe-sb-grip" />
                  <span className="zb-fe-sb-num shrink-0 font-mono text-2xs font-semibold">{String(scene.index + 1).padStart(2, "0")}</span>
                  <span className="zb-fe-sb-title min-w-[2.5em] truncate text-xs font-semibold">{sceneName(model, scene.index)}</span>
                  <span className="zb-fe-sb-meta shrink-0 whitespace-nowrap font-mono text-2xs text-muted">{`${filmEditorLength(scene.seconds)} · ${scene.shots.length} shot${scene.shots.length === 1 ? "" : "s"}`}</span>
                  <span className="zb-fe-sb-gpu ml-auto min-w-0 truncate whitespace-nowrap font-mono text-[9.5px] font-semibold text-brand-magenta">{gpu.spent}{(scene.rendering || scene.queued) ? <span className="text-accent">{` · ${[scene.rendering ? "rendering" : null, scene.queued ? `${scene.queued} queued` : null].filter(Boolean).join(" + ")}`}</span> : null}</span>
                </button>;
              })}
            </div>
            {/* V1 · SHOTS: each slot as long as it runs, its picture tiled along it. */}
            <div role="list" aria-label="Shots in film order" data-film-shots-lane="" className="relative shrink-0" style={{ height: FE_LANES.shots }}>
              {model.scenes.map((scene) => { const at = g.sceneLayout?.(scene.index) ?? { start: scene.startSeconds, seconds: scene.seconds };
                return <div key={scene.key} aria-hidden className="zb-fe-band pointer-events-none absolute -inset-y-[3px] rounded-[11px]" style={{ ...sceneTone(scene.index), left: px(at.start), width: Math.max(0, at.seconds * pps) }} />; })}
              {model.shots.map((shot) => <FilmEditorSlot key={shot.key} shot={shot} pps={pps} px={px} selected={shot.key === selectedKey} layout={g.layout?.(shot) ?? null} progress={progress} timeLeft={timeLeft}
                takesOpen={openTakes === shot.key} onTakes={onTakes} onCancel={onCancel}
                className={g.className?.(shot)} hitProps={g.shotProps?.(shot)} edgeProps={g.edgeProps} extra={g.slot?.(shot)} onChoose={onChoose} />)}
              {/* A TAKE RUNS PAST ITS SLOT (owner, 2026-11-20: "in other editors with AI clips they normally allow shots to
                  overlap... and the playing of the whole film plays across the timeline as what is in the timeline ignoring
                  the overlapped areas"). Its covered tail is drawn under the next shot's start; the monitor plays the next
                  shot there, so the tail is never seen. A take shorter than its slot holds instead and draws none.
                  ITS STILL LEAD-IN TOO (owner, 2026-12-09: "show how videos overlap ... they need to understand where that
                  motion starts"): the take's seconds before its slot (0.6 s of stillness, plus any slip) are drawn striped
                  under the shot before, so a moved shot shows what it brings with it. The tail now starts after the lead:
                  it was drawn 0.6 s too long on every lead-in clip. */}
              {model.shots.flatMap((shot, index) => {
                const before = model.shots[index - 1], next = model.shots[index + 1];
                const at = g.layout?.(shot) ?? { start: shot.startSeconds, seconds: shot.seconds };
                const span = filmEditorClipSpan(shot, at.seconds), marks: ReactNode[] = [];
                if (span.lead > 0.04) {
                  const room = before ? (g.layout?.(before) ?? { start: before.startSeconds, seconds: before.seconds }).seconds : at.start;
                  const lead = Math.min(span.lead, room);
                  if (lead > 0.04) marks.push(<span key={`${shot.key}:lead`} aria-hidden data-film-lead={shot.number}
                    className="zb-fe-clip-lead pointer-events-none absolute bottom-0 z-[7] h-2 rounded-b-[5px]"
                    style={{ ...sceneTone(shot.scene), left: px(at.start - lead), width: lead * pps }} />);
                }
                if (next && span.tail !== null) {
                  const after = g.layout?.(next) ?? { start: next.startSeconds, seconds: next.seconds };
                  const tail = Math.min(span.tail, after.seconds);
                  if (tail > 0.04) marks.push(<span key={`${shot.key}:tail`} aria-hidden data-film-tail={shot.number}
                    className="zb-fe-clip-tail pointer-events-none absolute bottom-0 z-[7] h-2 rounded-b-[5px]" style={{ ...sceneTone(shot.scene), left: px(at.start + at.seconds), width: tail * pps }} />);
                }
                return marks;
              })}
              {g.lane}
              {joins?.(view)}
            </div>
            {/* A1 · CLIP SOUND: each clip's own sound under its slot, at the slot's own layout so it follows a proposed move or hold. */}
            <div aria-label="Clip sound" data-film-sound-lane={cutSounds ? "cut" : bed ? "muted" : "plays"} className="relative shrink-0" style={{ height: FE_LANES.sound }}>
              {model.shots.map((shot) => { const shotId = shot.shot?.id ?? null, take = cutSounds && shotId ? clipSound?.audition?.(shotId) ?? null : null;
                return <FilmEditorSoundSlot key={shot.key} shot={shot} layout={g.layout?.(shot) ?? null} pps={pps} px={px} bed={bed}
                  peaks={shot.sound ? sound.peaks[shot.sound.sha256] : undefined} refusal={shot.sound ? sound.refused[shot.sound.sha256] : undefined}
                  cut={cutSounds ? (shotId ? cutSounds.get(shotId) ?? null : null) : undefined} line={cutLines && shotId ? cutLines.get(shotId) ?? null : null}
                  startCut={!!clipSound} busy={clipSound?.busy ?? false} toggle={clipSound?.onToggle}
                  listen={take ? { playing: listening === shot.number, onListen: () => listen(shot, take) } : undefined} />; })}
            </div>
            {/* T1 · TITLES: the cut's titles at their own times; a film with no cut has none yet. */}
            <div aria-label="Titles" className="relative shrink-0" style={{ height: FE_LANES.titles }}>
              {titles.length ? titles.map((title) => <span key={title.id} title={`${title.kind}: ${title.text}`} className="zb-fe-title-card absolute inset-y-0.5 flex items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-md px-1.5 text-meta font-semibold"
                style={{ left: px(title.start), width: Math.max(4, title.seconds * pps) }}><i className="zb-fe-title-kind shrink-0 font-mono text-3xs font-bold not-italic uppercase">{title.kind === "end-card" ? "END" : title.kind === "lower-third" ? "L3" : title.kind === "caption" ? "CC" : "MAIN"}</i><span className="truncate">{title.text}</span></span>)
                : <span className="absolute inset-y-0.5 flex items-center px-2 text-meta text-muted" style={{ left: FE_GUTTER }}>{sequence ? "No titles in the cut yet: they are written in the cut (Titles ▸)." : "No titles yet: titles and captions are written in the cut, once the film has one."}</span>}
            </div>
            {/* A2 · MUSIC: the song and its beat grid, or plainly no song and what the film sounds like instead. */}
            <div aria-label="Music" className="relative shrink-0" style={{ height: FE_LANES.music }}>
              {song ? <div data-film-song="" className="zb-fe-music absolute inset-y-0 overflow-hidden rounded-lg" style={{ left: FE_GUTTER, width: song.seconds * pps }}>
                {song.beats.map((at, index) => <span key={index} aria-hidden className={cn("absolute bottom-0", index % 4 === 0 ? "zb-fe-bar top-0 w-[1.5px]" : "zb-fe-beat h-[30%] w-px")} style={{ left: at * pps }} />)}
                <span className="absolute left-2 top-1 whitespace-nowrap text-meta font-semibold text-good">{song.name}</span>
                <span className="absolute bottom-1 left-2 whitespace-nowrap font-mono text-2xs text-muted">{song.beats.length ? `${song.bpm ? `${Math.round(song.bpm)} BPM · ` : ""}beat grid, ${song.basis}` : "no beat grid yet"}</span>
              </div>
                : cutMusic.length ? cutMusic.map((clip) => <div key={clip.id} data-film-cut-sound={clip.id} data-silent={clip.silent ? "" : undefined}
                  title={`${clip.name} · ${clip.track} · ${filmEditorLength(clip.seconds)} in the cut${clip.silent ? ` · silent: ${clip.silent}` : ""}`}
                  className={cn("zb-fe-music absolute inset-y-0 overflow-hidden rounded-lg", clip.silent && "opacity-50")} style={{ left: px(clip.startSeconds), width: Math.max(4, clip.seconds * pps) }}>
                  <span className="absolute left-2 top-1 whitespace-nowrap text-meta font-semibold text-good">{clip.name}</span>
                  <span className="absolute bottom-1 left-2 whitespace-nowrap font-mono text-2xs text-muted">{`In the cut, ${clip.track}${clip.silent ? ` · silent: ${clip.silent}` : ""}`}</span>
                </div>)
                : <div data-film-song="none" className="zb-fe-music-empty absolute inset-y-1 flex items-center rounded-lg px-3 text-meta" style={{ left: FE_GUTTER, width: Math.max(0, total * pps) }}>{bed === "voiceover"
                  ? cutSounds ? "No song. The voiceover is the film's sound; each clip plays under it at its level in the cut." : "No song. The voiceover is the film's sound; the clips play muted under it."
                  : cutSounds ? "No song. Each clip plays its own sound at its level in the cut (A1)." : "No song. Each clip plays its own sound (A1); a new cut starts it muted until you keep it."}</div>}
            </div>
            {marks.in !== null && marks.out !== null && marks.out > marks.in && <div aria-hidden className="zb-fe-range pointer-events-none absolute bottom-3 top-2" style={{ left: px(marks.in), width: (marks.out - marks.in) * pps }} />}
            {/* THE PLAYHEAD, with a head to drag: the head scrubs as the ruler under it does (it sat over the ruler and
                answered nothing, 2026-11-22). */}
            <div aria-hidden className="zb-fe-playhead pointer-events-none absolute inset-y-0 z-40 w-0" style={{ left: px(clock) }}>
              <span role="slider" aria-label="Playhead" aria-valuemin={0} aria-valuemax={Number(total.toFixed(2))} aria-valuenow={Number(clock.toFixed(2))} aria-valuetext={filmEditorTimecode(clock, fps)}
                data-film-playhead-head="" {...scrubProps} className="zb-fe-ph-head pointer-events-auto absolute -left-[9px] top-1 block h-5 w-[18px]">
                <svg viewBox="0 0 18 20" aria-hidden className="h-5 w-[18px]"><path d="M1 1h16v11l-8 7-8-7z" fill="currentColor" /></svg>
              </span>
            </div>
          </div>
        </div>
      </div>
    </>}
  </section>;
}

function medianGap(times: readonly number[]): number | null {
  const gaps = times.slice(1).map((at, index) => at - times[index]).filter((gap) => gap > 0).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : null;
}
const requestFrame = (callback: () => void) => typeof requestAnimationFrame === "function" ? requestAnimationFrame(callback) : setTimeout(callback, 0);

/** Pixels per drawn column of a clip's waveform: fine enough to read a word, coarse enough for a long film. */
const SOUND_COLUMN_PX = 2;

/**
 * ONE CLIP'S SOUND ON A1, under its V1 slot and at the slot's own layout: source time [0, the slot's length or the take's,
 * whichever ends first] at x = px(start + t), as the monitor plays it from the take's first frame. Past the take's end, in
 * a hold, nothing is drawn: the monitor holds the last frame silently. No clip, nothing at all.
 *
 * With a cut, a speaker at its head keeps or mutes the shot's sound there (one press), and a muted one is drawn faint and
 * says so; Listen plays it as the cut froze it, at full level, writing nothing. A shot whose sound is its line on A5 says
 * so and has no speaker: Keep and Mute never reach a line. Before a cut there is no press: its title says to start the cut,
 * which is where the choice is kept.
 */
function FilmEditorSoundSlot({ shot, layout, pps, px, bed, peaks, refusal, cut, line = null, startCut, busy, toggle, listen }: {
  shot: FilmEditorShot;
  layout: { readonly start: number; readonly seconds: number } | null;
  pps: number;
  px: (seconds: number) => number;
  bed: "song" | "voiceover" | null;
  peaks: EditSourcePeaks | undefined;
  refusal: EditPeaksRefusal | undefined;
  /** The cut's reading of this shot's sound: undefined with no cut, null when the cut plays the shot without its sound. */
  cut: EditClipSound | null | undefined;
  /** The shot's line in the cut, on A5 · Dialogue; null when it has none. */
  line?: EditClipLine | null;
  /** Say that the choice waits for the cut (the lane is wired to it). */
  startCut: boolean;
  busy: boolean;
  toggle?: (shot: FilmEditorShot, sound: EditClipSound) => void;
  /** Listen to the shot's sound as the cut froze it; absent with no cut or no sound there. */
  listen?: { readonly playing: boolean; readonly onListen: () => void };
}) {
  const sound = shot.sound;
  if (!sound && !cut && !line) return null;
  const start = layout?.start ?? shot.startSeconds, seconds = layout?.seconds ?? shot.seconds;
  const take = sound ? sound.seconds ?? (peaks ? peaks.bins.length / peaks.perSecond : null) : null;
  const drawn = sound ? Math.max(0, take === null ? seconds : Math.min(seconds, take)) : 0;
  const state = !sound ? "undrawn" : peaks ? "drawn" : !refusal ? "reading" : refusal.status === 404 ? "none" : "unread";
  const columns = Math.max(2, Math.min(600, Math.round(drawn * pps / SOUND_COLUMN_PX)));
  const inCut = cut === undefined ? undefined : cut ? cut.state : line ? "line" : "absent";
  const cutWords = cut ? cut.silenced ? "Track muted in the Mixer" : cut.state === "muted" ? "Muted" : cut.state === "part-muted" ? "Part muted" : null
    : cut === null && line ? line.silenced ? "Line · A5 muted in the Mixer" : "Line · A5" : null;
  const words = cutWords ?? (state === "reading" ? "Reading…" : state === "none" ? "No sound in this take" : state === "unread" ? "Sound not read" : null);
  const cutTitle = cut === undefined ? (startCut ? " To keep or mute it, start the cut: a new cut starts it muted until you keep it." : "")
    : cut === null ? line ? " In the cut it is the shot's line, on A5 · Dialogue: its level is that track's and its own, set on the Edit lens, never Keep or Mute."
      : " The cut plays this shot without its sound."
    : ` In the cut: ${cut.state === "kept" ? "kept" : cut.state === "muted" ? "muted" : "partly muted"}${cut.silenced ? ", on a sound track the cut's Mixer mutes" : ""}.`;
  const title = (!sound ? `Shot ${shot.label}: its take's sound is not drawn here.` : state === "none" ? `Shot ${shot.label}: its take has no sound to draw.`
    : state === "unread" ? `Shot ${shot.label}'s sound was not read: ${refusal!.error}`
    : `Shot ${shot.label}'s own sound${take !== null ? `, ${take.toFixed(2)} s of take` : ""}${take !== null && take < seconds ? `; the hold after it is silent` : ""}${bed && cut === undefined ? `. Muted while the ${bed} plays.` : "."}`) + cutTitle;
  const press = cut && toggle ? cut.state === "kept" ? "mute" : "keep" : null;
  const listenAt = px(start) + (press ? 30 : 5);
  return <>
    <div data-film-sound={shot.number} data-film-sound-state={state} data-film-sound-cut={inCut} title={title}
      className={cn("zb-fe-sound absolute inset-y-0 flex items-center overflow-hidden rounded-md px-2 text-2xs", press && listen ? "pl-14" : (press || listen) && "pl-8")}
      style={{ ...sceneTone(shot.scene), left: px(start) + 1.5, width: Math.max(4, seconds * pps - 3) }}>
      {words && <span className="truncate">{words}</span>}
    </div>
    {sound && peaks && drawn > 0 && <div aria-hidden data-film-sound-wave={shot.number} data-film-sound-cut={inCut} className="zb-fe-sound-wave pointer-events-none absolute inset-y-1 flex"
      style={{ left: px(start), width: drawn * pps }}>
      <WaveformShape level={waveformLevels(peaks, 0, drawn, columns)} sha256={sound.sha256} className="h-full w-full" />
    </div>}
    {cut && toggle && <button type="button" data-film-sound-toggle={shot.number} aria-pressed={cut.state === "kept" ? true : cut.state === "muted" ? false : "mixed"}
      aria-label={`Shot ${shot.label}'s sound in the cut`} disabled={busy || cut.locked}
      title={cut.locked ? "Its sound track is locked in the cut: unlock it in the cut's Mixer (Lens, then Edit) first."
        : `${cut.state === "kept" ? "Kept" : cut.state === "muted" ? "Muted" : "Partly muted"} in the cut. Press to ${press} shot ${shot.label}'s sound: one edit, undoable.`}
      className="zb-fe-sound-toggle focusable absolute top-1/2 z-[2] grid size-[22px] -translate-y-1/2 place-items-center rounded-md p-0"
      style={{ left: px(start) + 5 }} onClick={() => toggle(shot, cut)}>{cut.state === "kept" ? FE_ICON.sound : FE_ICON.soundOff}</button>}
    {listen && <button type="button" data-film-sound-listen={shot.number} aria-pressed={listen.playing} aria-label={`${listen.playing ? "Stop listening to" : "Listen to"} shot ${shot.label}'s sound in the cut`}
      title={listen.playing ? "Stop it" : "Listen: plays this shot's sound as the cut froze it, at full level whatever its level in the cut. Nothing is written; the speaker keeps or mutes it."}
      className="zb-fe-sound-listen focusable absolute top-1/2 z-[2] grid size-[22px] -translate-y-1/2 place-items-center rounded-md p-0" style={{ left: listenAt }} onClick={listen.onListen}>{listen.playing ? FE_ICON.pause : FE_ICON.listen}</button>}
  </>;
}

/** ONE SLOT ON V1: its picture tiled along it, its number, state, title, takes, length, and work in flight. */
function FilmEditorSlot({ shot, pps, px, selected, layout, progress, timeLeft, takesOpen, onTakes, onCancel, className, hitProps, edgeProps, extra, onChoose }: {
  shot: FilmEditorShot;
  progress: number | null;
  timeLeft: number | null;
  takesOpen: boolean;
  onTakes?: (shot: FilmEditorShot, anchor: { readonly left: number; readonly top: number; readonly bottom: number }) => void;
  onCancel?: (shot: FilmEditorShot) => void;
  pps: number;
  px: (seconds: number) => number;
  selected: boolean;
  layout: { readonly start: number; readonly seconds: number } | null;
  className?: string;
  hitProps?: Record<string, unknown>;
  edgeProps?: (shot: FilmEditorShot, side: "l" | "r") => Record<string, unknown>;
  extra?: ReactNode;
  onChoose: (shot: FilmEditorShot) => void;
}) {
  const start = layout?.start ?? shot.startSeconds, seconds = layout?.seconds ?? shot.seconds;
  const width = Math.max(4, seconds * pps - 3), tile = FE_LANES.shots * 16 / 9;
  const job = shot.job, running = job?.status === "running";
  const words = running ? (job?.stage === "clip" ? "Animating" : "Drawing") : FILM_EDITOR_STATE_WORDS[shot.state];
  const overlap = filmEditorClipSpanWords(filmEditorClipSpan(shot, seconds)), covered = overlap ? ` ${overlap}` : "";
  return <div role="listitem" data-film-slot={shot.number} data-film-state={shot.state} data-film-slot-key={shot.key}
    className={cn("zb-fe-clip absolute top-0 h-full overflow-hidden rounded-lg", selected && "zb-fe-clip-selected z-[3]", className)}
    style={{ ...sceneTone(shot.scene), left: px(start) + 1.5, width, "--tile": `${tile}px` } as CSSProperties}>
    <div aria-hidden className={cn("zb-fe-clip-film absolute inset-0", shot.picture.kind === "sketch" && "zb-fe-sketch")}
      style={{ backgroundImage: shot.picture.ref ? `url(${viewUrl(shot.picture.ref, { width: 320 })})` : undefined, backgroundSize: `${tile}px 100%` }} />
    {!shot.picture.ref && <div aria-hidden className="zb-fe-blank absolute inset-0" />}
    <div aria-hidden className="zb-fe-clip-shade pointer-events-none absolute inset-0" />
    {running && <div aria-hidden className="zb-fe-clip-scan pointer-events-none absolute inset-0 overflow-hidden" />}
    <button type="button" aria-pressed={selected} data-film-slot-hit={shot.number} onClick={() => onChoose(shot)} {...(hitProps ?? {})}
      title={`Shot ${shot.label} · ${seconds.toFixed(1)} s${overlap ? `. ${overlap}` : ""}`} aria-label={`Shot ${shot.label}, ${shot.title || "untitled"}. ${seconds.toFixed(1)} seconds. ${words}.${covered}${shot.stale.length ? " Out of date." : ""}`}
      className="zb-fe-clip-hit focusable absolute inset-0 z-[2] h-full w-full cursor-grab rounded-[inherit] border-0 bg-transparent p-0" />
    <span aria-hidden className="zb-fe-clip-grip absolute inset-x-0 top-0 z-[4] h-[11px]" />
    <span aria-hidden className="zb-fe-clip-stripe pointer-events-none absolute inset-x-0 top-0 z-[5] h-0.5" />
    <span aria-hidden className="zb-fe-clip-num zb-fe-num pointer-events-none absolute left-1.5 top-[15px] z-[3] rounded px-[5px] font-mono text-2xs font-bold leading-[1.3]">{shot.label}</span>
    {shot.stale.length > 0 && <span title={shot.stale.map((entry) => entry.reason).join(" ")} className="zb-fe-clip-stale pointer-events-none absolute left-9 top-[15px] z-[3] inline-flex h-4 items-center gap-[3px] whitespace-nowrap rounded px-[5px] text-[8.5px] font-bold uppercase tracking-[0.08em]">
      <span className="size-2.5 [&>svg]:size-2.5">{FE_ICON.warn}</span><span className="zb-fe-clip-stale-word">Out of date</span></span>}
    <FilmStateChip state={shot.state} label={words} className="zb-fe-clip-state pointer-events-none absolute right-1.5 top-3.5 z-[3]" />
    <span className="zb-fe-clip-mid pointer-events-none absolute inset-x-[7px] top-1/2 z-[3] -mt-[3px] flex min-w-0 items-center gap-1.5">
      <span className="zb-fe-clip-name min-w-0 truncate text-[11.5px] font-semibold">{shot.title}</span>
      {job && <span data-film-slot-job={job.status} className="zb-fe-clip-job pointer-events-auto inline-flex h-[18px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full pl-1.5 pr-0.5 font-mono text-[9.5px] font-semibold">
        <span className="zb-fe-clip-job-words">{running ? [progress !== null ? `${Math.floor(progress * 100)}%` : null, timeLeft !== null ? `≈${filmEditorClock(timeLeft)}` : null].filter(Boolean).join(" · ") || "on the GPU" : job.place > 1 ? `${job.place} in line` : "Queued"}</span>
        {onCancel && <button type="button" aria-label={`${running ? "Stop" : "Cancel"} shot ${shot.label}'s ${job.stage === "clip" ? "clip" : "still"}`} title={running ? "Stop this render; earlier takes are untouched" : "Take it out of the line"}
          className="zb-fe-job-x focusable grid size-3.5 place-items-center rounded-full p-0 text-2xs" onClick={() => onCancel(shot)}>×</button>}
      </span>}
    </span>
    {onTakes && <button type="button" data-film-slot-takes={shot.number} aria-haspopup="dialog" aria-expanded={takesOpen}
      aria-label={`Take stack for shot ${shot.label}${shot.takes ? `: ${shot.takes.total} take${shot.takes.total === 1 ? "" : "s"}${shot.takes.selected ? `, take ${shot.takes.selected} is the shot's` : ""}` : ""}`}
      className="zb-fe-clip-takes focusable absolute bottom-1.5 left-[5px] z-[5] inline-flex h-[19px] items-center gap-1 rounded-[5px] px-1.5 font-mono text-2xs font-semibold [&>svg]:size-[11px]"
      onClick={(event) => { const rect = event?.currentTarget?.getBoundingClientRect?.(); onTakes(shot, { left: rect?.left ?? 0, top: rect?.top ?? 0, bottom: rect?.bottom ?? 0 }); }}>
      {FE_ICON.stack}{!shot.takes ? "…" : shot.takes.total === 0 ? "0" : `${shot.takes.selected ?? "–"}/${shot.takes.total}`}</button>}
    <span className="zb-fe-clip-dur pointer-events-none absolute bottom-[7px] right-1.5 z-[3] rounded px-1 py-0.5 font-mono text-2xs">{`${seconds.toFixed(1)}s`}</span>
    {running && progress !== null && <span aria-hidden className="zb-fe-clip-progress pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-[3px]"><i className="zb-fe-progress-fill block h-full" style={{ "--p": progress } as CSSProperties} /></span>}
    {job?.status === "queued" && <span aria-hidden className="zb-fe-clip-frame pointer-events-none absolute inset-0 z-[6] rounded-[inherit]" />}
    {edgeProps && <>
      <span aria-hidden className="zb-fe-clip-edge zb-fe-clip-edge-l absolute bottom-0 left-0 top-3.5 z-[6] w-2.5" {...edgeProps(shot, "l")} />
      <span aria-hidden className="zb-fe-clip-edge zb-fe-clip-edge-r absolute bottom-0 right-0 top-3.5 z-[6] w-2.5" {...edgeProps(shot, "r")} />
    </>}
    {extra}
  </div>;
}
