"use client";
import { useEffect, useRef, type RefObject } from "react";

/**
 * Analyser-driven spectrum strip — LOG-SPACED bands (35Hz–16kHz) with an
 * on-canvas Hz scale, the same lesson the radio player taught: linear
 * frequency mapping wastes half the display on empty air above 8kHz. Bands
 * narrower than one FFT bin interpolate between neighboring bins so the low
 * end resolves per-bar instead of moving in blocks.
 */

const F_MIN = 35;
const F_MAX = 16000;
const BARS = 64;
const TICKS = [100, 250, 500, 1000, 2500, 5000, 10000];

const xForHz = (hz: number, width: number) =>
  (Math.log(hz / F_MIN) / Math.log(F_MAX / F_MIN)) * width;

export function SpectrumCanvas({
  analyser,
  active,
}: {
  analyser: RefObject<AnalyserNode | null>;
  active: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let bins: Uint8Array | null = null;

    const dpr = window.devicePixelRatio || 1;
    const fit = () => {
      const cssW = canvas.clientWidth || 720;
      const cssH = canvas.clientHeight || 76;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
    };
    const drawScale = (width: number, height: number) => {
      ctx.fillStyle = "rgba(139,92,246,0.7)";
      ctx.font = `${Math.round(9 * dpr)}px monospace`;
      ctx.textAlign = "center";
      for (const hz of TICKS) {
        const x = xForHz(hz, width);
        ctx.fillRect(x, height - 11 * dpr, dpr, 3 * dpr);
        ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : String(hz), x, height - 2);
      }
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      fit();
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const node = analyser.current;
      if (!node) return;
      const sampleRate = node.context.sampleRate;
      const binHz = sampleRate / node.fftSize;
      bins ??= new Uint8Array(node.frequencyBinCount);
      node.getByteFrequencyData(bins as Uint8Array<ArrayBuffer>);

      const barTop = height - 13 * dpr; // leave room for the Hz scale
      const bw = width / BARS;
      for (let i = 0; i < BARS; i += 1) {
        // Log-spaced band edges.
        const f0 = F_MIN * Math.pow(F_MAX / F_MIN, i / BARS);
        const f1 = F_MIN * Math.pow(F_MAX / F_MIN, (i + 1) / BARS);
        const b0 = f0 / binHz;
        const b1 = f1 / binHz;
        let v: number;
        if (b1 - b0 >= 1) {
          // Wide band: average the bins it spans.
          let sum = 0;
          let n = 0;
          for (let b = Math.floor(b0); b < Math.min(bins.length, Math.ceil(b1)); b += 1) {
            sum += bins[b];
            n += 1;
          }
          v = n ? sum / n / 255 : 0;
        } else {
          // Sub-bin band: interpolate between neighbors so adjacent bars
          // don't move as one block.
          const center = (b0 + b1) / 2;
          const lo = Math.floor(center);
          const frac = center - lo;
          v = ((bins[lo] ?? 0) * (1 - frac) + (bins[lo + 1] ?? 0) * frac) / 255;
        }
        const h = Math.max(2, v * barTop * 0.96);
        // Palette sweep: cyan lows → violet mids → magenta highs.
        const hue = i < BARS * 0.4 ? "34,204,255" : i < BARS * 0.75 ? "139,92,246" : "192,92,255";
        ctx.shadowColor = `rgba(${hue},${0.55 * v})`;
        ctx.shadowBlur = 10;
        ctx.fillStyle = `rgba(${hue},${0.35 + 0.6 * v})`;
        ctx.fillRect(i * bw + 1, barTop - h, Math.max(1, bw - 2), h);
      }
      ctx.shadowBlur = 0;
      drawScale(width, height);
    };

    if (active) draw();
    else {
      fit();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawScale(canvas.width, canvas.height);
    }
    return () => cancelAnimationFrame(raf);
  }, [analyser, active]);

  return (
    <canvas
      ref={canvasRef}
      className="h-[76px] w-full rounded-md border border-line bg-black/60"
      aria-hidden
    />
  );
}
