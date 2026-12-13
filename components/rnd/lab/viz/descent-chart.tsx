"use client";

import { useEffect, useRef } from "react";
import type { BenchClock } from "@/lib/lab/viz/bench-clock";
import type { BenchModel } from "@/lib/lab/viz/bench-model";
import { developStateAt, type DevelopScript } from "@/lib/lab/viz/develop-script";
import { descentMarker } from "@/lib/lab/viz/descent-marker";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { useChartWidth } from "@/components/rnd/lab/viz/use-chart-width";

/**
 * THE DESCENT: each stage's noise ladder as a staircase, σ against step, read
 * from the ManualSigmas node its sampler links to. Stage 2 re-enters at its
 * own first σ (0.85 on the House graph) after stage 1 has reached 0. A bar
 * under each tread is the σ that step removes. The dot is the one clock's
 * moment, moved without a React render: it rides the tread of the step in
 * progress (the σ the model is evaluated at) and drops down the riser as the
 * step ends. It is never between two ladder values; the drop's pace is drawn.
 * A ladder computed in-graph (the dev lane's LTXVScheduler) has no staircase
 * to draw: its parameters are shown and its σ is said to be not recorded.
 *
 * Laid out in the CSS pixels it is given (useChartWidth), so its labels are
 * 10 px on a phone as on a desktop.
 */

const HEIGHT = 156;
const TOP = 16;
const BASE = 106;
const BARS = 136;
const FONT = 10;
const LEFT = 30;

function stepSummary(sigmas: readonly number[]): string | null {
  const steps = sigmas.length - 1;
  if (steps < 6) return null;
  const drop = (from: number, to: number) => sigmas[from] - sigmas[to];
  const half = Math.floor(steps / 2);
  const tail = 3;
  return `Steps 1–${half} lower σ by ${Number(drop(0, half).toFixed(4))}; steps ${steps - tail + 1}–${steps} by ${Number(drop(steps - tail, steps).toFixed(4))}.`;
}

/** Roughly how wide a monospace label is at FONT px. */
const textWidth = (text: string) => text.length * FONT * 0.6;

export function DescentChart({ model, script, clock }: { model: BenchModel; script: DevelopScript; clock: BenchClock | null }) {
  const markerRef = useRef<SVGCircleElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const width = useChartWidth(boxRef, 440, 240, 560);
  const literal = model.stages.filter((stage) => stage.ladder.kind === "literal");
  const treads = literal.reduce((sum, stage) => sum + (stage.ladder.kind === "literal" ? stage.ladder.sigmas.length - 1 : 0), 0);
  const gap = literal.length > 1 ? 18 : 0;
  const unit = treads > 0 ? (width - LEFT - 8 - gap * (literal.length - 1)) / treads : 0;
  const yOf = (sigma: number) => BASE - sigma * (BASE - TOP);
  const origins = new Map<number, number>();
  let cursor = LEFT;
  for (const stage of literal) {
    origins.set(stage.index, cursor);
    cursor += (stage.ladder.kind === "literal" ? stage.ladder.sigmas.length - 1 : 0) * unit + gap;
  }

  useEffect(() => {
    if (!clock) return;
    const place = () => {
      const marker = markerRef.current;
      if (!marker) return;
      const fine = clock.fine();
      const state = fine.regime === "make" ? developStateAt(script, model, fine.computeMs) : null;
      const origin = state?.stage ? origins.get(state.stage) : undefined;
      const at = state && origin !== undefined ? descentMarker(state) : null;
      if (!at || origin === undefined) {
        marker.setAttribute("opacity", "0");
        return;
      }
      marker.setAttribute("cx", String(origin + at.tread * unit));
      marker.setAttribute("cy", String(yOf(at.sigma)));
      marker.setAttribute("opacity", "1");
    };
    place();
    return clock.onFrame(place);
  }, [clock, script, model, width]);

  return (
    <section aria-label="Noise descent" className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">Descent · <span className="normal-case">σ</span> per step</h3>
        <span className="flex flex-wrap gap-1">
          <ProvenanceTag kind="receipt" detail="each ladder is the node the sampler's sigmas input links to; the dot sits only on its values" />
          <ProvenanceTag kind="depiction" detail={`the dot's drop down each riser as its step ends is drawn${script.stepTiming !== "recorded" ? `; the step timing inside a stage is ${script.stepTiming}` : ""}`} />
        </span>
      </div>
      <div ref={boxRef} className="w-full max-w-[560px]">
        {literal.length > 0 ? (
          <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label="Noise ladders by step" className="block max-w-full">
            {[0, 0.5, 1].map((sigma) => (
              <g key={sigma}>
                <line x1={LEFT - 4} x2={width - 4} y1={yOf(sigma)} y2={yOf(sigma)} stroke="var(--color-line)" strokeOpacity={0.6} />
                <text x={LEFT - 7} y={yOf(sigma) + 3.5} textAnchor="end" fill="var(--color-muted)" fontSize={FONT} fontFamily="var(--font-mono)">{sigma}</text>
              </g>
            ))}
            {literal.map((stage) => {
              if (stage.ladder.kind !== "literal") return null;
              const sigmas = stage.ladder.sigmas;
              const x0 = origins.get(stage.index)!;
              const x1 = x0 + (sigmas.length - 1) * unit;
              let d = `M ${x0} ${yOf(sigmas[0])}`;
              for (let index = 1; index < sigmas.length; index += 1) d += ` H ${x0 + index * unit} V ${yOf(sigmas[index])}`;
              const maxDrop = Math.max(...sigmas.slice(1).map((sigma, index) => sigmas[index] - sigma), 1e-6);
              const last = stage === literal[literal.length - 1] && literal.length > 1;
              const label = `S${stage.index} · ${sigmas.length - 1} steps${stage.index > 1 ? ` from ${sigmas[0]}` : ""}`;
              const reNoise = `re-noise ${sigmas[0]}`;
              const reNoiseFits = x0 + 2 + textWidth(reNoise) <= width - 4;
              return (
                <g key={stage.samplerNodeId}>
                  <path d={d} fill="none" stroke={stage.index === 1 ? "var(--color-brand-violet)" : "var(--color-brand-magenta)"} strokeWidth={1.6} />
                  {sigmas.slice(1).map((sigma, index) => {
                    const drop = sigmas[index] - sigma;
                    const height = Math.max(0.5, (drop / maxDrop) * 20);
                    return <rect key={index} x={x0 + index * unit + 1} y={BARS - height} width={Math.max(1, unit - 2)} height={height} fill="var(--color-accent)" fillOpacity={0.45} />;
                  })}
                  {/* The last stage's label ends at its own right edge, so it never runs off the chart. */}
                  <text x={last ? x1 : x0} y={BARS + 13} textAnchor={last ? "end" : "start"} fill="var(--color-muted)" fontSize={FONT} fontFamily="var(--font-mono)">{label}</text>
                  {stage.index > 1 && (
                    <text x={reNoiseFits ? x0 + 2 : width - 4} y={yOf(sigmas[0]) - 5} textAnchor={reNoiseFits ? "start" : "end"} fill="var(--color-brand-magenta)" fontSize={FONT} fontFamily="var(--font-mono)">{reNoise}</text>
                  )}
                </g>
              );
            })}
            <circle ref={markerRef} r={4} cx={0} cy={0} opacity={0} fill="var(--color-fg)" stroke="var(--color-accent)" strokeWidth={2} />
          </svg>
        ) : null}
      </div>
      <ul className="space-y-0.5 text-2xs leading-snug text-muted">
        {model.stages.map((stage) => (
          <li key={stage.samplerNodeId}>
            <span className="text-fg/85">Stage {stage.index}</span>{" "}
            {stage.ladder.kind === "literal"
              ? <>{stage.ladder.text} <span className="text-muted/80">(node {stage.ladder.nodeId})</span>{stepSummary(stage.ladder.sigmas) ? ` · ${stepSummary(stage.ladder.sigmas)}` : ""}</>
              : stage.ladder.kind === "computed"
                ? <>computed in-graph by {stage.ladder.classType} {JSON.stringify(stage.ladder.params)}: σ not recorded</>
                : <>ladder not resolved: {stage.ladder.reason}</>}
          </li>
        ))}
      </ul>
    </section>
  );
}
