"use client";

import { useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Disclosure, MediaThumb, SectionHead, TELEMETRY_SECTION as SECTION } from "@/components/telemetry/telemetry-kit";
import { cn } from "@/lib/utils";
import {
  clockWords,
  criticBins,
  dateWords,
  durationTickLabel,
  engineSeries,
  formatDuration,
  gateView,
  motionRows,
  NEAR_STILL_MOTION,
  nearestPoint,
  plural,
  renderMedium,
  renderName,
  renderTimeline,
  renderTroubled,
  newestReviewShot,
  type TimelineFacet,
  type TimelineModel,
  type TimelinePoint,
  type ViewMediaRef,
  type ViewRender,
} from "@/lib/telemetry/telemetry-view";

/**
 * THE TELEMETRY PAGE'S CHARTS (owner, 2026-11-17): render times over time, the quality gate and the critic, how each
 * clip moves, and the engines. Every chart has an axis or a scale with units, a legend where it carries more than one
 * series, a hover (and keyboard) readout, and the click-through it always had: a render's dot opens its case file, a
 * gate decision, a critic score or a clip opens its Shot's. Drawn in HTML on percentages, so it reads the same at any
 * width without measuring the page. The arithmetic lives in lib/telemetry/telemetry-view.ts.
 */

const swatch = (color: string, className = "size-2.5 rounded-full") => <span aria-hidden className={cn("inline-block shrink-0", className)} style={{ background: color }} />;

// ── Render times ────────────────────────────────────────────────────────────

const FACET_WORDS = { still: "Stills", clip: "Clips" } as const;

function Tooltip({ point }: { point: TimelinePoint }) {
  const align = point.x < 0.18 ? "left-0" : point.x > 0.82 ? "right-0" : "left-1/2 -translate-x-1/2";
  const below = point.y > 0.62;
  return (
    <div className={cn("pointer-events-none absolute z-20 w-max max-w-[17rem]", below ? "top-full mt-3" : "bottom-full mb-3", align)}>
      <div className="zb-tel-tip zb-hdr-tip rounded-lg px-3 py-2 text-xs leading-snug">
        <p className="text-base font-semibold tracking-tight text-fg">
          {formatDuration(point.seconds)}
          {point.troubled && <span className="ml-2 text-xs font-semibold text-danger"><span aria-hidden>⚠ </span>{point.status}</span>}
        </p>
        <p className="mt-0.5 break-words text-fg/90">{point.name}</p>
        <p className="mt-1 flex items-center gap-1.5 text-muted">
          <span aria-hidden className="inline-block h-0.5 w-3 rounded-full" style={{ background: point.series.color }} />
          {point.engine} · {point.stage ?? "no stage"} stage
        </p>
        <p className="text-muted">{dateWords(point.at)}, {clockWords(point.at)}{point.project ? ` · ${point.project}` : ""}</p>
        <p className="mt-1 text-2xs text-accent">Click to open its case file</p>
      </div>
    </div>
  );
}

function Facet({ facet, model, now, last, onAttempt }: { facet: TimelineFacet; model: TimelineModel; now: number; last: boolean; onAttempt: (id: string) => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const points = facet.points;
  const pick = (event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return nearestPoint(points, (event.clientX - rect.left) / rect.width, 1 - (event.clientY - rect.top) / rect.height, rect.width, rect.height);
  };
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, (index: number) => number> = {
      ArrowRight: (index) => Math.min(points.length - 1, index + 1),
      ArrowLeft: (index) => Math.max(0, index - 1),
      Home: () => 0,
      End: () => points.length - 1,
    };
    if (keys[event.key]) {
      event.preventDefault();
      setHover((index) => keys[event.key](index ?? points.length));
    } else if ((event.key === "Enter" || event.key === " ") && hover !== null) {
      event.preventDefault();
      onAttempt(points[hover].id);
    } else if (event.key === "Escape") setHover(null);
  };
  const shown = hover !== null ? points[hover] : null;
  const words = FACET_WORDS[facet.medium];
  return (
    <figure className="min-w-0" data-telemetry-facet={facet.medium}>
      <figcaption className="mb-2 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="text-sm font-semibold text-fg">{words}</span>
        <span className="text-xs text-muted">
          {plural(points.length, "render")}{facet.median !== null ? ` · typically ${formatDuration(facet.median)}` : ""}
          {facet.beyond > 0 ? ` · ${facet.beyond} slower than the scale, marked ▲ at the top` : ""}
        </span>
      </figcaption>
      <div className="grid min-w-0 grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[3.25rem_minmax(0,1fr)]">
        <div aria-hidden className="relative h-40 sm:h-44 2xl:h-52">
          <div className="absolute inset-y-3 inset-x-0">
            {facet.yTicks.map((tick) => (
              <span key={tick.label} className="absolute right-0 translate-y-1/2 whitespace-nowrap text-2xs tabular-nums text-muted" style={{ bottom: `${tick.at * 100}%` }}>{tick.label}</span>
            ))}
          </div>
        </div>
        <div
          role="group"
          tabIndex={0}
          aria-label={`${words}: ${plural(points.length, "render")}, the time each took against when it ran. Arrow keys step through them; Enter opens the case file.`}
          className="focusable relative h-40 min-w-0 cursor-crosshair rounded-lg border border-line/60 bg-bg/40 sm:h-44 2xl:h-52"
          onPointerMove={(event) => setHover(pick(event))}
          onPointerLeave={() => setHover(null)}
          onClick={(event) => { const index = pick(event); if (index !== null) onAttempt(points[index].id); }}
          onKeyDown={step}
          onBlur={() => setHover(null)}
        >
          {model.xTicks.map((tick) => (
            <span key={`d-${tick.label}`} aria-hidden className="absolute inset-y-0 w-px bg-line/35" style={{ left: `calc(0.75rem + (100% - 1.5rem) * ${tick.at})` }} />
          ))}
          <div ref={box} className="absolute inset-3">
            {facet.yTicks.map((tick) => (
              <span key={`g-${tick.label}`} aria-hidden className={cn("absolute inset-x-0 h-px", tick.at === 0 ? "bg-line" : "bg-line/45")} style={{ bottom: `${tick.at * 100}%` }} />
            ))}
            {facet.medianAt !== null && facet.median !== null && (
              <div aria-hidden className="absolute inset-x-0 h-px bg-accent/45" style={{ bottom: `${facet.medianAt * 100}%` }}>
                <span className="absolute -top-4 right-0 z-20 whitespace-nowrap rounded bg-panel px-1 text-2xs text-accent/90 ring-1 ring-accent/25 max-sm:hidden">typical {formatDuration(facet.median)}</span>
              </div>
            )}
            {points.map((point, index) => {
              const on = index === hover;
              const style = { left: `${point.x * 100}%`, bottom: `${point.y * 100}%`, animationDelay: `${Math.min(index * 5, 900)}ms` };
              if (point.troubled) {
                return <span key={point.id} aria-hidden className={cn("zb-tel-pop absolute -translate-x-1/2 translate-y-1/2 text-sm font-bold leading-none text-danger", on && "scale-150")} style={style}>✕</span>;
              }
              if (point.beyond) {
                return (
                  <span key={point.id} aria-hidden className={cn("zb-tel-pop absolute flex -translate-x-1/2 translate-y-1/2 flex-col items-center leading-none", on && "scale-125")} style={style}>
                    <span className="text-xs" style={{ color: point.series.color }}>▲</span>
                  </span>
                );
              }
              return (
                <span key={point.id} aria-hidden
                  className={cn("zb-tel-pop absolute size-2 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-panel transition-[scale] duration-150", on && "z-10 scale-[1.75] ring-fg/90")}
                  style={{ ...style, background: point.series.color }} />
              );
            })}
            {shown && (
              <div className="pointer-events-none absolute" style={{ left: `${shown.x * 100}%`, bottom: `${shown.y * 100}%` }} aria-live="polite">
                <Tooltip point={shown} />
              </div>
            )}
          </div>
        </div>
        {last && (
          <>
            <span aria-hidden />
            <div aria-hidden className="relative mt-1.5 h-4 min-w-0">
              <div className="absolute inset-x-3 inset-y-0">
                {model.xTicks.map((tick, index) => (
                  <span key={`x-${tick.label}`} className={cn("absolute top-0 whitespace-nowrap text-2xs tabular-nums text-muted", tick.at < 0.04 ? "" : tick.at > 0.96 ? "-translate-x-full" : "-translate-x-1/2", index % 2 === 1 && model.xTicks.length > 4 && "max-sm:hidden")} style={{ left: `${tick.at * 100}%` }}>{tick.label}</span>
                ))}
                {model.end >= now - 60_000 && <span className="absolute right-0 top-0 translate-x-1/2 text-2xs font-semibold text-accent max-sm:hidden">now</span>}
              </div>
            </div>
          </>
        )}
      </div>
    </figure>
  );
}

/**
 * HOW LONG EACH RENDER TOOK, OVER TIME. One dot per render, placed by when it ran and how long it took; stills and
 * clips each on their own scale (a still takes seconds, a clip minutes), coloured by the engine that made it. Hover,
 * tap or arrow to a dot to name the take; click or Enter opens its case file. The same renders are a table below.
 */
export function RenderTimes({ renders, now, onAttempt }: { renders: readonly ViewRender[]; now: number; onAttempt: (id: string) => void }) {
  const model = renderTimeline(renders, now);
  const beyond = model.facets.some((facet) => facet.beyond > 0);
  return (
    <section aria-labelledby="telemetry-render-times" className={SECTION}>
      <SectionHead
        id="telemetry-render-times"
        eyebrow="Render times"
        title="How long each render took"
        blurb="Each dot is one render, placed by when it ran and how long it took. Hover or tap a dot to name the take; click it to open its case file."
        aside={model.pending > 0 ? <span className="inline-flex items-center gap-1.5"><span aria-hidden className="zb-about-pulse size-1.5 rounded-full bg-accent" />{plural(model.pending, "render")} still running</span> : null}
      />
      {model.facets.length === 0 ? (
        <p className="mt-5 rounded-lg border border-dashed border-line-strong/60 px-4 py-6 text-sm text-muted">
          No render has a time yet. Each one appears here as it finishes, with its engine and a link to its case file.
        </p>
      ) : (
        <>
          <ul aria-label="Engines" className="mt-4 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 text-xs text-fg/90">
            {model.series.map((series) => (
              <li key={series.key} className="flex min-w-0 items-center gap-2">
                {swatch(series.color)}
                <span className="truncate">{series.key === "other" ? `${series.label} (${series.engines.join(", ")})` : series.label}</span>
                <span className="tabular-nums text-muted">{series.count}</span>
              </li>
            ))}
            {model.troubled > 0 && <li className="flex items-center gap-2"><span aria-hidden className="font-bold text-danger">✕</span>failed or stopped</li>}
            {beyond && <li className="flex items-center gap-2 text-muted"><span aria-hidden className="text-fg/70">▲</span>slower than the scale</li>}
          </ul>
          <div className="mt-5 grid min-w-0 grid-cols-1 gap-6 2xl:gap-7">
            {model.facets.map((facet, index) => (
              <Facet key={facet.medium} facet={facet} model={model} now={now} last={index === model.facets.length - 1} onAttempt={onAttempt} />
            ))}
          </div>
          <div className="mt-5 flex min-w-0 flex-col gap-3">
            <p className="text-meta leading-snug text-muted/85">
              A clip is a render at the clip stage or any LTX or Wan render: the Lab records its videos under the keyframe stage,
              so the stage alone would file them as stills. Times are the render itself, not the wait in the queue.
            </p>
            <Disclosure summary={`Every render as a table (${renders.length})`}>
              <RenderTable renders={renders} onAttempt={onAttempt} />
            </Disclosure>
          </div>
        </>
      )}
    </section>
  );
}

function RenderTable({ renders, onAttempt }: { renders: readonly ViewRender[]; onAttempt: (id: string) => void }) {
  return (
    <div className="scroll-fade-x max-h-[28rem] overflow-y-auto rounded-lg border border-line/70">
      <table className="w-full min-w-[44rem] text-left text-xs">
        <thead className="sticky top-0 bg-panel text-2xs uppercase tracking-wider text-muted">
          <tr>
            <th className="px-3 py-2 font-semibold">When</th>
            <th className="px-3 py-2 font-semibold">Take</th>
            <th className="px-3 py-2 font-semibold">Engine</th>
            <th className="px-3 py-2 font-semibold">Stage</th>
            <th className="px-3 py-2 text-right font-semibold">Time</th>
            <th className="px-3 py-2 font-semibold">Status</th>
            <th className="px-3 py-2"><span className="sr-only">Case file</span></th>
          </tr>
        </thead>
        <tbody>
          {renders.map((render) => (
            <tr key={render.id} className="border-t border-line/50">
              <td className="whitespace-nowrap px-3 py-1.5 tabular-nums text-muted">{dateWords(Date.parse(render.at))}, {clockWords(render.at)}</td>
              <td className="max-w-[20rem] truncate px-3 py-1.5 text-fg" title={renderName(render)}>{renderName(render)}</td>
              <td className="px-3 py-1.5"><span className="inline-flex items-center gap-1.5">{swatch(engineSeries(render.engine).color, "size-2 rounded-full")}{render.engine ?? "unknown"}</span></td>
              <td className="px-3 py-1.5 text-muted">{render.stage ?? "—"} <span className="text-muted/70">({renderMedium(render)})</span></td>
              <td className="px-3 py-1.5 text-right tabular-nums text-fg">{formatDuration(render.seconds)}</td>
              <td className={cn("px-3 py-1.5", renderTroubled(render.status) ? "text-danger" : render.status === "succeeded" ? "text-muted" : "text-accent")}>{render.status}</td>
              <td className="px-3 py-1.5 text-right">
                <button type="button" onClick={() => onAttempt(render.id)} className="focusable rounded px-1.5 py-0.5 text-2xs font-semibold text-accent hover:bg-accent/10">Case file</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Quality checks: the gate and the critic ─────────────────────────────────

const GATE_PARTS = [
  { key: "firstTime", label: "Passed first time", glyph: "✓", fill: "bg-good", ink: "text-bg" },
  { key: "onRetake", label: "Passed on a retake", glyph: "↻", fill: "bg-warm", ink: "text-bg" },
  { key: "failed", label: "Failed", glyph: "✕", fill: "bg-danger", ink: "text-bg" },
  { key: "other", label: "Other verdict", glyph: "·", fill: "bg-muted", ink: "text-bg" },
] as const;

/**
 * WHAT HAD TO BE REDONE, AND WHY: the quality gate's verdicts (one whole, as a segmented bar, then the last sixty
 * decisions in order, each opening its Shot's case file), the reasons it failed stills most, and the vision critic's
 * scores. Shown only where something was checked; the page lists what has not been measured yet.
 */
export function QualityChecks({ gate, vlm, topFailures, onShot }: {
  gate: { total: number; pass: number; fail: number; retakes: number; savedByRetake: number; recent: Record<string, unknown>[] };
  vlm: { scores: number[]; recent: Record<string, unknown>[] };
  topFailures: readonly { reason: string; count: number }[];
  onShot: (shotId: string | null) => void;
}) {
  const view = gateView(gate);
  const bins = criticBins(vlm.scores);
  const binMax = Math.max(1, ...bins);
  const average = vlm.scores.length ? vlm.scores.reduce((a, b) => a + b, 0) / vlm.scores.length : null;
  const failMax = Math.max(1, ...topFailures.map((row) => row.count));
  return (
    <section aria-labelledby="telemetry-quality" className={SECTION}>
      <SectionHead id="telemetry-quality" eyebrow="Quality checks" title="What had to be redone, and why"
        blurb="The quality gate checks a still after it renders and sends a failure to a retake; the critic scores it out of ten. Click a decision or a score to open that shot's case file." />
      <div className="mt-5 grid min-w-0 grid-cols-1 gap-8 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <h3 className="text-sm font-semibold text-fg">The quality gate <span className="font-normal text-muted">· {plural(view.total, "still")} checked</span></h3>
          {view.total === 0 ? (
            <p className="text-sm text-muted">No gate verdicts yet: they appear when the gate checks a shot's still after it renders.</p>
          ) : (
            <>
              <div role="img" aria-label={GATE_PARTS.map((part) => `${part.label}: ${view[part.key]}`).join(", ")} className="flex h-7 w-full min-w-0 gap-0.5 overflow-hidden rounded">
                {GATE_PARTS.filter((part) => view[part.key] > 0).map((part) => {
                  const share = view[part.key] / view.total;
                  return (
                    <span key={part.key} title={`${part.label}: ${view[part.key]} (${Math.round(share * 100)}%)`} className={cn("zb-tel-grow-x flex min-w-0 items-center rounded px-2 text-meta font-semibold", part.fill, part.ink)} style={{ flexGrow: view[part.key], flexBasis: 0 }}>
                      {share >= 0.08 ? `${Math.round(share * 100)}%` : ""}
                    </span>
                  );
                })}
              </div>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg/90">
                {GATE_PARTS.filter((part) => view[part.key] > 0).map((part) => (
                  <li key={part.key} className="flex items-center gap-1.5"><span aria-hidden className={cn("inline-block size-2.5 rounded-sm", part.fill)} />{part.glyph} {part.label} <span className="tabular-nums text-muted">{view[part.key]}</span></li>
                ))}
              </ul>
              <div>
                <p className="mb-1.5 text-meta text-muted">The last {view.decisions.length} decisions, oldest first</p>
                <div className="flex flex-wrap gap-1">
                  {view.decisions.map((decision) => {
                    const part = decision.pass ? (decision.retake ? GATE_PARTS[1] : GATE_PARTS[0]) : GATE_PARTS[2];
                    const words = `${part.label}${decision.score !== null ? ` · score ${decision.score.toFixed(2)}` : ""}${decision.attempt !== null ? ` · attempt ${decision.attempt}` : ""}${decision.reasons.length ? ` · ${decision.reasons.join("; ")}` : ""}`;
                    return (
                      <button key={decision.id} type="button" title={words} aria-label={`${words}. Open the shot's case file.`}
                        onClick={() => onShot(decision.shotId)}
                        className={cn("focusable grid size-5 place-items-center rounded text-2xs font-bold leading-none transition-transform hover:scale-125", part.fill, part.ink)}>
                        {part.glyph}
                      </button>
                    );
                  })}
                </div>
              </div>
              {topFailures.length > 0 && (
                <div>
                  <p className="mb-2 text-meta text-muted">Why stills failed, most often first</p>
                  <ol className="space-y-2">
                    {topFailures.slice(0, 8).map((row) => (
                      <li key={row.reason} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-xs">
                        <span className="text-right font-semibold tabular-nums text-fg">{row.count}</span>
                        <span className="min-w-0 break-words text-fg/85">{row.reason}</span>
                        <span aria-hidden />
                        <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-danger/10">
                          <span className="zb-tel-grow-x block h-full rounded-full bg-danger/70" style={{ width: `${Math.max(4, (row.count / failMax) * 100)}%` }} />
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <h3 className="text-sm font-semibold text-fg">The critic <span className="font-normal text-muted">· {plural(vlm.scores.length, "review")}{average !== null ? `, ${average.toFixed(1)} out of 10 on average` : ""}</span></h3>
          {vlm.scores.length === 0 ? (
            <p className="text-sm text-muted">No critic reviews yet: they appear when the vision critic scores a still.</p>
          ) : (
            <div className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-x-2">
              <div aria-hidden className="relative h-36">
                <span className="absolute right-0 top-0 -translate-y-1/2 text-2xs tabular-nums text-muted">{binMax}</span>
                <span className="absolute bottom-0 right-0 translate-y-1/2 text-2xs tabular-nums text-muted">0</span>
              </div>
              <div className="relative h-36 border-b border-line">
                <span aria-hidden className="absolute inset-x-0 top-0 h-px bg-line/45" />
                <div className="absolute inset-0 grid grid-cols-10 items-end gap-1.5 px-1">
                  {bins.map((binCount, bin) => (
                    <button key={bin} type="button"
                      title={`Score ${bin + 1}: ${plural(binCount, "review")}${binCount ? ". Opens the newest one's shot." : ""}`}
                      aria-label={`Score ${bin + 1}: ${plural(binCount, "review")}`}
                      onClick={() => onShot(newestReviewShot(vlm.recent, bin))}
                      className="focusable group flex h-full min-w-0 items-end">
                      <span className="zb-tel-grow-y block w-full rounded-t bg-accent/80 transition-colors group-hover:bg-accent" style={{ height: `${(binCount / binMax) * 100}%`, animationDelay: `${bin * 40}ms` }} />
                    </button>
                  ))}
                </div>
              </div>
              <span aria-hidden />
              <div aria-hidden className="grid grid-cols-10 gap-1.5 px-1 pt-1 text-center text-2xs tabular-nums text-muted">
                {bins.map((_, bin) => <span key={bin}>{bin + 1}</span>)}
              </div>
              <span aria-hidden />
              <p className="pt-1 text-center text-2xs text-muted">score out of 10</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ── How each clip moves ─────────────────────────────────────────────────────

/**
 * HOW EACH CLIP MOVES: the newest clips, each as a row of bars, one bar per second, all on one scale. A bar's height is
 * how much of the picture changes from one frame to the next across that second (the mean brightness change, 0 to 255);
 * a second under 0.5 reads as near-still, the measure the motion check counts. Click a clip to open its shot's case.
 */
export function TakeMotion({ clips, names, pictures, onShot }: {
  clips: Record<string, unknown>[];
  names: ReadonlyMap<string, string>;
  pictures: ReadonlyMap<string, ViewMediaRef>;
  onShot: (shotId: string | null) => void;
}) {
  const { rows, scaleMax } = motionRows(clips, names);
  return (
    <section aria-labelledby="telemetry-motion" className={SECTION}>
      <SectionHead id="telemetry-motion" eyebrow="Motion" title="How the clips move"
        blurb="Each bar is one second of a clip; taller means more of the picture changes from frame to frame. Click a clip to open its shot's case file." />
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-fg/90">
        <span className="flex items-center gap-2"><span aria-hidden className="flex h-3 items-end gap-px"><span className="h-1 w-1 rounded-t-sm bg-accent/80" /><span className="h-2 w-1 rounded-t-sm bg-accent/80" /><span className="h-3 w-1 rounded-t-sm bg-accent/80" /></span>change per frame, 0 to {scaleMax}</span>
        <span className="flex items-center gap-2"><span aria-hidden className="h-3 w-1 rounded-t-sm bg-warm" />near-still second (under {NEAR_STILL_MOTION})</span>
      </div>
      <ol className="mt-4 divide-y divide-line/50">
        {rows.map((row) => {
          const picture = row.shotId ? pictures.get(row.shotId) ?? null : null;
          const label = `${row.name}${row.take !== null ? `, take ${row.take}` : ""}`;
          return (
            <li key={row.id}>
              <button type="button" onClick={() => onShot(row.shotId)} title="Open this shot's case file"
                className="focusable grid w-full min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2 rounded-lg px-1 py-3 text-left transition-colors hover:bg-panel-2/50 sm:grid-cols-[5.5rem_minmax(0,15rem)_minmax(0,1fr)_7rem]">
                <MediaThumb picture={picture} label={label} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-fg">{row.name}</span>
                  <span className="block truncate text-meta text-muted">
                    {row.take !== null ? `take ${row.take} · ` : ""}{row.at ? `${dateWords(Date.parse(row.at))}, ${clockWords(row.at)}` : "undated"}{row.seconds !== null ? ` · ${row.seconds.toFixed(1)} s` : ""}
                  </span>
                </span>
                <span className="col-span-2 flex h-10 min-w-0 items-end gap-0.5 sm:col-span-1" aria-label={`Motion per second: ${row.perSecond.map((value) => value.toFixed(2)).join(", ")}`} role="img">
                  {row.perSecond.length === 0 && <span className="self-center text-meta text-muted">no per-second record</span>}
                  {row.perSecond.map((value, second) => (
                    <span key={second} title={`Second ${second + 1}: ${value.toFixed(2)}${value < NEAR_STILL_MOTION ? " (near-still)" : ""}`}
                      className={cn("zb-tel-grow-y block min-w-0 flex-1 rounded-t-sm", value < NEAR_STILL_MOTION ? "bg-warm" : "bg-accent/80")}
                      style={{ height: `${Math.max(4, (value / scaleMax) * 100)}%`, animationDelay: `${second * 30}ms` }} />
                  ))}
                </span>
                <span className="col-span-2 flex min-w-0 items-baseline justify-between gap-2 sm:col-span-1 sm:flex-col sm:items-end sm:gap-0.5">
                  <span className="text-sm font-semibold tabular-nums text-fg">{row.mean !== null ? row.mean.toFixed(2) : "—"} <span className="text-2xs font-normal text-muted">avg</span></span>
                  {row.deadSeconds > 0
                    ? <span className="text-meta text-warm"><span aria-hidden>⚠ </span>{row.deadSeconds} s near-still</span>
                    : <span className="text-meta text-muted">moves throughout</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ── The engines ─────────────────────────────────────────────────────────────

/** Every engine and stage the attempts record: how many, how long they typically took, how many failed or stopped. */
export function EngineList({ rows, attempts }: { rows: readonly { engine: string; stage: string; count: number; avgSeconds: number | null; failRate: number }[]; attempts: number }) {
  const slowest = Math.max(1, ...rows.map((row) => row.avgSeconds ?? 0));
  return (
    <section aria-labelledby="telemetry-engines" className={SECTION}>
      <SectionHead id="telemetry-engines" eyebrow="Engines" title="Who did the work"
        blurb={`Every recorded attempt (${attempts.toLocaleString("en-US")}), by the engine and stage that ran it. The bar is the average time.`} />
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No render attempts are recorded yet.</p>
      ) : (
        <ol className="mt-4 space-y-3.5">
          {rows.slice(0, 8).map((row) => {
            const series = engineSeries(row.engine);
            const failing = row.failRate > 0.2;
            return (
              <li key={`${row.engine}-${row.stage}`} className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
                  <span className="flex min-w-0 items-center gap-2">
                    {swatch(series.color)}
                    <span className="truncate font-semibold text-fg">{row.engine}</span>
                    <span className="shrink-0 text-muted">{row.stage} stage</span>
                  </span>
                  <span className="min-w-0 tabular-nums text-muted">
                    {plural(row.count, "attempt")} · typically <span className="text-fg">{row.avgSeconds == null ? "—" : formatDuration(row.avgSeconds)}</span> ·{" "}
                    <span className={failing ? "font-semibold text-danger" : ""}>{failing && <span aria-hidden>⚠ </span>}{row.failRate > 0 ? `${Math.round(row.failRate * 100)}% failed or stopped` : "none failed"}</span>
                  </span>
                </div>
                <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-line/40">
                  <span className="zb-tel-grow-x block h-full rounded-full" style={{ width: `${Math.max(2, ((row.avgSeconds ?? 0) / slowest) * 100)}%`, background: series.color }} />
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
