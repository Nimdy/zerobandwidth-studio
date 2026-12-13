"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { FE_ICON, FILM_EDITOR_GLASS, FilmShotPicture, FilmStateChip, sceneTone } from "@/components/editor/film-editor-parts";
import type { FilmPlanPictures } from "@/components/director/film-plan-board";
import { viewUrl } from "@/lib/api-client";
import { filmEditorClipInSeconds, filmEditorMonitorNote, filmEditorShortTimecode, filmEditorTakeWords, filmEditorTimecode, type FilmEditorModel, type FilmEditorShot } from "@/lib/projects/film-editor-model";
import { cn } from "@/lib/utils";

export interface FilmEditorShuttle {
  /** 0 stopped; 1 playing; ±2, ±4, ±8 shuttling (J and L again go faster). */
  readonly rate: number;
  readonly stop: () => void;
  readonly forward: () => void;
  readonly back: () => void;
  readonly toggle: () => void;
}
export interface FilmEditorTransportActions {
  readonly start: () => void;
  readonly end: () => void;
  readonly previous: () => void;
  readonly next: () => void;
  readonly back: () => void;
  readonly forward: () => void;
  readonly markIn: () => void;
  readonly markOut: () => void;
  readonly clearMarks: () => void;
}

const shuttleWords = (rate: number) => rate === 0 ? "stopped" : rate === 1 ? "playing" : `${rate < 0 ? "◀◀" : "▶"} ${Math.abs(rate)}×`;

/**
 * THE MONITOR: the slot under the playhead, its best picture (the clip plays, a still or a sketch holds for its length,
 * a slot with nothing drawn shows the plan's placeholder), with its scene and shot, its state and take, what holds the
 * picture (“Still · holds until it is animated”) and where the clock is inside it.
 */
export function FilmEditorMonitor({ model, shot, clock, fps, playing, rate, guides, proposed, pictures, volume = 1, soundNote = null }: {
  model: FilmEditorModel;
  shot: FilmEditorShot | null;
  clock: number;
  fps: number;
  playing: boolean;
  rate: number;
  guides: boolean;
  proposed: boolean;
  pictures: FilmPlanPictures | null;
  /**
   * How loud the clip's own sound plays, 0 to 1 (`filmEditorMonitorSound`): the cut's level for this shot once there is a
   * cut, else full, or 0 while a song or voiceover is the film's sound. At 0 the clip plays muted.
   */
  volume?: number;
  /** Said over the picture when the level is not simply this clip's in the cut: another take there, or not in the cut. */
  soundNote?: string | null;
}) {
  const video = useRef<HTMLVideoElement | null>(null);
  const local = shot ? Math.max(0, clock - shot.startSeconds) : 0;
  const clip = shot?.picture.video ?? null;
  /* The clip plays from where the cut starts it: past the still moment it was rendered with, and any slip. */
  const into = shot ? filmEditorClipInSeconds(shot) : 0;
  const level = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0));
  /* A media element's volume is a property, not an attribute: set on the element itself whenever the level or clip changes. */
  useEffect(() => {
    const element = video.current;
    if (element) element.volume = level;
  }, [clip, level]);
  /* The clip follows the clock: it plays while the film plays forward at 1×, and otherwise shows the frame at the playhead. */
  useEffect(() => {
    const element = video.current;
    if (!element || !clip) return;
    const at = Math.min(local + into, Number.isFinite(element.duration) && element.duration > 0 ? element.duration - 0.04 : local + into);
    if (playing && rate === 1) {
      if (Math.abs(element.currentTime - at) > 0.3) element.currentTime = at;
      if (element.paused) void element.play?.().catch(() => undefined);
    } else {
      element.pause?.();
      if (Math.abs(element.currentTime - at) > 1 / fps) element.currentTime = at;
    }
  }, [clip, local, into, playing, rate, fps]);
  const scene = shot ? model.scenes[shot.scene] ?? null : null;
  const note = shot ? filmEditorMonitorNote(shot) : null;
  const take = shot ? filmEditorTakeWords(shot.takes) : null;
  return <div className="zb-fe-monitor-wrap grid min-h-0 flex-1 place-items-center">
    <div data-film-monitor={shot?.state ?? "empty"} className={cn("zb-fe-monitor relative isolate aspect-video overflow-hidden rounded-[14px]", playing && "zb-fe-playing")}>
      {shot && (clip
        ? <video key={viewUrl(clip)} ref={video} src={viewUrl(clip)} poster={shot.picture.ref ? viewUrl(shot.picture.ref, { width: 1280 }) : undefined} muted={level === 0} playsInline preload="auto"
          data-film-monitor-volume={level} aria-label={`Shot ${shot.label}'s clip`} className="absolute inset-0 h-full w-full bg-black object-cover" />
        : <FilmShotPicture shot={shot} pictures={pictures} width={1280} />)}
      {!shot && <span className="absolute inset-0 grid place-items-center text-sm text-muted">The film appears here once it has a shot.</span>}
      {shot?.state === "rendering" && <span aria-hidden className="zb-fe-mon-scan pointer-events-none absolute inset-0 overflow-hidden" />}
      <span aria-hidden className="zb-fe-mon-vig pointer-events-none absolute inset-0" />
      {guides && <span aria-hidden data-film-guides="" className="zb-fe-mon-guides pointer-events-none absolute inset-0" />}
      {shot && <div className="zb-fe-hud pointer-events-none absolute inset-0">
        <div className="absolute left-3.5 top-3 max-w-[60%]">
          <p className="zb-fe-hud-scene flex items-center gap-1.5 text-2xs font-bold uppercase tracking-[0.22em]" style={sceneTone(shot.scene)}>
            <i aria-hidden className="zb-fe-hud-sc size-2 shrink-0 rounded-[2px]" />{`Scene ${shot.scene + 1}${scene?.title ? ` · ${scene.title}` : ""}`}</p>
          <p className="zb-fe-hud-shot mt-0.5 truncate text-[15px] font-semibold">{`${shot.label} · ${shot.title || "Untitled shot"}`}</p>
        </div>
        <div className="absolute right-3 top-3 flex flex-col items-end gap-1.5">
          <FilmStateChip state={shot.state} />
          {take && <span data-film-take-words="" className="zb-fe-hud-take max-w-60 truncate rounded px-1.5 py-[3px] font-mono text-2xs">{take}</span>}
          {clip && soundNote && <span data-film-monitor-sound-note="" className="zb-fe-hud-take max-w-72 truncate rounded px-1.5 py-[3px] text-2xs" title={soundNote}>{soundNote}</span>}
        </div>
        {note && <p data-film-monitor-note="" className="zb-fe-hud-note absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-semibold">{note}</p>}
        <p className="zb-fe-hud-rel absolute bottom-3 left-3.5 rounded px-[7px] py-[3px] font-mono text-meta">{`${shot.label} +${filmEditorShortTimecode(local, fps)} / ${filmEditorShortTimecode(shot.seconds, fps)}`}</p>
        <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
          {rate !== 0 && rate !== 1 && <span className="zb-fe-hud-shuttle rounded px-2 py-[3px] font-mono text-meta font-bold">{shuttleWords(rate)}</span>}
          {proposed && <span className="zb-fe-hud-proposed rounded-full px-2 py-1 text-3xs font-bold uppercase tracking-[0.16em]">Proposed change</span>}
        </div>
      </div>}
    </div>
  </div>;
}

/**
 * THE TRANSPORT (the prototype's, the keys the shortcut table's): to the start, the previous edit, one frame back,
 * play or pause, one frame on, the next edit, to the end; J, K and L; In and Out; the blade (a proposed split, never a
 * cut made here); frame guides; and the timecode against the film's length.
 */
export function FilmEditorTransport({ clock, total, fps, playing, shuttle, transport, marks, guides, onGuides, blade, extra = null }: {
  clock: number;
  total: number;
  fps: number;
  playing: boolean;
  shuttle: FilmEditorShuttle;
  transport: FilmEditorTransportActions;
  marks: { readonly in: number | null; readonly out: number | null };
  guides: boolean;
  onGuides: () => void;
  /** Propose splitting the shot under the playhead; null until the film can take a proposal. */
  blade: (() => void) | null;
  /** More presses at the end of the bar: the monitor's Pop out, or Bring back inside the pop-out. */
  extra?: ReactNode;
}) {
  const marked = [marks.in !== null ? `In ${filmEditorTimecode(marks.in, fps)}` : null, marks.out !== null ? `Out ${filmEditorTimecode(marks.out, fps)}` : null].filter(Boolean).join(" · ");
  return <div role="group" aria-label="Transport" data-film-editor-keys="" className={cn(FILM_EDITOR_GLASS, "zb-fe-transport flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2 px-3 py-2")}>
    <div className="flex items-center gap-0.5">
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-label="Go to start" title="Go to start" onClick={transport.start}>{FE_ICON.start}</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-label="Previous edit" title="Previous edit · ↑" onClick={transport.previous}>{FE_ICON.previous}</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-label="Back one frame" title="Back one frame · ←" onClick={transport.back}>{FE_ICON.back}</button>
      <button type="button" data-film-play="" className={cn("zb-fe-play focusable mx-1 grid size-11 place-items-center rounded-full", playing && "zb-fe-play-on")} aria-label={playing ? "Pause" : "Play"} title="Play or pause · Space" onClick={shuttle.toggle}>{playing ? FE_ICON.pause : FE_ICON.play}</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-label="Forward one frame" title="Forward one frame · →" onClick={transport.forward}>{FE_ICON.forward}</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-label="Next edit" title="Next edit · ↓" onClick={transport.next}>{FE_ICON.next}</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-label="Go to end" title="Go to end" onClick={transport.end}>{FE_ICON.end}</button>
    </div>
    <span aria-hidden className="zb-fe-sep h-6 w-px shrink-0" />
    <div role="group" aria-label="Shuttle" className="flex items-center gap-0.5">
      <button type="button" className={cn("zb-fe-kbtn focusable h-7 min-w-[30px] rounded-md px-1.5 font-mono text-meta font-bold", shuttle.rate < 0 && "zb-fe-kbtn-on")} aria-label="Shuttle backwards; press again to go faster" title="J · backwards, faster each press" onClick={shuttle.back}>J</button>
      <button type="button" className={cn("zb-fe-kbtn focusable h-7 min-w-[30px] rounded-md px-1.5 font-mono text-meta font-bold", shuttle.rate === 0 && "zb-fe-kbtn-on")} aria-label="Stop" title="K · stop" onClick={shuttle.stop}>K</button>
      <button type="button" className={cn("zb-fe-kbtn focusable h-7 min-w-[30px] rounded-md px-1.5 font-mono text-meta font-bold", shuttle.rate > 0 && "zb-fe-kbtn-on")} aria-label="Shuttle forwards; press again to go faster" title="L · forwards, faster each press" onClick={shuttle.forward}>L</button>
      <span className="ml-1.5 min-w-[74px] font-mono text-meta font-semibold text-muted" data-film-shuttle="">{shuttleWords(shuttle.rate)}</span>
    </div>
    <span aria-hidden className="zb-fe-sep h-6 w-px shrink-0" />
    <div role="group" aria-label="Marks and blade" className="flex items-center gap-0.5">
      <button type="button" className={cn("zb-fe-kbtn focusable h-7 min-w-[30px] rounded-md px-1.5 font-mono text-meta font-bold", marks.in !== null && "zb-fe-kbtn-on")} aria-label="Mark in at the playhead" title="I · mark in" onClick={transport.markIn}>I</button>
      <button type="button" className={cn("zb-fe-kbtn focusable h-7 min-w-[30px] rounded-md px-1.5 font-mono text-meta font-bold", marks.out !== null && "zb-fe-kbtn-on")} aria-label="Mark out at the playhead" title="O · mark out" onClick={transport.markOut}>O</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg disabled:opacity-40" disabled={!blade} aria-label="Blade: propose splitting the shot at the playhead"
        title={blade ? "Blade at the playhead · B: proposes a split, nothing changes until you accept" : "The blade proposes a split once the film has a plan or built shots"} onClick={() => blade?.()}>{FE_ICON.blade}</button>
      <button type="button" className="zb-fe-tbtn focusable grid size-[34px] place-items-center rounded-lg" aria-pressed={guides} aria-label="Frame guides" title="Frame guides: the safe area and thirds" onClick={onGuides}>{FE_ICON.guides}</button>
    </div>
    {extra}
    {marked && <span className="font-mono text-2xs text-accent" title="Alt+X clears the marks">{marked}</span>}
    <div className="ml-auto flex items-baseline gap-1.5">
      <output aria-label="Timecode" data-film-timecode="" className="font-mono text-[22px] font-medium leading-none tabular-nums text-fg">{filmEditorTimecode(clock, fps)}</output>
      <span className="font-mono text-xs text-muted">/ {filmEditorTimecode(total, fps)}</span>
    </div>
  </div>;
}
