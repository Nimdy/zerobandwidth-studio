"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { labRunPlayableUrl } from "@/lib/lab/lab-view";
import type { LabRunListing } from "@/lib/lab/lab-store";
import { BenchClock, formatBenchMoment, seekToMoment, type BenchMoment } from "@/lib/lab/viz/bench-clock";
import type { LabBench, LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import {
  fetchLabBench,
  fetchLabFlight,
  fetchLabLattice,
  fetchLabPixelsMeta,
  fetchLabPrismIndex,
  fetchLabVideoRuns,
  labAtlasUrl,
  LabVizReadError,
  type LabLattice,
  type LabVizFlight,
} from "@/lib/lab/viz/client";
import { isLabPrismPackageId } from "@/lib/comfy/ltx25-lab-prism-packages";
import type { PrismLoader } from "@/lib/lab/viz/prism-loader";
import {
  prismDefaultSelection,
  prismMove,
  prismPlayNext,
  prismStampLines,
  prismSteps,
  prismViewSelftest,
  withStep,
  type PrismIndex,
  type PrismSelection,
} from "@/lib/lab/viz/prism-view";
import { developHolds, developScript } from "@/lib/lab/viz/develop-script";
import { stageAspect, stagePlan } from "@/lib/lab/viz/stage-plan";
import { atlasVolume, latticeVolume, type StageVolume } from "@/lib/lab/viz/stage-renderer";
import type { StageView } from "@/lib/lab/viz/stage-scene";
import { pointColors, buildPointLayout } from "@/lib/lab/viz/stage-scene";
import { stampFileName, stampLines } from "@/lib/lab/viz/stamp";
import { formatPrismLink, visualizeHref } from "@/lib/lab/viz/viz-link";
import { vizKeyAction, type VizKeyAction, type VizKeyTarget } from "@/lib/lab/viz/viz-keys";
import { withWebmDuration } from "@/lib/lab/viz/webm-duration";
import { VizStage, type VizStageApi } from "@/components/rnd/lab/viz/viz-stage";
import { BenchRail } from "@/components/rnd/lab/viz/bench-rail";
import { SpecCard } from "@/components/rnd/lab/viz/spec-card";
import { MemoryLevel } from "@/components/rnd/lab/viz/memory-level";
import { DescentChart } from "@/components/rnd/lab/viz/descent-chart";
import { ReducedStrip } from "@/components/rnd/lab/viz/reduced-strip";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { PrismStageColumn } from "@/components/rnd/lab/viz/prism-layer";
import { PrismPanel, PrismVerdictCard } from "@/components/rnd/lab/viz/prism-panel";
import { LabAttentionSection } from "@/components/rnd/lab/viz/attention-panel";
import { createLabPrismLoader, prismSelectionReady } from "@/components/rnd/lab/viz/use-prism-data";
import { optionTone, Select } from "@/components/ui/primitives";

/**
 * VISUALIZE: ONE TAKE, OPENED UP (Visualize plan, v1).
 *
 * Everything on this tab is read: the Run's receipt (`/bench`), its flight
 * record (`/flight`) and its own pixels (`/pixels`), through GETs only. It
 * changes nothing, submits nothing and adds no word to any render. The one
 * clock runs MAKE (ComfyUI's compute, compressed by a factor that is always
 * on screen, slowed only through the two held moments) and then PLAY (the
 * film's frames); the stage, the rail and the descent all read it. Save frame
 * and Save loop are made here in the browser and downloaded by the viewer,
 * stamped with what they are, every frame carrying the stage's readout.
 *
 * The transport (replay, play, save, link, full screen) sits under the
 * picture, inside the column that goes full screen, so a full-screen viewer
 * keeps every control and the keys (focus moves into the column when it goes
 * full screen). A focused control keeps the keys it answers to
 * (lib/lab/viz/viz-keys.ts). On a phone the picture comes first: above it
 * there is only the take and the view.
 *
 * THE PRISM (Visualize v2 #1): a take made on a Prism package carries
 * cockpit-taps evidence, and for it (and only it) the view radios gain
 * Prism. The stage then holds the Prism's four pictures of one step
 * (components/rnd/lab/viz/prism-layer.tsx) with its hard-cut step scrubber,
 * and the side column its lanes and the lane's recorded parity verdict
 * (prism-panel.tsx). v1's keys keep their shape there (prismMove): ← → a
 * step, Shift ← → a latent frame, 1–5 an arm, R the first step, Space plays
 * the steps as hard cuts, F full screen. Every read is a GET of
 * /api/lab/runs/[id]/prism; a take without taps asks nothing and shows
 * nothing new.
 *
 * ATTENTION (2026-11-23, the owner's "brain view"): the side column's first
 * card for every take (components/rnd/lab/viz/attention-panel.tsx). For a take
 * made on a sparse attention lane it shows the prompt as the encoder's
 * tokenizer split it, the chosen spans, and each recorded point on the take's
 * frame with its share of each span, read from the receipt
 * (/api/lab/runs/[id]/prism/attention) and the capture file through the tap
 * reader (/pixels?kind=tap), with the limits on the panel. Any other take gets
 * one honest line and how to capture one.
 */

const DEVELOP_DISPLAY_MS = 26_000;
const LOOP_MS = 10_000;
/*
 * The stage column held in view: STICKY_MEDIA's place under the header, at a FIXED height where STICKY_MEDIA has a
 * max height. With a max height the column's content decided whether it scrolled, and its picture's height came from
 * its width, so a scrollbar changed the width that changed the content that decided the scrollbar; the owner's
 * "always trying to scroll and resizing" (2026-09-27). Here the column's height is given and the picture fits in it.
 * It ends at --page-end, the main column's padding (the Lab shell drops its own under a held stage), and never lower
 * than the radio bar's top: a sticky box cannot leave its grid row, which ends that far above the window at the
 * scroll's end, so a column reaching the radio bar (52 px up where the row ends 96 px up) was pushed 44 px up under
 * the header there, its readout line hidden.
 */
const STAGE_HELD = "stage-fit:sticky stage-fit:top-(--sticky-top) stage-fit:z-10 stage-fit:self-start stage-fit:h-[calc(100dvh_-_var(--sticky-top)_-_max(var(--page-end),_var(--transport-h)_+_0.75rem))]";
type TabView = StageView | "prism";
/* How long a step is held once drawn when the steps are played: a hard cut each time, nothing between. */
const PRISM_STEP_MS = 1_400;
const PRISM_VIEW: { id: TabView; label: string; hint: string } = {
  id: "prism",
  label: "Prism",
  hint: "PRISM: at every real step, the model's guess with one input switched off beside the real guess, from the take's own tap tensors (one-step counterfactuals on the real take)",
};
const VIEWS: readonly { id: TabView; label: string; hint: string }[] = [
  { id: "develop", label: "Develop", hint: "MAKE: the develop, turning around the block. PLAY: the film on the block's front face, turned so its time runs back into the page" },
  { id: "film", label: "Film", hint: "face-on and flat: the front of the block is the frame under the playhead" },
  { id: "block", label: "Block", hint: "the take as a solid of space and time: drag to turn it, cut into it" },
];
/* MP4 first: most players, and the sites a loop is posted to, take it; WebM only where the browser cannot record MP4. */
const LOOP_TYPES: readonly { mime: string; extension: "mp4" | "webm" }[] = [
  { mime: "video/mp4;codecs=avc1", extension: "mp4" },
  { mime: "video/mp4", extension: "mp4" },
  { mime: "video/webm;codecs=vp9", extension: "webm" },
  { mime: "video/webm;codecs=vp8", extension: "webm" },
  { mime: "video/webm", extension: "webm" },
];

const NOOP_SUBSCRIBE = () => () => undefined;
const NO_SNAPSHOT = () => null;

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The stamp band's font size for a picture this wide: about 110 characters of monospace a line, never under 11 px. */
function stampFontSize(width: number): number {
  return Math.max(11, Math.min(22, Math.round(width / 110)));
}

/** Words into lines no wider than `width` at the context's current font. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

interface StampLayout {
  readonly size: number;
  readonly band: number;
  readonly lines: readonly string[];
  /** Lines kept for the readout (the beat and the clock), above the stamp. */
  readonly readoutLines: number;
}

function stampFont(size: number): string {
  return `${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
}

/** Wrap the stamp once for a picture this wide, with room for `readoutLines` of the stage's readout above it. */
function layoutStamp(width: number, lines: readonly string[], readoutLines: number): StampLayout {
  const size = stampFontSize(width);
  const measure = document.createElement("canvas").getContext("2d");
  const wrapped = measure ? (measure.font = stampFont(size), lines.flatMap((line) => wrap(measure, line, width - size * 1.6))) : [...lines];
  const band = Math.ceil((wrapped.length + readoutLines + 0.8) * size * 1.3);
  return { size, band, lines: wrapped, readoutLines };
}

function drawStamp(ctx: CanvasRenderingContext2D, layout: StampLayout, readout: readonly string[], top: number, width: number): void {
  let background = "#050821";
  let fg = "#f5f7ff";
  let muted = "#9aa6d8";
  try {
    const style = getComputedStyle(document.documentElement);
    background = style.getPropertyValue("--color-bg").trim() || background;
    fg = style.getPropertyValue("--color-fg").trim() || fg;
    muted = style.getPropertyValue("--color-muted").trim() || muted;
  } catch { /* the default theme's own values */ }
  const { size } = layout;
  ctx.fillStyle = background;
  ctx.fillRect(0, top, width, layout.band);
  ctx.font = stampFont(size);
  ctx.textBaseline = "top";
  const left = Math.round(size * 0.8);
  const room = width - size * 1.6;
  const shownReadout = readout.flatMap((line) => wrap(ctx, line, room)).slice(0, layout.readoutLines);
  let y = top + Math.round(size * 0.4);
  for (const line of shownReadout) { ctx.fillStyle = fg; ctx.fillText(line, left, y, room); y += Math.round(size * 1.3); }
  y = top + Math.round(size * 0.4) + layout.readoutLines * Math.round(size * 1.3);
  layout.lines.forEach((line, index) => {
    ctx.fillStyle = index === 0 ? fg : muted;
    ctx.fillText(line, left, y, room);
    y += Math.round(size * 1.3);
  });
}

function RunChooser({ runs, error, onChoose }: { runs: readonly LabRunListing[] | null; error: string | null; onChoose: (runId: string) => void }) {
  const takes = (runs ?? []).filter((run) => run.status === "succeeded" && run.output?.mediaKind === "video");
  return (
    <section aria-label="Choose a take" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <p className="text-xs text-fg/90">Choose a finished take. Visualize opens it from its receipt, its flight record and its own pixels, and changes nothing.</p>
      {error && <p className="text-meta text-danger">{error}</p>}
      {runs === null && !error && <p className="text-meta text-muted">Reading the Lab&apos;s takes…</p>}
      {runs !== null && takes.length === 0 && <p className="text-meta text-muted">No finished Lab clip yet: render one on Image → Video or Text → Video, then open it here.</p>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {takes.slice(0, 24).map((run) => (
          <button key={run.runId} type="button" onClick={() => onChoose(run.runId)} className="focusable group overflow-hidden rounded-lg border border-line bg-bg/60 text-left hover:border-accent/60">
            <video src={`${labRunPlayableUrl(run.runId)}#t=0.1`} muted playsInline preload="metadata" aria-label={`Lab clip ${run.runId.slice(0, 8)}`} className="pointer-events-none aspect-video w-full bg-black object-contain" />
            <span className="block px-2.5 py-1.5 text-2xs text-muted">
              <span className="font-mono text-fg/90">{run.runId.slice(0, 8)}</span> · {run.mode} · <span className="font-mono">{run.packageId}</span> · seed {run.seed}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function keyTarget(target: EventTarget | null): VizKeyTarget | null {
  const element = target as (Partial<HTMLElement> & { tagName?: string }) | null;
  if (!element || typeof element.tagName !== "string") return null;
  return { tagName: element.tagName, role: element.getAttribute?.("role") ?? null, isContentEditable: Boolean(element.isContentEditable) };
}

function FlightRecordCard({ bench, flight, flightLabel, script }: { bench: LabBench; flight: LabVizFlight | null; flightLabel: string; script: ReturnType<typeof developScript> }) {
  const projection = flight?.projection ?? null;
  const coverage = flight?.coverage ?? null;
  const gaps = flight?.gaps ?? [];
  const recorded = flight !== null && flight.record !== "none";
  const coverageText = !coverage
    ? null
    : !coverage.checked
      ? coverage.basis === "no graph"
        ? "not checked: the receipt holds no graph to check against"
        : `not checked: the prompt did not finish (${projection?.outcome ?? "unknown"}), so nodes after it never ran`
      : coverage.missing.length === 0
        ? `all ${coverage.expected} nodes the graph had to run are in it, executed or cached`
        : `${coverage.accounted} of ${coverage.expected} nodes; missing ${coverage.missing.slice(0, 8).join(", ")}${coverage.missing.length > 8 ? ", …" : ""}`;
  return (
    <section aria-label="Flight record" className="space-y-1.5 rounded-lg border border-line bg-panel/60 p-3 text-meta">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Flight record</h3>
        <ProvenanceTag kind={flight?.record === "provisional" ? "trace" : flight?.record === "none" || !flight ? "depiction" : "flight"} detail={flight?.provenance ?? flightLabel} />
      </div>
      <p className={cn("font-mono text-2xs", gaps.length > 0 ? "text-warm" : "text-fg/90")}>{flightLabel}</p>
      {recorded && projection && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-2xs">
          <dt className="text-muted">ended</dt>
          <dd className="text-fg/85">{projection.outcome === "success" ? "execution_success" : projection.outcome === "ended" ? "ComfyUI went idle; the record does not say how" : projection.outcome}</dd>
          <dt className="text-muted">start</dt>
          <dd className={projection.startRecorded ? "text-fg/85" : "text-warm"}>{projection.startRecorded ? "execution_start recorded" : "execution_start NOT recorded: its first messages may be lost"}</dd>
          <dt className="text-muted">coverage</dt>
          <dd className={coverage?.checked && coverage.missing.length > 0 ? "text-warm" : coverage?.checked ? "text-good" : "text-muted"}>{coverageText ?? "not checked"}</dd>
          <dt className="text-muted">row cap</dt>
          <dd className={flight.capped ? "text-warm" : "text-fg/85"}>{flight.capped ? "reached: later steps and node starts were not written" : `not reached (${flight.events.toLocaleString("en-US")} rows)`}</dd>
          {projection.orphanSteps > 0 && (
            <>
              <dt className="text-muted">orphan steps</dt>
              <dd className="text-warm">{projection.orphanSteps} steps name a node the record never saw start</dd>
            </>
          )}
        </dl>
      )}
      {gaps.length > 0 && <p className="text-2xs text-warm">Not whole: {gaps.join("; ")}.</p>}
      {flight?.check ? (
        <p className="text-2xs text-muted">
          Ends check: the spans run {(flight.check.spanSumMs / 1000).toFixed(1)} s from the first node to the prompt&apos;s end; the receipt&apos;s accepted-to-terminal window is {(flight.check.receiptWindowMs / 1000).toFixed(1)} s ({flight.check.agrees ? "within a second, the queue and the worker's once-a-second poll" : `off by ${(flight.check.deltaMs / 1000).toFixed(1)} s`}). It sees the record&apos;s two ends, not whether every node is in it: a lost node&apos;s time goes into its neighbour&apos;s span. The coverage above answers that.
        </p>
      ) : (
        <p className="text-2xs text-muted">{bench.receiptWindow ? `The receipt's ComfyUI window: ${(bench.receiptWindow.ms / 1000).toFixed(1)} s. No span record to check against it.` : "No ComfyUI window in the receipt."}</p>
      )}
      <p className="text-2xs text-muted">{script.spans.filter((span) => !span.cached).length} node spans, {script.spans.filter((span) => span.cached).length} cached, {script.steps.length} sampler steps ({script.stepTiming}).</p>
    </section>
  );
}

export interface LabVisualizeTabProps {
  readonly initialRunId?: string | null;
  readonly initialMoment?: BenchMoment | null;
  /** A Prism link's step, arm and latent frame: the tab opens on the Prism there. */
  readonly initialPrism?: Partial<PrismSelection> | null;
  readonly partnerId?: string | null;
  /** The shell's own hand-off: it remounts this tab on the new take and rewrites `?run=`. */
  readonly onRunChange?: (runId: string) => void;
  readonly onOpenRun?: (runId: string) => void;
}

export function LabVisualizeTab({
  initialRunId = null,
  initialMoment = null,
  initialPrism = null,
  partnerId = null,
  onRunChange,
  onOpenRun,
}: LabVisualizeTabProps) {
  const router = useRouter();
  const [runId, setRunId] = useState<string | null>(initialRunId);
  const [runs, setRuns] = useState<LabRunListing[] | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [bench, setBench] = useState<LabBench | null>(null);
  const [flight, setFlight] = useState<LabVizFlight | null>(null);
  const [meta, setMeta] = useState<LabPixelsMeta | null>(null);
  const [lattice, setLattice] = useState<LabLattice | null>(null);
  const [atlas, setAtlas] = useState<StageVolume | null>(null);
  const [errors, setErrors] = useState<{ bench?: string; flight?: string; pixels?: string; atlas?: string }>({});
  /* The take was deleted permanently: one notice in the bench route's words, never a stage drawn from its receipt. */
  const [deleted, setDeleted] = useState<string | null>(null);
  const [view, setView] = useState<TabView>("develop");
  const [clock, setClock] = useState<BenchClock | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const stageApi = useRef<VizStageApi | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const stageColumnRef = useRef<HTMLDivElement | null>(null);
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const momentRef = useRef<BenchMoment | null>(initialMoment);
  const actRef = useRef<(action: VizKeyAction) => void>(() => undefined);
  /* The Prism: its index (null for a take whose receipt holds no taps), the selection, and its own selftest. */
  const [prismIndex, setPrismIndex] = useState<PrismIndex | null>(null);
  const [prismError, setPrismError] = useState<string | null>(null);
  const [prismSelection, setPrismSelection] = useState<PrismSelection | null>(null);
  const [prismPlaying, setPrismPlaying] = useState(false);
  const [prismLoader, setPrismLoader] = useState<PrismLoader | null>(null);
  const prismSelectionRef = useRef<PrismSelection | null>(null);
  prismSelectionRef.current = prismSelection;
  const prismLinkRef = useRef<Partial<PrismSelection> | null>(initialPrism);
  const prismCheck = useMemo(() => prismViewSelftest(), []);

  useEffect(() => {
    try {
      const query = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
      if (!query) return;
      setReducedMotion(query.matches);
      const change = () => setReducedMotion(query.matches);
      query.addEventListener?.("change", change);
      return () => query.removeEventListener?.("change", change);
    } catch {
      return;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchLabVideoRuns(controller.signal)
      .then((list) => { setRuns(list); setRunsError(null); })
      .catch((error) => { if (!controller.signal.aborted) setRunsError(error instanceof Error ? error.message : String(error)); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setBench(null);
    setFlight(null);
    setMeta(null);
    setLattice(null);
    setAtlas(null);
    setErrors({});
    setDeleted(null);
    setPrismIndex(null);
    setPrismError(null);
    setPrismSelection(null);
    setPrismPlaying(false);
    if (!runId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const fail = (key: "bench" | "flight" | "pixels") => (error: unknown) => {
      if (!signal.aborted) setErrors((current) => ({ ...current, [key]: error instanceof Error ? error.message : String(error) }));
    };
    fetchLabBench(runId, signal).then(setBench, (error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof LabVizReadError && error.code === "deleted") {
        setDeleted(error.message);
        /* Nothing else of it is left to read. */
        controller.abort();
        return;
      }
      fail("bench")(error);
    });
    fetchLabFlight(runId, signal).then(setFlight, fail("flight"));
    fetchLabPixelsMeta(runId, signal)
      .then((next) => { setMeta(next); return fetchLabLattice(runId, signal).then(setLattice); })
      .catch(fail("pixels"));
    return () => controller.abort();
  }, [runId]);

  /* The Prism's index: asked only for a take made on a Prism package; a 404 (no taps in its receipt) shows nothing new. */
  const prismPackage = Boolean(bench && isLabPrismPackageId(bench.packageId));
  useEffect(() => {
    if (!runId || !prismPackage) return;
    const controller = new AbortController();
    fetchLabPrismIndex(runId, controller.signal).then(
      (index) => {
        if (controller.signal.aborted) return;
        setPrismIndex(index);
        if (!index) return;
        const link = prismLinkRef.current;
        prismLinkRef.current = null;
        setPrismSelection(prismDefaultSelection(index, link));
        if (link) setView("prism");
      },
      (error) => { if (!controller.signal.aborted) setPrismError(error instanceof Error ? error.message : String(error)); },
    );
    return () => controller.abort();
  }, [runId, prismPackage]);

  /* One loader per take with taps: what it has read survives the view switching away and back. */
  useEffect(() => {
    if (!runId || !prismIndex) { setPrismLoader(null); return; }
    const loader = createLabPrismLoader(runId);
    setPrismLoader(loader);
    return () => loader.dispose();
  }, [runId, prismIndex]);

  const prismReady = Boolean(prismIndex && prismSelection && prismLoader && prismCheck.ok);
  const prismView = view === "prism" && prismReady;

  /* The Prism is not the clock's: entering it pauses the clock. */
  useEffect(() => { if (view === "prism") clock?.pause(); }, [view, clock]);

  /*
   * Playing the steps: a hard cut to the next step once this one has been on screen for PRISM_STEP_MS AND the
   * next one's tensors are read (prismPlayNext), so every cut lands on a drawn step and none shows "reading";
   * it stops at the take's last step.
   */
  useEffect(() => {
    if (!prismPlaying || !prismIndex || !prismLoader) return;
    let shownAt = globalThis.performance?.now() ?? Date.now();
    let shownKey = "";
    const timer = setInterval(() => {
      const current = prismSelectionRef.current;
      if (!current) return;
      const key = `${current.stage}:${current.step}:${current.arm}`;
      const now = globalThis.performance?.now() ?? Date.now();
      /* The dwell counts from when this step's own tensors were here, not from the cut. */
      if (key !== shownKey || !prismSelectionReady(prismLoader, current)) { shownKey = prismSelectionReady(prismLoader, current) ? key : ""; shownAt = now; return; }
      const next = prismPlayNext(prismIndex, current, { heldMs: now - shownAt, dwellMs: PRISM_STEP_MS, ready: (candidate) => prismSelectionReady(prismLoader, candidate) });
      if (next === "end") { setPrismPlaying(false); return; }
      if (next !== "wait") setPrismSelection(next);
    }, 100);
    return () => clearInterval(timer);
  }, [prismPlaying, prismIndex, prismLoader]);

  /* The atlas: small copies of the take's frames for the block's faces (display only). */
  useEffect(() => {
    if (!runId || !meta || typeof Image === "undefined") return;
    let cancelled = false;
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        setAtlas(atlasVolume(pixels, canvas.width, meta.atlas));
      } catch (error) {
        setErrors((current) => ({ ...current, atlas: error instanceof Error ? error.message : String(error) }));
      }
    };
    image.onerror = () => { if (!cancelled) setErrors((current) => ({ ...current, atlas: "The frame atlas could not be read." })); };
    image.src = labAtlasUrl(runId);
    return () => { cancelled = true; image.onload = null; image.onerror = null; };
  }, [runId, meta]);

  const flightSettled = flight !== null || Boolean(errors.flight);
  const receiptWindowMs = bench?.receiptWindow?.ms ?? null;
  const script = useMemo(
    () => (bench && flightSettled ? developScript(bench.model, flight?.projection ?? null, { receiptWindowMs }) : null),
    [bench, flight, flightSettled, receiptWindowMs],
  );
  const plan = useMemo(() => (bench ? stagePlan(bench, meta) : null), [bench, meta]);
  const colors = useMemo(() => {
    if (!plan || !lattice) return null;
    return pointColors(buildPointLayout(plan.grid, plan.frames, plan.parent), lattice);
  }, [plan, lattice]);
  const volume = useMemo(() => atlas ?? (lattice ? latticeVolume(lattice) : null), [atlas, lattice]);
  const splitDrawn = Boolean(plan?.parent);

  useEffect(() => {
    if (!script || !plan) { setClock(null); return; }
    const next = new BenchClock({
      makeTotalMs: script.totalMs,
      makeDisplayMs: DEVELOP_DISPLAY_MS,
      frames: plan.frames,
      fps: plan.fps,
      marks: script.beats.map((beat) => beat.startMs),
      holds: developHolds(script, { split: splitDrawn }),
    });
    const moment = momentRef.current;
    momentRef.current = null;
    if (moment) seekToMoment(next, moment);
    setClock(next);
    if (!moment && !reducedMotion) next.play();
    return () => next.destroy();
  }, [script, plan?.frames, plan?.fps, splitDrawn]);

  useEffect(() => { clock?.attachVideo(video); }, [clock, video]);

  /* Full screen: follow the document's own state, and keep the keys working when focus falls to the page body. */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const change = () => setFullscreen(Boolean(stageColumnRef.current) && document.fullscreenElement === stageColumnRef.current);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  useEffect(() => {
    if (!fullscreen || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      /* Keys from inside the tab reach its own handler; this hears only the ones that land on the page body. */
      if (wrapperRef.current?.contains(event.target as Node)) return;
      const action = vizKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: keyTarget(event.target) });
      if (!action) return;
      event.preventDefault();
      actRef.current(action);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const coarse = useSyncExternalStore(clock?.subscribe ?? NOOP_SUBSCRIBE, clock?.getSnapshot ?? NO_SNAPSHOT, clock?.getSnapshot ?? NO_SNAPSHOT);

  const choose = (next: string) => {
    if (!next || next === runId) return;
    if (onRunChange) { onRunChange(next); return; }
    setRunId(next);
    setView("develop");
    router.replace(visualizeHref({ runId: next }), { scroll: false });
  };

  const beatTargets = (): number[] => {
    if (!script) return [];
    const starts = (id: string, stage?: number) => script.beats.find((beat) => beat.id === id && (stage === undefined || beat.stage === stage))?.startMs;
    return [starts("setup"), starts("stage", 1), starts("upsample"), starts("stage", 2), starts("decode")].filter((value): value is number => value !== undefined);
  };

  const toggleFullscreen = () => {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) { void document.exitFullscreen?.().catch(() => undefined); return; }
    const column = stageColumnRef.current;
    if (!column?.requestFullscreen) return;
    /* The column is what goes full screen; focus follows it, so its keys and controls keep working there. */
    void column.requestFullscreen().then(() => column.focus({ preventScroll: true })).catch(() => undefined);
  };

  /** Play the Prism's steps from here, or from the first step when here is the last. */
  const playPrism = () => {
    const current = prismSelectionRef.current;
    if (!prismIndex || !current) return;
    const steps = prismSteps(prismIndex);
    const last = steps[steps.length - 1];
    if (last && current.stage === last.stage && current.step === last.step) setPrismSelection(withStep(prismIndex, current, steps[0]));
    setPrismPlaying(true);
  };

  const selectPrism = (next: PrismSelection | ((current: PrismSelection) => PrismSelection)) => {
    setPrismPlaying(false);
    setPrismSelection((current) => (current ? (typeof next === "function" ? next(current) : next) : current));
  };

  const act = (action: VizKeyAction) => {
    if (prismView && prismIndex && prismSelection) {
      if (action.kind === "toggle") { if (prismPlaying) setPrismPlaying(false); else playPrism(); return; }
      if (action.kind === "fullscreen") { toggleFullscreen(); return; }
      const next = prismMove(prismIndex, prismSelection, action);
      if (next) selectPrism(next);
      return;
    }
    if (!clock) return;
    if (action.kind === "toggle") clock.toggle();
    else if (action.kind === "step") clock.step(action.direction, action.big);
    else if (action.kind === "replay") { clock.restart(); if (!reducedMotion) clock.play(); }
    else if (action.kind === "fullscreen") toggleFullscreen();
    else {
      const targets = beatTargets();
      if (action.index < targets.length) clock.seekMake(targets[action.index]);
      else clock.seekPlay(0);
    }
  };
  actRef.current = act;

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const action = vizKeyAction({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, target: keyTarget(event.target) });
    if (!action || !clock) return;
    event.preventDefault();
    act(action);
  };

  /* The view radios: one tab stop, the arrows move the choice (the ARIA radio group pattern). */
  const views = prismReady ? [...VIEWS, PRISM_VIEW] : VIEWS;
  const onViewKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = Math.max(0, views.findIndex((entry) => entry.id === view));
    const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index + 1) % views.length
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index - 1 + views.length) % views.length
        : event.key === "Home" ? 0
          : event.key === "End" ? views.length - 1
            : -1;
    if (next < 0) return;
    event.preventDefault();
    setView(views[next].id);
    radioRefs.current[next]?.focus();
  };

  const timing = () => ({ script: script!, flightLabel: flight?.label ?? "no timeline recorded" });

  /* A Prism frame's moment in its file name, and its stamp: built from the Prism's answer, which holds no words. */
  const prismMoment = (selection: PrismSelection) => `prism-${selection.stage}-step${selection.step + 1}-${selection.arm}-f${selection.latentFrame}`;

  const saveFrame = () => {
    if (!bench || !clock || !script) return;
    const shot = stageApi.current?.snapshot(2);
    if (!shot) { setMessage("The stage has not drawn yet."); return; }
    const prismShot = prismView && prismIndex && prismSelection ? { index: prismIndex, selection: prismSelection } : null;
    const moment = prismShot ? prismMoment(prismShot.selection) : formatBenchMoment(clock.fine());
    const readout = stageApi.current?.readout();
    const layout = layoutStamp(shot.width, prismShot ? prismStampLines(prismShot.index, prismShot.selection) : stampLines(bench, moment, view, timing()), 2);
    const out = document.createElement("canvas");
    out.width = shot.width;
    out.height = shot.height + layout.band;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(shot, 0, 0);
    drawStamp(ctx, layout, readout ? [readout.beat, readout.clock] : [], shot.height, out.width);
    out.toBlob((blob) => {
      if (blob) { download(blob, stampFileName(bench, moment, "png")); setMessage(`Saved ${stampFileName(bench, moment, "png")} (${out.width} x ${out.height}).`); }
      else setMessage("This browser could not encode the PNG.");
    }, "image/png");
  };

  const saveLoop = () => {
    if (!bench || !clock || !script || recording) return;
    const api = stageApi.current;
    const size = api?.canvasSize();
    if (!api || !size || typeof MediaRecorder === "undefined") { setMessage("This browser cannot record a loop (no MediaRecorder)."); return; }
    const type = LOOP_TYPES.find((entry) => MediaRecorder.isTypeSupported?.(entry.mime)) ?? null;
    const fine = clock.fine();
    const prismShot = prismView && prismIndex && prismSelection ? { index: prismIndex, selection: prismSelection } : null;
    const startMoment = prismShot ? prismMoment(prismShot.selection) : formatBenchMoment(fine);
    /*
     * A Prism loop plays its steps as hard cuts, so each frame's stamp is ITS step's: the step and its σ, the
     * arm and its standing, and the digests of the two tensors that frame shows. Stamped once at the start,
     * every frame named the first step's tensors (review of b761dcea). The band is the tallest any step or arm
     * of this take wraps to, so no frame's stamp outgrows the file.
     */
    const prismStamp = prismShot
      ? (() => {
        const { index, selection: start } = prismShot;
        const known = new Map<string, StampLayout>();
        const layoutAt = (selection: PrismSelection): StampLayout => {
          const key = `${selection.stage}:${selection.step}:${selection.arm}:${selection.latentFrame}`;
          let layout = known.get(key);
          if (!layout) { layout = layoutStamp(size.width, prismStampLines(index, selection, { loopSeconds: LOOP_MS / 1000 }), 3); known.set(key, layout); }
          return layout;
        };
        let band = layoutAt(start).band;
        for (const arm of index.arms) for (const step of prismSteps(index)) band = Math.max(band, layoutAt(withStep(index, { ...start, arm: arm.arm }, step)).band);
        return { band, at: (selection: PrismSelection | null): StampLayout => ({ ...layoutAt(selection ?? start), band }) };
      })()
      : null;
    const layout = prismStamp
      ? prismStamp.at(prismShot!.selection)
      : layoutStamp(size.width, stampLines(bench, startMoment, view, { ...timing(), loop: { seconds: LOOP_MS / 1000, regime: fine.regime, compression: fine.compression } }), 3);
    const out = document.createElement("canvas");
    out.width = size.width - (size.width % 2);
    out.height = size.height + layout.band - ((size.height + layout.band) % 2);
    const ctx = out.getContext("2d");
    if (!ctx || typeof out.captureStream !== "function") { setMessage("This browser cannot record a canvas."); return; }
    const stream = out.captureStream(30);
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, type ? { mimeType: type.mime, videoBitsPerSecond: 12_000_000 } : undefined);
    } catch (error) {
      setMessage(`This browser refused to record: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    const extension = type?.extension ?? (recorder.mimeType.startsWith("video/mp4") ? "mp4" : "webm");
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    /* Every frame: the stage, its readout (the beat, the step, σ, the clock) and the stamp under it: a Prism frame's own step's. */
    const stop = api.mirror((source) => {
      ctx.drawImage(source, 0, 0, out.width, size.height);
      const readout = api.readout();
      drawStamp(ctx, prismStamp ? prismStamp.at(prismSelectionRef.current) : layout, [readout.beat, readout.clock], size.height, out.width);
    });
    let startedAt = 0;
    recorder.onstop = () => {
      stop();
      setRecording(false);
      if (chunks.length === 0) { setMessage("The recording came back empty."); return; }
      const name = stampFileName(bench, startMoment, extension);
      const lengthMs = (globalThis.performance?.now() ?? Date.now()) - startedAt;
      const blob = new Blob(chunks, { type: extension === "mp4" ? "video/mp4" : "video/webm" });
      if (extension === "webm") {
        void blob.arrayBuffer()
          .then((buffer) => download(new Blob([withWebmDuration(new Uint8Array(buffer), lengthMs) as BlobPart], { type: "video/webm" }), name))
          .catch(() => download(blob, name));
      } else {
        download(blob, name);
      }
      setMessage(`Saved ${name}: ${(LOOP_MS / 1000).toFixed(0)} s of the stage as it played, every frame stamped with its readout.`);
    };
    setRecording(true);
    setMessage("Recording 10 s of the stage…");
    startedAt = globalThis.performance?.now() ?? Date.now();
    recorder.start(250);
    if (prismShot) playPrism(); else clock.play();
    setTimeout(() => { if (recorder.state !== "inactive") recorder.stop(); }, LOOP_MS);
  };

  const copyLink = async () => {
    if (!runId || !clock) return;
    const href = prismView && prismSelection
      ? visualizeHref({ runId, partnerId, prism: formatPrismLink(prismSelection) })
      : visualizeHref({ runId, partnerId, moment: formatBenchMoment(clock.fine()) });
    try {
      await navigator.clipboard.writeText(`${globalThis.location?.origin ?? ""}${href}`);
      setMessage(`Copied a link to this ${prismView ? "step" : "moment"}: ${href}`);
    } catch {
      setMessage(href);
    }
  };

  const takeOptions = (runs ?? []).filter((run) => run.status === "succeeded" && run.output?.mediaKind === "video");
  const playing = coarse?.playing ?? false;
  const ready = Boolean(bench && script && plan && clock);
  const flightLabel = flight?.label ?? (errors.flight ? `flight record unreadable: ${errors.flight}` : "reading the flight record…");

  return (
    <div
      ref={wrapperRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={prismView
        ? "Visualize one take, Prism view. Keys: arrows a step, Shift and an arrow a latent frame, 1 to 5 an arm, R the first step, Space plays the steps, F full screen."
        : "Visualize one take. Keys: Space play or pause, arrows step, Shift and an arrow a latent group or a beat, R replays the make, 1 to 5 jump to a beat, F full screen."}
      className="space-y-3 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-accent/50"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="The take to visualize"
          value={runId ?? ""}
          onChange={(event) => choose(event.target.value)}
          size="xs" inline className="min-w-[9rem] max-w-full flex-1 font-mono sm:max-w-md sm:flex-none"
        >
          <option value="">Choose a take…</option>
          {runId && !takeOptions.some((run) => run.runId === runId) && <option value={runId}>{runId}</option>}
          {takeOptions.map((run) => (
            <option key={run.runId} value={run.runId}>{run.runId.slice(0, 8)} · {run.mode} · {run.packageId} · seed {run.seed}</option>
          ))}
        </Select>
        {runId && !deleted && (
          <div role="radiogroup" aria-label="Stage view" onKeyDown={onViewKeyDown} className="flex gap-0.5 rounded-md border border-line bg-panel/60 p-0.5">
            {views.map((entry, index) => (
              <button
                key={entry.id}
                ref={(node) => { radioRefs.current[index] = node; }}
                type="button"
                role="radio"
                aria-checked={view === entry.id}
                tabIndex={view === entry.id ? 0 : -1}
                title={entry.hint}
                onClick={() => setView(entry.id)}
                className={cn("focusable rounded px-2 py-0.5 text-meta font-semibold", optionTone(view === entry.id))}
              >
                {entry.label}
              </button>
            ))}
          </div>
        )}
        {runId && (
          <span className="ml-auto flex items-center gap-2">
            {onOpenRun && <button type="button" onClick={() => onOpenRun(runId)} className="focusable rounded px-1.5 text-meta text-accent hover:underline">Open in Runs</button>}
            <Link href={`/runs/${runId}`} className="focusable text-meta text-accent hover:underline">receipt</Link>
          </span>
        )}
      </div>
      {message && <p role="status" className="break-words text-meta text-muted">{message}</p>}
      {prismError && <p className="text-meta text-warm">This take carries Prism taps, but the Prism could not be read: {prismError}</p>}
      {prismIndex && prismIndex.arms.length === 0 && (
        <section aria-label="Prism observation" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
          <p className="text-meta text-muted">No comparison arms were recorded for this take.</p>
          <PrismVerdictCard index={prismIndex} />
        </section>
      )}
      {prismIndex && !prismCheck.ok && <p className="text-meta text-danger">The Prism layer failed its own selftest and draws nothing: {prismCheck.checks.filter((entry) => !entry.ok).map((entry) => `${entry.name} (${entry.detail})`).join("; ")}.</p>}
      {partnerId && <p className="text-meta text-muted">This link names a second take ({partnerId.slice(0, 8)}) for the side-by-side Twin, which is not built yet (plan step 5); it is kept in the link.</p>}

      {!runId ? (
        <RunChooser runs={runs} error={runsError} onChoose={choose} />
      ) : deleted ? (
        <p data-viz-deleted className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">
          {deleted} <Link href={`/runs/${runId}`} className="text-accent hover:underline">Open the receipt</Link>
        </p>
      ) : errors.bench ? (
        <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">{errors.bench}</p>
      ) : !ready ? (
        <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Reading the receipt, the flight record and the take…</p>
      ) : (
        <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(22rem,1fr)]">
          {/*
            The stage column stays in view from stage-fit up (xl, and 43rem tall), under the header's MEASURED height
            and above the radio bar, at a FIXED height: the picture in it shrinks to leave room for the transport, the
            rail and the keys, so it never scrolls itself and nothing in it waits on a scrollbar (app/globals.css,
            stage-fit). Full screen, the screen is that height. Below stage-fit it is in the page's flow. It is also
            what goes full screen. overflow-y-auto is only the floor's way out: a picture at its 10rem under controls
            taller than the column (reduced motion's strip, the Block cuts, on a 43rem screen).

            ONE flex column holds every row, so the floor scrolls and never overlaps: the box inside may shrink to the
            column (min-h-0; it is the column's only child, so what it cannot hold lands in the column's scroll), and
            the wrappers between it and the picture are display: contents at stage-fit, so the picture, the stage's
            tag rows, the transport, the rail and the keys are all its items, each keeping its own content's height
            and the picture's fit box the one with a floor. As nested flex boxes that could shrink, a wrapper gave
            way under its own rows at the floor and they painted over the transport (1280x688, reduced motion: the
            tags across Replay, Play and Save frame, the first button unclickable). tests/lab-visualize-stage-fit.
          */}
          <div
            ref={stageColumnRef}
            tabIndex={-1}
            data-stage-column
            className={cn(
              "min-w-0 space-y-2 bg-bg outline-none stage-fit:flex stage-fit:flex-col stage-fit:overflow-y-auto stage-fit:[container-type:inline-size]",
              fullscreen
                ? "h-dvh overflow-y-auto p-3"
                : STAGE_HELD,
            )}
          >
            <div className={cn("flex min-w-0 flex-col gap-2 stage-fit:min-h-0", fullscreen && "mx-auto w-full max-w-[calc((100dvh_-_13rem)*16/9)] stage-fit:max-w-none")}>
              {bench!.model.stages.length === 0 && (
                <p className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-1.5 text-meta text-warm">This Run&apos;s graph has no sampler with a σ ladder (it is not an LTX video Run), so the develop draws its grid and timing only.</p>
              )}
              <div className="relative stage-fit:contents">
                {prismView ? (
                  <PrismStageColumn index={prismIndex!} selection={prismSelection!} loader={prismLoader!} aspect={stageAspect(plan!)} apiRef={stageApi} onSelect={selectPrism} />
                ) : (
                  <VizStage
                    clock={clock!}
                    bench={bench!}
                    plan={plan!}
                    script={script!}
                    volume={volume}
                    colors={colors}
                    video={video}
                    view={view === "prism" ? "block" : view}
                    reducedMotion={reducedMotion}
                    apiRef={stageApi}
                    timingKind={flight?.record === "provisional" ? "trace" : script!.timing === "recorded" ? "flight" : "depiction"}
                  />
                )}
                {bench!.output?.mediaKind === "video" && (
                  <video
                    ref={setVideo}
                    src={labRunPlayableUrl(runId)}
                    muted
                    playsInline
                    loop
                    preload="auto"
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 top-0 h-px w-px opacity-0"
                  />
                )}
              </div>
              {prismView && (
                  <div role="group" aria-label="Prism transport" className="flex flex-wrap items-center gap-1">
                    <button type="button" onClick={() => act({ kind: "replay" })} title="Back to stage 1's first step (R)" className="focusable rounded-md border border-brand-violet/50 bg-brand-violet/10 px-2.5 py-1 text-meta font-semibold text-fg hover:bg-brand-violet/20">First step</button>
                    <button type="button" onClick={() => act({ kind: "toggle" })} aria-pressed={prismPlaying} title="Play the take's steps in order, one hard cut at a time (Space)" className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-fg hover:border-line-strong">{prismPlaying ? "Pause the steps" : "Play the steps"}</button>
                    <button type="button" onClick={saveFrame} title="Save this Prism frame as a PNG, stamped with the step, the arm, the standing, the tensors' digests and the labels" className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">Save frame</button>
                    <button type="button" onClick={saveLoop} disabled={recording} title="Record ten seconds of the steps played as hard cuts, every frame stamped" className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg disabled:opacity-50">{recording ? "Recording…" : "Save loop"}</button>
                    <button type="button" onClick={() => void copyLink()} title="Copy a link that opens this take on this step, arm and latent frame" className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">Link to this step</button>
                    <button type="button" onClick={toggleFullscreen} aria-pressed={fullscreen} title="The stage column full screen, the Prism keys with it (F)" className="focusable ml-auto rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">{fullscreen ? "Exit full screen" : "Full screen"}</button>
                  </div>
              )}
              {prismView && (
                  <p className="text-2xs text-muted">
                    Keys: ← → a step (a hard cut; stage 1&apos;s last cuts to stage 2&apos;s first) · Shift ← → a latent frame · {prismIndex!.arms.length > 1 ? `1–${Math.min(5, prismIndex!.arms.length)} an arm` : "1 the arm"} · R the first step · Space plays the steps · F full screen. A focused button or step keeps its own keys.
                  </p>
              )}
              {!prismView && (
              <div role="group" aria-label="Transport" className="flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => { clock!.restart(); clock!.play(); }} title="Back to the start of MAKE, and play the develop again" className="focusable rounded-md border border-brand-violet/50 bg-brand-violet/10 px-2.5 py-1 text-meta font-semibold text-fg hover:bg-brand-violet/20">Replay the make</button>
                <button type="button" onClick={() => clock!.toggle()} aria-pressed={playing} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-fg hover:border-line-strong">{playing ? "Pause" : "Play"}</button>
                <button type="button" onClick={saveFrame} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">Save frame</button>
                <button type="button" onClick={saveLoop} disabled={recording} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg disabled:opacity-50">{recording ? "Recording…" : "Save loop"}</button>
                <button type="button" onClick={() => void copyLink()} className="focusable rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">Link to this moment</button>
                <button type="button" onClick={toggleFullscreen} aria-pressed={fullscreen} className="focusable ml-auto rounded-md border border-line px-2.5 py-1 text-meta text-muted hover:text-fg">{fullscreen ? "Exit full screen" : "Full screen"}</button>
              </div>
              )}
              {!prismView && <BenchRail clock={clock!} script={script!} meta={meta} frames={plan!.frames} fps={plan!.fps} timingLabel={flightLabel} />}
              {!prismView && reducedMotion && <ReducedStrip model={bench!.model} lattice={lattice} />}
              {!prismView && (
              <p className="text-2xs text-muted">
                Keys: Space play or pause · ← → a frame (PLAY) or a second (MAKE) · Shift ← → a latent group or a beat · R the make again · 1–5 the beats · F full screen. A focused button or view keeps its own keys.
                {reducedMotion ? " Reduced motion is on: nothing starts by itself, the camera does not drift, and the develop is shown still below." : ""}
              </p>
              )}
              {(errors.pixels || errors.atlas) && <p className="text-2xs text-warm">{errors.pixels ? `The take's pixels could not be read: ${errors.pixels}` : `The frame atlas could not be read (${errors.atlas}); the faces use the latent-group means.`}</p>}
            </div>
          </div>
          <div className="min-w-0 space-y-3">
            {prismView && <PrismPanel index={prismIndex!} selection={prismSelection!} onSelect={(next) => selectPrism((current) => (next.stage !== undefined && next.step !== undefined ? withStep(prismIndex!, { ...current, arm: next.arm ?? current.arm }, { stage: next.stage, step: next.step }) : { ...current, ...next }))} />}
            <LabAttentionSection runId={runId} bench={bench!} meta={meta} atlasUrl={meta ? labAtlasUrl(runId) : null} />
            <FlightRecordCard bench={bench!} flight={flight} flightLabel={flightLabel} script={script!} />
            <DescentChart model={bench!.model} script={script!} clock={clock} />
            <MemoryLevel bench={bench!} reducedMotion={reducedMotion} />
            <SpecCard bench={bench!} flight={flight} take={meta ? { atlasUrl: labAtlasUrl(runId), atlas: meta.atlas } : null} />
          </div>
        </div>
      )}
    </div>
  );
}
