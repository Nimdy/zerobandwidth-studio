"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/ui/primitives";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { differenceHeat } from "@/lib/training/training-difference";
import type { PreviewPlan } from "@/lib/training/training-preview-plan";
import type { StripColumn } from "@/lib/training/training-strip";
import type { ColumnTake } from "@/lib/training/training-columns-server";
import type { TrainingEventRow } from "@/lib/training/training-live";
import { G0_RATES, previewStillSeconds, type TrainingBucket } from "@/lib/training/training-rates";
import { fmtClock, fmtDuration } from "@/lib/training/training-studio-status";
import { Chip, Unjudged, sampleUrl } from "@/components/rnd/lab/train/train-ui";

/**
 * THE EMERGENCE STAGE (Training Studio §5.4, §6): the hero, its stamp, the
 * transport and the strip. Watching her appear: the artist's own judging
 * words drawn by the trainer's sampler at every save point with the same
 * seeds, flipped through column by column with HARD CUTS (no crossfade, no
 * frame no checkpoint made), bracketed by the Before column (the untrained
 * Lab on those words and seed, a real take with a receipt) and the Route
 * column (today's route, derived by lineage).
 *
 * Every preview is tagged ◇ preview and UNJUDGED and carries
 * data-provenance="preview"; a Lab take is tagged receipt. Hold B for the
 * untrained version, T for the route; D draws |this - step 0| from the two
 * PNGs' own pixels, with no floor measured yet and saying so.
 *
 * The bracket stays in view: the strip's row labels and its Before column are
 * held at its left edge and its Route column at its right, and only the
 * checkpoints between them scroll. A Before cell not rendered yet hands ITS
 * words and ITS seed to Text → Video (the box and the seed, never a render
 * from here), where the artist renders it; the one-press "render the whole
 * Before column" is not in this pass.
 */

/** The words and the seed a Before cell hands to Text → Video. */
export interface BeforeHandoff {
  readonly prompt: string;
  readonly seed: number;
}

export type StageBand = "preview" | "takes";
export type StageView = "cut" | "grid";

export interface StageCells {
  readonly before: ColumnTake | null;
  readonly route: ColumnTake | null;
}

export interface EmergenceStageProps {
  readonly runId: string;
  readonly plan: PreviewPlan;
  readonly columns: readonly StripColumn[];
  readonly cells: readonly StageCells[];
  /** 0 = Before, 1..n = the strip's columns, n+1 = Route. */
  readonly col: number;
  readonly cell: number;
  readonly onSelect: (col: number, cell: number) => void;
  readonly band: StageBand;
  readonly view: StageView;
  readonly onView: (view: StageView) => void;
  readonly hold: "before" | "route" | null;
  readonly difference: boolean;
  readonly wipe: boolean;
  readonly live: boolean;
  readonly checkpointSha: ReadonlyMap<number, string>;
  readonly subjectName: string;
  readonly nowMs: number | null;
  /** Before the first step: the loading checklist replaces the hero (same box). */
  readonly loading: { readonly events: readonly TrainingEventRow[]; readonly launchId: string | null; readonly bucket: TrainingBucket; readonly items: number } | null;
  readonly transport: ReactNode;
  readonly aside: ReactNode;
  /** A line under the strip's own key (the Run stop's reading of the stages). */
  readonly footer?: ReactNode;
  readonly dimmed: boolean;
  readonly onOpenTool: (tab: "t2v", handoff?: BeforeHandoff) => void;
}

/** The step 0 column's index in the extended numbering (1-based strip), or null. */
export function stepZeroCol(columns: readonly StripColumn[]): number | null {
  const index = columns.findIndex((column) => column.step === 0);
  return index >= 0 ? index + 1 : null;
}

function ColumnLabel({ column }: { column: StripColumn }) {
  return <>{column.final ? `${column.step} (end)` : column.step === 0 ? "s0" : column.step}</>;
}

/** A Lab take in the stage: its poster (a still of the take), tagged receipt. */
function TakeCell({ take, what, onOpenTool, big, words }: { take: ColumnTake | null; what: "before" | "route"; onOpenTool: (tab: "t2v", handoff?: BeforeHandoff) => void; big?: boolean; words?: BeforeHandoff }) {
  if (take) {
    return (
      <span className="relative block h-full w-full" data-provenance="receipt" title={`${what === "before" ? "Before" : "Route"} · Lab ${take.mode} ${take.runId.slice(0, 8)} · ${take.packageId} · seed ${take.seed ?? "?"} (receipt)`}>
        <LabTakePoster runId={take.runId} mode={take.mode} width={big ? 640 : 320} alt={`${what} ${take.runId.slice(0, 8)}`} />
      </span>
    );
  }
  return (
    <span className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-2xs text-muted">
      <span>{what === "before" ? "not rendered" : "not made yet"}</span>
      {big && (
        <span className="max-w-md text-meta">
          {what === "before"
            ? "The untrained Lab on exactly these words and this seed: render it in Text → Video (it is found here by its words and its receipt's seed)."
            : "Today's route from the Before take: Save frame 0 → Put a character in (name the light) → Image → Video, in the Lab."}
          {what === "before" && words && <button type="button" data-train-before-handoff onClick={() => onOpenTool("t2v", words)} className="focusable ml-1 text-accent underline">{`Open Text → Video with these words and seed ${words.seed}`}</button>}
        </span>
      )}
    </span>
  );
}

/** One preview: the trainer's own still, by its hash. */
function PreviewImage({ runId, sha256, alt, className }: { runId: string; sha256: string; alt: string; className?: string }) {
  /* eslint-disable-next-line @next/next/no-img-element -- a preview served by hash from the run's own samples folder */
  return <img src={sampleUrl(runId, sha256)} alt={alt} draggable={false} data-provenance="preview" className={cn("h-full w-full select-none object-contain", className)} />;
}

function loadPixels(url: string): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("no 2D context"));
      ctx.drawImage(image, 0, 0);
      resolve({ data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height });
    };
    image.onerror = () => reject(new Error("the preview could not be decoded"));
    image.src = url;
  });
}

/** |selected - step 0| for one cell, from the two PNGs' own pixels. No floor has been measured yet, and it says so. */
function DifferenceOverlay({ a, b }: { a: string; b: string }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [stats, setStats] = useState<string>("computing |this − step 0| from the pixels…");
  useEffect(() => {
    let live = true;
    Promise.all([loadPixels(a), loadPixels(b)]).then(([one, two]) => {
      if (!live || !canvas.current) return;
      if (one.width !== two.width || one.height !== two.height) {
        setStats("the two previews are not the same size, so no difference is drawn");
        return;
      }
      const result = differenceHeat(one.data, two.data, one.width, one.height, null);
      canvas.current.width = one.width;
      canvas.current.height = one.height;
      canvas.current.getContext("2d")?.putImageData(new ImageData(result.heat as Uint8ClampedArray<ArrayBuffer>, one.width, one.height), 0, 0);
      setStats(`mean |Δ| ${result.mean.toFixed(1)} of 255 · ${Math.round(result.changedShare * 100)}% of pixels differ · no floor measured: differences may be the sampler's own noise`);
    }).catch((cause) => { if (live) setStats(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
  }, [a, b]);
  return (
    <span className="absolute inset-0 block" data-provenance="measurement">
      <canvas ref={canvas} className="h-full w-full object-contain" style={{ imageRendering: "auto" }} aria-label="Where the adapter is painting: the difference from step 0" />
      <span className="absolute bottom-1 left-1 right-1 truncate rounded bg-bg/85 px-1.5 py-0.5 text-2xs text-fg" title={stats}>{`D · ${stats}`}</span>
    </span>
  );
}

const PHASES: readonly { readonly kind: string; readonly label: string; readonly g0: (bucket: TrainingBucket, items: number, cells: number) => string }[] = [
  { kind: "load-transformer", label: "transformer", g0: (bucket) => `${G0_RATES[bucket].phases.transformerS} s` },
  { kind: "load-text-encoder", label: "text encoder", g0: (bucket) => `${G0_RATES[bucket].phases.textEncoderS} s` },
  { kind: "load-vaes", label: "VAEs", g0: (bucket) => `${G0_RATES[bucket].phases.vaesS} s` },
  { kind: "lora-network", label: "LoRA", g0: (bucket) => `${G0_RATES[bucket].phases.loraS} s` },
  { kind: "cache-latents", label: "caching latents", g0: (bucket, items) => `≈${fmtDuration((G0_RATES[bucket].phases.cacheLatentsS / G0_RATES[bucket].phases.cacheLatentsItems) * items)} for ${items}` },
  { kind: "cache-text", label: "caching text", g0: () => "–" },
  { kind: "te-unload", label: "text encoder unload", g0: () => "–" },
  { kind: "samples-start", label: "step-0 previews", g0: (_bucket, _items, cells) => { const still = previewStillSeconds(); return cells ? `${fmtDuration(still.low * cells)}–${fmtDuration(still.high * cells)} (estimate)` : "off"; } },
  { kind: "first-step", label: "first step", g0: (bucket) => `${G0_RATES[bucket].firstStepS} s` },
];

/** The loading checklist: G0's expectation, the actual (between ai-toolkit's own markers) and done / now / waiting. */
function LoadingChecklist({ events, launchId, bucket, items, cells, nowMs }: { events: readonly TrainingEventRow[]; launchId: string | null; bucket: TrainingBucket; items: number; cells: number; nowMs: number | null }) {
  const own = events.filter((event) => !launchId || event.launchId === launchId);
  const firstOf = (kind: string) => own.find((event) => event.kind === kind && (kind !== "samples-start" || event.step === 0)) ?? null;
  const present = PHASES.map((phase) => firstOf(phase.kind));
  const lastIndex = present.reduce((last, event, index) => (event ? index : last), -1);
  return (
    <div className="h-full w-full overflow-y-auto" data-loading-checklist>
    <div className="flex min-h-full w-full flex-col justify-center gap-0.5 px-4 py-2 text-meta">
      <p className="mb-1 text-2xs uppercase tracking-wider text-muted">{`Loading and caching · G0 ${bucket} beside each (the studio down)`}</p>
      {PHASES.map((phase, index) => {
        const started = present[index];
        const next = present.slice(index + 1).find(Boolean) ?? null;
        const state = started && (next || index < lastIndex) ? "done" : started ? "now" : "waiting";
        const actual = started ? (next ? (Date.parse(next.at) - Date.parse(started.at)) / 1000 : nowMs !== null ? (nowMs - Date.parse(started.at)) / 1000 : null) : null;
        return (
          <div key={phase.kind} className="grid grid-cols-[1.2rem_minmax(0,9rem)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
            <span className={cn(state === "done" ? "text-good" : state === "now" ? "text-accent" : "text-muted")}>{state === "done" ? "✓" : state === "now" ? "●" : "○"}</span>
            <span className="truncate text-fg">{phase.label}</span>
            <span className="truncate tabular-nums text-muted">{`G0 ${phase.g0(bucket, items, cells)}`}</span>
            <span className="truncate tabular-nums text-fg">{actual !== null ? `${state === "now" ? "so far " : ""}${fmtDuration(actual)}` : state}</span>
          </div>
        );
      })}
    </div>
    </div>
  );
}

export function EmergenceStage(props: EmergenceStageProps) {
  const { runId, plan, columns, cells, col, cell, band, view, hold, difference, wipe, live } = props;
  const n = columns.length;
  const zero = stepZeroCol(columns);
  const shownCol = hold === "before" ? (band === "preview" && zero !== null ? zero : 0) : hold === "route" ? n + 1 : col;
  const planCell = plan.cells[cell] ?? plan.cells[0];
  const column = shownCol >= 1 && shownCol <= n ? columns[shownCol - 1] : null;
  const sample = column ? column.cells[cell] ?? null : null;
  const zeroSample = zero !== null ? columns[zero - 1].cells[cell] ?? null : null;
  const prevDrawn = (() => {
    for (let index = shownCol - 1; index >= 1; index -= 1) if (columns[index - 1]?.cells[cell]) return columns[index - 1].cells[cell];
    return null;
  })();
  const sha = column ? props.checkpointSha.get(column.step) ?? null : null;
  const where = shownCol === 0 ? "BEFORE · Lab t2v" : shownCol === n + 1 ? "ROUTE · Lab i2v" : column ? `${band === "preview" ? "preview" : "Lab take"} · ${column.step === 0 ? "step 0" : `ckpt ${column.step}`}` : "";
  const cellLabel = planCell.label || `cell ${planCell.index + 1}`;
  const stamp = shownCol === 0
    ? `${cellLabel} · ${planCell.seed} · BEFORE: the untrained Lab (t2v) · receipt${cells[cell]?.before ? ` ${cells[cell].before!.runId.slice(0, 8)}` : ""}`
    : shownCol === n + 1
      ? `${cellLabel} · ${planCell.seed} · ROUTE: today's route · receipt${cells[cell]?.route ? ` ${cells[cell].route!.runId.slice(0, 8)}` : ""}`
      : `${cellLabel} · ${planCell.seed} · ${column?.step === 0 ? "step 0 (untrained)" : `ckpt ${column?.step ?? "?"}`}${sha ? ` · sha ${sha.slice(0, 8)}…` : ""} · PREVIEW (trainer sampler, not a take) · UNJUDGED`;

  let hero: ReactNode;
  if (props.loading) {
    hero = <LoadingChecklist events={props.loading.events} launchId={props.loading.launchId} bucket={props.loading.bucket} items={props.loading.items} cells={plan.density === "off" ? 0 : plan.cells.length} nowMs={props.nowMs} />;
  } else if (view === "grid") {
    hero = (
      <div className="h-full w-full overflow-auto p-1">
        <table className="border-separate border-spacing-1 text-2xs text-muted">
          <thead>
            <tr><th />{columns.map((entry) => <th key={entry.step} className="font-normal tabular-nums"><ColumnLabel column={entry} /></th>)}</tr>
          </thead>
          <tbody>
            {plan.cells.map((entry, row) => (
              <tr key={entry.index}>
                <th className="whitespace-nowrap pr-1 text-left font-normal">{`${entry.label || `cell ${entry.index + 1}`} · ${entry.seed}`}</th>
                {columns.map((stripColumn, index) => {
                  const drawn = stripColumn.cells[row];
                  return (
                    <td key={stripColumn.step}>
                      <button type="button" onClick={() => props.onSelect(index + 1, row)} className="focusable block h-[4.5rem] w-32 overflow-hidden rounded bg-bg ring-1 ring-inset ring-line" aria-label={`${entry.label || `cell ${entry.index + 1}`} at step ${stripColumn.step}`}>
                        {drawn ? <PreviewImage runId={runId} sha256={drawn.sha256} alt={`step ${stripColumn.step}`} /> : <span className="flex h-full items-center justify-center">◇</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } else if (shownCol === 0 || shownCol === n + 1) {
    hero = <TakeCell take={shownCol === 0 ? cells[cell]?.before ?? null : cells[cell]?.route ?? null} what={shownCol === 0 ? "before" : "route"} onOpenTool={props.onOpenTool} big words={{ prompt: planCell.prompt, seed: planCell.seed }} />;
  } else if (band === "takes") {
    hero = <span className="flex h-full w-full items-center justify-center px-6 text-center text-meta text-muted">Not developed. Checkpoints become Lab takes (the real two-stage render, with a receipt) through Develop, which comes with Use; until then only the trainer&apos;s previews exist.</span>;
  } else if (sample) {
    hero = (
      <span className="relative block h-full w-full">
        <PreviewImage runId={runId} sha256={sample.sha256} alt={`${cellLabel}, ${column?.step === 0 ? "step 0" : `checkpoint ${column?.step}`}`} />
        {wipe && prevDrawn && <WipeLayer runId={runId} sha256={prevDrawn.sha256} />}
        {difference && zeroSample && column?.step !== 0 && <DifferenceOverlay a={sampleUrl(runId, sample.sha256)} b={sampleUrl(runId, zeroSample.sha256)} />}
        {difference && (!zeroSample || column?.step === 0) && <span className="absolute bottom-1 left-1 rounded bg-bg/85 px-1.5 py-0.5 text-2xs text-muted">D needs step 0&apos;s preview of this cell and a later one</span>}
      </span>
    );
  } else if (column?.state === "drawing") {
    hero = <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-meta text-accent"><span className="text-lg">◇</span>{`drawing checkpoint ${column.step}'s previews · ${column.drawn} of ${plan.cells.length}`}</span>;
  } else if (column?.state === "planned") {
    hero = <span className="flex h-full w-full flex-col items-center justify-center gap-1 border border-dashed border-line text-meta text-muted"><span className="text-lg">◇</span>{`${column.step === 0 ? "step 0" : `checkpoint ${column.step}`} · not drawn yet${column.plannedAt ? ` · ≈${fmtClock(column.plannedAt)} (estimate)` : ""}`}</span>;
  } else {
    hero = <span className="flex h-full w-full items-center justify-center text-meta text-muted">{column?.note ?? "no preview here"}</span>;
  }

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col gap-1.5 stage-fit:contents", props.dimmed && "opacity-60")}>
      {/* The stage header. Every row but the hero keeps its own height (shrink-0): the picture is the one thing that gives. */}
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5">
        <p className="min-w-0 flex-1 truncate text-2xs font-semibold uppercase tracking-wider text-fg/85" title={`${where} · ${cellLabel} · seed ${planCell.seed}`}>{`Emergence · ${where} · ${cellLabel} · ${planCell.seed}`}</p>
        <Segmented size="xs" label="Stage view" value={view} onChange={props.onView} options={[{ id: "cut", label: "Cut", title: "The hero, hard cuts only" }, { id: "grid", label: "Grid", title: "Every cell at every column (G)" }]} />
        {shownCol >= 1 && shownCol <= n && band === "preview" ? <><ProvenanceTag kind="preview" /><Unjudged /></> : <ProvenanceTag kind="receipt" />}
      </div>
      {/* The hero and, from 1440 wide, what you are seeing. */}
      <div className="flex min-h-0 min-w-0 gap-2 stage-fit:min-h-[10rem] stage-fit:flex-1">
        <div className="relative aspect-video min-h-0 min-w-0 flex-1 overflow-hidden rounded-md bg-bg ring-1 ring-inset ring-line stage-fit:aspect-auto" data-train-hero>
          {hero}
          {hold && <span className="absolute left-1 top-1 rounded bg-bg/85 px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-warm">{hold === "before" ? (band === "preview" ? "held B · step 0, the untrained model" : "held B · Before, the untrained Lab") : "held T · today's route"}</span>}
          {live && !hold && shownCol === col && <span className="absolute right-1 top-1 rounded bg-bg/85 px-1.5 py-0.5 text-2xs text-accent">Live ●</span>}
        </div>
        {props.aside}
      </div>
      <p className="min-w-0 shrink-0 truncate font-mono text-2xs text-fg/85" title={stamp} data-train-stamp>{stamp}</p>
      {/* Below 1536 wide the WHAT YOU ARE SEEING card folds into this held line: the words and the sampler. */}
      <p className="min-w-0 shrink-0 truncate text-2xs text-muted 2xl:hidden" title={`${planCell.prompt}\n${plan.sampler}`}>{`"${planCell.prompt}" · ${planCell.source.startsWith("from-take:") ? `from take ${planCell.source.slice(10, 18)}` : "typed"} · ${plan.width}×${plan.height} · ${plan.steps} steps · ${plan.sampler}`}</p>
      <div className="shrink-0">{props.transport}</div>
      {/* The strip: Before | step 0 … end | Route. The labels and Before are held at the left edge and Route at the right; only the checkpoints scroll. */}
      <div className="min-w-0 shrink-0 overflow-x-auto" data-train-strip>
        <table className="border-separate border-spacing-x-0 border-spacing-y-0.5 text-2xs text-muted">
          <thead>
            <tr>
              <th className={STRIP_LABEL}><span className="block w-24" /></th>
              <th className={cn(STRIP_BEFORE, "font-normal")} data-train-strip-before>Before</th>
              {columns.map((entry) => <th key={entry.step} className="px-0.5 font-normal tabular-nums"><ColumnLabel column={entry} /></th>)}
              <th className={cn(STRIP_ROUTE, "font-normal")} data-train-strip-route>Route</th>
            </tr>
          </thead>
          <tbody>
            {plan.cells.map((entry, row) => (
              <tr key={entry.index}>
                <th className={cn(STRIP_LABEL, "text-left font-normal")} title={entry.prompt}><span className="block w-24 truncate whitespace-nowrap pr-1">{`${entry.label || `cell ${entry.index + 1}`} ${entry.seed}`}</span></th>
                <td className={STRIP_BEFORE}><StripButton selected={col === 0 && cell === row} label={`Before, ${entry.label || `cell ${entry.index + 1}`}`} onClick={() => props.onSelect(0, row)}><TakeCell take={cells[row]?.before ?? null} what="before" onOpenTool={props.onOpenTool} /></StripButton></td>
                {columns.map((stripColumn, index) => {
                  const drawn = stripColumn.cells[row];
                  return (
                    <td key={stripColumn.step} className="px-0.5">
                      <StripButton selected={col === index + 1 && cell === row} hollow={!drawn} label={`${entry.label || `cell ${entry.index + 1}`} at ${stripColumn.step === 0 ? "step 0" : `checkpoint ${stripColumn.step}`}`} onClick={() => props.onSelect(index + 1, row)}>
                        {drawn && band === "preview" ? <PreviewImage runId={runId} sha256={drawn.sha256} alt="" /> : (
                          <span className="flex h-full flex-col items-center justify-center leading-3">
                            <span>◇</span>
                            {stripColumn.state === "planned" && stripColumn.plannedAt && row === 0 && <span className="tabular-nums">{fmtClock(stripColumn.plannedAt)}</span>}
                            {stripColumn.state === "drawing" && row === 0 && <span className="text-accent">{`${stripColumn.drawn}/${plan.cells.length}`}</span>}
                          </span>
                        )}
                      </StripButton>
                    </td>
                  );
                })}
                <td className={STRIP_ROUTE}><StripButton selected={col === n + 1 && cell === row} label={`Route, ${entry.label || `cell ${entry.index + 1}`}`} onClick={() => props.onSelect(n + 1, row)}><TakeCell take={cells[row]?.route ?? null} what="route" onOpenTool={props.onOpenTool} /></StripButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex min-w-0 shrink-0 flex-wrap items-center gap-1 text-2xs text-muted">
        <ProvenanceTag kind="receipt" detail="the Before column: a Lab take found by its words and its receipt's seed" /> Before ·
        <ProvenanceTag kind="preview" /> <Unjudged /> {`the trainer's previews, ${plan.cells.length} cell${plan.cells.length === 1 ? "" : "s"} at every point · hollow ◇ = planned, with its estimated time ·`}
        <ProvenanceTag kind="receipt" detail="the Route column: today's route, derived by lineage from the Before take" /> Route
      </p>
      {props.footer}
    </div>
  );
}

/*
 * The strip's held cells, from sm up: the row labels (6rem) and Before at the left edge, Route at the right, over
 * the page's own background so a scrolled checkpoint passes under them. On a phone the whole row swipes (held,
 * the bracket would leave room for two checkpoints).
 */
const STRIP_LABEL = "bg-bg p-0 sm:sticky sm:left-0 sm:z-10";
const STRIP_BEFORE = "bg-bg px-0.5 sm:sticky sm:left-24 sm:z-10 sm:shadow-[1px_0_0_0_var(--color-line)]";
const STRIP_ROUTE = "bg-bg px-0.5 sm:sticky sm:right-0 sm:z-10 sm:shadow-[-1px_0_0_0_var(--color-line)]";

function StripButton({ selected, hollow, label, onClick, children }: { selected: boolean; hollow?: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={selected} aria-label={label} onClick={onClick}
      className={cn("focusable block h-9 w-16 overflow-hidden rounded bg-bg ring-1 ring-inset", selected ? "ring-2 ring-accent" : hollow ? "ring-line/70 [background-image:none]" : "ring-line", hollow && "border border-dashed border-line")}
    >
      {children}
    </button>
  );
}

function WipeLayer({ runId, sha256 }: { runId: string; sha256: string }) {
  const [at, setAt] = useState(50);
  return (
    <>
      <span className="pointer-events-none absolute inset-0 block" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>
        <PreviewImage runId={runId} sha256={sha256} alt="the previous column" />
      </span>
      <span className="pointer-events-none absolute bottom-0 top-0 w-px bg-fg" style={{ left: `${at}%` }} />
      <input type="range" min={0} max={100} value={at} onChange={(event) => setAt(Number(event.target.value))} aria-label="Wipe: the previous column on the left" className="absolute bottom-1 left-1/4 w-1/2" />
    </>
  );
}

/** The WHAT YOU ARE SEEING card beside the hero (from 1440 wide): the words, the seed, the sampler, the checkpoint. */
export function SeeingCard({ who, plan, cell, sha, lookTargets, headshotUrl }: { who: string; plan: PreviewPlan; cell: number; sha: string | null; lookTargets: readonly string[]; headshotUrl: string | null }) {
  const entry = plan.cells[cell] ?? plan.cells[0];
  const fromTake = entry.source.startsWith("from-take:") ? entry.source.slice("from-take:".length) : null;
  return (
    <aside className="hidden w-56 shrink-0 flex-col gap-1 overflow-hidden rounded-md border border-line bg-panel/60 p-2 text-meta 2xl:flex">
      <p className="text-2xs font-semibold uppercase tracking-wider text-fg/85">What you are seeing</p>
      <div className="max-h-24 overflow-y-auto break-words text-fg/90" title={entry.prompt}>{`"${entry.prompt}"`}</div>
      <p><Chip tone={fromTake ? "accent" : "muted"}>{fromTake ? `from take ${fromTake.slice(0, 8)}` : "typed"}</Chip> <span className="text-muted">{entry.purpose}</span></p>
      <p className="tabular-nums text-muted">{`seed ${entry.seed} · ${plan.width}×${plan.height} · ${plan.steps} steps`}</p>
      <p className="text-muted" title={plan.sampler}>{plan.sampler}</p>
      <p className="font-mono text-2xs text-muted">{sha ? `ckpt sha ${sha.slice(0, 12)}…` : "no checkpoint (step 0 or a Lab take)"}</p>
      <p className="text-warm">◇ a preview, not a take · unjudged</p>
      <div className="mt-auto flex items-end gap-1">
        {headshotUrl && (
          /* eslint-disable-next-line @next/next/no-img-element -- the library's adopted headshot */
          <img src={headshotUrl} alt="who" className="h-10 w-10 rounded object-cover ring-1 ring-inset ring-line" />
        )}
        {lookTargets.slice(0, 2).map((id) => (
          <span key={id} className="block h-10 w-16 overflow-hidden rounded ring-1 ring-inset ring-line" title={`the look, not ${who}`}><LabTakePoster runId={id} mode="t2v" alt="look target" /></span>
        ))}
      </div>
      <p className="text-2xs text-muted">who · the look (a reference, never an input)</p>
    </aside>
  );
}
