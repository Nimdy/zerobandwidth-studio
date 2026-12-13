"use client";

import { useEffect, useRef, useState } from "react";
import type { BenchClock, BenchClockFine } from "@/lib/lab/viz/bench-clock";
import type { DevelopCategory, DevelopScript } from "@/lib/lab/viz/develop-script";
import type { LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import { railMakeLabel } from "@/lib/lab/viz/timing-words";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE RAIL: the one clock drawn as one bar. Left, MAKE in violet: every node
 * span of the flight record at its real share of ComfyUI's time, a tick at
 * every recorded sampler step, a cached node as a hairline. With no timeline
 * the MAKE side is schematic and its label says so, never "compute"
 * (lib/lab/viz/timing-words.ts); each node lights
 * as the playhead reaches it and glows while it runs (a 0.67 s pulse and a
 * 1.7 s afterglow of SHOWN time, never per frame). The seam is SaveVideo.
 * Right, PLAY in cyan: the take's frames as their mean colours (measured from
 * the decode), with the latent groups marked. Press or drag to seek.
 */

export const RAIL_MAKE_FRACTION = 0.64;

const CATEGORY_TOKEN: Record<DevelopCategory, string> = {
  load: "--color-line-strong",
  prepare: "--color-muted",
  encode: "--color-accent",
  sample: "--color-brand-violet",
  upsample: "--color-brand-magenta",
  decode: "--color-good",
  save: "--color-warm",
  other: "--color-muted",
};

function readToken(name: string, fallback: string): string {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

function seconds(ms: number): string {
  return ms >= 60_000 ? `${Math.floor(ms / 60_000)}:${((ms % 60_000) / 1000).toFixed(1).padStart(4, "0")}` : `${(ms / 1000).toFixed(1)} s`;
}

export function BenchRail({ clock, script, meta, frames, fps, timingLabel }: {
  clock: BenchClock;
  script: DevelopScript;
  meta: LabPixelsMeta | null;
  frames: number;
  fps: number;
  timingLabel: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [hover, setHover] = useState<{ left: number; text: string } | null>(null);
  const hoverKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const colours = Object.fromEntries(Object.entries(CATEGORY_TOKEN).map(([key, token]) => [key, readToken(token, "#8b5cf6")])) as Record<DevelopCategory, string>;
    const accent = readToken("--color-accent", "#22ccff");
    const violet = readToken("--color-brand-violet", "#8b5cf6");
    const fg = readToken("--color-fg", "#f5f7ff");
    const muted = readToken("--color-muted", "#9aa6d8");
    const track = readToken("--color-panel-2", "#121a44");
    const total = Math.max(1, script.totalMs);
    let last: BenchClockFine = clock.fine();

    const draw = (fine: BenchClockFine) => {
      last = fine;
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const cssWidth = wrap.clientWidth;
      const cssHeight = wrap.clientHeight;
      if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
        canvas.width = Math.round(cssWidth * dpr);
        canvas.height = Math.round(cssHeight * dpr);
      }
      const W = canvas.width;
      const H = canvas.height;
      const split = Math.round(W * RAIL_MAKE_FRACTION);
      const bandTop = Math.round(14 * dpr);
      const bandHeight = H - bandTop - Math.round(4 * dpr);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      ctx.fillStyle = track;
      ctx.fillRect(0, bandTop, W, bandHeight);

      const inMake = fine.regime === "make";
      const now = inMake ? fine.computeMs : total;
      /* The glow runs on SHOWN time (holds included), never per frame. */
      const shownNow = (inMake ? fine.displayMs : fine.makeDisplayMs) / 1000;
      /* MAKE: node spans. */
      for (const span of script.spans) {
        const x0 = (span.startMs / total) * split;
        const x1 = Math.max(x0 + (span.cached ? 1 : 1.5) * dpr, (span.endMs / total) * split);
        const colour = colours[span.category];
        if (span.cached) {
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = colour;
          ctx.fillRect(x0, bandTop, Math.max(1, dpr), bandHeight * 0.3);
          continue;
        }
        const done = now >= span.endMs;
        const active = now >= span.startMs && now < span.endMs;
        const afterglow = done ? Math.max(0, 1 - (shownNow - clock.displayMsAt(span.endMs) / 1000) / 1.7) : 0;
        const pulse = active ? 0.78 + 0.22 * Math.sin((shownNow / 0.67) * Math.PI * 2) : 0;
        ctx.globalAlpha = active ? pulse : done ? 0.62 + 0.38 * afterglow : 0.2;
        ctx.fillStyle = colour;
        ctx.fillRect(x0, bandTop + bandHeight * 0.18, x1 - x0, bandHeight * 0.64);
        if (active || afterglow > 0) {
          ctx.globalAlpha = active ? 0.5 * pulse : 0.45 * afterglow;
          ctx.fillRect(x0, bandTop, x1 - x0, bandHeight);
        }
      }
      /* Steps: a tick where each sampler step ended. */
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = fg;
      for (const step of script.steps) {
        const x = (step.endMs / total) * split;
        ctx.globalAlpha = now >= step.endMs ? 0.9 : 0.3;
        ctx.fillRect(x - dpr * 0.5, bandTop + bandHeight * 0.18, Math.max(1, dpr), bandHeight * 0.64);
      }
      /* PLAY: the frames' mean colours. */
      const playWidth = W - split;
      const means = meta?.frameMeans ?? null;
      for (let frame = 0; frame < frames; frame += 1) {
        const x0 = split + (frame / frames) * playWidth;
        const x1 = split + ((frame + 1) / frames) * playWidth;
        const played = !inMake && frame <= fine.frame;
        ctx.globalAlpha = inMake ? 0.35 : played ? 1 : 0.55;
        const mean = means?.[frame];
        ctx.fillStyle = mean ? `rgb(${mean[0]}, ${mean[1]}, ${mean[2]})` : accent;
        ctx.fillRect(x0, bandTop, Math.ceil(x1 - x0), bandHeight);
      }
      /* Latent groups: frame 0 alone, then eight at a time. */
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = track;
      for (let boundary = 1; boundary < frames; boundary += 8) {
        const x = split + (boundary / frames) * playWidth;
        ctx.fillRect(x, bandTop, Math.max(1, dpr * 0.75), bandHeight * 0.22);
      }
      /* The seam: SaveVideo. */
      ctx.globalAlpha = 1;
      ctx.fillStyle = fg;
      ctx.fillRect(split - dpr, bandTop - 3 * dpr, 2 * dpr, bandHeight + 3 * dpr);
      /* Labels. */
      ctx.font = `${Math.round(9 * dpr)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = violet;
      ctx.globalAlpha = 0.95;
      const narrow = cssWidth < 640;
      ctx.fillText(railMakeLabel(script, narrow), 2 * dpr, 10 * dpr);
      ctx.fillStyle = accent;
      ctx.fillText(narrow ? `PLAY ${frames} f` : `PLAY · ${frames} frames · ${(frames / fps).toFixed(2)} s`, split + 4 * dpr, 10 * dpr);
      if (!narrow) {
        ctx.fillStyle = muted;
        ctx.textAlign = "right";
        ctx.fillText("SaveVideo", split - 4 * dpr, 10 * dpr);
        ctx.textAlign = "left";
      }
      /* The playhead. */
      const x = inMake ? (fine.computeMs / total) * split : split + ((fine.frame + 0.5) / frames) * playWidth;
      ctx.globalAlpha = 1;
      ctx.fillStyle = inMake ? violet : accent;
      ctx.fillRect(x - dpr, bandTop - 2 * dpr, 2 * dpr, bandHeight + 4 * dpr);
      ctx.beginPath();
      ctx.moveTo(x - 4 * dpr, bandTop - 4 * dpr);
      ctx.lineTo(x + 4 * dpr, bandTop - 4 * dpr);
      ctx.lineTo(x, bandTop + 2 * dpr);
      ctx.closePath();
      ctx.fill();
    };

    draw(clock.fine());
    const unsubscribe = clock.onFrame(draw);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => draw(last)) : null;
    observer?.observe(wrap);
    return () => { unsubscribe(); observer?.disconnect(); };
  }, [clock, script, meta, frames, fps]);

  const locate = (clientX: number): { regime: "make"; ms: number } | { regime: "play"; frame: number } | null => {
    const wrap = wrapRef.current;
    if (!wrap) return null;
    const rect = wrap.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    if (fraction < RAIL_MAKE_FRACTION) return { regime: "make", ms: (fraction / RAIL_MAKE_FRACTION) * script.totalMs };
    return { regime: "play", frame: Math.min(frames - 1, Math.floor(((fraction - RAIL_MAKE_FRACTION) / (1 - RAIL_MAKE_FRACTION)) * frames)) };
  };
  const seek = (clientX: number) => {
    const at = locate(clientX);
    if (!at) return;
    if (at.regime === "make") clock.seekMake(at.ms);
    else clock.seekPlay(at.frame);
  };
  const describe = (clientX: number) => {
    const at = locate(clientX);
    const wrap = wrapRef.current;
    if (!at || !wrap) return;
    const left = clientX - wrap.getBoundingClientRect().left;
    let key: string;
    let text: string;
    if (at.regime === "make") {
      const span = script.spans.find((entry) => !entry.cached && at.ms >= entry.startMs && at.ms < entry.endMs);
      key = span ? `span:${span.nodeId}:${span.startMs}` : "gap";
      const steps = span ? script.steps.filter((step) => step.endMs > span.startMs && step.endMs <= span.endMs).length : 0;
      text = span
        ? `node ${span.nodeId} · ${span.classType ?? "class not in the receipt"}${span.title ? ` "${span.title}"` : ""} · ${seconds(span.endMs - span.startMs)}${steps ? ` · ${steps} steps` : ""}`
        : `${seconds(at.ms)} · between spans`;
    } else {
      const mean = meta?.frameMeans[at.frame];
      const delta = meta?.meanAbsDelta[at.frame];
      key = `frame:${at.frame}`;
      text = `frame ${at.frame}${mean ? ` · mean rgb ${mean.map((value) => Math.round(value)).join(", ")}` : ""}${delta != null ? ` · change ${delta}` : ""}`;
    }
    if (hoverKeyRef.current !== key) {
      hoverKeyRef.current = key;
      setHover({ left, text });
    }
  };

  return (
    <div className="space-y-1">
      <div
        ref={wrapRef}
        className="relative h-16 w-full cursor-pointer touch-none select-none overflow-hidden rounded-md border border-line bg-bg/60"
        onPointerDown={(event) => { draggingRef.current = true; event.currentTarget.setPointerCapture?.(event.pointerId); seek(event.clientX); }}
        onPointerMove={(event) => { if (draggingRef.current) seek(event.clientX); describe(event.clientX); }}
        onPointerUp={(event) => { draggingRef.current = false; event.currentTarget.releasePointerCapture?.(event.pointerId); }}
        onPointerLeave={() => { hoverKeyRef.current = null; setHover(null); }}
      >
        <canvas ref={canvasRef} aria-label="MAKE then PLAY: node spans lit by the clock, then the take's frames" role="img" className="absolute inset-0 h-full w-full" />
        {hover && (
          <span className="pointer-events-none absolute bottom-1 z-10 max-w-[80%] truncate rounded border border-line bg-panel/95 px-1.5 py-0.5 font-mono text-2xs text-fg" style={{ left: Math.max(4, Math.min(hover.left, (wrapRef.current?.clientWidth ?? 300) - 240)) }}>
            {hover.text}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted">
        <ProvenanceTag kind={timingLabel.startsWith("provisional") ? "trace" : script.timing === "recorded" ? "flight" : "depiction"} detail={timingLabel} />
        <span>{script.timing === "recorded" ? "node spans from the flight record" : script.schematic === "receipt window" ? "no timeline recorded: schematic beats stretched to the receipt's ComfyUI window" : "no timeline recorded: every duration is schematic"}</span>
        <span className="text-muted/60">·</span>
        <span>steps: {script.stepTiming}</span>
        <span className="text-muted/60">·</span>
        <ProvenanceTag kind="measurement" detail="per-frame mean colour of the rgb24 decode of the output file" />
        <span>frame colours</span>
      </div>
    </div>
  );
}
