"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { optionTone } from "@/components/ui/primitives";
import { BenchClock } from "@/lib/lab/viz/bench-clock";
import { FilmAudioEngine, type FilmListen } from "@/lib/lab/viz/film-audio";
import { fetchFilmArrival, fetchFilmChoices, fetchFilmSongBytes, fetchFilmTrackBytes, fetchFilmView, type FilmChoice } from "@/lib/lab/viz/film-client";
import { cutAt, filmClockText, filmScoreGeometry, FILM_SCORE_ZOOMS, type FilmScoreZoom } from "@/lib/lab/viz/film-score";
import { isFilmThreadKey, isFilmUnmadeKey, vizKeyAction, type VizKeyTarget } from "@/lib/lab/viz/viz-keys";
import { controlTooOften, type FilmCutView, type FilmSoundtrackView } from "@/lib/film/soundtrack-model";
import type { FilmArrivalFilmView } from "@/lib/film/arrival-model";
import { FilmScore } from "@/components/rnd/lab/viz/film/film-score";
import { FilmShotDetail } from "@/components/rnd/lab/viz/film/film-shot-detail";
import { FilmSetPieces } from "@/components/rnd/lab/viz/film/film-set-pieces";
import { FilmArrivalPanel } from "@/components/rnd/lab/viz/film/film-arrival-panel";
import { FilmThreadPanel } from "@/components/rnd/lab/viz/film/film-thread";
import { FilmUnmadePanel } from "@/components/rnd/lab/viz/film/film-unmade";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * FILM MODE: THE WHOLE FILM ON SONG TIME (Visualize v2, the Score's skeleton
 * and its first measured lane, the Soundtrack Nobody Heard).
 *
 * The picture is the exported film, always muted. What you hear is either
 * your song or, with "Hear LTX's soundtrack", every shot's own generated
 * track started on its cut: the sound LTX 2.5 made with each picture, which
 * the export threw away. Both are decoded here in the browser from GETs; the
 * server mixes nothing. The Score under it lays the song (spectrogram,
 * sections, the beats the cut follows), the cuts, what LTX made and the
 * needles on one clock with the take view's own (BenchClock, PLAY only).
 *
 * Like the take view it only reads. The soundtrack pass that measures the
 * clips is asked for on its own route; this page shows whether it has run.
 *
 * T (or "Pull the thread") follows the shot on screen backwards by hash, to
 * the words it came from (film-thread.tsx, row 5). U (or "The unmade") opens
 * everything the Director wrote for this film and did not make, on the shot
 * on screen and its unmade siblings (film-unmade.tsx, row 4).
 */

const NOOP_SUBSCRIBE = () => () => undefined;
const NO_SNAPSHOT = () => null;

function keyTarget(target: EventTarget | null): VizKeyTarget | null {
  const element = target as (Partial<HTMLElement> & { tagName?: string }) | null;
  if (!element || typeof element.tagName !== "string") return null;
  return { tagName: element.tagName, role: element.getAttribute?.("role") ?? null, isContentEditable: Boolean(element.isContentEditable) };
}

function FilmChooser({ onChoose }: { onChoose: (projectId: string) => void }) {
  const [films, setFilms] = useState<FilmChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchFilmChoices(controller.signal).then(setFilms, (cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, []);
  return (
    <section aria-label="Choose a film" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <p className="text-xs text-fg/90">Choose a film. Film mode lays every shot on its song, with the sound LTX made for it, and changes nothing.</p>
      {error && <p className="text-meta text-danger">{error}</p>}
      {films === null && !error && <p className="text-meta text-muted">Reading the projects…</p>}
      {films !== null && films.length === 0 && <p className="text-meta text-muted">No project has a rendered clip yet.</p>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {(films ?? []).slice(0, 18).map((film) => (
          <button key={film.id} type="button" onClick={() => onChoose(film.id)} className="focusable rounded-lg border border-line bg-bg/60 px-3 py-2 text-left hover:border-accent/60">
            <span className="block truncate text-[12px] font-semibold text-fg">{film.name}</span>
            <span className="block text-2xs text-muted">{film.clips} of {film.shots} clips · {film.song ? "song" : "no song"} · {film.exported ? "exported" : "not exported"}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** The Score in the width it is actually given, measured once it is on the page. */
function ScoreBox({ view, duration, zoom, clock, selected, onSeek, onSelect, arrival, openPiece, onOpenPiece }: { view: FilmSoundtrackView; duration: number; zoom: FilmScoreZoom; clock: BenchClock; selected: string | null; onSeek: (seconds: number) => void; onSelect: (shotId: string) => void; arrival: FilmArrivalFilmView | null; openPiece: string | null; onOpenPiece: (shotId: string) => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const containerWidth = useChartWidth(boxRef, 900, 280, 4000);
  /* The box's own padding and border (p-2, 1px) are not the Score's width. */
  const geometry = useMemo(() => filmScoreGeometry(duration, containerWidth - 18, zoom), [duration, containerWidth, zoom]);
  return (
    <div ref={boxRef} className="min-w-0 overflow-x-auto rounded-lg border border-line bg-panel/40 p-2">
      <FilmScore view={view} geometry={geometry} clock={clock} selected={selected} onSeek={onSeek} onSelect={onSelect} setPieces={arrival?.setPieces ?? null} openPiece={openPiece} onOpenPiece={onOpenPiece} />
    </div>
  );
}

export interface FilmModeProps {
  readonly projectId: string | null;
  readonly onProjectChange: (projectId: string) => void;
}

export function FilmMode({ projectId, onProjectChange }: FilmModeProps) {
  const [view, setView] = useState<FilmSoundtrackView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [arrival, setArrival] = useState<FilmArrivalFilmView | null>(null);
  const [arrivalError, setArrivalError] = useState<string | null>(null);
  const [openPiece, setOpenPiece] = useState<string | null>(null);
  /* The shot and film second a thread was pulled at: a snapshot, it stays on that shot as the film plays on. */
  const [thread, setThread] = useState<{ shotId: string; t: number } | null>(null);
  /* The unmade, open on a shot (the one on screen when it was opened, or the thread's). */
  const [unmade, setUnmade] = useState<{ shotId: string | null } | null>(null);
  const [listen, setListen] = useState<FilmListen>("song");
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState<FilmScoreZoom>(1);
  const [audioNote, setAudioNote] = useState<string | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [clock, setClock] = useState<BenchClock | null>(null);
  const engineRef = useRef<FilmAudioEngine | null>(null);
  const shotLabelRef = useRef<HTMLSpanElement | null>(null);
  const clockLabelRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    setView(null);
    setError(null);
    setSelected(null);
    setArrival(null);
    setArrivalError(null);
    setOpenPiece(null);
    setThread(null);
    setUnmade(null);
    if (!projectId) return;
    const controller = new AbortController();
    let passRunning = false;
    const readArrival = () => fetchFilmArrival(projectId, controller.signal).then(
      (next) => setArrival((current) => (current && JSON.stringify(current) === JSON.stringify(next) ? current : next)),
      (cause) => { if (!controller.signal.aborted) setArrivalError(cause instanceof Error ? cause.message : String(cause)); },
    );
    const read = () => fetchFilmView(projectId, controller.signal).then(
      (next) => {
        passRunning = next.runner.projectId === next.projectId && (next.runner.state === "measuring" || next.runner.state === "waiting");
        setView((current) => (current && JSON.stringify(current) === JSON.stringify(next) ? current : next));
        /* The same pass measures the bridges: read the set pieces again with it. */
        return readArrival();
      },
      (cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    void read();
    /* While a soundtrack pass is measuring this film, read it again now and then (a GET). */
    const timer = setInterval(() => {
      if (passRunning && document.visibilityState === "visible") void read();
    }, 20_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [projectId]);

  useEffect(() => {
    if (!projectId || !view) return;
    const song = view.song;
    engineRef.current = new FilmAudioEngine({
      song: () => (song ? fetchFilmSongBytes(song.ref) : Promise.reject(new Error("no song"))),
      track: (shotId) => fetchFilmTrackBytes(projectId, shotId),
    });
    return () => { engineRef.current?.stop(); engineRef.current = null; };
  }, [projectId, view?.projectId]);

  const fps = view?.fps ?? 24;
  const duration = view?.durationSeconds ?? 0;
  useEffect(() => {
    if (!view) { setClock(null); return; }
    const next = new BenchClock({ makeTotalMs: 0, makeDisplayMs: 1, frames: Math.max(1, Math.ceil(duration * fps)), fps });
    next.seekPlay(0);
    setClock(next);
    return () => next.destroy();
  }, [view?.projectId, duration, fps]);
  useEffect(() => { clock?.attachVideo(video); }, [clock, video]);
  const coarse = useSyncExternalStore(clock?.subscribe ?? NOOP_SUBSCRIBE, clock?.getSnapshot ?? NO_SNAPSHOT, clock?.getSnapshot ?? NO_SNAPSHOT);
  const playing = coarse?.playing ?? false;

  const cuts = view?.cuts ?? [];
  const now = () => {
    if (!clock) return 0;
    if (video && !Number.isNaN(video.currentTime)) return video.currentTime;
    const fine = clock.fine();
    return fine.frame / fine.fps;
  };

  /* Sound follows the clock: start where it is, stop when it stops, restart on a seek. */
  const startSound = async (from: number, mode: FilmListen) => {
    const engine = engineRef.current;
    if (!engine || !view) return;
    try {
      if (mode === "song") {
        if (!view.song) { setAudioNote("This project has no song to play."); return; }
        if (!engine.songReady()) setAudioNote("Decoding your song…");
        await engine.loadSong();
        setAudioNote(null);
      } else {
        const measurable = cuts.filter((cut) => cut.measurement.state !== "measured" || cut.measurement.track.state !== "no generated track");
        await engine.loadTracks(measurable.map((cut) => cut.shotId), (done, total) => setAudioNote(done < total ? `Decoding each shot's own track: ${done} of ${total}…` : null));
        const missing = cuts.filter((cut) => engine.trackState(cut.shotId) !== "ready").length;
        setAudioNote(missing ? `${missing} shot${missing === 1 ? " has" : "s have"} no generated track to play; silence there is the absence of a track, not a quiet one.` : null);
      }
      await engine.start(from, mode, cuts.map((cut) => ({ shotId: cut.shotId, start: cut.start, end: cut.end })));
    } catch (cause) {
      setAudioNote(`Sound could not start: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };
  const playingRef = useRef(false);
  useEffect(() => {
    if (playing && !playingRef.current) void startSound(now(), listen);
    if (!playing && playingRef.current) engineRef.current?.stop();
    playingRef.current = playing;
  }, [playing]);
  useEffect(() => {
    if (playingRef.current) void startSound(now(), listen);
  }, [listen]);

  /* The picture follows the sound: nudge the video back onto the audio clock when they part. */
  useEffect(() => {
    if (!playing || !video) return;
    const timer = setInterval(() => {
      const position = engineRef.current?.position();
      if (position === null || position === undefined) return;
      if (Math.abs(video.currentTime - position) > 0.15) video.currentTime = position;
    }, 500);
    return () => clearInterval(timer);
  }, [playing, video]);

  const seek = (seconds: number) => {
    if (!clock) return;
    clock.seekPlay(Math.round(seconds * fps));
    if (playingRef.current) void startSound(seconds, listen);
  };
  const jumpCut = (direction: 1 | -1) => {
    const at = now();
    const index = cutAt(cuts, at);
    const target = direction > 0
      ? cuts.find((cut) => cut.start > at + 1e-3)
      : [...cuts].reverse().find((cut) => cut.start < (index >= 0 ? cuts[index].start - 1e-3 : at - 1e-3));
    if (target) { seek(target.start); setSelected(target.shotId); }
  };
  const playShot = (cut: FilmCutView) => {
    seek(cut.start);
    setSelected(cut.shotId);
    if (!playingRef.current) clock?.play();
  };

  /* Follow the shot under the frame on screen back by hash (T, or the button). */
  const pullThread = () => {
    const at = now();
    const index = cutAt(cuts, at);
    if (index < 0) { setAudioNote("Between cuts: there is no shot here to follow."); return; }
    setThread({ shotId: cuts[index].shotId, t: at });
  };

  /* Open everything the Director wrote and did not make, on the shot under the frame on screen (U, or the button). */
  const openUnmade = () => {
    const index = cutAt(cuts, now());
    setUnmade({ shotId: index >= 0 ? cuts[index].shotId : null });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const key = { key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: keyTarget(event.target) };
    if (isFilmThreadKey(key)) {
      event.preventDefault();
      pullThread();
      return;
    }
    if (isFilmUnmadeKey(key)) {
      event.preventDefault();
      openUnmade();
      return;
    }
    const action = vizKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: keyTarget(event.target) });
    if (!action || !clock) return;
    if (action.kind === "toggle") clock.toggle();
    else if (action.kind === "step" && action.big) jumpCut(action.direction);
    else if (action.kind === "step") seek(Math.max(0, now() + action.direction / fps));
    else if (action.kind === "replay") seek(0);
    else return;
    event.preventDefault();
  };

  /* The player's readout follows the clock frame by frame, without a render: a cut is a frame, not a second. */
  useEffect(() => {
    if (!clock) return;
    const place = () => {
      const fine = clock.fine();
      const at = fine.frame / fine.fps;
      const index = cutAt(cuts, at);
      if (shotLabelRef.current) shotLabelRef.current.textContent = index >= 0 ? `${index + 1} · ${cuts[index].label}` : "between cuts";
      if (clockLabelRef.current) clockLabelRef.current.textContent = `${filmClockText(at)} / ${filmClockText(duration)}`;
    };
    place();
    return clock.onFrame(place);
  }, [clock, cuts, duration]);
  const selectedCut = cuts.find((cut) => cut.shotId === selected) ?? null;
  const second = coarse?.second ?? 0;
  const measuredClips = cuts.filter((cut) => cut.measurement.state === "measured").length;

  if (!projectId) return <FilmChooser onChoose={onProjectChange} />;
  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">{error}</p>;
  if (!view || !clock) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Reading the film…</p>;

  const runner = view.runner.projectId === view.projectId ? view.runner : null;
  return (
    <div
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label="Film mode. Keys: Space play or pause, arrows a frame, Shift and an arrow the next or previous cut, R back to the start, T pull the thread, U the unmade."
      className="grid min-w-0 gap-3 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-accent/50 xl:grid-cols-[minmax(22rem,34rem)_minmax(0,1fr)]"
    >
      {/*
        THE PICTURE IS HELD, THE NOTES ARE NOT (2026-09-27). This column was STICKY_MEDIA's recipe (sticky, a max
        height, overflow-y auto) round the picture, the transport, the verdict and the measurements: taller than the
        window leaves, it scrolled itself, and a wheel over the film scrolled the column and not the page (live,
        1366x768: 720 px of content in 605, the column 0 -> 115, the page still; 1520x860, 23 px). Now only the
        picture, its transport and its keys are held, from stage-fit up (xl and 43rem tall, app/globals.css), under
        the header on an opaque ground; the verdict and the measurements are in the page's flow under them and pass
        beneath as the page scrolls. Nothing here scrolls itself: the held box is at most 34rem of 16:9 picture and
        three short rows, well inside the smallest stage-fit window. tests/lab-visualize-stage-fit.test.mjs.
      */}
      <div data-film-column className="min-w-0 space-y-2">
        <div data-film-held className="space-y-2 bg-bg stage-fit:sticky stage-fit:top-(--sticky-top) stage-fit:z-10 stage-fit:pb-2">
          <div className="relative overflow-hidden rounded-lg border border-line bg-black">
            {view.picture ? (
              <video ref={setVideo} src={view.picture.url} muted playsInline preload="metadata" aria-label={`The exported film of ${view.name}, muted`} className="block aspect-video w-full bg-black object-contain" />
            ) : (
              <div className="flex aspect-video items-center justify-center px-4 text-center text-meta text-muted">This film has no export yet, so there is no picture to play; the Score plays on its own clock.</div>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-2xs text-white/90">
              {/* Written by the clock, frame by frame (the effect above); React leaves these two alone, or a whole-second render would write the previous shot back over a cut. */}
              <span ref={shotLabelRef} aria-live="off" className="truncate" />
              <span ref={clockLabelRef} className="font-mono" />
            </div>
          </div>
          <div role="group" aria-label="Transport" className="flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => clock.toggle()} aria-pressed={playing} className="focusable rounded-md border border-line px-2.5 py-1 text-meta font-semibold text-fg hover:border-line-strong">{playing ? "Pause" : "Play"}</button>
            <button
              type="button"
              onClick={() => setListen((current) => (current === "ltx" ? "song" : "ltx"))}
              aria-pressed={listen === "ltx"}
              title="Mutes your song and plays every shot's own generated track on its cut, at the track's own speed: the sound LTX made with each picture, which the export threw away"
              className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", listen === "ltx" ? "border-brand-magenta/70 bg-brand-magenta/15 text-fg" : "border-brand-violet/50 bg-brand-violet/10 text-fg hover:bg-brand-violet/20")}
            >
              {listen === "ltx" ? "Hearing LTX's soundtrack · back to the song" : "Hear LTX's soundtrack"}
            </button>
            <button type="button" onClick={() => jumpCut(-1)} className="focusable rounded-md border border-line px-2 py-1 text-meta text-muted hover:text-fg">Previous cut</button>
            <button type="button" onClick={() => jumpCut(1)} className="focusable rounded-md border border-line px-2 py-1 text-meta text-muted hover:text-fg">Next cut</button>
            <button
              type="button"
              onClick={pullThread}
              title="Follows the shot on screen backwards by hash: its clip, the still it consumed, the drawing, the words each was bound with, its plan and the words it first came from (T)"
              className="focusable rounded-md border border-accent/50 bg-accent/10 px-2 py-1 text-meta font-semibold text-fg hover:bg-accent/20"
            >
              Pull the thread · T
            </button>
            <button
              type="button"
              onClick={openUnmade}
              title="Opens everything the Director wrote for this film and did not make (pitches not chosen, answers refused, calls cut off, versions replaced), on the shot on screen and its unmade siblings (U)"
              className="focusable rounded-md border border-brand-violet/50 bg-brand-violet/10 px-2 py-1 text-meta font-semibold text-fg hover:bg-brand-violet/20"
            >
              The unmade · U
            </button>
          </div>
          <p className="text-2xs text-muted">
            {listen === "ltx" ? "You hear each shot's own track, song muted. " : "You hear your song. "}
            The picture is the exported film, muted{view.picture ? ` (exported ${view.picture.createdAt.slice(0, 16).replace("T", " ")}, ${view.picture.clipCount} clips)` : ""}. Keys: Space · ← → a frame · Shift ← → a cut · R the start · T the thread · U the unmade.
          </p>
          {audioNote && <p role="status" className="text-2xs text-warm">{audioNote}</p>}
        </div>
        <section aria-label="Verdict" className="space-y-1 rounded-lg border border-line bg-panel/60 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">What the data says</h3>
            <ProvenanceTag kind="project" detail="the cut list and the beats it follows" />
            <ProvenanceTag kind="measurement" detail="lib/qa/av_sync.py: motion against onsets within two frames, each needle a percentile that must clear two nulls" />
          </div>
          {view.verdict.map((line) => <p key={line} className={cn("text-meta", line.startsWith("The control lands") ? "text-danger" : "text-fg/90")}>{line}</p>)}
          <p className="text-2xs text-muted">
            One film and one song: every number here is scoped to this film. &quot;Beyond chance&quot; means the needle clears the 95th percentile of both its nulls (other sounds, and its own sound moved a quarter to three quarters of a second); it says two things co-occur, never why. Onsets were validated on click tracks, not on ambience: listen before reading a needle.
          </p>
          {view.sync.state === "measured" && controlTooOften(view.sync.counts) && <p className="text-2xs text-danger">Read no needle on this film.</p>}
        </section>
        <section aria-label="Measurement" className="space-y-1 rounded-lg border border-line bg-panel/60 p-3 text-2xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Measured</h3>
            <ProvenanceTag kind="receipt" detail="each clip's measurements:soundtrack:v1, bound to its Run's output sha" />
          </div>
          <p className="text-fg/85">{measuredClips} of {cuts.length} clips measured · needles {view.sync.state}{view.sync.state !== "measured" ? `: ${view.sync.reason}` : ""}</p>
          {runner && <p className={runner.state === "failed" ? "text-danger" : "text-muted"}>Soundtrack pass: {runner.state} ({runner.done} of {runner.total}) · {runner.detail}</p>}
          {measuredClips < cuts.length && <p className="text-muted">The soundtrack pass is asked for on its own route (POST /api/projects/{view.projectId}/film/soundtrack, described in the API reference under Tools › API); it measures only while the queue has no GPU work, and it measures the bridges' arrival maps too.</p>}
          <p className="text-muted">What LTX made is heard as it is: the AAC in each clip, stream-copied, never re-encoded. Its spectrogram is absolute (dBFS), so a quiet track looks quiet; the ceiling near 16-17 kHz is the encoder&apos;s, not the model&apos;s.</p>
        </section>
      </div>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/projects/${view.projectId}`} className="focusable truncate text-[12px] font-semibold text-fg hover:text-accent">{view.name}</Link>
          <span className="font-mono text-2xs text-muted">{filmClockText(duration)} · {cuts.length} shots · {view.fps} fps</span>
          <div
            role="radiogroup"
            aria-label="Score zoom"
            onKeyDown={(event) => {
              /* The ARIA radio pattern: one tab stop, the arrows move the choice (the film's own keys stay out of it). */
              const index = FILM_SCORE_ZOOMS.indexOf(zoom);
              const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? Math.min(FILM_SCORE_ZOOMS.length - 1, index + 1)
                : event.key === "ArrowLeft" || event.key === "ArrowUp" ? Math.max(0, index - 1) : -1;
              if (next < 0) return;
              event.preventDefault();
              setZoom(FILM_SCORE_ZOOMS[next]);
            }}
            className="ml-auto flex gap-0.5 rounded-md border border-line bg-panel/60 p-0.5"
          >
            {FILM_SCORE_ZOOMS.map((step) => (
              <button key={step} type="button" role="radio" aria-checked={zoom === step} tabIndex={zoom === step ? 0 : -1} onClick={() => setZoom(step)} className={cn("focusable rounded px-2 py-0.5 text-meta font-semibold", optionTone(zoom === step))}>
                {step === 1 ? "Fit" : `${step}×`}
              </button>
            ))}
          </div>
        </div>
        <ScoreBox view={view} duration={duration} zoom={zoom} clock={clock} selected={selected} onSeek={seek} onSelect={setSelected} arrival={arrival} openPiece={openPiece} onOpenPiece={setOpenPiece} />
        <p className="text-2xs text-muted">Click the Score to go there; click a shot to open it, a set piece to open its arrival map; T follows the shot on screen back by hash; U opens what was written and not made. Lanes: cyan two-stage, magenta bridge, green speed, amber a2v.</p>
        {thread && (
          <FilmThreadPanel
            key={`${thread.shotId}@${thread.t}`}
            projectId={view.projectId}
            shotId={thread.shotId}
            t={thread.t}
            ratio={(() => {
              const cut = cuts.find((entry) => entry.shotId === thread.shotId);
              return cut?.measurement.state === "measured" ? cut.measurement.placement.ratio : 1;
            })()}
            onClose={() => setThread(null)}
            onUnmade={() => setUnmade({ shotId: thread.shotId })}
          />
        )}
        {unmade && <FilmUnmadePanel projectId={view.projectId} focusShotId={unmade.shotId} onClose={() => setUnmade(null)} />}
        <FilmSetPieces projectId={view.projectId} view={arrival} error={arrivalError} selected={openPiece} onOpen={setOpenPiece} />
        {openPiece && <FilmArrivalPanel key={openPiece} projectId={view.projectId} shotId={openPiece} onClose={() => setOpenPiece(null)} />}
        {selectedCut ? (
          <FilmShotDetail projectId={view.projectId} cut={selectedCut} position={second} onPlayShot={playShot} />
        ) : (
          <p className="rounded-lg border border-line bg-panel/40 px-3 py-4 text-meta text-muted">Open a shot from the cuts row to see both onset rasters above its motion, its own frames at every shared peak, and its needles with every number behind them.</p>
        )}
      </div>
    </div>
  );
}
