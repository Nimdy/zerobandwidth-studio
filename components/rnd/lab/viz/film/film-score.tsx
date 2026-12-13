"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { BenchClock } from "@/lib/lab/viz/bench-clock";
import type { FilmCutView, FilmSoundtrackView } from "@/lib/film/soundtrack-model";
import type { FilmSetPieceView } from "@/lib/film/arrival-model";
import { filmClipSpectrogramUrl, filmSongSpectrogramUrl } from "@/lib/lab/viz/film-client";
import { filmNeedleGlyph, filmSpectrogramRamp, type FilmScoreGeometry } from "@/lib/lab/viz/film-score";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE SCORE: the film on song time, one system per row, one x for all.
 *
 *   sections   the song's sections as the Song Reader measured them (and any
 *              edge the artist moved), coloured by their measured energy
 *   the song   its spectrogram (absolute dBFS, log frequency) with every beat
 *              the cut follows as a tick
 *   cuts       every shot on its place in the song, by lane
 *   LTX made   each clip's own generated track as a spectrogram, laid on its
 *              cut at the track's own speed (a retimed clip's sound ends
 *              before its cut; that gap is real)
 *   needles    (a) the picture's motion against the song's onsets, (b) against
 *              its own track's, (c) the control: against another shot's
 *              track. Each a needle on a fixed [-0.4, 1] ruler inside its
 *              grey null band (p5 to p95 of the binding null); a needle beyond
 *              chance is drawn in the accent.
 *   set pieces every bridge on its cut, its glyph the mix of its two ends
 *              frame by frame (the Arrival Map's trail): a cut is a step, a
 *              dissolve or a transformation a ramp; a click opens it.
 *
 * The rows draw once per data, width, zoom or theme change; the playhead is
 * one element moved by the clock without a React render.
 */

const ROW = { sections: 20, song: 72, beats: 10, cuts: 26, made: 64, needles: 42, pieces: 30 } as const;

function token(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
}

/** Grey spectrogram PNG -> the theme's ramp, once per image and theme. */
function colourise(image: HTMLImageElement, ramp: Uint8ClampedArray): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) return null;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let index = 0; index < data.length; index += 4) {
    const grey = data[index];
    data[index] = ramp[grey * 4];
    data[index + 1] = ramp[grey * 4 + 1];
    data[index + 2] = ramp[grey * 4 + 2];
    data[index + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

function useThemeStamp(): number {
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver !== "function") return;
    const watch = new MutationObserver(() => setStamp((value) => value + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    return () => watch.disconnect();
  }, []);
  return stamp;
}

/** Spectrogram images by URL, loaded with GET (an <img>), kept for the page's life. */
function useImages(urls: readonly string[]): ReadonlyMap<string, HTMLImageElement> {
  const [images, setImages] = useState<ReadonlyMap<string, HTMLImageElement>>(new Map());
  const key = urls.join("|");
  useEffect(() => {
    if (typeof Image === "undefined") return;
    let alive = true;
    for (const url of urls) {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => { if (alive) setImages((current) => new Map(current).set(url, image)); };
      image.src = url;
    }
    return () => { alive = false; };
  }, [key]);
  return images;
}

function sizeCanvas(canvas: HTMLCanvasElement | null, width: number, height: number): CanvasRenderingContext2D | null {
  if (!canvas) return null;
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

function RowLabel({ children, kind, detail }: { children: React.ReactNode; kind: Parameters<typeof ProvenanceTag>[0]["kind"]; detail: string }) {
  return (
    <div className="sticky left-0 flex w-max max-w-[calc(100vw-3rem)] items-center gap-1.5 py-0.5 text-2xs text-muted">
      <span className="font-semibold uppercase tracking-[0.12em]">{children}</span>
      <ProvenanceTag kind={kind} detail={detail} />
    </div>
  );
}

export interface FilmScoreProps {
  readonly view: FilmSoundtrackView;
  readonly geometry: FilmScoreGeometry;
  readonly clock: BenchClock | null;
  readonly selected: string | null;
  readonly onSeek: (seconds: number) => void;
  readonly onSelect: (shotId: string) => void;
  /** The film's bridges (the Arrival Map), drawn as glyphs on their cuts; absent until read. */
  readonly setPieces?: readonly FilmSetPieceView[] | null;
  readonly openPiece?: string | null;
  readonly onOpenPiece?: (shotId: string) => void;
}

/** A set piece's glyph: the mix of its two ends over the take, as a line across its cut (a cut is a step). */
function PieceGlyph({ piece, width }: { piece: FilmSetPieceView; width: number }) {
  const alpha = piece.trail?.alpha ?? [];
  const h = ROW.pieces - 8;
  if (alpha.length < 2 || width < 6) return null;
  const points = alpha.map((value, index) => `${((index / (alpha.length - 1)) * (width - 4) + 2).toFixed(1)},${(h - Math.max(0, Math.min(1, value)) * (h - 2) + 1).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={h} aria-hidden="true" className="pointer-events-none block">
      <polyline points={points} fill="none" stroke={piece.summary?.cut ? "var(--color-muted)" : "var(--color-brand-magenta)"} strokeWidth={1.5} />
    </svg>
  );
}

export function FilmScore({ view, geometry, clock, selected, onSeek, onSelect, setPieces = null, openPiece = null, onOpenPiece }: FilmScoreProps) {
  const theme = useThemeStamp();
  const songRef = useRef<HTMLCanvasElement | null>(null);
  const madeRef = useRef<HTMLCanvasElement | null>(null);
  const needlesRef = useRef<HTMLCanvasElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const measured = view.cuts.filter((cut) => cut.measurement.state === "measured" && cut.measurement.spectrogram);
  const urls = useMemo(
    () => [...(view.song?.spectrogram ? [filmSongSpectrogramUrl(view.projectId)] : []), ...measured.map((cut) => filmClipSpectrogramUrl(view.projectId, cut.shotId))],
    [view],
  );
  const images = useImages(urls);
  const width = geometry.width;

  /* The song: its spectrogram, and every beat the cut follows. */
  useEffect(() => {
    const ctx = sizeCanvas(songRef.current, width, ROW.song + ROW.beats);
    if (!ctx) return;
    const ramp = filmSpectrogramRamp([token("--color-bg", "#050821"), token("--color-brand-violet", "#8b5cf6"), token("--color-brand-magenta", "#c05cff"), token("--color-warm", "#e8c47f"), token("--color-fg", "#f5f7ff")]);
    ctx.fillStyle = token("--color-panel", "#0a1030");
    ctx.fillRect(0, 0, width, ROW.song);
    const image = view.song?.spectrogram ? images.get(filmSongSpectrogramUrl(view.projectId)) : undefined;
    if (image && view.song?.spectrogram) {
      const coloured = colourise(image, ramp);
      const seconds = image.naturalWidth / view.song.spectrogram.pxPerSecond;
      if (coloured) ctx.drawImage(coloured, 0, 0, geometry.x(seconds), ROW.song);
    } else {
      ctx.fillStyle = token("--color-muted", "#9aa6d8");
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillText(view.song ? "the song's spectrogram has not been made (the soundtrack pass makes it)" : "this project has no song", 6, ROW.song / 2 + 3);
    }
    ctx.fillStyle = token("--color-bg", "#050821");
    ctx.fillRect(0, ROW.song, width, ROW.beats);
    ctx.fillStyle = token("--color-muted", "#9aa6d8");
    for (const beat of view.song?.beats ?? []) ctx.fillRect(Math.round(geometry.x(beat)), ROW.song + 2, 1, ROW.beats - 3);
  }, [view, images, width, theme, geometry]);

  /* What LTX made: each clip's own track on its cut, at the track's own speed. */
  useEffect(() => {
    const ctx = sizeCanvas(madeRef.current, width, ROW.made);
    if (!ctx) return;
    const ramp = filmSpectrogramRamp([token("--color-bg", "#050821"), token("--color-brand-violet", "#8b5cf6"), token("--color-brand-magenta", "#c05cff"), token("--color-warm", "#e8c47f"), token("--color-fg", "#f5f7ff")]);
    ctx.fillStyle = token("--color-bg", "#050821");
    ctx.fillRect(0, 0, width, ROW.made);
    ctx.font = "9px ui-monospace, monospace";
    for (const cut of view.cuts) {
      const x0 = geometry.x(cut.start);
      const x1 = geometry.x(cut.end);
      const m = cut.measurement;
      if (m.state !== "measured") {
        ctx.fillStyle = token("--color-panel-2", "#121a44");
        ctx.fillRect(x0, 0, x1 - x0, ROW.made);
        continue;
      }
      if (m.track.state === "no generated track") {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, 0, x1 - x0, ROW.made);
        ctx.clip();
        ctx.strokeStyle = token("--color-line-strong", "#4a55b4");
        for (let x = x0 - ROW.made; x < x1; x += 6) {
          ctx.beginPath();
          ctx.moveTo(x, ROW.made);
          ctx.lineTo(x + ROW.made, 0);
          ctx.stroke();
        }
        ctx.restore();
        continue;
      }
      const image = images.get(filmClipSpectrogramUrl(view.projectId, cut.shotId));
      if (image && m.spectrogram) {
        const coloured = colourise(image, ramp);
        const seconds = Math.min(image.naturalWidth / m.spectrogram.pxPerSecond, cut.end - cut.start);
        const sourceWidth = Math.round(seconds * m.spectrogram.pxPerSecond);
        if (coloured && sourceWidth > 0) ctx.drawImage(coloured, 0, 0, sourceWidth, coloured.height, x0, 0, geometry.x(cut.start + seconds) - x0, ROW.made);
      }
    }
    ctx.fillStyle = token("--color-line", "#272e63");
    for (const cut of view.cuts) ctx.fillRect(Math.round(geometry.x(cut.start)), 0, 1, ROW.made);
  }, [view, images, width, theme, geometry]);

  /* The needles: (a) the song, (b) its own sound, (c) the control. */
  useEffect(() => {
    const ctx = sizeCanvas(needlesRef.current, width, ROW.needles);
    if (!ctx) return;
    const rowHeight = ROW.needles / 3;
    ctx.fillStyle = token("--color-bg", "#050821");
    ctx.fillRect(0, 0, width, ROW.needles);
    const accent = token("--color-accent", "#22ccff");
    const fg = token("--color-fg", "#f5f7ff");
    const muted = token("--color-muted", "#9aa6d8");
    const band = token("--color-line", "#272e63");
    view.cuts.forEach((cut) => {
      const x0 = geometry.x(cut.start) + 1;
      const w = Math.max(2, geometry.x(cut.end) - geometry.x(cut.start) - 2);
      (["song", "track", "control"] as const).forEach((row, index) => {
        const glyph = filmNeedleGlyph(cut.needles?.[row]);
        const y = index * rowHeight + 1;
        const h = rowHeight - 2;
        if (glyph.state === "none") {
          ctx.fillStyle = band;
          ctx.fillRect(x0, y + h / 2, w, 1);
          return;
        }
        if (glyph.band) {
          ctx.fillStyle = band;
          ctx.fillRect(x0 + glyph.band[0] * w, y, Math.max(1, (glyph.band[1] - glyph.band[0]) * w), h);
        }
        if (glyph.needle !== null) {
          ctx.fillStyle = glyph.beyond ? accent : row === "control" ? muted : fg;
          ctx.fillRect(Math.round(x0 + glyph.needle * w) - 1, y - 1, 2, h + 2);
        }
      });
    });
  }, [view, width, theme, geometry]);

  /* The playhead: moved by the clock, never by a render. */
  useEffect(() => {
    if (!clock) return;
    const place = () => {
      const head = headRef.current;
      if (!head) return;
      const fine = clock.fine();
      head.style.transform = `translateX(${geometry.x(fine.frame / fine.fps)}px)`;
    };
    place();
    return clock.onFrame(place);
  }, [clock, geometry]);

  const seekAt = (event: React.MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(geometry.seconds(event.clientX - box.left));
  };

  const sectionColour = (level: string) => (level === "peak" ? "bg-brand-magenta/35" : level === "high" ? "bg-brand-violet/30" : level === "medium" ? "bg-accent-soft/20" : "bg-panel-2/70");
  const laneColour = (cut: FilmCutView) => (cut.lane === "a2v" ? "border-warm/70 bg-warm/15" : cut.packageId === "ltx25-i2v-bridge" ? "border-brand-magenta/70 bg-brand-magenta/20" : cut.packageId === "ltx25-i2v-speed" ? "border-good/70 bg-good/15" : "border-accent/50 bg-accent/10");

  return (
    <div className="relative" style={{ width }}>
      <RowLabel kind="measurement" detail="lib/qa/song_reader.py's sections, with any edge the artist moved marked; coloured by measured energy">Sections</RowLabel>
      <div className="relative" style={{ height: ROW.sections }} onClick={seekAt}>
        {(view.song?.sections ?? []).map((section, index) => (
          <div
            key={`${section.start}-${index}`}
            title={`${section.label} · ${section.start.toFixed(1)}-${section.end.toFixed(1)} s · energy ${section.energyLevel}${section.origin === "artist" ? " · an edge the artist moved" : ""}`}
            className={cn("absolute top-0 h-full overflow-hidden border-l border-line px-1 text-3xs leading-5 text-fg/80", sectionColour(section.energyLevel))}
            style={{ left: geometry.x(section.start), width: Math.max(1, geometry.x(section.end) - geometry.x(section.start)) }}
          >
            {section.label}
          </div>
        ))}
      </div>
      <RowLabel kind="measurement" detail={`the song's own file: spectrogram in absolute dBFS, log frequency 30 Hz-20 kHz; ticks are the ${view.song?.beats.length ?? 0} ${view.song?.beatSource ?? ""} beats the cut follows`}>Your song · {view.song?.beats.length ?? 0} beats</RowLabel>
      <canvas ref={songRef} onClick={seekAt} className="block cursor-pointer" aria-label="The song's spectrogram and its beats" />
      <RowLabel kind="project" detail="each shot where the project places it on the song (its stored song position), coloured by lane">Cuts · {view.cuts.length} shots</RowLabel>
      <div className="relative" style={{ height: ROW.cuts }}>
        {view.cuts.map((cut, index) => {
          const left = geometry.x(cut.start);
          const span = Math.max(2, geometry.x(cut.end) - left);
          return (
            <button
              key={cut.shotId}
              type="button"
              onClick={() => { onSelect(cut.shotId); onSeek(cut.start); }}
              aria-pressed={selected === cut.shotId}
              aria-label={`Shot ${index + 1}: ${cut.label}, ${cut.start.toFixed(2)} to ${cut.end.toFixed(2)} s`}
              title={`${index + 1} · ${cut.label} · ${cut.start.toFixed(2)}-${cut.end.toFixed(2)} s · ${cut.packageId ?? "default lane"}`}
              className={cn(
                "focusable absolute top-0 h-full overflow-hidden rounded-sm border text-3xs font-semibold leading-6 text-fg/90",
                laneColour(cut),
                selected === cut.shotId && "ring-2 ring-accent",
              )}
              style={{ left, width: span }}
            >
              {span > 14 ? index + 1 : ""}
            </button>
          );
        })}
      </div>
      <RowLabel kind="measurement" detail="each clip's own generated track (lib/qa/av_sync.py, bound to the Run's output sha in its receipt), at the track's own speed; hatched: no generated track; plain: not measured">What LTX made</RowLabel>
      <canvas ref={madeRef} onClick={seekAt} className="block cursor-pointer" aria-label="Each clip's own generated track on its cut" />
      <RowLabel kind="measurement" detail="per shot, top to bottom: (a) motion against the song's onsets, (b) against its own track's, (c) the control, against another shot's track; each a needle inside its grey null band (p5-p95); accent = beyond chance">Needles · a song · b own sound · c control</RowLabel>
      <canvas ref={needlesRef} onClick={seekAt} className="block cursor-pointer" aria-label="Needles: motion against the song, against its own sound, and the control" />
      {setPieces && setPieces.length > 0 && (
        <>
          <RowLabel kind="measurement" detail="each bridge (a clip whose Run's receipt names a bridge package) on its cut; the glyph is lib/qa/arrival_map.py's mix of its two ends, frame by frame, read against its own first and last frames">Set pieces · {setPieces.length} bridges · when each pixel arrived</RowLabel>
          <div className="relative" style={{ height: ROW.pieces }}>
            {setPieces.map((piece) => {
              const left = geometry.x(piece.start);
              const span = Math.max(4, geometry.x(piece.end) - left);
              return (
                <button
                  key={piece.shotId}
                  type="button"
                  onClick={() => onOpenPiece?.(piece.shotId)}
                  aria-pressed={openPiece === piece.shotId}
                  aria-label={`Open set piece ${piece.index + 1}: ${piece.label} (${piece.state})`}
                  title={`${piece.index + 1} · ${piece.label} · ${piece.state}${piece.summary?.cut ? ` · a cut at frame ${piece.summary.cut.frame}` : piece.summary?.arc !== null && piece.summary?.arc !== undefined ? ` · arc ${piece.summary.arc.toFixed(2)}` : ""}`}
                  className={cn("focusable absolute top-0 flex h-full items-center overflow-hidden rounded-sm border bg-brand-magenta/10", piece.state === "measured" ? "border-brand-magenta/60" : "border-dashed border-line-strong", openPiece === piece.shotId && "ring-2 ring-accent")}
                  style={{ left, width: span }}
                >
                  <PieceGlyph piece={piece} width={span} />
                </button>
              );
            })}
          </div>
        </>
      )}
      <div ref={headRef} aria-hidden="true" className="pointer-events-none absolute bottom-0 left-0 top-0 w-px bg-accent shadow-[0_0_6px_var(--color-accent)]" />
    </div>
  );
}
