"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { fetchFilmShotOnsets } from "@/lib/lab/viz/film-client";
import { isFilmNeedle, type FilmCutView, type FilmNeedleSlot, type FilmShotOnsets } from "@/lib/film/soundtrack-model";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * ONE SHOT, OPENED: both onset rasters above its motion curve, the clip's own
 * frames at every peak the picture and a sound share, and the needles with
 * every number behind them. The frames are the clip's own, read by the
 * browser from its media route; nothing here is drawn from a guess.
 */

const HEIGHT = 150;
const THUMBS = 6;

function token(name: string, fallback: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch {
    return fallback;
  }
}

function pct(value: number | null | undefined): string {
  return value === null || value === undefined ? "n/a" : `${Math.round(value)}th`;
}

function NeedleFacts({ name, slot, note }: { name: string; slot: FilmNeedleSlot | undefined; note: string }) {
  if (!isFilmNeedle(slot)) {
    return (
      <div className="rounded-md border border-line bg-bg/40 p-2 text-2xs">
        <p className="font-semibold text-fg/90">{name}</p>
        <p className="text-muted">{slot && "state" in slot ? slot.state : "not measured"}</p>
      </div>
    );
  }
  return (
    <div className={cn("rounded-md border p-2 text-2xs", slot.beyond ? "border-accent/60 bg-accent/5" : "border-line bg-bg/40")}>
      <p className="font-semibold text-fg/90">{name}</p>
      <p className={slot.beyond ? "text-accent" : "text-fg/85"}>
        r {slot.r === null ? "n/a" : slot.r.toFixed(3)}{slot.lag !== null ? ` at ${slot.lag > 0 ? "+" : ""}${slot.lag} frame${Math.abs(slot.lag) === 1 ? "" : "s"}` : ""} · {pct(slot.percentile)} percentile · {slot.beyond ? "co-occurs beyond chance" : slot.enoughDraws ? "inside chance" : "too few draws to say"}
      </p>
      <p className="text-muted">
        other sounds: {pct(slot.other.percentile)} of {slot.other.n} (band {slot.other.p5?.toFixed(2)} to {slot.other.p95?.toFixed(2)}) · moved 0.25-0.75 s: {pct(slot.near.percentile)} of {slot.near.n} (band {slot.near.p5?.toFixed(2)} to {slot.near.p95?.toFixed(2)})
      </p>
      {slot.overlap && <p className="text-muted">{slot.overlap.shared} of {slot.overlap.onsets} onsets have a motion peak within two frames ({slot.overlap.motionPeaks} motion peaks)</p>}
      <p className="text-muted">{note}</p>
    </div>
  );
}

export function FilmShotDetail({ projectId, cut, position, onPlayShot }: { projectId: string; cut: FilmCutView; position: number; onPlayShot: (cut: FilmCutView) => void }) {
  const [onsets, setOnsets] = useState<FilmShotOnsets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<{ frame: number; url: string }[]>([]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const width = useChartWidth(boxRef, 640, 280, 1400);
  const measured = cut.measurement.state === "measured" ? cut.measurement : null;

  useEffect(() => {
    setOnsets(null);
    setError(null);
    setThumbs([]);
    if (!measured) return;
    const controller = new AbortController();
    fetchFilmShotOnsets(projectId, cut.shotId, controller.signal)
      .then(setOnsets)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, [projectId, cut.shotId, measured?.recordedAt]);

  /* The rasters and the motion curve, in the clip's own frames. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !onsets) return;
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(HEIGHT * ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${HEIGHT}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const bg = token("--color-bg", "#050821");
    const line = token("--color-line", "#272e63");
    const muted = token("--color-muted", "#9aa6d8");
    const fg = token("--color-fg", "#f5f7ff");
    const accent = token("--color-accent", "#22ccff");
    const warm = token("--color-warm", "#e8c47f");
    const violet = token("--color-brand-violet", "#8b5cf6");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, HEIGHT);
    const frames = Math.max(1, onsets.frames);
    const x = (frame: number) => ((frame + 0.5) / frames) * width;
    const lanes = [
      { name: "song onsets", top: 4, height: 30, envelope: onsets.song?.envelope ?? [], ticks: onsets.song?.onsetFrames ?? [], colour: warm },
      { name: "its own track's onsets", top: 38, height: 30, envelope: onsets.track?.envelope ?? [], ticks: onsets.track?.onsetFrames ?? [], colour: violet },
    ];
    ctx.font = "9px ui-monospace, monospace";
    for (const lane of lanes) {
      const peak = Math.max(1e-9, ...lane.envelope);
      ctx.fillStyle = line;
      lane.envelope.forEach((value, frame) => {
        const h = (value / peak) * (lane.height - 6);
        ctx.fillRect(x(frame) - 0.5, lane.top + lane.height - h, Math.max(1, width / frames - 1), h);
      });
      ctx.fillStyle = lane.colour;
      for (const frame of lane.ticks) ctx.fillRect(Math.round(x(frame)) - 1, lane.top, 2, lane.height);
      ctx.fillStyle = muted;
      ctx.fillText(lane.name, 4, lane.top + 9);
    }
    const motion = onsets.motion.map((value) => (typeof value === "number" ? value : null));
    const top = 74;
    const height = HEIGHT - top - 4;
    const peak = Math.max(1e-9, ...motion.filter((value): value is number => value !== null));
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    let started = false;
    motion.forEach((value, frame) => {
      if (value === null) return;
      const y = top + height - (value / peak) * height;
      if (!started) { ctx.moveTo(x(frame), y); started = true; } else ctx.lineTo(x(frame), y);
    });
    ctx.stroke();
    ctx.fillStyle = muted;
    ctx.fillText(`motion (px/frame, peak ${peak.toFixed(2)})`, 4, top + 9);
    ctx.fillStyle = accent;
    for (const frame of new Set([...onsets.sharedPeaks.song, ...onsets.sharedPeaks.track])) {
      ctx.fillRect(Math.round(x(frame)), 0, 1, HEIGHT);
    }
  }, [onsets, width]);

  /* The clip's own frames at the shared peaks, read from its media route by the browser. */
  useEffect(() => {
    if (!onsets || !cut.clip || typeof document === "undefined") return;
    const frames = [...new Set([...onsets.sharedPeaks.track, ...onsets.sharedPeaks.song])].sort((left, right) => left - right).slice(0, THUMBS);
    if (frames.length === 0) return;
    let cancelled = false;
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    video.src = cut.clip.url;
    const grab = async () => {
      const shots: { frame: number; url: string }[] = [];
      for (const frame of frames) {
        if (cancelled) return;
        await new Promise<void>((resolve) => {
          const done = () => { video.removeEventListener("seeked", done); resolve(); };
          video.addEventListener("seeked", done);
          video.currentTime = (frame + 0.5) / onsets.fps;
          setTimeout(done, 4000);
        });
        const canvas = document.createElement("canvas");
        canvas.width = 192;
        canvas.height = 109;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          shots.push({ frame, url: canvas.toDataURL("image/jpeg", 0.8) });
        } catch {
          /* a frame the browser would not hand over */
        }
      }
      if (!cancelled) setThumbs(shots);
    };
    video.addEventListener("loadeddata", () => { void grab(); }, { once: true });
    return () => { cancelled = true; video.removeAttribute("src"); video.load(); };
  }, [onsets, cut.clip?.url]);

  const lane = cut.lane === "a2v"
    ? "An a2v take: the song was its fixed input, so its own track IS its slice of the song, and (a) and (b) should agree."
    : "An i2v take: it never heard the song. Its own track was invented from an empty audio latent, together with the picture.";
  const track = measured?.track;
  const placement = measured?.placement;

  return (
    <section aria-label="The shot, opened" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-meta font-semibold text-fg">Shot {cut.index + 1} · {cut.label}</h3>
        <span className="font-mono text-2xs text-muted">{cut.start.toFixed(2)}–{cut.end.toFixed(2)} s · {cut.packageId ?? "default lane"}</span>
        <button type="button" onClick={() => onPlayShot(cut)} className="focusable ml-auto rounded-md border border-line px-2 py-0.5 text-2xs text-fg hover:border-line-strong">Play this shot</button>
      </div>
      <p className="text-2xs text-muted">{lane}{position >= cut.start && position < cut.end ? " · playing now" : ""}</p>
      {!measured ? (
        <p className="text-meta text-warm">{cut.measurement.state}: {"reason" in cut.measurement ? cut.measurement.reason : ""}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 text-2xs">
            <ProvenanceTag kind="measurement" detail="lib/qa/av_sync.py on the clip's own bytes, recorded on its Run's receipt as measurements:soundtrack:v1" />
            <span className="text-muted">
              {track?.state === "no generated track"
                ? "no generated track"
                : `its track ${track?.rmsDbfs?.toFixed(1)} dBFS RMS, peak ${track?.peakDbfs?.toFixed(1)}${track?.silentTailSeconds ? `, silent for its last ${track.silentTailSeconds.toFixed(2)} s` : ""}${track?.spectrum ? `, centroid ${track.spectrum.centroidHz} Hz` : ""}, ${track?.onsetsPerSecond?.toFixed(1)} onsets/s`}
              {` · ${measured.frames} frames (${measured.clipSeconds.toFixed(3)} s) in a ${(cut.end - cut.start).toFixed(3)} s slot`}
              {placement?.stretched ? ` · the export retimes the picture ×${placement.ratio.toFixed(3)}; its sound plays at its own speed and ends ${((cut.end - cut.start) - measured.clipSeconds).toFixed(2)} s before the cut` : ""}
            </span>
          </div>
          <div ref={boxRef} className="min-w-0">
            {error ? <p className="text-2xs text-danger">{error}</p> : onsets ? <canvas ref={canvasRef} className="block rounded" aria-label="Onsets of the song and of its own track above the picture's motion; lines where they share a peak" /> : <p className="text-2xs text-muted">Reading the shot's envelopes…</p>}
          </div>
          {thumbs.length > 0 && (
            <div>
              <p className="mb-1 text-2xs text-muted">The clip&apos;s own frames at each peak the motion shares with a sound (within two frames):</p>
              <div className="flex flex-wrap gap-1.5">
                {thumbs.map((thumb) => (
                  <figure key={thumb.frame} className="overflow-hidden rounded border border-line">
                    <img src={thumb.url} alt={`Frame ${thumb.frame}`} width={128} height={73} className="block h-[73px] w-32 object-cover" />
                    <figcaption className="px-1 font-mono text-3xs text-muted">frame {thumb.frame} · {(thumb.frame / (onsets?.fps ?? 24)).toFixed(2)} s</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-1.5 md:grid-cols-3">
            <NeedleFacts name="(a) motion against your song" slot={cut.needles?.song} note={cut.lane === "a2v" ? "The track is the song here: (a) and (b) should agree." : "This lane never heard the song."} />
            <NeedleFacts name="(b) motion against its own sound" slot={cut.needles?.track} note="Its own track, made with the picture." />
            <NeedleFacts name="(c) control: another shot's sound" slot={cut.needles?.control} note="A sound this shot was never made with; beyond chance about one shot in twenty." />
          </div>
        </>
      )}
    </section>
  );
}
