"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MutableRefObject } from "react";
import { cn } from "@/lib/utils";
import type { BenchClock, BenchClockFine } from "@/lib/lab/viz/bench-clock";
import type { LabBench } from "@/lib/lab/viz/bench-types";
import { developStateAt, type DevelopScript } from "@/lib/lab/viz/develop-script";
import { clockText } from "@/lib/lab/viz/timing-words";
import { stageReadout } from "@/lib/lab/viz/stage-readout";
import { parseColor } from "@/lib/lab/viz/gl";
import { stageAspect, type StagePlan } from "@/lib/lab/viz/stage-plan";
import { breakFramePace, createFramePace, frameTime, noteFrame, restartFramePace } from "@/lib/lab/viz/frame-pace";
import type { StageData, StageRenderer, StageTheme } from "@/lib/lab/viz/stage-renderer";
import {
  DEFAULT_BLOCK_ORBIT,
  buildPointLayout,
  stageBlock,
  stageCamera,
  stageLook,
  type StageOrbit,
  type StageView,
} from "@/lib/lab/viz/stage-scene";
import type { StageVolume } from "@/lib/lab/viz/stage-renderer";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";

/**
 * THE STAGE: the hero. One canvas, one scene, the one clock.
 *
 * MAKE plays the Develop: the latent grid the Run denoised appears as points
 * (the exact count), noise floods in at stage 1 and falls step by step along
 * the receipt's own σ ladder (the wander's size IS σ; its shape is a
 * depiction), the upsampler splits every point 2x2, stage 2 shakes them back
 * up to its first σ and settles them again, decode brings in the take's own
 * colours (the lattice, measured), and the save folds the block into the
 * film. PLAY is the film on the block's front face. Block lets you turn the
 * take as a solid of space and time and cut into it.
 *
 * The renderer is loaded on demand (WebGL2, or Canvas2D where WebGL2 is not
 * available), so none of its code is in the Lab's first bundle. Nothing here
 * re-renders React per frame: the overlay text is written into its nodes by
 * the clock's frame listener.
 */

export interface VizStageApi {
  /** The stage drawn at `scale` times its size, into a new canvas (for Save frame). */
  snapshot(scale: number): HTMLCanvasElement | null;
  /** Copy every drawn frame into `target` (for Save loop) until the returned stop is called. */
  mirror(target: (source: HTMLCanvasElement) => void): () => void;
  /** The drawing surface's current size in pixels, or null before a renderer exists. */
  canvasSize(): { width: number; height: number } | null;
  /** The readout the stage shows over the picture right now: the beat line and the clock (for a saved frame's or loop's stamp). */
  readout(): { beat: string; clock: string };
}

const NOOP_SUBSCRIBE = () => () => undefined;
const NO_SNAPSHOT = () => null;

type Quality = { level: 0 | 1 | 2 | 3; label: string };
const QUALITY_LABELS = ["full", "glow off", "half the points", "glow off, half the points, 1x pixels"] as const;

function readTheme(): StageTheme {
  let style: CSSStyleDeclaration | null = null;
  try { style = getComputedStyle(document.documentElement); } catch { style = null; }
  const token = (name: string) => style?.getPropertyValue(name) ?? null;
  return {
    background: parseColor(token("--color-bg"), [0.02, 0.03, 0.13]),
    make: parseColor(token("--color-brand-violet"), [0.55, 0.36, 0.96]),
    line: parseColor(token("--color-line-strong"), [0.29, 0.33, 0.71]),
    accent: parseColor(token("--color-accent"), [0.13, 0.8, 1]),
  };
}

function thousands(value: number): string {
  return value.toLocaleString("en-US");
}

export function VizStage({
  clock,
  bench,
  plan,
  script,
  volume,
  colors,
  video,
  view,
  reducedMotion,
  apiRef,
  onRendererKind,
  timingKind,
}: {
  clock: BenchClock;
  bench: LabBench;
  plan: StagePlan;
  script: DevelopScript;
  volume: StageVolume | null;
  colors: Uint8Array | null;
  video: HTMLVideoElement | null;
  view: StageView;
  reducedMotion: boolean;
  apiRef: MutableRefObject<VizStageApi | null>;
  onRendererKind?: (kind: string) => void;
  /** Where the MAKE timing came from: the frozen flight record, the expiring trace, or nowhere (schematic). */
  timingKind: "flight" | "trace" | "depiction";
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const beatRef = useRef<HTMLDivElement | null>(null);
  const clockRef = useRef<HTMLDivElement | null>(null);
  const pointsRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<StageRenderer | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const orbitRef = useRef<StageOrbit>(DEFAULT_BLOCK_ORBIT);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const visibleRef = useRef(true);
  const themeRef = useRef<StageTheme | null>(null);
  const mirrorsRef = useRef(new Set<(source: HTMLCanvasElement) => void>());
  const qualityRef = useRef<Quality>({ level: 0, label: QUALITY_LABELS[0] });
  const paceRef = useRef(createFramePace());
  const readoutRef = useRef<{ beat: string; clock: string }>({ beat: "", clock: "" });
  const drawRef = useRef<(fine: BenchClockFine, scale?: number) => void>(() => undefined);
  const [rendererKind, setRendererKind] = useState<string>("loading");
  const [quality, setQuality] = useState<string>(QUALITY_LABELS[0]);
  const [cut, setCut] = useState({ x: 1, y: 1 });
  const cutRef = useRef(cut);
  cutRef.current = cut;
  const coarse = useSyncExternalStore(clock.subscribe ?? NOOP_SUBSCRIBE, clock.getSnapshot ?? NO_SNAPSHOT, clock.getSnapshot ?? NO_SNAPSHOT);

  /* The renderer: WebGL2 first, Canvas2D on a fresh canvas when WebGL2 is missing or fails. */
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    let cancelled = false;
    const mount = () => {
      const canvas = document.createElement("canvas");
      canvas.className = "block h-full w-full";
      canvas.setAttribute("aria-hidden", "true");
      host.replaceChildren(canvas);
      return canvas;
    };
    (async () => {
      let renderer: StageRenderer | null = null;
      let kind = "failed";
      try {
        const { createGlStage } = await import("@/lib/lab/viz/stage-gl");
        const canvas = mount();
        renderer = createGlStage(canvas);
        canvasRef.current = canvas;
        kind = "webgl2";
      } catch {
        try {
          const { create2dStage } = await import("@/lib/lab/viz/stage-2d");
          const canvas = mount();
          renderer = create2dStage(canvas);
          canvasRef.current = canvas;
          kind = "canvas2d";
        } catch {
          renderer = null;
        }
      }
      if (cancelled) { renderer?.dispose(); return; }
      rendererRef.current = renderer;
      setRendererKind(kind);
      onRendererKind?.(kind);
    })();
    return () => {
      cancelled = true;
      rendererRef.current?.dispose();
      rendererRef.current = null;
      canvasRef.current = null;
      host.replaceChildren();
    };
  }, []);

  /* The data: the block, the points, their colours, the volume. */
  const block = stageBlock(plan.width, plan.height, plan.frames, plan.fps);
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const data: StageData = {
      block,
      layout: buildPointLayout(plan.grid, plan.frames, plan.parent),
      colors: colors && colors.length === plan.grid.width * plan.grid.height * plan.grid.latentFrames * 3 ? colors : null,
      volume,
      frames: plan.frames,
    };
    renderer.setData(data);
    /* A new scene (the take's frames or colours arriving is the take opening): its first frames say nothing about the machine. */
    restartFramePace(paceRef.current);
    drawRef.current(clock.fine());
  }, [rendererKind, plan, colors, volume]);

  /* The frame: state, look, camera, render, overlay text. */
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    themeRef.current = readTheme();
    const pace = paceRef.current;
    restartFramePace(pace);
    /* `frame`: called by the clock's animation frame. Only those are timed; a resize, a theme change or a seek draws out of turn. */
    const draw = (fine: BenchClockFine, scale = 1, frame = false) => {
      const renderer = rendererRef.current;
      const canvas = canvasRef.current;
      if (!renderer || !canvas || (!visibleRef.current && scale === 1 && mirrorsRef.current.size === 0)) {
        breakFramePace(pace);
        return;
      }
      const level = qualityRef.current.level;
      const dprCap = level >= 3 ? 1 : 1.5;
      const dpr = Math.min(dprCap, globalThis.devicePixelRatio || 1) * scale;
      const cssWidth = Math.max(1, wrap.clientWidth);
      const cssHeight = Math.max(1, wrap.clientHeight);
      renderer.resize(cssWidth * dpr, cssHeight * dpr);
      const state = fine.regime === "make" ? developStateAt(script, bench.model, fine.computeMs) : null;
      const playFrac = fine.frames > 1 ? fine.frame / (fine.frames - 1) : 0;
      const look = stageLook(state, fine.regime, playFrac);
      /* The shown clock (holds included): what the depiction's wander and drift run on. */
      const displaySec = fine.regime === "make" ? fine.displayMs / 1000 : fine.makeDisplayMs / 1000 + fine.frame / fine.fps;
      const camera = stageCamera(block, cssWidth / cssHeight, {
        view,
        regime: fine.regime,
        fold: state?.fold ?? 1,
        displaySec,
        frontT: look.frontT,
        orbit: orbitRef.current,
        reducedMotion,
      });
      renderer.render({
        camera,
        look,
        displaySec,
        cut: view === "block" ? cutRef.current : { x: 1, y: 1 },
        frames: plan.frames,
        frame: fine.frame,
        video,
        theme: themeRef.current ?? readTheme(),
        bloomEnabled: level === 0,
        pointBudget: level >= 2 ? Math.max(16_384, plan.grid.width * plan.grid.height * plan.grid.latentFrames / 2) : Number.POSITIVE_INFINITY,
      });
      if (scale === 1) for (const mirror of mirrorsRef.current) mirror(canvas);

      /* Overlay text, written straight into its nodes (and kept for a saved frame's stamp). */
      const beatLine = stageReadout(state, { model: bench.model, plan, stepTiming: script.stepTiming, view });
      const clockLine = clockText(fine, script);
      readoutRef.current = { beat: beatLine, clock: clockLine };
      /* Written only when it changes: a text node replaced every frame is a relayout every frame. */
      const write = (node: HTMLDivElement | null, text: string) => { if (node && node.textContent !== text) node.textContent = text; };
      write(beatRef.current, beatLine);
      write(clockRef.current, clockLine);
      if (pointsRef.current) {
        const grid = plan.grid;
        const beforeSplit = plan.parent && (state?.split ?? 1) < 0.5;
        write(pointsRef.current, fine.regime === "play"
          ? `${plan.width} x ${plan.height} · ${plan.frames} frames · ${plan.grid.width} x ${plan.grid.height} x ${plan.grid.latentFrames} latent`
          : beforeSplit && plan.parent
            ? `${thousands(plan.parent.width * plan.parent.height * grid.latentFrames)} points = ${plan.parent.width} x ${plan.parent.height} x ${grid.latentFrames} latent positions`
            : `${thousands(grid.width * grid.height * grid.latentFrames)} points = ${grid.width} x ${grid.height} x ${grid.latentFrames} latent positions`);
      }

      /* Adaptive quality: a window of animation frames whose MEDIAN gap is too long, and the next thing goes (lib/lab/viz/frame-pace.ts). */
      if (!fine.playing) breakFramePace(pace);
      else if (frame && scale === 1 && noteFrame(pace, frameTime()) && qualityRef.current.level < 3) {
        const next = (qualityRef.current.level + 1) as Quality["level"];
        qualityRef.current = { level: next, label: QUALITY_LABELS[next] };
        setQuality(QUALITY_LABELS[next]);
      }
    };
    drawRef.current = draw;
    draw(clock.fine());
    const unsubscribe = clock.onFrame((fine) => draw(fine, 1, true));
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(() => draw(clock.fine())) : null;
    resize?.observe(wrap);
    const intersection = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          visibleRef.current = entries.some((entry) => entry.isIntersecting);
          if (visibleRef.current) draw(clock.fine());
        })
      : null;
    intersection?.observe(wrap);
    const themeWatch = typeof MutationObserver === "function"
      ? new MutationObserver(() => { themeRef.current = readTheme(); draw(clock.fine()); })
      : null;
    themeWatch?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    return () => {
      unsubscribe();
      resize?.disconnect();
      intersection?.disconnect();
      themeWatch?.disconnect();
    };
  }, [clock, rendererKind, bench, plan, script, video, view, reducedMotion]);

  useEffect(() => { drawRef.current(clock.fine()); }, [cut]);

  apiRef.current = {
    snapshot(scale: number) {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      drawRef.current(clock.fine(), scale);
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext("2d")?.drawImage(canvas, 0, 0);
      drawRef.current(clock.fine());
      return copy;
    },
    mirror(target) {
      mirrorsRef.current.add(target);
      return () => { mirrorsRef.current.delete(target); };
    },
    canvasSize() {
      const canvas = canvasRef.current;
      return canvas ? { width: canvas.width, height: canvas.height } : null;
    },
    readout() {
      return readoutRef.current;
    },
  };

  const orbitStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (view !== "block") return;
    dragRef.current = { x: event.clientX, y: event.clientY, yaw: orbitRef.current.yaw, pitch: orbitRef.current.pitch };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const orbitMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || view !== "block") return;
    const width = Math.max(1, event.currentTarget.clientWidth);
    orbitRef.current = {
      yaw: drag.yaw - ((event.clientX - drag.x) / width) * Math.PI * 1.4,
      pitch: Math.max(-1.2, Math.min(1.2, drag.pitch + ((event.clientY - drag.y) / width) * Math.PI)),
      zoom: orbitRef.current.zoom,
    };
    drawRef.current(clock.fine());
  };
  const orbitEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const showPrompt = coarse?.regime === "make" && coarse.beat === 0 && Boolean(bench.model.prompt.text);
  /* The take's own shape (held between a square and 21:9), read by the picture and by the fit below. */
  const shape = { "--stage-aspect": String(stageAspect(plan)) } as CSSProperties;
  /* At stage-fit the stage's own box is display: contents: its rows are the held column's flex items (visualize-tab.tsx). */
  return (
    <div data-stage className="flex flex-col gap-2 stage-fit:contents" style={shape}>
      {/*
        THE PICTURE FITS BOTH WAYS (stage-fit, app/globals.css). In the held column this box is the one thing that
        gives: as tall as the column's width allows at the take's shape (cqw is the column's width), shrinking when
        the controls under it leave less, never under 10rem. It is a size container, so the picture inside is as wide
        as the column or as tall as this box, whichever is smaller; no size here depends on a scrollbar. Below
        stage-fit it is an ordinary block and the picture is the column's width. At the floor the column scrolls:
        the rows under this box are its siblings in the column's flex, and none of them can shrink under its content.
      */}
      <div data-stage-fit className="stage-fit:h-[calc((100cqw_-_2px)/var(--stage-aspect)_+_2px)] stage-fit:min-h-[10rem] stage-fit:[container-type:size]">
        {/* The readouts sit over the picture from sm up, and above and below it on a phone, where a wide stage has no room to spare. */}
        <div className="relative overflow-hidden rounded-lg border border-line bg-bg stage-fit:mx-auto stage-fit:w-[min(100cqw,calc((100cqh_-_2px)*var(--stage-aspect)_+_2px))]">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5 px-2.5 py-1.5 font-mono text-2xs sm:pointer-events-none sm:absolute sm:inset-x-0 sm:top-0 sm:z-10 sm:bg-gradient-to-b sm:from-bg/85 sm:to-transparent sm:pb-4 sm:pt-2 sm:text-meta">
            <div ref={beatRef} className="min-w-0 font-semibold tracking-wide text-fg" />
            <div ref={clockRef} className="text-muted sm:text-right" />
          </div>
          <div
            ref={wrapRef}
            className={cn("relative aspect-(--stage-aspect) w-full", view === "block" && "cursor-grab touch-none active:cursor-grabbing")}
            onPointerDown={orbitStart}
            onPointerMove={orbitMove}
            onPointerUp={orbitEnd}
            onPointerCancel={orbitEnd}
          >
            <div ref={canvasHostRef} className="absolute inset-0" />
            {showPrompt && (
              <div className="pointer-events-none absolute left-2.5 top-10 hidden max-w-[min(34rem,80%)] rounded-md border border-accent/40 bg-bg/80 px-2.5 py-1.5 backdrop-blur-sm sm:block">
                <p className="text-3xs font-semibold uppercase tracking-[0.14em] text-accent">The prompt slot received, byte for byte · node {bench.model.prompt.nodeId ?? "not recorded"}</p>
                <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap break-words font-mono text-meta leading-snug text-fg/90">{bench.model.prompt.text}</p>
              </div>
            )}
          </div>
          {showPrompt && (
            <div className="border-t border-accent/30 px-2.5 py-1.5 sm:hidden">
              <p className="text-3xs font-semibold uppercase tracking-[0.14em] text-accent">The prompt slot received, byte for byte · node {bench.model.prompt.nodeId ?? "not recorded"}</p>
              <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words font-mono text-2xs leading-snug text-fg/90">{bench.model.prompt.text}</p>
            </div>
          )}
          <div className="flex flex-wrap items-end justify-between gap-x-2 px-2.5 py-1.5 font-mono text-2xs sm:pointer-events-none sm:absolute sm:inset-x-0 sm:bottom-0 sm:bg-gradient-to-t sm:from-bg/85 sm:to-transparent sm:pb-2 sm:pt-5">
            <div ref={pointsRef} className="min-w-0 text-fg/85" />
            <div className="text-right text-muted">{rendererKind === "loading" ? "loading the renderer…" : rendererKind === "failed" ? "no renderer: this browser has neither WebGL2 nor Canvas2D" : `${rendererKind}${quality !== "full" ? ` · adaptive: ${quality}` : ""}`}</div>
          </div>
        </div>
      </div>
      {view === "block" && (
        <div className="grid gap-2 text-meta text-muted sm:grid-cols-2">
          <label className="flex items-center gap-2">
            <span className="w-28 shrink-0">Cut width at {Math.round(cut.x * 100)}%</span>
            <input type="range" min={5} max={100} value={Math.round(cut.x * 100)} onChange={(event) => setCut((current) => ({ ...current, x: Number(event.target.value) / 100 }))} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label="Cut the block from the right: the side face shows that column through time" />
          </label>
          <label className="flex items-center gap-2">
            <span className="w-28 shrink-0">Cut height at {Math.round(cut.y * 100)}%</span>
            <input type="range" min={5} max={100} value={Math.round(cut.y * 100)} onChange={(event) => setCut((current) => ({ ...current, y: Number(event.target.value) / 100 }))} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label="Cut the block from the top: the top face shows that row through time" />
          </label>
          <p className="sm:col-span-2">Drag to turn the block. The front face is the frame under the playhead; the top and side faces are one row and one column of the take through time: a held camera draws straight lines, a push-in fans out, a pan slants.</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">
        {/* The grid's own writer: the receipt's graph, or (an upscaler, which sizes its latent at run time) the output file, as the spec card says. */}
        <span className="flex items-center gap-1"><ProvenanceTag kind={plan.gridSource === "receipt" ? "receipt" : "measurement"} detail={`grid ${plan.grid.width}x${plan.grid.height}x${plan.grid.latentFrames} = ${thousands(plan.grid.width * plan.grid.height * plan.grid.latentFrames)} from the ${plan.gridSource === "receipt" ? "receipt's graph" : "output file (its size over 32, its frames' latent count): the graph sizes its latent at run time"}`} />points</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="receipt" detail={`σ ladders by the samplers' links; slab-0 mask = 1 - keyframe strength${plan.parent ? `; stage 1 ${plan.parent.width}x${plan.parent.height}, split x${plan.parent.factor} by the upsampler` : ""}`} />σ per step, slab-0 mask{plan.parent ? ", split" : ""}</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind={timingKind} detail={script.timing === "recorded" ? `beats at span boundaries; steps: ${script.stepTiming}` : script.schematic === "receipt window" ? "schematic beats stretched to the receipt's ComfyUI window: the total is recorded, the division is drawn" : "schematic durations: nothing recorded"} />timing{script.timing === "recorded" ? "" : ", schematic"}</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="depiction" detail="how a point wanders while noisy, its sub-cell offset at rest (against moiré), the depth of the block, the camera's drift, and the held moments (the split and the fold, slowed to be seen) are drawn, not recorded" />wander, offset, depth, camera, holds</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="measurement" detail={colors ? "each point's final colour is its latent group's mean over its 32x32 cell (the lattice)" : "the lattice has not arrived or does not match the grid; points keep the MAKE colour"} />colours</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="measurement" detail={volume ? (volume.kind === "atlas" ? "block faces: small copies of the take's own frames in a JPEG atlas, for display only (no number is computed from it)" : "block faces: the latent-group means") : "the block's faces have not loaded"} />faces</span>
        <span className="flex items-center gap-1"><ProvenanceTag kind="measurement" detail="the film is the Run's own output file (its 8-bit proxy when saved 10-bit)" />film</span>
      </div>
      {plan.notes.length > 0 && <p className="text-2xs text-warm">{plan.notes.join(" ")}</p>}
    </div>
  );
}
