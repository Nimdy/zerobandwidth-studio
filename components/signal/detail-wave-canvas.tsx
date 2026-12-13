"use client";
import { useEffect, useRef, useState } from "react";
import { bandColor, type WaveDetail } from "@/lib/signal/peaks";

/**
 * The DJ-deck scrolling waveform: a zoomed window that glides with the
 * playhead (RAF-driven off a ref-based clock — no React churn), painted with
 * the 3-band frequency colors (blue bass → white air), beat-gridded from the
 * track BPM with a live bar counter. Click anywhere to seek.
 */
export interface WaveSectionMarker {
  startSec: number;
  label: string;
}

export function DetailWaveCanvas({
  detail,
  bpm,
  duration,
  sections,
  getPosition,
  onSeek,
  active,
}: {
  detail: WaveDetail | null;
  bpm: number;
  duration: number;
  /** Section boundaries — drawn as bright labeled lines for grid↔audio alignment. */
  sections?: WaveSectionMarker[];
  getPosition: () => number;
  onSeek: (sec: number) => void;
  active: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [windowSec, setWindowSec] = useState(8);
  const stateRef = useRef({ detail, bpm, duration, windowSec, getPosition, sections });
  stateRef.current = { detail, bpm, duration, windowSec, getPosition, sections };

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    const dpr = window.devicePixelRatio || 1;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { detail: det, bpm: tempo, duration: dur, windowSec: win, getPosition: pos } = stateRef.current;
      const cssW = canvas.clientWidth || 960;
      const cssH = canvas.clientHeight || 96;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      if (!det || dur <= 0) return;

      const position = Math.max(0, Math.min(pos(), dur));
      const playFrac = 0.5; // centered playhead (per request)
      const t0 = position - win * playFrac;
      const mid = height / 2;
      const secPerPx = win / width;

      // Beat grid: bar lines (heavy every 4 bars) behind the wave.
      const barSec = (60 / tempo) * 4;
      const firstBar = Math.max(0, Math.ceil(t0 / barSec));
      ctx.textAlign = "left";
      ctx.font = `${Math.round(8 * dpr)}px monospace`;
      for (let b = firstBar; b * barSec < t0 + win; b += 1) {
        const x = (b * barSec - t0) / secPerPx;
        if (x < 0) continue;
        const major = b % 4 === 0;
        ctx.fillStyle = major ? "rgba(139,92,246,0.4)" : "rgba(139,92,246,0.18)";
        ctx.fillRect(x, 0, major ? dpr : 1, height);
        if (major) {
          ctx.fillStyle = "rgba(139,92,246,0.6)";
          ctx.fillText(String(b + 1), x + 3 * dpr, 9 * dpr);
        }
      }

      // Frequency-colored columns.
      const colW = Math.max(1, Math.floor(dpr));
      for (let px = 0; px < width; px += colW) {
        const t = t0 + px * secPerPx;
        if (t < 0 || t >= dur) continue;
        const c = Math.min(det.lo.length - 1, Math.floor(t * det.cps));
        const lo = (det.lo[c] / 100) * mid * 0.95;
        const hi = (det.hi[c] / 100) * mid * 0.95;
        const played = t <= position;
        ctx.fillStyle = bandColor(det.bands[c], det.bandsLow[c], played ? 0.95 : 0.45);
        ctx.fillRect(px, mid - hi, colW, Math.max(dpr, hi - lo));
      }

      // Section boundaries: bright labeled lines (grid ↔ audio alignment check).
      for (const sec of stateRef.current.sections ?? []) {
        if (sec.startSec < t0 || sec.startSec > t0 + win) continue;
        const x = (sec.startSec - t0) / secPerPx;
        ctx.fillStyle = "rgba(232,196,127,0.55)";
        ctx.fillRect(x, 0, dpr, height);
        ctx.font = `${Math.round(8 * dpr)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText(sec.label, x + 3 * dpr, height - 14 * dpr);
      }

      // Playhead + bar counter.
      const playX = (position - t0) / secPerPx;
      ctx.fillStyle = "rgba(34,204,255,1)";
      ctx.shadowColor = "rgba(34,204,255,0.9)";
      ctx.shadowBlur = 10;
      ctx.fillRect(playX - dpr / 2, 0, Math.max(1.5, 1.5 * dpr), height);
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(34,204,255,0.9)";
      ctx.font = `${Math.round(10 * dpr)}px monospace`;
      ctx.textAlign = "right";
      ctx.fillText(`${(position / barSec + 1).toFixed(1)} bars`, width - 6 * dpr, height - 6 * dpr);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return (
    <div className="relative mt-2">
      <canvas
        ref={canvasRef}
        onClick={(e) => {
          const { detail: det, duration: dur, windowSec: win, getPosition: pos } = stateRef.current;
          if (!det || dur <= 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const frac = (e.clientX - rect.left) / rect.width;
          const t0 = Math.max(0, Math.min(pos(), dur)) - win * 0.5;
          onSeek(Math.max(0, Math.min(dur, t0 + frac * win)));
        }}
        className="h-24 w-full cursor-pointer rounded-md border border-line bg-black/70"
        title="scrolling detail. Click to seek"
      />
      <div className="absolute right-1.5 top-1.5 flex gap-1">
        {[4, 8, 16].map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setWindowSec(w)}
            className={`focusable rounded border px-1.5 py-0.5 text-3xs ${windowSec === w ? "border-accent text-accent" : "border-line/60 text-muted hover:text-fg"}`}
          >
            {w}s
          </button>
        ))}
      </div>
    </div>
  );
}
