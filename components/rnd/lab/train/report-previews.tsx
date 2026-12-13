"use client";

import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Modal } from "@/components/ui/overlay";
import { Fact, Heading, PANEL_2, WELL, buttonClass } from "@/components/ui/primitives";
import { DETAIL_OVERLAY_COLUMNS, DetailCounter, DetailNavButton } from "@/components/ui/detail-overlay";
import { TrainCard, Unjudged } from "@/components/rnd/lab/train/train-ui";
import type { TrainingReport } from "@/lib/training/training-report";

/**
 * THE REPORT'S TRAINER PREVIEWS AS ONE MATRIX (2026-11-15, owner: "on the Recorded trainer previews render [it]
 * needs better UI UX i shouldnt have to scroll doomsdays"). A real run records 44 of them (11 save points × 4 test
 * scenes, each 960×544), and the report used to stack them two to a row down the page. Now a test scene is a row
 * (its label and seed held at the left), a save point is a column (step 0, "before training", to the end), each
 * sketch a small thumbnail, and the save point Judge is judging is marked. The card scrolls sideways only when the
 * screen is too narrow for every column.
 *
 * A thumbnail opens the sketch large in the Lab's one modal, in the detail overlay's shape (the picture left, what
 * it is right): ‹ › and ← → through the save points, ↑ ↓ through the scenes, the same scene at every save point in
 * a strip under it, and beside it the exact words, the seed, the size and the same scene before training. Every
 * one is the trainer's own quick sketch, never a judged take, and says so.
 */

type Sample = TrainingReport["previews"]["samples"][number];

export interface ReportPreviewScene {
  readonly index: number;
  readonly label: string;
  readonly prompt: string | null;
  readonly seed: number | null;
}

export interface ReportPreviewMatrix {
  readonly scenes: readonly ReportPreviewScene[];
  /** The save points that drew at least one sketch, in step order. */
  readonly steps: readonly number[];
  /** cells[row][col]: the newest recorded sketch of that scene at that save point, or null. */
  readonly cells: readonly (readonly (Sample | null)[])[];
  /** Recorded sketches without a step or a scene, which no row and column can hold. */
  readonly unplaced: number;
  /** The sketches' own width / height (a CSS aspect-ratio), 960 / 544 when none recorded its size. */
  readonly aspect: string;
}

/**
 * Rows are the frozen plan's test scenes in its order (and any scene a sketch names that the plan does not), columns
 * the recorded steps. A resume never draws a save point again, but if one were drawn twice the newer sketch wins, as
 * on step 3's strip (lib/training/training-strip.ts samplesByStep). Nothing is shown that the trainer did not draw.
 */
export function reportPreviewMatrix(previews: TrainingReport["previews"]): ReportPreviewMatrix {
  const placed = previews.samples.filter((s): s is Sample & { step: number; cell: number } => s.step !== null && s.cell !== null);
  const scenes: ReportPreviewScene[] = (previews.plan?.cells ?? []).map((c) => ({ index: c.index, label: c.label || `test scene ${c.index + 1}`, prompt: c.prompt, seed: c.seed }));
  for (const index of [...new Set(placed.map((s) => s.cell))].sort((a, b) => a - b)) {
    if (!scenes.some((scene) => scene.index === index)) scenes.push({ index, label: `test scene ${index + 1}`, prompt: null, seed: null });
  }
  const steps = [...new Set(placed.map((s) => s.step))].sort((a, b) => a - b);
  const newest = new Map<string, Sample>();
  for (const sample of placed) newest.set(`${sample.step}:${sample.cell}`, sample);
  const sized = placed.find((s) => s.width && s.height);
  return {
    scenes,
    steps,
    cells: scenes.map((scene) => steps.map((step) => newest.get(`${step}:${scene.index}`) ?? null)),
    unplaced: previews.samples.length - placed.length,
    aspect: sized ? `${sized.width} / ${sized.height}` : "960 / 544",
  };
}

/** What a column is called under its step: step 0 is before training, the final file's step is the end. */
export function savePointName(step: number, finalStep: number | null): string | null {
  return step === 0 ? "before training" : step === finalStep ? "final" : null;
}

const seedText = (scene: ReportPreviewScene) => scene.seed === null ? "seed not recorded" : `seed ${scene.seed}`;
const previewLabel = (step: number, scene: ReportPreviewScene) => `Step ${step} · ${scene.label} · ${seedText(scene)}`;

function Sketch({ sample, alt }: { sample: Sample; alt: string }) {
  /* eslint-disable-next-line @next/next/no-img-element -- a preview served by hash from the run's own samples folder */
  return <img src={sample.url} alt={alt} loading="lazy" draggable={false} data-provenance="preview" className="h-full w-full select-none object-contain" />;
}

export function ReportPreviews({ report, judgingStep }: { readonly report: TrainingReport; readonly judgingStep: number | null }) {
  const matrix = reportPreviewMatrix(report.previews);
  const [at, setAt] = useState<{ row: number; col: number } | null>(null);
  const finalStep = report.checkpoints.find((c) => c.final)?.step ?? null;
  const drawn = matrix.cells.reduce((n, row) => n + row.filter(Boolean).length, 0);
  return (
    <TrainCard
      title="Trainer previews · every save point"
      tag="preview"
      data-report-previews=""
      right={drawn > 0 ? <span className="text-2xs tabular-nums text-muted">{`${drawn} sketches · ${matrix.scenes.length} scenes × ${matrix.steps.length} save points`}</span> : undefined}
    >
      {drawn === 0 ? <p className="text-meta text-muted">No trainer previews recorded.</p> : <>
        <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <table className="border-separate border-spacing-1 text-2xs" data-report-preview-matrix="">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 bg-panel px-1 text-left align-bottom font-normal text-muted">Test scene · seed</th>
                {matrix.steps.map((step) => {
                  const judged = step === judgingStep;
                  const name = savePointName(step, finalStep);
                  return (
                    <th key={step} scope="col" data-step={step} data-judged={judged ? "true" : undefined} className={cn("min-w-30 rounded-t px-1 pt-0.5 text-left align-bottom font-normal", judged && "bg-accent/10")}>
                      <span className="block font-mono tabular-nums text-fg">{step.toLocaleString("en-US")}</span>
                      <span className={cn("block truncate", judged ? "text-accent" : "text-muted")}>{judged ? `judging${name ? ` · ${name}` : ""}` : name ?? " "}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {matrix.scenes.map((scene, row) => (
                <tr key={scene.index} data-scene={scene.index}>
                  <th scope="row" className="sticky left-0 z-10 bg-panel px-1 text-left align-middle font-normal">
                    <span className="block max-w-44 truncate text-meta text-fg" title={scene.prompt ?? scene.label}>{scene.label}</span>
                    <span className="block font-mono tabular-nums text-muted">{seedText(scene)}</span>
                  </th>
                  {matrix.steps.map((step, col) => {
                    const sample = matrix.cells[row][col];
                    const judged = step === judgingStep;
                    return (
                      <td key={step} data-step={step} data-judged={judged ? "true" : undefined} className={cn("p-0", judged && "bg-accent/10")}>
                        {sample ? (
                          <button type="button" aria-label={previewLabel(step, scene)} title={previewLabel(step, scene)} data-report-preview={`${scene.index}:${step}`} onClick={() => setAt({ row, col })} className={cn("focusable block w-30 overflow-hidden rounded bg-bg ring-1 hover:ring-accent", judged ? "ring-accent/70" : "ring-line")} style={{ aspectRatio: matrix.aspect }}>
                            <Sketch sample={sample} alt={previewLabel(step, scene)} />
                          </button>
                        ) : (
                          <span className="flex w-30 items-center justify-center rounded text-muted ring-1 ring-inset ring-line/50" style={{ aspectRatio: matrix.aspect }} title="No sketch was recorded for this scene at this save point">not drawn</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted">
          <Unjudged />
          <span>Each is the trainer&apos;s own quick sketch at that save point. Press one to look closer: ← → save points, ↑ ↓ scenes.</span>
          {judgingStep !== null && matrix.steps.includes(judgingStep) && <span className="text-accent">{`Marked: step ${judgingStep.toLocaleString("en-US")}, the save point Judge is judging.`}</span>}
        </p>
        <p className="text-2xs text-muted">{report.previews.meaning}</p>
        {matrix.unplaced > 0 && <p className="text-2xs text-warm">{`${matrix.unplaced} recorded sketch${matrix.unplaced === 1 ? "" : "es"} named no step or scene, so no row and column can hold ${matrix.unplaced === 1 ? "it" : "them"}; the JSON keeps ${matrix.unplaced === 1 ? "it" : "them"}.`}</p>}
      </>}
      <PreviewLightbox matrix={matrix} at={at} finalStep={finalStep} judgingStep={judgingStep} sampler={report.previews.plan?.sampler ?? null} onMove={setAt} onClose={() => setAt(null)} />
    </TrainCard>
  );
}

interface LightboxView {
  readonly row: number;
  readonly col: number;
  readonly scene: ReportPreviewScene;
  readonly step: number;
}

/** One sketch large: the save points ← →, the scenes ↑ ↓, its words and the same scene before training beside it. */
export function PreviewLightbox({ matrix, at, finalStep, judgingStep, sampler, onMove, onClose }: {
  readonly matrix: ReportPreviewMatrix;
  readonly at: { readonly row: number; readonly col: number } | null;
  readonly finalStep: number | null;
  readonly judgingStep: number | null;
  readonly sampler: string | null;
  readonly onMove: (at: { row: number; col: number }) => void;
  readonly onClose: () => void;
}) {
  const scene = at ? matrix.scenes[at.row] ?? null : null;
  const step = at ? matrix.steps[at.col] ?? null : null;
  const view: LightboxView | null = at && scene && step !== null ? { row: at.row, col: at.col, scene, step } : null;
  /* A save point or scene past either end stays where it is: the time axis does not wrap. */
  const go = (row: number, col: number) => onMove({ row: Math.max(0, Math.min(matrix.scenes.length - 1, row)), col: Math.max(0, Math.min(matrix.steps.length - 1, col)) });
  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!view || event.ctrlKey || event.metaKey || event.altKey) return;
    const k = event.key;
    if (k === "ArrowLeft") go(view.row, view.col - 1);
    else if (k === "ArrowRight") go(view.row, view.col + 1);
    else if (k === "ArrowUp") go(view.row - 1, view.col);
    else if (k === "ArrowDown") go(view.row + 1, view.col);
    else return; /* Esc is the Modal's */
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <Modal open={view !== null} onClose={onClose} labelledBy="report-preview-title" className="max-w-none! w-[min(96vw,1500px)]">
      {view && <LightboxBody view={view} matrix={matrix} finalStep={finalStep} judgingStep={judgingStep} sampler={sampler} go={go} onKey={key} onClose={onClose} />}
    </Modal>
  );
}

function LightboxBody({ view, matrix, finalStep, judgingStep, sampler, go, onKey, onClose }: {
  readonly view: LightboxView;
  readonly matrix: ReportPreviewMatrix;
  readonly finalStep: number | null;
  readonly judgingStep: number | null;
  readonly sampler: string | null;
  readonly go: (row: number, col: number) => void;
  readonly onKey: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  readonly onClose: () => void;
}) {
  const { row, col, scene, step } = view;
  const sample = matrix.cells[row]?.[col] ?? null;
  const zeroCol = matrix.steps.indexOf(0);
  const before = zeroCol >= 0 && zeroCol !== col ? matrix.cells[row]?.[zeroCol] ?? null : null;
  const name = savePointName(step, finalStep);
  const lastCol = matrix.steps.length - 1, lastRow = matrix.scenes.length - 1;
  return (
    <div data-report-preview-lightbox={`${scene.index}:${step}`} tabIndex={-1} data-autofocus onKeyDown={onKey} className={cn("grid gap-4 p-4 outline-none lg:h-[86vh]", DETAIL_OVERLAY_COLUMNS)}>
      <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <div className="relative flex min-h-[40vh] flex-1 items-center justify-center overflow-hidden rounded-lg border border-line bg-black">
          {sample
            ? <Sketch sample={sample} alt={previewLabel(step, scene)} />
            : <p className="px-6 text-center text-meta text-muted">No sketch was recorded for this scene at this save point.</p>}
          {col > 0 && <DetailNavButton label="Earlier save point" side="left" onClick={() => go(row, col - 1)}>‹</DetailNavButton>}
          {col < lastCol && <DetailNavButton label="Later save point" side="right" onClick={() => go(row, col + 1)}>›</DetailNavButton>}
          <DetailCounter index={col} total={matrix.steps.length} noun="save point" />
        </div>
        <div className="shrink-0 overflow-x-auto" data-report-preview-strip="">
          <div className="flex gap-1.5 pb-1">
            {matrix.steps.map((each, index) => {
              const drawn = matrix.cells[row]?.[index] ?? null;
              const here = index === col;
              return (
                <button key={each} type="button" aria-label={previewLabel(each, scene)} aria-current={here ? "true" : undefined} onClick={() => go(row, index)} className={cn("focusable w-24 shrink-0 rounded p-0.5 text-left", here ? "bg-accent/15 ring-2 ring-accent" : "ring-1 ring-line hover:ring-accent/60")}>
                  <span className="block overflow-hidden rounded bg-bg" style={{ aspectRatio: matrix.aspect }}>
                    {drawn ? <Sketch sample={drawn} alt="" /> : <span className="flex h-full items-center justify-center text-3xs text-muted">not drawn</span>}
                  </span>
                  <span className={cn("block truncate px-0.5 font-mono text-3xs tabular-nums", here ? "text-fg" : "text-muted")}>{`${each.toLocaleString("en-US")}${each === judgingStep ? " · judging" : ""}`}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <aside className="flex min-h-0 min-w-0 flex-col gap-3 lg:overflow-y-auto">
        <div>
          <div className="text-2xs uppercase tracking-[0.14em] text-warm">Trainer sketch · unjudged</div>
          <Heading as="h3" id="report-preview-title">{`Step ${step.toLocaleString("en-US")}${name ? ` · ${name}` : ""}`}</Heading>
        </div>
        <dl className={cn(PANEL_2, "space-y-2 p-3 text-meta")}>
          <Fact label="Step" value={`${step.toLocaleString("en-US")}${name ? ` (${name})` : ""}${step === judgingStep ? " · judging" : ""}`} />
          <Fact label="Scene" value={`${scene.label} · ${row + 1} of ${matrix.scenes.length}`} />
          <Fact label="Seed" value={scene.seed === null ? "not recorded" : String(scene.seed)} mono />
          <Fact label="Size" value={sample?.width && sample.height ? `${sample.width}×${sample.height}` : "not recorded"} mono />
        </dl>
        <div className="space-y-1">
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted">The words, exactly</p>
          <p data-report-preview-words="" className={cn(WELL, "max-h-40 overflow-y-auto whitespace-pre-wrap break-words px-2.5 py-2 text-meta leading-relaxed text-fg/90")}>{scene.prompt ?? "The words were not recorded with this run's plan."}</p>
        </div>
        <figure className="m-0 space-y-1" data-report-preview-before="">
          <figcaption className="text-2xs font-semibold uppercase tracking-wider text-muted">The same scene before training</figcaption>
          {step === 0
            ? <p className="text-2xs text-muted">This is it: step 0, the untrained model on these words and this seed.</p>
            : before
              ? <span className="block w-40 overflow-hidden rounded bg-bg ring-1 ring-inset ring-line" style={{ aspectRatio: matrix.aspect }}><Sketch sample={before} alt={`${previewLabel(0, scene)} · before training`} /></span>
              : <p className="text-2xs text-muted">No step 0 sketch was recorded for this scene.</p>}
        </figure>
        <p className="text-2xs leading-relaxed text-muted">{`${sampler ? `Drawn by ${sampler}. ` : ""}A quick sketch to see when the subject appears; Judge's finished takes are the real test.`}</p>
        <div className="mt-auto grid gap-2">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={row === 0} onClick={() => go(row - 1, col)} className={buttonClass("subtle", "sm")}>↑ Previous scene</button>
            <button type="button" disabled={row === lastRow} onClick={() => go(row + 1, col)} className={buttonClass("subtle", "sm")}>↓ Next scene</button>
          </div>
          {sample && <a href={sample.url} target="_blank" rel="noreferrer" className="focusable rounded-md border border-line px-3 py-2 text-center text-xs text-muted hover:border-line-strong hover:text-fg">The original file ↗</a>}
          <button type="button" onClick={onClose} aria-label="Close the trainer sketch" className="focusable rounded-md border border-line px-3 py-2 text-xs text-muted hover:text-fg">Close</button>
        </div>
      </aside>
    </div>
  );
}
