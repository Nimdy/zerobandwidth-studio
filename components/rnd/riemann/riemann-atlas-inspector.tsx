"use client";
import * as React from "react";
import { buttonClass } from "@/components/ui/primitives";
import { FactList, useMeasuredWidth } from "@/components/rnd/riemann/riemann-kit";
import { ComputeOffer, MATH_FAMILY, Tag, axisNumber, drawAxes, palette, plotWidth, prepareCanvas, type Frame } from "@/components/rnd/riemann/riemann-atlas";
import { ZETA_ZERO_ORDINATES } from "@/lib/riemann/sources/reference-data";
import { PUBLISHED_TRUNCATION, ZERO_COUNT_DEFAULT, ZERO_COUNT_MAX, ZERO_COUNT_MIN, buildHardyComputation, buildZeroComputation, groupDigits, type ComputedZeros } from "@/lib/riemann/ui/atlas";
import { countCheckFor, hardyAt, sci, subscript, zeroByIndex, type HardyLayer, type ZeroList } from "@/lib/riemann/ui/atlas-layers";
import { formatWhen, type CapabilitiesView } from "@/lib/riemann/ui/view-model";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";

/**
 * THE SELECTED ZERO: its ordinate with every digit the run recorded (the first six decimals bright, the rest dim) and
 * its estimated uncertainty, previous / next / go to n over the whole computed list, Z(t) around it from a Hardy layer
 * that covers it (or the real computation that would), the evaluator regime, the N(T) check that covers it, and — for
 * the first ten — the published value and the difference. One line says what a finite computation is not: a proof
 * of RH. The run, its artifact and the method sit behind a disclosure.
 */

const PUBLISHED = new Map(ZETA_ZERO_ORDINATES.values.map((row) => [row.index, row.ordinate]));

function LocalZ({ zero, hardies }: { zero: { index: number; t: number }; hardies: readonly HardyLayer[] }) {
  const [wrap, width] = useMeasuredWidth<HTMLDivElement>(340);
  const canvas = React.useRef<HTMLCanvasElement | null>(null);
  const layer = hardies.slice().reverse().find((h) => h.t[0] <= zero.t - 2.5 && h.t[h.t.length - 1] >= zero.t + 2.5)
    ?? hardies.slice().reverse().find((h) => h.t[0] <= zero.t && h.t[h.t.length - 1] >= zero.t) ?? null;
  React.useEffect(() => {
    const f: Frame = { w: width, h: 124, L: 34, R: 8, T: 8, B: 22 };
    const ctx = prepareCanvas(canvas.current, f.w, f.h);
    if (!ctx || !layer) return;
    const p = palette();
    const a = Math.max(layer.t[0], zero.t - 2.5); const b = Math.min(layer.t[layer.t.length - 1], zero.t + 2.5);
    const pts: [number, number][] = [];
    let top = 0;
    for (let k = 0; k <= 200; k++) { const t = a + ((b - a) * k) / 200; const v = hardyAt(layer, t); if (v) { pts.push([t, v.z]); top = Math.max(top, Math.abs(v.z)); } }
    const ym = Math.max(0.1, top * 1.1);
    const tx = (t: number) => f.L + ((t - (zero.t - 2.5)) / 5) * plotWidth(f);
    const ty = (z: number) => f.T + ((ym - z) / (2 * ym)) * (f.h - f.T - f.B);
    drawAxes(ctx, f, p, { ticks: [-2, -1, 0, 1, 2].map((d) => zero.t + d), at: tx, label: (v) => v.toFixed(2) }, { ticks: [], at: ty, label: axisNumber }, false);
    ctx.strokeStyle = "rgba(245,247,255,0.35)"; ctx.beginPath(); ctx.moveTo(f.L, ty(0)); ctx.lineTo(f.L + plotWidth(f), ty(0)); ctx.stroke();
    ctx.strokeStyle = p.accent; ctx.lineWidth = 1.8; ctx.beginPath();
    pts.forEach(([t, z], i) => (i ? ctx.lineTo(tx(t), ty(z)) : ctx.moveTo(tx(t), ty(z))));
    ctx.stroke();
    ctx.fillStyle = p.accent; ctx.strokeStyle = "#fff"; ctx.beginPath(); ctx.arc(tx(zero.t), ty(0), 4.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    ctx.fillStyle = p.fg; ctx.font = `italic 12px ${MATH_FAMILY}`; ctx.textAlign = "left"; ctx.fillText(`Z(t) near ρ${subscript(zero.index)}`, tx(zero.t) + 8, f.T + 10);
  }, [layer, zero.t, zero.index, width]);
  if (!layer) return null;
  return (
    <div ref={wrap} className="min-w-0" style={{ height: 124 }}>
      <canvas ref={canvas} role="img" aria-label={`Hardy's Z(t) from ${(zero.t - 2.5).toFixed(2)} to ${(zero.t + 2.5).toFixed(2)}, crossing zero at ρ${zero.index}.`} style={{ width, height: 124 }} className="block" />
    </div>
  );
}

function Digits({ t }: { t: number }) {
  const text = String(t);
  const dot = text.indexOf(".");
  const head = dot < 0 ? text : text.slice(0, dot + 7);
  const tail = dot < 0 ? "" : text.slice(dot + 7);
  return <><span className="tabular-nums" style={{ fontStyle: "normal" }}>{head}</span><span className="text-lg tabular-nums text-muted" style={{ fontStyle: "normal" }}>{tail}</span></>;
}

/** Compute zeros here: the count (a draft field), then the one real request. */
function ComputeZeros({ capabilities, lab }: { capabilities: CapabilitiesView; lab: RiemannLabState }) {
  const [count, setCount] = React.useState(String(Math.max(ZERO_COUNT_DEFAULT, 1000)));
  const built = buildZeroComputation(count);
  const offer = capabilities.connection === "ready" ? capabilities.computations.zetaZeros : { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." };
  return (
    <ComputeOffer id="riemann-compute-zeros" label="Compute zeros here" kind="zeta-zeros" lab={lab} availability={offer} built={built}>
      {offer.available && (
        <div className="flex min-w-0 flex-col gap-1 text-meta">
          <label htmlFor="riemann-zero-count" className="font-semibold text-muted">Zeros to compute</label>
          <input id="riemann-zero-count" type="number" inputMode="numeric" min={ZERO_COUNT_MIN} max={ZERO_COUNT_MAX} value={count} onChange={(event) => setCount(event.currentTarget.value)} className="focusable w-32 min-w-0 rounded-md border border-line bg-panel-2 px-2 py-1.5 font-mono text-fg" />
        </div>
      )}
    </ComputeOffer>
  );
}

export function ZeroInspector({ zeros, unreadable = null, summary, selected, hardies, capabilities, lab, onSelect }: {
  zeros: (ZeroList & { partial: boolean }) | null; unreadable?: string | null; summary: ComputedZeros | null; selected: number | null; hardies: readonly HardyLayer[];
  capabilities: CapabilitiesView; lab: RiemannLabState; onSelect: (index: number) => void;
}) {
  const [goTo, setGoTo] = React.useState("");
  const zero = zeros && selected !== null ? zeroByIndex(zeros, selected) : null;
  if (!zeros || !zero) {
    return (
      <aside aria-label="Selected zero" className="relative min-w-0 overflow-hidden rounded-xl border border-line-strong/45 bg-gradient-to-b from-panel-2/80 to-panel/85 p-4 before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-gradient-to-r before:from-accent before:via-brand-violet before:to-transparent">
        <p className="text-2xs font-bold uppercase tracking-[0.16em] text-muted">Selected zero</p>
        <p className="mt-2 text-sm font-semibold text-fg">{zeros ? "No zero selected" : unreadable ? "The zero list could not be read" : "No zeros have been computed on this host"}</p>
        <p className="mt-1 text-meta text-muted">{zeros ? "Click a zero on the strip, Z(t) or the navigator, or go to one by number." : unreadable ? unreadable : "The strip, Z(t) and the navigator draw the zeros a computation here finds; the published reference ordinates are marked meanwhile. Each zero is isolated on the critical line and counted against N(T)."}</p>
        {!zeros && !unreadable && <div className="mt-3"><ComputeZeros capabilities={capabilities} lab={lab} /></div>}
        <p className="mt-3 border-l-2 border-brand-violet pl-2 text-meta text-muted">A finite computation is a numerical check of a finite range. It does not prove the Riemann Hypothesis.</p>
      </aside>
    );
  }
  const total = zeros.zeros.length;
  const published = PUBLISHED.get(zero.index) ?? null;
  const difference = published ? Math.abs(zero.t - Number(published)) : null;
  const agrees = difference !== null && zero.uncertainty !== null ? difference <= zero.uncertainty + PUBLISHED_TRUNCATION : null;
  const check = countCheckFor(zeros, zero.t);
  const checksOk = zeros.countChecks.filter((c) => c.ok).length;
  const last = zeros.zeros[zeros.zeros.length - 1];
  const hardyCovers = hardies.some((h) => h.t[0] <= zero.t && h.t[h.t.length - 1] >= zero.t);
  const index = zero.index;
  const go = () => { const n = Number(goTo); const z = Number.isSafeInteger(n) ? zeroByIndex(zeros, n) : null; if (z) onSelect(z.index); };
  const hardyOffer = capabilities.connection === "ready" ? capabilities.computations.hardyZ : { available: false, reason: capabilities.connectionReason ?? "Reading capabilities." };
  return (
    <aside aria-label="Selected zero" className="relative min-w-0 overflow-hidden rounded-xl border border-line-strong/45 bg-gradient-to-b from-panel-2/80 to-panel/85 p-4 before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-gradient-to-r before:from-accent before:via-brand-violet before:to-transparent">
      <div className="flex flex-wrap items-center gap-1.5">
        <p className="mr-auto text-2xs font-bold uppercase tracking-[0.16em] text-muted">Selected zero</p>
        <Tag tone="accent">computed here</Tag>
        {agrees !== null && <Tag tone={agrees ? "warm" : "bad"}>{agrees ? "reference agrees" : "reference differs"}</Tag>}
      </div>
      <p className="mt-2.5 break-all text-2xl leading-tight text-fg" style={{ fontFamily: MATH_FAMILY }} aria-label={`rho ${index} equals one half plus ${zero.t} i`}>
        <span className="italic">ρ<sub>{index}</sub></span> = ½ + <Digits t={zero.t} /> <span className="italic">i</span>
      </p>
      <p className="mt-1 text-meta text-muted">{zero.uncertainty === null ? "No uncertainty recorded for this zero." : `± ${sci(zero.uncertainty, 3)} estimated (rounding estimate, not interval arithmetic)`}</p>
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
        <button type="button" disabled={!zeroByIndex(zeros, index - 1)} onClick={() => onSelect(index - 1)} className={buttonClass("ghost", "xs")} aria-label={`Previous zero, rho ${index - 1}`}>◀ ρ{subscript(Math.max(1, index - 1))}</button>
        <button type="button" disabled={!zeroByIndex(zeros, index + 1)} onClick={() => onSelect(index + 1)} className={buttonClass("ghost", "xs")} aria-label={`Next zero, rho ${index + 1}`}>ρ{subscript(index + 1)} ▶</button>
        <label htmlFor="riemann-zero-goto" className="ml-1 text-meta text-muted">go to n</label>
        <input id="riemann-zero-goto" type="number" inputMode="numeric" min={1} max={total} value={goTo} placeholder={String(index)} onChange={(event) => setGoTo(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); go(); } }} className="focusable h-7 w-20 min-w-0 rounded-md border border-line bg-bg/70 px-2 font-mono text-meta text-fg" />
        <button type="button" onClick={go} className={buttonClass("subtle", "xs")}>Go</button>
        <span className="text-meta text-muted">/ {groupDigits(String(total))}{zeros.partial ? " served so far" : ""}</span>
      </div>
      <div className="mt-3">
        {hardyCovers ? <LocalZ zero={zero} hardies={hardies} /> : (
          <div className="rounded-lg border border-dashed border-line-strong/50 p-2.5">
            <p className="mb-2 text-meta text-muted">Z(t) has not been computed around ρ{subscript(index)}.</p>
            <ComputeOffer id="riemann-compute-local-z" label={`Compute Z(t) near ρ${subscript(index)}`} kind="hardy-z" lab={lab} availability={hardyOffer}
              built={buildHardyComputation({ t0: Math.max(0, zero.t - 2.5), t1: zero.t + 2.5 }, capabilities.computations.hardyZ.limits)} />
          </div>
        )}
      </div>
      <div className="my-3 h-px bg-gradient-to-r from-transparent via-line-strong/60 to-transparent" />
      <FactList rows={[
        { label: "Evaluator", value: zero.t < 200 ? "Euler–Maclaurin (t < 200)" : "Riemann–Siegel C₀…C₄ (t ≥ 200)" },
        { label: "Count check", value: check ? <span>{`N(${axisNumber(Number(check.T.toFixed(2)))}) = ${check.formulaN} found ${check.foundN} `}<span className={check.ok ? "text-good" : "text-danger"}>{check.ok ? "✓" : "✕ mismatch"}</span></span> : "No count check recorded" },
        ...(published ? [
          { label: "Published value", value: published, mono: true },
          { label: "|computed − published|", value: `${sci(difference ?? 0, 2)}${agrees === null ? " (no uncertainty to judge against)" : agrees ? " — within uncertainty + 10⁻¹² table truncation" : " — beyond uncertainty + 10⁻¹² table truncation"}` },
        ] : [{ label: "Published value", value: "Only the first ten are in the reference table" }]),
      ]} />
      <p className="mt-3 border-l-2 border-brand-violet pl-2 text-meta text-muted">
        {zeros.partial
          ? `The summary served ${total} of ${summary?.count ?? total} zeros computed here; the full list is being read.`
          : `Every one of the ${groupDigits(String(total))} zeros computed here lies on σ = ½ up to t = ${last.t.toFixed(2)}, and ${checksOk} of ${zeros.countChecks.length} count checks matched N(T).`} That is a numerical check of a finite range. It does not prove the Riemann Hypothesis.
      </p>
      {summary && (
        <details className="mt-3 border-t border-line pt-2">
          <summary className="focusable cursor-pointer rounded text-meta font-semibold text-muted">Run, artifact and method</summary>
          <FactList className="mt-2" rows={[
            { label: "Run", value: summary.runId, mono: true },
            { label: "Completed", value: summary.completedAt ? formatWhen(summary.completedAt) : "Not reported" },
            ...(summary.artifactId ? [{ label: "Zero list artifact", value: summary.artifactId, mono: true }] : []),
            { label: "Largest uncertainty", value: summary.maxUncertainty ?? "Not reported" },
            { label: "Zeros", value: groupDigits(String(summary.count)) },
            { label: "Method", value: summary.method ?? "Not reported" },
          ]} />
        </details>
      )}
    </aside>
  );
}
