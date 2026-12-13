"use client";
import { useEffect, useRef } from "react";
import { bandColor } from "@/lib/signal/peaks";

/**
 * The rendered track's overview waveform — frequency-colored (blue bass →
 * white air) when band data is present, glowing playhead, click to seek.
 */
export function WaveformCanvas({
  peaks,
  bands,
  bandsLow,
  sectionStarts,
  position,
  duration,
  onSeek,
}: {
  peaks: number[] | Float32Array | null;
  /** High-band share 0..100 per column (frequency coloring; optional). */
  bands?: number[] | null;
  bandsLow?: number[] | null;
  /** Section start times (fraction of duration handled by caller as seconds). */
  sectionStarts?: number[] | null;
  position: number;
  duration: number;
  onSeek: (sec: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    // Crisp on any display: back the canvas at the element's real pixel size.
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 960;
    const cssH = canvas.clientHeight || 72;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    if (!peaks) return;
    const cols = peaks.length / 2;
    const mid = height / 2;
    const playX = duration > 0 ? (position / duration) * width : 0;
    // Normalize so quiet masters still fill the strip (display-only gain).
    let maxAbs = 1e-4;
    for (let i = 0; i < peaks.length; i += 1) {
      const a = Math.abs(peaks[i]);
      if (a > maxAbs) maxAbs = a;
    }
    const norm = 0.92 / maxAbs;
    ctx.strokeStyle = "rgba(139,92,246,0.25)";
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(width, mid);
    ctx.stroke();
    // Crisp DAW-style columns: draw per-PIXEL by sampling the peak data, so
    // resolution always matches the display instead of stretching 640 bars.
    const colW = Math.max(1, Math.floor(dpr));
    for (let px = 0; px < width; px += colW) {
      const c0 = Math.floor((px / width) * cols);
      const c1 = Math.max(c0 + 1, Math.floor(((px + colW) / width) * cols));
      let lo = 0;
      let hi = 0;
      for (let c = c0; c < Math.min(c1, cols); c += 1) {
        if (peaks[c * 2] < lo) lo = peaks[c * 2];
        if (peaks[c * 2 + 1] > hi) hi = peaks[c * 2 + 1];
      }
      lo = Math.max(-1, lo * norm);
      hi = Math.min(1, hi * norm);
      const played = px <= playX;
      const y0 = mid - hi * mid;
      const y1 = mid - lo * mid;
      if (bands && bandsLow && bands.length === cols) {
        // Frequency coloring: blue bass → violet mids → white air.
        let bh = 0;
        let bl = 0;
        let cnt = 0;
        for (let c = c0; c < Math.min(c1, cols); c += 1) {
          bh += bands[c];
          bl += bandsLow[c];
          cnt += 1;
        }
        ctx.fillStyle = bandColor(cnt ? bh / cnt : 0, cnt ? bl / cnt : 0, played ? 0.95 : 0.4);
      } else {
        ctx.fillStyle = played ? "rgba(34,204,255,0.9)" : "rgba(139,92,246,0.55)";
      }
      ctx.fillRect(px, y0, colW, Math.max(dpr, y1 - y0));
    }
    // section boundary ticks
    if (sectionStarts && duration > 0) {
      ctx.fillStyle = "rgba(232,196,127,0.5)";
      for (const t of sectionStarts) {
        const x = (t / duration) * width;
        ctx.fillRect(x, 0, 1, height);
      }
    }
    // playhead
    ctx.fillStyle = "rgba(34,204,255,1)";
    ctx.shadowColor = "rgba(34,204,255,0.9)";
    ctx.shadowBlur = 8;
    ctx.fillRect(playX - dpr / 2, 0, Math.max(1.5, 1.5 * dpr), height);
    ctx.shadowBlur = 0;
  }, [peaks, bands, bandsLow, sectionStarts, position, duration]);

  return (
    <canvas
      ref={canvasRef}
      onClick={(e) => {
        if (duration <= 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onSeek(((e.clientX - rect.left) / rect.width) * duration);
      }}
      className="h-[72px] w-full cursor-pointer rounded-md border border-line bg-black/60"
      title="click to seek"
    />
  );
}
